/**
 * Tier AP — ACPX provider tests (specs/acp-client-spec.md §ACPX provider).
 *
 * Drives the provider through its dependencies with a scriptable fake runtime:
 * no agent process ever starts.
 */
import { join } from "node:path";
import { realpath, rename, symlink } from "node:fs/promises";
import process from "node:process";
import { hostClaudeExecutable, hostCodexExecutable } from "@executablemd/runtime";
import { readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { createAcpRuntime } from "../src/acpx-runtime.ts";
import { AGENT_SOURCE, STANDARD_AGENT_SOURCE, world } from "./released-peer.ts";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  allSettled,
  ensure,
  race,
  scoped,
  sleep,
  spawn,
  until,
  useScope,
  withResolvers,
} from "effection";
import type { Operation } from "effection";
import { Config } from "@executablemd/core";
import { Agent, claimsConfiguration, sessionOf } from "@executablemd/agent/api";
import type { ConfigureAgentSession } from "@executablemd/agent/api";
import { readPromptDiagnostic } from "@executablemd/agent/host";
import { openSessionRequest } from "../../agent/src/session-request.ts";
import { createSessionSetupOwner } from "../../agent/src/session-setup.ts";
import type {
  AgentLaunchRequest,
  AgentPromptEvent,
  AgentLaunchCoordinator,
  ProviderSessionConfiguration,
  PromptOptions,
  Session,
  SessionConfiguration,
  PromptUsage,
  UsageBuild,
} from "@executablemd/agent/api";
import {
  AcpxSessionPolicyError,
  createAcpxProvider,
  createPartitionedAcpxProvider,
  useAcpxProvider,
} from "../src/provider.ts";
import { TOOL_PERMISSION_REFUSED } from "../src/permission-bridge.ts";
import type {
  AcpxSessionRequest,
  AcpxSessionIdentity,
  AcpxSessionDetails,
  AcpxSessionPolicy,
} from "../src/provider.ts";
import { useRouteSlot } from "../../test-agent/src/route-slot.ts";
import { useSerialQueues } from "../src/serial-queue.ts";
import type { AcpxProvider, ProbeCapableRuntime } from "../src/provider.ts";
import { deriveSessionKey } from "../src/session-key.ts";
import {
  choice,
  createFakeRuntime,
  makeCoordinator,
  group,
  makeRecord,
  makeRegistry,
  makeStore,
  selector,
  useFlatWorld,
  useGitWorld,
} from "./helpers.ts";
import type {
  AcpRuntimeEnsureInput,
  AcpPermissionRequest,
  AcpRuntimeEvent,
  AcpRuntimeTurnResult,
} from "../src/acpx-runtime.ts";
import type { CoordinatorHarness, FakeRuntimeHarness } from "./helpers.ts";
import type { NativeAdapter } from "../src/native-launch.ts";

const CWD = "/work";

/**
 * Install the provider, and hand back the coordinator it was installed with.
 *
 * Returning it is what lets a case say a session is configured: the coordinator
 * is the authority the provider asks, so a suite states a configuration there
 * rather than putting one on a value the provider would read.
 */
function* installProvider(harness: FakeRuntimeHarness, strong = false): Operation<CoordinatorLog> {
  yield* useFlatWorld(CWD);
  const coordinator = stubCoordinator();
  const factory = createAcpxProvider({
    createRuntime: harness.create,
    sessionStore: makeStore(),
    nativeAdapters: strong
      ? {
          scribe: {
            launcher: "scribe",
            identity: "provider-returned",
            acceptance: "first-turn-acceptance",
            resume: () => [],
          },
        }
      : {},
    agentRegistry: makeRegistry({ scribe: "scribe-cmd", other: "other-cmd" }),
  });
  yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, coordinator);
  return coordinator;
}

function* collectPrompt(
  content: string,
  options?: PromptOptions,
  events: AgentPromptEvent[] = [],
): Operation<{ events: AgentPromptEvent[]; close: string }> {
  return yield* scoped(function* () {
    const stream = yield* Agent.operations.prompt(content, options);
    const subscription = yield* stream;
    let next = yield* subscription.next();
    while (!next.done) {
      events.push(next.value);
      next = yield* subscription.next();
    }
    return { events, close: next.value };
  });
}

