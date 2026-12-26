/**
 * Compile a standalone `xmd` that carries Bun.
 *
 * Usage:
 *   bun --no-install --no-env-file scripts/compile-bun.ts [--output dist/xmd-bun]
 *   bun scripts/compile-bun.ts [--output dist/xmd-bun]    # legacy Deno-prepared worktree
 *
 * Parses arguments and runs cold preflight using built-ins before importing
 * Effection or the compiler. In a Deno-prepared worktree it preserves the
 * existing legacy route; in a Bun-prepared checkout it requires valid fixed
 * readiness and a current canonical Web client, validates documentation, and
 * compiles through staged atomic replacement.
 */

import { lstatSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { assertPrepared } from "./lib/preflight-deno.ts";
import {
  assertBunPrepared,
  assertLegacyBunFloor,
  resolveExecutableOutput,
  selectCompileRoute,
} from "./lib/preflight-bun.ts";

const USAGE = "usage: scripts/compile-bun.ts [--output <path>]";

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function parseCompileBunArgs(args: readonly string[]): { readonly rawOutput?: string } {
  if (args.length === 0) {
    return {};
  }
  if (args.length === 2 && args[0] === "--output") {
    const value = args[1]!;
    if (value.trim() === "" || value.startsWith("-")) {
      throw new Error(`arguments: --output requires a non-flag path (${USAGE})`);
    }
    return { rawOutput: value };
  }
  throw new Error(USAGE);
}

function assertHelperPresent(root: string, rel: string): string {
  const full = join(root, rel);
  try {
    // Cold preflight verifies fixed helper presence before dynamic import.
    // oxlint-disable-next-line local/no-sync-filesystem
    const stat = lstatSync(full);
    if (!stat.isFile()) {
      throw new Error(`${rel} is not a regular file`);
    }
  } catch (error) {
    throw new Error(`missing fixed compile helper ${rel}: ${why(error)}`, { cause: error });
  }
  return full;
}

async function runCli(args: readonly string[]): Promise<void> {
  const { rawOutput } = parseCompileBunArgs(args);
  const rootUrl = new URL("../", import.meta.url);
  const root = fileURLToPath(rootUrl);
  const route = selectCompileRoute(root);

  if (route === "deno") {
    assertLegacyBunFloor();
    assertPrepared(rootUrl);
    const defaultOutput = process.platform === "win32" ? "dist/xmd-bun.exe" : "dist/xmd-bun";
    let output = rawOutput ?? defaultOutput;
    if (process.platform === "win32" && !output.toLowerCase().endsWith(".exe")) {
      output = `${output}.exe`;
    }
    const { main } = await import("effection");
    const { compileBun } = await import(pathToFileURL(join(root, "scripts/lib/compile-bun.ts")).href);
    await main(function* () {
      console.log(`▸ compiling ${output}`);
      yield* compileBun({ output });
    });
    return;
  }

  assertBunPrepared({ root, requireCurrentWeb: true });
  const execOut = resolveExecutableOutput({ root, rawOutput });
  const helperPath = assertHelperPresent(root, "scripts/lib/build-bun.ts");
  const { main } = await import("effection");
  const { compileBunGuarded } = await import(pathToFileURL(helperPath).href);
  await main(function* () {
    yield* compileBunGuarded({
      root: rootUrl,
      outputPath: execOut.targetPath,
      displayPath: execOut.displayPath,
    });
  });
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(why(error));
    process.exitCode = 1;
  });
}
