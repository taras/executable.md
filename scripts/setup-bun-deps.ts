/**
 * Install the locked workspace with Bun, into a checkout that has none.
 *
 * Usage:
 *   bun --no-install scripts/setup-bun-deps.ts [--offline]
 *
 * This is the dependency phase of setup, for a separate fresh checkout that
 * received its generated modules from elsewhere: `ci.yml`'s `standalone-bun`
 * rows. `deno task setup` prepares every other checkout. This one records no
 * prepared state, so a build that asks for it still refuses.
 *
 * It imports only local source and built-ins, and `--no-install` keeps Bun from
 * fetching anything else, so a stale workspace is refused before a package
 * manager runs. `--offline` installs from Bun's package cache alone.
 */

import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  checkBunWorkspaceLock,
  membersParent,
  parseBunLockText,
} from "./lib/bun-workspace-lock.ts";

const BUN_VERSION = "1.5.0";

const INSTALL = ["install", "--frozen-lockfile", "--ignore-scripts", "--linker", "isolated"];

const USAGE = "usage: bun --no-install scripts/setup-bun-deps.ts [--offline]";

/** An install that ended badly, with the status this process should end with. */
class InstallFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function read(root: string, path: string): Buffer {
  try {
    // Validation must finish before any third-party graph is resolved.
    // oxlint-disable-next-line local/no-sync-filesystem
    return readFileSync(join(root, path));
  } catch (error) {
    throw new Error(`${path} cannot be read: ${why(error)}`);
  }
}

function parse(path: string, bytes: Buffer, parser: (text: string) => unknown): unknown {
  try {
    return parser(bytes.toString("utf8"));
  } catch (error) {
    throw new Error(`${path} cannot be parsed: ${why(error)}`);
  }
}

function readManifest(root: string, path: string): unknown {
  return parse(path, read(root, path), JSON.parse);
}

/** What is at `path` itself, links unfollowed, or nothing when it is absent. */
function entryAt(root: string, path: string): Stats | undefined {
  try {
    // Validation must finish before any third-party graph is resolved.
    // oxlint-disable-next-line local/no-sync-filesystem
    return lstatSync(join(root, path));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw new Error(`${path} cannot be read: ${why(error)}`);
  }
}

function childrenOf(root: string, parent: string): string[] {
  try {
    // Validation must finish before any third-party graph is resolved.
    // oxlint-disable-next-line local/no-sync-filesystem
    return readdirSync(join(root, parent)).sort();
  } catch (error) {
    throw new Error(`${parent} cannot be read: ${why(error)}`);
  }
}

/**
 * Every workspace manifest on disk, keyed as `bun.lock` keys them. Read from the
 * directories rather than from the lock, so a member the lock never heard of is
 * found.
 */
export function readWorkspaceManifests(root: string): Map<string, unknown> {
  const rootManifest = readManifest(root, "package.json");
  const manifests = new Map([["", rootManifest]]);
  const parent = membersParent(rootManifest);
  for (const name of childrenOf(root, parent)) {
    const directory = `${parent}/${name}`;
    const candidate = entryAt(root, directory);
    if (candidate?.isSymbolicLink()) {
      throw new Error(`${directory} is a link; a workspace member is a directory of its own`);
    }
    if (!candidate?.isDirectory()) {
      continue;
    }
    const path = `${directory}/package.json`;
    const manifest = entryAt(root, path);
    if (manifest === undefined) {
      continue;
    }
    if (!manifest.isFile()) {
      throw new Error(`${path} is not a regular file`);
    }
    manifests.set(directory, readManifest(root, path));
  }
  return manifests;
}

interface Settled {
  readonly status: number | null;
  readonly signal: string | null;
  readonly error?: Error;
}

type Launch = (
  command: string,
  args: string[],
  options: { cwd: string; stdio: "inherit" },
) => Settled;

/** What went wrong with the install itself, or nothing. */
function installFailure(
  launch: Launch,
  root: string,
  offline: boolean,
): InstallFailure | undefined {
  let settled: Settled;
  try {
    settled = launch(process.execPath, offline ? [...INSTALL, "--offline"] : INSTALL, {
      cwd: root,
      stdio: "inherit",
    });
  } catch (error) {
    return new InstallFailure(`bun install did not start: ${why(error)}`, 1);
  }
  if (settled.error !== undefined) {
    return new InstallFailure(`bun install did not run: ${settled.error.message}`, 1);
  }
  if (settled.status === 0) {
    return undefined;
  }
  if (settled.status === null) {
    return new InstallFailure(`bun install was stopped by ${settled.signal}`, 1);
  }
  const repair = offline
    ? "If a package is missing from the cache, run this setup without --offline in a fresh " +
      "checkout with the same cache first."
    : "Fix the cause above, then run this setup in a fresh checkout.";
  return new InstallFailure(`bun install exited ${settled.status}. ${repair}`, settled.status);
}

function lockDamage(root: string, original: Buffer): string | undefined {
  try {
    return read(root, "bun.lock").equals(original)
      ? undefined
      : "bun.lock changed during the install; discard this checkout";
  } catch (error) {
    return `${why(error)} after the install; discard this checkout`;
  }
}

export interface SetupRequest {
  readonly root: string;
  readonly args: readonly string[];
  /** The Bun running this, when Bun is. */
  readonly bun: string | undefined;
  readonly launch: Launch;
}

/** Refuse a workspace its lock does not describe, then install that lock once. */
export function setupBunDependencies({ root, args, bun, launch }: SetupRequest): void {
  const [flag, ...rest] = args;
  if ((flag !== undefined && flag !== "--offline") || rest.length > 0) {
    throw new Error(USAGE);
  }
  if (bun !== BUN_VERSION) {
    throw new Error(`this setup runs under Bun ${BUN_VERSION}, not ${bun ?? "another runtime"}`);
  }
  const manifests = readWorkspaceManifests(root);
  for (const directory of manifests.keys()) {
    const installed = directory === "" ? "node_modules" : `${directory}/node_modules`;
    if (entryAt(root, installed) !== undefined) {
      throw new Error(
        `${installed} exists. This setup installs into a separate fresh checkout; ` +
          "it never replaces or repairs an installed one.",
      );
    }
  }
  const original = read(root, "bun.lock");
  checkBunWorkspaceLock(parse("bun.lock", original, parseBunLockText), manifests);

  const failure = installFailure(launch, root, flag === "--offline");
  const damage = lockDamage(root, original);
  if (failure !== undefined || damage !== undefined) {
    throw new InstallFailure(
      [failure?.message, damage].filter((line) => line !== undefined).join("\n"),
      failure?.status ?? 1,
    );
  }
}

if (import.meta.main) {
  try {
    setupBunDependencies({
      root: fileURLToPath(new URL("../", import.meta.url)),
      args: process.argv.slice(2),
      bun: process.versions.bun,
      launch: spawnSync,
    });
  } catch (error) {
    console.error(why(error));
    process.exitCode = error instanceof InstallFailure ? error.status : 1;
  }
}