describe("Tier AP — ACPX provider", () => {
  it("forwards ordered prompt images to the ACPX turn", function* () {
    const harness = createFakeRuntime();
    yield* installProvider(harness);
    const images = [
      { mediaType: "image/png", data: "iVBORw0KGgo=" },
      { mediaType: "image/png", data: "iVBORw0KGgoA" },
    ] satisfies NonNullable<PromptOptions["images"]>;

    yield* collectPrompt("Compare the images", { images });

    expect(harness.turns).toHaveLength(1);
    expect(harness.turns[0]?.input.text).toBe("Compare the images");
    expect(harness.turns[0]?.input.attachments).toEqual(images);
  });

  it("workflow-role controls refuse retained sessions that lack their creation settings", function* () {
    const key = deriveSessionKey("scribe-cmd", CWD);
    const controls = {
      env: { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" },
      disallowedTools: ["ScheduleWakeup"],
    };
    for (const compatible of [false, true]) {
      yield* scoped(function* () {
        yield* useFlatWorld(CWD);
        const harness = createFakeRuntime();
        const record = makeRecord("scribe-cmd", CWD);
        if (compatible) {
          record.acpx = {
            session_options: { env: controls.env, disallowed_tools: controls.disallowedTools },
          };
        }
        const factory = createAcpxProvider({
          createRuntime: harness.create,
          sessionStore: makeStore({ [key]: record }),
          agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
          newSessionOptions: controls,
        });
        yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());
        let failure: unknown;
        try {
          yield* collectPrompt("continue the original assignment");
        } catch (error) {
          failure = error;
        }
        expect(harness.turns.length).toBe(compatible ? 1 : 0);
        if (!compatible) {
          expect(harness.ensureCalls).toEqual([]);
          expect(failure).toBeInstanceOf(AcpxSessionPolicyError);
        } else {
          expect(failure).toBeUndefined();
        }
      });
    }
  });

  it("1039 A3: a message-only upstream failure supplies no inferred diagnosis", function* () {
    const harness = createFakeRuntime();
    harness.script({ result: { status: "failed", error: { message: "Internal error" } } });
    yield* installProvider(harness);
    const { events } = yield* collectPrompt("do once");
    const terminal = events.find((event) => event.type === "terminal");
    expect(terminal?.error?.message).toBe("Internal error");
    expect(terminal?.error?.cause).toBe(undefined);
    expect(
      terminal?.error && Reflect.get(terminal.error, "executablemd.agent.prompt-diagnostic"),
    ).toEqual({
      provider: "acp",
      operation: "session/prompt",
      stage: "runtime-turn",
      requestId: harness.turns[0].turn.requestId,
    });
    expect(harness.turns).toHaveLength(1);
  });

  it("1039 A1: runtime classification and actual request correlation survive mapping", function* () {
    const harness = createFakeRuntime();
    harness.script({
      result: {
        status: "failed",
        error: {
          message: "Internal error",
          code: "ADAPTER",
          detailCode: "REQUEST_REJECTED",
          retryable: false,
        },
      },
    });
    yield* installProvider(harness);
    const { events } = yield* collectPrompt("do once");
    const terminal = events.find((event) => event.type === "terminal");
    expect(terminal?.error?.message).toBe("Internal error");
    expect(
      terminal?.error && Reflect.get(terminal.error, "executablemd.agent.prompt-diagnostic"),
    ).toEqual({
      provider: "acp",
      operation: "session/prompt",
      stage: "runtime-turn",
      requestId: harness.turns[0].turn.requestId,
      code: "ADAPTER",
      detailCode: "REQUEST_REJECTED",
      retryable: false,
    });
    expect(harness.turns).toHaveLength(1);
  });

  it("AP1: a successful turn emits started, output deltas, terminal, and the close value", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      yield* installProvider(harness);
      const { events, close } = yield* collectPrompt("describe this repo");

      expect(events[0]).toMatchObject({ type: "started", agent: "scribe" });
      const started = events[0]!;
      if (started.type === "started") {
        expect(started.session.sessionKey).toBe(deriveSessionKey("scribe-cmd", CWD));
        expect(started.session.cwd).toBe(CWD);
      }
      const deltas = events.filter((event) => event.type === "text_delta");
      expect(deltas.map((event) => (event.type === "text_delta" ? event.text : ""))).toEqual([
        "hello ",
        "world",
      ]);
      expect(events.at(-1)).toMatchObject({ type: "terminal", status: "completed" });
      expect(close).toBe("hello world");

      expect(harness.ensureCalls[0]).toMatchObject({
        sessionKey: deriveSessionKey("scribe-cmd", CWD),
        agent: "scribe",
        mode: "persistent",
        cwd: CWD,
      });
      expect(harness.turns[0]!.input.text).toBe("describe this repo");
    });
  });

  it("keeps the logical name when a string-named Prompt's Session is reused", function* () {
    const harness = createFakeRuntime();
    yield* installProvider(harness);

    const first = yield* collectPrompt("first", { session: "coder" });
    const started = first.events[0];
    if (started?.type !== "started") {
      throw new Error("The string-named Prompt did not start");
    }
    expect(started.sessionName).toBe("coder");

    const other = yield* collectPrompt("separate conversation", { session: "reviewer" });
    expect(other.events[0]).toMatchObject({ type: "started", sessionName: "reviewer" });
    const unnamed = yield* collectPrompt("default conversation");
    expect(unnamed.events[0]).toMatchObject({ type: "started" });
    expect(unnamed.events[0]).not.toHaveProperty("sessionName");

    const reused = yield* collectPrompt("continue", { session: started.session });
    const resumed = reused.events[0];
    if (resumed?.type !== "started") {
      throw new Error("The Prompt using the returned Session did not start");
    }
    expect(resumed.session).toBe(started.session);
    expect(resumed.sessionName).toBe("coder");
  });

  it("AP2: a non-end_turn stop reason fails the turn but keeps partial text", function* () {
    const harness = createFakeRuntime();
    harness.script({
      events: [{ type: "text_delta", text: "partial", stream: "output" }],
      result: { status: "completed", stopReason: "max_tokens" },
    });
    yield* scoped(function* () {
      yield* installProvider(harness);
      const { events, close } = yield* collectPrompt("long request");
      expect(events.at(-1)).toMatchObject({
        type: "terminal",
        status: "failed",
        stopReason: "max_tokens",
      });
      expect(close).toBe("partial");
    });
  });

  /**
   * The provider bounds a prompt by what its caller asked for and by nothing
   * else. `Config.timeout` is the deadline for the whole run (§Config), so
   * inheriting it here would have bounded every prompt by it.
   */
  it("AP3: an explicit prompt timeout is forwarded, and nothing else supplies one", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      yield* Config.around({ timeout: () => 4_321, timeoutExec: () => 4_321 }, { at: "min" });
      yield* installProvider(harness);
      yield* collectPrompt("first", { timeout: 250 });
      yield* collectPrompt("second");
      expect(harness.turns[0]!.input.timeoutMs).toBe(250);
      expect(harness.turns[1]!.input.timeoutMs).toBe(undefined);
      expect(harness.createdOptions[0]!.timeoutMs).toBe(undefined);
    });
  });

  it("AP4: same-session prompts serialize; different sessions run concurrently", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    yield* scoped(function* () {
      yield* installProvider(harness);
      const first = yield* spawn(() => collectPrompt("one"));
      yield* sleep(10);
      expect(harness.turns.length).toBe(1);

      const second = yield* spawn(() => collectPrompt("two"));
      const elsewhere = yield* spawn(() => collectPrompt("three", { session: "separate" }));
      yield* sleep(10);
      // Same default session: "two" waits for the lock. Different
      // session: "three" starts immediately.
      expect(harness.turns.length).toBe(2);
      expect(harness.turns[1]!.input.text).toBe("three");

      harness.turns[0]!.finish([{ type: "text_delta", text: "done", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      const firstResult = yield* first;
      expect(firstResult.close).toBe("done");
      yield* second;
      yield* elsewhere;
      expect(harness.turns.length).toBe(3);
    });
  });

  it("AP12: permission routing registers the record's persisted session id, not stale handle state", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    const store = makeStore();
    yield* scoped(function* () {
      yield* useFlatWorld(CWD);
      const factory = createAcpxProvider({
        createRuntime: harness.create,
        sessionStore: store,
        agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
      });
      yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());

      // Simulate a prior turn's reconnect: the persisted record now
      // carries a replaced ACP session id that the handle predates.
      const sessionKey = deriveSessionKey("scribe-cmd", CWD);
      const record = makeRecord("scribe-cmd", CWD);
      record.acpxRecordId = `record:${sessionKey}`;
      record.acpSessionId = "replaced-id";
      store.records.set(record.acpxRecordId, record);

      const turn = yield* spawn(() => collectPrompt("during"));
      yield* sleep(20);
      const options = harness.createdOptions.find((created) => created.onPermissionRequest);
      expect(options).toBeDefined();
      const request: AcpPermissionRequest = {
        sessionId: "replaced-id",
        inferredKind: undefined,
        raw: {
          sessionId: "replaced-id",
          toolCall: { toolCallId: "call-1" },
          options: [{ optionId: "opt-reject", name: "Reject", kind: "reject_once" }],
        },
      };
      const signal = new AbortController().signal;
      const routed = yield* until(options!.onPermissionRequest!(request, { signal }));
      // Routed to the active prompt scope: the base policy denies.
      expect(routed).toEqual({ outcome: "selected", optionId: "opt-reject" });

      const stale = yield* until(
        options!.onPermissionRequest!(
          {
            ...request,
            sessionId: `backend:${sessionKey}`,
            raw: { ...request.raw, sessionId: `backend:${sessionKey}` },
          },
          { signal },
        ),
      );
      // The handle's pre-replacement id no longer routes.
      expect(stale).toEqual({ outcome: "cancel" });

      harness.turns[0]!.finish([{ type: "text_delta", text: "ok", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      yield* turn;
    });
  });

  it("AP13: a routed request reaches the scoped prompt policy; agentSessionId refreshes from the record", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    const store = makeStore();
    yield* scoped(function* () {
      yield* useFlatWorld(CWD);
      const factory = createAcpxProvider({
        createRuntime: harness.create,
        sessionStore: store,
        agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
      });
      yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());

      // The persisted record carries the authoritative ids after a
      // prior reconnect replaced both.
      const sessionKey = deriveSessionKey("scribe-cmd", CWD);
      const record = makeRecord("scribe-cmd", CWD);
      record.acpxRecordId = `record:${sessionKey}`;
      record.acpSessionId = "sid-2";
      record.agentSessionId = "agent-2";
      store.records.set(record.acpxRecordId, record);
      // A session that already exists, under the session key a prompt
      // resolves to. Without it this prompt would be constructing the session
      // rather than reconnecting to one, and there would be no earlier
      // conversation whose ids a reconnect could have replaced.
      const existing = makeRecord("scribe-cmd", CWD);
      existing.acpxRecordId = sessionKey;
      existing.acpSessionId = "sid-2";
      existing.agentSessionId = "agent-2";
      store.records.set(sessionKey, existing);

      const started = withResolvers<Session>();
      const promptTask = yield* spawn(() =>
        scoped(function* () {
          // A scoped prompt policy (as <ApproveAll> installs).
          yield* Agent.around(
            {
              *requestPermission([request]) {
                return { outcome: "selected", optionId: request.options[0]!.optionId };
              },
            },
            { at: "min" },
          );
          const stream = yield* Agent.operations.prompt("go");
          const subscription = yield* stream;
          let next = yield* subscription.next();
          while (!next.done) {
            if (next.value.type === "started") {
              started.resolve(next.value.session);
            }
            next = yield* subscription.next();
          }
        }),
      );

      const session = yield* started.operation;
      // Point 4: the public Session metadata refreshed from the record.
      expect(session.agentSessionId).toBe("agent-2");

      const options = harness.createdOptions.find((created) => created.onPermissionRequest);
      const request: AcpPermissionRequest = {
        sessionId: "sid-2",
        inferredKind: undefined,
        raw: {
          sessionId: "sid-2",
          toolCall: { toolCallId: "call-1" },
          options: [{ optionId: "opt-allow", name: "Allow", kind: "allow_once" }],
        },
      };
      const routed = yield* until(
        options!.onPermissionRequest!(request, { signal: new AbortController().signal }),
      );
      // The scoped policy — not ACPX's mode resolver — decided.
      expect(routed).toEqual({ outcome: "selected", optionId: "opt-allow" });

      harness.turns[0]!.finish([{ type: "text_delta", text: "ok", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      yield* promptTask;
    });
  });

  it("AP17: a reconnect that changes the record's session id (A→B) still routes to the scope", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    const store = makeStore();
    yield* scoped(function* () {
      yield* useFlatWorld(CWD);
      const factory = createAcpxProvider({
        createRuntime: harness.create,
        sessionStore: store,
        agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
      });
      yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());

      const sessionKey = deriveSessionKey("scribe-cmd", CWD);
      const record = makeRecord("scribe-cmd", CWD);
      record.acpxRecordId = `record:${sessionKey}`;
      record.acpSessionId = "id-A";
      record.agentSessionId = "agent-A";
      store.records.set(record.acpxRecordId, record);

      const prompt = yield* spawn(() =>
        scoped(function* () {
          yield* Agent.around(
            {
              *requestPermission([request]) {
                return { outcome: "selected", optionId: request.options[0]!.optionId };
              },
            },
            { at: "min" },
          );
          const stream = yield* Agent.operations.prompt("go");
          const subscription = yield* stream;
          let next = yield* subscription.next();
          while (!next.done) {
            next = yield* subscription.next();
          }
        }),
      );
      yield* sleep(20);

      // ACPX reconnected mid-turn and checkpointed the record with a new
      // ACP session id (and agent session id).
      record.acpSessionId = "id-B";
      record.agentSessionId = "agent-B";

      const options = harness.createdOptions.find((created) => created.onPermissionRequest);
      const request = (sessionId: string): AcpPermissionRequest => ({
        sessionId,
        inferredKind: undefined,
        raw: {
          sessionId,
          toolCall: { toolCallId: "call-1" },
          options: [{ optionId: "opt-allow", name: "Allow", kind: "allow_once" }],
        },
      });
      const abort = new AbortController().signal;

      // The new id B refreshes the registration and reaches the scoped
      // policy.
      const routedB = yield* until(
        options!.onPermissionRequest!(request("id-B"), { signal: abort }),
      );
      expect(routedB).toEqual({ outcome: "selected", optionId: "opt-allow" });

      // The stale id A no longer routes.
      const staleA = yield* until(
        options!.onPermissionRequest!(request("id-A"), { signal: abort }),
      );
      expect(staleA).toEqual({ outcome: "cancel" });

      harness.turns[0]!.finish([{ type: "text_delta", text: "ok", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      yield* prompt;
    });
  });

  it("AP14: prompts from different cwds that resolve to the same session serialize", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    const store = makeStore();
    const cwdRef = { value: "/repo" };
    yield* scoped(function* () {
      yield* useGitWorld(cwdRef, "/repo");
      const factory = createAcpxProvider({
        createRuntime: harness.create,
        sessionStore: store,
        agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
      });
      yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());

      // Pre-seed the repo-root session so the walk from a subdir reuses it.
      const rootKey = deriveSessionKey("scribe-cmd", "/repo");
      const rootRecord = makeRecord("scribe-cmd", "/repo");
      rootRecord.acpxRecordId = `record:${rootKey}`;
      store.records.set(rootKey, rootRecord);

      // Prompt A from the repo root.
      const a = yield* spawn(() => collectPrompt("from-root"));
      yield* sleep(10);
      expect(harness.turns.length).toBe(1);

      // Prompt B from a subdir — resolves (nearest existing) to the same
      // root session key, so it SERIALIZES behind A.
      cwdRef.value = "/repo/sub";
      const b = yield* spawn(() => collectPrompt("from-subdir"));
      yield* sleep(10);
      expect(harness.turns.length).toBe(1);
      expect(harness.ensureCalls.every((call) => call.sessionKey === rootKey)).toBe(true);

      harness.turns[0]!.finish([{ type: "text_delta", text: "one", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      yield* a;
      yield* sleep(10);
      expect(harness.turns.length).toBe(2);
      harness.turns[1]!.finish([{ type: "text_delta", text: "two", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      yield* b;
    });
  });

  it("AP15: A2 waits for A1 without holding the global route slot, so B1 starts", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    yield* scoped(function* () {
      yield* useFlatWorld(CWD);
      const routeQueue = yield* useSerialQueues();
      // A single global route queue models test-agent's route slot; if
      // it were held while a prompt waited on the session queue, B1
      // could not enter its own routed section.
      const factory = createAcpxProvider({
        createRuntime: harness.create,
        sessionStore: makeStore(),
        agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
        withSessionRoute: (_context, op) => routeQueue.withSlot("route", op),
      });
      yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());

      const a1 = yield* spawn(() => collectPrompt("a1"));
      yield* sleep(10);
      expect(harness.turns.length).toBe(1);

      // A2 — same default session — queues on the session slot.
      const a2 = yield* spawn(() => collectPrompt("a2"));
      // B1 — different session — must start immediately, proving A2 is
      // NOT holding the global route slot while it waits.
      const b1 = yield* spawn(() => collectPrompt("b1", { session: "other" }));
      yield* sleep(10);
      expect(harness.turns.length).toBe(2);
      expect(harness.turns[1]!.input.text).toBe("b1");

      harness.turns[0]!.finish([{ type: "text_delta", text: "x", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      yield* a1;
      yield* sleep(10);
      // A2 now admitted.
      expect(harness.turns.some((turn) => turn.input.text === "a2")).toBe(true);
      for (const turn of harness.turns) {
        if (!turn.cancelled) {
          turn.finish([], { status: "completed", stopReason: "end_turn" });
        }
      }
      yield* a2;
      yield* b1;
    });
  });

  it("AP16: an explicit session() waits on the same session queue as an active turn", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    yield* scoped(function* () {
      yield* installProvider(harness);
      const order: string[] = [];

      const turn = yield* spawn(() => collectPrompt("turn"));
      yield* sleep(10);
      expect(harness.turns.length).toBe(1);

      const sessionCall = yield* spawn(function* () {
        yield* Agent.operations.session();
        order.push("session-resolved");
      });
      yield* sleep(10);
      // session() is blocked behind the active turn's session slot.
      expect(order).toEqual([]);

      harness.turns[0]!.finish([{ type: "text_delta", text: "done", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      yield* turn;
      yield* sessionCall;
      // …and returns once the turn releases the slot (not held for the
      // surrounding scope).
      expect(order).toEqual(["session-resolved"]);
    });
  });

  it("AP11: a prompt halted while queued never blocks the session queue", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    yield* scoped(function* () {
      yield* installProvider(harness);
      const first = yield* spawn(() => collectPrompt("one"));
      yield* sleep(10);
      expect(harness.turns.length).toBe(1);

      // Queued behind "one", then halted before ever being granted.
      const abandoned = yield* spawn(() => collectPrompt("two"));
      yield* sleep(10);
      yield* abandoned.halt();

      harness.turns[0]!.finish([{ type: "text_delta", text: "done", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      yield* first;

      // The old withResolvers chain deadlocked here: the halted
      // request's link never resolved.
      const third = yield* collectPrompt("three");
      expect(third.close).toBe("hello world");
      expect(harness.turns.length).toBe(2);
    });
  });

  it("AP5: halting a prompt mid-turn cancels its ACPX turn", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    yield* scoped(function* () {
      yield* installProvider(harness);
      const task = yield* spawn(() => collectPrompt("interrupted"));
      yield* sleep(10);
      expect(harness.turns.length).toBe(1);
      yield* task.halt();
      expect(harness.turns[0]!.cancelled).toBe(true);
    });
  });

  it("AP6: a completed turn is never cancelled afterward", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      yield* installProvider(harness);
      yield* collectPrompt("finishes normally");
      expect(harness.turns[0]!.cancelled).toBe(false);
    });
  });

  it("AP7: teardown closes each distinct handle; close failures throw from the provider scope", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      yield* installProvider(harness);
      yield* collectPrompt("hello");
    });
    expect(harness.closeCalls.length).toBe(1);

    const failing = createFakeRuntime();
    failing.closeFailure = new Error("close exploded");
    let thrown: unknown;
    try {
      yield* scoped(function* () {
        yield* installProvider(failing);
        yield* collectPrompt("one");
        yield* collectPrompt("two", { session: "second" });
      });
    } catch (error) {
      thrown = error;
    }
    expect(failing.closeCalls.length).toBe(2);
    expect(thrown).toBeInstanceOf(AggregateError);
    if (thrown instanceof AggregateError) {
      expect(thrown.message).toBe("agent provider teardown failed");
      expect(thrown.errors.length).toBe(2);
    }
  });

  it("AP8: availability uses doctor(); failures throw and successes are cached", function* () {
    const harness = createFakeRuntime();
    harness.doctorReports.push({
      ok: false,
      code: "ACP_BACKEND_UNAVAILABLE",
      message: "scribe not installed",
      details: ["agent=scribe"],
    });
    yield* scoped(function* () {
      yield* installProvider(harness);
      let thrown: unknown;
      try {
        yield* Agent.operations.agent("scribe");
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      if (thrown instanceof Error) {
        expect(thrown.message).toContain("ACP_BACKEND_UNAVAILABLE");
        expect(thrown.message).toContain("scribe not installed");
      }

      // The failed probe is not cached; the next probe succeeds and is.
      expect(yield* Agent.operations.agent("scribe")).toBe("scribe");
      expect(yield* Agent.operations.agent("scribe")).toBe("scribe");
      expect(harness.doctorCalls).toBe(2);
    });
  });

  it("AP10: sibling provider states are fully independent", function* () {
    const first = createFakeRuntime();
    const second = createFakeRuntime();
    yield* useFlatWorld(CWD);

    function* installState(harness: FakeRuntimeHarness): Operation<AcpxProvider> {
      const state = yield* useAcpxProvider(
        { defaultAgent: "scribe", permissionMode: "deny-all" },
        {
          createRuntime: harness.create,
          sessionStore: makeStore(),
          agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
        },
      );
      yield* Agent.around(
        {
          *agent([name], _next) {
            return yield* state.agent(name);
          },
          *session([option], _next) {
            return yield* state.session(option);
          },
          *prompt([content, options], _next) {
            return state.promptStream(content, options);
          },
        },
        { at: "min" },
      );
      return state;
    }

    yield* scoped(function* () {
      yield* installState(first);
      const { close } = yield* collectPrompt("first state");
      expect(close).toBe("hello world");
    });
    expect(first.closeCalls.length).toBe(1);
    expect(second.createdOptions.length).toBe(0);

    yield* scoped(function* () {
      yield* installState(second);
      yield* collectPrompt("second state");
    });
    // The sibling state probed and closed on its own: nothing was shared
    // with the first state's caches or teardown.
    expect(second.doctorCalls).toBe(1);
    expect(second.closeCalls.length).toBe(1);
    expect(first.closeCalls.length).toBe(1);
  });

  it("AP9: unknown, stale, or agent-mismatched sessions are rejected", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      yield* installProvider(harness);
      const stale: Session = { sessionKey: "xmd:v1:nope:0000000000000000:default", cwd: CWD };
      let unknownError: unknown;
      try {
        yield* collectPrompt("hi", { session: stale });
      } catch (error) {
        unknownError = error;
      }
      expect(unknownError).toBeInstanceOf(Error);
      if (unknownError instanceof Error) {
        expect(unknownError.message).toContain("unknown or stale agent session");
      }

      const session = yield* Agent.operations.session();
      let mismatchError: unknown;
      try {
        yield* collectPrompt("hi", { agent: "other", session });
      } catch (error) {
        mismatchError = error;
      }
      expect(mismatchError).toBeInstanceOf(Error);
      if (mismatchError instanceof Error) {
        expect(mismatchError.message).toContain("does not match session");
      }
    });
  });
});

/** What a partition owner holds: the public handle, and nothing more. */
interface Partition {
  handle: AcpxProvider;
  /** Deliberately answers with no partition, for the absence case. */
  absent(): AcpxProvider | undefined;
}

function* usePartition(harness: FakeRuntimeHarness): Operation<Partition> {
  const handle = yield* useAcpxProvider(
    { defaultAgent: "scribe", permissionMode: "deny-all" },
    {
      createRuntime: harness.create,
      sessionStore: makeStore(),
      agentRegistry: makeRegistry({ scribe: "scribe-cmd", other: "other-cmd" }),
    },
  );
  return { handle, absent: () => undefined };
}

/** A stand-in for what core delivers to an installed factory. */
interface CoordinatorLog extends AgentLaunchCoordinator {
  performed: number;
  refused: number;
  /**
   * Issue one use of this conversation, configured this way.
   *
   * The coordinator is the authority on what a routed session runs under, so a
   * suite that wants a configured operation asks for one here — exactly where a
   * real document installation issues it. What comes back is a distinct value
   * that unwraps to the same conversation, which is what makes two uses of one
   * session two things rather than one.
   */
  configure(session: Session, configuration: SessionConfiguration): Operation<Session>;
  /** Every exact session this provider registered, in order. */
  registered: Session[];
  /** What this provider declared it was building under, each time it asked. */
  activated: {
    provider: string;
    agentCommand: string;
    configuration: ProviderSessionConfiguration | undefined;
  }[];
  /**
   * Every provider turn this provider named, in the order it named them.
   *
   * Recorded as it arrived, unparsed. What the provider decided to associate is
   * exactly what a suite here is asking about, so reading it back through a
   * parser of this suite's own would be asking a different question.
   */
  checkpoints: unknown[];
}

/** The configuration marker an authentic use carries, which any copy of it also carries. */
const CONFIGURED_SESSION = Symbol.for("executablemd.agent.session.configured");

function stubCoordinator(): CoordinatorLog {
  // The real thing, not a stand-in: settling a session setup, registering how a
  // conversation is configured and minting the use are exactly what these cases
  // are about, so they run against the owner core creates rather than against a
  // second implementation of it that could be wrong in its own way.
  const owner = createSessionSetupOwner();
  // One operation per conversation, as a provider has: registering the same
  // session with two different ones is a refusal, and a provider that knows how
  // to configure a conversation knows it once.
  const applying = new Map<Session, ConfigureAgentSession>();
  const applyFor = (session: Session): ConfigureAgentSession => {
    const known = applying.get(session);
    if (known !== undefined) {
      return known;
    }
    // deno-lint-ignore require-yield
    const configure: ConfigureAgentSession = function* (asked) {
      return asked;
    };
    applying.set(session, configure);
    return configure;
  };
  const log: CoordinatorLog = {
    performed: 0,
    refused: 0,
    checkpoints: [],
    registered: [],
    activated: [],
    *configure(session, configuration) {
      // One use of a conversation this provider already issued, the way a
      // second configured `<Session>` naming it produces one.
      const issuance = openSessionRequest(undefined, undefined);
      issuance.configure(configuration);
      try {
        const setup = owner.setup(issuance.request);
        // Authorized first, like any provider's: this is standing in for a
        // second configured `<Session>` resolving through an installation, and
        // one that settled without asking would not be standing in for it.
        const authorized = yield* setup.activate("acpx", "stub-cmd");
        if (!authorized.ok) {
          throw authorized.error;
        }
        return yield* setup.finish(session, {
          kind: "existing",
          configure: applyFor(session),
        });
      } finally {
        issuance.close();
      }
    },
    sessionSetup: (request) => {
      const setup = owner.setup(request);
      return {
        ...(setup.sessionIdentity === undefined ? {} : { sessionIdentity: setup.sessionIdentity }),
        requestedModel: setup.requestedModel,
        agentSessionId: setup.agentSessionId,
        session: setup.session,
        // Through the genuine owner, like `finish`: this suite's provider work
        // is authorized by the same operation a conversation's requirement
        // would reach, so a provider that settled a setup it never activated
        // fails here rather than in production.
        *activate(provider, agentCommand, configuration) {
          log.activated.push({ provider, agentCommand, configuration });
          return yield* setup.activate(provider, agentCommand, configuration);
        },
        *finish(session, state) {
          log.registered.push(session);
          return yield* setup.finish(session, state);
        },
      };
    },
    sessionUse: (routed) => owner.read(routed),
    checkpoint: (_terminal, token) => {
      log.checkpoints.push(token);
    },
    // deno-lint-ignore require-yield
    *perform() {
      log.performed += 1;
    },
    // deno-lint-ignore require-yield
    *refuse() {
      log.refused += 1;
    },
  };
  return log;
}

/** A routed request's shape, for a dispatch that never reaches core. */
function fakeRequest(): AgentLaunchRequest {
  const request = {
    instructions: "You are the implementor.",
    agent: "scribe",
    cwd: CWD,
    additionalDirectories: [],
    permissionMode: "deny-all",
    with: () => request,
  };
  return request as AgentLaunchRequest;
}

/**
 * Install one partition-selecting factory, counting what it selected.
 *
 * The default selector answers with a partition this scope owns, which is the
 * ordinary case; a test that is about the selector supplies its own.
 */
function* installPartitioned(
  harness: FakeRuntimeHarness,
  options: { select?: () => AcpxProvider | undefined } = {},
): Operation<{ launchCoordinator: CoordinatorLog; selections: () => number }> {
  yield* useFlatWorld(CWD);
  const owned = options.select ? undefined : yield* usePartition(harness);
  let selections = 0;
  const factory = createPartitionedAcpxProvider(function* () {
    selections += 1;
    return options.select ? options.select() : owned!.handle;
  });
  const launchCoordinator = stubCoordinator();
  yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, launchCoordinator);
  return { launchCoordinator, selections: () => selections };
}

/**
 * Tier PT — one installed factory over isolated provider partitions
 * (issue-518-test-agent-provider-partition-architect-amendment.md).
 *
 * The provider has to be installed where the content it serves is projected, and
 * isolation has to be per `<Test>`. Both hold because installation and state
 * are different things: one factory is installed, and it selects which complete
 * provider state to act on for each dispatch.
 *
 * What that buys has to be paid for structurally, not by convention. A handle
 * is a way to reach work, never permission — so these ask what happens when the
 * selector answers with something this module never created, with a partition
 * its owner has already dismantled, or with nothing at all.
 */
/**
 * Tier SM — session requests and creation
 * (specs/acp-client-spec.md §Session lifecycle).
 *
 * A new `<Session>` names a session: it validates and pins where a logical
 * session will live and constructs nothing. The first consuming operation
 * chooses how it is constructed, and an ACP-first construction is not a
 * conversation until the backend accepts its first turn.
 *
 * What these ask is what the provider does around that boundary — what it does
 * not do before that session exists, what order it does things in once a turn
 * is accepted, and what it refuses.
 */
describe("Tier SM — session requests and creation", () => {
  it("SM1: a new Session constructs nothing at all", function* () {
    const harness = createFakeRuntime();
    const store = makeStore();
    yield* scoped(function* () {
      yield* useFlatWorld(CWD);
      const factory = createAcpxProvider({
        createRuntime: harness.create,
        sessionStore: store,
        agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
      });
      yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());

      const session = yield* Agent.operations.session();

      expect(session.sessionKey).toBe(deriveSessionKey("scribe-cmd", CWD));
      expect(session.cwd).toBe(CWD);
      // The session request, and nothing else: no session was ensured, no handle exists,
      // no record was written, no turn was started, and nothing is asserted
      // about a conversation. The availability probe beside it is agent
      // resolution — it opens a disposable runtime of its own and touches no
      // session.
      expect(harness.ensureCalls).toEqual([]);
      expect(harness.handleIds).toEqual([]);
      expect(harness.turns).toEqual([]);
      expect([...store.records.keys()]).toEqual([]);
      expect(session.agentSessionId).toBe(undefined);
    });
  });

  it("SM2: the same value comes back, and a copy of it is refused", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      yield* installProvider(harness, true);
      const session = yield* Agent.operations.session();

      // The exact value, so a document that pinned it around a body is holding
      // the thing this provider will admit.
      expect(yield* Agent.operations.session()).toBe(session);

      // A structural copy carrying the same key was issued by nobody, and
      // provenance is the object rather than the string inside it.
      let refused: Error | undefined;
      try {
        yield* collectPrompt("go", { session: { ...session } });
      } catch (error) {
        refused = error as Error;
      }

      expect(refused?.message).toContain("must come from this provider's session()");
      expect(harness.ensureCalls).toEqual([]);
    });
  });

  it("SM3: the first prompt ensures and starts a turn through one handle", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      yield* installProvider(harness, true);
      const session = yield* Agent.operations.session();

      yield* collectPrompt("go", { session });

      // One ensure, and the turn went through the handle that ensure answered
      // with — not a second one opened between them.
      expect(harness.handleIds).toHaveLength(1);
      expect(harness.turns).toHaveLength(1);
      expect(harness.turns[0]!.input.handle.runtimeSessionName).toBe(harness.handleIds[0]);
      // Deferred, so the record ACPX wrote is occupancy rather than an
      // assertion.
      expect(harness.ensureCalls[0]!.materialization).toBe("first-turn-acceptance");
      // And nothing closed in between.
      expect(harness.closeCalls).toEqual([]);
    });
  });

  it("SM4: acceptance promotes before the host mapping, and a turn is never remapped", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      const log = yield* installStrictProvider(harness);
      const session = yield* Agent.operations.session();

      // Named, and nothing retained: a key is occupied and no conversation is
      // named, so the host has nothing to map yet.
      expect(log.requests).toHaveLength(1);
      expect(log.recorded).toEqual([]);
      expect(harness.ensureCalls).toEqual([]);

      yield* collectPrompt("first", { session });

      expect(session.identity).toEqual({
        kind: "acpx.agentSessionId",
        value: `agent-session:${WORKFLOW_SESSION_KEY}`,
      });
      expect(Object.isFrozen(session.identity)).toBe(true);
      expect(log.recorded).toHaveLength(1);
      expect(log.recorded[0]!.agentSessionId).toBe(`agent-session:${WORKFLOW_SESSION_KEY}`);

      // A second turn continues the conversation the first established: it
      // neither creates it again nor maps it again.
      yield* collectPrompt("second", { session });

      expect(harness.turns).toHaveLength(2);
      expect(log.recorded).toHaveLength(1);
      expect(log.requests).toHaveLength(1);
    });
  });

  it("SM5: a first turn nobody accepted retains nothing, and stays pending", function* () {
    const harness = createFakeRuntime();
    harness.script({ accepted: false });
    yield* scoped(function* () {
      const log = yield* installStrictProvider(harness);
      const session = yield* Agent.operations.session();

      let raised: Error | undefined;
      try {
        yield* collectPrompt("first", { session });
      } catch (error) {
        raised = error as Error;
      }

      expect(raised).toBeInstanceOf(Error);
      // No mapping, no identity on the value the document holds, and the
      // provider's own record still says it is awaiting one.
      expect(log.recorded).toEqual([]);
      expect(session.agentSessionId).toBe(undefined);
      expect(session.identity).toBe(undefined);
      expect(log.store.records.get(WORKFLOW_SESSION_KEY)?.agentSessionId).toBe(undefined);
      expect(log.store.records.get(WORKFLOW_SESSION_KEY)?.sessionMaterialization?.state).toBe(
        "pending",
      );

      // The same pending value retries and establishes once.
      yield* collectPrompt("again", { session });

      expect(harness.ensureCalls).toHaveLength(2);
      expect(log.recorded).toHaveLength(1);
      expect(session.agentSessionId).toBe(`agent-session:${WORKFLOW_SESSION_KEY}`);
    });
  });

  it("SM6: acceptance followed by a failed turn preserves the existing session", function* () {
    const harness = createFakeRuntime();
    harness.script({
      events: [{ type: "text_delta", text: "partial", stream: "output" }],
      result: { status: "failed", error: { message: "the model gave up" } },
    });
    yield* scoped(function* () {
      const log = yield* installStrictProvider(harness);
      const session = yield* Agent.operations.session();

      let raised: Error | undefined;
      let events: AgentPromptEvent[] = [];
      try {
        events = (yield* collectPrompt("first", { session })).events;
      } catch (error) {
        raised = error as Error;
      }

      // Acceptance is the boundary, not successful terminal text: the backend
      // took this turn, so the conversation exists whatever the turn then did.
      // How the failure reaches the reader is Tier AP's question; that it did
      // is this one's premise.
      const failed =
        raised !== undefined ||
        events.some((event) => event.type === "terminal" && event.status !== "completed");
      expect(failed).toBe(true);
      expect(session.identity).toEqual({
        kind: "acpx.agentSessionId",
        value: `agent-session:${WORKFLOW_SESSION_KEY}`,
      });
      const saved = session.identity;
      expect(log.recorded).toHaveLength(1);
      expect(log.store.records.get(WORKFLOW_SESSION_KEY)?.sessionMaterialization).toBe(undefined);

      // And the next prompt continues it rather than constructing a second one.
      yield* collectPrompt("second", { session });

      expect(session.identity).toEqual(saved);
      expect(log.recorded).toHaveLength(1);
      expect(harness.ensureCalls).toHaveLength(1);
      expect(harness.turns).toHaveLength(2);
    });
  });

  it("SM7: concurrent first prompts construct one session between them", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      const log = yield* installStrictProvider(harness);
      const session = yield* Agent.operations.session();

      const first = yield* spawn(() => collectPrompt("one", { session }));
      const second = yield* spawn(() => collectPrompt("two", { session }));
      yield* first;
      yield* second;

      // One backend creation, one retained identity, and two turns in the
      // conversation it established.
      expect(harness.ensureCalls.filter((call) => call.materialization !== undefined)).toHaveLength(
        1,
      );
      expect(log.recorded).toHaveLength(1);
      expect(harness.turns).toHaveLength(2);
    });
  });

  it("SM9: a mapping that failed after the promotion leaves one canonical assertion", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      const log = yield* installStrictProvider(harness, { refuseFirstRetention: true });
      const session = yield* Agent.operations.session();

      let raised: Error | undefined;
      const events: AgentPromptEvent[] = [];
      try {
        yield* collectPrompt("first", { session }, events);
      } catch (error) {
        raised = error as Error;
      }

      // The pre-commit window: the provider's own record was promoted and
      // asserts a conversation, and the host never recorded what it is.
      expect(raised?.message).toContain("could not retain this session");
      expect(session.identity).toBe(undefined);
      expect(events.filter((event) => event.type === "started")).toEqual([]);
      const asserted = log.store.records.get(WORKFLOW_SESSION_KEY)?.agentSessionId;
      expect(asserted).toBe(`agent-session:${WORKFLOW_SESSION_KEY}`);
      expect(log.store.records.get(WORKFLOW_SESSION_KEY)?.sessionMaterialization).toBe(undefined);

      // The next attachment meets that one assertion, commits it, and creates
      // nothing in its place.
      yield* collectPrompt("again", { session });

      expect(log.recorded.map((identity) => identity.agentSessionId)).toEqual([asserted, asserted]);
      expect(log.store.records.get(WORKFLOW_SESSION_KEY)?.agentSessionId).toBe(asserted);
      expect([...log.store.records.keys()]).toEqual([WORKFLOW_SESSION_KEY]);
    });
  });

  it("SM8: a value from a torn-down provider reaches no session state", function* () {
    const harness = createFakeRuntime();
    let escaped: Session | undefined;
    yield* scoped(function* () {
      yield* installProvider(harness, true);
      escaped = yield* Agent.operations.session();
    });

    yield* scoped(function* () {
      yield* installProvider(createFakeRuntime());
      let refused: Error | undefined;
      try {
        yield* collectPrompt("go", { session: escaped });
      } catch (error) {
        refused = error as Error;
      }
      expect(refused?.message).toContain("must come from this provider's session()");
    });
  });
});

