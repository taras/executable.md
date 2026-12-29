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
import { readdir, readFile, rename as renamePath, rm as rmPath, writeFile } from "node:fs/promises";
import {
  exec,
  hostClaudeExecutable,
  hostCodexExecutable,
  useQuietProcessOutput,
} from "@executablemd/runtime";
import {
  agentCommandIdentity,
  createAgentRegistry,
  splitCommandLine,
  tagCarriedAgentArgv,
} from "./acpx-runtime.ts";
import type { AcpAgentRegistry, CarriedAgentLaunch } from "./acpx-runtime.ts";
import type { AcpxProviderDependencies } from "./provider.ts";
import { ensure, type Operation, scoped, sleep } from "effection";
import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { until } from "effection";
import { EMBEDDED_ADAPTER_SNAPSHOTS as CODEX_SNAPSHOTS } from "../vendor/adapters/generated/snapshots.ts";
import { CLAUDE_SNAPSHOT } from "../generated/claude-snapshot.ts";
import type { EmbeddedAdapterSnapshot } from "./adapter-snapshot-type.ts";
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
 * The tarball a snapshot carries, once it has proven it is the one recorded.
 *
 * Both the length and the digest, because a truncated decode with a colliding
 * prefix is the failure a length check alone reads as success.
 */
function tarballOf(snapshot: EmbeddedAdapterSnapshot): Uint8Array {
  // `node:buffer` rather than a JSR encoding module: this is production code and
  // has to decode identically under Deno, the dnt npm artifact and Bun.
  const bytes = new Uint8Array(Buffer.from(snapshot.base64, "base64"));
  if (bytes.byteLength !== snapshot.byteLength) {
    throw new AdapterSnapshotError(
      `the embedded ${snapshot.provider} adapter is ${bytes.byteLength} bytes, and this build ` +
        `records ${snapshot.byteLength}`,
    );
  }
  const digest = digestOf(bytes);
  if (digest !== snapshot.sha256) {
    throw new AdapterSnapshotError(
      `the embedded ${snapshot.provider} adapter hashes to ${digest}, and this build records ` +
        `${snapshot.sha256}`,
    );
  }
  return bytes;
}

/** Where one snapshot's entry point lands once npm has installed it. */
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

/** The adapter package itself, as npm unpacked it from the snapshot. */
function installedPackage(root: string, snapshot: EmbeddedAdapterSnapshot): string {
  return join(root, snapshot.sha256, "node_modules", snapshot.package);
}

/**
 * A digest over the adapter package's own installed content.
 *
 * The adapter, not its dependency tree. Those belong to npm, legitimately vary
 * between resolutions, and hashing them would make an ordinary reinstall look
 * like tampering. What this covers is the code this repository vendored and
 * this host executes.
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

/**
 * Install the snapshot into `directory`, using npm's own resolution.
 *
 * A `file:` dependency rather than an unpacked tree, so the adapter's own
 * runtime dependencies are resolved the way they are for anybody installing it
 * from the registry. Both adapters use the host CLI: Codex depends on no CLI
 * package, and Claude's SDK library remains installed while platform
 * executable optional dependencies are omitted.
 */
