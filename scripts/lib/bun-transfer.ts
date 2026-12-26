/**
 * Verified transfer admission and provenance checking for separate Bun checkouts.
 *
 * Imports only built-ins and neutral local constants so admission runs before
 * workspace installation and cold preflight runs before any third-party module
 * is resolved. Received TypeScript is never evaluated.
 */

import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import process from "node:process";

import { MARKDOWN_BOUNDARY_SOURCE } from "./prepared.ts";

export const TRANSFER_SCHEMA = "xmd-bun-inputs-1";

export type ProducerOrigin = "local" | "transfer";

export interface TargetProducerRoles {
  readonly claude: "local";
  readonly markdown: ProducerOrigin;
  readonly tty: ProducerOrigin;
  readonly ghostty: "local";
}

export const TARGET_PRODUCER_ROLES: Readonly<Record<string, TargetProducerRoles>> = {
  "aarch64-apple-darwin": { claude: "local", markdown: "local", tty: "local", ghostty: "local" },
  "x86_64-apple-darwin": { claude: "local", markdown: "transfer", tty: "local", ghostty: "local" },
  "x86_64-unknown-linux-gnu": {
    claude: "local",
    markdown: "local",
    tty: "local",
    ghostty: "local",
  },
  "aarch64-unknown-linux-gnu": {
    claude: "local",
    markdown: "transfer",
    tty: "local",
    ghostty: "local",
  },
  "x86_64-pc-windows-msvc": {
    claude: "local",
    markdown: "transfer",
    tty: "transfer",
    ghostty: "local",
  },
};

const TRUSTED_SENDERS: Readonly<Record<string, readonly string[]>> = {
  "bun-1.5.0": ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu"],
  "deno-2.9.5": ["x86_64-unknown-linux-gnu"],
};

export interface ParsedTransferReceipt {
  readonly schema: typeof TRANSFER_SCHEMA;
  readonly commit: string;
  readonly tree: string;
  readonly senderTarget: string;
  readonly producerMode: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface TransferProvenance {
  readonly schema: typeof TRANSFER_SCHEMA;
  readonly receiptSha256: string;
  readonly commit: string;
  readonly tree: string;
  readonly senderTarget: string;
  readonly producerMode: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface AdmittedTransfer {
  readonly provenance: TransferProvenance;
  readonly markdownBytes: Uint8Array;
  readonly ttyFiles?: Readonly<Record<string, Uint8Array>>;
}

export interface GitHeadIdentity {
  readonly commit: string;
  readonly tree: string;
}

export interface GitTransferProbe {
  head(root: string): GitHeadIdentity;
  verifyTracked?(root: string, expectedTree: string): void;
}

const HEX_40 = /^[0-9a-f]{40}$/;
const HEX_64 = /^[0-9a-f]{64}$/;

const GIT_ENV_KEPT = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "HOME",
  "USERPROFILE",
  "TMPDIR",
  "TEMP",
  "TMP",
]);

function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function gitBlobSha1(bytes: Uint8Array): string {
  const header = Buffer.from(`blob ${bytes.byteLength}\0`, "utf8");
  return createHash("sha1").update(header).update(bytes).digest("hex");
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeGitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && GIT_ENV_KEPT.has(key.toUpperCase())) {
      env[key] = value;
    }
  }
  return {
    ...env,
    LC_ALL: "C",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
}

