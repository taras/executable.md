/**
 * Guarded offline full executable build and compile-only operations for
 * separate Bun-prepared checkouts.
 *
 * Entered dynamically only after cold preflight in `scripts/build-bun.ts` or
 * `scripts/compile-bun.ts` has verified host identity, fixed readiness, and
 * output path constraints.
 */

import { until } from "effection";
import type { Operation } from "effection";
import { fileURLToPath } from "node:url";

import type { BunHostProbe } from "./bun-host.ts";
import { compileBunStaged } from "./compile-bun.ts";
import { verifyBunPrepared } from "./prepared-bun.ts";

/**
 * Load documentation validation on demand rather than at module evaluation so
 * importing this module does not eagerly pull in workspace packages that
 * statically import generated fixed modules such as
 * `packages/core/generated/markdown-boundary.ts`.
 */
function* runValidateDocumentation(): Operation<number> {
  const { validateDocumentation } = yield* until(import("../validate-documentation.ts"));
  return yield* validateDocumentation();
}

export interface BuildBunFullOptions {
  readonly root: URL;
  readonly outputPath: string;
  readonly displayPath: string;
  readonly hostProbe?: BunHostProbe;
  readonly assets?: readonly string[];
}

// deno-lint-ignore require-yield
function* verifyCompilePreflight(rootPath: string, hostProbe?: BunHostProbe): Operation<void> {
  verifyBunPrepared({ root: rootPath, hostProbe });
}

/**
 * Run documentation validation, recheck fixed readiness before compilation and
 * again before publishing the staged executable.
 */
export function* buildBunFull(options: BuildBunFullOptions): Operation<string> {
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

export interface CompileBunGuardedOptions {
  readonly root: URL;
  readonly outputPath: string;
  readonly displayPath: string;
  readonly hostProbe?: BunHostProbe;
  readonly assets?: readonly string[];
}

/**
 * Validate documentation and compile after rechecking fixed readiness before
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
