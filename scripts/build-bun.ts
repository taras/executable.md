/**
 * Build the browser client or standalone `xmd` binary offline in a separate
 * Bun-prepared checkout.
 *
 * Usage:
 *   bun --no-install --no-env-file scripts/build-bun.ts [--output <path>]
 *   bun --no-install --no-env-file scripts/build-bun.ts --web-only [--out <path>]
 *
 * Imports only built-ins and neutral local modules until cold fixed preflight
 * passes. Installs nothing, downloads nothing, and never rewrites fixed
 * readiness (`node_modules/.xmd-bun-prepared.json`).
 */

import { lstatSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  assertBunPrepared,
  resolveExecutableOutput,
  resolveWebOutput,
} from "./lib/preflight-bun.ts";

const USAGE =
  "usage: bun --no-install --no-env-file scripts/build-bun.ts [--output <path>] | --web-only [--out <path>]";

export type BuildBunCommand =
  | { readonly mode: "full"; readonly rawOutput?: string }
  | { readonly mode: "web-only"; readonly rawOut?: string };

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function parseBuildBunArgs(args: readonly string[]): BuildBunCommand {
  if (args.length === 0) {
    return { mode: "full" };
  }
  if (args[0] === "--web-only") {
    if (args.length === 1) {
      return { mode: "web-only" };
    }
    if (args.length === 3 && args[1] === "--out") {
      const value = args[2]!;
      if (value.trim() === "" || value.startsWith("-")) {
        throw new Error(`arguments: --out requires a non-flag path (${USAGE})`);
      }
      return { mode: "web-only", rawOut: value };
    }
    throw new Error(`arguments: ${USAGE}`);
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
  const { record } = assertBunPrepared({ root });

  if (command.mode === "web-only") {
    const webOut = resolveWebOutput({
      root,
      cwd: process.cwd(),
      rawOut: command.rawOut,
    });
    const helperPath = assertHelperPresent(root, "scripts/lib/build-bun.ts");
    const { main } = await import("effection");
    const { buildBunWeb } = await import(pathToFileURL(helperPath).href);
    const { byteLength } = await import(pathToFileURL(join(root, "scripts/lib/web-client-module.ts")).href);
    await main(function* () {
      const { output, result } = yield* buildBunWeb({
        root: rootUrl,
        bun: record.bunVersion,
        outputPath: webOut.targetPath,
        canonical: webOut.canonical,
      });
      console.log(`generated ${fileURLToPath(output)} (${byteLength(result.module)} bytes)`);
    });
    return;
  }

  const execOut = resolveExecutableOutput({
    root,
    rawOutput: command.rawOutput,
  });
  const canonicalWeb = resolveWebOutput({
    root,
    cwd: process.cwd(),
    rawOut: undefined,
  });
  const helperPath = assertHelperPresent(root, "scripts/lib/build-bun.ts");
  const { main } = await import("effection");
  const { buildBunFull } = await import(pathToFileURL(helperPath).href);
  await main(function* () {
    yield* buildBunFull({
      root: rootUrl,
      bun: record.bunVersion,
      outputPath: execOut.targetPath,
      displayPath: execOut.displayPath,
      canonicalWebPath: canonicalWeb.targetPath,
    });
  });
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(why(error));
    process.exitCode = 1;
  });
}
