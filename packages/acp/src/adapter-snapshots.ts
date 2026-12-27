/**
 * Materialize the patched ACP adapters that report completed-turn `_meta`
 * (`packages/acp/vendor/adapters/PROVENANCE.md`). Their npm tarballs come from
 * exact patched upstream commits and travel as a generated module so source, npm
 * and compiled distributions execute identical bytes.
 *
 * A snapshot materializes under its SHA-256. Durable adapter identity is
 * provider, package, version and digest; the host-local launch path is omitted
 * from durable adapter identities and sealed artifacts, while ACPX session
 * records on this host retain the launch command and argument vector.
 *
 * Stage privately, publish by one rename and verify the published tree before
 * use, including when another attempt won. Recovery of an abandoned non-empty
 * tree requires exclusive ownership of recovery and a fresh check before
 * removal, otherwise a stale observation could delete another process's newly
 * published valid adapter.
 *
 * Recovery tickets are prepared directories atomically renamed to `claims/<n>`.
 * Tickets increase monotonically and are never reused: late arrivals cannot
 * precede an elected holder, and finishing a dead holder cannot affect a later
 * ticket. The lowest unfinished ticket owns recovery; release marks it
 * finished, and a later attempt may finish a dead owner's ticket.
 *
 * Digest, extraction, installation or missing-entry failures raise. Falling back
 * to a published adapter would lose the turn identity continuation depends on.
 */

import { ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import {
  mkdir,
  readdir,
  readFile,
  rename as renamePath,
  rm as rmPath,
  writeFile,
} from "node:fs/promises";
import { hostClaudeExecutable, hostCodexExecutable } from "@executablemd/runtime";
import { createAgentRegistry, tagCarriedAgentArgv } from "./acpx-runtime.ts";
import type { AcpAgentRegistry, CarriedAgentLaunch } from "./acpx-runtime.ts";
import type { AcpxProviderDependencies } from "./provider.ts";
import { ensure, type Operation, scoped, sleep } from "effection";
import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import process from "node:process";
import { until } from "effection";
import { EMBEDDED_ADAPTER_SNAPSHOTS as CODEX_SNAPSHOTS } from "../vendor/adapters/generated/snapshots.ts";
import { CLAUDE_SNAPSHOT } from "../generated/claude-snapshot.ts";
import { isLoadable, readPackageArchive } from "./adapter-archive.ts";
import type { ArchivedFile } from "./adapter-archive.ts";
import type { EmbeddedAdapterSnapshot, EmbeddedArchive } from "./adapter-snapshot-type.ts";
const EMBEDDED_ADAPTER_SNAPSHOTS: readonly EmbeddedAdapterSnapshot[] = Object.freeze([
  ...CODEX_SNAPSHOTS,
  CLAUDE_SNAPSHOT,
]);

/** A snapshot this host will not run, and why. */
export class AdapterSnapshotError extends Error {
  override name = "AdapterSnapshotError";
}

/**
 * What a materialized directory must contain before anything executes from it.
 *
 * Written last and read first. A tree without it is a tree some earlier attempt
 * abandoned part-way, which is exactly the tree that must not be run.
 *
 * It carries two digests, not one: the snapshot this directory was published
 * for, and the content of the adapter package as installed. The second is what
 * makes a cache hit mean anything — a marker alone says only that some attempt
 * finished here, and the JavaScript beside it could have been edited since.
 */
const MARKER = ".xmd-adapter";

/**
 * What makes a materialized directory a project of its own.
 *
 * Node and Bun find a package by walking up from whatever imports it. Deno looks
 * in `node_modules` only beneath a `package.json`, so an adapter that imports one
 * is loadable by all three only with this beside it. It decides nothing else.
 */
const TREE_MANIFEST = '{ "name": "xmd-embedded-adapter", "private": true }\n';

/** How long an attempt waits on somebody else's recovery, and how often. */
const RECOVERY_POLL_MS = 25;
const RECOVERY_ATTEMPTS = 400;

/** Inside a ticket: who took it, and whether it is finished with. */
const OWNER = "owner";
const DONE = "done";

/** A ceiling on ticket numbers, so a pathological recovery-ticket directory cannot spin. */
const MAX_TICKETS = 10_000;

/** Who holds a recovery ticket, so a later attempt can tell live from dead. */
interface RecoveryOwner {
  readonly pid: number;
  readonly host: string;
  readonly at: number;
}

function parseOwner(raw: string): RecoveryOwner | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    const pid = Reflect.get(Object(value), "pid");
    const host = Reflect.get(Object(value), "host");
    if (typeof pid !== "number" || typeof host !== "string") {
      return undefined;
    }
    return { pid, host, at: 0 };
  } catch {
    return undefined;
  }
}

