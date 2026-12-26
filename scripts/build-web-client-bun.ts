/**
 * Build the @executablemd/web browser client with Bun in a native checkout.
 *
 * Usage:
 *   bun --no-install scripts/build-web-client-bun.ts [--out <path>]
 *
 * This is a low-level native producer probe for separate Bun checkouts
 * (`ci.yml`'s `standalone-bun` rows or a disposable reproduction), and is also
 * invoked by `scripts/setup-bun.ts` and `scripts/build-bun.ts`. `deno task
 * build:web` builds the contributor and release module.
 *
 * It bundles `packages/web/client/main.tsx` in memory with `Bun.build`, passes
 * the tree-shaking fact for the bare `@rjsf/validator-ajv8` import through a
 * build-local plugin instead of rewriting any installed manifest, assembles the
 * stylesheet and embedded fonts directly from `packages/web/node_modules`, and
 * publishes the generated module atomically through
 * `scripts/lib/web-client-assets.ts`. It installs nothing, writes no marker and
 * requires no previously generated Web module.
 */

import { exists } from "@effectionx/fs";
import { ensure, main, scoped, until } from "effection";
import type { Operation } from "effection";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { PREPARED_MARKER } from "./lib/prepared.ts";
import {
  assembleWebClient,
  CLIENT_ENTRY,
  type ClientBuildResult,
  FONT_FACES,
  fontFilePath,
  OUTPUT_MODULE,
  publishWebClient,
  verifyInstalledPackage,
} from "./lib/web-client-assets.ts";
import { byteLength } from "./lib/web-client-module.ts";

const BUN_VERSION = "1.5.0";
const VALIDATOR_NAME = "@rjsf/validator-ajv8";
const VALIDATOR_VERSION = "6.7.1";

const USAGE = "usage: bun --no-install scripts/build-web-client-bun.ts [--out <path>]";

const RECREATE_GUIDANCE =
  "recreate a separate fresh native checkout and install its dependencies with " +
  "`bun --no-install scripts/setup-bun-deps.ts` (do not run that inside a worktree)";

const REQUIRED_LAYOUT_PATHS: readonly string[] = [
  "node_modules/.bun",
  "packages/web/node_modules",
  CLIENT_ENTRY,
  "packages/web/client/theme/mx-brutalist.css",
  "packages/web/node_modules/@rjsf/shadcn/package.json",
  "packages/web/node_modules/@rjsf/shadcn/dist/default.css",
  `packages/web/node_modules/${VALIDATOR_NAME}/package.json`,
  `packages/web/node_modules/${VALIDATOR_NAME}/lib/index.js`,
  `packages/web/node_modules/${VALIDATOR_NAME}/lib/createPrecompiledValidator.js`,
  "packages/web/node_modules/@fontsource/montserrat/package.json",
  "packages/web/node_modules/@fontsource/space-mono/package.json",
  ...FONT_FACES.map((face) => `packages/web/node_modules/${fontFilePath(face)}`),
];

export interface BunBundler {
  build(options: Record<string, unknown>): Promise<unknown>;
  resolveSync(specifier: string, from: string): string;
}

export interface BunWebBuildOptions {
  readonly root: URL;
  readonly bun: string | undefined;
  readonly bundler?: BunBundler;
}

