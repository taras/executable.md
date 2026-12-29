/**
 * Tier CB — XMD's own Codex worker, where it is visible from outside it.
 *
 * Two things, because they are the two halves of one arrangement. A copy that
 * answers for Codex itself has to be found and launched as that copy and as
 * nothing else, and a conversation it saved has to be reopened by the carried
 * adapter without the durable record changing meaning.
 *
 * The saved-side rows drive the real ACPX runtime over scripted ACP workers.
 * Leg 1 saves a catalog with no speed option, which is what reaches the
 * decision `legacyCatalog` makes from the record; leg 2 reopens it with the
 * carried adapter's reported name and that option back. The bridged row and the
 * renamed row differ in one thing — whether the worker stated its backend and
 * dialect — and they come to different durable records, which is what makes the
 * row an assertion rather than a smoke test.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runtimeModuleBase } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { each, ensure, spawn, stream, until } from "effection";
import type { Operation } from "effection";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  agentCommandIdentity,
  carriedSessionStore,
  createAcpRuntime,
  launchesBridge,
  resolveAgentCommand,
  tagCarriedAgentArgv,
} from "../src/acpx-runtime.ts";
import type {
  AcpAgentRegistry,
  AcpRuntimeEvent,
  AcpRuntimeTurn,
  AcpRuntimeTurnResult,
  AcpSessionRecord,
  AcpSessionStore,
  CarriedAgentLaunch,
} from "../src/acpx-runtime.ts";
import { appServerVector, CODEX_AGENT_MODE } from "../src/codex-bridge.ts";
import {
  adapterBridgeProgram,
  createEmbeddedAdapters,
  embeddedAdapterDependencies,
  embeddedAdapterIdentities,
  isAdapterBridgeMode,
  overlaidAdapterRegistry,
  sandboxedAdapterDependencies,
} from "../src/adapter-snapshots.ts";
import type { AdapterBridges } from "../src/adapter-snapshots.ts";
import { createAcpxSessionStore } from "../src/session-store.ts";

/** The carried Codex snapshot every launch below is named against. */
const CODEX = embeddedAdapterIdentities().find(({ provider }) => provider === "codex")!;

/**
 * Three XMD builds: two that share a release and carry different workers, and
 * one of another release.
 *
 * A release alone cannot name a program. Two copies of 0.16.0 whose workers
 * differ answer different launches, and neither answers the other's — which is
 * what a replaced executable does to a process that is already running.
 */
const BUILD = `0.16.0+${"a".repeat(64)}`;
const REBUILT = `0.16.0+${"b".repeat(64)}`;
const OTHER = `0.17.0+${"a".repeat(64)}`;

function bridges(build: string, relaunch: readonly string[] = ["/opt/xmd"]): AdapterBridges {
  return { relaunch, builds: { codex: build } };
}

