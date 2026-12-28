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
import { useTempDirectory } from "@executablemd/test-support/temp";
import { writeTextFile } from "@effectionx/fs";
import { each, ensure, stream, until } from "effection";
import type { Operation } from "effection";
import { join } from "node:path";

import {
  carriedSessionStore,
  createAcpRuntime,
  launchesBridge,
  tagCarriedAgentArgv,
} from "../src/acpx-runtime.ts";
import type { AcpAgentRegistry, AcpRuntimeTurn, CarriedAgentLaunch } from "../src/acpx-runtime.ts";
import {
  adapterBridgeProgram,
  createEmbeddedAdapters,
  embeddedAdapterIdentities,
  isAdapterBridgeMode,
  overlaidAdapterRegistry,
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
        const answer = (): string => adapterBridgeProgram(launch(started), bridges(found));
        if (started === found) {
          expect(answer()).toBe("codex");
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
      ["__xmd-acp-bridge"],
    ]) {
      expect(() => adapterBridgeProgram(named, bridges(BUILD))).toThrow(
        "did not name a worker this build carries",
      );
    }
    expect(adapterBridgeProgram(launch(BUILD), bridges(BUILD))).toBe("codex");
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
