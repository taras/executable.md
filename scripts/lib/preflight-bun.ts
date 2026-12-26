/**
 * Cold preflight, launch-flag validation, route selection and output path safety
 * for guarded Bun entrypoints.
 *
 * Imports only built-ins and neutral local modules so every check completes
 * before dynamic import of Effection or any third-party package.
 */

import { lstatSync, realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import process from "node:process";

import { RELEASE_TARGETS } from "../../packages/cli/src/release-targets.ts";
import type { BunHostProbe } from "./bun-host.ts";
import type { GitTransferProbe } from "./bun-transfer.ts";
import { verifyBunPrepared, verifyBunWebCurrent } from "./prepared-bun.ts";
import type { BunPreparedRecord, BunWebReceipt } from "./prepared-bun.ts";
import {
  BUN_PREPARED_MARKER,
  PREPARED_MARKER,
  WEB_BUN_RECEIPT,
  WEB_CLIENT_OUTPUT,
} from "./prepared.ts";

const FORBIDDEN_EXEC_FLAGS = [
  "--install",
  "--auto-install",
  "--preload",
  "-r",
  "--config",
  "-c",
  "--env-file",
];

const FORBIDDEN_ENV_KEYS = new Set([
  "NODE_OPTIONS",
  "BUN_OPTIONS",
  "BUN_CONFIG_AUTO_INSTALL",
  "BUN_CONFIG_PRELOAD",
  "BUN_CONFIG_FILE",
  "BUN_CONFIG_LINKER",
]);

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function lstatOrNone(path: string): Stats | undefined {
  try {
    // Cold preflight runs before third-party modules load.
    // oxlint-disable-next-line local/no-sync-filesystem
    return lstatSync(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw new Error(`${path} cannot be inspected: ${why(error)}`, { cause: error });
  }
}

function realpathOf(path: string): string {
  // Cold preflight resolves real ancestors before creating or replacing outputs.
  // oxlint-disable-next-line local/no-sync-filesystem
  return realpathSync(path);
}

/**
 * Verify that a new Bun guarded entrypoint was launched with `--no-install`
 * and `--no-env-file` and without conflicting auto-install, preload, config
 * or environment overrides.
 */
export function assertBunLaunchFlags(
  execArgv: readonly string[] = process.execArgv,
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const hasNoInstall = execArgv.includes("--no-install");
  const hasNoEnvFile = execArgv.includes("--no-env-file");
  if (!hasNoInstall || !hasNoEnvFile) {
    throw new Error(
      "launch check: invoke this command with `bun --no-install --no-env-file <script>` " +
        `(missing ${[!hasNoInstall ? "--no-install" : "", !hasNoEnvFile ? "--no-env-file" : ""].filter(Boolean).join(" and ")})`,
    );
  }
  for (const arg of execArgv) {
    for (const forbidden of FORBIDDEN_EXEC_FLAGS) {
      if (arg === forbidden || arg.startsWith(`${forbidden}=`)) {
        throw new Error(`launch check: conflicting Bun flag ${arg} is not permitted`);
      }
    }
  }
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && value !== "" && FORBIDDEN_ENV_KEYS.has(key.toUpperCase())) {
      throw new Error(`launch check: conflicting preboot environment variable ${key} is set`);
    }
  }
}

export type CompileRoute = "deno" | "bun";

/**
 * Decide whether `scripts/compile-bun.ts` runs against a legacy Deno-prepared
 * worktree or a separate Bun-prepared checkout, refusing mixed layouts, links
 * in place of root directories, and bare unprepared trees.
 */
export function selectCompileRoute(root: string): CompileRoute {
  const rootNm = join(root, "node_modules");
  const rootNmStat = lstatOrNone(rootNm);
  if (rootNmStat?.isSymbolicLink()) {
    throw new Error("layout check: node_modules is a symbolic link");
  }
  const denoMarker = lstatOrNone(join(root, PREPARED_MARKER));
  const bunMarker = lstatOrNone(join(root, BUN_PREPARED_MARKER));
  const bunStore = lstatOrNone(join(rootNm, ".bun"));
  if (denoMarker?.isSymbolicLink()) {
    throw new Error(`layout check: ${PREPARED_MARKER} is a symbolic link`);
  }
  if (bunMarker?.isSymbolicLink()) {
    throw new Error(`layout check: ${BUN_PREPARED_MARKER} is a symbolic link`);
  }
  if (bunStore?.isSymbolicLink()) {
    throw new Error("layout check: node_modules/.bun is a symbolic link");
  }

  const hasDeno = denoMarker !== undefined;
  const hasBun = bunMarker !== undefined || bunStore !== undefined;

  if (hasDeno && hasBun) {
    throw new Error(
      "layout check: mixed Deno and Bun preparation state detected " +
        `(${PREPARED_MARKER} alongside Bun store/record); use a separate clean checkout`,
    );
  }
  if (hasDeno) {
    if (!denoMarker.isDirectory()) {
      throw new Error(`layout check: ${PREPARED_MARKER} is not a directory`);
    }
    return "deno";
  }
  if (hasBun) {
    return "bun";
  }
  if (rootNmStat !== undefined) {
    throw new Error(
      `layout check: node_modules exists without ${BUN_PREPARED_MARKER} or ${PREPARED_MARKER} — ` +
        "prepare a separate fresh Bun checkout with `bun --no-install --no-env-file scripts/setup-bun.ts` " +
        "or a contributor worktree with `deno task setup`",
    );
  }
  throw new Error(
    "checkout is unprepared — run `bun --no-install --no-env-file scripts/setup-bun.ts` " +
      "in a separate fresh Bun checkout, or `deno task setup` in a contributor worktree",
  );
}

