/**
 * Sidekick's conversation, run by an XMD document.
 *
 * The document decides when to take a message, when to prompt, when to evaluate
 * and whether to go on. What each of those does stays with the owner: this
 * module gives the document the components that reach it, and supplies the
 * active conversation as the default of the ordinary `<Prompt>`.
 */

import {
  createSecretScanner,
  inlineSource,
  parseJson,
  SecretDetectedError,
} from "@executablemd/core";
import type { Json, JsonObject } from "@executablemd/core";
import { Execution } from "@executablemd/core/api";
import type { GeneratedSelection } from "@executablemd/core/api";
import { executeInstalled, SearchProject, useSecretInputs } from "@executablemd/core/host";
import type { ExecutionInstallation, IdentityComponent } from "@executablemd/core/host";
import { Agent } from "@executablemd/agent/api";
import type { AgentPromptEvent, PromptImage } from "@executablemd/agent/api";
import { installPromptFailurePolicy } from "@executablemd/agent/host";
import {
  createDurableOperation,
  serializeDurableEvent,
  StaleInputError,
} from "@executablemd/durable-streams";
import type { DurableEvent, DurableStream } from "@executablemd/durable-streams";
import { API, useHostFiles } from "@executablemd/runtime";
import type { HostFilesAccess } from "@executablemd/runtime";
import { Err, Ok, race, resource, scoped, sleep } from "effection";
import type { Operation, Result, Stream } from "effection";

import { useGeneratedFallback } from "../../evaluation-profile.ts";
import type { ReplEntryInstallation } from "../../repl-entry-installation.ts";
import type { WorkspaceMountTable } from "../../workspace-mounts.ts";
import { workspaceMountInstallation } from "../workspace-mount-installation.ts";
import type { SidekickWriter } from "./history.ts";

const ORIGIN = "@executablemd/cli/sidekick/loop.md";
const NEXT_MESSAGE = "Sidekick.NextMessage";
const EVALUATE = "Sidekick.Evaluate";

/** What the document may use beside Sidekick's own components: what an entry has. */
export interface SidekickLoopEnvironment {
  readonly installations: readonly ExecutionInstallation[];
  readonly includes: readonly string[];
  readonly projectCwd?: string;
  readonly access?: HostFilesAccess;
  readonly mounts?: WorkspaceMountTable;
  readonly generated?: GeneratedSelection;
  readonly entryInstallation?: ReplEntryInstallation;
}

/** How one turn of the active conversation ended. */
export interface Asked {
  readonly conversation: string;
  readonly reply: Result<string>;
}

/** The owner's side of the document's components. */
export interface SidekickLoopHost {
  /** The agent of the active conversation. */
  agent(): string;
  /** Wait for the next message, after `events` events of this run. */
  nextMessage(events: number): Operation<string>;
  /** Send this text as the active conversation's next turn. */
  prompt(text: string): Operation<Asked>;
  /** The images that go with this text, when it delivers a response's results. */
  owes(text: string): readonly PromptImage[] | undefined;
  /** Another session completed this reply to a Prompt of the document. */
  elsewhere(reply: string): void;
  evaluate(code: string): Operation<Result<string | null>>;
}

export interface SidekickLoopRun {
  readonly id: string;
  readonly source: string;
  /** What this run already did, which it replays before it goes on. */
  readonly retained: readonly DurableEvent[];
}

const NEXT_RETURNS: JsonObject = { type: "string" };