describe("Tier CB — the launch a bridged provider answers to", () => {
  it("CB1: names every session the same way whichever program runs it", function* () {
    const root = yield* useTempDirectory("xmd-bridge-coordinate-");
    const [archive, bridged] = [{}, { bridges: bridges(BUILD) }].map((options) => {
      const adapters = createEmbeddedAdapters(root, options);
      return [adapters.command("codex"), adapters.executablePath("codex")];
    });
    expect(bridged).toEqual(archive);
  });

  it("CB2: launches itself for a bridged provider and the archive for every other", function* () {
    const root = yield* useTempDirectory("xmd-bridge-launch-");
    const adapters = createEmbeddedAdapters(root, { bridges: bridges(BUILD) });
    const registry = overlaidAdapterRegistry(adapters);
    const codex = registry.resolve("codex");
    expect(codex).toEqual([
      "/opt/xmd",
      "__xmd-acp-bridge",
      "codex",
      `xmd-bridge@${BUILD}+${CODEX.sha256}`,
    ]);
    expect(registry.resolve("claude")).toEqual(["node", adapters.executablePath("claude")]);
    expect(isAdapterBridgeMode([...codex].slice(1))).toBe(true);
    expect(isAdapterBridgeMode(["node", adapters.executablePath("claude")])).toBe(false);
    // What a turn's usage names is read from the launch, so a registry that
    // merely spells the carried coordinate is not a bridge that ran.
    expect([launchesBridge(registry, "codex"), launchesBridge(registry, "claude")]).toEqual([
      true,
      false,
    ]);
    const naming: AcpAgentRegistry = {
      resolve: () => adapters.command("codex"),
      list: () => ["codex"],
    };
    expect(launchesBridge(naming, "codex")).toBe(false);
  });

  it("CB3: answers only to the exact program it carries, and to nothing else", function* () {
    const root = yield* useTempDirectory("xmd-bridge-identity-");
    const launch = (build: string): string[] => {
      const adapters = createEmbeddedAdapters(root, { bridges: bridges(build) });
      return [...overlaidAdapterRegistry(adapters).resolve("codex")].slice(1);
    };
    for (const started of [BUILD, REBUILT, OTHER]) {
      for (const found of [BUILD, REBUILT, OTHER]) {
        const answer = () => adapterBridgeProgram(launch(started), bridges(found));
        if (started === found) {
          // An ordinary launch names no preset, and that is what it gets.
          expect(answer()).toEqual({ provider: "codex", turns: "ordinary" });
        } else {
          expect(answer).toThrow("did not name a worker");
        }
      }
    }
    // A launch a caller wrote itself chooses among fixed answers and nothing else.
    for (const named of [
      ["__xmd-acp-bridge", "codex", "xmd-bridge"],
      ["__xmd-acp-bridge", "codex", `xmd-bridge@${BUILD}`],
      // The release and the snapshot without the program: what a build that
      // named only its release would both write and answer.
      ["__xmd-acp-bridge", "codex", `xmd-bridge@0.16.0+${CODEX.sha256}`],
      ["__xmd-acp-bridge", "codex", `xmd-bridge@${BUILD}+${CODEX.sha256} `],
      ["__xmd-acp-bridge", "codex", `xmd-bridge@${BUILD}+${"0".repeat(64)}`],
      ["__xmd-acp-bridge", "claude", `xmd-bridge@${BUILD}+${CODEX.sha256}`],
      ["__xmd-acp-bridge", "codex", `xmd-bridge@${BUILD}+${CODEX.sha256}`, "extra"],
      // The one preset it does accept, named twice or named loosely, is not one
      // of the fixed answers either.
      ["__xmd-acp-bridge", "codex", `xmd-bridge@${BUILD}+${CODEX.sha256}`, "Diagnostic"],
      [
        "__xmd-acp-bridge",
        "codex",
        `xmd-bridge@${BUILD}+${CODEX.sha256}`,
        "diagnostic",
        "diagnostic",
      ],
      ["__xmd-acp-bridge"],
    ]) {
      expect(() => adapterBridgeProgram(named, bridges(BUILD))).toThrow(
        "did not name a worker this build carries",
      );
    }
    expect(adapterBridgeProgram(launch(BUILD), bridges(BUILD))).toEqual({
      provider: "codex",
      turns: "ordinary",
    });
    // And the member a diagnosis's own factory writes, which is the only way any
    // launch asks for that preset.
    expect(adapterBridgeProgram([...launch(BUILD), "diagnostic"], bridges(BUILD))).toEqual({
      provider: "codex",
      turns: "diagnostic",
    });
  });

  /**
   * The wrapper a diagnosis proved before it inspected anything, spelled the way
   * the diagnostic provider spells it on macOS: a profile argument holding
   * spaces, parentheses and quotes, which is exactly the member a coordinate
   * built by splitting a command line would lose.
   */
  const SANDBOX: readonly string[] = [
    "/usr/bin/sandbox-exec",
    "-p",
    '(version 1)(allow default)(deny file-write* (subpath "/checkout"))',
  ];

  /** A store a row can read back, with nothing between it and the record. */
  function recordingStore(): AcpSessionStore & { saved: AcpSessionRecord[] } {
    const saved: AcpSessionRecord[] = [];
    return {
      saved,
      load: () => Promise.resolve(saved.at(-1)),
      save(record) {
        saved.push(record);
        return Promise.resolve();
      },
    };
  }

  function diagnosticRecord(agentCommand: string, agentArgv?: readonly string[]): AcpSessionRecord {
    return {
      schema: "acpx.session.v1",
      acpxRecordId: "diagnosis",
      acpSessionId: "acp:diagnosis",
      agentCommand,
      ...(agentArgv === undefined ? {} : { agentArgv: [...agentArgv] }),
      cwd: "/checkout",
      createdAt: "2026-01-01T00:00:00.000Z",
      lastUsedAt: "2026-01-01T00:00:00.000Z",
      lastSeq: 0,
      eventLog: { active_path: "", segment_count: 0, max_segment_bytes: 0, max_segments: 0 },
      messages: [],
      updated_at: "2026-01-01T00:00:00.000Z",
      cumulative_token_usage: {},
      request_token_usage: {},
    };
  }

  it("CB4a: starts a diagnosis's worker inside the sandbox and saves the archive's record", function* () {
    const root = yield* useTempDirectory("xmd-bridge-diagnostic-");
    const adapters = createEmbeddedAdapters(root, { bridges: bridges(BUILD) });
    const { agentRegistry } = sandboxedAdapterDependencies(adapters, SANDBOX);
    const entry = adapters.executablePath("codex");

    // The wrapper is the program launched, so the worker and everything it
    // starts are inside it.
    expect([...agentRegistry.resolve("codex")]).toEqual([
      ...SANDBOX,
      "/opt/xmd",
      "__xmd-acp-bridge",
      "codex",
      `xmd-bridge@${BUILD}+${CODEX.sha256}`,
      // The preset, named by the one factory that built this launch.
      "diagnostic",
    ]);
    // A provider this build answers for itself and one it does not, under the
    // same wrapper: the second still runs its archive with `node`.
    expect([...agentRegistry.resolve("claude")]).toEqual([
      ...SANDBOX,
      "node",
      adapters.executablePath("claude"),
    ]);
    expect([...agentRegistry.list()].sort()).toEqual(["claude", "codex"]);
    expect([
      launchesBridge(agentRegistry, "codex"),
      launchesBridge(agentRegistry, "claude"),
    ]).toEqual([true, false]);

    // What a record names: the sandboxed archive coordinate a Node-carrying
    // host would have saved, quoted member by member and not the ordinary
    // `node "<entry>"` one.
    const saved = `/usr/bin/sandbox-exec -p ${JSON.stringify(SANDBOX[2])} node ${entry}`;
    expect(resolveAgentCommand(agentRegistry, "codex")).toBe(saved);
    expect(saved).not.toBe(adapters.command("codex"));
  });

  it("CB4b: pairs that record with the live launch in both directions", function* () {
    const root = yield* useTempDirectory("xmd-bridge-diagnostic-store-");
    const adapters = createEmbeddedAdapters(root, { bridges: bridges(BUILD) });
    const { agentRegistry } = sandboxedAdapterDependencies(adapters, SANDBOX);
    const savedArgv = [...SANDBOX, "node", adapters.executablePath("codex")];
    const savedCommand = resolveAgentCommand(agentRegistry, "codex");
    const liveArgv = [...agentRegistry.resolve("codex")];
    const liveCommand = agentCommandIdentity(liveArgv);
    const store = recordingStore();
    const view = carriedSessionStore(store, agentRegistry, "codex");

    // Saving what this host ran writes the released pair, whole.
    yield* until(view.save(diagnosticRecord(liveCommand, liveArgv)));
    expect([store.saved.at(-1)?.agentCommand, store.saved.at(-1)?.agentArgv]).toEqual([
      savedCommand,
      savedArgv,
    ]);
    // Loading it back reads as this host's own launch, whole.
    expect([
      (yield* until(view.load("diagnosis")))?.agentCommand,
      (yield* until(view.load("diagnosis")))?.agentArgv,
    ]).toEqual([liveCommand, liveArgv]);

    // A record the sandbox prefix was dropped from is a different launch, and
    // one holding no vector at all is left to ACPX's own exact resume.
    yield* until(
      view.save(
        diagnosticRecord(adapters.command("codex"), ["node", adapters.executablePath("codex")]),
      ),
    );
    expect(store.saved.at(-1)?.agentCommand).toBe(adapters.command("codex"));
    yield* until(view.save(diagnosticRecord(savedCommand)));
    expect([store.saved.at(-1)?.agentCommand, store.saved.at(-1)?.agentArgv]).toEqual([
      savedCommand,
      undefined,
    ]);
  });

  it("CB4c: puts no archive on disk for a worker, and the archive's on disk for the rest", function* () {
    const root = yield* useTempDirectory("xmd-bridge-diagnostic-prepare-");
    const prepared: string[] = [];
    const adapters = createEmbeddedAdapters(root, { bridges: bridges(BUILD) });
    const watched: typeof adapters = {
      ...adapters,
      *materialize(provider: string) {
        prepared.push(provider);
      },
    };
    const { prepareAgent } = sandboxedAdapterDependencies(watched, SANDBOX);
    yield* prepareAgent("codex");
    yield* prepareAgent("claude");
    expect(prepared).toEqual(["claude"]);
  });

  /**
   * Where a preset can be named, and where it cannot.
   *
   * The launch a diagnosis's own factory builds names it. Nothing a host states
   * about a child's environment does — not for a bridged launch, not for an
   * archive's — so no inherited value, session option or saved preference is a
   * selection, whatever agent name it arrives under.
   */
  it("CB4d: names the preset in the launch a diagnosis builds and in no environment", function* () {
    const root = yield* useTempDirectory("xmd-bridge-diagnostic-mode-");
    // An archive host states the executable it found for the agent, and this row
    // is about the keys beside it. The runtime running this test is a launchable
    // executable on every platform, so the selection answers without asking the
    // machine for a Codex it may not carry.
    const saved = process.env.CODEX_PATH;
    process.env.CODEX_PATH = process.execPath;
    yield* ensure(() => {
      if (saved === undefined) {
        delete process.env.CODEX_PATH;
      } else {
        process.env.CODEX_PATH = saved;
      }
    });
    const selected = function* (options: { bridges?: AdapterBridges }) {
      const adapters = createEmbeddedAdapters(root, options);
      const { agentProcessEnv } = embeddedAdapterDependencies(adapters);
      return yield* agentProcessEnv!("codex", adapters.command("codex"));
    };
    // Neither host states the variable at all: the archive keeps whatever it was
    // given, and the worker reads no environment for this.
    for (const options of [{ bridges: bridges(BUILD) }, {}]) {
      expect([
        options,
        Object.keys((yield* selected(options)) ?? {}).includes(CODEX_AGENT_MODE.variable),
      ]).toEqual([options, false]);
    }

    // What does name it: the launch, and only the sandbox-prefixed one.
    const adapters = createEmbeddedAdapters(root, { bridges: bridges(BUILD) });
    const ordinary = [...overlaidAdapterRegistry(adapters).resolve("codex")].slice(1);
    const diagnosis = [
      ...sandboxedAdapterDependencies(adapters, SANDBOX).agentRegistry.resolve("codex"),
    ].slice(SANDBOX.length + 1);
    expect([
      adapterBridgeProgram(ordinary, bridges(BUILD)).turns,
      adapterBridgeProgram(diagnosis, bridges(BUILD)).turns,
    ]).toEqual(["ordinary", "diagnostic"]);
  });

  /**
   * An agent a caller named, spelling this program's private worker launch.
   *
   * An agent name is a command: ACPX answers an unknown one with the name
   * itself, so a document, a `--default-agent` or a retained record can spell
   * the launch only a diagnosis builds — and nothing in that spelling is a
   * sandbox. XMD's own routing never resolves an agent this way, so both seams
   * that could carry one in refuse it before a worker starts, reading the same
   * first argument the host reads, in a vector and in the one string ACPX
   * splits into one.
   *
   * What a caller does with that launch in a shell of their own is their
   * business and this says nothing about it; what it may not be is an agent XMD
   * resolves and starts.
   */
  it("CB4e: refuses an authored agent or retained record naming the private launch", function* () {
    const root = yield* useTempDirectory("xmd-bridge-authored-");
    const adapters = createEmbeddedAdapters(root, { bridges: bridges(BUILD) });
    const identity = `xmd-bridge@${BUILD}+${CODEX.sha256}`;
    const named = (...rest: string[]) => [
      "/opt/xmd",
      "__xmd-acp-bridge",
      "codex",
      identity,
      ...rest,
    ];

    // Every string ACPX's own tokenizer turns into this launch: the plain one,
    // the quoted and part-quoted spellings of the mode argument, an escaped
    // hyphen inside it, and a program path carrying a space either way it can
    // be written. A refusal reading a grammar of its own would miss all but the
    // first two, and the launcher would start the worker anyway.
    const spellings = [
      named().join(" "),
      named("diagnostic").join(" "),
      `/opt/xmd "__xmd-acp-bridge" codex ${identity} diagnostic`,
      `/opt/xmd '__xmd-acp-bridge' codex ${identity} diagnostic`,
      `/opt/xmd __xmd-acp"-bridge" codex ${identity} diagnostic`,
      `/opt/xmd __xmd-acp\\-bridge codex ${identity} diagnostic`,
      `"/my dir/xmd" __xmd-acp-bridge codex ${identity} diagnostic`,
      `/my\\ dir/xmd __xmd-acp-bridge codex ${identity} diagnostic`,
    ];

    // Both forms a resolved launch arrives as, with and without the preset.
    for (const resolved of [named(), named("diagnostic"), ...spellings]) {
      const registry = overlaidAdapterRegistry(adapters, {
        resolve: () => resolved,
        list: () => ["authored"],
      });
      let refusal: string | undefined;
      try {
        registry.resolve("authored");
      } catch (error) {
        refusal = String(error);
      }
      expect([resolved, refusal]).toEqual([
        resolved,
        expect.stringContaining("names this program's own worker launch"),
      ]);
    }

    // An ordinary custom command is untouched, including one that merely
    // mentions this program, ones whose own quoting and escaping this now reads,
    // and a wrapper that could start anything at all — this reads the launch it
    // was handed and never a program that launch names. Every agent this build
    // carries is untouched too.
    for (const resolved of [
      "my-agent --acp",
      ["my-agent", "--acp"],
      ["/opt/xmd", "run", "wrapper.md"],
      "__xmd-acp-bridge",
      '"/my dir/agent" --acp',
      "/my\\ dir/agent --acp",
      `sh -c "/opt/xmd __xmd-acp-bridge codex ${identity} diagnostic"`,
    ]) {
      const registry = overlaidAdapterRegistry(adapters, {
        resolve: () => resolved,
        list: () => ["authored"],
      });
      expect([resolved, registry.resolve("authored")]).toEqual([resolved, resolved]);
    }
    expect([...overlaidAdapterRegistry(adapters).resolve("codex")]).toEqual(named());

    // A retained record is the other way in, and the one a diagnosis really
    // saves still loads: the sandboxed archive coordinate names no such launch.
    const store = createAcpxSessionStore(join(root, "state"));
    const sandboxed = [...SANDBOX, "node", adapters.executablePath("codex")];
    const retained: readonly (readonly [string, string, readonly string[] | undefined])[] = [
      ...spellings.map(
        (command, index) => [`authored-command-${index}`, command, undefined] as const,
      ),
      ["authored-argv", 'node "index.js"', named("diagnostic")],
    ];
    for (const [key, command, argv] of retained) {
      yield* until(store.save({ ...diagnosticRecord(command, argv), acpxRecordId: key }));
      let refusal: string | undefined;
      try {
        yield* until(store.load(key));
      } catch (error) {
        refusal = String(error);
      }
      expect([key, refusal]).toEqual([
        key,
        expect.stringContaining("names this program's own worker launch"),
      ]);
    }
    yield* until(
      store.save({
        ...diagnosticRecord(agentCommandIdentity(sandboxed), sandboxed),
        acpxRecordId: "diagnosis",
      }),
    );
    expect((yield* until(store.load("diagnosis")))?.agentArgv).toEqual(sandboxed);
  });

  it("CB4: a refreshed Codex snapshot would change the program a build answers to", function* () {
    const root = yield* useTempDirectory("xmd-bridge-dialect-");
    const adapters = createEmbeddedAdapters(root, { bridges: bridges(BUILD) });
    const [, , , identity] = [...overlaidAdapterRegistry(adapters).resolve("codex")];
    // The dialect the worker states and the program it answers to come from the
    // same snapshot entry, so neither can go stale while the other moves.
    expect(identity).toContain(CODEX.sha256);
    expect(CODEX.package).toBe("@agentclientprotocol/codex-acp");
  });
});

