/**
 * Versioned readiness record and cold state verification for separate Bun checkouts.
 *
 * Imports only Node built-ins and neutral local modules so every guarded Bun
 * command can prove host identity, lock/manifest membership, isolated store
 * layout, runtime dependency closure inputs, fixed source, recipes, generated
 * outputs, transfer provenance and Web freshness before importing Effection or
 * any third-party module.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { PINNED_BUN_VERSION, verifyBunHost } from "./bun-host.ts";
import type { BunHostIdentity, BunHostProbe } from "./bun-host.ts";
import {
  rolesForTarget,
  verifyMarkdownBytesCold,
  verifyRecordedTransferProvenance,
  verifyRustCrateSources,
} from "./bun-transfer.ts";
import type { GitTransferProbe, ProducerOrigin, TransferProvenance } from "./bun-transfer.ts";
import { checkBunWorkspaceLock, parseBunLockText } from "./bun-workspace-lock.ts";
import {
  GHOSTTY_VT_OUTPUT,
  GHOSTTY_VT_RECIPE,
  parseGhosttyRecipe,
  verifyGhosttyModule,
} from "./ghostty-vt-recipe.ts";
import {
  BUN_PREPARED_MARKER,
  CLAUDE_SNAPSHOT_OUTPUT,
  MARKDOWN_BOUNDARY_OUTPUT,
  MARKDOWN_BOUNDARY_SOURCE,
  PREPARED_INPUTS,
  TTY_GENERATED_OUTPUT,
  WEB_BUN_RECEIPT,
  WEB_CLIENT_OUTPUT,
} from "./prepared.ts";
import { incomplete as incompleteWebModule } from "./web-client-module.ts";
import { checkRootResolutionConfig, readWorkspaceManifests } from "../setup-bun-deps.ts";

export const BUN_PREPARED_SCHEMA_VERSION = 1;
export const WEB_BUN_RECEIPT_SCHEMA_VERSION = 1;

const HEX_64 = /^[0-9a-f]{64}$/;

/**
 * Fixed source and recipe files whose bytes must remain unchanged between Bun
 * setup and every guarded offline build or compile. Editable product source,
 * `packages/web/client/**`, and component docs are intentionally excluded.
 */
export const BUN_FIXED_SOURCE_INPUTS: readonly string[] = [
  ...new Set([
    ...PREPARED_INPUTS.filter((input) => input !== "deno.lock"),
    "packages/core/markdown-boundary-NOTICE.txt",
    "packages/cli/ghostty-vt-NOTICE.txt",
    "packages/cli/vendor/tty/host.mjs",
    "packages/cli/vendor/tty/encoder/Cargo.toml",
    "packages/cli/vendor/tty/encoder/Cargo.lock",
    "packages/cli/vendor/tty/encoder/src/lib.rs",
    "packages/cli/src/release-targets.ts",
    "scripts/setup-bun.ts",
    "scripts/setup-bun-deps.ts",
    "scripts/record-bun-host.ts",
    "scripts/prepare-claude-bun.ts",
    "scripts/prepare-markdown-bun.ts",
    "scripts/prepare-tty-bun.ts",
    "scripts/lib/bun-host.ts",
    "scripts/lib/bun-workspace-lock.ts",
    "scripts/lib/bun-producer-process.ts",
    "scripts/lib/bun-transfer.ts",
    "scripts/lib/prepared.ts",
    "scripts/lib/prepared-bun.ts",
    "scripts/lib/preflight-bun.ts",
    "scripts/lib/setup-bun.ts",
    "scripts/lib/staged-write.ts",
    "scripts/lib/temp-directory.ts",
  ]),
].sort();

const WEB_FIXED_SCRIPTS: readonly string[] = [
  "scripts/build-web-client-bun.ts",
  "scripts/lib/web-client-assets.ts",
  "scripts/lib/web-client-module.ts",
  "scripts/lib/build-bun.ts",
];

/** Exact Bun.build settings that govern browser-client output determinism. */
export const BUN_WEB_BUNDLER_SETTINGS = JSON.stringify({
  entrypoint: "packages/web/client/main.tsx",
  target: "browser",
  format: "iife",
  packages: "bundle",
  minify: true,
  splitting: false,
  sourcemap: "none",
  env: "disable",
  define: { "process.env.NODE_ENV": '"production"' },
  validatorPlugin: "@rjsf/validator-ajv8:sideEffects=false",
});

const RUNTIME_FILE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".tsx",
  ".jsx",
  ".json",
  ".css",
  ".woff2",
  ".woff",
  ".ttf",
  ".otf",
  ".wasm",
  ".node",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
]);

/** Root dev packages that belong in the conservative tool/runtime closure. */
const ROOT_REQUIRED_DEV_TOOLS = new Set(["typescript", "oxlint", "oxfmt", "knip", "tar-stream"]);

const REQUIRED_WEB_FONTS = [
  "@fontsource/montserrat/files/montserrat-latin-400-normal.woff2",
  "@fontsource/montserrat/files/montserrat-latin-500-normal.woff2",
  "@fontsource/montserrat/files/montserrat-latin-600-normal.woff2",
  "@fontsource/montserrat/files/montserrat-latin-700-normal.woff2",
  "@fontsource/space-mono/files/space-mono-latin-400-normal.woff2",
  "@fontsource/space-mono/files/space-mono-latin-700-normal.woff2",
];

export interface LayoutLinkEntry {
  readonly kind: "symlink" | "dir" | "file";
  readonly rawTarget: string | null;
  readonly canonicalTarget: string;
}

export interface BunPreparedLayout {
  readonly members: Readonly<Record<string, Readonly<Record<string, LayoutLinkEntry>>>>;
  readonly bins: Readonly<Record<string, Readonly<Record<string, LayoutLinkEntry>>>>;
  readonly storeLinks: Readonly<Record<string, Readonly<Record<string, LayoutLinkEntry>>>>;
}

export interface BunPreparedRecord {
  readonly schemaVersion: typeof BUN_PREPARED_SCHEMA_VERSION;
  readonly bunVersion: typeof PINNED_BUN_VERSION;
  readonly host: {
    readonly platform: string;
    readonly architecture: string;
    readonly target: string;
    readonly libc: string | null;
  };
  readonly installPolicy: {
    readonly linker: "isolated";
    readonly frozenLockfile: true;
    readonly ignoreScripts: true;
    readonly includeDev: true;
    readonly includeHostOptional: true;
  };
  readonly config: {
    readonly bunLockSha256: string;
    readonly bunfigSha256: string | null;
    readonly npmrcSha256: string | null;
    readonly manifests: Readonly<Record<string, string>>;
  };
  readonly layout: BunPreparedLayout;
  readonly runtimeClosureFiles: Readonly<Record<string, string>>;
  readonly fixedSource: Readonly<Record<string, string>>;
  readonly fixedOutputs: {
    readonly claudeSnapshot: {
      readonly path: typeof CLAUDE_SNAPSHOT_OUTPUT;
      readonly sha256: string;
      readonly origin: "local";
    };
    readonly markdownBoundary: {
      readonly path: typeof MARKDOWN_BOUNDARY_OUTPUT;
      readonly sha256: string;
      readonly origin: ProducerOrigin;
    };
    readonly tty: {
      readonly directory: typeof TTY_GENERATED_OUTPUT;
      readonly origin: ProducerOrigin;
      readonly files: Readonly<Record<string, string>>;
    };
    readonly ghosttyVt: {
      readonly path: typeof GHOSTTY_VT_OUTPUT;
      readonly sha256: string;
      readonly origin: "local";
    };
  };
  readonly transfer: TransferProvenance | null;
}

