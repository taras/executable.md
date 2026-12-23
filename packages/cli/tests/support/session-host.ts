/**
 * Whether the runtime these tests run on is one that owns agent sessions.
 *
 * Read from what the host is rather than from what `xmd` built, so a host that
 * wrongly assembles or wrongly refuses disagrees with it. `getconf` answers for
 * the C library because musl's loader answers to glibc's library name.
 */
import { cliRuntime } from "@executablemd/test-support/launch";
import { exec } from "@effectionx/process";
import type { Operation } from "effection";
import process from "node:process";

export function* ownsSessions(): Operation<boolean> {
  const runtime = cliRuntime();
  if (runtime !== "bun") {
    return runtime === "deno";
  }
  const [major = 0, minor = 0] = (process.versions.bun ?? "").split(".").map(Number);
  if (major < 1 || (major === 1 && minor < 5)) {
    return false;
  }
  if (process.platform === "win32") {
    return process.arch === "x64";
  }
  if (process.platform !== "linux") {
    return process.platform === "darwin";
  }
  return (yield* exec("getconf", { arguments: ["GNU_LIBC_VERSION"] }).join()).code === 0;
}
