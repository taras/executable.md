/**
 * Tier TM — deferred first-turn materialization in the vendored ACPX
 * (packages/acp/vendor/acpx/PROVENANCE.md).
 *
 * A session opened for a first turn is occupancy: it names where a
 * conversation will live and asserts none. It becomes a conversation when the
 * backend accepts a turn, and only the adapter can say when that happened — so
 * the runtime waits for one exact signal and infers nothing from anything else.
 *
 * These speak real ACP to a real child. The agent command resolves to a fake
 * agent that answers JSON-RPC over stdio and emits whatever session updates the
 * case asks for, so what is proven is that the bytes an agent sent — or did not
 * send — decided what the store holds.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliRuntime } from "@executablemd/test-support/launch";
import {
  allSettled,
  ensure,
  race,
  sleep,
  spawn,
  suspend,
  until,
  useScope,
  withResolvers,
} from "effection";
import type { Operation } from "effection";
import { ensureDir, rm, writeTextFile } from "@effectionx/fs";
import { chmod } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";
import type { AgentPromptEvent } from "@executablemd/agent/api";
import { Agent } from "@executablemd/agent/api";
import { createAcpRuntime } from "../src/acpx-runtime.ts";
import { useAcpxProvider } from "../src/provider.ts";
import { retainedSession } from "../src/session-store.ts";
import type {
  AcpAgentRegistry,
  AcpRuntime,
  AcpRuntimeEvent,
  AcpRuntimeHandle,
  AcpRuntimeMaterialization,
  AcpRuntimeOptions,
  AcpSessionRecord,
  AcpSessionStore,
} from "../src/acpx-runtime.ts";

/** The one versioned key an adapter reports backend acceptance on. */
const SESSION_MATERIALIZATION_META = "executablemd.session-materialization/v1";

/** The request the fake agent sends behind an early marker; the answer proves the marker was routed. */
const ROUTED = "routed";

/**
 * A fake ACP agent, as a runtime-selected script.
 *
 * `XMD_TM_SCRIPT` is a JSON array of what it does when a prompt arrives, in
 * order: `accept` sends the acceptance marker, `chatter` sends an ordinary
 * `session_info_update` carrying a title and an unrelated `_meta` namespace,
 * `text` sends an agent message chunk, and `fail` answers the prompt with a
 * JSON-RPC error instead of a stop reason. `early-accept` sends the marker before
 * any prompt, once a `send-accept` file appears beside the agent, and then asks
 * the client something, so an answer means the marker was routed. Anything not
 * listed simply never happens, which is how a case asks for an adapter that
 * never signals.
 *
 * Every `session/new` answers with a fresh identity, so a run that resumed a
 * previous arrangement instead of creating one is visible as the old id.
 */
const AGENT_SOURCE = `#!/usr/bin/env ${cliRuntime() === "bun" ? "bun" : "node"}
const script = JSON.parse(process.env.XMD_TM_SCRIPT || '["accept","text"]');
let created = 0;
let sessionId = null;

function send(message) {
  process.stdout.write(JSON.stringify(message) + "\\n");
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function update(update) {
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } });
}

const accepted = {
  sessionUpdate: "session_info_update",
  _meta: { "${SESSION_MATERIALIZATION_META}": { state: "accepted" } },
};

function acceptWhenAsked() {
  const waiting = setInterval(() => {
    if (require("node:fs").existsSync("send-accept")) {
      clearInterval(waiting);
      update(accepted);
      send({ jsonrpc: "2.0", id: "${ROUTED}", method: "xmd/routed" });
    }
  }, 5);
}

let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  let index = buffer.indexOf("\\n");
  while (index >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    index = buffer.indexOf("\\n");
    if (line.trim().length > 0) {
      handle(JSON.parse(line));
    }
  }
});

function handle(request) {
  if (request.id === undefined || request.id === "${ROUTED}") {
    return;
  }
  if (request.method === "initialize") {
    reply(request.id, {
      protocolVersion: request.params?.protocolVersion ?? 1,
      agentCapabilities: { loadSession: false, promptCapabilities: {} },
      authMethods: [],
    });
    return;
  }
  if (request.method === "session/new") {
    created += 1;
    sessionId = "tm-" + process.pid + "-" + created;
    reply(request.id, { sessionId, ...(process.env.XMD_TM_NO_ID ? {} : { _meta: { agentSessionId: "agent-" + sessionId } }) });
    if (script.includes("early-accept")) {
      acceptWhenAsked();
    }
    return;
  }
  if (request.method === "session/prompt") {
    for (const step of script) {
      if (step === "accept") {
        update(accepted);
      } else if (step === "chatter") {
        update({
          sessionUpdate: "session_info_update",
          title: "a title nobody asked about",
          _meta: { somebodyElse: { state: "accepted" } },
        });
      } else if (step === "text") {
        update({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "the answer" },
        });
      } else if (step === "fail") {
        send({
          jsonrpc: "2.0",
          id: request.id,
          error: { code: -32000, message: "the backend refused this turn" },
        });
        return;
      }
    }
    reply(request.id, { stopReason: "end_turn" });
    return;
  }
  send({
    jsonrpc: "2.0",
    id: request.id,
    error: { code: -32601, message: "the fake agent does not implement " + request.method },
  });
}
`;

