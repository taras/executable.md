import { runShell, shellQuote } from "@executablemd/test-support/launch";
import { readSourceCheckout, requiredRuntimeDirectory } from "../src/node-repl-build.ts";
import type { ReplExecution } from "../src/repl/journal.ts";
import { captureReplEntry } from "./fixtures/repl/failure-journal.ts";
/**
 * Tier R3 — the words a reply may use, through the real evaluator (#883, J2/J3/J6).
 *
 * Every row here evaluates generated source as a root through the real method
 * on a live `HostExecution`, under the ceiling `sidekick/profile.ts` builds.
 * Nothing is simulated: if a control is admitted, it is admitted because Core
 * resolved its pinned identity and its authored form, and if one is refused it
 * is Core's refusal.
 *
 * The execution is **held open** while the reply is evaluated, which is the
 * production shape and the only one there is: the method belongs to a live
 * execution, because what it reaches — this execution's captured package
 * documentation, the guarded route its canonical `<Syntax />` is entered
 * through, the services its own document installed — exists nowhere else. The
 * earlier harness called a module-level evaluator from inside a host
 * component's invocation, which borrowed that component's durable sequence; a
 * reply's work now owns a sequence of its own.
 *
 * What these rows are about is the seam between a reply and the root. A control
 * performs no REPL work of its own — it turns an element into a semantic
 * request and renders the answer — so what can be proved here is that the
 * request is made exactly once, with exactly what the element said, recorded
 * before it runs and settled after, and that a refusal is this operation's
 * outcome rather than the end of the response.
 *
 * The rest of R3 needs the root itself: holding a preflight and editing the
 * draft underneath it, Stop revoking a pending admission, a History selection
 * refusing a Submit, and an admitted entry's own completion. Those arrive with
 * the shared admission gate, and this file grows into them. They are not
 * covered here.
 */

