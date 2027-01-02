#!/usr/bin/env bun
/**
 * npm-package entrypoint — the module the published `xmd` bin runs, on Bun.
 *
 * The line above is what starts Bun. A package manager links the bin to this
 * file, or writes a Windows shim that reads the same line, and both package
 * builders keep it.
 */

import { fileURLToPath } from "node:url";
import process from "node:process";
import { runBunHost } from "./bun-host.ts";
import { XMD_VERSION } from "./cli.ts";

const ENTRYPOINT = fileURLToPath(import.meta.url);

await runBunHost({
  // This entry answers the helper mode itself. The package carries only what
  // its modules import, and nothing imports `credential-helper-entry.ts`.
  helper: {
    runtime: "bun-source",
    platform: process.platform === "win32" ? "windows" : "unix",
    execPath: process.execPath,
    modulePath: ENTRYPOINT,
  },
  command: [
    process.execPath,
    ...process.execArgv.filter((option) => !/^--inspect(?:-brk|-wait)?(?:=|$)/.test(option)),
    ENTRYPOINT,
  ],
  // npm owns these files: replacing them would leave its record describing a
  // version that is no longer installed.
  upgrade: {
    provenance: "npm-bun",
    currentVersion: XMD_VERSION,
    executablePath: process.execPath,
    platform: process.platform,
    architecture: process.arch,
  },
});
