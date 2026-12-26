/**
 * Explicit native integration driver for separate Bun-only setup and offline
 * executable builds (`#1833` PR 5).
 *
 * Usage:
 *   bun --no-install --no-env-file scripts/test-bun-setup.ts --tree <git-tree-id>
 *   bun --no-install --no-env-file scripts/test-bun-setup.ts --revision <full-commit> --target <triple> [--from <dir>]
 *
 * Imports only Node built-ins at bootstrap so the outer driver can export the
 * requested Git tree or detached revision into a fresh temporary checkout and
 * load the exported proof before resolving any third-party module. Destructive
 * checks and installations happen strictly inside disposable directories.
 */

import { Buffer } from "node:buffer";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { withOutboundDenySession } from "./tests/bun-outbound-deny.ts";
import type { CommandExecOutcome } from "./tests/bun-outbound-deny.ts";

const PINNED_BUN_VERSION = "1.5.0";
const HEX_40 = /^[0-9a-f]{40}$/;
const WINDOWS = process.platform === "win32";

const USAGE = [
  "usage:",
  "  bun --no-install --no-env-file scripts/test-bun-setup.ts --tree <git-tree-id>",
  "  bun --no-install --no-env-file scripts/test-bun-setup.ts --revision <full-commit> --target <triple> [--from <dir>]",
].join("\n");

const FORBIDDEN_PATH_TOOLS = ["node", "deno", "bun", "npm", "npx", "pnpm", "tsx"];

const PROXY_AND_CA_KEYS = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
];

const WINDOWS_SYSTEM_KEYS = ["SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT"];

export type DriverArgs =
  | { readonly mode: "tree"; readonly tree: string }
  | {
      readonly mode: "revision";
      readonly revision: string;
      readonly target: string;
      readonly fromDir?: string;
    };

export interface ExportedProofOptions {
  readonly sourceRepo: string;
  readonly workRoot: string;
  readonly checkoutDir: string;
  readonly bunExecutable: string;
  readonly args: DriverArgs;
}

type SubprocessOutcome = CommandExecOutcome;

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sha256File(path: string): string {
  // Driver hashes exported artifacts and markers inside disposable trees.
  // oxlint-disable-next-line local/no-sync-filesystem
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function lstatOrNone(path: string): Stats | undefined {
  try {
    // Bootstrap and disposable-tree assertions inspect links without following them.
    // oxlint-disable-next-line local/no-sync-filesystem
    return lstatSync(path);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    ) {
      return undefined;
    }
    throw new Error(`${path} cannot be inspected: ${why(error)}`, { cause: error });
  }
}

function ensureDirSync(path: string): void {
  // Bootstrap creates private disposable scratch directories before setup.
  // oxlint-disable-next-line local/no-sync-filesystem
  mkdirSync(path, { recursive: true });
}

function listDirSync(path: string): string[] {
  // Disposable-tree checks inspect cache emptiness and generated entry sets.
  // oxlint-disable-next-line local/no-sync-filesystem
  return readdirSync(path).toSorted();
}

function snapshotGeneratedDirs(repoRoot: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const walk = (relDir: string): void => {
    const absDir = join(repoRoot, relDir);
    const stat = lstatOrNone(absDir);
    if (stat === undefined) {
      return;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      entries[relDir] = `non-dir:${stat.isSymbolicLink() ? "symlink" : "other"}`;
      return;
    }
    for (const name of listDirSync(absDir)) {
      const rel = `${relDir}/${name}`;
      const abs = join(repoRoot, rel);
      const child = lstatOrNone(abs);
      if (child === undefined) {
        continue;
      }
      if (child.isSymbolicLink()) {
        entries[rel] = "symlink";
      } else if (child.isDirectory()) {
        walk(rel);
      } else if (child.isFile()) {
        entries[rel] = sha256File(abs);
      } else {
        entries[rel] = "other";
      }
    }
  };
  for (const pkg of ["acp", "core", "cli", "web"]) {
    walk(`packages/${pkg}/generated`);
  }
  return entries;
}

function assertEqualGeneratedSnapshots(
  label: string,
  before: Record<string, string>,
  after: Record<string, string>,
): void {
  const beforeKeys = Object.keys(before).toSorted();
  const afterKeys = Object.keys(after).toSorted();
  const diffs: string[] = [];
  for (const key of new Set([...beforeKeys, ...afterKeys])) {
    if (before[key] !== after[key]) {
      diffs.push(`${key}: before=${before[key] ?? "<absent>"} after=${after[key] ?? "<absent>"}`);
    }
  }
  if (diffs.length > 0) {
    throw new Error(`[${label}] caller supplied generated modules changed:\n${diffs.join("\n")}`);
  }
}

function assertBootstrapLaunch(): void {
  if (process.versions.bun !== PINNED_BUN_VERSION) {
    throw new Error(
      `bootstrap: requires Bun ${PINNED_BUN_VERSION}, not ${process.versions.bun ?? "another runtime"}`,
    );
  }
  if (!isAbsolute(process.execPath)) {
    throw new Error(`bootstrap: Bun executable path must be absolute (${process.execPath})`);
  }
  const execArgv = process.execArgv;
  if (!execArgv.includes("--no-install") || !execArgv.includes("--no-env-file")) {
    throw new Error(
      "bootstrap: invoke with `bun --no-install --no-env-file scripts/test-bun-setup.ts ...`",
    );
  }
}

export function parseDriverArgs(args: readonly string[]): DriverArgs {
  let tree: string | undefined;
  let revision: string | undefined;
  let target: string | undefined;
  let fromDir: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    const value = args[i + 1];
    if (value === undefined || value.trim() === "" || value.startsWith("-")) {
      throw new Error(`arguments: ${String(flag)} requires a non-flag value\n${USAGE}`);
    }
    if (flag === "--tree") {
      if (tree !== undefined) {
        throw new Error(`arguments: duplicate --tree\n${USAGE}`);
      }
      tree = value;
      i += 1;
      continue;
    }
    if (flag === "--revision") {
      if (revision !== undefined) {
        throw new Error(`arguments: duplicate --revision\n${USAGE}`);
      }
      revision = value;
      i += 1;
      continue;
    }
    if (flag === "--target") {
      if (target !== undefined) {
        throw new Error(`arguments: duplicate --target\n${USAGE}`);
      }
      target = value;
      i += 1;
      continue;
    }
    if (flag === "--from") {
      if (fromDir !== undefined) {
        throw new Error(`arguments: duplicate --from\n${USAGE}`);
      }
      fromDir = resolve(process.cwd(), value);
      i += 1;
      continue;
    }
    throw new Error(`arguments: unknown flag ${String(flag)}\n${USAGE}`);
  }

  if (tree !== undefined) {
    if (revision !== undefined || target !== undefined || fromDir !== undefined) {
      throw new Error(
        `arguments: --tree cannot be combined with --revision, --target or --from\n${USAGE}`,
      );
    }
    if (!HEX_40.test(tree)) {
      throw new Error(`arguments: --tree must be a full 40-char lowercase Git tree ID (${tree})`);
    }
    return { mode: "tree", tree };
  }

  if (revision !== undefined || target !== undefined) {
    if (revision === undefined || target === undefined) {
      throw new Error(`arguments: --revision and --target must be provided together\n${USAGE}`);
    }
    if (!HEX_40.test(revision)) {
      throw new Error(
        `arguments: --revision must be a full 40-char lowercase Git commit SHA (${revision})`,
      );
    }
    return { mode: "revision", revision, target, ...(fromDir === undefined ? {} : { fromDir }) };
  }

  throw new Error(`arguments: missing --tree or --revision --target\n${USAGE}`);
}

function safeGitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of [
    "PATH",
    "HOME",
    "USERPROFILE",
    "TMPDIR",
    "TEMP",
    "TMP",
    ...WINDOWS_SYSTEM_KEYS,
  ]) {
    const val = process.env[key];
    if (val !== undefined) {
      env[key] = val;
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

function runGitSync(cwd: string, args: readonly string[]): Buffer {
  const result = spawnSync("git", ["--no-replace-objects", ...args], {
    cwd,
    env: safeGitEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 128 * 1024 * 1024,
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

function exportTreeToDirectory(sourceRepo: string, tree: string, destDir: string): void {
  const verified = runGitSync(sourceRepo, ["rev-parse", "--verify", `${tree}^{tree}`])
    .toString("utf8")
    .trim();
  if (verified !== tree) {
    throw new Error(`git tree ${tree} resolved to ${verified}`);
  }
  ensureDirSync(destDir);
  const tarBytes = runGitSync(sourceRepo, ["archive", "--format=tar", tree]);
  const untar = spawnSync("tar", ["-xf", "-", "-C", destDir], {
    input: tarBytes,
    env: safeGitEnv(),
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
  if (untar.error !== undefined || untar.status !== 0) {
    const stderr = (untar.stderr ?? Buffer.alloc(0)).toString("utf8").trim();
    throw new Error(
      `tar extraction failed: ${untar.error ? why(untar.error) : `exit ${String(untar.status)}`} ${stderr}`,
    );
  }
}

function cloneRevisionToDirectory(sourceRepo: string, revision: string, destDir: string): void {
  const verified = runGitSync(sourceRepo, ["rev-parse", "--verify", `${revision}^{commit}`])
    .toString("utf8")
    .trim();
  if (verified !== revision) {
    throw new Error(`git commit ${revision} resolved to ${verified}`);
  }
  runGitSync(sourceRepo, [
    "clone",
    "--no-hardlinks",
    "--no-checkout",
    "-c",
    "core.autocrlf=false",
    "-c",
    "core.eol=lf",
    sourceRepo,
    destDir,
  ]);
  runGitSync(destDir, ["checkout", "--detach", revision]);
  const head = runGitSync(destDir, ["rev-parse", "HEAD^{commit}"]).toString("utf8").trim();
  if (head !== revision) {
    throw new Error(`detached clone HEAD is ${head}, expected ${revision}`);
  }
}

function formatFailureContext(
  phase: string,
  hostTarget: string,
  outcome: SubprocessOutcome,
  detail: string,
): string {
  const maxExcerpt = 4_000;
  const clip = (text: string): string =>
    text.length <= maxExcerpt
      ? text
      : `${text.slice(0, maxExcerpt)}\n... [truncated ${text.length - maxExcerpt} chars]`;
  return [
    `[phase: ${phase}] ${detail}`,
    `host: ${hostTarget}`,
    `cwd: ${outcome.cwd}`,
    `command: ${[outcome.command, ...outcome.argv].join(" ")}`,
    `exit: ${String(outcome.status)} signal: ${String(outcome.signal)} timedOut: ${String(outcome.timedOut)} durationMs: ${outcome.durationMs}`,
    `--- stdout ---\n${clip(outcome.stdout)}`,
    `--- stderr ---\n${clip(outcome.stderr)}`,
  ].join("\n");
}

function runSubprocess(options: {
  readonly command: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly timeoutMs: number;
  readonly streamOutput?: boolean;
}): Promise<SubprocessOutcome> {
  return new Promise((resolvePromise, rejectPromise) => {
    const started = Date.now();
    let timedOut = false;
    let killEscalation: ReturnType<typeof setTimeout> | undefined;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    const child = spawn(options.command, [...options.argv], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: !WINDOWS,
    });

    const signalTree = (sig: NodeJS.Signals): void => {
      if (child.pid === undefined) {
        return;
      }
      try {
        process.kill(WINDOWS ? child.pid : -child.pid, sig);
      } catch {
        try {
          child.kill(sig);
        } catch {
          // Process already exited.
        }
      }
    };

    const watchdog = setTimeout(() => {
      timedOut = true;
      signalTree("SIGTERM");
      killEscalation = setTimeout(() => {
        signalTree("SIGKILL");
      }, 3_000);
      killEscalation.unref?.();
    }, options.timeoutMs);
    watchdog.unref?.();

    const clearTimers = (): void => {
      clearTimeout(watchdog);
      if (killEscalation !== undefined) {
        clearTimeout(killEscalation);
        killEscalation = undefined;
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutChunks.push(chunk);
      if (options.streamOutput) {
        process.stdout.write(chunk);
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrChunks.push(chunk);
      if (options.streamOutput) {
        process.stderr.write(chunk);
      }
    });

    child.on("error", (error) => {
      clearTimers();
      rejectPromise(error);
    });
    child.on("close", (status, signal) => {
      clearTimers();
      resolvePromise({
        command: options.command,
        argv: options.argv,
        cwd: options.cwd,
        status,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        timedOut,
        durationMs: Date.now() - started,
      });
    });
  });
}

function findRustupDir(inheritedPath: string | undefined): string | undefined {
  if (!inheritedPath) {
    return undefined;
  }
  const binary = WINDOWS ? "rustup.exe" : "rustup";
  for (const dir of inheritedPath.split(delimiter)) {
    if (dir !== "" && lstatOrNone(join(dir, binary)) !== undefined) {
      return dir;
    }
  }
  const defaultCargoBin = process.env.HOME ? join(process.env.HOME, ".cargo", "bin") : undefined;
  if (defaultCargoBin && lstatOrNone(join(defaultCargoBin, binary)) !== undefined) {
    return defaultCargoBin;
  }
  return undefined;
}

function directoryHasForbiddenJsTool(dir: string): string | undefined {
  for (const tool of FORBIDDEN_PATH_TOOLS) {
    const names = WINDOWS ? [`${tool}.exe`, `${tool}.cmd`, `${tool}.bat`] : [tool];
    for (const name of names) {
      if (lstatOrNone(join(dir, name)) !== undefined) {
        return join(dir, name);
      }
    }
  }
  return undefined;
}

function buildCleanPath(options: {
  readonly includeRustup: boolean;
  readonly inheritedPath: string | undefined;
}): string {
  const dirs: string[] = [];
  if (WINDOWS) {
    const sysRoot = process.env.SystemRoot ?? "C:\\Windows";
    dirs.push(join(sysRoot, "System32"), sysRoot);
    if (options.inheritedPath) {
      for (const dir of options.inheritedPath.split(delimiter)) {
        if (dir === "" || dirs.includes(dir)) {
          continue;
        }
        if (directoryHasForbiddenJsTool(dir) === undefined) {
          dirs.push(dir);
        }
      }
    }
  } else {
    if (options.includeRustup) {
      const rustupDir = findRustupDir(options.inheritedPath);
      if (rustupDir === undefined) {
        throw new Error("environment: rustup proxy directory is required for local Rust producers");
      }
      const forbiddenInRustup = directoryHasForbiddenJsTool(rustupDir);
      if (forbiddenInRustup !== undefined) {
        throw new Error(
          `environment: rustup directory ${rustupDir} contains forbidden JS tool ${forbiddenInRustup}`,
        );
      }
      dirs.push(rustupDir);
    }
    for (const sysDir of ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]) {
      if (lstatOrNone(sysDir)?.isDirectory()) {
        const forbidden = directoryHasForbiddenJsTool(sysDir);
        if (forbidden !== undefined) {
          throw new Error(
            `environment: system directory ${sysDir} contains forbidden JS tool ${forbidden}`,
          );
        }
        dirs.push(sysDir);
      }
    }
  }
  return dirs.join(delimiter);
}

function buildPrivatePhaseEnv(options: {
  readonly phaseRoot: string;
  readonly pathValue: string;
  readonly includeProxies: boolean;
  readonly bunRegistry?: string;
}): { readonly env: Record<string, string>; readonly bunCacheDir: string } {
  const dirs = {
    home: join(options.phaseRoot, "home"),
    xdgConfig: join(options.phaseRoot, "xdg-config"),
    xdgCache: join(options.phaseRoot, "xdg-cache"),
    tmp: join(options.phaseRoot, "tmp"),
    bunCache: join(options.phaseRoot, "bun-cache"),
    rustup: join(options.phaseRoot, "rustup"),
    cargo: join(options.phaseRoot, "cargo"),
  };
  for (const dir of Object.values(dirs)) {
    ensureDirSync(dir);
  }
  const env: Record<string, string> = {
    PATH: options.pathValue,
    LC_ALL: "C",
    HOME: dirs.home,
    USERPROFILE: dirs.home,
    XDG_CONFIG_HOME: dirs.xdgConfig,
    XDG_CACHE_HOME: dirs.xdgCache,
    APPDATA: dirs.xdgConfig,
    LOCALAPPDATA: dirs.xdgCache,
    TMPDIR: dirs.tmp,
    TEMP: dirs.tmp,
    TMP: dirs.tmp,
    BUN_INSTALL_CACHE_DIR: dirs.bunCache,
    RUSTUP_HOME: dirs.rustup,
    CARGO_HOME: dirs.cargo,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  };
  if (WINDOWS) {
    for (const key of WINDOWS_SYSTEM_KEYS) {
      const val = process.env[key];
      if (val !== undefined) {
        env[key] = val;
      }
    }
  }
  if (options.includeProxies) {
    for (const key of PROXY_AND_CA_KEYS) {
      const val = process.env[key];
      if (val !== undefined) {
        env[key] = val;
      }
    }
  }
  if (options.bunRegistry !== undefined) {
    env.BUN_CONFIG_REGISTRY = options.bunRegistry;
  }
  return { env, bunCacheDir: dirs.bunCache };
}

const CA_CERT_KEYS = ["SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS"];

function startLocalProbeServer(): Promise<{
  readonly url: string;
  readonly requests: string[];
  close(): Promise<void>;
}> {
  return new Promise((resolvePromise, rejectPromise) => {
    const requests: string[] = [];
    const server = createServer((req, res) => {
      requests.push(`${req.method ?? "GET"} ${req.url ?? "/"}`);
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("probe-ok");
    });
    server.on("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        rejectPromise(new Error("local probe server did not bind a TCP port"));
        return;
      }
      resolvePromise({
        url: `http://127.0.0.1:${addr.port}/`,
        requests,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

function startUnreachableRegistryServer(): Promise<{
  readonly url: string;
  readonly hits: string[];
  close(): Promise<void>;
}> {
  return new Promise((resolvePromise, rejectPromise) => {
    const hits: string[] = [];
    const server = createServer((req, res) => {
      hits.push(`${req.method ?? "GET"} ${req.url ?? "/"}`);
      res.writeHead(503, { "content-type": "text/plain" });
      res.end("offline registry disabled");
    });
    server.on("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        rejectPromise(new Error("unreachable registry server did not bind a TCP port"));
        return;
      }
      resolvePromise({
        url: `http://127.0.0.1:${addr.port}/`,
        hits,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

const HOST_MODULES_DOC = [
  "```js eval",
  'import { createContext } from "effection";',
  'const context = createContext("probe", 20);',
  "yield* sleep(0);",
  "const task = yield* spawn(function* () {",
  "  return (yield* context.expect()) + 22;",
  "});",
  "const total = yield* task;",
  "```",
  "",
  "The total is {total}",
  "",
].join("\n");

const QUERY_DOC = [
  '<File path="input.json" as="text" />',
  "",
  `<Query value={text} yq='from_json | [.checks[] | select(.ok == false) | .name]' as="failing" />`,
  "",
  '<Glob include={["input.json"]} as="paths" />',
  "",
  `<Query value={paths} yq='[.[] | {"path": .}]' as="listed" />`,
  "",
  "JSON:<Json value={failing} />",
  "",
  "YAML:<Yaml value={failing} />",
  "",
  'OBJ:<Query value={listed} yq=".[0]" />',
  "",
  'FALSE:<Query value={text} yq="from_json | .checks[0].ok | not" />',
  "",
  'NULL:<Query value={text} yq="from_json | .missing" />',
  "",
  'EMPTY:<Query value={text} yq="[from_json | .missing[]?]" />',
  "",
].join("\n");

const QUERY_INPUT = JSON.stringify(
  {
    service: "api",
    checks: [
      { name: "boot", ok: true },
      { name: "ping", ok: false },
    ],
    next: "cursor-2",
  },
  null,
  2,
);

const ENDLESS_CMD = WINDOWS ? ["ping", "-n", "600", "127.0.0.1"] : ["/bin/sleep", "600"];

const ABANDONED_DOC = [
  "```js eval",
  'import { exec } from "@executablemd/runtime";',
  "const outcome = yield* (function* () {",
  "  try {",
  `    yield* exec({ command: ${JSON.stringify(ENDLESS_CMD)}, timeout: 1000 });`,
  '    return "finished";',
  "  } catch (error) {",
  "    return error.message;",
  "  }",
  "})();",
  "```",
  "",
  "{outcome}",
  "",
].join("\n");

function elsewhereEnv(directory: string, cacheDir: string): Record<string, string> {
  const base: Record<string, string> = {
    BUN_INSTALL_CACHE_DIR: cacheDir,
    BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
  };
  if (!WINDOWS) {
    return { PATH: directory, HOME: directory, TMPDIR: directory, ...base };
  }
  const system = process.env.SystemRoot ?? "C:\\Windows";
  return {
    PATH: join(system, "System32"),
    SystemRoot: system,
    USERPROFILE: directory,
    LOCALAPPDATA: directory,
    APPDATA: directory,
    TEMP: directory,
    TMP: directory,
    ...base,
  };
}

function announcingPluginSource(marker: string): string {
  return [
    `console.error(${JSON.stringify(`${marker}: loaded`)});`,
    "export default {",
    `  name: ${JSON.stringify(marker)},`,
    "  *install(request) {",
    `    console.error(${JSON.stringify(`${marker}: installed for `)} + request.command);`,
    "    return undefined;",
    "  },",
    "};",
    "",
  ].join("\n");
}

function runWebFormProbe(options: {
  readonly binary: string;
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly timeoutMs: number;
}): Promise<{ readonly page: string; readonly client: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(options.binary, ["run", "form.md"], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: !WINDOWS,
    });
    let stderr = "";
    let settled = false;

    const stopChild = (): void => {
      if (child.pid === undefined) {
        return;
      }
      try {
        process.kill(WINDOWS ? child.pid : -child.pid, "SIGTERM");
      } catch {
        try {
          child.kill("SIGTERM");
        } catch {
          // Already exited.
        }
      }
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        stopChild();
        rejectPromise(new Error(`WebForm server timed out before serving\n${stderr}`));
      }
    }, options.timeoutMs);
    timer.unref?.();

    const finish = (fn: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      stopChild();
      fn();
    };

    child.on("error", (error) => finish(() => rejectPromise(error)));
    child.on("close", (code) => {
      finish(() =>
        rejectPromise(new Error(`WebForm exited ${String(code)} before URL\n${stderr}`)),
      );
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      const match = /http:\/\/127\.0\.0\.1:\d+\/f\/[\w-]+\/(?=\s)/.exec(stderr);
      if (match === null || settled) {
        return;
      }
      const url = match[0];
      Promise.all([
        fetch(url).then((r) => {
          if (!r.ok) {
            throw new Error(`GET ${url} -> ${r.status}`);
          }
          return r.text();
        }),
        fetch(`${url}client.js`).then((r) => {
          if (!r.ok) {
            throw new Error(`GET ${url}client.js -> ${r.status}`);
          }
          return r.text();
        }),
      ])
        .then(([page, client]) => {
          finish(() => resolvePromise({ page, client }));
        })
        .catch((error) => {
          finish(() => rejectPromise(error));
        });
    });
  });
}

/**
 * Execute the cold-to-ready-to-offline proof inside the freshly exported
 * checkout. Loaded dynamically from `<checkoutDir>/scripts/test-bun-setup.ts`
 * before any third-party module is resolved.
 */
export async function runExportedProof(options: ExportedProofOptions): Promise<void> {
  const { checkoutDir, workRoot, bunExecutable, args } = options;
  const sourceGeneratedBefore = snapshotGeneratedDirs(options.sourceRepo);

  // Import built-in-only helpers directly from the exported checkout.
  const bunHostMod = await import(pathToFileURL(join(checkoutDir, "scripts/lib/bun-host.ts")).href);
  const bunTransferMod = await import(
    pathToFileURL(join(checkoutDir, "scripts/lib/bun-transfer.ts")).href
  );
  const preparedMod = await import(
    pathToFileURL(join(checkoutDir, "scripts/lib/prepared.ts")).href
  );
  const preparedBunMod = await import(
    pathToFileURL(join(checkoutDir, "scripts/lib/prepared-bun.ts")).href
  );

  const host = bunHostMod.verifyBunHost({
    expectedTarget: args.mode === "revision" ? args.target : undefined,
  });
  const roles = bunTransferMod.rolesForTarget(host.target);
  const needsLocalRust = roles.markdown === "local" || roles.tty === "local";

  if (args.mode === "tree" && bunTransferMod.targetRequiresTransfer(host.target)) {
    throw new Error(
      `--tree mode is only supported on self-producing hosts, not ${host.target} (use --revision --target --from)`,
    );
  }

  console.log(
    `[host] verified ${host.target} (${host.platform}/${host.architecture}) Bun ${host.bun} at ${bunExecutable}`,
  );
  console.log(
    `[checkout] fresh export at ${checkoutDir} (mode=${args.mode}, roles=claude:${roles.claude},markdown:${roles.markdown},tty:${roles.tty},ghostty:${roles.ghostty})`,
  );

  // Confirm starting tree has zero node_modules and zero generated outputs.
  for (const rel of [
    "node_modules",
    "packages/acp/generated",
    "packages/core/generated",
    "packages/cli/generated",
    "packages/web/generated",
  ]) {
    if (lstatOrNone(join(checkoutDir, rel)) !== undefined) {
      throw new Error(`[cold] fresh checkout unexpectedly contains ${rel}`);
    }
  }

  const setupPath = buildCleanPath({
    includeRustup: needsLocalRust,
    inheritedPath: process.env.PATH,
  });
  const { env: setupEnv, bunCacheDir: setupCacheDir } = buildPrivatePhaseEnv({
    phaseRoot: join(workRoot, "phase-setup"),
    pathValue: setupPath,
    includeProxies: true,
  });

  // Phase 1: Cold refusal checks before any installation.
  console.log(
    "[phase 1/6] verifying cold refusals, sentinel guard and admission refusal before setup",
  );
  const coldCases: ReadonlyArray<{
    readonly name: string;
    readonly argv: readonly string[];
    readonly expectPattern: RegExp;
  }> = [
    {
      name: "cold build-bun.ts",
      argv: ["--no-install", "--no-env-file", "scripts/build-bun.ts"],
      expectPattern: /setup-bun\.ts|\.xmd-bun-prepared\.json/,
    },
    {
      name: "cold compile-bun.ts",
      argv: ["--no-install", "--no-env-file", "scripts/compile-bun.ts"],
      expectPattern: /setup-bun\.ts|unprepared/,
    },
    {
      name: "setup-bun.ts missing --no-env-file",
      argv: ["--no-install", "scripts/setup-bun.ts"],
      expectPattern: /--no-env-file/,
    },
    {
      name: "setup-bun.ts unknown flag",
      argv: ["--no-install", "--no-env-file", "scripts/setup-bun.ts", "--unknown-flag"],
      expectPattern: /usage:/,
    },
    ...(bunTransferMod.targetRequiresTransfer(host.target)
      ? [
          {
            name: "setup-bun.ts missing required --from",
            argv: ["--no-install", "--no-env-file", "scripts/setup-bun.ts"],
            expectPattern: /requires --from/,
          },
        ]
      : [
          {
            name: "setup-bun.ts unwanted --from on self-producing host",
            argv: [
              "--no-install",
              "--no-env-file",
              "scripts/setup-bun.ts",
              "--from",
              join(workRoot, "unused-transfer"),
            ],
            expectPattern: /accepts no --from packet/,
          },
        ]),
  ];
  for (const check of coldCases) {
    const res = await runSubprocess({
      command: bunExecutable,
      argv: check.argv,
      cwd: checkoutDir,
      env: setupEnv,
      timeoutMs: 30_000,
    });
    if (res.status === 0 || res.timedOut) {
      throw new Error(
        formatFailureContext(
          "cold-refusal",
          host.target,
          res,
          `${check.name} unexpectedly succeeded`,
        ),
      );
    }
    const combined = `${res.stdout}\n${res.stderr}`;
    if (!check.expectPattern.test(combined)) {
      throw new Error(
        formatFailureContext(
          "cold-refusal",
          host.target,
          res,
          `${check.name} output did not match ${String(check.expectPattern)}`,
        ),
      );
    }
    if (lstatOrNone(join(checkoutDir, "node_modules")) !== undefined) {
      throw new Error(`[cold-refusal] ${check.name} created node_modules`);
    }
    if (listDirSync(setupCacheDir).length !== 0) {
      throw new Error(`[cold-refusal] ${check.name} populated BUN_INSTALL_CACHE_DIR`);
    }
  }

  // F1 cold sentinel: damaged effection link/entry must refuse before resolution and never execute sentinel.
  const coldSentinelFile = join(workRoot, "cold-effection-sentinel.txt");
  const coldEffectionDir = join(checkoutDir, "node_modules/effection");
  ensureDirSync(coldEffectionDir);
  // Disposable cold-refusal sentinel inside scratch checkout, removed before setup.
  // oxlint-disable-next-line local/no-sync-filesystem
  writeFileSync(
    join(coldEffectionDir, "package.json"),
    '{"name":"effection","version":"4.1.0","main":"index.js"}\n',
  );
  // oxlint-disable-next-line local/no-sync-filesystem
  writeFileSync(
    join(coldEffectionDir, "index.js"),
    `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(coldSentinelFile)}, "ran");\n`,
  );
  try {
    for (const script of ["scripts/build-bun.ts", "scripts/compile-bun.ts"]) {
      const sentinelRun = await runSubprocess({
        command: bunExecutable,
        argv: ["--no-install", "--no-env-file", script],
        cwd: checkoutDir,
        env: setupEnv,
        timeoutMs: 30_000,
      });
      const combined = `${sentinelRun.stdout}\n${sentinelRun.stderr}`;
      if (
        sentinelRun.status === 0 ||
        !/setup-bun\.ts|\.xmd-bun-prepared\.json/.test(combined) ||
        lstatOrNone(coldSentinelFile) !== undefined
      ) {
        throw new Error(
          formatFailureContext(
            "cold-sentinel",
            host.target,
            sentinelRun,
            `${script} failed cold sentinel refusal check`,
          ),
        );
      }
    }
  } finally {
    // oxlint-disable-next-line local/no-sync-filesystem
    rmSync(join(checkoutDir, "node_modules"), { recursive: true, force: true });
  }
  console.log(
    `[phase 1/6] passed (${coldCases.length} cold refusals + damaged-Effection sentinel, zero install/cache writes)`,
  );

  // Phase 2: Real full Bun setup from zero.
  console.log("[phase 2/6] running real full Bun setup from zero");
  const lockBefore = sha256File(join(checkoutDir, "bun.lock"));
  const setupArgv = [
    "--no-install",
    "--no-env-file",
    "scripts/setup-bun.ts",
    ...(args.mode === "revision" && args.fromDir !== undefined ? ["--from", args.fromDir] : []),
  ];
  const setupResult = await runSubprocess({
    command: bunExecutable,
    argv: setupArgv,
    cwd: checkoutDir,
    env: setupEnv,
    timeoutMs: 20 * 60_000,
    streamOutput: true,
  });
  if (setupResult.status !== 0 || setupResult.timedOut) {
    throw new Error(
      formatFailureContext(
        "setup-from-zero",
        host.target,
        setupResult,
        "scripts/setup-bun.ts failed",
      ),
    );
  }
  const lockAfterSetup = sha256File(join(checkoutDir, "bun.lock"));
  if (lockBefore !== lockAfterSetup) {
    throw new Error(
      `[setup-from-zero] bun.lock changed: before=${lockBefore} after=${lockAfterSetup}`,
    );
  }
  if (lstatOrNone(join(checkoutDir, preparedMod.PREPARED_MARKER)) !== undefined) {
    throw new Error(`[setup-from-zero] Deno marker ${preparedMod.PREPARED_MARKER} must not exist`);
  }
  const bunMarkerPath = join(checkoutDir, preparedMod.BUN_PREPARED_MARKER);
  if (!lstatOrNone(bunMarkerPath)?.isFile()) {
    throw new Error(`[setup-from-zero] missing regular file ${preparedMod.BUN_PREPARED_MARKER}`);
  }
  const preparedRecord = preparedBunMod.verifyBunPrepared({ root: checkoutDir });
  const initialWebReceipt = preparedBunMod.verifyBunWebCurrent(checkoutDir);
  const markerShaAfterSetup = sha256File(bunMarkerPath);
  if (
    args.mode === "revision" &&
    sourceGeneratedBefore["packages/acp/generated/claude-snapshot.ts"] !== undefined &&
    sourceGeneratedBefore["packages/core/generated/markdown-boundary.ts"] !== undefined
  ) {
    const refClaude = sourceGeneratedBefore["packages/acp/generated/claude-snapshot.ts"];
    const refMarkdown = sourceGeneratedBefore["packages/core/generated/markdown-boundary.ts"];
    if (preparedRecord.fixedOutputs.claudeSnapshot.sha256 !== refClaude) {
      throw new Error(
        `[setup-from-zero] claude-snapshot.ts (${preparedRecord.fixedOutputs.claudeSnapshot.sha256}) differs from untouched Linux reference (${refClaude})`,
      );
    }
    if (preparedRecord.fixedOutputs.markdownBoundary.sha256 !== refMarkdown) {
      throw new Error(
        `[setup-from-zero] markdown-boundary.ts (${preparedRecord.fixedOutputs.markdownBoundary.sha256}) differs from untouched Linux reference (${refMarkdown})`,
      );
    }
    for (const [name, expectedSha] of Object.entries(preparedRecord.fixedOutputs.tty.files)) {
      const refTty = sourceGeneratedBefore[`packages/cli/generated/tty/${name}`];
      if (refTty !== undefined && refTty !== expectedSha) {
        throw new Error(
          `[setup-from-zero] tty/${name} (${expectedSha}) differs from untouched Linux reference (${refTty})`,
        );
      }
    }
    const refGhostty = sourceGeneratedBefore["packages/cli/generated/ghostty-vt.ts"];
    if (refGhostty === undefined) {
      throw new Error(
        "[setup-from-zero] missing untouched Linux reference packages/cli/generated/ghostty-vt.ts",
      );
    }
    if (preparedRecord.fixedOutputs.ghosttyVt.sha256 !== refGhostty) {
      throw new Error(
        `[setup-from-zero] ghostty-vt.ts (${preparedRecord.fixedOutputs.ghosttyVt.sha256}) differs from untouched Linux reference (${refGhostty})`,
      );
    }
    console.log(
      "[phase 2/6] verified fixed outputs match untouched Linux reference modules byte-for-byte",
    );
  }
  console.log(
    [
      `[phase 2/6] setup succeeded in ${(setupResult.durationMs / 1000).toFixed(1)}s`,
      `  bun.lock sha256:         ${lockAfterSetup}`,
      `  claude snapshot sha256:  ${preparedRecord.fixedOutputs.claudeSnapshot.sha256}`,
      `  markdown module sha256:  ${preparedRecord.fixedOutputs.markdownBoundary.sha256}`,
      `  tty runtime files:       ${Object.keys(preparedRecord.fixedOutputs.tty.files).length}`,
      `  ghostty module sha256:   ${preparedRecord.fixedOutputs.ghosttyVt.sha256}`,
      `  initial web bundle:      ${initialWebReceipt.moduleBytes} bytes (${initialWebReceipt.moduleSha256})`,
    ].join("\n"),
  );

  // F1: Warm a cache with setup-bun-deps.ts, replay --offline in another empty tree on that warm cache,
  // and fail --offline in a third empty tree on a cold cache. Neither creates readiness.
  const replayRoot = join(workRoot, "phase-deps-replay");
  const prepareMinimalReplayTree = (dest: string): void => {
    ensureDirSync(join(dest, "scripts/lib"));
    for (const rel of [
      "package.json",
      "bun.lock",
      "bunfig.toml",
      ".npmrc",
      "scripts/setup-bun-deps.ts",
      "scripts/lib/bun-workspace-lock.ts",
    ]) {
      // Disposable replay fixture files inside private scratch root.
      // oxlint-disable-next-line local/no-sync-filesystem
      cpSync(join(checkoutDir, rel), join(dest, rel));
    }
    for (const member of listDirSync(join(checkoutDir, "packages"))) {
      const pkgJson = join(checkoutDir, "packages", member, "package.json");
      if (lstatOrNone(pkgJson)?.isFile()) {
        ensureDirSync(join(dest, "packages", member));
        // oxlint-disable-next-line local/no-sync-filesystem
        cpSync(pkgJson, join(dest, "packages", member, "package.json"));
      }
    }
  };
  // 1. Seed a private Bun package cache with setup-bun-deps.ts (last online step, no readiness created).
  const seedTree = join(replayRoot, "seed-tree");
  const warmTree = join(replayRoot, "warm-tree");
  const coldTree = join(replayRoot, "cold-tree");
  const offlinePath = buildCleanPath({
    includeRustup: false,
    inheritedPath: process.env.PATH,
  });
  let warmedCacheDir: string;
  try {
    prepareMinimalReplayTree(seedTree);
    prepareMinimalReplayTree(warmTree);
    prepareMinimalReplayTree(coldTree);

    const { env: seedEnv, bunCacheDir } = buildPrivatePhaseEnv({
      phaseRoot: join(replayRoot, "seed-env"),
      pathValue: offlinePath,
      includeProxies: true,
    });
    warmedCacheDir = bunCacheDir;
    const seedRun = await runSubprocess({
      command: bunExecutable,
      argv: ["--no-install", "scripts/setup-bun-deps.ts"],
      cwd: seedTree,
      env: seedEnv,
      timeoutMs: 180_000,
    });
    if (seedRun.status !== 0 || seedRun.timedOut) {
      throw new Error(
        formatFailureContext(
          "deps-replay:seed",
          host.target,
          seedRun,
          "setup-bun-deps.ts failed to seed warm cache",
        ),
      );
    }
    if (lstatOrNone(join(seedTree, preparedMod.BUN_PREPARED_MARKER)) !== undefined) {
      throw new Error("[deps-replay:seed] unexpectedly created Bun readiness marker");
    }
  } catch (error) {
    // oxlint-disable-next-line local/no-sync-filesystem
    rmSync(replayRoot, { recursive: true, force: true });
    throw error;
  }

  // All online phases are complete. Establish and prove OS-level outbound network denial
  // before warm offline replay and all offline build/verification phases, with guaranteed
  // cleanup in `finally` and loopback retained for actual application tests.
  const probeServer = await startLocalProbeServer();
  const { env: baseProbeEnv } = buildPrivatePhaseEnv({
    phaseRoot: join(workRoot, "phase-outbound-probe"),
    pathValue: offlinePath,
    includeProxies: false,
  });
  const probeEnv: Record<string, string> = { ...baseProbeEnv };
  for (const key of CA_CERT_KEYS) {
    const val = process.env[key];
    if (val !== undefined) {
      probeEnv[key] = val;
    }
  }

  try {
    await withOutboundDenySession(
      {
        hostTarget: host.target,
        bunExecutable,
        expectedBunVersion: PINNED_BUN_VERSION,
        workRoot,
        cwd: checkoutDir,
        probeEnv,
        localLoopbackProbeUrl: probeServer.url,
        runCommand: runSubprocess,
      },
      async (outboundDeny) => {
        console.log(
          `[outbound-deny] confirmed OS outbound denial via ${outboundDeny.mechanism} (control=${outboundDeny.controlTarget}, loopbackRetained=${String(outboundDeny.loopbackVerified)})`,
        );

        try {
          // 2. Replay setup-bun-deps.ts --offline on the warmed cache under OS outbound-deny
          // (keep the default registry key so Bun matches the cache entries seeded above; OS isolation blocks outbound traffic).
          const { env: warmReplayBaseEnv } = buildPrivatePhaseEnv({
            phaseRoot: join(replayRoot, "warm-env"),
            pathValue: offlinePath,
            includeProxies: false,
          });
          const warmReplayEnv = { ...warmReplayBaseEnv, BUN_INSTALL_CACHE_DIR: warmedCacheDir };
          const warmReplayCmd = outboundDeny.wrapBunCommand(
            ["--no-install", "scripts/setup-bun-deps.ts", "--offline"],
            warmReplayEnv,
          );
          const warmReplay = await runSubprocess({
            command: warmReplayCmd.command,
            argv: warmReplayCmd.argv,
            cwd: warmTree,
            env: warmReplayCmd.env,
            timeoutMs: 120_000,
          });
          if (warmReplay.status !== 0 || warmReplay.timedOut) {
            throw new Error(
              formatFailureContext(
                "deps-replay:warm",
                host.target,
                warmReplay,
                "setup-bun-deps.ts --offline failed on warmed cache",
              ),
            );
          }
          if (lstatOrNone(join(warmTree, "node_modules/effection/package.json")) === undefined) {
            throw new Error("[deps-replay:warm] did not install node_modules/effection");
          }
          if (lstatOrNone(join(warmTree, preparedMod.BUN_PREPARED_MARKER)) !== undefined) {
            throw new Error("[deps-replay:warm] unexpectedly created Bun readiness marker");
          }
          if (sha256File(join(warmTree, "bun.lock")) !== lockBefore) {
            throw new Error("[deps-replay:warm] mutated bun.lock");
          }

          // 3. Fail setup-bun-deps.ts --offline on a cold empty cache (no readiness created).
          const { env: coldReplayEnv } = buildPrivatePhaseEnv({
            phaseRoot: join(replayRoot, "cold-env"),
            pathValue: offlinePath,
            includeProxies: false,
            bunRegistry: "http://127.0.0.1:9/",
          });
          const coldReplayCmd = outboundDeny.wrapBunCommand(
            ["--no-install", "scripts/setup-bun-deps.ts", "--offline"],
            coldReplayEnv,
          );
          const coldReplay = await runSubprocess({
            command: coldReplayCmd.command,
            argv: coldReplayCmd.argv,
            cwd: coldTree,
            env: coldReplayCmd.env,
            timeoutMs: 60_000,
          });
          if (coldReplay.status === 0 || coldReplay.timedOut) {
            throw new Error(
              formatFailureContext(
                "deps-replay:cold",
                host.target,
                coldReplay,
                "setup-bun-deps.ts --offline unexpectedly succeeded on a cold cache",
              ),
            );
          }
          if (lstatOrNone(join(coldTree, preparedMod.BUN_PREPARED_MARKER)) !== undefined) {
            throw new Error("[deps-replay:cold] unexpectedly created Bun readiness marker");
          }
          console.log(
            "[phase 2/6] verified setup-bun-deps.ts --offline warm replay & cold failure (neither created readiness)",
          );
        } finally {
          // Keep scratch bounded by removing replay trees immediately.
          // oxlint-disable-next-line local/no-sync-filesystem
          rmSync(replayRoot, { recursive: true, force: true });
        }

        // Phase 3: Offline builds with proved OS-level outbound network denial.
        console.log("[phase 3/6] running offline builds under OS-level outbound network denial");
        const registryServer = await startUnreachableRegistryServer();
        const { env: offlineEnv, bunCacheDir: offlineCacheDir } = buildPrivatePhaseEnv({
          phaseRoot: join(workRoot, "phase-offline"),
          pathValue: offlinePath,
          includeProxies: false,
          bunRegistry: registryServer.url,
        });

        const webOutA = join(workRoot, "offline-web-a.ts");
        const webOutB = join(workRoot, "offline-web-b.ts");
        const fullBinRel = WINDOWS ? "dist/xmd-offline-full.exe" : "dist/xmd-offline-full";
        const compileBinRel = WINDOWS ? "dist/xmd-offline-compile.exe" : "dist/xmd-offline-compile";
        const fullBinPath = join(checkoutDir, fullBinRel);
        const compileBinPath = join(checkoutDir, compileBinRel);

        try {
          console.log(`[phase 3/6] using verified OS outbound denial: ${outboundDeny.mechanism}`);

          const runOfflineBun = async (
            label: string,
            bunArgv: readonly string[],
            timeoutMs: number,
          ): Promise<SubprocessOutcome> => {
            const wrapped = outboundDeny.wrapBunCommand(bunArgv, offlineEnv);
            const outcome = await runSubprocess({
              command: wrapped.command,
              argv: wrapped.argv,
              cwd: checkoutDir,
              env: wrapped.env,
              timeoutMs,
              streamOutput: true,
            });
            if (outcome.status !== 0 || outcome.timedOut) {
              throw new Error(
                formatFailureContext(
                  `offline:${label}`,
                  host.target,
                  outcome,
                  `${label} failed offline`,
                ),
              );
            }
            return outcome;
          };

          await runOfflineBun(
            "web-only-a",
            [
              "--no-install",
              "--no-env-file",
              "scripts/build-bun.ts",
              "--web-only",
              "--out",
              webOutA,
            ],
            120_000,
          );
          await runOfflineBun(
            "web-only-b",
            [
              "--no-install",
              "--no-env-file",
              "scripts/build-bun.ts",
              "--web-only",
              "--out",
              webOutB,
            ],
            120_000,
          );
          const webASha = sha256File(webOutA);
          const webBSha = sha256File(webOutB);
          const canonicalWebPath = join(checkoutDir, preparedMod.WEB_CLIENT_OUTPUT);
          const canonicalWebSha = sha256File(canonicalWebPath);
          if (webASha !== webBSha || webASha !== canonicalWebSha) {
            throw new Error(
              `[offline:web-determinism] mismatch: webA=${webASha} webB=${webBSha} canonical=${canonicalWebSha}`,
            );
          }

          await runOfflineBun(
            "build-full",
            ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--output", fullBinRel],
            5 * 60_000,
          );
          await runOfflineBun(
            "compile-only",
            ["--no-install", "--no-env-file", "scripts/compile-bun.ts", "--output", compileBinRel],
            5 * 60_000,
          );

          if (listDirSync(offlineCacheDir).length !== 0) {
            throw new Error(
              `[offline] offline BUN_INSTALL_CACHE_DIR was written: [${listDirSync(offlineCacheDir).join(", ")}]`,
            );
          }
          if (registryServer.hits.length !== 0) {
            throw new Error(
              `[offline] monitored registry received requests: ${registryServer.hits.join(", ")}`,
            );
          }
          if (sha256File(join(checkoutDir, "bun.lock")) !== lockBefore) {
            throw new Error("[offline] bun.lock changed during offline builds");
          }
          if (sha256File(bunMarkerPath) !== markerShaAfterSetup) {
            throw new Error(
              "[offline] node_modules/.xmd-bun-prepared.json changed during offline builds",
            );
          }
          const fullStat = lstatOrNone(fullBinPath);
          const compileStat = lstatOrNone(compileBinPath);
          if (!fullStat?.isFile() || fullStat.size === 0) {
            throw new Error(`[offline] missing or empty full binary at ${fullBinPath}`);
          }
          if (!compileStat?.isFile() || compileStat.size === 0) {
            throw new Error(`[offline] missing or empty compile-only binary at ${compileBinPath}`);
          }
          console.log(
            [
              `[phase 3/6] offline builds succeeded (0 cache files, 0 registry hits)`,
              `  web determinism sha256:  ${webASha}`,
              `  full binary:             ${fullStat.size} bytes (${sha256File(fullBinPath)})`,
              `  compile-only binary:     ${compileStat.size} bytes (${sha256File(compileBinPath)})`,
            ].join("\n"),
          );
        } finally {
          await registryServer.close();
        }

        // Phase 4: Launch the newly built binary elsewhere with no runtime, checkout or cache.
        console.log("[phase 4/6] exercising offline-built standalone binary elsewhere");
        const elsewhereDir = join(workRoot, "elsewhere");
        const elsewhereCache = join(workRoot, "elsewhere-cache");
        ensureDirSync(elsewhereDir);
        ensureDirSync(elsewhereCache);
        const binEnv = elsewhereEnv(elsewhereDir, elsewhereCache);

        const runBin = async (
          bin: string,
          binArgs: readonly string[],
          label: string,
        ): Promise<SubprocessOutcome> =>
          runSubprocess({
            command: bin,
            argv: binArgs,
            cwd: elsewhereDir,
            env: binEnv,
            timeoutMs: 60_000,
          }).then((res) => {
            if (res.timedOut) {
              throw new Error(
                formatFailureContext(`binary:${label}`, host.target, res, "timed out"),
              );
            }
            return res;
          });

        // 1. Version on both binaries.
        const verFull = await runBin(fullBinPath, ["--version"], "version-full");
        const verCompile = await runBin(compileBinPath, ["--version"], "version-compile");
        if (verFull.status !== 0 || verCompile.status !== 0 || verFull.stdout.trim() === "") {
          throw new Error(
            formatFailureContext("binary:version", host.target, verFull, "version check failed"),
          );
        }
        if (verFull.stdout.trim() !== verCompile.stdout.trim()) {
          throw new Error(
            `[binary:version] full=${verFull.stdout.trim()} != compile=${verCompile.stdout.trim()}`,
          );
        }

        // 2. Imported eval block (effection).
        // Disposable binary fixture files inside private scratch directory.
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(join(elsewhereDir, "host-modules.md"), HOST_MODULES_DOC);
        const evalRes = await runBin(
          fullBinPath,
          ["run", "host-modules.md", "--raw"],
          "eval-effection",
        );
        if (
          evalRes.status !== 0 ||
          evalRes.stdout.trim() !== "The total is 42" ||
          evalRes.stderr !== ""
        ) {
          throw new Error(
            formatFailureContext(
              "binary:eval",
              host.target,
              evalRes,
              "effection eval check failed",
            ),
          );
        }

        // 3. Query / Yaml document from query-distribution.test.ts.
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(join(elsewhereDir, "input.json"), QUERY_INPUT);
        // Avoid naming this `query.md`: on case-insensitive filesystems that shadows `<Query />`.
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(join(elsewhereDir, "query-doc.md"), QUERY_DOC);
        const queryRes = await runBin(fullBinPath, ["run", "query-doc.md"], "query-yaml");
        const queryLines = queryRes.stdout
          .trim()
          .split("\n")
          .map((line) => line.trimEnd())
          .filter((line) => line !== "");
        const expectedQueryLines = [
          "JSON:[",
          '  "ping"',
          "]",
          "YAML:- ping",
          "OBJ:{",
          '  "path": "input.json"',
          "}",
          "FALSE:false",
          "NULL:null",
          "EMPTY:[]",
        ];
        if (
          queryRes.status !== 0 ||
          queryRes.stdout.includes("cursor-2") ||
          JSON.stringify(queryLines) !== JSON.stringify(expectedQueryLines)
        ) {
          throw new Error(
            formatFailureContext(
              "binary:query-yaml",
              host.target,
              queryRes,
              `Query/Yaml output mismatch: got ${JSON.stringify(queryLines)}`,
            ),
          );
        }

        // 4. Syntax from distinct package docs + packaged Plan.
        for (const [name, prose] of [
          ["TempDir", "packages/core/src/components/components.md"],
          ["Prompt", "packages/agent/src/components.md"],
          ["Testing", "packages/testing/src/components.md"],
          ["WebForm", "packages/web/src/components.md"],
          ["Repository", "packages/git/src/composition/components.md"],
        ]) {
          const syn = await runBin(fullBinPath, ["syntax", name], `syntax-${name}`);
          // oxlint-disable-next-line local/no-sync-filesystem
          const docText = readFileSync(join(checkoutDir, prose), "utf8");
          const passage = docText
            .split(`\n## ${name}\n`)[1]
            ?.split("\n")
            .find((line) => line.trim() !== "");
          if (syn.status !== 0 || passage === undefined || !syn.stdout.includes(passage)) {
            throw new Error(
              formatFailureContext(
                `binary:syntax:${name}`,
                host.target,
                syn,
                `missing doc for ${name}`,
              ),
            );
          }
        }
        const planSyn = await runBin(fullBinPath, ["syntax", "Plan"], "syntax-Plan");
        if (planSyn.status !== 0 || !planSyn.stdout.includes("### `<Plan>`")) {
          throw new Error(
            formatFailureContext(
              "binary:syntax:Plan",
              host.target,
              planSyn,
              "packaged Plan doc missing",
            ),
          );
        }

        // 5. Stock behavior without Workflow plugin.
        const stockWf = await runBin(fullBinPath, ["syntax", "Workflow"], "stock-no-workflow");
        if (stockWf.status === 0) {
          throw new Error(
            formatFailureContext(
              "binary:stock-no-workflow",
              host.target,
              stockWf,
              "stock binary unexpectedly included Workflow",
            ),
          );
        }

        // 6. Config (.env) isolation.
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(join(elsewhereDir, ".env"), "XMD_DOTENV_PROBE=leaked\n");
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(
          join(elsewhereDir, "env.md"),
          '```js eval\nconst probe = process.env.XMD_DOTENV_PROBE ?? "absent";\n```\n\n{probe}\n',
        );
        const envRes = await runBin(fullBinPath, ["run", "env.md", "--raw"], "dotenv-isolation");
        if (envRes.status !== 0 || envRes.stdout.trim() !== "absent") {
          throw new Error(
            formatFailureContext("binary:dotenv", host.target, envRes, ".env leaked into binary"),
          );
        }

        // 7. Selected Plugin resolution including #1877 directory-over-sibling.
        ensureDirSync(join(elsewhereDir, "packages/workflow"));
        ensureDirSync(join(elsewhereDir, "vacant"));
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(join(elsewhereDir, "plugin-doc.md"), "root-result\n");
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(
          join(elsewhereDir, "packages/workflow/package.json"),
          '{ "type": "module", "main": "./plugin.js" }\n',
        );
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(
          join(elsewhereDir, "packages/workflow/plugin.js"),
          announcingPluginSource("workflow-directory"),
        );
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(
          join(elsewhereDir, "packages/workflow.js"),
          announcingPluginSource("workflow-sibling"),
        );
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(join(elsewhereDir, "vacant/notes.txt"), "no module here\n");
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(join(elsewhereDir, "vacant.js"), announcingPluginSource("vacant-sibling"));

        const pluginPos = await runBin(
          fullBinPath,
          ["--plugin=./packages/workflow", "run", "plugin-doc.md", "--raw"],
          "plugin-dir-positive",
        );
        if (
          pluginPos.status !== 0 ||
          pluginPos.stdout.trim() !== "root-result" ||
          !pluginPos.stderr.includes("workflow-directory: loaded") ||
          pluginPos.stderr.includes("workflow-sibling")
        ) {
          throw new Error(
            formatFailureContext(
              "binary:plugin-dir",
              host.target,
              pluginPos,
              "#1877 directory plugin selection failed",
            ),
          );
        }
        const pluginNeg = await runBin(
          fullBinPath,
          ["--plugin=./vacant", "run", "plugin-doc.md", "--raw"],
          "plugin-dir-negative",
        );
        if (
          pluginNeg.status !== 1 ||
          !pluginNeg.stderr.includes("is a directory with no Plugin entry module") ||
          pluginNeg.stderr.includes("vacant-sibling")
        ) {
          throw new Error(
            formatFailureContext(
              "binary:plugin-dir-neg",
              host.target,
              pluginNeg,
              "#1877 vacant plugin directory refusal failed",
            ),
          );
        }

        // 8. Worker relaunch (`smoke-test/test-agent`).
        // oxlint-disable-next-line local/no-sync-filesystem
        cpSync(join(checkoutDir, "smoke-test/test-agent"), join(elsewhereDir, "test-agent"), {
          recursive: true,
        });
        const workerRes = await runBin(
          fullBinPath,
          ["test", "test-agent/README.md", "--reporter=failures"],
          "worker-relaunch",
        );
        if (workerRes.status !== 0 || !workerRes.stderr.includes("2 passed | 0 failed")) {
          throw new Error(
            formatFailureContext("binary:worker", host.target, workerRes, "worker relaunch failed"),
          );
        }

        // 9. Embedded WebForm client.js matches newly generated canonical Web output.
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(
          join(elsewhereDir, "form.md"),
          '<WebForm schema={{ type: "object", properties: {} }} as="answer">Ready?</WebForm>\n',
        );
        const served = await runWebFormProbe({
          binary: fullBinPath,
          cwd: elsewhereDir,
          env: binEnv,
          timeoutMs: 30_000,
        });
        const exportedClientMod = await import(
          pathToFileURL(join(checkoutDir, preparedMod.WEB_CLIENT_OUTPUT)).href
        );
        if (
          !served.page.includes('<div id="root"></div>') ||
          served.client !== exportedClientMod.clientJs
        ) {
          throw new Error(
            "[binary:webform] served page or client.js does not match generated client-bundle.ts",
          );
        }

        // 10. Abandoned command cancellation.
        // oxlint-disable-next-line local/no-sync-filesystem
        writeFileSync(join(elsewhereDir, "abandoned.md"), ABANDONED_DOC);
        const cancelRes = await runBin(
          fullBinPath,
          ["run", "abandoned.md", "--raw"],
          "command-cancel",
        );
        if (cancelRes.status !== 0 || !cancelRes.stdout.includes("timed out")) {
          throw new Error(
            formatFailureContext("binary:cancel", host.target, cancelRes, "command timeout failed"),
          );
        }

        if (listDirSync(elsewhereCache).length !== 0) {
          throw new Error(
            `[binary] elsewhere BUN_INSTALL_CACHE_DIR was populated: [${listDirSync(elsewhereCache).join(", ")}]`,
          );
        }

        console.log(
          `[phase 4/6] standalone binary ${verFull.stdout.trim()} passed all 10 offline elsewhere checks (0 cache files)`,
        );

        // Phase 5: Real F7 concurrency/publication + state-snapshot comparison and F3 transfer proof on the intact prepared tree.
        console.log(
          "[phase 5/6] running real F7 overlapping guarded builds, state comparison and F3 transfer proof",
        );
        const concRegistry = await startUnreachableRegistryServer();
        const { env: concEnv, bunCacheDir: concCacheDir } = buildPrivatePhaseEnv({
          phaseRoot: join(workRoot, "phase-concurrency"),
          pathValue: offlinePath,
          includeProxies: false,
          bunRegistry: concRegistry.url,
        });

        try {
          // Load Effection and shared state-snapshot helpers from the freshly prepared checkout.
          const effectionMod = await import(
            pathToFileURL(join(checkoutDir, "node_modules/effection/esm/mod.js")).href
          );
          const assertionsMod = await import(
            pathToFileURL(join(checkoutDir, "scripts/tests/bun-setup-assertions.ts")).href
          );
          const webModuleMod = await import(
            pathToFileURL(join(checkoutDir, "scripts/lib/web-client-module.ts")).href
          );

          const trackedSource =
            args.mode === "revision"
              ? ({ kind: "git-checkout" } as const)
              : ({ kind: "git-tree", sourceRepo: options.sourceRepo, tree: args.tree } as const);

          const takeStateSnapshot = async (): Promise<unknown> =>
            effectionMod.run(() =>
              assertionsMod.snapshotBunCheckout({
                root: checkoutDir,
                trackedSource,
                setupCacheDir,
                offlineCacheDir: concCacheDir,
              }),
            );

          const stateBefore = await takeStateSnapshot();

          // Negative control: confirm snapshot comparison catches one planted change.
          const plantedProbe = join(concCacheDir, "planted-change-probe");
          // Disposable negative-control file in private offline cache, removed immediately.
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(plantedProbe, "planted\n");
          try {
            const plantedState = await takeStateSnapshot();
            const plantedDiff: string[] = assertionsMod.compareBunCheckoutSnapshots(
              stateBefore,
              plantedState,
            );
            if (plantedDiff.length === 0 || !plantedDiff.join("\n").includes("offlineCache")) {
              throw new Error(
                `[f7:negative-control] state comparison failed to catch planted change: ${JSON.stringify(plantedDiff)}`,
              );
            }
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            rmSync(plantedProbe, { force: true });
          }

          // Pre-populate dist/xmd-conc-a with whole known bytes and plant sibling staging sentinels.
          const concBinARel = WINDOWS ? "dist/xmd-conc-a.exe" : "dist/xmd-conc-a";
          const concBinBRel = WINDOWS ? "dist/xmd-conc-b.exe" : "dist/xmd-conc-b";
          const concBinAPath = join(checkoutDir, concBinARel);
          const concBinBPath = join(checkoutDir, concBinBRel);
          // oxlint-disable-next-line local/no-sync-filesystem
          cpSync(fullBinPath, concBinAPath);
          const oldBinSize = lstatOrNone(concBinAPath)?.size ?? 0;

          const distSentinel = join(checkoutDir, "dist/.xmd-conc-a.sibling-sentinel.staged");
          const webSentinel = join(
            checkoutDir,
            "packages/web/generated/client-bundle.ts.sibling-sentinel.staged",
          );
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(distSentinel, "keep-dist-sentinel\n");
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(webSentinel, "keep-web-sentinel\n");

          const launchTimedOffline = (
            bunArgv: readonly string[],
            timeoutMs: number,
          ): Promise<{
            readonly startMs: number;
            readonly endMs: number;
            readonly outcome: SubprocessOutcome;
          }> => {
            const wrapped = outboundDeny.wrapBunCommand(bunArgv, concEnv);
            const startMs = Date.now();
            return runSubprocess({
              command: wrapped.command,
              argv: wrapped.argv,
              cwd: checkoutDir,
              env: wrapped.env,
              timeoutMs,
            }).then((outcome) => ({ startMs, endMs: Date.now(), outcome }));
          };

          const canonicalWebFile = join(checkoutDir, preparedMod.WEB_CLIENT_OUTPUT);
          let readerActive = true;
          let readerIterations = 0;
          const readerErrors: string[] = [];

          const readerLoop = (async () => {
            while (readerActive) {
              try {
                preparedBunMod.verifyBunWebCurrent(checkoutDir);
                // Independent concurrent reader checking whole Web & binary bytes and member dependencies.
                // oxlint-disable-next-line local/no-sync-filesystem
                const webText = readFileSync(canonicalWebFile, "utf8");
                const partial = webModuleMod.incomplete(webText);
                if (partial !== undefined) {
                  readerErrors.push(`torn Web client read: ${partial}`);
                }
                const binStat = lstatOrNone(concBinAPath);
                if (!binStat?.isFile() || binStat.size <= 0) {
                  readerErrors.push(`torn or missing concurrent binary at ${concBinAPath}`);
                }
                // Resolve member dependencies directly during overlap.
                const webShadcnPath = join(
                  checkoutDir,
                  "packages/web/node_modules/@rjsf/shadcn/package.json",
                );
                // oxlint-disable-next-line local/no-sync-filesystem
                const webShadcnText = readFileSync(webShadcnPath, "utf8");
                const webShadcnPkg = JSON.parse(webShadcnText);
                if (webShadcnPkg.version !== "6.7.1") {
                  readerErrors.push(
                    `unexpected @rjsf/shadcn version ${String(webShadcnPkg.version)}`,
                  );
                }
                readerIterations += 1;
              } catch (error) {
                readerErrors.push(why(error));
              }
              await new Promise((done) => setTimeout(done, 40));
            }
          })();

          const [buildA, buildB, webRebuild] = await Promise.all([
            launchTimedOffline(
              ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--output", concBinARel],
              5 * 60_000,
            ),
            launchTimedOffline(
              ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--output", concBinBRel],
              5 * 60_000,
            ),
            launchTimedOffline(
              ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--web-only"],
              2 * 60_000,
            ),
          ]);
          readerActive = false;
          await readerLoop;

          for (const [name, run] of [
            ["concurrent-build-a", buildA],
            ["concurrent-build-b", buildB],
            ["concurrent-web-only", webRebuild],
          ] as const) {
            if (run.outcome.status !== 0 || run.outcome.timedOut) {
              throw new Error(
                formatFailureContext(`f7:${name}`, host.target, run.outcome, `${name} failed`),
              );
            }
          }
          const overlapMs =
            Math.min(buildA.endMs, buildB.endMs) - Math.max(buildA.startMs, buildB.startMs);
          if (overlapMs <= 0) {
            throw new Error(
              `[f7:overlap] concurrent builds did not overlap (A=${buildA.startMs}..${buildA.endMs}, B=${buildB.startMs}..${buildB.endMs})`,
            );
          }
          if (readerIterations === 0 || readerErrors.length > 0) {
            throw new Error(
              `[f7:reader] iterations=${readerIterations} errors=${readerErrors.slice(0, 5).join("; ")}`,
            );
          }
          const newBinAStat = lstatOrNone(concBinAPath);
          const newBinBStat = lstatOrNone(concBinBPath);
          if (
            !newBinAStat?.isFile() ||
            newBinAStat.size !== oldBinSize ||
            !newBinBStat?.isFile() ||
            newBinBStat.size <= 0
          ) {
            throw new Error(
              `[f7:outputs] unexpected concurrent binary sizes: old=${oldBinSize} A=${String(newBinAStat?.size)} B=${String(newBinBStat?.size)}`,
            );
          }
          // Verify both concurrent binaries work and sentinels survived with zero leaked staging files.
          const concVerA = await runBin(concBinAPath, ["--version"], "f7-ver-a");
          const concVerB = await runBin(concBinBPath, ["--version"], "f7-ver-b");
          if (concVerA.status !== 0 || concVerB.status !== 0) {
            throw new Error("[f7:outputs] concurrent binary --version failed");
          }
          const strayDist = listDirSync(join(checkoutDir, "dist")).filter(
            (n) => n.includes(".staged") && n !== ".xmd-conc-a.sibling-sentinel.staged",
          );
          const strayWeb = listDirSync(join(checkoutDir, "packages/web/generated")).filter(
            (n) => n.includes(".staged") && n !== "client-bundle.ts.sibling-sentinel.staged",
          );
          if (strayDist.length > 0 || strayWeb.length > 0) {
            throw new Error(
              `[f7:staging] leaked staged files: dist=${strayDist.join(",")} web=${strayWeb.join(",")}`,
            );
          }
          // Verify sibling staging sentinels survived untouched.
          // oxlint-disable-next-line local/no-sync-filesystem
          const distSentinelText = readFileSync(distSentinel, "utf8");
          // oxlint-disable-next-line local/no-sync-filesystem
          const webSentinelText = readFileSync(webSentinel, "utf8");
          if (
            distSentinelText !== "keep-dist-sentinel\n" ||
            webSentinelText !== "keep-web-sentinel\n"
          ) {
            throw new Error("[f7:sentinel] sibling staging sentinel was altered");
          }
          // oxlint-disable-next-line local/no-sync-filesystem
          rmSync(distSentinel, { force: true });
          // oxlint-disable-next-line local/no-sync-filesystem
          rmSync(webSentinel, { force: true });
          // oxlint-disable-next-line local/no-sync-filesystem
          rmSync(concBinAPath, { force: true });
          // oxlint-disable-next-line local/no-sync-filesystem
          rmSync(concBinBPath, { force: true });

          const stateAfterSuccess = await takeStateSnapshot();
          const diffAfterSuccess: string[] = assertionsMod.compareBunCheckoutSnapshots(
            stateBefore,
            stateAfterSuccess,
          );
          if (diffAfterSuccess.length > 0) {
            throw new Error(
              `[f7:after-success] state moved during concurrent builds:\n${diffAfterSuccess.join("\n")}`,
            );
          }

          // Run a failing guarded build and confirm zero state drift after failure too.
          const failedBuild = await launchTimedOffline(
            ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--output", "dist/xmd"],
            30_000,
          );
          if (failedBuild.outcome.status === 0) {
            throw new Error("[f7:after-failure] invalid dist/xmd build unexpectedly succeeded");
          }
          const stateAfterFailure = await takeStateSnapshot();
          const diffAfterFailure: string[] = assertionsMod.compareBunCheckoutSnapshots(
            stateBefore,
            stateAfterFailure,
          );
          if (diffAfterFailure.length > 0) {
            throw new Error(
              `[f7:after-failure] state moved during failed build:\n${diffAfterFailure.join("\n")}`,
            );
          }
          if (concRegistry.hits.length !== 0) {
            throw new Error(
              `[f7] monitored registry received requests: ${concRegistry.hits.join(", ")}`,
            );
          }

          // F3: Exercise actual transfer receiver across all 3 target policies on this prepared checkout.
          const f3Dir = join(workRoot, "phase-f3-transfer");
          ensureDirSync(f3Dir);
          try {
            const mdPacket = join(f3Dir, "md-packet");
            const winPacket = join(f3Dir, "win-packet");
            let probeGit:
              | {
                  head: () => { commit: string; tree: string };
                  verifyTracked: (root: string, expectedTree: string) => void;
                }
              | undefined;

            if (args.mode === "revision" && !bunTransferMod.targetRequiresTransfer(host.target)) {
              // Real committed checkout: run actual bash scripts/bun-transfer.sh directly.
              for (const [roleArg, dest] of [
                ["markdown", mdPacket],
                ["markdown+tty", winPacket],
              ] as const) {
                const sent = await runSubprocess({
                  command: "bash",
                  argv: [
                    "scripts/bun-transfer.sh",
                    args.revision,
                    host.target,
                    "bun-1.5.0",
                    roleArg,
                    dest,
                  ],
                  cwd: checkoutDir,
                  env: safeGitEnv(),
                  timeoutMs: 60_000,
                });
                if (sent.status !== 0 || sent.timedOut) {
                  throw new Error(
                    formatFailureContext(
                      "f3:sender",
                      host.target,
                      sent,
                      `bun-transfer.sh ${roleArg} failed`,
                    ),
                  );
                }
              }
            } else if (args.mode === "tree") {
              // Tree-only feedback: do not invent a commit; build sender-format packets from the real produced files
              // and verify tracked bytes against sourceRepo's staged tree with a controlled Git identity pair.
              const controlledCommit = "1".repeat(40);
              const senderTarget = host.target;
              const mdSrc = join(checkoutDir, preparedMod.MARKDOWN_BOUNDARY_OUTPUT);
              const ttySrcDir = join(checkoutDir, preparedMod.TTY_GENERATED_OUTPUT);
              const mdHash = sha256File(mdSrc);
              ensureDirSync(mdPacket);
              // oxlint-disable-next-line local/no-sync-filesystem
              cpSync(mdSrc, join(mdPacket, "markdown-boundary.ts"));
              // oxlint-disable-next-line local/no-sync-filesystem
              writeFileSync(
                join(mdPacket, "receipt"),
                [
                  bunTransferMod.TRANSFER_SCHEMA,
                  controlledCommit,
                  args.tree,
                  senderTarget,
                  "bun-1.5.0",
                  `${mdHash}  markdown-boundary.ts`,
                  "",
                ].join("\n"),
              );

              ensureDirSync(join(winPacket, "tty"));
              // oxlint-disable-next-line local/no-sync-filesystem
              cpSync(mdSrc, join(winPacket, "markdown-boundary.ts"));
              const winEntries = [`${mdHash}  markdown-boundary.ts`];
              for (const name of listDirSync(ttySrcDir)) {
                // oxlint-disable-next-line local/no-sync-filesystem
                cpSync(join(ttySrcDir, name), join(winPacket, "tty", name));
                winEntries.push(`${sha256File(join(winPacket, "tty", name))}  tty/${name}`);
              }
              winEntries.sort((a, b) => {
                const pa = a.slice(66);
                const pb = b.slice(66);
                return pa < pb ? -1 : pa > pb ? 1 : 0;
              });
              // oxlint-disable-next-line local/no-sync-filesystem
              writeFileSync(
                join(winPacket, "receipt"),
                [
                  bunTransferMod.TRANSFER_SCHEMA,
                  controlledCommit,
                  args.tree,
                  senderTarget,
                  "bun-1.5.0",
                  ...winEntries,
                  "",
                ].join("\n"),
              );
              probeGit = {
                head: () => ({ commit: controlledCommit, tree: args.tree }),
                verifyTracked: (root: string, expectedTree: string) => {
                  if (expectedTree !== args.tree) {
                    throw new Error(`unexpected tree ${expectedTree}`);
                  }
                  const raw = runGitSync(options.sourceRepo, ["ls-tree", "-r", "-z", expectedTree])
                    .toString("utf8")
                    .split("\0")
                    .filter(Boolean);
                  for (const line of raw) {
                    const tab = line.indexOf("\t");
                    const [mode, , oid] = line.slice(0, tab).split(" ");
                    const rel = line.slice(tab + 1);
                    if (mode === "120000") {
                      continue;
                    }
                    // Compare raw bytes via Git SHA-1 blob OID against staged tree.
                    // oxlint-disable-next-line local/no-sync-filesystem
                    const bytes = readFileSync(join(root, rel));
                    const blobOid = createHash("sha1")
                      .update(Buffer.from(`blob ${bytes.byteLength}\0`, "utf8"))
                      .update(bytes)
                      .digest("hex");
                    if (blobOid !== oid) {
                      throw new Error(`tracked file ${rel} diverges from Git tree ${expectedTree}`);
                    }
                  }
                  bunTransferMod.verifyRustCrateSources(root);
                },
              };
            }

            if (lstatOrNone(mdPacket)?.isDirectory() && lstatOrNone(winPacket)?.isDirectory()) {
              // 3 target policies exercised against the actual receiver:
              bunTransferMod.admitTransferPacket({
                root: checkoutDir,
                target: "aarch64-apple-darwin",
                fromDir: undefined,
                git: probeGit,
              });
              let unwantedRefused = false;
              try {
                bunTransferMod.admitTransferPacket({
                  root: checkoutDir,
                  target: "aarch64-apple-darwin",
                  fromDir: mdPacket,
                  git: probeGit,
                });
              } catch {
                unwantedRefused = true;
              }
              if (!unwantedRefused) {
                throw new Error("[f3] self-producing target accepted unwanted --from packet");
              }
              const intelAdmitted = bunTransferMod.admitTransferPacket({
                root: checkoutDir,
                target: "x86_64-apple-darwin",
                fromDir: mdPacket,
                git: probeGit,
              });
              const winAdmitted = bunTransferMod.admitTransferPacket({
                root: checkoutDir,
                target: "x86_64-pc-windows-msvc",
                fromDir: winPacket,
                git: probeGit,
              });
              if (
                intelAdmitted?.provenance.files["markdown-boundary.ts"] !==
                  preparedRecord.fixedOutputs.markdownBoundary.sha256 ||
                Object.keys(winAdmitted?.ttyFiles ?? {}).length !== 21
              ) {
                throw new Error("[f3] admitted packet hashes or tty count mismatch");
              }
              // Negative check: extra tty file refused.
              const extraPacket = join(f3Dir, "win-extra");
              // oxlint-disable-next-line local/no-sync-filesystem
              cpSync(winPacket, extraPacket, { recursive: true });
              // oxlint-disable-next-line local/no-sync-filesystem
              writeFileSync(join(extraPacket, "tty/extra.js"), "nope\n");
              let extraRefused = false;
              try {
                bunTransferMod.admitTransferPacket({
                  root: checkoutDir,
                  target: "x86_64-pc-windows-msvc",
                  fromDir: extraPacket,
                  git: probeGit,
                });
              } catch {
                extraRefused = true;
              }
              if (!extraRefused) {
                throw new Error("[f3] receiver accepted packet with extra tty file");
              }
            }
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            rmSync(f3Dir, { recursive: true, force: true });
          }

          console.log(
            `[phase 5/6] passed F7 overlapping offline builds (overlap=${overlapMs}ms, readerChecks=${readerIterations}, 0 state diffs) and F3 3-policy transfer proof`,
          );
        } finally {
          await concRegistry.close();
        }

        // Phase 6: Offline damaged-state refusals and repeat-setup invalidation inside the disposable tree.
        console.log(
          "[phase 6/6] verifying offline damaged-state refusals and repeat-setup invalidation",
        );
        const damagedRegistry = await startUnreachableRegistryServer();
        const { env: damagedEnv, bunCacheDir: damagedCacheDir } = buildPrivatePhaseEnv({
          phaseRoot: join(workRoot, "phase-damaged"),
          pathValue: offlinePath,
          includeProxies: false,
          bunRegistry: damagedRegistry.url,
        });

        const runDamagedOffline = async (
          bunArgv: readonly string[],
          timeoutMs = 60_000,
        ): Promise<SubprocessOutcome> => {
          const wrapped = outboundDeny.wrapBunCommand(bunArgv, damagedEnv);
          return runSubprocess({
            command: wrapped.command,
            argv: wrapped.argv,
            cwd: checkoutDir,
            env: wrapped.env,
            timeoutMs,
          });
        };

        const assertOfflineRefusal = async (
          label: string,
          bunArgv: readonly string[],
          expectPattern: RegExp,
          forbiddenOutputRel?: string,
        ): Promise<void> => {
          const res = await runDamagedOffline(bunArgv);
          if (res.status === 0 || res.timedOut) {
            throw new Error(
              formatFailureContext(
                `damaged:${label}`,
                host.target,
                res,
                `${label} unexpectedly succeeded`,
              ),
            );
          }
          const combined = `${res.stdout}\n${res.stderr}`;
          if (!expectPattern.test(combined)) {
            throw new Error(
              formatFailureContext(
                `damaged:${label}`,
                host.target,
                res,
                `${label} output did not match ${String(expectPattern)}`,
              ),
            );
          }
          if (/Cannot find module|ResolveMessage/.test(combined)) {
            throw new Error(
              formatFailureContext(
                `damaged:${label}`,
                host.target,
                res,
                `${label} failed during module resolution instead of cold preflight`,
              ),
            );
          }
          if (
            forbiddenOutputRel !== undefined &&
            lstatOrNone(join(checkoutDir, forbiddenOutputRel)) !== undefined
          ) {
            throw new Error(`[damaged:${label}] unexpectedly created ${forbiddenOutputRel}`);
          }
        };

        const canonicalWebPath = join(checkoutDir, preparedMod.WEB_CLIENT_OUTPUT);
        const canonicalWebReceiptPath = join(checkoutDir, preparedMod.WEB_BUN_RECEIPT);
        let fullBinShaTracked = sha256File(fullBinPath);
        const damagedDir = join(workRoot, "damaged-backups");
        ensureDirSync(damagedDir);

        const runOfflineChecked = async (
          label: string,
          bunArgv: readonly string[],
          timeoutMs = 120_000,
        ): Promise<SubprocessOutcome> => {
          const res = await runDamagedOffline(bunArgv, timeoutMs);
          if (res.status === 0 && !res.timedOut) {
            return res;
          }
          throw new Error(
            formatFailureContext(`damaged:${label}`, host.target, res, `${label} failed`),
          );
        };

        const withSameLengthRestoredEdit = async (
          filePath: string,
          mutate: (bytes: Buffer) => Buffer,
          fn: () => Promise<void>,
        ): Promise<void> => {
          // Disposable checkout mutation inside private scratch tree.
          // oxlint-disable-next-line local/no-sync-filesystem
          const original = readFileSync(filePath);
          // oxlint-disable-next-line local/no-sync-filesystem
          const stats = lstatSync(filePath);
          const mutated = mutate(original);
          if (mutated.byteLength !== original.byteLength || mutated.equals(original)) {
            throw new Error(`[damaged] expected same-length distinct mutation for ${filePath}`);
          }
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(filePath, mutated);
          // oxlint-disable-next-line local/no-sync-filesystem
          utimesSync(filePath, stats.atime, stats.mtime);
          try {
            await fn();
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(filePath, original);
            // oxlint-disable-next-line local/no-sync-filesystem
            utimesSync(filePath, stats.atime, stats.mtime);
          }
        };

        const swapFirstSpaceOrTab = (bytes: Buffer): Buffer => {
          const copy = Buffer.from(bytes);
          const idx = copy.indexOf(0x20);
          if (idx >= 0) {
            copy[idx] = 0x09;
            return copy;
          }
          copy[0] = copy[0] === 0x61 ? 0x62 : 0x61;
          return copy;
        };

        try {
          // 5a. F5: Missing, truncated, sentinel-bearing and mismatched-receipt Web pairs.
          const savedWebPath = join(damagedDir, "client-bundle.ts");
          const savedWebReceiptPath = join(damagedDir, "bun-client.json");
          // oxlint-disable-next-line local/no-sync-filesystem
          const originalWebBytes = readFileSync(canonicalWebPath);
          // oxlint-disable-next-line local/no-sync-filesystem
          const originalWebReceiptBytes = readFileSync(canonicalWebReceiptPath);

          // Missing canonical Web -> compile-only refuses before import; --web-only restores byte-identically.
          // oxlint-disable-next-line local/no-sync-filesystem
          renameSync(canonicalWebPath, savedWebPath);
          try {
            await assertOfflineRefusal(
              "missing-web-compile-only",
              [
                "--no-install",
                "--no-env-file",
                "scripts/compile-bun.ts",
                "--output",
                "dist/xmd-damaged-web",
              ],
              /build-bun\.ts --web-only|missing|client-bundle\.ts/i,
              "dist/xmd-damaged-web",
            );
            await runOfflineChecked("web-only-restore-missing", [
              "--no-install",
              "--no-env-file",
              "scripts/build-bun.ts",
              "--web-only",
            ]);
            if (sha256File(canonicalWebPath) !== initialWebReceipt.moduleSha256) {
              throw new Error("[damaged:web-only-restore] restored Web module SHA mismatch");
            }
            preparedBunMod.verifyBunWebCurrent(checkoutDir);
          } finally {
            if (
              lstatOrNone(canonicalWebPath) === undefined &&
              lstatOrNone(savedWebPath) !== undefined
            ) {
              // oxlint-disable-next-line local/no-sync-filesystem
              renameSync(savedWebPath, canonicalWebPath);
            }
          }

          // Truncated Web module + executable sentinel (must never execute before preflight refusal).
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(canonicalWebPath, 'throw new Error("WEB_SENTINEL_EXECUTED");\n');
          try {
            const sentinelRes = await runDamagedOffline([
              "--no-install",
              "--no-env-file",
              "scripts/compile-bun.ts",
              "--output",
              "dist/xmd-damaged-web-sentinel",
            ]);
            const combined = `${sentinelRes.stdout}\n${sentinelRes.stderr}`;
            if (
              sentinelRes.status === 0 ||
              combined.includes("WEB_SENTINEL_EXECUTED") ||
              !/--web-only/.test(combined)
            ) {
              throw new Error(
                formatFailureContext(
                  "damaged:web-sentinel",
                  host.target,
                  sentinelRes,
                  "compile-only did not refuse damaged Web before import",
                ),
              );
            }
            await runOfflineChecked("web-only-restore-truncated", [
              "--no-install",
              "--no-env-file",
              "scripts/build-bun.ts",
              "--web-only",
            ]);
            preparedBunMod.verifyBunWebCurrent(checkoutDir);
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(canonicalWebPath, originalWebBytes);
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(canonicalWebReceiptPath, originalWebReceiptBytes);
          }

          // Missing, truncated and wrong-receipt paired with intact module.
          // oxlint-disable-next-line local/no-sync-filesystem
          renameSync(canonicalWebReceiptPath, savedWebReceiptPath);
          try {
            await assertOfflineRefusal(
              "missing-web-receipt",
              [
                "--no-install",
                "--no-env-file",
                "scripts/compile-bun.ts",
                "--output",
                "dist/xmd-damaged-rcpt",
              ],
              /--web-only|missing|\.bun-client\.json/i,
              "dist/xmd-damaged-rcpt",
            );
            // Truncated receipt
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(canonicalWebReceiptPath, originalWebReceiptBytes.subarray(0, 24));
            await assertOfflineRefusal(
              "truncated-web-receipt",
              [
                "--no-install",
                "--no-env-file",
                "scripts/compile-bun.ts",
                "--output",
                "dist/xmd-damaged-rcpt",
              ],
              /--web-only|malformed|\.bun-client\.json/i,
              "dist/xmd-damaged-rcpt",
            );
            // Wrong valid-schema receipt paired with intact module
            const wrongReceipt = {
              ...JSON.parse(originalWebReceiptBytes.toString("utf8")),
              moduleSha256: "0".repeat(64),
            };
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(canonicalWebReceiptPath, `${JSON.stringify(wrongReceipt, null, 2)}\n`);
            await assertOfflineRefusal(
              "mismatched-web-receipt",
              [
                "--no-install",
                "--no-env-file",
                "scripts/compile-bun.ts",
                "--output",
                "dist/xmd-damaged-rcpt",
              ],
              /--web-only|SHA-256|does not match/i,
              "dist/xmd-damaged-rcpt",
            );
            await runOfflineChecked("web-only-restore-receipt", [
              "--no-install",
              "--no-env-file",
              "scripts/build-bun.ts",
              "--web-only",
            ]);
            preparedBunMod.verifyBunWebCurrent(checkoutDir);
          } finally {
            if (
              lstatOrNone(canonicalWebReceiptPath) === undefined &&
              lstatOrNone(savedWebReceiptPath) !== undefined
            ) {
              // oxlint-disable-next-line local/no-sync-filesystem
              renameSync(savedWebReceiptPath, canonicalWebReceiptPath);
            }
          }

          // 5b. F5: Editable helper, theme override, builder & serializer (same-length restored mtime) + rebuild without setup.
          const f5PrivateA = join(workRoot, "f5-private-a.ts");
          const f5PrivateB = join(workRoot, "f5-private-b.ts");
          await withSameLengthRestoredEdit(
            join(checkoutDir, "packages/web/client/helpers.ts"),
            swapFirstSpaceOrTab,
            async () => {
              await assertOfflineRefusal(
                "f5-helper-compile-only",
                [
                  "--no-install",
                  "--no-env-file",
                  "scripts/compile-bun.ts",
                  "--output",
                  "dist/xmd-f5-helper",
                ],
                /--web-only|changed/i,
                "dist/xmd-f5-helper",
              );
              // Private --out leaves canonical defaults untouched and compares byte-identical.
              const canonBefore = sha256File(canonicalWebPath);
              const rcptBefore = sha256File(canonicalWebReceiptPath);
              await runOfflineChecked("f5-private-out-a", [
                "--no-install",
                "--no-env-file",
                "scripts/build-bun.ts",
                "--web-only",
                "--out",
                f5PrivateA,
              ]);
              await runOfflineChecked("f5-private-out-b", [
                "--no-install",
                "--no-env-file",
                "scripts/build-bun.ts",
                "--web-only",
                "--out",
                f5PrivateB,
              ]);
              if (sha256File(f5PrivateA) !== sha256File(f5PrivateB)) {
                throw new Error("[f5:private-out] repeated independent private outputs differed");
              }
              if (
                sha256File(canonicalWebPath) !== canonBefore ||
                sha256File(canonicalWebReceiptPath) !== rcptBefore
              ) {
                throw new Error("[f5:private-out] private --out modified canonical Web files");
              }
              // Canonical --web-only restores without setup rerun.
              await runOfflineChecked("f5-helper-web-only-restore", [
                "--no-install",
                "--no-env-file",
                "scripts/build-bun.ts",
                "--web-only",
              ]);
              preparedBunMod.verifyBunWebCurrent(checkoutDir);
            },
          );
          await runOfflineChecked("f5-restore-web-after-helper", [
            "--no-install",
            "--no-env-file",
            "scripts/build-bun.ts",
            "--web-only",
          ]);

          // Theme override edit: compile-only refuses; full build regenerates Web + binary without setup rerun.
          const f5ThemeBinRel = WINDOWS ? "dist/xmd-f5-theme.exe" : "dist/xmd-f5-theme";
          await withSameLengthRestoredEdit(
            join(checkoutDir, "packages/web/client/theme/mx-brutalist.css"),
            swapFirstSpaceOrTab,
            async () => {
              await assertOfflineRefusal(
                "f5-theme-compile-only",
                [
                  "--no-install",
                  "--no-env-file",
                  "scripts/compile-bun.ts",
                  "--output",
                  "dist/xmd-f5-theme-refused",
                ],
                /--web-only|changed/i,
                "dist/xmd-f5-theme-refused",
              );
              await runOfflineChecked(
                "f5-theme-full-build",
                [
                  "--no-install",
                  "--no-env-file",
                  "scripts/build-bun.ts",
                  "--output",
                  f5ThemeBinRel,
                ],
                5 * 60_000,
              );
              preparedBunMod.verifyBunWebCurrent(checkoutDir);
            },
          );
          await runOfflineChecked("f5-restore-web-after-theme", [
            "--no-install",
            "--no-env-file",
            "scripts/build-bun.ts",
            "--web-only",
          ]);

          // Builder and serializer edited separately (same-length restored mtime): compile-only refuses, --web-only restores without setup.
          for (const [label, rel] of [
            ["f5-builder", "scripts/build-web-client-bun.ts"],
            ["f5-serializer", "scripts/lib/web-client-module.ts"],
          ]) {
            await withSameLengthRestoredEdit(
              join(checkoutDir, rel),
              swapFirstSpaceOrTab,
              async () => {
                await assertOfflineRefusal(
                  `${label}-compile-only`,
                  [
                    "--no-install",
                    "--no-env-file",
                    "scripts/compile-bun.ts",
                    "--output",
                    `dist/xmd-${label}`,
                  ],
                  /--web-only|changed/i,
                  `dist/xmd-${label}`,
                );
                await runOfflineChecked(`${label}-web-only-restore`, [
                  "--no-install",
                  "--no-env-file",
                  "scripts/build-bun.ts",
                  "--web-only",
                ]);
                preparedBunMod.verifyBunWebCurrent(checkoutDir);
              },
            );
            await runOfflineChecked(`${label}-restore-web`, [
              "--no-install",
              "--no-env-file",
              "scripts/build-bun.ts",
              "--web-only",
            ]);
          }

          // 5c. F5: Invalid output aliases and real SYN45 Git.Push documentation deletion.
          const aliasCheckout = join(workRoot, "alias-to-checkout");
          // Disposable external symlink alias outside checkout.
          // oxlint-disable-next-line local/no-sync-filesystem
          symlinkSync(checkoutDir, aliasCheckout, "dir");
          await assertOfflineRefusal(
            "f5-alias-dist-xmd",
            ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--output", "dist/xmd"],
            /output check:.*dist\/xmd/i,
            "dist/xmd",
          );
          await assertOfflineRefusal(
            "f5-alias-external-exec",
            [
              "--no-install",
              "--no-env-file",
              "scripts/build-bun.ts",
              "--output",
              join(aliasCheckout, "dist/xmd-alias"),
            ],
            /output check:.*aliases into checkout/i,
            "dist/xmd-alias",
          );
          await assertOfflineRefusal(
            "f5-alias-external-web",
            [
              "--no-install",
              "--no-env-file",
              "scripts/build-bun.ts",
              "--web-only",
              "--out",
              join(aliasCheckout, "private-web.ts"),
            ],
            /output check:.*aliases into checkout/i,
          );
          await assertOfflineRefusal(
            "f5-alias-inside-web",
            [
              "--no-install",
              "--no-env-file",
              "scripts/build-bun.ts",
              "--web-only",
              "--out",
              "packages/web/generated/client-bundle.ts",
            ],
            /output check:.*outside the checkout/i,
          );

          // Real SYN45 Git.Push deletion: remove canonical Web, break docs -> full build refuses BEFORE Web and leaves prior executable intact; restore docs with Web still absent -> full build succeeds!
          const gitDocsPath = join(checkoutDir, "packages/git/src/composition/components.md");
          // oxlint-disable-next-line local/no-sync-filesystem
          const originalGitDocs = readFileSync(gitDocsPath, "utf8");
          const pushStart = originalGitDocs.indexOf("## Git.Push");
          const pullStart = originalGitDocs.indexOf("## PullRequest\n");
          if (pushStart < 0 || pullStart <= pushStart) {
            throw new Error(
              "[f5:syn45] could not locate ## Git.Push section in packages/git/src/composition/components.md",
            );
          }
          // oxlint-disable-next-line local/no-sync-filesystem
          rmSync(canonicalWebPath, { force: true });
          // oxlint-disable-next-line local/no-sync-filesystem
          rmSync(canonicalWebReceiptPath, { force: true });
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(
            gitDocsPath,
            originalGitDocs.slice(0, pushStart) + originalGitDocs.slice(pullStart),
          );
          try {
            await assertOfflineRefusal(
              "f5-syn45-git-push",
              ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--output", fullBinRel],
              /Git\.Push/,
            );
            if (
              lstatOrNone(canonicalWebPath) !== undefined ||
              lstatOrNone(canonicalWebReceiptPath) !== undefined
            ) {
              throw new Error(
                "[f5:syn45] full build wrote Web files despite failing documentation validation",
              );
            }
            if (sha256File(fullBinPath) !== fullBinShaTracked) {
              throw new Error(
                "[f5:syn45] full build altered prior executable after documentation failure",
              );
            }
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(gitDocsPath, originalGitDocs);
          }
          // Restore docs with Web STILL absent -> full build succeeds and regenerates Web + executable!
          await runOfflineChecked(
            "f5-syn45-restore-build-web-absent",
            ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--output", fullBinRel],
            5 * 60_000,
          );
          preparedBunMod.verifyBunWebCurrent(checkoutDir);
          fullBinShaTracked = sha256File(fullBinPath);

          // 5d. F4: Fixed readiness refusals across all 3 routes with ancestor modules, resolution sentinel, missing font, fixed sources & payloads.
          // Plant ancestor node_modules outside checkout so missing/redirected links prove no ancestor fallback.
          const ancestorNm = join(workRoot, "node_modules");
          ensureDirSync(join(ancestorNm, "effection"));
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(
            join(ancestorNm, "effection/package.json"),
            '{"name":"effection","version":"4.1.0"}\n',
          );
          ensureDirSync(join(ancestorNm, "@rjsf/shadcn/dist"));
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(
            join(ancestorNm, "@rjsf/shadcn/package.json"),
            '{"name":"@rjsf/shadcn","version":"6.7.1"}\n',
          );
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(join(ancestorNm, "@rjsf/shadcn/dist/default.css"), ":root {}\n");

          const assertAllThreeRoutesRefuse = async (
            label: string,
            expectPattern: RegExp,
          ): Promise<void> => {
            const webBefore = sha256File(canonicalWebPath);
            await assertOfflineRefusal(
              `${label}-web-only`,
              ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--web-only"],
              expectPattern,
            );
            await assertOfflineRefusal(
              `${label}-build-full`,
              [
                "--no-install",
                "--no-env-file",
                "scripts/build-bun.ts",
                "--output",
                `dist/xmd-${label}`,
              ],
              expectPattern,
              `dist/xmd-${label}`,
            );
            await assertOfflineRefusal(
              `${label}-compile-only`,
              [
                "--no-install",
                "--no-env-file",
                "scripts/compile-bun.ts",
                "--output",
                `dist/xmd-${label}`,
              ],
              expectPattern,
              `dist/xmd-${label}`,
            );
            if (sha256File(canonicalWebPath) !== webBefore) {
              throw new Error(`[damaged:${label}] refused route unexpectedly wrote canonical Web`);
            }
          };

          // Missing direct dependency link (`node_modules/effection`) despite ancestor availability.
          const effectionLink = join(checkoutDir, "node_modules/effection");
          const savedEffection = join(damagedDir, "effection");
          // oxlint-disable-next-line local/no-sync-filesystem
          renameSync(effectionLink, savedEffection);
          try {
            await assertAllThreeRoutesRefuse(
              "missing-effection",
              /effection|layout|setup-bun\.ts|missing/i,
            );
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            renameSync(savedEffection, effectionLink);
          }

          // Redirected Web-local dependency despite ancestor availability.
          const webShadcnLink = join(checkoutDir, "packages/web/node_modules/@rjsf/shadcn");
          const savedWebShadcn = join(damagedDir, "web-shadcn");
          // oxlint-disable-next-line local/no-sync-filesystem
          renameSync(webShadcnLink, savedWebShadcn);
          try {
            // Missing Web-local dependency
            await assertAllThreeRoutesRefuse("missing-web-shadcn", /@rjsf\/shadcn|layout|missing/i);
            // Redirected to ancestor outside checkout
            // oxlint-disable-next-line local/no-sync-filesystem
            symlinkSync(join(ancestorNm, "@rjsf/shadcn"), webShadcnLink, "dir");
            await assertAllThreeRoutesRefuse(
              "redirected-web-shadcn",
              /resolves outside checkout|@rjsf\/shadcn/i,
            );
          } finally {
            if (lstatOrNone(webShadcnLink) !== undefined) {
              // oxlint-disable-next-line local/no-sync-filesystem
              rmSync(webShadcnLink, { force: true });
            }
            // oxlint-disable-next-line local/no-sync-filesystem
            renameSync(savedWebShadcn, webShadcnLink);
          }

          // Resolution sentinel inside effection's physical store entry: damaged store entry refused before import, sentinel never runs!
          // oxlint-disable-next-line local/no-sync-filesystem
          const effectionRealDir = realpathSync(effectionLink);
          // oxlint-disable-next-line local/no-sync-filesystem
          const effectionPkgText = readFileSync(join(effectionRealDir, "package.json"), "utf8");
          const effectionPkg = JSON.parse(effectionPkgText);
          const effectionMainRel =
            typeof effectionPkg.exports?.["."]?.import === "string"
              ? effectionPkg.exports["."].import
              : typeof effectionPkg.main === "string"
                ? effectionPkg.main
                : "mod.js";
          const effectionMainPath = join(effectionRealDir, effectionMainRel);
          const sentinelMarker = join(workRoot, "effection-sentinel-ran.txt");
          // oxlint-disable-next-line local/no-sync-filesystem
          const origEffectionMain = readFileSync(effectionMainPath);
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(
            effectionMainPath,
            Buffer.concat([
              Buffer.from(
                `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(sentinelMarker)}, "ran");\n`,
              ),
              origEffectionMain,
            ]),
          );
          try {
            await assertAllThreeRoutesRefuse(
              "store-sentinel",
              /executable dependency inputs|setup-bun\.ts/i,
            );
            if (lstatOrNone(sentinelMarker) !== undefined) {
              throw new Error(
                "[damaged:store-sentinel] resolution sentinel executed during preflight refusal",
              );
            }
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(effectionMainPath, origEffectionMain);
          }

          // Missing installed font is fixed damage (all 3 routes including --web-only refuse).
          // oxlint-disable-next-line local/no-sync-filesystem
          const fontRealPath = realpathSync(
            join(
              checkoutDir,
              "packages/web/node_modules/@fontsource/space-mono/files/space-mono-latin-700-normal.woff2",
            ),
          );
          const savedFont = join(damagedDir, "space-mono-latin-700-normal.woff2");
          // oxlint-disable-next-line local/no-sync-filesystem
          renameSync(fontRealPath, savedFont);
          try {
            await assertAllThreeRoutesRefuse(
              "missing-font",
              /space-mono-latin-700-normal\.woff2|missing|setup-bun\.ts/i,
            );
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            renameSync(savedFont, fontRealPath);
          }

          // Corrupted readiness record (`node_modules/.xmd-bun-prepared.json`): all 3 routes refuse.
          // oxlint-disable-next-line local/no-sync-filesystem
          const originalMarkerBytes = readFileSync(bunMarkerPath);
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(bunMarkerPath, "{corrupt");
          try {
            await assertAllThreeRoutesRefuse(
              "corrupt-marker",
              /\.xmd-bun-prepared\.json|parse|JSON|setup-bun\.ts/i,
            );
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(bunMarkerPath, originalMarkerBytes);
          }

          // Raw-byte restored-mtime edits to fixed source inputs (`bun.lock`, `indent.rs`, `lib.rs`, `sdk-transform.mjs`, `host.mjs`, Ghostty inputs).
          for (const [label, rel] of [
            ["lock-raw", "bun.lock"],
            ["indent-rs", "packages/core/vendor/markdown-boundary/src/indent.rs"],
            ["lib-rs", "packages/core/vendor/markdown-boundary/src/lib.rs"],
            ["claude-transform", "packages/acp/vendor/adapters/claude/sdk-transform.mjs"],
            ["tty-host-mjs", "packages/cli/vendor/tty/host.mjs"],
            ["ghostty-recipe", "packages/cli/vendor/ghostty-vt/recipe.json"],
            ["ghostty-recipe-helper", "scripts/lib/ghostty-vt-recipe.ts"],
            ["ghostty-preparer", "scripts/lib/prepare-ghostty-vt.ts"],
            ["ghostty-notice", "packages/cli/ghostty-vt-NOTICE.txt"],
          ]) {
            await withSameLengthRestoredEdit(
              join(checkoutDir, rel),
              swapFirstSpaceOrTab,
              async () => {
                await assertOfflineRefusal(
                  `fixed-${label}`,
                  ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--web-only"],
                  /changed since Bun setup|setup-bun\.ts|bun\.lock|recipe\.json/i,
                );
              },
            );
          }

          // Damaged fixed payload & symlinked regular fixed payload (`packages/core/generated/markdown-boundary.ts`).
          const markdownPath = join(checkoutDir, "packages/core/generated/markdown-boundary.ts");
          // oxlint-disable-next-line local/no-sync-filesystem
          const originalMarkdownBytes = readFileSync(markdownPath);
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(
            markdownPath,
            Buffer.concat([originalMarkdownBytes, Buffer.from("\n// damaged\n")]),
          );
          try {
            await assertAllThreeRoutesRefuse(
              "damaged-markdown",
              /markdown-boundary\.ts|hash|sha|mismatch|setup-bun\.ts/i,
            );
            // Replace regular fixed payload with symlink to identical copy
            const mdCopy = join(damagedDir, "markdown-boundary-copy.ts");
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(mdCopy, originalMarkdownBytes);
            // oxlint-disable-next-line local/no-sync-filesystem
            rmSync(markdownPath, { force: true });
            // oxlint-disable-next-line local/no-sync-filesystem
            symlinkSync(mdCopy, markdownPath);
            await assertOfflineRefusal(
              "symlinked-markdown",
              ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--web-only"],
              /expected a regular file|markdown-boundary\.ts/i,
            );
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            rmSync(markdownPath, { force: true });
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(markdownPath, originalMarkdownBytes);
          }

          // Damaged, sentinel-bearing, missing and symlinked Ghostty payload (`packages/cli/generated/ghostty-vt.ts`).
          const ghosttyPath = join(checkoutDir, "packages/cli/generated/ghostty-vt.ts");
          // oxlint-disable-next-line local/no-sync-filesystem
          const originalGhosttyBytes = readFileSync(ghosttyPath);
          const ghosttySentinelFile = join(workRoot, "ghostty-sentinel-ran.txt");
          // oxlint-disable-next-line local/no-sync-filesystem
          writeFileSync(
            ghosttyPath,
            `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(ghosttySentinelFile)}, "ran"); export const ghosttyVtBase64 = "";\n`,
          );
          try {
            await assertAllThreeRoutesRefuse(
              "damaged-ghostty",
              /ghostty-vt\.ts|SHA-256|setup-bun\.ts/i,
            );
            if (lstatOrNone(ghosttySentinelFile) !== undefined) {
              throw new Error(
                "[damaged:ghostty] executable sentinel in ghostty-vt.ts ran instead of non-evaluative refusal",
              );
            }
            // Remove Ghostty module completely
            // oxlint-disable-next-line local/no-sync-filesystem
            rmSync(ghosttyPath, { force: true });
            await assertOfflineRefusal(
              "missing-ghostty",
              ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--web-only"],
              /packages\/cli\/generated: expected \[ghostty-vt\.ts, tty\]/i,
            );
            // Replace regular Ghostty payload with symlink to identical copy
            const ghosttyCopy = join(damagedDir, "ghostty-vt-copy.ts");
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(ghosttyCopy, originalGhosttyBytes);
            // oxlint-disable-next-line local/no-sync-filesystem
            symlinkSync(ghosttyCopy, ghosttyPath);
            await assertOfflineRefusal(
              "symlinked-ghostty",
              ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--web-only"],
              /expected a regular file|ghostty-vt\.ts/i,
            );
          } finally {
            // oxlint-disable-next-line local/no-sync-filesystem
            rmSync(ghosttyPath, { force: true });
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(ghosttyPath, originalGhosttyBytes);
          }

          // Readiness record remained untouched across all F4 and F5 trials before repeat-setup invalidation.
          if (sha256File(bunMarkerPath) !== markerShaAfterSetup) {
            throw new Error(
              "[damaged] node_modules/.xmd-bun-prepared.json mutated during F4/F5 trials",
            );
          }

          // 5e. Repeat `setup-bun.ts` on an already-prepared tree invalidates readiness first and fails fresh-tree check.
          await assertOfflineRefusal(
            "repeat-setup-invalidation",
            ["--no-install", "--no-env-file", "scripts/setup-bun.ts"],
            /fresh|clean checkout|already|node_modules/i,
          );
          if (lstatOrNone(bunMarkerPath) !== undefined) {
            throw new Error(
              `[damaged:repeat-setup-invalidation] ${preparedMod.BUN_PREPARED_MARKER} still exists after repeat setup`,
            );
          }
          await assertOfflineRefusal(
            "post-invalidation-web-only",
            ["--no-install", "--no-env-file", "scripts/build-bun.ts", "--web-only"],
            /\.xmd-bun-prepared\.json|setup-bun\.ts|unprepared/i,
          );

          if (listDirSync(damagedCacheDir).length !== 0) {
            throw new Error(
              `[damaged] damaged-state BUN_INSTALL_CACHE_DIR was written: [${listDirSync(damagedCacheDir).join(", ")}]`,
            );
          }
          if (damagedRegistry.hits.length !== 0) {
            throw new Error(
              `[damaged] monitored registry received requests: ${damagedRegistry.hits.join(", ")}`,
            );
          }
          if (sha256File(join(checkoutDir, "bun.lock")) !== lockBefore) {
            throw new Error("[damaged] bun.lock changed during damaged-state refusals");
          }
          if (sha256File(fullBinPath) !== fullBinShaTracked) {
            throw new Error("[damaged] existing full binary changed during damaged-state refusals");
          }

          console.log(
            "[phase 6/6] passed offline F4/F5 damaged-state, editable-Web, SYN45-docs, alias and repeat-setup regressions (0 cache files, 0 registry hits)",
          );
          assertEqualGeneratedSnapshots(
            "source-repo-generated",
            sourceGeneratedBefore,
            snapshotGeneratedDirs(options.sourceRepo),
          );
        } finally {
          await damagedRegistry.close();
        }
      },
    );
  } finally {
    await probeServer.close();
  }
}

async function runCli(rawArgs: readonly string[]): Promise<void> {
  assertBootstrapLaunch();
  const parsed = parseDriverArgs(rawArgs);
  const sourceRepo = fileURLToPath(new URL("../", import.meta.url));
  // Create private temp root outside the repository.
  // oxlint-disable-next-line local/no-sync-filesystem
  const workRoot = mkdtempSync(join(realpathSync(tmpdir()), "xmd-bun-setup-driver-"));
  const checkoutDir = join(workRoot, "checkout");

  try {
    if (parsed.mode === "tree") {
      exportTreeToDirectory(sourceRepo, parsed.tree, checkoutDir);
    } else {
      cloneRevisionToDirectory(sourceRepo, parsed.revision, checkoutDir);
    }
    const exportedDriverUrl = pathToFileURL(join(checkoutDir, "scripts/test-bun-setup.ts")).href;
    const exportedDriver = await import(exportedDriverUrl);
    await exportedDriver.runExportedProof({
      sourceRepo,
      workRoot,
      checkoutDir,
      bunExecutable: process.execPath,
      args: parsed,
    });
  } finally {
    try {
      // Remove disposable test workspace after all child processes have exited.
      // oxlint-disable-next-line local/no-sync-filesystem
      rmSync(workRoot, { recursive: true, force: true });
    } catch (cleanupError) {
      console.error(`warning: failed to remove ${workRoot}: ${why(cleanupError)}`);
    }
  }
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(why(error));
    process.exitCode = 1;
  });
}
