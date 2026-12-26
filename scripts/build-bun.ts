/**
 * Build the standalone `xmd` binary offline in a separate Bun-prepared checkout.
 *
 * Usage:
 *   bun --no-install --no-env-file scripts/build-bun.ts [--output <path>]
 *
 * Imports only built-ins and neutral local modules until cold fixed preflight
 * passes. Installs nothing, downloads nothing, and never rewrites fixed
 * readiness (`node_modules/.xmd-bun-prepared.json`).
 */

import { lstatSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { assertBunPrepared, resolveExecutableOutput } from "./lib/preflight-bun.ts";

const USAGE = "usage: bun --no-install --no-env-file scripts/build-bun.ts [--output <path>]";

export interface BuildBunCommand {
  readonly mode: "full";
  readonly rawOutput?: string;
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function parseBuildBunArgs(args: readonly string[]): BuildBunCommand {
  if (args.length === 0) {
    return { mode: "full" };
  }
  if (args.length === 2 && args[0] === "--output") {
    const value = args[1]!;
    if (value.trim() === "" || value.startsWith("-")) {
      throw new Error(`arguments: --output requires a non-flag path (${USAGE})`);
    }
    return { mode: "full", rawOutput: value };
  }
  throw new Error(`arguments: ${USAGE}`);
}

function assertHelperPresent(root: string, rel: string): string {
  const full = join(root, rel);
  try {
    // Cold preflight verifies fixed helper presence before dynamic import.
    // oxlint-disable-next-line local/no-sync-filesystem
    const stat = lstatSync(full);
    if (!stat.isFile()) {
      throw new Error(`${rel} is not a regular file`);
    }
  } catch (error) {
    throw new Error(`missing fixed build helper ${rel}: ${why(error)}`, { cause: error });
  }
  return full;
}

async function runCli(args: readonly string[]): Promise<void> {
  const command = parseBuildBunArgs(args);
  const rootUrl = new URL("../", import.meta.url);
  const root = fileURLToPath(rootUrl);

  // Run complete cold preflight before validating/touching outputs or loading Effection.
  assertBunPrepared({ root });

  const execOut = resolveExecutableOutput({
    root,
    rawOutput: command.rawOutput,
  });
  assertHelperPresent(root, "scripts/lib/build-bun.ts");
  const { main } = await import("effection");
  const { buildBunFull } = await import("./lib/build-bun.ts");
  await main(function* () {
    yield* buildBunFull({
      root: rootUrl,
      outputPath: execOut.targetPath,
      displayPath: execOut.displayPath,
    });
  });
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(why(error));
    process.exitCode = 1;
  });
}
