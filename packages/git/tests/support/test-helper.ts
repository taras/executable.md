import { cliRuntime } from "@executablemd/test-support/launch";
import process from "node:process";
import { fileURLToPath } from "node:url";
import type { HelperAssembly } from "../../src/deno/composition/credential-helper.ts";

/** The source helper assembly for the runtime running the suite. */
export const TEST_HELPER: HelperAssembly = {
  runtime: cliRuntime() === "bun" ? "bun-source" : "source",
  platform: "unix",
  execPath: process.execPath,
  modulePath: fileURLToPath(new URL("./credential-helper-entry.ts", import.meta.url)),
  launcherEnvironment: launcherEnvironment(),
};

/** The nonsecret host paths a source launcher needs to start Deno. */
function launcherEnvironment(): Record<string, string> {
  const carried: Record<string, string> = {};
  for (const name of ["HOME", "DENO_DIR", "XDG_CACHE_HOME", "PATH"]) {
    const value = process.env[name];
    if (value !== undefined && value !== "") {
      carried[name] = value;
    }
  }
  return carried;
}
