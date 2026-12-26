import {
  turnUsage,
  turnUsageInDetails,
  turnUsageSummary,
  usageSummary,
  type ReplUsage,
} from "../src/repl/usage.ts";
import { scoped, spawn, suspend, withResolvers } from "effection";
import { InMemoryStream } from "@executablemd/durable-streams";
import {
  legacyOwners,
  OWNER_ENTRY,
  OWNER_FIELD,
  ownerRun,
} from "./fixtures/repl/source-ownership.ts";
/**
 * What the REPL knows, and where it learned it (#848 M1, M2).
 *
 * Every journal here is produced by really executing the reference entry, so
 * what is under test is the projector against the vocabulary the current runtime
 * writes. The negative controls doctor that real journal one member at a time:
 * a history this slice forbids, a payload that will not read, and an owning
 * source position removed or pointed somewhere else. Each has to come back as
 * `Err` with no model at all, because a model built from a guess would show a
 * binding in a scope that never published it.
 */

import { captureTestJournal } from "@executablemd/test-support/failure-journal";
import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { Component, useTempFileCompiler } from "@executablemd/core";
import { parseDurableEvent, serializeDurableEvent } from "@executablemd/durable-streams";
import type { DurableEvent, Json } from "@executablemd/durable-streams";

import { ENTRY_SCOPE, projectRepl } from "../src/repl/model.ts";
import type { ReplModel, ReplScope } from "../src/repl/model.ts";
import {
  agentReferenceEvents,
  answering,
  REFERENCE_ANSWER,
  referenceEvents,
  runReference,
} from "./fixtures/repl/reference.ts";

/** The projected model, or a failure the test reports instead of asserting past. */
function projected(events: readonly DurableEvent[], selection?: string): ReplModel {
  const result = projectRepl(events, selection);
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

/**
 * The root scope of the one entry a one-entry journal projects.
 *
 * Read off `entries` at the public boundary, which is where this suite's assertions
 * now lives: every journal here holds one entry, and what these assertions are
 * about is what that entry holds rather than how many the collection can hold.
 */
function only(model: ReplModel): ReplScope | undefined {
  return model.entries[0]?.scope;
}

/** The refusal a doctored journal produced, or a failure naming what passed. */
function refusal(events: readonly DurableEvent[], selection?: string): string {
  const result = projectRepl(events, selection);
  if (result.ok) {
    throw new Error("the projection accepted a journal it must refuse");
  }
  return result.error.message;
}

/** The same journal, through the protocol's own text form. */
function copied(events: readonly DurableEvent[]): DurableEvent[] {
  return events.map((event) => {
    const parsed = parseDurableEvent(serializeDurableEvent(event));
    if (!parsed.ok) {
      throw parsed.error;
    }
    return parsed.value;
  });
}

/**
 * Every object and array reachable from a value, itself included.
 *
 * The whole graph rather than the top level, because the value a projection is
 * tempted to freeze in place is nested several members down inside a recorded
 * result.
 */
function reachable(value: unknown, seen: Set<object> = new Set()): object[] {
  if (value === null || typeof value !== "object" || seen.has(value)) {
    return [];
  }
  seen.add(value);
  const found: object[] = [value];
  for (const member of Object.values(value)) {
    found.push(...reachable(member, seen));
  }
  return found;
}

/** The mutable `plan` object one recorded evaluation published. */
function publishedPlan(events: readonly DurableEvent[]): { [key: string]: Json } {
  const event = events[indexOfType(events, "eval")];
  if (event.type !== "yield" || event.result.status !== "ok") {
    throw new Error("the reference journal records one successful evaluation");
  }
  const holder = asObject(event.result.value);
  return asObject(asObject(holder["value"])["plan"]);
}

function asObject(value: Json | undefined): { [key: string]: Json } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("the reference journal records this member as an object");
  }
  return value;
}

/** One scope's child by key, or a failure naming what the scope holds instead. */
function child(scope: ReplScope, key: string): ReplScope {
  const found = scope.scopes.find((candidate) => candidate.key === key);
  if (found === undefined) {
    throw new Error(`${scope.key} holds ${scope.scopes.map((one) => one.key).join(", ")}`);
  }
  return found;
}

function binding(scope: ReplScope, name: string): Json {
  const found = scope.bindings.find((candidate) => candidate.name === name);
  if (found === undefined) {
    throw new Error(`${scope.key} publishes ${scope.bindings.map((one) => one.name).join(", ")}`);
  }
  return found.value;
}

/** Every event's marker, in append order, as the projector derives them. */
function markers(events: readonly DurableEvent[]): string[] {
  const ordinals = new Map<string, number>();
  return events.map((event) => {
    if (event.type === "close") {
      return `close:${event.coroutineId}`;
    }
    const ordinal = ordinals.get(event.coroutineId) ?? 0;
    ordinals.set(event.coroutineId, ordinal + 1);
    return `yield:${event.coroutineId}:${ordinal}`;
  });
}

/** The index of the first event whose description has this type. */
function indexOfType(events: readonly DurableEvent[], type: string): number {
  const at = events.findIndex((event) => event.type === "yield" && event.description.type === type);
  if (at === -1) {
    throw new Error(`the reference journal records no ${type}`);
  }
  return at;
}

/** The same journal with one yield's description changed. */
function withDescription(
  events: readonly DurableEvent[],
  at: number,
  change: (description: { [key: string]: Json }) => { [key: string]: Json },
): DurableEvent[] {
  return events.map((event, index) => {
    if (index !== at || event.type !== "yield") {
      return event;
    }
    const changed = change({ ...event.description });
    if (typeof changed.type !== "string" || typeof changed.name !== "string") {
      throw new Error("a doctored description keeps its identity");
    }
    return { ...event, description: { ...changed, type: changed.type, name: changed.name } };
  });
}

/** The same journal with one yield's recorded value replaced. */
function withValue(events: readonly DurableEvent[], at: number, value: Json): DurableEvent[] {
  return events.map((event, index) =>
    index === at && event.type === "yield" ? { ...event, result: { status: "ok", value } } : event,
  );
}

