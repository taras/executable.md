/**
 * Tier EA — what the embedded adapters actually put on a prompt response.
 *
 * This is the protocol evidence for #622, and it runs the production artifacts:
 * each adapter is materialized out of the bytes this build carries, installed
 * the way a run installs it, spawned as a real process, and spoken to over real
 * ACP. Nothing here mocks the adapter, the transport, or the response.
 *
 * What each case compares is the identity the *provider surface* emitted with
 * the value that came back on `_meta` — the same string, not merely a present
 * one. The provider behind each adapter is a fake, because the assertion is
 * about the adapter's reporting and a real Codex or Claude would make it depend
 * on an account, a network and a model's mood.
 *
 * The interleaved cases are the load-bearing ones. Two sessions run at once and
 * each identity is derived from its own session, so an adapter reporting
 * anything session-global hands at least one of them the other's answer.
 */
import { z } from "zod";
import { client, methods, ndJsonStream } from "@agentclientprotocol/sdk/unstable";
import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  all,
  sleep,
  ensure,
  resource,
  scoped,
  spawn as effectionSpawn,
  until,
  withResolvers,
} from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, rm, readTextFile, writeTextFile } from "@effectionx/fs";
import { Buffer } from "node:buffer";
import { spawn, execFile } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { createEmbeddedAdapters } from "../src/adapter-snapshots.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
const FAKE_CODEX = join(FIXTURES, "fake-codex-app-server.cjs");
const FAKE_CLAUDE = join(FIXTURES, "fake-claude-cli.cjs");
const FAKE_PLAN_CLAUDE = join(FIXTURES, "fake-plan-claude-cli.cjs");

/** One ACP conversation with a spawned adapter. */
interface Adapter {
  /** The adapter process, so a case can say what the resource still observes. */
  readonly child: ChildProcess;
  readonly log: string;
  readonly closed: Operation<{ code: number | null; signal: NodeJS.Signals | null }>;
  readonly replies: Array<Record<string, unknown>>;
  request(method: string, params: unknown): Operation<Record<string, unknown>>;
  /**
   * Every `session/update` notification the adapter sent, in arrival order.
   *
   * One ordered stdio stream carries both these and the responses, so a marker
   * already in here when a prompt answers arrived before that answer.
   */
  readonly updates: Array<Record<string, unknown>>;
}

/**
 * Materialize one embedded adapter and speak ACP to it.
 *
 * The command comes from the materializer, so what is spawned is exactly what a
 * command spawns — not a path this test assembled.
 */
function useAdapter(
  provider: string,
  environment: Record<string, string>,
  prepare?: (entry: string) => Operation<void>,
  answer: (method: string, params: unknown) => unknown = () => ({}),
): Operation<Adapter> {
  return resource(function* (provide) {
    const root = yield* until(mkdtemp(join(tmpdir(), "xmd ea ")));
    yield* ensure(() => rm(root, { recursive: true, force: true }));

    const adapters = createEmbeddedAdapters(join(root, "adapters"));
    yield* adapters.materialize(provider);
    const entry = adapters.executablePath(provider);
    if (prepare !== undefined) {
      yield* prepare(entry);
    }

    let child: ChildProcess | undefined;
    const closed = withResolvers<{ code: number | null; signal: NodeJS.Signals | null }>();
    let outcome: { code: number | null; signal: NodeJS.Signals | null } | undefined;
    let onStdout: ((chunk: Buffer) => void) | undefined;
    const onClose = (code: number | null, signal: NodeJS.Signals | null): void => {
      outcome = { code, signal };
      closed.resolve(outcome);
    };
    yield* ensure(function* () {
      if (child !== undefined) {
        try {
          if (outcome === undefined) {
            child.stdin?.end();
            // Claude disposes pending Queries on EOF; SIGTERM can preempt that shutdown.
            if (provider !== "claude") {
              child.kill();
            }
          }
          yield* closed.operation;
        } finally {
          if (onStdout !== undefined) {
            child.stdout?.off("data", onStdout);
          }
          child.off("close", onClose);
        }
      }
    });
    const log = join(root, "cli.log");
    child = spawn(process.execPath, [entry], {
      env: { ...process.env, FAKE_CLAUDE_LOG: log, ...environment },
      stdio: ["pipe", "pipe", "pipe"],
      cwd: root,
    });
    child.on("close", onClose);
    const processChild = child;

    const pending = new Map<number, (message: Record<string, unknown>) => void>();
    const updates: Array<Record<string, unknown>> = [];
    const replies: Array<Record<string, unknown>> = [];
    let next = 1;
    let buffer = "";

    onStdout = (chunk: Buffer): void => {
      buffer += chunk.toString("utf8");
      let index = buffer.indexOf("\n");
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");
        if (line.trim().length === 0) {
          continue;
        }
        let message: Record<string, unknown>;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        const id = message["id"];
        if (typeof id === "number" && message["method"] === undefined) {
          replies.push(message);
        }
        if (typeof id === "number" && pending.has(id)) {
          pending.get(id)?.(message);
          pending.delete(id);
          continue;
        }
        if (message["method"] === "session/update" && id === undefined) {
          const params = message["params"];
          if (typeof params === "object" && params !== null) {
            updates.push(params as Record<string, unknown>);
          }
          continue;
        }
        // The adapter asks its client for things too. Answering permissively
        // keeps the turn moving, unless a case states the answer it is about.
        if (typeof id === "number" && typeof message["method"] === "string") {
          const result = answer(message["method"], message["params"]);
          processChild.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
        }
      }
    };

    child.stdout?.on("data", onStdout);

    yield* provide({
      child: processChild,
      log,
      closed: closed.operation,
      replies,
      updates,
      *request(method: string, params: unknown): Operation<Record<string, unknown>> {
        const id = next++;
        const answered = withResolvers<Record<string, unknown>>();
        pending.set(id, answered.resolve);
        processChild.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        const message = yield* answered.operation;
        if (message["error"] !== undefined) {
          throw new Error(`${method}: ${JSON.stringify(message["error"])}`);
        }
        const result = message["result"];
        if (typeof result !== "object" || result === null) {
          throw new Error(`${method} answered with no result`);
        }
        return result as Record<string, unknown>;
      },
    });
  });
}

function* initialize(adapter: Adapter): Operation<void> {
  yield* adapter.request("initialize", {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
  });
}

function* openSession(adapter: Adapter): Operation<string> {
  const session = yield* adapter.request("session/new", { cwd: process.cwd(), mcpServers: [] });
  const sessionId = session["sessionId"];
  if (typeof sessionId !== "string") {
    throw new Error("session/new answered with no session id");
  }
  return sessionId;
}

function* prompt(adapter: Adapter, sessionId: string): Operation<Record<string, unknown>> {
  return yield* adapter.request("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "hello" }],
  });
}