export interface BunWebReceipt {
  readonly schemaVersion: typeof WEB_BUN_RECEIPT_SCHEMA_VERSION;
  readonly bunVersion: typeof PINNED_BUN_VERSION;
  readonly inputSha256: string;
  readonly moduleBytes: number;
  readonly moduleSha256: string;
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function lstatUnfollowed(path: string): Stats | undefined {
  try {
    // Cold readiness checks must finish before any third-party graph is resolved.
    // oxlint-disable-next-line local/no-sync-filesystem
    return lstatSync(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw new Error(`${path} cannot be inspected: ${why(error)}`, { cause: error });
  }
}

function requireLstat(path: string, label: string): Stats {
  const stats = lstatUnfollowed(path);
  if (stats === undefined) {
    throw new Error(`${label} is missing`);
  }
  return stats;
}

function readRegularBytes(path: string, label: string): Buffer {
  const stats = requireLstat(path, label);
  if (!stats.isFile()) {
    throw new Error(`${label}: expected a regular file, not a link or directory`);
  }
  try {
    // Cold readiness checks must finish before any third-party graph is resolved.
    // oxlint-disable-next-line local/no-sync-filesystem
    return readFileSync(path);
  } catch (error) {
    throw new Error(`${label} cannot be read: ${why(error)}`, { cause: error });
  }
}

function readDirSorted(path: string, label: string): string[] {
  const stats = requireLstat(path, label);
  if (!stats.isDirectory()) {
    throw new Error(`${label}: expected a directory, not a link or file`);
  }
  try {
    // Cold readiness checks must finish before any third-party graph is resolved.
    // oxlint-disable-next-line local/no-sync-filesystem
    return readdirSync(path).sort();
  } catch (error) {
    throw new Error(`${label} cannot be listed: ${why(error)}`, { cause: error });
  }
}

function realPathOf(path: string, label: string): string {
  try {
    // Cold readiness checks resolve physical store destinations before imports.
    // oxlint-disable-next-line local/no-sync-filesystem
    return realpathSync(path);
  } catch (error) {
    throw new Error(`${label} cannot be resolved: ${why(error)}`, { cause: error });
  }
}

function readLinkRaw(path: string, label: string): string {
  try {
    // Cold readiness checks record raw link targets without following them.
    // oxlint-disable-next-line local/no-sync-filesystem
    return readlinkSync(path);
  } catch (error) {
    throw new Error(`${label} link target cannot be read: ${why(error)}`, { cause: error });
  }
}

function relativeInsideRoot(rootReal: string, canonical: string, label: string): string {
  const rel = relative(rootReal, canonical);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`${label} resolves outside checkout to ${canonical}`);
  }
  return toPosix(rel);
}

/** Reject any symbolic link on intermediate parent segments inside `root`. */
function assertNoLinkedParent(root: string, relPath: string): void {
  const segments = relPath.split("/").filter((s) => s.length > 0);
  let current = root;
  for (let i = 0; i < segments.length - 1; i += 1) {
    current = join(current, segments[i]!);
    const stats = lstatUnfollowed(current);
    if (stats?.isSymbolicLink()) {
      throw new Error(`${segments.slice(0, i + 1).join("/")} is a symbolic link`);
    }
  }
}

/** Snapshot all fixed source and recipe files before or after installation. */
export function snapshotFixedSource(root: string): Record<string, string> {
  verifyRustCrateSources(root);
  const out: Record<string, string> = {};
  for (const rel of BUN_FIXED_SOURCE_INPUTS) {
    assertNoLinkedParent(root, rel);
    const bytes = readRegularBytes(join(root, rel), rel);
    out[rel] = sha256Bytes(bytes);
  }
  return out;
}