describe("REPL model: what one journal projects", () => {
  beforeAll(() => useTempFileCompiler());

  it("M1: projects an empty journal as an execution with no entry", function* () {
    const model = projected([]);

    expect(model.entries).toEqual([]);
    expect(model.settled).toBe(false);
    expect(model.terminal).toBe(undefined);
    expect(model.transcript).toEqual([]);
    expect(model.checkpoints).toEqual([]);
    expect(model.head).toBe(true);
  });

  it("M2: projects the reference entry into the documented scopes", function* () {
    const events = yield* referenceEvents();
    const model = projected(events);
    const entry = only(model);
    if (entry === undefined) {
      throw new Error("the reference journal admits an entry");
    }

    expect(entry.key).toBe(ENTRY_SCOPE);
    expect(entry.kind).toBe("entry");
    expect(entry.path).toBe("<eval>");
    expect(entry.source).toContain('<Elicit as="response">');

    expect(binding(entry, "plan")).toEqual({ title: "Ship the REPL", steps: 2 });
    expect(binding(entry, "summarySource")).toBe(
      '<Json value={{"title":"Ship the REPL","steps":2}} />',
    );

    const nested = child(entry, "Checklist-1");
    expect(nested.kind).toBe("component");
    expect(nested.name).toBe("Checklist");
    expect(nested.path.endsWith("Checklist.md")).toBe(true);
    expect(nested.source).toContain("{props.steps} steps remain.");
    expect(nested.position?.line).toBe(6);

    const generated = child(entry, "generated-1");
    expect(generated.kind).toBe("generated");
    expect(generated.source).toBe('<Json value={{"title":"Ship the REPL","steps":2}} />');
    expect(generated.position?.line).toBe(10);

    expect(entry.generated).toHaveLength(1);
    expect(entry.generated[0].decision).toBe("admitted");

    expect(entry.elicitations).toHaveLength(1);
    expect(entry.elicitations[0].answer).toEqual(REFERENCE_ANSWER);
    expect(entry.elicitations[0].location).toBe("<eval>:12:1");
    expect(entry.elicitations[0].schema).toEqual({
      type: "object",
      properties: {
        decision: {
          type: "string",
          title: "Decision",
          oneOf: [
            { const: "approve", title: "approve" },
            { const: "decline", title: "decline" },
          ],
        },
      },
      required: ["decision"],
      additionalProperties: false,
    });

    expect(model.settled).toBe(true);
    expect(model.terminal?.status).toBe("ok");
    expect(model.terminal?.output).toContain("Decision: approve");
  });

  it("M1: deep-freezes the model and reprojects the same journal identically", function* () {
    const events = yield* referenceEvents();
    const model = projected(events);
    const entry = only(model);
    if (entry === undefined) {
      throw new Error("the reference journal admits an entry");
    }

    expect(Object.isFrozen(model)).toBe(true);
    expect(Object.isFrozen(entry)).toBe(true);
    expect(Object.isFrozen(entry.bindings)).toBe(true);
    expect(Object.isFrozen(entry.scopes)).toBe(true);
    expect(Object.isFrozen(model.transcript)).toBe(true);
    expect(Object.isFrozen(binding(entry, "plan"))).toBe(true);
    expect(() => {
      Object.assign(entry, { source: "" });
    }).toThrow();

    // Reprojected from the journal's own text form, so nothing a first reading
    // computed can be what the second one is agreeing with.
    expect(projected(copied(events))).toEqual(model);
  });

  it("M3: holds only frozen copies, and leaves the events exactly as they were", function* () {
    const events = yield* referenceEvents();
    const written = events.map((event) => serializeDurableEvent(event));
    const graph = reachable(events);

    // The events start out ordinary mutable data, which is what makes the
    // assertions after the projection mean anything at all.
    expect(graph.length).toBeGreaterThan(20);
    expect(graph.filter((member) => Object.isFrozen(member))).toEqual([]);

    const model = projected(events);
    const entry = only(model);
    if (entry === undefined) {
      throw new Error("the reference journal admits an entry");
    }

    // Everything the model reaches is frozen, all the way down — a component
    // that is handed a value cannot change what every other reader sees.
    const held = reachable(model);
    expect(held.length).toBeGreaterThan(20);
    expect(held.filter((member) => !Object.isFrozen(member))).toEqual([]);

    // And none of it is an object the events still hold. Sharing one would make
    // the two claims either side of this a single claim about one graph.
    const borrowed = new Set(graph);
    expect(held.filter((member) => borrowed.has(member))).toEqual([]);

    // Reading a history is not a way of changing it. Freezing a value in place
    // would make the caller's own events immutable as a side effect of having
    // been looked at.
    expect(graph.filter((member) => Object.isFrozen(member))).toEqual([]);
    expect(events.map((event) => serializeDurableEvent(event))).toEqual(written);

    // The copy is what the model retains, so what the caller does to its events
    // afterwards cannot change what a reader is looking at.
    const plan = publishedPlan(events);
    expect(binding(entry, "plan")).not.toBe(plan);
    plan.title = "Something else";
    expect(binding(entry, "plan")).toEqual({ title: "Ship the REPL", steps: 2 });
    expect(Object.isFrozen(plan)).toBe(false);
  });

  it("M1: a selected prefix shows only what that prefix admitted", function* () {
    const events = yield* referenceEvents();
    const spelling = markers(events);
    const admission = indexOfType(events, "generated_xmd");

    const before = projected(events, spelling[admission - 1]);
    const after = projected(events, spelling[admission]);
    const entryBefore = only(before);
    const entryAfter = only(after);
    if (entryBefore === undefined || entryAfter === undefined) {
      throw new Error("both prefixes admit the entry");
    }

    expect(before.head).toBe(false);
    expect(before.settled).toBe(false);
    expect(before.terminal).toBe(undefined);
    expect(entryBefore.generated).toEqual([]);
    expect(entryBefore.scopes.map((scope) => scope.key)).toEqual(["Checklist-1"]);
    expect(entryBefore.elicitations).toEqual([]);

    expect(entryAfter.scopes.map((scope) => scope.key)).toEqual(["Checklist-1", "generated-1"]);
    expect(entryAfter.elicitations).toEqual([]);
    expect(after.settled).toBe(false);

    // The head is still the head: selecting a prefix reads the file, it does not
    // shorten it.
    expect(projected(events).settled).toBe(true);
  });

  it("M1: offers a checkpoint for each selectable position, in append order", function* () {
    const events = yield* referenceEvents();
    const model = projected(events);

    expect(model.checkpoints.map((checkpoint) => checkpoint.kind)).toEqual([
      "entry",
      "binding",
      "scope",
      "generated",
      "elicit",
      "terminal",
    ]);
    for (const checkpoint of model.checkpoints) {
      expect(projected(events, checkpoint.marker).selection).toBe(checkpoint.marker);
    }
  });
});

describe("REPL model: the histories it refuses", () => {
  beforeAll(() => useTempFileCompiler());

  it("M1: refuses a marker this journal does not hold, rather than showing the head", function* () {
    const events = yield* referenceEvents();

    expect(refusal(events, "yield:root:99")).toContain("not in this journal");
    expect(refusal(events, "close:child")).toContain("not in this journal");
    expect(refusal(events, "")).toContain("not in this journal");
    expect(refusal([], "yield:root:0")).toContain("not in this journal");
  });

  it("M1: refuses work outside an entry boundary, and a repeated close", function* () {
    const events = yield* referenceEvents();

    // Work that belongs to no entry: past this entry's outcome and before any
    // next admission. A *second admission* there is an entry rather than
    // damage, which `repl-entries.test.ts` owns.
    expect(refusal([...events, events[1]])).toContain("after the entry settled");
    expect(refusal([events[0], ...events])).toContain("a second entry");
    expect(refusal([...events, events[events.length - 1]])).toContain("records");
    expect(refusal(events.slice(1))).toContain("before it admitted its entry");
  });

  it("M1: refuses a payload it cannot read, and exposes no partial model", function* () {
    const events = yield* referenceEvents();

    expect(refusal(withValue(events, 0, "not a selection"))).toContain(
      "entry's recorded source cannot be read",
    );
    expect(refusal(withValue(events, indexOfType(events, "eval"), { value: 3 }))).toContain(
      "published values cannot be read",
    );
    expect(
      refusal(withValue(events, indexOfType(events, "generated_xmd"), { decision: "maybe" })),
    ).toContain("generated fragment cannot be read");
    expect(
      refusal(
        events.map((event) =>
          event.type === "close" && event.coroutineId === "root"
            ? { ...event, result: { status: "ok", value: { status: "ok" } } }
            : event,
        ),
      ),
    ).toContain("recorded outcome of this entry cannot be read");

    const projection = projectRepl(withValue(events, 0, "not a selection"));
    expect(projection.ok).toBe(false);
    expect("value" in projection).toBe(false);
  });

  it("M2: refuses an owning source position that was removed or points elsewhere", function* () {
    const events = yield* referenceEvents();

    for (const type of ["eval", "import_component", "generated_xmd", "elicit"]) {
      const at =
        type === "import_component"
          ? indexOfType(events.slice(1), type) + 1
          : indexOfType(events, type);
      const removed = withDescription(events, at, (description) => {
        delete description["executablemd.source-position"];
        return description;
      });
      expect(refusal(removed)).toContain("recorded without the source position");

      const elsewhere = withDescription(events, at, (description) => ({
        ...description,
        "executablemd.source-position": {
          path: "somewhere-else.md",
          offset: 0,
          line: 1,
          column: 1,
        },
      }));
      expect(refusal(elsewhere)).toContain("different source");
    }
  });

  it("M2: refuses a source position that will not read at all", function* () {
    const events = yield* referenceEvents();
    const at = indexOfType(events, "elicit");

    const corrupted = withDescription(events, at, (description) => ({
      ...description,
      "executablemd.source-position": { path: "<eval>", offset: -1, line: 0, column: 0 },
    }));

    expect(refusal(corrupted)).toContain("cannot read");
  });

  it("E1: refuses an answered question that retains no schema", function* () {
    const events = yield* referenceEvents();
    const at = indexOfType(events, "elicit");

    const stripped = withDescription(events, at, (description) => {
      delete description["executablemd.elicitation-schema"];
      return description;
    });

    expect(refusal(stripped)).toContain("does not retain the schema");
  });

  const rejectedAnswer = "E1: a refused answer leaves no answered question in the projection";
  it(rejectedAnswer, () =>
    captureTestJournal(
      { owner: "packages/cli/tests/repl-model.test.ts", name: rejectedAnswer },
      "<eval>",
      function* (stream) {
        const run = yield* runReference(answering({ decision: "maybe" }), stream);
        const model = projected(run.events);

        expect(run.asked).toHaveLength(1);
        expect(only(model)?.elicitations).toEqual([]);
        expect(model.transcript.some((row) => row.kind === "elicit")).toBe(false);
      },
    ),
  );
});

/**
 * The Agent conversations one journal projects (#854 M1, M2, M3).
 *
 * The journal comes from a real run of the Agent reference entry, so what these
 * assert is the projector against the Prompt records the current runtime
 * writes. The negative controls doctor that real journal one member at a time:
 * a sequence that disagrees with append order, a record that will not read, an
 * audit that will not read, and an owning position removed or pointed
 * elsewhere.
 */