/** What one prompt response says under `_meta`, for one namespace. */
function metaOf(response: Record<string, unknown>, namespace: string): unknown {
  const meta = response["_meta"];
  if (typeof meta !== "object" || meta === null) {
    return undefined;
  }
  return (meta as Record<string, unknown>)[namespace];
}

/** The one versioned key an adapter reports backend acceptance on. */
const SESSION_MATERIALIZATION_META = "executablemd.session-materialization/v1";

/** The sessions this adapter reported acceptance for, in arrival order. */
function acceptances(adapter: Adapter): string[] {
  return adapter.updates.flatMap((notification) => {
    const update = notification["update"];
    if (typeof update !== "object" || update === null) {
      return [];
    }
    const fields = update as Record<string, unknown>;
    if (fields["sessionUpdate"] !== "session_info_update") {
      return [];
    }
    const meta = fields["_meta"];
    if (typeof meta !== "object" || meta === null) {
      return [];
    }
    const signal = (meta as Record<string, unknown>)[SESSION_MATERIALIZATION_META];
    if (typeof signal !== "object" || signal === null) {
      return [];
    }
    if ((signal as Record<string, unknown>)["state"] !== "accepted") {
      return [];
    }
    const sessionId = notification["sessionId"];
    return typeof sessionId === "string" ? [sessionId] : [];
  });
}

const PermissionQuestion = z.object({
  options: z.array(z.object({ optionId: z.string(), name: z.string() })),
});

const CODEX_ENV = { CODEX_PATH: FAKE_CODEX };

/** A private directory for one case's host logs, removed with the case. */
function* useCaseDirectory(): Operation<string> {
  const directory = yield* until(mkdtemp(join(tmpdir(), "xmd ea host ")));
  yield* ensure(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

/** Every request the fake App Server received, in arrival order. */
function* hostRequests(log: string): Operation<Array<{ method?: string; params?: unknown }>> {
  if (!(yield* exists(log))) {
    return [];
  }
  return (yield* readTextFile(log))
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line));
}

/** One advertised selector's current value and choices, as a client reads them. */
function selector(
  response: Record<string, unknown>,
  id: string,
): { currentValue: unknown; values: unknown[] } | undefined {
  const options = response["configOptions"];
  if (!Array.isArray(options)) {
    return undefined;
  }
  const found = options.find(
    (option): option is { currentValue: unknown; options: Array<{ value: unknown }> } =>
      typeof option === "object" && option !== null && option.id === id,
  );
  return found === undefined
    ? undefined
    : { currentValue: found.currentValue, values: found.options.map((choice) => choice.value) };
}
const CLAUDE_ENV = { CLAUDE_CODE_EXECUTABLE: FAKE_CLAUDE };

describe("1895 manual compaction transport", () => {
  for (const [name, sequence, count] of [
    [
      "two auto cycles",
      [
        { subtype: "status", status: "compacting" },
        { subtype: "compact_boundary", uuid: "a" },
        { subtype: "status", status: null },
        { subtype: "status", status: "compacting" },
        { subtype: "compact_boundary", uuid: "b" },
        { subtype: "status", status: null },
      ],
      2,
    ],
    [
      "cancel then stray success",
      [
        { subtype: "status", status: "compacting" },
        { subtype: "status", status: null },
        { subtype: "status", status: null, compact_result: "success" },
      ],
      0,
    ],
    [
      "distinct boundaries while compacting",
      [
        { subtype: "status", status: "compacting" },
        { subtype: "compact_boundary", uuid: "a" },
        { subtype: "compact_boundary", uuid: "a" },
        { subtype: "compact_boundary", uuid: "b" },
      ],
      2,
    ],
  ] as const) {
    it(`1895 correction: Claude ${name}`, function* () {
      const adapter = yield* useAdapter("claude", {
        ...CLAUDE_ENV,
        FAKE_CLAUDE_COMPACTION_SEQUENCE: JSON.stringify(sequence),
      });
      yield* initialize(adapter);
      const sessionId = yield* openSession(adapter);
      yield* prompt(adapter, sessionId);
      const updates = adapter.updates.map((value) =>
        z
          .object({ sessionUpdate: z.string(), compactionId: z.string().optional() })
          .passthrough()
          .parse(value.update),
      );
      const completions = updates.filter((value) => value.sessionUpdate === "compaction_update");
      expect(completions).toHaveLength(count);
      expect(new Set(completions.map((value) => value.compactionId)).size).toBe(count);
      expect(JSON.stringify(updates)).toContain("answered");
    });
  }

  it("1895: manual Claude compaction never forwards its result status as a reply", function* () {
    const adapter = yield* useAdapter("claude", {
      ...CLAUDE_ENV,
      FAKE_CLAUDE_COMPACTION: "1",
      FAKE_CLAUDE_COMPACTION_RESULT_ONLY: "1",
      FAKE_CLAUDE_RESULT_USAGE: JSON.stringify({
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      }),
    });
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);
    yield* adapter.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "/compact" }],
    });
    const updates = adapter.updates.map((value) =>
      z.object({ sessionUpdate: z.string() }).passthrough().parse(value.update),
    );
    expect(updates.filter((value) => value.sessionUpdate === "compaction_update")).toHaveLength(2);
    expect(JSON.stringify(updates)).not.toContain("Compacting completed.");
    expect(JSON.stringify(updates)).not.toContain("Compacting...");
  });
});

