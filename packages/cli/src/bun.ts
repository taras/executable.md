/**
 * Bun source entrypoint.
 *
 * Bun runs TypeScript directly, so the invocation is the executable and
 * this module — no permission flags and no loader to carry across.
 */

import { fileURLToPath } from "node:url";
import process from "node:process";
import { runBunHost } from "./bun-host.ts";
import { XMD_VERSION } from "./cli.ts";
import type { HelperAssembly } from "@executablemd/git/credential-helper";

const HELPER: HelperAssembly = {
  runtime: "bun-source",
  platform: process.platform === "win32" ? "windows" : "unix",
  execPath: process.execPath,
  modulePath: fileURLToPath(new URL("./credential-helper-entry.ts", import.meta.url)),
};

/**
 * What `xmd upgrade` may do here: nothing but explain who owns this copy.
 *
 * Bun installed these files and keeps its own record of which version they are,
 * so the answer names the tool that can change both together.
 */
await runBunHost({
  helper: HELPER,
  command: [
    process.execPath,
    ...process.execArgv.filter((option) => !/^--inspect(?:-brk|-wait)?(?:=|$)/.test(option)),
    fileURLToPath(import.meta.url),
  ],
  upgrade: {
    provenance: "bun-source",
    currentVersion: XMD_VERSION,
    executablePath: process.execPath,
    platform: process.platform,
    architecture: process.arch,
  },
});