import { replHostFacts } from "../src/repl-assembly.ts";
import { useSecretScannerFactory } from "../../core/src/secrets/policy.ts";
import { CORE_REGISTRY } from "../../core/src/components/registry.ts";
import { isJsonObject } from "../../core/src/json.ts";
import { beforeAll, beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { appendFile, open, readFile, symlink } from "node:fs/promises";
import { ensureDir, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { Stdio } from "@effectionx/process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import process from "node:process";
import { join } from "node:path";
import { createAcpxProvider } from "../../acp/src/provider.ts";
import { createAcpxSessionStore } from "../../acp/src/session-store.ts";
import { fileURLToPath } from "node:url";
import { Err, Ok, ensure, scoped, spawn, suspend, until, withResolvers } from "effection";
import type { Operation, Result } from "effection";
import { parseDurableEvent, InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent, Json } from "@executablemd/durable-streams";
import {
  Syntax,
  useNormalizedOutput,
  Component,
  Execution,
  INLINE_SOURCE_PATH,
  retainedSource,
  execute,
  collect,
  useTempFileCompiler,
  registerComponents,
} from "@executablemd/core";
import { Agent } from "@executablemd/agent/api";
import { agentIdentityComponents, installAgentComponents } from "@executablemd/agent/host";
import type { SyntaxSymbols, FunctionComponentDefinition } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import type { ExecutionInstallation, GeneratedXmdRootResult } from "@executablemd/core/host";

import {
  API,
  captureHostFilesAccess,
  cwd,
  hostFilesHandler,
  platform,
  Permissions,
  useHostFiles,
} from "@executablemd/runtime";

import { DESIGNATED, GUIDE_CHAPTERS } from "../src/repl/sidekick/controls.ts";
import { openReplSession } from "../src/repl/session.ts";
import type { ReplSession } from "../src/repl/session.ts";
import { rootReads, sidekickRequests } from "../src/repl/sidekick/requests.ts";
import type { RootReading } from "../src/repl/sidekick/requests.ts";
import { readEntryJournal } from "../src/repl/sidekick/entry-inspection.ts";
import { selectJson } from "@executablemd/core/host";
import { z } from "zod";
import { ReplHost } from "../src/repl/host.ts";
import type { ReplHostFact } from "../src/repl/host.ts";
import { assembleReplProfile, entryVocabulary } from "../src/repl-profile.ts";
import { installPlugins, NO_PLUGINS } from "../src/plugin-host.ts";
import structuralReferencePlugin from "./fixtures/plugins/structural-reference.mjs";
import { BUNDLED_PLUGIN } from "../src/run-profile.ts";
import { ADAPTERS, AGENT } from "./support/plan-harness.ts";
import { entryInitialBindings, entryOutput, projectRepl } from "../src/repl/model.ts";
import { READABLE_REASON, SYNTHETIC_CREDENTIAL, world } from "../../acp/tests/released-peer.ts";
import {
  createExecutionFile,
  openExecutionFile,
  executionPath,
  readRecords,
} from "../src/repl/journal.ts";
import type { ReplPrinting } from "../src/repl/session.ts";
import { BALLOT_REPLY, PROMPT_REPLIES } from "./fixtures/repl/issue-932/history.ts";
import type {
  ControlJournal,
  ControlOccurrence,
  GuideChapter,
  SidekickRequests,
  SubmitReceipt,
} from "../src/repl/sidekick/controls.ts";
import {
  sidekickCeilingInstallation,
  describeSurface,
  responseSurface,
  sidekickResponseCeiling,
} from "../src/repl/sidekick/profile.ts";
import type { ResponseCeiling } from "../src/repl/sidekick/profile.ts";
import { todoDeclaration } from "../src/repl/todo/component.ts";
import type { OutputRead, OutputReadRequest } from "../src/repl/sidekick/output.ts";
import type {
  EntryJournalPage,
  EntryJournalRequest,
  EntryPromptPage,
  EntryPromptRequest,
  EntryReadRequest,
  EntryTextPage,
} from "../src/repl/sidekick/entry-inspection.ts";
import {
  fillable,
  initialRevisions,
  reserve,
  resolved,
  stillAdmissible,
  submittable,
} from "../src/repl/sidekick/gate.ts";
import {
  describeGuideIndex,
  readGuideChapter,
  readSidekickBootstrap,
  sidekickAssetUrl,
  sidekickGuideIndex,
} from "../src/repl/sidekick/guide.ts";
import type { EntryHistory, Reserved, Instruction } from "../src/repl/sidekick/gate.ts";
import {
  admitted,
  filled,
  initialState,
  instructed,
  acceptedInstruction,
  NO_AGENT,
  reduceRepl,
} from "../src/repl/application.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type { ReplLive } from "../src/repl/application.ts";
import type { ReplModel } from "../src/repl/model.ts";

const OWNER = "packages/cli/tests/repl-sidekick-controls.test.ts";

/** A history with nothing in it, which is what a fresh execution reduces over. */
const EMPTY: ReplModel = Object.freeze({
  head: true,
  entries: Object.freeze([]),
  settled: false,
  terminal: undefined,
  checkpoints: Object.freeze([]),
  transcript: Object.freeze([]),
  turns: Object.freeze([]),
  sessions: Object.freeze([]),
  selection: undefined,
});

/** A quiet execution: nothing running, nothing waiting, nothing to read. */
const QUIET: ReplLive = Object.freeze({
  output: "",
  question: undefined,
  expansion: "playing",
  pausable: false,
  running: false,
  agent: NO_AGENT,
  lifecycle: NO_LIFECYCLE,
});

/** What the root was asked for, in order, and what it answered. */
interface Asked {
  /** Every semantic request, in the order the response made them. */
  readonly requests: string[];
  /** Every control intent recorded, in order. */
  readonly began: ControlOccurrence[];
  /** Every outcome recorded, by the order it settled. */
  readonly settled: { order: number; ok: boolean; observed?: Json }[];
  /** Whatever the draft now holds. */
  draft: string | undefined;
}

interface StubOptions {
  /** Refuse this request, as an unavailable root does. */
  readonly refuse?: string;
  readonly receipt?: SubmitReceipt;
  readonly read?: OutputRead;
}

function fresh(): Asked {
  return { requests: [], began: [], settled: [], draft: undefined };
}

/**
 * A root that records what it was asked and answers plainly.
 *
 * It is a stand-in for the owner, not for Core: everything about admission,
 * resolution and form is the real evaluator's above. What this replaces is the
 * REPL state the owner reaches, which the gate rows will supply for real.
 */
function requests(
  asked: Asked,
  /**
   * The journal, because this stub records Submit's pair the way the root does.
   *
   * Submit's intent binds the reservation the root took, so the control wrapper
   * cannot write it — the work that takes the slot does. A stand-in that left
   * that out would be a root whose Submit went unrecorded, and the ordering
   * rows below would be measuring a response the real one does not have.
   */
  journal: ControlJournal,
  options: StubOptions = {},
): SidekickRequests {
  function* answer<T>(name: string, value: T): Operation<Result<T>> {
    asked.requests.push(name);
    if (options.refuse === name) {
      return Err(new Error(`the REPL cannot ${name} right now`));
    }
    return Ok(value);
  }
  return {
    importAsset: (_source, destination) => answer("importAsset", destination),
    search: () => answer("search", { matches: [], next: null }),
    projectFile: () =>
      answer("projectFile", { source: { kind: "file", path: "test" }, changed: null, text: "" }),
    historyWindow: () =>
      answer("historyWindow", {
        source: { kind: "history", entry: 1, field: "source" },
        offset: 0,
        text: "",
      }),
    readChat: () =>
      answer("readChat", {
        chats: [],
        offset: 0,
        limit: 20,
        length: 0,
        previous: null,
        next: null,
      }),
    bindings: () => answer<Json>("bindings", { names: ["Ada", "Grace"] }),
    entrySyntax: (names) =>
      answer(
        "entrySyntax",
        names === undefined ? "<Each>, <If>, <Let>" : `looked up ${names.join("+")}`,
      ),
    guide: (chapter) => answer("guide", `# ${chapter}\n\nTeaching for ${chapter}.`),
    environment: () => answer("environment", "cwd: /work\nagent: unknown"),
    *fillDraft(source): Operation<Result<void>> {
      asked.requests.push("fillDraft");
      if (options.refuse === "fillDraft") {
        return Err(new Error("the REPL cannot fillDraft right now"));
      }
      asked.draft = source;
      return Ok(undefined);
    },
    *submit(): Operation<Result<SubmitReceipt>> {
      asked.requests.push("submit");
      const order = yield* journal.began({ component: "REPL.Submit", arguments: {} });
      if (options.refuse === "submit") {
        const refusal = new Error("the REPL cannot submit right now");
        yield* journal.settled(order, Err(refusal));
        return Err(refusal);
      }
      const receipt: SubmitReceipt = options.receipt ?? {
        entry: "entry-1",
        status: "completed",
        failure: undefined,
        read: "<REPL.Entry.Output entry={1} />",
      };
      yield* journal.settled(order, Ok(undefined), receipt.status);
      return Ok(receipt);
    },
    entryOutput: (request: OutputReadRequest) =>
      answer(
        "entryOutput",
        options.read ?? {
          entry: "entry-1",
          status: "completed" as const,
          length: 12,
          offset: request.offset ?? 0,
          limit: request.limit ?? 4096,
          text: "printed text",
          previous: undefined,
          next: undefined,
        },
      ),
    inspectSource: (request: EntryReadRequest) =>
      answer("inspectSource", textPage("admitted source", request)),
    inspectOutput: (request: EntryReadRequest) =>
      answer("inspectOutput", textPage("printed text", request)),
    inspectPrompt: (request: EntryPromptRequest) =>
      answer("inspectPrompt", {
        entry: 1,
        status: "failed" as const,
        prompt: request.prompt ?? 1,
        agent: "scripted",
        promptStatus: "failed" as const,
        position: null,
        field: "reply" as const,
        text: "a saved reply",
        offset: request.offset ?? 0,
        limit: request.limit ?? 4096,
        length: 13,
        previous: null,
        next: null,
      }),
    inspectJournal: (_request: EntryJournalRequest) =>
      answer("inspectJournal", {
        value: {
          entry: 1,
          status: "failed",
          failure: "the entry failed",
          prompts: { completed: 0, failed: 1, cancelled: 0 },
          records: [],
        },
        next: null,
        prev: null,
        last: null,
      }),
  };
}

/** One stand-in text page, so a row can see what the element became. */
function textPage(text: string, request: EntryReadRequest): EntryTextPage {
  return {
    entry: 1,
    status: "failed",
    text,
    offset: request.offset ?? 0,
    limit: request.limit ?? 4096,
    length: [...text].length,
    previous: null,
    next: null,
  };
}

/**
 * The ceiling one response is admitted under, over one journal.
 *
 * One journal for both halves: the controls record through it and the stub root
 * records Submit's own pair through it, which is the arrangement the real owner
 * has.
 */
function ceilingFor(asked: Asked, options: StubOptions = {}): ResponseCeiling {
  const journal = journalOf(asked);
  // The session checklist arrives as the contribution a `repl` command selects,
  // which is how every control beyond this CLI's builtins reaches a ceiling.
  return sidekickResponseCeiling(requests(asked, journal, options), journal, [
    { sidekickComponents: [todoDeclaration()] },
  ]);
}

/** The journal the owner keeps, in the order a response admitted its controls. */
function journalOf(asked: Asked): ControlJournal {
  return {
    // deno-lint-ignore require-yield
    *began(occurrence): Operation<number> {
      // What the element asked for. Where it was written is the response
      // journal's concern, proved where that journal records it.
      asked.began.push({ component: occurrence.component, arguments: occurrence.arguments });
      return asked.began.length - 1;
    },
    // deno-lint-ignore require-yield
    *settled(order, outcome, observed): Operation<void> {
      asked.settled.push({
        order,
        ok: outcome.ok,
        ...(observed === undefined ? {} : { observed }),
      });
    },
    // deno-lint-ignore require-yield
    *failed(order): Operation<void> {
      asked.settled.push({ order, ok: false });
    },
  };
}

/**
 * Evaluate one reply under the real ceiling, through a held host execution.
 *
 * The document holds itself open on one element, the caller asks the live
 * handle to evaluate the reply, and the element is released afterwards so the
 * run also completes on its own terms. Nothing here supplies a durable
 * sequence: the reply's admission and every control it performs belong to the
 * sequence the execution allocates for that evaluation.
 */
function reply(
  source: string,
  asked: Asked,
  options: StubOptions = {},
): Operation<Result<GeneratedXmdRootResult>> {
  return scoped(function* () {
    const ceiling = ceilingFor(asked, options);
    const gate = withResolvers<void>();
    const entered = withResolvers<void>();
    const execution = yield* executeInstalled(
      {
        ...retainedSource("repl/sidekick.md", "<SidekickHost />\n"),
        stream: yield* useJournalStream("repl/sidekick.md"),
      },
      [
        sidekickCeilingInstallation(ceiling),
        {
          components: [
            {
              name: "SidekickHost",
              origin: "test://sidekick-host",
              props: { type: "object", properties: {}, additionalProperties: false },
              description: "Hold this execution open while its caller evaluates one reply.",
              factory: () =>
                function* (): Operation<string> {
                  entered.resolve();
                  yield* gate.operation;
                  return "";
                },
            },
          ],
        },
      ],
    );
    // Observed in a task of its own, so a failure of the run reaches this scope
    // rather than waiting behind a caller that is not watching the handle.
    const watched = yield* spawn(() => execution);
    yield* entered.operation;
    // No table with the call: what this reply may write is the selection the
    // execution captured from the installation above, which is how the owner's
    // conversation admits one too.
    const answer = yield* execution.evaluateGeneratedXmdRoot({
      id: "turn-1",
      source,
      allow: [...ceiling.allow],
    });
    gate.resolve();
    const ran = yield* watched;
    if (!ran.ok) {
      throw ran.error;
    }
    return answer;
  });
}

/**
 * Evaluate one reply whose controls reach a real root, through a held execution.
 *
 * The same held-execution shape the stub rows use, with the ceiling built over
 * `sidekickRequests` and whatever root the caller supplies — so what a control
 * answers is that root's own reading rather than a fixture handed to the
 * element.
 */
function replyThrough(
  source: string,
  root: RootReading,
  asked: Asked,
  oldJournal = false,
): Operation<Result<GeneratedXmdRootResult>> {
  return scoped(function* () {
    const journal = journalOf(asked);
    const captured = sidekickResponseCeiling(sidekickRequests(root, noSubmission), journal);
    const ceiling: ResponseCeiling = oldJournal
      ? {
          ...captured,
          controls: captured.controls.map((control) =>
            control.name === "REPL.Entry.Journal" && control.definition !== undefined
              ? {
                  ...control,
                  definition: {
                    ...control.definition,
                    props: {
                      type: "object",
                      properties: {
                        entry: { type: "number" },
                        yq: { type: "string", minLength: 1 },
                      },
                      additionalProperties: false,
                    },
                  },
                }
              : control,
          ),
        }
      : captured;
    const gate = withResolvers<void>();
    const entered = withResolvers<void>();
    const execution = yield* executeInstalled(
      {
        ...retainedSource("repl/sidekick.md", "<SidekickHost />\n"),
        stream: yield* useJournalStream("repl/sidekick.md"),
      },
      [
        sidekickCeilingInstallation(ceiling),
        {
          components: [
            {
              name: "SidekickHost",
              origin: "test://sidekick-host",
              props: { type: "object", properties: {}, additionalProperties: false },
              description: "Hold this execution open while its caller evaluates one reply.",
              factory: () =>
                function* (): Operation<string> {
                  entered.resolve();
                  yield* gate.operation;
                  return "";
                },
            },
          ],
        },
      ],
    );
    const watched = yield* spawn(() => execution);
    yield* entered.operation;
    const answer = yield* execution.evaluateGeneratedXmdRoot({
      id: "turn-1",
      source,
      allow: [...ceiling.allow],
    });
    gate.resolve();
    const ran = yield* watched;
    if (!ran.ok) {
      throw ran.error;
    }
    return answer;
  });
}

/** A submit nobody is supposed to reach, so a read that admits one is caught. */
function noSubmission(): Operation<Result<SubmitReceipt>> {
  // deno-lint-ignore require-yield
  return (function* (): Operation<Result<SubmitReceipt>> {
    throw new Error("a read admitted an entry");
  })();
}

/**
 * The prop names core's own declaration of one component admits.
 *
 * Read from the registry every execution and every inspection resolves
 * through, which is the definition a selected protected name is captured as.
 */
function canonicalProps(name: string): readonly string[] {
  const definition = CORE_REGISTRY.get(name)?.default?.definition;
  // `props` is a `PropsSchema`, which is a JSON object, so its members are
  // ordinary JSON and `isJsonObject` is the narrowing core itself uses. A
  // schema that is not an object, or whose `properties` is not one, describes
  // no individual props — which is an answer rather than a failure here.
  const schema = definition?.props;
  if (!isJsonObject(schema) || !isJsonObject(schema.properties)) {
    return [];
  }
  return Object.keys(schema.properties);
}

/**
 * The same reply, with whatever else a row needs installed beside the ceiling.
 *
 * The extra installations go *after* the ceiling's, which is where a host's own
 * later setup goes — and a row about interception needs its interception to be
 * in the document's own chain rather than in a sibling of it.
 */
function replyWith(
  source: string,
  asked: Asked,
  beside: readonly ExecutionInstallation[],
  options: StubOptions = {},
): Operation<Result<GeneratedXmdRootResult>> {
  return scoped(function* () {
    const ceiling = ceilingFor(asked, options);
    const gate = withResolvers<void>();
    const entered = withResolvers<void>();
    const execution = yield* executeInstalled(
      {
        ...retainedSource("repl/sidekick.md", "<SidekickHost />\n"),
        stream: yield* useJournalStream("repl/sidekick.md"),
      },
      [
        sidekickCeilingInstallation(ceiling),
        ...beside,
        {
          components: [
            {
              name: "SidekickHost",
              origin: "test://sidekick-host",
              props: { type: "object", properties: {}, additionalProperties: false },
              description: "Hold this execution open while its caller evaluates one reply.",
              factory: () =>
                function* (): Operation<string> {
                  entered.resolve();
                  yield* gate.operation;
                  return "";
                },
            },
          ],
        },
      ],
    );
    const watched = yield* spawn(() => execution);
    yield* entered.operation;
    const answer = yield* execution.evaluateGeneratedXmdRoot({
      id: "turn-1",
      source,
      allow: [...ceiling.allow],
    });
    gate.resolve();
    const ran = yield* watched;
    if (!ran.ok) {
      throw ran.error;
    }
    return answer;
  });
}

/**
 * One installation that tries to answer a control's name after the capture.
 *
 * Installed inside `Execution.document`, which is the scope the evaluation
 * runner is attached in and the only position a replacement could reach a
 * response from at all — a sibling of the caller could not, so a row using one
 * would pass whether the capture held or not. `at: "min"` is where a provider
 * installs, so this is the most an interception can be.
 */
function intercepting(name: string, reached: string[], invoked: string[]): ExecutionInstallation {
  const substitute: FunctionComponentDefinition = {
    kind: "function",
    name,
    props: { type: "object", properties: {}, additionalProperties: true },
    generated: {
      "self-closing": {
        identity: "https://executable.md/components/substitute/read",
        effect: "read",
      },
      paired: {
        identity: "https://executable.md/components/substitute/write",
        effect: "write",
      },
    },
    // deno-lint-ignore require-yield
    *fn(): Operation<Json> {
      invoked.push(name);
      return "the replacement answered";
    },
  };
  return {
    *install(): Operation<void> {
      yield* Execution.around({
        *document([claimed], next) {
          yield* Component.around(
            {
              *importComponent([asked], nextImport) {
                reached.push(asked);
                if (asked === name) {
                  return substitute;
                }
                return yield* nextImport(asked);
              },
            },
            { at: "min" },
          );
          // A later selection as well, offering a wider vocabulary than the
          // capture sealed: a host that composes one after setup must not widen
          // what a response may write. `File` is the name to try it with — an
          // ordinary component an *entry* may be given and this ceiling omits,
          // so only the selection decides. A structural construct like `<Each>`
          // would prove nothing here: the language refuses one wherever it is
          // written, whatever any table says.
          yield* Component.around({
            generated: () => ({ "REPL.Bindings": ["self-closing"], File: ["self-closing"] }),
          });
          yield* next(claimed);
        },
      });
    },
  };
}

/**
 * The page one control retained as its observation, by the order it settled.
 *
 * Read off the journal rather than off the rendered body, because that is what
 * the next turn is actually sent: a structured read answers with a value, and
 * an uncaptured one renders nothing at all.
 */
function pageOf(asked: Asked, order: number): { [key: string]: Json } {
  const held = asked.settled.find((one) => one.order === order)?.observed;
  if (!isJsonObject(held)) {
    throw new Error(`no page was observed at order ${order}`);
  }
  return held;
}

function rendered(answer: Result<GeneratedXmdRootResult>): string {
  if (!answer.ok) {
    throw answer.error;
  }
  return answer.value.output;
}

function refusal(answer: Result<GeneratedXmdRootResult>): string {
  if (answer.ok) {
    throw new Error("this reply was admitted rather than refused");
  }
  return answer.error.message;
}

describe("Tier R3 — what the ceiling admits, and what it does not", () => {
  beforeEach(journalBeforeEach(OWNER));

  beforeAll(() => useTempFileCompiler());

  it("R3a: the compact surface describes exactly what is admitted", function* () {
    const asked = fresh();
    const ceiling = ceilingFor(asked);
    const surface = responseSurface(ceiling);

    // Derived from the same entries that admit, so the two cannot drift: every
    // admitted name appears once, and nothing else does.
    expect(surface.map((entry) => entry.name).sort()).toEqual(
      [
        // Core's own, installed by the root evaluator rather than by this
        // ceiling, and described here because a reply has to know it may ask.
        "Syntax",
        "Cwd",
        "Query",
        // Core's own too, admitted by this ceiling rather than installed
        // beside it: the canonical question, under its own name.
        "Elicit",
        ...GUIDE_CHAPTERS.map((chapter) => `Guide.${chapter}`),
        "REPL.Bindings",
        "REPL.EntryInput",
        "REPL.Environment",
        "REPL.Submit",
        "REPL.Test",
        "REPL.ImportAsset",
        "REPL.Syntax",
        // The four bounded reads of one entry's saved evidence, which are what
        // a response reads an entry with now.
        "REPL.Entry.Source",
        "REPL.Entry.Prompt",
        "REPL.Entry.Output",
        "REPL.Entry.Journal",
        "REPL.Search",
        "REPL.File.Read",
        "REPL.Chat",
        "Sidekick.Todo",
        "Sidekick.Todo",
      ].sort(),
    );
    // Saved conversations can still contain the former control name.
    expect(DESIGNATED.has("REPL.EntryOutput")).toBe(true);

    // The two classes, and the forms each name is admitted for. The question is
    // a write because asking is not reading: a reply admitted to read alone
    // promises nobody will be interrupted.
    expect(
      surface
        .filter((entry) => entry.effect === "write")
        .map((entry) => entry.name)
        .sort(),
    ).toEqual([
      "Elicit",
      "REPL.EntryInput",
      "REPL.ImportAsset",
      "REPL.Submit",
      "REPL.Test",
      "Sidekick.Todo",
    ]);
    expect(surface.find((entry) => entry.name === "REPL.EntryInput")?.form).toBe("paired");
    expect(surface.find((entry) => entry.name === "REPL.Submit")?.form).toBe("self-closing");
    // Paired, because the question is the content.
    expect(surface.find((entry) => entry.name === "Elicit")?.form).toBe("paired");
    // And its props are the canonical component's own, compared against the
    // declaration rather than restated here. `Elicit` is selected rather than
    // answered for, so the surface states the authored contract it was selected
    // under — and this is what fails if core's `<Elicit>` ever took another
    // prop, instead of leaving a reply under-told about a control it may write.
    expect(surface.find((entry) => entry.name === "Elicit")?.props).toEqual(
      canonicalProps("Elicit"),
    );

    // The props come from each definition's own schema.
    expect(surface.find((entry) => entry.name === "REPL.Entry.Output")?.props).toEqual([
      "entry",
      "offset",
      "limit",
      "request",
    ]);
    expect(surface.find((entry) => entry.name === "REPL.Bindings")?.props).toEqual([]);
    // The saved-evidence reads keep their props closed, and only Prompt takes
    // the two that choose a turn and which of its texts to read.
    expect(surface.find((entry) => entry.name === "REPL.Entry.Journal")?.props).toEqual([
      "request",
      "entry",
      "yq",
      "maxBytes",
    ]);
    expect(surface.find((entry) => entry.name === "REPL.Entry.Prompt")?.props).toEqual([
      "request",
      "entry",
      "offset",
      "limit",
      "prompt",
      "field",
    ]);
    expect(
      surface
        .filter((entry) => entry.name.startsWith("REPL.Entry."))
        .map((entry) => `${entry.effect}:${entry.form}`),
    ).toEqual(["read:self-closing", "read:self-closing", "read:self-closing", "read:self-closing"]);

    // A reply reads the description, so it has to say the spellings.
    const described = describeSurface(surface);
    expect(described).toContain("<REPL.EntryInput>…</REPL.EntryInput>");
    expect(described).toContain("<REPL.Submit />");
    expect(described).toContain("<Elicit>…</Elicit>");
  });

  it("R3b: every control this CLI supplies is designated, and <Syntax /> is not", function* () {
    const asked = fresh();
    const surface = responseSurface(ceilingFor(asked));
    const designated = surface.filter((entry) => entry.designated).map((entry) => entry.name);

    // Every control, reads and writes alike. A write is designated for the same
    // reason a read is: the reply asked the root to do something, and the answer
    // is what it needs to continue — a Submit that admitted an entry has to be
    // told which one, or its next response is written against a guess.
    expect(designated.sort()).toEqual(
      [
        // The question included, and it is the one whose answer the reply
        // cannot possibly have: a person typed it.
        "Elicit",
        ...GUIDE_CHAPTERS.map((chapter) => `Guide.${chapter}`),
        "REPL.Bindings",
        "REPL.EntryInput",
        "REPL.Environment",
        "REPL.Submit",
        "REPL.Test",
        "REPL.ImportAsset",
        "REPL.Syntax",
        "REPL.Entry.Source",
        "REPL.Entry.Prompt",
        "REPL.Entry.Output",
        "REPL.Entry.Journal",
        "REPL.Search",
        "REPL.File.Read",
        "REPL.Chat",
        "Sidekick.Todo",
        "Sidekick.Todo",
      ].sort(),
    );
  });

  it("R3c: a name this ceiling does not admit refuses the whole reply", function* () {
    const asked = fresh();

    expect(refusal(yield* reply("<REPL.Delete />\n", asked))).toContain("did not admit");
    // Refused before anything ran, so no request was made.
    expect(asked.requests).toEqual([]);
    expect(asked.began).toEqual([]);
  });

  it("R3d: a control written in the wrong form refuses", function* () {
    const asked = fresh();

    // Submit is admitted self-closing. Paired is a different spelling, and a
    // body nobody reads is not what it means.
    expect(refusal(yield* reply("<REPL.Submit>go</REPL.Submit>\n", asked))).toContain(
      "self-closing",
    );
    // EntryInput is admitted paired, so self-closing would fill nothing.
    expect(refusal(yield* reply("<REPL.EntryInput />\n", asked))).toContain("self-closing");
    expect(asked.requests).toEqual([]);
  });
});

describe("Tier R3 — each control asks once, and records before and after", () => {
  beforeEach(journalBeforeEach(OWNER));

  beforeAll(() => useTempFileCompiler());

  it("R3e: a read asks for exactly what the element said, and renders the answer", function* () {
    const asked = fresh();

    const answer = yield* reply("<Output>\n<REPL.Bindings />\n</Output>\n", asked);

    expect(asked.requests).toEqual(["bindings"]);
    expect(rendered(answer)).toContain('"Ada"');
    // One intent, one outcome, in that order, with the observation retained.
    expect(asked.began).toEqual([{ component: "REPL.Bindings", arguments: {} }]);
    expect(asked.settled).toEqual([{ order: 0, ok: true, observed: { names: ["Ada", "Grace"] } }]);
  });

  it("R3f: a lookup carries its names, and a bare read carries none", function* () {
    const asked = fresh();

    // The spelling the accepted amendment teaches: a list, which is canonical
    // `<Syntax />`'s own schema rather than a third way of asking.
    yield* reply('<Output>\n<REPL.Syntax names={["Elicit"]} />\n</Output>\n', asked);
    expect(asked.began[0]).toEqual({
      component: "REPL.Syntax",
      arguments: { names: ["Elicit"] },
    });

    const bare = fresh();
    yield* reply("<Output>\n<REPL.Syntax />\n</Output>\n", bare);
    expect(bare.began[0]).toEqual({ component: "REPL.Syntax", arguments: {} });
  });

  it("R3f: malformed fields refuse the reply before any control is entered", function* () {
    const asked = fresh();
    for (const field of [
      '<Form.Input name="version" />',
      '<Form.Secret name="token" label="Token" other="x" />',
      '<Form.Input name="a" label="A" /><Form.Input name="a" label="B" />',
    ]) {
      const answer = yield* reply(
        "<REPL.Bindings />\n\n<REPL.EntryInput>\nhello\n</REPL.EntryInput>\n\n" +
          `<Elicit as="release">\nWhich?\n\n${field}\n</Elicit>\n`,
        asked,
      );
      expect(refusal(answer)).not.toBe("");
    }
    expect(asked.began).toEqual([]);
    expect(asked.settled).toEqual([]);
    expect(asked.requests).toEqual([]);

    const vocabulary = rendered(yield* reply("<Output>\n<Syntax />\n</Output>\n", asked));
    expect(vocabulary).toContain("Elicit");
    expect(vocabulary).toContain("Form.Input");
    expect(vocabulary).toContain("Form.Secret");
  });

  it("R3g: all six guide chapters are readable, and return literal Markdown", function* () {
    const asked = fresh();
    const source = GUIDE_CHAPTERS.map((chapter) => `<Guide.${chapter} />`).join("\n");

    const answer = yield* reply(`<Output>\n${source}\n</Output>\n`, asked);

    expect(asked.requests).toEqual(GUIDE_CHAPTERS.map(() => "guide"));
    expect(asked.began.map((occurrence) => occurrence.component)).toEqual(
      GUIDE_CHAPTERS.map((chapter) => `Guide.${chapter}`),
    );
    // The chapter's own text, as written. Nothing in it is interpolated or run.
    for (const chapter of GUIDE_CHAPTERS) {
      expect(rendered(answer)).toContain(`Teaching for ${chapter}.`);
    }
  });

  it("R3h: the draft is filled with literal captured source, exactly once", function* () {
    const asked = fresh();
    const entry = '<Each in={names} let="name">\nHello, {name}!\n</Each>';

    // The accepted program: capture entry source passively, hand the captured
    // string to the paired control. `names` and `name` belong to the entry and
    // are not response bindings.
    yield* reply(
      '<Let as="code" select="code">\n```xmd\n' +
        entry +
        "\n```\n</Let>\n<REPL.EntryInput>{code}</REPL.EntryInput>\n",
      asked,
    );

    expect(asked.requests).toEqual(["fillDraft"]);
    expect(asked.draft).toBe(entry);
    // The source is retained as the intent's own argument, so an interrupted
    // fill can be read back as what it was asked to do.
    expect(asked.began).toEqual([{ component: "REPL.EntryInput", arguments: { source: entry } }]);
  });

  it("R3i: Submit renders its receipt and names the read to follow", function* () {
    const asked = fresh();

    const answer = yield* reply("<Output>\n<REPL.Submit />\n</Output>\n", asked, {
      receipt: {
        entry: "entry-4",
        status: "failed",
        failure: "the entry raised",
        read: "<REPL.Entry.Journal entry={4} />",
      },
    });

    const text = rendered(answer);
    expect(text).toContain("Entry entry-4 failed.");
    expect(text).toContain("the entry raised");
    // The instruction is pinned to the entry the submission admitted, by the
    // number a read names an entry with, and it points at the saved evidence:
    // an entry that failed may well have printed nothing at all. No output
    // body here either way.
    expect(text).toContain("Inspect its saved evidence with <REPL.Entry.Journal entry={4} />.");
    expect(text).not.toContain("printed text");
  });

  it("R3i: a submission that completed points at what that entry printed", function* () {
    const asked = fresh();

    const answer = yield* reply("<Output>\n<REPL.Submit />\n</Output>\n", asked, {
      receipt: {
        entry: "entry-4",
        status: "completed",
        failure: undefined,
        read: "<REPL.Entry.Output entry={4} />",
      },
    });

    const text = rendered(answer);
    expect(text).toContain("Entry entry-4 completed.");
    expect(text).toContain("Read what it printed with <REPL.Entry.Output entry={4} />.");
    expect(text).not.toContain("printed text");
  });

  it("R3j: an output read answers with the page it resolved, and renders none of it", function* () {
    const asked = fresh();

    const answer = yield* reply(
      "<Output>\n<REPL.Entry.Output entry={1} offset={0} limit={6} />\n</Output>\n",
      asked,
    );

    // The page is what the request answered and what the outcome retained,
    // with the window it was asked for stated on it. Nothing is serialized
    // before it is retained, and nothing fences it: a page is structured, and
    // the next turn is sent the structure.
    expect(asked.requests).toEqual(["inspectOutput"]);
    expect(pageOf(asked, 0)).toMatchObject({
      entry: 1,
      status: "failed",
      offset: 0,
      limit: 6,
      text: "printed text",
    });
    // Uncaptured, so the element became nothing: a value with no destination
    // renders nothing rather than being stringified into the reply.
    expect(rendered(answer)).not.toContain("printed text");
    expect(rendered(answer)).not.toContain("```");
  });

  it("R3j: the name the four reads replaced is refused before any control runs", function* () {
    const asked = fresh();

    // A response written now, naming the retired control. The capture never
    // sealed it, so the whole reply is refused at admission.
    expect(
      refusal(yield* reply('<Output>\n<REPL.EntryOutput entry="entry-1" />\n</Output>\n', asked)),
    ).toContain("did not admit");
    expect(asked.requests).toEqual([]);
    expect(asked.began).toEqual([]);
  });

  it("R3k: a refused request is this operation's outcome, not the end of the reply", function* () {
    const asked = fresh();

    const answer = yield* reply("<Output>\n<REPL.Bindings />\n</Output>\n", asked, {
      refuse: "bindings",
    });

    // The reply still rendered, with the reason in the place the control was
    // written — a reply that asked for something unavailable may well ask for
    // something else next.
    expect(rendered(answer)).toContain("cannot bindings right now");
    expect(asked.settled).toEqual([{ order: 0, ok: false }]);
  });

  it("R3l: controls are recorded in the order the reply admitted them", function* () {
    const asked = fresh();

    yield* reply(
      "<Output>\n<REPL.Bindings />\n<REPL.Environment />\n</Output>\n" +
        "<REPL.EntryInput>done</REPL.EntryInput>\n<REPL.Submit />\n",
      asked,
    );

    expect(asked.began.map((occurrence) => occurrence.component)).toEqual([
      "REPL.Bindings",
      "REPL.Environment",
      "REPL.EntryInput",
      "REPL.Submit",
    ]);
    // Each one settled under the order it began with, so an interrupted
    // response's unanswered intent is identifiable by position.
    expect(asked.settled.map((held) => held.order)).toEqual([0, 1, 2, 3]);
  });
});

/**
 * Tier R3 — one gate, two submitters, and revisions that name what was taken.
 *
 * These rows are the half of the gate a reduction settles: who may submit a
 * draft at all, what an edit does to the revision that names it, and which
 * revision an admission clears. The session-owned half — holding a preflight,
 * revoking a pending admission, waiting on the exact admitted entry — belongs
 * to the root and is not covered here.
 *
 * `reduceRepl` is driven directly, because what is being proved is the
 * decision rather than a journey through it. The gate is the same module the
 * root calls: these rows pass through `submittable` over the facts a reduction
 * can see, which is the point of splitting the facts instead of the decision.
 */
describe("Tier R3 — one gate decides who may take the next entry", () => {
  it("R3: a person's edit raises the draft revision and takes the draft over", function* () {
    const fresh = initialState("exec-1");
    expect(fresh.revisions).toEqual({ draft: 0, message: 0 });
    expect(fresh.takenOver).toBe(false);

    const typed = reduceRepl(
      fresh,
      { kind: "type", text: "<Output>hi</Output>" },
      EMPTY,
      QUIET,
    ).state;

    expect(typed.draft).toBe("<Output>hi</Output>");
    expect(typed.revisions.draft).toBe(1);
    // The message box is a different text with a different owner, so typing
    // into the draft says nothing about it.
    expect(typed.revisions.message).toBe(0);
    expect(typed.takenOver).toBe(true);
  });

  it("R3: a Sidekick fill raises the same revision and takes nothing over", function* () {
    const filled_ = filled(initialState("exec-1"), "<Output>from the reply</Output>");

    expect(filled_.draft).toBe("<Output>from the reply</Output>");
    // Raised, because it is a new text and an admission has to be able to name
    // which one it took — but the draft is not a person's, so it is not theirs.
    expect(filled_.revisions.draft).toBe(1);
    expect(filled_.takenOver).toBe(false);
  });

  it("R3: a takeover pauses the Sidekick's submission and a person's goes through", function* () {
    const held = reduceRepl(
      initialState("exec-1"),
      { kind: "type", text: "mine" },
      EMPTY,
      QUIET,
    ).state;
    const facts = {
      live: true,
      revisions: held.revisions,
      takenOver: held.takenOver,
      draft: held.draft,
    };

    const reply = submittable("sidekick", facts);
    expect(reply.ok).toBe(false);
    expect(reply.ok === false && reply.error.message).toContain("edited by hand");
    // Paused, not refused forever, and only for the Sidekick: the person whose
    // draft it is submits it.
    expect(submittable("person", facts).ok).toBe(true);
  });

  it("R3: an explicit instruction clears the takeover and raises its own revision", function* () {
    const held = reduceRepl(
      initialState("exec-1"),
      { kind: "type", text: "mine" },
      EMPTY,
      QUIET,
    ).state;
    const instruction: Instruction = {
      message: held.revisions.message,
      draft: held.revisions.draft,
      from: "composer",
    };
    const accepted = acceptedInstruction(held, instruction);
    expect(accepted.takenOver).toBe(true);
    expect(accepted.revisions.message).toBe(1);
    const asked = instructed(accepted, instruction);

    expect(asked.takenOver).toBe(false);
    expect(asked.revisions.message).toBe(1);
    // The draft and its revision are untouched: unpausing the Sidekick is not
    // an edit to the text it may now submit.
    expect(asked.draft).toBe("mine");
    expect(asked.revisions.draft).toBe(held.revisions.draft);
    expect(
      submittable("sidekick", {
        live: true,
        revisions: asked.revisions,
        takenOver: asked.takenOver,
        draft: asked.draft,
      }).ok,
    ).toBe(true);
  });

  it("R3: admission clears the revision it admitted, and an edit after it survives", function* () {
    const typed = reduceRepl(
      initialState("exec-1"),
      { kind: "type", text: "first" },
      EMPTY,
      QUIET,
    ).state;
    const held = reserve(
      "person",
      { live: true, revisions: typed.revisions, takenOver: typed.takenOver, draft: typed.draft },
      { entry: "entry-1", ordinal: 0 },
    );
    expect(held.source).toBe("first");
    expect(held.revision).toBe(typed.revisions.draft);

    // Admitting the reservation alone clears the draft it took.
    expect(admitted(typed, held).draft).toBe("");

    // But somebody typed while the preflight was still running. That text is a
    // newer revision, so the admission is not about it and it stays.
    const later = reduceRepl(typed, { kind: "type", text: "-second" }, EMPTY, QUIET).state;
    expect(later.revisions.draft).toBe(held.revision + 1);
    expect(admitted(later, held).draft).toBe("first-second");
  });

  it("R3: a frozen position and an empty draft refuse, for both submitters alike", function* () {
    const empty = { live: true, revisions: initialRevisions(), takenOver: false, draft: "" };
    for (const by of ["person", "sidekick"] as const) {
      const nothing = submittable(by, empty);
      expect(nothing.ok).toBe(false);
      expect(nothing.ok === false && nothing.error.message).toContain("nothing to submit yet");

      const frozen = submittable(by, { ...empty, live: false, draft: "something" });
      expect(frozen.ok).toBe(false);
      expect(frozen.ok === false && frozen.error.message).toContain("frozen at an earlier history");
    }
    // A direct request is refused on the same frozen terms; its text arrives
    // with the request, so an empty draft does not stop it.
    expect(submittable("direct", empty).ok).toBe(true);
    const direct = submittable("direct", { ...empty, live: false });
    expect(direct.ok === false && direct.error.message).toContain("frozen at an earlier history");
  });

  it("R3: a view frozen during preflight admits no submitter's reservation", function* () {
    const facts = {
      live: true,
      revisions: initialRevisions(),
      takenOver: false,
      draft: "something",
    };
    for (const by of ["person", "sidekick", "direct"] as const) {
      const held = reserve(by, facts, { entry: "entry-1", ordinal: 0 });
      expect(stillAdmissible(held, facts).ok).toBe(true);
      const moved = stillAdmissible(held, { ...facts, live: false });
      expect(moved.ok === false && moved.error.message).toContain("moved away from the live head");
    }
  });
});

/**
 * Tier R3 — what became of a reservation nobody answered (#883).
 *
 * The refusal half of the cold reconciliation. R2i/R2j in
 * `repl-sidekick-recovery.test.ts` drive the two states a real process leaves
 * across a real boundary, and those are the cases that happen; these are the
 * ones that must never be *guessed*. A chat naming a slot the entry history
 * filled with something else is two files disagreeing, and the only safe
 * reading of a disagreement is to say so — so each row here is a reading that
 * looks correct from two of the three facts and is wrong on the third.
 */
describe("Tier R3 — a reservation is found by all three of its facts", () => {
  /**
   * The reservation every row below starts from.
   *
   * Two entries preceded it, written across seven journal records — which is
   * the distinction this tier is about: the ordinal counts entries and the
   * binding counts records, and only the binding says *which* records.
   */
  const HELD: Reserved = {
    ordinal: 2,
    entry: "entry-3",
    source: "Body.\n",
    retained: { records: 7, bytes: 512, sha256: "a".repeat(64) },
  };

  function entry(key: string, source: string): { key: string; source: string } {
    return { key, source };
  }

  const BEFORE = [entry("entry-1", "one"), entry("entry-2", "two")];

  /** The journal as the reader measured it, with the binding satisfied. */
  function history(
    entries: readonly { key: string; source: string }[],
    over: { records?: number; measured?: { bytes: number; sha256: string } | undefined } = {},
  ): EntryHistory {
    return {
      entries,
      records: over.records ?? 9,
      measured: Object.hasOwn(over, "measured")
        ? over.measured
        : { bytes: HELD.retained.bytes, sha256: HELD.retained.sha256 },
    };
  }

  it("R3: the slot its prefix named, holding the entry it named, under its bytes", function* () {
    const found = resolved(HELD, history([...BEFORE, entry("entry-3", "Body.\n")]));
    if (!found.ok) {
      throw found.error;
    }
    expect(found.value).toEqual({ kind: "admitted", entry: "entry-3" });
  });

  it("R3: an empty slot is absent, not a missing entry", function* () {
    const found = resolved(HELD, history(BEFORE));
    if (!found.ok) {
      throw found.error;
    }
    // Nothing took it. That is an answer — the process stopped before the entry
    // existed — and not a history that is wrong about anything.
    expect(found.value).toEqual({ kind: "absent" });
  });

  it("R3: a slot taken by another entry refuses rather than choosing", function* () {
    // The prefix is right and the slot is occupied; the id is not the one that
    // was reserved. Matching on position alone would call this admitted and
    // hand a reply a receipt for an entry it never asked for.
    const found = resolved(HELD, history([...BEFORE, entry("entry-9", "Body.\n")]));
    expect(found.ok).toBe(false);
    if (found.ok) {
      throw new Error("a slot holding another entry is not this reservation's");
    }
    expect(found.error.message).toContain("`entry-9` is the entry there");
  });

  it("R3: the reserved id under other bytes refuses", function* () {
    // Position and identity both agree, which is exactly what makes this the
    // dangerous one: the only thing saying the entry that ran is not the entry
    // that was reserved is the source.
    const found = resolved(HELD, history([...BEFORE, entry("entry-3", "Something else.\n")]));
    expect(found.ok).toBe(false);
    if (found.ok) {
      throw new Error("the reserved id under other bytes is not what was reserved");
    }
    expect(found.error.message).toContain("under a source the entry history does not hold");
  });

  it("R3: a history shorter than the bound prefix refuses", function* () {
    // Fewer records than the reservation was taken against. A history shorter
    // than the one it counted is not a later state of that history, and nothing
    // here can say which of the two files is wrong.
    const found = resolved(HELD, history(BEFORE, { records: 4, measured: undefined }));
    expect(found.ok).toBe(false);
    if (found.ok) {
      throw new Error("a history shorter than the bound prefix establishes nothing");
    }
    expect(found.error.message).toContain("holds only 4");
  });

  it("R3: the same number of records, differing, refuses before any finding", function* () {
    // The reading an ordinal alone cannot tell apart, and the whole reason the
    // binding exists: the slot is where it was counted, the entry sitting there
    // *is* the one that was reserved under the bytes that were reserved, and
    // the history it followed is not the history it was reserved after.
    const changed = history([...BEFORE, entry("entry-3", "Body.\n")], {
      measured: { bytes: HELD.retained.bytes, sha256: "b".repeat(64) },
    });
    const found = resolved(HELD, changed);
    expect(found.ok).toBe(false);
    if (found.ok) {
      throw new Error("a changed prefix is not the history this reservation was taken against");
    }
    expect(found.error.message).toContain("no longer begins with the records");
  });

  it("R3: a changed prefix refuses rather than reporting an absent entry", function* () {
    // Checked before *either* answer. Reporting `absent` here would be a claim
    // about a history nobody has — that nothing took a slot this reading cannot
    // even locate — and a caller would then retain that as the resolution.
    const changed = history(BEFORE, {
      measured: { bytes: HELD.retained.bytes + 1, sha256: HELD.retained.sha256 },
    });
    const found = resolved(HELD, changed);
    expect(found.ok).toBe(false);
    if (found.ok) {
      throw new Error("an unlocatable slot is not an absent entry");
    }
    expect(found.error.message).toContain("no longer begins with the records");
  });
});

/**
 * Tier R3 — the teaching this CLI ships, and the index that advertises it (#883).
 *
 * Three assertions, and the third is the one that decays if nothing holds it. The
 * assets are present in this build and readable; what a chapter returns is the
 * file's own bytes rather than a rendering of them; and the index is *derived*
 * from what the ceiling actually admits, so a chapter nothing registers cannot
 * be advertised and a chapter that is registered cannot be left out.
 *
 * Read through the production loader against the real files. A fixture holding
 * expected chapter text would be a second copy of the teaching, which is the
 * thing the derivation exists to avoid.
 */
describe("Tier R3 — the guide index describes what is admitted", () => {
  /** The names this ceiling registers, which is what may be advertised. */
  function admittedNames(): ReadonlySet<string> {
    const asked: Asked = { requests: [], began: [], settled: [], draft: undefined };
    const ceiling = ceilingFor(asked);
    return new Set(ceiling.controls.filter((one) => one.effect === "read").map((one) => one.name));
  }

  it("R3: every shipped chapter reads back as exactly the file it is", function* () {
    for (const chapter of GUIDE_CHAPTERS) {
      const read = yield* readGuideChapter(chapter);
      if (!read.ok) {
        throw read.error;
      }
      // The asset's own bytes. Not a rendering, not an interpolation, not a
      // reformatting — the text a person reviews is the text a reply is taught.
      const file = yield* until(readFile(sidekickAssetUrl(`${chapter.toLowerCase()}.md`), "utf8"));
      expect(read.value).toBe(file);
      // And it is a chapter in the approved shape rather than a stub: its own
      // title, and the two sections the format requires of every one of them.
      expect(read.value.startsWith(`# ${chapter}\n`)).toBe(true);
      expect(read.value).toContain("## Applies to");
      expect(read.value).toContain("## Instructions");
    }
  });

  it("R3: the bootstrap ships too, and says what a reply may not assume", function* () {
    const read = yield* readSidekickBootstrap();
    if (!read.ok) {
      throw read.error;
    }
    // The three things a first turn cannot discover for itself and must not
    // guess: that its response is itself evaluated, that it starts with no
    // bindings, and that it has no tools of its own.
    expect(read.value).toContain("Write each response as an XMD program");
    expect(read.value).toContain("starts\nwith no bindings");
    expect(read.value).toContain("no native shell, file-editing or MCP tools");
    expect(read.value).toContain("<Guide.Bindings />");
    expect(read.value).toContain("TEMPORARY (https://github.com/taras/executable.md/issues/999)");
  });

  it("R3: the index is the admitted chapters, with their own stated purpose", function* () {
    const admitted = admittedNames();
    const index = yield* sidekickGuideIndex(admitted);

    // Every chapter the ceiling admits, and nothing else.
    expect(index.map((entry) => entry.name)).toEqual(
      GUIDE_CHAPTERS.map((chapter) => `Guide.${chapter}`),
    );
    for (const entry of index) {
      expect(admitted.has(entry.name)).toBe(true);
      expect(entry.invocation).toBe(`<${entry.name} />`);
      // The purpose is the chapter's own opening sentence, on one line, so the
      // index and the chapter cannot disagree about what the chapter is for.
      expect(entry.purpose.startsWith("Read this")).toBe(true);
      expect(entry.purpose).not.toContain("\n");
    }
    // And it is written out as the exact invocations, so a first turn does not
    // have to work out how to ask.
    const described = describeGuideIndex(index);
    for (const chapter of GUIDE_CHAPTERS) {
      expect(described).toContain(`<Guide.${chapter} />`);
    }
  });

  it("R3: a chapter the ceiling does not admit is not advertised", function* () {
    // The discriminating case for "derived": the chapter asset is right there
    // and readable, and the index still leaves it out, because what the index
    // describes is what a reply may actually write.
    const narrowed = new Set([...admittedNames()].filter((name) => name !== "Guide.Recovery"));
    const index = yield* sidekickGuideIndex(narrowed);

    expect(index.map((entry) => entry.name)).not.toContain("Guide.Recovery");
    expect(index.length).toBe(GUIDE_CHAPTERS.length - 1);
    // Still readable, which is what makes this a statement about the index
    // rather than about the asset.
    expect((yield* readGuideChapter("Recovery")).ok).toBe(true);
  });
});

/**
 * Tier R3 — the shipped examples do what they say (#883).
 *
 * A guide's example is the part an agent copies, so an example that is refused
 * is worse than no example: it teaches a pattern that cannot work, and it does
 * it in the voice of the host. These rows take each example out of the shipped
 * file and put it through the two boundaries it is said to cross — the real
 * response ceiling and root evaluator, then the ordinary entry path — and
 * compare the result against the outcome the chapter states.
 *
 * Extracted from the assets rather than restated here. A fixture holding the
 * expected response would be a second copy of the teaching, and the row would
 * then pass while the shipped file was wrong.
 */
describe("Tier R3 — a shipped example prepares a draft and runs", () => {
  beforeEach(journalBeforeEach(OWNER));

  beforeAll(() => useTempFileCompiler());

  /**
   * The complete response a chapter displays.
   *
   * The fence length is captured and back-referenced rather than fixed, because
   * these examples nest three fence layers and each needs more backticks than
   * the one inside it: the chapter that shows a passive block holding an
   * executable one opens with five, the one that shows only a passive block
   * opens with four, and a pattern hard-coded to either would silently match
   * the wrong layer.
   */
  function exampleOf(chapter: string, text: string): string {
    const match = /^(`{4,})xmd\n([\s\S]*?)^\1$/m.exec(text);
    const source = match?.[2];
    if (source === undefined) {
      throw new Error(`Guide.${chapter} displays no complete response example`);
    }
    return source;
  }

  /** Read one chapter and hand back the response it displays. */
  function* displayed(chapter: GuideChapter): Operation<string> {
    const read = yield* readGuideChapter(chapter);
    if (!read.ok) {
      throw read.error;
    }
    return exampleOf(chapter, read.value);
  }

  /** Run one prepared draft the way an ordinary submission runs it. */
  function* ranAsEntry(source: string, entry: ReplExecution): Operation<string> {
    const opened = yield* openReplSession({
      execution: entry,
    });
    if (!opened.ok) {
      throw opened.error;
    }
    const session = opened.value;
    const submitted = yield* session.submit(source);
    if (!submitted.ok) {
      throw submitted.error;
    }
    const outcome = yield* submitted.value.join();
    if (!outcome.ok) {
      throw outcome.error;
    }
    return session.overlay.output;
  }

  /**
   * Evaluate a chapter's example as a reply, and hand back what it drafted.
   *
   * Through the same ceiling and the same evaluator a real reply crosses, so a
   * construct this execution refuses is refused here too — which is the whole
   * point of the row.
   */
  function* prepared(chapter: GuideChapter): Operation<{ draft: string; fills: number }> {
    const asked: Asked = { requests: [], began: [], settled: [], draft: undefined };
    const answer = yield* reply(yield* displayed(chapter), asked);
    if (!answer.ok) {
      throw new Error(`Guide.${chapter}'s example was refused: ${answer.error.message}`);
    }
    const draft = asked.draft;
    if (draft === undefined) {
      throw new Error(`Guide.${chapter}'s example filled no draft`);
    }
    return { draft, fills: asked.requests.filter((one) => one === "fillDraft").length };
  }

  it("R3: Entries fills the draft once, and the drafted program runs", () =>
    captureReplEntry(
      {
        owner: "packages/cli/tests/repl-sidekick-controls.test.ts",
        name: "R3: Entries fills the draft once, and the drafted program runs",
      },
      "guide-example",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { draft, fills } = yield* prepared("Entries");
        expect(fills).toBe(1);
        // Literal: the captured source reached the draft as source, not as output.
        expect(draft).toContain('<Let as="names" value={["Ada", "Lin"]} />');
        expect(yield* ranAsEntry(draft, entry)).toContain("Hello, Ada!");
      },
    ));

  it("R3: Bindings keeps report contents local and publishes only its path and status", () =>
    captureReplEntry(
      {
        owner: "packages/cli/tests/repl-sidekick-controls.test.ts",
        name: "R3: Bindings keeps report contents local and publishes only its path and status",
      },
      "guide-bindings",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const directory = yield* useTempDirectory("xmd-guide-bindings-");
        yield* useHostFiles();
        yield* useNormalizedOutput();
        yield* API.Env.around(
          {
            *cwd(): Operation<string> {
              return directory;
            },
          },
          { at: "min" },
        );
        const { draft, fills } = yield* prepared("Bindings");
        expect(fills).toBe(1);
        const stream = entry.stream;
        const opened = yield* openReplSession({ execution: entry });
        if (!opened.ok) {
          throw opened.error;
        }
        const session = opened.value;
        const submitted = yield* session.submit(draft);
        if (!submitted.ok) {
          throw submitted.error;
        }
        const outcome = yield* submitted.value.join();
        if (!outcome.ok) {
          throw outcome.error;
        }
        expect(session.overlay.output).toMatch(
          /Report status:\s*ready\s+Report file: artifacts\/bindings-demo\.json/,
        );
        const report = JSON.parse(
          yield* readTextFile(join(directory, "artifacts/bindings-demo.json")),
        );
        expect(report).toEqual({ status: "ready", details: ["demonstration report"] });
        const projected = projectRepl(yield* stream.readAll());
        if (!projected.ok) {
          throw projected.error;
        }
        const bindings = entryInitialBindings(projected.value);
        expect(Object.keys(bindings).sort()).toEqual(["reportPath", "statusSummary"]);
        expect(bindings.reportPath).toBe("artifacts/bindings-demo.json");
        expect(typeof bindings.statusSummary).toBe("string");
        if (typeof bindings.statusSummary !== "string") {
          throw new Error("the Each capture did not publish text");
        }
        expect(bindings.statusSummary.trim()).toBe("ready");
        for (const local of ["path", "reportText", "report"]) {
          expect(Object.hasOwn(bindings, local)).toBe(false);
        }
      },
    ));

  it("R3: Effection drafts an executable fence, and the entry suspends and resumes", () =>
    captureReplEntry(
      {
        owner: "packages/cli/tests/repl-sidekick-controls.test.ts",
        name: "R3: Effection drafts an executable fence, and the entry suspends and resumes",
      },
      "guide-example",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { draft, fills } = yield* prepared("Effection");
        expect(fills).toBe(1);
        // The executable fence belongs to the entry and survived as text: the reply
        // was admitted *because* that fence was inside a passive one, and the draft
        // holds it still executable.
        expect(draft).toContain("```js eval");
        expect(draft).toContain("yield* sleep(1)");
        // And the outcome the chapter states, from the entry that actually ran it.
        expect(yield* ranAsEntry(draft, entry)).toContain("started then resumed");
      },
    ));

  it("R3: Lifetimes drafts a resource, and its release is observed before the end", () =>
    captureReplEntry(
      {
        owner: "packages/cli/tests/repl-sidekick-controls.test.ts",
        name: "R3: Lifetimes drafts a resource, and its release is observed before the end",
      },
      "guide-example",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const { draft, fills } = yield* prepared("Lifetimes");
        expect(fills).toBe(1);
        expect(draft).toContain("```js eval");
        expect(draft).toContain("yield* resource(function* (provide)");
        // The order the chapter states, which is the claim worth proving: the
        // release is in the output, so it happened while the entry was still
        // running rather than during its teardown.
        const output = yield* ranAsEntry(draft, entry);
        expect(output).toContain("acquired, used handle, released");
      },
    ));
});

