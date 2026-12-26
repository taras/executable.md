/**
 * Shared non-following state snapshot and comparison helpers for Bun setup and
 * concurrency proofs (`F7`), reusing `tracked.ts`, `tracked-fingerprint.ts` and
 * `prepared-state.ts` semantics without Deno cache discovery.
 */

import { lstat, readdir } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { scoped, sleep, until } from "effection";
import type { Operation } from "effection";
import { readlink } from "node:fs/promises";
import { join } from "node:path";

import { digest, FileReads, YIELD_EVERY } from "../lib/prepared-state.ts";
import type { ReadFile } from "../lib/prepared-state.ts";
import { compareTracked, parseStageRecords, UnsupportedEntryError } from "../lib/tracked.ts";
import type { TrackedEntry, TrackedRecord, TrackedState } from "../lib/tracked.ts";
import { describeEntry, isNotFound } from "../lib/tracked-fingerprint.ts";

export type TrackedSource =
  | { readonly kind: "git-checkout" }
  | { readonly kind: "git-tree"; readonly sourceRepo: string; readonly tree: string };

export interface BunCheckoutSnapshot {
  readonly tracked: TrackedState;
  readonly locks: ReadonlyMap<string, TrackedEntry>;
  readonly treeEntries: readonly string[];
  readonly fixedOutputEntries: readonly string[];
  readonly setupCacheEntries: readonly string[];
  readonly offlineCacheEntries: readonly string[];
}

const LOCK_FILES = ["bun.lock", "deno.lock", "pnpm-lock.yaml"] as const;

const FIXED_OUTPUT_ROOTS = [
  "packages/acp/generated",
  "packages/core/generated",
  "packages/cli/generated",
] as const;

function* runGitStdout(cwd: string, args: readonly string[]): Operation<string> {
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  return yield* scoped(function* () {
    const child = yield* exec("git", {
      arguments: ["--no-replace-objects", ...args],
      cwd,
    });
    yield* child.around({
      *stdout([bytes]) {
        chunks.push(decoder.decode(bytes, { stream: true }));
      },
      *stderr() {},
    });
    const status = yield* child.join();
    if (status.code !== 0) {
      throw new Error(`git ${args.join(" ")} in ${cwd} exited ${String(status.code)}`);
    }
    return chunks.join("");
  });
}

function parseTreeRecords(output: string): TrackedRecord[] {
  const records: TrackedRecord[] = [];
  for (const field of output.split("\0")) {
    if (field.length === 0) {
      continue;
    }
    const tab = field.indexOf("\t");
    if (tab < 0) {
      throw new UnsupportedEntryError(`git ls-tree emitted a record with no path: ${field}`);
    }
    const [mode, type, oid] = field.slice(0, tab).split(" ");
    const path = field.slice(tab + 1);
    if (mode === undefined || type === undefined || oid === undefined) {
      throw new UnsupportedEntryError(`git ls-tree emitted incomplete metadata for ${path}`);
    }
    if (mode === "160000" || type !== "blob") {
      throw new UnsupportedEntryError(`${path} is unsupported (${mode} ${type})`);
    }
    records.push({ mode, oid, path });
  }
  return records;
}

function* snapshotTracked(
  root: string,
  source: TrackedSource,
  read: ReadFile,
): Operation<TrackedState> {
  const records =
    source.kind === "git-checkout"
      ? parseStageRecords(yield* runGitStdout(root, ["ls-files", "--stage", "-z"]))
      : parseTreeRecords(
          yield* runGitStdout(source.sourceRepo, ["ls-tree", "-r", "-z", source.tree]),
        );
  const entries = new Map<string, TrackedEntry>();
  for (const [position, record] of records.entries()) {
    entries.set(record.path, yield* describeEntry(root, record.path, read));
    if (position % YIELD_EVERY === YIELD_EVERY - 1) {
      yield* sleep(0);
    }
  }
  return entries;
}

function* existsUnfollowed(path: string): Operation<boolean> {
  try {
    yield* lstat(path);
    return true;
  } catch (error) {
    if (isNotFound(error)) {
      return false;
    }
    throw error;
  }
}

/**
 * Walk `roots` without following symlinks, recording every directory, link
 * target, regular file mode and SHA-256 digest (`prepared-state.ts` semantics).
 */