/**
 * Whether a process still exists on this host.
 *
 * Signal 0 asks without delivering anything. `EPERM` means it exists and
 * belongs to somebody else, which is still alive; only `ESRCH` means gone. An
 * answer this cannot interpret is treated as alive, so an unreadable state
 * never becomes a reason to take somebody's recovery ownership.
 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Reflect.get(Object(error), "code") !== "ESRCH";
  }
}

/** What one materialized directory recorded about itself. */
interface Published {
  readonly snapshot: string;
  readonly content: string;
}

function parseMarker(raw: string): Published | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    const snapshot = Reflect.get(Object(value), "snapshot");
    const content = Reflect.get(Object(value), "content");
    if (typeof snapshot !== "string" || typeof content !== "string") {
      return undefined;
    }
    return { snapshot, content };
  } catch {
    return undefined;
  }
}

/**
 * Package-private marker on factory-built {@link EmbeddedAdapters} instances
 * carrying the structured launch pairs alongside their legacy XMD command
 * strings. Defined as an own enumerable symbol so object-spread
 * decorators (such as `{ ...embedded, *materialize() {} }`) preserve it, while
 * injected command-only test adapters remain unqualified.
 */
const CARRIED_EMBEDDED_LAUNCHES = Symbol.for("executablemd.acp.carried-embedded-launches/v1");

function carriedLaunchTable(
  adapters: EmbeddedAdapters,
): ReadonlyMap<string, CarriedAgentLaunch> | undefined {
  const value: unknown = Reflect.get(adapters, CARRIED_EMBEDDED_LAUNCHES);
  if (!(value instanceof Map)) {
    return undefined;
  }
  return value;
}

export interface EmbeddedAdapters {
  /** Every provider this host carries an adapter for. */
  readonly providers: readonly string[];
  /**
   * What this adapter *is*, independent of where this host put it.
   *
   * The durable half: provider, package, version and snapshot digest, and
   * nothing about this machine. A retained Agent session records this and a
   * sealed artifact carries it, so the same snapshot compares equal wherever it
   * was materialized.
   */
  identity(provider: string): string;
  /**
   * Where this host will execute one provider's adapter from.
   *
   * The path on its own, for a caller that needs to inspect or verify it rather
   * than launch it. Host-local like {@link EmbeddedAdapters.command}, and
   * omitted from durable adapter identity and sealed artifacts.
   */
  executablePath(provider: string): string;
  /**
   * The legacy quoted XMD command coordinate for one provider's embedded
   * adapter on this host.
   *
   * Answers before the adapter is on disk, because the path is the snapshot's
   * digest beneath a known root. Session keys, ownership tuples, routes and
   * selector matching compare against this spelling; live execution passes a
   * structured vector through the overlay so spaces and platform path separators
   * survive without command-line splitting.
   */
  command(provider: string): string;
  /**
   * Put one provider's adapter on disk, verified, or refuse.
   *
   * Idempotent, and safe to run concurrently with itself in another process.
   */
  materialize(provider: string): Operation<void>;
}

function digestOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * The bytes an archive carries, once they have proven they are the ones recorded.
 *
 * Both the length and the digest, because a truncated decode with a colliding
 * prefix is the failure a length check alone reads as success.
 */
function verifiedBytes(name: string, archive: EmbeddedArchive): Uint8Array {
  // `node:buffer` rather than a JSR encoding module: this is production code and
  // has to decode identically under Deno, the dnt npm artifact and Bun.
  const bytes = new Uint8Array(Buffer.from(archive.base64, "base64"));
  if (bytes.byteLength !== archive.byteLength) {
    throw new AdapterSnapshotError(
      `the embedded ${name} is ${bytes.byteLength} bytes, and this build records ` +
        `${archive.byteLength}`,
    );
  }
  const digest = digestOf(bytes);
  if (digest !== archive.sha256) {
    throw new AdapterSnapshotError(
      `the embedded ${name} hashes to ${digest}, and this build records ${archive.sha256}`,
    );
  }
  return bytes;
}

/** Where one snapshot's entry point lands once it is installed. */
function entryPoint(root: string, snapshot: EmbeddedAdapterSnapshot): string {
  return join(installedPackage(root, snapshot), "dist", "index.js");
}