describe("Tier EA — the embedded adapters' prompt-response metadata", () => {
  it("EA1: Codex reports the exact App Server turn that completed the prompt", function* () {
    const adapter = yield* useAdapter("codex", CODEX_ENV);
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);

    const response = yield* prompt(adapter, sessionId);

    expect(response["stopReason"]).toBe("end_turn");
    // The App Server names each turn `turn:<threadId>:<n>`, and the ACP session
    // id is that thread. So this is the identity the provider surface emitted,
    // compared with the identity the adapter reported — the same string.
    expect(metaOf(response, "codex")).toEqual({ turnId: `turn:${sessionId}:1` });
    // Beside what the adapter already reported, never in place of it.
    expect(metaOf(response, "quota")).toBeDefined();
  });

  for (const provider of ["codex", "claude"] as const) {
    it(`1895: ${provider} emits distinct confirmed completions without reply banners`, function* () {
      const adapter = yield* useAdapter(
        provider,
        provider === "codex"
          ? { ...CODEX_ENV, FAKE_CODEX_COMPACTION: "1" }
          : { ...CLAUDE_ENV, FAKE_CLAUDE_COMPACTION: "1" },
      );
      yield* initialize(adapter);
      const sessionId = yield* openSession(adapter);
      for (let turn = 0; turn < 2; turn++) {
        const before = adapter.updates.length;
        yield* prompt(adapter, sessionId);
        const updates = adapter.updates.slice(before).map((value) =>
          z
            .object({
              sessionUpdate: z.string(),
              status: z.string().optional(),
              content: z.object({ text: z.string().optional() }).passthrough().optional(),
            })
            .passthrough()
            .parse(value.update),
        );
        const completions = updates.filter(
          (value) => value.sessionUpdate === "compaction_update" && value.status === "completed",
        );
        expect(completions).toHaveLength(2);
        expect(new Set(completions.map((value) => value.compactionId)).size).toBe(2);
        const text = updates
          .filter((value) => value.sessionUpdate === "agent_message_chunk")
          .map((value) => value.content?.text ?? "")
          .join("");
        expect(text).not.toContain("Compacting");
        expect(text).not.toContain("Context compacted");
      }
    });
  }

  it("Codex emits a valid initial tool call for a completed subagent activity", function* () {
    const adapter = yield* useAdapter("codex", { ...CODEX_ENV, FAKE_CODEX_SUBAGENT_ACTIVITY: "1" });
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);
    yield* prompt(adapter, sessionId);

    const received: SessionUpdate[] = [];
    const sdk = client().onNotification(methods.client.session.update, ({ params }) => {
      received.push(params.update);
    });
    const input = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const params of adapter.updates) {
          controller.enqueue(
            encoder.encode(
              JSON.stringify({
                jsonrpc: "2.0",
                method: methods.client.session.update,
                params,
              }) + "\n",
            ),
          );
        }
        controller.close();
      },
    });
    const connection = sdk.connect(ndJsonStream(new WritableStream(), input));
    yield* until(connection.closed);

    const toolCalls = received.filter(
      (update) =>
        update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update",
    );
    expect(toolCalls).toMatchObject([
      {
        sessionUpdate: "tool_call",
        toolCallId: "paired",
        status: "in_progress",
        title: "Interact with subagent scout",
      },
      { sessionUpdate: "tool_call_update", toolCallId: "paired", status: "completed" },
      {
        sessionUpdate: "tool_call",
        toolCallId: "completion-only",
        status: "completed",
        title: "Complete subagent scout",
      },
    ]);
  });

  it("EA2: interleaved Codex sessions each carry their own turn", function* () {
    const adapter = yield* useAdapter("codex", CODEX_ENV);
    yield* initialize(adapter);
    const first = yield* openSession(adapter);
    const second = yield* openSession(adapter);

    // Both in flight against one adapter process. The fake holds each turn open
    // long enough that they overlap.
    const alpha = yield* effectionSpawn(() => prompt(adapter, first));
    const beta = yield* effectionSpawn(() => prompt(adapter, second));
    const [one, two] = yield* all([alpha, beta]);

    expect(metaOf(one, "codex")).toEqual({ turnId: `turn:${first}:1` });
    expect(metaOf(two, "codex")).toEqual({ turnId: `turn:${second}:1` });
    expect(first).not.toBe(second);
  });

  it("EA3: Claude reports the exact assistant message the turn ended on", function* () {
    const adapter = yield* useAdapter("claude", CLAUDE_ENV);
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);

    const response = yield* prompt(adapter, sessionId);

    expect(response["stopReason"]).toBe("end_turn");
    // The CLI derives its assistant message uuid from the session it was
    // launched for, so this is that message's own identity rather than a value
    // the adapter could have produced on its own.
    expect(metaOf(response, "claudeCode")).toEqual({
      assistantMessageUuid: `uuid:${sessionId}`,
    });
  });

  it("EA12: Claude's response usage is its main loop, and quota fills what it never measured", function* () {
    const adapter = yield* useAdapter("claude", CLAUDE_ENV);
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);

    const response = yield* prompt(adapter, sessionId);

    // The fake native result reports one input and one output token and no
    // cache use. The response view is that main-loop tally under ACP's names;
    // the quota view mirrors it and supplies a reasoning zero the native source
    // never reported, which is why a retained record says `claude-imputed-zero`.
    expect(response["usage"]).toEqual({
      inputTokens: 1,
      outputTokens: 1,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      totalTokens: 2,
    });
    expect(metaOf(response, "quota")).toEqual({
      token_count: {
        totalTokens: 2,
        inputTokens: 1,
        cachedInputTokens: 0,
        cachedWriteTokens: 0,
        outputTokens: 1,
        reasoningOutputTokens: 0,
      },
      model_usage: [],
    });
  });

  it("EA13: Claude keeps its broader per-model tally beside, not inside, its main-loop usage", function* () {
    const adapter = yield* useAdapter("claude", {
      ...CLAUDE_ENV,
      FAKE_CLAUDE_RESULT_USAGE: JSON.stringify({
        input_tokens: 3,
        output_tokens: 2,
        cache_read_input_tokens: 4,
        cache_creation_input_tokens: 1,
      }),
      // The SDK's modelUsage also counts subagents and internal calls, so it
      // is larger than the main loop's own result.
      FAKE_CLAUDE_MODEL_USAGE: JSON.stringify({
        "fake-model": {
          inputTokens: 7,
          outputTokens: 5,
          cacheReadInputTokens: 6,
          cacheCreationInputTokens: 2,
        },
      }),
    });
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);

    const response = yield* prompt(adapter, sessionId);

    expect(response["usage"]).toEqual({
      inputTokens: 3,
      outputTokens: 2,
      cachedReadTokens: 4,
      cachedWriteTokens: 1,
      totalTokens: 10,
    });
    expect(metaOf(response, "quota")).toEqual({
      token_count: {
        totalTokens: 10,
        inputTokens: 3,
        cachedInputTokens: 4,
        cachedWriteTokens: 1,
        outputTokens: 2,
        reasoningOutputTokens: 0,
      },
      model_usage: [
        {
          model: "fake-model",
          token_count: {
            totalTokens: 20,
            inputTokens: 7,
            cachedInputTokens: 6,
            cachedWriteTokens: 2,
            outputTokens: 5,
            reasoningOutputTokens: 0,
          },
        },
      ],
    });
  });

  it("EA14: Codex reports only its last internal request, net of cached input, with reasoning apart", function* () {
    const reading = (input: number, cached: number, output: number, reasoning: number) => ({
      totalTokens: input + output,
      inputTokens: input,
      cachedInputTokens: cached,
      outputTokens: output,
      reasoningOutputTokens: reasoning,
    });
    const adapter = yield* useAdapter("codex", {
      ...CODEX_ENV,
      // Two internal requests in one turn: the second's reading is the last,
      // and the thread total covers both.
      FAKE_CODEX_TOKEN_USAGE: JSON.stringify([
        { last: reading(100, 40, 10, 3), total: reading(100, 40, 10, 3), modelContextWindow: 1000 },
        { last: reading(150, 90, 5, 2), total: reading(250, 130, 15, 5), modelContextWindow: 1000 },
      ]),
    });
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);

    const response = yield* prompt(adapter, sessionId);

    expect(response["usage"]).toEqual({
      totalTokens: 155,
      inputTokens: 60,
      cachedReadTokens: 90,
      outputTokens: 5,
      thoughtTokens: 2,
    });
    const quota = metaOf(response, "quota");
    const lastCount = {
      totalTokens: 155,
      inputTokens: 60,
      cachedInputTokens: 90,
      outputTokens: 5,
      reasoningOutputTokens: 2,
    };
    expect(Reflect.get(Object(quota), "token_count")).toEqual(lastCount);
    const rows = Reflect.get(Object(quota), "model_usage");
    expect(
      Array.isArray(rows) ? rows.map((row) => Reflect.get(Object(row), "token_count")) : rows,
    ).toEqual([lastCount]);
  });

  /**
   * The approval surface as the carried adapter actually drives it (#1834).
   *
   * This is the parity reference for a host that answers for Codex itself: the
   * request the adapter puts on its client's permission path, what each option
   * the client can select means back to the App Server, and the activity an
   * accepted command then reports. A scripted approval is the only way to reach
   * it — a real Codex would make the case depend on an account and a sandbox.
   */
  for (const [name, approval, optionId, decision, status] of [
    ["an accepted command runs", "command", "allow_once", "accept", "completed"],
    ["a declined one does not", "command", "decline", "decline", "failed"],
    ["a set with no allow is cancelled unasked", "incomplete", undefined, "cancel", "failed"],
  ] as const) {
    it(`1834: Codex asks its client to decide a command — ${name}`, function* () {
      const host = join(yield* useCaseDirectory(), "codex.jsonl");
      const asked: Array<{ method: string; params: unknown }> = [];
      const adapter = yield* useAdapter(
        "codex",
        { ...CODEX_ENV, FAKE_CODEX_LOG: host, FAKE_CODEX_APPROVAL: approval },
        undefined,
        (method, params) => {
          asked.push({ method, params });
          return method === "session/request_permission"
            ? { outcome: { outcome: "selected", optionId } }
            : {};
        },
      );
      yield* initialize(adapter);
      const sessionId = yield* openSession(adapter);

      const response = yield* prompt(adapter, sessionId);

      expect(response["stopReason"]).toBe("end_turn");
      // What the App Server was told, which is the only answer it acts on.
      const decided = (yield* readTextFile(host))
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => z.object({ direction: z.string() }).passthrough().parse(JSON.parse(line)))
        .filter((entry) => entry.direction === "decision");
      expect(decided.map((entry) => entry["decision"])).toEqual([decision]);

      const permissions = asked.filter(({ method }) => method === "session/request_permission");
      if (approval === "incomplete") {
        // No complete decision set, so no client was asked: the answer is the
        // adapter's own, and the client never saw a choice it could not make.
        expect(permissions).toEqual([]);
      } else {
        expect(permissions).toHaveLength(1);
        const request = z
          .object({
            sessionId: z.string(),
            toolCall: z
              .object({
                toolCallId: z.string(),
                kind: z.string(),
                status: z.string(),
                title: z.string(),
                rawInput: z.object({ command: z.string(), cwd: z.string() }).passthrough(),
              })
              .passthrough(),
            options: z.array(
              z.object({ optionId: z.string(), name: z.string(), kind: z.string() }),
            ),
            _meta: z.record(z.string(), z.unknown()),
          })
          .passthrough()
          .parse(permissions[0]?.params);
        expect(request.sessionId).toBe(sessionId);
        expect({ ...request.toolCall, rawInput: request.toolCall.rawInput.command }).toEqual({
          toolCallId: "approved-shell",
          kind: "execute",
          status: "pending",
          title: "Run command",
          rawInput: "APPROVED_COMMAND_WITNESS",
        });
        // The exact vocabulary: every decision the host offered, ordered allow
        // before reject, with the words a person reads beside each one.
        expect(request.options).toEqual([
          { optionId: "allow_once", name: "Yes, proceed", kind: "allow_once" },
          {
            optionId: "allow_for_session",
            name: "Yes, and don't ask again for this command in this session",
            kind: "allow_always",
          },
          { optionId: "decline", name: "No, continue without running it", kind: "reject_once" },
          {
            optionId: "cancel",
            name: "No, and tell Codex what to do differently",
            kind: "reject_once",
          },
        ]);
        expect(request._meta).toEqual({
          permission: { version: 1, title: "Run command?", description: "REASON_WITNESS" },
        });
      }

      // The command the decision governed, reported as live activity either way.
      const activity = adapter.updates
        .map((value) => z.object({ sessionUpdate: z.string() }).passthrough().parse(value.update))
        .filter((update) => update["toolCallId"] === "approved-shell");
      expect(activity.map((update) => update.sessionUpdate)).toEqual(
        status === "completed"
          ? // The extra update is the terminal stream, which carries no status
            // and which nothing on the XMD side reads.
            ["tool_call", "tool_call_update", "tool_call_update"]
          : ["tool_call", "tool_call_update"],
      );
      expect({ ...activity[0], rawInput: undefined, _meta: undefined }).toEqual({
        sessionUpdate: "tool_call",
        toolCallId: "approved-shell",
        kind: "execute",
        title: "APPROVED_COMMAND_WITNESS",
        status: "in_progress",
        content: [{ type: "terminal", terminalId: "approved-shell" }],
        rawInput: undefined,
        _meta: undefined,
      });
      if (status === "completed") {
        expect(activity[1]).toEqual({
          sessionUpdate: "tool_call_update",
          toolCallId: "approved-shell",
          _meta: {
            terminal_output_delta: { data: "APPROVED_WITNESS", terminal_id: "approved-shell" },
          },
        });
      }
      const completion = activity.at(-1);
      expect(completion?.["status"]).toBe(status);
      expect(completion?.["rawOutput"]).toEqual(
        status === "completed"
          ? { formatted_output: "APPROVED_WITNESS", exit_code: 0 }
          : { formatted_output: "", exit_code: null },
      );
    });
  }

  it("EA4: interleaved Claude sessions each carry their own assistant message", function* () {
    const adapter = yield* useAdapter("claude", CLAUDE_ENV);
    yield* initialize(adapter);
    const first = yield* openSession(adapter);
    const second = yield* openSession(adapter);

    const alpha = yield* effectionSpawn(() => prompt(adapter, first));
    const beta = yield* effectionSpawn(() => prompt(adapter, second));
    const [one, two] = yield* all([alpha, beta]);

    expect(metaOf(one, "claudeCode")).toEqual({ assistantMessageUuid: `uuid:${first}` });
    expect(metaOf(two, "claudeCode")).toEqual({ assistantMessageUuid: `uuid:${second}` });
    expect(first).not.toBe(second);
  });

  it("EA6: Codex reports its backend's acceptance, on its own session, before answering", function* () {
    const adapter = yield* useAdapter("codex", CODEX_ENV);
    yield* initialize(adapter);
    const first = yield* openSession(adapter);
    const second = yield* openSession(adapter);

    // Nothing yet: opening a session is not a backend accepting a turn, which
    // is the whole distinction this marker exists to carry.
    expect(acceptances(adapter)).toEqual([]);

    const alpha = yield* effectionSpawn(() => prompt(adapter, first));
    const beta = yield* effectionSpawn(() => prompt(adapter, second));
    yield* all([alpha, beta]);

    // One per accepted turn, each naming the session its turn started on, and
    // both already sent by the time their prompts answered.
    expect(acceptances(adapter).slice().sort()).toEqual([first, second].sort());
    expect(first).not.toBe(second);
  });

  it("EA7: Claude reports its SDK's acceptance, on its own session, before answering", function* () {
    const adapter = yield* useAdapter("claude", CLAUDE_ENV);
    yield* initialize(adapter);
    const first = yield* openSession(adapter);
    const second = yield* openSession(adapter);

    expect(acceptances(adapter)).toEqual([]);

    const alpha = yield* effectionSpawn(() => prompt(adapter, first));
    const beta = yield* effectionSpawn(() => prompt(adapter, second));
    yield* all([alpha, beta]);

    expect(acceptances(adapter).slice().sort()).toEqual([first, second].sort());
    expect(first).not.toBe(second);
  });

  it("EA19: after a clear-context approval Claude's notices still name the ACP session", function* () {
    const choices: string[] = [];
    const adapter = yield* useAdapter(
      "claude",
      { CLAUDE_CODE_EXECUTABLE: FAKE_PLAN_CLAUDE },
      undefined,
      (method, params) => {
        if (method !== "session/request_permission") {
          return {};
        }
        const { options } = PermissionQuestion.parse(params);
        const cleared = options.find((option) => option.name.includes("clear context"));
        if (cleared === undefined) {
          return { outcome: { outcome: "cancelled" } };
        }
        choices.push(cleared.name);
        return { outcome: { outcome: "selected", optionId: cleared.optionId } };
      },
    );
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);

    const response = yield* prompt(adapter, sessionId);

    expect(choices).toHaveLength(1);
    expect(response["stopReason"]).toBe("end_turn");
    // A client knows only the session it opened, and drops an update for another.
    expect(adapter.updates.filter((update) => update["sessionId"] !== sessionId)).toEqual([]);
    expect(JSON.stringify(adapter.updates)).toContain("Stop hook blocked: run the linter first");
    expect(JSON.stringify(adapter.updates).match(/"compaction_update"/g)).toHaveLength(1);
    expect(acceptances(adapter)).toEqual([sessionId]);
  });

  it("EA8: Codex reports acceptance for a turn a command started", function* () {
    // `/review` reaches the App Server by its own request rather than through
    // `turn/start`, and the turn it answers with is a turn the backend
    // accepted. A client that waits for acceptance before it retains anything
    // must not be left waiting because the turn was asked for by a command.
    const adapter = yield* useAdapter("codex", CODEX_ENV);
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);

    yield* adapter.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "/review" }],
    });

    expect(acceptances(adapter)).toEqual([sessionId]);
  });

  it("EA5: a second Codex turn on one session names the second turn", function* () {
    const adapter = yield* useAdapter("codex", CODEX_ENV);
    yield* initialize(adapter);
    const sessionId = yield* openSession(adapter);

    const first = yield* prompt(adapter, sessionId);
    const second = yield* prompt(adapter, sessionId);

    // Where the conversation reached, not where it started. A checkpoint that
    // reported the session's first turn forever would resume every later run
    // before work it had already done.
    expect(metaOf(first, "codex")).toEqual({ turnId: `turn:${sessionId}:1` });
    expect(metaOf(second, "codex")).toEqual({ turnId: `turn:${sessionId}:2` });
  });
  /**
   * The adapter resource reads one child's stdout for as long as it holds it.
   * The count is read after the resource has been torn down and before the
   * event is replayed, because a handler removed by its own event would leave
   * the same count behind as one the resource released.
   */
  it("releases the adapter's output handler with the resource", function* () {
    let child: ChildProcess | undefined;
    let live = 0;
    let before = 0;

    yield* scoped(function* () {
      const adapter = yield* useAdapter("claude", {});
      child = adapter.child;
      before = 0;
      live = adapter.child.stdout?.listenerCount("data") ?? 0;
    });

    if (!child) {
      throw new Error("the adapter never started");
    }

    expect(live).toBeGreaterThanOrEqual(before + 1);
    expect(child.stdout?.listenerCount("data") ?? 0).toBe(live - 1);

    child.stdout?.emit("data", Buffer.from("after the adapter was torn down"));

    expect(child.stdout?.listenerCount("data") ?? 0).toBe(live - 1);
  });

  it("EA9: interleaved Codex sessions each report the thread they opened", function* () {
    const adapter = yield* useAdapter("codex", CODEX_ENV);
    yield* initialize(adapter);

    const alpha = yield* effectionSpawn(() =>
      adapter.request("session/new", { cwd: process.cwd(), mcpServers: [] }),
    );
    const beta = yield* effectionSpawn(() =>
      adapter.request("session/new", { cwd: process.cwd(), mcpServers: [] }),
    );
    const [one, two] = yield* all([alpha, beta]);

    // The App Server named each thread, so this is the identity that surface
    // emitted compared with what the adapter reported on `_meta`. A top-level
    // session id cannot stand in: a client reading that cannot tell an identity
    // the provider allocated from one it invented itself.
    expect(metaOf(one, "agentSessionId")).toBe(one["sessionId"]);
    expect(metaOf(two, "agentSessionId")).toBe(two["sessionId"]);
    // Two at once, so an adapter reporting anything session-global — the last
    // thread it opened, say — hands at least one of them the other's answer.
    expect(metaOf(one, "agentSessionId")).not.toBe(metaOf(two, "agentSessionId"));
  });

  it("EA10: reopening a Codex session reports the thread the App Server reopened", function* () {
    const adapter = yield* useAdapter("codex", CODEX_ENV);
    yield* initialize(adapter);
    // A thread opened first, so the reopened answers below are distinguishable
    // from the most recent thread this adapter process created.
    const opened = yield* openSession(adapter);

    const resumed = yield* adapter.request("session/resume", {
      sessionId: "thread-resumed",
      cwd: process.cwd(),
      mcpServers: [],
    });
    const loaded = yield* adapter.request("session/load", {
      sessionId: "thread-loaded",
      cwd: process.cwd(),
      mcpServers: [],
    });

    // Continuing a conversation needs its identity as much as starting one
    // does, and reopening is the route a run takes on every turn after the
    // first.
    expect(metaOf(resumed, "agentSessionId")).toBe("thread-resumed");
    expect(metaOf(loaded, "agentSessionId")).toBe("thread-loaded");
    expect(metaOf(resumed, "agentSessionId")).not.toBe(opened);
    expect(metaOf(loaded, "agentSessionId")).not.toBe(opened);
  });

  it("H4: Codex forwards the selected host's catalog and applies its exact model and effort", function* () {
    const log = join(yield* useCaseDirectory(), "host.log");
    const adapter = yield* useAdapter("codex", {
      ...CODEX_ENV,
      FAKE_CODEX_CATALOG: "sol",
      FAKE_CODEX_LOG: log,
    });
    yield* initialize(adapter);
    const opened = yield* adapter.request("session/new", { cwd: process.cwd(), mcpServers: [] });
    const sessionId = opened["sessionId"];

    // The host's own choices, in its order, before any turn exists.
    expect(selector(opened, "model")).toEqual({
      currentValue: "gpt-6.1-sol",
      values: ["gpt-6.1-sol", "gpt-5.6-sol"],
    });
    expect(selector(opened, "reasoning_effort")).toEqual({
      currentValue: "medium",
      values: ["low", "medium", "high", "xhigh"],
    });
    expect((yield* hostRequests(log)).filter((entry) => entry.method === "turn/start")).toEqual([]);

    const modelSet = yield* adapter.request("session/set_config_option", {
      sessionId,
      configId: "model",
      value: "gpt-6.1-sol",
    });
    expect(selector(modelSet, "model")?.currentValue).toBe("gpt-6.1-sol");
    const effortSet = yield* adapter.request("session/set_config_option", {
      sessionId,
      configId: "reasoning_effort",
      value: "high",
    });
    expect(selector(effortSet, "reasoning_effort")?.currentValue).toBe("high");

    yield* adapter.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hello" }],
    });
    const turns = (yield* hostRequests(log)).filter((entry) => entry.method === "turn/start");
    expect(turns).toHaveLength(1);
    expect(turns[0]?.params).toMatchObject({ model: "gpt-6.1-sol", effort: "high" });
  });

  it("H4: a host catalog without the model's effort selector offers none and starts no turn", function* () {
    const log = join(yield* useCaseDirectory(), "host.log");
    const adapter = yield* useAdapter("codex", {
      ...CODEX_ENV,
      FAKE_CODEX_CATALOG: "no-selector",
      FAKE_CODEX_LOG: log,
    });
    yield* initialize(adapter);
    const opened = yield* adapter.request("session/new", { cwd: process.cwd(), mcpServers: [] });

    // The configured model is still named, but nothing claims an effort for it.
    expect(selector(opened, "model")?.currentValue).toBe("gpt-6.1-sol");
    expect(selector(opened, "reasoning_effort")).toBeUndefined();
    let refusal: string | undefined;
    try {
      yield* adapter.request("session/set_config_option", {
        sessionId: opened["sessionId"],
        configId: "reasoning_effort",
        value: "high",
      });
    } catch (error) {
      refusal = error instanceof Error ? error.message : String(error);
    }
    expect(refusal).toContain("session/set_config_option");
    expect((yield* hostRequests(log)).filter((entry) => entry.method === "turn/start")).toEqual([]);
  });

  it("H2: a Codex adapter with no host CLI refuses without resolving a bundled agent", function* () {
    const directory = yield* useCaseDirectory();
    const sentinel = join(directory, "bundled.log");
    const emptyPath = join(directory, "empty bin");
    yield* ensureDir(emptyPath);
    const adapter = yield* useAdapter(
      "codex",
      { CODEX_PATH: "", PATH: emptyPath },
      function* (entry) {
        // Where the previous adapter resolved its bundled CLI from. Planting one
        // makes any such resolution observable rather than merely failing.
        const bundled = join(dirname(dirname(dirname(entry))), "..", "@openai", "codex", "bin");
        yield* ensureDir(bundled);
        yield* writeTextFile(
          join(bundled, "codex.js"),
          `require("node:fs").appendFileSync(${JSON.stringify(sentinel)}, "bundled\\n");\n`,
        );
      },
    );
    const outcome = yield* adapter.closed;
    expect(outcome.code === 0 && outcome.signal === null).toBe(false);
    expect(yield* exists(sentinel)).toBe(false);
  });

  it("HC EA11: Claude confirms each Query identity before returning it", function* () {
    const adapter = yield* useAdapter("claude", CLAUDE_ENV);
    yield* initialize(adapter);
    const [one, two] = yield* all([
      adapter.request("session/new", { cwd: process.cwd(), mcpServers: [] }),
      adapter.request("session/new", { cwd: process.cwd(), mcpServers: [] }),
    ]);
    expect(metaOf(one, "agentSessionId")).toBe(one["sessionId"]);
    expect(metaOf(two, "agentSessionId")).toBe(two["sessionId"]);
    expect(metaOf(one, "agentSessionId")).not.toBe(metaOf(two, "agentSessionId"));
    expect(acceptances(adapter)).toEqual([]);
  });
  it("HC Claude confirms exact resume and load without accepting a turn", function* () {
    const adapter = yield* useAdapter("claude", CLAUDE_ENV);
    yield* initialize(adapter);
    for (const method of ["session/resume", "session/load"]) {
      const sessionId = "11111111-1111-4111-8111-111111111111";
      const response = yield* adapter.request(method, {
        sessionId,
        cwd: process.cwd(),
        mcpServers: [],
      });
      expect(metaOf(response, "agentSessionId")).toBe(sessionId);
      yield* adapter.request("session/close", { sessionId });
    }
    expect(acceptances(adapter)).toEqual([]);
    const log = yield* readTextFile(adapter.log);
    expect(log).toContain("resume");
    expect(log).not.toContain('"type":"user"');
  });

  for (const confirmation of [
    "absent",
    "failed",
    "conflicting",
    "wrong-event",
    "mismatch",
    "stream-error",
    "missing-history",
  ]) {
    it(`HC Claude refuses ${confirmation} confirmation before a user prompt`, function* () {
      const adapter = yield* useAdapter("claude", {
        ...CLAUDE_ENV,
        FAKE_CLAUDE_CONFIRMATION: confirmation,
      });
      yield* initialize(adapter);
      let failure;
      try {
        yield* adapter.request("session/resume", {
          sessionId: "11111111-1111-4111-8111-111111111111",
          cwd: process.cwd(),
          mcpServers: [],
        });
      } catch (error) {
        failure = String(error);
      }
      expect(failure).toBeDefined();
      expect(acceptances(adapter)).toEqual([]);
      expect(yield* readTextFile(adapter.log)).not.toContain('"type":"user"');
    });
  }

  it("HC Claude refuses conflicting confirmation during optional setup", function* () {
    let root: string | undefined;
    yield* ensure(function* () {
      if (root !== undefined) {
        yield* rm(root, { recursive: true, force: true });
      }
    });
    root = yield* until(mkdtemp(join(tmpdir(), "xmd startup conflict ")));
    const adapter = yield* useAdapter("claude", {
      ...CLAUDE_ENV,
      CLAUDE_CONFIG_DIR: root,
      ANTHROPIC_MODEL: "",
      FAKE_CLAUDE_CONFIRMATION: "conflicting",
      FAKE_CLAUDE_CONFLICT_AT: "context-request",
    });
    yield* initialize(adapter);
    let failure;
    try {
      yield* adapter.request("session/resume", {
        sessionId: "11111111-1111-4111-8111-111111111111",
        cwd: root,
        mcpServers: [],
      });
    } catch (error) {
      failure = String(error);
    }
    const log = yield* readTextFile(adapter.log);
    expect(log).toContain('"event":"conflict-at-context-request"');
    expect(failure).toContain("Claude SessionStart identity confirmation failed");
    expect(acceptances(adapter)).toEqual([]);
    expect(log).not.toContain('"type":"user"');
  });

  it("HC Claude cancellation joins the held startup Query with no late response", function* () {
    let adapter: Adapter | undefined;
    let answered = false;
    yield* scoped(function* () {
      const live = yield* useAdapter("claude", {
        ...CLAUDE_ENV,
        FAKE_CLAUDE_CONFIRMATION: "held",
        FAKE_CLAUDE_HELD_HELPER: "1",
      });
      adapter = live;
      yield* initialize(live);
      const opening = yield* effectionSpawn(function* () {
        yield* openSession(live);
        answered = true;
      });
      let started = false;
      while (!started) {
        try {
          started = (yield* readTextFile(live.log)).includes('"control_request"');
        } catch {
          /* The CLI has not created its log yet. */
        }
        if (!started) {
          yield* sleep(10);
        }
      }
      yield* opening.halt();
      expect(acceptances(live)).toEqual([]);
      live.child.stdin?.end();
      yield* live.closed;
      expect(yield* readTextFile(live.log)).toContain(
        '"event":"helper-close","code":0,"signal":null',
      );
    });
    if (adapter === undefined) {
      throw new Error("the adapter never started");
    }
    expect(yield* adapter.closed).toEqual({ code: 0, signal: null });
    expect(acceptances(adapter)).toEqual([]);
    expect(
      adapter.replies.some((reply) => {
        const result = reply["result"];
        return (
          typeof result === "object" &&
          result !== null &&
          typeof Reflect.get(result, "sessionId") === "string"
        );
      }),
    ).toBe(false);
    expect(answered).toBe(false);
  });

  it("HC Claude startup disposal joins the backend and its held helper before returning", function* () {
    const root = yield* until(mkdtemp(join(tmpdir(), "xmd disposal ")));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const adapters = createEmbeddedAdapters(join(root, "adapters"));
    yield* adapters.materialize("claude");
    const done = withResolvers<{ error: string | undefined; stdout: string; stderr: string }>();
    let observer: ChildProcess | undefined;
    yield* ensure(function* () {
      if (observer) {
        observer.kill();
        yield* done.operation;
      }
    });
    observer = execFile(
      "node",
      [join(FIXTURES, "claude-startup-disposal.mjs"), adapters.executablePath("claude"), root],
      {
        env: { ...process.env, CLAUDE_CODE_EXECUTABLE: FAKE_CLAUDE },
      },
      (error, stdout, stderr) => done.resolve({ error: error?.message, stdout, stderr }),
    );
    const result = yield* done.operation;
    expect(result.error).toBeUndefined();
    const observation = JSON.parse(result.stdout);
    console.log("startup disposal observations", JSON.stringify(observation));
    expect(observation.cleanupAtReturn.openingSettled).toBe(true);
    expect(observation.cleanupAtReturn.settingsDisposed).toBeGreaterThan(0);
    expect(observation.cleanupAtReturn.endedInputs).toBeGreaterThanOrEqual(2);
    expect(observation.events).toEqual(["dispose-start", "backend-close", "dispose-return"]);
    expect(observation.closedWhenDisposeReturned).toBe(true);
    expect(observation.outcome).toEqual({ code: 0, signal: null });
    expect(observation.helperClosed).toBe(true);
    expect(observation.result.status).toBe("refused");
    expect(observation.updates).toEqual([]);
    expect(observation.userMessages).toBe(0);
    expect(observation.remainingSessions).toBe(0);
  });

  it("HC Claude disposal waits for held native stdout after backend exit", function* () {
    const root = yield* until(mkdtemp(join(tmpdir(), "xmd disposal ")));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const adapters = createEmbeddedAdapters(join(root, "adapters"));
    yield* adapters.materialize("claude");
    const done = withResolvers<{ error: string | undefined; stdout: string; stderr: string }>();
    let observer: ChildProcess | undefined;
    yield* ensure(function* () {
      if (observer) {
        observer.kill();
        yield* done.operation;
      }
    });
    observer = execFile(
      "node",
      [
        join(FIXTURES, "claude-startup-disposal.mjs"),
        adapters.executablePath("claude"),
        root,
        "gated",
      ],
      {
        env: { ...process.env, CLAUDE_CODE_EXECUTABLE: FAKE_CLAUDE },
      },
      (error, stdout, stderr) => done.resolve({ error: error?.message, stdout, stderr }),
    );
    const result = yield* done.operation;
    expect(result.error).toBeUndefined();
    const observation = JSON.parse(result.stdout);
    expect(observation.events).toEqual(["dispose-start", "backend-close", "dispose-return"]);
    expect(observation.closedWhenDisposeReturned).toBe(true);
    expect(observation.outcome).toEqual({ code: 0, signal: null });
    expect(observation.returnedWhileHeld).toBe(false);
    expect(observation.result.status).toBe("refused");
    expect(observation.updates).toEqual([]);
    expect(observation.userMessages).toBe(0);
    expect(observation.remainingSessions).toBe(0);
  });

  it("HC Claude preserves settings and runs only a fixed internal hook with its Node", function* () {
    const adapter = yield* useAdapter("claude", CLAUDE_ENV);
    yield* initialize(adapter);
    yield* adapter.request("session/new", {
      cwd: process.cwd(),
      mcpServers: [],
      _meta: {
        claudeCode: {
          options: {
            settings: {
              env: { HC_USER_SETTING: "kept" },
              hooks: {
                SessionStart: [
                  { matcher: "startup", hooks: [{ type: "command", command: "user-owned-hook" }] },
                ],
              },
            },
          },
        },
      },
    });
    const first = JSON.parse((yield* readTextFile(adapter.log)).split("\n")[0]!);
    const args = first.argv;
    const settings = JSON.parse(args[args.indexOf("--settings") + 1]);
    expect(settings.env.HC_USER_SETTING).toBe("kept");
    expect(settings.hooks.SessionStart[0].hooks[0].command).toBe("user-owned-hook");
    const internal = settings.hooks.SessionStart[1];
    expect(internal.matcher).toBe("startup");
    expect(internal.hooks[0].type).toBe("command");
    expect(internal.hooks[0].command).toBe(process.execPath);
    expect(internal.hooks[0].args).toHaveLength(1);
    expect(internal.hooks[0].args[0]).toContain("xmd ea ");
    expect(internal.hooks[0].args[0]).toMatch(/session-start\.js$/);
    const result = yield* scoped(function* () {
      const done = withResolvers<{ failed: boolean; stdout: string; stderr: string }>();
      let hook: ChildProcess | undefined;
      yield* ensure(function* () {
        if (hook) {
          hook.kill();
          yield* done.operation;
        }
      });
      hook = execFile(internal.hooks[0].command, internal.hooks[0].args, (error, stdout, stderr) =>
        done.resolve({ failed: error !== null, stdout, stderr }),
      );
      hook.stdin?.end('{"session_id":"input-is-not-an-assertion"}');
      return yield* done.operation;
    });
    expect(result).toEqual({ failed: false, stdout: "", stderr: "" });
    let failure;
    try {
      yield* adapter.request("session/new", {
        cwd: process.cwd(),
        mcpServers: [],
        _meta: { claudeCode: { options: { settings: { disableAllHooks: true } } } },
      });
    } catch (error) {
      failure = String(error);
    }
    expect(failure).toContain("requires hooks");
    expect(acceptances(adapter)).toEqual([]);
  });
});