describe("Tier PT — partitioned provider installation", () => {
  it("PT1: the selector runs afresh for every dispatch", function* () {
    // Never cached across calls: a partition selected once and reused would
    // make the second `<Test>` act on the first one's sessions.
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      const { selections } = yield* installPartitioned(harness);

      // Counted as growth rather than as totals: `session()` resolves an agent
      // on its way, and that is a dispatch too. What matters is that no call
      // reuses a partition chosen by an earlier one.
      const grew: number[] = [];
      let seen = 0;
      const since = () => {
        const grown = selections() - seen;
        seen = selections();
        return grown;
      };

      yield* Agent.operations.agent("scribe");
      grew.push(since());
      yield* Agent.operations.session("one");
      grew.push(since());
      yield* collectPrompt("hello");
      grew.push(since());

      expect(grew.every((count) => count > 0)).toBe(true);
    });
  });

  it("PT2: constructing a prompt stream selects nothing", function* () {
    // Selection belongs inside subscription, with the rest of a turn's work. A
    // stream nobody subscribed to has chosen no state and started nothing.
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      const { selections } = yield* installPartitioned(harness);

      const stream = yield* Agent.operations.prompt("held", {});
      expect(stream).toBeDefined();

      expect(selections()).toBe(0);
      expect(harness.ensureCalls).toEqual([]);
    });
  });

  it("PT3: no current partition refuses, and never falls back to another", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      // A second, perfectly usable partition exists. Absence must not quietly
      // become "some other test's state".
      const spare = yield* usePartition(harness);
      yield* installPartitioned(harness, { select: () => spare.absent() });

      let refused: Error | undefined;
      try {
        yield* Agent.operations.session("one");
      } catch (error) {
        refused = error instanceof Error ? error : new Error(String(error));
      }

      expect(refused?.message).toContain("no agent provider partition");
      expect(harness.ensureCalls).toEqual([]);
    });
  });

  it("PT4: no handle reflection can build authorizes anything", function* () {
    // Shape is not identity, and neither is reflection. Each of these is
    // everything a holder of a live handle can produce from it, and none of
    // them reaches the state behind it.
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      const real = yield* usePartition(harness);
      const live = real.handle;

      const forgeries: Record<string, () => AcpxProvider> = {
        // Rebuilt from the operations it offers.
        structural: () => ({
          agent: (name) => live.agent(name),
          session: (option, configuration) => live.session(option, configuration),
          options: (agent, request) => live.options(agent, request),
          promptStream: (content, options) => live.promptStream(content, options),
        }),
        // Every own property descriptor, on the same prototype: the closest
        // copy reflection can make of the object itself.
        descriptors: () =>
          Object.create(
            Object.getPrototypeOf(live),
            Object.getOwnPropertyDescriptors(live),
          ) as AcpxProvider,
        // Built on the prototype alone, so every method is the real one.
        prototype: () => Object.create(Object.getPrototypeOf(live)) as AcpxProvider,
        // Delegating to a live handle for everything a reader can see.
        delegating: () => Object.create(live) as AcpxProvider,
      };

      for (const [shape, build] of Object.entries(forgeries)) {
        yield* scoped(function* () {
          yield* installPartitioned(harness, { select: () => build() });

          let refused: Error | undefined;
          try {
            yield* Agent.operations.session("one");
          } catch (error) {
            refused = error instanceof Error ? error : new Error(String(error));
          }

          expect([
            shape,
            refused?.message?.includes("not a live agent provider partition"),
          ]).toEqual([shape, true]);
        });
      }
      // Refused before provider work, every time.
      expect(harness.ensureCalls).toEqual([]);
    });
  });

  it("PT5: a partition its owner dismantled can no longer be selected", function* () {
    const harness = createFakeRuntime();
    const closed = yield* scoped(function* () {
      const partition = yield* usePartition(harness);
      return partition.handle;
    });

    yield* scoped(function* () {
      yield* installPartitioned(harness, { select: () => closed });

      let refused: Error | undefined;
      try {
        yield* Agent.operations.session("one");
      } catch (error) {
        refused = error instanceof Error ? error : new Error(String(error));
      }

      expect(refused?.message).toContain("not a live agent provider partition");
      expect(harness.ensureCalls).toEqual([]);
    });
  });

  it("PT6: reflection over a handle finds no state and no launch", function* () {
    // The embedder surface is the non-authoritative half. There is no launch on
    // it to call and no way to read one out of it, so holding a partition and
    // holding a request still adds up to nothing.
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      const partition = yield* usePartition(harness);
      const handle = partition.handle;

      // Nothing of its own at all: the state lives in a private field, which
      // appears in no key list and no descriptor.
      expect(Reflect.ownKeys(handle)).toEqual([]);
      expect(Object.getOwnPropertySymbols(handle)).toEqual([]);
      expect(Object.values(Object.getOwnPropertyDescriptors(handle))).toEqual([]);

      // The callable surface, wherever it lives, is the four public
      // operations. `options` joined them with #828: inspecting what an agent
      // advertises reaches no session state and coordinates nothing, so it
      // belongs on the embedder surface beside the other three.
      const surface: string[] = [];
      for (
        let target: object | null = Object.getPrototypeOf(handle);
        target && target !== Object.prototype;
        target = Object.getPrototypeOf(target)
      ) {
        for (const key of Reflect.ownKeys(target)) {
          if (key !== "constructor") {
            surface.push(String(key));
          }
        }
      }
      expect(surface.sort()).toEqual(["agent", "options", "promptStream", "session"]);
      expect("launch" in handle).toBe(false);

      // The class is reachable through the instance, as every class is. What it
      // does not carry is a way in: no resolver, and a constructor that refuses
      // anyone holding a state of their own.
      const constructor = Object.getPrototypeOf(handle).constructor as new (
        ...args: unknown[]
      ) => unknown;
      expect(Reflect.ownKeys(constructor).sort()).toEqual(["length", "name", "prototype"]);
      let built: unknown;
      let refused: Error | undefined;
      try {
        built = new constructor(Symbol("admit"), { launch: () => {} });
      } catch (error) {
        refused = error instanceof Error ? error : new Error(String(error));
      }
      expect(built).toBe(undefined);
      expect(refused?.message).toContain("created by the provider that owns its state");
    });
  });

  it("PT7: a launch reaches the selected partition through the installed factory", function* () {
    // The other direction, and the one the whole shape exists for: the factory
    // core installed is what pairs a routed request with its coordinator, and the
    // work lands on whichever partition was selected for that dispatch.
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      const { launchCoordinator, selections } = yield* installPartitioned(harness);

      yield* Agent.operations.launch(fakeRequest());

      expect(selections()).toBe(1);
      expect(launchCoordinator.performed).toBe(1);
    });
  });
});

/**
 * Tier WAP — the strict workflow Agent profile
 * (specs/acp-client-spec.md §Workflow Agent profile).
 *
 * The profile is the provider's own dependencies, so these drive it exactly as
 * the Deno workflow host composes it: a host-decided working directory, no MCP
 * servers, an empty requested tool set, and a permission path the public Agent
 * chain does not reach. The contextual cwd is a Workspace root throughout,
 * because "the Agent never sees it" is the property under test.
 */

/** The logical Workspace root a workflow document's contextual cwd answers with. */
const WORKSPACE = "/workspace";

/** The runtime's own directory: provider-owned, and not a checkout. */
const HOST_DIR = "/runs/sessions/host";

/** One logical session's directory, as the host decides it. */
const SESSION_DIR = "/runs/sessions/cwd/8f2a";