/** What a scripted worker reports about itself on `initialize`. */
type Identity = "bridge" | "renamed" | "carried";

/**
 * One scripted ACP worker: the identity it reports, and whether its model
 * advertises a speed tier.
 *
 * It answers only what this regression reads. A session is one conversation
 * with a fixed native name, so a reopen that checks the native identity again
 * finds the one it saved.
 */
const WORKER = `
const mode = process.argv[2];
const speed = process.argv[3] === "speed";
const identity = {
  bridge: {
    agentInfo: { name: "xmd-acp-bridge", title: "Codex", version: ${JSON.stringify(BUILD)} },
    _meta: {
      "executablemd.acp-bridge/v1": {
        backend: "codex",
        adapter: { name: "@agentclientprotocol/codex-acp", version: ${JSON.stringify(CODEX.version)} },
      },
    },
  },
  renamed: {
    agentInfo: { name: "xmd-acp-bridge", title: "Codex", version: ${JSON.stringify(BUILD)} },
  },
  carried: {
    agentInfo: {
      name: "@agentclientprotocol/codex-acp",
      title: "Codex",
      version: ${JSON.stringify(CODEX.version)},
    },
  },
}[mode];
let model = "gpt-5.6-sol";
let fast = "off";
const options = () => [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: model,
    options: [{ value: "gpt-5.6-sol", name: "sol" }, { value: "gpt-6.1-sol", name: "sol next" }] },
  ...(speed
    ? [{ id: "fast-mode", name: "Fast mode", category: "model_config", type: "select",
        currentValue: fast,
        options: [{ value: "off", name: "Off" }, { value: "on", name: "On" }] }]
    : []),
];
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const update = (sessionId, body) =>
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: body } });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) respond(JSON.parse(line));
  }
});
function respond(request) {
  if (request.id === undefined) return;
  if (request.method === "initialize") {
    reply(request.id, {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true, promptCapabilities: {} },
      authMethods: [],
      ...identity,
    });
  } else if (request.method === "session/new" || request.method === "session/load") {
    reply(request.id, {
      sessionId: "thread-1",
      configOptions: options(),
      _meta: { agentSessionId: "native-thread-1" },
    });
  } else if (request.method === "session/set_config_option") {
    if (request.params.configId === "model") model = request.params.value;
    if (request.params.configId === "fast-mode") fast = request.params.value;
    reply(request.id, { configOptions: options() });
  } else if (request.method === "session/prompt") {
    const sessionId = request.params.sessionId;
    update(sessionId, {
      sessionUpdate: "session_info_update",
      _meta: { "executablemd.session-materialization/v1": { state: "accepted" } },
    });
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "answer" },
    });
    reply(request.id, { stopReason: "end_turn", _meta: { codex: { turnId: "turn-1" } } });
  } else {
    send({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "unsupported" } });
  }
}
`;