/** The continuation marker a client sends when its use names a model (#1177). */
const HAS_EXPLICIT_MODEL_META = "executablemd.has-explicit-model/v1";

/**
 * A Claude adapter over the stateful fake, with a private global model
 * preference and one conversation already running `running`.
 */
function* useResumable(
  running: string,
  environment: Record<string, string> = {},
): Operation<{ adapter: Adapter; sessionId: string; cwd: string }> {
  const root = yield* until(mkdtemp(join(tmpdir(), "xmd ea model ")));
  yield* ensure(() => rm(root, { recursive: true, force: true }));
  const sessionId = "22222222-2222-4222-8222-222222222222";
  yield* until(
    import("node:fs/promises").then(async (fs) => {
      await fs.mkdir(join(root, "state"));
      await fs.writeFile(join(root, "settings.json"), JSON.stringify({ model: "fable" }));
      await fs.writeFile(
        join(root, "state", `${sessionId}.json`),
        JSON.stringify({ model: running }),
      );
    }),
  );
  const adapter = yield* useAdapter("claude", {
    ...CLAUDE_ENV,
    CLAUDE_CONFIG_DIR: root,
    ANTHROPIC_MODEL: "",
    FAKE_CLAUDE_STATE_DIR: join(root, "state"),
    ...environment,
  });
  yield* initialize(adapter);
  // The conversation's own directory, so no project settings outside this
  // case decide the global preference.
  return { adapter, sessionId, cwd: root };
}

