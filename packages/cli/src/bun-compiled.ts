/**
 * Standalone Bun entrypoint — what `scripts/compile-bun.ts` compiles.
 *
 * The executable carries its own entry module, so it relaunches itself with no
 * script path: the executable *is* the command.
 */

import process from "node:process";
import { runCodexBridge } from "@executablemd/acp/embedded-adapters";
import { runBunHost } from "./bun-host.ts";
import { XMD_VERSION } from "./cli.ts";

/**
 * No release publishes this executable, so the upgrade assembly names no
 * release target and no component. `xmd upgrade` then refuses before it reads
 * a release: every published artifact is the Deno build, and installing one
 * here would silently replace this executable with a different product.
 */
await runBunHost({
  command: [process.execPath],
  binary: process.execPath,
  // This executable carries no Node, so the carried Codex archive has nothing to
  // run it with here. It answers for Codex itself instead, and the released
  // coordinate, session key and route stay the ones that archive runs under.
  bridges: { build: XMD_VERSION, workers: { codex: () => runCodexBridge(XMD_VERSION) } },
  upgrade: {
    provenance: process.platform === "win32" ? "compiled-windows" : "compiled",
    currentVersion: XMD_VERSION,
    executablePath: process.execPath,
    platform: process.platform,
    architecture: process.arch,
  },
});