/** The index of the nth `agent_prompt` yield, in append order. */
function promptAt(events: readonly DurableEvent[], ordinal: number): number {
  const found = events.flatMap((event, index) =>
    event.type === "yield" && event.description.type === "agent_prompt" ? [index] : [],
  );
  if (found[ordinal] === undefined) {
    throw new Error(`the Agent reference journal records ${found.length} prompts`);
  }
  return found[ordinal];
}

/** The durable record one `agent_prompt` yield holds. */
function promptValue(events: readonly DurableEvent[], at: number): { [key: string]: Json } {
  const event = events[at];
  if (event.type !== "yield" || event.result.status !== "ok") {
    throw new Error("this event records no successful prompt");
  }
  return asObject(event.result.value);
}

/** The same journal with one prompt record's members changed. */
function withPrompt(
  events: readonly DurableEvent[],
  ordinal: number,
  change: (record: { [key: string]: Json }) => { [key: string]: Json },
): DurableEvent[] {
  const at = promptAt(events, ordinal);
  return withValue(events, at, change({ ...promptValue(events, at) }));
}

describe("REPL model: the Agent conversations it projects", () => {
  beforeAll(() => useTempFileCompiler());

  it("projects detached usage and selects only one retained view per Prompt", function* () {
    const events = yield* agentReferenceEvents();
    const response: Record<string, Json> = {
      source: "response",
      scope: "last-request",
      kind: "tokens",
      counter: "snapshot",
    };
    const quota: Record<string, Json> = { ...response, source: "quota-total" };
    const tokens = (fields: Record<string, Json>): Json => fields;
    const coverage = {
      finalReport: "received",
      outerPrompt: "partial",
      limitations: ["codex-last-request-only"],
    };
    const provenance = { host: "deno-source", xmd: {}, runtime: {}, adapter: {} };
    const mixed = withPrompt(events, 0, (record) => ({
      ...record,
      usage: {
        provenance,
        coverage,
        readings: [
          { ...response, tokens: tokens({ inputTokens: 400, outputTokens: 25 }) },
          { ...quota, tokens: tokens({ inputTokens: 900, outputTokens: 55 }) },
          { ...quota, source: "quota-model", tokens: tokens({ inputTokens: 800 }) },
          {
            ...response,
            tokens: tokens({ inputTokens: 0, cachedReadTokens: 700, thoughtTokens: 80 }),
          },
        ] satisfies Json[],
      },
    }));
    const failed = withPrompt(mixed, 3, (record) => ({
      ...record,
      usage: {
        provenance,
        coverage,
        readings: [
          { ...response, tokens: { inputTokens: 100, outputTokens: 20 } },
          { ...response, tokens: null },
          { ...quota, tokens: { inputTokens: 12, outputTokens: 3 } },
        ] satisfies Json[],
      },
    }));
    const model = projected(failed);
    const [first, , , last] = model.turns;
    expect(turnUsage(first.usage)).toBe("↓ 0+ ↑ ?");
    expect(Object.isFrozen(first.usage?.readings)).toBe(true);
    const reading = first.usage?.readings[3];
    expect(reading?.kind === "tokens" && Object.isFrozen(reading.tokens)).toBe(true);
    expect(last.status).toBe("failed");
    expect(usageSummary(model.turns, "Entry agents")).toBe(
      "Entry agents · ↓ 12+ ↑ 3+ · partial (last request) · 2 turns unavailable",
    );
  });

  it("marks which counts are exact, incomplete and unknown", function* () {
    const reports = (
      outerPrompt: "verified" | "partial" | "unknown",
      tokens: { inputTokens?: number; outputTokens?: number; totalTokens?: number },
    ) => ({
      usage: {
        readings: [
          { source: "response", scope: "main-loop", kind: "tokens", counter: "turn-total", tokens },
        ],
        coverage: { finalReport: "received", outerPrompt, limitations: [] },
      } as const,
    });
    const exact = reports("verified", { inputTokens: 123, outputTokens: 245 });
    const zero = reports("verified", { inputTokens: 0, outputTokens: 0 });
    const partial = reports("partial", { inputTokens: 819, outputTokens: 415 });
    const unsure = reports("unknown", { inputTokens: 1200, outputTokens: 180 });
    const outputOnly = reports("verified", { outputTokens: 6 });
    expect([exact, zero, partial, unsure, outputOnly].map((one) => turnUsage(one.usage))).toEqual([
      "↓ 123 ↑ 245",
      "↓ 0 ↑ 0",
      "↓ 819+ ↑ 415+",
      "↓ 1,200? ↑ 180?",
      "↓ ? ↑ 6",
    ]);
    expect(turnUsage(reports("partial", { totalTokens: 900 }).usage)).toBe("900+ reported total");
    expect(turnUsage(undefined)).toBe("Usage unavailable");

    expect(usageSummary([exact, zero], "Total")).toBe("Total · ↓ 123 ↑ 245");
    expect(usageSummary([exact, partial], "Total")).toBe("Total · ↓ 942+ ↑ 660+");
    expect(usageSummary([exact, outputOnly], "Total")).toBe("Total · ↓ 123+ ↑ 251");
    expect(usageSummary([exact, {}], "Total")).toBe("Total · ↓ 123+ ↑ 245+ · 1 turn unavailable");
    expect(usageSummary([exact, unsure], "Total")).toBe("Total · ↓ 1,323? ↑ 425?");
    expect(usageSummary([{}], "Total")).toBe("Total · Usage unavailable · 1 turn unavailable");
  });

  it("says that a final report is missing in a turn's details and not in its summary", function* () {
    const without = (
      outerPrompt: "partial" | "unknown",
      readings: ReplUsage["readings"],
    ): ReplUsage => ({
      readings,
      coverage: { finalReport: "unavailable", outerPrompt, limitations: [] },
    });
    const counted = without("partial", [
      {
        source: "response",
        scope: "main-loop",
        kind: "tokens",
        counter: "turn-total",
        tokens: { inputTokens: 819, outputTokens: 415 },
      },
    ]);
    const silent = without("unknown", []);
    const cases = [counted, silent, undefined];
    expect(cases.map((one) => turnUsageSummary(one))).toEqual([
      "↓ 819+ ↑ 415+",
      "Usage unavailable",
      "Usage unavailable",
    ]);
    expect(cases.map((one) => turnUsageInDetails(one))).toEqual([
      "↓ 819+ ↑ 415+ · final report unavailable",
      "Usage unavailable · final report unavailable",
      "Usage unavailable",
    ]);
    // The Sidekick conversation keeps one line for both.
    expect(cases.map((one) => turnUsage(one))).toEqual([
      "↓ 819+ ↑ 415+",
      "Usage unavailable · final report unavailable",
      "Usage unavailable",
    ]);
  });

  it("M1: projects each retained Prompt as one turn owned by its exact scope", function* () {
    const events = yield* agentReferenceEvents();
    const model = projected(events);

    expect(model.turns.map((turn) => turn.input)).toEqual([
      "draft the plan",
      "check the plan",
      "run the build",
      "refuse: nothing to do",
    ]);
    expect(model.turns.map((turn) => turn.sequence)).toEqual([0, 1, 2, 3]);
    expect(model.turns.map((turn) => turn.agent)).toEqual([
      "planner",
      "builder",
      "planner",
      "planner",
    ]);
    // Every turn belongs to the one scope whose source it was written in, at
    // the exact position the record retained.
    expect(model.turns.map((turn) => turn.scope)).toEqual([
      ENTRY_SCOPE,
      ENTRY_SCOPE,
      ENTRY_SCOPE,
      ENTRY_SCOPE,
    ]);
    expect(model.turns.map((turn) => turn.position.line)).toEqual([6, 10, 14, 19]);
    expect(model.turns.map((turn) => turn.position.path)).toEqual([
      "<eval>",
      "<eval>",
      "<eval>",
      "<eval>",
    ]);

    const [drafted, , built, refused] = model.turns;
    expect(drafted.status).toBe("completed");
    expect(drafted.text).toBe("[draft the plan]");
    expect(drafted.name).toBe("prompt:<eval>:6:1#0");
    expect(drafted.failure).toBe(undefined);
    expect(built.permissions).toEqual([
      {
        toolCallId: "call-build",
        title: "Run npm build",
        kind: "execute",
        options: [
          { optionId: "allow", name: "Allow once", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
        outcome: "selected",
        selected: "deny",
      },
    ]);
    // The agent's own argument text was never durable, so it is not here to be
    // shown either.
    expect(JSON.stringify(built)).not.toContain("npm run build");
    expect(refused.status).toBe("failed");
    expect(refused.failure).toBe("this provider has nothing to run that on");
    expect(refused.text).toBe("");
  });

  it("E3: one record per saved event, with each one's semantic outcome", function* () {
    const events = yield* agentReferenceEvents();
    const spelling = markers(events);
    const model = projected(events);
    const entry = model.entries[0];
    if (entry === undefined) {
      throw new Error("the agent reference journal admits an entry");
    }

    // One row per event, in append order, the admission and the root close
    // included. A transcript is a presentation and leaves effects out; this is
    // the file.
    expect(entry.records).toHaveLength(events.length);
    expect(entry.records.map((record) => record.marker)).toEqual(spelling);
    expect(entry.records[0]).toEqual({
      marker: spelling[0],
      type: "import_component",
      name: "__root__",
      status: "ok",
      position: undefined,
      prompt: undefined,
      agent: undefined,
    });

    // A saved Prompt's row carries its absolute number, which is its retained
    // sequence plus one, and its own agent.
    const prompts = entry.records.filter((record) => record.type === "agent_prompt");
    expect(prompts.map((record) => record.prompt)).toEqual([1, 2, 3, 4]);
    expect(prompts.map((record) => record.agent)).toEqual([
      "planner",
      "builder",
      "planner",
      "planner",
    ]);
    expect(prompts.map((record) => record.position?.line)).toEqual([6, 10, 14, 19]);

    // The fourth turn failed, and its protocol wrapper says `ok`: a record is
    // how the journal retained the turn, and the turn is what failed. Reading
    // the wrapper would promote it into an execution that succeeded.
    const refused = prompts[3];
    const wrapper = events[spelling.indexOf(refused.marker)];
    expect(wrapper.result.status).toBe("ok");
    expect(refused.status).toBe("failed");
    expect(prompts.slice(0, 3).map((record) => record.status)).toEqual([
      "completed",
      "completed",
      "completed",
    ]);

    // The root close reports the outcome of the entry rather than the protocol
    // status of its close, and names no prompt, agent or position.
    const close = entry.records[entry.records.length - 1];
    expect(close).toEqual({
      marker: "close:root",
      type: "close",
      name: undefined,
      status: "completed",
      position: undefined,
      prompt: undefined,
      agent: undefined,
    });

    // Metadata and nothing else: no reply, no request, no recorded result and
    // no retained payload travels on a row.
    const written = JSON.stringify(entry.records);
    expect(written).not.toContain("[draft the plan]");
    expect(written).not.toContain("draft the plan");
    expect(written).not.toContain("this provider has nothing to run that on");

    // Detached and frozen with the rest of the reading.
    expect(Object.isFrozen(entry.records)).toBe(true);
    expect(reachable(entry.records).filter((member) => !Object.isFrozen(member))).toEqual([]);
  });

  it("M1: groups conversations by session key and by nothing else", function* () {
    const events = yield* agentReferenceEvents();
    const model = projected(events);

    // Two different agents talking in one conversation are one conversation,
    // and one agent talking in two is two.
    expect(model.sessions.map((session) => session.sessionKey)).toEqual([
      "stub:review",
      "stub:build",
    ]);
    expect(model.sessions[0].turns.map((turn) => turn.agent)).toEqual(["planner", "builder"]);
    expect(model.sessions[1].turns.map((turn) => turn.agent)).toEqual(["planner"]);

    // The turn that reached no provider has no key, so it joins nothing — and
    // it is still in the chronology, which is where every turn is.
    const unassigned = model.turns.filter((turn) => turn.sessionKey.length === 0);
    expect(unassigned.map((turn) => turn.input)).toEqual(["refuse: nothing to do"]);
    expect(model.sessions.flatMap((session) => session.turns)).not.toContain(unassigned[0]);
  });

  it("M1: orders the chronology by sequence where append order disagrees", function* () {
    const events = yield* agentReferenceEvents();
    // The two turns swap the order they ran in, keeping the order they were
    // appended in. A projector reading append order cannot tell the difference.
    const swapped = withPrompt(
      withPrompt(events, 0, (record) => ({ ...record, sequence: 2 })),
      2,
      (record) => ({ ...record, sequence: 0 }),
    );
    const model = projected(swapped);

    expect(model.turns.map((turn) => turn.input)).toEqual([
      "run the build",
      "check the plan",
      "draft the plan",
      "refuse: nothing to do",
    ]);
    // A conversation appears where its earliest turn now appears, and its own
    // turns keep sequence order too.
    expect(model.sessions.map((session) => session.sessionKey)).toEqual([
      "stub:build",
      "stub:review",
    ]);
    expect(model.sessions[1].turns.map((turn) => turn.input)).toEqual([
      "check the plan",
      "draft the plan",
    ]);
    // Checkpoints are positions in the file, so they stay in append order.
    expect(model.checkpoints.filter((checkpoint) => checkpoint.kind === "agent")).toHaveLength(4);
  });

  it("M1: settlement contributes one semantic transcript row and checkpoint", function* () {
    const events = yield* agentReferenceEvents();
    const model = projected(events);

    expect(
      model.checkpoints.filter((checkpoint) => checkpoint.kind === "agent").map((one) => one.label),
    ).toEqual([
      "Agent prompt completed",
      "Agent prompt completed",
      "Agent prompt completed",
      "Agent prompt failed",
    ]);
    const rows = model.transcript.filter((row) => row.kind === "agent");
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => (row.kind === "agent" ? row.scope : ""))).toEqual([
      ENTRY_SCOPE,
      ENTRY_SCOPE,
      ENTRY_SCOPE,
      ENTRY_SCOPE,
    ]);
    // A label, not a record dump: nothing a reader has to be shown is spelled
    // out twice, and the prompt's own text is not in it.
    for (const checkpoint of model.checkpoints) {
      expect(checkpoint.label).not.toContain("draft the plan");
    }
  });

  it("M3: one retained turn is one object, however it is reached", function* () {
    const events = yield* agentReferenceEvents();
    const model = projected(events);
    const built = model.turns[2];

    expect(model.sessions[1].turns[0]).toBe(built);
    const row = model.transcript.find((entry) => entry.kind === "agent" && entry.turn === built);
    expect(row).toBeDefined();
    // Not a clone that happens to be equal: two readings of one turn would let
    // one of them go stale while the other did not.
    expect(model.sessions[1].turns[0]).toBe(model.turns[2]);
  });

  it("M3: Agent values are frozen copies, and the events come out unchanged", function* () {
    const events = yield* agentReferenceEvents();
    const written = events.map((event) => serializeDurableEvent(event));
    const graph = reachable(events);
    expect(graph.filter((member) => Object.isFrozen(member))).toEqual([]);

    const model = projected(events);
    const built = model.turns[2];

    // Everything an Agent reading reaches is frozen, all the way down.
    const held = [...reachable(model.turns), ...reachable(model.sessions)];
    expect(held.length).toBeGreaterThan(10);
    expect(held.filter((member) => !Object.isFrozen(member))).toEqual([]);
    expect(() => {
      Object.assign(built, { agent: "someone else" });
    }).toThrow();

    // And none of it is an object the events still hold.
    const borrowed = new Set(graph);
    expect(held.filter((member) => borrowed.has(member))).toEqual([]);

    // Reading a history is not a way of changing it.
    expect(graph.filter((member) => Object.isFrozen(member))).toEqual([]);
    expect(events.map((event) => serializeDurableEvent(event))).toEqual(written);

    // The copy is what the model retains, so mutating the record's own audit
    // afterwards changes nothing a reader is looking at.
    const record = promptValue(events, promptAt(events, 2));
    const audits = record.permissions;
    if (!Array.isArray(audits)) {
      throw new Error("the build turn's record retains its audit");
    }
    asObject(audits[0]).toolCallId = "something else";
    expect(built.permissions[0].toolCallId).toBe("call-build");
  });
});

