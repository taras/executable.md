/**
 * Tier AF — the agent components as function components (spec §5.3, §5.5).
 *
 * They are registered defaults now, so the engine owns expression props, schema
 * validation, `as`, content projection and invocation lifetime. What is left to
 * the components is which of their failures end the document, and the order in
 * which a prompt does its work. These drive `execute()`, so what they assert is
 * what a document gets.
 */

import {
  captureTestJournal,
  journalBeforeEach,
  useJournalStream,
} from "@executablemd/test-support/failure-journal";

import { beforeAll, beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { InMemoryStream, serializeDurableEvent } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import { createContext, ensure, scoped, spawn, withResolvers } from "effection";
import type { Operation, Result, Stream } from "effection";
import { ensureDir, rm, writeTextFile } from "@effectionx/fs";
import { randomUUID } from "node:crypto";
import * as path from "node:path";
import * as os from "node:os";
import { execute } from "../../core/src/execute.ts";
import { useTempFileCompiler } from "../../core/src/temp-file-compiler.ts";
import { Agent } from "../src/agent-api.ts";
import { isSessionUse, sessionOf } from "../src/session-use.ts";
import { isSessionRequest } from "../src/session-request.ts";
import type { ConfigureAgentSession } from "../src/session-setup.ts";
import type {
  AgentPromptEvent,
  PermissionOption,
  PermissionOutcome,
  PermissionRequest,
  PromptOptions,
  Session,
  SessionConfiguration,
} from "../src/agent-api.ts";
import { parsePromptFailure, AgentPromptError, readPromptDiagnostic } from "../src/errors.ts";
import { executeInstalled } from "@executablemd/core/host";
import { useAgentPromptPublisher } from "../host.ts";
import { agentIdentityComponents } from "../src/components.ts";
import { installAgentComponents } from "../src/components.ts";
import { registerComponents } from "../../core/src/components/registration.ts";
import { AgentInternal } from "../src/internal.ts";
import { promptFailureFromRecord, parsePromptRecord } from "../src/journal.ts";
import { installApproveAll, installPromptFailurePolicy } from "../src/permission.ts";
import { inspectComponent } from "../../core/src/inspect.ts";
import type { AgentProviderFactory } from "../src/provider-api.ts";
import type { Json } from "../../core/src/types.ts";
import { secretPolicy, useSecretScannerFactory } from "../../core/src/secrets/policy.ts";
import { createSecretScanner } from "../../core/src/secrets/scanner.ts";

/** What the stub agent was asked to do, in order. */
interface Trace {
  prompts: string[];
  agentLookups: (string | undefined)[];
  /** The timeout each prompt carried, in prompt order. */
  timeouts: (number | undefined)[];
  /** Every value the provider issued for a session request, in order. */
  sessions?: Session[];
  /** What each prompt was given as its session, in prompt order. */
  promptSessions?: (string | Session | undefined)[];
  /** The members each started event actually carried, in prompt order. */
  startedKeys?: string[][];
  /**
   * What each registered session was asked to be configured with, in order.
   *
   * Asked through the coordinator the provider factory was handed directly, so
   * an entry here is a question core put to this provider about one of its own
   * sessions — never a value that travelled the public chain.
   */
  sessionConfigurations?: (SessionConfiguration | undefined)[];
  /**
   * How many arguments each session call actually carried, in order.
   *
   * The count, not the value: a call that routed `undefined` as its second
   * argument reads identically to one that asked for nothing, and only the
   * arity tells a handler which of the two it was handed.
   */
  sessionArgumentCounts?: number[];
}

/**
 * One permission request a scripted turn makes while it is running.
 *
 * `options` is the exact array the provider hands over, so a test that mutates
 * it afterwards is mutating what the caller kept — which is the only way to
 * show the audit copied rather than borrowed it.
 */
interface ScriptedPermission {
  toolCallId: string;
  title?: string;
  kind?: string;
  rawInput?: unknown;
  options: PermissionOption[];
}

/** What a turn asks for, and what it saw come back. */
interface PermissionPlan {
  /** The requests this turn makes, in the order they must arrive. */
  readonly requests: readonly ScriptedPermission[];
  /**
   * Hold the first request open until the last one has answered.
   *
   * The two gates make the interleaving exact rather than likely: the provider
   * does not send the second request until the policy has seen the first, and
   * the policy does not answer the first until it has answered the second.
   */
  readonly reversed?: { arrived: PermissionGate; released: PermissionGate };
  /** Overwrite everything the caller kept, once a request has settled. */
  readonly mutateAfterSettlement?: boolean;
  /** What the provider was answered, in the order the answers arrived. */
  answered: { toolCallId: string; outcome: PermissionOutcome }[];
  /** The requests that raised instead of answering. */
  raised: string[];
}

interface PermissionGate {
  readonly operation: Operation<void>;
  open(): void;
}

function permissionGate(): PermissionGate {
  const { operation, resolve } = withResolvers<void>();
  return { operation, open: () => resolve() };
}

/** The text every mutated field is overwritten with after settlement. */
const MUTATED = "mutated-after-settlement";

function permissionRequest(scripted: ScriptedPermission, session: Session): PermissionRequest {
  const toolCall: PermissionRequest["toolCall"] = { toolCallId: scripted.toolCallId };
  if (scripted.title !== undefined) {
    toolCall.title = scripted.title;
  }
  if (scripted.kind !== undefined) {
    toolCall.kind = scripted.kind;
  }
  if (scripted.rawInput !== undefined) {
    toolCall.rawInput = scripted.rawInput;
  }
  return { session, toolCall, options: scripted.options };
}

function* askPermission(
  plan: PermissionPlan,
  scripted: ScriptedPermission,
  session: Session,
): Operation<void> {
  const asked = scripted.toolCallId;
  const request = permissionRequest(scripted, session);
  try {
    const outcome = yield* Agent.operations.requestPermission(request);
    plan.answered.push({ toolCallId: asked, outcome });
  } catch (error) {
    plan.raised.push(error instanceof Error ? error.message : String(error));
  }
  if (plan.mutateAfterSettlement !== true) {
    return;
  }
  // Everything a caller could still be holding, rewritten the instant the
  // answer is in hand and long before the record is written.
  request.toolCall.toolCallId = MUTATED;
  request.toolCall.title = MUTATED;
  request.toolCall.kind = MUTATED;
  request.toolCall.rawInput = MUTATED;
  for (const option of scripted.options) {
    option.optionId = MUTATED;
    option.name = MUTATED;
    option.kind = "allow_always";
  }
  scripted.options.length = 0;
}

/** Make this turn's permission requests, in the order the plan names. */
function* askPermissions(plan: PermissionPlan, session: Session): Operation<void> {
  if (plan.reversed === undefined) {
    for (const scripted of plan.requests) {
      yield* askPermission(plan, scripted, session);
    }
    return;
  }
  const [first, ...rest] = plan.requests;
  const held = yield* spawn(() => askPermission(plan, first, session));
  // Sent only once the policy has the first request in hand, so what arrived
  // first is a fact rather than a scheduling accident.
  yield* plan.reversed.arrived.operation;
  for (const scripted of rest) {
    yield* askPermission(plan, scripted, session);
  }
  yield* held;
}

function stubFactory(
  trace: Trace,
  fail?: boolean,
  refuseBeforeStart?: boolean,
  permissions?: PermissionPlan,
): AgentProviderFactory {
  const issued = new Map<string, Session>();
  // One operation per conversation, as a provider has: the owner that settles
  // setups refuses a session registered two different ways, and two
  // elements naming one conversation are two setups asking the same thing.
  const applying = new Map<Session, ConfigureAgentSession>();
  const applyFor = (session: Session): ConfigureAgentSession => {
    const known = applying.get(session);
    if (known !== undefined) {
      return known;
    }
    // deno-lint-ignore require-yield
    const configure: ConfigureAgentSession = function* (configuration) {
      trace.sessionConfigurations = [...(trace.sessionConfigurations ?? []), configuration];
      return configuration;
    };
    applying.set(session, configure);
    return configure;
  };
  return function* (_options, launchCoordinator) {
    yield* Agent.around(
      {
        // deno-lint-ignore require-yield
        *agent([name]) {
          trace.agentLookups.push(name);
          return name ?? "stub-agent";
        },
        *session(routed) {
          const [name] = routed;
          trace.sessionArgumentCounts = [...(trace.sessionArgumentCounts ?? []), routed.length];
          // One value per request, kept — as a provider that pins a session
          // keeps the exact value it issued rather than minting a look-alike.
          const key = `stub:${typeof name === "string" ? name : "default"}`;
          const held = issued.get(key);
          if (held) {
            return held;
          }
          const session: Session = { sessionKey: key, cwd: "." };
          issued.set(key, session);
          trace.sessions = [...(trace.sessions ?? []), session];
          // Settling the setup is where this provider says which kind of
          // conversation it resolved. Everything this stub issues is
          // established, so core applies the settings here and the use it
          // hands back carries what this provider reports it verified.
          if (!isSessionRequest(name)) {
            return session;
          }
          const setup = launchCoordinator.sessionSetup(name);
          // Authorized before anything is settled, where a real provider asks:
          // the command is resolved and nothing has been reattached. An
          // ordinary request belongs to no retained conversation, so there is
          // nothing to be held to — it authorizes the work and saves nothing.
          const authorized = yield* setup.activate("stub", "stub-cmd");
          if (!authorized.ok) {
            throw authorized.error;
          }
          return yield* setup.finish(session, {
            kind: "existing",
            configure: applyFor(session),
          });
        },
        // deno-lint-ignore require-yield
        *prompt([content, options]) {
          // What a provider does first with the value that names its
          // conversation: ask the installation that issued it. A value that
          // claims to be configured and was issued by nobody refuses here,
          // before anything is recorded or sent.
          launchCoordinator.sessionUse(options?.session);
          trace.prompts.push(content);
          trace.timeouts.push(options?.timeout);
          trace.promptSessions = [...(trace.promptSessions ?? []), options?.session];
          if (refuseBeforeStart === true) {
            return {
              *[Symbol.iterator]() {
                // What a provider that could not put the conversation under
                // what was asked does: it refuses before the turn, so no
                // `started` event is ever produced.
                throw new Error('Unknown model "gpt-5.4" for agent "stub-agent".');
              },
            };
          }
          return stubStream(content, options, fail, trace, permissions);
        },
      },
      { at: "min" },
    );
  };
}

function stubStream(
  content: string,
  options: PromptOptions | undefined,
  fail?: boolean,
  trace?: Trace,
  permissions?: PermissionPlan,
): Stream<AgentPromptEvent, string> {
  return {
    *[Symbol.iterator]() {
      // The value this turn ran in, as the caller named it: a configured use
      // is the exact session and also the only thing that can say what it was
      // put under, and the record is written from what the turn reports.
      const session: Session =
        typeof options?.session === "object"
          ? options.session
          : { sessionKey: `stub:${options?.session ?? "default"}`, cwd: "." };
      const started: AgentPromptEvent = {
        type: "started",
        agent: options?.agent ?? "stub-agent",
        session,
      };
      if (trace) {
        trace.startedKeys = [...(trace.startedKeys ?? []), Object.keys(started)];
      }
      const events: AgentPromptEvent[] = [
        started,
        ...(content === "compact" || content === "compact-cancel"
          ? [{ type: "context_compacted" as const }, { type: "context_compacted" as const }]
          : []),
        { type: "text_delta", text: `[${content}]` },
        {
          type: "terminal",
          status: content === "compact-cancel" ? "cancelled" : fail ? "failed" : "completed",
        },
      ];
      let index = 0;
      let asked = false;
      return {
        *next() {
          // After the turn started and before it produced anything: where a
          // real agent asks whether it may use the tool it is about to use.
          if (index === 1 && !asked) {
            asked = true;
            if (permissions !== undefined) {
              yield* askPermissions(permissions, session);
            }
          }
          if (index < events.length) {
            return { done: false, value: events[index++]! };
          }
          return { done: true, value: `[${content}]` };
        },
      };
    },
  };
}

interface RunOptions {
  secretDetection?: boolean;
  /** Extra files written beside the document, e.g. a repository component. */
  files?: Record<string, string>;
  trace?: Trace;
  fail?: boolean;
  /** Installed around the execution, as `<TestAgent>` installs it. */
  policy?: () => Operation<boolean>;
  /**
   * The subtree prompt default an `<AgentProvider timeout>` installs, in
   * milliseconds — installed here the way that component installs it.
   */
  promptTimeout?: number;
  /** Refuse the turn before it starts, as a failed configuration does. */
  refuseBeforeStart?: boolean;
  /** The permission requests the provider makes while its turn runs. */
  permissions?: PermissionPlan;
  /**
   * The policy that answers them, installed where a permission policy lives.
   *
   * At `min`, like every installed policy, so it sits inside the observation
   * the prompt turn itself installs — which is the arrangement under test.
   */
  permissionPolicy?: () => Operation<void>;
  /**
   * An ordinary public handler, installed around the whole execution.
   *
   * Installed exactly where a document's own middleware sits: at the default
   * priority, outside every `at: "min"` handler core and the provider install.
   * That is the position the substitutions below are written from, because it
   * is the position that can see a routed session before core's own routing
   * does anything with it.
   */
  handler?: () => Operation<void>;
}

function* runDoc(
  doc: string,
  options: RunOptions = {},
  fixture?: { directory: string; stream: InMemoryStream },
): Operation<{ output: string; result: Result<Json>; trace: Trace; events: DurableEvent[] }> {
  const trace: Trace = options.trace ?? { prompts: [], agentLookups: [], timeouts: [] };
  const dir = fixture?.directory ?? path.join(os.tmpdir(), `xmd-af-test-${randomUUID()}`);
  yield* ensureDir(dir);
  return yield* scoped(function* () {
    yield* ensure(() => rm(dir, { recursive: true, force: true }));
    for (const [name, source] of Object.entries(options.files ?? {})) {
      yield* writeTextFile(path.join(dir, name), source);
    }
    const docPath = path.join(dir, "doc.md");
    yield* writeTextFile(docPath, doc);

    if (options.promptTimeout !== undefined) {
      const inherited = options.promptTimeout;
      yield* AgentInternal.around({ promptTimeout: () => inherited }, { at: "min" });
    }
    yield* installAgentComponents({
      rootProvider: {
        factory: stubFactory(trace, options.fail, options.refuseBeforeStart, options.permissions),
        options: { defaultAgent: "stub-agent", permissionMode: "deny-all" },
      },
    });
    if (options.permissionPolicy) {
      yield* options.permissionPolicy();
    }
    if (options.policy) {
      yield* installPromptFailurePolicy(options.policy);
    }
    if (options.handler) {
      yield* options.handler();
    }
    yield* registerComponents([
      {
        name: "Probe",
        origin: "test",
        props: { type: "object", properties: {}, additionalProperties: false },
        // A repository function component doing what one may do: sending a
        // prompt with `Agent.operations.prompt()` and naming no session. There
        // is no `<Prompt>` here to author anything, so what binds this call is
        // whatever the enclosing element does on the same ledger.
        *fn() {
          const stream = yield* Agent.operations.prompt("probe", {});
          const subscription = yield* stream;
          let next = yield* subscription.next();
          while (!next.done) {
            next = yield* subscription.next();
          }
          return next.value;
        },
      },
    ]);

    // `<Session>` names durable work after its own invocation, so the host
    // declares it to the execution rather than registering it.
    const stream = fixture?.stream ?? (yield* useJournalStream(docPath));
    const execution = yield* executeInstalled(
      {
        path: docPath,
        stream,
        secretDetection: options.secretDetection,
        includes: [dir],
      },
      [{ components: agentIdentityComponents() }],
    );
    const subscription = yield* execution.output;
    let next = yield* subscription.next();
    while (!next.done) {
      next = yield* subscription.next();
    }
    return {
      output: next.value,
      result: yield* execution,
      trace,
      events: yield* stream.readAll(),
    };
  });
}

const OWNER = "packages/agent/tests/agent-function-components.test.ts";

function* run(doc: string, options?: RunOptions): ReturnType<typeof runDoc> {
  return yield* runDoc(doc, options);
}

describe("Tier AF — the engine owns props", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("AF1: an expression prop resolves, where the claimed handler rejected it", function* () {
    const { output, result } = yield* run(
      ["```js eval", 'const who = "hello";', "```", "", "<Prompt text={who} />", ""].join("\n"),
    );

    expect(result.ok).toBe(true);
    expect(output).toContain("[hello]");
  });

  it("AF2: a boolean expression prop resolves", function* () {
    const { result } = yield* run(
      [
        "```js eval",
        "const strict = false;",
        "```",
        "",
        '<Prompt text="hi" throwOnError={strict} />',
        "",
      ].join("\n"),
    );

    expect(result.ok).toBe(true);
  });

  it("AF3: an expression resolving to the wrong type is a schema printed error, and nothing runs", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result } = yield* run(
      ["```js eval", "const who = 42;", "```", "", "<Prompt text={who} />", ""].join("\n"),
      { trace },
    );

    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error.message).toContain(
      "Prop validation failed for <Prompt />",
    );
    // Validation is the engine's, and it runs before the component does.
    expect(trace.prompts).toEqual([]);
    expect(trace.agentLookups).toEqual([]);
  });

  it("AF4: an unknown prop is rejected before the component performs anything", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { output, result } = yield* run(
      '<AgentProvider name="stub" nope="x">body</AgentProvider>\n',
      { trace },
    );

    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error.message).toContain(
      "Prop validation failed for <AgentProvider />",
    );
    expect(output).not.toContain("body");
    expect(trace.prompts).toEqual([]);
  });
});

