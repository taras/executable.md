/**
 * Prepare a separate fresh checkout with Bun 1.5.0 alone.
 *
 * Usage:
 *   bun --no-install --no-env-file scripts/setup-bun.ts [--from <dir>]
 *
 * Owns one idle disposable checkout. Never replaces or repairs an installed
 * `node_modules` tree. First invalidates any existing Bun readiness certificate
 * (`node_modules/.xmd-bun-prepared.json`), validates the fresh tree, host,
 * transfer packet (on receiving hosts), lock and manifests, runs one workspace
 * install, validates installed layout before any third-party import, then runs
 * all five producers in order and publishes readiness last.
 */

import { lstatSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import type { Stats } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { verifyBunHost } from "./lib/bun-host.ts";
import { admitTransferPacket } from "./lib/bun-transfer.ts";
import { inspectInstalledBunLayout, snapshotFixedSource } from "./lib/prepared-bun.ts";
import { BUN_PREPARED_MARKER, PREPARED_MARKER } from "./lib/prepared.ts";
import { assertBunLaunchFlags } from "./lib/preflight-bun.ts";
import {
  buildCleanBunEnvironment,
  InstallFailure,
  runJoinedBunInstall,
  validateFreshBunWorkspace,
} from "./setup-bun-deps.ts";

const USAGE = "usage: bun --no-install --no-env-file scripts/setup-bun.ts [--from <dir>]";

const GENERATED_DIRS = [
  "packages/acp/generated",
  "packages/core/generated",
  "packages/cli/generated",
  "packages/web/generated",
];

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function lstatOrNone(path: string): Stats | undefined {
  try {
    // Cold setup validation runs before third-party modules load.
    // oxlint-disable-next-line local/no-sync-filesystem
    return lstatSync(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw new Error(`${path} cannot be inspected: ${why(error)}`, { cause: error });
  }
}

export function parseSetupBunArgs(args: readonly string[]): { readonly fromDir?: string } {
  if (args.length === 0) {
    return {};
  }
  if (args.length === 2 && args[0] === "--from") {
    const value = args[1]!;
    if (value.trim() === "" || value.startsWith("-")) {
      throw new Error(`arguments: --from requires a non-flag directory path (${USAGE})`);
    }
    return { fromDir: resolve(process.cwd(), value) };
  }
  throw new Error(`arguments: ${USAGE}`);
}

function assertCleanRootWithoutLinkedAncestors(root: string): void {
  // Refuse a symbolic link at the checkout root or foreign Deno layout.
  const rootStat = lstatOrNone(root);
  if (rootStat === undefined || !rootStat.isDirectory()) {
    throw new Error(`checkout root ${root} is not a real directory`);
  }
  const nmStat = lstatOrNone(join(root, "node_modules"));
  if (nmStat?.isSymbolicLink()) {
    throw new Error("node_modules is a symbolic link; start in a fresh checkout");
  }
  const denoMarker = lstatOrNone(join(root, PREPARED_MARKER));
  if (denoMarker !== undefined) {
    throw new Error(
      `${PREPARED_MARKER} exists (Deno-prepared worktree). ` +
        "Run Bun setup only in a separate fresh checkout; never inside a Deno worktree.",
    );
  }
  // Ensure scripts/ and packages/ are real directories, not links.
  for (const dir of ["scripts", "packages"]) {
    const stat = lstatOrNone(join(root, dir));
    if (stat === undefined || !stat.isDirectory()) {
      throw new Error(`${dir} is missing or not a real directory`);
    }
  }
}

/**
 * Invalidate `node_modules/.xmd-bun-prepared.json` as the first mutation of any
 * syntactically valid setup request in a non-foreign checkout.
 */
export function invalidateBunReadiness(root: string): boolean {
  const markerPath = join(root, BUN_PREPARED_MARKER);
  const stat = lstatOrNone(markerPath);
  if (stat === undefined) {
    return false;
  }
  if (!stat.isFile()) {
    throw new Error(
      `${BUN_PREPARED_MARKER} is not a regular file; refusing to unlink a link or directory`,
    );
  }
  try {
    // First-mutation invalidation must execute synchronously before any install or import.
    // oxlint-disable-next-line local/no-sync-filesystem
    unlinkSync(markerPath);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw new Error(`failed to invalidate ${BUN_PREPARED_MARKER}: ${why(error)}`, {
      cause: error,
    });
  }
}

function assertNoExistingGeneratedPayloads(root: string): void {
  for (const dir of GENERATED_DIRS) {
    if (lstatOrNone(join(root, dir)) !== undefined) {
      throw new Error(
        `${dir} already exists. Full Bun setup never accepts pre-existing generated payloads; ` +
          "start in a clean checkout (or supply transferred inputs only through --from).",
      );
    }
  }
}

function assertHelperFile(root: string, rel: string): void {
  const full = join(root, rel);
  const stat = lstatOrNone(full);
  if (stat === undefined || !stat.isFile()) {
    throw new Error(`missing fixed setup helper ${rel}`);
  }
}

async function runCli(args: readonly string[]): Promise<void> {
  const { fromDir } = parseSetupBunArgs(args);
  assertBunLaunchFlags();

  const rootUrl = new URL("../", import.meta.url);
  const root = fileURLToPath(rootUrl);
  assertCleanRootWithoutLinkedAncestors(root);

  // First mutation: invalidate any existing Bun certificate before every other check.
  const invalidated = invalidateBunReadiness(root);

  try {
    validateFreshBunWorkspace(root, { checkRootConfig: true });
  } catch (error) {
    const suffix = invalidated
      ? "\nThe previous Bun readiness certificate was invalidated; start in another clean checkout."
      : "";
    throw new Error(`${why(error)}${suffix}`, { cause: error });
  }

  assertNoExistingGeneratedPayloads(root);

  const host = verifyBunHost();
  const transfer = admitTransferPacket({
    root,
    target: host.target,
    fromDir,
  });

  const fixedSourceBeforeInstall = snapshotFixedSource(root);
  const { manifests, lockBytes } = validateFreshBunWorkspace(root, { checkRootConfig: true });

  // Cold install scratch: cleaned up on exit from this phase.
  // oxlint-disable-next-line local/no-sync-filesystem
  const installScratch = mkdtempSync(join(tmpdir(), "xmd-bun-setup-install-"));
  const removeScratch = (): void => {
    try {
      // Cold cleanup before process exit.
      // oxlint-disable-next-line local/no-sync-filesystem
      rmSync(installScratch, { recursive: true, force: true });
    } catch {
      // Best-effort scratch removal.
    }
  };

  const installEnv = buildCleanBunEnvironment(installScratch, process.env);

  try {
    console.log("▸ installing locked workspace dependencies with Bun");
    await runJoinedBunInstall({
      root,
      executable: host.executable,
      env: installEnv,
      lockBytes,
    });
  } finally {
    removeScratch();
  }

  // Immediately verify installed layout before importing Effection or any third-party module.
  inspectInstalledBunLayout(root, host, manifests);

  // Confirm fixed helper identity before dynamically loading Effection operations.
  const helperRel = "scripts/lib/setup-bun.ts";
  const helperSnapshot = snapshotFixedSource(root);
  if (helperSnapshot[helperRel] !== fixedSourceBeforeInstall[helperRel]) {
    throw new Error(`${helperRel} changed during workspace installation`);
  }
  assertHelperFile(root, helperRel);
  const effectionEntry = join(root, "node_modules", "effection", "package.json");
  if (lstatOrNone(effectionEntry) === undefined) {
    throw new Error("effection is missing after workspace installation");
  }

  const { main } = await import("effection");
  const { runFullBunSetup } = await import(pathToFileURL(join(root, helperRel)).href);
  await main(() =>
    runFullBunSetup({
      root: rootUrl,
      host,
      transfer,
      fixedSourceBeforeInstall,
      environment: process.env,
    }),
  );
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(why(error));
    process.exitCode = error instanceof InstallFailure ? error.status : 1;
  });
}