function assertNoInternalSymlinks(rootReal: string, candidate: string, label: string): void {
  const rel = relative(rootReal, candidate);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    return;
  }
  const segments = rel.split(sep).filter((segment) => segment.length > 0);
  let current = rootReal;
  for (const segment of segments) {
    current = join(current, segment);
    const stats = lstatOrNone(current);
    if (stats === undefined) {
      return;
    }
    if (stats.isSymbolicLink()) {
      throw new Error(`${label} traverses a symbolic link inside the checkout at ${current}`);
    }
  }
}

/**
 * Resolve the nearest existing ancestor of `targetPath` via `realpath` and
 * append the remaining non-existent segments. Refuses a symlink at the target
 * itself, any symlink inside the checkout, and any external symlink alias that
 * resolves back into the checkout.
 */
function resolveTargetSafely(
  rootResolved: string,
  rootReal: string,
  targetPath: string,
  label: string,
): {
  readonly absolute: string;
  readonly canonical: string;
  readonly aliasedIntoCheckout: boolean;
} {
  const absolute = resolve(targetPath);
  const direct = lstatOrNone(absolute);
  if (direct?.isSymbolicLink()) {
    throw new Error(`${label} cannot be a symbolic link: ${absolute}`);
  }
  if (direct?.isDirectory()) {
    throw new Error(`${label} cannot be a directory: ${absolute}`);
  }
  const internalCandidate =
    isInside(rootResolved, absolute) && !isInside(rootReal, absolute)
      ? join(rootReal, relative(rootResolved, absolute))
      : absolute;
  assertNoInternalSymlinks(rootReal, internalCandidate, label);

  const missing: string[] = [];
  let probe = absolute;
  while (true) {
    const stats = lstatOrNone(probe);
    if (stats !== undefined) {
      const ancestorReal = realpathOf(probe);
      const canonical = missing.length === 0 ? ancestorReal : join(ancestorReal, ...missing);
      const startedInside = isInside(rootReal, absolute) || isInside(rootResolved, absolute);
      const endedInside = isInside(rootReal, canonical);
      return {
        absolute,
        canonical,
        aliasedIntoCheckout: !startedInside && endedInside,
      };
    }
    const parent = dirname(probe);
    if (parent === probe) {
      throw new Error(`${label} has no existing ancestor directory: ${absolute}`);
    }
    missing.unshift(basename(probe));
    probe = parent;
  }
}