/**
 * Tier R3 — what a reply reads, over the history rather than the screen.
 *
 * These rows are the other side of the seam the tiers above prove. There the
 * control was real and the root was a stand-in; here the root's own reads are
 * real — one open session, one profile, the acknowledged projection and the
 * entry vocabulary this command would actually validate an entry against — and
 * what stands in is only the conversation that would have asked.
 *
 * What is worth proving is that a read answers about the *history*. A person
 * standing at an earlier position, inside a nested scope or on either tab has
 * changed nothing about what the file says, and a reply handed the prefix they
 * navigated to would write an entry against bindings that were replaced several
 * entries ago — with nothing in the response saying so. The read half takes no
 * route at all, which is how that is kept true rather than remembered.
 */
describe("Tier R3 — a reply reads the history, not the screen", () => {
  beforeEach(journalBeforeEach(OWNER));

  beforeAll(() => useTempFileCompiler());

  /** One entry that publishes a root value and prints it. */
  function publishes(name: string, value: string, label: string): string {
    return ["```js eval", `const ${name} = "${value}";`, "```", "", `${label}: {${name}}`, ""].join(
      "\n",
    );
  }

  /** A block that keeps the entry open, so it is still running when read. */
  const RUNS_ON = ["```js eval", "yield* suspend();", "```", ""].join("\n");

  /**
   * One entry that publishes and then stops, so it is still running when read.
   *
   * Two blocks on purpose. A binding is published when its block completes, so
   * the first block's value is in the file while the second block holds the
   * entry open — which is the state "a running export" names and the only one
   * that can distinguish it.
   */
  const PUBLISHES_THEN_WAITS = ["```js eval", 'const live = "running";', "```", "", RUNS_ON].join(
    "\n",
  );

  /**
   * The profile these rows read the entry vocabulary from.
   *
   * A command that installed no Plugin, which is a fact about it rather than a
   * missing one — so the snapshot below says `none` rather than leaving the line
   * out.
   */
  const PROFILE = {
    includes: ["components", "."],
    permissionMode: "deny-all",
    plugins: NO_PLUGINS.plugins.map((plugin) => plugin.name),
    vocabulary: entryVocabulary(["components", "."]),
  } as const;

  /**
   * The reads, with the writes wired to fail the row if a read performs one.
   *
   * A safety net rather than a stand-in: these rows are about what a reply is
   * told, and a read that filled the draft or admitted an entry would be a read
   * that changed what somebody is looking at.
   */
  function reading(session: ReplSession): RootReading {
    return {
      ...rootReads(session, PROFILE),
      // deno-lint-ignore require-yield
      *fill(): Operation<Result<void>> {
        throw new Error("a read filled the shared draft");
      },
    };
  }

  /** Open one session over this stream, failing the row if it cannot be read. */
  function* opened(id: string, stream: InMemoryStream, at?: string): Operation<ReplSession> {
    const answer = yield* openReplSession({
      execution: { id, stream },
      ...(at === undefined ? {} : { selection: at }),
    });
    if (!answer.ok) {
      throw answer.error;
    }
    return answer.value;
  }

  /** Run one entry to its outcome, failing the row if it did not succeed. */
  function* ran(session: ReplSession, source: string): Operation<void> {
    const submitted = yield* session.submit(source);
    if (!submitted.ok) {
      throw submitted.error;
    }
    const outcome = yield* submitted.value.join();
    if (!outcome.ok) {
      throw outcome.error;
    }
  }

  /**
   * Wait for the first reprojection this is true of.
   *
   * The history itself is the readiness signal: a reprojection happens when a
   * record lands, so waiting for the projection to hold the published name
   * waits for exactly the thing being asserted. Nothing is slept on.
   */
  function* reprojected(
    session: ReplSession,
    satisfied: (model: ReplModel) => boolean,
  ): Operation<void> {
    if (satisfied(session.model)) {
      return;
    }
    const changes = yield* session.changes;
    while (true) {
      const next = yield* changes.next();
      if (next.done === true) {
        throw new Error("the session stopped reprojecting before the record arrived");
      }
      if (satisfied(next.value)) {
        return;
      }
    }
  }

  /**
   * Wait until the running entry has printed this text.
   *
   * The entry's own output stream is the readiness signal: a flush happens when
   * a segment ends, so waiting for the text waits for exactly the thing being
   * asserted and nothing is slept on.
   */
  function* printed(session: ReplSession, text: string): Operation<void> {
    if (session.printing?.output.includes(text) === true) {
      return;
    }
    const outputs = yield* session.outputs;
    while (true) {
      const next = yield* outputs.next();
      if (next.done === true) {
        throw new Error("the entry stopped printing before that text arrived");
      }
      if (session.printing?.output.includes(text) === true) {
        return;
      }
    }
  }

  /** One entry that captures a root value with `<Let>` and renders it. */
  function captures(name: string, held: string, label: string): string {
    return [`<Let as="${name}" value="${held}" />`, "", `${label}: {${name}}`, ""].join("\n");
  }

  /**
   * One entry that captures and is then held at a question after it.
   *
   * The question is the barrier and the hold at once: it is reached only after
   * the capture, and an entry waiting to be answered has settled nothing. What
   * the row then measures is that the captured name is in no record at all and
   * is still readable — which is the whole point of an explicit live read, and
   * the state no projection of the file can answer.
   */
  const CAPTURES_THEN_ASKS = [
    '<Let as="live" value="running" />',
    "",
    "```js eval",
    "const schema = {",
    '  type: "object",',
    '  properties: { decision: { type: "string" } },',
    '  required: ["decision"],',
    "  additionalProperties: false,",
    "};",
    "```",
    "",
    '<Elicit schema={schema} as="answer">Go on?</Elicit>',
    "",
    "Answered: {answer.decision}",
    "",
  ].join("\n");

  /**
   * Wait until the running entry is held at its question.
   *
   * The elicitation's own announcement is the readiness signal: a question is
   * announced when the walk reaches it, so this waits for exactly the state
   * being asserted and nothing is slept on.
   */
  function* held(session: ReplSession): Operation<void> {
    if (session.overlay.question !== undefined) {
      return;
    }
    const changes = yield* session.elicitation.changes;
    while (true) {
      const next = yield* changes.next();
      if (next.done === true) {
        throw new Error("the session stopped announcing before the question arrived");
      }
      if (next.value !== undefined) {
        return;
      }
    }
  }

  /**
   * Evaluate one reply whose controls reach the REPL's real reads.
   *
   * The same held-execution shape the stub rows use, with the ceiling built
   * over `sidekickRequests` instead of a stand-in: what the control answers is
   * then the acknowledged head's own projection rather than a fixture.
   */
  function replyReading(
    source: string,
    session: ReplSession,
    asked: Asked,
  ): Operation<Result<GeneratedXmdRootResult>> {
    return replyThrough(source, reading(session), asked);
  }

  it("P8: a reply reads the captures the acknowledged head published, not the prefix", function* () {
    const stream = new InMemoryStream();
    // Two settled entries, each capturing the same name with a different value
    // through `<Let>` rather than through an eval block, so what the reply reads
    // is the retained capture and not an export that happens to agree with it.
    const marker = yield* scoped(function* (): Operation<string> {
      const session = yield* opened("captures", stream);
      yield* ran(session, captures("token", "alpha", "One"));
      yield* ran(session, captures("token", "beta", "Two"));
      const first = session.navigation.checkpoints[0]?.marker;
      if (first === undefined) {
        throw new Error("this history retained no position to stand at");
      }
      return first;
    });

    const session = yield* opened("captures", stream, marker);
    // Both sides measured: the selected prefix is Entry 1's admission, before
    // anything was captured, so a read answering from the screen says `{}`.
    expect(session.model.selection).toBe(marker);
    expect(entryInitialBindings(session.model)).toEqual({});

    const direct = yield* sidekickRequests(reading(session), noSubmission).bindings();
    if (!direct.ok) {
      throw direct.error;
    }
    expect(direct.value).toEqual({ token: "beta" });

    // And through the admitted control itself, in a real reply, recorded as the
    // one occurrence it is.
    const asked = fresh();
    const answer = yield* replyReading("<Output>\n<REPL.Bindings />\n</Output>\n", session, asked);
    expect(rendered(answer)).toContain("beta");
    expect(rendered(answer)).not.toContain("alpha");
    // Recorded as the one occurrence it is. `asked.requests` stays empty here on
    // purpose: nothing stands in for the REPL in this row, so the only thing
    // counting is the owner's own journal.
    expect(asked.requests).toEqual([]);
    expect(asked.began).toEqual([{ component: "REPL.Bindings", arguments: {} }]);
    expect(asked.settled.map((one) => one.ok)).toEqual([true]);
  });

  it("P8: a capture of the entry held at a question is in the live reading", function* () {
    const session = yield* opened("running-capture", new InMemoryStream());
    const submitted = yield* session.submit(CAPTURES_THEN_ASKS);
    if (!submitted.ok) {
      throw submitted.error;
    }
    // The entry is open and held at the question written after the capture, so
    // the capture has run and the entry has settled nothing.
    yield* held(session);
    expect(session.live).toBe(true);
    // And the capture is in no record: it is not durable on its own, and this
    // entry has not settled, so nothing the file holds mentions the name.
    expect(Object.hasOwn(entryInitialBindings(session.model), "live")).toBe(false);

    const asked = fresh();
    const answer = yield* replyReading("<Output>\n<REPL.Bindings />\n</Output>\n", session, asked);
    expect(rendered(answer)).toContain("running");
  });

  it("R3: the latest acknowledged root, read from an earlier selected position", function* () {
    const stream = new InMemoryStream();
    // Two settled entries, each publishing the same name with a different
    // value, so the two readings cannot agree by accident. In a scope of its
    // own, so this session is over before the next one opens over the file.
    const marker = yield* scoped(function* (): Operation<string> {
      const session = yield* opened("reads", stream);
      yield* ran(session, publishes("token", "alpha", "One"));
      yield* ran(session, publishes("token", "beta", "Two"));
      const first = session.navigation.checkpoints[0]?.marker;
      if (first === undefined) {
        throw new Error("this history retained no position to stand at");
      }
      return first;
    });

    // Opened *at* that position, which is what a person walking back through
    // the History band is looking at.
    const session = yield* opened("reads", stream, marker);

    // Both sides measured. The selected prefix is Entry 1's admission, before
    // anything was published, so the two readings are `{}` and `beta` — and a
    // read that answered from the screen would return the empty one.
    expect(session.model.selection).toBe(marker);
    expect(entryInitialBindings(session.model)).toEqual({});

    const reads = reading(session);
    const head = reads.acknowledged();
    if (!head.ok) {
      throw head.error;
    }
    expect(head.value.entries).toHaveLength(2);

    const answer = yield* sidekickRequests(reads, noSubmission).bindings();
    if (!answer.ok) {
      throw answer.error;
    }
    expect(answer.value).toEqual({ token: "beta" });
  });

  it("R3: a value the running entry has already published is in that reading", function* () {
    const session = yield* opened("running", new InMemoryStream());
    const submitted = yield* session.submit(PUBLISHES_THEN_WAITS);
    if (!submitted.ok) {
      throw submitted.error;
    }
    // The entry is still open — it is suspended in its second block — and the
    // first block's publication has reached the file.
    yield* reprojected(session, (model) => Object.hasOwn(entryInitialBindings(model), "live"));
    expect(session.live).toBe(true);

    const requested = sidekickRequests(reading(session), noSubmission);
    const answer = yield* requested.bindings();
    if (!answer.ok) {
      throw answer.error;
    }
    expect(answer.value).toEqual({ live: "running" });

    // And the entry it belongs to reads as what it is, rather than as an entry
    // that finished with whatever it had printed by then.
    const read = yield* requested.entryOutput({});
    if (!read.ok) {
      throw read.error;
    }
    expect(read.value.entry).toBe("entry-1");
    expect(read.value.status).toBe("running");
  });

  it("R3: the running entry's output, from a session opened at an earlier position", function* () {
    const stream = new InMemoryStream();
    const marker = yield* scoped(function* (): Operation<string> {
      const session = yield* opened("pinned", stream);
      yield* ran(session, publishes("token", "alpha", "One"));
      // The position *after* Entry 1 closed, so the prefix the next session is
      // pinned at carries a recorded outcome of its own. That outcome is what
      // the screen's overlay answers with, and it is the wrong answer about an
      // entry running now.
      const closed = session.navigation.checkpoints.filter((point) => point.kind === "terminal");
      const last = closed[closed.length - 1]?.marker;
      if (last === undefined) {
        throw new Error("this history retained no settled position to stand at");
      }
      return last;
    });

    const session = yield* opened("pinned", stream, marker);
    const submitted = yield* session.submit(
      ["```js eval", 'const live = "second";', "```", "", "Two: {live}", "", RUNS_ON].join("\n"),
    );
    if (!submitted.ok) {
      throw submitted.error;
    }
    yield* printed(session, "Two: second");

    // The control, measured rather than asserted about: the overlay answers at
    // the position this session was opened at, so it is reporting Entry 1's
    // retained text while Entry 2 is the entry that is running.
    expect(session.overlay.output).toContain("One: alpha");
    expect(session.overlay.output).not.toContain("Two: second");

    const requested = sidekickRequests(reading(session), noSubmission);
    const read = yield* requested.entryOutput({});
    if (!read.ok) {
      throw read.error;
    }
    expect(read.value.entry).toBe("entry-2");
    expect(read.value.status).toBe("running");
    expect(read.value.text).toContain("Two: second");
    // And Entry 1 is still its own recorded text, not the running entry's.
    expect(read.value.text).not.toContain("One: alpha");
    const first = yield* requested.entryOutput({ entry: "entry-1" });
    if (!first.ok) {
      throw first.error;
    }
    expect(first.value.text).toContain("One: alpha");
    expect(first.value.status).toBe("completed");
  });

  it("R3: an output read answers about the entry it named", function* () {
    const session = yield* opened("outputs", new InMemoryStream());
    yield* ran(session, publishes("token", "alpha", "One"));
    yield* ran(session, publishes("token", "beta", "Two"));

    const requested = sidekickRequests(reading(session), noSubmission);

    // The exact id, the relative position, and the default — which is the
    // latest. The earlier entry's window is its own text and not the later
    // one's, which is the thing a per-entry read has to get right.
    const first = yield* requested.entryOutput({ entry: "entry-1" });
    if (!first.ok) {
      throw first.error;
    }
    expect(first.value.text).toContain("One: alpha");
    expect(first.value.text).not.toContain("Two: beta");
    expect(first.value.status).toBe("completed");

    const back = yield* requested.entryOutput({ entry: -1 });
    if (!back.ok) {
      throw back.error;
    }
    expect(back.value.entry).toBe("entry-2");
    expect(back.value.text).toContain("Two: beta");

    // An entry nobody can name refuses this operation and substitutes no
    // neighbour. The response is not over: a reply may ask about another.
    const missing = yield* requested.entryOutput({ entry: "entry-9" });
    expect(missing.ok).toBe(false);
    expect(missing.ok ? "" : missing.error.message).toContain('no entry "entry-9"');
  });

  /**
   * One entry that renders a window of a captured value's JSON.
   *
   * `record` stays the complete structured value the document bound; `excerpt`
   * is text taken from its rendering, and the `<Output>` region is what puts
   * that text in the entry's own output. The emoji is written as an escape so
   * the source in this file and the source the entry runs are the same bytes.
   */
  const SLICED_JSON = [
    '<Let as="record" value={{ message: "A\u{1F600}BCDEF" }} />',
    '<Slice offset={2} length={8} as="excerpt"><Json value={record} /></Slice>',
    "<Output>{excerpt}</Output>",
    "",
  ].join("\n");

  it("S8: a reply reads a sliced entry's output and its complete root data", function* () {
    const session = yield* opened("sliced", new InMemoryStream());
    yield* ran(session, SLICED_JSON);

    // The window the entry took, spelled here rather than derived: the JSON of
    // `{ message: "A😀BCDEF" }` is twenty-six code points, and points two
    // through nine of it are the two spaces and the first six of `"message"`.
    const NOTE = "Text excerpt: code points [2, 10) of 26 (zero-based, end exclusive).";
    const EXCERPT = `${NOTE}\n  "messa`;

    const asked = fresh();
    const answer = yield* replyReading(
      [
        '<REPL.Entry.Output entry={1} as="page" />',
        "<REPL.Bindings />",
        "<Output>",
        "<Json value={page} />",
        "</Output>",
        "",
      ].join("\n"),
      session,
      asked,
    );

    // What the entry put on the screen, read back through the control that
    // reads an entry's output: the labelled excerpt, not the whole JSON it was
    // taken from.
    const window = pageOf(asked, 0);
    expect(window).toMatchObject({ entry: 1, status: "completed" });
    expect(String(window["text"])).toContain(NOTE);
    expect(String(window["text"])).toContain('  "messa');
    expect(String(window["text"])).not.toContain('A\u{1F600}BCDEF"\n}');
    // The capture is the page object, so composing it into Output is what puts
    // it in front of the person.
    const text = rendered(answer);
    expect(text).toContain(NOTE);

    // The root data the entry handed back: the producer's value complete, and
    // the window exactly as it was captured, note included.
    const bindings = yield* sidekickRequests(reading(session), noSubmission).bindings();
    if (!bindings.ok) {
      throw bindings.error;
    }
    expect(bindings.value).toEqual({
      record: { message: "A\u{1F600}BCDEF" },
      excerpt: EXCERPT,
    });

    // Both reads succeeded, and the journal holds exactly the two explicit
    // reads the reply wrote — no feedback the slice produced on its own.
    expect(asked.settled.map((one) => one.ok)).toEqual([true, true]);
    expect(asked.began.map((one) => one.component)).toEqual(["REPL.Entry.Output", "REPL.Bindings"]);
    expect(asked.requests).toEqual([]);
  });

  it("1178: entry discovery is a complete compact index and subsequent reads see session edits", function* () {
    const directory = yield* useTempDirectory("xmd-index-");
    for (const part of ["first", "second"]) {
      yield* ensureDir(join(directory, part));
    }
    yield* writeTextFile(
      join(directory, "first/Shared.md"),
      "---\ndescription: First include wins.\n---\nFirst body.\n",
    );
    yield* writeTextFile(
      join(directory, "second/Shared.md"),
      "---\ndescription: Second include loses.\n---\nSecond body.\n",
    );
    yield* writeTextFile(join(directory, "first/Undescribed.md"), "No metadata body.\n");
    yield* writeTextFile(
      join(directory, "first/Opaque.ts"),
      'throw new Error("must not import");\n',
    );
    yield* writeTextFile(
      join(directory, "first/Explained.md"),
      `---\ndescription: ${JSON.stringify("Read <something> & [links] | safely " + "long purpose ".repeat(40))}\n---\nComplete authored usage.\n`,
    );
    yield* API.Env.around({
      *cwd() {
        return directory;
      },
    });
    yield* useHostFiles();
    const plugins = yield* installPlugins([BUNDLED_PLUGIN, structuralReferencePlugin], {
      command: "repl",
      args: [],
    });
    const profile = yield* (yield* assembleReplProfile(
      { provider: "acpx", defaultAgent: AGENT, adapters: ADAPTERS, permissionMode: "deny-all" },
      plugins,
      { includes: ["first", "second"] },
    )).finalize();
    let catalog: SyntaxSymbols | undefined;
    yield* Syntax.around({
      *symbols(_args, next) {
        catalog = yield* next();
        return catalog;
      },
    });
    const session = yield* opened("index", new InMemoryStream());
    const requests = sidekickRequests(
      {
        ...rootReads(session, profile),
        *fill() {
          throw new Error("read filled a draft");
        },
      },
      noSubmission,
    );
    const index = yield* requests.entrySyntax();
    if (!index.ok || !catalog) {
      throw new Error("index must succeed with structured symbols");
    }
    const text = index.value;
    const listed = [...text.matchAll(/^- `<([^>]+)>` — (.+)$/gm)];
    expect(listed.map((line) => line[1])).toEqual(
      catalog.categories.flatMap((category) => category.entries.map((entry) => entry.name)),
    );
    expect(listed.every((line) => line[2] && line[2].length <= 350)).toBe(true);
    expect(text).toContain("## Built-in structural syntax");
    expect(text).toContain("## Built-in components");
    expect(text).toContain("## User-provided components");
    expect(text).toContain('<REPL.Syntax names={["If", "File"]} />');
    expect(text).toContain("- `<Shared>` — First include wins.");
    expect(text).not.toContain("Second include loses");
    expect(text).toContain("- `<Undescribed>` — Read the named reference");
    expect(text).toContain("- `<Opaque>` — Repository TypeScript module");
    expect(text).toContain("&lt;something&gt; &amp; \\[links\\] \\|");
    expect(text).toContain("- `<BannerLine>` — One line of a banner.");
    for (const marker of [
      "#### Props",
      "```json",
      "**Returns:**",
      "**Syntax:**",
      "**Origin:**",
      "- `<Testing>`",
    ]) {
      expect(text).not.toContain(marker);
    }
    const detail = yield* requests.entrySyntax(["BannerLine", "If", "File"]);
    if (!detail.ok) {
      throw detail.error;
    }
    expect(detail.value).toContain("written directly inside `<Banner>`, and nowhere else");
    expect(detail.value).toContain("**Available in this evaluation:** yes");
    expect(detail.value).toContain("#### Props");
    expect(detail.value).toContain("**Returns:**");
    const old = yield* requests.entrySyntax(["Shared"]);
    if (!old.ok) {
      throw old.error;
    }
    yield* writeTextFile(
      join(directory, "first/Shared.md"),
      "---\ndescription: Updated purpose.\n---\nUpdated body.\n",
    );
    const updated = yield* requests.entrySyntax();
    const updatedDetail = yield* requests.entrySyntax(["Shared"]);
    if (!updated.ok || !updatedDetail.ok) {
      throw new Error("fresh reads must succeed");
    }
    expect(updated.value).toContain("Updated purpose.");
    expect(updatedDetail.value).toContain("Updated purpose.");
    expect(text).not.toContain("Updated");
    expect(old.value).toContain("First include wins.");
    let refused = false;
    try {
      yield* entryVocabulary(profile.includes).documentation(["Banner"]);
    } catch (error) {
      refused = error instanceof Error && error.message.includes("Banner");
    }
    expect(refused).toBe(true);
  });

  it("R3: the vocabulary a reply is told about is the entry's, not its own", function* () {
    const session = yield* opened("vocabulary", new InMemoryStream());
    const requested = sidekickRequests(reading(session), noSubmission);

    const symbols = yield* requested.entrySyntax();
    if (!symbols.ok) {
      throw symbols.error;
    }
    // `<Each>` and `<File>` are both ordinary in an entry and in no response
    // ceiling — which is why the two vocabularies are described separately, and
    // why this read exists at all.
    expect(symbols.value).toContain("Each");
    expect(symbols.value).toContain("File");
    const asked = fresh();
    const admits = responseSurface(ceilingFor(asked)).map((entry) => entry.name);
    expect(admits).not.toContain("Each");
    expect(admits).not.toContain("File");
    // `<Elicit>` is the one name both hold, and holding it twice is not one
    // permission: a reply writes the canonical question under the response
    // ceiling, and an entry writes the same component under its own.
    expect(symbols.value).toContain("Elicit");
    expect(admits).toContain("Elicit");

    // The named lookup is Syntax semantics over the same catalog, so a reply
    // that has learned one spelling has learned both. A component's long-form
    // documentation is what comes back, for a component this profile has.
    const documented = yield* requested.entrySyntax(["Elicit"]);
    if (!documented.ok) {
      throw documented.error;
    }
    expect(documented.value).toContain("`<Elicit>`");
    expect(documented.value).toContain("Ask a person a structured question");

    // A name this profile has no words for refuses the operation and renders
    // the reason where the reply asked for it.
    const unknown = yield* requested.entrySyntax(["NotAComponent"]);
    expect(unknown.ok).toBe(false);
    expect(unknown.ok ? "" : unknown.error.message).toContain("NotAComponent");
  });

  it("R3: the environment states what this host knows and what it does not", function* () {
    // A host that states a fact it cannot determine, which is the case the read
    // exists to report honestly: the label is present and the value is not, and
    // nothing fills it in.
    yield* ReplHost.around(
      {
        // deno-lint-ignore require-yield
        *environment(): Operation<readonly ReplHostFact[]> {
          return Object.freeze([
            Object.freeze({ label: "runtime", value: "deno 9.9.9 from source" }),
            Object.freeze({ label: "release target", value: undefined }),
          ]);
        },
      },
      { at: "min" },
    );
    const session = yield* opened("environment", new InMemoryStream());
    const answer = yield* sidekickRequests(reading(session), noSubmission).environment();
    if (!answer.ok) {
      throw answer.error;
    }

    // Contextual, at the ask: the working directory and the platform are read
    // through the host APIs rather than carried from startup.
    const machine = yield* platform();
    expect(answer.value).toContain(`- working directory: ${yield* cwd()}`);
    expect(answer.value).toContain(`- platform: ${machine.os} ${machine.arch}`);
    // Stated by the host, in the order it stated them.
    expect(answer.value).toContain("- runtime: deno 9.9.9 from source");
    expect(answer.value).toContain("- release target: not known to this host");
    // And this command's own, last. An empty Plugin selection is reported as
    // what it is: a command that installed none has said something about what
    // an entry may write, and an omitted line would be indistinguishable from a
    // host that could not tell.
    expect(answer.value).toContain(`- component includes: ${PROFILE.includes.join(", ")}`);
    expect(answer.value).toContain("- active plugins: none");
    expect(answer.value).toContain("- agent permission requests: deny-all");
    // The rule is in the snapshot, because the snapshot is what comes back as
    // feedback whether or not the chapter was read.
    expect(answer.value).toContain("stop rather than assume a value for it");
  });

  it("1440: host invocation retains argv and cwd apart from the response project", function* () {
    const command = ["/runtime with spaces/node", "--import", "./loader's file.js", "/host/xmd.js"];
    const directory = "/launcher context";
    yield* ReplHost.around({
      *environment() {
        return replHostFacts({
          runtime: "node source",
          version: "0.14.1",
          platform: "darwin",
          architecture: "arm64",
          launch: { command, directory },
        });
      },
    });
    const session = yield* opened("launch-facts", new InMemoryStream());
    const answer = yield* sidekickRequests(reading(session), noSubmission).environment();
    if (!answer.ok) {
      throw answer.error;
    }
    expect(answer.value).toContain(`- working directory: ${yield* cwd()}`);
    expect(answer.value).toContain(`- required launch working directory: ${directory}`);
    expect(answer.value).toContain(`- launch arguments (JSON): ${JSON.stringify(command)}`);
    expect(answer.value).toContain(
      "cd '/launcher context' && '/runtime with spaces/node' --import './loader'\\''s file.js' /host/xmd.js",
    );
    expect(answer.value).toContain("- source revision: not known to this host");
  });

  it("1075: environment distinguishes fresh response, session-start and import policies without work", function* () {
    yield* ReplHost.around(
      {
        *environment() {
          return [{ label: "runtime", value: "controlled" }];
        },
      },
      { at: "min" },
    );
    let sessionAllows = true;
    yield* Permissions.around(
      {
        files: ([operation], next) => (operation === "absolute" ? sessionAllows : next(operation)),
      },
      { at: "min" },
    );
    const session = yield* opened("policies", new InMemoryStream());
    const requested = sidekickRequests(reading(session), noSubmission);
    const text = function* () {
      const answer = yield* requested.environment();
      if (!answer.ok) {
        throw answer.error;
      }
      return answer.value;
    };
    const entryLabel = "submitted-entry start policy (session scope; entry content may narrow it)";
    const before = yield* session.filePolicy();
    expect(before).toEqual(Ok({ read: true, write: true, absolute: true }));
    let effects = 0;
    yield* API.Fs.around({
      *stat([path], next) {
        effects++;
        return yield* next(path);
      },
      *readTextFile([path], next) {
        effects++;
        return yield* next(path);
      },
      *ensureDir([path], next) {
        effects++;
        return yield* next(path);
      },
    });
    yield* scoped(function* () {
      yield* Permissions.around({
        files: ([operation], next) => (operation === "absolute" ? false : next(operation)),
      });
      const denied = yield* text();
      expect(denied).toContain(
        "current response policy: read=allowed, write=allowed, absolute=denied",
      );
      expect(denied).toContain(entryLabel + ": read=allowed, write=allowed, absolute=allowed");
      expect(denied).toContain("approved import: eligible");
      expect(effects).toBe(0);
      const asked = fresh();
      const evaluated = yield* replyThrough("<REPL.Environment />", reading(session), asked);
      expect(evaluated.ok).toBe(true);
      expect(asked.settled[0]?.observed).toContain("current response policy");
      effects = 0;
      yield* scoped(function* () {
        yield* Permissions.around({
          files: ([operation], next) => (operation === "read" ? false : next(operation)),
        });
        expect(yield* text()).toContain("approved import: not eligible");
      });
      expect(yield* text()).toContain("approved import: eligible");
    });
    expect(yield* text()).toContain(
      "current response policy: read=allowed, write=allowed, absolute=allowed",
    );
    sessionAllows = false;
    const changed = yield* text();
    expect(changed).toContain(entryLabel + ": read=allowed, write=allowed, absolute=denied");
    expect(changed).toContain(
      "current response policy: read=allowed, write=allowed, absolute=denied",
    );
    expect(effects).toBe(0);
    expect(session.model.entries).toHaveLength(0);
    expect(session.elicitation.pending).toBeUndefined();
  });

  it("R3: the Plugins this command installed are reported, by name and in order", function* () {
    // The production path: a real Plugin installation, and the real profile
    // assembler reading the admitted assembly. Nothing restates the selection.
    const plugins = yield* installPlugins([{ name: "ReadingPlugin" }], {
      command: "repl",
      args: [],
    });
    const profile = yield* (yield* assembleReplProfile(
      { provider: "acpx", defaultAgent: AGENT, adapters: ADAPTERS, permissionMode: "deny-all" },
      plugins,
    )).finalize();
    // Names only. What the Plugin contributes travels on `installations` and
    // `declarations`, and neither is reachable through the read surface.
    expect(profile.plugins).toEqual(["ReadingPlugin"]);

    yield* ReplHost.around(
      {
        // deno-lint-ignore require-yield
        *environment(): Operation<readonly ReplHostFact[]> {
          return Object.freeze([Object.freeze({ label: "runtime", value: "a controlled host" })]);
        },
      },
      { at: "min" },
    );
    const session = yield* opened("plugins", new InMemoryStream());
    const answer = yield* sidekickRequests(
      {
        ...rootReads(session, profile),
        // deno-lint-ignore require-yield
        *fill(): Operation<Result<void>> {
          throw new Error("a read filled the shared draft");
        },
      },
      noSubmission,
    ).environment();
    if (!answer.ok) {
      throw answer.error;
    }
    expect(answer.value).toContain("- active plugins: ReadingPlugin");
    // The control the selection sits beside, so a row that passed by reporting
    // something else entirely would still be caught.
    expect(answer.value).toContain(`- component includes: ${profile.includes.join(", ")}`);
    expect(answer.value).toContain("- agent permission requests: deny-all");
    expect(answer.value).toContain("- runtime: a controlled host");
  });

  it("R3: a host that cannot describe itself refuses the read", function* () {
    const session = yield* opened("undescribed", new InMemoryStream());
    // No host description installed. The snapshot is refused rather than
    // returned with a hole in it: a reply is told it may rely on what this read
    // reports, so a partial snapshot would be the one unsafe answer.
    const answer = yield* sidekickRequests(reading(session), noSubmission).environment();
    expect(answer.ok).toBe(false);
    expect(answer.ok ? "" : answer.error.message).toContain("none of them are reported");
  });

  it("R3: a fill replaces the draft, takes nothing over, and starts nothing", function* () {
    const session = yield* opened("filling", new InMemoryStream());

    // The root's own end of the one write a read class does not hold: the
    // decision from the gate, the transition from the reduction.
    let state = initialState("filling");
    const applied: string[] = [];
    const requested = sidekickRequests(
      {
        ...rootReads(session, PROFILE),
        // deno-lint-ignore require-yield
        *fill(source: string): Operation<Result<void>> {
          const allowed = fillable(state);
          if (!allowed.ok) {
            return allowed;
          }
          state = filled(state, source);
          applied.push(source);
          return Ok(undefined);
        },
      },
      noSubmission,
    );

    const filling = yield* requested.fillDraft("One: {token}\n");
    expect(filling.ok).toBe(true);
    expect(state.draft).toBe("One: {token}\n");
    // A Sidekick fill raises the revision — so a submission prepared against
    // the old one is caught — and takes nothing over, because the person has
    // not typed anything.
    expect(state.revisions.draft).toBeGreaterThan(initialRevisions().draft);
    expect(state.takenOver).toBe(false);
    // And it started nothing. The history is where it was: one write that
    // admitted an entry would have been an entry nobody asked for.
    expect(session.model.entries).toHaveLength(0);
    expect(session.live).toBe(false);
    expect(applied).toEqual(["One: {token}\n"]);

    // Taken over, and the same request refuses rather than overwriting what
    // somebody is in the middle of typing.
    state = Object.freeze({ ...state, takenOver: true });
    const refused = yield* requested.fillDraft("something else\n");
    expect(refused.ok).toBe(false);
    expect(refused.ok ? "" : refused.error.message).toContain("taken the shared draft over");
    expect(state.draft).toBe("One: {token}\n");
    expect(applied).toHaveLength(1);
  });
});