const EVALUATE_RETURNS: JsonObject = {
  oneOf: [
    {
      type: "object",
      properties: { ok: { const: true }, value: { type: ["string", "null"] } },
      required: ["ok", "value"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        ok: { const: false },
        error: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
      required: ["ok", "error"],
      additionalProperties: false,
    },
  ],
};

const STEP = "sidekick_loop";
const NEXT_STEP = "next-message";

function* retained(name: string, live: () => Operation<Json>): Operation<Json> {
  return parseJson(yield createDurableOperation<Json>({ type: STEP, name }, live));
}

/**
 * Whether the document's journal would refuse this message as a credential.
 *
 * Asked before the document has it. The journal's own refusal comes after, and
 * ends the document with everything it holds. The scan reads the event the
 * journal would, because escaping can change what a rule matches.
 */
export function* screenMessage(text: string): Operation<Result<void>> {
  try {
    const findings = yield* createSecretScanner().scan(
      serializeDurableEvent({
        type: "yield",
        coroutineId: "root",
        description: { type: STEP, name: NEXT_STEP },
        result: { status: "ok", value: text },
      }),
    );
    return findings.length === 0 ? Ok() : Err(new SecretDetectedError(findings));
  } catch (error) {
    return Err(error instanceof Error ? error : new Error(String(error)));
  }
}

function components(host: SidekickLoopHost, events: () => number): readonly IdentityComponent[] {
  return [
    {
      name: NEXT_MESSAGE,
      origin: `${ORIGIN}#${NEXT_MESSAGE}`,
      forms: ["self-closing"],
      description: "Wait for the next message to Sidekick and return its text.",
      props: { type: "object", properties: {}, additionalProperties: false },
      returns: NEXT_RETURNS,
      factory: (claim) =>
        function* NextMessage(_props, invocation) {
          yield* claim(invocation);
          const text = yield* retained(NEXT_STEP, () => host.nextMessage(events()));
          if (typeof text !== "string") {
            throw new StaleInputError("Sidekick's saved loop holds a message that is not text.");
          }
          return text;
        },
    },
    {
      name: EVALUATE,
      origin: `${ORIGIN}#${EVALUATE}`,
      forms: ["self-closing"],
      description:
        "Run one complete Sidekick response and show its Output in the chat. The result's " +
        "value is the text to send next, or null when Sidekick is done.",
      props: {
        type: "object",
        properties: { code: { type: "string" } },
        required: ["code"],
        additionalProperties: false,
      },
      returns: EVALUATE_RETURNS,
      factory: (claim) =>
        function* Evaluate({ code }, invocation) {
          yield* claim(invocation);
          return yield* retained("evaluate", function* (): Operation<Json> {
            const result = yield* host.evaluate(String(code));
            return result.ok
              ? { ok: true, value: result.value }
              : { ok: false, error: { message: result.error.message } };
          });
        },
    },
  ];
}

/** One turn of the active conversation, as the stream `<Prompt>` reads. */
function turn(
  host: SidekickLoopHost,
  agent: string,
  text: string,
  timeout: number | undefined,
): Stream<AgentPromptEvent, string> {
  return resource(function* (provide) {
    const events: AgentPromptEvent[] = [];
    let answered: string | undefined;
    const ask: Operation<Asked> =
      timeout === undefined ? host.prompt(text) : race([host.prompt(text), expired(timeout)]);
    yield* provide({
      *next(): Operation<IteratorResult<AgentPromptEvent, string>> {
        if (answered === undefined) {
          const { conversation, reply } = yield* ask;
          answered = reply.ok ? reply.value : "";
          events.push(
            { type: "started", agent, session: { sessionKey: conversation, cwd: "" } },
            reply.ok
              ? { type: "terminal", status: "completed" }
              : { type: "terminal", status: "failed", error: reply.error },
          );
        }
        const event = events.shift();
        return event === undefined
          ? { done: true, value: answered ?? "" }
          : { done: false, value: event };
      },
    });
  });
}

/** The same stream, telling the owner about the reply once its turn completes. */
function reporting(
  stream: Stream<AgentPromptEvent, string>,
  host: SidekickLoopHost,
): Stream<AgentPromptEvent, string> {
  return {
    *[Symbol.iterator]() {
      const subscription = yield* stream;
      let completed = false;
      return {
        *next() {
          const next = yield* subscription.next();
          if (next.done) {
            if (completed) {
              host.elsewhere(next.value);
            }
          } else if (next.value.type === "terminal") {
            completed = next.value.status === "completed";
          }
          return next;
        },
      };
    },
  };
}

function* expired(timeout: number): Operation<Asked> {
  yield* sleep(timeout);
  return {
    conversation: "",
    reply: Err(new Error(`Sidekick did not answer within ${timeout}ms.`)),
  };
}

/**
 * Supply the active conversation as what `<Prompt>` reaches by default.
 *
 * Nearer than the provider the execution starts, and further than any `<Agent>`
 * or `<Session>` the document writes. That provider wraps the document from
 * inside `execute`, so this does too, after it.
 */
function defaults(host: SidekickLoopHost): ExecutionInstallation {
  return {
    *install() {
      yield* Execution.around({
        *execute([request], next) {
          yield* Execution.around({
            *document([document], nextDocument) {
              yield* installPromptFailurePolicy(function* () {
                return true;
              });
              yield* routeDefaultPrompts(host);
              yield* nextDocument(document);
            },
          });
          yield* next(request);
        },
      });
    },
  };
}

function routeDefaultPrompts(host: SidekickLoopHost): Operation<void> {
  return Agent.around(
    {
      *agent([name], ordinary) {
        return name === undefined ? host.agent() : yield* ordinary(name);
      },
      *prompt([text, options], ordinary) {
        const agent = host.agent();
        if (options?.session === undefined && options?.agent === agent) {
          return turn(host, agent, text, options.timeout);
        }
        const images = host.owes(text);
        return reporting(
          yield* ordinary(text, images === undefined ? options : { ...options, images }),
          host,
        );
      },
    },
    { at: "min" },
  );
}

function loopStream(
  writer: SidekickWriter,
  run: SidekickLoopRun,
): { readonly stream: DurableStream; count(): number } {
  const events: DurableEvent[] = [...run.retained];
  return {
    count: () => events.length,
    stream: {
      *readAll() {
        return [...events];
      },
      *append(event) {
        yield* writer.append({
          kind: "loop-event",
          run: run.id,
          sequence: events.length,
          event: serializeDurableEvent(event),
        });
        events.push(event);
      },
    },
  };
}

/** Run the document to its end, which for the packaged one is being stopped. */
export function runSidekickLoop(
  run: SidekickLoopRun,
  environment: SidekickLoopEnvironment,
  writer: SidekickWriter,
  host: SidekickLoopHost,
): Operation<Result<unknown>> {
  return scoped(function* () {
    const { access, entryInstallation, generated, projectCwd } = environment;
    const mounts = environment.mounts ?? [];
    if (access !== undefined) {
      yield* useHostFiles({ access, temporaryRoot: access.project });
    }
    if (projectCwd !== undefined) {
      yield* SearchProject.set(access?.project ?? projectCwd);
      yield* API.Env.around(
        {
          *cwd() {
            return projectCwd;
          },
        },
        { at: "min" },
      );
    }
    if (generated !== undefined) {
      yield* useGeneratedFallback(generated);
    }
    const own =
      entryInstallation === undefined
        ? workspaceMountInstallation(mounts, undefined, access, projectCwd)
        : yield* entryInstallation(`sidekick:${run.id}`, {
            mounts,
            ...(access === undefined ? {} : { access }),
            ...(projectCwd === undefined ? {} : { projectCwd }),
          });
    const { stream, count } = loopStream(writer, run);
    const execution = yield* executeInstalled(
      { ...inlineSource(run.source), stream, includes: [...environment.includes] },
      [
        yield* useSecretInputs(),
        ...environment.installations,
        own,
        { components: components(host, count) },
        defaults(host),
      ],
    );
    return yield* execution;
  });
}