function readJsonRecord(path: string, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readRegularBytes(path, label).toString("utf8"));
  } catch (error) {
    throw new Error(`${label} cannot be parsed as JSON: ${why(error)}`, { cause: error });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${label} is not a JSON object`);
  }
  return Object.fromEntries(Object.entries(parsed));
}

function recordEntry(rootReal: string, fullPath: string, label: string): LayoutLinkEntry {
  const stats = requireLstat(fullPath, label);
  const canonical = realPathOf(fullPath, label);
  const canonicalTarget = relativeInsideRoot(rootReal, canonical, label);
  if (stats.isSymbolicLink()) {
    return {
      kind: "symlink",
      rawTarget: toPosix(readLinkRaw(fullPath, label)),
      canonicalTarget,
    };
  }
  if (stats.isDirectory()) {
    return { kind: "dir", rawTarget: null, canonicalTarget };
  }
  if (stats.isFile()) {
    return { kind: "file", rawTarget: null, canonicalTarget };
  }
  throw new Error(`${label} has an unsupported file type`);
}

function collectNodeModulesEntries(
  rootReal: string,
  nodeModulesDir: string,
  labelPrefix: string,
  skipSpecial: boolean,
): Record<string, LayoutLinkEntry> {
  const result: Record<string, LayoutLinkEntry> = {};
  const entries = readDirSorted(nodeModulesDir, labelPrefix);
  for (const entry of entries) {
    if (
      skipSpecial &&
      (entry === ".bun" || entry === ".bin" || entry === ".xmd-bun-prepared.json")
    ) {
      continue;
    }
    if (entry.startsWith(".")) {
      continue;
    }
    const full = join(nodeModulesDir, entry);
    if (entry.startsWith("@")) {
      const scopeStats = requireLstat(full, `${labelPrefix}/${entry}`);
      if (!scopeStats.isDirectory()) {
        throw new Error(`${labelPrefix}/${entry}: expected a scope directory, not a link or file`);
      }
      for (const scopedName of readDirSorted(full, `${labelPrefix}/${entry}`)) {
        const pkgName = `${entry}/${scopedName}`;
        result[pkgName] = recordEntry(
          rootReal,
          join(full, scopedName),
          `${labelPrefix}/${pkgName}`,
        );
      }
      continue;
    }
    result[entry] = recordEntry(rootReal, full, `${labelPrefix}/${entry}`);
  }
  return result;
}

function collectBinEntries(
  rootReal: string,
  nodeModulesDir: string,
  labelPrefix: string,
): Record<string, LayoutLinkEntry> {
  const binDir = join(nodeModulesDir, ".bin");
  const stats = lstatUnfollowed(binDir);
  if (stats === undefined) {
    return {};
  }
  if (!stats.isDirectory()) {
    throw new Error(`${labelPrefix}/.bin: expected a directory, not a link or file`);
  }
  const result: Record<string, LayoutLinkEntry> = {};
  for (const name of readDirSorted(binDir, `${labelPrefix}/.bin`)) {
    result[name] = recordEntry(rootReal, join(binDir, name), `${labelPrefix}/.bin/${name}`);
  }
  return result;
}

function manifestStringMap(manifest: unknown, field: string): Map<string, string> {
  const value: unknown = Reflect.get(Object(manifest), field);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return new Map();
  }
  const map = new Map<string, string>();
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") {
      map.set(key, entry);
    }
  }
  return map;
}

function verifyInstalledPackageJson(
  packageDir: string,
  expectedName: string,
  expectedVersion?: string,
): Record<string, unknown> {
  const manifestPath = join(packageDir, "package.json");
  const manifest = readJsonRecord(manifestPath, `${expectedName}/package.json`);
  if (manifest.name !== expectedName) {
    throw new Error(
      `${manifestPath}: expected package name ${expectedName}, actual ${String(manifest.name)}`,
    );
  }
  if (expectedVersion !== undefined && manifest.version !== expectedVersion) {
    throw new Error(
      `${manifestPath}: expected version ${expectedVersion}, actual ${String(manifest.version)}`,
    );
  }
  return manifest;
}

function binRelativePaths(manifest: Record<string, unknown>): Set<string> {
  const paths = new Set<string>();
  const bin = manifest.bin;
  if (typeof bin === "string") {
    paths.add(bin.replace(/^\.\//, ""));
  } else if (typeof bin === "object" && bin !== null && !Array.isArray(bin)) {
    for (const value of Object.values(bin)) {
      if (typeof value === "string") {
        paths.add(value.replace(/^\.\//, ""));
      }
    }
  }
  return paths;
}

function collectPackageRuntimeFiles(
  rootReal: string,
  packageDirReal: string,
  files: Record<string, string>,
): void {
  const pkgManifest = readJsonRecord(
    join(packageDirReal, "package.json"),
    `${relative(rootReal, packageDirReal)}/package.json`,
  );
  const binTargets = binRelativePaths(pkgManifest);

  function walk(dir: string, relInPkg: string): void {
    const names = readDirSorted(dir, relative(rootReal, dir));
    for (const name of names) {
      if (name === "node_modules") {
        continue;
      }
      const full = join(dir, name);
      const childRelInPkg = relInPkg === "" ? name : `${relInPkg}/${name}`;
      const stats = requireLstat(full, relative(rootReal, full));
      if (stats.isSymbolicLink()) {
        continue;
      }
      if (stats.isDirectory()) {
        walk(full, childRelInPkg);
        continue;
      }
      if (!stats.isFile()) {
        continue;
      }
      if (
        name.endsWith(".d.ts") ||
        name.endsWith(".d.mts") ||
        name.endsWith(".d.cts") ||
        name.endsWith(".map")
      ) {
        continue;
      }
      const ext = extname(name).toLowerCase();
      const isBin =
        binTargets.has(childRelInPkg) ||
        childRelInPkg.startsWith("bin/") ||
        childRelInPkg.startsWith(".bin/");
      if (!RUNTIME_FILE_EXTENSIONS.has(ext) && !isBin) {
        continue;
      }
      const repoRel = relativeInsideRoot(rootReal, full, full);
      if (!(repoRel in files)) {
        // Cold readiness checks hash closure inputs before third-party imports.
        // oxlint-disable-next-line local/no-sync-filesystem
        files[repoRel] = sha256Bytes(readFileSync(full));
      }
    }
  }

  walk(packageDirReal, "");
}

function storeEntryNameFor(canonicalRel: string): string | undefined {
  const prefix = "node_modules/.bun/";
  if (!canonicalRel.startsWith(prefix)) {
    return undefined;
  }
  const rest = canonicalRel.slice(prefix.length);
  const slash = rest.indexOf("/");
  return slash < 0 ? undefined : rest.slice(0, slash);
}

/**
 * Verify the isolated Bun dependency layout, §10 direct package identities, and
 * collect the conservative runtime dependency closure hashes without importing
 * any third-party module.
 */
export function inspectInstalledBunLayout(
  root: string,
  host: BunHostIdentity,
  manifests: ReadonlyMap<string, unknown>,
): {
  readonly layout: BunPreparedLayout;
  readonly runtimeClosureFiles: Record<string, string>;
} {
  const rootReal = realPathOf(root, root);
  const rootNodeModules = join(root, "node_modules");
  const rootNmStats = requireLstat(rootNodeModules, "node_modules");
  if (!rootNmStats.isDirectory()) {
    throw new Error("node_modules is not a directory");
  }
  const bunStoreDir = join(rootNodeModules, ".bun");
  const bunStoreStats = requireLstat(bunStoreDir, "node_modules/.bun");
  if (!bunStoreStats.isDirectory()) {
    throw new Error("node_modules/.bun is missing or not a directory");
  }

  // Reject any unexpected foreign marker beside Bun's layout.
  if (lstatUnfollowed(join(rootNodeModules, ".xmd-prepared")) !== undefined) {
    throw new Error("mixed dependency layout: Deno marker node_modules/.xmd-prepared exists");
  }

  const memberNameToDir = new Map<string, string>();
  for (const [dir, manifest] of manifests) {
    if (dir !== "") {
      const name = Reflect.get(Object(manifest), "name");
      if (typeof name === "string") {
        memberNameToDir.set(name, dir);
      }
    }
  }

  const members: Record<string, Record<string, LayoutLinkEntry>> = {};
  const bins: Record<string, Record<string, LayoutLinkEntry>> = {};
  const seedStoreDirs = new Set<string>();

  for (const [dir, manifest] of [...manifests.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const nmDir = dir === "" ? rootNodeModules : join(root, dir, "node_modules");
    const nmLabel = dir === "" ? "node_modules" : `${dir}/node_modules`;
    const nmStats = lstatUnfollowed(nmDir);
    const deps = manifestStringMap(manifest, "dependencies");
    const devDeps = manifestStringMap(manifest, "devDependencies");
    const allDeclared = new Map([...deps, ...devDeps]);

    if (allDeclared.size === 0 && nmStats === undefined) {
      members[dir] = {};
      bins[dir] = {};
      continue;
    }
    if (nmStats === undefined || !nmStats.isDirectory()) {
      throw new Error(`${nmLabel} is missing or not a directory`);
    }

    const entries = collectNodeModulesEntries(rootReal, nmDir, nmLabel, dir === "");
    members[dir] = entries;
    bins[dir] = collectBinEntries(rootReal, nmDir, nmLabel);

    for (const [depName, selector] of allDeclared) {
      const entry = entries[depName];
      if (entry === undefined) {
        throw new Error(`${nmLabel}/${depName} is missing (declared in ${dir || "root"})`);
      }
      if (selector === "workspace:*") {
        const expectedDir = memberNameToDir.get(depName);
        if (expectedDir === undefined || entry.canonicalTarget !== expectedDir) {
          throw new Error(
            `${nmLabel}/${depName} resolves to ${entry.canonicalTarget}, expected workspace member ${expectedDir}`,
          );
        }
        continue;
      }
      const pkgReal = join(rootReal, entry.canonicalTarget);
      verifyInstalledPackageJson(pkgReal, depName);

      const includeInClosure =
        deps.has(depName) ||
        dir === "packages/web" ||
        (dir === "" && ROOT_REQUIRED_DEV_TOOLS.has(depName));
      if (includeInClosure) {
        const storeEntry = storeEntryNameFor(entry.canonicalTarget);
        if (storeEntry !== undefined) {
          seedStoreDirs.add(storeEntry);
        }
      }
    }
  }

  // Verify §10 standalone resolution identities directly on disk without imports.
  const verifyDirect = (
    memberDir: string,
    pkgName: string,
    expectedVersion?: string,
  ): { canonicalTarget: string; manifest: Record<string, unknown> } => {
    const entry = members[memberDir]?.[pkgName];
    if (entry === undefined) {
      throw new Error(
        `installed layout check: missing ${memberDir ? `${memberDir}/` : ""}node_modules/${pkgName}`,
      );
    }
    const manifest = verifyInstalledPackageJson(
      join(rootReal, entry.canonicalTarget),
      pkgName,
      expectedVersion,
    );
    return { canonicalTarget: entry.canonicalTarget, manifest };
  };

  // Two distinct @agentclientprotocol/sdk versions: 2.15.0 in acp, 1.3.0 in cli & test-agent.
  const acpSdk = verifyDirect("packages/acp", "@agentclientprotocol/sdk", "2.15.0");
  const cliSdk = verifyDirect("packages/cli", "@agentclientprotocol/sdk", "1.3.0");
  verifyDirect("packages/test-agent", "@agentclientprotocol/sdk", "1.3.0");
  if (acpSdk.canonicalTarget === cliSdk.canonicalTarget) {
    throw new Error(
      "installed layout check: packages/acp and packages/cli must resolve distinct @agentclientprotocol/sdk copies",
    );
  }
  if (members[""]?.["@agentclientprotocol/sdk"] !== undefined) {
    throw new Error("installed layout check: @agentclientprotocol/sdk must not be hoisted to root");
  }

  // Single Effection 4.1.0 shared across root, core, cli and web.
  const rootEffection = verifyDirect("", "effection", "4.1.0");
  for (const member of ["packages/core", "packages/cli", "packages/web"]) {
    const memberEffection = verifyDirect(member, "effection", "4.1.0");
    if (memberEffection.canonicalTarget !== rootEffection.canonicalTarget) {
      throw new Error(
        `installed layout check: ${member} effection (${memberEffection.canonicalTarget}) differs from root (${rootEffection.canonicalTarget})`,
      );
    }
  }

  // Workspace entry files required by §10.
  for (const requiredFile of [
    "packages/cli/src/bun.ts",
    "packages/agent/api.ts",
    "packages/agent/host.ts",
    "packages/workflow/plugin.ts",
    "packages/web/mod.ts",
  ]) {
    readRegularBytes(join(root, requiredFile), requiredFile);
  }

  // Web-local packages and font assets.
  if (members[""]?.["@executablemd/web"] !== undefined) {
    throw new Error("installed layout check: @executablemd/web must not be linked at root");
  }
  const webShadcn = verifyDirect("packages/web", "@rjsf/shadcn", "6.7.1");
  readRegularBytes(
    join(rootReal, webShadcn.canonicalTarget, "dist/default.css"),
    "@rjsf/shadcn/dist/default.css",
  );
  const webValidator = verifyDirect("packages/web", "@rjsf/validator-ajv8", "6.7.1");
  if (
    "sideEffects" in webValidator.manifest &&
    webValidator.manifest.sideEffects !== undefined &&
    webValidator.manifest.sideEffects !== false
  ) {
    throw new Error(
      `installed layout check: @rjsf/validator-ajv8 has conflicting sideEffects ${JSON.stringify(webValidator.manifest.sideEffects)}`,
    );
  }
  readRegularBytes(
    join(rootReal, webValidator.canonicalTarget, "lib/index.js"),
    "@rjsf/validator-ajv8/lib/index.js",
  );
  readRegularBytes(
    join(rootReal, webValidator.canonicalTarget, "lib/createPrecompiledValidator.js"),
    "@rjsf/validator-ajv8/lib/createPrecompiledValidator.js",
  );
  verifyDirect("packages/web", "@fontsource/montserrat", "5.3.0");
  verifyDirect("packages/web", "@fontsource/space-mono", "5.3.0");
  verifyDirect("packages/web", "react");
  verifyDirect("packages/web", "react-dom");
  verifyDirect("packages/web", "ajv");
  verifyDirect("packages/web", "@rjsf/core");
  for (const fontRel of REQUIRED_WEB_FONTS) {
    const fontFull = join(root, "packages/web/node_modules", fontRel);
    const fontReal = realPathOf(fontFull, `packages/web/node_modules/${fontRel}`);
    relativeInsideRoot(rootReal, fontReal, `packages/web/node_modules/${fontRel}`);
    const fontBytes = readRegularBytes(fontReal, `packages/web/node_modules/${fontRel}`);
    if (fontBytes.byteLength === 0) {
      throw new Error(`installed layout check: font file ${fontRel} is empty`);
    }
  }

  // Development tools and native Oxc binding.
  verifyDirect("", "typescript");
  const oxlint = verifyDirect("", "oxlint");
  const oxlintStore = storeEntryNameFor(oxlint.canonicalTarget);
  if (oxlintStore === undefined) {
    throw new Error(`installed layout check: oxlint is not inside node_modules/.bun`);
  }
  const libcSuffix = host.platform === "linux" ? "-gnu" : host.platform === "win32" ? "-msvc" : "";
  const oxlintBindingName = `@oxlint/binding-${host.platform}-${host.architecture}${libcSuffix}`;
  const oxlintBindingPath = join(bunStoreDir, oxlintStore, "node_modules", oxlintBindingName);
  const oxlintBindingReal = realPathOf(oxlintBindingPath, oxlintBindingName);
  relativeInsideRoot(rootReal, oxlintBindingReal, oxlintBindingName);
  verifyInstalledPackageJson(oxlintBindingReal, oxlintBindingName);

  // BFS through the conservative runtime closure in `node_modules/.bun`.
  const visitedStores = new Set<string>();
  const queue = [...seedStoreDirs].sort();
  const storeLinks: Record<string, Record<string, LayoutLinkEntry>> = {};
  const runtimeClosureFiles: Record<string, string> = {};
  let foundWindowsCtrlc = false;

  while (queue.length > 0) {
    const storeEntry = queue.shift()!;
    if (visitedStores.has(storeEntry)) {
      continue;
    }
    visitedStores.add(storeEntry);

    const storeNmDir = join(bunStoreDir, storeEntry, "node_modules");
    const storeNmStats = lstatUnfollowed(storeNmDir);
    if (storeNmStats === undefined || !storeNmStats.isDirectory()) {
      throw new Error(`node_modules/.bun/${storeEntry}/node_modules is missing`);
    }
    const links = collectNodeModulesEntries(
      rootReal,
      storeNmDir,
      `node_modules/.bun/${storeEntry}/node_modules`,
      true,
    );
    storeLinks[storeEntry] = links;

    for (const [pkgName, entry] of Object.entries(links)) {
      const pkgReal = join(rootReal, entry.canonicalTarget);
      if (entry.kind === "dir") {
        // Physical package directory owned by this store entry.
        collectPackageRuntimeFiles(rootReal, pkgReal, runtimeClosureFiles);
        if (host.platform === "win32" && pkgName === "ctrlc-windows") {
          readRegularBytes(
            join(pkgReal, "dist/x64/ctrlc-windows.node"),
            "ctrlc-windows/dist/x64/ctrlc-windows.node",
          );
          readRegularBytes(
            join(pkgReal, "dist/x64/process-killer.exe"),
            "ctrlc-windows/dist/x64/process-killer.exe",
          );
          foundWindowsCtrlc = true;
        }
        continue;
      }
      const nextStore = storeEntryNameFor(entry.canonicalTarget);
      if (nextStore !== undefined && !visitedStores.has(nextStore)) {
        queue.push(nextStore);
      }
    }
  }

  if (host.platform === "win32" && !foundWindowsCtrlc) {
    throw new Error(
      "installed layout check: Windows build requires ctrlc-windows addon and process-killer.exe in runtime closure",
    );
  }

  const sortedStoreLinks = Object.fromEntries(
    Object.entries(storeLinks).sort(([a], [b]) => a.localeCompare(b)),
  );
  const sortedClosureFiles = Object.fromEntries(
    Object.entries(runtimeClosureFiles).sort(([a], [b]) => a.localeCompare(b)),
  );

  return {
    layout: { members, bins, storeLinks: sortedStoreLinks },
    runtimeClosureFiles: sortedClosureFiles,
  };
}

function readConfigSnapshot(root: string): {
  readonly manifests: Map<string, unknown>;
  readonly config: BunPreparedRecord["config"];
} {
  checkRootResolutionConfig(root);
  const manifests = readWorkspaceManifests(root);
  const lockBytes = readRegularBytes(join(root, "bun.lock"), "bun.lock");
  let parsedLock: unknown;
  try {
    parsedLock = parseBunLockText(lockBytes.toString("utf8"));
  } catch (error) {
    throw new Error(`bun.lock cannot be parsed: ${why(error)}`, { cause: error });
  }
  checkBunWorkspaceLock(parsedLock, manifests);

  const manifestDigests: Record<string, string> = {};
  for (const dir of [...manifests.keys()].sort()) {
    const rel = dir === "" ? "package.json" : `${dir}/package.json`;
    manifestDigests[rel] = sha256Bytes(readRegularBytes(join(root, rel), rel));
  }
  const bunfigStat = lstatUnfollowed(join(root, "bunfig.toml"));
  const bunfigSha256 =
    bunfigStat === undefined
      ? null
      : sha256Bytes(readRegularBytes(join(root, "bunfig.toml"), "bunfig.toml"));
  const npmrcStat = lstatUnfollowed(join(root, ".npmrc"));
  const npmrcSha256 =
    npmrcStat === undefined ? null : sha256Bytes(readRegularBytes(join(root, ".npmrc"), ".npmrc"));

  return {
    manifests,
    config: {
      bunLockSha256: sha256Bytes(lockBytes),
      bunfigSha256,
      npmrcSha256,
      manifests: manifestDigests,
    },
  };
}

function verifyFixedOutputs(
  root: string,
  host: BunHostIdentity,
): BunPreparedRecord["fixedOutputs"] {
  const roles = rolesForTarget(host.target);

  // Claude snapshot
  assertNoLinkedParent(root, CLAUDE_SNAPSHOT_OUTPUT);
  const claudeDirEntries = readDirSorted(
    join(root, "packages/acp/generated"),
    "packages/acp/generated",
  );
  if (claudeDirEntries.length !== 1 || claudeDirEntries[0] !== "claude-snapshot.ts") {
    throw new Error(
      `packages/acp/generated: expected [claude-snapshot.ts], actual [${claudeDirEntries.join(", ")}]`,
    );
  }
  const claudeRecipe = readJsonRecord(
    join(root, "packages/acp/vendor/adapters/claude/recipe.json"),
    "packages/acp/vendor/adapters/claude/recipe.json",
  );
  const expectedClaudeHash = Reflect.get(Object(claudeRecipe.expected), "moduleSha256");
  if (typeof expectedClaudeHash !== "string" || !HEX_64.test(expectedClaudeHash)) {
    throw new Error("Claude recipe expected.moduleSha256 is invalid");
  }
  const claudeBytes = readRegularBytes(join(root, CLAUDE_SNAPSHOT_OUTPUT), CLAUDE_SNAPSHOT_OUTPUT);
  const claudeSha256 = sha256Bytes(claudeBytes);
  if (claudeSha256 !== expectedClaudeHash) {
    throw new Error(
      `${CLAUDE_SNAPSHOT_OUTPUT}: expected SHA-256 ${expectedClaudeHash}, actual ${claudeSha256}`,
    );
  }

  // Markdown boundary module
  assertNoLinkedParent(root, MARKDOWN_BOUNDARY_OUTPUT);
  const mdDirEntries = readDirSorted(
    join(root, "packages/core/generated"),
    "packages/core/generated",
  );
  if (mdDirEntries.length !== 1 || mdDirEntries[0] !== "markdown-boundary.ts") {
    throw new Error(
      `packages/core/generated: expected [markdown-boundary.ts], actual [${mdDirEntries.join(", ")}]`,
    );
  }
  const mdRecipe = readJsonRecord(
    join(root, `${MARKDOWN_BOUNDARY_SOURCE}recipe.json`),
    `${MARKDOWN_BOUNDARY_SOURCE}recipe.json`,
  );
  const mdWasmHash = mdRecipe.wasmSha256;
  const mdModuleHash = mdRecipe.moduleSha256;
  if (
    typeof mdWasmHash !== "string" ||
    !HEX_64.test(mdWasmHash) ||
    typeof mdModuleHash !== "string" ||
    !HEX_64.test(mdModuleHash)
  ) {
    throw new Error("Markdown boundary recipe is invalid");
  }
  const mdBytes = readRegularBytes(join(root, MARKDOWN_BOUNDARY_OUTPUT), MARKDOWN_BOUNDARY_OUTPUT);
  verifyMarkdownBytesCold(MARKDOWN_BOUNDARY_OUTPUT, mdBytes, {
    wasmSha256: mdWasmHash,
    moduleSha256: mdModuleHash,
  });

  // Terminal runtime (exact 21 regular files) and Ghostty terminal module
  assertNoLinkedParent(root, TTY_GENERATED_OUTPUT);
  const cliGenEntries = readDirSorted(
    join(root, "packages/cli/generated"),
    "packages/cli/generated",
  );
  if (
    cliGenEntries.length !== 2 ||
    cliGenEntries[0] !== "ghostty-vt.ts" ||
    cliGenEntries[1] !== "tty"
  ) {
    throw new Error(
      `packages/cli/generated: expected [ghostty-vt.ts, tty], actual [${cliGenEntries.join(", ")}]`,
    );
  }
  const ttyRecipe = readJsonRecord(
    join(root, "packages/cli/vendor/tty/recipe.json"),
    "packages/cli/vendor/tty/recipe.json",
  );
  const expectedRuntime: unknown = Reflect.get(Object(ttyRecipe.expected), "runtime");
  if (
    typeof expectedRuntime !== "object" ||
    expectedRuntime === null ||
    Array.isArray(expectedRuntime)
  ) {
    throw new Error("tty recipe expected.runtime is invalid");
  }
  const expectedNames = Object.keys(expectedRuntime).sort();
  if (expectedNames.length !== 21) {
    throw new Error(`tty recipe expected 21 runtime files, actual ${expectedNames.length}`);
  }
  const actualNames = readDirSorted(join(root, TTY_GENERATED_OUTPUT), TTY_GENERATED_OUTPUT);
  if (
    actualNames.length !== expectedNames.length ||
    actualNames.some((name, index) => name !== expectedNames[index])
  ) {
    throw new Error(
      `${TTY_GENERATED_OUTPUT}: expected exact 21 files, actual [${actualNames.join(", ")}]`,
    );
  }
  const ttyFiles: Record<string, string> = {};
  for (const name of expectedNames) {
    const expectedHash = Reflect.get(Object(expectedRuntime), name);
    if (typeof expectedHash !== "string" || !HEX_64.test(expectedHash)) {
      throw new Error(`tty recipe has invalid hash for ${name}`);
    }
    const fileBytes = readRegularBytes(
      join(root, TTY_GENERATED_OUTPUT, name),
      `${TTY_GENERATED_OUTPUT}/${name}`,
    );
    const actualHash = sha256Bytes(fileBytes);
    if (actualHash !== expectedHash) {
      throw new Error(
        `${TTY_GENERATED_OUTPUT}/${name}: expected SHA-256 ${expectedHash}, actual ${actualHash}`,
      );
    }
    ttyFiles[name] = actualHash;
  }

  // Ghostty terminal module (non-evaluative verification against pinned recipe)
  assertNoLinkedParent(root, GHOSTTY_VT_OUTPUT);
  const ghosttyRecipe = parseGhosttyRecipe(
    readRegularBytes(join(root, GHOSTTY_VT_RECIPE), GHOSTTY_VT_RECIPE).toString("utf8"),
  );
  const ghosttyBytes = readRegularBytes(join(root, GHOSTTY_VT_OUTPUT), GHOSTTY_VT_OUTPUT);
  verifyGhosttyModule(GHOSTTY_VT_OUTPUT, ghosttyBytes, ghosttyRecipe);

  return {
    claudeSnapshot: {
      path: CLAUDE_SNAPSHOT_OUTPUT,
      sha256: claudeSha256,
      origin: roles.claude,
    },
    markdownBoundary: {
      path: MARKDOWN_BOUNDARY_OUTPUT,
      sha256: mdModuleHash,
      origin: roles.markdown,
    },
    tty: {
      directory: TTY_GENERATED_OUTPUT,
      origin: roles.tty,
      files: ttyFiles,
    },
    ghosttyVt: {
      path: GHOSTTY_VT_OUTPUT,
      sha256: ghosttyRecipe.moduleSha256,
      origin: roles.ghostty,
    },
  };
}

/** Build a complete `BunPreparedRecord` from disk after all fixed outputs exist. */
export function buildBunPreparedRecord(options: {
  readonly root: string;
  readonly host: BunHostIdentity;
  readonly transfer: TransferProvenance | undefined;
  readonly git?: Pick<GitTransferProbe, "head">;
}): BunPreparedRecord {
  const { root, host, transfer, git } = options;
  const fixedOutputs = verifyFixedOutputs(root, host);
  const expectedTransferFiles: Record<string, string> = {};
  if (fixedOutputs.markdownBoundary.origin === "transfer") {
    expectedTransferFiles["markdown-boundary.ts"] = fixedOutputs.markdownBoundary.sha256;
  }
  if (fixedOutputs.tty.origin === "transfer") {
    for (const [name, hash] of Object.entries(fixedOutputs.tty.files)) {
      expectedTransferFiles[`tty/${name}`] = hash;
    }
  }
  verifyRecordedTransferProvenance(
    root,
    host.target,
    transfer,
    git,
    Object.keys(expectedTransferFiles).length > 0 ? expectedTransferFiles : undefined,
  );
  const { manifests, config } = readConfigSnapshot(root);
  const { layout, runtimeClosureFiles } = inspectInstalledBunLayout(root, host, manifests);
  const fixedSource = snapshotFixedSource(root);
  return {
    schemaVersion: BUN_PREPARED_SCHEMA_VERSION,
    bunVersion: PINNED_BUN_VERSION,
    host: {
      platform: host.platform,
      architecture: host.architecture,
      target: host.target,
      libc: host.libc ?? null,
    },
    installPolicy: {
      linker: "isolated",
      frozenLockfile: true,
      ignoreScripts: true,
      includeDev: true,
      includeHostOptional: true,
    },
    config,
    layout,
    runtimeClosureFiles,
    fixedSource,
    fixedOutputs,
    transfer: transfer ?? null,
  };
}

function compareStringMaps(
  label: string,
  recorded: Readonly<Record<string, string>>,
  current: Readonly<Record<string, string>>,
): string | undefined {
  const allKeys = [...new Set([...Object.keys(recorded), ...Object.keys(current)])].sort();
  for (const key of allKeys) {
    if (!(key in recorded)) {
      return `${label}: unexpected entry ${key}`;
    }
    if (!(key in current)) {
      return `${label}: missing entry ${key}`;
    }
    if (recorded[key] !== current[key]) {
      return `${label}: ${key} changed since Bun setup`;
    }
  }
  return undefined;
}

function compareLayoutMaps(
  label: string,
  recorded: Readonly<Record<string, Readonly<Record<string, LayoutLinkEntry>>>>,
  current: Readonly<Record<string, Readonly<Record<string, LayoutLinkEntry>>>>,
): string | undefined {
  const allParents = [...new Set([...Object.keys(recorded), ...Object.keys(current)])].sort();
  for (const parent of allParents) {
    if (!(parent in recorded)) {
      return `${label}: unexpected member/store ${parent}`;
    }
    if (!(parent in current)) {
      return `${label}: missing member/store ${parent}`;
    }
    const recEntries = recorded[parent]!;
    const curEntries = current[parent]!;
    const names = [...new Set([...Object.keys(recEntries), ...Object.keys(curEntries)])].sort();
    for (const name of names) {
      if (!(name in recEntries)) {
        return `${label} (${parent || "root"}): unexpected entry ${name}`;
      }
      if (!(name in curEntries)) {
        return `${label} (${parent || "root"}): missing entry ${name}`;
      }
      const r = recEntries[name]!;
      const c = curEntries[name]!;
      if (
        r.kind !== c.kind ||
        r.rawTarget !== c.rawTarget ||
        r.canonicalTarget !== c.canonicalTarget
      ) {
        return `${label} (${parent || "root"}) ${name}: link/target changed (${r.canonicalTarget} -> ${c.canonicalTarget})`;
      }
    }
  }
  return undefined;
}

function parsePreparedRecord(bytes: Buffer): BunPreparedRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new Error(`${BUN_PREPARED_MARKER} is malformed JSON: ${why(error)}`, { cause: error });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${BUN_PREPARED_MARKER} is not a JSON object`);
  }
  const obj = Object.fromEntries(Object.entries(parsed));
  const allowedTop = [
    "schemaVersion",
    "bunVersion",
    "host",
    "installPolicy",
    "config",
    "layout",
    "runtimeClosureFiles",
    "fixedSource",
    "fixedOutputs",
    "transfer",
  ];
  for (const key of Object.keys(obj)) {
    if (!allowedTop.includes(key)) {
      throw new Error(`${BUN_PREPARED_MARKER} contains unexpected field ${key}`);
    }
  }
  for (const key of allowedTop) {
    if (!(key in obj)) {
      throw new Error(`${BUN_PREPARED_MARKER} is missing required field ${key}`);
    }
  }
  if (obj.schemaVersion !== BUN_PREPARED_SCHEMA_VERSION) {
    throw new Error(
      `${BUN_PREPARED_MARKER} schemaVersion is ${String(obj.schemaVersion)}, expected ${BUN_PREPARED_SCHEMA_VERSION}`,
    );
  }
  if (obj.bunVersion !== PINNED_BUN_VERSION) {
    throw new Error(
      `${BUN_PREPARED_MARKER} bunVersion is ${String(obj.bunVersion)}, expected ${PINNED_BUN_VERSION}`,
    );
  }
  // Structural type verification via JSON roundtrip comparison against live expectations
  // happens immediately below — here we ensure the nested containers are plain objects.
  const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  for (const field of [
    "host",
    "installPolicy",
    "config",
    "layout",
    "runtimeClosureFiles",
    "fixedSource",
    "fixedOutputs",
  ]) {
    if (!isPlainObject(obj[field])) {
      throw new Error(`${BUN_PREPARED_MARKER}.${field} is not an object`);
    }
  }
  const configObj = obj.config;
  const layoutObj = obj.layout;
  const outputsObj = obj.fixedOutputs;
  if (
    !isPlainObject(configObj) ||
    !isPlainObject(configObj.manifests) ||
    !isPlainObject(layoutObj) ||
    !isPlainObject(layoutObj.members) ||
    !isPlainObject(layoutObj.bins) ||
    !isPlainObject(layoutObj.storeLinks) ||
    !isPlainObject(outputsObj) ||
    !isPlainObject(outputsObj.claudeSnapshot) ||
    !isPlainObject(outputsObj.markdownBoundary) ||
    !isPlainObject(outputsObj.tty) ||
    !isPlainObject(outputsObj.tty.files) ||
    !isPlainObject(outputsObj.ghosttyVt)
  ) {
    throw new Error(`${BUN_PREPARED_MARKER} has malformed nested readiness fields`);
  }
  if (obj.transfer !== null && !isPlainObject(obj.transfer)) {
    throw new Error(`${BUN_PREPARED_MARKER}.transfer must be an object or null`);
  }
  return JSON.parse(JSON.stringify(obj));
}

