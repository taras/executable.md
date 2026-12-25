/**
 * Prepare or check the CLI's terminal runtime with Bun, Git, tar and pinned Rust.
 *
 * Usage:
 *   bun --no-install scripts/prepare-tty-bun.ts [--verify | --compare]
 *
 * This runs in a separate checkout that `scripts/setup-bun-deps.ts` installed:
 * `ci.yml`'s `standalone-bun` rows, or a disposable reproduction of one. `deno
 * task setup` prepares every other checkout. Without a flag it rebuilds the
 * runtime and writes it there. `--verify` holds the runtime already there to the
 * recipe and starts no program. `--compare` does that, then rebuilds in scratch
 * and refuses any difference. Neither flag writes to that runtime.
 *
 * The build is the one `deno task deps` runs, with one stand-in. Upstream's
 * generator compresses the engine with Deno's `node:zlib`, a Rust encoder that Bun
 * does not have, so the same crate is compiled here and lent to it
 * (`packages/cli/vendor/tty/PROVENANCE.md`).
 */

import { exists } from "@effectionx/fs";
import { ProcessApi } from "@effectionx/process";
import type { ExitStatus, Process } from "@effectionx/process";
import {
  Err,
  Ok,
  ensure,
  main,
  scoped,
  sleep,
  spawn,
  suspend,
  until,
  withResolvers,
} from "effection";
import type { Operation, Result } from "effection";
import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import { cp, lstat, readFile, readdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { sha256 } from "./lib/claude-snapshot-module.ts";
import { ensureDirectory, verifyHash, writeScratch } from "./lib/prepare-claude.ts";
import {
  buildTtyRuntime,
  publishTty,
  TTY_OUTPUT,
  TTY_RECIPE,
  verifyTtyRuntime,
} from "./lib/prepare-tty.ts";
import type { TtyInputs, TtyTools } from "./lib/prepare-tty.ts";
import { PREPARED_MARKER } from "./lib/prepared.ts";
import { useTempDirectory } from "./lib/temp-directory.ts";
import { TtyRecipe } from "./lib/tty-recipe.ts";

const BUN_VERSION = "1.5.0";

const USAGE = "usage: bun --no-install scripts/prepare-tty-bun.ts [--verify | --compare]";

const VENDOR = "packages/cli/vendor/tty/";

/** Shorter than the ten minutes `ci.yml` allows, so an expired run still cleans up. */
const TIME_LIMIT = 9 * 60_000;

export const RUST = {
  toolchain: "1.99.1",
  target: "wasm32-unknown-unknown",
  rustc: "58cf8f9c35b355199727627d07ae34a4e2846d67",
  cargo: "5f94df4789f005f9a352888e8355ffc645b7ed0e",
} as const;

/**
 * The tracked bytes this script trusts, and the generator it derives from
 * upstream's. The recipe pins everything else, but its schema drops keys it does
 * not name, so these cannot live there.
 */
export interface BunTtyPins {
  readonly recipe: string;
  readonly manifest: string;
  readonly lock: string;
  readonly encoder: string;
  readonly host: string;
  readonly derivedGenerator: string;
}

export const BUN_TTY_PINS: BunTtyPins = {
  recipe: "75f5e524b40aa1590c85eee156bb76e6029f1e0fa88fb62edde501d093bea567",
  manifest: "3e643511ddd2ce7178709ba2ffafdb2be9ab527c3dacb28ae670af1e8dfa2db8",
  lock: "ce61e5cbdb1bec66540d66a6f091e6886e10c83bae3a3681624e1b13219ff837",
  encoder: "2c18fb49d36c35e4b4ca16fac1d9bb538b1cf40f47c6db6e683d673b5bdda0ad",
  host: "acc55638d34ad051f3b666ff231750f6e7fd78ff6b1c3453997598f38a4f8026",
  derivedGenerator: "27353b2f02821a496d714cb897dde637983cb0ae19eb392eb3e52e4fb1686b77",
};

const GENERATOR_IMPORT = 'import { brotliCompressSync, constants } from "node:zlib";\n';
const DERIVED_IMPORT = 'import { brotliCompressSync, constants, Deno } from "./host.mjs";\n';

/** What a tool still needs from the caller's environment. */
const KEPT = ["PATH"];

/** What reaching and trusting the network needs, for the tools that download. */
const NETWORK = [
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
];

/** How long a program's process group gets after each signal. */
const STOPPING = [
  ["SIGTERM", 2_000],
  ["SIGKILL", 5_000],
] as const;

export interface BunHost {
  /** The Bun running this, by absolute path. */
  readonly executable: string;
  readonly platform: string;
  readonly arch: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  kill(pid: number, signal: "SIGTERM" | "SIGKILL" | 0): unknown;
  /** The process group and state of every process, one to a line. */
  processes(): Operation<string>;
  /** End this process at once, leaving everything where it is. */
  abandon(message: string): never;
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

/**
 * Do `work` in a scope of its own, within `limit` when there is one, and keep its
 * failure when cleaning up after it fails too. `work` is given what has failed so
 * far, for cleanup that cannot return to have it reported.
 */
function* reported<T>(
  work: (failures: readonly unknown[]) => Operation<T>,
  limit?: number,
): Operation<T> {
  const failures: unknown[] = [];
  function* noting<R>(operation: () => Operation<R>): Operation<R> {
    try {
      return yield* operation();
    } catch (error) {
      failures.push(error);
      throw error;
    }
  }
  try {
    return yield* scoped(function* () {
      if (limit !== undefined) {
        yield* spawn(() =>
          noting(function* () {
            yield* sleep(limit);
            throw new Error(`the preparation did not finish within ${limit / 1000} seconds`);
          }),
        );
      }
      return yield* noting(() => work(failures));
    });
  } catch (error) {
    if (failures.length === 0 || failures.includes(error)) {
      throw error;
    }
    throw new Error(`${why(failures[0])}\ncleanup failed too: ${why(error)}`, {
      cause: failures[0],
    });
  }
}

/** Past a halt, wait for `work` to settle: until then it can still touch a file. */
function joined<T>(work: () => Promise<T>): Operation<T> {
  return scoped(function* () {
    let pending: Promise<unknown> = Promise.resolve();
    yield* ensure(() =>
      until(
        pending.then(
          () => {},
          () => {},
        ),
      ),
    );
    const started = work();
    pending = started;
    return yield* until(started);
  });
}

/**
 * Whether nothing in a process group can still run, asked once its leader has
 * closed. A group exists for as long as an exited member is unreaped, which may be
 * forever when whatever adopted it never waits, so an existing group is judged by
 * its members' states. An error is an answer that could not be had.
 */
function* groupEnded(host: BunHost, group: number): Operation<Result<boolean>> {
  function remains(): boolean {
    try {
      host.kill(-group, 0);
      return true;
    } catch (error) {
      const code = codeOf(error);
      // macOS answers EPERM for a group whose members have all exited.
      if (code !== "ESRCH" && code !== "EPERM") {
        throw error;
      }
      return code === "EPERM";
    }
  }
  try {
    if (!remains()) {
      return Ok(true);
    }
    const lines = (yield* host.processes()).split("\n").filter((line) => line.trim() !== "");
    const states: string[] = [];
    for (const line of lines) {
      const [, id, state] = /^\s*(\d+)\s+(\S+)\s*$/.exec(line) ?? [];
      if (id === undefined || state === undefined) {
        throw new Error(`ps printed an unreadable line: ${JSON.stringify(line)}`);
      }
      if (Number(id) === group) {
        states.push(state);
      }
    }
    // One that is not listed may have gone since it was asked about.
    return Ok(states.length === 0 ? !remains() : states.every((state) => state.startsWith("Z")));
  } catch (error) {
    return Err(new Error(`process group ${group} cannot be read: ${why(error)}`, { cause: error }));
  }
}

/**
 * Stop everything a program started and wait until none of it can still write.
 *
 * `child` must stay acquired throughout. If that cannot be shown in the time
 * allowed, this process ends here: returning would let the scratch those programs
 * may still be using be removed, and the process adapter would wait for output
 * that may never end.
 */
function* stopGroup(
  host: BunHost,
  child: Process,
  directory: string,
  failure: () => string,
): Operation<void> {
  yield* scoped(function* () {
    let closed = false;
    yield* spawn(function* () {
      try {
        yield* child.join();
      } catch {
        // `join` rejects for whoever is waiting on the program. Here it has closed.
      }
      closed = true;
    });
    let unproved = "";
    // Once the group is gone the machine may give its number to somebody else, so
    // nothing more is sent to it or asked of it. Only the output is waited for.
    let gone = false;
    for (const [signal, patience] of STOPPING) {
      if (!gone) {
        try {
          host.kill(-child.pid, signal);
        } catch (error) {
          gone = codeOf(error) === "ESRCH";
          unproved = `${signal} was refused: ${why(error)}`;
        }
      }
      const deadline = performance.now() + patience;
      while (performance.now() < deadline) {
        if (closed) {
          const ended = gone ? Ok(true) : yield* groupEnded(host, child.pid);
          if (ended.ok && ended.value) {
            return;
          }
          unproved = ended.ok ? "one of its processes is still running" : ended.error.message;
        } else {
          unproved = gone
            ? "it has gone, and a process that left it holds its output open"
            : "its output is still open";
        }
        yield* sleep(25);
      }
    }
    host.abandon(
      `${failure()}\nprocess group ${child.pid} could not be stopped: ${unproved}. ` +
        `Stop it, then remove ${directory}`,
    );
  });
}

interface Program {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly environment: Record<string, string>;
}

/**
 * Run one program and hand back what it printed, once nothing it started is left.
 *
 * The process adapter starts a POSIX program in a group of its own, but its own
 * teardown signals that group and waits only for the output to end, and Cargo and
 * clang start programs of their own. An `ExecError` prints its environment, proxy
 * credentials included, so a failure is described here instead.
 */
export function runProgram(
  host: BunHost,
  directory: string,
  { executable, args, cwd, environment }: Program,
): Operation<string> {
  return scoped(function* () {
    const label = [executable, ...args].join(" ");
    console.log(`tty preparation: ${label}`);
    const launch = withResolvers<void>();
    const acquired = withResolvers<Result<Process>>();
    const printed = withResolvers<string>();
    let owned = false;
    let failure = `${label} was cancelled`;

    // Older than the teardown below, so the adapter in it outlives that teardown.
    yield* spawn(function* () {
      yield* launch.operation;
      try {
        // `exec()` would split a path that holds a space.
        const child = yield* ProcessApi.operations.exec(executable, {
          arguments: [...args],
          cwd,
          env: environment,
        });
        const output = yield* child.stdout;
        acquired.resolve(Ok(child));
        const chunks: Uint8Array[] = [];
        let next = yield* output.next();
        while (!next.done) {
          chunks.push(next.value);
          next = yield* output.next();
        }
        printed.resolve(Buffer.concat(chunks).toString());
        yield* suspend();
      } catch (error) {
        acquired.resolve(Err(error instanceof Error ? error : new Error(String(error))));
      }
    });
    yield* ensure(function* () {
      if (!owned) {
        return;
      }
      const child = yield* acquired.operation;
      if (child.ok && Number.isSafeInteger(child.value.pid)) {
        yield* stopGroup(host, child.value, directory, () => failure);
      }
    });
    owned = true;
    launch.resolve();

    const child = yield* acquired.operation;
    let status: ExitStatus;
    try {
      if (!child.ok) {
        throw child.error;
      }
      status = yield* child.value.join();
    } catch (error) {
      failure = `${executable} did not start: ${why(error)}`;
      throw new Error(failure, { cause: error });
    }
    const ended = yield* groupEnded(host, child.value.pid);
    owned = !ended.ok || !ended.value;
    if (status.code !== 0) {
      const outcome = status.signal ? `was stopped by ${status.signal}` : `exited ${status.code}`;
      failure = `${label} ${outcome}`;
      throw new Error(failure);
    }
    if (!ended.ok || !ended.value) {
      failure = `${label} exited 0 and left a process running`;
      throw new Error(ended.ok ? failure : `${failure}: ${ended.error.message}`);
    }
    return yield* printed.operation;
  });
}

interface Environments {
  readonly offline: Record<string, string>;
  readonly online: Record<string, string>;
}

/** Nothing a person set up for Bun, Cargo, Rustup or Git reaches a tool. */
function* privateEnvironments(directory: string, host: BunHost): Operation<Environments> {
  const own = {
    HOME: join(directory, "home"),
    XDG_CONFIG_HOME: join(directory, "config"),
    XDG_CACHE_HOME: join(directory, "cache"),
    BUN_INSTALL_CACHE_DIR: join(directory, "bun-cache"),
    TMPDIR: join(directory, "tmp"),
  };
  for (const path of Object.values(own)) {
    yield* ensureDirectory(path);
  }
  const inherited = (names: readonly string[]): Record<string, string> =>
    Object.fromEntries(
      names.flatMap((name) => {
        const value = host.environment[name];
        return value === undefined ? [] : [[name, value]];
      }),
    );
  const offline = {
    ...inherited(KEPT),
    ...own,
    TMP: own.TMPDIR,
    TEMP: own.TMPDIR,
    GIT_CONFIG_NOSYSTEM: "1",
    // Scratch may sit beneath a repository that is not this build's.
    GIT_CEILING_DIRECTORIES: dirname(directory),
  };
  return { offline, online: { ...inherited(NETWORK), ...offline } };
}

/** Cargo reads a configuration from every directory above the crate it builds. */
function* refuseCargoConfiguration(directory: string): Operation<void> {
  for (let at = directory; ; at = dirname(at)) {
    for (const name of ["config.toml", "config"]) {
      const path = join(at, ".cargo", name);
      if (yield* exists(path)) {
        throw new Error(
          `${path} would change the encoder build; set TMPDIR to a directory it does not cover`,
        );
      }
    }
    if (dirname(at) === at) {
      return;
    }
  }
}

function lockedCrates(lock: string): Map<string, string> {
  const crates = lock.matchAll(
    /^name = "([^"]+)"\nversion = "([^"]+)"\nsource = "[^"]+"\nchecksum = "([0-9a-f]{64})"$/gm,
  );
  return new Map(
    [...crates].map(([, name, version, checksum]) => [`${name}-${version}.crate`, checksum!]),
  );
}

/** Give an empty Cargo home the registry index and the crates the lock names, and nothing else. */
export function* copyLockedCrates(from: string, to: string, lock: string): Operation<void> {
  const crates = lockedCrates(lock);
  const [registry, ...others] = yield* until(readdir(join(from, "registry", "index")));
  if (registry === undefined || others.length > 0) {
    throw new Error(`Cargo registry: expected one index, actual ${others.length + 1}`);
  }
  const cache = join("registry", "cache", registry);
  const cached = yield* until(readdir(join(from, cache)));
  for (const name of new Set([...crates.keys(), ...cached])) {
    if (!crates.has(name) || !cached.includes(name)) {
      throw new Error(
        `${name}: expected ${crates.has(name) ? "in Cargo's cache, actual missing" : "absent, actual in Cargo's cache"}`,
      );
    }
  }
  yield* ensureDirectory(join(to, cache));
  for (const [name, checksum] of crates) {
    const bytes = yield* until(readFile(join(from, cache, name)));
    verifyHash(name, bytes, checksum);
    yield* writeScratch(join(to, cache, name), bytes);
  }
  const index = join("registry", "index", registry);
  yield* joined(() => cp(join(from, index), join(to, index), { recursive: true }));
}

/** Do `work`, then hold the crate's lock to its bytes, however the work ended. */
function* keepingLock(crate: string, pin: string, work: Operation<unknown>): Operation<void> {
  let failure: unknown;
  try {
    yield* work;
  } catch (error) {
    failure = error;
  }
  try {
    verifyHash("encoder/Cargo.lock", yield* until(readFile(join(crate, "Cargo.lock"))), pin);
  } catch (error) {
    const first = failure === undefined ? "" : `${why(failure)}\n`;
    throw new Error(first + why(error), { cause: failure ?? error });
  }
  if (failure !== undefined) {
    throw failure;
  }
}

function checkIdentity(tool: string, text: string, expected: Record<string, string>): void {
  const lines = text.split(/\r?\n/);
  for (const [key, value] of Object.entries(expected)) {
    if (!lines.includes(`${key}: ${value}`)) {
      const actual = lines.find((line) => line.startsWith(`${key}: `)) ?? `no ${key}`;
      throw new Error(`${tool}: expected ${key}: ${value}, actual ${actual}`);
    }
  }
}

function checkEncoder(bytes: Uint8Array<ArrayBuffer>): void {
  const module = new WebAssembly.Module(bytes);
  const [needed] = WebAssembly.Module.imports(module);
  if (needed) {
    throw new Error(`Brotli encoder: expected no imports, actual ${needed.module}.${needed.name}`);
  }
  const kinds = new Map(WebAssembly.Module.exports(module).map(({ name, kind }) => [name, kind]));
  for (const [name, kind] of [
    ["memory", "memory"],
    ["input", "function"],
    ["compress", "function"],
    ["output", "function"],
  ] as const) {
    if (kinds.get(name) !== kind) {
      throw new Error(
        `Brotli encoder export ${name}: expected ${kind}, actual ${kinds.get(name) ?? "missing"}`,
      );
    }
  }
}

/** The Rust homes an earlier acquisition filled. */
export interface RustHomes {
  readonly rustup: string;
  readonly cargo: string;
}

type Run = (cwd: string, args: string[], environment: Record<string, string>) => Operation<string>;

interface EncoderBuild {
  readonly directory: string;
  readonly crate: string;
  readonly host: BunHost;
  readonly pins: BunTtyPins;
  readonly environments: Environments;
  /** Given, nothing is installed or fetched, and what is missing is refused. */
  readonly acquired?: RustHomes;
}

const RUSTUP_ARCH = new Map([
  ["arm64", "aarch64"],
  ["x64", "x86_64"],
]);
const RUST_SYSTEM = new Map([
  ["darwin", "apple-darwin"],
  ["linux", "unknown-linux-gnu"],
]);

/** Have the exact toolchain and the locked crates in private homes. Downloads end here. */
function* acquireRust(
  { directory, crate, host, pins, environments, acquired }: EncoderBuild,
  run: Run,
): Operation<RustHomes & { compiler: string }> {
  // It would govern the fetch as well as the build.
  yield* refuseCargoConfiguration(crate);
  const homes = acquired ?? {
    rustup: join(directory, "rustup"),
    cargo: join(directory, "cargo-fetch"),
  };
  const variables = { RUSTUP_HOME: homes.rustup, CARGO_HOME: homes.cargo };
  const offline = { ...environments.offline, ...variables };
  const online = { ...environments.online, ...variables };
  const { toolchain, target } = RUST;
  const native = `${RUSTUP_ARCH.get(host.arch)}-${RUST_SYSTEM.get(host.platform)}`;
  const refuse = (what: string): never => {
    throw new Error(`${what} is not installed, and this build may not download it`);
  };

  const installed = yield* run(crate, ["toolchain", "list"], offline);
  if (!installed.split(/\s+/).includes(`${toolchain}-${native}`)) {
    if (acquired) {
      refuse(`Rust ${toolchain}-${native}`);
    }
    const install = ["install", toolchain, "--profile", "minimal", "--no-self-update"];
    yield* run(crate, ["toolchain", ...install], online);
  }
  const listing = ["target", "list", "--installed", "--toolchain", toolchain];
  const targets = yield* run(crate, listing, offline);
  if (!targets.split(/\s+/).includes(target)) {
    if (acquired) {
      refuse(`Rust target ${target}`);
    }
    yield* run(crate, ["target", "add", "--toolchain", toolchain, target], online);
  }
  const identity = { release: toolchain, host: native };
  const rustc = yield* run(crate, ["run", toolchain, "rustc", "--version", "--verbose"], offline);
  checkIdentity("rustc", rustc, { ...identity, "commit-hash": RUST.rustc });
  const cargo = yield* run(crate, ["run", toolchain, "cargo", "--version", "--verbose"], offline);
  checkIdentity("cargo", cargo, { ...identity, "commit-hash": RUST.cargo });
  if (!acquired) {
    const fetch = ["run", toolchain, "cargo", "fetch", "--locked", "--target", target];
    yield* keepingLock(crate, pins.lock, run(crate, fetch, online));
  }
  return { ...homes, compiler: join(homes.rustup, "toolchains", `${toolchain}-${native}`, "bin") };
}

/** Compile the pinned Brotli crate to WASM, offline, from its checked archives alone. */
function* buildEncoder(
  build: EncoderBuild,
  homes: RustHomes & { compiler: string },
  lock: string,
  run: Run,
): Operation<Uint8Array> {
  const { directory, crate, pins, environments } = build;
  const home = join(directory, "cargo-build");
  const output = join(directory, "encoder-target");
  yield* copyLockedCrates(homes.cargo, home, lock);
  const compile = ["cargo", "build", "--locked", "--offline", "--release"];
  const into = ["--target", RUST.target, "--target-dir", output];
  yield* keepingLock(
    crate,
    pins.lock,
    run(crate, ["run", RUST.toolchain, ...compile, ...into], {
      ...environments.offline,
      // Cargo looks for `rustc` here, and nothing else on PATH may answer to it.
      PATH: [homes.compiler, environments.offline.PATH ?? ""].join(":"),
      RUSTUP_HOME: homes.rustup,
      CARGO_HOME: home,
      CARGO_NET_OFFLINE: "true",
      // Panic locations survive stripping and must not name this directory.
      CARGO_ENCODED_RUSTFLAGS: [
        `--remap-path-prefix=${join(home, "registry", "src")}=/cargo-registry`,
        `--remap-path-prefix=${crate}=/tty-brotli-encoder`,
      ].join("\x1f"),
    }),
  );
  const bytes = new Uint8Array(
    yield* until(readFile(join(output, RUST.target, "release", "xmd_tty_brotli_encoder.wasm"))),
  );
  checkEncoder(bytes);
  return bytes;
}

/**
 * Upstream's generator with its one import pointed at the helper beside it. The
 * module it writes imports `node:zlib` too, so nothing else in the text may change.
 */
function deriveGenerator(source: string, pin: string): string {
  if (!source.startsWith(GENERATOR_IMPORT) || source.split(GENERATOR_IMPORT).length !== 2) {
    throw new Error(`tty generator: expected ${GENERATOR_IMPORT.trim()} once, as its first line`);
  }
  const derived = DERIVED_IMPORT + source.slice(GENERATOR_IMPORT.length);
  verifyHash("derived tty generator", derived, pin);
  return derived;
}

interface Helpers {
  readonly recipe: TtyRecipe;
  readonly manifest: Uint8Array;
  readonly lock: Uint8Array;
  readonly encoder: Uint8Array;
  readonly host: Uint8Array;
}

function* pinnedFile(root: URL, path: string, pin: string): Operation<Uint8Array> {
  const bytes = yield* until(readFile(new URL(path, root)));
  verifyHash(path, bytes, pin);
  return bytes;
}

function* readRecipe(root: URL, pins: BunTtyPins): Operation<TtyRecipe> {
  const bytes = yield* pinnedFile(root, TTY_RECIPE, pins.recipe);
  return TtyRecipe.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

export function* readHelpers(root: URL, pins: BunTtyPins): Operation<Helpers> {
  return {
    recipe: yield* readRecipe(root, pins),
    manifest: yield* pinnedFile(root, `${VENDOR}encoder/Cargo.toml`, pins.manifest),
    lock: yield* pinnedFile(root, `${VENDOR}encoder/Cargo.lock`, pins.lock),
    encoder: yield* pinnedFile(root, `${VENDOR}encoder/src/lib.rs`, pins.encoder),
    host: yield* pinnedFile(root, `${VENDOR}host.mjs`, pins.host),
  };
}

/** Private copies of the crate's files, held to the same pins as the tracked ones. */
function* copyCrate(crate: string, helpers: Helpers, pins: BunTtyPins): Operation<void> {
  yield* ensureDirectory(join(crate, "src"));
  for (const [path, bytes, pin] of [
    ["Cargo.toml", helpers.manifest, pins.manifest],
    ["Cargo.lock", helpers.lock, pins.lock],
    ["src/lib.rs", helpers.encoder, pins.encoder],
  ] as const) {
    yield* writeScratch(join(crate, path), bytes);
    verifyHash(`encoder/${path}`, yield* until(readFile(join(crate, path))), pin);
  }
}

interface BunTtyBuild {
  readonly root: URL;
  readonly host: BunHost;
  readonly pins: BunTtyPins;
  /** What an earlier acquisition verified, for a build that may not use the network. */
  readonly acquired?: { readonly inputs: TtyInputs; readonly homes: RustHomes };
}

interface BuiltTty {
  readonly recipe: TtyRecipe;
  readonly files: Record<string, string>;
  /** Which tools built them, and what they made on the way. */
  readonly identities: string[];
}

/** Have the encoder's toolchain and crates in `directory`, in a new private environment there. */
export function* useEncoder(
  { host, pins, acquired }: BunTtyBuild,
  directory: string,
  helpers: Helpers,
): Operation<{
  environments: Environments;
  build(): Operation<Uint8Array>;
  acquire(): Operation<RustHomes>;
}> {
  const environments = yield* privateEnvironments(directory, host);
  const crate = join(directory, "encoder");
  const build = { directory, crate, host, pins, environments, acquired: acquired?.homes };
  const run: Run = (cwd, args, environment) =>
    runProgram(host, directory, { executable: "rustup", args, cwd, environment });
  function* acquire() {
    yield* copyCrate(crate, helpers, pins);
    return yield* acquireRust(build, run);
  }
  return {
    environments,
    acquire,
    *build() {
      const homes = yield* acquire();
      return yield* buildEncoder(build, homes, new TextDecoder().decode(helpers.lock), run);
    },
  };
}

/** Build the complete runtime set in a private directory, which is gone when this returns. */
export function buildTtyWithBun(options: BunTtyBuild): Operation<BuiltTty> {
  const { root, host, pins, acquired } = options;
  return reported(function* () {
    const helpers = yield* readHelpers(root, pins);
    const { recipe } = helpers;
    // Cargo resolves links in the paths it records, so they are resolved before it is told of them.
    const directory = yield* until(
      realpath(yield* useTempDirectory("xmd-tty-bun-", { dir: host.environment.TMPDIR })),
    );
    const encoder = yield* useEncoder(options, directory, helpers);
    const { offline } = encoder.environments;
    const identities = [`clang:   ${recipe.compiler.version}`];
    const tools: TtyTools = {
      host: ttyTarget(host),
      directory,
      command: (cwd, executable, args) =>
        runProgram(host, directory, { executable, args, cwd, environment: offline }),
      *generate({ path, source, scratch }) {
        const helper = yield* encoder.build();
        const generator = yield* until(readFile(path));
        verifyHash(recipe.generator.path, generator, recipe.generator.sha256);
        const derived = deriveGenerator(new TextDecoder().decode(generator), pins.derivedGenerator);
        const engine = yield* until(readFile(join(source, "clayterm.wasm")));
        verifyHash("clayterm.wasm", engine, recipe.expected.wasm.sha256);
        const cwd = join(scratch, "generate");
        yield* ensureDirectory(cwd);
        for (const [name, bytes] of [
          ["derived.ts", derived],
          ["host.mjs", helpers.host],
          ["encoder.wasm", helper],
          ["clayterm.wasm", engine],
        ] as const) {
          yield* writeScratch(join(cwd, name), bytes);
        }
        yield* runProgram(host, directory, {
          executable: host.executable,
          args: ["--no-install", "derived.ts"],
          cwd,
          environment: offline,
        });
        identities.push(
          `rust:    ${RUST.toolchain}, rustc ${RUST.rustc}, cargo ${RUST.cargo}`,
          `encoder: ${helper.length} bytes, SHA-256 ${sha256(helper)}`,
          `engine:  ${engine.length} bytes, SHA-256 ${sha256(engine)}`,
          `wasm.ts: ${recipe.expected.wasmSource.bytes} bytes, SHA-256 ${recipe.expected.wasmSource.sha256}`,
        );
        return yield* until(readFile(join(cwd, "wasm.ts")));
      },
    };
    const files = yield* buildTtyRuntime(root, recipe, acquired?.inputs, tools);
    verifyTtyRuntime(files, recipe.expected.runtime);
    return { recipe, files, identities };
  });
}

const SYSTEM = new Map([
  ["darwin", "darwin"],
  ["linux", "linux"],
  ["win32", "windows"],
]);

/** The recipe's name for a machine, from the running Bun's. */
export function ttyTarget({ platform, arch }: Pick<BunHost, "platform" | "arch">): string {
  const processor = RUSTUP_ARCH.get(arch);
  const system = SYSTEM.get(platform);
  if (processor === undefined || system === undefined) {
    throw new Error(`the terminal runtime cannot be prepared or checked on ${platform} ${arch}`);
  }
  return `${processor}-${system}`;
}

/** The runtime already in the checkout, which nothing has checked yet. */
function* readSupplied(output: URL, flag: string): Operation<Record<string, Uint8Array>> {
  if (!(yield* exists(output))) {
    throw new Error(
      `${TTY_OUTPUT} is absent; ${flag} needs the runtime another checkout of this revision prepared`,
    );
  }
  if (!(yield* until(lstat(output))).isDirectory()) {
    throw new Error(`${TTY_OUTPUT}: expected a directory, actual a link or a file`);
  }
  const files: [string, Uint8Array][] = [];
  for (const entry of yield* until(readdir(output, { withFileTypes: true }))) {
    if (!entry.isFile()) {
      throw new Error(
        `tty runtime ${entry.name}: expected a regular file, actual a link, a directory or a device`,
      );
    }
    files.push([entry.name, yield* until(readFile(join(fileURLToPath(output), entry.name)))]);
  }
  return Object.fromEntries(files);
}

export interface BunTty {
  readonly root: URL;
  readonly args: readonly string[];
  /** The version of the Bun running this, when Bun is. */
  readonly bun: string | undefined;
  readonly host: BunHost;
  readonly pins?: BunTtyPins;
  readonly limit?: number;
}

export function prepareTtyWithBun({
  root,
  args,
  bun,
  host,
  pins = BUN_TTY_PINS,
  limit = TIME_LIMIT,
}: BunTty): Operation<void> {
  return reported(function* (failures) {
    const [flag, ...rest] = args;
    if (![undefined, "--verify", "--compare"].includes(flag) || rest.length > 0) {
      throw new Error(USAGE);
    }
    if (bun !== BUN_VERSION) {
      throw new Error(
        `this preparation runs under Bun ${BUN_VERSION}, not ${bun ?? "another runtime"}`,
      );
    }
    const target = ttyTarget(host);
    if (yield* exists(new URL(PREPARED_MARKER, root))) {
      throw new Error(
        `${PREPARED_MARKER} exists: \`deno task setup\` prepares this checkout. Run this in a separate one`,
      );
    }
    if (host.platform === "win32" && flag !== "--verify") {
      throw new Error(
        "Bun does not build the terminal runtime on Windows. Copy packages/cli/generated/tty " +
          "from a macOS or Linux checkout of this revision, then run this with --verify",
      );
    }
    const recipe = yield* readRecipe(root, pins);
    const expected = recipe.expected.runtime;
    const output = new URL(TTY_OUTPUT, root);
    const report = (outcome: string, identities: string[] = []): void => {
      console.log(
        [
          `target:  ${target}, Bun ${bun}`,
          `recipe:  SHA-256 ${pins.recipe}`,
          ...identities,
          ...Object.entries(expected).map(([name, hash]) => `  ${hash}  ${name}`),
          `${outcome} (${Object.keys(expected).length} files)`,
        ].join("\n"),
      );
    };

    let supplied: Record<string, Uint8Array> | undefined;
    if (flag !== undefined) {
      supplied = yield* readSupplied(output, flag);
      verifyTtyRuntime(supplied, expected);
      if (flag === "--verify") {
        report(`verified ${TTY_OUTPUT}`);
        return;
      }
      console.log(`verified ${TTY_OUTPUT}; rebuilding it to compare`);
    }

    const built = yield* buildTtyWithBun({
      root,
      pins,
      host: {
        ...host,
        abandon: (message) => host.abandon([...failures.map(why), message].join("\n")),
      },
    });
    if (supplied === undefined) {
      yield* publishTty(output, built.files, recipe);
      report(`wrote ${TTY_OUTPUT}`, built.identities);
      return;
    }
    for (const [name, bytes] of Object.entries(supplied)) {
      if (!Buffer.from(built.files[name] ?? "").equals(bytes)) {
        throw new Error(`the rebuilt ${name} differs from the one in ${TTY_OUTPUT}`);
      }
    }
    report(`rebuilt a runtime identical to ${TTY_OUTPUT}`, built.identities);
  }, limit);
}

/** The running Bun, and the machine's own process table. */
export function bunHost(): BunHost {
  return {
    executable: process.execPath,
    platform: process.platform,
    arch: process.arch,
    environment: process.env,
    kill: (pid, signal) => process.kill(pid, signal),
    *processes() {
      const listed = yield* joined(() =>
        promisify(execFile)("ps", ["-A", "-o", "pgid=", "-o", "stat="], {
          env: { PATH: process.env.PATH, LC_ALL: "C" },
          timeout: 2_000,
          killSignal: "SIGKILL",
          maxBuffer: 16 * 1024 * 1024,
        }),
      );
      return listed.stdout;
    },
    abandon(message) {
      console.error(message);
      process.exit(1);
    },
  };
}

if (import.meta.main) {
  main((args) =>
    prepareTtyWithBun({
      root: new URL("../", import.meta.url),
      args,
      bun: process.versions.bun,
      host: bunHost(),
    }),
  );
}
