/**
 * Build the standalone `xmd` that carries Bun, from the same packaged assets as
 * the Deno release build.
 *
 * Bun bundles every module into one, which gives each of them the entry's
 * `import.meta.url`. Packaged Markdown is located from its own module's URL, so
 * the six `components.md` files would share one address and no document would be
 * where its reader looks. The build therefore states each module's repository
 * path in place of the shared URL and embeds every asset at its repository path.
 */

import { readTextFile } from "@effectionx/fs";
import { createContext, ensure, scoped, until, useScope } from "effection";
import type { Context, Operation } from "effection";
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { EMBEDDED_ASSETS } from "./compile.ts";
import { FileRenames } from "./staged-write.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/**
 * A module only this build sees, at the repository root.
 *
 * Every module's stated path resolves from the entry's URL. Bun 1.4 and later
 * put any entry at the bundle's root; Bun 1.3 puts it at its repository path, so
 * an entry named where it lives sends each lookup beneath `packages/cli/src/`.
 * Naming entries without their directory is no remedy: Bun names the assets by
 * the same template, and six of them are called `components.md`.
 */
const ENTRYPOINT = join(ROOT, "xmd.ts");

/**
 * Every file the ACP workers this executable carries are compiled from, in the
 * order they are hashed.
 *
 * The executable answers for a carried provider itself, and the launch it writes
 * names the worker it expects. Two builds of one release can carry different
 * workers, so the release alone cannot name one: this digest is what does.
 * Listed rather than discovered, because what a worker is compiled from is a
 * fact about this build and not about whatever the bundler happened to reach.
 */
const BRIDGE_WORKERS = [
  "packages/acp/src/bridge-worker.ts",
  "packages/acp/src/claude-bridge.ts",
  "packages/acp/src/codex-bridge.ts",
] as const;

/** The module whose stated program this build replaces with that digest. */
const BRIDGE_PROGRAM_MODULE = join(ROOT, "packages/cli/src/bridge-program.ts");

/** The digest of the worker sources this build compiles. */
export function* bridgeProgram(): Operation<string> {
  const digest = createHash("sha256");
  for (const file of BRIDGE_WORKERS) {
    digest.update(yield* readTextFile(join(ROOT, file)));
  }
  return digest.digest("hex");
}

/**
 * `ctrlc-windows` as a Windows executable can carry it.
 *
 * `@effectionx/process` loads this addon with itself on Windows and stops a
 * child through it, and the addon runs a helper program. The package finds both
 * by a path it computes, which Bun leaves to the disk: the executable would fail
 * before its first line. Named literally, Bun embeds them. Bun writes an addon
 * out to load it, and nothing but this module can write out the helper, which
 * Windows has to start from a real file. The addon waits for the helper to exit,
 * so one call is as long as that file has to last.
 *
 * Windows can refuse to delete a program for a moment after it exits, while a
 * scanner still has it open. `rmSync` takes `maxRetries` and Bun 1.5 ignores it.
 */
export const WINDOWS_CONSOLE_ADDON = `
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const native = require("../dist/x64/ctrlc-windows.node");
const embedded = require("../dist/x64/process-killer.exe");

exports.ctrlc = (pid) => {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code === "ESRCH") {
      return;
    }
    throw error;
  }
  const directory = mkdtempSync(join(tmpdir(), "xmd-ctrlc-"));
  try {
    const helper = join(directory, "process-killer.exe");
    writeFileSync(helper, readFileSync(embedded));
    native.ctrlc(pid, helper);
  } finally {
    for (let retries = 5; ; retries -= 1) {
      try {
        rmSync(directory, { recursive: true, force: true });
        break;
      } catch (error) {
        if (retries === 0) {
          throw error;
        }
        Bun.sleepSync(20);
      }
    }
  }
};
`;

/** One module the bundler asks this build to read. */
interface Module {
  readonly path: string;
}