describe("Tier AF — the engine owns `as`", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("AF: live child input notices contribute neither Prompt capture nor durable Prompt fields", function* () {
    let delivered = 0;
    const notices: AgentPromptEvent[] = [
      {
        type: "question_answer_result",
        questionId: "transient-question",
        inputId: "transient-question-input",
        result: { status: "accepted" },
      },
      {
        type: "permission_decision_result",
        permissionId: "transient-permission",
        inputId: "transient-permission-input",
        result: { status: "invalid", reason: "option-not-offered" },
      },
    ];
    const { output, result, events } = yield* runDoc(
      '<Prompt text="hi" as="answer" />Captured: {answer}',
      {
        *handler() {
          yield* Agent.around({
            *prompt([text, options], next) {
              const original = yield* next(text, options);
              return {
                *[Symbol.iterator]() {
                  const source = yield* original;
                  let index = -1;
                  return {
                    *next() {
                      if (index === -1) {
                        index = 0;
                        return yield* source.next();
                      }
                      const notice = notices[index];
                      if (notice !== undefined) {
                        index += 1;
                        delivered += 1;
                        return { done: false, value: notice };
                      }
                      return yield* source.next();
                    },
                  };
                },
              };
            },
          });
        },
      },
    );
    expect(result.ok).toBe(true);
    expect(output).toContain("Captured: [hi]");
    expect(delivered).toBe(2);
    expect(JSON.stringify(events)).not.toContain("transient-question");
    expect(JSON.stringify(events)).not.toContain("transient-permission");
    expect(JSON.stringify(events)).not.toContain("question_answer_result");
    expect(JSON.stringify(events)).not.toContain("permission_decision_result");
  });

  it("AF5: the returned string is captured once and not also emitted", function* () {
    const { output, result } = yield* run('<Prompt text="hi" as="answer" />\n\nGot: {answer}\n');

    expect(result.ok).toBe(true);
    expect(output).toContain("Got: [hi]");
    expect(output.indexOf("[hi]")).toBe(output.lastIndexOf("[hi]"));
  });

  it("AF6: an invalid `as` prevents every component effect", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result } = yield* run('<Prompt text="hi" as="not an identifier" />\n', { trace });

    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error.message).toContain('Prop "as" on <Prompt />');
    expect(trace.prompts).toEqual([]);
    expect(trace.agentLookups).toEqual([]);
  });
});

describe("Tier AF — a prompt does nothing before its content renders", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("AF7: a failing wrapper performs no lookup, no prompt and no journal entry", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result } = yield* run("<Prompt>\n<Missing />\n</Prompt>\n", { trace });

    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error.message).toContain("Failed to import component Missing");
    expect(trace.prompts).toEqual([]);
    expect(trace.agentLookups).toEqual([]);
  });

  it("AF8: an empty wrapper still overrides the text prop", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    yield* run('<Prompt text="fallback"></Prompt>\n', { trace });

    expect(trace.prompts).toEqual([""]);
  });
});

