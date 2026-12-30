/**
 * Standalone Bun entrypoint — what `scripts/compile-bun.ts` compiles.
 *
 * The executable carries its own entry module, so it relaunches itself with no
 * script path: the executable *is* the command.
 */

import process from "node:process";
import { runClaudeBridge, runCodexBridge } from "@executablemd/acp/embedded-adapters";
import { BRIDGE_PROGRAM } from "./bridge-program.ts";
import { runBunHost } from "./bun-host.ts";
import { XMD_VERSION } from "./cli.ts";
import type { HelperAssembly } from "@executablemd/git/credential-helper";

const HELPER: HelperAssembly = {
  runtime: "bun-compiled",
  platform: process.platform === "win32" ? "windows" : "unix",
  execPath: process.execPath,
};

/**
 * No release publishes this executable, so the upgrade assembly names no
 * release target and no component. `xmd upgrade` then refuses before it reads
 * a release: every published artifact is the Deno build, and installing one
 * here would silently replace this executable with a different product.
 */
await runBunHost({
  helper: HELPER,
  command: [process.execPath],
  binary: process.execPath,
  // This executable carries no Node, so a carried adapter archive has nothing to
  // run it with here. It answers for those providers itself instead, and the
  // released coordinate, session key and route stay the ones those archives run
  // under.
  // The build is the release and the program: another build of this release
  // carrying another worker answers a different launch, and neither answers the
  // other's. The worker still reports the release, which is what it is.
  bridges: {
    build: `${XMD_VERSION}+${BRIDGE_PROGRAM}`,
    workers: {
      claude: () => runClaudeBridge(XMD_VERSION),
      codex: () => runCodexBridge(XMD_VERSION),
    },
  },
  // A standalone executable, which is the form its upgrade provenance names too.
  // It measures only the turns it answers for itself: a custom carried adapter
  // runs here exactly as it did before this copy carried a worker, and retains
  // usage on the hosts that already collected it.
  usage: { host: "compiled", xmd: { version: XMD_VERSION }, measures: "bridges" },
  upgrade: {
    provenance: process.platform === "win32" ? "compiled-windows" : "compiled",
    currentVersion: XMD_VERSION,
    executablePath: process.execPath,
    platform: process.platform,
    architecture: process.arch,
  },
});