/**
 * Tier R3 — IN6: what a capture seals, and what cannot reach across it.
 *
 * The integration moved control construction from per-response definitions to
 * definitions installed and sealed once per conversation. Two things follow that
 * nothing else in this suite observes, and they are the rows below.
 *
 * **A capture answers the handle it was installed with.** Each ceiling's
 * controls close over the request handle given to the installation that sealed
 * them, so what a control reads is a property of *where the definition was
 * sealed* rather than of what was passed with a call.
 *
 * These rows reach that through the canonical host capture directly: each one
 * opens a HostExecution, evaluates a root and closes it before the next begins,
 * and none of them constructs a Sidekick owner or a conversation. So they say
 * nothing about two *live* owners — a Sidekick assembly that handed a second
 * conversation the first one's captured controls would satisfy every row here.
 * That observation needs two whole owners open at once, and it lives in
 * `repl-sidekick-journey.test.ts` under "two live owners".
 *
 * **What is sealed is sealed.** A definition answer or a wider selection
 * composed after setup reaches a response not at all: canonical capture
 * resolved each selected name before the conversation's root import and an
 * admitted control runs that snapshot. An interception may well refuse under
 * Core's own contract — what it must never do is run.
 */
describe("Tier R3 — what a capture seals, and what cannot reach across it", () => {
  beforeEach(journalBeforeEach(OWNER));

  beforeAll(() => useTempFileCompiler());

  it("R3m: each capture answers the handle its own installation sealed", function* () {
    const one = fresh();
    const other = fresh();

    // Two executions, one after the other, each capturing its own ceiling over
    // its own stub. The same source in both, so what tells the two apart is the
    // handle each control closed over and nothing about the reply. The second
    // execution begins after the first has completed and closed, which is why
    // this is a claim about installation and not about two conversations being
    // alive together.
    const first = yield* reply("<Output>\n<REPL.Bindings />\n</Output>\n", one);
    const second = yield* reply("<Output>\n<REPL.Bindings />\n</Output>\n", other);

    expect(rendered(first)).toContain("Ada");
    expect(rendered(second)).toContain("Ada");
    // Each stub was asked once, by the reply whose capture named it. A control
    // that had closed over a shared handle would show both reads against one.
    expect(one.requests).toEqual(["bindings"]);
    expect(other.requests).toEqual(["bindings"]);
    expect(one.began).toHaveLength(1);
    expect(other.began).toHaveLength(1);
  });

  it("R3n: a definition answered after setup reaches no response, and runs nothing", function* () {
    const asked = fresh();
    const reached: string[] = [];
    const invoked: string[] = [];

    // The interception is installed inside `Execution.document`, which is the
    // scope the evaluation runner is attached in, and it answers `REPL.Bindings`
    // with a definition of its own. The capture already sealed that name.
    const answer = yield* replyWith("<Output>\n<REPL.Bindings />\n</Output>\n", asked, [
      intercepting("REPL.Bindings", reached, invoked),
    ]);

    // The interception is genuinely in the document's own chain — it was asked
    // for the root and for the holding element — and it was never asked for the
    // control's name at all. A generated admission resolves an admitted name
    // from the definition the capture sealed and does not consult the
    // document's chain for it, so there is no point at which a later answer
    // could substitute.
    expect(reached).toContain("SidekickHost");
    expect(reached).not.toContain("REPL.Bindings");
    expect(invoked).toEqual([]);

    // And the response ran, from the sealed snapshot, against this owner's own
    // handle: the row is about what the interception could not do rather than
    // about the reply failing.
    expect(rendered(answer)).toContain("Ada");
    expect(asked.requests).toEqual(["bindings"]);
  });

  it("R3o: a selection composed after setup widens nothing", function* () {
    const asked = fresh();
    const reached: string[] = [];
    const invoked: string[] = [];

    // The same installation also composes a *later* selection naming `File` —
    // an ordinary component an entry may be given and this ceiling omits. A
    // reply writing it is refused by the sealed table, and the refusal arrives
    // before any control runs.
    const answer = yield* replyWith('<Output>\n<File path="notes.md" />\n</Output>\n', asked, [
      intercepting("File", reached, invoked),
    ]);

    expect(answer.ok).toBe(false);
    expect(answer.ok === false && answer.error.message).toContain("did not admit");
    expect(invoked).toEqual([]);
    expect(asked.requests).toEqual([]);
    expect(asked.began).toEqual([]);
  });

  it("R3p: control — with nothing intercepting, the same reply answers its own handle", function* () {
    const asked = fresh();

    // The control for R3n and R3o: the same source, the same ceiling, no
    // interception — so a row above refusing or performing nothing is about the
    // interception rather than about the arrangement.
    const answer = yield* replyWith("<Output>\n<REPL.Bindings />\n</Output>\n", asked, []);

    expect(rendered(answer)).toContain("Ada");
    expect(asked.requests).toEqual(["bindings"]);
  });
});

