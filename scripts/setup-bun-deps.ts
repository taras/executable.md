/**
 * Install the locked workspace with Bun, into a checkout that has none.
 *
 * Usage:
 *   bun --no-install scripts/setup-bun-deps.ts [--offline]
 *
 * This is the dependency phase of setup, for a separate fresh checkout that
 * received its generated modules from elsewhere: `ci.yml`'s `standalone-bun`
 * rows, or a disposable reproduction of one. `main-health.yml`'s Bun jobs run it
 * too and need no generated module. For a complete Bun-only checkout use
 * `scripts/setup-bun.ts`; `deno task setup` prepares contributor worktrees.
 * This command records no prepared state, so a build that asks for it still
 * refuses.
 *
 * It imports only local source and built-ins, and `--no-install` keeps Bun from
 * fetching anything else, so a stale workspace is refused before a package
 * manager runs. `--offline` installs from Bun's package cache alone.
 */

import { spawn, spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  checkBunWorkspaceLock,
  membersParent,
  parseBunLockText,
} from "./lib/bun-workspace-lock.ts";

export const BUN_VERSION = "1.5.0";

export const BUN_INSTALL_ARGS = [
  "install",
  "--frozen-lockfile",
  "--ignore-scripts",
  "--linker",
  "isolated",
];

const USAGE = "usage: bun --no-install scripts/setup-bun-deps.ts [--offline]";

const KEPT_ENV = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "LANG",
  "LC_ALL",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
]);

/** Conflicting lock/config filenames that would alter Bun resolution. */
const FORBIDDEN_ROOT_CONFIGS = [
  "bun.lockb",
  ".bunfig.toml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
];

/** An install that ended badly, with the status this process should end with. */
export class InstallFailure extends Error {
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
export function entryAt(root: string, path: string): Stats | undefined {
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

/**
 * Verify root configuration files (`bunfig.toml`, `.npmrc`) contain no settings
 * that conflict with isolated, frozen, script-disabled Bun setup, and reject
 * alternate lock or config files that change resolution.
 */
export function checkRootResolutionConfig(root: string): void {
  for (const forbidden of FORBIDDEN_ROOT_CONFIGS) {
    if (entryAt(root, forbidden) !== undefined) {
      throw new Error(
        `conflicting root lock/config file ${forbidden} is present; remove it before Bun setup`,
      );
    }
  }
  const bunfigStat = entryAt(root, "bunfig.toml");
  if (bunfigStat !== undefined) {
    if (!bunfigStat.isFile()) {
      throw new Error("bunfig.toml is not a regular file");
    }
    const text = read(root, "bunfig.toml").toString("utf8");
    const forbiddenBunfig = [
      /^\s*preload\s*=/m,
      /^\s*auto\s*=/m,
      /^\s*linker\s*=/m,
      /^\s*production\s*=/m,
      /^\s*dev\s*=/m,
      /^\s*optional\s*=/m,
      /^\s*peer\s*=/m,
      /^\s*frozenLockfile\s*=/m,
      /^\s*saveTextLockfile\s*=/m,
      /^\s*registry\s*=/m,
      /^\s*\[install\.cache\]/m,
      /^\s*\[install\.lockfile\]/m,
    ];
    for (const pattern of forbiddenBunfig) {
      if (pattern.test(text)) {
        throw new Error(`bunfig.toml contains a conflicting setting matching ${pattern.source}`);
      }
    }
  }
  const npmrcStat = entryAt(root, ".npmrc");
  if (npmrcStat !== undefined) {
    if (!npmrcStat.isFile()) {
      throw new Error(".npmrc is not a regular file");
    }
    const text = read(root, ".npmrc").toString("utf8");
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line === "" || line.startsWith("#") || line.startsWith(";")) {
        continue;
      }
      if (
        line === "strict-peer-dependencies=false" ||
        line === "@jsr:registry=https://npm.jsr.io"
      ) {
        continue;
      }
      throw new Error(`.npmrc contains an unsupported setting: ${line}`);
    }
  }
}

/**
 * Build a clean environment for Bun workspace installation with private home,
 * config, cache and temp directories, keeping required OS variables, native
 * PATH and explicit proxy/CA settings while stripping NODE_PATH, JS options,
 * package-manager overrides and toolchain variables.
 */
export function buildCleanBunEnvironment(
  scratch: string,
  inherited: Readonly<Record<string, string | undefined>>,
  options: { readonly bunCacheDir?: string } = {},
): Record<string, string> {
  const dirs = {
    home: join(scratch, "home"),
    config: join(scratch, "config"),
    xdgCache: join(scratch, "xdg-cache"),
    bunCache: options.bunCacheDir ?? join(scratch, "bun-cache"),
    tmp: join(scratch, "tmp"),
  };
  for (const dir of Object.values(dirs)) {
    // Cold setup creates private directories before spawning the installer.
    // oxlint-disable-next-line local/no-sync-filesystem
    mkdirSync(dir, { recursive: true });
  }
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(inherited)) {
    if (value !== undefined && KEPT_ENV.has(name.toUpperCase())) {
      kept[name] = value;
    }
  }
  return {
    ...kept,
    HOME: dirs.home,
    USERPROFILE: dirs.home,
    APPDATA: dirs.config,
    LOCALAPPDATA: dirs.xdgCache,
    XDG_CONFIG_HOME: dirs.config,
    XDG_CACHE_HOME: dirs.xdgCache,
    BUN_INSTALL_CACHE_DIR: dirs.bunCache,
    TMPDIR: dirs.tmp,
    TEMP: dirs.tmp,
    TMP: dirs.tmp,
    GIT_CONFIG_NOSYSTEM: "1",
  };
}

