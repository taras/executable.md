/**
 * XMD's own Claude worker as a process, for cases that speak ACP to it (#1834).
 *
 * The compiled host runs `runClaudeBridge` on its own standard streams once
 * `__xmd-acp-bridge` has named the worker this build carries. This entry does
 * only that, so a case drives the production operation rather than a copy of
 * it, and names the build on the command line the way the host names it.
 */

import { main } from "effection";
import process from "node:process";

import { runClaudeBridge } from "../../src/claude-bridge.ts";

await main(function* () {
  yield* runClaudeBridge(process.argv[2] ?? "0.0.0-test");
});