function isInside(parentReal: string, candidateReal: string): boolean {
  const rel = relative(parentReal, candidateReal);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

const RELEASE_ARTIFACTS = new Set(RELEASE_TARGETS.map((entry) => entry.artifact.toLowerCase()));

/** Normalize default or explicit executable output path and enforce safety rules. */
export function resolveExecutableOutput(options: {
  readonly root: string;
  readonly rawOutput: string | undefined;
  readonly platform?: string;
}): { readonly targetPath: string; readonly displayPath: string } {
  const platform = options.platform ?? process.platform;
  const defaultRel = platform === "win32" ? "dist/xmd-bun.exe" : "dist/xmd-bun";
  let requested = options.rawOutput ?? defaultRel;
  if (platform === "win32" && !requested.toLowerCase().endsWith(".exe")) {
    requested = `${requested}.exe`;
  }
  const rootResolved = resolve(options.root);
  const rootReal = realpathOf(options.root);
  const absolute = isAbsolute(requested) ? resolve(requested) : resolve(rootReal, requested);

  // Refuse a symlinked `dist` inside the checkout.
  const distStat = lstatOrNone(join(rootReal, "dist"));
  if (distStat?.isSymbolicLink()) {
    throw new Error("output check: dist/ is a symbolic link");
  }

  const { canonical, aliasedIntoCheckout } = resolveTargetSafely(
    rootResolved,
    rootReal,
    absolute,
    "executable output",
  );
  if (aliasedIntoCheckout) {
    throw new Error(`output check: external path aliases into checkout (${canonical})`);
  }

  if (isInside(rootReal, canonical)) {
    const rel = toPosix(relative(rootReal, canonical));
    if (!rel.startsWith("dist/") || rel === "dist/") {
      throw new Error(
        `output check: executable outputs inside the checkout must live under dist/ (got ${rel})`,
      );
    }
    const nameLower = basename(rel).toLowerCase();
    if (
      nameLower === "xmd" ||
      nameLower === "xmd.exe" ||
      RELEASE_ARTIFACTS.has(nameLower) ||
      rel.toLowerCase() === "dist/xmd" ||
      rel.toLowerCase() === "dist/xmd.exe"
    ) {
      throw new Error(
        `output check: refused release/Deno destination ${rel}; choose a separate name such as dist/xmd-bun`,
      );
    }
    return { targetPath: canonical, displayPath: rel };
  }

  return { targetPath: canonical, displayPath: requested };
}

/** Validate explicit `--out <path>` for `--web-only` (caller-relative as in §8). */
export function resolveWebOutput(options: {
  readonly root: string;
  readonly cwd: string;
  readonly rawOut: string | undefined;
}): { readonly targetPath: string; readonly canonical: boolean } {
  const rootResolved = resolve(options.root);
  const rootReal = realpathOf(options.root);
  const canonicalWebPath = join(rootReal, WEB_CLIENT_OUTPUT);
  if (options.rawOut === undefined) {
    assertNoInternalSymlinks(rootReal, canonicalWebPath, "canonical Web output");
    if (lstatOrNone(join(rootReal, WEB_CLIENT_OUTPUT))?.isSymbolicLink()) {
      throw new Error(`output check: ${WEB_CLIENT_OUTPUT} is a symbolic link`);
    }
    if (lstatOrNone(join(rootReal, WEB_BUN_RECEIPT))?.isSymbolicLink()) {
      throw new Error(`output check: ${WEB_BUN_RECEIPT} is a symbolic link`);
    }
    return { targetPath: canonicalWebPath, canonical: true };
  }

  const absolute = resolve(options.cwd, options.rawOut);
  const { canonical, aliasedIntoCheckout } = resolveTargetSafely(
    rootResolved,
    rootReal,
    absolute,
    "Web --out",
  );
  if (aliasedIntoCheckout) {
    throw new Error(`output check: external --out path aliases into checkout (${canonical})`);
  }
  if (isInside(rootReal, canonical)) {
    const rel = toPosix(relative(rootReal, canonical));
    throw new Error(
      `output check: private --out must lie outside the checkout (got ${rel}); omit --out for the canonical Web module`,
    );
  }
  return { targetPath: canonical, canonical: false };
}

export interface BunPreflightOptions {
  readonly root: string;
  readonly requireCurrentWeb?: boolean;
  readonly execArgv?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly hostProbe?: BunHostProbe;
  readonly git?: Pick<GitTransferProbe, "head">;
}

export interface BunPreflightResult {
  readonly record: BunPreparedRecord;
  readonly webReceipt?: BunWebReceipt;
}

/**
 * Run the complete cold Bun preflight before dynamically importing Effection or
 * any third-party module.
 */
export function assertBunPrepared(options: BunPreflightOptions): BunPreflightResult {
  assertBunLaunchFlags(options.execArgv, options.env);
  const record = verifyBunPrepared({
    root: options.root,
    hostProbe: options.hostProbe,
    git: options.git,
  });
  let webReceipt: BunWebReceipt | undefined;
  if (options.requireCurrentWeb) {
    webReceipt = verifyBunWebCurrent(options.root);
  }
  return { record, webReceipt };
}

/**
 * Check Bun version floor (`>= 1.5.0`) for the legacy Deno-prepared
 * `bun scripts/compile-bun.ts` route.
 */
export function assertLegacyBunFloor(bun: string | undefined = process.versions.bun): void {
  if (bun === undefined) {
    throw new Error("the standalone Bun compile requires Bun 1.5.0 or later");
  }
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(bun);
  if (match === null) {
    throw new Error(`unrecognized Bun version: ${bun}`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major < 1 || (major === 1 && minor < 5)) {
    throw new Error(`standalone Bun compile requires Bun 1.5.0 or later, not ${bun}`);
  }
}