const WORKFLOW_SESSION_KEY = "xmd:workflow:v1:run:acpx:scribe-cmd:default";

const INSTRUCTIONS = "You have no native tool permissions here.";

/** The ACP session id a seeded record routes a permission request under. */
const ACP_SESSION_ID = "acp-session-workflow";

interface StrictHarness {
  /** Every session request the profile was asked for, in order. */
  requests: AcpxSessionRequest[];
  /** Every identity the provider retained, in order. */
  recorded: AcpxSessionIdentity[];
  /** Public permission decisions the authored policy was asked for. */
  consulted: number;
  /** The ACPX store behind the provider, so a test can seed a record. */
  store: ReturnType<typeof makeStore>;
}

function* installStrictProvider(
  harness: FakeRuntimeHarness,
  options: {
    requestSession?: () => Operation<AcpxSessionDetails>;
    /** Fail the first retention, as a host interrupted before its commit does. */
    refuseFirstRetention?: boolean;
  } = {},
): Operation<StrictHarness> {
  const store = makeStore();
  const log: StrictHarness = { requests: [], recorded: [], consulted: 0, store };
  yield* useFlatWorld(WORKSPACE);
  const sessions: AcpxSessionPolicy = {
    *requestSession(request) {
      log.requests.push(request);
      if (options.requestSession) {
        return yield* options.requestSession();
      }
      return { sessionKey: WORKFLOW_SESSION_KEY, cwd: SESSION_DIR, state: "new" };
    },
    // deno-lint-ignore require-yield
    *recordSessionIdentity(_details, identity) {
      log.recorded.push(identity);
      if (options.refuseFirstRetention && log.recorded.length === 1) {
        throw new Error("the run could not retain this session");
      }
    },
  };
  const factory = createAcpxProvider({
    createRuntime: harness.create,
    sessionStore: store,
    nativeAdapters: {
      scribe: {
        launcher: "scribe",
        identity: "provider-returned",
        acceptance: "first-turn-acceptance",
        resume: () => [],
      },
    },
    agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
    // deno-lint-ignore require-yield
    agentCwd: function* () {
      return HOST_DIR;
    },
    mcpServers: [],
    newSessionOptions: { allowedTools: [], systemPrompt: INSTRUCTIONS },
    permissions: "strict",
    sessions,
  });
  yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());
  // An authored approve-all scope, installed the way `<ApproveAll>` installs
  // one. Under this profile it must reach no decision at all.
  yield* Agent.around({
    // deno-lint-ignore require-yield
    *requestPermission([request]) {
      log.consulted += 1;
      const allow = request.options.find((option) => option.kind === "allow_once");
      return allow === undefined
        ? { outcome: "cancelled" }
        : { outcome: "selected", optionId: allow.optionId };
    },
  });
  return log;
}

/**
 * Route a permission request to the turn on `sessionKey`.
 *
 * The bridge routes by the ACP session id the run's persisted record carries, so
 * a test that wants a request delivered seeds that record — exactly as ACPX
 * checkpoints one before running a prompt.
 */
function seedRoutedRecord(store: ReturnType<typeof makeStore>, sessionKey: string, cwd: string) {
  const record = makeRecord("scribe-cmd", cwd);
  record.acpxRecordId = `record:${sessionKey}`;
  record.acpSessionId = ACP_SESSION_ID;
  store.records.set(record.acpxRecordId, record);
}

/** One permission request an adapter makes, carrying material a refusal must not echo. */
function toolRequest(sessionId: string, marker: string): AcpPermissionRequest {
  return {
    sessionId,
    inferredKind: undefined,
    raw: {
      sessionId,
      toolCall: {
        toolCallId: "call-1",
        title: `read ${marker}`,
        rawInput: { command: `cat ${marker}`, path: marker },
      },
      options: [
        { optionId: "opt-allow", name: "Allow", kind: "allow_once" },
        { optionId: "opt-reject", name: "Reject", kind: "reject_once" },
      ],
    },
  };
}

describe("Tier WAP — strict workflow Agent profile", () => {
  it("WAP1: the runtime and every session are created with the host's own empty directory, no MCP and no tools", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      const log = yield* installStrictProvider(harness);
      yield* collectPrompt("summarize the retained work");

      const created = harness.createdOptions.find((options) => options.onPermissionRequest);
      expect(created?.cwd).toBe(HOST_DIR);
      expect(created?.mcpServers).toEqual([]);
      expect(created?.permissionMode).toBe("deny-all");
      expect(created?.nonInteractivePermissions).toBe("deny");

      expect(harness.ensureCalls).toHaveLength(1);
      expect(harness.ensureCalls[0]).toMatchObject({
        sessionKey: WORKFLOW_SESSION_KEY,
        agent: "scribe",
        mode: "persistent",
        cwd: SESSION_DIR,
      });
      // The empty array is the statement, so omission is not equivalent to it.
      expect(harness.ensureCalls[0]!.sessionOptions?.allowedTools).toEqual([]);
      expect(harness.ensureCalls[0]!.sessionOptions?.systemPrompt).toBe(INSTRUCTIONS);

      // The host named the session; nothing walked the contextual directory.
      expect(log.requests).toEqual([
        { agentName: "scribe", agentCommand: "scribe-cmd", session: undefined },
      ]);
      expect(log.recorded).toEqual([
        {
          agentSessionId: `agent-session:${WORKFLOW_SESSION_KEY}`,
          acpxRecordId: `record:${WORKFLOW_SESSION_KEY}`,
          acpSessionId: `backend:${WORKFLOW_SESSION_KEY}`,
        },
      ]);

      // No Workspace or caller path reaches the provider at all.
      const inputs = JSON.stringify({
        created: harness.createdOptions.map((options) => options.cwd),
        ensured: harness.ensureCalls,
        turns: harness.turns.map((turn) => turn.input),
      });
      expect(inputs).not.toContain(WORKSPACE);
    });
  });

  it("WAP2: a native permission request is denied and fails the turn, whatever the document approved", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    yield* scoped(function* () {
      const log = yield* installStrictProvider(harness);
      seedRoutedRecord(log.store, WORKFLOW_SESSION_KEY, SESSION_DIR);
      const prompt = yield* spawn(() => collectPrompt("inspect the repository"));
      yield* sleep(20);

      const created = harness.createdOptions.find((options) => options.onPermissionRequest);
      const decision = yield* until(
        created!.onPermissionRequest!(toolRequest(ACP_SESSION_ID, "SECRET_PATH"), {
          signal: new AbortController().signal,
        }),
      );
      // A rejection where ACP offered one, and never the allow the authored
      // policy would have selected.
      expect(decision).toEqual({ outcome: "reject_once" });
      // The public chain is not consulted: there is no permission to widen.
      expect(log.consulted).toBe(0);

      // The adapter carries on regardless and reports success.
      harness.turns[0]!.finish([{ type: "text_delta", text: "done", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      const { events } = yield* prompt;
      const terminal = events.at(-1);
      expect(terminal).toMatchObject({ type: "terminal", status: "failed" });
      const failure = terminal?.type === "terminal" ? terminal.error : undefined;
      expect(failure?.message).toBe(TOOL_PERMISSION_REFUSED);
      expect(failure?.name).toBe("AgentToolPermissionRefused");
    });
  });

  it("WAP3: a completed, failed or cancelled turn finishes its turn and its handle", function* () {
    const exits = [
      { name: "completed", result: { status: "completed", stopReason: "end_turn" } },
      { name: "failed", result: { status: "completed", stopReason: "max_tokens" } },
      { name: "cancelled", result: { status: "cancelled" } },
    ] as const;
    for (const exit of exits) {
      const harness = createFakeRuntime();
      harness.script({ result: exit.result });
      yield* scoped(function* () {
        yield* installStrictProvider(harness);
        const session = yield* Agent.operations.session();
        yield* collectPrompt(`turn that ends ${exit.name}`, { session });
        expect(session.identity).toEqual({
          kind: "acpx.agentSessionId",
          value: `agent-session:${WORKFLOW_SESSION_KEY}`,
        });
        // The turn's own finalizers ran with the prompt's scope, before this.
        expect(harness.turns).toHaveLength(1);
      });
      // Provider teardown closed the handle it opened, on every exit.
      expect(harness.closeCalls.map((handle) => handle.sessionKey)).toEqual([WORKFLOW_SESSION_KEY]);
    }
  });

  it("WAP3: an interrupted turn is cancelled and its handle still closes", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    yield* scoped(function* () {
      yield* installStrictProvider(harness);
      const session = yield* Agent.operations.session();
      const prompt = yield* spawn(() => collectPrompt("a turn nobody waits for", { session }));
      yield* sleep(20);
      const saved = session.identity;
      expect(saved).toEqual({
        kind: "acpx.agentSessionId",
        value: `agent-session:${WORKFLOW_SESSION_KEY}`,
      });
      yield* prompt.halt();
      expect(session.identity).toBe(saved);
      expect(harness.turns[0]!.cancelled).toBe(true);
    });
    expect(harness.closeCalls.map((handle) => handle.sessionKey)).toEqual([WORKFLOW_SESSION_KEY]);
  });

  it("WAP4: the ordinary provider keeps the caller's directory, omits MCP and session restrictions, and routes permissions publicly", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    const store = makeStore();
    let consulted = 0;
    yield* scoped(function* () {
      yield* useFlatWorld(CWD);
      const factory = createAcpxProvider({
        createRuntime: harness.create,
        sessionStore: store,
        agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
      });
      yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());
      yield* Agent.around({
        // deno-lint-ignore require-yield
        *requestPermission([request]) {
          consulted += 1;
          const allow = request.options.find((option) => option.kind === "allow_once");
          return allow === undefined
            ? { outcome: "cancelled" }
            : { outcome: "selected", optionId: allow.optionId };
        },
      });
      const sessionKey = deriveSessionKey("scribe-cmd", CWD);
      seedRoutedRecord(store, sessionKey, CWD);
      const prompt = yield* spawn(() => collectPrompt("ordinary run"));
      yield* sleep(20);

      const created = harness.createdOptions.find((options) => options.onPermissionRequest);
      expect(created?.cwd).toBe(CWD);
      expect(created?.mcpServers).toBe(undefined);
      expect(harness.ensureCalls[0]!.cwd).toBe(CWD);
      expect(harness.ensureCalls[0]!.sessionOptions).toBe(undefined);

      const decision = yield* until(
        created!.onPermissionRequest!(toolRequest(ACP_SESSION_ID, "MARKER"), {
          signal: new AbortController().signal,
        }),
      );
      // The authored policy decided, which is what `xmd run` has always done.
      expect(consulted).toBe(1);
      expect(decision).toEqual({ outcome: "selected", optionId: "opt-allow" });

      harness.turns[0]!.finish([{ type: "text_delta", text: "ok", stream: "output" }], {
        status: "completed",
        stopReason: "end_turn",
      });
      const { events } = yield* prompt;
      expect(events.at(-1)).toMatchObject({ type: "terminal", status: "completed" });
    });
  });

  it("HR4: a host that cannot record an identity is refused rather than read as absent", function* () {
    const harness = createFakeRuntime();
    let asked = 0;
    // A whole host, declared as one, with the recording member taken off it
    // again. That is the untyped embedder this check is for: the type requires
    // both members, so the only way to be handed a half a host is from
    // somewhere the type never reached. Deleting the member is how the fixture
    // gets there without claiming an incomplete object is a policy.
    //
    // WAP4 is the other half of this pair — supplying no host at all is the
    // ordinary path, and it still creates and continues a directory-based
    // session with no host database.
    const incomplete: AcpxSessionPolicy = {
      // deno-lint-ignore require-yield
      *requestSession(): Operation<AcpxSessionDetails> {
        asked += 1;
        return { sessionKey: WORKFLOW_SESSION_KEY, cwd: SESSION_DIR, state: "new" };
      },
      // Removed below, before the provider is built. It throws rather than
      // doing nothing so that a fixture which failed to remove it would fail
      // this test instead of quietly passing as a host that records nothing.
      // deno-lint-ignore require-yield
      *recordSessionIdentity(): Operation<void> {
        throw new Error("this host was supposed to have lost its recording method");
      },
    };
    expect(Reflect.deleteProperty(incomplete, "recordSessionIdentity")).toBe(true);
    expect(Reflect.has(incomplete, "recordSessionIdentity")).toBe(false);

    let raised: Error | undefined;
    yield* scoped(function* () {
      yield* useFlatWorld(WORKSPACE);
      const factory = createAcpxProvider({
        createRuntime: harness.create,
        sessionStore: makeStore(),
        agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
        sessions: incomplete,
      });
      try {
        yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());
      } catch (error) {
        raised = error instanceof Error ? error : new Error(String(error));
      }
    });

    expect(raised).toBeInstanceOf(AcpxSessionPolicyError);
    expect(raised?.message).toContain("recordSessionIdentity()");
    // Before the host was asked anything, and before a runtime, a session or a
    // turn existed: a half a host is refused where it is supplied, not where it
    // would first have been needed.
    expect(asked).toBe(0);
    expect(harness.createdOptions).toEqual([]);
    expect(harness.ensureCalls).toEqual([]);
    expect(harness.turns).toEqual([]);
  });

  it("WAP5: a retained session this host cannot continue refuses before ACPX is contacted", function* () {
    const harness = createFakeRuntime();
    const refusal = new Error("this run's Agent session was established under a different policy");
    yield* scoped(function* () {
      yield* installStrictProvider(harness, {
        // deno-lint-ignore require-yield
        *requestSession() {
          throw refusal;
        },
      });
      // The refusal happens while the subscription is being established, so it
      // reaches the subscriber rather than arriving as a turn's outcome — which
      // is the point: there is no turn.
      let raised: Error | undefined;
      try {
        yield* collectPrompt("continue where we left off");
      } catch (error) {
        raised = error instanceof Error ? error : new Error(String(error));
      }
      expect(raised).toBe(refusal);
    });
    // Nothing was established and no turn started against a replacement.
    expect(harness.ensureCalls).toHaveLength(0);
    expect(harness.turns).toHaveLength(0);
  });

  it("WAP6: nothing the permission request carried appears in the failure", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    const marker = "/secrets/deploy-key";
    yield* scoped(function* () {
      const log = yield* installStrictProvider(harness);
      seedRoutedRecord(log.store, WORKFLOW_SESSION_KEY, SESSION_DIR);
      const prompt = yield* spawn(() => collectPrompt("look around"));
      yield* sleep(20);
      const created = harness.createdOptions.find((options) => options.onPermissionRequest);
      yield* until(
        created!.onPermissionRequest!(toolRequest(ACP_SESSION_ID, marker), {
          signal: new AbortController().signal,
        }),
      );
      harness.turns[0]!.finish([], { status: "completed", stopReason: "end_turn" });
      const { events } = yield* prompt;
      const terminal = events.at(-1);
      const failure = terminal?.type === "terminal" ? terminal.error : undefined;
      expect(failure?.message).toBe(TOOL_PERMISSION_REFUSED);
      expect(failure?.message).not.toContain(marker);
      expect(failure?.message).not.toContain("call-1");
      expect(failure?.stack ?? "").not.toContain(marker);
    });
  });
});

/**
 * Tier APC — which provider turn a completed Prompt was.
 *
 * The adapter puts that on the ACP response's own `_meta`, ACPX carries it out
 * unchanged, and this provider decides which of its keys mean something. What
 * these prove is that decision: the two adapter namespaces are recognized and
 * everything else in `_meta` is discarded, and a turn that did not succeed
 * names nothing however the adapter labelled it.
 *
 * The coordinator records what it was told, unparsed. It stands in for what core
 * delivers to an installed factory, which is the only way this provider can
 * state a checkpoint at all.
 */
describe("Tier APR — preparing an agent before it is probed", () => {
  it("APR1: prepareAgent runs before the availability probe, and only when an agent is resolved", function* () {
    const harness = createFakeRuntime();
    const order: string[] = [];
    yield* useFlatWorld(CWD);
    const factory = createAcpxProvider({
      createRuntime: (options) => {
        order.push(options.probeAgent === undefined ? "runtime" : "probe");
        return harness.create(options);
      },
      sessionStore: makeStore(),
      agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
      *prepareAgent(agentName: string) {
        order.push(`prepare:${agentName}`);
      },
    });
    yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, stubCoordinator());

    // Nothing yet: installing a provider resolves no agent.
    expect(order).toEqual([]);

    yield* Agent.operations.agent("scribe");

    // Preparation first. The probe spawns the agent's command, so a host that
    // has to put that command on disk must have done so by now — otherwise the
    // probe reports the agent unavailable for a reason that names the wrong
    // cause, and no amount of later preparation is reached.
    expect(order[0]).toBe("prepare:scribe");
    expect(order).toContain("probe");
    expect(order.indexOf("prepare:scribe")).toBeLessThan(order.indexOf("probe"));
  });
});