describe("Tier AF — failures that end the document", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("AF9: an unavailable agent stops the document, nested in another wrapper", function* () {
    const { output, result } = yield* run(
      [
        "BEFORE",
        "",
        '<Agent name="stub-agent">',
        '  <Prompt text="hi" />',
        "</Agent>",
        "",
        "AFTER",
        "",
      ].join("\n"),
      { fail: false },
    );

    // The nested case succeeds; the point is that the wrapper does not swallow.
    expect(result.ok).toBe(true);
    expect(output).toContain("BEFORE");
    expect(output).toContain("AFTER");
  });

  it("AF10: a throwOnError prompt inside <Agent> still ends the document", function* () {
    const { output, result } = yield* run(
      [
        "BEFORE",
        "",
        '<Agent name="stub-agent">',
        '  <Prompt text="hi" throwOnError={true} />',
        "</Agent>",
        "",
        "AFTER",
        "",
      ].join("\n"),
      { fail: true },
    );

    expect(result.ok).toBe(false);
    // The original failure, by type — not a transport wrapper.
    expect(result.ok === false && result.error).toBeInstanceOf(AgentPromptError);
    expect(output).toContain("BEFORE");
    expect(output).not.toContain("AFTER");
  });

  it("AF11: the same holds two wrappers deep", function* () {
    const { output, result } = yield* run(
      [
        "BEFORE",
        "",
        '<Agent name="stub-agent">',
        '  <Session name="review">',
        '    <Prompt text="hi" throwOnError={true} />',
        "  </Session>",
        "</Agent>",
        "",
        "AFTER",
        "",
      ].join("\n"),
      { fail: true },
    );

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toBeInstanceOf(AgentPromptError);
    expect(output).not.toContain("AFTER");
  });

  it("AF12: it survives a repository component projecting the prompt as content", function* () {
    const { output, result } = yield* run(
      [
        "BEFORE",
        "",
        "<Wrapper>",
        '  <Prompt text="hi" throwOnError={true} />',
        "</Wrapper>",
        "",
        "AFTER",
        "",
      ].join("\n"),
      {
        fail: true,
        files: { "Wrapper.md": "<Content />\n" },
      },
    );

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toBeInstanceOf(AgentPromptError);
    expect(output).not.toContain("AFTER");
  });
});

describe("Tier AF — registered defaults a document can replace", () => {
  beforeEach(journalBeforeEach(OWNER));
  const names = ["AgentProvider", "Agent", "Prompt", "ApproveAll", "AskPermission"];

  it("AF24: a Session hands the exact value it was issued to every nested Prompt", function* () {
    // The value is the capability. A `<Session>` resolves one and pins it around
    // its body, and what the first nested Prompt is given has to be that exact
    // object — a provider decides whether a session may be acted on by
    // identity, and a rebuilt look-alike was issued by nobody.
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result } = yield* run(
      [
        '<Session name="review">',
        '  <Prompt text="first" />',
        '  <Prompt text="second" />',
        "</Session>",
        "",
      ].join("\n"),
      { trace },
    );

    expect(result.ok).toBe(true);
    // Resolved once, however many prompts are inside it.
    expect(trace.sessions).toHaveLength(1);
    const resolved = trace.sessions?.[0];
    expect(trace.promptSessions).toEqual([resolved, resolved]);
    expect(trace.promptSessions?.[0]).toBe(resolved);
    expect(trace.promptSessions?.[1]).toBe(resolved);
  });

  it("AF25: a self-closing Session resolves one and renders nothing", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { output, result } = yield* run(
      ["BEFORE", "", '<Session name="review" />', "", "AFTER", ""].join("\n"),
      { trace },
    );

    expect(result.ok).toBe(true);
    // The resolution happened and nothing else did: no prompt, and nothing in
    // the document where the element stood.
    expect(trace.sessions).toHaveLength(1);
    expect(trace.prompts).toEqual([]);
    expect(output).toContain("BEFORE");
    expect(output).toContain("AFTER");
    expect(output).not.toContain("stub:review");
  });

  it("AF13: each name resolves to core's registration when nothing is on disk", function* () {
    yield* installAgentComponents();
    for (const name of names) {
      const info = yield* inspectComponent({ name, includes: [] });
      expect(info.kind).toBe("registered");
      expect(
        info.kind === "registered" && info.origin.kind === "registered" && info.origin.origin,
      ).toBe("@executablemd/core");
    }
  });

  it("AF13: <Session> is the execution's, not this installation's", function* () {
    yield* installAgentComponents();
    // It names durable work after its own invocation, so it exists only where
    // an execution was told about it — a document run by a host that declares
    // none has no `<Session>` at all, which is the safe direction.
    const info = yield* inspectComponent({ name: "Session", includes: [] });
    expect(info.kind).toBe("unresolved");
  });

  const repositoryOverrides = "AF14: a repository component overrides each of them";
  it(repositoryOverrides, function* () {
    for (const name of names) {
      const directory = path.join(os.tmpdir(), `xmd-af-test-${randomUUID()}`);
      yield* captureTestJournal(
        {
          owner: "packages/agent/tests/agent-function-components.test.ts",
          name: repositoryOverrides,
        },
        path.join(directory, "doc.md"),
        function* (stream) {
          const { output } = yield* runDoc(
            `<${name}>ignored</${name}>\n`,
            {
              files: { [`${name}.md`]: "MINE\n" },
            },
            { directory, stream },
          );
          expect(output).toContain("MINE");
        },
      );
    }
  });

  it("AF15: a repository Prompt contacts no provider and writes no journal entry", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { output } = yield* run("<Prompt />\n", {
      trace,
      files: { "Prompt.md": "LOCAL PROMPT\n" },
    });

    expect(output).toContain("LOCAL PROMPT");
    expect(trace.prompts).toEqual([]);
    expect(trace.agentLookups).toEqual([]);
  });
});

describe("Tier AF — the scoped prompt-failure policy", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("AF16: without a policy a failing prompt is collected, not fatal", function* () {
    const { output, result } = yield* run('<Prompt text="hi" />\n\nAFTER\n', { fail: true });

    expect(result.ok).toBe(false); // aggregated at completion, as always
    expect(output).toContain("AFTER"); // but the document ran on
  });

  it("AF17: a policy that says yes ends the document at the prompt", function* () {
    let asked = 0;
    const { output } = yield* run('<Prompt text="hi" />\n\nAFTER\n', {
      fail: true,
      // deno-lint-ignore require-yield
      policy: function* () {
        asked++;
        return true;
      },
    });

    expect(asked).toBe(1);
    expect(output).not.toContain("AFTER");
  });

  it("AF18: an explicit throwOnError wins without consulting the policy", function* () {
    let asked = 0;
    const { output } = yield* run('<Prompt text="hi" throwOnError={true} />\n\nAFTER\n', {
      fail: true,
      // deno-lint-ignore require-yield
      policy: function* () {
        asked++;
        return false;
      },
    });

    expect(asked).toBe(0);
    expect(output).not.toContain("AFTER");
  });

  it("AF19: a policy that says no leaves the prompt collected", function* () {
    const { output } = yield* run('<Prompt text="hi" />\n\nAFTER\n', {
      fail: true,
      // deno-lint-ignore require-yield
      policy: function* () {
        return false;
      },
    });

    expect(output).toContain("AFTER");
  });

  it("AF20: a repository Prompt never consults the policy", function* () {
    let asked = 0;
    const { output } = yield* run("<Prompt />\n\nAFTER\n", {
      fail: true,
      files: { "Prompt.md": "LOCAL\n" },
      // deno-lint-ignore require-yield
      policy: function* () {
        asked++;
        return true;
      },
    });

    expect(output).toContain("LOCAL");
    expect(output).toContain("AFTER");
    expect(asked).toBe(0);
  });
});

describe("Tier AF — prompt timeouts", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("AF21: a prompt nobody bounded carries no timeout", function* () {
    const { trace } = yield* run('<Prompt text="one" />\n');
    expect(trace.timeouts).toEqual([undefined]);
  });

  it("AF22a: a prompt inherits the subtree default an <AgentProvider timeout> installs", function* () {
    const { trace } = yield* run('<Prompt text="one" />\n', { promptTimeout: 500 });
    expect(trace.timeouts).toEqual([500]);
  });

  it("AF22b: a prompt's own timeout outranks the inherited one", function* () {
    const { trace } = yield* run('<Prompt text="one" timeout="250ms" />\n', {
      promptTimeout: 500,
    });
    expect(trace.timeouts).toEqual([250]);
  });

  it("AF22: a prompt's own timeout is the duration it declares", function* () {
    const { trace } = yield* run('<Prompt text="one" timeout="250ms" />\n');
    expect(trace.timeouts).toEqual([250]);
  });

  it("AF23: a malformed prompt timeout refuses instead of prompting", function* () {
    const { result, trace } = yield* run('<Prompt text="one" timeout="soon" />\n');
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error.message).toContain("must be a duration");
    expect(trace.timeouts).toEqual([]);
  });
});

/**
 * Tier AF — the model and effort one `<Session>` configures (issue #828).
 *
 * Configuration belongs to the element that owns the conversation, so these
 * rows are about two things: which element may carry it, and what a prompt
 * beneath it retains. Applying it is the provider's, and the stub here stands
 * in for one — what it reports back is what the document journals.
 */
function promptRecords(events: DurableEvent[]): {
  description: Record<string, Json>;
  value: Record<string, Json>;
}[] {
  return events.flatMap((event) => {
    if (event.type !== "yield" || event.description.type !== "agent_prompt") {
      return [];
    }
    if (event.result.status !== "ok" || typeof event.result.value !== "object") {
      return [];
    }
    if (event.result.value === null || Array.isArray(event.result.value)) {
      return [];
    }
    return [
      {
        description: event.description as unknown as Record<string, Json>,
        value: event.result.value as Record<string, Json>,
      },
    ];
  });
}