/** Every embedded file: a directory entry contributes everything beneath it. */
function* embeddedFiles(assets: readonly string[]): Operation<string[]> {
  const files: string[] = [];
  for (const asset of assets) {
    const path = join(ROOT, asset);
    if ((yield* until(stat(path))).isFile()) {
      files.push(path);
      continue;
    }
    for (const entry of yield* until(readdir(path, { recursive: true, withFileTypes: true }))) {
      if (entry.isFile()) {
        files.push(join(entry.parentPath, entry.name));
      }
    }
  }
  return files;
}

/**
 * One module's source with its own URL spelled as its repository path, or
 * nothing when it never asks for one.
 */
function* located(path: string): Operation<{ contents: string; loader: string } | undefined> {
  const source = yield* readTextFile(path);
  if (!source.includes("import.meta.url")) {
    return undefined;
  }
  const module = JSON.stringify(`./${relative(ROOT, path).split(sep).join("/")}`);
  return {
    contents: source.replaceAll("import.meta.url", `new URL(${module}, import.meta.url).href`),
    loader: path.endsWith("x") ? "tsx" : "ts",
  };
}

export interface BunCompileRequest {
  /** Where the executable is written, relative to the repository root or absolute. */
  readonly output: string;
  /** What it carries beside its module graph; every packaged asset by default. */
  readonly assets?: readonly string[];
}

export interface BunStagedCompileRequest extends BunCompileRequest {
  /**
   * Optional pre-publication check run after the staged executable is produced
   * and verified, immediately before renaming it over `output`.
   */
  readonly beforePublish?: () => Operation<void>;
}

export type BunBuildInvoker = (
  options: Record<string, unknown>,
) => Promise<{ success: boolean; logs: unknown[] }>;

function invokeBunBuild(
  options: Record<string, unknown>,
): Promise<{ success: boolean; logs: unknown[] }> {
  const bun: unknown = Reflect.get(globalThis, "Bun");
  if (
    typeof bun !== "object" ||
    bun === null ||
    !("build" in bun) ||
    typeof bun.build !== "function"
  ) {
    throw new Error("the standalone Bun build runs under Bun");
  }
  const buildFn = bun.build;
  return Promise.resolve(buildFn.call(bun, options));
}

/** Test seam for observing or gating the underlying `Bun.build` call. */
export const BunCompileBuilds: Context<BunBuildInvoker> = createContext<BunBuildInvoker>(
  "compile-bun.builds",
  invokeBunBuild,
);

function settled(promise: Promise<unknown>): Operation<void> {
  return until(
    promise.then(
      () => {},
      () => {},
    ),
  );
}