describe("Tier APC — Prompt checkpoint metadata", () => {
  function* run(
    result: AcpRuntimeTurnResult,
  ): Operation<{ checkpoints: unknown[]; events: AgentPromptEvent[] }> {
    const harness = createFakeRuntime();
    harness.script({ result });
    const launchCoordinator = stubCoordinator();
    yield* useFlatWorld(CWD);
    const factory = createAcpxProvider({
      createRuntime: harness.create,
      sessionStore: makeStore(),
      agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
    });
    yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, launchCoordinator);
    const { events } = yield* collectPrompt("hello");
    return { checkpoints: launchCoordinator.checkpoints, events };
  }

  function completed(meta: Record<string, unknown>): AcpRuntimeTurnResult {
    return { status: "completed", stopReason: "end_turn", _meta: meta };
  }

  it("APC1: the Codex namespace names an App Server turn", function* () {
    const { checkpoints } = yield* run(completed({ codex: { turnId: "turn-9" } }));

    expect(checkpoints).toEqual([
      { provider: "codex", kind: "app-server-turn-id", value: "turn-9" },
    ]);
  });

  it("APC2: the Claude namespace names an assistant message", function* () {
    const { checkpoints } = yield* run(
      completed({ claudeCode: { assistantMessageUuid: "msg-7" } }),
    );

    expect(checkpoints).toEqual([
      { provider: "claude", kind: "assistant-message-uuid", value: "msg-7" },
    ]);
  });

  it("APC3: metadata beside a recognized namespace is discarded", function* () {
    const { checkpoints } = yield* run(
      completed({
        codex: { turnId: "turn-9", usage: { input: 12 } },
        quota: { remaining: 4 },
        claudeCodeExtra: { assistantMessageUuid: "not-this" },
      }),
    );

    // Exactly the one thing this build recognizes, and nothing beside it. An
    // adapter's `_meta` is its own space, and reading an unfamiliar key as a
    // turn identity is how a run comes to continue from a point nobody named.
    expect(checkpoints).toEqual([
      { provider: "codex", kind: "app-server-turn-id", value: "turn-9" },
    ]);
  });

  it("APC4: metadata this build recognizes nothing in names no turn", function* () {
    const { checkpoints } = yield* run(
      completed({ quota: { remaining: 4 }, codex: { turn: "turn-9" } }),
    );

    expect(checkpoints).toEqual([]);
  });

  it("APC5: a value that is not a non-empty string names no turn", function* () {
    for (const turnId of ["", 7, null, { value: "turn-9" }, ["turn-9"]]) {
      const { checkpoints } = yield* run(completed({ codex: { turnId } }));
      expect({ turnId, checkpoints }).toEqual({ turnId, checkpoints: [] });
    }
  });

  it("APC6: two adapters claiming one turn name none of them", function* () {
    const { checkpoints } = yield* run(
      completed({
        codex: { turnId: "turn-9" },
        claudeCode: { assistantMessageUuid: "msg-7" },
      }),
    );

    // Two answers to which conversation this was, and no rule for choosing.
    // Naming neither leaves the Prompt unassociated, which is recoverable;
    // naming the wrong one is not.
    expect(checkpoints).toEqual([]);
  });

  it("APC7: a cancelled turn names no turn", function* () {
    const { checkpoints } = yield* run({ status: "cancelled", stopReason: "cancelled" });

    expect(checkpoints).toEqual([]);
  });

  it("APC8: a failed turn names no turn", function* () {
    const { checkpoints } = yield* run({ status: "failed", error: { message: "no" } });

    expect(checkpoints).toEqual([]);
  });

  it("APC9: a stop reason this host treats as failure names no turn", function* () {
    const { checkpoints, events } = yield* run({
      status: "completed",
      stopReason: "max_tokens",
      _meta: { codex: { turnId: "turn-9" } },
    });

    // ACP calls it completed; this host calls it a failed Prompt. A checkpoint
    // is a point a later run continues from, and there is no such point in a
    // turn the document is about to be told failed.
    expect(events.at(-1)).toMatchObject({ type: "terminal", status: "failed" });
    expect(checkpoints).toEqual([]);
  });
});

/**
 * Tier SC — configuring one conversation's model and effort (issue #828).
 *
 * Everything here drives the real provider against the scriptable runtime, so
 * what it asserts is the sequence an agent actually receives: which status
 * reads happened, which writes, in what order, and what did not happen at all.
 * A turn is the thing that must never precede a verified configuration, so most
 * of these rows end by counting turns.
 */
const MODELS = [
  choice("gpt-5.4", "GPT-5.4", "the current one"),
  choice("gpt-5.4-mini", "GPT-5.4 Mini"),
];

const EFFORTS = [choice("low", "Low"), choice("medium", "Medium"), choice("high", "High")];

/** An agent that advertises both selectors the ordinary way. */
function configured(harness: FakeRuntimeHarness): FakeRuntimeHarness {
  harness.configOptions = [
    selector("model", "model", "gpt-5.4", MODELS),
    selector("effort", "thought_level", "medium", EFFORTS),
  ];
  return harness;
}

/**
 * Resolve a session and put it under `configuration`, as a configured
 * `<Session>` element does.
 *
 * Two steps, because they are two things: the public route carries a name and
 * nothing else, and how this exact conversation is configured is something only
 * the provider that issued it registered. An existing session is configured
 * here; a new one has nothing to configure yet.
 */
function* configuredSession(
  _coordinator: CoordinatorLog,
  name: string | undefined,
  configuration: SessionConfiguration,
): Operation<Session> {
  const issuance = openSessionRequest(undefined, name);
  issuance.configure(configuration);
  try {
    return yield* Agent.operations.session(issuance.request);
  } finally {
    issuance.close();
  }
}

function* configuredPrompt(
  coordinator: CoordinatorLog,
  configuration: SessionConfiguration,
): Operation<{ events: AgentPromptEvent[]; session: Session }> {
  // What `<Session model effort>` produces: the provider settled the setup
  // into one use of the conversation it resolved.
  const use = yield* configuredSession(coordinator, "review", configuration);
  const { events } = yield* collectPrompt("hello", { session: use });
  return { events, session: use };
}

/**
 * The same provider, assembled the way a host that can hand a session to a
 * native UI assembles it.
 *
 * Ownership is what changes: an agent whose sessions a native process may take
 * is coordinated, so reconfiguring one has to give the handle back and say it
 * holds nothing — however the reconfiguration ends.
 */
const OWNED_CLAUDE: NativeAdapter = {
  launcher: "claude",
  identity: "provider-returned",
  resume: (nativeSessionId) => ["claude", "--resume", nativeSessionId],
};

function* installOwnedProvider(
  harness: FakeRuntimeHarness,
  ownership: CoordinatorHarness,
): Operation<CoordinatorLog> {
  yield* useFlatWorld(CWD);
  const factory = createAcpxProvider({
    createRuntime: harness.create,
    sessionStore: makeStore(),
    agentRegistry: makeRegistry({ claude: "claude-cmd" }),
    advertiseNativeLaunch: ["claude"],
    advertiseClientNativeAttachment: [],
    nativeAdapters: { claude: OWNED_CLAUDE },
    coordinator: ownership.coordinator,
  });
  const delivered = stubCoordinator();
  yield* factory({ defaultAgent: "claude", permissionMode: "deny-all" }, delivered);
  return delivered;
}