function* drained(turn: AcpRuntimeTurn): Operation<string> {
  for (const _event of yield* each(stream(turn.events))) {
    yield* each.next();
  }
  return (yield* until(turn.result)).status;
}

describe(
  "Tier CB — a bridged conversation reopened by the carried adapter",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const [saved, pending] of [
      ["bridge", undefined],
      // The same rename with nothing stated: the saved side reads as no Codex
      // dialect at all, and the reopen writes a flag the adapter never writes.
      ["renamed", "selector"],
      ["carried", undefined],
    ] as const) {
      it(`CB5: a ${saved} record reopened by the carried adapter keeps ${pending ?? "no"} pending speed`, function* () {
        const dir = yield* useTempDirectory("xmd-bridge-savedside-");
        const worker = join(dir, "worker.cjs");
        yield* writeTextFile(worker, WORKER);
        const store = createAcpxSessionStore(dir);
        const entry = join(dir, "adapters", CODEX.sha256, "index.js");
        /** One released coordinate, two live launches: what a bridged copy has. */
        const launch = (identity: Identity, speed: boolean): CarriedAgentLaunch => ({
          legacyCommand: `node "${entry}"`,
          argv: ["node", entry],
          live: ["node", worker, identity, speed ? "speed" : "no-speed"],
          ...(identity === "carried" ? {} : { bridge: BUILD }),
        });
        const registryFor = (identity: Identity, speed: boolean): AcpAgentRegistry => ({
          resolve: () => tagCarriedAgentArgv(launch(identity, speed)),
          list: () => ["codex"],
        });
        const sessionKey = "bridged-then-carried";

        function* leg(identity: Identity, speed: boolean, text: string): Operation<void> {
          const registry = registryFor(identity, speed);
          const runtime = createAcpRuntime({
            cwd: dir,
            sessionStore: carriedSessionStore(store, registry, "codex"),
            agentRegistry: registry,
            permissionMode: "deny-all",
            nonInteractivePermissions: "deny",
          });
          yield* ensure(() => until(runtime.shutdown()));
          const existing = yield* until(store.load(sessionKey));
          const handle = yield* until(
            runtime.ensureSession({
              sessionKey,
              agent: "codex",
              mode: "persistent",
              ...(existing === undefined
                ? {}
                : {
                    resumeSessionId: existing.acpSessionId,
                    ...(existing.agentSessionId === undefined
                      ? {}
                      : { expectedAgentSessionId: existing.agentSessionId }),
                  }),
            }),
          );
          expect(
            yield* drained(runtime.startTurn({ handle, text, requestId: text, mode: "prompt" })),
          ).toBe("completed");
          yield* until(runtime.close({ handle, reason: "end of leg" }));
        }

        // Leg 1 saves a catalog with no speed option at all, which is what the
        // saved-side decision actually reads.
        yield* leg(saved, false, "first");
        const first = yield* until(store.load(sessionKey));
        expect(first?.acpx?.config_options?.some((option) => option.id === "fast-mode")).toBe(
          false,
        );

        // A persisted ACPX preference, not an XMD configuration call: the point
        // is a record whose desired speed outlived the selector that set it.
        yield* until(
          store.save({
            ...first!,
            acpx: {
              ...first!.acpx,
              desired_config_options: {
                ...first!.acpx?.desired_config_options,
                "fast-mode": "off",
              },
            },
          }),
        );

        yield* leg("carried", true, "second");
        const second = yield* until(store.load(sessionKey));
        expect(second?.acpx?.desired_config_options?.["fast-mode"]).toBe("off");
        expect(second?.acpx?.pending_codex_speed).toBe(pending);
        // One conversation throughout: the released coordinate and the native
        // name a bridged leg saved are the ones the carried leg continued.
        expect(second?.agentCommand).toBe(`node "${entry}"`);
        expect(second?.agentSessionId).toBe(first?.agentSessionId);
        expect(second?.acpSessionId).toBe(first?.acpSessionId);
      });
    }
  },
);

