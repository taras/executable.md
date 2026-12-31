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
  INLINE_SOURCE_PATH,
  inlineSource,
  parseJson,
  SecretDetectedError,
  validateDocument,
} from "@executablemd/core";
import type { CodeBlockContext, Json, JsonObject, SourcePosition } from "@executablemd/core";
import { Component, Execution } from "@executablemd/core/api";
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
import { Stdio } from "@effectionx/process";
import { API, useHostFiles } from "@executablemd/runtime";
import type { HostFilesAccess } from "@executablemd/runtime";
import { createContext, Err, Ok, race, resource, scoped, sleep } from "effection";
import type { Operation, Result, Stream } from "effection";

import { useGeneratedFallback } from "../../evaluation-profile.ts";
import type { ReplEntryInstallation } from "../../repl-entry-installation.ts";
import type { WorkspaceMountTable } from "../../workspace-mounts.ts";
import { declaredComponents, declaredMarkdown } from "../session.ts";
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

/** Why a loop cannot run or did not go on, and the line it says so about. */
export interface LoopProblem {
  readonly reason: string;
  readonly line?: number;
}

export class SidekickLoopError extends Error {
  override name = "SidekickLoopError";
  constructor(readonly problem: LoopProblem) {
    super(problem.reason);
  }
}

/** The problem as one sentence, as the screen and the command line give it. */
export function loopProblemText({ reason, line }: LoopProblem): string {
  return line === undefined ? reason : `Line ${line}: ${reason}`;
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
export function screenMessage(text: string): Operation<Result<void>> {
  return screen(
    serializeDurableEvent({
      type: "yield",
      coroutineId: "root",
      description: { type: STEP, name: NEXT_STEP },
      result: { status: "ok", value: text },
    }),
  );
}

/** Whether the session's history would refuse this record as a credential. */
export function* screen(record: string): Operation<Result<void>> {
  try {
    const findings = yield* createSecretScanner().scan(record);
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

/** Run work where the loop's names resolve and its paths are the project's. */
function placed<T>(environment: SidekickLoopEnvironment, work: () => Operation<T>): Operation<T> {
  return scoped(function* () {
    const { access, projectCwd } = environment;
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
    return yield* work();
  });
}

function* unavailable(): Operation<never> {
  throw new Error("A loop is only checked here, and none of it runs.");
}

const CHECKING: SidekickLoopHost = {
  agent: () => "",
  nextMessage: unavailable,
  prompt: unavailable,
  owes: () => undefined,
  elsewhere() {},
  evaluate: unavailable,
};

/** Whether this document can run as the loop, found without running any of it. */
export function* checkLoop(
  source: string,
  environment: SidekickLoopEnvironment,
): Operation<LoopProblem | undefined> {
  const checked = yield* placed(environment, () =>
    validateDocument({
      ...inlineSource(source),
      includes: [...environment.includes],
      components: [
        ...declaredComponents(environment.installations),
        ...components(CHECKING, () => 0),
      ],
      declarations: declaredMarkdown(environment.installations),
    }),
  );
  if (checked.outcome === "invalid") {
    const first = checked.diagnostics[0];
    return {
      // The directories a name was looked for in would fill the editor's notice.
      reason: first?.message.replace(/ \(searched: .*\)$/s, "") ?? "This document cannot run.",
      ...(first?.position === undefined ? {} : { line: first.position.line }),
    };
  }
  // Each run records its source, so text the history refuses could never start.
  const screened = yield* screen(JSON.stringify({ kind: "loop-run", source }));
  return screened.ok
    ? undefined
    : { reason: `The loop cannot be saved in the session: ${screened.error.message}` };
}

/** A code block that failed, or a bound one that ended, until its failure is raised. */
interface EndedBlock {
  line: number | undefined;
  readonly bound: boolean;
}

/**
 * Remember which line of the document each failure came from.
 *
 * Kept by the failure itself, because the children of an `<All>` fail and finish
 * beside each other. A failure that was handled is one nobody asks about.
 */
function locating(): {
  readonly installation: ExecutionInstallation;
  line(error: Error): number | undefined;
} {
  const lines = new WeakMap<object, number>();
  // A code block is no element: its failure becomes a segment that does not say where
  // the block is, raised right after it where it ran. Each child has a scope of its own.
  const Ended = createContext<EndedBlock | undefined>("executablemd.repl.sidekick-loop-block");

  function known(error: unknown): number | undefined {
    const seen = new Set<unknown>();
    let at = error;
    while (typeof at === "object" && at !== null && !seen.has(at)) {
      seen.add(at);
      const segment = "segment" in at ? at.segment : undefined;
      const line =
        lines.get(at) ??
        (typeof segment === "object" && segment !== null ? lines.get(segment) : undefined);
      if (line !== undefined) {
        return line;
      }
      at = "cause" in at ? at.cause : undefined;
    }
    return undefined;
  }

  function note(error: unknown, line: number | undefined): void {
    if (line !== undefined && typeof error === "object" && error !== null) {
      lines.set(error, line);
    }
  }

  function* block<T>(context: CodeBlockContext, bound: boolean, run: Operation<T>): Operation<T> {
    const line = lineOf(context.position);
    try {
      const result = yield* run;
      yield* Ended.set({ line, bound });
      return result;
    } catch (error) {
      if (known(error) === undefined) {
        note(error, line);
        yield* Ended.set({ line, bound: false });
      }
      throw error;
    }
  }

  return {
    installation: {
      *install() {
        yield* Component.around({
          *applyModifiers([modifiers, context], next) {
            const result = yield* block(context, false, next(modifiers, context));
            if (result.exitCode === 0) {
              yield* Ended.set(undefined);
            }
            return result;
          },
          applyBoundModifiers: ([modifiers, request], next) =>
            block(request, true, next(modifiers, request)),
          *raise([segment], next) {
            const ended = yield* Ended.get();
            // How a bound block's command ended is not said here, only by this message.
            if (
              ended !== undefined &&
              (!ended.bound || segment.message.startsWith("Command failed (exit "))
            ) {
              note(segment, ended.line);
              ended.line = undefined;
            }
            return yield* next(segment);
          },
          *expand([request], next) {
            yield* Ended.set(undefined);
            try {
              yield* next(request);
            } catch (error) {
              // The innermost step of this document that failed is the one to name.
              if (known(error) === undefined) {
                note(error, lineOf(request.expansion.position));
              }
              throw error;
            }
          },
        });
      },
    },
    line: known,
  };
}

/** The line, where it is one of the loop's own document. */
function lineOf(position: Readonly<SourcePosition> | undefined): number | undefined {
  return position?.path === INLINE_SOURCE_PATH ? position.line : undefined;
}

/** Run the document to its end, which for the packaged one is being stopped. */
export function runSidekickLoop(
  run: SidekickLoopRun,
  environment: SidekickLoopEnvironment,
  writer: SidekickWriter,
  host: SidekickLoopHost,
): Operation<Result<unknown>> {
  return placed(environment, function* () {
    // The REPL draws on this terminal, so nothing a command prints may reach it. A
    // command's result is in the journal, and its failure carries what it said. This
    // comes before the resources, so their cleanup is covered too.
    yield* Stdio.around({ *stdout() {}, *stderr() {} }, { at: "min" });
    const { access, entryInstallation, generated, projectCwd } = environment;
    const mounts = environment.mounts ?? [];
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
    const failures = locating();
    const execution = yield* executeInstalled(
      { ...inlineSource(run.source), stream, includes: [...environment.includes] },
      [
        yield* useSecretInputs(),
        ...environment.installations,
        own,
        { components: components(host, count) },
        defaults(host),
        failures.installation,
      ],
    );
    const end = yield* execution;
    if (end.ok) {
      return end;
    }
    const line = failures.line(end.error);
    return Err(
      new SidekickLoopError({
        reason: end.error.message,
        ...(line === undefined ? {} : { line }),
      }),
    );
  });
}