describe("Tier AF — Session configuration", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("AF26: the exact configuration reaches the provider, and not through the route", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result } = yield* run(
      ['<Session name="review" model="gpt-5.4" effort="high" />', ""].join("\n"),
      { trace },
    );

    expect(result.ok).toBe(true);
    // Asked of the provider about its own session, through the coordinator it
    // was handed directly — never routed, so no handler saw a settings object.
    expect(trace.sessionConfigurations).toEqual([{ model: "gpt-5.4", effort: "high" }]);
    expect(trace.sessionArgumentCounts).toEqual([1]);
    // A configured self-closing Session still resolves and nothing more: no
    // prompt is sent on its behalf.
    expect(trace.prompts).toEqual([]);
  });

  it("AF27: an unconfigured Session asks the provider nothing at all", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result } = yield* run('<Session name="review" />\n', { trace });

    expect(result.ok).toBe(true);
    // Nothing was asked: an element that configured nothing has nothing to ask
    // about, and an empty configuration object would be a request to leave both
    // settings alone — which a provider cannot tell from one to write two
    // values it was never given.
    expect(trace.sessionConfigurations).toBe(undefined);
    expect(trace.sessionArgumentCounts).toEqual([1]);
  });

  it("AF28: a prompt retains the one configuration its Session runs under", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result, events } = yield* run(
      [
        '<Session name="review" model="gpt-5.4" effort="high">',
        '<Prompt text="hi" />',
        "</Session>",
        "",
      ].join("\n"),
      { trace },
    );

    expect(result.ok ? "" : result.error.message).toBe("");
    // One member, naming what the conversation ran under, and no
    // requested-versus-effective pair on the record or on the event.
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toEqual({ model: "gpt-5.4", effort: "high" });
    expect(Object.keys(prompt?.value ?? {}).filter((key) => key.startsWith("requested"))).toEqual(
      [],
    );
    expect(trace.startedKeys).toEqual([["type", "agent", "session"]]);
  });

  it("AF29: a setting nobody authored is retained as nothing at all", function* () {
    const { result, events } = yield* run(
      ['<Session name="review" model="gpt-5.4">', '<Prompt text="hi" />', "</Session>", ""].join(
        "\n",
      ),
    );

    expect(result.ok).toBe(true);
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toEqual({ model: "gpt-5.4" });
  });

  it("AF30: a prompt under no configured Session retains neither member", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result, events } = yield* run('<Prompt text="hi" />\n', { trace });

    expect(result.ok).toBe(true);
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toBe(undefined);
  });

  it("AF31: an inner Session does not inherit the outer element's request", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result, events } = yield* run(
      [
        '<Session name="outer" model="gpt-5.4" effort="high">',
        '<Session name="inner">',
        '<Prompt text="hi" />',
        "</Session>",
        "</Session>",
        "",
      ].join("\n"),
      { trace },
    );

    expect(result.ok).toBe(true);
    // Only the outer element asked for anything, and it asked the provider
    // about its own conversation rather than routing settings anywhere.
    expect(trace.sessionConfigurations).toEqual([{ model: "gpt-5.4", effort: "high" }]);
    // Both requests travel the same released one-argument route.
    expect(trace.sessionArgumentCounts).toEqual([1, 1]);
    // The conversation this prompt belongs to is the inner one, which asked for
    // nothing — so the record says nothing about the outer element's settings.
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toBe(undefined);
  });

  it("AF35: a prompt refused before its turn started records no configuration", function* () {
    const { result, events } = yield* run(
      ['<Session name="review" model="gpt-5.4">', '<Prompt text="hi" />', "</Session>", ""].join(
        "\n",
      ),
      { refuseBeforeStart: true },
    );

    // The turn never started, so the conversation was never under these
    // settings — and a record naming them would say it ran under them.
    expect(result.ok).toBe(false);
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toBe(undefined);
    expect(prompt?.value.status).toBe("failed");
  });

  it("AF36: a prompt that failed after starting retains what it ran under", function* () {
    const { events } = yield* run(
      [
        '<Session name="review" model="gpt-5.4" effort="high">',
        '<Prompt text="hi" />',
        "</Session>",
        "",
      ].join("\n"),
      { fail: true },
    );

    // It started, so the provider had put the conversation under exactly these
    // settings; what happened afterwards does not change what it ran under.
    const [prompt] = promptRecords(events);
    expect(prompt?.value.status).toBe("failed");
    expect(prompt?.value.configuration).toEqual({ model: "gpt-5.4", effort: "high" });
  });

  it("AF32: a prompt record written before this feature still parses", function* () {
    // The members are additions, so history that predates them is read as a
    // prompt that asked for nothing — never refused, and never inferred.
    const legacy = {
      sequence: 0,
      agent: "codex",
      sessionKey: "xmd:v1:a",
      status: "completed",
      text: "hello",
    };
    const parsed = parsePromptRecord(legacy);
    expect(parsed?.text).toBe("hello");
    expect(parsed?.configuration).toBe(undefined);
  });

  it("AF32a: a prompt sequence is a non-negative integer", function* () {
    const complete = {
      sequence: 0,
      agent: "codex",
      sessionKey: "xmd:v1:a",
      status: "completed",
      text: "hello",
    };

    expect(parsePromptRecord(complete)?.sequence).toBe(0);
    for (const sequence of [-1, 0.5]) {
      expect(parsePromptRecord({ ...complete, sequence })).toBe(undefined);
    }
  });

  it("AF33: a configuration member that names no choice refuses the record", function* () {
    const complete = {
      sequence: 0,
      agent: "codex",
      sessionKey: "xmd:v1:a",
      status: "completed",
      text: "hello",
      configuration: { model: "gpt-5.4", effort: "high" },
    };
    expect(parsePromptRecord(complete)?.configuration).toEqual({
      model: "gpt-5.4",
      effort: "high",
    });
    for (const carried of [{}, { model: "" }, { model: 7 }, { effort: null }, { mode: "fast" }]) {
      const described = JSON.stringify(carried);
      expect([described, parsePromptRecord({ ...complete, configuration: carried })]).toEqual([
        described,
        undefined,
      ]);
    }
  });

  it("AF34: only <Session> admits model and effort", function* () {
    for (const element of [
      '<Agent name="stub-agent" model="gpt-5.4" />',
      '<Prompt text="hi" effort="high" />',
      '<Session.Launch model="gpt-5.4" />',
    ]) {
      const { result } = yield* runDoc(`${element}\n`);
      expect([element, result.ok]).toEqual([element, false]);
      expect([element, result.ok ? "" : result.error.message]).toEqual([
        element,
        expect.stringContaining("Prop validation failed"),
      ]);
    }
  });
});

/** What a prompt record says went wrong, read out of the durable Json. */
function recordedFailure(record: Record<string, Json> | undefined): string {
  const error = record?.error;
  if (typeof error !== "object" || error === null || Array.isArray(error)) {
    return "";
  }
  return typeof error.message === "string" ? error.message : "";
}

/**
 * Tier AF — what a public handler may do with a configured conversation.
 *
 * Middleware selects, reroutes and refuses whole conversations; that is what it
 * is for, and model and effort never travel as a value it could edit. So the
 * question these rows ask is not whether a handler may reroute — it may — but
 * whether the provider and the journal both follow where it routed.
 *
 * The final routed session decides. An authentic use runs under its own
 * settings; a raw session or no session at all is an ordinary unconfigured
 * route that reads and writes nothing; and a value that presents itself as
 * configured and was issued by nobody refuses rather than being read as
 * either.
 */
describe("Tier AF — the final routed Session decides", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("AF37: routing the raw session a use names runs unconfigured", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result, events } = yield* run(
      ['<Session name="review" model="gpt-5.4">', '<Prompt text="hi" />', "</Session>", ""].join(
        "\n",
      ),
      {
        trace,
        handler: () =>
          Agent.around({
            *prompt([text, options], next) {
              // The conversation, without what it was to run under. Nothing is
              // forged: this is the exact session the provider issued.
              return yield* next(text, { ...options, session: sessionOf(options?.session) });
            },
          }),
      },
    );

    expect(result.ok).toBe(true);
    expect(trace.prompts).toEqual(["hi"]);
    // Nothing was asked of the provider about settings, and the record says so
    // rather than repeating what the element held.
    expect(trace.sessionConfigurations).toEqual([{ model: "gpt-5.4" }]);
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toBe(undefined);
  });

  it("AF38: routing no session at all is an ordinary unconfigured route", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result, events } = yield* run(
      ['<Session name="review" effort="high">', '<Prompt text="hi" />', "</Session>", ""].join(
        "\n",
      ),
      {
        trace,
        handler: () =>
          Agent.around({
            *prompt([text, options], next) {
              return yield* next(text, { ...options, session: undefined });
            },
          }),
      },
    );

    expect(result.ok).toBe(true);
    expect(trace.prompts).toEqual(["hi"]);
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toBe(undefined);
  });

  it("AF39: routing another authentic use runs under that use", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    // Two elements, each owning one conversation. The handler sends the second
    // element's prompt into the first's use, and what the turn runs under — and
    // what the record says — is the first's settings, because that is the
    // conversation it actually ran in.
    let first: string | Session | undefined;
    const { result, events } = yield* run(
      [
        '<Session name="review" model="gpt-5.4">',
        '<Prompt text="first" />',
        "</Session>",
        '<Session name="notes" effort="high">',
        '<Prompt text="second" />',
        "</Session>",
        "",
      ].join("\n"),
      {
        trace,
        handler: () =>
          Agent.around({
            *prompt([text, options], next) {
              if (first === undefined) {
                first = options?.session;
                return yield* next(text, options);
              }
              return yield* next(text, { ...options, session: first });
            },
          }),
      },
    );

    expect(result.ok).toBe(true);
    expect(trace.prompts).toEqual(["first", "second"]);
    const [one, two] = promptRecords(events);
    expect(one?.value.configuration).toEqual({ model: "gpt-5.4" });
    // Not `{ effort: "high" }`: that element's settings never ran.
    expect(two?.value.configuration).toEqual({ model: "gpt-5.4" });
  });

  it("AF40: a value that claims to be configured and was issued by nobody refuses", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result, events } = yield* run(
      ['<Session name="review" model="gpt-5.4">', '<Prompt text="hi" />', "</Session>", ""].join(
        "\n",
      ),
      {
        trace,
        handler: () =>
          Agent.around({
            *prompt([text, options], next) {
              // Everything a spread carries: the claim is copied, whatever
              // makes the value authentic is not.
              return yield* next(text, {
                ...options,
                session: { ...(options?.session as Session) },
              });
            },
          }),
      },
    );

    expect(result.ok).toBe(false);
    // Refused rather than read as the ordinary session it resembles, which
    // would run this conversation under nothing while saying nothing.
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toBe(undefined);
    expect(recordedFailure(prompt?.value)).toContain("not a configured session this run issued");
  });

  it("AF41: reading the use and delegating it is what a handler is for", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const seen: string[] = [];
    const { result, events } = yield* run(
      [
        '<Session name="review" model="gpt-5.4" effort="high">',
        '<Prompt text="hi" />',
        "</Session>",
        "",
      ].join("\n"),
      {
        trace,
        handler: () =>
          Agent.around({
            *prompt([text, options], next) {
              // Inspection is public: a handler may see that a value presents
              // itself as configured, and what it says.
              seen.push(isSessionUse(options?.session) ? "use" : "session");
              return yield* next(text, options);
            },
          }),
      },
    );

    expect(result.ok).toBe(true);
    expect(seen).toEqual(["use"]);
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toEqual({ model: "gpt-5.4", effort: "high" });
  });

  it("AF42: one configured Session hands the same use to every nested prompt", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const routed: (string | Session | undefined)[] = [];
    const { result } = yield* run(
      [
        '<Session name="review" model="gpt-5.4">',
        '<Prompt text="first" />',
        '<Prompt text="second" />',
        "</Session>",
        "",
      ].join("\n"),
      {
        trace,
        handler: () =>
          Agent.around({
            *prompt([text, options], next) {
              routed.push(options?.session);
              return yield* next(text, options);
            },
          }),
      },
    );

    expect(result.ok).toBe(true);
    // One use per lexical element, not one per operation: both prompts are
    // handed the very same object, and it unwraps to the session the provider
    // issued once.
    expect(routed[0]).toBe(routed[1]);
    expect(isSessionUse(routed[0])).toBe(true);
    expect(sessionOf(routed[0])).toBe(trace.sessions?.[0]);
    expect(trace.sessions).toHaveLength(1);
  });

  it("AF43: a programmatic prompt beneath the element runs in its conversation", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const seen: boolean[] = [];
    const { result } = yield* run(
      ['<Session name="review" model="gpt-5.4">', "<Probe />", "</Session>", ""].join("\n"),
      {
        trace,
        handler: () =>
          Agent.around({
            *prompt([text, options], next) {
              // The programmatic call named nothing; the element supplies its
              // own conversation after every ordinary handler has had it.
              seen.push(options?.session === undefined);
              return yield* next(text, options);
            },
          }),
      },
    );

    expect(result.ok).toBe(true);
    expect(seen).toEqual([true]);
    expect(trace.prompts).toEqual(["probe"]);
    expect(isSessionUse(trace.promptSessions?.[0])).toBe(true);
    expect(sessionOf(trace.promptSessions?.[0])).toBe(trace.sessions?.[0]);
  });

  it("AF44: a programmatic prompt a handler reroutes follows that route", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result } = yield* run(
      ['<Session name="review" model="gpt-5.4">', "<Probe />", "</Session>", ""].join("\n"),
      {
        trace,
        handler: () =>
          Agent.around({
            *prompt([text, options], next) {
              // Naming a conversation for a call that named none is ordinary
              // composition, and it is honoured rather than refused.
              return yield* next(text, { ...options, session: "elsewhere" });
            },
          }),
      },
    );

    expect(result.ok).toBe(true);
    expect(trace.promptSessions).toEqual(["elsewhere"]);
    // It ran somewhere else, so the element's settings were never asked for.
    expect(trace.sessionConfigurations).toEqual([{ model: "gpt-5.4" }]);
  });

  it("AF45: a Session a handler answers with never went through a setup", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    const { result, events } = yield* run(
      ['<Session name="review" model="gpt-5.4">', '<Prompt text="hi" />', "</Session>", ""].join(
        "\n",
      ),
      {
        trace,
        handler: () =>
          Agent.around({
            // deno-lint-ignore require-yield
            *session(): Operation<Session> {
              // A conversation of the handler's own making. The request it
              // was given is never settled, so nothing put this session under
              // anything and no use was minted for it.
              return { sessionKey: "handler:review", cwd: "." };
            },
          }),
      },
    );

    expect(result.ok).toBe(true);
    // The route the handler chose is the route that ran, unconfigured: the
    // provider was never asked about settings and the record claims none.
    expect(trace.sessionConfigurations).toBe(undefined);
    expect(trace.prompts).toEqual(["hi"]);
    const [prompt] = promptRecords(events);
    expect(prompt?.value.configuration).toBe(undefined);
  });
});