/** The App Server double every worker case below drives, and the worker entry. */
const FAKE_CODEX = fileURLToPath(new URL("./fixtures/fake-codex-app-server.cjs", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("./fixtures/codex-bridge-worker.ts", import.meta.url));

/**
 * The worker entry as this runtime launches one of its own modules: Deno, Bun
 * and Node each read that TypeScript differently, and only the launcher the CLI
 * suites already use knows which.
 */
const WORKER_LAUNCH: readonly string[] = runtimeModuleBase(WORKER_ENTRY);

/** Two internal requests in one turn: the last reading, and the thread's total. */
const READINGS = JSON.stringify([
  {
    last: {
      totalTokens: 110,
      inputTokens: 100,
      cachedInputTokens: 40,
      outputTokens: 10,
      reasoningOutputTokens: 3,
    },
    total: {
      totalTokens: 110,
      inputTokens: 100,
      cachedInputTokens: 40,
      outputTokens: 10,
      reasoningOutputTokens: 3,
    },
    modelContextWindow: 1000,
  },
  {
    last: {
      totalTokens: 155,
      inputTokens: 150,
      cachedInputTokens: 90,
      outputTokens: 5,
      reasoningOutputTokens: 2,
    },
    total: {
      totalTokens: 265,
      inputTokens: 250,
      cachedInputTokens: 130,
      outputTokens: 15,
      reasoningOutputTokens: 5,
    },
    modelContextWindow: 1000,
  },
]);

describe(
  "Tier CB — the conversation the worker itself serves",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const [mode, decision, ran] of [
      ["approve-all", "accept", true],
      ["deny-all", "decline", false],
    ] as const) {
      it(`CB6: a ${mode} host decides the command the backend asked about`, function* () {
        const dir = yield* useTempDirectory("xmd-bridge-approval-");
        const host = join(dir, "codex.jsonl");
        const store = createAcpxSessionStore(dir);
        const entry = join(dir, "adapters", CODEX.sha256, "index.js");
        const registry: AcpAgentRegistry = {
          resolve: () =>
            tagCarriedAgentArgv({
              legacyCommand: `node "${entry}"`,
              argv: ["node", entry],
              // The production operation, in a process of its own, with the
              // App Server double named the way XMD names the host CLI.
              live: [
                "/usr/bin/env",
                `CODEX_PATH=${FAKE_CODEX}`,
                `FAKE_CODEX_LOG=${host}`,
                "FAKE_CODEX_APPROVAL=command",
                "FAKE_CODEX_COMPACTION=1",
                `FAKE_CODEX_TOKEN_USAGE=${READINGS}`,
                ...WORKER_LAUNCH,
                BUILD,
              ],
              bridge: BUILD,
            }),
          list: () => ["codex"],
        };
        const runtime = createAcpRuntime({
          cwd: dir,
          sessionStore: carriedSessionStore(store, registry, "codex"),
          agentRegistry: registry,
          permissionMode: mode,
          nonInteractivePermissions: "deny",
        });
        yield* ensure(() => until(runtime.shutdown()));
        const handle = yield* until(
          runtime.ensureSession({
            sessionKey: "bridged-approval",
            agent: "codex",
            mode: "persistent",
          }),
        );
        const turn = runtime.startTurn({
          handle,
          text: "run the thing",
          requestId: "approval",
          mode: "prompt",
        });
        const events: AcpRuntimeEvent[] = [];
        for (const event of yield* each(stream(turn.events))) {
          events.push(event);
          yield* each.next();
        }
        const result = yield* until(turn.result);
        expect(result.status).toBe("completed");

        // What the App Server was told, which is the only answer it acts on.
        const decided = (yield* readTextFile(host))
          .split("\n")
          .filter((line) => line.trim() !== "")
          .map((line) => JSON.parse(line))
          .filter((message) => message.direction === "decision");
        expect(decided.map((message) => message.decision)).toEqual([decision]);

        // The command the decision governed, as live activity on the turn.
        const activity = events.flatMap((event) =>
          event.type === "tool_call" && event.toolCallId === "approved-shell" ? [event] : [],
        );
        expect(activity.map((event) => [event.tag, event.status])).toEqual([
          ["tool_call", "in_progress"],
          ["tool_call_update", ran ? "completed" : "failed"],
        ]);
        expect([activity[0]?.kind, activity[0]?.title]).toEqual([
          "execute",
          "APPROVED_COMMAND_WITNESS",
        ]);
        expect(activity[0]?.content).toEqual([{ type: "terminal", terminalId: "approved-shell" }]);
        expect(activity[1]?.rawOutput).toEqual({
          formatted_output: ran ? "APPROVED_WITNESS" : "",
          exit_code: ran ? 0 : null,
        });

        // The compactions the turn confirmed: one per identity, not one per report.
        const compactions = events.flatMap((event) =>
          event.type === "status" &&
          event.tag === "compaction_update" &&
          event.compaction?.status === "completed"
            ? [event.compaction.compactionId]
            : [],
        );
        expect(compactions).toEqual(["compact-a", "compact-b"]);

        // The readings the turn reports: the last internal request, net of
        // cached input, with reasoning apart — and the live context occupancy.
        expect(result.usage?.response).toEqual({
          totalTokens: 155,
          inputTokens: 60,
          cachedReadTokens: 90,
          outputTokens: 5,
          thoughtTokens: 2,
        });
        expect(result.usage?.quota?.tokenCount).toEqual({
          totalTokens: 155,
          inputTokens: 60,
          cachedInputTokens: 90,
          outputTokens: 5,
          reasoningOutputTokens: 2,
        });
        expect(
          events.flatMap((event) =>
            event.type === "status" && event.tag === "usage_update"
              ? [[event.used, event.size]]
              : [],
          ),
        ).toEqual([
          [110, 1000],
          [155, 1000],
        ]);
      });
    }
  },
);

