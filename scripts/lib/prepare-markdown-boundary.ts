import { scoped, until } from "effection";
import type { Operation } from "effection";
import { exec } from "@effectionx/process";
import { readTextFile } from "@effectionx/fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { Buffer } from "node:buffer";
import process from "node:process";
import { z } from "zod";
import { MARKDOWN_BOUNDARY_SOURCE, MARKDOWN_BOUNDARY_OUTPUT } from "./prepared.ts";
import { ensureDirectory, verifyHash } from "./prepare-claude.ts";
import { replaceThroughStaging } from "./staged-write.ts";
import { useTempDirectory } from "./temp-directory.ts";

const RECIPE = MARKDOWN_BOUNDARY_SOURCE + "recipe.json";

const Recipe = z.object({
  toolchain: z.string().regex(/^\d+\.\d+\.\d+$/),
  compilerCommit: z.string().regex(/^[0-9a-f]{40}$/),
  target: z.literal("wasm32-unknown-unknown"),
  wasmSha256: z.string().regex(/^[0-9a-f]{64}$/),
  moduleSha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export type MarkdownRecipe = z.infer<typeof Recipe>;

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function* readMarkdownRecipe(root: URL): Operation<MarkdownRecipe> {
  const text = yield* readTextFile(new URL(RECIPE, root));
  try {
    return Recipe.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(`${RECIPE} is invalid: ${why(error)}`, { cause: error });
  }
}

function markdownModule(wasm: Uint8Array): string {
  return `export const markdownBoundaryBase64: string = "${Buffer.from(wasm).toString("base64")}";\n`;
}

/**
 * Hold a module to the recipe and hand back the WASM it carries. The bytes are
 * compared and decoded, never evaluated: until this returns they are not trusted.
 */
export function verifyMarkdownModule(
  name: string,
  bytes: Uint8Array,
  recipe: MarkdownRecipe,
): Uint8Array {
  verifyHash(name, bytes, recipe.moduleSha256);
  const [, encoded = ""] = /"([^"]*)"/.exec(Buffer.from(bytes).toString("latin1")) ?? [];
  const wasm = Buffer.from(encoded, "base64");
  if (!Buffer.from(markdownModule(wasm)).equals(bytes)) {
    throw new Error(`${name} is not the generated declaration`);
  }
  verifyHash(`${name} WASM`, wasm, recipe.wasmSha256);
  return wasm;
}

/** Do `work` in a scope of its own, and keep its failure when cleaning up fails too. */
function* reported<T>(work: () => Operation<T>): Operation<T> {
  const failures: unknown[] = [];
  try {
    return yield* scoped(function* () {
      try {
        return yield* work();
      } catch (error) {
        failures.push(error);
        throw error;
      }
    });
  } catch (error) {
    if (failures.length === 0 || failures.includes(error)) {
      throw error;
    }
    throw new Error(`${why(failures[0])}\ncleanup failed too: ${why(error)}`, {
      cause: failures[0],
    });
  }
}

export interface MarkdownRustupCall {
  readonly args: readonly string[];
  readonly cwd: string;
  /** Present during `cargo build`: the private scratch directory holding build artifacts. */
  readonly targetDir?: string;
}

export interface PrepareMarkdownOptions {
  /** Override how `rustup` runs; defaults to `exec("rustup", ...)`. */
  readonly runRustup?: (call: MarkdownRustupCall) => Operation<string>;
  /** Override `CARGO_HOME` for `--remap-path-prefix`. */
  readonly cargoHome?: string;
  /** Override parent directory for the private build target directory. */
  readonly tempDir?: string;
}

export function prepareMarkdownBoundary(
  root: URL,
  output = new URL(MARKDOWN_BOUNDARY_OUTPUT, root),
  options: PrepareMarkdownOptions = {},
): Operation<void> {
  return reported(function* () {
    const recipe = yield* readMarkdownRecipe(root);
    const cwd = resolve(fileURLToPath(new URL(MARKDOWN_BOUNDARY_SOURCE, root)));
    function* rustup(args: string[], targetDir?: string): Operation<string> {
      if (options.runRustup !== undefined) {
        return yield* options.runRustup({ args, cwd, targetDir });
      }
      const result = yield* reported(() => exec("rustup", { cwd, arguments: args }).expect());
      return result.stdout;
    }

    const installed = yield* rustup(["toolchain", "list"]);
    const hasCompiler = installed
      .split("\n")
      .some((line) => line.startsWith(recipe.toolchain + "-"));
    if (!hasCompiler) {
      yield* rustup([
        "toolchain",
        "install",
        recipe.toolchain,
        "--profile",
        "minimal",
        "--no-self-update",
      ]);
    }
    const targets = yield* rustup([
      "target",
      "list",
      "--installed",
      "--toolchain",
      recipe.toolchain,
    ]);
    if (!targets.split(/\s+/).includes(recipe.target)) {
      yield* rustup(["target", "add", "--toolchain", recipe.toolchain, recipe.target]);
    }
    const version = yield* rustup(["run", recipe.toolchain, "rustc", "--version", "--verbose"]);
    if (!version.split(/\r?\n/).includes("commit-hash: " + recipe.compilerCommit)) {
      throw new Error("The Markdown tracker Rust compiler does not match the preparation recipe");
    }

    yield* rustup([
      "run",
      recipe.toolchain,
      "cargo",
      "fetch",
      "--locked",
      "--target",
      recipe.target,
    ]);
    const targetDir = yield* useTempDirectory(
      "xmd-markdown-boundary-",
      options.tempDir === undefined ? {} : { dir: options.tempDir },
    );
    const cargoHome = resolve(
      cwd,
      options.cargoHome ?? process.env.CARGO_HOME ?? join(homedir(), ".cargo"),
    );
    // Panic locations survive stripping and must not contain host cache paths.
    const rustflags = JSON.stringify([
      `--remap-path-prefix=${join(cargoHome, "registry", "src")}=/cargo-registry`,
      `--remap-path-prefix=${cwd}=/markdown-boundary`,
    ]);
    yield* rustup(
      [
        "run",
        recipe.toolchain,
        "cargo",
        "build",
        "--locked",
        "--offline",
        "--release",
        "--target",
        recipe.target,
        "--target-dir",
        targetDir,
        "--config",
        `target.${recipe.target}.rustflags=${rustflags}`,
      ],
      targetDir,
    );
    const wasm = yield* until(
      readFile(join(targetDir, recipe.target, "release", "xmd_markdown_boundary.wasm")),
    );
    verifyHash("Markdown boundary WASM", wasm, recipe.wasmSha256);
    const module = markdownModule(wasm);
    verifyHash("Markdown boundary module", module, recipe.moduleSha256);
    yield* ensureDirectory(fileURLToPath(new URL("./", output)));
    yield* replaceThroughStaging(output, module);
    console.log(`prepared ${fileURLToPath(output)} (${wasm.length} bytes of WASM)`);
  });
}