export interface Settled {
  readonly status: number | null;
  readonly signal: string | null;
  readonly error?: Error;
}

type Launch = (
  command: string,
  args: string[],
  options: { cwd: string; stdio: "inherit" },
) => Settled;

/** Validate lock, fresh tree and manifests before running Bun's installer. */
export function validateFreshBunWorkspace(
  root: string,
  options: { readonly checkRootConfig?: boolean } = {},
): { readonly manifests: Map<string, unknown>; readonly lockBytes: Buffer } {
  if (options.checkRootConfig) {
    checkRootResolutionConfig(root);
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
  const lockBytes = read(root, "bun.lock");
  checkBunWorkspaceLock(parse("bun.lock", lockBytes, parseBunLockText), manifests);
  return { manifests, lockBytes };
}

/** Interpret an installer exit status and combine with lock-damage checks. */
export function finalizeBunInstall(
  root: string,
  originalLock: Buffer,
  settled: Settled | undefined,
  launchError: unknown,
  offline: boolean,
): void {
  let failure: InstallFailure | undefined;
  if (launchError !== undefined) {
    failure = new InstallFailure(`bun install did not start: ${why(launchError)}`, 1);
  } else if (settled?.error !== undefined) {
    failure = new InstallFailure(`bun install did not run: ${settled.error.message}`, 1);
  } else if (settled === undefined) {
    failure = new InstallFailure("bun install did not produce an exit status", 1);
  } else if (settled.status !== 0) {
    if (settled.status === null) {
      failure = new InstallFailure(`bun install was stopped by ${settled.signal}`, 1);
    } else {
      const repair = offline
        ? "If a package is missing from the cache, run this setup without --offline in a fresh " +
          "checkout with the same cache first."
        : "Fix the cause above, then run this setup in a fresh checkout.";
      failure = new InstallFailure(
        `bun install exited ${settled.status}. ${repair}`,
        settled.status,
      );
    }
  }
  const damage = lockDamage(root, originalLock);
  if (failure !== undefined || damage !== undefined) {
    throw new InstallFailure(
      [failure?.message, damage].filter((line) => line !== undefined).join("\n"),
      failure?.status ?? 1,
    );
  }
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
  const { lockBytes } = validateFreshBunWorkspace(root);
  const offline = flag === "--offline";
  let settled: Settled | undefined;
  let launchError: unknown;
  try {
    settled = launch(
      process.execPath,
      offline ? [...BUN_INSTALL_ARGS, "--offline"] : BUN_INSTALL_ARGS,
      { cwd: root, stdio: "inherit" },
    );
  } catch (error) {
    launchError = error;
  }
  finalizeBunInstall(root, lockBytes, settled, launchError, offline);
}

export interface JoinedInstallOptions {
  readonly root: string;
  readonly executable: string;
  readonly env: Record<string, string>;
  readonly lockBytes: Buffer;
}

/**
 * Run the single frozen, script-disabled workspace install in a built-in joined
 * child process for `scripts/setup-bun.ts`, registering INT/TERM cleanup before
 * spawn and waiting for child close before comparing `bun.lock`.
 */
export function runJoinedBunInstall({
  root,
  executable,
  env,
  lockBytes,
}: JoinedInstallOptions): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    let child: ReturnType<typeof spawn> | undefined;
    let interruptedSignal: NodeJS.Signals | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let finished = false;

    const signalChild = (sig: NodeJS.Signals): void => {
      if (child === undefined || child.pid === undefined || finished) {
        return;
      }
      try {
        process.kill(process.platform === "win32" ? child.pid : -child.pid, sig);
      } catch (error) {
        const code = error instanceof Error && "code" in error ? error.code : undefined;
        if (code !== "ESRCH" && !(process.platform === "darwin" && code === "EPERM")) {
          // Best-effort direct fallback when process group signalling is refused.
          try {
            child.kill(sig);
          } catch {
            // Child already exited.
          }
        }
      }
    };

    const onSignal = (signal: NodeJS.Signals): void => {
      if (interruptedSignal !== undefined) {
        return;
      }
      interruptedSignal = signal;
      signalChild("SIGTERM");
      killTimer = setTimeout(() => {
        signalChild("SIGKILL");
      }, 2_000);
      killTimer.unref?.();
    };

    const cleanup = (): void => {
      finished = true;
      if (killTimer !== undefined) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    };

    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);

    try {
      child = spawn(executable, BUN_INSTALL_ARGS, {
        cwd: root,
        env,
        stdio: "inherit",
        detached: process.platform !== "win32",
      });
    } catch (error) {
      cleanup();
      try {
        finalizeBunInstall(root, lockBytes, undefined, error, false);
      } catch (finalError) {
        rejectPromise(finalError);
        return;
      }
      resolvePromise();
      return;
    }

    let spawnError: Error | undefined;
    child.on("error", (error) => {
      spawnError = error;
    });
    child.on("close", (code, signal) => {
      cleanup();
      const effectiveSignal = signal ?? interruptedSignal ?? null;
      const effectiveStatus = interruptedSignal !== undefined ? null : code;
      try {
        finalizeBunInstall(
          root,
          lockBytes,
          { status: effectiveStatus, signal: effectiveSignal, error: spawnError },
          undefined,
          false,
        );
      } catch (finalError) {
        if (interruptedSignal !== undefined) {
          const exitStatus = interruptedSignal === "SIGINT" ? 130 : 143;
          rejectPromise(
            new InstallFailure(
              finalError instanceof Error ? finalError.message : String(finalError),
              exitStatus,
            ),
          );
          return;
        }
        rejectPromise(finalError);
        return;
      }
      resolvePromise();
    });
  });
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