/**
 * A registry whose live Codex vector is the production worker in a process of
 * its own, driving the App Server double under the environment a case scripts.
 *
 * The released coordinate and the carried entry stay exactly what they are, so
 * every row below differs from the carried one in the worker and in nothing
 * else.
 */
function bridgedRegistry(
  dir: string,
  environment: readonly string[],
  turns: readonly string[] = [],
): AcpAgentRegistry {
  const entry = join(dir, "adapters", CODEX.sha256, "index.js");
  return {
    resolve: () =>
      tagCarriedAgentArgv({
        legacyCommand: `node "${entry}"`,
        argv: ["node", entry],
        live: [
          "/usr/bin/env",
          `CODEX_PATH=${FAKE_CODEX}`,
          ...environment,
          ...WORKER_LAUNCH,
          BUILD,
          // What the compiled host's own launch names after the build, and what
          // it hands the worker: nothing, unless a diagnosis's factory wrote it.
          ...turns,
        ],
        bridge: BUILD,
      }),
    list: () => ["codex"],
  };
}

/** What the App Server double recorded, as the lines it recorded them on. */
function* recorded(host: string): Operation<Record<string, unknown>[]> {
  return (yield* readTextFile(host))
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line));
}

describe(
  "Tier CB — what one turn of the worker's own reports about itself",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("CB7: a turn the backend reports no reading for reports none of its own", function* () {
      const dir = yield* useTempDirectory("xmd-bridge-readings-");
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [
        `FAKE_CODEX_TOKEN_USAGE=${READINGS}`,
        // The ordinary case: the backend reports what the first turn spent and
        // reports nothing for the second.
        "FAKE_CODEX_TOKEN_USAGE_TURNS=first",
      ]);
      const runtime = createAcpRuntime({
        cwd: dir,
        sessionStore: carriedSessionStore(store, registry, "codex"),
        agentRegistry: registry,
        permissionMode: "approve-all",
        nonInteractivePermissions: "deny",
      });
      yield* ensure(() => until(runtime.shutdown()));
      const handle = yield* until(
        runtime.ensureSession({
          sessionKey: "bridged-readings",
          agent: "codex",
          mode: "persistent",
        }),
      );
      const readings: (AcpRuntimeTurnResult | undefined)[] = [];
      for (const requestId of ["first", "second"]) {
        const turn = runtime.startTurn({
          handle,
          text: "say something",
          requestId,
          mode: "prompt",
        });
        for (const _event of yield* each(stream(turn.events))) {
          yield* each.next();
        }
        readings.push(yield* until(turn.result));
      }
      expect(readings.map((result) => result?.status)).toEqual(["completed", "completed"]);

      // The first turn's reading is the first turn's.
      expect(readings[0]?.usage?.response).toEqual({
        totalTokens: 155,
        inputTokens: 60,
        cachedReadTokens: 90,
        outputTokens: 5,
        thoughtTokens: 2,
      });
      // The second reports what the backend said about it — nothing — rather
      // than what the first spent: a view of the same work is not additional
      // spend, and a source that reported null is not a turn that cost zero.
      expect(readings[1]?.usage?.response).toBe(null);
      expect(readings[1]?.usage?.quota?.tokenCount).toBe(null);
      expect(readings[1]?.usage?.quota?.modelUsage).toEqual([]);
    });

    it("CB8: a cancelled turn keeps the readings it had reached", function* () {
      const dir = yield* useTempDirectory("xmd-bridge-cancel-");
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [
        `FAKE_CODEX_TOKEN_USAGE=${READINGS}`,
        // A turn that reports what it spent and then keeps working until the
        // client interrupts it.
        "FAKE_CODEX_INTERRUPT=1",
      ]);
      const runtime = createAcpRuntime({
        cwd: dir,
        sessionStore: carriedSessionStore(store, registry, "codex"),
        agentRegistry: registry,
        permissionMode: "approve-all",
        nonInteractivePermissions: "deny",
      });
      yield* ensure(() => until(runtime.shutdown()));
      const handle = yield* until(
        runtime.ensureSession({ sessionKey: "bridged-cancel", agent: "codex", mode: "persistent" }),
      );
      const turn = runtime.startTurn({
        handle,
        text: "work until stopped",
        requestId: "cancelled",
        mode: "prompt",
      });
      let stopped = false;
      for (const event of yield* each(stream(turn.events))) {
        if (!stopped && event.type === "text_delta" && event.text.includes("HELD_WITNESS")) {
          stopped = true;
          // Cancelled from outside the stream it is still delivering, which is
          // where a person's cancellation arrives from.
          yield* spawn(() => until(turn.cancel({ reason: "CB8" })));
        }
        yield* each.next();
      }
      const result = yield* until(turn.result);
      expect([stopped, result.status]).toEqual([true, "cancelled"]);

      // What the turn spent before it was stopped is what its record retains.
      expect(result.usage?.response).toEqual({
        totalTokens: 155,
        inputTokens: 60,
        cachedReadTokens: 90,
        outputTokens: 5,
        thoughtTokens: 2,
      });
      expect(result.usage?.quota?.tokenCount).toEqual({
        totalTokens: 155,
        inputTokens: 60,
        cachedInputTokens: 90,
        outputTokens: 5,
        reasoningOutputTokens: 2,
      });
    });

    it("CB9: a decision set with no allow in it is answered without asking anyone", function* () {
      const dir = yield* useTempDirectory("xmd-bridge-incomplete-");
      const host = join(dir, "codex.jsonl");
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [
        `FAKE_CODEX_LOG=${host}`,
        "FAKE_CODEX_APPROVAL=incomplete",
      ]);
      const runtime = createAcpRuntime({
        cwd: dir,
        sessionStore: carriedSessionStore(store, registry, "codex"),
        agentRegistry: registry,
        // A host that allows everything it is asked about. It is not asked.
        permissionMode: "approve-all",
        nonInteractivePermissions: "deny",
      });
      yield* ensure(() => until(runtime.shutdown()));
      const handle = yield* until(
        runtime.ensureSession({
          sessionKey: "bridged-incomplete",
          agent: "codex",
          mode: "persistent",
        }),
      );
      const turn = runtime.startTurn({
        handle,
        text: "run the thing",
        requestId: "incomplete",
        mode: "prompt",
      });
      const events: AcpRuntimeEvent[] = [];
      for (const event of yield* each(stream(turn.events))) {
        events.push(event);
        yield* each.next();
      }
      expect((yield* until(turn.result)).status).toBe("completed");

      // The fail-safe, and no request for a decision beside it.
      const lines = yield* recorded(host);
      expect(
        lines.flatMap((line) => (line["direction"] === "decision" ? [line["decision"]] : [])),
      ).toEqual(["cancel"]);
      const activity = events.flatMap((event) =>
        event.type === "tool_call" && event.toolCallId === "approved-shell" ? [event] : [],
      );
      expect(activity.map((event) => [event.tag, event.status])).toEqual([
        ["tool_call", "in_progress"],
        ["tool_call_update", "failed"],
      ]);
    });

    it("CB10: a question only a declaring client answers gets the carried fail-safe", function* () {
      const dir = yield* useTempDirectory("xmd-bridge-elicitation-");
      const host = join(dir, "codex.jsonl");
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [`FAKE_CODEX_LOG=${host}`, "FAKE_CODEX_ELICITATION=1"]);
      const runtime = createAcpRuntime({
        cwd: dir,
        sessionStore: carriedSessionStore(store, registry, "codex"),
        agentRegistry: registry,
        permissionMode: "approve-all",
        nonInteractivePermissions: "deny",
      });
      yield* ensure(() => until(runtime.shutdown()));
      const handle = yield* until(
        runtime.ensureSession({
          sessionKey: "bridged-elicitation",
          agent: "codex",
          mode: "persistent",
        }),
      );
      const turn = runtime.startTurn({
        handle,
        text: "ask something",
        requestId: "elicitation",
        mode: "prompt",
      });
      for (const _event of yield* each(stream(turn.events))) {
        yield* each.next();
      }
      expect((yield* until(turn.result)).status).toBe("completed");

      // Cancelled and empty, not failed: a backend whose question errs fails
      // the tool call it asked for, and nobody asked for that.
      const lines = yield* recorded(host);
      expect(
        lines.flatMap((line) =>
          line["direction"] === "question" ? [[line["method"], line["result"], line["error"]]] : [],
        ),
      ).toEqual([
        ["mcpServer/elicitation/request", { action: "cancel", content: null, _meta: null }, null],
        ["item/tool/requestUserInput", { answers: {} }, null],
      ]);
    });

    it("CB11: the backend is started the way each platform can start it", function* () {
      const posix = { platform: "darwin" };
      const windows = { platform: "win32", comSpec: "C:\\Windows\\System32\\cmd.exe" };
      // A path is a path: POSIX hosts, and Windows for a real executable, run
      // the launcher itself with one argument.
      expect(appServerVector("/opt/homebrew/bin/codex", posix)).toEqual({
        command: "/opt/homebrew/bin/codex",
        args: ["app-server"],
      });
      expect(appServerVector("C:\\Program Files\\codex\\codex.exe", windows)).toEqual({
        command: "C:\\Program Files\\codex\\codex.exe",
        args: ["app-server"],
      });

      // A `.cmd` shim is one Windows cannot execute and the rest can. It goes to
      // the processor as the whole command line in one pair of quotes, with
      // every character that processor reads as syntax escaped inside it —
      // byte for byte what the vendored runtime builds for the same shim
      // (`buildAgentSpawnCommand`), which is how a carried adapter's `.cmd` is
      // already started on Windows.
      //
      // The path npm installs under carries both a space and parentheses. With
      // `/s` and this escaping it stays one path; without them the processor
      // strips the quotes around it and runs `C:\Program`.
      expect(appServerVector("C:\\Program Files (x86)\\nodejs\\codex.cmd", windows)).toEqual({
        command: "C:\\Windows\\System32\\cmd.exe",
        args: ["/d", "/s", "/c", '"C:\\Program^ Files^ ^(x86^)\\nodejs\\codex.cmd ^"app-server^""'],
        verbatim: true,
      });
      // Parentheses without a space are syntax too, and are escaped the same:
      // nothing quotes this path, so nothing would protect it.
      expect(appServerVector("C:\\tools(x86)\\codex.cmd", windows)).toEqual({
        command: "C:\\Windows\\System32\\cmd.exe",
        args: ["/d", "/s", "/c", '"C:\\tools^(x86^)\\codex.cmd ^"app-server^""'],
        verbatim: true,
      });
      // A host that states no processor, and one that states an empty one, both
      // reach the processor every Windows host has. `.CMD` is the same shim.
      for (const host of [{ platform: "win32" }, { platform: "win32", comSpec: "" }]) {
        expect(appServerVector("C:\\npm\\codex.CMD", host)).toEqual({
          command: "cmd.exe",
          args: ["/d", "/s", "/c", '"C:\\npm\\codex.CMD ^"app-server^""'],
          verbatim: true,
        });
      }
      // The host's own executable search returns the extensionless file npm
      // writes beside the shim before it ever reaches the `.cmd`
      // (`../../runtime/node-executable-path.ts`, whose candidates start with
      // `""`). Windows cannot execute that file either, so it goes to the
      // processor as well, and the processor appends `PATHEXT` itself and finds
      // the shim — the same rule cross-spawn applies to the `--version` check
      // the path was selected by.
      expect(appServerVector("C:\\Users\\a\\AppData\\Roaming\\npm (x86)\\codex", windows)).toEqual({
        command: "C:\\Windows\\System32\\cmd.exe",
        args: [
          "/d",
          "/s",
          "/c",
          '"C:\\Users\\a\\AppData\\Roaming\\npm^ ^(x86^)\\codex ^"app-server^""',
        ],
        verbatim: true,
      });
      // A `.com` is the other thing Windows starts itself; a directory that
      // merely holds a dot leaves the file itself extensionless.
      expect(appServerVector("C:\\bin\\codex.COM", windows)).toEqual({
        command: "C:\\bin\\codex.COM",
        args: ["app-server"],
      });
      expect(appServerVector("C:\\node.js\\bin\\codex", windows).command).toBe(
        "C:\\Windows\\System32\\cmd.exe",
      );
      // What escaping cannot carry is refused instead of spliced: a quote ends
      // the line's own quoting, a per cent sign is expanded before any escape is
      // read, and a line break ends the command.
      for (const refused of [
        'C:\\x"y\\codex.cmd',
        "C:\\%TEMP%\\codex.cmd",
        "C:\\x\r\n\\codex.cmd",
      ]) {
        expect(() => appServerVector(refused, windows)).toThrow(
          "cannot be run through the Windows command processor",
        );
      }
      // Everything else a path may carry is escaped and runs.
      expect(appServerVector("C:\\x&whoami\\codex.cmd", windows).args[3]).toBe(
        '"C:\\x^&whoami\\codex.cmd ^"app-server^""',
      );
      // And a POSIX path that merely looks like a shim is left alone.
      expect(appServerVector("/home/a&b/codex.cmd", posix)).toEqual({
        command: "/home/a&b/codex.cmd",
        args: ["app-server"],
      });
    });
  },
);

