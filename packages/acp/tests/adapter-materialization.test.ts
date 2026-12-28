/**
 * Tier AM — putting an embedded adapter on disk
 * (packages/acp/src/adapter-snapshots.ts).
 *
 * The bytes are proven byte-level by Tier AD. What these ask is what happens
 * around them: that a snapshot is verified before anything executes from it,
 * that a half-written tree is never mistaken for a finished one, that two runs
 * racing converge on one directory, and that every failure refuses rather than
 * falling back to a published adapter that names no turn.
 *
 * The install is real, as a run performs it: both adapters, and the packages
 * Claude's imports, are unpacked from the bytes this build carries.
 */
import { packagedClaudeExchange } from "./fixtures/claude-packaged-exchange.mjs";
import { fileURLToPath } from "node:url";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { all, ensure, spawn, until } from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, FsApi, rm, writeTextFile } from "@effectionx/fs";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import {
  agentCommandIdentity,
  createAgentRegistry,
  resolveAgentCommand,
} from "../src/acpx-runtime.ts";
import type { EmbeddedAdapters, EmbeddedAdapterSnapshot } from "../src/adapter-snapshots.ts";
import {
  AdapterSnapshotError,
  carriedProgram,
  createEmbeddedAdapters,
  embeddedAdapterDependencies,
  embeddedAdapterIdentities,
  overlaidAdapterRegistry,
  unpackAdapter,
} from "../src/adapter-snapshots.ts";
import { readPackageArchive } from "../src/adapter-archive.ts";
import type { ArchivedFile } from "../src/adapter-archive.ts";
import { API } from "@executablemd/runtime";
import { appendFile, cp, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import { hostname } from "node:os";
import { spawnSync } from "node:child_process";
import { sleep, withResolvers } from "effection";

function* useRoot(): Operation<string> {
  const root = yield* until(mkdtemp(join(tmpdir(), "xmd-am-")));
  yield* ensure(() => rm(root, { recursive: true, force: true }));
  return root;
}

/** The package a materialized Codex adapter is installed as. */
const CODEX_PACKAGE = "@agentclientprotocol/codex-acp";

function snapshotOf(provider: string): EmbeddedAdapterSnapshot {
  const snapshot = embeddedAdapterIdentities().find((each) => each.provider === provider);
  if (snapshot === undefined) {
    throw new Error(`no embedded snapshot for ${provider}`);
  }
  return snapshot;
}

/** The digest one provider's snapshot materializes under. */
function digestOf(provider: string): string {
  return snapshotOf(provider).sha256;
}

/** Every file in a freshly materialized tree, as sorted POSIX paths. */
function freshTree(provider: string): string[] {
  return [
    ".xmd-adapter",
    // Beside dependencies only: what lets Deno find them (`TREE_MANIFEST`).
    ...(snapshotOf(provider).dependencies === undefined ? [] : ["package.json"]),
    ...carriedFiles(provider).map((file) => file.path),
  ].sort();
}

/** Every file a provider's snapshot carries, by its path in the materialized tree. */
function carriedFiles(provider: string): ArchivedFile[] {
  const snapshot = snapshotOf(provider);
  const filesOf = (base64: string, within: string): ArchivedFile[] =>
    readPackageArchive(Buffer.from(base64, "base64")).map((file) => ({
      ...file,
      path: `node_modules/${within}${file.path}`,
    }));
  return [
    ...filesOf(snapshot.base64, `${snapshot.package}/`),
    ...(snapshot.dependencies === undefined ? [] : filesOf(snapshot.dependencies.base64, "")),
  ];
}

/** A recovery ticket somebody else took, staged by hand. */
function* plantTicket(
  claims: string,
  ticket: number,
  owner: { pid: number | undefined; host: string },
): Operation<void> {
  const directory = join(claims, String(ticket));
  yield* ensureDir(directory);
  yield* writeTextFile(join(directory, "owner"), `${JSON.stringify(owner)}\n`);
}

/** Which ticket numbers are taken, lowest first. */
function* takenTickets(claims: string): Operation<number[]> {
  return (yield* until(readdir(claims)))
    .map((name) => Number.parseInt(name, 10))
    .filter((ticket) => Number.isInteger(ticket))
    .sort((left, right) => left - right);
}

/** Wait until `ticket` has been taken, so a barrier is read from the recovery ticket. */
function* untilTicketTaken(claims: string, ticket: number): Operation<void> {
  for (let attempt = 0; attempt < 600; attempt += 1) {
    if ((yield* takenTickets(claims)).includes(ticket)) {
      return;
    }
    yield* sleep(50);
  }
  throw new Error(`ticket ${ticket} was never taken under ${claims}`);
}

/**
 * A process that has certainly finished, for its certainly-dead pid.
 *
 * `--version` because this tier runs under Deno, Node and Bun and that is the
 * one argument vector all three accept. Inventing a pid instead could collide
 * with something live and make every case below lie.
 */
function endedProcess(): { status: number | null; pid: number } {
  const ended = spawnSync(process.execPath, ["--version"]);
  return { status: ended.status, pid: ended.pid };
}

/** Record every command run in this scope, answering each as if it had worked. */
function* recordCommands(): Operation<string[][]> {
  const commands: string[][] = [];
  yield* API.Process.around({
    // deno-lint-ignore require-yield
    *exec([options]) {
      commands.push([...options.command]);
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  });
  return commands;
}

/** Every file beneath `directory`, as sorted POSIX paths. */
function* filesBeneath(directory: string, prefix = ""): Operation<string[]> {
  const files: string[] = [];
  for (const entry of yield* until(readdir(directory, { withFileTypes: true }))) {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(yield* filesBeneath(join(directory, entry.name), `${path}/`)));
    } else {
      files.push(path);
    }
  }
  return files.sort();
}

/** The private staging trees a root still holds. */
function* stagingIn(root: string): Operation<string[]> {
  return (yield* until(readdir(root))).filter((name) => name.startsWith(".staging-"));
}