describe("REPL model: the Agent histories it refuses", () => {
  beforeAll(() => useTempFileCompiler());

  it("M2: a prefix before a Prompt append holds no turn, and after it holds all of it", function* () {
    const events = yield* agentReferenceEvents();
    const spelling = markers(events);
    const built = promptAt(events, 2);

    const before = projected(events, spelling[built - 1]);
    const after = projected(events, spelling[built]);

    expect(before.turns.map((turn) => turn.input)).toEqual(["draft the plan", "check the plan"]);
    expect(before.sessions.map((session) => session.sessionKey)).toEqual(["stub:review"]);

    expect(after.turns.map((turn) => turn.input)).toEqual([
      "draft the plan",
      "check the plan",
      "run the build",
    ]);
    expect(after.sessions.map((session) => session.sessionKey)).toEqual([
      "stub:review",
      "stub:build",
    ]);
    // The complete terminal turn, audit included, the moment its record lands.
    expect(after.turns[2].status).toBe("completed");
    expect(after.turns[2].permissions.map((audit) => audit.toolCallId)).toEqual(["call-build"]);
  });

  it("M2: refuses a Prompt record it cannot read, and exposes no partial model", function* () {
    const events = yield* agentReferenceEvents();

    for (const change of [
      (record: { [key: string]: Json }) => ({ ...record, sequence: "second" }),
      (record: { [key: string]: Json }) => ({ ...record, sequence: -1 }),
      (record: { [key: string]: Json }) => ({ ...record, sequence: 0.5 }),
      (record: { [key: string]: Json }) => ({ ...record, status: "nearly" }),
      (record: { [key: string]: Json }) => ({ ...record, sessionKey: 7 }),
    ]) {
      expect(refusal(withPrompt(events, 0, change))).toContain("Agent prompt cannot be read");
    }

    const projection = projectRepl(
      withPrompt(events, 0, (record) => ({ ...record, sequence: "second" })),
    );
    expect(projection.ok).toBe(false);
    expect("value" in projection).toBe(false);
  });

  it("M2: refuses duplicate Prompt sequences instead of guessing from append order", function* () {
    const events = yield* agentReferenceEvents();
    const duplicate = withPrompt(events, 1, (record) => ({ ...record, sequence: 0 }));

    expect(refusal(duplicate)).toContain("two recorded Agent prompts claim sequence 0");
    const projection = projectRepl(duplicate);
    expect(projection.ok).toBe(false);
    expect("value" in projection).toBe(false);
  });

  it("M2: refuses an audit it cannot read rather than reading it as none", function* () {
    const events = yield* agentReferenceEvents();
    const audited = promptValue(events, promptAt(events, 2)).permissions;
    if (!Array.isArray(audited)) {
      throw new Error("the build turn's record retains its audit");
    }
    const [audit] = audited.map((member) => asObject(member));

    for (const permissions of [
      "granted",
      [{ ...audit, outcome: { outcome: "granted" } }],
      [{ ...audit, options: [{ optionId: "allow", name: "Allow once", kind: "allow_maybe" }] }],
      // The one thing an audit may never carry, arriving as a member nothing
      // here defines: read past, it would be published to every reader.
      [{ ...audit, rawInput: { command: "rm -rf /" } }],
    ]) {
      expect(refusal(withPrompt(events, 2, (record) => ({ ...record, permissions })))).toContain(
        "Agent prompt cannot be read",
      );
    }
  });

  it("M2: refuses a Prompt whose owner cannot be decided, and never guesses one", function* () {
    const events = yield* agentReferenceEvents();
    const at = promptAt(events, 0);

    const removed = withDescription(events, at, (description) => {
      delete description["executablemd.source-position"];
      return description;
    });
    expect(refusal(removed)).toContain("recorded without the source position");

    const elsewhere = withDescription(events, at, (description) => ({
      ...description,
      "executablemd.source-position": { path: "somewhere-else.md", offset: 0, line: 1, column: 1 },
    }));
    expect(refusal(elsewhere)).toContain("different source");

    const corrupted = withDescription(events, at, (description) => ({
      ...description,
      "executablemd.source-position": { path: "<eval>", offset: -1, line: 0, column: 0 },
    }));
    expect(refusal(corrupted)).toContain("cannot read");

    const unnamed = withDescription(events, at, (description) => {
      delete description["input"];
      return { ...description, name: description.name };
    });
    expect(refusal(unnamed)).toContain("does not retain the text it asked");
  });

  it("M2: a marker this journal does not hold refuses rather than showing the head", function* () {
    const events = yield* agentReferenceEvents();

    expect(refusal(events, "yield:root:99")).toContain("not in this journal");
    expect(projected(events).turns).toHaveLength(4);
  });
});