/**
 * The preset a turn runs under, and who gets to choose it.
 *
 * Two rows, differing only in what the worker's own launch names, each run under
 * an environment asking for the other preset. The environment is this process's
 * own, inherited by the worker the way every child inherits one, and it decides
 * nothing: a launch that names no preset runs the ordinary one — which is every
 * ordinary session, and equally a launch a caller wrote for an agent of its own
 * naming, since a host states nothing about the preset for either — and the
 * member a diagnosis's sandbox-prefixed factory writes is what reaches the
 * full-access preset, because that diagnosis's outer sandbox already owns the
 * checkout restriction.
 *
 * The assertion is what the App Server was asked for, because that is the only
 * statement that decides what the backend may do.
 */
describe(
  "Tier CB — the preset a worker's turn runs under",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    const ORDINARY = {
      approvalPolicy: "on-request",
      approvalsReviewer: "auto_review",
      sandboxPolicy: {
        type: "workspaceWrite",
        writableRoots: [],
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      },
    };
    const FULL_ACCESS = {
      approvalPolicy: "never",
      approvalsReviewer: "user",
      sandboxPolicy: { type: "dangerFullAccess" },
    };

    for (const [name, ambient, turns, expected] of [
      // A launch naming no preset, under an environment that asks for the
      // diagnostic one. Nothing about the launch says "diagnosis", so nothing
      // about the turn does either.
      [
        "a launch that names none, under an ambient full-access value",
        CODEX_AGENT_MODE.diagnostic,
        [],
        ORDINARY,
      ],
      // The launch a diagnosis writes, under an environment asking for the
      // archive's ordinary mode instead.
      [
        "the launch a diagnosis names, under an ambient ordinary value",
        "agent",
        ["diagnostic"],
        FULL_ACCESS,
      ],
    ] as const) {
      it(`CB12: ${name}`, function* () {
        const dir = yield* useTempDirectory("xmd-bridge-preset-");
        const host = join(dir, "codex.jsonl");
        const store = createAcpxSessionStore(dir);
        const registry = bridgedRegistry(
          dir,
          [`FAKE_CODEX_LOG=${host}`, `${CODEX_AGENT_MODE.variable}=${ambient}`],
          turns,
        );
        const runtime = createAcpRuntime({
          cwd: dir,
          sessionStore: carriedSessionStore(store, registry, "codex"),
          agentRegistry: registry,
          permissionMode: "approve-all",
          nonInteractivePermissions: "deny",
        });
        yield* ensure(() => until(runtime.shutdown()));
        const handle = yield* until(
          runtime.ensureSession({
            sessionKey: "bridged-preset",
            agent: "codex",
            mode: "persistent",
          }),
        );
        const turn = runtime.startTurn({
          handle,
          text: "say something",
          requestId: "preset",
          mode: "prompt",
        });
        for (const _event of yield* each(stream(turn.events))) {
          yield* each.next();
        }
        expect((yield* until(turn.result)).status).toBe("completed");

        const started = (yield* recorded(host)).filter(
          (message) => message["method"] === "turn/start",
        );
        expect(started.length).toBe(1);
        const params = Object(started[0]!["params"]);
        expect({
          approvalPolicy: params["approvalPolicy"],
          approvalsReviewer: params["approvalsReviewer"],
          sandboxPolicy: params["sandboxPolicy"],
        }).toEqual(expected);
      });
    }
  },
);