function runGit(root: string, args: readonly string[]): Buffer {
  const result = spawnSync("git", ["--no-replace-objects", ...args], {
    cwd: root,
    env: safeGitEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined) {
    throw new Error(`git ${args.join(" ")} failed to start: ${why(result.error)}`, {
      cause: result.error,
    });
  }
  if (result.status !== 0) {
    const stderr = (result.stderr ?? Buffer.alloc(0)).toString("utf8").trim();
    throw new Error(
      `git ${args.join(" ")} exited ${String(result.status)}${stderr ? `: ${stderr}` : ""}`,
    );
  }
  return result.stdout ?? Buffer.alloc(0);
}

function lstatUnfollowed(path: string, label: string): Stats {
  try {
    // Cold transfer admission runs before workspace installation or third-party imports.
    // oxlint-disable-next-line local/no-sync-filesystem
    return lstatSync(path);
  } catch (error) {
    throw new Error(`${label} cannot be read: ${why(error)}`, { cause: error });
  }
}

function readRegularFile(path: string, label: string): Buffer {
  const stats = lstatUnfollowed(path, label);
  if (!stats.isFile()) {
    throw new Error(`${label}: expected a regular file, not a link or directory`);
  }
  try {
    // Cold transfer admission runs before workspace installation or third-party imports.
    // oxlint-disable-next-line local/no-sync-filesystem
    return readFileSync(path);
  } catch (error) {
    throw new Error(`${label} cannot be read: ${why(error)}`, { cause: error });
  }
}

function readDirectoryNames(path: string, label: string): string[] {
  const stats = lstatUnfollowed(path, label);
  if (!stats.isDirectory()) {
    throw new Error(`${label}: expected a directory, not a link or file`);
  }
  try {
    // Cold transfer admission runs before workspace installation or third-party imports.
    // oxlint-disable-next-line local/no-sync-filesystem
    return readdirSync(path).sort();
  } catch (error) {
    throw new Error(`${label} cannot be listed: ${why(error)}`, { cause: error });
  }
}

function assertNoSymlinkPath(path: string, stopAt?: string): void {
  let current = resolve(path);
  const boundary = stopAt === undefined ? undefined : resolve(stopAt);
  while (true) {
    const stats = lstatUnfollowed(current, current);
    if (stats.isSymbolicLink()) {
      throw new Error(`refused symbolic link in transfer path: ${current}`);
    }
    if (boundary !== undefined && current === boundary) {
      return;
    }
    const parent = dirname(current);
    if (parent === current) {
      return;
    }
    current = parent;
  }
}

/** Return the required producer role assignment for a native target triple. */
export function rolesForTarget(target: string): TargetProducerRoles {
  const roles = TARGET_PRODUCER_ROLES[target];
  if (roles === undefined) {
    throw new Error(`unsupported native target: ${target}`);
  }
  return roles;
}

/** Whether a native target requires an external transfer packet during setup. */
export function targetRequiresTransfer(target: string): boolean {
  const roles = rolesForTarget(target);
  return roles.markdown === "transfer" || roles.tty === "transfer";
}

/** Read local Git HEAD commit and tree without replacement objects or index writes. */
export function readGitHeadIdentity(root: string): GitHeadIdentity {
  const format = runGit(root, ["rev-parse", "--show-object-format"]).toString("utf8").trim();
  if (format !== "sha1") {
    throw new Error(`unsupported Git object format: ${format}`);
  }
  const lines = runGit(root, ["rev-parse", "HEAD^{commit}", "HEAD^{tree}"])
    .toString("utf8")
    .trim()
    .split(/\r?\n/);
  const [commit, tree] = lines;
  if (lines.length !== 2 || !commit || !tree || !HEX_40.test(commit) || !HEX_40.test(tree)) {
    throw new Error(`could not resolve Git HEAD commit and tree in ${root}`);
  }
  return { commit, tree };
}

/**
 * Verify every tracked file in `root` against `expectedTree` by raw Git blob
 * identity and file kind, rejecting symlinks in place of regular files and
 * unexpected source additions to pinned Rust crates.
 */
export function verifyTrackedBytesAgainstTree(root: string, expectedTree: string): void {
  const raw = runGit(root, ["ls-tree", "-r", "-z", expectedTree]);
  const entries = raw
    .toString("utf8")
    .split("\0")
    .filter((entry) => entry.length > 0);
  if (entries.length === 0) {
    throw new Error(`git ls-tree returned no entries for ${expectedTree}`);
  }
  for (const entry of entries) {
    const tab = entry.indexOf("\t");
    if (tab < 0) {
      throw new Error(`malformed git ls-tree entry: ${entry}`);
    }
    const [mode, type, oid] = entry.slice(0, tab).split(" ");
    const rel = entry.slice(tab + 1);
    if (!mode || !type || !oid || !rel || rel.startsWith("/") || rel.split("/").includes("..")) {
      throw new Error(`invalid git ls-tree metadata: ${entry}`);
    }
    if (mode === "160000" || type !== "blob") {
      throw new Error(`unsupported tracked Git entry ${rel} (${mode} ${type})`);
    }
    const full = join(root, rel);
    const stats = lstatUnfollowed(full, `tracked file ${rel}`);
    if (mode === "120000") {
      if (!stats.isSymbolicLink()) {
        throw new Error(`tracked symlink ${rel} is no longer a symbolic link`);
      }
      // Cold transfer admission compares raw symlink target bytes to the tree blob.
      // oxlint-disable-next-line local/no-sync-filesystem
      const target = readlinkSync(full);
      const actualOid = gitBlobSha1(Buffer.from(target, "utf8"));
      if (actualOid !== oid) {
        throw new Error(`tracked symlink ${rel} diverges from Git tree ${expectedTree}`);
      }
      continue;
    }
    if (!stats.isFile()) {
      throw new Error(`tracked file ${rel} is not a regular file`);
    }
    // Cold transfer admission compares raw file bytes to the tree blob.
    // oxlint-disable-next-line local/no-sync-filesystem
    const bytes = readFileSync(full);
    const actualOid = gitBlobSha1(bytes);
    if (actualOid !== oid) {
      throw new Error(`tracked file ${rel} diverges from Git tree ${expectedTree}`);
    }
  }
  verifyRustCrateSources(root);
}

/** Reject unexpected files added to the two pinned Rust crate source directories. */
export function verifyRustCrateSources(root: string): void {
  const expectedDirs: ReadonlyArray<readonly [string, readonly string[]]> = [
    [`${MARKDOWN_BOUNDARY_SOURCE}src`, ["indent.rs", "lib.rs"]],
    ["packages/cli/vendor/tty/encoder/src", ["lib.rs"]],
  ];
  for (const [dir, expected] of expectedDirs) {
    const actual = readDirectoryNames(join(root, dir), dir);
    if (
      actual.length !== expected.length ||
      actual.some((name, index) => name !== expected[index])
    ) {
      throw new Error(
        `${dir}: expected source files [${expected.join(", ")}], actual [${actual.join(", ")}]`,
      );
    }
    for (const name of actual) {
      const full = join(root, dir, name);
      if (!lstatUnfollowed(full, `${dir}/${name}`).isFile()) {
        throw new Error(`${dir}/${name} is not a regular file`);
      }
    }
  }
}

/** Parse a transfer receipt in strict ASCII LF format. */
export function parseTransferReceipt(bytes: Uint8Array): ParsedTransferReceipt {
  for (const byte of bytes) {
    if (byte === 0x0d || byte > 0x7f) {
      throw new Error("transfer receipt must be ASCII with LF line endings only");
    }
  }
  const text = Buffer.from(bytes).toString("ascii");
  if (!text.endsWith("\n")) {
    throw new Error("transfer receipt must end with a single LF");
  }
  const lines = text.slice(0, -1).split("\n");
  if (lines.length < 6) {
    throw new Error(`transfer receipt is incomplete (${lines.length} lines)`);
  }
  const [schema, commit, tree, senderTarget, producerMode, ...fileLines] = lines;
  if (schema !== TRANSFER_SCHEMA) {
    throw new Error(`transfer receipt schema: expected ${TRANSFER_SCHEMA}, actual ${schema}`);
  }
  if (!commit || !HEX_40.test(commit)) {
    throw new Error(`transfer receipt commit is invalid: ${commit}`);
  }
  if (!tree || !HEX_40.test(tree)) {
    throw new Error(`transfer receipt tree is invalid: ${tree}`);
  }
  const allowedSenders = producerMode === undefined ? undefined : TRUSTED_SENDERS[producerMode];
  if (allowedSenders === undefined) {
    throw new Error(`transfer receipt producer mode is unsupported: ${producerMode}`);
  }
  if (!senderTarget || !allowedSenders.includes(senderTarget)) {
    throw new Error(
      `transfer receipt sender ${senderTarget} is not trusted for mode ${producerMode}`,
    );
  }
  const files: Record<string, string> = {};
  let previousPath: string | undefined;
  for (const line of fileLines) {
    const match = /^([0-9a-f]{64})  ([^\s].*)$/.exec(line);
    if (match === null) {
      throw new Error(`transfer receipt file line is malformed: ${JSON.stringify(line)}`);
    }
    const [, hash, relPath] = match;
    if (!hash || !relPath || !HEX_64.test(hash)) {
      throw new Error(`transfer receipt entry is invalid: ${JSON.stringify(line)}`);
    }
    if (
      relPath.startsWith("/") ||
      relPath.includes("\\") ||
      relPath.includes("\0") ||
      relPath.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
    ) {
      throw new Error(`transfer receipt path is unsafe: ${JSON.stringify(relPath)}`);
    }
    if (previousPath !== undefined && relPath <= previousPath) {
      throw new Error(
        `transfer receipt paths must be strictly sorted and unique (${relPath} after ${previousPath})`,
      );
    }
    previousPath = relPath;
    files[relPath] = hash;
  }
  return {
    schema: TRANSFER_SCHEMA,
    commit,
    tree,
    senderTarget,
    producerMode,
    files,
  };
}

function readLocalMarkdownRecipe(root: string): { wasmSha256: string; moduleSha256: string } {
  const path = join(root, MARKDOWN_BOUNDARY_SOURCE, "recipe.json");
  const parsed: unknown = JSON.parse(
    readRegularFile(path, `${MARKDOWN_BOUNDARY_SOURCE}recipe.json`).toString("utf8"),
  );
  const wasmSha256: unknown = Reflect.get(Object(parsed), "wasmSha256");
  const moduleSha256: unknown = Reflect.get(Object(parsed), "moduleSha256");
  if (
    typeof wasmSha256 !== "string" ||
    !HEX_64.test(wasmSha256) ||
    typeof moduleSha256 !== "string" ||
    !HEX_64.test(moduleSha256)
  ) {
    throw new Error(`${MARKDOWN_BOUNDARY_SOURCE}recipe.json is invalid`);
  }
  return { wasmSha256, moduleSha256 };
}

function readLocalTtyRuntimeHashes(root: string): Record<string, string> {
  const path = join(root, "packages/cli/vendor/tty/recipe.json");
  const parsed: unknown = JSON.parse(
    readRegularFile(path, "packages/cli/vendor/tty/recipe.json").toString("utf8"),
  );
  const expected: unknown = Reflect.get(Object(parsed), "expected");
  const runtime: unknown = Reflect.get(Object(expected), "runtime");
  if (typeof runtime !== "object" || runtime === null || Array.isArray(runtime)) {
    throw new Error("packages/cli/vendor/tty/recipe.json has no expected.runtime map");
  }
  const out: Record<string, string> = {};
  for (const [name, hash] of Object.entries(runtime)) {
    if (typeof hash !== "string" || !HEX_64.test(hash)) {
      throw new Error(`packages/cli/vendor/tty/recipe.json invalid runtime hash for ${name}`);
    }
    out[name] = hash;
  }
  return out;
}

/** Verify Markdown generated module bytes against local recipe without evaluating TS. */
export function verifyMarkdownBytesCold(
  label: string,
  bytes: Uint8Array,
  recipe: { readonly wasmSha256: string; readonly moduleSha256: string },
): void {
  const actualModuleHash = sha256Bytes(bytes);
  if (actualModuleHash !== recipe.moduleSha256) {
    throw new Error(
      `${label}: expected SHA-256 ${recipe.moduleSha256}, actual ${actualModuleHash}`,
    );
  }
  const text = Buffer.from(bytes).toString("latin1");
  const match = /^export const markdownBoundaryBase64: string = "([A-Za-z0-9+/=]+)";\n$/.exec(text);
  if (match === null) {
    throw new Error(`${label} is not the generated declaration`);
  }
  const wasm = Buffer.from(match[1]!, "base64");
  const canonical = `export const markdownBoundaryBase64: string = "${wasm.toString("base64")}";\n`;
  if (!Buffer.from(canonical, "latin1").equals(Buffer.from(bytes))) {
    throw new Error(`${label} is not the canonical base64 declaration`);
  }
  const actualWasmHash = sha256Bytes(wasm);
  if (actualWasmHash !== recipe.wasmSha256) {
    throw new Error(
      `${label} WASM: expected SHA-256 ${recipe.wasmSha256}, actual ${actualWasmHash}`,
    );
  }
}

export interface AdmitTransferOptions {
  readonly root: string;
  readonly target: string;
  readonly fromDir: string | undefined;
  readonly git?: GitTransferProbe;
}

/**
 * Admit an external transfer packet before workspace installation.
 *
 * Returns `undefined` on self-producing hosts (refusing any `--from` argument).
 * On receiving hosts, validates the external packet, receipt, Git revision/tree,
 * local tracked bytes, and recipe hashes, returning the verified bytes held in
 * private memory.
 */
export function admitTransferPacket({
  root,
  target,
  fromDir,
  git,
}: AdmitTransferOptions): AdmittedTransfer | undefined {
  const roles = rolesForTarget(target);
  const needsTransfer = targetRequiresTransfer(target);
  if (!needsTransfer) {
    if (fromDir !== undefined) {
      throw new Error(
        `transfer admission: ${target} produces all fixed modules locally and accepts no --from packet`,
      );
    }
    return undefined;
  }
  if (fromDir === undefined) {
    const needed = [
      roles.markdown === "transfer" ? "markdown" : undefined,
      roles.tty === "transfer" ? "tty" : undefined,
    ]
      .filter((role): role is string => role !== undefined)
      .join("+");
    throw new Error(
      `transfer admission: ${target} requires --from <dir> carrying verified ${needed} inputs`,
    );
  }

  const resolvedRoot = resolve(root);
  const resolvedFrom = resolve(fromDir);
  if (
    resolvedFrom === resolvedRoot ||
    resolvedFrom.startsWith(resolvedRoot + "/") ||
    resolvedFrom.startsWith(resolvedRoot + "\\")
  ) {
    throw new Error(
      `transfer admission: --from directory must lie outside the checkout (${resolvedFrom})`,
    );
  }
  if (!isAbsolute(resolvedFrom)) {
    throw new Error(`transfer admission: --from could not be resolved to an absolute path`);
  }
  // Refuse symbolic links at the packet directory itself.
  const fromStats = lstatUnfollowed(resolvedFrom, `transfer directory ${resolvedFrom}`);
  if (!fromStats.isDirectory()) {
    throw new Error(`transfer admission: ${resolvedFrom} is not a directory`);
  }
  // Also refuse external symlink ancestors that resolve back inside the checkout.
  // oxlint-disable-next-line local/no-sync-filesystem
  const rootReal = realpathSync(resolvedRoot);
  // oxlint-disable-next-line local/no-sync-filesystem
  const fromReal = realpathSync(resolvedFrom);
  if (
    fromReal === rootReal ||
    fromReal.startsWith(rootReal + "/") ||
    fromReal.startsWith(rootReal + "\\")
  ) {
    throw new Error(
      `transfer admission: --from directory aliases inside the checkout (${fromReal})`,
    );
  }

  const topEntries = readDirectoryNames(resolvedFrom, resolvedFrom);
  const expectedTop =
    roles.tty === "transfer"
      ? ["markdown-boundary.ts", "receipt", "tty"]
      : ["markdown-boundary.ts", "receipt"];
  if (
    topEntries.length !== expectedTop.length ||
    topEntries.some((name, index) => name !== expectedTop[index])
  ) {
    throw new Error(
      `transfer admission: expected entries [${expectedTop.join(", ")}] in ${resolvedFrom}, ` +
        `actual [${topEntries.join(", ")}]`,
    );
  }

  const receiptBytes = readRegularFile(join(resolvedFrom, "receipt"), "transfer receipt");
  const receipt = parseTransferReceipt(receiptBytes);

  const head = git ? git.head(resolvedRoot) : readGitHeadIdentity(resolvedRoot);
  if (receipt.commit !== head.commit) {
    throw new Error(
      `transfer admission: receipt commit ${receipt.commit} does not match checkout HEAD ${head.commit}`,
    );
  }
  if (receipt.tree !== head.tree) {
    throw new Error(
      `transfer admission: receipt tree ${receipt.tree} does not match checkout HEAD tree ${head.tree}`,
    );
  }
  if (git) {
    git.verifyTracked?.(resolvedRoot, head.tree);
  } else {
    verifyTrackedBytesAgainstTree(resolvedRoot, head.tree);
  }

  const markdownRecipe = readLocalMarkdownRecipe(resolvedRoot);
  const expectedTty =
    roles.tty === "transfer" ? readLocalTtyRuntimeHashes(resolvedRoot) : undefined;
  const expectedReceiptPaths = [
    "markdown-boundary.ts",
    ...(expectedTty === undefined
      ? []
      : Object.keys(expectedTty)
          .sort()
          .map((name) => `tty/${name}`)),
  ].sort();
  const actualReceiptPaths = Object.keys(receipt.files).sort();
  if (
    actualReceiptPaths.length !== expectedReceiptPaths.length ||
    actualReceiptPaths.some((name, index) => name !== expectedReceiptPaths[index])
  ) {
    throw new Error(
      `transfer admission: receipt file list does not match required roles for ${target}`,
    );
  }

  const markdownBytes = readRegularFile(
    join(resolvedFrom, "markdown-boundary.ts"),
    "transfer markdown-boundary.ts",
  );
  const actualMarkdownHash = sha256Bytes(markdownBytes);
  if (actualMarkdownHash !== receipt.files["markdown-boundary.ts"]) {
    throw new Error(
      `transfer admission: markdown-boundary.ts SHA-256 ${actualMarkdownHash} does not match receipt ${receipt.files["markdown-boundary.ts"]}`,
    );
  }
  verifyMarkdownBytesCold("transferred markdown-boundary.ts", markdownBytes, markdownRecipe);

  let ttyFiles: Record<string, Uint8Array> | undefined;
  if (expectedTty !== undefined) {
    const ttyDir = join(resolvedFrom, "tty");
    assertNoSymlinkPath(ttyDir, resolvedFrom);
    const presentTty = readDirectoryNames(ttyDir, "transfer tty/");
    const expectedTtyNames = Object.keys(expectedTty).sort();
    if (
      presentTty.length !== expectedTtyNames.length ||
      presentTty.some((name, index) => name !== expectedTtyNames[index])
    ) {
      throw new Error(
        `transfer admission: tty directory entries do not match local recipe (${presentTty.length} actual, ${expectedTtyNames.length} expected)`,
      );
    }
    ttyFiles = {};
    for (const name of expectedTtyNames) {
      const fileBytes = readRegularFile(join(ttyDir, name), `transfer tty/${name}`);
      const actualHash = sha256Bytes(fileBytes);
      const receiptHash = receipt.files[`tty/${name}`];
      const recipeHash = expectedTty[name];
      if (actualHash !== receiptHash) {
        throw new Error(
          `transfer admission: tty/${name} SHA-256 ${actualHash} does not match receipt ${receiptHash}`,
        );
      }
      if (actualHash !== recipeHash) {
        throw new Error(
          `transfer admission: tty/${name} SHA-256 ${actualHash} does not match local recipe ${recipeHash}`,
        );
      }
      ttyFiles[name] = fileBytes;
    }
  }

  return {
    provenance: {
      schema: receipt.schema,
      receiptSha256: sha256Bytes(receiptBytes),
      commit: receipt.commit,
      tree: receipt.tree,
      senderTarget: receipt.senderTarget,
      producerMode: receipt.producerMode,
      files: receipt.files,
    },
    markdownBytes,
    ttyFiles,
  };
}

/**
 * Re-verify recorded transfer provenance at cold preflight time.
 *
 * A receiving checkout's Git HEAD and tree must still match the admitted
 * transfer commit and tree so switching commits invalidates imported state
 * without needing the external packet directory at build time.
 */
export function verifyRecordedTransferProvenance(
  root: string,
  target: string,
  provenance: TransferProvenance | undefined,
  git?: Pick<GitTransferProbe, "head">,
  expectedFiles?: Readonly<Record<string, string>>,
): void {
  const needsTransfer = targetRequiresTransfer(target);
  if (!needsTransfer) {
    if (provenance !== undefined) {
      throw new Error(
        `prepared record has unexpected transfer provenance for self-producing target ${target}`,
      );
    }
    return;
  }
  if (provenance === undefined) {
    throw new Error(
      `prepared record is missing transfer provenance for receiving target ${target}`,
    );
  }
  if (provenance.schema !== TRANSFER_SCHEMA) {
    throw new Error(`prepared record has unsupported transfer schema ${provenance.schema}`);
  }
  const allowedSenders = TRUSTED_SENDERS[provenance.producerMode];
  if (allowedSenders === undefined || !allowedSenders.includes(provenance.senderTarget)) {
    throw new Error(
      `prepared record has untrusted transfer sender ${provenance.senderTarget} (${provenance.producerMode})`,
    );
  }
  if (
    !HEX_40.test(provenance.commit) ||
    !HEX_40.test(provenance.tree) ||
    !HEX_64.test(provenance.receiptSha256)
  ) {
    throw new Error("prepared record has malformed transfer provenance hashes");
  }
  if (
    typeof provenance.files !== "object" ||
    provenance.files === null ||
    Array.isArray(provenance.files)
  ) {
    throw new Error("prepared record has malformed transfer provenance file map");
  }
  const recordedKeys = Object.keys(provenance.files).sort();
  for (const key of recordedKeys) {
    const hash = provenance.files[key];
    if (typeof hash !== "string" || !HEX_64.test(hash)) {
      throw new Error(`prepared record has invalid transfer hash for ${key}`);
    }
  }
  if (expectedFiles !== undefined) {
    const expectedKeys = Object.keys(expectedFiles).sort();
    if (
      recordedKeys.length !== expectedKeys.length ||
      recordedKeys.some((key, index) => key !== expectedKeys[index])
    ) {
      throw new Error(
        `prepared record transfer files [${recordedKeys.join(", ")}] do not match required roles for ${target}`,
      );
    }
    for (const key of expectedKeys) {
      if (provenance.files[key] !== expectedFiles[key]) {
        throw new Error(
          `prepared record transfer hash for ${key} does not match current fixed output`,
        );
      }
    }
  }
  const head = git ? git.head(root) : readGitHeadIdentity(root);
  if (head.commit !== provenance.commit || head.tree !== provenance.tree) {
    throw new Error(
      `checkout HEAD (${head.commit} / ${head.tree}) no longer matches imported transfer ` +
        `(${provenance.commit} / ${provenance.tree}); prepare a new checkout with a matching transfer`,
    );
  }
}