/**
 * Tier M3 — the scopes a declared component and its generated program own.
 *
 * Hand-built journals rather than executed ones, because what is under test is
 * the reader: these rows state the exact records a run writes for a host-declared
 * Markdown component and for the fragment it produced, and then doctor one member
 * at a time. A model assembled from a guess would show a Plan's own turns and
 * questions inside the entry that never asked them.
 */
const POSITION = "executablemd.source-position";
const SCHEMA_FIELD = "executablemd.elicitation-schema";
const PLAN_ORIGIN = "@executablemd/cli/Plan.md";
const PLAN_SOURCE = "# Plan\n\nThe packaged Plan's own bytes.\n";
const ENTRY_SOURCE = "<Plan>do the thing</Plan>\n";

/** One recorded effect, as the runtime writes it. */
function yielded(
  description: { [key: string]: Json },
  value: Json,
  position?: { [key: string]: Json },
  coroutine = "root",
): DurableEvent {
  return {
    type: "yield",
    coroutineId: coroutine,
    description: position === undefined ? description : { ...description, [POSITION]: position },
    result: { status: "ok", value },
  } as DurableEvent;
}

/** Where an effect inside the packaged Plan's own source is recorded. */
function insidePlan(): { [key: string]: Json } {
  return { path: PLAN_ORIGIN, offset: 12, line: 4, column: 1 };
}

/** Where an effect inside generated source is recorded: a place, and no path. */
function insideGenerated(): { [key: string]: Json } {
  return { offset: 58, line: 4, column: 1 };
}

/** The closed `declared-markdown` selection a host's own component records. */
function declared(overrides: { [key: string]: Json } = {}): Json {
  return {
    kind: "declared-markdown",
    origin: PLAN_ORIGIN,
    digest: "b2c3",
    content: PLAN_SOURCE,
    ...overrides,
  };
}

/**
 * One entry that admits `<Plan />`, which then asks one question of its own.
 *
 * The shape every row below starts from: the entry's own source, the import that
 * admitted the declared component, and an effect recorded inside that
 * component's source.
 */
function planJournal(
  selection: Json = declared(),
  options: { readonly twice?: boolean } = {},
): DurableEvent[] {
  const admission = yielded({ type: "import_component", name: "Plan" }, selection, {
    path: "<eval>",
    offset: 0,
    line: 1,
    column: 1,
  });
  return [
    yielded(
      { type: "import_component", name: "__root__" },
      {
        kind: "file",
        path: "<eval>",
        content: ENTRY_SOURCE,
      },
    ),
    admission,
    ...(options.twice === true ? [admission] : []),
    yielded(
      { type: "elicit", name: `elicit:${PLAN_ORIGIN}:4:1`, [SCHEMA_FIELD]: { type: "object" } },
      { decision: "Approve" },
      insidePlan(),
    ),
  ];
}

describe("REPL model: the declared sources it owns", () => {
  it("M3: a declared component's retained origin and bytes become its scope", function* () {
    const model = projected(planJournal());
    const entry = only(model);
    if (entry === undefined) {
      throw new Error("the journal admits one entry");
    }

    // The scope the import created, under the origin the record retained — the
    // path every effect inside that component is recorded at — holding the exact
    // bytes the record carried.
    const plan = child(entry, "Plan-1");
    expect(plan.kind).toBe("component");
    expect(plan.path).toBe(PLAN_ORIGIN);
    expect(plan.source).toBe(PLAN_SOURCE);
    // And the question asked inside it belongs to it, not to the entry.
    expect(plan.elicitations.map((one) => one.location)).toEqual([`${PLAN_ORIGIN}:4:1`]);
    expect(entry.elicitations).toEqual([]);
    yield* useTempFileCompiler();
  });

  it("M3: the optional exact disposition is read, and only as `true`", function* () {
    const exact = projected(planJournal(declared({ exact: true })));
    const entry = only(exact);
    if (entry === undefined) {
      throw new Error("the journal admits one entry");
    }
    expect(child(entry, "Plan-1").source).toBe(PLAN_SOURCE);

    // Anything else under that name is a record this version cannot read, so
    // nothing owns what was recorded inside it.
    expect(refusal(planJournal(declared({ exact: false })))).toContain("never admitted");
    expect(refusal(planJournal(declared({ exact: "yes" })))).toContain("never admitted");
    yield* useTempFileCompiler();
  });

  it("M3: a missing, malformed, repointed or duplicated source owns nothing", function* () {
    // Missing: the selection retains no bytes at all.
    expect(refusal(planJournal({ kind: "declared-markdown", origin: PLAN_ORIGIN }))).toContain(
      "never admitted",
    );
    // Malformed: a member this version does not know, beside the four it does.
    expect(refusal(planJournal(declared({ mode: "loose" })))).toContain("never admitted");
    // Malformed: a member it knows, written as something else.
    expect(refusal(planJournal(declared({ digest: 3 })))).toContain("never admitted");
    // Repointed: the component admitted under one origin, and the effect
    // recorded under another.
    expect(refusal(planJournal(declared({ origin: "@executablemd/cli/Other.md" })))).toContain(
      "never admitted",
    );
    // Duplicated: two admissions of the same origin, so which one owns the
    // question cannot be decided.
    expect(refusal(planJournal(declared(), { twice: true }))).toContain("more than once");
    yield* useTempFileCompiler();
  });

  it("M3: a position naming both a path and a generated fragment is malformed", function* () {
    // Two answers to "where was this written". A record carrying both is damage,
    // and reading either of them would be choosing which damage to believe.
    expect(
      refusal([
        ...planJournal(),
        yielded(
          { type: "elicit", name: "elicit:4:1", [SCHEMA_FIELD]: { type: "object" } },
          { a: "x" },
          { path: PLAN_ORIGIN, generatedSource: "gen-1", offset: 1, line: 4, column: 1 },
        ),
      ]),
    ).toContain("cannot read");
    yield* useTempFileCompiler();
  });
});