/** Compile one standalone executable for this platform with the running Bun. */
export function compileBun(request: BunCompileRequest): Operation<void> {
  return scoped(function* () {
    const invoke = yield* BunCompileBuilds.expect();

    const entrypoints = [ENTRYPOINT, ...(yield* embeddedFiles(request.assets ?? EMBEDDED_ASSETS))];
    const program = yield* bridgeProgram();
    const scope = yield* useScope();
    let pending: Promise<unknown> = Promise.resolve();
    let activeCallbacks = new Set<Promise<unknown>>();
    let settledBuild = false;
    let loadedModule = false;
    let statedProgram = false;

    // Hold the scope open until Bun.build and any in-flight onLoad callback settle.
    yield* ensure(function* () {
      yield* settled(pending);
      while (activeCallbacks.size > 0) {
        const snapshot = [...activeCallbacks];
        yield* settled(Promise.allSettled(snapshot));
      }
    });

    const track = <T>(work: Promise<T>): Promise<T> => {
      activeCallbacks.add(work);
      return work.finally(() => {
        activeCallbacks.delete(work);
      });
    };

    const started = invoke({
      entrypoints,
      files: { [ENTRYPOINT]: 'import "./packages/cli/src/bun-compiled.ts";' },
      root: ROOT,
      naming: { entry: "[dir]/[name].[ext]", asset: "[dir]/[name].[ext]" },
      loader: { ".md": "file", ".txt": "file", ".exe": "file" },
      compile: {
        outfile: resolve(ROOT, request.output),
        // The directory a person runs `xmd` in configures their project, not
        // the program.
        autoloadDotenv: false,
        autoloadBunfig: false,
        // A selected Plugin's own packages resolve through their manifests.
        autoloadPackageJson: true,
      },
      plugins: [
        {
          name: "repository module locations",
          setup(build: {
            onLoad(
              match: { filter: RegExp },
              load: (module: Module) => Promise<{ contents: string; loader: string } | undefined>,
            ): void;
          }) {
            if (process.platform === "win32") {
              build.onLoad({ filter: /[\\/]ctrlc-windows[\\/]lib[\\/]index\.js$/ }, async () => ({
                contents: WINDOWS_CONSOLE_ADDON,
                loader: "js",
              }));
            }
            build.onLoad({ filter: /\.tsx?$/ }, async ({ path }) => {
              if (settledBuild) {
                return undefined;
              }
              if (path === BRIDGE_PROGRAM_MODULE) {
                statedProgram = true;
                return {
                  contents: `export const BRIDGE_PROGRAM = ${JSON.stringify(program)};\n`,
                  loader: "ts",
                };
              }
              if (path.startsWith(join(ROOT, "packages") + sep) && !path.includes("node_modules")) {
                loadedModule = true;
                return await track(scope.run(() => located(path)));
              }
              return undefined;
            });
          },
        },
      ],
    });
    pending = started;
    const built = yield* until(started);
    settledBuild = true;
    if (!built.success) {
      throw new Error(["the standalone Bun build failed", ...built.logs.map(String)].join("\n"));
    }
    // A build that read this repository's modules and not the one the program is
    // stated in would carry a worker no launch can name. Said here rather than
    // trusted, because the substitution is what the refusal rests on.
    if (loadedModule && !statedProgram) {
      throw new Error("the standalone Bun build stated no program for the workers it carries");
    }
  });
}

function stagedBinaryPath(targetPath: string, platform: string): string {
  const dir = dirname(targetPath);
  const name = basename(targetPath);
  const id = crypto.randomUUID();
  if (platform === "win32") {
    const stem = name.toLowerCase().endsWith(".exe") ? name.slice(0, -4) : name;
    return join(dir, `.${stem}.${id}.staged.exe`);
  }
  return join(dir, `.${name}.${id}.staged`);
}

/**
 * Compile into a unique same-filesystem private sibling, verify the regular
 * nonempty executable and permissions, run any pre-publication check, then
 * rename once over `targetPath` without unlinking any existing target first.
 */
export function compileBunStaged(
  request: BunStagedCompileRequest,
  platform: string = process.platform,
): Operation<string> {
  return scoped(function* () {
    const targetPath = resolve(ROOT, request.output);
    const parentDir = dirname(targetPath);
    const staged = stagedBinaryPath(targetPath, platform);
    const renameFile = yield* FileRenames.expect();

    let pending: Promise<unknown> = Promise.resolve();
    yield* ensure(function* () {
      yield* settled(pending);
      yield* until(rm(staged, { force: true }));
    });

    pending = mkdir(parentDir, { recursive: true });
    yield* until(pending);

    yield* compileBun({
      output: staged,
      ...(request.assets === undefined ? {} : { assets: request.assets }),
    });

    const info = yield* until(lstat(staged));
    if (!info.isFile() || info.size <= 0) {
      throw new Error(`staged executable ${staged} is missing, linked or empty`);
    }
    if (platform !== "win32" && ((info.mode ?? 0) & 0o111) === 0) {
      pending = chmod(staged, (info.mode ?? 0o644) | 0o755);
      yield* until(pending);
    }

    if (request.beforePublish !== undefined) {
      yield* request.beforePublish();
    }

    pending = renameFile(pathToFileURL(staged), pathToFileURL(targetPath));
    yield* until(pending);
    return targetPath;
  });
}