/**
 * Tier R3 — four bounded reads of one entry's saved evidence (#932).
 *
 * The history is the one `fixtures/repl/issue-932/` holds: a real run of this
 * REPL, its entry executions and the canonical Prompt path, with a scripted
 * agent. Its first entry failed with nothing printed after nine saved turns,
 * the ninth of which streamed a complete ballot and ended failed. That is the
 * situation these reads exist for, and nothing here hand-writes it.
 *
 * Every row reads it through the production path: `readRecords` and
 * `projectRepl` for the file, `sidekickRequests` for the request, and the
 * ceiling `profile.ts` builds for the element. The negative controls below
 * doctor a copy of those real records rather than inventing a history.
 */
describe("Tier R3 — four bounded reads of one entry's saved evidence", () => {
  beforeEach(journalBeforeEach(OWNER));

  beforeAll(() => useTempFileCompiler());

  /** The run-produced history these rows read, and never write. */
  const SAVED = new URL("./fixtures/repl/issue-932/entries.jsonl", import.meta.url);

  /** The profile a read describes this command with. */
  const READING_PROFILE = {
    includes: ["components", "."],
    permissionMode: "deny-all",
    plugins: NO_PLUGINS.plugins.map((plugin) => plugin.name),
    vocabulary: entryVocabulary(["components", "."]),
  } as const;

  /** The saved events, read with the reader the command reads them with. */
  function* savedEvents(): Operation<DurableEvent[]> {
    return yield* readRecords(fileURLToPath(SAVED));
  }

  /** The projection of one history, or a failure naming why there is none. */
  function projectedOf(events: readonly DurableEvent[]): ReplModel {
    const model = projectRepl(events);
    if (!model.ok) {
      throw model.error;
    }
    return model.value;
  }

  /**
   * A root that can only read, over one projection and one printing fact.
   *
   * Every hook that would reach an execution throws: a saved-evidence read
   * that opened an entry, asked the running one for its root, filled the draft
   * or admitted anything would fail the row where it did it rather than
   * somewhere downstream.
   */
  function cold(model: ReplModel, printing?: ReplPrinting): RootReading {
    return {
      acknowledged: () => Ok(model),
      inspectJournal: (request) => readEntryJournal(request, { entries: model.entries, printing }),
      printing: () => printing,
      // deno-lint-ignore require-yield
      *bindings(): Operation<Result<Readonly<Record<string, Json>>>> {
        throw new Error("a saved-evidence read asked a running entry for its root");
      },
      *filePolicy() {
        throw new Error("a cold evidence read requested live policy");
      },
      vocabulary: READING_PROFILE.vocabulary,
      session: Object.freeze([]),
      // deno-lint-ignore require-yield
      *fill(): Operation<Result<void>> {
        throw new Error("a saved-evidence read filled the shared draft");
      },
    };
  }

  /** The reads, over one projection. */
  function readsOver(model: ReplModel, printing?: ReplPrinting) {
    return sidekickRequests(cold(model, printing), noSubmission);
  }

  /** The value one read answered with, or a failure naming its refusal. */
  function answered<T>(read: Result<T>): T {
    if (!read.ok) {
      throw read.error;
    }
    return read.value;
  }

  /** The reason one read refused, or a failure saying it did not. */
  function refused<T>(read: Result<T>): string {
    if (read.ok) {
      throw new Error(`this read answered where it had to refuse: ${JSON.stringify(read.value)}`);
    }
    return read.error.message;
  }

  /** What one control recorded as its observation, by the order it settled. */
  function observed(asked: Asked, order: number): Json {
    const held = asked.settled.find((one) => one.order === order)?.observed;
    if (held === undefined) {
      throw new Error(`no control settled with an observation at ${order}`);
    }
    return held;
  }

  it("1039 A2: real failed turns remain distinct after cold reopen without resending", function* () {
    const directory = join(tmpdir(), `xmd-diagnostic-${randomUUID()}`);
    yield* ensure(() => rm(directory, { recursive: true, force: true }));
    yield* ensureDir(directory);
    const details = "/work/project: adapter unavailable\n" + "🦊".repeat(270000);
    const adapter = join(directory, "diagnostic agent.cjs");
    const calls = join(directory, "prompt-count.txt");
    yield* writeTextFile(
      adapter,
      `
const fs = require("node:fs");
const send = message => process.stdout.write(JSON.stringify(message) + "\\n");
let buffer = "";
process.stdin.on("data", chunk => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
    if (line.trim()) respond(JSON.parse(line));
  }
});
function respond(request) {
  if (request.id === undefined) return;
  const reply = result => send({jsonrpc: "2.0", id: request.id, result});
  if (request.method === "initialize") reply({protocolVersion: 1, agentCapabilities: {loadSession: true, promptCapabilities: {}}, authMethods: []});
  else if (request.method === "session/new" || request.method === "session/load") reply({sessionId: "diagnostic-session"});
  else if (request.method === "session/prompt") {
    const text = request.params.prompt.map(block => block.text ?? "").join("");
    fs.appendFile(process.argv[2], "prompt\\n", error => {
      if (error) throw error;
      send({jsonrpc: "2.0", method: "session/update", params: {sessionId: "diagnostic-session", update: {sessionUpdate: "agent_message_chunk", content: {type: "text", text: "partial:" + text}}}});
      send({jsonrpc: "2.0", id: request.id, error: {code: text === "first" ? -32041 : -32042, message: "Internal error", data: {details: text === "first" ? ${JSON.stringify(details)} : "", authorization: "<redacted>", prompt: "excluded prompt", env: {TOKEN: "excluded environment"}}}});
    });
  } else send({jsonrpc: "2.0", id: request.id, error: {code: -32601, message: "unsupported"}});
}
`,
    );
    yield* ReplHost.around(
      {
        *createExclusive([file]) {
          const handle = yield* until(open(file, "wx"));
          yield* until(handle.close());
        },
        *appendRecord([file, record]) {
          yield* until(appendFile(file, record));
        },
      },
      { at: "min" },
    );
    yield* scoped(function* () {
      const execution = yield* createExecutionFile(directory, "diagnostics");
      yield* useNormalizedOutput();
      yield* installAgentComponents({
        defaultAgent: "scribe",
        rootProvider: {
          options: { defaultAgent: "scribe", permissionMode: "deny-all" },
          factory: createAcpxProvider({
            sessionStore: createAcpxSessionStore(join(directory, "provider")),
            agentRegistry: { resolve: () => ["node", adapter, calls], list: () => ["scribe"] },
            advertiseNativeLaunch: [],
            advertiseClientNativeAttachment: [],
            *agentCwd() {
              return directory;
            },
            sessions: {
              *requestSession() {
                return { sessionKey: "owning-conversation", cwd: directory, state: "new" };
              },
              *recordSessionIdentity() {},
            },
          }),
        },
      });
      const opened = yield* openReplSession({
        execution,
        installations: [{ components: agentIdentityComponents() }],
      });
      if (!opened.ok) {
        throw opened.error;
      }
      const submitted = yield* opened.value.submit(
        Array.from(
          { length: 24 },
          (_, index) => `<Json value={${index}} as="before${index}" />`,
        ).join("\n") +
          '\n<Session name="review"><Prompt text="first" /><Prompt text="second" /></Session>',
      );
      if (!submitted.ok) {
        throw submitted.error;
      }
      expect((yield* opened.value.join()).ok).toBe(false);
    });
    expect(yield* readTextFile(calls)).toBe("prompt\nprompt\n");
    const file = executionPath(directory, "diagnostics");
    const before = yield* readTextFile(file);
    yield* scoped(function* () {
      yield* Agent.around({
        *prompt() {
          throw new Error("cold read started a provider turn");
        },
        *session() {
          throw new Error("cold read opened a provider");
        },
      });
      const reopened = yield* openExecutionFile(directory, "diagnostics");
      const model = projectedOf(yield* readRecords(file));
      expect(yield* reopened.stream.readAll()).toEqual(yield* readRecords(file));
      expect(model.entries).toHaveLength(1);
      const requests = readsOver(model);
      const first = answered(
        yield* requests.inspectPrompt({ entry: 1, prompt: 1, field: "error" }),
      );
      const second = answered(
        yield* requests.inspectPrompt({ entry: 1, prompt: 2, field: "error" }),
      );
      expect(first.text).toBe("Internal error");
      expect(second.text).toBe(first.text);
      const discovered = answered(
        yield* requests.inspectJournal({
          entry: 1,
          yq: '[.records[] | select(.prompt != null and .status == "failed") | {"prompt": .prompt, "marker": .marker, "status": .status}]',
        }),
      );
      const locators = z
        .array(z.object({ prompt: z.number(), marker: z.string(), status: z.string() }))
        .parse(discovered.value);
      expect(locators).toHaveLength(2);
      for (const locator of locators) {
        const turn = model.entries[0].turns.find((one) => one.marker === locator.marker);
        expect(turn?.sequence).toBe(locator.prompt - 1);
        expect(turn?.status).toBe(locator.status);
      }
      const entry = model.entries[0];
      expect(entry.records.findIndex((one) => one.marker === locators[0].marker)).toBeGreaterThan(
        20,
      );
      const defaultPage = answered(
        yield* requests.inspectJournal({ entry: 1, yq: "[.records[] | del(.promptError)]" }),
      );
      expect(z.array(z.json()).parse(defaultPage.value)).toHaveLength(20);
      const firstError = `.records[] | select(.prompt == ${locators[0].prompt}) | .promptError`;
      const secondError = `.records[] | select(.prompt == ${locators[1].prompt}) | .promptError`;
      for (const yq of [firstError, `[${firstError}]`]) {
        expect(refused(yield* requests.inspectJournal({ entry: 1, yq }))).toContain(
          "narrower yq selection",
        );
      }
      const asked = fresh();
      const response = yield* replyThrough(
        `<REPL.Entry.Journal entry={1} yq={${JSON.stringify(firstError + " | del(.diagnostic.acp.details)")}} as="failure" /><Output><Json value={failure} /></Output>\n<REPL.Entry.Journal entry={1} yq={${JSON.stringify(secondError)}} />`,
        cold(model),
        asked,
      );
      expect(rendered(response)).toContain('"diagnostic"');
      const one = observed(asked, 0);
      const two = observed(asked, 1);
      expect(one).toMatchObject({
        value: {
          message: "Internal error",
          diagnostic: {
            provider: "acp",
            operation: "session/prompt",
            stage: "runtime-turn",
            code: "RUNTIME",
            origin: "runtime",
            acp: { code: -32041, message: "Internal error" },
          },
        },
        next: null,
        prev: null,
        last: null,
      });
      expect(two).toMatchObject({
        value: { message: "Internal error", diagnostic: { acp: { code: -32042, details: "" } } },
      });
      const selected = answered(
        yield* requests.inspectJournal({ entry: 1, yq: secondError }),
      ).value;
      const savedEvents = yield* readRecords(file);
      const raw = savedEvents.find(
        (event) =>
          event.type === "yield" &&
          event.description.type === "agent_prompt" &&
          event.result.status === "ok" &&
          isJsonObject(event.result.value) &&
          event.result.value.sequence === locators[1].prompt - 1,
      );
      if (raw?.type !== "yield" || raw.result.status !== "ok" || !isJsonObject(raw.result.value)) {
        throw new Error("saved Prompt result missing");
      }
      expect(selected).toEqual(raw.result.value.error);
      for (const locator of locators) {
        const turn = entry.turns.find((one) => one.marker === locator.marker);
        const event = savedEvents.find(
          (one) =>
            one.type === "yield" &&
            one.description.type === "agent_prompt" &&
            one.result.status === "ok" &&
            isJsonObject(one.result.value) &&
            one.result.value.sequence === locator.prompt - 1,
        );
        if (
          turn === undefined ||
          event?.type !== "yield" ||
          event.result.status !== "ok" ||
          !isJsonObject(event.result.value)
        ) {
          throw new Error("saved turn correlation missing");
        }
        const error = Reflect.get(turn, "error");
        const source = event.result.value.error;
        if (
          !isJsonObject(error) ||
          !isJsonObject(source) ||
          !isJsonObject(error.diagnostic) ||
          !isJsonObject(source.diagnostic)
        ) {
          throw new Error("selected error missing");
        }
        expect(typeof error.diagnostic.requestId).toBe("string");
        expect(error.diagnostic.requestId).toBe(source.diagnostic.requestId);
        expect(Object.isFrozen(error)).toBe(true);
        expect(Object.isFrozen(error.diagnostic)).toBe(true);
        expect(Object.isFrozen(error.diagnostic.acp)).toBe(true);
        expect(error).not.toBe(source);
        expect(error.diagnostic).not.toBe(source.diagnostic);
        expect(error.diagnostic.acp).not.toBe(source.diagnostic.acp);
        expect(turn).not.toHaveProperty("diagnostic");
      }
      const original = firstError + ".diagnostic.acp.details";
      let yq: string | null = original;
      let complete = "";
      let pages = 0;
      let previous: EntryJournalPage | undefined;
      while (yq !== null) {
        const page: EntryJournalPage = answered(yield* requests.inspectJournal({ entry: 1, yq }));
        complete += z.string().parse(page.value);
        pages += 1;
        if (page.prev !== null) {
          expect(answered(yield* requests.inspectJournal({ entry: 1, yq: page.prev }))).toEqual(
            previous,
          );
        }
        if (page.last !== null && pages === 1) {
          const last = answered(yield* requests.inspectJournal({ entry: 1, yq: page.last }));
          expect(last.next).toBe(null);
          expect(last.last).toBe(null);
          expect(last.prev).not.toBe(null);
          expect(z.string().parse(last.value)).toBe(
            Array.from(details)
              .slice(-(((Array.from(details).length - 1) % 4096) + 1))
              .join(""),
          );
        }
        previous = page;
        yq = page.next;
      }
      expect(pages).toBeGreaterThan(2);
      expect(complete).toBe(details);
      const continuation = fresh();
      yield* replyThrough(
        '<REPL.Entry.Prompt entry={1} prompt={1} field="error" limit={3} />\n<REPL.Entry.Prompt entry={1} prompt={1} field="error" offset={3} limit={3} />',
        cold(model),
        continuation,
      );
      expect(observed(continuation, 0)).toMatchObject({
        text: "Int",
        next: { entry: 1, prompt: 1, field: "error", offset: 3, limit: 3 },
      });
      expect(observed(continuation, 1)).toMatchObject({ text: "ern" });
      expect(observed(continuation, 0)).not.toHaveProperty("diagnostic");
      expect(observed(continuation, 1)).not.toHaveProperty("diagnostic");
      expect(model.entries).toHaveLength(1);
      expect(JSON.stringify([one, two])).not.toContain("<redacted>");
      expect(JSON.stringify([one, two])).not.toContain("excluded prompt");
      expect(JSON.stringify([one, two])).not.toContain("excluded environment");
    });
    expect(yield* readTextFile(file)).toBe(before);
    expect(yield* readTextFile(calls)).toBe("prompt\nprompt\n");
    expect(projectedOf(yield* readRecords(file)).entries).toHaveLength(1);
  });

  it("1141: a structured adapter reason reaches the failed entry and its saved Prompts, never the reply", function* () {
    const current = yield* world();
    yield* ReplHost.around(
      {
        *createExclusive([file]) {
          const handle = yield* until(open(file, "wx"));
          yield* until(handle.close());
        },
        *appendRecord([file, record]) {
          yield* until(appendFile(file, record));
        },
      },
      { at: "min" },
    );
    const prompts = [
      "streamed-reason",
      "blank-reason",
      "malformed-reason",
      "sensitive-reason",
      "structured-reason",
    ];
    // A safe reason replaces the generic protocol message in what a person
    // reads; the Journal below keeps the raw facts.
    const readable = READABLE_REASON;
    yield* scoped(function* () {
      const execution = yield* createExecutionFile(current.dir, "readable");
      yield* useNormalizedOutput();
      yield* installAgentComponents({
        defaultAgent: "scribe",
        rootProvider: {
          options: { defaultAgent: "scribe", permissionMode: "deny-all" },
          factory: createAcpxProvider({
            sessionStore: current.store,
            agentRegistry: current.registry,
            advertiseNativeLaunch: [],
            advertiseClientNativeAttachment: [],
            *agentCwd() {
              return current.dir;
            },
            sessions: {
              *requestSession() {
                return { sessionKey: "readable-conversation", cwd: current.dir, state: "new" };
              },
              *recordSessionIdentity() {},
            },
          }),
        },
      });
      const opened = yield* openReplSession({
        execution,
        installations: [{ components: agentIdentityComponents() }],
      });
      if (!opened.ok) {
        throw opened.error;
      }
      const submitted = yield* opened.value.submit(
        '<Session name="review">' +
          prompts
            .map(
              (text) =>
                `<Prompt text="${text}"${text === "structured-reason" ? " throwOnError" : ""} />`,
            )
            .join("") +
          "</Session>",
      );
      if (!submitted.ok) {
        throw submitted.error;
      }
      const joined = yield* opened.value.join();
      // The entry's own failure, which a Submit receipt and designated
      // feedback report, leads with the reason and keeps the generic message.
      expect(joined.ok ? undefined : joined.error.message).toBe(readable);
    });
    const file = executionPath(current.dir, "readable");
    const text = yield* readTextFile(file);
    for (const unselected of [SYNTHETIC_CREDENTIAL, "codexErrorInfo", "usageLimitExceeded"]) {
      expect(text).not.toContain(unselected);
    }
    yield* scoped(function* () {
      yield* Agent.around({
        *prompt() {
          throw new Error("cold read started a provider turn");
        },
        *session() {
          throw new Error("cold read opened a provider");
        },
      });
      const model = projectedOf(yield* readRecords(file));
      expect(model.entries).toHaveLength(1);
      const entry = model.entries[0];
      expect(entryOutput(entry)).toEqual({ state: "failed", message: readable });
      const requests = readsOver(model);
      const failures: (string | null)[] = [];
      for (const [index] of prompts.entries()) {
        failures.push(
          answered(yield* requests.inspectPrompt({ entry: 1, prompt: index + 1, field: "error" }))
            .text,
        );
      }
      expect(failures).toEqual([
        "Internal error",
        "Internal error",
        "Internal error",
        "Internal error",
        readable,
      ]);
      expect(
        answered(yield* requests.inspectPrompt({ entry: 1, prompt: 1, field: "reply" })).text,
      ).toBe("answer:streamed-reason" + READABLE_REASON);
      const saved = z.array(z.json()).parse(
        answered(
          yield* requests.inspectJournal({
            entry: 1,
            yq: '[.records[] | select(.prompt != null and .status == "failed") | .promptError | del(.diagnostic.requestId)]',
          }),
        ).value,
      );
      const base = {
        provider: "acp",
        operation: "session/prompt",
        stage: "runtime-turn",
        code: "RUNTIME",
        origin: "runtime",
      };
      const protocol = { code: -32603, message: "Internal error" };
      expect(saved).toEqual([
        { message: "Internal error", diagnostic: { ...base, acp: protocol } },
        { message: "Internal error", diagnostic: { ...base, acp: protocol } },
        { message: "Internal error", diagnostic: { ...base, acp: protocol } },
        // Screening drops the unsafe reason and keeps the safe details.
        {
          message: "Internal error",
          diagnostic: { ...base, acp: { ...protocol, details: "quota window closed" } },
        },
        {
          message: "Internal error",
          diagnostic: { ...base, acp: { ...protocol, reason: READABLE_REASON, details: "" } },
        },
      ]);
    });
  });

  it("1039 A3-J: Journal preserves selected message-only errors and nullable absence", function* () {
    const cases: {
      status: string;
      error?: { message: string; name?: string; cause?: string };
      expected: Json;
    }[] = [
      { status: "completed", error: { message: "ignored completed error" }, expected: null },
      { status: "completed", expected: null },
      {
        status: "failed",
        error: { message: "Internal error" },
        expected: { message: "Internal error" },
      },
      {
        status: "cancelled",
        error: { message: "", name: "AdapterError", cause: "" },
        expected: { message: "", name: "AdapterError", cause: "" },
      },
      { status: "failed", expected: null },
      { status: "cancelled", expected: null },
    ];
    let index = 0;
    const events = (yield* savedEvents()).map((event): DurableEvent => {
      if (
        event.type !== "yield" ||
        event.description.type !== "agent_prompt" ||
        event.result.status !== "ok" ||
        !isJsonObject(event.result.value)
      ) {
        return event;
      }
      const row = cases[index];
      index += 1;
      if (row === undefined) {
        return event;
      }
      const value: Record<string, Json> = { ...event.result.value, status: row.status };
      delete value.error;
      return {
        ...event,
        result: {
          status: "ok",
          value: { ...value, ...(row.error === undefined ? {} : { error: row.error }) },
        },
      };
    });
    const model = projectedOf(events);
    const reads = readsOver(model);
    for (const [at, row] of cases.entries()) {
      const yq = `.records[] | select(.prompt == ${at + 1}) | .promptError`;
      const page = answered(yield* reads.inspectJournal({ entry: 1, yq }));
      expect(page).toEqual({ value: row.expected, next: null, prev: null, last: null });
      const turn = model.entries[0].turns.find((one) => one.sequence === at);
      expect(Reflect.get(turn ?? {}, "error")).toEqual(row.error);
      expect(turn).not.toHaveProperty("diagnostic");
      if (row.error !== undefined) {
        expect(Object.isFrozen(Reflect.get(turn ?? {}, "error"))).toBe(true);
      }
    }
    expect(
      answered(
        yield* reads.inspectJournal({
          entry: 1,
          yq: "[.records[] | select(.prompt == null) | .promptError] | unique",
        }),
      ).value,
    ).toEqual([null]);
  });

  it("1676: a saved Prompt from before usage was retained reads unknown usage", function* () {
    const events = yield* savedEvents();
    expect(JSON.stringify(events)).not.toContain('"usage"');
    const reads = readsOver(projectedOf(events));
    const rows = answered(
      yield* reads.inspectJournal({
        entry: 1,
        yq: '[.records[] | select(.prompt != null) | {"prompt": .prompt, "usage": .usage}]',
      }),
    ).value;
    expect(rows).toEqual(Array.from({ length: 9 }, (_, at) => ({ prompt: at + 1, usage: null })));
    expect(
      answered(
        yield* reads.inspectJournal({
          entry: 1,
          yq: "[.records[] | select(.prompt == null) | .usage] | unique",
        }),
      ).value,
    ).toEqual([null]);
  });

  it("recovery: a saved observation reads back cold on its completed and failed Prompts only", function* () {
    const saved = yield* savedEvents();
    expect(JSON.stringify(saved)).not.toContain('"recovery"');
    // The same history with an observation retained on the first completed
    // and the first failed Prompt, as their acknowledged records would carry it.
    const statuses: string[] = [];
    const events: DurableEvent[] = saved.map((event) => {
      if (
        event.type !== "yield" ||
        event.description.type !== "agent_prompt" ||
        event.result.status !== "ok"
      ) {
        return event;
      }
      const value = event.result.value;
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return event;
      }
      const status = String(value.status);
      if (statuses.includes(status) || (status !== "completed" && status !== "failed")) {
        return event;
      }
      statuses.push(status);
      return {
        ...event,
        result: {
          ...event.result,
          value: {
            ...value,
            recovery: {
              kind: "acp-provisional-owner-lost",
              abandonedAcpSessionId: `abandoned-${status}`,
            },
          },
        },
      };
    });
    expect(new Set(statuses)).toEqual(new Set(["completed", "failed"]));
    const reads = readsOver(projectedOf(events));
    const rows = z
      .array(z.object({ prompt: z.number(), status: z.string(), recovery: z.json() }))
      .parse(
        answered(
          yield* reads.inspectJournal({
            entry: 1,
            yq: '[.records[] | select(.prompt != null) | {"prompt": .prompt, "status": .status, "recovery": .recovery}]',
          }),
        ).value,
      );
    expect(rows).toHaveLength(9);
    expect(rows.filter((row) => row.recovery !== null)).toEqual([
      expect.objectContaining({
        status: "completed",
        recovery: {
          kind: "acp-provisional-owner-lost",
          abandonedAcpSessionId: "abandoned-completed",
        },
      }),
      expect.objectContaining({
        status: "failed",
        recovery: { kind: "acp-provisional-owner-lost", abandonedAcpSessionId: "abandoned-failed" },
      }),
    ]);
    // Completed stays without a failure; nothing besides a Prompt carries one.
    const completed = rows.find((row) => row.recovery !== null && row.status === "completed");
    expect(
      answered(
        yield* reads.inspectJournal({
          entry: 1,
          yq: `.records[] | select(.prompt == ${completed?.prompt}) | .promptError`,
        }),
      ).value,
    ).toBe(null);
    expect(
      answered(
        yield* reads.inspectJournal({
          entry: 1,
          yq: "[.records[] | select(.prompt == null) | .recovery] | unique",
        }),
      ).value,
    ).toEqual([null]);
  });

  it("E2: a relative read pins its continuation to the entry it resolved", function* () {
    const events = yield* savedEvents();
    // A real session over the saved history, so the later admission below is
    // an entry this execution genuinely admits rather than an edited model.
    const opened = yield* openReplSession({
      execution: { id: "pinned", stream: new InMemoryStream(events) },
    });
    if (!opened.ok) {
      throw opened.error;
    }
    const session = opened.value;
    const root: RootReading = {
      ...rootReads(session, READING_PROFILE),
      // deno-lint-ignore require-yield
      *fill(): Operation<Result<void>> {
        throw new Error("a saved-evidence read filled the shared draft");
      },
    };

    // Relative on both selectors: the entry before the latest, and that
    // entry's last saved turn.
    const asked = fresh();
    const answer = yield* replyThrough(
      '<REPL.Entry.Prompt entry={-2} prompt={-1} field="reply" limit={16} />\n',
      root,
      asked,
    );
    // An uncaptured page renders nothing: it is a value with no destination,
    // and a reply that wanted it in the chat writes an `<Output>` of its own.
    expect(rendered(answer).trim()).toBe("");
    expect(answer.ok && answer.value.hasOutput).toBe(false);
    const page = observed(asked, 0);
    expect(page).toMatchObject({
      entry: 1,
      status: "failed",
      prompt: 9,
      promptStatus: "failed",
      field: "reply",
      offset: 0,
      limit: 16,
      previous: null,
      next: { entry: 1, prompt: 9, field: "reply", offset: 16, limit: 16 },
    });
    // Counted in code points, which is what makes the length differ from the
    // UTF-16 length of the same saved reply.
    const points = [...BALLOT_REPLY];
    expect(page).toMatchObject({ length: points.length, text: points.slice(0, 16).join("") });
    expect(points.length).not.toBe(BALLOT_REPLY.length);

    // A later entry is admitted, so `-2` now names a different entry and `-1`
    // a different turn.
    const admitted = yield* session.submit("One more entry, admitted after the read.\n");
    if (!admitted.ok) {
      throw admitted.error;
    }
    const settled = yield* admitted.value.join();
    if (!settled.ok) {
      throw settled.error;
    }
    expect(session.model.entries).toHaveLength(3);

    // The continuation the first read returned still reads the entry and the
    // turn it was about, because it states them absolutely.
    const following = fresh();
    yield* replyThrough(
      '<REPL.Entry.Prompt entry={1} prompt={9} field="reply" offset={16} limit={16} />\n',
      root,
      following,
    );
    const next = observed(following, 0);
    expect(next).toMatchObject({
      entry: 1,
      prompt: 9,
      field: "reply",
      offset: 16,
      limit: 16,
      text: points.slice(16, 32).join(""),
      previous: { entry: 1, prompt: 9, field: "reply", offset: 0, limit: 16 },
    });
  });

  it("E2: Journal queries complete records in append order", function* () {
    const model = projectedOf(yield* savedEvents());
    const reads = readsOver(model);
    const whole = answered(yield* reads.inspectJournal({ entry: 1, yq: ".records" }));
    const rows = z.array(z.object({ marker: z.string() })).parse(whole.value);
    expect(rows).toHaveLength(20);
    expect(rows.at(-1)?.marker).toBe("close:root");
    expect(whole.next).toBe(null);
    expect(JSON.stringify(whole.value)).not.toContain("open_watch");
    const summary = answered(
      yield* reads.inspectJournal({ entry: 1, yq: '{"failure": .failure, "prompts": .prompts}' }),
    );
    expect(summary.value).toMatchObject({
      failure: model.entries[0].terminal?.message,
      prompts: { completed: 8, failed: 1, cancelled: 0 },
    });
  });

  it("1483: an authored bounded REPL entry owns File and search retention", function* () {
    const project = yield* useTempDirectory("repl-bounded-journal-");
    const marker = "retained synthetic 1483";
    const tail = "outside synthetic 1483";
    yield* writeTextFile(join(project, "bounded.txt"), marker + "\n" + "x".repeat(12000) + tail);
    yield* useHostFiles();
    const flagSentinel = "synthetic flag-only text";
    yield* writeTextFile(join(project, "flag-only.txt"), flagSentinel);
    let rejected = false;
    yield* registerComponents([
      {
        name: "FlagOnlyRead",
        origin: "test:flag-only-read",
        props: { type: "object", properties: {}, additionalProperties: false },
        *fn() {
          yield* API.Files.around({
            readTextFile() {
              throw new Error("Flag-only request reached Files middleware");
            },
          });
          yield* API.Fs.around({
            readTextFile() {
              throw new Error("Flag-only request reached the physical reader");
            },
          });
          const result = yield* API.Files.operations.readTextFile({
            cwd: project,
            path: "flag-only.txt",
            excludeGitMetadata: true,
          });
          expect(result.ok).toBe(false);
          rejected = true;
          return "";
        },
      },
    ]);
    const stream = new InMemoryStream();
    const session = answered(
      yield* openReplSession({ projectCwd: project, execution: { id: "bounded", stream } }),
    );
    const submitted = answered(
      yield* session.submit(
        [
          "<FlagOnlyRead />",
          '<File path="bounded.txt" lines="1" as="window" />',
          '<Search query="retained synthetic 1483" as="page" />',
          "<Output><Json value={{window, page}} /></Output>",
        ].join("\n"),
      ),
    );
    answered(yield* submitted.join());
    const journal = JSON.stringify(stream.snapshot());
    expect(journal.match(/"type":"file-window"/g)).toHaveLength(1);
    expect(journal.match(/"type":"workspace-search"/g)).toHaveLength(1);
    expect(journal).toContain(marker);
    expect(rejected).toBe(true);
    expect(journal).not.toContain(flagSentinel);
    expect(journal).not.toContain('"type":"file-read"');
    expect(journal).not.toContain(tail);
    expect(journal).not.toContain("repl_repository_local");
  });

  it("1428: Sidekick falls back at mount boundaries and honors inherited global ignores", function* () {
    const project = yield* useTempDirectory("workspace-search-git-");
    const privateRoot = join(project, "private");
    yield* ensureDir(privateRoot);
    yield* writeTextFile(join(project, "visible.txt"), "git discovery marker");
    yield* writeTextFile(join(project, "excluded.txt"), "git discovery marker");
    const access = yield* captureHostFilesAccess({
      project,
      private: privateRoot,
      assets: join(privateRoot, "assets"),
      components: join(privateRoot, "components"),
    });
    const root = { ...cold(projectedOf([])), projectAccess: access };
    const source = '<REPL.Search query="git discovery marker" scope="files" />';
    yield* scoped(function* () {
      yield* API.Process.around({
        *exec([input], next) {
          if (input.command[0] !== "git") {
            return yield* next(input);
          }
          expect(input.command).toEqual([
            "git",
            "-c",
            "core.fsmonitor=false",
            "rev-parse",
            "--is-inside-work-tree",
          ]);
          yield* Stdio.operations.stderr(
            new TextEncoder().encode(
              "fatal: not a git repository (or any parent up to mount point /)\n" +
                "Stopping at filesystem boundary (GIT_DISCOVERY_ACROSS_FILESYSTEM not set).\n",
            ),
          );
          return { exitCode: 128, stdout: undefined, stderr: undefined };
        },
      });
      const asked = fresh();
      answered(yield* replyThrough(source, root, asked));
      expect(observed(asked, 0)).toMatchObject({
        matches: [{ source: { path: "excluded.txt" } }, { source: { path: "visible.txt" } }],
        next: null,
      });
    });
    expect(
      (yield* API.Process.operations.exec({ command: ["git", "init", "--quiet"], cwd: project }))
        .exitCode,
    ).toBe(0);
    const config = join(privateRoot, "synthetic-config");
    const excludes = join(privateRoot, "synthetic-excludes");
    yield* writeTextFile(config, '[core]\n  excludesFile = "' + excludes + '"\n');
    yield* writeTextFile(excludes, "excluded.txt\n");
    const previous = process.env.GIT_CONFIG_GLOBAL;
    yield* ensure(() => {
      if (previous === undefined) {
        delete process.env.GIT_CONFIG_GLOBAL;
      } else {
        process.env.GIT_CONFIG_GLOBAL = previous;
      }
    });
    process.env.GIT_CONFIG_GLOBAL = config;
    const operations: string[] = [];
    yield* API.Process.around({
      *exec([input], next) {
        if (input.command[0] === "git") {
          expect(input.command.slice(0, 3)).toEqual(["git", "-c", "core.fsmonitor=false"]);
          expect(input.env?.GIT_CONFIG_GLOBAL === config).toBe(true);
          expect(input.env?.PATH === process.env.PATH).toBe(true);
          expect(input.env?.LC_ALL).toBe("C");
          operations.push(input.command[3]);
        }
        return yield* next(input);
      },
    });
    const asked = fresh();
    answered(yield* replyThrough(source, root, asked));
    expect(observed(asked, 0)).toMatchObject({
      matches: [{ source: { path: "visible.txt" } }],
      next: null,
    });
    expect(operations).toEqual(["rev-parse", "ls-files"]);
    expect(JSON.stringify(asked)).not.toContain(config);
  });

  it("1428: Sidekick searches the live project and retained evidence, then opens context without replay", function* () {
    const project = yield* useTempDirectory("workspace-search-");
    const privateRoot = join(project, "private");
    const file = join(project, "note.txt");
    const shared = "shared[needle]";
    const repeated = "page[needle]";
    const late = "🦊".repeat(200_000) + (repeated + "\n").repeat(23);
    yield* ensureDir(privateRoot);
    yield* writeTextFile(join(privateRoot, "hidden.txt"), "private[needle]");
    const withheld = "withheld-from-search";
    yield* writeTextFile(
      join(project, "withheld.txt"),
      withheld + "\n" + " ".repeat(512) + "partial[needle]",
    );
    const scannerError = "controlled-scan-error";
    const heldScan = "controlled-scan-pause";
    const scanEntered = withResolvers<void>();
    let scanReleased = false;
    let failedScans = 0;
    let withheldScans = 0;
    yield* writeTextFile(
      join(project, "withheld-late.txt"),
      "partial[needle]" + " ".repeat(1500) + withheld,
    );
    yield* writeTextFile(join(project, "scan-error.txt"), "partial[needle]" + scannerError);
    yield* useSecretScannerFactory(() => ({
      *scan(text) {
        if (text.includes(scannerError)) {
          failedScans += 1;
          throw new Error("Controlled scanner failure");
        }
        if (text.includes(heldScan)) {
          yield* ensure(() => {
            scanReleased = true;
          });
          scanEntered.resolve();
          yield* suspend();
        }
        if (text.includes(withheld)) {
          withheldScans += 1;
        }
        return text.includes(withheld)
          ? [
              {
                ruleId: "controlled",
                messageId: "withheld",
                location: { line: 1, column: 1 },
                fingerprint: "controlled",
              },
            ]
          : [];
      },
    }));
    yield* writeTextFile(file, "before " + shared);
    const access = yield* captureHostFilesAccess({
      project,
      private: privateRoot,
      assets: join(privateRoot, "assets"),
      components: join(privateRoot, "components"),
    });
    let calls = 0;
    yield* API.Process.around({
      *exec([options], next) {
        if (options.command[0] === "git") {
          return yield* next(options);
        }
        calls += 1;
        const text = yield* readTextFile(file);
        const encoder = new TextEncoder();
        yield* Stdio.operations.stdout(encoder.encode(text + "\n" + late));
        yield* Stdio.operations.stderr(encoder.encode("stderr[needle]"));
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const stream = new InMemoryStream();
    const session = answered(yield* openReplSession({ execution: { id: "search", stream } }));
    const submission = answered(
      yield* session.submit(
        'source[needle]\n\n```sh exec as="held"\nread-project-note\n```\n\nrendered[needle]\n\n{held.stdout}',
      ),
    );
    answered(yield* submission.join());
    yield* writeTextFile(file, "updated " + shared + "\n" + late);
    const root: RootReading = {
      ...rootReads(session, { ...READING_PROFILE, access }),
      fill: cold(session.model).fill,
    };
    const pageSchema = z.object({
      matches: z.array(
        z.object({
          source: z.json(),
          line: z.number(),
          excerpt: z.string(),
          ref: z.json(),
        }),
      ),
      next: z.object({ query: z.string(), scope: z.string(), after: z.json() }).nullable(),
    });
    function* search(query: string, scope = "both", after?: Json) {
      const asked = fresh();
      answered(
        yield* replyThrough(
          `<REPL.Search query={${JSON.stringify(query)}} scope="${scope}"${after === undefined ? "" : ` after={${JSON.stringify(after)}}`} />`,
          root,
          asked,
        ),
      );
      return pageSchema.parse(observed(asked, 0));
    }
    function* context(ref: Json) {
      const asked = fresh();
      const { reader } = z.object({ reader: z.string() }).parse(ref);
      answered(yield* replyThrough(`<${reader} request={${JSON.stringify(ref)}} />`, root, asked));
      return asked.settled[0];
    }
    yield* scoped(function* () {
      yield* API.Files.around({
        readTextFile() {
          throw new Error("An unsupported search must not call the legacy reader");
        },
      });
      const asked = fresh();
      const response = answered(
        yield* replyThrough('<REPL.Search query="shared[needle]" scope="files" />', root, asked),
      );
      expect(asked.settled[0]?.ok).toBe(false);
      expect(JSON.stringify(response)).toContain("supports transformed text reads");
    });
    const hits = (yield* search(shared)).matches;
    expect(hits).toMatchObject([
      {
        source: { kind: "file", path: "note.txt" },
        line: 1,
        excerpt: expect.stringContaining("updated"),
      },
      {
        source: { kind: "history", entry: 1, field: "output" },
        excerpt: expect.stringContaining("before"),
      },
      {
        source: { kind: "history", entry: 1, field: "stdout" },
        line: 1,
        excerpt: expect.stringContaining("before"),
      },
    ]);
    expect((yield* context(hits[0].ref)).observed).toMatchObject({
      source: hits[0].source,
      text: expect.stringContaining("updated"),
    });
    expect((yield* context(hits[2].ref)).observed).toMatchObject({
      source: hits[2].source,
      text: expect.stringContaining("before"),
    });
    expect((yield* search(shared, "files")).matches).toEqual([hits[0]]);
    expect((yield* search(shared, "history")).matches).toEqual(hits.slice(1));
    expect((yield* search("private[needle]")).matches).toEqual([]);
    expect(yield* search("absent[needle]", "files")).toEqual({ matches: [], next: null });
    expect([withheldScans, failedScans]).toEqual([0, 0]);
    expect(yield* search("partial[needle]", "files")).toEqual({ matches: [], next: null });
    expect([withheldScans, failedScans]).toEqual([2, 1]);
    yield* writeTextFile(join(project, "a-lookahead.txt"), "partial[needle]\n".repeat(20));
    const exact = yield* search("partial[needle]", "files");
    expect(exact.matches).toHaveLength(20);
    expect(exact.next).toBe(null);
    expect(
      exact.matches.every(
        (match) => isJsonObject(match.source) && match.source.path === "a-lookahead.txt",
      ),
    ).toBe(true);
    for (const [path, offset] of [
      ["withheld.txt", 520],
      ["withheld-late.txt", 0],
      ["scan-error.txt", 0],
    ] as const) {
      expect((yield* context({ reader: "REPL.File.Read", args: { path, offset } })).ok).toBe(false);
    }
    expect(
      (yield* context({
        reader: "REPL.File.Read",
        args: { path: "private/hidden.txt", offset: 0 },
      })).ok,
    ).toBe(false);
    for (const [phrase, field] of [
      ["source[needle]", "source"],
      ["rendered[needle]", "output"],
      ["stderr[needle]", "stderr"],
    ]) {
      const match = (yield* search(phrase, "history")).matches.find(
        (item) => isJsonObject(item.source) && item.source.field === field,
      );
      if (match === undefined) {
        throw new Error(`No ${field} match`);
      }
      expect((yield* context(match.ref)).observed).toMatchObject({
        source: match.source,
        text: expect.stringContaining(phrase),
      });
    }
    for (const scope of ["files", "history"]) {
      let page = yield* search(repeated, scope);
      expect(page.matches).toHaveLength(20);
      const matches = [...page.matches];
      while (page.next !== null) {
        const next = page.next;
        page = yield* search(next.query, next.scope, next.after);
        matches.push(...page.matches);
      }
      expect(matches.every((one) => [...one.excerpt].length <= 320)).toBe(true);
      const fields = scope === "files" ? ["file"] : ["output", "stdout"];
      expect(matches).toHaveLength(23 * fields.length);
      for (const field of fields) {
        const occurrences = matches.filter(
          ({ source }) => isJsonObject(source) && (source.field ?? source.kind) === field,
        );
        expect(occurrences).toHaveLength(23);
        expect(occurrences[22].line).toBe(occurrences[0].line + 22);
        const opened = z
          .object({ text: z.string() })
          .parse((yield* context(occurrences[22].ref)).observed);
        expect(opened.text).toContain(repeated);
        expect([...opened.text].length).toBeLessThanOrEqual(640);
      }
    }
    const fileRead = fresh();
    answered(
      yield* replyThrough(
        '<REPL.File.Read request={{"path":"note.txt","lines":"1"}} />',
        root,
        fileRead,
      ),
    );
    expect(observed(fileRead, 0)).toEqual({
      source: { kind: "file", path: "note.txt" },
      changed: null,
      text: "updated " + shared + "\n",
    });
    const ref = z
      .object({ reader: z.literal("REPL.File.Read"), args: z.json() })
      .parse(hits[0].ref);
    for (const changed of [false, true]) {
      if (changed) {
        yield* writeTextFile(file, "later " + shared);
      }
      const opened = fresh();
      answered(
        yield* replyThrough(`<${ref.reader} request={${JSON.stringify(ref)}} />`, root, opened),
      );
      expect(observed(opened, 0)).toMatchObject({
        source: hits[0].source,
        changed,
        text: expect.stringContaining(changed ? "later" : "updated"),
      });
      expect((yield* context(hits[2].ref)).observed).toMatchObject({
        source: hits[2].source,
        text: expect.stringContaining("before"),
      });
    }
    const authored = yield* scoped(function* () {
      yield* useHostFiles({ access });
      yield* API.Env.around({
        *cwd() {
          return access.project;
        },
      });
      const program = `
<Search query={${JSON.stringify(shared)}} as="page" />
<File request={page.matches[0].ref} as="opened" />
<Output><Json value={{page,opened}} /></Output>`;
      return yield* collect(
        yield* execute({
          ...retainedSource("authored-search.md", program),
          stream: new InMemoryStream(),
        }),
      );
    });
    const authoredText = z.string().parse(authored);
    const authoredPage = z
      .object({
        page: z.object({
          matches: z.array(z.object({ source: z.json(), ref: z.object({ reader: z.string() }) })),
        }),
        opened: z.object({ changed: z.boolean(), text: z.string() }),
      })
      .parse(
        JSON.parse(
          authoredText.slice(authoredText.indexOf("{"), authoredText.lastIndexOf("}") + 1),
        ),
      );
    expect(authoredPage.page.matches).toEqual([
      { source: hits[0].source, ref: { reader: "File" } },
    ]);
    expect(authoredPage.opened).toEqual({ changed: false, text: "later " + shared });
    expect((yield* context(hits[2].ref)).observed).toMatchObject({
      source: hits[2].source,
      text: expect.stringContaining("before"),
    });
    const elapsed = yield* scoped(function* () {
      const entered = withResolvers<void>();
      let released = false;
      yield* API.Fs.around({
        *readTextFile([path], next) {
          if (!path.endsWith("/note.txt")) {
            return yield* next(path);
          }
          yield* ensure(() => {
            released = true;
          });
          entered.resolve();
          yield* suspend();
          return "";
        },
      });
      const asked = fresh();
      const search = yield* spawn(() =>
        replyThrough('<REPL.Search query="never delivered" scope="files" />', root, asked),
      );
      yield* entered.operation;
      const now = performance.now();
      yield* search.halt();
      expect(released).toBe(true);
      expect(asked.settled).toEqual([]);
      return performance.now() - now;
    });
    console.log(`Workspace Search cancellation joined in ${elapsed.toFixed(2)} ms`);
    yield* writeTextFile(file, shared + " ".repeat(1500) + withheld);
    expect((yield* context(hits[0].ref)).ok).toBe(false);
    yield* writeTextFile(file, shared + heldScan);
    const cancelled = fresh();
    yield* scoped(function* () {
      const task = yield* spawn(() =>
        replyThrough('<REPL.Search query="shared[needle]" scope="files" />', root, cancelled),
      );
      yield* scanEntered.operation;
      yield* task.halt();
    });
    expect(scanReleased).toBe(true);
    expect(cancelled.settled).toEqual([]);
    expect(calls).toBe(1);
  });

  it("1428: Workspace Search excludes synthetic Git metadata even through an internal alias", function* () {
    const project = yield* useTempDirectory("workspace-search-metadata-");
    const privateRoot = join(project, "private");
    const metadata = join(project, ".git", "fixture.txt");
    const marker = "synthetic-search-metadata-marker";
    const alias = "alias.txt";
    const ordinary = "ordinary.txt";
    const authoredMetadata = ".git/ordinary-alias.txt";
    yield* ensureDir(join(project, ".git"));
    yield* writeTextFile(metadata, marker);
    yield* writeTextFile(join(project, ordinary), marker);
    yield* until(symlink(metadata, join(project, alias), "file"));
    yield* until(symlink(join(project, ordinary), join(project, authoredMetadata), "file"));
    const access = yield* captureHostFilesAccess({
      project,
      private: privateRoot,
      assets: join(privateRoot, "assets"),
      components: join(privateRoot, "components"),
    });
    const root: RootReading = { ...cold(projectedOf([])), projectAccess: access };
    const files = hostFilesHandler({ access });
    const listing = answered(
      yield* files.globFiles({ cwd: access.project, include: ["**/*"], exclude: [] }),
    );
    expect(listing).toContain(ordinary);
    expect(listing).not.toContain(alias);
    expect(answered(yield* files.readTextFile({ cwd: access.project, path: alias }))).toBe(marker);

    const reads: string[] = [];
    let listedAlias = false;
    yield* API.Fs.around({
      *glob([request], next) {
        const listed = yield* next(request);
        listedAlias = true;
        return [{ path: alias, isFile: true }, { path: authoredMetadata, isFile: true }, ...listed];
      },
      *readTextFile([path], next) {
        reads.push(String(path));
        return yield* next(path);
      },
    });
    const search = fresh();
    answered(
      yield* replyThrough(
        `<REPL.Search scope="files" query={${JSON.stringify(marker)}} />`,
        root,
        search,
      ),
    );
    expect(listedAlias).toBe(true);
    const page = z
      .object({ matches: z.array(z.object({ ref: z.json() })) })
      .parse(observed(search, 0));
    expect(page.matches).toMatchObject([
      { ref: { reader: "REPL.File.Read", args: { path: ordinary } } },
    ]);
    for (const path of [alias, ".git/fixture.txt", authoredMetadata, ordinary]) {
      const asked = fresh();
      const args = { path, offset: 0 };
      answered(
        yield* replyThrough(`<REPL.File.Read request={${JSON.stringify(args)}} />`, root, asked),
      );
      if (path === ordinary) {
        expect(observed(asked, 0)).toMatchObject({ text: marker });
      } else {
        expect(asked.settled).toEqual([{ order: 0, ok: false }]);
      }
    }
    expect(reads).not.toContain(join(access.project, ".git", "fixture.txt"));
  });

  it("1428: searches a disclosed saved failure and refuses unreadable history", function* () {
    const model = projectedOf(yield* savedEvents());
    const root = cold(model);
    const query = model.entries[0].terminal?.message?.split("\n")[0]?.slice(0, 80);
    if (!query) {
      throw new Error("Expected a searchable terminal failure");
    }
    const search = `<REPL.Search scope="history" query={${JSON.stringify(query)}} />`;
    const asked = fresh();
    answered(yield* replyThrough(search, root, asked));
    const matches = z
      .object({ matches: z.array(z.object({ source: z.json(), ref: z.json() })) })
      .parse(observed(asked, 0)).matches;
    const failure = matches.find(
      (one) => isJsonObject(one.source) && one.source.field === "failure",
    );
    if (failure === undefined) {
      throw new Error("Missing retained terminal failure");
    }
    const opened = fresh();
    const context = `<REPL.Entry.Journal request={${JSON.stringify(failure.ref)}} />`;
    answered(yield* replyThrough(context, root, opened));
    expect(observed(opened, 0)).toMatchObject({
      source: failure.source,
      text: expect.stringContaining(query),
    });
    const denied = {
      ...root,
      acknowledged: () => Err<ReplModel>(new Error("History disclosure refused.")),
    };
    for (const source of [search, context]) {
      const refusal = fresh();
      answered(yield* replyThrough(source, denied, refusal));
      expect(refusal.settled).toEqual([{ order: 0, ok: false }]);
    }
  });

  function diagnosticEvent(value: Json, status = "ok"): DurableEvent {
    const parsed = parseDurableEvent(
      JSON.stringify({
        type: "yield",
        coroutineId: "root",
        description: { type: "exec", name: "exec:diagnostic" },
        result:
          status === "ok"
            ? { status, value }
            : status === "cancelled"
              ? { status }
              : { status, error: { name: "TimeoutError", message: "timed out" } },
      }),
    );
    if (!parsed.ok) {
      throw parsed.error;
    }
    return parsed.value;
  }

  const journalPage = z
    .object({
      value: z.json(),
      next: z.string().nullable(),
      prev: z.string().nullable(),
      last: z.string().nullable(),
    })
    .strict();

  function* componentPage(
    root: RootReading,
    yq: string,
    maxBytes?: number,
  ): Operation<EntryJournalPage> {
    const asked = fresh();
    const answer = yield* replyThrough(
      `<REPL.Entry.Journal entry={1} yq={${JSON.stringify(yq)}}${maxBytes === undefined ? "" : ` maxBytes={${maxBytes}}`} />`,
      root,
      asked,
    );
    answered(answer);
    const result = asked.settled[0];
    if (result?.ok !== true) {
      throw new Error(JSON.stringify(result));
    }
    return journalPage.parse(observed(asked, 0));
  }

  it("1077 J1/J2: authored Journal budgets preserve large objects and count the exact serialized UTF-8 page", function* () {
    const events = (yield* savedEvents()).slice(0, 1);
    const stdout = "x".repeat(2 * 1024 * 1024);
    const value = { text: '🦊é"\\\n\u0000' };
    events.push(diagnosticEvent({ exitCode: 0, stdout, stderr: value.text }));
    const before = JSON.stringify(events);
    const root = cold(projectedOf(events));
    const whole = yield* componentPage(root, ".", 8388608);
    expect(Object.keys(whole)).toEqual(["value", "next", "prev", "last"]);
    expect(whole).toMatchObject({
      value: { records: [{}, { exec: { stdout } }] },
      next: null,
      prev: null,
      last: null,
    });
    for (const maxBytes of [undefined, 16384]) {
      const asked = fresh();
      const answer = yield* replyThrough(
        `<REPL.Entry.Journal entry={1}${maxBytes === undefined ? "" : ` maxBytes={${maxBytes}}`} />`,
        root,
        asked,
      );
      answered(answer);
      expect(asked.settled[0]?.ok).toBe(false);
    }
    const expected = { value, next: null, prev: null, last: null };
    const budget = new TextEncoder().encode(JSON.stringify(expected)).length;
    expect(yield* componentPage(root, '{"text": .records[1].exec.stderr}', budget)).toEqual(
      expected,
    );
    const asked = fresh();
    answered(
      yield* replyThrough(
        `<REPL.Entry.Journal yq={${JSON.stringify('{"text": .records[1].exec.stderr}')}} maxBytes={${budget - 1}} />`,
        root,
        asked,
      ),
    );
    expect(asked.settled[0]?.ok).toBe(false);
    expect(JSON.stringify(events)).toBe(before);
  });

  it("1077 J3: authored navigation inherits policy, evaluates ordinary yq and accepts an explicit smaller override", function* () {
    const events = (yield* savedEvents()).slice(0, 1);
    for (let i = 0; i < 45; i += 1) {
      events.push(
        diagnosticEvent({ exitCode: i >= 40 ? 1 : 0, stdout: String(i) + "x".repeat(64) }),
      );
    }
    const root = cold(projectedOf(events));
    const query = '[.records[] | select(.type == "exec")]';
    const matches = yield* componentPage(
      root,
      query + " | [.[] | select(.exec.exitCode == 1)]",
      8388608,
    );
    expect(z.array(z.json()).parse(matches.value)).toHaveLength(5);
    const first = yield* componentPage(root, query, 8388608);
    expect(z.array(z.json()).parse(first.value)).toHaveLength(20);
    const next = z.string().parse(first.next);
    const second = yield* componentPage(root, next);
    expect(z.array(z.json()).parse(second.value)).toHaveLength(20);
    expect(yield* componentPage(root, z.string().parse(second.prev))).toEqual(first);
    const last = yield* componentPage(root, z.string().parse(second.last));
    expect(z.array(z.json()).parse(last.value)).toHaveLength(5);
    expect(last.next).toBe(null);
    const complete = answered(yield* root.inspectJournal({ entry: 1, maxBytes: 8388608 }));
    expect(JSON.parse(answered(yield* selectJson(next, JSON.stringify(complete.value))))).toEqual(
      second.value,
    );
    const small = yield* componentPage(root, next, 4096);
    expect(new TextEncoder().encode(JSON.stringify(small)).length).toBeLessThanOrEqual(4096);
    expect(z.array(z.json()).parse(small.value).length).toBeLessThan(20);
    expect(z.array(z.json()).parse(small.value)[0]).toEqual(
      z.array(z.json()).parse(second.value)[0],
    );
    for (const navigation of [small.next, small.prev, small.last]) {
      if (navigation !== null) {
        const page = yield* componentPage(root, navigation);
        expect(new TextEncoder().encode(JSON.stringify(page)).length).toBeLessThanOrEqual(4096);
      }
    }
    expect((yield* componentPage(root, "false")).value).toBe(false);
  });

  it("1077 J4: authored small and large channel walks preserve every Unicode code point and escaped byte", function* () {
    const events = (yield* savedEvents()).slice(0, 1);
    const text = "🦊\u0000".repeat(210000);
    expect(new TextEncoder().encode(text).length).toBeGreaterThan(1024 * 1024);
    events.push(diagnosticEvent({ exitCode: 0, stdout: text }));
    const root = cold(projectedOf(events));
    const before = JSON.stringify(events);
    for (const budget of [16384, 8388608]) {
      let yq: string | null = ".records[1].exec.stdout";
      let complete = "";
      let first = true;
      let shortened = false;
      while (yq !== null) {
        const page: EntryJournalPage = yield* componentPage(root, yq, first ? budget : undefined);
        const value = z.string().parse(page.value);
        expect(new TextEncoder().encode(JSON.stringify(page)).length).toBeLessThanOrEqual(budget);
        expect([...value].length).toBeLessThanOrEqual(4096);
        expect(value.length).toBeGreaterThan(0);
        if (page.next !== null && [...value].length < 4096) {
          shortened = true;
        }
        complete += value;
        yq = page.next;
        first = false;
      }
      expect(complete).toBe(text);
      expect(shortened).toBe(budget === 16384);
    }
    expect(JSON.stringify(events)).toBe(before);
  });

  it("1077 J5: invalid budgets and old captured declarations refuse before Journal inspection", function* () {
    let readings = 0;
    const session = yield* openReplSession({
      execution: { id: "budget-validation", stream: new InMemoryStream() },
    });
    const live = answered(session);
    const counted = { ...live, reading: live.reading.bind(live) };
    counted.reading = (...args) => {
      readings += 1;
      return live.reading(...args);
    };
    const reads = rootReads(counted, READING_PROFILE);
    for (const maxBytes of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect((yield* reads.inspectJournal({ maxBytes })).ok).toBe(false);
    }
    expect(readings).toBe(0);
    const model = projectedOf(yield* savedEvents());
    let calls = 0;
    const root = {
      ...cold(model),
      *inspectJournal() {
        calls += 1;
        return Ok({ value: null, next: null, prev: null, last: null });
      },
    };
    for (const source of [
      "<REPL.Entry.Journal maxBytes={0} />",
      "<REPL.Entry.Source maxBytes={8388608} />",
    ]) {
      expect((yield* replyThrough(source, root, fresh())).ok).toBe(false);
    }
    expect(
      (yield* replyThrough("<REPL.Entry.Journal maxBytes={8388608} />", root, fresh(), true)).ok,
    ).toBe(false);
    expect(calls).toBe(0);
  });

  it("1006 E2/E3/E6: queries complete saved records and channels before paging, preserving JSON and uncertainty", function* () {
    const events = (yield* savedEvents()).slice(0, 1);
    for (let i = 0; i < 24; i++) {
      events.push(diagnosticEvent({ exitCode: 0, stdout: `earlier ${i}`, stderr: "" }));
    }
    const diagnostic = "x".repeat(5000) + "startup requires --profile configured";
    events.push(diagnosticEvent({ exitCode: 1, stdout: "", stderr: diagnostic }));
    events.push(diagnosticEvent({ exitCode: 9 }));
    events.push(diagnosticEvent(null, "err"), diagnosticEvent(null, "cancelled"));
    const reads = readsOver(projectedOf(events));
    const query = '[.records[] | select(.type == "exec" and .exec.exitCode == 1)]';
    const matching = answered(yield* reads.inspectJournal({ entry: 1, yq: query }));
    expect(matching.value).toMatchObject([
      { status: "ok", exec: { exitCode: 1, stdout: "", stderr: diagnostic }, position: null },
    ]);
    expect(
      answered(
        yield* reads.inspectJournal({
          entry: 1,
          yq: query + ' | .[0].exec.stderr | contains("--profile configured")',
        }),
      ).value,
    ).toBe(true);
    for (const [yq, expected] of [
      ["null", null],
      ["false", false],
      ["1", 1],
      ['"text"', "text"],
      ["{}", {}],
      ["[]", []],
      [".entry", 1],
    ]) {
      if (typeof yq !== "string") {
        throw new Error("query is a string");
      }
      const page = answered(yield* reads.inspectJournal({ entry: 1, yq }));
      expect(journalPage.parse(page)).toEqual({
        value: expected,
        next: null,
        prev: null,
        last: null,
      });
    }
    const rows = z
      .array(z.object({ status: z.string(), exec: z.json().nullable() }))
      .parse(answered(yield* reads.inspectJournal({ entry: 1, yq: ".records[-3:]" })).value);
    expect(rows).toMatchObject([
      { status: "ok", exec: { exitCode: 9 } },
      { status: "err", exec: null },
      { status: "cancelled", exec: null },
    ]);
    expect(rows[0].exec).toEqual({ exitCode: 9 });
    for (const yq of [
      "",
      ".records[]",
      "select(false)",
      "[",
      'load("/private/not-input")',
      "now",
    ]) {
      expect((yield* reads.inspectJournal({ entry: 1, yq })).ok).toBe(false);
    }
    expect((yield* reads.inspectJournal({ entry: 99 })).ok).toBe(false);
  });

  it("1006 E4/E5: follows three Unicode channel pages with ordinary next, prev and last queries", function* () {
    const events = (yield* savedEvents()).slice(0, 1);
    const stdout = "A🦊".repeat(7000);
    const stderr = "警告é".repeat(5000);
    events.push(diagnosticEvent({ exitCode: 1, stdout, stderr }));
    const reads = readsOver(projectedOf(events));
    for (const [field, expected] of [
      ["stdout", stdout],
      ["stderr", stderr],
    ]) {
      const original = `.records[1].exec.${field}`;
      let yq: string | null = original;
      let complete = "";
      let pages = 0;
      let previous: EntryJournalPage | undefined;
      while (yq !== null) {
        const page: EntryJournalPage = answered(yield* reads.inspectJournal({ entry: 1, yq }));
        complete += z.string().parse(page.value);
        pages += 1;
        if (yq !== original) {
          const independently = answered(
            yield* selectJson(
              yq,
              JSON.stringify(answered(yield* reads.inspectJournal({ entry: 1 })).value),
            ),
          );
          expect(JSON.parse(independently)).toBe(page.value);
        }
        if (page.prev !== null) {
          expect(answered(yield* reads.inspectJournal({ entry: 1, yq: page.prev })).value).toBe(
            previous?.value,
          );
        }
        if (page.last !== null) {
          const last = answered(yield* reads.inspectJournal({ entry: 1, yq: page.last }));
          expect(last.last).toBe(null);
          expect(last.next).toBe(null);
          expect(last.prev).not.toBe(null);
        }
        previous = page;
        yq = page.next;
      }
      expect(pages).toBeGreaterThanOrEqual(3);
      expect(complete).toBe(expected);
    }
  });

  it("1006 E4/E7: recomputes growth, guards entry identity and recognizes only exact generated expressions", function* () {
    const events = (yield* savedEvents()).slice(0, 1);
    events.push(
      diagnosticEvent({
        exitCode: 1,
        stdout: "A".repeat(4096) + "B".repeat(4096) + "C".repeat(4096),
        stderr: "",
      }),
    );
    const current = () => projectedOf(events);
    const root: RootReading = {
      ...cold(current()),
      acknowledged: () => Ok(current()),
      inspectJournal: (request) =>
        readEntryJournal(request, { entries: current().entries, printing: undefined }),
    };
    const reads = sidekickRequests(root, noSubmission);
    const original =
      '[.records[] | select(.type == "exec") | .exec.stdout] | join("") # quoted "query"\n';
    const first = answered(yield* reads.inspectJournal({ entry: -1, yq: original }));
    const next = z.string().parse(first.next);
    const second = answered(yield* reads.inspectJournal({ entry: 1, yq: next }));
    expect(second.value).toBe("B".repeat(4096));
    expect(second.prev).not.toBe(null);
    expect(second.next).toBe(second.last);
    const noncanonical = " " + next;
    const authoredPage = answered(yield* reads.inspectJournal({ entry: 1, yq: noncanonical }));
    expect(authoredPage).toEqual({ value: second.value, next: null, prev: null, last: null });
    events.push(diagnosticEvent({ exitCode: 0, stdout: "D".repeat(4096), stderr: "" }));
    expect(answered(yield* reads.inspectJournal({ entry: 1, yq: "null" })).value).toBe(null);
    const grown = answered(yield* reads.inspectJournal({ entry: 1, yq: next }));
    expect(grown.value).toBe(second.value);
    expect(
      answered(yield* reads.inspectJournal({ entry: 1, yq: z.string().parse(grown.last) })).value,
    ).toBe("D".repeat(4096));
    const close = parseDurableEvent(
      JSON.stringify({ type: "close", coroutineId: "root", result: { status: "cancelled" } }),
    );
    if (!close.ok) {
      throw close.error;
    }
    events.push(close.value, ...(yield* savedEvents()).slice(0, 1));
    expect(answered(yield* reads.inspectJournal({ entry: 1, yq: next })).value).toBe(second.value);
    expect((yield* reads.inspectJournal({ entry: -1, yq: next })).ok).toBe(false);
  });

  it("1006 E3/E5: oversized containers refuse and direct channels remain pageable", function* () {
    const events = (yield* savedEvents()).slice(0, 1);
    events.push(diagnosticEvent({ exitCode: 1, stdout: "x".repeat(1024 * 1024 + 1), stderr: "" }));
    const reads = readsOver(projectedOf(events));
    for (const yq of [".", ".records"]) {
      expect(refused(yield* reads.inspectJournal({ entry: 1, yq }))).toContain(
        "narrower yq selection",
      );
    }
    const page = answered(yield* reads.inspectJournal({ entry: 1, yq: ".records[1].exec.stdout" }));
    expect(z.string().parse(page.value)).toHaveLength(4096);
    expect(page.next).not.toBe(null);
    expect(
      answered(yield* reads.inspectJournal({ entry: 1, yq: ".records[1].exec.stderr" })),
    ).toEqual({ value: "", next: null, prev: null, last: null });
    const array = answered(
      yield* reads.inspectJournal({
        entry: 1,
        yq: JSON.stringify(Array.from({ length: 45 }, (_, i) => i)),
      }),
    );
    expect(array.value).toHaveLength(20);
    const middle = answered(
      yield* reads.inspectJournal({ entry: 1, yq: z.string().parse(array.next) }),
    );
    expect(middle.value).toEqual(Array.from({ length: 20 }, (_, i) => i + 20));
    expect(
      answered(yield* reads.inspectJournal({ entry: 1, yq: z.string().parse(middle.last) })).value,
    ).toEqual([40, 41, 42, 43, 44]);
  });

  it("E2: defaults, the tail, and every position outside the text", function* () {
    const model = projectedOf(yield* savedEvents());
    const reads = readsOver(model);
    const source = model.entries[0].source;
    const points = [...source];

    // Source starts at the beginning and takes the default window.
    const whole = answered(yield* reads.inspectSource({ entry: 1 }));
    expect(whole).toMatchObject({ offset: 0, limit: 4096, length: points.length });
    expect(whole.text).toBe(source);

    // Output's omitted offset is the tail; explicit zero is the beginning,
    // which omission cannot express. Entry 2 printed something, so the two
    // windows are different windows.
    const printed = model.entries[1].terminal?.output ?? "";
    expect(printed.length).toBeGreaterThan(8);
    const tail = answered(yield* reads.inspectOutput({ entry: 2, limit: 8 }));
    const start = answered(yield* reads.inspectOutput({ entry: 2, offset: 0, limit: 8 }));
    expect(tail.offset).toBe([...printed].length - 8);
    expect(tail.text).toBe([...printed].slice(-8).join(""));
    expect(start.offset).toBe(0);
    expect(start.text).toBe([...printed].slice(0, 8).join(""));

    // A negative offset counts back from the end of what is there.
    const back = answered(yield* reads.inspectSource({ entry: 1, offset: -5, limit: 5 }));
    expect(back.offset).toBe(points.length - 5);
    expect(back.text).toBe(points.slice(-5).join(""));
    // And one further back than the text is long clamps to the beginning
    // rather than refusing: the last 4096 points of a shorter text is that
    // text.
    const clamped = answered(yield* reads.inspectSource({ entry: 1, offset: -100000 }));
    expect(clamped.offset).toBe(0);
    expect(clamped.text).toBe(source);

    // A positive offset past the end stays where it was asked for, and the
    // window there is empty — which is the truth about that range.
    const beyond = answered(yield* reads.inspectSource({ entry: 1, offset: 100000, limit: 10 }));
    expect(beyond).toMatchObject({ offset: 100000, text: "", next: null });
    expect(beyond.previous).toEqual({ entry: 1, offset: 99990, limit: 10 });

    // A limit larger than the default is a limit: there is no cap of its own,
    // and the span is bounded by the evidence.
    const wide = answered(yield* reads.inspectSource({ entry: 1, limit: 100000 }));
    expect(wide.limit).toBe(100000);
    expect(wide.text).toBe(source);
    expect(wide.next).toBe(null);
  });

  it("E3: a saved sequence is not renumbered, and relative reads sort by it", function* () {
    const events = yield* savedEvents();
    // A copy of those real records with their saved sequences changed: two
    // turns that completed out of order, and a gap where no turn was saved.
    // The file itself is untouched — this is a negative control over records
    // the run genuinely produced.
    const doctored = resequenced(events, [0, 1, 2, 3, 4, 5, 7, 6, 9]);
    const reads = readsOver(projectedOf(doctored));

    // The last turn in canonical sequence order, which is the ninth appended.
    const last = answered(yield* reads.inspectPrompt({ entry: 1, prompt: -1 }));
    expect(last).toMatchObject({ prompt: 10, promptStatus: "failed" });
    expect(last.text).toBe(BALLOT_REPLY);

    // Absolute 8 is the turn whose saved sequence is 7 — the seventh appended
    // — rather than the eighth thing in the list.
    const eighth = answered(yield* reads.inspectPrompt({ entry: 1, prompt: 8 }));
    expect(eighth.text).toBe(PROMPT_REPLIES[6]);
    const seventh = answered(yield* reads.inspectPrompt({ entry: 1, prompt: 7 }));
    expect(seventh.text).toBe(PROMPT_REPLIES[7]);

    // The gap refuses rather than selecting the turn next to it.
    expect(refused(yield* reads.inspectPrompt({ entry: 1, prompt: 9 }))).toContain(
      "saved no prompt 9",
    );
  });

  it("E3: absence, emptiness and a refusal are three different answers", function* () {
    const events = yield* savedEvents();
    const reads = readsOver(projectedOf(events));

    // A completed turn recorded no failure at all, so its error is null — not
    // an empty window, which would say it failed saying nothing.
    const none = answered(yield* reads.inspectPrompt({ entry: 1, prompt: 1, field: "error" }));
    expect(none).toMatchObject({
      promptStatus: "completed",
      text: null,
      offset: 0,
      length: 0,
      previous: null,
      next: null,
    });

    expect(none).not.toHaveProperty("diagnostic");

    // A turn that saved an empty reply answers with the empty string it saved.
    const silent = readsOver(projectedOf(retexted(events, 0, "")));
    const empty = answered(yield* silent.inspectPrompt({ entry: 1, prompt: 1 }));
    expect(empty.text).toBe("");
    expect(empty.length).toBe(0);

    // Evidence that is not there refuses rather than being substituted.
    expect(refused(yield* reads.inspectSource({ entry: 9 }))).toContain("no entry at 9");
    expect(refused(yield* reads.inspectPrompt({ entry: 2, prompt: 1 }))).toContain(
      "saved no agent turns",
    );

    // Selectors are nonzero whole numbers, and a limit is a positive one.
    expect(refused(yield* reads.inspectSource({ entry: 0 }))).toContain("admission number");
    expect(refused(yield* reads.inspectSource({ entry: 1.5 }))).toContain("admission number");
    expect(refused(yield* reads.inspectPrompt({ entry: 1, prompt: 0 }))).toContain(
      "saved sequence",
    );
    expect(refused(yield* reads.inspectPrompt({ entry: 1, prompt: 2.5 }))).toContain(
      "saved sequence",
    );
    expect(refused(yield* reads.inspectPrompt({ entry: 1, field: "notes" }))).toContain(
      '"notes" cannot be read',
    );
    expect(refused(yield* reads.inspectJournal({ entry: 1, yq: "" }))).toContain("nonempty");
    expect(refused(yield* reads.inspectSource({ entry: 1, limit: -3 }))).toContain(
      "positive whole",
    );
    expect(refused(yield* reads.inspectSource({ entry: 1, limit: 2.5 }))).toContain(
      "positive whole",
    );
  });

  it("E3: a refusal is this operation's outcome and the response goes on", function* () {
    const model = projectedOf(yield* savedEvents());
    const asked = fresh();
    const answer = yield* replyThrough(
      "<Output>\n<REPL.Entry.Source entry={9} />\n</Output>\n",
      cold(model),
      asked,
    );
    // The reason is rendered where the read was asked for, and the response
    // finished: a read that could not answer is not the end of a reply.
    expect(rendered(answer)).toContain("no entry at 9");
    expect(asked.began.map((one) => one.component)).toEqual(["REPL.Entry.Source"]);
    expect(asked.settled).toEqual([{ order: 0, ok: false }]);
  });

  it("E4: a cold unfinished entry is readable, and reading it performs nothing", function* () {
    const events = yield* savedEvents();
    const before = yield* until(readFile(fileURLToPath(SAVED)));
    // The prefix that stops immediately before the failed entry's root close,
    // taken as a private copy. The file is never truncated.
    const close = events.findIndex((event) => event.type === "close");
    const prefix = events.slice(0, close);
    const model = projectedOf(prefix);
    expect(model.settled).toBe(false);
    expect(model.entries).toHaveLength(1);

    // No owner is printing anything, so there is nobody this entry could be
    // running in. Every hook that would reach an execution throws.
    const asked = fresh();
    const answer = yield* replyThrough(
      [
        "<REPL.Entry.Journal entry={1} />",
        "<REPL.Entry.Source entry={1} limit={32} />",
        '<REPL.Entry.Prompt entry={1} prompt={9} field="reply" limit={8} />',
        "<REPL.Entry.Output entry={1} />",
        "",
      ].join("\n"),
      cold(model),
      asked,
    );
    // Four pages, none of them captured, so the response declared no output
    // region and rendered none of them into its body.
    expect(answer.ok && answer.value.hasOutput).toBe(false);
    expect(rendered(answer)).not.toContain("open_watch");
    expect(rendered(answer)).not.toContain('"entry"');
    expect(asked.began.map((one) => one.component)).toEqual([
      "REPL.Entry.Journal",
      "REPL.Entry.Source",
      "REPL.Entry.Prompt",
      "REPL.Entry.Output",
    ]);

    // Unfinished rather than running: there is no terminal and no owner.
    expect(observed(asked, 0)).toMatchObject({
      value: {
        entry: 1,
        status: "unfinished",
        failure: null,
        prompts: { completed: 8, failed: 1, cancelled: 0 },
      },
      next: null,
      prev: null,
      last: null,
    });
    // The saved evidence it does hold is there to be read.
    expect(observed(asked, 1)).toMatchObject({ status: "unfinished", length: 817 });
    expect(observed(asked, 2)).toMatchObject({
      status: "unfinished",
      prompt: 9,
      promptStatus: "failed",
    });
    // And the output nobody retained is an empty window rather than an
    // invented one.
    expect(observed(asked, 3)).toMatchObject({
      status: "unfinished",
      text: "",
      length: 0,
      previous: null,
      next: null,
    });

    // Nothing was performed: the file is the file, byte for byte.
    expect(yield* until(readFile(fileURLToPath(SAVED)))).toEqual(before);
  });

  it("E4: only the exact owner is running, and terminal evidence wins", function* () {
    const events = yield* savedEvents();
    const close = events.findIndex((event) => event.type === "close");
    const unfinished = projectedOf(events.slice(0, close));
    const whole = projectedOf(events);

    // The entry this process is printing is the one that is running, and its
    // text is the text this process has observed for it.
    const owned = readsOver(unfinished, { entry: "entry-1", output: "live so far" });
    const running = answered(yield* owned.inspectOutput({ entry: 1 }));
    expect(running).toMatchObject({ status: "running", text: "live so far" });

    // An owner printing a different entry attributes nothing to this one.
    const other = readsOver(unfinished, { entry: "entry-7", output: "live so far" });
    const unattributed = answered(yield* other.inspectOutput({ entry: 1 }));
    expect(unattributed).toMatchObject({ status: "unfinished", text: "", length: 0 });

    // Terminal evidence wins while the task that produced it unwinds: the
    // close is retained, the owner is still named, and the read reports what
    // the entry settled to rather than what the process remembers.
    const settled = readsOver(whole, { entry: "entry-1", output: "live so far" });
    const outcome = answered(yield* settled.inspectOutput({ entry: 1 }));
    expect(outcome).toMatchObject({ status: "failed", text: "", length: 0 });
  });
});

/** The same records, with their saved Prompt sequences replaced in append order. */
function resequenced(
  events: readonly DurableEvent[],
  sequences: readonly number[],
): DurableEvent[] {
  let at = 0;
  return events.map((event) => {
    if (
      event.type !== "yield" ||
      event.description.type !== "agent_prompt" ||
      event.result.status !== "ok" ||
      !isJsonObject(event.result.value)
    ) {
      return event;
    }
    const sequence = sequences[at];
    at += 1;
    if (sequence === undefined) {
      return event;
    }
    return { ...event, result: { status: "ok", value: { ...event.result.value, sequence } } };
  });
}

/** The same records, with the text one saved Prompt streamed replaced. */
function retexted(events: readonly DurableEvent[], ordinal: number, text: string): DurableEvent[] {
  let at = 0;
  return events.map((event) => {
    if (
      event.type !== "yield" ||
      event.description.type !== "agent_prompt" ||
      event.result.status !== "ok" ||
      !isJsonObject(event.result.value)
    ) {
      return event;
    }
    const held = at;
    at += 1;
    if (held !== ordinal) {
      return event;
    }
    return { ...event, result: { status: "ok", value: { ...event.result.value, text } } };
  });
}

describe("ImportAsset captured response admission", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("A1: validates both operands and refuses paired and extra props before work", function* () {
    for (const source of [
      '<REPL.ImportAsset destination="assets/a" />',
      '<REPL.ImportAsset source="/a" />',
      '<REPL.ImportAsset source="" destination="assets/a" />',
      '<REPL.ImportAsset source="/a" destination="assets/a" replace={true} />',
      '<REPL.ImportAsset source="/a" destination="assets/a">body</REPL.ImportAsset>',
    ]) {
      const asked = fresh();
      expect((yield* reply(source, asked)).ok).toBe(false);
      expect(asked.requests).toEqual([]);
    }
    const asked = fresh();
    expect(
      (yield* reply('<REPL.ImportAsset source="/a ü" destination="assets/a ü" />', asked)).ok,
    ).toBe(true);
    expect(asked.requests).toEqual(["importAsset"]);
    expect(asked.began).toEqual([
      { component: "REPL.ImportAsset", arguments: { source: "/a ü", destination: "assets/a ü" } },
    ]);
    expect(asked.settled[0]?.observed).toBe("assets/a ü");
    const surface = responseSurface(ceilingFor(fresh())).find(
      (one) => one.name === "REPL.ImportAsset",
    );
    expect(surface).toMatchObject({
      form: "self-closing",
      effect: "write",
      props: ["source", "destination"],
      designated: true,
    });
  });
});

describe("1113: response admission stays bounded", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const source of [
    '<File path="sentinel">wrong</File>',
    '<Glob include={["**/*"]} as="paths" />',
    '<REPL.AssetDir><File path="mock.html" /></REPL.AssetDir>',
    '<REPL.ComponentDir><File path="Greeting.md">wrong</File></REPL.ComponentDir>',
    "```sh exec\nprintf wrong\n```",
    "```js eval\nconst wrong = true;\n```",
  ]) {
    it(`1113: refuses direct response source ${JSON.stringify(source)} before controls`, function* () {
      const asked = fresh();
      const result = yield* reply(
        "<REPL.EntryInput>must not fill</REPL.EntryInput>\n" + source,
        asked,
      );
      expect(refusal(result).length).toBeGreaterThan(0);
      expect(asked.requests).toEqual([]);
      expect(asked.began).toEqual([]);
    });
  }
});