/**
 * Tier GS — the generated fragment a pathless effect belongs to.
 *
 * Generated source is not a file, so the work inside it is recorded with the
 * identity of the admission that decided that source. These rows state that
 * identity's exact behaviour: which candidate it chooses, and every way a history
 * can fail to name one.
 */

/** One admitted fragment, as its own record and its own scope. */
function admission(
  id: string,
  source: string,
  coroutine = "root",
  position: { [key: string]: Json } = insidePlan(),
): DurableEvent {
  return yielded(
    { type: "generated_xmd", name: `generated:${id}` },
    { decision: "admitted", source },
    position,
    coroutine,
  );
}

/** One question asked inside generated source, which names its own fragment. */
function askedInside(
  id: string,
  where: { readonly line: number; readonly coroutine?: string } = { line: 4 },
): DurableEvent {
  return yielded(
    { type: "elicit", name: `elicit:${where.line}:1`, [SCHEMA_FIELD]: { type: "object" } },
    { a: "x" },
    { generatedSource: id, offset: 58, line: where.line, column: 1 },
    where.coroutine ?? "root",
  );
}

/** The entry, and the Plan scope every fragment below is admitted inside. */
function scopes(model: ReplModel): ReplScope {
  const entry = only(model);
  if (entry === undefined) {
    throw new Error("the journal admits one entry");
  }
  return child(entry, "Plan-1");
}

describe("REPL model: which generated fragment owns pathless work", () => {
  it("GS1: one fragment's own work projects under it", function* () {
    const model = projected([
      ...planJournal(),
      admission("gen-a", "<Elicit>ask</Elicit>\n"),
      askedInside("gen-a"),
    ]);

    const fragment = child(scopes(model), "generated-1");
    expect(fragment.kind).toBe("generated");
    expect(fragment.source).toBe("<Elicit>ask</Elicit>\n");
    expect(fragment.elicitations.map((one) => one.location)).toEqual(["4:1"]);
    yield* useTempFileCompiler();
  });

  it("GS2: two sequential fragments become the scopes their own ids name", function* () {
    // Both asked at their own 4:1, so the effect names and the line and column
    // collide exactly. What tells them apart is the identity each carries.
    const model = projected([
      ...planJournal(),
      admission("gen-a", "first\n"),
      askedInside("gen-a"),
      admission("gen-b", "second\n"),
      askedInside("gen-b"),
    ]);

    const plan = scopes(model);
    const first = child(plan, "generated-1");
    const second = child(plan, "generated-2");
    expect([first.source, second.source]).toEqual(["first\n", "second\n"]);
    expect(first.elicitations.map((one) => one.answer)).toEqual([{ a: "x" }]);
    expect(second.elicitations.map((one) => one.answer)).toEqual([{ a: "x" }]);
    expect(first.elicitations).toHaveLength(1);
    expect(second.elicitations).toHaveLength(1);

    // And the second fragment's work does not belong to the first even though
    // the first was admitted earlier on the same coroutine.
    const crossed = projected([
      ...planJournal(),
      admission("gen-a", "first\n"),
      admission("gen-b", "second\n"),
      askedInside("gen-b"),
      askedInside("gen-a"),
    ]);
    const plans = scopes(crossed);
    expect(child(plans, "generated-1").elicitations).toHaveLength(1);
    expect(child(plans, "generated-2").elicitations).toHaveLength(1);
    yield* useTempFileCompiler();
  });

  it("GS3: sibling admissions keep their own work whatever order they settle in", function* () {
    // Two spawned children, each admitting its own fragment, and the second one
    // finishing first.
    const model = projected([
      ...planJournal(),
      admission("gen-left", "left\n", "root.0"),
      admission("gen-right", "right\n", "root.1"),
      askedInside("gen-right", { line: 4, coroutine: "root.1" }),
      askedInside("gen-left", { line: 4, coroutine: "root.0" }),
    ]);

    const plan = scopes(model);
    expect(child(plan, "generated-1").source).toBe("left\n");
    expect(child(plan, "generated-2").source).toBe("right\n");
    expect(child(plan, "generated-1").elicitations).toHaveLength(1);
    expect(child(plan, "generated-2").elicitations).toHaveLength(1);

    // Neither sibling's work reaches the other's scope, so a coroutine that is
    // not the admission's and not beneath it owns nothing.
    expect(
      refusal([
        ...planJournal(),
        admission("gen-left", "left\n", "root.0"),
        askedInside("gen-left", { line: 4, coroutine: "root.1" }),
      ]),
    ).toContain("is not part of");
    yield* useTempFileCompiler();
  });

  it("GS4: a fragment that spawns keeps the work its descendants performed", function* () {
    const model = projected([
      ...planJournal(),
      admission("gen-a", "<All>…</All>\n"),
      askedInside("gen-a", { line: 4, coroutine: "root.0" }),
      askedInside("gen-a", { line: 7, coroutine: "root.1.0" }),
    ]);

    const fragment = child(scopes(model), "generated-1");
    expect(fragment.elicitations.map((one) => one.location)).toEqual(["4:1", "7:1"]);

    // Ancestry is by segment, not by prefix: `root.1` encloses `root.1.0` and
    // has nothing to do with `root.10`.
    expect(
      refusal([
        ...planJournal(),
        admission("gen-a", "spawned\n", "root.1"),
        askedInside("gen-a", { line: 4, coroutine: "root.10" }),
      ]),
    ).toContain("is not part of");
    const nested = projected([
      ...planJournal(),
      admission("gen-a", "spawned\n", "root.1"),
      askedInside("gen-a", { line: 4, coroutine: "root.1.0" }),
    ]);
    expect(child(scopes(nested), "generated-1").elicitations).toHaveLength(1);
    yield* useTempFileCompiler();
  });

  it("GS5: every way a history names no one fragment refuses whole", function* () {
    // No admission at all.
    expect(refusal([...planJournal(), askedInside("gen-a")])).toContain("never admitted");

    // An identity that is present and empty, and one that is not a string.
    const malformed: readonly Json[] = ["", 3];
    for (const identity of malformed) {
      expect(
        refusal([
          ...planJournal(),
          admission("gen-a", "first\n"),
          yielded(
            { type: "elicit", name: "elicit:4:1", [SCHEMA_FIELD]: { type: "object" } },
            { a: "x" },
            { generatedSource: identity, offset: 58, line: 4, column: 1 },
          ),
        ]),
      ).toContain("cannot read");
    }

    // Neither a path nor an identity, where an owned effect needs one.
    expect(
      refusal([
        ...planJournal(),
        admission("gen-a", "first\n"),
        yielded(
          { type: "elicit", name: "elicit:4:1", [SCHEMA_FIELD]: { type: "object" } },
          { a: "x" },
          { offset: 58, line: 4, column: 1 },
        ),
      ]),
    ).toContain("neither a source path nor the generated fragment");

    // Two admissions under one identity.
    expect(
      refusal([
        ...planJournal(),
        admission("gen-a", "first\n"),
        admission("gen-a", "again\n"),
        askedInside("gen-a"),
      ]),
    ).toContain("more than once");

    // An admission that happens afterwards owns nothing that ran before it.
    expect(
      refusal([...planJournal(), askedInside("gen-a"), admission("gen-a", "first\n")]),
    ).toContain("only afterwards");

    // A refused admission creates no scope, so its id owns nothing.
    expect(
      refusal([
        ...planJournal(),
        yielded(
          { type: "generated_xmd", name: "generated:gen-a" },
          { decision: "refused", construct: "block" },
          insidePlan(),
        ),
        askedInside("gen-a"),
      ]),
    ).toContain("never admitted");

    // An admission this version cannot read refuses before anything is owned.
    expect(
      refusal([
        ...planJournal(),
        yielded(
          { type: "generated_xmd", name: "generated:gen-a" },
          { decision: "maybe" },
          insidePlan(),
        ),
        askedInside("gen-a"),
      ]),
    ).toContain("generated fragment cannot be read");

    // An admission whose durable name carries no identity owns nothing either.
    expect(
      refusal([
        ...planJournal(),
        yielded(
          { type: "generated_xmd", name: "generated:" },
          { decision: "admitted", source: "first\n" },
          insidePlan(),
        ),
        askedInside("gen-a"),
      ]),
    ).toContain("does not name the admission it is");
    yield* useTempFileCompiler();
  });

  it("GS6: projecting the same history twice reproduces the same hierarchy", function* () {
    const events = [
      ...planJournal(),
      admission("gen-a", "first\n"),
      askedInside("gen-a"),
      admission("gen-b", "second\n"),
      askedInside("gen-b", { line: 9 }),
    ];
    // The protocol's own text form, so what a cold process reads is what this
    // read: the same ownership from the same bytes, with nothing live involved.
    const one = projected(events);
    const two = projected(copied(events));

    expect(two.transcript).toEqual(one.transcript);
    expect(two.checkpoints).toEqual(one.checkpoints);
    expect(scopes(two).scopes.map((scope) => [scope.key, scope.source])).toEqual(
      scopes(one).scopes.map((scope) => [scope.key, scope.source]),
    );
    expect(scopes(two).scopes.map((scope) => scope.elicitations.length)).toEqual([1, 1]);
    yield* useTempFileCompiler();
  });
});

