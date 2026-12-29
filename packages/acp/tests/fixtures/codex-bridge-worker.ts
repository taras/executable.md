/**
 * XMD's own Codex worker as a process, for cases that speak ACP to it (#1834).
 *
 * The compiled host runs `runCodexBridge` on its own standard streams once
 * `__xmd-acp-bridge` has named the worker this build carries. This entry does
 * only that, so a case drives the production operation rather than a copy of
 * it, and names the build on the command line the way the host names it.
 */

import { main } from "effection";
import process from "node:process";

import { runCodexBridge } from "../../src/codex-bridge.ts";

await main(function* () {
  // The build, then what the launch named the worker for — the two the compiled
  // host hands `runCodexBridge` once `adapterBridgeProgram` has read them off
  // the internal launch. A launch naming nothing runs an ordinary session's
  // preset, whatever this process inherited in its environment.
  yield* runCodexBridge(
    process.argv[2] ?? "0.0.0-test",
    process.argv[3] === "diagnostic" ? "diagnostic" : "ordinary",
  );
});