/** What a failed operation raised, as a value rather than a throw. */
function* refusal(body: () => Operation<unknown>): Operation<unknown> {
  try {
    yield* body();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("Tier AM — embedded adapter materialization", () => {
  it("keeps the command keys of existing ACPX sessions after a runtime upgrade", function* () {
    const registry = overlaidAdapterRegistry(createEmbeddedAdapters(yield* useRoot()));
    const defaultRegistry = createAgentRegistry();
    for (const [agent, retained] of [
      ["pi", ["npx", "pi-acp@^0.0.33"]],
      ["codex", ["npx", "-y", "@agentclientprotocol/codex-acp@^1.1.5"]],
      ["claude", ["npx", "-y", "@agentclientprotocol/claude-agent-acp@^0.95.0"]],
      ["kilocode", ["npx", "-y", "@kilocode/cli", "acp"]],
      ["mux", ["npx", "-y", "mux@^0.28.0", "acp"]],
      ["opencode", ["npx", "-y", "opencode-ai", "acp"]],
    ] as const) {
      expect(defaultRegistry.resolve(agent)).toEqual(retained);
      if (agent !== "codex" && agent !== "claude") {
        expect(registry.resolve(agent)).toEqual(retained);
      }
    }
  });
  it("AM Claude: installs one reviewed runtime and completes an accepted fake exchange", function* () {
    const recipe = JSON.parse(
      yield* until(readFile("packages/acp/vendor/adapters/claude/recipe.json", "utf8")),
    );
    const result = yield* packagedClaudeExchange(
      createEmbeddedAdapters,
      fileURLToPath(new URL("./fixtures/fake-claude-cli.cjs", import.meta.url)),
      recipe.runtime,
    );
    expect(result).toMatchObject({ accepted: true, answered: true, originalSdkAbsent: true });
  });

  for (const provider of ["codex", "claude"]) {
    it(`AM: a program that runs the ${provider} adapter itself prepares nothing for that launch`, function* () {
      const root = join(yield* useRoot(), "adapters");
      const adapters = createEmbeddedAdapters(root, { relaunch: ["/opt/xmd"] });
      const prepare = function* (from: EmbeddedAdapters): Operation<void> {
        yield* embeddedAdapterDependencies(from).prepareAgent!(provider);
      };

      yield* prepare(adapters);
      expect(yield* exists(root)).toBe(false);

      // A command that names the file still needs it, whoever wrote that command.
      const entry = adapters.executablePath(provider);
      yield* prepare({ ...adapters, command: () => `node "${entry}" --verbose` });
      expect(yield* exists(entry)).toBe(true);
      yield* rm(root, { recursive: true, force: true });
      yield* prepare(createEmbeddedAdapters(root));
      expect(yield* exists(entry)).toBe(true);
    });
  }

  it("AM1: the command is content-addressed and answers before anything is on disk", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);

    const command = adapters.command("codex");

    // Known from the bytes, not from the filesystem: a session key is derived
    // from this command before the adapter has been installed.
    expect(command).toContain(digestOf("codex"));
    expect(command.startsWith("node ")).toBe(true);
    expect(yield* until(readdir(root))).toEqual([]);
  });

  it("AM2: an agent this build carries no snapshot for is refused", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);

    const named = yield* refusal(function* () {
      return adapters.command("gemini");
    });
    const materialized = yield* refusal(() => adapters.materialize("gemini"));

    // Both halves refuse. Answering with a command for an agent this host has
    // no snapshot for would resolve to a path that never appears, and the
    // failure would surface as a spawn error long after the decision.
    expect(named).toBeInstanceOf(AdapterSnapshotError);
    expect(materialized).toBeInstanceOf(AdapterSnapshotError);
  });

  it("AM3: the overlay resolves the two embedded providers and delegates the rest", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    const baseline = createAgentRegistry();
    const registry = overlaidAdapterRegistry(adapters, baseline);
    const deps = embeddedAdapterDependencies(adapters);

    // Both plain POSIX and synthetic Windows roots resolve to fresh two-member
    // argv for ACPX while keeping the legacy quoted XMD coordinate distinct
    // from ACPX's rendered vector text.
    for (const candidate of [
      adapters,
      createEmbeddedAdapters("C:\\Users\\Alice Smith\\xmd adapters"),
    ]) {
      const overlaid =
        candidate === adapters ? registry : overlaidAdapterRegistry(candidate, baseline);
      for (const provider of ["codex", "claude"]) {
        const expectedArgv = ["node", candidate.executablePath(provider)];
        const resolved = overlaid.resolve(provider);
        expect(resolved).toEqual(expectedArgv);
        expect(overlaid.resolve(provider)).not.toBe(resolved);
        expect(resolveAgentCommand(overlaid, provider)).toBe(candidate.command(provider));
        expect(agentCommandIdentity(resolved)).not.toBe(candidate.command(provider));
        if (candidate === adapters) {
          expect(resolved).not.toEqual(baseline.resolve(provider));
          expect(deps.adapterBuild?.(provider, adapters.command(provider))).toEqual({
            version: expect.any(String),
            digest: `sha256:${digestOf(provider)}`,
          });
          expect(deps.adapterBuild?.(provider, agentCommandIdentity(expectedArgv))).toBe(undefined);
          expect(yield* deps.agentProcessEnv!(provider, "opaque --custom")).toBe(undefined);
        }
      }
    }

    // Spread and delegating decorators preserve carried pairing only while the
    // command and entry remain intact; overridden or replaced registries do not.
    const spreadDecorated = overlaidAdapterRegistry({ ...adapters, *materialize() {} }, baseline);
    expect(spreadDecorated.resolve("codex")).toEqual(["node", adapters.executablePath("codex")]);
    expect(resolveAgentCommand(spreadDecorated, "codex")).toBe(adapters.command("codex"));

    const overriddenCommand = overlaidAdapterRegistry(
      { ...adapters, command: () => "custom-codex" },
      baseline,
    );
    expect(overriddenCommand.resolve("codex")).toBe("custom-codex");
    expect(resolveAgentCommand(overriddenCommand, "codex")).toBe("custom-codex");

    const delegating = {
      resolve: (name: string) => registry.resolve(name),
      list: () => registry.list(),
    };
    for (const provider of ["codex", "claude"]) {
      expect(delegating.resolve(provider)).toEqual(["node", adapters.executablePath(provider)]);
      expect(resolveAgentCommand(delegating, provider)).toBe(adapters.command(provider));
    }

    const replaced = createAgentRegistry({
      overrides: {
        codex: ["node", adapters.executablePath("codex")],
        customString: "custom-agent --acp",
        customArray: ["custom-agent", "--acp"],
      },
    });
    expect(resolveAgentCommand(replaced, "codex")).toBe(
      agentCommandIdentity(["node", adapters.executablePath("codex")]),
    );
    const delegated = overlaidAdapterRegistry(adapters, replaced);
    expect(delegated.resolve("customString")).toBe("custom-agent --acp");
    expect(delegated.resolve("customArray")).toEqual(["custom-agent", "--acp"]);

    // A host that relaunches itself changes how an adapter starts and nothing else: not
    // the coordinate, the entry, or an override that replaced the command.
    const relaunching = createEmbeddedAdapters(root, { relaunch: ["/opt/my tools/xmd"] });
    const relaunched = overlaidAdapterRegistry(relaunching, baseline);
    for (const provider of ["codex", "claude"]) {
      const launch = ["__xmd-carried-adapter", provider, digestOf(provider)];
      expect(relaunched.resolve(provider)).toEqual(["/opt/my tools/xmd", ...launch]);
      expect(carriedProgram(launch)).toBe(provider);
      expect(relaunching.command(provider)).toBe(adapters.command(provider));
      expect(resolveAgentCommand(relaunched, provider)).toBe(adapters.command(provider));
    }
    expect(
      overlaidAdapterRegistry({ ...relaunching, command: () => "custom-codex" }, baseline).resolve(
        "codex",
      ),
    ).toBe("custom-codex");

    // Everything else is ACPX's, byte for byte. Carrying a Codex adapter is not
    // a reason for a run to stop being able to use Gemini, and a registry that
    // refused one would be making a far larger claim than this work needs.
    expect(registry.resolve("gemini")).toEqual(baseline.resolve("gemini"));
    // Names, not a new namespace: every built-in is still listed, and the
    // embedded two are among them rather than instead of them.
    const listed = registry.list();
    for (const name of baseline.list()) {
      expect(listed).toContain(name);
    }
    expect(listed).toContain("codex");
    expect(listed).toContain("claude");
    expect(listed.length).toBe(new Set(listed).size);
    // Resolving never materializes early.
    expect(yield* until(readdir(root))).toEqual([]);
  });

  it("AM3b: a broken embedded snapshot refuses rather than falling back", function* () {
    const root = yield* useRoot();
    const baseline = createAgentRegistry();
    // Carries the two names, and cannot produce either. Exactly the state a
    // corrupt or unverifiable snapshot leaves: the override still owns the
    // agent, so the only honest answer is a refusal.
    const broken: EmbeddedAdapters = {
      providers: ["codex", "claude"],
      identity: (provider) => `xmd-embedded-adapter:${provider}:broken@0.0.0`,
      executablePath: () => {
        throw new AdapterSnapshotError("this snapshot cannot be verified");
      },
      command: () => {
        throw new AdapterSnapshotError("this snapshot cannot be verified");
      },
      // deno-lint-ignore require-yield
      *materialize(): Operation<void> {
        throw new AdapterSnapshotError("this snapshot cannot be verified");
      },
    };
    const registry = overlaidAdapterRegistry(broken, baseline);

    // Refused, and not silently answered with the published adapter — which
    // would complete every Prompt, retain nothing, and say nothing about why.
    const refused = yield* refusal(function* () {
      return registry.resolve("codex");
    });
    expect(refused).toBeInstanceOf(AdapterSnapshotError);
    // And the refusal is local to the override: a non-embedded agent still
    // resolves, so one broken snapshot does not take the registry with it.
    expect(registry.resolve("gemini")).toEqual(baseline.resolve("gemini"));
  });

  it("AM4: an abandoned tree is replaced rather than adopted or wedged", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    const directory = join(root, digestOf("codex"));
    // Exactly what an attempt killed part-way through leaves: the right path,
    // holding a plausible-looking tree and nothing that proves what it is.
    yield* ensureDir(join(directory, "node_modules"));
    yield* writeTextFile(join(directory, "node_modules", "stale.txt"), "half a install\n");

    yield* adapters.materialize("codex");

    // Not adopted — nothing executes from a tree that never proved itself. Not
    // wedged either: a rename cannot replace a non-empty directory, so leaving
    // it would have made one crashed run poison this adapter permanently.
    expect(yield* exists(join(directory, ".xmd-adapter"))).toBe(true);
    expect(yield* exists(join(directory, "node_modules", "stale.txt"))).toBe(false);
    expect(yield* exists(adapters.executablePath("codex"))).toBe(true);
  });

  it("AM5: a marker naming another snapshot is damage, not a cache hit", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    const directory = join(root, digestOf("codex"));
    yield* ensureDir(directory);
    yield* writeTextFile(
      join(directory, ".xmd-adapter"),
      `${JSON.stringify({ snapshot: "0".repeat(64), content: "0".repeat(64) })}\n`,
    );

    const refused = yield* refusal(() => adapters.materialize("codex"));

    expect(refused).toBeInstanceOf(AdapterSnapshotError);
    expect((refused as Error).message).toContain("rather than");
  });

  it("AM6: a real install materializes, verifies, and is idempotent", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);

    yield* adapters.materialize("codex");

    const entry = adapters.executablePath("codex");
    expect(yield* exists(entry)).toBe(true);
    expect(yield* exists(join(root, digestOf("codex"), ".xmd-adapter"))).toBe(true);

    // Asking again does nothing and still succeeds; a run reaches this on every
    // session creation.
    yield* adapters.materialize("codex");
    expect(yield* exists(entry)).toBe(true);
    // No staging left behind on the happy path.
    const entries = yield* until(readdir(root));
    expect(entries.filter((name) => name.startsWith(".staging-"))).toEqual([]);
  });

  it("AM8: a recovery re-checks under its lock and never deletes what appeared", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));

    // A valid published tree, built elsewhere, ready to drop in.
    const donorRoot = yield* useRoot();
    const donor = createEmbeddedAdapters(donorRoot);
    yield* donor.materialize("codex");
    const donorTree = join(donorRoot, digestOf("codex"));

    // The exact ordering the lock exists for: the recovering attempt has
    // already decided the target is abandoned, and a valid tree appears in the
    // window before it acts on that decision.
    let appeared = false;
    const recovering = createEmbeddedAdapters(root, {
      *beforeRecoveryCleanup(): Operation<void> {
        yield* rm(target, { recursive: true, force: true });
        yield* until(cp(donorTree, target, { recursive: true }));
        appeared = true;
      },
    });

    // Abandoned work at the target, so the attempt takes the recovery path.
    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(join(target, "node_modules", "stale.txt"), "half an install\n");

    const entry = recovering.executablePath("codex");
    yield* recovering.materialize("codex");

    expect(appeared).toBe(true);
    // Re-checked under the lock, so the stale decision was not acted on: what
    // appeared is still there, byte for byte, and is what the adapter resolves
    // to. Removing it would have pulled the files out from under an adapter
    // another run had already resolved and might be running.
    expect(yield* exists(entry)).toBe(true);
    expect(yield* until(readFile(entry))).toEqual(
      yield* until(readFile(join(donorTree, "node_modules", CODEX_PACKAGE, "dist", "index.js"))),
    );
  });

  it("AM8b: a second attempt neither deletes nor publishes while a recovery holds the lock", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const stale = join(target, "node_modules", "stale.txt");

    const entered = withResolvers<void>();
    const release = withResolvers<void>();
    const recovering = createEmbeddedAdapters(root, {
      *beforeRecoveryCleanup(): Operation<void> {
        entered.resolve();
        yield* release.operation;
      },
    });
    const other = createEmbeddedAdapters(root);

    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(stale, "half an install\n");

    const first = yield* spawn(() => recovering.materialize("codex"));
    yield* entered.operation;
    const second = yield* spawn(() => other.materialize("codex"));
    // Long enough for the second attempt to have tried and been turned away.
    yield* sleep(250);

    // It is waiting, not racing: it has removed nothing and published nothing
    // while somebody else holds the recovery.
    expect(yield* exists(stale)).toBe(true);
    expect(yield* exists(join(target, ".xmd-adapter"))).toBe(false);

    release.resolve();
    yield* all([first, second]);

    // Both converge on the one tree the holder published.
    expect(yield* exists(join(target, ".xmd-adapter"))).toBe(true);
    expect(yield* exists(stale)).toBe(false);
    expect(yield* exists(other.executablePath("codex"))).toBe(true);
  });

  it("AM12: a recovery ticket left by a dead process is finished, not waited on", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const claims = `${target}.claims`;
    const adapters = createEmbeddedAdapters(root);

    // An invalid target, so recovery is required at all.
    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(join(target, "node_modules", "stale.txt"), "half an install\n");

    // A ticket whose owner is genuinely gone: a real process, run to
    // completion, whose pid is therefore dead. Inventing a number could collide
    // with a live process and make this test lie.
    const finished = endedProcess();
    expect(finished.status).toBe(0);
    yield* plantTicket(claims, 0, { pid: finished.pid, host: hostname() });

    yield* adapters.materialize("codex");

    // Finished and published, rather than waiting out an owner that is never
    // coming back. Without this, one process killed mid-recovery would wedge
    // the adapter permanently — the exact abandoned-state failure the recovery
    // path exists to remove.
    expect(yield* exists(adapters.executablePath("codex"))).toBe(true);
    expect(yield* exists(join(target, ".xmd-adapter"))).toBe(true);
    expect(yield* exists(join(target, "node_modules", "stale.txt"))).toBe(false);
    // Marked finished rather than removed. The number stays taken, which is
    // what stops it being handed to somebody arriving later.
    expect(yield* exists(join(claims, "0", "done"))).toBe(true);
  });

  it("AM13: a ticket held by a live process on this host is never finished", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const claims = `${target}.claims`;
    const adapters = createEmbeddedAdapters(root);

    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(join(target, "node_modules", "stale.txt"), "half an install\n");

    // This very process: alive by construction.
    yield* plantTicket(claims, 0, { pid: process.pid, host: hostname() });

    const attempt = yield* spawn(() => adapters.materialize("codex"));
    yield* sleep(300);

    // It waits. The ticket is outstanding and nothing has been removed or
    // published, because the owner is alive and may be mid-recovery.
    expect(yield* exists(join(claims, "0", "done"))).toBe(false);
    expect(yield* exists(join(target, "node_modules", "stale.txt"))).toBe(true);
    expect(yield* exists(join(target, ".xmd-adapter"))).toBe(false);
    yield* attempt.halt();
  });

  it("AM14: a ticket owned by another host is never finished", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const claims = `${target}.claims`;
    const adapters = createEmbeddedAdapters(root);

    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(join(target, "node_modules", "stale.txt"), "half an install\n");

    // A dead pid, but on a machine this host cannot ask about. Liveness is only
    // knowable locally, so this must be left alone rather than assumed gone.
    const finished = endedProcess();
    yield* plantTicket(claims, 0, { pid: finished.pid, host: `not-${hostname()}` });

    const attempt = yield* spawn(() => adapters.materialize("codex"));
    yield* sleep(300);

    expect(yield* exists(join(claims, "0", "done"))).toBe(false);
    expect(yield* exists(join(target, ".xmd-adapter"))).toBe(false);
    yield* attempt.halt();
  });

  it("AM15: a ticket whose record says nothing is not read as free, and nothing is touched", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const stale = join(target, "node_modules", "stale.txt");
    const claims = `${target}.claims`;

    let cleanups = 0;
    const adapters = createEmbeddedAdapters(root, {
      // deno-lint-ignore require-yield
      *beforeRecoveryCleanup(): Operation<void> {
        cleanups += 1;
      },
    });

    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(stale, "half an install\n");
    // A ticket taken, holding a record that says nothing — what a truncated or
    // half-flushed write would leave behind. The protocol itself cannot produce
    // it, because a ticket is complete before it is visible, which is exactly
    // why finding one has to stop rather than be explained away as free.
    yield* ensureDir(join(claims, "0"));
    yield* writeTextFile(join(claims, "0", "owner"), "");

    const refused = yield* refusal(() => adapters.materialize("codex"));

    // Refused, and named, rather than waited out or stepped over. This host
    // cannot tell whether somebody is still using it, and guessing either way
    // is worse than saying so.
    expect(refused).toBeInstanceOf(AdapterSnapshotError);
    expect((refused as Error).message).toContain("cannot be read");
    // Nothing was entered and nothing was moved.
    expect(cleanups).toBe(0);
    expect(yield* exists(stale)).toBe(true);
    expect(yield* exists(join(claims, "0", "done"))).toBe(false);
    expect(yield* exists(join(target, ".xmd-adapter"))).toBe(false);
  });

  it("AM16: a ticket holding a foreign record is left alone for the same reason", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const claims = `${target}.claims`;

    let cleanups = 0;
    const adapters = createEmbeddedAdapters(root, {
      // deno-lint-ignore require-yield
      *beforeRecoveryCleanup(): Operation<void> {
        cleanups += 1;
      },
    });

    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(join(target, "node_modules", "stale.txt"), "half an install\n");
    // Readable, but not a record this build wrote — so its owner is unknown,
    // which is not the same as absent.
    yield* ensureDir(join(claims, "0"));
    yield* writeTextFile(join(claims, "0", "owner"), `${JSON.stringify({ something: "else" })}\n`);

    const refused = yield* refusal(() => adapters.materialize("codex"));

    expect(refused).toBeInstanceOf(AdapterSnapshotError);
    expect(cleanups).toBe(0);
    expect(yield* exists(join(claims, "0", "done"))).toBe(false);
    expect(yield* exists(join(target, ".xmd-adapter"))).toBe(false);
  });

  it("AM17: waiting out a live ticket never reaches cleanup or mutates the target", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const stale = join(target, "node_modules", "stale.txt");
    const claims = `${target}.claims`;

    let cleanups = 0;
    const adapters = createEmbeddedAdapters(root, {
      // deno-lint-ignore require-yield
      *beforeRecoveryCleanup(): Operation<void> {
        cleanups += 1;
      },
    });

    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(stale, "half an install\n");
    // This process: alive for the whole test, so the ticket is never finishable
    // and the attempt can only wait.
    yield* plantTicket(claims, 0, { pid: process.pid, host: hostname() });

    const attempt = yield* spawn(() => adapters.materialize("codex"));
    yield* sleep(400);

    // Never enters the critical section without the claim: the cleanup
    // observer is the first thing inside it, and it has not been reached.
    expect(cleanups).toBe(0);
    expect(yield* exists(stale)).toBe(true);
    expect(yield* exists(join(target, ".xmd-adapter"))).toBe(false);
    yield* attempt.halt();
  });

  it("AM18: an attempt arriving after a holder is elected cannot precede it", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const claims = `${target}.claims`;

    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(join(target, "node_modules", "stale.txt"), "half an install\n");

    let cleanups = 0;
    const elected = withResolvers<void>();
    const release = withResolvers<void>();
    const holder = createEmbeddedAdapters(root, {
      *beforeRecoveryCleanup(): Operation<void> {
        cleanups += 1;
        elected.resolve();
        yield* release.operation;
      },
    });
    const later = createEmbeddedAdapters(root, {
      // deno-lint-ignore require-yield
      *beforeRecoveryCleanup(): Operation<void> {
        cleanups += 1;
      },
    });

    const first = yield* spawn(() => holder.materialize("codex"));
    yield* elected.operation;
    // The holder is inside the critical section, and its ticket is the only one
    // outstanding.
    expect(yield* takenTickets(claims)).toEqual([0]);

    // The second attempt arrives strictly afterwards, and the question this
    // case exists for is whether it can end up ahead. Waited for by its ticket
    // rather than by a clock: it stages a whole install before it reaches the
    // claim at all, so a fixed pause would be measuring the install.
    const second = yield* spawn(() => later.materialize("codex"));
    yield* untilTicketTaken(claims, 1);
    yield* sleep(200);

    // It cannot, and not by luck. Numbers are handed out in ascending order and
    // never handed out twice, so an arrival can only ever sit behind an elected
    // holder. Ordering by name could not promise that: two claims made in the
    // same millisecond were separated only by a random suffix, and a clock
    // adjustment could give a later arrival an earlier name — either of which
    // put a second attempt in front of a holder already in the cleanup.
    expect(yield* takenTickets(claims)).toEqual([0, 1]);
    expect(cleanups).toBe(1);
    expect(yield* exists(join(target, "node_modules", "stale.txt"))).toBe(true);
    expect(yield* exists(join(target, ".xmd-adapter"))).toBe(false);

    release.resolve();
    yield* all([first, second]);

    // Only ever one cleanup: the arrival waited out the barrier and then read
    // what the holder published rather than recovering over it.
    expect(cleanups).toBe(1);
    expect(yield* exists(later.executablePath("codex"))).toBe(true);
    expect(yield* exists(join(target, "node_modules", "stale.txt"))).toBe(false);
    // Both numbers stay taken after their holders are finished with them. That
    // is the whole barrier: 0 can never be issued again, so nothing that comes
    // later can acquire a number below one already elected.
    expect(yield* exists(join(claims, "0", "done"))).toBe(true);
    expect(yield* exists(join(claims, "1", "done"))).toBe(true);
  });

  it("AM19: two attempts racing one abandoned ticket leave exactly one holder", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const claims = `${target}.claims`;

    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(join(target, "node_modules", "stale.txt"), "half an install\n");

    const dead = endedProcess();
    yield* plantTicket(claims, 0, { pid: dead.pid, host: hostname() });

    // Both find the same abandoned ticket and both finish it. Only one of them
    // can then be the lowest outstanding number, so only one enters the
    // cleanup — which a claim keyed on a reusable name could not guarantee,
    // because both could take it in turn and each believe it held it.
    let cleanups = 0;
    const observers = {
      *beforeRecoveryCleanup(): Operation<void> {
        cleanups += 1;
        yield* sleep(50);
      },
    };
    const first = createEmbeddedAdapters(root, observers);
    const second = createEmbeddedAdapters(root, observers);

    const a = yield* spawn(() => first.materialize("codex"));
    const b = yield* spawn(() => second.materialize("codex"));
    yield* all([a, b]);

    expect(cleanups).toBe(1);
    expect(yield* exists(first.executablePath("codex"))).toBe(true);
    expect(yield* exists(join(target, "node_modules", "stale.txt"))).toBe(false);
  });

  it("AM20: an attempt elected behind a finished holder answers from its publication", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const claims = `${target}.claims`;

    // A valid published tree, built elsewhere, ready to drop in.
    const donorRoot = yield* useRoot();
    const donor = createEmbeddedAdapters(donorRoot);
    yield* donor.materialize("codex");
    const donorTree = join(donorRoot, digestOf("codex"));

    // Abandoned work at the target, so the attempt takes the recovery path.
    yield* ensureDir(join(target, "node_modules"));
    yield* writeTextFile(join(target, "node_modules", "stale.txt"), "half an install\n");

    // A live ticket ahead, so the attempt has to wait at least one pass.
    yield* plantTicket(claims, 0, { pid: process.pid, host: hostname() });

    // The window AM19 can only reach by scheduling luck, produced exactly: the
    // holder ahead publishes and finishes its ticket after this attempt last
    // read the target and before its next election pass. The next election
    // elects this attempt — and being elected must mean reading what the
    // finished holder published, never a second recovery over it.
    let cleanups = 0;
    let elections = 0;
    const adapters = createEmbeddedAdapters(root, {
      *beforeRecoveryCleanup(): Operation<void> {
        cleanups += 1;
      },
      *beforeRecoveryElection(): Operation<void> {
        elections += 1;
        if (elections === 2) {
          yield* rm(target, { recursive: true, force: true });
          yield* until(cp(donorTree, target, { recursive: true }));
          yield* until(writeFile(join(claims, "0", "done"), ""));
        }
      },
    });

    const entry = adapters.executablePath("codex");
    yield* adapters.materialize("codex");

    expect(elections).toBeGreaterThanOrEqual(2);
    expect(cleanups).toBe(0);
    expect(yield* exists(entry)).toBe(true);
    expect(yield* until(readFile(entry))).toEqual(
      yield* until(readFile(join(donorTree, "node_modules", CODEX_PACKAGE, "dist", "index.js"))),
    );
  });

  it("AM21: a recovery adopts a verified publication that wins after removal", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const winner = createEmbeddedAdapters(root);
    const recovering = createEmbeddedAdapters(root);
    yield* ensureDir(target);
    yield* writeTextFile(join(target, "stale.txt"), "abandoned\n");

    let removals = 0;
    let winningBytes: Uint8Array | undefined;
    yield* FsApi.around({
      *rm([path, options], next) {
        yield* next(path, options);
        if (path === target) {
          removals += 1;
          expect(yield* exists(target)).toBe(false);
          yield* winner.materialize("codex");
          winningBytes = yield* until(readFile(winner.executablePath("codex")));
          yield* writeTextFile(join(target, "winner"), "published by the other attempt\n");
        }
      },
    });

    yield* recovering.materialize("codex");

    expect(removals).toBe(1);
    expect(yield* until(readFile(recovering.executablePath("codex")))).toEqual(winningBytes);
    expect(yield* exists(join(target, "winner"))).toBe(true);
    expect(yield* exists(join(target, "stale.txt"))).toBe(false);
    expect((yield* until(readdir(root))).sort()).toEqual([
      digestOf("codex"),
      `${digestOf("codex")}.claims`,
    ]);
    expect((yield* until(readdir(root))).filter((name) => name.startsWith(".staging-"))).toEqual(
      [],
    );
    expect(yield* exists(join(`${target}.claims`, "0", "done"))).toBe(true);
    yield* winner.materialize("codex");
    expect(removals).toBe(1);
  });

  it("AM22: a recovery refuses an invalid publication that appears after removal", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const adapters = createEmbeddedAdapters(root);
    yield* ensureDir(target);
    yield* writeTextFile(join(target, "stale.txt"), "abandoned\n");

    let removals = 0;
    yield* FsApi.around({
      *rm([path, options], next) {
        yield* next(path, options);
        if (path === target) {
          removals += 1;
          yield* ensureDir(join(target, "node_modules", CODEX_PACKAGE, "dist"));
          yield* writeTextFile(adapters.executablePath("codex"), "not the recorded bytes\n");
          yield* writeTextFile(
            join(target, ".xmd-adapter"),
            JSON.stringify({ snapshot: digestOf("codex"), content: "0".repeat(64) }),
          );
        }
      },
    });

    const refused = yield* refusal(() => adapters.materialize("codex"));

    expect(refused).toBeInstanceOf(Error);
    expect(["EEXIST", "ENOTEMPTY"]).toContain(Reflect.get(Object(refused), "code"));
    expect(removals).toBe(1);
    expect(yield* until(readFile(adapters.executablePath("codex"), "utf8"))).toBe(
      "not the recorded bytes\n",
    );
    expect((yield* until(readdir(root))).filter((name) => name.startsWith(".staging-"))).toEqual(
      [],
    );
    expect(yield* exists(join(`${target}.claims`, "0", "done"))).toBe(true);
  });

  it("AM23: a recovery preserves an unrelated rename failure beside a valid winner", function* () {
    const root = yield* useRoot();
    const target = join(root, digestOf("codex"));
    const winner = createEmbeddedAdapters(root);
    const recovering = createEmbeddedAdapters(root);
    yield* ensureDir(target);
    yield* writeTextFile(join(target, "stale.txt"), "abandoned\n");

    yield* FsApi.around({
      *rm([path, options], next) {
        yield* next(path, options);
        if (path === target) {
          const staging = (yield* until(readdir(root))).filter((name) =>
            name.startsWith(".staging-"),
          );
          expect(staging).toHaveLength(1);
          yield* rm(join(root, staging[0]), { recursive: true, force: true });
          yield* winner.materialize("codex");
        }
      },
    });

    const refused = yield* refusal(() => recovering.materialize("codex"));

    expect(refused).toBeInstanceOf(Error);
    expect(Reflect.get(Object(refused), "code")).toBe("ENOENT");
    expect(yield* exists(winner.executablePath("codex"))).toBe(true);
    expect((yield* until(readdir(root))).filter((name) => name.startsWith(".staging-"))).toEqual(
      [],
    );
    expect(yield* exists(join(`${target}.claims`, "0", "done"))).toBe(true);
    yield* winner.materialize("codex");
  });

  it("AM9: edited adapter bytes are refused rather than executed", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    yield* adapters.materialize("codex");
    const entry = adapters.executablePath("codex");
    const original = yield* until(readFile(entry));

    // The marker is untouched, so nothing about the directory *looks* wrong.
    // Only the bytes changed — which is the whole point: a cache hit that
    // checked a marker alone would run this.
    yield* until(writeFile(entry, `${original.toString("utf8")}\n// tampered\n`));

    yield* adapters.materialize("codex");

    // Rematerialized before use, back to exactly the recorded content.
    expect(yield* until(readFile(entry))).toEqual(original);
  });

  it("AM10: identity is stable across hosts; only the launch path is local", function* () {
    const plain = yield* useRoot();
    // A root with a space in it, which is ordinary on a developer's machine and
    // would split an unquoted command line.
    const spaced = join(yield* useRoot(), "Application Support", "xmd runs");
    yield* ensureDir(spaced);

    const here = createEmbeddedAdapters(plain);
    const there = createEmbeddedAdapters(spaced);

    // What a run retains and an artifact carries: identical, because it names
    // the snapshot rather than the machine.
    expect(there.identity("codex")).toBe(here.identity("codex"));
    expect(there.identity("claude")).toBe(here.identity("claude"));
    expect(here.identity("codex")).toContain(digestOf("codex"));
    expect(here.identity("codex")).not.toContain(plain);

    // What each host launches: its own, with structured argv preserving spaces
    // without literal quotes and legacy command() keeping the quoted coordinate.
    expect(there.executablePath("codex")).not.toBe(here.executablePath("codex"));
    expect(there.command("codex")).toContain('"');
    expect(there.command("codex")).toContain(spaced);
    const spacedRegistry = overlaidAdapterRegistry(there);
    for (const provider of ["codex", "claude"]) {
      expect(spacedRegistry.resolve(provider)).toEqual(["node", there.executablePath(provider)]);
      expect(resolveAgentCommand(spacedRegistry, provider)).toBe(there.command(provider));
    }
  });

  it("AM11: an adapter materializes and launches from a root containing a space", function* () {
    const root = join(yield* useRoot(), "Application Support", "xmd runs");
    yield* ensureDir(root);
    const adapters = createEmbeddedAdapters(root);

    yield* adapters.materialize("codex");

    // The path survives materialization, and the command ACPX would split
    // reduces to that exact single argument.
    expect(yield* exists(adapters.executablePath("codex"))).toBe(true);
    const command = adapters.command("codex");
    expect(command.startsWith('node "')).toBe(true);
    expect(command.slice('node "'.length, -1)).toBe(adapters.executablePath("codex"));
  });

  it("AM7: two concurrent materializations converge on one directory", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);

    const first = yield* spawn(() => adapters.materialize("codex"));
    const second = yield* spawn(() => adapters.materialize("codex"));
    yield* all([first, second]);

    // One published directory, and no staging orphaned by the loser of the
    // rename. Whichever attempt lost still verified what it found before
    // returning.
    const entries = yield* until(readdir(root));
    expect(entries).toEqual([digestOf("codex")]);
    expect(yield* exists(adapters.executablePath("codex"))).toBe(true);
  });

  for (const provider of ["codex", "claude"]) {
    it(`AM24: ${provider} is installed from its carried bytes, running no command`, function* () {
      const root = yield* useRoot();
      const adapters = createEmbeddedAdapters(root);
      const commands = yield* recordCommands();

      yield* adapters.materialize(provider);

      expect(commands).toEqual([]);
      // Exactly the archives, and what this build writes about them. Anything else
      // on disk would have come from somewhere other than the verified bytes.
      const directory = join(root, digestOf(provider));
      expect(yield* filesBeneath(directory)).toEqual(freshTree(provider));
      for (const file of carriedFiles(provider)) {
        const installed = yield* until(readFile(join(directory, file.path)));
        expect({ path: file.path, same: installed.equals(file.bytes) }).toEqual({
          path: file.path,
          same: true,
        });
      }
    });
  }

  it("AM25: a tree npm installed for the same snapshot is reused as it is", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    yield* adapters.materialize("codex");
    // What npm leaves beside the adapter package, which the marker never covered.
    const directory = join(root, digestOf("codex"));
    const beside = [
      join(directory, "package.json"),
      join(directory, "node_modules", "zod", "package.json"),
    ];
    for (const path of beside) {
      yield* ensureDir(dirname(path));
      yield* writeTextFile(path, "{}\n");
    }
    const before = yield* until(stat(adapters.executablePath("codex")));

    yield* adapters.materialize("codex");

    const after = yield* until(stat(adapters.executablePath("codex")));
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
    for (const path of beside) {
      expect(yield* exists(path)).toBe(true);
    }
  });

  it("AM26: a Claude tree npm installed with the carried packages is reused as it is", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    yield* adapters.materialize("claude");
    // What npm writes that the carried archives leave out, none of it loadable.
    const modules = join(root, digestOf("claude"), "node_modules");
    const beside = [
      join(modules, ".package-lock.json"),
      join(modules, "zod", "index.d.cts"),
      join(modules, "zod", "src", "index.ts"),
      join(modules, "@agentclientprotocol", "sdk", "dist", "acp.js.map"),
    ];
    for (const path of beside) {
      yield* ensureDir(dirname(path));
      yield* writeTextFile(path, "{}\n");
    }
    const before = yield* until(stat(adapters.executablePath("claude")));

    yield* adapters.materialize("claude");

    const after = yield* until(stat(adapters.executablePath("claude")));
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
    for (const path of beside) {
      expect(yield* exists(path)).toBe(true);
    }
  });

  for (const [name, damage] of [
    [
      "an edited file",
      function* (modules: string) {
        const path = join(modules, "zod", "v4", "core", "parse.js");
        yield* until(appendFile(path, "\n// edited\n"));
      },
    ],
    [
      "a missing file",
      (modules: string) => rm(join(modules, "@agentclientprotocol", "sdk", "dist", "acp.js")),
    ],
    ["a missing package", (modules: string) => rm(join(modules, "zod"), { recursive: true })],
    [
      "another version",
      function* (modules: string) {
        const path = join(modules, "zod", "package.json");
        const manifest = yield* until(readFile(path, "utf8"));
        yield* writeTextFile(path, manifest.replace('"4.4.3"', '"4.6.7"'));
      },
    ],
    [
      "a package nested where it is found first",
      function* (modules: string) {
        const nested = join(modules, "@agentclientprotocol", "sdk", "node_modules", "zod");
        yield* ensureDir(nested);
        yield* writeTextFile(join(nested, "index.js"), "export {};\n");
      },
    ],
  ] as const) {
    it(`AM29: ${name} in Claude's dependencies is repaired at the same identity`, function* () {
      const root = yield* useRoot();
      const adapters = createEmbeddedAdapters(root);
      const identity = adapters.identity("claude");
      const directory = join(root, digestOf("claude"));
      const marker = join(directory, ".xmd-adapter");
      yield* adapters.materialize("claude");
      const intact = yield* filesBeneath(directory);
      const recorded = yield* until(readFile(marker, "utf8"));

      // The marker and the adapter are untouched, so only the packages beside it
      // can say anything is wrong.
      yield* damage(join(directory, "node_modules"));
      yield* adapters.materialize("claude");

      expect(yield* filesBeneath(directory)).toEqual(intact);
      for (const file of carriedFiles("claude")) {
        const installed = yield* until(readFile(join(directory, file.path)));
        expect({ path: file.path, same: installed.equals(file.bytes) }).toEqual({
          path: file.path,
          same: true,
        });
      }
      expect(yield* until(readFile(marker, "utf8"))).toBe(recorded);
      expect(adapters.identity("claude")).toBe(identity);
      expect(yield* stagingIn(root)).toEqual([]);
    });
  }

  it("AM30: attempts waiting on a repair of a marked tree read past its removal", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    yield* adapters.materialize("claude");
    const directory = join(root, digestOf("claude"));
    const damaged = join(directory, "node_modules", "zod", "index.js");

    // Every waiting attempt verifies the tree that the elected one is removing.
    // Which file is gone when it looks is a matter of timing, hence the rounds.
    for (let round = 0; round < 3; round += 1) {
      yield* writeTextFile(damaged, "throw new Error('damaged');\n");
      yield* all(Array.from({ length: 4 }, () => adapters.materialize("claude")));

      expect(yield* until(readFile(damaged, "utf8"))).not.toContain("damaged");
    }
    expect(yield* filesBeneath(directory)).toEqual(freshTree("claude"));
    expect(yield* stagingIn(root)).toEqual([]);
  });

  it("AM27: a Codex install that cannot write refuses and publishes nothing", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    // The root leads nowhere once it has been prepared, so nothing can be staged
    // beneath it. Unlike a permission, no user is exempt from that.
    const nowhere = join(yield* useRoot(), "absent");
    yield* FsApi.around({
      *ensureDir([path], next) {
        yield* next(path);
        if (String(path) === root) {
          yield* rm(root, { recursive: true });
          yield* until(symlink(nowhere, root));
        }
      },
    });

    const refused = yield* refusal(() => adapters.materialize("codex"));

    expect(refused).toBeInstanceOf(AdapterSnapshotError);
    expect(String(refused)).toContain("installing the embedded codex adapter failed");
    expect(yield* exists(nowhere)).toBe(false);
  });

  for (const provider of ["codex", "claude"]) {
    it(`AM28: a ${provider} install halted part-way leaves nothing behind`, function* () {
      const parent = yield* useRoot();
      // Halted at every stage of an install, because what this guards is a write
      // still outstanding when the staging tree is removed: one that lands
      // afterwards puts the tree back. Each round has a root of its own, since a
      // round that published would leave the rest nothing to install.
      const roots = Array.from({ length: 120 }, (_, round) => join(parent, String(round)));
      for (const [round, root] of roots.entries()) {
        yield* ensureDir(root);
        const attempt = yield* spawn(() => createEmbeddedAdapters(root).materialize(provider));
        for (let turn = 0; turn < 4 + (round % 40); turn += 1) {
          yield* until(setImmediate());
        }
        yield* attempt.halt();
      }
      yield* sleep(50);
      for (const root of roots) {
        expect(yield* stagingIn(root)).toEqual([]);
      }
    });
  }
});