function refusalOf(operation: () => Operation<unknown>): Operation<string> {
  return (function* () {
    try {
      yield* operation();
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  })();
}

describe("Tier SC — session configuration", () => {
  it("SC1: a first prompt configures model then effort, verifies, and only then takes the turn", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      yield* configuredPrompt(coordinator, { model: "gpt-5.4-mini", effort: "high" });

      // Read, write the model, refresh for that model's effort choices, write
      // the effort, verify. The refresh between the two writes is what makes
      // the second one a choice this model actually offers.
      expect(harness.configCalls).toEqual([
        "status",
        "set model=gpt-5.4-mini",
        "status",
        "set effort=high",
        "status",
      ]);
      // One conversation throughout: one ensure, one handle, one turn.
      expect(harness.ensureCalls.length).toBe(1);
      expect(harness.handleIds.length).toBe(1);
      expect(harness.turns.length).toBe(1);
    });
  });

  it("SC2: an unconfigured session reads no status and writes nothing", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      yield* installProvider(harness);
      const session = yield* Agent.operations.session("review");
      yield* collectPrompt("hello", { session });

      expect(harness.configCalls).toEqual([]);
      expect(harness.turns.length).toBe(1);
    });
  });

  it("SC3: each setting is written only where it was authored", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      yield* configuredPrompt(coordinator, { model: "gpt-5.4-mini" });
      // A model-only request verifies through the refresh it already needed,
      // and never touches the effort selector.
      expect(harness.configCalls).toEqual(["status", "set model=gpt-5.4-mini", "status"]);
    });

    const effortOnly = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(effortOnly);
      yield* configuredPrompt(coordinator, { effort: "high" });
      // Effort alone applies to the model the conversation is already on, so
      // no model is read for a second time and none is written.
      expect(effortOnly.configCalls).toEqual(["status", "set effort=high", "status"]);
    });
  });

  it("SC4: a value the conversation already has is verified rather than rewritten", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      yield* configuredPrompt(coordinator, { model: "gpt-5.4", effort: "medium" });
      expect(harness.configCalls).toEqual(["status", "status", "status"]);
    });
  });

  it("SC5: effort is validated against the model this conversation was just put on", function* () {
    const harness = configured(createFakeRuntime());
    // The new model offers a level the old one does not, which is the whole
    // reason the refresh exists.
    harness.afterWrite = ({ key, value }) => {
      if (key === "model" && value === "gpt-5.4-mini") {
        harness.configOptions = [
          selector("model", "model", "gpt-5.4-mini", MODELS),
          selector("effort", "thought_level", "medium", [...EFFORTS, choice("extreme", "Extreme")]),
        ];
      }
    };
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      yield* configuredPrompt(coordinator, { model: "gpt-5.4-mini", effort: "extreme" });
      expect(harness.configCalls).toEqual([
        "status",
        "set model=gpt-5.4-mini",
        "status",
        "set effort=extreme",
        "status",
      ]);
      expect(harness.turns.length).toBe(1);
    });
  });

  it("SC6: an unknown model is refused before any write, and nothing is prompted", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const refused = yield* refusalOf(() => configuredPrompt(coordinator, { model: "gpt-x" }));

      expect(refused).toBe(
        'Unknown model "gpt-x" for agent "scribe".\nAvailable options are: gpt-5.4, gpt-5.4-mini',
      );
      expect(harness.configCalls).toEqual(["status"]);
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SC7: an invalid effort names the model it was invalid for, and takes no turn", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const refused = yield* refusalOf(() =>
        configuredPrompt(coordinator, { model: "gpt-5.4", effort: "extreme" }),
      );

      expect(refused).toBe(
        'Invalid effort level "extreme" for model "gpt-5.4".\n' +
          "Available options are: low, medium, high",
      );
      // The model was already what was asked for, so nothing was written and
      // there is nothing to put back.
      expect(harness.configCalls).toEqual(["status", "status"]);
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SC8: a setting this agent does not offer says so rather than offering nothing", function* () {
    const harness = createFakeRuntime();
    harness.configOptions = [selector("model", "model", "gpt-5.4", MODELS)];
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const refused = yield* refusalOf(() => configuredPrompt(coordinator, { effort: "high" }));
      expect(refused).toBe('Effort choices are unavailable for model "gpt-5.4".');
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SC9: a rejected effort restores the model it had already changed", function* () {
    const harness = configured(createFakeRuntime());
    harness.writeFailures = { effort: new Error("the agent refused that effort level") };
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const refused = yield* refusalOf(() =>
        configuredPrompt(coordinator, { model: "gpt-5.4-mini", effort: "high" }),
      );

      // The provider's own rejection, not a relabelling of it as unknown.
      expect(refused).toContain("the agent refused that effort level");
      expect(refused).not.toContain("may remain reconfigured");
      // Restoration is model-first and verified: read, put the model back,
      // refresh, read again to prove both are where they started.
      expect(harness.configCalls).toEqual([
        "status",
        "set model=gpt-5.4-mini",
        "status",
        "set effort=high",
        "status",
        "set model=gpt-5.4",
        "status",
        "status",
      ]);
      expect(harness.configOptions?.[0]?.currentValue).toBe("gpt-5.4");
      expect(harness.configOptions?.[1]?.currentValue).toBe("medium");
      expect(harness.turns.length).toBe(0);

      // The same session is still usable, because its configuration is back
      // where it was.
      harness.writeFailures = {};
      harness.configCalls = [];
      const session = yield* Agent.operations.session("review");
      yield* collectPrompt("again", { session });
      expect(harness.turns.length).toBe(1);
    });
  });

  it("SC10: a restoration that cannot be verified makes every later route refuse", function* () {
    const harness = configured(createFakeRuntime());
    // The write that would put the model back fails too, so what this
    // conversation is running under is not something anyone can state.
    harness.writeFailures = {
      effort: new Error("the agent refused that effort level"),
      model: new Error("the agent refused that model"),
    };
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      // The first model write has to land before the effort one is refused,
      // so the model selector rejects only after it has been applied once.
      harness.writeFailures = { effort: new Error("the agent refused that effort level") };
      const configuration = { model: "gpt-5.4-mini", effort: "high" };
      const failing = yield* configuredSession(coordinator, "review", configuration);
      const failingUse = failing;
      harness.afterWrite = () => {
        harness.writeFailures = {
          effort: new Error("the agent refused that effort level"),
          model: new Error("the agent refused that model"),
        };
      };
      const refused = yield* refusalOf(() => collectPrompt("hello", { session: failingUse }));

      expect(refused).toContain("the agent refused that effort level");
      expect(refused).toContain(
        'Restoring the prior configuration failed. Session "' +
          failing.sessionKey +
          '" may remain reconfigured and will not be used again during this run.',
      );
      expect(harness.turns.length).toBe(0);

      const before = [...harness.configCalls];
      const ensures = harness.ensureCalls.length;
      // Every later route to that exact session refuses before the provider is
      // asked anything at all.
      const again = yield* refusalOf(() => collectPrompt("again", { session: failingUse }));
      const reopened = yield* refusalOf(() => Agent.operations.session("review"));
      for (const message of [again, reopened]) {
        expect(message).toBe(
          `Session "${failing.sessionKey}" may remain reconfigured after a failed ` +
            `restoration and will not be used again during this run.`,
        );
      }
      expect(harness.configCalls).toEqual(before);
      expect(harness.ensureCalls.length).toBe(ensures);
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SC11: an existing session is reconfigured in place, with its identity and history intact", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const first = yield* Agent.operations.session("review");
      yield* collectPrompt("hello", { session: first });
      const identity = first.agentSessionId;
      const ensures = harness.ensureCalls.length;

      // The same session, now configured. It already exists, so this is a
      // real reconfiguration request rather than an inert setup.
      const again = yield* configuredSession(coordinator, "review", { model: "gpt-5.4-mini" });
      // One use of the conversation that already existed — the same session,
      // the same provider-native identity, reached through the use rather than
      // replaced by it.
      expect(sessionOf(again)).toBe(first);
      expect(again.agentSessionId).toBe(identity);
      expect(harness.configCalls).toEqual(["status", "set model=gpt-5.4-mini", "status"]);
      // Reattached, not replaced: the second ensure reopens the same session
      // key, and no second conversation was created.
      expect(harness.ensureCalls.length).toBe(ensures + 1);
      expect(harness.ensureCalls.at(-1)?.sessionKey).toBe(first.sessionKey);
      expect(harness.turns.length).toBe(1);
    });
  });

  it("restores the original model before reporting an ordinary Session reconnect refusal", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const first = yield* Agent.operations.session("review");
      yield* collectPrompt("hello", { session: first });
      harness.writeFailures = {
        effort: Object.assign(new Error("Refused cold resume"), {
          detailCode: "SESSION_RESUME_REQUIRED",
        }),
      };
      const [result] = yield* allSettled([
        configuredSession(coordinator, "review", { model: "gpt-5.4-mini", effort: "high" }),
      ]);
      if (result.ok) {
        throw new Error("Expected the settings reconnect to refuse");
      }
      expect(readPromptDiagnostic(result.error)?.stage).toBe("session-ensure");
      expect(harness.configOptions?.[0]?.currentValue).toBe("gpt-5.4");
      expect(harness.configCalls.filter((call) => call.startsWith("set "))).toEqual([
        "set model=gpt-5.4-mini",
        "set effort=high",
        "set model=gpt-5.4",
      ]);
      expect(harness.turns.length).toBe(1);
    });
  });

  it("SC19: a write the agent does not reflect fails rather than being reported back", function* () {
    const harness = configured(createFakeRuntime());
    // Accepted and ignored: the agent answers the write and goes on reporting
    // the model it was already on.
    harness.ignoredWrites = ["model"];
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const refused = yield* refusalOf(() =>
        configuredPrompt(coordinator, { model: "gpt-5.4-mini" }),
      );

      expect(refused).toContain('did not apply the model "gpt-5.4-mini"');
      // There is no "effective" answer to keep instead: a conversation this run
      // could not put under what was asked is a conversation nothing prompts.
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SC18: two uses of one conversation each get their own settings", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      // Two uses of one conversation, both issued before either runs. Nothing
      // the provider holds decides what a turn runs under, so the second
      // cannot overwrite the first's settings while the first is still waiting
      // to be sent.
      const session = yield* Agent.operations.session("review");
      const mini = yield* coordinator.configure(session, { model: "gpt-5.4-mini" });
      const thorough = yield* coordinator.configure(session, { effort: "high" });

      yield* collectPrompt("first", { session: mini });
      expect(harness.configCalls).toEqual(["status", "set model=gpt-5.4-mini", "status"]);

      harness.configCalls = [];
      yield* collectPrompt("second", { session: thorough });
      // The second use asked about effort and nothing else: the first use's
      // model is not rewritten, and it is not re-verified either.
      expect(harness.configCalls).toEqual(["status", "set effort=high", "status"]);
      expect(harness.turns.length).toBe(2);
      // One conversation throughout: both turns went to the session the first
      // prompt established, under two different settings.
      expect(harness.ensureCalls.length).toBe(1);
    });
  });

  it("SC23: a value that claims to be a use and is not one reaches no provider work", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const session = yield* Agent.operations.session("review");
      const use = yield* coordinator.configure(session, { model: "gpt-5.4-mini" });
      // Everything a spread carries: the claim is copied, whatever makes the
      // value authentic is not. Routed onto a prompt that authored nothing,
      // there is no authored use for core to compare this against — so the
      // question falls to the installation, which is the only thing that can
      // say whose issuance a use carries.
      const refused = yield* refusalOf(() => collectPrompt("hello", { session: { ...use } }));

      expect(refused).toContain("not a configured session this run issued");
      // Before provider work: nothing was read, nothing written, nothing
      // established and no turn spent. Running it as an ordinary session
      // instead would have put this conversation under nothing at all.
      expect(harness.configCalls).toEqual([]);
      expect(harness.ensureCalls.length).toBe(0);
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SC24: one existing conversation configured twice settles through one operation", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      // Create it, so both requests below meet a real conversation rather
      // than an inert one.
      const first = yield* Agent.operations.session("review");
      yield* collectPrompt("hello", { session: first });
      harness.configCalls = [];

      // Two configured `<Session>` elements naming one conversation. The
      // provider knows one way to configure it, so both setups settle —
      // registering the same session twice with the same operation is the same
      // statement twice, not two answers to reconcile.
      const one = yield* configuredSession(coordinator, "review", { model: "gpt-5.4-mini" });
      const two = yield* configuredSession(coordinator, "review", { effort: "high" });

      expect(sessionOf(one)).toBe(first);
      expect(sessionOf(two)).toBe(first);
      // Each asked only about what it authored, and neither rewrote the other.
      expect(harness.configCalls).toEqual([
        "status",
        "set model=gpt-5.4-mini",
        "status",
        "status",
        "set effort=high",
        "status",
      ]);
      expect(harness.turns.length).toBe(1);
    });
  });

  it("SC12: an agent that cannot report or change configuration refuses in place", function* () {
    const harness = createFakeRuntime();
    harness.omitConfiguration = true;
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const refused = yield* refusalOf(() => configuredPrompt(coordinator, { model: "gpt-5.4" }));
      expect(refused).toContain("cannot be configured in place");
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SC13: a configuration cancelled mid-refresh still puts the conversation back", function* () {
    const harness = configured(createFakeRuntime());
    const refreshing = withResolvers<void>();
    const held = withResolvers<void>();
    // The refresh that follows the model write is held open, which is exactly
    // where a cancellation finds a write that has already landed.
    harness.statusGate = (call) => {
      if (call !== 2) {
        return undefined;
      }
      return (function* () {
        refreshing.resolve();
        yield* held.operation;
      })();
    };
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const configuration = { model: "gpt-5.4-mini", effort: "high" };
      const use = yield* configuredSession(coordinator, "review", configuration);
      const prompting = yield* spawn(() => collectPrompt("hello", { session: use }));
      yield* refreshing.operation;
      expect(harness.configCalls).toEqual(["status", "set model=gpt-5.4-mini", "status"]);

      // Cancelled with the write applied and its answer still in flight. A
      // cleanup that skipped restoration here would leave the conversation on
      // a model nobody asked it to stay on.
      yield* prompting.halt();

      expect(harness.configCalls).toEqual([
        "status",
        "set model=gpt-5.4-mini",
        "status",
        "status",
        "set model=gpt-5.4",
        "status",
        "status",
      ]);
      expect(harness.configOptions?.[0]?.currentValue).toBe("gpt-5.4");
      expect(harness.turns.length).toBe(0);
      // Let the held refresh settle, so nothing outlives this case.
      held.resolve();
    });
  });

  it("SC15: a write still in flight lands before restoration, never after it", function* () {
    const harness = configured(createFakeRuntime());
    const writing = withResolvers<void>();
    // The effort write takes measurably longer to land than a cancellation
    // takes to unwind. A barrier cannot express that: what this case is about
    // is whether cleanup waits for an outstanding write at all, and an
    // outstanding write that only lands when the test says so would be waited
    // for by construction.
    harness.writeGate = (write) =>
      write.key === "effort"
        ? (function* () {
            writing.resolve();
            yield* sleep(50);
          })()
        : undefined;
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const configuration = { model: "gpt-5.4-mini", effort: "high" };
      const use = yield* configuredSession(coordinator, "review", configuration);
      const prompting = yield* spawn(() => collectPrompt("hello", { session: use }));
      yield* writing.operation;

      // Cancelled with that write in flight. Restoration may not start until
      // it has settled: a write that landed afterwards would land on top of
      // the value restoration had just put back.
      yield* prompting.halt();
      // Long enough for a write nobody waited for to have landed by now.
      yield* sleep(120);

      // Both settings are where they started. Restoration saw the effort this
      // write applied and put that back too, which is what a cleanup that
      // waited for it looks like — and what one that did not cannot produce.
      expect(harness.configCalls).toContain("set effort=medium");
      expect(harness.configOptions?.[0]?.currentValue).toBe("gpt-5.4");
      expect(harness.configOptions?.[1]?.currentValue).toBe("medium");
      expect(harness.turns.length).toBe(0);

      // Restored rather than unusable, so the same session still works.
      harness.writeGate = undefined;
      const again = yield* Agent.operations.session("review");
      yield* collectPrompt("again", { session: again });
      expect(harness.turns.length).toBe(1);
    });
  });

  it("SC16: a restoration cut short by cancellation is finished by cleanup", function* () {
    const harness = configured(createFakeRuntime());
    harness.writeFailures = { effort: new Error("the agent refused that effort level") };
    const restoring = withResolvers<void>();
    const held = withResolvers<void>();
    // The status read that opens the failure path's own restoration is held
    // open, so the cancellation lands on a restoration that has started and
    // has not yet put anything back.
    harness.statusGate = (call) =>
      call === 3
        ? (function* () {
            restoring.resolve();
            yield* held.operation;
          })()
        : undefined;
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const configuration = { model: "gpt-5.4-mini", effort: "high" };
      const use = yield* configuredSession(coordinator, "review", configuration);
      const prompting = yield* spawn(() => collectPrompt("hello", { session: use }));
      yield* restoring.operation;
      expect(harness.configCalls).toEqual([
        "status",
        "set model=gpt-5.4-mini",
        "status",
        "set effort=high",
        "status",
      ]);

      yield* prompting.halt();
      held.resolve();

      // Cleanup started the restoration again rather than reading the
      // interrupted attempt as one that had already settled.
      expect(harness.configCalls).toEqual([
        "status",
        "set model=gpt-5.4-mini",
        "status",
        "set effort=high",
        "status",
        "status",
        "set model=gpt-5.4",
        "status",
        "status",
      ]);
      expect(harness.configOptions?.[0]?.currentValue).toBe("gpt-5.4");
      expect(harness.configOptions?.[1]?.currentValue).toBe("medium");
      expect(harness.turns.length).toBe(0);

      // Finished restored, so this session is still one a document may use.
      harness.writeFailures = {};
      harness.statusGate = undefined;
      const again = yield* Agent.operations.session("review");
      yield* collectPrompt("again", { session: again });
      expect(harness.turns.length).toBe(1);
    });
  });

  it("SC17: a cancelled configuration nobody can put back leaves the session refusing", function* () {
    const harness = configured(createFakeRuntime());
    const refreshing = withResolvers<void>();
    const held = withResolvers<void>();
    harness.statusGate = (call) =>
      call === 2
        ? (function* () {
            refreshing.resolve();
            yield* held.operation;
          })()
        : undefined;
    // The write that would put the model back starts failing once the first
    // one has landed, so cleanup finds a conversation it cannot restore.
    harness.afterWrite = ({ key }) => {
      if (key === "model") {
        harness.writeFailures = { model: new Error("the agent refused that model") };
      }
    };
    yield* scoped(function* () {
      const coordinator = yield* installProvider(harness);
      const configuration = { model: "gpt-5.4-mini" };
      const use = yield* configuredSession(coordinator, "review", configuration);
      const prompting = yield* spawn(() => collectPrompt("hello", { session: use }));
      yield* refreshing.operation;

      yield* prompting.halt();
      held.resolve();

      // Nothing can say what this conversation is running under, so nothing
      // uses it again — and the refusal costs no provider call at all.
      const before = [...harness.configCalls];
      const ensures = harness.ensureCalls.length;
      const refused = yield* refusalOf(() => collectPrompt("again", { session: use }));
      expect(refused).toBe(
        `Session "${use.sessionKey}" may remain reconfigured after a failed ` +
          `restoration and will not be used again during this run.`,
      );
      expect(harness.configCalls).toEqual(before);
      expect(harness.ensureCalls.length).toBe(ensures);
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SC14: a status this run cannot read fails rather than reading as no choices", function* () {
    const malformed: Record<string, Record<string, unknown>[]> = {
      "two model selectors": [
        selector("model", "model", "gpt-5.4", MODELS),
        selector("primary", "model", "gpt-5.4", MODELS),
      ],
      "a selector that is not a list of choices": [
        { id: "model", name: "Model", type: "boolean", category: "model", currentValue: true },
      ],
      "a choice offered twice": [
        selector("model", "model", "gpt-5.4", [...MODELS, choice("gpt-5.4", "GPT-5.4 again")]),
      ],
      "a current value nothing offers": [selector("model", "model", "gpt-9", MODELS)],
      "a choice with no id": [selector("model", "model", "gpt-5.4", [{ name: "GPT-5.4" }])],
      "a group with no name": [
        selector("model", "model", "gpt-5.4", [{ group: "frontier", options: MODELS }]),
      ],
    };
    for (const [shape, configOptions] of Object.entries(malformed)) {
      const harness = createFakeRuntime();
      harness.configOptions = configOptions;
      yield* scoped(function* () {
        const coordinator = yield* installProvider(harness);
        const refused = yield* refusalOf(() => configuredPrompt(coordinator, { model: "gpt-5.4" }));
        expect([shape, refused.length > 0, harness.turns.length]).toEqual([shape, true, 0]);
      });
    }
  });
});

/**
 * Tier SO — what one agent advertises, inspected through `options()`.
 *
 * Inspection is not a document session: it creates a conversation of its own,
 * reads it, and gives it up. These rows are as much about what it does not do —
 * no prompt, no host mapping, no session request, nothing left behind for a document
 * to find — as about the choices it returns.
 */
