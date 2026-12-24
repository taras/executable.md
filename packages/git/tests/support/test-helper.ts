import process from "node:process";
import { fileURLToPath } from "node:url";
import type { HelperAssembly } from "../../src/deno/composition/credential-helper.ts";

/**
 * The helper assembly a suite runs under.
 *
 * Stated here for the same reason an entrypoint states it: what is executing is
 * a fact about the program, and a suite runs from Deno source on this platform.
 */
export const TEST_HELPER: HelperAssembly = {
  runtime: "source",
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