interface World {
  dir: string;
  agent: string;
  registry: AcpAgentRegistry;
  store: AcpSessionStore;
  /** Every record this store was asked to save, in the order it was asked. */
  saves: AcpSessionRecord[];
}

function* useWorld(): Operation<World> {
  const dir = path.join(os.tmpdir(), `xmd-tm-${randomUUID()}`);
  yield* ensureDir(dir);
  yield* ensure(() => rm(dir, { recursive: true, force: true }));

  const agent = path.join(dir, "fake-agent");
  yield* writeTextFile(agent, AGENT_SOURCE);
  yield* until(chmod(agent, 0o755));

  const records = new Map<string, AcpSessionRecord>();
  const saves: AcpSessionRecord[] = [];
  return {
    dir,
    agent,
    saves,
    registry: { resolve: () => agent, list: () => ["fake"] },
    store: {
      load: (id) => Promise.resolve(records.get(id)),
      save: (record) => {
        records.set(record.acpxRecordId, record);
        saves.push(structuredClone(record));
        return Promise.resolve();
      },
    },
  };
}

function runtimeFor(
  world: World,
  script: string[],
  options: Partial<AcpRuntimeOptions> = {},
): AcpRuntime {
  return createAcpRuntime({
    ...options,
    cwd: world.dir,
    sessionStore: world.store,
    agentRegistry: world.registry,
    permissionMode: "deny-all",
    nonInteractivePermissions: "deny",
    agentProcessEnv: { XMD_TM_SCRIPT: JSON.stringify(script) },
  });
}

function* openSession(
  world: World,
  runtime: AcpRuntime,
  sessionKey: string,
): Operation<AcpRuntimeHandle> {
  return yield* until(
    runtime.ensureSession({
      sessionKey,
      agent: "fake",
      mode: "persistent",
      cwd: world.dir,
      materialization: "first-turn-acceptance",
    }),
  );
}

interface TurnOutcome {
  events: AcpRuntimeEvent[];
  materialized: AcpRuntimeMaterialization | undefined;
  refusal: string | undefined;
  status: string;
}

/** One turn, driven to the end, reporting what it produced and what it settled. */
function* takeTurn(
  runtime: AcpRuntime,
  handle: AcpRuntimeHandle,
  text: string,
): Operation<TurnOutcome> {
  const turn = runtime.startTurn({
    handle,
    text,
    mode: "prompt",
    requestId: randomUUID(),
    timeoutMs: 20_000,
  });
  const settled = yield* until(
    turn.materialized.then(
      (value: AcpRuntimeMaterialization) => ({ value, refusal: undefined }),
      (error: unknown) => ({
        value: undefined,
        refusal: error instanceof Error ? error.message : String(error),
      }),
    ),
  );
  const events: AcpRuntimeEvent[] = [];
  const iterator = turn.events[Symbol.asyncIterator]();
  let next = yield* until(iterator.next());
  while (!next.done) {
    events.push(next.value);
    next = yield* until(iterator.next());
  }
  const result = yield* until(turn.result);
  return {
    events,
    materialized: settled.value,
    refusal: settled.refusal,
    status: result.status,
  };
}

/** Whether the record under this key is still occupancy rather than a conversation. */
function pending(world: World, sessionKey: string): Operation<boolean> {
  return (function* () {
    const record = yield* until(world.store.load(sessionKey));
    return record?.sessionMaterialization?.state === "pending";
  })();
}

function* assertedIdentity(world: World, sessionKey: string): Operation<string | undefined> {
  const record = yield* until(world.store.load(sessionKey));
  return record?.agentSessionId;
}