/** One tar member, as the ustar header and padded content `npm pack` writes. */
function member(
  name: string,
  content = "",
  options: { type?: string; size?: string; prefix?: string; format?: string } = {},
): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write("000755 \0", 100);
  header.write(options.size ?? `${content.length.toString(8).padStart(10, "0")} \0`, 124);
  header.write("        ", 148);
  header.write(options.type ?? "0", 156);
  header.write(options.format ?? "ustar\u000000", 257);
  header.write(options.prefix ?? "", 345);
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.write(`${sum.toString(8).padStart(6, "0")} \0`, 148);
  const body = Buffer.alloc(Math.ceil(content.length / 512) * 512);
  body.write(content);
  return Buffer.concat([header, body]);
}

/** The same member with one byte changed after its checksum was taken. */
function altered(source: Buffer, at: number): Buffer {
  const copy = Buffer.from(source);
  copy[at] = copy[at]! ^ 1;
  return copy;
}

const END = Buffer.alloc(1024);

/** Unpack `tar` as this build unpacks the Codex archive, into `directory`. */
function unpackCodex(directory: string, tar: Buffer): Operation<void> {
  return unpackAdapter(directory, snapshotOf("codex"), gzipSync(tar));
}

describe("AM — reading a carried archive", () => {
  it("installs each file at its path with its exact bytes", function* () {
    const directory = join(yield* useRoot(), "staging");
    const long = "x".repeat(700);

    yield* unpackCodex(
      directory,
      Buffer.concat([
        member("package/dist/index.js", long),
        member("package/empty"),
        member("deep.js", "deep", { prefix: "package/dist" }),
        END,
      ]),
    );

    const installed = join(directory, "node_modules", CODEX_PACKAGE);
    expect(yield* filesBeneath(installed)).toEqual(["dist/deep.js", "dist/index.js", "empty"]);
    expect(yield* until(readFile(join(installed, "dist", "index.js"), "utf8"))).toBe(long);
    expect(yield* until(readFile(join(installed, "dist", "deep.js"), "utf8"))).toBe("deep");
    expect(yield* until(readFile(join(installed, "empty"), "utf8"))).toBe("");
  });

  const first = member("package/dist/index.js", "ok");
  for (const [name, tar] of [
    ["a parent segment", [first, member("package/../../escape.js"), END]],
    ["a name outside the package", [first, member("elsewhere/index.js"), END]],
    ["an absolute name", [first, member("/package/index.js"), END]],
    ["an empty segment", [first, member("package//index.js"), END]],
    ["a backslash", [first, member("package/..\\escape.js"), END]],
    ["a drive", [first, member("package/C:escape.js"), END]],
    ["the same file twice", [first, first, END]],
    ["a file beneath an earlier file", [first, member("package/a"), member("package/a/b/c"), END]],
    ["a file where an earlier one needs a directory", [first, member("package/dist"), END]],
    ["a symbolic link", [first, member("package/link", "", { type: "2" }), END]],
    ["an extended header", [first, member("package/long", "", { type: "x" }), END]],
    ["a link with no name", [first, member("", "", { type: "2" }), END]],
    ["a file with only a prefix", [first, member("", "", { prefix: "package/dist" }), END]],
    ["a size past the end", [first, member("package/a", "", { size: "7777777777 " }), END]],
    ["an unreadable size", [first, member("package/a", "", { size: "not digits" }), END]],
    ["another tar format", [first, member("package/a", "", { format: "ustar  \0" }), END]],
    ["a header its checksum does not match", [first, altered(member("package/a"), 100), END]],
    ["no files", [END]],
    ["nothing at all", []],
    ["less than one block", [Buffer.from("not a tar archive")]],
    ["a partial header at the end", [first, member("package/a").subarray(0, 300)]],
    ["content without its padding", [first.subarray(0, 514)]],
    ["no end marker", [first]],
    ["an end marker that stops inside a block", [first, END, Buffer.alloc(100)]],
    ["half an end marker", [first, END.subarray(512)]],
    ["a file after the end marker", [first, END, member("package/late.js"), END]],
    ["a file after one empty block", [first, END.subarray(512), member("package/late.js"), END]],
  ] as const) {
    it(`refuses ${name} before writing anything`, function* () {
      const root = yield* useRoot();

      const refused = yield* refusal(() =>
        unpackCodex(join(root, "staging"), Buffer.concat([...tar])),
      );

      // Unpacking leaves cleanup to its caller, so a file written before the
      // refusal would still be here.
      expect(yield* until(readdir(root))).toEqual([]);
      expect(refused).toBeInstanceOf(AdapterSnapshotError);
      expect(String(refused)).toContain(
        "installing the embedded codex adapter failed: the archive ",
      );
    });
  }
});