function* install(
  directory: string,
  snapshot: EmbeddedAdapterSnapshot,
  bytes: Uint8Array,
): Operation<void> {
  yield* ensureDir(directory);
  const tarball = join(directory, "adapter.tgz");
  yield* until(writeFile(tarball, bytes));
  yield* writeTextFile(
    join(directory, "package.json"),
    `${JSON.stringify(
      {
        name: "xmd-embedded-adapter",
        version: "0.0.0",
        private: true,
        dependencies: { [snapshot.package]: "file:./adapter.tgz" },
      },
      undefined,
      2,
    )}\n`,
  );

  // Quiet: npm narrates an install at length, and none of it is this run's
  // output. A failure's own stderr is read back and reported instead.
  const installed = yield* scoped(function* () {
    yield* useQuietProcessOutput();
    return yield* exec({
      command: [
        "npm",
        "install",
        "--omit=dev",
        ...(snapshot.provider === "claude" ? ["--omit=optional"] : []),
        "--no-audit",
        "--no-fund",
        "--loglevel=error",
      ],
      cwd: directory,
    });
  });
  if (installed.exitCode !== 0) {
    throw new AdapterSnapshotError(
      `installing the embedded ${snapshot.provider} adapter failed: ${installed.stderr.trim()}`,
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
 * How a copy of XMD serves a provider itself, in place of the adapter archive.
 *
 * Both halves together, because neither says anything alone: the invocation that
 * starts this program again, and which providers it answers for when it does.
 * Stating only a build would name a worker nothing launches, and stating only
 * the invocation would relaunch this program as no particular thing.
 */
export interface AdapterBridges {
  /**
   * The complete invocation that starts this program again, from a host that
   * answers {@link isAdapterBridgeMode} before it parses anything public.
   */
  readonly relaunch: readonly string[];
  /** The XMD build each bridged provider's worker belongs to. */
  readonly builds: Readonly<Partial<Record<string, string>>>;
}

/** What a host states about the adapters it creates, beside where they go. */
export interface EmbeddedAdapterOptions extends EmbeddedAdapterObservers {
  /**
   * The providers this program answers for itself. A bridged provider is never
   * put on disk; every other one is still run from its archive with `node`.
   */
  readonly bridges?: AdapterBridges;
}

/**
 * The internal first argument that asks this program to be an ACP worker.
 *
 * An execution mode rather than a command: it appears in no help and no public
 * grammar.
 */
const ADAPTER_BRIDGE_MODE = "__xmd-acp-bridge";

/** Whether these arguments ask this program to be a worker it carries. */
export function isAdapterBridgeMode(argv: readonly string[]): boolean {
  return argv[0] === ADAPTER_BRIDGE_MODE;
}

/**
 * Whether a resolved agent launch asks this program to be one of its workers.
 *
 * The same first argument {@link isAdapterBridgeMode} reads, found where a
 * resolved launch carries it: after the program, in an argument vector or in the
 * one string the runtime splits into one. Both forms are read the way the
 * runtime launches them — a vector's own members, and a string through
 * {@link splitCommandLine}, the tokenizer `resolveAgentCommandParts` hands the
 * spawn. A second grammar here would be a grammar that can drift from the one
 * that acts: quoting a character of the mode argument, escaping one, or a
 * program path carrying a space all change where a hand-rolled split finds the
 * first argument, and change nothing about the worker that would start. A
 * string the runtime cannot tokenize launches nothing, so it names nothing.
 *
 * XMD's own routing never *resolves* an agent this way. The registries here
 * build that launch themselves and hand it over as a pairing, so a launch
 * arriving at a seam that resolves or retains one was named by a document, a
 * setting or a record — and a launch named there carries no sandbox with it,
 * whatever it says about presets. What a caller runs in a shell of their own is
 * a separate thing this answers nothing about, and a wrapper that happens to
 * start a worker is nobody's to police: this reads the launch it was handed and
 * does not look inside a program named by one.
 */
export function namesAdapterBridgeMode(command: string | readonly string[]): boolean {
  if (typeof command !== "string") {
    return isAdapterBridgeMode(command.slice(1));
  }
  try {
    return isAdapterBridgeMode(splitCommandLine(command).args);
  } catch {
    return false;
  }
}

/**
 * What an internal launch calls the worker it expects.
 *
 * The XMD build and the carried snapshot the worker speaks for, because both
 * decide what it answers: the build says which program this is, and the snapshot
 * says which adapter dialect its configuration answers speak. A refreshed
 * snapshot therefore changes the program a build answers to, so a stale worker
 * cannot keep an identity a build already carries.
 *
 * A build is more than its release: a host that states only one says only that,
 * and two builds of one release carrying different workers would then answer
 * each other's launches. The standalone build states its release and the digest
 * of the worker it carries, so a replaced executable is refused.
 *
 * It exists only in the arguments between a process and the one it starts.
 * Sessions are found and saved by the released coordinate, which is the same
 * whichever program runs.
 */
function bridgeIdentity(snapshot: EmbeddedAdapterSnapshot, build: string): string {
  return `xmd-bridge@${build}+${snapshot.sha256}`;
}

/**
 * The one extra answer an internal launch may name: the launch a diagnosis makes.
 *
 * A member of the launch rather than a variable in the environment, because the
 * environment is ambient and a launch is not. An inherited value, a session
 * option or a saved preference reaches every child a host starts; the arguments
 * between this program and the worker it starts are written by the one factory
 * that built them.
 */
const ADAPTER_BRIDGE_DIAGNOSTIC = "diagnostic";

/**
 * What a worker runs its turns under, as its own launch named it.
 *
 * `ordinary` is what a launch naming nothing gets, which is every launch this
 * host builds but a diagnosis's. A worker reads this from here and from nowhere
 * else, so no environment selects a preset — and because any caller can write a
 * launch, one naming the preset is refused wherever this host would resolve or
 * resume a launch it did not build ({@link namesAdapterBridgeMode}). What the
 * member states is that a diagnosis asked; a sandbox is something a launch has
 * or has not, and this says nothing about it.
 */
export type AdapterBridgeTurns = "ordinary" | typeof ADAPTER_BRIDGE_DIAGNOSTIC;

/** What an internal launch asks this program to be, and to run its turns under. */
export interface AdapterBridgeLaunch {
  /** The provider this program is being asked to answer for. */
  readonly provider: string;
  /** The preset the launch names, defaulting to the adapter's ordinary one. */
  readonly turns: AdapterBridgeTurns;
}

/** The preset `rest` names, or nothing when it names something else. */
function bridgeTurns(rest: readonly string[]): AdapterBridgeTurns | undefined {
  if (rest.length === 0) {
    return "ordinary";
  }
  return rest.length === 1 && rest[0] === ADAPTER_BRIDGE_DIAGNOSTIC
    ? ADAPTER_BRIDGE_DIAGNOSTIC
    : undefined;
}

/**
 * What an internal launch asks this program to be, or a refusal when this build
 * carries no such worker.
 *
 * Any caller can write these arguments, so they choose among fixed answers and
 * nothing else: a launch names the provider, the program and at most the one
 * preset above, and the first two have to be this build's own. A process started
 * by a build that carries another program is refused the same way, which is what
 * happens when the executable was replaced while that process ran.
 */
export function adapterBridgeProgram(
  argv: readonly string[],
  bridges: AdapterBridges,
): AdapterBridgeLaunch {
  const [, provider, identity, ...rest] = argv;
  const snapshot = EMBEDDED_ADAPTER_SNAPSHOTS.find((one) => one.provider === provider);
  const build = provider === undefined ? undefined : bridges.builds[provider];
  const turns = bridgeTurns(rest);
  if (
    turns !== undefined &&
    snapshot !== undefined &&
    build !== undefined &&
    identity === bridgeIdentity(snapshot, build)
  ) {
    return { provider: snapshot.provider, turns };
  }
  throw new AdapterSnapshotError("an internal launch did not name a worker this build carries");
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
   * Three questions, in order: is there a marker, does it name this snapshot,
   * and does the installed package still hash to what that marker recorded. The
   * third is the one that matters on a cache hit — without it, JavaScript
   * edited after publication runs unchallenged under a marker that still looks
   * right.
   *
   * A marker naming another snapshot is damage and raises. Content that no
   * longer matches is *not* treated as damage: the directory is abandoned work
   * as far as this host is concerned, so it answers false and lets
   * materialization replace it.
   */
  function* published(snapshot: EmbeddedAdapterSnapshot): Operation<boolean> {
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
    return (yield* contentDigest(installedPackage(root, snapshot))) === recorded.content;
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
      const legacyCommand = legacyCommandFor(entry);
      const bridges = options.bridges;
      const bridge = bridges?.builds[snapshot.provider];
      if (bridges === undefined || bridge === undefined) {
        return [snapshot.provider, Object.freeze({ legacyCommand, argv, live: argv })];
      }
      const live = [
        ...bridges.relaunch,
        ADAPTER_BRIDGE_MODE,
        snapshot.provider,
        bridgeIdentity(snapshot, bridge),
      ];
      return [snapshot.provider, Object.freeze({ legacyCommand, argv, live, bridge })];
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
      const bytes = tarballOf(snapshot);
      const target = join(root, snapshot.sha256);
      yield* ensureDir(root);

      yield* scoped(function* () {
        const staging = join(root, `.staging-${randomUUID()}`);
        // Registered before the work it guards, so a halt anywhere between here
        // and the rename still takes the staging tree with it.
        yield* ensure(() => rm(staging, { recursive: true, force: true }));

        yield* install(staging, snapshot, bytes);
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
 * How this host launches one provider's carried adapter, or nothing when
 * `adapters` names some other command or entry for it.
 */
function carriedLaunchFor(
  adapters: EmbeddedAdapters,
  agentName: string,
): CarriedAgentLaunch | undefined {
  const pair = carriedLaunchTable(adapters)?.get(agentName);
  return pair !== undefined &&
    adapters.providers.includes(agentName) &&
    adapters.command(agentName) === pair.legacyCommand &&
    adapters.executablePath(agentName) === pair.argv[1]
    ? pair
    : undefined;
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
 * the host serves that provider itself. That vector privately carries the
 * released quoted `command()` coordinate and the vector records keep, so
 * delegating registry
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

  return {
    resolve: (agentName: string) => {
      if (!embedded.has(agentName)) {
        const resolved = baseline.resolve(agentName);
        // The one command this host will not run for an agent it was asked for.
        // Only a diagnosis builds that launch, and it builds it here rather than
        // resolving it from a name (§Diagnostic profile).
        if (namesAdapterBridgeMode(resolved)) {
          throw new AdapterSnapshotError(
            "this agent names this program's own worker launch, which only a diagnosis this " +
              "host starts may run",
          );
        }
        return resolved;
      }
      const pair = carriedLaunchFor(adapters, agentName);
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
 * there rather than surfacing later as an adapter that would not start. A
 * provider this program answers for itself is neither read from disk nor written
 * there.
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
      if (carriedLaunchFor(adapters, agentName)?.bridge !== undefined) {
        return;
      }
      yield* adapters.materialize(agentName);
    },
  };
}

/**
 * `members` as a vector a session record can keep, refusing an empty one.
 *
 * A launch is at least a program, and a record holding no program names nothing
 * a later host could compare against.
 */
function launchVector(members: readonly string[]): readonly [string, ...string[]] {
  const [program, ...rest] = members;
  if (program === undefined) {
    throw new AdapterSnapshotError("a carried adapter launch names no program to run");
  }
  return [program, ...rest];
}

/**
 * How a diagnosis launches the providers this build carries, inside the sandbox
 * it has already started.
 *
 * `sandbox` is the wrapper the diagnostic provider proved before it inspected
 * anything — `sandbox-exec` on macOS, Bubblewrap on Linux — and it comes first in
 * both halves of the pair, so the backend and every tool it starts stay inside
 * it. A build that answers for the provider itself runs its own worker there, and
 * one that does not still runs the archive with `node`; either way nothing
 * escapes the wrapper, because the wrapper is the program being launched.
 *
 * The saved half is the sandboxed archive coordinate and vector a Node-carrying
 * host would have written, so one diagnostic conversation is reopened by either
 * kind of host under the same record. The live half is this host's own way to run
 * it, and reaches no record. Usage attribution, store conversion and launch
 * refusal all read that pairing through
 * {@link tagCarriedAgentArgv}, which is why a bridged diagnosis needs nothing
 * stated about it anywhere else.
 *
 * One selection answers all four questions a diagnosis asks of a provider: what
 * ACPX resolves, whether an archive has to reach the disk first, which build a
 * completed turn belongs to, and the preset a worker runs its turns under. A
 * compiled worker is never materialized, and a host without one keeps its
 * current sandboxed archive path.
 *
 * The last of those is why the live half ends in {@link ADAPTER_BRIDGE_DIAGNOSTIC}:
 * a worker takes its preset from the launch this factory wrote and from nothing
 * ambient. An inherited environment value or a session option therefore asks a
 * worker for nothing, and a launch written by a document, a setting or a record
 * never reaches one at all, because the seams that resolve and retain launches
 * refuse one naming this program's worker ({@link namesAdapterBridgeMode}). The
 * archive a noncompiled host runs keeps the environment contract it always had.
 */
export function sandboxedAdapterDependencies(
  adapters: EmbeddedAdapters,
  sandbox: readonly string[],
): Required<Pick<AcpxProviderDependencies, "agentRegistry" | "prepareAgent">> {
  function sandboxed(agentName: string): CarriedAgentLaunch {
    const argv = launchVector([...sandbox, "node", adapters.executablePath(agentName)]);
    const legacyCommand = agentCommandIdentity(argv);
    const carried = carriedLaunchFor(adapters, agentName);
    if (carried?.bridge === undefined) {
      return Object.freeze({ legacyCommand, argv, live: argv });
    }
    return Object.freeze({
      legacyCommand,
      argv,
      live: [...sandbox, ...carried.live, ADAPTER_BRIDGE_DIAGNOSTIC],
      bridge: carried.bridge,
    });
  }

  return {
    agentRegistry: {
      resolve: (agentName: string) => tagCarriedAgentArgv(sandboxed(agentName)),
      list: () => [...adapters.providers],
    },
    *prepareAgent(agentName: string): Operation<void> {
      if (sandboxed(agentName).bridge === undefined) {
        yield* adapters.materialize(agentName);
      }
    },
  };
}

/** Every embedded snapshot's identity, for provenance checks and diagnostics. */
export function embeddedAdapterIdentities(): readonly EmbeddedAdapterSnapshot[] {
  return EMBEDDED_ADAPTER_SNAPSHOTS;
}

export type { EmbeddedAdapterSnapshot };
