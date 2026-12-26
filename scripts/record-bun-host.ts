/**
 * Print which release target this machine is and which Bun runs on it, and
 * refuse a machine or a Bun other than the ones named.
 *
 * Usage:
 *   bun scripts/record-bun-host.ts <release target> <bun version>
 *
 * A CI row names its target and its runner separately. Without this, a runner
 * label that moved to another architecture, or a Bun its system translates, would
 * report one target's result under another's name.
 */

import process from "node:process";

import { inspectBunHost } from "./lib/bun-host.ts";

const USAGE = "usage: scripts/record-bun-host.ts <release target> <bun version>";

if (import.meta.main) {
  const [target, version, ...rest] = process.argv.slice(2);
  if (target === undefined || version === undefined || rest.length > 0) {
    console.error(USAGE);
    process.exit(1);
  }
  try {
    const report = inspectBunHost();
    const host = report.host?.target ?? "no release target";
    const bun = report.bun ?? "none";
    console.log(
      [
        `target:  ${target}`,
        `host:    ${host}${report.translated ? " (translated)" : ""}`,
        `system:  ${report.system}, kernel ${report.kernel}`,
        `cpu:     ${report.cpu}`,
        `bun:     ${bun} at ${report.executable}`,
      ].join("\n"),
    );
    if (host !== target || report.translated || bun !== version) {
      console.error(`this is not ${target} running Bun ${version} natively`);
      process.exit(1);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