/** What a load/resume reports as the current model selection. */
function reportedModel(response: Record<string, unknown>): unknown {
  const options = response["configOptions"];
  if (!Array.isArray(options)) {
    return undefined;
  }
  return options.find((option) => option?.["id"] === "model")?.["currentValue"];
}

function* modelWrites(adapter: Adapter): Operation<string[]> {
  return (yield* readTextFile(adapter.log))
    .split("\n")
    .filter((line) => line.includes('"control":"set_model"'))
    .map((line) => JSON.parse(line).model);
}

describe("Tier EA — the Claude adapter's resumed model under an explicit use (#1177)", () => {
  it("EA15: a marked resume reports the exact running model and reasserts nothing", function* () {
    for (const method of ["session/resume", "session/load"]) {
      const { adapter, sessionId, cwd } = yield* useResumable("claude-fable-5");
      const response = yield* adapter.request(method, {
        sessionId,
        cwd,
        mcpServers: [],
        _meta: { [HAS_EXPLICIT_MODEL_META]: true },
      });
      expect(reportedModel(response)).toBe("claude-fable-5");
      expect(yield* modelWrites(adapter)).toEqual([]);
    }
  });

  it("EA16: a different context hint is a different exact id, reported verbatim", function* () {
    const { adapter, sessionId, cwd } = yield* useResumable("claude-fable-5[1m]", {
      FAKE_CLAUDE_MODELS: JSON.stringify([
        {
          value: "claude-fable-5",
          resolvedModel: "claude-fable-5",
          displayName: "A",
          description: "",
        },
        {
          value: "claude-fable-5[1m]",
          resolvedModel: "claude-fable-5[1m]",
          displayName: "B",
          description: "",
        },
      ]),
    });
    const response = yield* adapter.request("session/resume", {
      sessionId,
      cwd,
      mcpServers: [],
      _meta: { [HAS_EXPLICIT_MODEL_META]: true },
    });
    expect(reportedModel(response)).toBe("claude-fable-5[1m]");
  });

  for (const [name, environment, refusal] of [
    ["absent", { FAKE_CLAUDE_CONTEXT_USAGE: "absent" }, "reported no model"],
    ["failed", { FAKE_CLAUDE_CONTEXT_USAGE: "fail" }, "could not report the model it runs"],
    [
      "unrepresentable",
      {
        FAKE_CLAUDE_MODELS: JSON.stringify([
          {
            value: "default",
            resolvedModel: "claude-fable-5-1",
            displayName: "D",
            description: "",
          },
          { value: "fable", resolvedModel: "claude-fable-5-1", displayName: "F", description: "" },
        ]),
      },
      "none of its offered models names exactly",
    ],
  ] as const) {
    it(`EA17: a marked resume refuses a ${name} observation as an invalid request`, function* () {
      const { adapter, sessionId, cwd } = yield* useResumable("fable", environment);
      let failure = "";
      try {
        yield* adapter.request("session/resume", {
          sessionId,
          cwd,
          mcpServers: [],
          _meta: { [HAS_EXPLICIT_MODEL_META]: true },
        });
      } catch (error) {
        failure = String(error);
      }
      expect(failure).toContain(refusal);
      // Not a missing conversation, which a client could replace.
      expect(failure).toContain('"code":-32600');
      expect(yield* modelWrites(adapter)).toEqual([]);
      expect(yield* readTextFile(adapter.log)).not.toContain('"type":"user"');
    });
  }

  it("EA18: without the marker, resume and new keep the existing model choice", function* () {
    const { adapter, sessionId, cwd } = yield* useResumable("claude-fable-5");
    const resumed = yield* adapter.request("session/resume", {
      sessionId,
      cwd,
      mcpServers: [],
    });
    // The global preference is reasserted, exactly as before.
    expect(reportedModel(resumed)).toBe("fable");
    expect(yield* modelWrites(adapter)).toEqual(["fable"]);
    // A fresh session ignores the marker: there is nothing resumed to observe.
    const fresh = yield* adapter.request("session/new", {
      cwd,
      mcpServers: [],
      _meta: { [HAS_EXPLICIT_MODEL_META]: true },
    });
    expect(reportedModel(fresh)).toBe("fable");
  });
});