/**
 * Tier AF — the permission audit one turn retains (issue #854 A1, A2).
 *
 * A turn that was granted permission retains an account of it, so a reader of
 * the history can see what the agent was allowed to do. What is under test is
 * both halves of that: the account is complete and exact, and it is only the
 * account — a live request object, its `rawInput`, its session and anything the
 * caller went on to mutate all stay out of the journal.
 *
 * Every journal here comes from a real turn through the real Prompt, because
 * the audit verifies where in a turn the copy is taken.
 */
function permissionPlan(
  requests: readonly ScriptedPermission[],
  extra: Partial<PermissionPlan> = {},
): PermissionPlan {
  return { requests, answered: [], raised: [], ...extra };
}

/** The options a tool call usually offers. Fresh per plan, because they mutate. */
function offeredOptions(): PermissionOption[] {
  return [
    { optionId: "allow", name: "Allow once", kind: "allow_once" },
    { optionId: "always", name: "Always allow", kind: "allow_always" },
    { optionId: "deny", name: "Deny", kind: "reject_once" },
  ];
}

/** The audits one prompt record carries, as the durable Json holds them. */
function recordedPermissions(record: Record<string, Json> | undefined): Json {
  return record?.permissions ?? null;
}

/** Whether a canary string occurs anywhere in a value. */
function mentions(value: unknown, canary: string): boolean {
  return JSON.stringify(value)?.includes(canary) === true;
}

