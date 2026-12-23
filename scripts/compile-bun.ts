/**
 * Compile a standalone `xmd` that carries Bun.
 *
 * Usage:
 *   bun scripts/compile-bun.ts [--output dist/xmd-bun]
 *
 * It builds beside the release rather than in place of it: `deno task build`
 * and `release.yml` still produce every published executable.
 */

import { exit, main } from "effection";

import { compileBun } from "./lib/compile-bun.ts";
import { assertPrepared } from "./lib/preflight-deno.ts";

const USAGE = "usage: scripts/compile-bun.ts [--output <path>]";

main(function* (args) {
  const [flag, output = "dist/xmd-bun", ...rest] = args;
  if ((flag !== undefined && flag !== "--output") || args.length === 1 || rest.length > 0) {
    console.error(USAGE);
    yield* exit(1);
    return;
  }
  assertPrepared(new URL("../", import.meta.url));
  console.log(`▸ compiling ${output}`);
  yield* compileBun({ output });
});
