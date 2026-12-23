/**
 * Print which release target this machine is and which Bun runs on it, and
 * refuse a machine or a Bun other than the ones named.
 *
 * Usage:
 *   bun scripts/record-bun-host.ts <release target> <bun version>
 *
 * A CI row names its target and its runner separately. Without this, a runner
 * label that moved to another architecture, or a Bun running translated under
 * Rosetta, would report one target's result under another's name.
 */

import { exec, Stdio } from "@effectionx/process";
import { exit, main } from "effection";
import type { Operation } from "effection";
import { cpus, release } from "node:os";
import process from "node:process";

import { releaseTargetFor } from "../packages/cli/src/release-targets.ts";

const USAGE = "usage: scripts/record-bun-host.ts <release target> <bun version>";

function* answer(command: string, ...args: string[]): Operation<string> {
  const result = yield* exec(command, { arguments: args }).expect();
  return result.stdout.trim();
}

/** The system a standalone executable links against: macOS itself, or glibc. */
function* system(): Operation<string> {
  return process.platform === "darwin"
    ? `macOS ${yield* answer("sw_vers", "-productVersion")}`
    : yield* answer("getconf", "GNU_LIBC_VERSION");
}

function* translated(): Operation<boolean> {
  if (process.platform !== "darwin") {
    return false;
  }
  // An Intel Mac has no such setting, and `sysctl` fails for it.
  const result = yield* exec("sysctl", { arguments: ["-n", "sysctl.proc_translated"] }).join();
  return result.stdout.trim() === "1";
}

main(function* (args) {
  const [target, version, ...rest] = args;
  if (target === undefined || version === undefined || rest.length > 0) {
    console.error(USAGE);
    yield* exit(1);
    return;
  }
  yield* Stdio.around({ *stdout() {}, *stderr() {} });
  const host = releaseTargetFor(process.platform, process.arch)?.target ?? "no release target";
  const bun = process.versions.bun ?? "none";
  const emulated = yield* translated();
  console.log(
    [
      `target:  ${target}`,
      `host:    ${host}${emulated ? " (translated by Rosetta)" : ""}`,
      `system:  ${yield* system()}, kernel ${release()}`,
      `cpu:     ${cpus()[0]?.model ?? "unknown"}`,
      `bun:     ${bun} at ${process.execPath}`,
    ].join("\n"),
  );
  if (host !== target || emulated || bun !== version) {
    yield* exit(1, `this is not ${target} running Bun ${version} natively`);
  }
});