export interface VerifyBunPreparedOptions {
  readonly root: string;
  readonly hostProbe?: BunHostProbe;
  readonly git?: Pick<GitTransferProbe, "head">;
}

/**
 * Verify that `root` holds a current, intact Bun readiness record matching the
 * live host, lock, manifests, isolated layout, runtime closure inputs, fixed
 * source, recipes, fixed outputs and transfer provenance.
 */
export function verifyBunPrepared({
  root,
  hostProbe,
  git,
}: VerifyBunPreparedOptions): BunPreparedRecord {
  const host = verifyBunHost({ probe: hostProbe });
  assertNoLinkedParent(root, BUN_PREPARED_MARKER);
  const markerPath = join(root, BUN_PREPARED_MARKER);
  const markerStats = lstatUnfollowed(markerPath);
  if (markerStats === undefined) {
    throw new Error(
      `${BUN_PREPARED_MARKER} is missing — prepare a separate fresh checkout with ` +
        "`bun --no-install --no-env-file scripts/setup-bun.ts`",
    );
  }
  if (!markerStats.isFile()) {
    throw new Error(
      `${BUN_PREPARED_MARKER} is not a regular file — prepare a new clean checkout with ` +
        "`bun --no-install --no-env-file scripts/setup-bun.ts`",
    );
  }
  const recorded = parsePreparedRecord(readRegularBytes(markerPath, BUN_PREPARED_MARKER));

  if (
    recorded.host.platform !== host.platform ||
    recorded.host.architecture !== host.architecture ||
    recorded.host.target !== host.target ||
    recorded.host.libc !== (host.libc ?? null)
  ) {
    throw new Error(
      `${BUN_PREPARED_MARKER} was recorded for ${recorded.host.target} ` +
        `(${recorded.host.platform}/${recorded.host.architecture}/${recorded.host.libc ?? "none"}), ` +
        `not ${host.target} (${host.platform}/${host.architecture}/${host.libc ?? "none"}) — ` +
        "prepare a fresh checkout on this host",
    );
  }

  if (
    recorded.installPolicy.linker !== "isolated" ||
    recorded.installPolicy.frozenLockfile !== true ||
    recorded.installPolicy.ignoreScripts !== true ||
    recorded.installPolicy.includeDev !== true ||
    recorded.installPolicy.includeHostOptional !== true
  ) {
    throw new Error(`${BUN_PREPARED_MARKER} has an unsupported installPolicy`);
  }

  // Recompute live expectations from disk and compare both ways.
  const current = buildBunPreparedRecord({
    root,
    host,
    transfer: recorded.transfer ?? undefined,
    git,
  });

  if (recorded.config.bunLockSha256 !== current.config.bunLockSha256) {
    throw new Error(
      "bun.lock changed since Bun setup — restore the file or update and review bun.lock under " +
        "specs/release-process-spec.md §10, then prepare a new clean checkout",
    );
  }
  if (recorded.config.bunfigSha256 !== current.config.bunfigSha256) {
    throw new Error("bunfig.toml changed since Bun setup — prepare a new clean checkout");
  }
  if (recorded.config.npmrcSha256 !== current.config.npmrcSha256) {
    throw new Error(".npmrc changed since Bun setup — prepare a new clean checkout");
  }
  const manifestDiff = compareStringMaps(
    "workspace manifests",
    recorded.config.manifests,
    current.config.manifests,
  );
  if (manifestDiff !== undefined) {
    throw new Error(
      `${manifestDiff} — restore the manifest or update bun.lock under specs/release-process-spec.md §10`,
    );
  }

  const fixedSourceDiff = compareStringMaps(
    "fixed source/recipe inputs",
    recorded.fixedSource,
    current.fixedSource,
  );
  if (fixedSourceDiff !== undefined) {
    throw new Error(`${fixedSourceDiff} — prepare a new clean checkout with Bun setup`);
  }

  const membersDiff = compareLayoutMaps(
    "installed member layout",
    recorded.layout.members,
    current.layout.members,
  );
  if (membersDiff !== undefined) {
    throw new Error(`${membersDiff} — prepare a new clean checkout with Bun setup`);
  }

  const binsDiff = compareLayoutMaps(
    "installed bin layout",
    recorded.layout.bins,
    current.layout.bins,
  );
  if (binsDiff !== undefined) {
    throw new Error(`${binsDiff} — prepare a new clean checkout with Bun setup`);
  }

  const storeDiff = compareLayoutMaps(
    "installed store links",
    recorded.layout.storeLinks,
    current.layout.storeLinks,
  );
  if (storeDiff !== undefined) {
    throw new Error(`${storeDiff} — prepare a new clean checkout with Bun setup`);
  }

  const closureDiff = compareStringMaps(
    "executable dependency inputs",
    recorded.runtimeClosureFiles,
    current.runtimeClosureFiles,
  );
  if (closureDiff !== undefined) {
    throw new Error(`${closureDiff} — prepare a new clean checkout with Bun setup`);
  }

  if (
    recorded.fixedOutputs.claudeSnapshot.sha256 !== current.fixedOutputs.claudeSnapshot.sha256 ||
    recorded.fixedOutputs.claudeSnapshot.origin !== current.fixedOutputs.claudeSnapshot.origin
  ) {
    throw new Error(`${CLAUDE_SNAPSHOT_OUTPUT} does not match recorded Bun readiness`);
  }
  if (
    recorded.fixedOutputs.markdownBoundary.sha256 !==
      current.fixedOutputs.markdownBoundary.sha256 ||
    recorded.fixedOutputs.markdownBoundary.origin !== current.fixedOutputs.markdownBoundary.origin
  ) {
    throw new Error(`${MARKDOWN_BOUNDARY_OUTPUT} does not match recorded Bun readiness`);
  }
  if (recorded.fixedOutputs.tty.origin !== current.fixedOutputs.tty.origin) {
    throw new Error(`${TTY_GENERATED_OUTPUT} origin does not match recorded Bun readiness`);
  }
  const ttyDiff = compareStringMaps(
    TTY_GENERATED_OUTPUT,
    recorded.fixedOutputs.tty.files,
    current.fixedOutputs.tty.files,
  );
  if (ttyDiff !== undefined) {
    throw new Error(`${ttyDiff} — prepare a new clean checkout with Bun setup`);
  }
  if (
    recorded.fixedOutputs.ghosttyVt.path !== current.fixedOutputs.ghosttyVt.path ||
    recorded.fixedOutputs.ghosttyVt.sha256 !== current.fixedOutputs.ghosttyVt.sha256 ||
    recorded.fixedOutputs.ghosttyVt.origin !== current.fixedOutputs.ghosttyVt.origin
  ) {
    throw new Error(`${GHOSTTY_VT_OUTPUT} does not match recorded Bun readiness`);
  }

  return recorded;
}