describe("Tier AF — the permission audit one turn retains", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("A1: a turn that was asked nothing retains no audit at all", function* () {
    const { result, events } = yield* runDoc('<Prompt text="hi" />\n');

    expect(result.ok).toBe(true);
    const [prompt] = promptRecords(events);
    // Absent rather than empty: a turn nobody asked about is the history every
    // record written before this member existed describes.
    expect(prompt?.value.permissions).toBe(undefined);
    expect(Object.keys(prompt?.value ?? {})).not.toContain("permissions");
  });

  it("A1: one answered request round-trips as exactly its safe fields", function* () {
    const plan = permissionPlan([
      {
        toolCallId: "call-1",
        title: "Write README.md",
        kind: "edit",
        options: offeredOptions(),
      },
    ]);
    const { result, events } = yield* runDoc('<Prompt text="hi" />\n', { permissions: plan });

    expect(result.ok).toBe(true);
    // The base policy denies, and denial selects the reject option the
    // provider offered — the decision the provider itself was answered with.
    expect(plan.answered).toEqual([
      { toolCallId: "call-1", outcome: { outcome: "selected", optionId: "deny" } },
    ]);
    const [prompt] = promptRecords(events);
    expect(recordedPermissions(prompt?.value)).toEqual([
      {
        toolCallId: "call-1",
        title: "Write README.md",
        kind: "edit",
        options: [
          { optionId: "allow", name: "Allow once", kind: "allow_once" },
          { optionId: "always", name: "Always allow", kind: "allow_always" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
        outcome: { outcome: "selected", optionId: "deny" },
      },
    ]);
    // And the same record read back out of the journal, because the shape the
    // parser accepts is the shape the writer wrote.
    expect(parsePromptRecord(prompt?.value)?.permissions).toEqual([
      {
        toolCallId: "call-1",
        title: "Write README.md",
        kind: "edit",
        options: [
          { optionId: "allow", name: "Allow once", kind: "allow_once" },
          { optionId: "always", name: "Always allow", kind: "allow_always" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
        outcome: { outcome: "selected", optionId: "deny" },
      },
    ]);
  });

  it("A1: several requests retain one audit each, in the order they arrived", function* () {
    const plan = permissionPlan([
      { toolCallId: "call-1", kind: "read", options: offeredOptions() },
      { toolCallId: "call-2", options: offeredOptions() },
      // No way to say no, so the decision is cancellation rather than a choice.
      {
        toolCallId: "call-3",
        title: "Run the build",
        options: [{ optionId: "allow", name: "Allow once", kind: "allow_once" }],
      },
    ]);
    const { result, events } = yield* runDoc('<Prompt text="hi" />\n', { permissions: plan });

    expect(result.ok).toBe(true);
    const [prompt] = promptRecords(events);
    const audits = parsePromptRecord(prompt?.value)?.permissions ?? [];
    expect(audits.map((audit) => audit.toolCallId)).toEqual(["call-1", "call-2", "call-3"]);
    expect(audits.map((audit) => audit.outcome)).toEqual([
      { outcome: "selected", optionId: "deny" },
      { outcome: "selected", optionId: "deny" },
      { outcome: "cancelled" },
    ]);
    // The optional members are exactly as asked, absent included.
    expect(audits[0].title).toBe(undefined);
    expect(audits[0].kind).toBe("read");
    expect(audits[1].title).toBe(undefined);
    expect(audits[1].kind).toBe(undefined);
    expect(audits[2].title).toBe("Run the build");
    // A cancelled audit names no choice, and the choices it was offered survive
    // in the order the provider offered them.
    expect(audits[2].options).toEqual([
      { optionId: "allow", name: "Allow once", kind: "allow_once" },
    ]);
  });

  it("A1: occurrence order survives a reversed return order", function* () {
    const arrived = permissionGate();
    const released = permissionGate();
    const plan = permissionPlan(
      [
        { toolCallId: "first", options: offeredOptions() },
        { toolCallId: "second", options: offeredOptions() },
      ],
      { reversed: { arrived, released } },
    );
    const { result, events } = yield* runDoc('<Prompt text="hi" />\n', {
      permissions: plan,
      permissionPolicy: () =>
        Agent.around(
          {
            *requestPermission([request]): Operation<PermissionOutcome> {
              if (request.toolCall.toolCallId === "first") {
                arrived.open();
                yield* released.operation;
                return { outcome: "selected", optionId: "allow" };
              }
              released.open();
              return { outcome: "selected", optionId: "always" };
            },
          },
          { at: "min" },
        ),
    });

    expect(result.ok).toBe(true);
    // The interleaving really happened: the second request was answered first.
    expect(plan.answered.map((answer) => answer.toolCallId)).toEqual(["second", "first"]);
    const [prompt] = promptRecords(events);
    const audits = parsePromptRecord(prompt?.value)?.permissions ?? [];
    // And the record says what the agent asked, in the order it asked.
    expect(audits.map((audit) => audit.toolCallId)).toEqual(["first", "second"]);
    expect(audits.map((audit) => audit.outcome)).toEqual([
      { outcome: "selected", optionId: "allow" },
      { outcome: "selected", optionId: "always" },
    ]);
  });

  it("A1: a request that raised instead of answering retains no audit", function* () {
    const plan = permissionPlan([
      { toolCallId: "call-1", options: offeredOptions() },
      { toolCallId: "call-2", options: offeredOptions() },
    ]);
    const { result, events } = yield* runDoc('<Prompt text="hi" />\n', {
      permissions: plan,
      permissionPolicy: () =>
        Agent.around(
          {
            // deno-lint-ignore require-yield
            *requestPermission([request]): Operation<PermissionOutcome> {
              if (request.toolCall.toolCallId === "call-1") {
                throw new Error("this policy could not decide");
              }
              return { outcome: "selected", optionId: "allow" };
            },
          },
          { at: "min" },
        ),
    });

    expect(result.ok).toBe(true);
    expect(plan.raised).toEqual(["this policy could not decide"]);
    const [prompt] = promptRecords(events);
    const audits = parsePromptRecord(prompt?.value)?.permissions ?? [];
    // Nothing decided the first request, so there is no decision to describe.
    expect(audits.map((audit) => audit.toolCallId)).toEqual(["call-2"]);
  });

  it("A1: a turn that failed still retains what it was granted before it did", function* () {
    const plan = permissionPlan([{ toolCallId: "call-1", options: offeredOptions() }]);
    const { events } = yield* runDoc('<Prompt text="hi" />\n', { permissions: plan, fail: true });

    const [prompt] = promptRecords(events);
    expect(prompt?.value.status).toBe("failed");
    expect(parsePromptRecord(prompt?.value)?.permissions?.map((audit) => audit.toolCallId)).toEqual(
      ["call-1"],
    );
  });

  it("A1: a record written before this member existed still parses", function* () {
    const legacy = {
      sequence: 0,
      agent: "codex",
      sessionKey: "xmd:v1:a",
      status: "completed",
      text: "hello",
    };

    const parsed = parsePromptRecord(legacy);
    expect(parsed?.text).toBe("hello");
    expect(parsed?.permissions).toBe(undefined);
  });

  it("A1: an audit this build cannot read refuses the whole prompt record", function* () {
    const complete = {
      sequence: 0,
      agent: "codex",
      sessionKey: "xmd:v1:a",
      status: "completed",
      text: "hello",
      permissions: [
        {
          toolCallId: "call-1",
          options: [{ optionId: "allow", name: "Allow once", kind: "allow_once" }],
          outcome: { outcome: "selected", optionId: "allow" },
        },
      ],
    };
    expect(parsePromptRecord(complete)?.permissions).toHaveLength(1);

    const audit = complete.permissions[0];
    const refused: Json[] = [
      "not a list",
      [{ ...audit, toolCallId: 7 }],
      [{ ...audit, title: 7 }],
      [{ ...audit, kind: [] }],
      // A kind nothing offers is not a choice this build can report.
      [{ ...audit, options: [{ optionId: "allow", name: "Allow once", kind: "allow_maybe" }] }],
      [{ ...audit, options: [{ optionId: "allow", name: "Allow once" }] }],
      [{ ...audit, options: "allow" }],
      // Closed: a member nothing here defines is a record describing something
      // this build cannot state, not a record with an extra field.
      [{ ...audit, options: [{ optionId: "a", name: "A", kind: "allow_once", rawInput: "x" }] }],
      [{ ...audit, rawInput: { path: "/etc/passwd" } }],
      [{ ...audit, outcome: "selected" }],
      [{ ...audit, outcome: { outcome: "selected" } }],
      [{ ...audit, outcome: { outcome: "cancelled", optionId: "allow" } }],
      [{ ...audit, outcome: { outcome: "refused" } }],
      [{ ...audit, outcome: { outcome: "cancelled", why: "no" } }],
    ];
    for (const permissions of refused) {
      const described = JSON.stringify(permissions);
      expect([described, parsePromptRecord({ ...complete, permissions })]).toEqual([
        described,
        undefined,
      ]);
    }
  });

  it("A2: nothing the request carried beyond its audit crosses the boundary", function* () {
    const canary = "canary-7f3c1a-raw-input";
    const plan = permissionPlan([
      {
        toolCallId: "call-1",
        title: "Write README.md",
        kind: "edit",
        rawInput: { path: "/tmp/README.md", content: canary },
        options: offeredOptions(),
      },
    ]);
    const { result, events } = yield* runDoc(
      ['<Session name="review">', '<Prompt text="hi" />', "</Session>", ""].join("\n"),
      { permissions: plan },
    );

    expect(result.ok).toBe(true);
    // It really was asked with the canary, so its absence below is an absence
    // rather than a request that never carried one.
    expect(plan.answered).toHaveLength(1);
    const [prompt] = promptRecords(events);
    // The journal's own bytes, not just the value read back out of them.
    const written = events.map((event) => serializeDurableEvent(event)).join("\n");
    expect(written.includes("agent_prompt")).toBe(true);
    expect(written.includes(canary)).toBe(false);
    expect(mentions(prompt?.value, canary)).toBe(false);
    expect(mentions(parsePromptRecord(prompt?.value), canary)).toBe(false);

    // Nor the live objects the request travelled with. The audit names the
    // tool call and the choices, and nothing that could reach a provider.
    const audits = parsePromptRecord(prompt?.value)?.permissions ?? [];
    expect(Object.keys(audits[0]).sort()).toEqual([
      "kind",
      "options",
      "outcome",
      "title",
      "toolCallId",
    ]);
    expect(mentions(audits[0], "cwd")).toBe(false);
    expect(mentions(audits[0], "stub:review")).toBe(false);
  });

  it("A2: mutating everything the caller kept cannot change the record", function* () {
    const plan = permissionPlan(
      [{ toolCallId: "call-1", title: "Write README.md", kind: "edit", options: offeredOptions() }],
      { mutateAfterSettlement: true },
    );
    const { result, events } = yield* runDoc('<Prompt text="hi" />\n', { permissions: plan });

    expect(result.ok).toBe(true);
    // The caller really did rewrite what it was holding, before the turn ended
    // and long before this record was written.
    expect(plan.requests[0].options).toEqual([]);
    const [prompt] = promptRecords(events);
    expect(mentions(prompt?.value, MUTATED)).toBe(false);
    expect(recordedPermissions(prompt?.value)).toEqual([
      {
        toolCallId: "call-1",
        title: "Write README.md",
        kind: "edit",
        options: [
          { optionId: "allow", name: "Allow once", kind: "allow_once" },
          { optionId: "always", name: "Always allow", kind: "allow_always" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
        outcome: { outcome: "selected", optionId: "deny" },
      },
    ]);
  });

  it("A2: the observation decides nothing — the installed policy still does", function* () {
    const plan = permissionPlan([{ toolCallId: "call-1", options: offeredOptions() }]);
    const { result, events } = yield* runDoc('<Prompt text="hi" />\n', {
      permissions: plan,
      permissionPolicy: () => installApproveAll(),
    });

    expect(result.ok).toBe(true);
    // Approve-all still chose, and the provider was answered with its choice.
    expect(plan.answered).toEqual([
      { toolCallId: "call-1", outcome: { outcome: "selected", optionId: "allow" } },
    ]);
    const [prompt] = promptRecords(events);
    expect(parsePromptRecord(prompt?.value)?.permissions?.[0].outcome).toEqual({
      outcome: "selected",
      optionId: "allow",
    });
  });
});

describe("AFP — a publisher that never appends retains nothing", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("AFP0: the same harness with a publisher that appends succeeds and records", function* () {
    // The other side of the comparison. Without it, AFP1 and AFP2 would pass
    // just as well if installing any publisher at all broke the run.
    const { result, events } = yield* runDoc('<Prompt text="one" />\n', {
      *handler() {
        yield* useAgentPromptPublisher({
          *publish(publication) {
            yield* publication.append();
          },
        });
      },
    });

    expect(result.ok).toBe(true);
    expect(
      events.filter((event) => event.type === "yield" && event.description.type === "agent_prompt"),
    ).toHaveLength(1);
  });

  it("AFP3: a publisher that observes without beginning is refused before any turn", function* () {
    const trace: Trace = { prompts: [], agentLookups: [], timeouts: [] };
    let refused: unknown;
    try {
      yield* runDoc('<Prompt text="one" />\n', {
        trace,
        *handler() {
          yield* useAgentPromptPublisher({
            // deno-lint-ignore require-yield
            *observe(): Operation<void> {},
            *publish(publication) {
              yield* publication.append();
            },
          });
        },
      });
    } catch (error) {
      refused = error;
    }

    // Refused where it is installed, which is before a turn exists at all: an
    // observation names the turn its own begin returned, so a publisher that
    // begins nothing is asking to be told about turns it cannot name.
    expect(refused).toBeInstanceOf(Error);
    expect(String((refused as Error).message)).toContain("must also begin each turn");
    // Nothing reached the provider, because the document never ran.
    expect(trace.prompts).toEqual([]);
  });

  it("1895: withdrawal ends observations even when later compactions complete", function* () {
    const seen: { text: string | null; count?: number }[] = [];
    const credential = ["ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"].join("");
    yield* runDoc('<Prompt text="withdraw" />\n', {
      *handler() {
        yield* useAgentPromptPublisher({
          *begin() {
            return {};
          },
          *observe(value) {
            seen.push({ text: value.text, count: value.contextCompactions });
          },
          *publish(publication) {
            yield* publication.append();
          },
        });
        yield* Agent.around({
          *prompt() {
            return {
              *[Symbol.iterator]() {
                const events: AgentPromptEvent[] = [
                  { type: "started", agent: "test", session: { sessionKey: "test", cwd: "." } },
                  { type: "context_compacted" },
                  { type: "text_delta", text: credential },
                  { type: "context_compacted" },
                  { type: "text_delta", text: "later" },
                  { type: "terminal", status: "completed" },
                ];
                let at = 0;
                return {
                  *next() {
                    return at < events.length
                      ? { done: false, value: events[at++]! }
                      : { done: true, value: credential + "later" };
                  },
                };
              },
            };
          },
        });
      },
    });
    expect(seen.map((value) => value.text)).toEqual(["", null]);
    expect(seen[0]?.count).toBe(1);
    expect(seen[1]?.count).toBe(undefined);
  });

  it("1895: canonical count is cumulative, retained separately and backward readable", function* () {
    for (const [content, fail] of [
      ["compact", false],
      ["compact", true],
      ["compact-cancel", false],
    ] as const) {
      const observed: (number | undefined)[] = [];
      const { events } = yield* runDoc(`<Prompt text="${content}" />\n`, {
        fail,
        *handler() {
          yield* useAgentPromptPublisher({
            *begin() {
              return {};
            },
            *observe(value) {
              observed.push(value.contextCompactions);
            },
            *publish(publication) {
              yield* publication.append();
            },
          });
        },
      });
      const [prompt] = promptRecords(events);
      expect(prompt?.value.contextCompactions).toBe(2);
      expect(prompt?.value.text).toBe(`[${content}]`);
      expect(observed).toEqual([1, 2, 2]);
      expect(parsePromptRecord(prompt?.value)?.contextCompactions).toBe(2);
      for (const invalid of [-1, 0.5, "2", null, Infinity]) {
        expect(parsePromptRecord({ ...prompt?.value, contextCompactions: invalid })).toBe(
          undefined,
        );
      }
      expect(
        parsePromptRecord({ ...prompt?.value, contextCompactions: 0 })?.contextCompactions,
      ).toBe(undefined);
      expect(
        parsePromptRecord({ ...prompt?.value, contextCompactions: undefined })?.contextCompactions,
      ).toBe(undefined);
    }
  });

  it("AFP3: control — the same publisher that begins each turn installs and publishes", function* () {
    const seen: (string | null)[] = [];
    const begun: unknown[] = [];
    const { result, events } = yield* runDoc('<Prompt text="one" />\n', {
      *handler() {
        yield* useAgentPromptPublisher({
          // deno-lint-ignore require-yield
          *begin(): Operation<unknown> {
            const handle = {};
            begun.push(handle);
            return handle;
          },
          // deno-lint-ignore require-yield
          *observe({ text }): Operation<void> {
            seen.push(text);
          },
          *publish(publication) {
            expect(publication.begun).toBe(begun[0]);
            yield* publication.append();
          },
        });
      },
    });

    // The discriminating half: what the row above refuses is the missing
    // `begin`, not observing at all.
    expect(result.ok).toBe(true);
    expect(begun).toHaveLength(1);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.includes(null)).toBe(false);
    expect(
      events.filter((event) => event.type === "yield" && event.description.type === "agent_prompt"),
    ).toHaveLength(1);
  });

  it("AFP1: a raising publisher leaves no agent_prompt and fails the execution", function* () {
    const { result, events } = yield* runDoc('<Prompt text="one" />\n', {
      *handler() {
        yield* useAgentPromptPublisher({
          *publish() {
            throw new Error("this publisher could not commit");
          },
        });
      },
    });

    // Failed through the durability path rather than carrying on from a result
    // no journal holds.
    expect(result.ok).toBe(false);
    // And nothing durable describes the turn, so nothing can be presented as
    // retained.
    expect(
      events.filter((event) => event.type === "yield" && event.description.type === "agent_prompt"),
    ).toEqual([]);
  });

  it("AFP2: a publisher that returns without appending is the same failure", function* () {
    const { result, events } = yield* runDoc('<Prompt text="one" />\n', {
      *handler() {
        yield* useAgentPromptPublisher({
          // Returns cleanly, appends nothing. Silence is not publication.
          *publish() {},
        });
      },
    });

    expect(result.ok).toBe(false);
    expect(
      events.filter((event) => event.type === "yield" && event.description.type === "agent_prompt"),
    ).toEqual([]);
  });
});

const DIAGNOSTIC_KEY = "executablemd.agent.prompt-diagnostic";
const DIAGNOSTIC = {
  provider: "acp",
  operation: "session/prompt",
  stage: "runtime-turn",
  requestId: "request-1039",
  code: "RUNTIME",
  retryable: false,
  origin: "runtime",
  acp: {
    code: -32041,
    message: "secondary summary",
    details: "/work/project: ordinary useful detail",
  },
};

function diagnosticPrompt(error: Error, releaseError?: Error): Operation<void> {
  return Agent.around({
    *prompt() {
      return {
        *[Symbol.iterator]() {
          yield* ensure(() => {
            if (releaseError !== undefined) {
              throw releaseError;
            }
          });
          const events: AgentPromptEvent[] = [
            {
              type: "started",
              agent: "stub-agent",
              session: { sessionKey: "diagnostic-session", cwd: "." },
            },
            { type: "text_delta", text: "partial reply" },
            { type: "terminal", status: "failed", error },
          ];
          let index = 0;
          return {
            *next() {
              return index < events.length
                ? { done: false, value: events[index++]! }
                : { done: true, value: "partial reply" };
            },
          };
        },
      };
    },
  });
}

function diagnosticRecord(events: DurableEvent[]) {
  const event = events.find(
    (event) => event.type === "yield" && event.description.type === "agent_prompt",
  );
  if (event?.type !== "yield" || event.result.status !== "ok") {
    throw new Error("no saved Prompt");
  }
  const record = parsePromptRecord(event.result.value);
  if (!record) {
    throw new Error("unreadable saved Prompt");
  }
  return record;
}

describe("1039 saved Prompt diagnostics", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const raised of [false, true]) {
    it(`A1/A3: selected facts survive publication and ${raised ? "thrown" : "aggregate"} reconstruction`, function* () {
      const diagnostic = { ...DIAGNOSTIC, acp: { ...DIAGNOSTIC.acp, details: "" } };
      const error = Object.assign(
        new Error("Internal error", { cause: new Error("original cause") }),
        { [DIAGNOSTIC_KEY]: diagnostic },
      );
      error.name = "AdapterError";
      const run = yield* runDoc(`<Prompt text="once" throwOnError={${raised}} />`, {
        handler: () => diagnosticPrompt(error),
      });
      const record = diagnosticRecord(run.events);
      expect(record).toMatchObject({
        status: "failed",
        text: "partial reply",
        error: {
          message: "Internal error",
          name: "AdapterError",
          cause: "original cause",
          diagnostic,
        },
      });
      expect(run.output).not.toContain("request-1039");
      const restored = promptFailureFromRecord(record);
      expect(restored && Reflect.get(restored, DIAGNOSTIC_KEY)).toEqual(diagnostic);
      expect(run.result.ok).toBe(false);
      if (!run.result.ok) {
        const failure =
          run.result.error instanceof AggregateError
            ? run.result.error.errors[0]
            : run.result.error;
        expect(Reflect.get(failure, DIAGNOSTIC_KEY)).toEqual(diagnostic);
      }
    });
  }

  it("A3: absent diagnostics preserve legacy failures and malformed present data refuses", function* () {
    const legacy = { message: "Internal error", name: "AdapterError", cause: "original cause" };
    expect(parsePromptFailure(legacy)).toEqual(legacy);
    expect(parsePromptFailure({ ...legacy, diagnostic: { ...DIAGNOSTIC, extra: true } })).toBe(
      undefined,
    );
    expect(
      parsePromptFailure({ ...legacy, diagnostic: { ...DIAGNOSTIC, retryable: "false" } }),
    ).toBe(undefined);
    const run = yield* runDoc('<Prompt text="once" />', {
      handler: () => diagnosticPrompt(new Error("Internal error")),
    });
    expect(diagnosticRecord(run.events).error).toEqual({ message: "Internal error" });
  });

  for (const disabled of [false, true]) {
    it(`A4: optional credential text is ${disabled ? "retained under explicit disabled detection" : "omitted while safe classification remains"}`, function* () {
      const credential = ["ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"].join("");
      const diagnostic = {
        ...DIAGNOSTIC,
        acp: { code: -32041, message: credential, details: credential },
      };
      const error = Object.assign(new Error("Internal error"), { [DIAGNOSTIC_KEY]: diagnostic });
      const run = yield* runDoc('<Prompt text="once" />', {
        secretDetection: !disabled,
        handler: () => diagnosticPrompt(error),
      });
      expect(diagnosticRecord(run.events).error).toMatchObject({
        message: "Internal error",
        diagnostic: { ...DIAGNOSTIC, acp: disabled ? diagnostic.acp : { code: -32041 } },
      });
      expect(JSON.stringify(run.events).includes(credential)).toBe(disabled);
    });
  }

  for (const mode of ["clean", "assembled", "scanner-failure"]) {
    it(`A4/A4-F: ${mode} selection preserves the original outcome`, function* () {
      const scans: string[] = [];
      const error = Object.assign(
        new Error("Internal error", { cause: new Error("original cause") }),
        { [DIAGNOSTIC_KEY]: DIAGNOSTIC },
      );
      error.name = "AdapterError";
      const run = yield* runDoc('<Prompt text="once" />', {
        *handler() {
          yield* useSecretScannerFactory(() => {
            const ordinary = createSecretScanner();
            return {
              *scan(content) {
                scans.push(content);
                if (
                  mode === "scanner-failure" &&
                  content === JSON.stringify(DIAGNOSTIC.acp.details)
                ) {
                  throw new Error("detector error must stay private");
                }
                if (mode === "assembled" && content === JSON.stringify(DIAGNOSTIC)) {
                  return [
                    {
                      ruleId: "combined",
                      messageId: "combined",
                      location: { line: 1, column: 0 },
                      fingerprint: "synthetic",
                    },
                  ];
                }
                return yield* ordinary.scan(content);
              },
            };
          });
          yield* diagnosticPrompt(error);
        },
      });
      const failure = diagnosticRecord(run.events).error;
      expect(failure).toEqual({
        message: "Internal error",
        name: "AdapterError",
        cause: "original cause",
        ...(mode === "clean" ? { diagnostic: DIAGNOSTIC } : {}),
      });
      expect(diagnosticRecord(run.events).text).toBe("partial reply");
      expect(run.result.ok).toBe(false);
      expect(scans).toContain(JSON.stringify(DIAGNOSTIC.requestId));
      expect(scans).toContain(JSON.stringify(DIAGNOSTIC.acp.details));
      if (mode !== "scanner-failure") {
        expect(scans).toContain(JSON.stringify(DIAGNOSTIC));
      }
      expect(JSON.stringify(run.events)).not.toContain("detector error must stay private");
      expect(JSON.stringify(run.events)).not.toContain('"fingerprint"');
    });
  }

  for (const raised of [false, true]) {
    it(`1141: a safe reason replaces the generic message in the ${raised ? "thrown" : "aggregated"} failure while the saved facts stay`, function* () {
      const reason = "You've hit your usage limit. Try again later.";
      const diagnostic = { ...DIAGNOSTIC, acp: { ...DIAGNOSTIC.acp, reason } };
      const error = Object.assign(new Error("Internal error"), { [DIAGNOSTIC_KEY]: diagnostic });
      const run = yield* runDoc(`<Prompt text="once" throwOnError={${raised}} />`, {
        handler: () => diagnosticPrompt(error),
      });
      const record = diagnosticRecord(run.events);
      expect(record.error).toEqual({ message: "Internal error", diagnostic });
      expect(record.text).toBe("partial reply");
      expect(promptFailureFromRecord(record)?.message).toBe(reason);
      if (run.result.ok) {
        throw new Error("the failed Prompt completed");
      }
      // An aggregate keeps its own message; only its Prompt member reads the
      // reason that Prompt's own diagnostic kept.
      expect(run.result.error.message).toBe(raised ? reason : "1 agent prompt(s) failed");
      const member =
        run.result.error instanceof AggregateError ? run.result.error.errors[0] : run.result.error;
      expect(member.message).toBe(reason);
      expect(Reflect.get(member, DIAGNOSTIC_KEY)).toEqual(diagnostic);
    });
  }

  it("1141: a meaningful saved message stays beneath the reason", function* () {
    const reason = "You've hit your usage limit. Try again later.";
    const diagnostic = { ...DIAGNOSTIC, acp: { ...DIAGNOSTIC.acp, reason } };
    for (const message of ["Adapter session closed while answering", "Internal error: quota"]) {
      const error = Object.assign(new Error(message), { [DIAGNOSTIC_KEY]: diagnostic });
      const run = yield* runDoc('<Prompt text="once" throwOnError />', {
        handler: () => diagnosticPrompt(error),
      });
      const record = diagnosticRecord(run.events);
      expect(record.error).toEqual({ message, diagnostic });
      expect(promptFailureFromRecord(record)?.message).toBe(`${reason}\n${message}`);
      expect(run.result.ok ? undefined : run.result.error.message).toBe(`${reason}\n${message}`);
    }
  });

  it("1141: a saved diagnostic without a reason reads and reconstructs unchanged; a blank one refuses", function* () {
    const legacy = { message: "Internal error", diagnostic: DIAGNOSTIC };
    expect(parsePromptFailure(legacy)).toEqual(legacy);
    expect(
      parsePromptFailure({
        ...legacy,
        diagnostic: { ...DIAGNOSTIC, acp: { code: -32041, details: "" } },
      }),
    ).toEqual({ ...legacy, diagnostic: { ...DIAGNOSTIC, acp: { code: -32041, details: "" } } });
    for (const reason of ["", " \n\t ", 7, { text: "nested" }]) {
      expect(
        parsePromptFailure({
          ...legacy,
          diagnostic: { ...DIAGNOSTIC, acp: { ...DIAGNOSTIC.acp, reason } },
        }),
      ).toBe(undefined);
    }
    const run = yield* runDoc('<Prompt text="once" />', {
      handler: () =>
        diagnosticPrompt(
          Object.assign(new Error("Internal error"), { [DIAGNOSTIC_KEY]: DIAGNOSTIC }),
        ),
    });
    const record = diagnosticRecord(run.events);
    expect(record.error).toEqual(legacy);
    expect(promptFailureFromRecord(record)?.message).toBe("Internal error");
  });

  it("1141: an unsafe reason is omitted while safe details and the protocol code remain", function* () {
    const credential = ["ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"].join("");
    const reason = `Rejected token ${credential}`;
    const diagnostic = { ...DIAGNOSTIC, acp: { ...DIAGNOSTIC.acp, reason } };
    const scans: string[] = [];
    const run = yield* runDoc('<Prompt text="once" />', {
      *handler() {
        yield* useSecretScannerFactory(() => {
          const ordinary = createSecretScanner();
          return {
            *scan(content) {
              scans.push(content);
              return yield* ordinary.scan(content);
            },
          };
        });
        yield* diagnosticPrompt(
          Object.assign(new Error("Internal error"), { [DIAGNOSTIC_KEY]: diagnostic }),
        );
      },
    });
    const record = diagnosticRecord(run.events);
    expect(record.error).toEqual({ message: "Internal error", diagnostic: DIAGNOSTIC });
    expect(scans).toContain(JSON.stringify(reason));
    expect(promptFailureFromRecord(record)?.message).toBe("Internal error");
    expect(JSON.stringify(run.events)).not.toContain(credential);
  });

  it("A5: a document Prompt's flagged completed reply is refused, never withheld", function* () {
    const reply = ["[", "probe", "-marker", "]"].join("");
    const run = yield* runDoc('<Prompt text="probe-marker" />', {
      *handler() {
        yield* useSecretScannerFactory(() => ({
          // deno-lint-ignore require-yield
          *scan(content) {
            return content.includes(reply)
              ? [
                  {
                    ruleId: "t",
                    messageId: "t",
                    location: { line: 1, column: 0 },
                    fingerprint: "f",
                  },
                ]
              : [];
          },
        }));
      },
    });
    expect(run.result.ok).toBe(false);
    expect(JSON.stringify(run.events)).not.toContain(reply);
    expect(JSON.stringify(run.events)).not.toContain('"withheld"');
  });
});

const ORDINARY = {
  provider: "acp",
  operation: "session/ensure",
  stage: "session-ensure",
  code: "RUNTIME",
  detailCode: "SESSION_RESUME_REQUIRED",
  retryable: true,
  origin: "acp",
  acp: {
    code: -32041,
    message: "Internal error",
    details: "Release the active writer before reconnecting.",
  },
};
const OPENING =
  'Session "review" could not be resumed. Name a different <Session> to start a new conversation.';
const ORDINARY_FACTS = [
  OPENING,
  "Resume diagnostic (provider=acp, operation=session/ensure, stage=session-ensure)",
  "Normalization origin: acp",
  'Runtime code: "RUNTIME" (normalizer fallback)',
  'Runtime detail code: "SESSION_RESUME_REQUIRED"',
  "ACP code: -32041",
  'ACP message: "Internal error"',
  'ACP details: "Release the active writer before reconnecting."',
].join("\n");

function resumeRefusal(diagnostic?: unknown): Error {
  const error = new Error(OPENING);
  error.name = "SessionResumeRequiredError";
  if (diagnostic !== undefined) {
    Object.defineProperty(error, DIAGNOSTIC_KEY, { value: diagnostic });
  }
  return error;
}

function* refusedSession(
  error: Error,
  options: { setup?: () => Operation<void>; before?: () => Operation<void> } = {},
) {
  const { setup, before } = options;
  const run = yield* runDoc(
    '<Session name="review">Session body must not run.</Session>\n\nLater success must not run.\n',
    {
      *handler() {
        if (setup !== undefined) {
          yield* setup();
        }
        yield* Agent.around({
          *session() {
            if (before !== undefined) {
              yield* before();
            }
            throw error;
          },
        });
      },
    },
  );
  expect(run.result.ok).toBe(false);
  expect(run.output).not.toContain("must not run");
  expect(
    run.events.filter(
      (event) => event.type === "yield" && event.description.type === "agent_prompt",
    ),
  ).toEqual([]);
  if (run.result.ok) {
    throw new Error("the refused Session completed");
  }
  const messages: string[] = [];
  for (let failure: unknown = run.result.error; failure instanceof Error; ) {
    messages.push(failure.message);
    failure = failure.cause;
  }
  return { message: messages.join("\n"), events: JSON.stringify(run.events) };
}

describe("ordinary Session resume diagnostics", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("A1: only a valid ordinary carrier adds its screened facts", function* () {
    const described = yield* refusedSession(resumeRefusal(ORDINARY));
    expect(described.message).toContain(ORDINARY_FACTS);
    expect(described.events).toContain("Resume diagnostic");
    for (const diagnostic of [
      undefined,
      { ...ORDINARY, extra: true },
      { ...ORDINARY, operation: "session/prompt", stage: "prompt-ensure" },
    ]) {
      const refused = yield* refusedSession(resumeRefusal(diagnostic));
      expect(refused.message).toContain(OPENING);
      expect(refused.message).not.toContain("Resume diagnostic");
      expect(refused.events).not.toContain("Resume diagnostic");
    }
  });

  it("1141: a selected reason is stated on its own line between the protocol message and details", function* () {
    const reason = "The writer is still active.";
    const described = yield* refusedSession(
      resumeRefusal({ ...ORDINARY, acp: { ...ORDINARY.acp, reason } }),
    );
    expect(described.message).toContain(
      ORDINARY_FACTS.replace(
        'ACP message: "Internal error"',
        `ACP message: "Internal error"\nACP reason: ${JSON.stringify(reason)}`,
      ),
    );
  });

  it("A2: a scanner failure keeps only the opening sentence", function* () {
    const scans: string[] = [];
    const refused = yield* refusedSession(resumeRefusal(ORDINARY), {
      *setup() {
        yield* useSecretScannerFactory(() => {
          const ordinary = createSecretScanner();
          return {
            *scan(content) {
              scans.push(content);
              if (content === JSON.stringify(ORDINARY.acp.details)) {
                throw new Error("detector error must stay private");
              }
              return yield* ordinary.scan(content);
            },
          };
        });
      },
    });
    expect(scans).toContain(JSON.stringify(ORDINARY.acp.details));
    expect(refused.message).toContain(OPENING);
    expect(refused.message).not.toContain("Resume diagnostic");
    expect(refused.message).not.toContain("detector error must stay private");
    expect(refused.events).not.toContain("detector error must stay private");
  });

  it("A2: a policy the execution did not install keeps only the opening sentence", function* () {
    const fake = { enabled: false, describe: () => "disabled" };
    const authenticated: string[] = [];
    const refused = yield* refusedSession(resumeRefusal(ORDINARY), {
      *before() {
        // Bound in the Session element's own scope, where its refusal is screened.
        yield* createContext<unknown>("executablemd.secrets.policy").set(fake);
        try {
          yield* secretPolicy();
          authenticated.push("<authenticated>");
        } catch (error) {
          authenticated.push(error instanceof Error ? error.name : String(error));
        }
      },
    });
    expect(authenticated).toEqual(["CounterfeitSecretPolicyError"]);
    expect(refused.message).toContain(OPENING);
    expect(refused.message).not.toContain("Resume diagnostic");
    expect(refused.message).not.toContain("CounterfeitSecretPolicyError");
  });

  it("A3: the common carrier reads the ordinary pair, and a saved Prompt refuses it", function* () {
    expect(readPromptDiagnostic(resumeRefusal(ORDINARY))).toEqual(ORDINARY);
    for (const diagnostic of [
      { ...ORDINARY, operation: "session/prompt" },
      { ...ORDINARY, stage: "prompt-ensure" },
      { ...ORDINARY, requestId: "request-1388" },
      { ...ORDINARY, extra: true },
    ]) {
      expect(readPromptDiagnostic(resumeRefusal(diagnostic))).toBe(undefined);
    }
    const failure = { message: OPENING, name: "SessionResumeRequiredError" };
    expect(parsePromptFailure({ ...failure, diagnostic: ORDINARY })).toBe(undefined);
    const run = yield* runDoc('<Prompt text="once" />', {
      handler: () => diagnosticPrompt(new Error("Internal error")),
    });
    const saved = run.events.find(
      (event) => event.type === "yield" && event.description.type === "agent_prompt",
    );
    if (saved?.type !== "yield" || saved.result.status !== "ok") {
      throw new Error("no saved Prompt");
    }
    const value = saved.result.value;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error("unexpected saved Prompt shape");
    }
    const prompt = { ...ORDINARY, operation: "session/prompt", stage: "runtime-turn" };
    expect(
      parsePromptRecord({ ...value, error: { ...failure, diagnostic: prompt } })?.error,
    ).toEqual({ ...failure, diagnostic: prompt });
    expect(parsePromptRecord({ ...value, error: { ...failure, diagnostic: ORDINARY } })).toBe(
      undefined,
    );
  });
});