describe(
  "Tier TM — deferred first-turn materialization",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("TM1: a new session asserts nothing before a turn is accepted", function* () {
      const world = yield* useWorld();
      const runtime = runtimeFor(world, []);

      const handle = yield* openSession(world, runtime, "tm-new");

      // Occupancy: the key is taken and no conversation is named, on the
      // handle a caller could publish and in the record a host would read.
      expect(handle.agentSessionId).toBe(undefined);
      expect(yield* pending(world, "tm-new")).toBe(true);
      expect(yield* assertedIdentity(world, "tm-new")).toBe(undefined);
      yield* until(runtime.close({ handle, reason: "test" }));
    });

    it("TM2: acceptance promotes the record, and the save precedes the answer", function* () {
      const world = yield* useWorld();
      const runtime = runtimeFor(world, ["accept", "text"]);
      const handle = yield* openSession(world, runtime, "tm-accepted");

      const outcome = yield* takeTurn(runtime, handle, "hello");

      expect(outcome.refusal).toBe(undefined);
      expect(outcome.materialized?.agentSessionId).toBe(
        yield* assertedIdentity(world, "tm-accepted"),
      );
      expect(outcome.materialized?.agentSessionId).toMatch(/^agent-tm-/);
      expect(yield* pending(world, "tm-accepted")).toBe(false);
      // The identity the caller was answered with was already durable: a save
      // asserting it appears in the store's own log, and every save after the
      // promotion asserts it too.
      const promoted = world.saves.findIndex(
        (record) => record.agentSessionId === outcome.materialized?.agentSessionId,
      );
      expect(promoted).toBeGreaterThan(-1);
      expect(
        world.saves.slice(promoted).every((record) => record.sessionMaterialization === undefined),
      ).toBe(true);
      yield* until(runtime.close({ handle, reason: "test" }));
    });

    it("TM3: the marker is consumed, never published as an event", function* () {
      const world = yield* useWorld();
      const runtime = runtimeFor(world, ["accept", "chatter", "text"]);
      const handle = yield* openSession(world, runtime, "tm-quiet");

      const outcome = yield* takeTurn(runtime, handle, "hello");

      // Two `session_info_update`s were sent and one travels: the ordinary one.
      // So this is a claim about the marker rather than about session updates
      // being dropped.
      const infoUpdates = outcome.events.filter(
        (event) => (event as { tag?: string }).tag === "session_info_update",
      );
      expect(infoUpdates).toHaveLength(1);
      expect(JSON.stringify(outcome.events)).not.toContain(SESSION_MATERIALIZATION_META);
      // And it is not conversation either. The ordinary update's title reached
      // the record, and the marker left nothing behind at all.
      const record = yield* until(world.store.load("tm-quiet"));
      expect(record?.title).toBe("a title nobody asked about");
      expect(JSON.stringify(record)).not.toContain(SESSION_MATERIALIZATION_META);
      yield* until(runtime.close({ handle, reason: "test" }));
    });

    it("TM4: updates, text and a terminal result promote nothing", function* () {
      const world = yield* useWorld();
      // Everything an adapter does around a turn, and no acceptance: a
      // completed turn that produced an answer still says nothing about
      // whether the backend took it.
      const runtime = runtimeFor(world, ["chatter", "text"]);
      const handle = yield* openSession(world, runtime, "tm-silent");

      const outcome = yield* takeTurn(runtime, handle, "hello");

      expect(outcome.status).toBe("completed");
      expect(outcome.materialized).toBe(undefined);
      expect(outcome.refusal).toContain("materialization");
      expect(yield* pending(world, "tm-silent")).toBe(true);
      expect(yield* assertedIdentity(world, "tm-silent")).toBe(undefined);
      yield* until(runtime.close({ handle, reason: "test" }));
    });

    it("TM5: a turn that failed before acceptance leaves the record occupancy", function* () {
      const world = yield* useWorld();
      const runtime = runtimeFor(world, ["chatter", "fail"]);
      const handle = yield* openSession(world, runtime, "tm-failed");

      const outcome = yield* takeTurn(runtime, handle, "hello");

      expect(outcome.status).toBe("failed");
      expect(outcome.materialized).toBe(undefined);
      expect(yield* pending(world, "tm-failed")).toBe(true);
      expect(yield* assertedIdentity(world, "tm-failed")).toBe(undefined);
      yield* until(runtime.close({ handle, reason: "test" }));
    });

    it("TM6: the next ensure creates fresh backend state, never the unaccepted one", function* () {
      const world = yield* useWorld();
      const first = runtimeFor(world, ["chatter"]);
      const opened = yield* openSession(world, first, "tm-retry");
      yield* takeTurn(first, opened, "hello");
      const abandoned = (yield* until(world.store.load("tm-retry")))?.acpSessionId;
      yield* until(first.close({ handle: opened, reason: "test" }));

      const retry = runtimeFor(world, ["accept", "text"]);
      const again = yield* openSession(world, retry, "tm-retry");
      const outcome = yield* takeTurn(retry, again, "again");

      // A record still marked pending is never reused: this session was
      // created, not resumed, so its ACP session is a different one.
      expect((yield* until(world.store.load("tm-retry")))?.acpSessionId).not.toBe(abandoned);
      expect(outcome.refusal).toBe(undefined);
      expect(yield* pending(world, "tm-retry")).toBe(false);
      expect(yield* assertedIdentity(world, "tm-retry")).toBe(outcome.materialized?.agentSessionId);
      yield* until(retry.close({ handle: again, reason: "test" }));
    });

    it("TM7: a session that already asserts one is satisfied at once", function* () {
      const world = yield* useWorld();
      const runtime = runtimeFor(world, ["accept", "text"]);
      const handle = yield* openSession(world, runtime, "tm-second");
      yield* takeTurn(runtime, handle, "hello");
      const asserted = yield* assertedIdentity(world, "tm-second");

      // The second turn never signals. It does not have to: this says the
      // session no longer awaits its first accepted turn, not that this turn
      // was accepted.
      const quiet = runtimeFor(world, ["text"]);
      const again = yield* until(
        quiet.ensureSession({
          sessionKey: "tm-second",
          agent: "fake",
          mode: "persistent",
          cwd: world.dir,
        }),
      );
      const outcome = yield* takeTurn(quiet, again, "more");

      expect(outcome.refusal).toBe(undefined);
      expect(outcome.materialized?.agentSessionId).toBe(asserted);
      yield* until(runtime.close({ handle, reason: "test" }));
      yield* until(quiet.close({ handle: again, reason: "test" }));
    });

    it("TM8: a held promotion gates the barrier and finalization's asserting save", function* () {
      const world = yield* useWorld();
      const runtime = runtimeFor(world, ["accept", "text"]);
      const handle = yield* openSession(world, runtime, "tm-held");
      const entered = withResolvers<void>();
      const release = withResolvers<void>();
      const scope = yield* useScope();
      const save = world.store.save;
      world.store.save = (record) =>
        scope.run(function* () {
          if (record.agentSessionId !== undefined) {
            entered.resolve();
            yield* release.operation;
          }
          yield* until(save(record));
        });
      yield* ensure(function* () {
        release.resolve();
        yield* until(runtime.close({ handle, reason: "test" }));
      });
      const turn = runtime.startTurn({ handle, text: "hello", mode: "prompt", requestId: "held" });
      let materialized = false;
      turn.materialized.then(
        () => {
          materialized = true;
        },
        () => {},
      );
      yield* entered.operation;
      yield* until(turn.promptStarted);
      expect(materialized).toBe(false);
      expect(yield* pending(world, "tm-held")).toBe(true);
      expect(yield* assertedIdentity(world, "tm-held")).toBe(undefined);
      release.resolve();
      const accepted = yield* until(turn.materialized);
      yield* until(turn.result);
      expect(yield* assertedIdentity(world, "tm-held")).toBe(accepted.agentSessionId);
      expect(world.saves.at(-1)?.sessionMaterialization).toBe(undefined);
    });

    it("TM9: a rejected promotion cannot be overwritten by finalization", function* () {
      const world = yield* useWorld();
      const runtime = runtimeFor(world, ["accept", "text"]);
      const handle = yield* openSession(world, runtime, "tm-refused-save");
      const save = world.store.save;
      world.store.save = (record) =>
        record.agentSessionId === undefined
          ? save(record)
          : Promise.reject(new Error("promotion write refused"));
      const turn = runtime.startTurn({
        handle,
        text: "hello",
        mode: "prompt",
        requestId: "refused-save",
      });
      const [promotion] = yield* allSettled([until(turn.materialized)]);
      expect(promotion.ok).toBe(false);
      if (!promotion.ok) {
        expect(promotion.error.message).toBe("promotion write refused");
      }
      yield* until(turn.result);
      expect(yield* pending(world, "tm-refused-save")).toBe(true);
      expect(yield* assertedIdentity(world, "tm-refused-save")).toBe(undefined);
      yield* until(runtime.close({ handle, reason: "test" }));
    });

    it("TM10: cancellation before dispatch leaves non-asserting occupancy", function* () {
      const world = yield* useWorld();
      const runtime = runtimeFor(world, ["accept", "text"]);
      const handle = yield* openSession(world, runtime, "tm-cancel");
      const cancellation = new AbortController();
      cancellation.abort();
      const turn = runtime.startTurn({
        handle,
        text: "hello",
        mode: "prompt",
        requestId: "cancel",
        signal: cancellation.signal,
      });
      const [promotion] = yield* allSettled([until(turn.materialized)]);
      expect(promotion.ok).toBe(false);
      expect((yield* until(turn.result)).status).toBe("cancelled");
      expect(yield* pending(world, "tm-cancel")).toBe(true);
      expect(yield* assertedIdentity(world, "tm-cancel")).toBe(undefined);
      yield* until(runtime.close({ handle, reason: "test" }));
    });

    it("TM11: provider cancellation joins accepted promotion before releasing ownership", function* () {
      const world = yield* useWorld();
      const entered = withResolvers<void>();
      const release = withResolvers<void>();
      const halting = withResolvers<void>();
      const halted = withResolvers<void>();
      const scope = yield* useScope();
      const save = world.store.save;
      world.store.save = (record) =>
        scope.run(function* () {
          if (record.agentSessionId !== undefined) {
            entered.resolve();
            yield* release.operation;
          }
          yield* until(save(record));
        });
      const runtimes: AcpRuntime[] = [];
      let mappings = 0;
      yield* ensure(function* () {
        release.resolve();
        for (const runtime of runtimes) {
          if (runtime.shutdown) {
            yield* until(runtime.shutdown());
          }
        }
      });
      const task = yield* spawn(function* () {
        const provider = yield* useAcpxProvider(
          { defaultAgent: "fake", permissionMode: "deny-all" },
          {
            sessionStore: world.store,
            nativeAdapters: {
              fake: {
                launcher: "fake",
                identity: "provider-returned",
                acceptance: "first-turn-acceptance",
                resume: () => [],
              },
            },
            agentRegistry: world.registry,
            advertiseNativeLaunch: [],
            advertiseClientNativeAttachment: [],
            *agentCwd() {
              return world.dir;
            },
            createRuntime(options) {
              const runtime = createAcpRuntime({
                ...options,
                agentProcessEnv: { XMD_TM_SCRIPT: JSON.stringify(["accept", "text"]) },
              });
              runtimes.push(runtime);
              return runtime;
            },
            sessions: {
              *requestSession() {
                return { sessionKey: "tm-provider-release", cwd: world.dir, state: "new" };
              },
              *recordSessionIdentity() {
                mappings++;
              },
            },
          },
        );
        yield* Agent.around({
          *agent([name]) {
            return yield* provider.agent(name);
          },
        });
        const session = yield* provider.session("review");
        const subscription = yield* provider.promptStream("hello", { agent: "fake", session });
        while (!(yield* subscription.next()).done) {}
        yield* suspend();
      });
      yield* entered.operation;
      const stopping = yield* spawn(function* () {
        halting.resolve();
        yield* task.halt();
        halted.resolve();
      });
      yield* halting.operation;
      const endedBeforeRelease = yield* race([
        (function* () {
          yield* halted.operation;
          return true;
        })(),
        (function* () {
          yield* sleep(250);
          return false;
        })(),
      ]);
      const pendingBeforeRelease = yield* pending(world, "tm-provider-release");
      const identityBeforeRelease = yield* assertedIdentity(world, "tm-provider-release");
      release.resolve();
      yield* stopping;
      const record = yield* until(world.store.load("tm-provider-release"));
      const savedAtTeardown = structuredClone(world.saves);
      yield* sleep(250);

      expect(endedBeforeRelease).toBe(false);
      expect(pendingBeforeRelease).toBe(true);
      expect(identityBeforeRelease).toBe(undefined);
      expect(mappings).toBe(0);
      expect(record?.agentSessionId).toBe(`agent-${record?.acpSessionId}`);
      expect(record?.sessionMaterialization).toBe(undefined);
      expect(record?.closed).toBe(true);
      expect(JSON.stringify(record?.messages)).toContain("the answer");
      expect(world.saves).toEqual(savedAtTeardown);
    });

    it("TM14: acceptance reported before a turn begins is not held for that turn", function* () {
      const world = yield* useWorld();
      const submitting = withResolvers<void>();
      const routed = withResolvers<void>();
      const release = withResolvers<void>();
      const scope = yield* useScope();
      const save = world.store.save;
      world.store.save = (record) =>
        scope.run(function* () {
          if (record.messages.length > 0) {
            submitting.resolve();
            yield* release.operation;
          }
          yield* until(save(record));
        });
      const runtime = runtimeFor(world, ["early-accept", "text"], {
        onAcpMessage(direction, message) {
          if (direction === "outbound" && "id" in message && message.id === ROUTED) {
            routed.resolve();
          }
        },
      });
      const handle = yield* openSession(world, runtime, "tm-early");
      const turning = yield* spawn(() => takeTurn(runtime, handle, "hello"));

      // The runtime holds updates back while it saves the submission, and
      // routes them once the turn exists. The marker lands inside that window.
      yield* submitting.operation;
      yield* writeTextFile(path.join(world.dir, "send-accept"), "");
      yield* routed.operation;
      release.resolve();
      const outcome = yield* turning;

      expect(outcome.status).toBe("completed");
      expect(outcome.materialized).toBe(undefined);
      expect(yield* pending(world, "tm-early")).toBe(true);
      expect(yield* assertedIdentity(world, "tm-early")).toBe(undefined);
      yield* until(runtime.close({ handle, reason: "test" }));
    });
  },
);

