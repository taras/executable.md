/**
 * Build the @executablemd/web browser client with Deno.
 *
 * Usage:
 *   deno task build:web [--out <path>]
 *
 * Bundles `packages/web/client/main.tsx` with Deno's browser bundler and writes
 * the result, together with the themed stylesheet, into the generated module
 * `packages/web/generated/client-bundle.ts` — gitignored, not a repository
 * source file. A release builds it into the package immediately before
 * packaging (specs/release-process-spec.md); this task exists so the server can
 * serve those bytes and so the test suite can bundle and inspect real output
 * without a tracked artifact to keep in sync.
 *
 * Stylesheet assembly, font embedding and staged publication live in
 * `scripts/lib/web-client-assets.ts`, shared with the native Bun producer
 * (`scripts/build-web-client-bun.ts`).
 *
 * Determinism: under the pinned Deno path, two clean runs produce
 * byte-identical output, which the test suite asserts.
 *
 * A build reads the installed dependencies and writes nothing but its own
 * scratch file and the module it was asked for. Installing them, and recording
 * the one dependency fact the bundle needs, belongs to `deno task deps` — every
 * check in the verification battery reads the same `node_modules` concurrently,
 * so a build that installed or patched anything there would break whichever
 * check happened to be reading (#279).
 *
 * That is enforced by the modes the phases run under, not by anything in this
 * file: automatic node-module management creates `node_modules/.deno` before
 * application code runs, so an assertion here would be too late. The task runs
 * this script with `--node-modules-dir=none --cached-only --frozen`, and the
 * bundler below with `--node-modules-dir=manual --no-remote --frozen` —
 * `manual` being the mode documented as "use the existing local node_modules
 * directory, do not modify it", which is what lets the bundler read the
 * recorded `sideEffects` fact without a build ever writing there. The pinned
 * Deno's `deno bundle` has no `--cached-only`; `--no-remote` and `manual`
 * together keep it off the network, which the offline probe in the suite
 * measures rather than assumes.
 *
 * This builder invokes `deno bundle`; `scripts/build-web-client-bun.ts` is the
 * separate native Bun producer. The shape of the generated module is shared: it
 * is serialized by `scripts/lib/web-client-module.ts`, which every runtime's
 * suite exercises.
 *
 * The bundle carries no `new Function` and no eval path. RJSF's runtime Ajv
 * validator would introduce one, but the client never uses it: schemas are
 * precompiled server-side and the client builds its validator from the
 * precompiled functions through `createPrecompiledValidator`. The only path
 * that still pulls the runtime validator in is `@rjsf/core`'s test-only
 * `getTestRegistry`, reached transitively through the shadcn theme's barrel
 * import. Tree-shaking it out needs one fact the package ships without, which
 * `scripts/lib/side-effect-free.ts` records at setup; a build asserts it and
 * refuses to run without it.
 */

import { ensure, main, scoped, until } from "effection";
import type { Operation } from "effection";
import { exec } from "@effectionx/process";
import { readTextFile, rm } from "@effectionx/fs";
import { fileURLToPath } from "node:url";

import { assertSideEffectFree, sideEffectFreeManifests } from "./lib/side-effect-free.ts";
import {
  assembleWebClient,
  CLIENT_ENTRY,
  type ClientBuildResult,
  OUTPUT_MODULE,
  outputModule,
  publishWebClient,
} from "./lib/web-client-assets.ts";
import { byteLength } from "./lib/web-client-module.ts";

export { type ClientBuildResult, OUTPUT_MODULE, outputModule };

const repoRoot = new URL("../", import.meta.url);
const DENO_NODE_MODULES = new URL("node_modules/", repoRoot);

/** The manifests carrying the fact a build reads — one per installed copy. */
export const SIDE_EFFECT_FREE_MANIFESTS: URL[] = sideEffectFreeManifests(repoRoot);

function* run(command: string, args: string[]): Operation<void> {
  yield* exec(command, { arguments: args, cwd: fileURLToPath(repoRoot) }).expect();
}

/**
 * This bundle can stop making progress under concurrent load, along with the
 * esbuild service it spawns — see denoland/deno#36417. Nothing here retries:
 * the battery's own per-command deadline settles a wedged command once and
 * reports it, so a worsening upstream defect stays visible instead of being
 * absorbed by an attempt count.
 */
function* bundleClient(scratch?: string): Operation<string> {
  return yield* scoped(function* () {
    const output = yield* until(Deno.makeTempFile({ dir: scratch, suffix: ".js" }));
    yield* ensure(() => rm(output));
    yield* run(Deno.execPath(), [
      "bundle",
      "--platform=browser",
      "--minify",
      "--packages=bundle",
      "--node-modules-dir=manual",
      "--no-remote",
      "--frozen",
      "--output",
      output,
      CLIENT_ENTRY,
    ]);
    return yield* readTextFile(output);
  });
}

export interface BuildOptions {
  /**
   * The directory the bundler's scratch file is created in; the system temp
   * directory by default. A test owns a directory of its own so it can show
   * that an interrupted build leaves nothing behind in it.
   */
  scratch?: string;
}

export function* buildWebClient(options: BuildOptions = {}): Operation<ClientBuildResult> {
  yield* assertSideEffectFree(SIDE_EFFECT_FREE_MANIFESTS);
  const clientJs = yield* bundleClient(options.scratch);
  return yield* assembleWebClient(repoRoot, DENO_NODE_MODULES, clientJs);
}

if (import.meta.main) {
  await main(function* (args) {
    const output = outputModule(args, repoRoot);
    const result = yield* buildWebClient();
    // Staged rather than written in place: the runtimes that resolve through
    // this module read it while a build replaces it, and a direct write exposes
    // a truncated file. The rename publishes every byte at once.
    yield* publishWebClient(output, result.module);
    console.log(`generated ${output.pathname} (${byteLength(result.module)} bytes)`);
  });
}