/**
 * The legacy quoted XMD command coordinate for one materialized adapter entry.
 *
 * Kept byte-for-byte for XMD session keys, ownership tuples, routes, selector
 * matching and legacy records. Live execution passes a structured vector instead.
 */
function legacyCommandFor(entry: string): string {
  return `node "${entry.replaceAll('"', '\\"')}"`;
}

/** The adapter package itself, as installed from the snapshot. */
function installedPackage(root: string, snapshot: EmbeddedAdapterSnapshot): string {
  return join(root, snapshot.sha256, "node_modules", snapshot.package);
}

/**
 * A digest over the adapter package's own installed content.
 *
 * The adapter, not the packages beside it. Those are compared with the archive
 * this build carries ({@link holds}), so the marker keeps saying what every
 * release that shares this directory reads from it.
 *
 * Path and bytes together, in one deterministic order, so a renamed file is as
 * visible as an edited one.
 */
function* contentDigest(directory: string): Operation<string> {
  const digest = createHash("sha256");
  const walk = function* (current: string, prefix: string): Operation<void> {
    const entries = yield* until(readdir(current, { withFileTypes: true }));
    for (const entry of [...entries].sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const at = join(current, entry.name);
      const name = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        digest.update(`d:${name}\n`);
        yield* walk(at, `${name}/`);
        continue;
      }
      const bytes = yield* until(readFile(at));
      digest.update(`f:${name}:${bytes.byteLength}\n`);
      digest.update(bytes);
    }
  };
  yield* walk(directory, "");
  return digest.digest("hex");
}

/** The files a snapshot's dependencies hold, named from inside `node_modules`. */
function dependencyFiles(snapshot: EmbeddedAdapterSnapshot): ArchivedFile[] {
  return snapshot.dependencies === undefined
    ? []
    : readPackageArchive(
        verifiedBytes(`${snapshot.provider} adapter's dependency archive`, snapshot.dependencies),
      );
}

/** The package a file inside `node_modules` belongs to. */
function packageOf(path: string): string {
  return path
    .split("/")
    .slice(0, path.startsWith("@") ? 2 : 1)
    .join("/");
}

/**
 * Whether the packages `files` belong to hold exactly those files, among
 * everything Node could load from them.
 *
 * Compared with what this build carries rather than with a record beside the
 * tree, so it answers for a tree that npm installed as well. A tree that cannot
 * be read is one that does not hold them.
 */
function* holds(modules: string, files: readonly ArchivedFile[]): Operation<boolean> {
  const missing = new Map(files.map((file) => [file.path, file.bytes]));
  const walk = function* (directory: string): Operation<boolean> {
    for (const entry of yield* until(readdir(join(modules, directory), { withFileTypes: true }))) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!(yield* walk(path))) {
          return false;
        }
      } else if (isLoadable(path)) {
        const bytes = missing.get(path);
        if (bytes === undefined || !(yield* until(readFile(join(modules, path)))).equals(bytes)) {
          return false;
        }
        missing.delete(path);
      }
    }
    return true;
  };
  try {
    for (const name of new Set(files.map((file) => packageOf(file.path)))) {
      if (!(yield* walk(name))) {
        return false;
      }
    }
  } catch {
    return false;
  }
  return missing.size === 0;
}

/**
 * Install the snapshot into `directory`, laid out as npm would have.
 *
 * The adapter's archive holds the adapter, and `dependencies` the packages it
 * imports from beside itself. Codex has none: its entry point has everything
 * compiled in. Both archives are read before anything is written, no command
 * runs, and both adapters use the host CLI, so neither installs one.
 */