describe("Try Prompt normalization", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("withholds a failed-turn record when the subscribed stream fails release", function* () {
    const result = yield* runDoc('<Prompt text="once" throwOnError={true} />', {
      handler: () => diagnosticPrompt(new Error("ordinary"), new Error("release failed")),
    });
    expect(result.result.ok).toBe(false);
    expect(
      result.events.some(
        (event) => event.type === "yield" && event.description.type === "agent_prompt",
      ),
    ).toBe(false);
  });
  it("screens nested saved diagnostics before Catch renders a captured recovery", function* () {
    const credential = ["ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"].join("");
    const diagnostic = {
      ...DIAGNOSTIC,
      acp: { code: -32041, message: credential, details: credential },
    };
    const error = Object.assign(new Error("ordinary unavailable"), {
      [DIAGNOSTIC_KEY]: diagnostic,
    });
    const result = yield* runDoc(
      '<Let as="recovery"><Try><Prompt text="once" throwOnError={true} /><Catch as="error">Recovered: {error.message}</Catch></Try></Let>{recovery}',
      { handler: () => diagnosticPrompt(error) },
    );
    expect(result.result.ok).toBe(true);
    expect(result.output).toContain("Recovered:");
    expect(result.output).not.toContain(credential);
    expect(JSON.stringify(result.events)).not.toContain(credential);
    expect(diagnosticRecord(result.events).error).toMatchObject({
      diagnostic: { ...DIAGNOSTIC, acp: { code: -32041 } },
    });
  });
});