describe("Tier SO — agent option discovery", () => {
  it("SO1: direct and grouped choices keep the provider's own order and meaning", function* () {
    const harness = createFakeRuntime();
    harness.configOptions = [
      selector("model", "model", "gpt-5.4-mini", [
        choice("gpt-5.4", "GPT-5.4", "the current one"),
        group("frontier", "Frontier", [choice("gpt-5.4-mini", "GPT-5.4 Mini")]),
      ]),
      selector("effort", "thought_level", "medium", EFFORTS),
    ];
    yield* scoped(function* () {
      yield* installProvider(harness);
      const options = yield* Agent.operations.options("scribe");

      expect(options.agent).toBe("scribe");
      expect(options.model).toEqual({
        selected: "gpt-5.4-mini",
        options: [
          { id: "gpt-5.4", name: "GPT-5.4", description: "the current one", group: null },
          {
            id: "gpt-5.4-mini",
            name: "GPT-5.4 Mini",
            description: null,
            group: { id: "frontier", name: "Frontier" },
          },
        ],
      });
      expect(options.effort?.selected).toBe("medium");
      expect(options.effort?.options.map((entry) => entry.id)).toEqual(["low", "medium", "high"]);
    });
  });

  it("SO2: an agent that advertises nothing reports no choices rather than empty ones", function* () {
    const harness = createFakeRuntime();
    yield* scoped(function* () {
      yield* installProvider(harness);
      const options = yield* Agent.operations.options("scribe");
      expect(options).toEqual({ agent: "scribe", model: null, effort: null });
    });
  });

  it("SO3: a selector recognized by its exact id is read where no category says so", function* () {
    const harness = createFakeRuntime();
    harness.configOptions = [
      { id: "model", name: "Model", type: "select", currentValue: "gpt-5.4", options: MODELS },
      { id: "effort", name: "Effort", type: "select", currentValue: "low", options: EFFORTS },
    ];
    yield* scoped(function* () {
      yield* installProvider(harness);
      const options = yield* Agent.operations.options("scribe");
      expect(options.model?.selected).toBe("gpt-5.4");
      expect(options.effort?.selected).toBe("low");
    });
  });

  it("SO4: inspection creates one session, sends no prompt, and gives it up", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      yield* installProvider(harness);
      yield* Agent.operations.options("scribe");

      expect(harness.ensureCalls.length).toBe(1);
      expect(harness.turns.length).toBe(0);
      expect(harness.closeCalls.length).toBe(1);
      // Its own conversation, under a key no session request would produce, and
      // closed without asking the provider to forget its history.
      expect(harness.ensureCalls[0]?.sessionKey).toContain("xmd:inspect:");
      expect(harness.ensureCalls[0]?.sessionKey).not.toBe(deriveSessionKey("scribe-cmd", CWD));
      expect(harness.closeInputs[0]?.discardPersistentState).toBe(undefined);

      // Nothing a document can reach: resolving a session afterwards produces
      // the key that resolution derives, never the inspection's.
      const session = yield* Agent.operations.session();
      expect(session.sessionKey).toBe(deriveSessionKey("scribe-cmd", CWD));
    });
  });

  it("SO5: --model selects for the inspection and reports that model's effort choices", function* () {
    const harness = configured(createFakeRuntime());
    harness.afterWrite = ({ key, value }) => {
      if (key === "model" && value === "gpt-5.4-mini") {
        harness.configOptions = [
          selector("model", "model", "gpt-5.4-mini", MODELS),
          selector("effort", "thought_level", "low", [choice("low", "Low")]),
        ];
      }
    };
    yield* scoped(function* () {
      yield* installProvider(harness);
      const options = yield* Agent.operations.options("scribe", { model: "gpt-5.4-mini" });

      expect(harness.configCalls).toEqual(["status", "set model=gpt-5.4-mini", "status"]);
      expect(options.model?.selected).toBe("gpt-5.4-mini");
      expect(options.effort?.options.map((entry) => entry.id)).toEqual(["low"]);
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SO6: an unknown inspection model is refused with the same diagnostic a session gets", function* () {
    const harness = configured(createFakeRuntime());
    yield* scoped(function* () {
      yield* installProvider(harness);
      const refused = yield* refusalOf(() =>
        Agent.operations.options("scribe", { model: "gpt-x" }),
      );
      expect(refused).toBe(
        'Unknown model "gpt-x" for agent "scribe".\nAvailable options are: gpt-5.4, gpt-5.4-mini',
      );
      // Still given up, however it ended.
      expect(harness.closeCalls.length).toBe(1);
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SO8: a cancelled inspection closes its conversation exactly once", function* () {
    const harness = configured(createFakeRuntime());
    const reading = withResolvers<void>();
    const held = withResolvers<void>();
    harness.statusGate = (call) =>
      call === 1
        ? (function* () {
            reading.resolve();
            yield* held.operation;
          })()
        : undefined;
    yield* scoped(function* () {
      yield* installProvider(harness);
      const inspecting = yield* spawn(() => Agent.operations.options("scribe"));
      yield* reading.operation;
      expect(harness.ensureCalls.length).toBe(1);

      const halting = yield* spawn(() => inspecting.halt());
      held.resolve();
      yield* halting;

      // One conversation, one close, and the provider's own history left alone.
      expect(harness.closeCalls.length).toBe(1);
      expect(harness.closeInputs[0]?.discardPersistentState).toBe(undefined);
      expect(harness.turns.length).toBe(0);
    });
  });

  it("SO9: cancellation joins pending ensure before handing off the inspection slot", function* () {
    const harness = configured(createFakeRuntime());
    const pending = withResolvers<void>();
    const answer = withResolvers<void>();
    const waiting = withResolvers<void>();
    const slot = yield* useRouteSlot();
    let pinned = false;
    let claimed = false;
    harness.ensureGate = () =>
      (function* () {
        pending.resolve();
        yield* answer.operation;
        expect(pinned).toBe(true);
      })();
    yield* useFlatWorld(CWD);
    const provider = yield* useAcpxProvider(
      { defaultAgent: "scribe", permissionMode: "deny-all" },
      {
        createRuntime: harness.create,
        sessionStore: makeStore(),
        agentRegistry: makeRegistry({ scribe: "scribe-cmd" }),
        withInspectionAcquisition: (_agent, acquire) =>
          slot.withSlot(function* () {
            pinned = true;
            try {
              yield* acquire();
            } finally {
              pinned = false;
            }
          }),
      },
    );

    const inspecting = yield* spawn(() => provider.options());
    yield* pending.operation;
    const halting = yield* spawn(() => inspecting.halt());
    const waiter = yield* spawn(function* () {
      waiting.resolve();
      yield* slot.withSlot(function* () {
        expect(pinned).toBe(false);
        expect(harness.closeCalls.map((handle) => handle.runtimeSessionName)).toEqual(
          harness.handleIds,
        );
        claimed = true;
      });
    });
    yield* waiting.operation;
    expect(pinned).toBe(true);
    expect(claimed).toBe(false);
    answer.resolve();
    yield* halting;
    yield* waiter;
    expect(claimed).toBe(true);
    expect(harness.closeInputs[0]?.discardPersistentState).toBe(undefined);
    expect(harness.configCalls).toEqual([]);
    expect(harness.turns).toEqual([]);
  });

  it("SO7: an unavailable agent is refused before any session exists", function* () {
    const harness = configured(createFakeRuntime());
    harness.doctorReports.push({ ok: false, message: "scribe is not installed" });
    yield* scoped(function* () {
      yield* installProvider(harness);
      const refused = yield* refusalOf(() => Agent.operations.options("scribe"));
      expect(refused).toContain("scribe is not installed");
      // The agent is validated first, so nothing was created to inspect.
      expect(harness.ensureCalls.length).toBe(0);
      expect(harness.closeCalls.length).toBe(0);
      expect(harness.turns.length).toBe(0);
    });
  });
});

/**
 * Tier SE — reconfiguring a session a native UI could take (issue #828).
 *
 * An existing session is reattached eagerly, so the reconfiguration happens
 * while this run holds both a handle and the session's ownership. Neither may
 * outlive the attempt: a handle kept past it is a second owner of a
 * conversation a native process may be in, and ownership left active is a
 * session no other operation can reach.
 */
describe("Tier SE — reconfiguring an owned session", () => {
  it("SE1: a refused reconfiguration gives the handle and the ownership back", function* () {
    const harness = configured(createFakeRuntime());
    const ownership = makeCoordinator();
    yield* scoped(function* () {
      const coordinator = yield* installOwnedProvider(harness, ownership);
      const session = yield* Agent.operations.session("review");
      yield* collectPrompt("hello", { session });
      const closes = harness.closeCalls.length;
      const settled = ownership.events.length;

      harness.writeFailures = { effort: new Error("the agent refused that effort level") };
      const refused = yield* refusalOf(() =>
        configuredSession(coordinator, "review", { model: "gpt-5.4-mini", effort: "high" }),
      );

      expect(refused).toContain("the agent refused that effort level");
      // The handle this reattachment took is closed, and the ownership it
      // acquired is released as idle rather than left looking active.
      expect(harness.closeCalls.length).toBe(closes + 1);
      expect(ownership.events.slice(settled)).toEqual(["owned", "quiesced", "released-idle"]);
      // Restored, so the same conversation is still one a document may use —
      // and it is the same one, under the same identity.
      expect(harness.configOptions?.[0]?.currentValue).toBe("gpt-5.4");
      harness.writeFailures = {};
      const again = yield* Agent.operations.session("review");
      expect(again).toBe(session);
      expect(again.agentSessionId).toBe(session.agentSessionId);
      yield* collectPrompt("again", { session: again });
      expect(harness.turns.length).toBe(2);
    });
  });

  it("SE3: no reconnecting call names a requested model to the runtime", function* () {
    const harness = configured(createFakeRuntime());
    const ownership = makeCoordinator();
    yield* scoped(function* () {
      const coordinator = yield* installOwnedProvider(harness, ownership);
      // A configured prompt: the ensure, both writes and the turn reconnect as
      // an unconfigured use does, and the configuration is applied afterwards.
      yield* configuredPrompt(coordinator, { model: "gpt-5.4-mini", effort: "high" });
      expect(harness.modelRequests).toEqual(["ensure -", "set model -", "set effort -", "turn -"]);

      // An unconfigured resolution and prompt.
      harness.modelRequests = [];
      const plain = yield* Agent.operations.session("review");
      yield* collectPrompt("plain", { session: plain });
      expect(harness.modelRequests).toEqual(["ensure -", "ensure -", "turn -"]);

      // Eager existing resolution, effort-only and then model-only.
      harness.modelRequests = [];
      yield* configuredSession(coordinator, "review", { effort: "low" });
      expect(harness.modelRequests).toEqual(["ensure -", "set effort -"]);
      harness.modelRequests = [];
      yield* configuredSession(coordinator, "review", { model: "gpt-5.4" });
      expect(harness.modelRequests).toEqual(["ensure -", "set model -"]);

      // A restoring write.
      harness.modelRequests = [];
      harness.writeFailures = { effort: new Error("the agent refused that effort level") };
      yield* refusalOf(() =>
        configuredSession(coordinator, "review", { model: "gpt-5.4-mini", effort: "high" }),
      );
      expect(harness.modelRequests).toEqual([
        "ensure -",
        "set model -",
        "set effort -",
        "set model -",
      ]);
    });
  });

  it("SE2: a cancelled reconfiguration gives them back too", function* () {
    const harness = configured(createFakeRuntime());
    const ownership = makeCoordinator();
    const reading = withResolvers<void>();
    const held = withResolvers<void>();
    yield* scoped(function* () {
      const coordinator = yield* installOwnedProvider(harness, ownership);
      const session = yield* Agent.operations.session("review");
      yield* collectPrompt("hello", { session });
      const closes = harness.closeCalls.length;
      const settled = ownership.events.length;

      // Held on the reconfiguration's first status read, which is after the
      // handle and the ownership have both been taken.
      harness.statusGate = (call) =>
        call === 1
          ? (function* () {
              reading.resolve();
              yield* held.operation;
            })()
          : undefined;
      const configuring = yield* spawn(() =>
        configuredSession(coordinator, "review", { model: "gpt-5.4-mini" }),
      );
      yield* reading.operation;

      yield* configuring.halt();
      held.resolve();

      expect(harness.closeCalls.length).toBe(closes + 1);
      expect(ownership.events.slice(settled)).toEqual(["owned", "quiesced", "released-idle"]);
      // Nothing was written, so there was nothing to put back.
      expect(harness.configOptions?.[0]?.currentValue).toBe("gpt-5.4");
      expect(harness.turns.length).toBe(1);
    });
  });
});

/** What one observed turn's receiver was handed, in order. */
interface UsageObservation {
  readonly reports: PromptUsage[];
  /** How many receivers the provider asked for. */
  acquisitions: number;
}

interface ObservedOptions {
  /** Offer a receiver at all. */
  observe?: boolean;
  /** Raise from the acquisition itself. */
  acquisitionFails?: boolean;
  /** Raise from every report. */
  reportFails?: boolean;
  /** The carried adapter release, for the semantics table. */
  adapter?: UsageBuild;
  /** Construct through the first-turn acceptance barrier under a session policy. */
  strong?: boolean;
  /** Wrap the runtime this provider creates. */
  wrap?: (runtime: ProbeCapableRuntime) => ProbeCapableRuntime;
}

const USAGE_HOST = { host: "deno-source", xmd: { version: "0.0.0-test" } } as const;

function* installObservedProvider(
  harness: FakeRuntimeHarness,
  observation: UsageObservation,
  options: ObservedOptions = {},
): Operation<void> {
  yield* useFlatWorld(options.strong === true ? WORKSPACE : CWD);
  const coordinator = stubCoordinator();
  if (options.observe !== false) {
    // deno-lint-ignore require-yield
    coordinator.promptUsage = function* () {
      observation.acquisitions++;
      if (options.acquisitionFails === true) {
        throw new Error("acquisition failed");
      }
      return (usage: PromptUsage) => {
        if (options.reportFails === true) {
          throw new Error("receiver failed");
        }
        observation.reports.push(usage);
      };
    };
  }
  const factory = createAcpxProvider({
    createRuntime:
      options.wrap === undefined
        ? harness.create
        : (runtimeOptions) => options.wrap!(harness.create(runtimeOptions)),
    sessionStore: makeStore(),
    agentRegistry: makeRegistry({ scribe: "scribe-cmd", codex: "codex-cmd", claude: "claude-cmd" }),
    advertiseNativeLaunch: [],
    advertiseClientNativeAttachment: [],
    promptUsageHost: USAGE_HOST,
    ...(options.adapter === undefined ? {} : { adapterBuild: () => options.adapter }),
    ...(options.strong === true
      ? {
          nativeAdapters: {
            scribe: {
              launcher: "scribe",
              identity: "provider-returned",
              acceptance: "first-turn-acceptance",
              resume: () => [],
            },
          },
          // deno-lint-ignore require-yield
          agentCwd: function* () {
            return HOST_DIR;
          },
          mcpServers: [],
          newSessionOptions: { allowedTools: [], systemPrompt: INSTRUCTIONS },
          permissions: "strict",
          sessions: {
            // deno-lint-ignore require-yield
            *requestSession() {
              return { sessionKey: WORKFLOW_SESSION_KEY, cwd: SESSION_DIR, state: "new" };
            },
            *recordSessionIdentity() {},
          },
        }
      : {}),
  });
  yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, coordinator);
}

function observation(): UsageObservation {
  return { reports: [], acquisitions: 0 };
}

/** One turn whose result retained identities and selected readings. */
function usageResult(
  status: "completed" | "cancelled" | "failed",
  usage: AcpRuntimeTurnResult["usage"],
): AcpRuntimeTurnResult {
  if (status === "failed") {
    return { status, error: { message: "turn failed" }, usage };
  }
  return { status, stopReason: status === "completed" ? "end_turn" : "cancelled", usage };
}

const RETAINED = {
  promptMessageId: "message-1",
  acpxRecordId: "record-1",
  sessionId: "acp-session-1",
  response: { inputTokens: 7, outputTokens: 0, totalTokens: 7 },
  quota: {
    tokenCount: { totalTokens: 7, inputTokens: 7, reasoningOutputTokens: 0 },
    modelUsage: [{ model: "model-x", tokenCount: { totalTokens: 9 } }],
  },
};

const LIVE: AcpRuntimeEvent[] = [
  { type: "text_delta", text: "hello ", stream: "output" },
  {
    type: "status",
    text: "usage",
    tag: "usage_update",
    used: 100,
    size: 1000,
    cost: { amount: 0.25, currency: "USD" },
  },
  { type: "text_delta", text: "world", stream: "output" },
  // Occupancy alone: the latest context replaces the first, and the cost
  // already reported stays.
  { type: "status", text: "usage", tag: "usage_update", used: 150, size: 1000 },
];

describe("Tier AP — Prompt usage observation", () => {
  it("UO1: observing a turn changes none of its events, text or runtime work", function* () {
    const runs: { events: AgentPromptEvent[]; close: string; turns: number; ensures: number }[] =
      [];
    for (const observe of [false, true]) {
      const harness = createFakeRuntime();
      harness.script({ events: LIVE, result: usageResult("completed", RETAINED) });
      const seen = observation();
      yield* scoped(function* () {
        yield* installObservedProvider(harness, seen, { observe });
        const { events, close } = yield* collectPrompt("hello");
        runs.push({
          events,
          close,
          turns: harness.turns.length,
          ensures: harness.ensureCalls.length,
        });
      });
      expect(seen.reports.length).toBe(observe ? 1 : 0);
      expect(seen.acquisitions).toBe(observe ? 1 : 0);
    }
    const strip = (events: AgentPromptEvent[]) =>
      events.map((event) => (event.type === "started" ? event.type : event));
    expect(strip(runs[1].events)).toEqual(strip(runs[0].events));
    expect(runs[1].close).toBe(runs[0].close);
    expect(runs[1].turns).toBe(runs[0].turns);
    expect(runs[1].ensures).toBe(runs[0].ensures);
  });

  it("UO2: the report carries the turn's own identities, separate views and replaced live snapshots", function* () {
    const harness = createFakeRuntime();
    harness.script({ events: LIVE, result: usageResult("completed", RETAINED) });
    const seen = observation();
    yield* scoped(function* () {
      yield* installObservedProvider(harness, seen);
      yield* collectPrompt("hello");
    });
    const [usage] = seen.reports;
    expect(usage.requestId).toBe(harness.turns[0].turn.requestId);
    expect(usage.providerMessageId).toBe("message-1");
    expect(usage.providerRecordId).toBe("record-1");
    expect(usage.providerSessionId).toBe("acp-session-1");
    expect(usage.provenance).toEqual({
      host: "deno-source",
      xmd: { version: "0.0.0-test" },
      runtime: { version: "0.22.0" },
      adapter: {},
    });
    expect(usage.readings).toEqual([
      {
        source: "response",
        scope: "unknown",
        kind: "tokens",
        counter: "unknown",
        tokens: { inputTokens: 7, outputTokens: 0, totalTokens: 7 },
      },
      {
        source: "quota-total",
        scope: "unknown",
        kind: "tokens",
        counter: "unknown",
        tokens: { totalTokens: 7, inputTokens: 7, reasoningOutputTokens: 0 },
      },
      {
        source: "quota-model",
        scope: "unknown",
        model: "model-x",
        kind: "tokens",
        counter: "unknown",
        tokens: { totalTokens: 9 },
      },
      { source: "update", scope: "session", kind: "context", used: 150, size: 1000 },
      { source: "update", scope: "unknown", kind: "cost", amount: 0.25, currency: "USD" },
    ]);
    expect(usage.coverage).toEqual({
      finalReport: "received",
      outerPrompt: "unknown",
      limitations: [
        "source-semantics-unknown",
        "cost-scope-unverified",
        "adapter-build-unknown",
        "native-build-unobserved",
      ],
    });
  });

  it("UO3: a traced adapter release names its own scope, counter and limitations", function* () {
    const cases = [
      {
        agent: "claude",
        adapter: { version: "0.70.0", digest: "sha256:claude" },
        response: { scope: "main-loop", counter: "turn-total" },
        model: { scope: "broader-model-work", counter: "turn-total" },
        limitations: [
          "claude-imputed-zero",
          "claude-quota-model-overlaps-response",
          "claude-subagent-inclusion-unverified",
        ],
      },
      {
        agent: "codex",
        adapter: { version: "1.8.0", digest: "sha256:codex" },
        response: { scope: "last-request", counter: "snapshot" },
        model: { scope: "last-request", counter: "snapshot" },
        limitations: ["codex-last-request-only", "codex-reasoning-inclusion-unverified"],
      },
      {
        agent: "codex",
        adapter: { version: "1.6.2" },
        response: { scope: "unknown", counter: "unknown" },
        model: { scope: "unknown", counter: "unknown" },
        limitations: ["source-semantics-unknown"],
      },
    ] as const;
    for (const row of cases) {
      const harness = createFakeRuntime();
      harness.script({ events: [], result: usageResult("completed", RETAINED) });
      const seen = observation();
      yield* scoped(function* () {
        yield* installObservedProvider(harness, seen, { adapter: row.adapter });
        yield* collectPrompt("hello", { agent: row.agent });
      });
      const [usage] = seen.reports;
      const [response, , model] = usage.readings;
      expect({
        scope: response.scope,
        counter: response.kind === "tokens" ? response.counter : "",
      }).toEqual(row.response);
      expect({ scope: model.scope, counter: model.kind === "tokens" ? model.counter : "" }).toEqual(
        row.model,
      );
      expect(usage.provenance.adapter).toEqual(row.adapter);
      expect(usage.coverage.outerPrompt).toBe(
        row.limitations[0] === "source-semantics-unknown" ? "unknown" : "partial",
      );
      expect(usage.coverage.limitations).toEqual([...row.limitations, "native-build-unobserved"]);
    }
  });

  it("UO4: optional acquisition, report and normalization failures leave the turn as it was", function* () {
    const baseline = createFakeRuntime();
    baseline.script({ result: usageResult("completed", RETAINED) });
    const expected = yield* scoped(function* () {
      yield* installObservedProvider(baseline, observation(), { observe: false });
      return yield* collectPrompt("hello");
    });
    const phases: { name: string; options: ObservedOptions; result: AcpRuntimeTurnResult }[] = [
      {
        name: "acquisition",
        options: { acquisitionFails: true },
        result: usageResult("completed", RETAINED),
      },
      {
        name: "report",
        options: { reportFails: true },
        result: usageResult("completed", RETAINED),
      },
      {
        name: "normalization",
        options: {},
        // A selected reading that is not an object at all: normalizing it
        // throws inside the collector, which must keep that to itself.
        result: usageResult("completed", { ...RETAINED, response: "malformed" as never }),
      },
    ];
    for (const phase of phases) {
      const harness = createFakeRuntime();
      harness.script({ result: phase.result });
      const seen = observation();
      const observed = yield* scoped(function* () {
        yield* installObservedProvider(harness, seen, phase.options);
        return yield* collectPrompt("hello");
      });
      const strip = (events: AgentPromptEvent[]) =>
        events.map((event) => (event.type === "started" ? event.type : event));
      expect({ phase: phase.name, events: strip(observed.events), close: observed.close }).toEqual({
        phase: phase.name,
        events: strip(expected.events),
        close: expected.close,
      });
      expect(harness.turns.length).toBe(1);
      expect(harness.turns[0].cancelled).toBe(false);
      if (phase.name === "normalization") {
        expect(seen.reports.map((usage) => usage.coverage)).toEqual([
          {
            finalReport: "unavailable",
            outerPrompt: "unknown",
            limitations: ["normalization-failed"],
          },
        ]);
      } else {
        expect(seen.reports).toEqual([]);
      }
    }
  });

  it("UO5: failed and cancelled terminals keep the readings reported before they ended", function* () {
    for (const status of ["failed", "cancelled"] as const) {
      const harness = createFakeRuntime();
      harness.script({
        events: LIVE,
        result: usageResult(status, { promptMessageId: "message-1", acpxRecordId: "record-1" }),
      });
      const seen = observation();
      const { events } = yield* scoped(function* () {
        yield* installObservedProvider(harness, seen);
        return yield* collectPrompt("hello");
      });
      expect(events.find((event) => event.type === "terminal")?.status).toBe(status);
      const [usage] = seen.reports;
      expect(usage.providerMessageId).toBe("message-1");
      expect(usage.readings.map((reading) => reading.kind)).toEqual(["context", "cost"]);
      // The live readings stay; the remainder the turn never reported is
      // unknown, not zero.
      expect(usage.coverage.finalReport).toBe("unavailable");
      expect(usage.coverage.outerPrompt).toBe("unknown");
      expect(usage.coverage.limitations).toContain("final-report-unavailable");
    }
  });

  it("UO6: a real cleanup failure stays the turn's outcome; usage rides beside it", function* () {
    const harness = createFakeRuntime();
    harness.script({ result: usageResult("completed", RETAINED) });
    const seen = observation();
    const { events } = yield* scoped(function* () {
      yield* installObservedProvider(harness, seen, {
        wrap: (runtime) => ({
          ...runtime,
          startTurn(input) {
            const turn = runtime.startTurn(input);
            let reads = 0;
            // The first read of the result fails in transport; the cleanup
            // that follows it fails to cancel, then reads the result itself.
            return {
              ...turn,
              get result() {
                reads++;
                return reads === 1
                  ? Promise.reject(new Error("result transport broke"))
                  : turn.result;
              },
              cancel: () => Promise.reject(new Error("cancel failed")),
            };
          },
        }),
      });
      return yield* collectPrompt("hello");
    });
    const terminal = events.find((event) => event.type === "terminal");
    expect(terminal?.status).toBe("failed");
    expect(terminal?.error).toBeInstanceOf(AggregateError);
    expect(
      terminal?.error instanceof AggregateError
        ? terminal.error.errors.map((error) => error.message)
        : [],
    ).toEqual(["result transport broke", "cancel failed"]);
    expect(seen.reports.map((usage) => usage.providerMessageId)).toEqual(["message-1"]);
  });

  it("UO7: a turn halted before it ended reports nothing and invents no ending", function* () {
    const harness = createFakeRuntime();
    harness.script({ manual: true });
    const seen = observation();
    yield* scoped(function* () {
      yield* installObservedProvider(harness, seen);
      const task = yield* spawn(() => collectPrompt("hello"));
      yield* harness.startedTurns(1);
      yield* task.halt();
    });
    expect(seen.acquisitions).toBe(1);
    expect(seen.reports).toEqual([]);
    expect(harness.turns[0].cancelled).toBe(true);
  });

  it("UO8: a turn no backend accepted reports its result before the refusal", function* () {
    const harness = createFakeRuntime();
    harness.script({ accepted: false, result: usageResult("completed", RETAINED) });
    const seen = observation();
    let raised: unknown;
    yield* scoped(function* () {
      yield* installObservedProvider(harness, seen, { strong: true });
      const session = yield* Agent.operations.session();
      try {
        yield* collectPrompt("first", { session });
      } catch (error) {
        raised = error;
      }
    });
    expect(raised).toBeInstanceOf(Error);
    expect(seen.reports.map((usage) => usage.providerMessageId)).toEqual(["message-1"]);
    expect(seen.reports[0].coverage.finalReport).toBe("received");
  });
});

describe(
  "changed executable on a retained live handle",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const [agent, refusal] of [
      ["codex", "close"],
      ["codex", "missing"],
      ["claude", "different"],
    ] as const) {
      it(`W3: ${agent} refuses ${refusal} before another turn`, function* () {
        const peer = yield* world(true);
        yield* useFlatWorld(peer.dir);
        yield* Agent.around(
          {
            *agent([name]) {
              return name ?? agent;
            },
          },
          { at: "min" },
        );
        let selected = "A";
        const ensures: string[] = [];
        let failClose = refusal === "close";
        let cleanupFailure: unknown;
        let recovered = false;
        let beforeReopen = "";
        try {
          yield* scoped(function* () {
            const scope = yield* useScope();
            const provider = yield* useAcpxProvider(
              { defaultAgent: agent, permissionMode: "deny-all" },
              {
                sessionStore: peer.store,
                agentRegistry: peer.registry,
                advertiseNativeLaunch: [],
                advertiseClientNativeAttachment: [],
                *agentProcessEnv() {
                  return { SELECTION: selected };
                },
                createRuntime(options) {
                  const runtime = createAcpRuntime({ ...options, agentRegistry: peer.registry });
                  const open = runtime.ensureSession.bind(runtime);
                  runtime.ensureSession = (input) => {
                    ensures.push(options.agentProcessEnv?.SELECTION ?? "");
                    if (!input.expectedAgentSessionId) {
                      return open(input);
                    }
                    return scope
                      .run(() =>
                        readTextFile(
                          join(
                            peer.dir,
                            "sessions",
                            encodeURIComponent(input.sessionKey) + ".json",
                          ),
                        ),
                      )
                      .then((bytes) => {
                        beforeReopen = bytes;
                        return open(input);
                      });
                  };
                  const close = runtime.close.bind(runtime);
                  runtime.close = (input) => {
                    if (failClose) {
                      failClose = false;
                      return Promise.reject(new Error("controlled release rejection"));
                    }
                    return close(input);
                  };
                  return runtime;
                },
              },
            );
            const session = yield* provider.session("retained");
            function prompt(text: string) {
              return scoped(function* () {
                const subscription = yield* provider.promptStream(text, { session });
                let output = "";
                let value = yield* subscription.next();
                while (!value.done) {
                  if (value.value.type === "text_delta") {
                    output += value.value.text;
                  }
                  value = yield* subscription.next();
                }
                return output;
              });
            }
            yield* prompt("marker");
            const retained = yield* until(peer.store.load(session.sessionKey));
            expect(retained?.agentSessionId).toBeDefined();
            const recordPath = join(
              peer.dir,
              "sessions",
              encodeURIComponent(session.sessionKey) + ".json",
            );
            const original = yield* readTextFile(recordPath);
            const calls = join(peer.dir, "methods.jsonl");
            const seed = yield* readTextFile(calls);
            selected = "B";
            if (refusal === "missing") {
              yield* writeTextFile(peer.agent, STANDARD_AGENT_SOURCE);
            } else if (refusal === "different") {
              yield* writeTextFile(join(peer.dir, "different-native-identity"), "1");
            }
            let caught: unknown;
            try {
              yield* prompt("must not run");
            } catch (error) {
              caught = error;
            }
            expect(caught).toBeInstanceOf(Error);
            const delta = (yield* readTextFile(calls)).slice(seed.length);
            if (refusal === "close") {
              expect(ensures).toEqual(["A"]);
              expect(delta).toBe("");
            } else {
              expect(ensures).toEqual(["A", "B"]);
              expect(
                delta
                  .trim()
                  .split("\n")
                  .map((line) => JSON.parse(line).method),
              ).toEqual(["session/load"]);
              expect(JSON.parse(delta).sessionId).toBe(retained?.acpSessionId);
            }
            expect(yield* readTextFile(recordPath)).toBe(
              refusal === "close" ? original : beforeReopen,
            );
            expect(session.agentSessionId).toBe(retained?.agentSessionId);
            yield* writeTextFile(peer.agent, AGENT_SOURCE);
            yield* rm(join(peer.dir, "different-native-identity"), { force: true });
            expect(yield* prompt("recall")).toContain("answer:recall:marker");
            recovered = true;
            expect(session.agentSessionId).toBe(retained?.agentSessionId);
          });
        } catch (error) {
          cleanupFailure = error;
        }
        if (refusal === "close") {
          expect(String(cleanupFailure)).toContain("controlled release rejection");
        } else if (cleanupFailure) {
          throw cleanupFailure;
        }
        expect(recovered).toBe(true);
      });
    }
  },
);