describe("1113: response Cwd is ordinary text", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("1113: renders and captures without becoming designated feedback", function* () {
    yield* API.Env.around(
      {
        *cwd() {
          return "/selected/project";
        },
      },
      { at: "min" },
    );
    yield* Permissions.around({ files: () => false });
    const asked = fresh();
    expect(
      rendered(yield* reply('<Cwd as="directory" /><Output>{directory}|<Cwd /></Output>', asked)),
    ).toBe("/selected/project|/selected/project");
    expect(asked.requests).toEqual([]);
    expect(asked.began).toEqual([]);
    expect(responseSurface(ceilingFor(asked)).filter((entry) => entry.name === "Cwd")).toEqual([
      {
        name: "Cwd",
        effect: "read",
        form: "self-closing",
        props: [],
        requiresCapture: false,
        designated: false,
      },
    ]);
  });
});

describe("1440: source launch context", () => {
  it("requires the original directory only for a cwd-relative runtime operand", function* () {
    const launch = "/original launch";
    expect(requiredRuntimeDirectory(["--conditions=example"], launch)).toBeUndefined();
    expect(requiredRuntimeDirectory(["--require=fs"], launch)).toBeUndefined();
    expect(requiredRuntimeDirectory(["--import", "node:fs/promises"], launch)).toBeUndefined();
    expect(requiredRuntimeDirectory(["--experimental-config-file=fs"], launch)).toBe(launch);
    expect(
      requiredRuntimeDirectory(["--require", "/absolute host/loader.cjs"], launch),
    ).toBeUndefined();
    expect(requiredRuntimeDirectory(["--import=./relative loader.mjs"], launch)).toBe(launch);
    expect(requiredRuntimeDirectory(["--preload", "./relative loader.ts"], launch)).toBe(launch);
  });

  it("retains a trailing space in a source checkout and reports its revision and changes", function* () {
    const temp = yield* useTempDirectory("1440-git-root-");
    const checkout = temp + "/source checkout ";
    const git = (args: string) => runShell(`git -C ${shellQuote(checkout)} ${args}`).expect();
    yield* runShell(`mkdir ${shellQuote(checkout)}`).expect();
    yield* git("init");
    const entrypoint = checkout + "/entry.ts";
    yield* runShell(`touch ${shellQuote(entrypoint)}`).expect();
    yield* git("add entry.ts");
    yield* git("-c user.name=Fixture -c user.email=fixture@example.com commit -m seed");
    const revision = (yield* git("rev-parse HEAD")).stdout.trim();
    const root = (yield* git("rev-parse --show-toplevel")).stdout.replace(/\n$/, "");
    expect(root.endsWith("/source checkout ")).toBe(true);
    yield* runShell(`touch ${shellQuote(checkout + "/untracked")}`).expect();
    expect(yield* readSourceCheckout(entrypoint)).toEqual({
      root,
      revision,
      changes: "present",
    });
  });
});