/**
 * Fingerprint every input that governs `packages/web/generated/client-bundle.ts`:
 * sorted regular files under `packages/web/client/`, Bun Web builder/assembly/serializer
 * sources, effective bundler settings, resolution config, and Web's installed
 * dependency closure.
 */
export function computeBunWebInputFingerprint(root: string): {
  readonly inputSha256: string;
  readonly clientFiles: Record<string, string>;
} {
  const rootReal = realPathOf(root, root);
  assertNoLinkedParent(root, "packages/web/client");
  const clientDir = join(root, "packages/web/client");
  const clientFiles: Record<string, string> = {};

  function walkClient(dir: string, relPrefix: string): void {
    const names = readDirSorted(dir, relPrefix);
    for (const name of names) {
      const full = join(dir, name);
      const rel = `${relPrefix}/${name}`;
      const stats = requireLstat(full, rel);
      if (stats.isSymbolicLink()) {
        throw new Error(`Web client input ${rel} is a symbolic link`);
      }
      if (stats.isDirectory()) {
        walkClient(full, rel);
        continue;
      }
      if (!stats.isFile()) {
        throw new Error(`Web client input ${rel} is not a regular file`);
      }
      clientFiles[rel] = sha256Bytes(readRegularBytes(full, rel));
    }
  }
  walkClient(clientDir, "packages/web/client");

  const scripts: Record<string, string> = {};
  for (const rel of WEB_FIXED_SCRIPTS) {
    assertNoLinkedParent(root, rel);
    scripts[rel] = sha256Bytes(readRegularBytes(join(root, rel), rel));
  }

  const config: Record<string, string | null> = {
    "package.json": sha256Bytes(readRegularBytes(join(root, "package.json"), "package.json")),
    "packages/web/package.json": sha256Bytes(
      readRegularBytes(join(root, "packages/web/package.json"), "packages/web/package.json"),
    ),
    "bun.lock": sha256Bytes(readRegularBytes(join(root, "bun.lock"), "bun.lock")),
    "bunfig.toml":
      lstatUnfollowed(join(root, "bunfig.toml")) === undefined
        ? null
        : sha256Bytes(readRegularBytes(join(root, "bunfig.toml"), "bunfig.toml")),
    ".npmrc":
      lstatUnfollowed(join(root, ".npmrc")) === undefined
        ? null
        : sha256Bytes(readRegularBytes(join(root, ".npmrc"), ".npmrc")),
  };

  // Web-local installed dependency closure from packages/web/node_modules.
  const webNm = join(root, "packages/web/node_modules");
  const webEntries = collectNodeModulesEntries(rootReal, webNm, "packages/web/node_modules", true);
  const visitedStores = new Set<string>();
  const queue: string[] = [];
  for (const entry of Object.values(webEntries)) {
    const storeEntry = storeEntryNameFor(entry.canonicalTarget);
    if (storeEntry !== undefined) {
      queue.push(storeEntry);
    }
  }
  queue.sort();
  const webDeps: Record<string, string> = {};
  const bunStoreDir = join(root, "node_modules/.bun");
  while (queue.length > 0) {
    const storeEntry = queue.shift()!;
    if (visitedStores.has(storeEntry)) {
      continue;
    }
    visitedStores.add(storeEntry);
    const storeNmDir = join(bunStoreDir, storeEntry, "node_modules");
    const links = collectNodeModulesEntries(
      rootReal,
      storeNmDir,
      `node_modules/.bun/${storeEntry}/node_modules`,
      true,
    );
    for (const entry of Object.values(links)) {
      const pkgReal = join(rootReal, entry.canonicalTarget);
      if (entry.kind === "dir") {
        collectPackageRuntimeFiles(rootReal, pkgReal, webDeps);
      } else {
        const nextStore = storeEntryNameFor(entry.canonicalTarget);
        if (nextStore !== undefined && !visitedStores.has(nextStore)) {
          queue.push(nextStore);
        }
      }
    }
  }
  const sortedWebDeps = Object.fromEntries(
    Object.entries(webDeps).sort(([a], [b]) => a.localeCompare(b)),
  );

  const payload = JSON.stringify({
    bundler: BUN_WEB_BUNDLER_SETTINGS,
    clientFiles,
    scripts,
    config,
    webDeps: sortedWebDeps,
  });
  return {
    inputSha256: sha256Bytes(Buffer.from(payload, "utf8")),
    clientFiles,
  };
}