describe("HC fresh Claude materialization", () => {
  it("HC5: required packages survive with one carried SDK and no original SDK package", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    yield* adapters.materialize("claude");
    const names: string[] = [];
    function* walk(directory: string): Operation<void> {
      for (const entry of yield* until(readdir(directory, { withFileTypes: true }))) {
        if (entry.isDirectory()) {
          yield* walk(join(directory, entry.name));
        } else if (entry.name === "package.json") {
          const value = JSON.parse(yield* until(readFile(join(directory, entry.name), "utf8")));
          if (typeof value.name === "string") {
            names.push(value.name);
          }
        }
      }
    }
    yield* walk(join(root, digestOf("claude"), "node_modules"));
    expect(names).toContain("@agentclientprotocol/claude-agent-acp");
    expect(names).not.toContain("@anthropic-ai/claude-agent-sdk");
    expect(names.filter((name) => name.startsWith("@anthropic-ai/claude-agent-sdk-"))).toEqual([]);
    for (const [name, terms] of [
      ["@agentclientprotocol/sdk", "Apache License"],
      ["zod", "MIT License"],
    ] as const) {
      expect(names).toContain(name);
      const licence = join(root, digestOf("claude"), "node_modules", name, "LICENSE");
      expect(yield* until(readFile(licence, "utf8"))).toContain(terms);
    }
  });
});

describe("H fresh Codex materialization", () => {
  it("H5: the installed closure is the one adapter package, with no Codex CLI beside it", function* () {
    const root = yield* useRoot();
    const adapters = createEmbeddedAdapters(root);
    yield* adapters.materialize("codex");
    const installed = join(root, digestOf("codex"));
    const names: string[] = [];
    function* walk(directory: string): Operation<void> {
      for (const entry of yield* until(readdir(directory, { withFileTypes: true }))) {
        if (entry.isDirectory()) {
          yield* walk(join(directory, entry.name));
        } else if (entry.name === "package.json") {
          const value = JSON.parse(yield* until(readFile(join(directory, entry.name), "utf8")));
          if (typeof value.name === "string" && typeof value.version === "string") {
            names.push(value.name);
          }
        }
      }
    }
    yield* walk(join(installed, "node_modules"));
    expect(names).toEqual([CODEX_PACKAGE]);
  });
});