/** One public named placement using the diagnostic host's executable selectors and the strict wire peer. */
function* eagerWorld(agent: "claude" | "codex") {
  const peer = yield* world(true);
  yield* useFlatWorld(peer.dir);
  yield* Agent.around(
    {
      *agent([name]) {
        return name ?? agent;
      },
    },
    { at: "min" },
  );
  const variable = agent === "claude" ? "CLAUDE_CODE_EXECUTABLE" : "CODEX_PATH";
  const prior = process.env[variable];
  yield* ensure(() => {
    if (prior === undefined) {
      delete process.env[variable];
    } else {
      process.env[variable] = prior;
    }
  });
  const first = yield* until(realpath("/usr/bin/true"));
  const second = yield* until(realpath("/bin/echo"));
  const link = join(peer.dir, "selected");
  yield* until(symlink(first, link));
  process.env[variable] = link;
  const events: string[] = [];
  const ensures: AcpRuntimeEnsureInput[] = [];
  const hooks: {
    closeA?: () => Promise<void>;
    turn?: () => void;
    route?: (phase: "enter" | "leave") => void;
  } = {};
  const provider = yield* useAcpxProvider(
    { defaultAgent: agent, permissionMode: "deny-all" },
    {
      sessionStore: peer.store,
      agentRegistry: peer.registry,
      advertiseNativeLaunch: [],
      advertiseClientNativeAttachment: [],
      *withSessionRoute(context, op) {
        if (context.session === "review") {
          hooks.route?.("enter");
        }
        const value = yield* op();
        if (context.session === "review") {
          hooks.route?.("leave");
        }
        return value;
      },
      *agentProcessEnv() {
        return {
          [variable]:
            agent === "claude" ? yield* hostClaudeExecutable() : yield* hostCodexExecutable(),
        };
      },
      createRuntime(options) {
        const executable = options.agentProcessEnv?.[variable];
        const owner = executable === first ? "A" : executable === second ? "B" : "doctor";
        const runtime = createAcpRuntime({ ...options, agentRegistry: peer.registry });
        const open = runtime.ensureSession.bind(runtime);
        runtime.ensureSession = (input) => {
          events.push(owner + " ensure");
          ensures.push(input);
          return open(input);
        };
        const close = runtime.close.bind(runtime);
        runtime.close = (input) => {
          events.push(owner + " closing");
          const wait = owner === "A" ? hooks.closeA?.() : undefined;
          return Promise.resolve(wait)
            .then(() => close(input))
            .then(() => {
              events.push(owner + " closed");
            });
        };
        const start = runtime.startTurn.bind(runtime);
        runtime.startTurn = (input) => {
          events.push(owner + " turn");
          hooks.turn?.();
          return start(input);
        };
        return runtime;
      },
    },
  );
  const issued = yield* provider.session("review");
  function prompt(text: string) {
    return scoped(function* () {
      const stream = yield* provider.promptStream(text, { session: issued });
      let next = yield* stream.next();
      let output = "";
      while (!next.done) {
        if (next.value.type === "text_delta") {
          output += next.value.text;
        }
        next = yield* stream.next();
      }
      return output;
    });
  }
  yield* prompt("marker");
  const original = yield* until(peer.store.load(issued.sessionKey));
  expect(original?.agentSessionId).toBeDefined();
  expect(events).toEqual(["A ensure", "A turn"]);
  function* switchExecutable() {
    yield* until(symlink(second, link + ".next"));
    yield* until(rename(link + ".next", link));
  }
  return { peer, issued, provider, prompt, switchExecutable, events, hooks, ensures, original };
}

describe(
  "eager resolution of a live named Session",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const [agent, refusal] of [
      ["codex", undefined],
      ["claude", undefined],
      ["codex", "close"],
      ["claude", "different"],
    ] as const) {
      it(`Eager: ${agent} ${refusal ?? "reopens"} at the named Session boundary`, function* () {
        let cleanup: unknown;
        let complete = false;
        try {
          yield* scoped(function* () {
            const f = yield* eagerWorld(agent);
            yield* f.switchExecutable();
            const trace = join(f.peer.dir, "methods.jsonl");
            const before = yield* readTextFile(trace);
            if (refusal === "close") {
              f.hooks.closeA = () => {
                delete f.hooks.closeA;
                return Promise.reject(new Error("eager close rejected"));
              };
            } else if (refusal === "different") {
              yield* writeTextFile(join(f.peer.dir, "different-native-identity"), "1");
            }
            let resolved: Session | undefined;
            let caught: unknown;
            try {
              resolved = yield* f.provider.session("review");
            } catch (error) {
              caught = error;
            }
            const delta = (yield* readTextFile(trace)).slice(before.length).trim();
            if (refusal === "close") {
              expect(caught).toBeInstanceOf(Error);
              expect(resolved).toBe(undefined);
              expect(delta).toBe("");
              expect(f.events).toEqual([
                "A ensure",
                "A turn",
                "A closing",
                "A closing",
                "A closed",
              ]);
            } else {
              expect(JSON.parse(delta)).toMatchObject({
                method: "session/load",
                sessionId: f.original?.acpSessionId,
              });
              expect(f.ensures[1]).toMatchObject({
                sessionKey: f.issued.sessionKey,
                resumeSessionId: f.original?.acpSessionId,
                expectedAgentSessionId: f.original?.agentSessionId,
              });
              if (refusal === "different") {
                expect(caught).toBeInstanceOf(Error);
                expect(resolved).toBe(undefined);
                expect(f.events).toEqual([
                  "A ensure",
                  "A turn",
                  "A closing",
                  "A closed",
                  "B ensure",
                ]);
                expect((yield* until(f.peer.store.load(f.issued.sessionKey)))?.agentSessionId).toBe(
                  f.original?.agentSessionId,
                );
                yield* rm(join(f.peer.dir, "different-native-identity"));
                resolved = yield* f.provider.session("review");
              } else {
                if (caught) {
                  throw caught;
                }
                expect(f.events).toEqual([
                  "A ensure",
                  "A turn",
                  "A closing",
                  "A closed",
                  "B ensure",
                  "B closing",
                  "B closed",
                ]);
              }
              expect(resolved).toBe(f.issued);
            }
            expect(f.issued.agentSessionId).toBe(f.original?.agentSessionId);
            expect(yield* f.prompt("recall")).toContain("answer:recall:marker");
            complete = true;
          });
        } catch (error) {
          cleanup = error;
        }
        if (refusal === "close" && complete) {
          expect(String(cleanup)).toContain("eager close rejected");
        } else if (cleanup) {
          throw cleanup;
        }
        expect(complete).toBe(true);
      });
    }

    it("Eager: the queued Codex lookup joins the old close when halted", function* () {
      const f = yield* eagerWorld("codex");
      const turnStarted = withResolvers<void>();
      const closing = withResolvers<string>();
      const release = withResolvers<void>();
      const scope = yield* useScope();
      f.hooks.turn = turnStarted.resolve;
      yield* writeTextFile(join(f.peer.dir, "hold-prompt"), "1");
      const busy = yield* spawn(() => f.prompt("recall"));
      yield* turnStarted.operation;
      yield* f.switchExecutable();
      const placed = withResolvers<void>();
      f.hooks.route = (phase) => {
        if (phase === "leave") {
          placed.resolve();
        }
      };
      f.hooks.closeA = () => {
        closing.resolve("closing");
        return scope.run(() => release.operation);
      };
      const returned = withResolvers<string>();
      const eager = yield* spawn(function* () {
        yield* f.provider.session("review");
        returned.resolve("returned");
      });
      yield* placed.operation;
      expect(f.events).toEqual(["A ensure", "A turn", "A turn"]);
      yield* writeTextFile(join(f.peer.dir, "release-prompt"), "1");
      yield* busy;
      try {
        expect(yield* race([closing.operation, returned.operation])).toBe("closing");
        const halted = yield* spawn(() => eager.halt());
        const waiting = withResolvers<void>();
        let enters = 0;
        f.hooks.route = (phase) => {
          if (phase === "leave") {
            waiting.resolve();
          } else if (++enters === 2) {
            f.events.push("retry holds slot");
          }
        };
        const retry = yield* spawn(() => f.provider.session("review"));
        yield* waiting.operation;
        expect(f.events).toEqual(["A ensure", "A turn", "A turn", "A closing"]);
        release.resolve();
        yield* halted;
        expect(yield* retry).toBe(f.issued);
        expect(f.events).toEqual([
          "A ensure",
          "A turn",
          "A turn",
          "A closing",
          "A closed",
          "retry holds slot",
          "B ensure",
          "B closing",
          "B closed",
        ]);
      } finally {
        release.resolve();
      }
    });
  },
);