/** `<Plan />` called on one coroutine, where the record of that call lands. */
function calledPlan(coroutine: string): DurableEvent {
  return yielded(
    { type: "import_component", name: "Plan" },
    declared(),
    { path: "<eval>", offset: 0, line: 1, column: 1 },
    coroutine,
  );
}

/** One question asked inside the packaged Plan's source, on one coroutine. */
function askedInPlan(coroutine: string): DurableEvent {
  return yielded(
    { type: "elicit", name: `elicit:${PLAN_ORIGIN}:4:1`, [SCHEMA_FIELD]: { type: "object" } },
    { decision: "Approve" },
    insidePlan(),
    coroutine,
  );
}

/** The entry's own admission, before it has called anything. */
function entryAdmitted(): DurableEvent[] {
  return planJournal().slice(0, 1);
}

describe("REPL model: which call of a repeated source owns its work", () => {
  it("RS1: a component called once in each of two branches keeps each call's own work", function* () {
    // Two spawned branches each call `<Plan />`, and the second branch's
    // question settles before the first's. The third question is asked on work
    // the second branch spawned beneath itself.
    const events = [
      ...entryAdmitted(),
      calledPlan("root.0"),
      calledPlan("root.1"),
      askedInPlan("root.1"),
      askedInPlan("root.0"),
      askedInPlan("root.1.0"),
    ];
    const model = projected(events);
    const entry = only(model);
    if (entry === undefined) {
      throw new Error("the journal admits one entry");
    }

    expect(entry.scopes.map((scope) => scope.key)).toEqual(["Plan-1", "Plan-2"]);
    expect(child(entry, "Plan-1").elicitations).toHaveLength(1);
    expect(child(entry, "Plan-2").elicitations).toHaveLength(2);
    expect(entry.elicitations).toEqual([]);
    expect(model.transcript.flatMap((row) => (row.kind === "elicit" ? [row.scope] : []))).toEqual([
      "Plan-2",
      "Plan-1",
      "Plan-2",
    ]);

    // The same attribution from the protocol's own text form, so a cold reading
    // of the saved work reaches it without anything live.
    const cold = only(projected(copied(events)));
    expect(cold?.scopes.map((scope) => [scope.key, scope.elicitations.length])).toEqual([
      ["Plan-1", 1],
      ["Plan-2", 2],
    ]);
    yield* useTempFileCompiler();
  });

  it("RS2: a call this work is not part of owns none of it, and two it could be refuse", function* () {
    // A sibling branch's work: the one call is not above it.
    expect(refusal([...entryAdmitted(), calledPlan("root.0"), askedInPlan("root.1")])).toContain(
      "is not part of",
    );
    // The parent's own work, after both branches called: neither call is above it.
    expect(
      refusal([
        ...entryAdmitted(),
        calledPlan("root.0"),
        calledPlan("root.1"),
        askedInPlan("root"),
      ]),
    ).toContain("is not part of");
    // Work recorded before the call that would own it: when it ran, nothing had
    // admitted that source.
    expect(refusal([...entryAdmitted(), askedInPlan("root.0"), calledPlan("root.0")])).toContain(
      "never admitted",
    );
    // The same call repeated on one branch: nothing recorded tells them apart,
    // and the later one is not chosen for being later.
    expect(
      refusal([
        ...entryAdmitted(),
        calledPlan("root.0"),
        calledPlan("root.0"),
        askedInPlan("root.0"),
      ]),
    ).toContain("more than once");
    // A call above another call: both are above the work, and the inner one is
    // not chosen for being nearer.
    expect(
      refusal([
        ...entryAdmitted(),
        calledPlan("root"),
        calledPlan("root.0"),
        askedInPlan("root.0"),
      ]),
    ).toContain("more than once");
    yield* useTempFileCompiler();
  });
});

const SOURCE_OWNER = "packages/cli/tests/repl-model.test.ts";