export interface BunWebCommandOptions extends BunWebBuildOptions {
  readonly args: readonly string[];
  readonly cwd: string;
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function settled(promise: Promise<unknown>): Operation<void> {
  return until(
    promise.then(
      () => {},
      () => {},
    ),
  );
}

/**
 * Observe an owned async host call and wait for it to settle on halt so a
 * cancelled build never leaves work running after its scope exits.
 */
function* settledPromise<T>(start: () => Promise<T>): Operation<T> {
  return yield* scoped(function* () {
    let pending: Promise<unknown> = Promise.resolve();
    yield* ensure(() => settled(pending));
    const started = start();
    pending = started;
    return yield* until(started);
  });
}

function liveBunBundler(): BunBundler {
  const bun: unknown = Reflect.get(globalThis, "Bun");
  if (
    typeof bun !== "object" ||
    bun === null ||
    !("build" in bun) ||
    typeof bun.build !== "function" ||
    !("resolveSync" in bun) ||
    typeof bun.resolveSync !== "function"
  ) {
    throw new Error("runtime check: Bun.build and Bun.resolveSync are unavailable");
  }
  const buildFn = bun.build;
  const resolveFn = bun.resolveSync;
  return {
    build: (config) => Promise.resolve(buildFn.call(bun, config)),
    resolveSync: (specifier, from) => {
      const resolved: unknown = resolveFn.call(bun, specifier, from);
      if (typeof resolved !== "string" || resolved.length === 0) {
        throw new Error(`Bun.resolveSync(${specifier}) did not return a path`);
      }
      return resolved;
    },
  };
}

/**
 * Parse command-line arguments strictly: either empty (default output module)
 * or a single `--out <path>` with a nonempty, non-flag path resolved against
 * `cwd`.
 */
export function parseBunWebOutput(args: readonly string[], root: URL, cwd: string): URL {
  if (args.length === 0) {
    return new URL(OUTPUT_MODULE, root);
  }
  if (args.length === 2 && args[0] === "--out") {
    const target = args[1]!;
    if (target.trim().length === 0 || target.startsWith("-")) {
      throw new Error(`arguments: --out requires a non-flag path (${USAGE})`);
    }
    return pathToFileURL(resolve(cwd, target));
  }
  throw new Error(`arguments: ${USAGE}`);
}

function* checkNativeLayout(root: URL): Operation<void> {
  const marker = new URL(PREPARED_MARKER, root);
  if (yield* exists(marker)) {
    throw new Error(
      `layout check: ${fileURLToPath(marker)} exists (Deno-prepared worktree); ${RECREATE_GUIDANCE}`,
    );
  }
  for (const rel of REQUIRED_LAYOUT_PATHS) {
    const full = new URL(rel, root);
    if (!(yield* exists(full))) {
      throw new Error(`layout check: missing ${fileURLToPath(full)}; ${RECREATE_GUIDANCE}`);
    }
  }
}

function* resolveValidatorEntry(
  root: URL,
  webNodeModules: URL,
  bundler: BunBundler,
): Operation<string> {
  const manifestUrl = new URL(`${VALIDATOR_NAME}/package.json`, webNodeModules);
  let manifest: Record<string, unknown>;
  try {
    manifest = yield* verifyInstalledPackage(webNodeModules, VALIDATOR_NAME, VALIDATOR_VERSION);
  } catch (error) {
    throw new Error(`validator check (${fileURLToPath(manifestUrl)}): ${why(error)}`, {
      cause: error,
    });
  }
  if (
    "sideEffects" in manifest &&
    manifest.sideEffects !== undefined &&
    manifest.sideEffects !== false
  ) {
    throw new Error(
      `validator check (${fileURLToPath(manifestUrl)}): conflicting "sideEffects" metadata ` +
        `${JSON.stringify(manifest.sideEffects)} (expected absent or false)`,
    );
  }

  const webDir = fileURLToPath(new URL("packages/web", root));
  let resolvedPath: string;
  try {
    resolvedPath = bundler.resolveSync(VALIDATOR_NAME, webDir);
  } catch (error) {
    throw new Error(`validator check (${VALIDATOR_NAME} from ${webDir}): ${why(error)}`, {
      cause: error,
    });
  }

  const expectedPath = fileURLToPath(new URL(`${VALIDATOR_NAME}/lib/index.js`, webNodeModules));
  const [rootReal, resolvedReal, expectedReal] = [
    yield* until(realpath(fileURLToPath(root))),
    yield* until(realpath(resolvedPath)),
    yield* until(realpath(expectedPath)),
  ];
  const rel = relative(rootReal, resolvedReal);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(
      `validator check (${VALIDATOR_NAME}): resolved outside checkout to ${resolvedReal}`,
    );
  }
  if (resolvedReal !== expectedReal) {
    throw new Error(
      `validator check (${VALIDATOR_NAME}): resolved to ${resolvedReal}, expected ${expectedReal}`,
    );
  }
  return resolvedReal;
}