/** Build the Web receipt JSON payload for a newly published canonical Web module. */
export function createBunWebReceipt(inputSha256: string, moduleText: string): BunWebReceipt {
  const bytes = Buffer.from(moduleText, "utf8");
  return {
    schemaVersion: WEB_BUN_RECEIPT_SCHEMA_VERSION,
    bunVersion: PINNED_BUN_VERSION,
    inputSha256,
    moduleBytes: bytes.byteLength,
    moduleSha256: sha256Bytes(bytes),
  };
}

function parseWebReceipt(bytes: Buffer): BunWebReceipt {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new Error(`${WEB_BUN_RECEIPT} is malformed JSON: ${why(error)}`, { cause: error });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${WEB_BUN_RECEIPT} is not a JSON object`);
  }
  const obj = Object.fromEntries(Object.entries(parsed));
  const allowed = ["schemaVersion", "bunVersion", "inputSha256", "moduleBytes", "moduleSha256"];
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new Error(`${WEB_BUN_RECEIPT} contains unexpected field ${key}`);
    }
  }
  if (
    obj.schemaVersion !== WEB_BUN_RECEIPT_SCHEMA_VERSION ||
    obj.bunVersion !== PINNED_BUN_VERSION ||
    typeof obj.inputSha256 !== "string" ||
    !HEX_64.test(obj.inputSha256) ||
    typeof obj.moduleBytes !== "number" ||
    !Number.isSafeInteger(obj.moduleBytes) ||
    obj.moduleBytes <= 0 ||
    typeof obj.moduleSha256 !== "string" ||
    !HEX_64.test(obj.moduleSha256)
  ) {
    throw new Error(`${WEB_BUN_RECEIPT} has invalid receipt fields`);
  }
  return {
    schemaVersion: WEB_BUN_RECEIPT_SCHEMA_VERSION,
    bunVersion: PINNED_BUN_VERSION,
    inputSha256: obj.inputSha256,
    moduleBytes: obj.moduleBytes,
    moduleSha256: obj.moduleSha256,
  };
}

const WEB_REBUILD_GUIDANCE =
  "run `bun --no-install --no-env-file scripts/build-bun.ts --web-only` to regenerate the browser client";

/**
 * Verify that `packages/web/generated/client-bundle.ts` and its receipt
 * `packages/web/generated/.bun-client.json` form a stable, complete pair
 * matching the current Web inputs without evaluating the module.
 */
export function verifyBunWebCurrent(root: string): BunWebReceipt {
  assertNoLinkedParent(root, WEB_CLIENT_OUTPUT);
  const receiptPath = join(root, WEB_BUN_RECEIPT);
  const modulePath = join(root, WEB_CLIENT_OUTPUT);

  if (lstatUnfollowed(receiptPath) === undefined) {
    throw new Error(`${WEB_BUN_RECEIPT} is missing — ${WEB_REBUILD_GUIDANCE}`);
  }
  if (lstatUnfollowed(modulePath) === undefined) {
    throw new Error(`${WEB_CLIENT_OUTPUT} is missing — ${WEB_REBUILD_GUIDANCE}`);
  }

  // Read receipt -> module -> receipt to detect a concurrent rebuild crossing the read.
  const receiptBefore = readRegularBytes(receiptPath, WEB_BUN_RECEIPT);
  const moduleBytes = readRegularBytes(modulePath, WEB_CLIENT_OUTPUT);
  const receiptAfter = readRegularBytes(receiptPath, WEB_BUN_RECEIPT);
  if (!receiptBefore.equals(receiptAfter)) {
    throw new Error(
      `${WEB_BUN_RECEIPT} changed while reading ${WEB_CLIENT_OUTPUT} — retry or ${WEB_REBUILD_GUIDANCE}`,
    );
  }

  let receipt: BunWebReceipt;
  try {
    receipt = parseWebReceipt(receiptBefore);
  } catch (error) {
    throw new Error(`${why(error)} — ${WEB_REBUILD_GUIDANCE}`, { cause: error });
  }

  const moduleText = moduleBytes.toString("utf8");
  const partial = incompleteWebModule(moduleText);
  if (partial !== undefined) {
    throw new Error(`${WEB_CLIENT_OUTPUT} is incomplete (${partial}) — ${WEB_REBUILD_GUIDANCE}`);
  }
  if (moduleBytes.byteLength !== receipt.moduleBytes) {
    throw new Error(
      `${WEB_CLIENT_OUTPUT} byte length (${moduleBytes.byteLength}) does not match ${WEB_BUN_RECEIPT} ` +
        `(${receipt.moduleBytes}) — ${WEB_REBUILD_GUIDANCE}`,
    );
  }
  const actualModuleHash = sha256Bytes(moduleBytes);
  if (actualModuleHash !== receipt.moduleSha256) {
    throw new Error(
      `${WEB_CLIENT_OUTPUT} SHA-256 (${actualModuleHash}) does not match ${WEB_BUN_RECEIPT} ` +
        `(${receipt.moduleSha256}) — ${WEB_REBUILD_GUIDANCE}`,
    );
  }

  const { inputSha256 } = computeBunWebInputFingerprint(root);
  if (inputSha256 !== receipt.inputSha256) {
    throw new Error(
      `Web client inputs changed since ${WEB_CLIENT_OUTPUT} was built — ${WEB_REBUILD_GUIDANCE}`,
    );
  }

  return receipt;
}
