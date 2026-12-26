/**
 * Guarded offline Web rebuild, full executable build, and compile-only
 * operations for separate Bun-prepared checkouts.
 *
 * Entered dynamically only after cold preflight in `scripts/build-bun.ts` or
 * `scripts/compile-bun.ts` has verified host identity, fixed readiness, and
 * output path constraints.
 */

import { until } from "effection";
import type { Operation } from "effection";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildWebClientWithBun } from "../build-web-client-bun.ts";
import type { BunBundler } from "../build-web-client-bun.ts";
import type { BunHostProbe } from "./bun-host.ts";
import { compileBunStaged } from "./compile-bun.ts";
import {
  computeBunWebInputFingerprint,
  createBunWebReceipt,
  verifyBunPrepared,
  verifyBunWebCurrent,
} from "./prepared-bun.ts";
import { WEB_BUN_RECEIPT } from "./prepared.ts";
import { replaceThroughStaging } from "./staged-write.ts";
import { publishWebClient } from "./web-client-assets.ts";
import type { ClientBuildResult } from "./web-client-assets.ts";
import { byteLength } from "./web-client-module.ts";

/**
 * Load documentation validation on demand rather than at module evaluation so
 * cold setup (`scripts/lib/setup-bun.ts`) and `--web-only` can invoke
 * `buildBunWeb` without pulling in workspace packages that statically import
 * generated fixed modules such as `packages/core/generated/markdown-boundary.ts`.
 */
function* runValidateDocumentation(): Operation<number> {
  const { validateDocumentation } = yield* until(import("../validate-documentation.ts"));
  return yield* validateDocumentation();
}

export interface BuildBunWebOptions {
  readonly root: URL;
  readonly bun: string | undefined;
  readonly outputPath: string;
  readonly canonical: boolean;
  readonly bundler?: BunBundler;
}

/**
 * Rebuild the browser client offline and publish atomically.
 *
 * When `canonical` is true, publishes `packages/web/generated/client-bundle.ts`
 * first and then its separate receipt `packages/web/generated/.bun-client.json`,
 * rechecking editable Web inputs before publication so mid-build edits cannot
 * certify stale bytes. Private `--out` leaves both canonical files untouched.
 */
export function* buildBunWeb(
  options: BuildBunWebOptions,
): Operation<{ readonly output: URL; readonly result: ClientBuildResult }> {
  const rootPath = fileURLToPath(options.root);
  const before = computeBunWebInputFingerprint(rootPath);
  const result = yield* buildWebClientWithBun({
    root: options.root,
    bun: options.bun,
    bundler: options.bundler,
  });
  const after = computeBunWebInputFingerprint(rootPath);
  if (before.inputSha256 !== after.inputSha256) {
    throw new Error("Web client inputs changed while bundling; retry once edits have settled");
  }
  const outputUrl = pathToFileURL(options.outputPath);
  yield* publishWebClient(outputUrl, result.module);
  if (options.canonical) {
    const receipt = createBunWebReceipt(after.inputSha256, result.module);
    const receiptUrl = new URL(WEB_BUN_RECEIPT, options.root);
    yield* replaceThroughStaging(receiptUrl, `${JSON.stringify(receipt, null, 2)}\n`);
  }
  return { output: outputUrl, result };
}

export interface BuildBunFullOptions {
  readonly root: URL;
  readonly bun: string | undefined;
  readonly outputPath: string;
  readonly displayPath: string;
  readonly canonicalWebPath: string;
  readonly bundler?: BunBundler;
  readonly hostProbe?: BunHostProbe;
  readonly assets?: readonly string[];
}

// deno-lint-ignore require-yield
function* verifyCompilePreflight(rootPath: string, hostProbe?: BunHostProbe): Operation<void> {
  verifyBunPrepared({ root: rootPath, hostProbe });
  verifyBunWebCurrent(rootPath);
}

/**
 * Run documentation validation, regenerate canonical Web, recheck fixed and Web
 * currency before compilation and again before publishing the staged executable.
 */
export function* buildBunFull(options: BuildBunFullOptions): Operation<string> {
  const rootPath = fileURLToPath(options.root);
  yield* runValidateDocumentation();
  const { result } = yield* buildBunWeb({
    root: options.root,
    bun: options.bun,
    outputPath: options.canonicalWebPath,
    canonical: true,
    bundler: options.bundler,
  });
  console.log(`generated ${options.canonicalWebPath} (${byteLength(result.module)} bytes)`);
  yield* verifyCompilePreflight(rootPath, options.hostProbe);
  console.log(`▸ compiling ${options.displayPath}`);
  return yield* compileBunStaged({
    output: options.outputPath,
    ...(options.assets === undefined ? {} : { assets: options.assets }),
    beforePublish: () => verifyCompilePreflight(rootPath, options.hostProbe),
  });
}

export interface CompileBunGuardedOptions {
  readonly root: URL;
  readonly outputPath: string;
  readonly displayPath: string;
  readonly hostProbe?: BunHostProbe;
  readonly assets?: readonly string[];
}

/**
 * Compile using the already-current canonical Web module after validating
 * documentation and rechecking fixed readiness and Web currency before
 * compilation and again before publishing the staged executable.
 */
export function* compileBunGuarded(options: CompileBunGuardedOptions): Operation<string> {
  const rootPath = fileURLToPath(options.root);
  yield* runValidateDocumentation();
  yield* verifyCompilePreflight(rootPath, options.hostProbe);
  console.log(`▸ compiling ${options.displayPath}`);
  return yield* compileBunStaged({
    output: options.outputPath,
    ...(options.assets === undefined ? {} : { assets: options.assets }),
    beforePublish: () => verifyCompilePreflight(rootPath, options.hostProbe),
  });
}