describe("REPL source ownership by import coordinate (#976)", () => {
  beforeAll(() => useTempFileCompiler());

  it("SO1: sequential nested calls keep their own answers at every prefix and after serialization", function* () {
    yield* captureTestJournal(
      {
        owner: SOURCE_OWNER,
        name: "SO1: sequential nested calls keep their own answers at every prefix and after serialization",
      },
      "<eval>",
      function* (stream) {
        const run = yield* ownerRun(undefined, stream);
        expect(run.output.trim()).toBe("first/second");
        for (let end = 1; end <= run.events.length; end++) {
          const events = run.events.slice(0, end);
          const model = projected(events);
          expect(projected(copied(events))).toEqual(model);
          const wrappers = only(model)?.scopes ?? [];
          for (const [index, wrapper] of wrappers.entries()) {
            const leaf = wrapper.scopes[0];
            expect(leaf?.name ?? "OwnerLeaf").toBe("OwnerLeaf");
            for (const question of leaf?.elicitations ?? []) {
              expect(question).toMatchObject({
                answer: { value: index === 0 ? "first" : "second" },
              });
            }
          }
        }
        const leafImports = run.events.filter(
          (event) => event.type === "yield" && event.description.name === "OwnerLeaf",
        );
        expect(
          leafImports.map((event) =>
            event.type === "yield" ? event.description[OWNER_FIELD] : undefined,
          ),
        ).toEqual([
          { coroutineId: "root", index: 1 },
          { coroutineId: "root", index: 6 },
        ]);
        const entry = only(projected(run.events));
        expect(entry?.scopes.map((wrapper) => wrapper.scopes.map((leaf) => leaf.name))).toEqual([
          ["OwnerLeaf"],
          ["OwnerLeaf"],
        ]);
        expect(entry?.bindings).toEqual([
          { name: "first", value: "first" },
          { name: "second", value: "second" },
        ]);
      },
    );
  });

  it("SO2: repeated loop sites and caller Content keep their lexical source owner", function* () {
    yield* captureTestJournal(
      {
        owner: SOURCE_OWNER,
        name: "SO2: repeated loop sites and caller Content keep their lexical source owner",
      },
      "<eval>",
      function* (stream) {
        const source =
          '<Loop max={2}><OwnerWrapper input="same" as="item" /></Loop>\n<OwnerContent><OwnerWrapper input="caller" as="answer" /></OwnerContent>';
        const run = yield* ownerRun(source, stream);
        const entry = only(projected(run.events));
        expect(entry?.scopes.map((scope) => scope.name)).toEqual([
          "OwnerWrapper",
          "OwnerWrapper",
          "OwnerContent",
          "OwnerWrapper",
        ]);
        expect(entry?.scopes[2].scopes).toEqual([]);
        expect(
          entry?.scopes
            .filter((scope) => scope.name === "OwnerWrapper")
            .map((scope) => scope.scopes[0]?.elicitations[0]),
        ).toMatchObject([
          { answer: { value: "same" } },
          { answer: { value: "same" } },
          { answer: { value: "caller" } },
        ]);
        const wrappers = run.events.filter(
          (event) => event.type === "yield" && event.description.name === "OwnerWrapper",
        );
        expect(wrappers).toHaveLength(3);
        const yields = run.events.filter((event) => event.type === "yield");
        const wrapperCoordinates = yields.flatMap((event, index) =>
          event.description.name === "OwnerWrapper"
            ? [{ coroutineId: event.coroutineId, index }]
            : [],
        );
        const leafOwners = yields
          .filter((event) => event.description.name === "OwnerLeaf")
          .map((event) => event.description[OWNER_FIELD]);
        expect(leafOwners).toEqual(wrapperCoordinates);
        expect(
          wrappers[0].type === "yield" && wrappers[0].description["executablemd.source-position"],
        ).toEqual(
          wrappers[1].type === "yield" && wrappers[1].description["executablemd.source-position"],
        );

        for (const event of wrappers) {
          if (event.type === "yield") {
            expect(event.description[OWNER_FIELD]).toEqual({ coroutineId: "root", index: 0 });
          }
        }
      },
    );
  });

  const copiedSource =
    "SO7: ordinary middleware copies preserve evaluated blocks' source ownership";
  it(copiedSource, function* () {
    const source = [
      '<OwnerEval input="first" as="first" />',
      '<OwnerEval input="second" as="second" />',
      "<OwnerContent>",
      "```js eval",
      'const callerValue = "caller";',
      "```",
      "</OwnerContent>",
      "{first}/{second}",
    ].join("\n");
    for (const copy of [false, true]) {
      yield* captureTestJournal(
        { owner: SOURCE_OWNER, name: copiedSource },
        "<eval>",
        function* (stream) {
          let forwarded = 0;
          if (copy) {
            yield* Component.around({
              *applyModifiers([modifiers, block], next) {
                forwarded += 1;
                return yield* next(modifiers, { ...block });
              },
            });
          }
          const run = yield* ownerRun(source, stream);
          expect(run.output.trim()).toBe("first/second");
          expect(forwarded).toBe(copy ? 3 : 0);
          const evaluations = run.events.filter(
            (event) => event.type === "yield" && event.description.type === "eval",
          );
          expect(
            evaluations.map((event) =>
              event.type === "yield" ? event.description[OWNER_FIELD] : undefined,
            ),
          ).toEqual([
            { coroutineId: "root", index: 1 },
            { coroutineId: "root", index: 3 },
            { coroutineId: "root", index: 0 },
          ]);
          for (let end = 1; end <= run.events.length; end++) {
            const prefix = run.events.slice(0, end);
            expect(projected(copied(prefix))).toEqual(projected(prefix));
          }
          const entry = only(projected(copied(run.events)));
          if (entry === undefined) {
            throw new Error("the journal admits one entry");
          }
          expect(entry.scopes.map((scope) => scope.bindings)).toEqual([
            [{ name: "value", value: "first" }],
            [{ name: "value", value: "second" }],
            [],
          ]);
          expect(binding(entry, "callerValue")).toBe("caller");
        },
      );
    }
  });

  it("SO5: an interrupted legacy prefix continues with links to its existing import coordinates", function* () {
    const reached = withResolvers<void>();
    const source =
      '<Elicit as="ack"><Form.Input name="value" label="Value" required />ack</Elicit>\n' +
      OWNER_ENTRY;
    const stream = new InMemoryStream();
    let performed = 0;
    let prefix: DurableEvent[] = [];
    yield* scoped(function* () {
      const running = yield* spawn(() =>
        ownerRun(source, stream, function* (message) {
          if (message.trim() === "first") {
            reached.resolve();
            yield* suspend();
          }
          performed += 1;
          return message.trim();
        }),
      );
      yield* reached.operation;
      prefix = yield* stream.readAll();
      yield* running.halt();
    });
    expect(performed).toBe(1);
    expect(prefix.every((event) => event.type !== "close")).toBe(true);
    for (const old of [false, true]) {
      const initial = old ? legacyOwners(prefix) : copied(prefix);
      const continuing = new InMemoryStream(initial);
      const continued = yield* ownerRun(source, continuing, function* (message) {
        performed += 1;
        return message.trim();
      });
      expect(continued.output.trim()).toBe("first/second");
      expect(continued.events.slice(0, initial.length)).toEqual(initial);
      const model = projected(continued.events);
      expect(
        only(model)?.scopes.map((wrapper) => wrapper.scopes[0]?.elicitations[0]),
      ).toMatchObject([{ answer: { value: "first" } }, { answer: { value: "second" } }]);
      const suffix = continued.events.slice(initial.length);
      const question = suffix.find(
        (event) => event.type === "yield" && event.description.type === "elicit",
      );
      if (question?.type !== "yield") {
        throw new Error("the suffix records its second answer");
      }
      const owner = question.description[OWNER_FIELD];
      // The owner's import, and then the field's: the prefix ends after both.
      expect(owner).toEqual({ coroutineId: "root", index: initial.length - 3 });
    }
    expect(performed).toBe(5);
  });

  it("SO6: legacy uniqueness, legacy ambiguity and invalid explicit links retain their distinct refusals", function* () {
    const reference = yield* referenceEvents();
    expect(projected(legacyOwners(reference))).toEqual(projected(reference));
    const run = yield* ownerRun();
    expect(refusal(legacyOwners(run.events))).toContain("more than once");
    const at = run.events.findIndex(
      (event) => event.type === "yield" && event.description.name === "OwnerLeaf",
    );
    const invalid: Json[] = [
      null,
      {},
      { coroutineId: "root", index: -1 },
      { coroutineId: "root", index: 999 },
      { coroutineId: "root", index: 6 },
      { coroutineId: "missing", index: 0 },
      { coroutineId: "root", index: 0 },
    ];
    for (const reference of invalid) {
      expect(
        refusal(
          withDescription(run.events, at, (description) => ({
            ...description,
            [OWNER_FIELD]: reference,
          })),
        ),
      ).toMatch(/owner/);
    }
    const legacy = [...entryAdmitted(), calledPlan("root.0"), askedInPlan("root.1")];
    expect(
      refusal(
        withDescription(legacy, 2, (description) => ({
          ...description,
          [OWNER_FIELD]: { coroutineId: "root.0", index: 0 },
        })),
      ),
    ).toContain("not part of");
    expect(
      refusal([
        ...entryAdmitted(),
        calledPlan("root.0"),
        calledPlan("root.0"),
        askedInPlan("root.0"),
      ]),
    ).toContain("more than once");
  });
});

describe("Saved exec diagnostic projection (#1006)", () => {
  it("E6: retains only detached supported exit and independent channel facts", function* () {
    const value = {
      exitCode: 1,
      stdout: "",
      stderr: "startup refused: choose a configured profile",
      privatePayload: "not projected",
    };
    const events = [...entryAdmitted(), yielded({ type: "exec", name: "exec:startup" }, value)];
    const model = projected(events);
    const record = model.entries[0].records.at(-1);
    expect(record?.status).toBe("ok");
    expect(record?.exec).toEqual({ exitCode: 1, stdout: "", stderr: value.stderr });
    expect(record?.position).toBe(undefined);
    expect(Object.isFrozen(record?.exec)).toBe(true);
    value.stderr = "changed after projection";
    expect(record?.exec?.stderr).toBe("startup refused: choose a configured profile");
    const exitOnly = projected([
      ...entryAdmitted(),
      yielded({ type: "exec", name: "exec:transient" }, { exitCode: 7 }),
    ]);
    expect(exitOnly.entries[0].records.at(-1)?.exec).toEqual({ exitCode: 7 });
    const invalid: Json[] = [
      { exitCode: 1.5 },
      { exitCode: "1" },
      { exitCode: 1, stdout: null },
      { exitCode: 1, stderr: 2 },
      {},
    ];
    for (const value of invalid) {
      expect(
        refusal([...entryAdmitted(), yielded({ type: "exec", name: "exec:invalid" }, value)]),
      ).toContain("unreadable exit or channel");
    }
    yield* useTempFileCompiler();
  });

  it("E6: timeout, cancellation and an unrecorded command invent no result", function* () {
    const events = [...entryAdmitted()];
    for (const result of [
      {
        status: "err",
        error: { name: "TimeoutError", message: "timed out", stack: "private stack" },
      },
      { status: "cancelled" },
    ]) {
      const parsed = parseDurableEvent(
        JSON.stringify({
          type: "yield",
          coroutineId: "root",
          description: { type: "exec", name: "exec:unfinished" },
          result,
        }),
      );
      if (!parsed.ok) {
        throw parsed.error;
      }
      events.push(parsed.value);
    }
    const model = projected(events);
    expect(
      model.entries[0].records.map((one) => ({
        type: one.type,
        status: one.status,
        exec: one.exec,
      })),
    ).toEqual([
      { type: "import_component", status: "ok", exec: undefined },
      { type: "exec", status: "err", exec: undefined },
      { type: "exec", status: "cancelled", exec: undefined },
    ]);
    expect(projected(entryAdmitted()).entries[0].records).toHaveLength(1);
    expect(model.entries[0].terminal).toBe(undefined);
    yield* useTempFileCompiler();
  });
});