function* extractClientJs(built: unknown, entryPath: string): Operation<string> {
  if (typeof built !== "object" || built === null) {
    throw new Error(`bundle (${entryPath}): Bun.build returned a non-object result`);
  }
  const logs =
    "logs" in built && Array.isArray(built.logs)
      ? built.logs.map((entry) => String(entry)).join("\n")
      : "";
  if (!("success" in built) || built.success !== true) {
    const detail = logs.length > 0 ? logs : "Bun.build reported failure with no logs";
    throw new Error(`bundle (${entryPath}): ${detail}`);
  }
  if (!("outputs" in built) || !Array.isArray(built.outputs)) {
    throw new Error(`bundle (${entryPath}): Bun.build returned no outputs array`);
  }
  if (built.outputs.length !== 1) {
    const summary = built.outputs
      .map((item) => {
        if (typeof item === "object" && item !== null) {
          const kind = "kind" in item ? String(item.kind) : "unknown";
          const path = "path" in item ? String(item.path) : "unknown";
          return `${kind}:${path}`;
        }
        return typeof item;
      })
      .join(", ");
    throw new Error(
      `bundle (${entryPath}): expected 1 entry-point output, received ${built.outputs.length}` +
        (summary.length > 0 ? ` (${summary})` : ""),
    );
  }

  const artifact: unknown = built.outputs[0];
  if (typeof artifact !== "object" || artifact === null) {
    throw new Error(`bundle (${entryPath}): entry-point output is not an object`);
  }
  if (!("kind" in artifact) || artifact.kind !== "entry-point") {
    const actual = "kind" in artifact ? String(artifact.kind) : "missing";
    throw new Error(
      `bundle (${entryPath}): expected output kind "entry-point", received ${actual}`,
    );
  }
  if ("path" in artifact && typeof artifact.path === "string" && !artifact.path.endsWith(".js")) {
    throw new Error(`bundle (${entryPath}): expected JavaScript output, received ${artifact.path}`);
  }
  if (!("text" in artifact) || typeof artifact.text !== "function") {
    throw new Error(`bundle (${entryPath}): entry-point output has no text() method`);
  }
  const textFn = artifact.text;
  const text = yield* settledPromise(() => Promise.resolve(textFn.call(artifact)));
  if (typeof text !== "string" || text.length === 0) {
    throw new Error(`bundle (${entryPath}): entry-point output is empty`);
  }
  if (
    text.includes("importScripts") ||
    /src\s*=\s*["']https?:/.test(text) ||
    /import\(["']https?:/.test(text) ||
    /fetch\(["']https?:/.test(text) ||
    /^\s*(?:import|export)\b/m.test(text)
  ) {
    throw new Error(
      `bundle (${entryPath}): output contains disallowed external URL or runtime import/export`,
    );
  }
  return text;
}

/**
 * Build the browser client in memory using Bun and assemble the complete module
 * without writing to disk.
 */
export function* buildWebClientWithBun(options: BunWebBuildOptions): Operation<ClientBuildResult> {
  if (options.bun !== BUN_VERSION) {
    throw new Error(
      `runtime check: this build runs under Bun ${BUN_VERSION}, not ${options.bun ?? "another runtime"}`,
    );
  }
  yield* checkNativeLayout(options.root);

  const bundler = options.bundler ?? liveBunBundler();
  const webNodeModules = new URL("packages/web/node_modules/", options.root);
  const validatorEntry = yield* resolveValidatorEntry(options.root, webNodeModules, bundler);
  const entryPath = fileURLToPath(new URL(CLIENT_ENTRY, options.root));

  let built: unknown;
  try {
    built = yield* settledPromise(() =>
      bundler.build({
        entrypoints: [entryPath],
        target: "browser",
        format: "iife",
        packages: "bundle",
        minify: true,
        splitting: false,
        sourcemap: "none",
        env: "disable",
        define: { "process.env.NODE_ENV": '"production"' },
        throw: false,
        plugins: [
          {
            name: "rjsf-validator-ajv8-side-effect-free",
            setup(builder: {
              onResolve(
                match: { filter: RegExp },
                callback: () => { path: string; sideEffects: false },
              ): void;
            }) {
              builder.onResolve({ filter: /^@rjsf\/validator-ajv8$/ }, () => ({
                path: validatorEntry,
                sideEffects: false,
              }));
            },
          },
        ],
      }),
    );
  } catch (error) {
    throw new Error(`bundle (${entryPath}): ${why(error)}`, { cause: error });
  }

  const clientJs = yield* extractClientJs(built, entryPath);
  try {
    return yield* assembleWebClient(options.root, webNodeModules, clientJs);
  } catch (error) {
    throw new Error(`stylesheet assembly (${fileURLToPath(webNodeModules)}): ${why(error)}`, {
      cause: error,
    });
  }
}

/**
 * Run the native Bun Web client build CLI end-to-end: validate arguments, build
 * in memory, publish atomically and return the published URL and result.
 */
export function* runBuildWebClientBun(
  options: BunWebCommandOptions,
): Operation<{ readonly output: URL; readonly result: ClientBuildResult }> {
  const output = parseBunWebOutput(options.args, options.root, options.cwd);
  const result = yield* buildWebClientWithBun(options);
  try {
    yield* publishWebClient(output, result.module);
  } catch (error) {
    throw new Error(`publication (${fileURLToPath(output)}): ${why(error)}`, { cause: error });
  }
  return { output, result };
}

if (import.meta.main) {
  main(function* (args) {
    const { output, result } = yield* runBuildWebClientBun({
      root: new URL("../", import.meta.url),
      args,
      cwd: process.cwd(),
      bun: process.versions.bun,
    });
    console.log(`generated ${fileURLToPath(output)} (${byteLength(result.module)} bytes)`);
  });
}
