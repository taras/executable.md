/**
 * Standalone Bun entrypoint — what `scripts/compile-bun.ts` compiles.
 *
 * The executable carries its own entry module, so it relaunches itself with no
 * script path: the executable *is* the command.
 */

import process from "node:process";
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
  carried: {
    codex: () => import("./carried-codex-adapter.ts"),
    claude: () => import("./carried-claude-adapter.ts"),
    "claude-session-start": () => import("./carried-claude-session-start.ts"),
  },
  upgrade: {
    provenance: process.platform === "win32" ? "compiled-windows" : "compiled",
    currentVersion: XMD_VERSION,
    executablePath: process.execPath,
    platform: process.platform,
    architecture: process.arch,
  },
});