export function* walkUnfollowedRoots(
  roots: Readonly<Record<string, string>>,
  read: ReadFile,
): Operation<string[]> {
  const entries: string[] = [];
  let covered = 0;

  function* walk(label: string, dirPath: string): Operation<void> {
    const names = (yield* readdir(dirPath)).sort();
    for (const name of names) {
      if (++covered % YIELD_EVERY === 0) {
        yield* sleep(0);
      }
      const fullPath = join(dirPath, name);
      const relLabel = `${label}/${name}`;
      const info = yield* lstat(fullPath);
      const mode = (info.mode ?? 0) & 0o777;
      if (info.isSymbolicLink()) {
        entries.push(`${relLabel} ${mode} link ${yield* until(readlink(fullPath))}`);
        continue;
      }
      if (info.isDirectory()) {
        entries.push(`${relLabel} ${mode} dir`);
        yield* walk(relLabel, fullPath);
        continue;
      }
      entries.push(`${relLabel} ${mode} file ${digest(yield* read(fullPath))}`);
    }
  }

  for (const [label, dirPath] of Object.entries(roots).sort(([a], [b]) => a.localeCompare(b))) {
    const present = yield* existsUnfollowed(dirPath);
    entries.push(`${label} ${present ? "present" : "absent"}`);
    if (!present) {
      continue;
    }
    const info = yield* lstat(dirPath);
    const mode = (info.mode ?? 0) & 0o777;
    if (info.isSymbolicLink()) {
      entries.push(`${label} ${mode} link ${yield* until(readlink(dirPath))}`);
      continue;
    }
    if (info.isDirectory()) {
      entries.push(`${label} ${mode} dir`);
      yield* walk(label, dirPath);
      continue;
    }
    entries.push(`${label} ${mode} file ${digest(yield* read(dirPath))}`);
  }
  entries.sort();
  return entries;
}

function* discoverNodeModulesRoots(root: string): Operation<Record<string, string>> {
  const roots: Record<string, string> = { node_modules: join(root, "node_modules") };
  const packagesDir = join(root, "packages");
  if (yield* existsUnfollowed(packagesDir)) {
    const pkgInfo = yield* lstat(packagesDir);
    if (pkgInfo.isDirectory()) {
      for (const name of (yield* readdir(packagesDir)).sort()) {
        const memberNm = join(packagesDir, name, "node_modules");
        roots[`packages/${name}/node_modules`] = memberNm;
      }
    }
  }
  return roots;
}

export interface SnapshotBunCheckoutOptions {
  readonly root: string;
  readonly trackedSource: TrackedSource;
  readonly setupCacheDir: string;
  readonly offlineCacheDir: string;
}

/**
 * Snapshot every invariant a guarded offline Bun build must leave untouched:
 * tracked files, locks, root and member `node_modules` (including `.bun` store,
 * links, modes and `.xmd-bun-prepared.json`), fixed generated outputs, and both
 * Bun cache directories.
 */
export function* snapshotBunCheckout(
  options: SnapshotBunCheckoutOptions,
): Operation<BunCheckoutSnapshot> {
  const read = yield* FileReads.expect();
  const tracked = yield* snapshotTracked(options.root, options.trackedSource, read);
  const locks = new Map<string, TrackedEntry>();
  for (const lockFile of LOCK_FILES) {
    locks.set(lockFile, yield* describeEntry(options.root, lockFile, read));
  }
  const nodeModulesRoots = yield* discoverNodeModulesRoots(options.root);
  const treeEntries = yield* walkUnfollowedRoots(nodeModulesRoots, read);

  const fixedRoots: Record<string, string> = {};
  for (const rel of FIXED_OUTPUT_ROOTS) {
    fixedRoots[rel] = join(options.root, rel);
  }
  const fixedOutputEntries = yield* walkUnfollowedRoots(fixedRoots, read);
  const setupCacheEntries = yield* walkUnfollowedRoots({ setupCache: options.setupCacheDir }, read);
  const offlineCacheEntries = yield* walkUnfollowedRoots(
    { offlineCache: options.offlineCacheDir },
    read,
  );

  return {
    tracked,
    locks,
    treeEntries,
    fixedOutputEntries,
    setupCacheEntries,
    offlineCacheEntries,
  };
}

function diffEntries(label: string, before: readonly string[], after: readonly string[]): string[] {
  const prev = new Set(before);
  const next = new Set(after);
  const removed = before.filter((entry) => !next.has(entry));
  const added = after.filter((entry) => !prev.has(entry));
  if (removed.length === 0 && added.length === 0) {
    return [];
  }
  return [
    `${label}: ${removed.length} removed, ${added.length} added\n  ${[
      ...removed.slice(0, 3),
      ...added.slice(0, 3),
    ].join("\n  ")}`,
  ];
}

/** Compare two Bun checkout snapshots, naming every category that moved. */
export function compareBunCheckoutSnapshots(
  before: BunCheckoutSnapshot,
  after: BunCheckoutSnapshot,
): string[] {
  const moved: string[] = [];
  for (const change of compareTracked(before.tracked, after.tracked)) {
    moved.push(`tracked: ${change}`);
  }
  for (const change of compareTracked(before.locks, after.locks)) {
    moved.push(`lock: ${change}`);
  }
  moved.push(...diffEntries("node_modules", before.treeEntries, after.treeEntries));
  moved.push(...diffEntries("fixedOutputs", before.fixedOutputEntries, after.fixedOutputEntries));
  moved.push(...diffEntries("setupCache", before.setupCacheEntries, after.setupCacheEntries));
  moved.push(...diffEntries("offlineCache", before.offlineCacheEntries, after.offlineCacheEntries));
  return moved;
}