describe(
  "standard ACP and declared acceptance",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const agent of ["fake", "strong", "codex"]) {
      it(`first-turn guarantees follow the ${agent} adapter declaration`, function* () {
        const world = yield* useWorld();
        let mappings = 0;
        const provider = yield* useAcpxProvider(
          { defaultAgent: agent, permissionMode: "deny-all" },
          {
            sessionStore: world.store,
            agentRegistry: { ...world.registry, list: () => [agent] },
            advertiseNativeLaunch: [],
            advertiseClientNativeAttachment: [],
            nativeAdapters: {
              strong: {
                launcher: "strong",
                identity: "provider-returned",
                acceptance: "first-turn-acceptance",
                resume: () => [],
              },
            },
            *agentCwd() {
              return world.dir;
            },
            createRuntime(options) {
              return createAcpRuntime({
                ...options,
                agentProcessEnv: { XMD_TM_SCRIPT: '["text"]', XMD_TM_NO_ID: "1" },
              });
            },
            sessions: {
              *requestSession() {
                return { sessionKey: "guarantees", cwd: world.dir, state: "new" };
              },
              *recordSessionIdentity(_details, identity) {
                const record = yield* until(world.store.load("guarantees"));
                expect(record?.acpSessionId).toBe(identity.acpSessionId);
                expect(identity.agentSessionId).toBe(undefined);
                expect(record?.sessionMaterialization).toBe(undefined);
                mappings++;
              },
            },
          },
        );
        yield* Agent.around({
          *agent([name]) {
            return yield* provider.agent(name);
          },
        });
        const session = yield* provider.session("review");
        const events: AgentPromptEvent[] = [];
        const [outcome] = yield* allSettled([
          (function* () {
            const replies = yield* provider.promptStream("hello", { agent, session });
            let next = yield* replies.next();
            while (!next.done) {
              expect(mappings).toBe(1);
              events.push(next.value);
              next = yield* replies.next();
            }
            expect(next.value).toBe("the answer");
          })(),
        ]);
        if (agent === "fake") {
          expect(outcome.ok).toBe(true);
          expect(events.map((event) => event.type)).toEqual(["started", "text_delta", "terminal"]);
          expect(events.at(-1)).toMatchObject({ status: "completed", stopReason: "end_turn" });
          expect(session.agentSessionId).toBe(undefined);
          expect((yield* retainedSession(world.store, "guarantees"))?.acpSessionId).toBeDefined();
        } else {
          expect(outcome.ok).toBe(false);
          expect(events).toEqual([]);
          expect(mappings).toBe(0);
          expect(yield* pending(world, "guarantees")).toBe(true);
          expect((yield* retainedSession(world.store, "guarantees"))?.acpSessionId).toBe(undefined);
        }
      });
    }
  },
);