export function* unpackAdapter(
  directory: string,
  snapshot: EmbeddedAdapterSnapshot,
  bytes: Uint8Array,
  dependencies: readonly ArchivedFile[] = [],
): Operation<void> {
  try {
    yield* scoped(function* () {
      // A halt stops observing a write, not the write itself. Held and waited for
      // here, so the caller's removal of `directory` never races one.
      let pending: Promise<unknown> = Promise.resolve();
      yield* ensure(() => until(pending.catch(() => {})));

      const files = readPackageArchive(bytes).map((file) => ({
        ...file,
        path: `node_modules/${snapshot.package}/${file.path}`,
      }));
      if (dependencies.length > 0) {
        files.push(
          ...dependencies.map((file) => ({ ...file, path: `node_modules/${file.path}` })),
          { path: "package.json", mode: 0o644, bytes: Buffer.from(TREE_MANIFEST) },
        );
      }
      for (const file of files) {
        const path = join(directory, file.path);
        pending = mkdir(dirname(path), { recursive: true });
        yield* until(pending);
        pending = writeFile(path, file.bytes, { mode: file.mode });
        yield* until(pending);
      }
    });
  } catch (error) {
    throw new AdapterSnapshotError(
      `installing the embedded ${snapshot.provider} adapter failed: ` +
        `${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/**
 * What a suite may observe between the steps of a recovery.
 *
 * Dependency injection, deliberately, rather than anything a scope can reach:
 * supplied by whoever constructs the materializer and by nobody else. It exists
 * because the ordering this guards against cannot otherwise be produced — a
 * second attempt has to publish in the exact window between one attempt's
 * observation and its removal, and ordinary scheduling will not reliably put it
 * there. `PrivateWorkspaceOptions.decorateFilesystem` exists for the same
 * reason.
 */
export interface EmbeddedAdapterObservers {
  /** Runs after a recovery takes its lock and before it removes anything. */
  readonly beforeRecoveryCleanup?: () => Operation<void>;
  /** Runs before each pass of the recovery election. */
  readonly beforeRecoveryElection?: () => Operation<void>;
}

/**
 * What a host states about the adapters it creates, beside where they go.
 */
export interface EmbeddedAdapterOptions extends EmbeddedAdapterObservers {
  /**
   * The complete invocation that starts this program again, from a host that
   * answers {@link isCarriedAdapterMode} before it parses anything public. Codex's
   * adapter then runs in this program. Without it, `node` runs both.
   */
  readonly relaunch?: readonly string[];
}

/**
 * The internal first argument that asks this program to be the carried adapter.
 *
 * An execution mode rather than a command: it appears in no help and no public
 * grammar.
 */
const CARRIED_ADAPTER_MODE = "__xmd-carried-adapter";

/**
 * The one adapter a program can stand in for `node` with. Claude's hands its CLI a
 * hook that names `process.execPath`, which has to be a JavaScript runtime.
 */
const RELAUNCHED_PROVIDER = "codex";

/** Whether these arguments ask this program to be its carried adapter. */
export function isCarriedAdapterMode(argv: readonly string[]): boolean {
  return argv[0] === CARRIED_ADAPTER_MODE;
}

/**
 * The adapter entry an internal launch names, once it has proven to be the one this
 * build carries.
 *
 * The path is an argument, and any caller can write one. It has to be the carried
 * adapter's own path beneath some store, and the package there has to hold exactly
 * the carried files. The marker beside a tree is not asked: whoever wrote another
 * file there could have written that as well.
 */
export function* carriedAdapterEntry(argv: readonly string[]): Operation<string> {
  const snapshot = CODEX_SNAPSHOTS.find((one) => one.provider === RELAUNCHED_PROVIDER);
  const [, entry, ...rest] = argv;
  if (snapshot !== undefined && entry !== undefined && rest.length === 0 && isAbsolute(entry)) {
    const root = entry.slice(0, -entryPoint("", snapshot).length);
    if (entry === entryPoint(root, snapshot)) {
      const files = readPackageArchive(verifiedBytes(`${snapshot.provider} adapter`, snapshot));
      const modules = join(root, snapshot.sha256, "node_modules");
      if (
        yield* holds(
          modules,
          files.map((file) => ({ ...file, path: `${snapshot.package}/${file.path}` })),
        )
      ) {
        return entry;
      }
    }
  }
  throw new AdapterSnapshotError(
    `an internal launch did not name the ${RELAUNCHED_PROVIDER} adapter this build carries`,
  );
}

/**
 * The embedded adapters, materializing beneath `root`.
 *
 * `root` is host-owned private state. Nothing a document can name reaches it,
 * and nothing here reads anything back out of it except the adapter it just
 * verified.
 */
export function createEmbeddedAdapters(
  root: string,
  options: EmbeddedAdapterOptions = {},
): EmbeddedAdapters {
  const byProvider = new Map(
    EMBEDDED_ADAPTER_SNAPSHOTS.map((snapshot) => [snapshot.provider, snapshot]),
  );

  function snapshotFor(provider: string): EmbeddedAdapterSnapshot {
    const snapshot = byProvider.get(provider);
    if (snapshot === undefined) {
      throw new AdapterSnapshotError(
        `this build carries no embedded ACP adapter for "${provider}", so there is nothing ` +
          "to run it with",
      );
    }
    return snapshot;
  }

  /**
   * Whether a verified adapter is already on disk for this snapshot.
   *
   * Four questions, in order: is there a marker, does it name this snapshot,
   * does the installed package still hash to what that marker recorded, and are
   * the packages it imports the ones this build carries. The last two are the
   * ones that matter on a cache hit — without them, JavaScript edited after
   * publication runs unchallenged under a marker that still looks right.
   *
   * A marker naming another snapshot is damage and raises. Content that no
   * longer matches is *not* treated as damage: the directory is abandoned work
   * as far as this host is concerned, so it answers false and lets
   * materialization replace it.
   *
   * A file that is gone by the time it is read answers the same way: another
   * attempt is replacing this tree while this one waits on it.
   */
  function* published(snapshot: EmbeddedAdapterSnapshot): Operation<boolean> {
    try {
      return yield* verifies(snapshot);
    } catch (error) {
      if (Reflect.get(Object(error), "code") === "ENOENT") {
        return false;
      }
      throw error;
    }
  }

  function* verifies(snapshot: EmbeddedAdapterSnapshot): Operation<boolean> {
    const directory = join(root, snapshot.sha256);
    const marker = join(directory, MARKER);
    if (!(yield* exists(marker))) {
      return false;
    }
    const recorded = parseMarker(yield* readTextFile(marker));
    if (recorded === undefined) {
      return false;
    }
    // The marker names what it published. A directory carrying another
    // snapshot's name under this digest is damage, not a cache hit.
    if (recorded.snapshot !== snapshot.sha256) {
      throw new AdapterSnapshotError(
        `the materialized ${snapshot.provider} adapter at ${directory} records ` +
          `${recorded.snapshot} rather than ${snapshot.sha256}`,
      );
    }
    if (!(yield* exists(entryPoint(root, snapshot)))) {
      return false;
    }
    return (
      (yield* contentDigest(installedPackage(root, snapshot))) === recorded.content &&
      (yield* holds(join(directory, "node_modules"), dependencyFiles(snapshot)))
    );
  }

  /**
   * Take the next free ticket, and answer with its number.
   *
   * A ticket is the directory `claims/<n>`. It is prepared complete elsewhere
   * and renamed into place, because a rename will not replace a directory that
   * has anything in it — so exactly one attempt can take any given number, and a
   * ticket is never visible half-made.
   *
   * A number, once taken, is never given out again: the directory stays after
   * its holder has finished with it. That is the guarantee the election rests
   * on. An attempt arriving later cannot obtain a number below one already
   * taken, so it cannot come to sit ahead of a holder.
   *
   * Ordering names by time could not offer that. Two recovery tickets issued in
   * the same millisecond were separated only by the random part of their names,
   * and a clock adjustment could hand a later arrival an earlier name — either
   * way an elected holder could be preceded after the fact.
   */
  function* takeTicket(claims: string): Operation<number> {
    yield* ensureDir(claims);
    const staging = join(claims, `.taking-${randomUUID()}`);
    yield* ensureDir(staging);
    yield* ensure(() => until(rmPath(staging, { recursive: true, force: true }).catch(() => {})));

    const owner: RecoveryOwner = { pid: process.pid, host: hostname(), at: Date.now() };
    yield* until(writeFile(join(staging, OWNER), `${JSON.stringify(owner)}\n`));

    for (let ticket = 0; ticket < MAX_TICKETS; ticket += 1) {
      try {
        yield* until(renamePath(staging, join(claims, String(ticket))));
      } catch {
        continue;
      }
      return ticket;
    }
    throw new AdapterSnapshotError(
      `recovery for this adapter has been claimed ${MAX_TICKETS} times under ${claims} without ` +
        "finishing. Remove that directory by hand once nothing is using the adapter.",
    );
  }

  /** Finish one ticket. The number itself is never handed out again. */
  function* releaseTicket(claims: string, ticket: number): Operation<void> {
    yield* until(writeFile(join(claims, String(ticket), DONE), "").catch(() => {}));
  }

  /**
   * Whether this attempt now owns recovery.
   *
   * The holder is the lowest ticket still outstanding, so every number below
   * this attempt's own is examined in order: a finished ticket is passed over,
   * a ticket whose owner is a dead process on this host is finished here, and a
   * live owner, an owner on another machine, or a record that cannot be read
   * each stop the election where it stands. The last one says so, because
   * refusing to act on what it cannot read is the only safe reading of somebody
   * else's recovery ticket.
   *
   * Finishing a dead holder's ticket is safe for the reason the election is:
   * the number is never reissued, so this can only ever act on the exact ticket
   * it just read.
   */
  function* electTicket(
    claims: string,
    mine: number,
  ): Operation<"held" | "waiting" | "unreadable"> {
    let ahead: number[];
    try {
      ahead = (yield* until(readdir(claims)))
        .map((name) => Number.parseInt(name, 10))
        .filter((ticket) => Number.isInteger(ticket) && ticket < mine)
        .sort((left, right) => left - right);
    } catch {
      return "waiting";
    }

    for (const ticket of ahead) {
      const holder = join(claims, String(ticket));
      if (yield* exists(join(holder, DONE))) {
        continue;
      }
      let owner: RecoveryOwner | undefined;
      try {
        owner = parseOwner(yield* readTextFile(join(holder, OWNER)));
      } catch {
        // A ticket is complete before it is visible, so there is no reading of
        // this that says the claim ahead is free.
        return "unreadable";
      }
      if (owner === undefined) {
        return "unreadable";
      }
      if (owner.host !== hostname() || alive(owner.pid)) {
        return "waiting";
      }
      yield* releaseTicket(claims, ticket);
    }
    return "held";
  }

  /**
   * Replace an abandoned tree at the target, under exclusive ownership of
   * recovery.
   *
   * Reached only when the rename failed and what is there does not verify.
   * Exclusive recovery ownership makes "check, then remove" one decision
   * instead of two: without it, a second attempt could publish a valid tree in
   * the gap and this one would delete it, taking the files out from under an
   * adapter that had already resolved and might already be running.
   *
   * An attempt that does not own recovery never removes anything. It waits and
   * answers from what the holder published — including when the wait ends with
   * this attempt elected, because a holder finishes its ticket only after
   * publishing.
   */
  function* recover(
    snapshot: EmbeddedAdapterSnapshot,
    staging: string,
    target: string,
    failure: unknown,
  ): Operation<void> {
    const claims = `${target}.claims`;
    // Explicit, because the cleanup below is unreachable without it.
    let held = false;
    let settled = false;

    yield* scoped(function* () {
      const mine = yield* takeTicket(claims);
      // Registered before the wait it guards, so a halt anywhere below still
      // takes this attempt out of the election.
      yield* ensure(() => releaseTicket(claims, mine));

      for (let attempt = 0; attempt < RECOVERY_ATTEMPTS; attempt += 1) {
        const observe = options.beforeRecoveryElection;
        if (observe !== undefined) {
          yield* observe();
        }
        const status = yield* electTicket(claims, mine);
        if (status === "unreadable") {
          throw new AdapterSnapshotError(
            `a recovery ticket under ${claims} cannot be read, so this host cannot tell whether ` +
              "another process is still using it. Remove it by hand once nothing is.",
          );
        }
        if (status === "held") {
          // A ticket is marked finished only after its holder's publication is
          // on disk, so an election won behind a finished holder can mean the
          // work is already done. Answer from it rather than entering a
          // cleanup with nothing left to recover.
          if (yield* published(snapshot)) {
            settled = true;
            return;
          }
          held = true;
          break;
        }
        yield* sleep(RECOVERY_POLL_MS);
        if (yield* published(snapshot)) {
          settled = true;
          return;
        }
      }

      if (!held) {
        return;
      }

      yield* scoped(function* () {
        const observe = options.beforeRecoveryCleanup;
        if (observe !== undefined) {
          yield* observe();
        }
        // Asked again while holding the claim, because the answer from before
        // it may have gone stale in exactly the window this claim closes.
        if (yield* published(snapshot)) {
          settled = true;
          return;
        }
        yield* rm(target, { recursive: true, force: true });
        try {
          yield* until(renamePath(staging, target));
        } catch (error) {
          // Recovery excludes other recoveries, but a lock-free publication
          // can win the gap between removal and rename.
          const code = Reflect.get(Object(error), "code");
          if ((code !== "EEXIST" && code !== "ENOTEMPTY") || !(yield* published(snapshot))) {
            throw error;
          }
        }
        settled = true;
      });
    });

    if (!held && !settled) {
      throw failure;
    }
  }

  const carriedLaunches = new Map<string, CarriedAgentLaunch>(
    EMBEDDED_ADAPTER_SNAPSHOTS.map((snapshot) => {
      const entry = entryPoint(root, snapshot);
      const argv = Object.freeze(["node", entry] as const);
      const live =
        options.relaunch !== undefined && snapshot.provider === RELAUNCHED_PROVIDER
          ? Object.freeze([...options.relaunch, CARRIED_ADAPTER_MODE, entry])
          : argv;
      return [
        snapshot.provider,
        Object.freeze({ legacyCommand: legacyCommandFor(entry), argv, live }),
      ];
    }),
  );

  const adapters: EmbeddedAdapters = {
    providers: [...byProvider.keys()],

    identity(provider: string): string {
      const snapshot = snapshotFor(provider);
      return `xmd-embedded-adapter:${snapshot.provider}:${snapshot.package}@${snapshot.version}+${snapshot.sha256}`;
    },

    executablePath(provider: string): string {
      return entryPoint(root, snapshotFor(provider));
    },

    command(provider: string): string {
      return legacyCommandFor(entryPoint(root, snapshotFor(provider)));
    },

    *materialize(provider: string): Operation<void> {
      const snapshot = snapshotFor(provider);
      if (yield* published(snapshot)) {
        return;
      }

      // Verified from the bytes this build carries, before any of them reach
      // the disk: a snapshot that cannot prove its identity never becomes a
      // directory somebody could later mistake for a verified one.
      const bytes = verifiedBytes(`${snapshot.provider} adapter`, snapshot);
      const dependencies = dependencyFiles(snapshot);
      const target = join(root, snapshot.sha256);
      yield* ensureDir(root);

      yield* scoped(function* () {
        const staging = join(root, `.staging-${randomUUID()}`);
        // Registered before the work it guards, so a halt anywhere between here
        // and the rename still takes the staging tree with it.
        yield* ensure(() => rm(staging, { recursive: true, force: true }));

        yield* unpackAdapter(staging, snapshot, bytes, dependencies);
        // Recorded from what was actually installed, so a later read compares
        // the bytes it is about to execute rather than a claim about them.
        const content = yield* contentDigest(join(staging, "node_modules", snapshot.package));
        yield* writeTextFile(
          join(staging, MARKER),
          `${JSON.stringify({ snapshot: snapshot.sha256, content })}\n`,
        );

        try {
          // The ordinary path, and lock-free: one rename publishes every byte at
          // once, and it simply fails if anything is already there.
          yield* until(renamePath(staging, target));
          return;
        } catch (error) {
          if (yield* published(snapshot)) {
            // Another attempt got there first with a tree that verifies. Its
            // work is as good as this one's, and this staging tree is removed
            // by the ensure above.
            return;
          }
          yield* recover(snapshot, staging, target, error);
        }
      });

      if (!(yield* published(snapshot))) {
        throw new AdapterSnapshotError(
          `the embedded ${snapshot.provider} adapter did not materialize at ` +
            `${join(root, snapshot.sha256)}`,
        );
      }
    },
  };
  return Object.defineProperty(adapters, CARRIED_EMBEDDED_LAUNCHES, {
    value: carriedLaunches,
    enumerable: true,
    configurable: false,
    writable: false,
  });
}

/**
 * ACPX's own agent registry, with this host's embedded adapters over the top.
 *
 * An overlay, not a replacement. The two providers this build carries a patched
 * snapshot for resolve to that snapshot, because only it names the turn it just
 * completed. Every other agent resolves exactly as it did before any of this
 * existed — ACPX's registry, ACPX's command — because nothing about carrying a
 * Codex adapter is a reason to stop a run from using Gemini.
 *
 * A closed registry was the wrong shape for the same reason. It made "this
 * build has no Codex snapshot problem to solve for Gemini" into "this build
 * refuses Gemini", which is a much broader restriction than the one being made,
 * and it would have changed the retained identity of agents the checkpoint work
 * has nothing to say about.
 *
 * The overlay is *qualified*: an embedded provider never falls through. A
 * snapshot that cannot be verified or materialized refuses the agent, and does
 * not quietly become the published adapter that names no turn — finding out by
 * retaining nothing is the failure this exists to remove.
 *
 * `resolve` answers without touching the disk on both paths. For factory-built
 * embedded adapters whose command and entry path remain unchanged, it returns a
 * fresh copy of the vector this host launches, `["node", executablePath]` unless
 * the host relaunches itself. That vector privately carries the released quoted
 * `command()` coordinate and the vector records keep, so delegating registry
 * decorators (such as the REPL's headless-children wrapper) preserve XMD
 * session keys, routes, ownership, host selection and store compatibility while
 * replaced registries receive no conversion. Injected command-only adapters
 * keep their string command unchanged.
 */
export function overlaidAdapterRegistry(
  adapters: EmbeddedAdapters,
  baseline: AcpAgentRegistry = createAgentRegistry(),
): AcpAgentRegistry {
  const embedded = new Set(adapters.providers);
  const carried = carriedLaunchTable(adapters);

  function carriedFor(agentName: string): CarriedAgentLaunch | undefined {
    if (!embedded.has(agentName) || carried === undefined) {
      return undefined;
    }
    const pair = carried.get(agentName);
    if (pair === undefined) {
      return undefined;
    }
    if (
      adapters.command(agentName) !== pair.legacyCommand ||
      adapters.executablePath(agentName) !== pair.argv[1]
    ) {
      return undefined;
    }
    return pair;
  }

  return {
    resolve: (agentName: string) => {
      if (!embedded.has(agentName)) {
        return baseline.resolve(agentName);
      }
      const pair = carriedFor(agentName);
      return pair === undefined ? adapters.command(agentName) : tagCarriedAgentArgv(pair);
    },
    // Both, deduplicated: the embedded providers are ACPX names this build
    // resolves differently, not names it adds.
    list: () => [...new Set([...baseline.list(), ...adapters.providers])],
  };
}

/** Whether this build carries an embedded adapter for `agentName`. */
export function carriesEmbeddedAdapter(adapters: EmbeddedAdapters, agentName: string): boolean {
  return adapters.providers.includes(agentName);
}

/**
 * What a host that carries its own adapters states to a provider.
 *
 * Both clauses together, because neither is an arrangement on its own: the
 * registry says Codex and Claude resolve to this build's snapshot, and the
 * preparation is what puts that snapshot on disk. A host that stated only the
 * registry would name a file nothing had written, and one that stated only the
 * preparation would materialize an adapter and then run whatever `npx` resolved.
 *
 * Preparation happens at the first point the provider would run that command,
 * which is its availability probe — earlier than a `<Session>` request, and
 * earlier than any turn. A snapshot that cannot prove itself refuses the agent
 * there rather than surfacing later as an adapter that would not start.
 *
 * It is asked only about an agent this build actually carries. An agent ACPX
 * resolves is already a command on this machine, so there is nothing to put on
 * disk for it, and reaching into the snapshots to find that out would make every
 * run pay for a mechanism that has nothing to say about it.
 */
export function embeddedAdapterDependencies(
  adapters: EmbeddedAdapters,
): Pick<
  AcpxProviderDependencies,
  "agentRegistry" | "prepareAgent" | "agentProcessEnv" | "adapterBuild"
> {
  return {
    agentRegistry: overlaidAdapterRegistry(adapters),
    // The snapshot a turn's usage names: only for a command that is this
    // host's own carried adapter, so a registry entry that merely shares the
    // agent's name is never described as a build this host verified.
    adapterBuild(agentName, agentCommand) {
      if (
        !carriesEmbeddedAdapter(adapters, agentName) ||
        agentCommand !== adapters.command(agentName)
      ) {
        return undefined;
      }
      const snapshot = EMBEDDED_ADAPTER_SNAPSHOTS.find((entry) => entry.provider === agentName);
      return snapshot === undefined
        ? undefined
        : { version: snapshot.version, digest: `sha256:${snapshot.sha256}` };
    },
    *agentProcessEnv(agentName, agentCommand): Operation<Record<string, string> | undefined> {
      if (
        !carriesEmbeddedAdapter(adapters, agentName) ||
        agentCommand !== adapters.command(agentName)
      ) {
        return undefined;
      }
      if (agentName === "claude") {
        return { CLAUDE_CODE_EXECUTABLE: yield* hostClaudeExecutable() };
      }
      if (agentName === "codex") {
        return { CODEX_PATH: yield* hostCodexExecutable() };
      }
      return undefined;
    },
    *prepareAgent(agentName: string): Operation<void> {
      if (!carriesEmbeddedAdapter(adapters, agentName)) {
        return;
      }
      yield* adapters.materialize(agentName);
    },
  };
}

/** Every embedded snapshot's identity, for provenance checks and diagnostics. */
export function embeddedAdapterIdentities(): readonly EmbeddedAdapterSnapshot[] {
  return EMBEDDED_ADAPTER_SNAPSHOTS;
}

export type { EmbeddedAdapterSnapshot };
