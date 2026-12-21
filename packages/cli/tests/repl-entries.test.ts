/**
 * Where one entry's history stops, and what the next one inherits (#827).
 *
 * Every journal here is written by really executing entries over one physical
 * stream, each through its own segment view, because the invariant is that the
 * boundary is already in the records the current runtime writes. A frozen event
 * array would keep passing on the day core changed the shape of a root
 * admission or a close — which is the day the invariant stopped being true.
 *
 * The rows are named for the frozen evidence matrix: ES1 the exact segments, ES2
 * the malformed prefixes that refuse whole, EM1 the stable keys and markers, EP1
 * the projection and its inheritance, and BC1 what a one-entry history still
 * does. EB1 — the trusted-host input itself — lives in core's own binding suite,
 * beside the rules it behaves like.
 *
 * Two facts are doctored rather than performed, and both say so where they are
 * used: a cancelled root close, because cancelling a live run is the lifecycle
 * boundary a later slice owns, and the malformed prefixes, which by definition
 * no run produces.
 */

import { beforeAll, beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { captureReplEntry } from "./fixtures/repl/failure-journal.ts";
import {
  collect,
  Execution,
  INLINE_SOURCE_PATH,
  inlineSource,
  isJsonObject,
  useTempFileCompiler,
} from "@executablemd/core";
import { RootMetadata } from "@executablemd/core/api";
import { executeInstalled } from "@executablemd/core/host";
import type { ExecutionInstallation } from "@executablemd/core/host";
import {
  InMemoryStream,
  parseDurableEvent,
  serializeDurableEvent,
} from "@executablemd/durable-streams";
import type { DurableEvent, DurableStream, Json } from "@executablemd/durable-streams";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { API } from "@executablemd/runtime";
import {
  createScope,
  ensure,
  Err,
  Ok,
  race,
  scoped,
  sleep,
  spawn,
  suspend,
  until,
  useScope,
  withResolvers,
} from "effection";
import type { Operation, Result } from "effection";

import { EntrySegmentStream, partitionEntrySegments, ROOT_IMPORT } from "../src/repl/entries.ts";
import type { EntrySegment } from "../src/repl/entries.ts";
import type { ReplQuestion } from "../src/repl/elicitation.ts";
import type { ReplExecution } from "../src/repl/journal.ts";
import {
  entryInitialBindings,
  entryInputBindings,
  entryOutput,
  projectRepl,
} from "../src/repl/model.ts";
import type { ReplBinding, ReplEntry, ReplModel, ReplScope } from "../src/repl/model.ts";
import {
  lifecycleRefusal,
  markLifecycleRefusal,
  openReplSession,
  ReplLifecycleError,
  submitReplEntry,
} from "../src/repl/session.ts";
import type { ReplSession, ReplSubmission } from "../src/repl/session.ts";
import {
  admitted,
  ENTRIES_WINDOW,
  entriesRowCount,
  focusClaim,
  focusSettled,
  initialState,
  NO_AGENT,
  readsGeometry,
  reduceRepl,
  presentationFor,
  readingKeyOf,
  retainedDetailsOf,
  viewFor,
  withoutAbsentEntry,
} from "../src/repl/application.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type { ReplAction, ReplLive, ReplState, ReplView } from "../src/repl/application.ts";
import { flatten, inspectionWidth, NARROW, sidebarWidth } from "../src/repl/layout.ts";
import type { ReplBounds, ReplRegion } from "../src/repl/layout.ts";
import type { ReplPresentationContext } from "../src/repl/application.ts";
import { commitReplFrame } from "../src/repl/program.ts";
import type { ReplCommitted } from "../src/repl/program.ts";
import { resolveWheel, useReplRenderer } from "../src/repl/renderer.ts";
import type { ReplRenderer } from "../src/repl/renderer.ts";
import { committedContext, useGrid } from "./fixtures/repl/presentation.ts";
import { REFERENCE_DIRECTORY } from "./fixtures/repl/reference.ts";
import { ordinaryGeneratedSelection } from "../src/evaluation-profile.ts";
import {
  LEGACY_COMPLETED,
  LEGACY_UNFINISHED,
  legacyHistory,
} from "./fixtures/repl/legacy-root-bindings.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { fields, readDescription } from "../src/repl/description.ts";
import type { ReplDescription } from "../src/repl/description.ts";
import { useReplTree } from "../src/repl/reconcile.ts";
import type { ReplTree } from "../src/repl/reconcile.ts";

/** One entry that publishes two root values and renders one of them. */
const OWNER = "packages/cli/tests/repl-entries.test.ts";

const FIRST = [
  "```js eval",
  'const token = "alpha";',
  'const kept = "first";',
  "```",
  "",
  "One: {token}",
  "",
].join("\n");

/**
 * One entry that publishes a root value and then fails.
 *
 * Two blocks, so the journal holds one durable publication *before* the
 * failure: `token` is retained, and `lost` is a name the failing block never
 * got to publish.
 */
const FAILING = [
  "```js eval",
  'const token = "beta";',
  "```",
  "",
  "```js eval",
  "const lost = undeclaredInEntryTwo;",
  "```",
  "",
  "Two: {token}",
  "",
].join("\n");

/** One entry that reads what earlier entries published, and renders it. */
const INHERITING = [
  "```js eval",
  "const seen = `${token}/${kept}`;",
  "```",
  "",
  "Three: {seen}",
  "",
].join("\n");

/**
 * One entry that selects out of data it computed, renders it both ways, and
 * publishes the selected value for the next entry.
 */
const SELECTS_AND_RENDERS = [
  "```js eval",
  'const report = { service: "api", checks: [{ name: "boot", ok: true }, { name: "ping", ok: false }] };',
  "```",
  "",
  `<Query value={report} yq='[.checks[] | select(.ok == false) | .name]' as="failing" />`,
  "",
  "<Json value={failing} />",
  "",
  "<Yaml value={failing} />",
  "",
  "```js eval",
  "const selected = failing;",
  "const picked = selected[0];",
  "```",
  "",
  "One: {picked}",
  "",
].join("\n");

/** One entry that queries what it inherited and prints the result unbound. */
const QUERIES_INHERITED = ['<Query value={selected} yq=".[0]" />', ""].join("\n");

/** One entry that publishes a nested value a later entry will edit. */
const PUBLISHES_NESTED = [
  "```js eval",
  'const plan = { steps: ["draft"], counts: { runs: 1 } };',
  "```",
  "",
  "One: {plan.steps[0]}",
  "",
].join("\n");

/** One entry that edits the nested value it inherited, and reports the result. */
const EDITS_INHERITED = [
  "```js eval",
  'plan.steps.push("build");',
  "plan.counts.runs += 1;",
  'const seen = `${plan.steps.join("/")}/${plan.counts.runs}`;',
  "```",
  "",
  "Two: {seen}",
  "",
].join("\n");

/**
 * One entry that durably publishes a root value named `props`.
 *
 * Ordinary authoring: a block declares the name, so the run retains it like any
 * other export. What it must not become is something a later entry inherits.
 */
const PUBLISHES_PROPS = [
  "```js eval",
  'const props = "retained";',
  'const token = "gamma";',
  "```",
  "",
  "Named it.",
  "",
].join("\n");

/** One entry that inherits a value and reports what its own `props` is. */
const INHERITING_PROPS = [
  "```js eval",
  "const seen = `${token}/${typeof props}`;",
  "```",
  "",
  "Two: {seen}",
  "",
].join("\n");

/** What running one entry over its own segment view produced. */
interface EntryRun {
  readonly view: EntrySegmentStream;
  readonly output: string;
  readonly failure: Error | undefined;
}

/**
 * Run one entry at the end of `physical`, through a view of its own segment.
 *
 * A new entry's view starts empty and final, which is what makes the execution
 * replay nothing and append at the physical end. Failures are captured rather
 * than raised: how far an entry got is most of what these rows are about.
 */
function* runEntry(
  physical: DurableStream,
  source: string,
  initialBindings: Readonly<Record<string, Json>> = {},
): Operation<EntryRun> {
  const view = new EntrySegmentStream(physical);
  try {
    const execution = yield* executeInstalled({ ...inlineSource(source), stream: view }, [], {
      initialBindings,
    });
    return { view, output: String(yield* collect(execution)), failure: undefined };
  } catch (error) {
    return {
      view,
      output: "",
      failure: error instanceof Error ? error : new Error(String(error)),
    };
  }
}

/**
 * Three real entries over one physical stream: one succeeds, one fails, one
 * inherits.
 *
 * The third is given the record the projection derives from the first two, which
 * is the same record a cold command would derive from the same bytes — so what
 * it reads is a fact about the journal rather than about this process.
 */
function* threeEntries(): Operation<{
  readonly physical: InMemoryStream;
  readonly events: DurableEvent[];
  readonly runs: readonly EntryRun[];
}> {
  const physical = new InMemoryStream();
  const first = yield* runEntry(physical, FIRST);
  const second = yield* runEntry(physical, FAILING, inherited(yield* physical.readAll()));
  const third = yield* runEntry(physical, INHERITING, inherited(yield* physical.readAll()));
  return { physical, events: yield* physical.readAll(), runs: [first, second, third] };
}

/** Two real entries over one physical stream, both succeeding. */
function* twoEntries(): Operation<{
  readonly physical: InMemoryStream;
  readonly events: DurableEvent[];
}> {
  const physical = new InMemoryStream();
  yield* runEntry(physical, FIRST);
  yield* runEntry(physical, INHERITING, inherited(yield* physical.readAll()));
  return { physical, events: yield* physical.readAll() };
}

/** What a next entry inherits from this prefix, through the public projection. */
function inherited(events: readonly DurableEvent[]): Readonly<Record<string, Json>> {
  return entryInitialBindings(projected(events));
}

/** The projected model, or a failure the test reports instead of asserting past. */
function projected(events: readonly DurableEvent[], selection?: string): ReplModel {
  const result = projectRepl(events, selection);
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

/**
 * The refusal a malformed prefix produced, with no model of any kind beside it.
 *
 * The absence is asserted here rather than in each row: "refuses the whole
 * projection" means there is no value to read at all, not a value holding the
 * entries that happened to parse.
 */
function refusal(events: readonly DurableEvent[], selection?: string): string {
  const result: Result<ReplModel> = projectRepl(events, selection);
  if (result.ok) {
    throw new Error("the projection accepted a prefix it must refuse");
  }
  expect(Object.hasOwn(result, "value")).toBe(false);
  return result.error.message;
}

/** The segments one prefix holds, or a failure naming why it holds none. */
function partitioned(events: readonly DurableEvent[]): readonly EntrySegment[] {
  const result = partitionEntrySegments(events);
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

/**
 * Every event's marker inside one range, derived independently of the
 * projection.
 *
 * Spelled the way a one-entry history has always spelled it, which is what makes
 * it a control: the first entry's markers must still come out of the projection
 * exactly like this.
 */
function localMarkers(events: readonly DurableEvent[]): string[] {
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

/** One root close, as the protocol writes a cancelled one. */
function cancelled(coroutineId: string): DurableEvent {
  return { type: "close", coroutineId, result: { status: "cancelled" } };
}

/**
 * A private copy of one unfinished prefix, with a cancellation recorded for it.
 *
 * Appended rather than substituted, because that is the shape this records: an
 * entry that really stopped unfinished and whose cancellation the file then
 * notes. Copied, so the prefix these bytes came from is not the prefix this
 * reading is taken from, and the original can be compared afterwards.
 */
function cancelledAfter(prefix: readonly DurableEvent[]): DurableEvent[] {
  return [...prefix.map((event) => event), cancelled("root")];
}

/** The same journal with the close of one entry replaced. */
function withClose(
  events: readonly DurableEvent[],
  segment: EntrySegment,
  close: DurableEvent,
): DurableEvent[] {
  return events.map((event, index) => (index === segment.end - 1 ? close : event));
}

/** The one binding this entry holds under `name`, or a failure saying so. */
function value(bindings: readonly { name: string; value: Json }[], name: string): Json {
  const found = bindings.find((binding) => binding.name === name);
  if (found === undefined) {
    throw new Error(`these bindings hold ${bindings.map((one) => one.name).join(", ")}`);
  }
  return found.value;
}

describe("REPL entries: the segments one physical journal holds", () => {
  beforeAll(() => useTempFileCompiler());

  it("ES1: partitions two and three segments in admission order", function* () {
    const two = yield* twoEntries();
    const pair = partitioned(two.events);
    expect(pair.map((segment) => segment.key)).toEqual(["entry-1", "entry-2"]);
    expect(pair.map((segment) => segment.order)).toEqual([1, 2]);
    expect(pair.every((segment) => segment.settled)).toBe(true);

    const three = yield* threeEntries();
    const all = partitioned(three.events);
    expect(all.map((segment) => segment.key)).toEqual(["entry-1", "entry-2", "entry-3"]);
    // The ranges tile the file: no event belongs to two entries and none to none.
    expect(all[0].start).toBe(0);
    expect(all.map((segment) => segment.start)).toEqual([0, all[0].end, all[1].end]);
    expect(all[all.length - 1].end).toBe(three.events.length);
    // Each range begins with its own root admission on the root coroutine, and
    // the record that began it is the one the segment carries.
    for (const segment of all) {
      expect(segment.admission).toBe(segment.events[0]);
      expect(segment.admission.coroutineId).toBe("root");
      expect(segment.admission.description.name).toBe("__root__");
    }
  });

  it("ES1: each segment view reads only its own events", function* () {
    const { events, runs } = yield* threeEntries();
    const all = partitioned(events);

    for (let order = 0; order < all.length; order++) {
      const read = yield* runs[order].view.readAll();
      expect(read).toEqual([...all[order].events]);
    }
    // What the three views read, concatenated, is the whole file and nothing more
    // — so no view was shown another entry's work.
    const seen: DurableEvent[] = [];
    for (const run of runs) {
      seen.push(...(yield* run.view.readAll()));
    }
    expect(seen).toEqual(events);
  });

  it("ES1: a successful append becomes locally visible only after acknowledgement", function* () {
    const { events } = yield* twoEntries();
    const [first] = partitioned(events);

    const held: DurableEvent[] = [];
    /** What the view already held at the moment of each physical append. */
    const during: number[] = [];
    const views: EntrySegmentStream[] = [];
    const physical: DurableStream = {
      // deno-lint-ignore require-yield
      *readAll() {
        return [...held];
      },
      *append(event: DurableEvent) {
        const view = views[0];
        during.push(view === undefined ? -1 : (yield* view.readAll()).length);
        held.push(event);
      },
    };
    views.push(new EntrySegmentStream(physical));

    yield* views[0].append(first.events[0]);
    expect((yield* views[0].readAll()).length).toBe(1);
    yield* views[0].append(first.events[1]);
    expect((yield* views[0].readAll()).length).toBe(2);

    // Nothing was visible locally until the physical stream had taken it.
    expect(during).toEqual([0, 1]);
    expect(held.length).toBe(2);
  });

  it("ES1: a failed physical append does not advance local state", function* () {
    const { events } = yield* twoEntries();
    const [first] = partitioned(events);

    const physical = new InMemoryStream();
    const view = new EntrySegmentStream(physical);
    physical.injectFailure = new Error("the file could not be written");

    let raised: Error | undefined;
    try {
      yield* view.append(first.events[0]);
    } catch (error) {
      raised = error instanceof Error ? error : new Error(String(error));
    }

    expect(raised?.message).toContain("could not be written");
    expect(yield* view.readAll()).toEqual([]);
    expect(yield* physical.readAll()).toEqual([]);
    expect(view.settled).toBe(false);
  });

  it("ES1: a settled or non-final segment refuses every append", function* () {
    const { events } = yield* twoEntries();
    const [first, second] = partitioned(events);
    const physical = new InMemoryStream(events);

    // Settled, because its own range holds its terminal close.
    const closed = new EntrySegmentStream(physical, { retained: second.events, final: true });
    expect(closed.settled).toBe(true);
    expect(yield* refusedAppend(closed, first.events[1])).toContain("already settled");

    // Not final, because another entry already follows it in the file.
    const earlier = new EntrySegmentStream(physical, { retained: first.events, final: false });
    expect(yield* refusedAppend(earlier, first.events[1])).toContain("not the last one");

    // And an open final segment closes itself on its own terminal close, so the
    // append after it is refused for the first reason rather than accepted.
    const live = new EntrySegmentStream(physical, {
      retained: first.events.slice(0, -1),
      final: true,
    });
    expect(live.settled).toBe(false);
    yield* live.append(first.events[first.events.length - 1]);
    expect(live.settled).toBe(true);
    expect(yield* refusedAppend(live, first.events[1])).toContain("already settled");
    // Nothing a refused append attempted reached the file.
    expect((yield* physical.readAll()).length).toBe(events.length + 1);
  });
});

/** The refusal one append produced, or a failure naming that it was accepted. */
function* refusedAppend(view: EntrySegmentStream, event: DurableEvent): Operation<string> {
  try {
    yield* view.append(event);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("the segment accepted an append it must refuse");
}

describe("REPL entries: the prefixes it refuses whole", () => {
  beforeAll(() => useTempFileCompiler());

  it("ES2: every malformed boundary refuses with no partial entries", function* () {
    const { events } = yield* twoEntries();
    const [first, second] = partitioned(events);
    const admission = first.events[0];
    const close = events[first.end - 1];

    // Each row is one of the frozen malformed forms, built out of the real
    // journal so the only thing wrong with it is its boundary.
    const nested: DurableEvent = { ...admission, coroutineId: "root.0" };
    const forms: readonly { readonly what: string; readonly prefix: DurableEvent[] }[] = [
      { what: "work before the first admission", prefix: events.slice(1) },
      { what: "a nested root admission", prefix: [admission, nested, ...first.events.slice(1)] },
      { what: "a repeated root admission", prefix: [admission, ...events] },
      { what: "a second unfinished segment", prefix: [...first.events.slice(0, -1), admission] },
      { what: "a root close with no open segment", prefix: [...events, close] },
      {
        what: "work between one outcome and the next admission",
        prefix: [...first.events, first.events[1], ...second.events],
      },
    ];

    for (const form of forms) {
      expect(refusal(form.prefix)).not.toBe("");
    }

    // The exact sentences, because each names damage a reader has to tell apart.
    expect(refusal(forms[0].prefix)).toContain("before it admitted its entry");
    expect(refusal(forms[1].prefix)).toContain("from inside work another entry had already");
    expect(refusal(forms[2].prefix)).toContain("a second entry before the first one settled");
    expect(refusal(forms[3].prefix)).toContain("a second entry before the first one settled");
    expect(refusal(forms[4].prefix)).toContain("records an entry settling that it never admitted");
    expect(refusal(forms[5].prefix)).toContain("after the entry settled");
  });

  it("ES2: a segment the one-entry reader cannot read refuses the whole prefix", function* () {
    const { events } = yield* twoEntries();
    const [, second] = partitioned(events);

    expect(refusal(unreadableAt(events, second.start))).toContain(
      "entry's recorded source cannot be read",
    );
  });

  it("ES2: an earlier selection does not escape a later entry nothing can read", function* () {
    const { events } = yield* twoEntries();
    const [first, second] = partitioned(events);
    const doctored = unreadableAt(events, second.start);

    // The whole file is still partitioned into two ranges, and the first range is
    // byte-identical to the one that projects perfectly on its own.
    expect(partitioned(doctored).map((segment) => segment.key)).toEqual(["entry-1", "entry-2"]);
    expect(projected(first.events).entries).toHaveLength(1);

    // So a selection naming the first entry's close is a position a reader could
    // plausibly be standing at — and it must still refuse, because the file
    // behind that position is one this version cannot read. Being shown a whole
    // catalog here and told the truth only on returning to the head is the
    // failure this row exists for.
    expect(refusal(doctored, "close:root")).toContain("entry's recorded source cannot be read");
    // Every position inside the readable first entry refuses the same way.
    for (const marker of localMarkers(first.events)) {
      expect(refusal(doctored, marker)).toContain("entry's recorded source cannot be read");
    }
  });
});

/**
 * The same journal with the record at `at` retaining something unreadable.
 *
 * Built by replacing one event's result with a value of the wrong shape, which
 * is the only thing wrong with the prefix: the entry before it is untouched, and
 * that is the point — a readable entry beside an unreadable one must not be
 * published on its own.
 */
/**
 * The same journal with its one evaluation's published values renamed.
 *
 * Every member moves under `name`, so the record stays the shape the projector
 * reads and the only thing wrong with it is what the value is called.
 */
function renamedExport(events: readonly DurableEvent[], name: string): DurableEvent[] {
  return events.map((event) => {
    if (event.type !== "yield" || event.description.type !== "eval") {
      return event;
    }
    if (event.result.status !== "ok" || !isRecord(event.result.value)) {
      throw new Error("the reference journal records one successful evaluation");
    }
    const held = event.result.value;
    const published = held["value"];
    if (!isRecord(published)) {
      throw new Error("a recorded evaluation publishes a record of its values");
    }
    const moved: { [key: string]: Json } = {};
    for (const member of Object.values(published)) {
      moved[name] = member;
    }
    const doctored: DurableEvent = {
      ...event,
      result: { status: "ok", value: { ...held, value: moved } },
    };
    return doctored;
  });
}

function isRecord(member: Json | undefined): member is { [key: string]: Json } {
  return (
    member !== null && member !== undefined && typeof member === "object" && !Array.isArray(member)
  );
}

function unreadableAt(events: readonly DurableEvent[], at: number): DurableEvent[] {
  return events.map((event, index) => {
    if (index !== at || event.type !== "yield") {
      return event;
    }
    const doctored: DurableEvent = {
      ...event,
      result: { status: "ok", value: "not a selection" },
    };
    return doctored;
  });
}

describe("REPL entries: the keys and markers it assigns", () => {
  beforeAll(() => useTempFileCompiler());

  it("EM1: keys follow admission order whatever each entry settled to", function* () {
    const { events } = yield* threeEntries();
    const model = projected(events);

    expect(model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2", "entry-3"]);
    expect(model.entries.map((entry) => entry.order)).toEqual([1, 2, 3]);
    // The middle one failed and the last one succeeded. Completion did not
    // rename or reorder anything.
    expect(model.entries.map((entry) => entry.terminal?.status)).toEqual(["ok", "err", "ok"]);
    expect(model.entries.map((entry) => entry.scope.key)).toEqual([
      "entry-1",
      "entry-2",
      "entry-3",
    ]);
  });

  it("EM1: the first entry keeps every marker spelling a one-entry history had", function* () {
    const { events } = yield* twoEntries();
    const [first, second] = partitioned(events);
    const model = projected(events);

    // Computed independently of the projection, in the spelling that is already
    // in people's locations.
    const raw = localMarkers(first.events);
    expect(model.entries[0].scope.marker).toBe(raw[0]);
    // Nothing the first entry retains names a position outside the raw spellings.
    expect(
      model.entries[0].checkpoints.filter((checkpoint) => !raw.includes(checkpoint.marker)),
    ).toEqual([]);
    expect(model.entries[0].transcript.filter((row) => !raw.includes(row.marker))).toEqual([]);
    expect(model.entries[0].terminal).toBeDefined();
    expect(
      model.entries[0].transcript.filter((row) => row.kind === "terminal").map((row) => row.marker),
    ).toEqual(["close:root"]);

    // And the second entry's own spellings carry its key, over the same
    // segment-local ordinals its execution replayed against.
    const inner = localMarkers(second.events);
    expect(inner[0]).toBe("yield:root:0");
    expect(inner[inner.length - 1]).toBe("close:root");
    expect(model.entries[1].scope.marker).toBe("entry-2:yield:root:0");
    expect(
      model.entries[1].transcript.filter((row) => row.kind === "terminal").map((row) => row.marker),
    ).toEqual(["entry-2:close:root"]);
    expect(model.entries[1].transcript.every((row) => row.marker.startsWith("entry-2:"))).toBe(
      true,
    );
  });

  it("EM1: a raw close:root cannot select the second entry's close", function* () {
    const { events } = yield* twoEntries();
    const model = projected(events);

    // The raw spelling is the first entry's close, and selecting it stops there.
    const atFirst = projected(events, "close:root");
    expect(atFirst.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
    expect(atFirst.head).toBe(false);
    expect(atFirst.terminal?.status).toBe("ok");

    // Only the namespaced spelling reaches the second entry's close.
    const atSecond = projected(events, "entry-2:close:root");
    expect(atSecond.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
    expect(atSecond.head).toBe(true);
    expect(atSecond.transcript).toEqual(model.transcript);
  });
});

describe("REPL entries: what each entry owns and what the next one inherits", () => {
  beforeAll(() => useTempFileCompiler());

  it("EP1: two successful entries own their own scopes, transcripts and outcomes", function* () {
    const { events } = yield* twoEntries();
    const model = projected(events);
    const [one, two] = model.entries;

    expect(one.source).toBe(FIRST);
    expect(two.source).toBe(INHERITING);
    expect(one.scope.source).toBe(FIRST);
    expect(one.terminal?.output).toContain("One: alpha");
    expect(two.terminal?.output).toContain("Three: alpha/first");
    // Neither transcript holds the other's rows, and together they are the
    // model's one chronology.
    expect(one.transcript.some((row) => row.marker.startsWith("entry-2:"))).toBe(false);
    expect(two.transcript.every((row) => row.marker.startsWith("entry-2:"))).toBe(true);
    expect([...one.transcript, ...two.transcript]).toEqual([...model.transcript]);
    expect(model.settled).toBe(true);
    expect(model.terminal).toBe(two.terminal);
  });

  it("EP1: the last durably published value wins, and an unpublished one never appears", function* () {
    const { events, runs } = yield* threeEntries();
    const model = projected(events);
    const [one, two, three] = model.entries;

    // The failing entry really failed, after really publishing.
    expect(runs[1].failure?.message).toContain("undeclaredInEntryTwo");
    expect(two.terminal?.status).toBe("err");

    expect(value(one.bindings, "token")).toBe("alpha");
    expect(value(one.bindings, "kept")).toBe("first");
    // Published before the failure, so it survives it.
    expect(value(two.bindings, "token")).toBe("beta");
    // Inherited across the failure untouched.
    expect(value(two.bindings, "kept")).toBe("first");
    // The failing block never published, so no entry holds the name at all.
    expect(two.bindings.map((binding) => binding.name)).not.toContain("lost");
    expect(three.bindings.map((binding) => binding.name)).not.toContain("lost");

    // And the third entry read exactly that, through the record the projection
    // derives — the last value wins.
    expect(three.terminal?.output).toContain("Three: beta/first");
    expect(entryInitialBindings(model)).toEqual({
      token: "beta",
      kept: "first",
      seen: "beta/first",
    });
  });

  it("EP1: a second entry edits its inherited value, and the first entry's does not move", function* () {
    const physical = new InMemoryStream();
    const first = yield* runEntry(physical, PUBLISHES_NESTED);
    expect(first.failure).toBe(undefined);

    // The projection of Entry 1, and the record a next entry starts from, both
    // captured before Entry 2 exists.
    const before = projected(yield* physical.readAll());
    const supplied = entryInitialBindings(before);
    expect(supplied).toEqual({ plan: { steps: ["draft"], counts: { runs: 1 } } });
    const published = value(before.entries[0].bindings, "plan");

    // Entry 2 is handed that record and edits what it inherited: pushing to an
    // inherited array is what any block does to any binding, and a durable eval
    // value it could not write to would not be an ordinary binding.
    const second = yield* runEntry(physical, EDITS_INHERITED, supplied);

    expect(second.failure).toBe(undefined);
    expect(second.output).toContain("Two: draft/build/2");

    // What Entry 2 edited was its own detached graph. Entry 1's projected value
    // is what it always was — in the model captured before, in the record that
    // was handed over, and in a fresh reading of the file now that two entries
    // are in it.
    expect(published).toEqual({ steps: ["draft"], counts: { runs: 1 } });
    expect(supplied).toEqual({ plan: { steps: ["draft"], counts: { runs: 1 } } });

    const after = projected(yield* physical.readAll());
    expect(after.entries).toHaveLength(2);
    expect(value(after.entries[0].bindings, "plan")).toEqual({
      steps: ["draft"],
      counts: { runs: 1 },
    });
    // Entry 2's own retained outcome is where its state becomes a fact. The
    // inherited copy belongs to Entry 2's root, so the mutation it made is
    // current root data when its result is acknowledged — declaring `seen` and
    // not `plan` does not undo the nested change to that object. What a later
    // entry or a cold reopen sees is still only what the file holds, never what
    // a process did after its result was retained.
    expect(value(after.entries[1].bindings, "plan")).toEqual({
      steps: ["draft", "build"],
      counts: { runs: 2 },
    });
    expect(value(after.entries[1].bindings, "seen")).toBe("draft/build/2");
  });

  it("EP1: a selected value is retained, inherited and queried again", function* () {
    const physical = new InMemoryStream();
    const first = yield* runEntry(physical, SELECTS_AND_RENDERS);
    expect(first.failure).toBe(undefined);

    // Both renderers wrote the same selected value in their own spelling, and
    // the entry's own output is what a person read.
    expect(first.output).toContain('[\n  "ping"\n]');
    expect(first.output).toContain("- ping\n");
    expect(first.output).toContain("One: ping");

    // What the entry retained is the structure, not either rendering of it —
    // the selected binding itself is ordinary root data, beside the value it
    // was selected from.
    const before = projected(yield* physical.readAll());
    expect(value(before.entries[0].bindings, "failing")).toEqual(["ping"]);
    expect(value(before.entries[0].bindings, "selected")).toEqual(["ping"]);
    const supplied = entryInitialBindings(before);
    expect(supplied).toEqual({
      report: {
        service: "api",
        checks: [
          { name: "boot", ok: true },
          { name: "ping", ok: false },
        ],
      },
      failing: ["ping"],
      selected: ["ping"],
      picked: "ping",
    });

    // The next entry inherits that value and queries it without `as`, so what
    // it prints is JSON — a selected string arrives quoted.
    const second = yield* runEntry(physical, QUERIES_INHERITED, supplied);
    expect(second.failure).toBe(undefined);
    expect(second.output).toContain('"ping"');

    // Entry 1 is where it was: its own retained value did not move, and the
    // record handed over is unchanged.
    const after = projected(yield* physical.readAll());
    expect(after.entries).toHaveLength(2);
    expect(value(after.entries[0].bindings, "selected")).toEqual(["ping"]);
    expect(supplied.selected).toEqual(["ping"]);
    // The second entry computed nothing of its own to publish, so what it
    // retains is exactly the names it inherited: querying a value is not an
    // effect with a record of its own.
    expect(after.entries[1].bindings.map((binding) => binding.name).sort()).toEqual([
      "failing",
      "picked",
      "report",
      "selected",
    ]);
  });

  it("EP1: a retained `props` is the entry's own and reaches no successor", function* () {
    const physical = new InMemoryStream();
    const run = yield* runEntry(physical, PUBLISHES_PROPS);
    const events = yield* physical.readAll();
    const model = projected(events);
    const [only] = model.entries;

    // It really was published: the run succeeded and the record holds the name.
    expect(run.failure).toBe(undefined);
    expect(only.scope.bindings.map((binding) => binding.name)).toContain("props");
    expect(value(only.scope.bindings, "props")).toBe("retained");

    // And it is absent from the effective bindings and from the record a next
    // entry would start from — rather than listed there and then silently
    // dropped by the execution that already owns its own props namespace.
    expect(only.bindings.map((binding) => binding.name)).toEqual(["token"]);
    expect(entryInitialBindings(model)).toEqual({ token: "gamma" });

    // A second entry therefore starts, and sees its own props rather than the
    // string the first entry published under that name.
    const second = yield* runEntry(physical, INHERITING_PROPS, entryInitialBindings(model));
    expect(second.failure).toBe(undefined);
    expect(second.output).toContain("Two: gamma/object");
  });

  it("EP1: a retained export name no binding can have refuses projection", function* () {
    const physical = new InMemoryStream();
    yield* runEntry(physical, FIRST);
    const events = yield* physical.readAll();

    // The real journal's one eval record, republishing its values under a name
    // no eval block could have bound. Projection has to stop here: carried
    // through, the name reaches a later entry's generated preamble and fails
    // there as a syntax error about a document that never wrote it.
    for (const name of ["not-a-binding", "1st", "with space", "class"]) {
      expect(refusal(renamedExport(events, name))).toContain("no binding can have");
    }

    // `__output` is not a binding name and keeps its own meaning, so the
    // untouched journal still reads.
    expect(projected(events).entries).toHaveLength(1);
  });

  it("EP1: a failed and a cancelled entry each permit a successor", function* () {
    const { events } = yield* threeEntries();
    const [, second] = partitioned(events);

    // A failure already permitted the third entry above. Cancellation is the
    // same boundary with a different outcome, so the second entry's close is
    // replaced by the cancelled close the protocol writes — cancelling a live
    // run is the lifecycle boundary a later slice owns.
    const interrupted = projected(withClose(events, second, cancelled("root")));
    const [one, two, three] = interrupted.entries;

    expect(interrupted.entries.map((entry) => entry.key)).toEqual([
      "entry-1",
      "entry-2",
      "entry-3",
    ]);
    expect(two.terminal?.status).toBe("cancelled");
    expect(two.settled).toBe(true);
    // Values published before the interruption survive it, and the entry after
    // it still inherits them.
    expect(value(one.bindings, "token")).toBe("alpha");
    expect(value(two.bindings, "token")).toBe("beta");
    expect(value(three.bindings, "token")).toBe("beta");
  });

  it("EP1: an unfinished entry followed by another admission refuses atomically", function* () {
    const physical = new InMemoryStream();
    yield* runEntry(physical, FIRST);
    const events = yield* physical.readAll();
    const [first] = partitioned(events);

    // The unfinished entry alone is a readable prefix with no outcome yet.
    const unfinished = projected(first.events.slice(0, -1));
    expect(unfinished.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
    expect(unfinished.settled).toBe(false);
    expect(unfinished.terminal).toBe(undefined);

    // Admitting another entry on top of it refuses the whole prefix.
    expect(refusal([...first.events.slice(0, -1), first.events[0]])).toContain(
      "a second entry before the first one settled",
    );
  });
});

describe("REPL entries: what a one-entry history still does", () => {
  beforeAll(() => useTempFileCompiler());

  it("BC1: a successful one-entry journal projects entry-1 with its own spellings", function* () {
    const physical = new InMemoryStream();
    const run = yield* runEntry(physical, FIRST);
    const events = yield* physical.readAll();
    const model = projected(events);
    const raw = localMarkers(events);

    expect(model.entries).toHaveLength(1);
    const [only] = model.entries;
    expect(only.key).toBe("entry-1");
    expect(only.order).toBe(1);
    expect(only.scope.key).toBe("entry-1");
    expect(only.scope.kind).toBe("entry");
    // Every marker is the spelling a one-entry history has always had: no key
    // prefix anywhere in the model.
    expect(model.transcript.filter((row) => !raw.includes(row.marker))).toEqual([]);
    expect(model.checkpoints.filter((checkpoint) => !raw.includes(checkpoint.marker))).toEqual([]);
    expect(model.checkpoints.some((checkpoint) => checkpoint.marker.includes("entry-"))).toBe(
      false,
    );
    expect(model.checkpoints[0].label).toBe("Entry 1 admitted");
    expect(model.settled).toBe(true);
    expect(model.terminal?.status).toBe("ok");
    expect(model.terminal?.output).toBe(run.output);
    // The whole-model readings and the one entry's readings are the same values.
    expect(model.transcript).toEqual(only.transcript);
    expect(model.checkpoints).toEqual(only.checkpoints);
    expect(model.terminal).toBe(only.terminal);
  });

  it("BC1: a one-entry failure and a one-entry cancellation keep their outcomes", function* () {
    const physical = new InMemoryStream();
    const run = yield* runEntry(physical, FAILING);
    const events = yield* physical.readAll();
    const failed = projected(events);

    expect(run.failure).toBeDefined();
    expect(failed.entries).toHaveLength(1);
    expect(failed.entries[0].key).toBe("entry-1");
    expect(failed.terminal?.status).toBe("err");
    expect(failed.settled).toBe(true);
    // Published before it failed, and still the entry's value.
    expect(value(failed.entries[0].bindings, "token")).toBe("beta");

    const [segment] = partitioned(events);
    const interrupted = projected(withClose(events, segment, cancelled("root")));
    expect(interrupted.entries[0].key).toBe("entry-1");
    expect(interrupted.terminal?.status).toBe("cancelled");
    expect(interrupted.terminal?.output).toBe("");
  });

  it("BC1: a one-entry historical prefix keeps its marker and its head reading", function* () {
    const physical = new InMemoryStream();
    yield* runEntry(physical, FIRST);
    const events = yield* physical.readAll();
    const raw = localMarkers(events);

    const historical = projected(events, raw[1]);
    expect(historical.selection).toBe(raw[1]);
    expect(historical.head).toBe(false);
    expect(historical.settled).toBe(false);
    expect(historical.entries).toHaveLength(1);
    expect(historical.transcript.map((row) => row.marker)).toEqual(raw.slice(0, 2));

    // Selecting the whole file is the head again, with nothing shortened.
    const head = projected(events, raw[raw.length - 1]);
    expect(head.head).toBe(true);
    expect(head.transcript).toEqual(projected(events).transcript);
  });

  it("BC1: an empty journal and the refusals a one-entry history had are unchanged", function* () {
    const empty = projected([]);
    expect(empty.entries).toEqual([]);
    expect(empty.settled).toBe(false);
    expect(empty.terminal).toBe(undefined);
    expect(empty.head).toBe(true);

    const physical = new InMemoryStream();
    yield* runEntry(physical, FIRST);
    const events = yield* physical.readAll();

    expect(refusal(events, "yield:root:99")).toContain("not in this journal");
    expect(refusal(events, "")).toContain("not in this journal");
    expect(refusal(events.slice(1))).toContain("before it admitted its entry");
    expect(refusal([...events, events[events.length - 1]])).toContain(
      "records an entry settling that it never admitted",
    );
  });
});

/**
 * One entry that publishes a value and then waits on a question.
 *
 * The hold every row that needs a *running* entry uses: a question is the one
 * place an ordinary document stops and waits for somebody, and the row answering
 * it is what releases the entry. Nothing here waits on the scheduler.
 */
const ASKS = [
  "```js eval",
  'const token = "held";',
  "const schema = {",
  '  type: "object",',
  '  properties: { decision: { type: "string", enum: ["go"] } },',
  '  required: ["decision"],',
  "  additionalProperties: false,",
  "};",
  "```",
  "",
  '<Elicit schema={schema} as="answer">Go?</Elicit>',
  "",
  "One: {answer.decision}",
  "",
].join("\n");

/** One entry that publishes nothing and asks nothing. */
const PLAIN = "Plain.\n";

/**
 * How long a wait a correct session opens immediately may go unopened before it
 * is called a deadlock.
 *
 * Never reached by a passing run: every wait below is opened by the session, the
 * document or the execution's own teardown. It bounds the failure mode only, so a
 * defect that stops opening one says which it stopped opening instead of hanging.
 */
const DEADLOCK_MS = 10_000;

/** One gate a row opens itself, so no row depends on scheduler timing. */
interface Gate {
  open(): void;
  readonly opened: Operation<void>;
}

function gate(): Gate {
  const resolvers = withResolvers<void>();
  let settled = false;
  return {
    open(): void {
      if (!settled) {
        settled = true;
        resolvers.resolve();
      }
    },
    get opened(): Operation<void> {
      return resolvers.operation;
    },
  };
}

function* awaiting(what: string, held: Operation<void>): Operation<void> {
  const reached = yield* race([
    (function* (): Operation<boolean> {
      yield* held;
      return true;
    })(),
    (function* (): Operation<boolean> {
      yield* sleep(DEADLOCK_MS);
      return false;
    })(),
  ]);
  if (!reached) {
    throw new Error(`${what} never happened`);
  }
}

/**
 * An installation whose own teardown waits.
 *
 * Its `ensure` is registered inside the execution, so it holds *that
 * execution's* teardown: by the time it is entered the root close is already in
 * the file and the task that wrote it has not finished coming down. That is the
 * one state where "this entry settled" and "this entry's task has been joined"
 * disagree, and the only honest way to stand in it is to hold it open.
 *
 * Every row that installs it releases in a `finally`, because a held finalizer is
 * the session's teardown correctly refusing to finish — which cannot be told
 * from a hang by waiting longer.
 */
function holdingTeardown(entered: Gate, release: Gate): ExecutionInstallation {
  return {
    *install(): Operation<void> {
      yield* ensure(function* () {
        entered.open();
        yield* release.opened;
      });
    },
  };
}

function replExecution(events: readonly DurableEvent[] = []): ReplExecution {
  return { id: "entries", stream: new InMemoryStream([...events]) };
}

function opened(result: Result<ReplSession>): ReplSession {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

function refusedSession(result: Result<ReplSession>): Error {
  if (result.ok) {
    throw new Error("this session was handed back, and it must be refused");
  }
  return result.error;
}

function refusedSubmission(result: Result<unknown>): Error {
  if (result.ok) {
    throw new Error("this submission started an entry, and it must be refused");
  }
  return result.error;
}

function accepted(result: Result<unknown>): void {
  if (!result.ok) {
    throw result.error;
  }
}

/**
 * How many entry tasks this journal records having been started.
 *
 * One root admission is one task: an execution writes that record before it does
 * anything else, so a second task over one execution leaves a second one behind
 * whatever else it managed to do.
 */
function started(events: readonly DurableEvent[]): number {
  return events.filter(
    (event) =>
      event.type === "yield" &&
      event.description.type === "import_component" &&
      event.description.name === ROOT_IMPORT,
  ).length;
}

/** The question this session is asking, once it is asking one. */
function* asking(session: ReplSession): Operation<ReplQuestion> {
  const changes = yield* session.elicitation.changes;
  const pending = session.overlay.question;
  if (pending !== undefined) {
    return pending;
  }
  yield* awaiting(
    "the entry reaching its question",
    (function* (): Operation<void> {
      let next = yield* changes.next();
      while (!next.done && next.value === undefined) {
        next = yield* changes.next();
      }
    })(),
  );
  const asked = session.overlay.question;
  if (asked === undefined) {
    throw new Error("the session announced a question and then had none");
  }
  return asked;
}

/**
 * What a run really performed, counted where performing it happens.
 *
 * Not at the durable operations: replay enters those and hands back what was
 * recorded, so counting them would count restoration as work. A component's
 * source is read inside the recorded selection and an eval block is compiled
 * inside the recorded evaluation, so both are zero for anything replay restored.
 */
interface Performed {
  readonly reads: string[];
  compiles: number;
}

function* countPerformed(): Operation<Performed> {
  const performed: Performed = { reads: [], compiles: 0 };
  yield* API.Fs.around({
    *readTextFile([path], next) {
      performed.reads.push(path);
      return yield* next(path);
    },
  });
  yield* API.Env.around({
    *compile([source, options], next) {
      performed.compiles++;
      return yield* next(source, options);
    },
  });
  return performed;
}

describe("REPL entries: one session, one entry task, in turn", () => {
  beforeAll(() => useTempFileCompiler());
  beforeEach(journalBeforeEach(OWNER));

  const firstTask = "EL1: the first entry starts exactly one task";
  it(firstTask, () =>
    captureReplEntry(
      { owner: OWNER, name: firstTask },
      "entries",
      INLINE_SOURCE_PATH,
      function* (holder) {
        yield* scoped(function* () {
          const session = opened(yield* submitReplEntry({ execution: holder, source: FIRST }));
          yield* session.join();

          expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
          expect(session.model.settled).toBe(true);
          expect(session.live).toBe(false);
        });
        expect(started(yield* holder.stream.readAll())).toBe(1);
      },
    ),
  );

  const busySubmission = "EL1: a submission while an entry is running refuses and starts nothing";
  it(busySubmission, () =>
    captureReplEntry(
      { owner: OWNER, name: busySubmission },
      "entries",
      INLINE_SOURCE_PATH,
      function* (holder) {
        yield* scoped(function* () {
          const session = opened(yield* submitReplEntry({ execution: holder, source: ASKS }));
          const question = yield* asking(session);
          const held = yield* holder.stream.readAll();

          const error = refusedSubmission(yield* session.submit(PLAIN));
          // Named for the entry in the way, rather than for which of the two
          // conditions fired: what this row claims is that a submission arriving
          // while an entry runs refuses and starts nothing.
          expect(error.name).toBe("ReplLifecycleError");
          expect(error.message).toContain("entry-1");
          // Nothing started: the file has not moved, no second root was admitted, and
          // the question this entry is waiting on is the one it was waiting on.
          expect(yield* holder.stream.readAll()).toEqual(held);
          expect(started(held)).toBe(1);
          expect(session.overlay.question).toBe(question);

          question.submit({ decision: "go" });
          yield* session.join();
        });
        expect(started(yield* holder.stream.readAll())).toBe(1);
      },
    ),
  );

  it("EL1: terminal and unjoined still refuses; the join lets the next one start", function* () {
    const holder: ReplExecution = {
      id: "entries",
      stream: yield* useJournalStream(INLINE_SOURCE_PATH),
    };
    const entered = gate();
    const release = gate();
    try {
      yield* scoped(function* () {
        // Released from inside this scope as well as outside it. An assertion
        // that throws while a finalizer is parked would otherwise deadlock the
        // teardown it is holding, and a deadlock reports as a timeout rather
        // than as the assertion that failed.
        try {
          const session = opened(
            yield* submitReplEntry({
              execution: holder,
              source: FIRST,
              installations: [holdingTeardown(entered, release)],
            }),
          );
          yield* awaiting("the first entry reaching its own teardown", entered.opened);

          // The history says this entry settled, and the session still owns the
          // task that settled it.
          expect(session.model.entries[0]?.settled).toBe(true);
          expect(session.model.entries[0]?.terminal?.status).toBe("ok");
          expect(session.live).toBe(true);

          const error = refusedSubmission(yield* session.submit(INHERITING));
          expect(error.name).toBe("ReplLifecycleError");
          expect(started(yield* holder.stream.readAll())).toBe(1);

          release.open();
          // The join is the second fact, and it is what makes the next submission
          // a start rather than an overlap.
          yield* session.join();
          accepted(yield* session.submit(INHERITING));
          yield* session.join();

          expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
          expect(session.model.entries[1]?.terminal?.output).toContain("Three: alpha/first");
        } finally {
          release.open();
        }
      });
    } finally {
      release.open();
    }
    expect(started(yield* holder.stream.readAll())).toBe(2);
  });

  it("EL1: a later entry receives only what earlier entries durably published", function* () {
    const holder: ReplExecution = {
      id: "entries",
      stream: yield* useJournalStream(INLINE_SOURCE_PATH),
    };
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: holder, source: FIRST }));
      yield* session.join();
      accepted(yield* session.submit(INHERITING));
      yield* session.join();

      const [first, second] = session.model.entries;
      expect(second.terminal?.output).toContain("Three: alpha/first");
      // Exactly the two names the first entry retained, and nothing else: the
      // record handed to the second entry is the one a cold command derives from
      // the same bytes, not a reading of what this process had in memory.
      expect(entryInitialBindings(session.model, second)).toEqual({
        token: "alpha",
        kept: "first",
      });
      expect(first.bindings.map((binding) => binding.name)).toEqual(["token", "kept"]);
      // And the first entry inherits nothing, because nothing precedes it.
      expect(entryInitialBindings(session.model, first)).toEqual({});
    });
  });

  it("EL1: a failed entry permits the next one; an interrupted one permits none", function* () {
    const holder: ReplExecution = {
      id: "entries",
      stream: yield* useJournalStream(INLINE_SOURCE_PATH),
    };
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: holder, source: FIRST }));
      yield* session.join();

      accepted(yield* session.submit(FAILING));
      expect((yield* session.join()).ok).toBe(false);
      expect(session.model.entries[1]?.terminal?.status).toBe("err");

      // A failure is an outcome, and an outcome is what a successor waits for.
      // What the failing entry published before failing survives.
      accepted(yield* session.submit(INHERITING));
      yield* session.join();
      expect(session.model.entries.map((entry) => entry.key)).toEqual([
        "entry-1",
        "entry-2",
        "entry-3",
      ]);
      expect(session.model.entries[2]?.terminal?.output).toContain("Three: beta/first");
    });

    // Measured rather than assumed: cancelling a held REPL entry appends no
    // terminal record at all, so what it leaves is an *unfinished* entry — and
    // nothing may follow one of those.
    const interrupted: ReplExecution = {
      id: "entries",
      stream: yield* useJournalStream(INLINE_SOURCE_PATH),
    };
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: interrupted, source: ASKS }));
      yield* asking(session);
    });
    const events = yield* interrupted.stream.readAll();
    expect(events.some((event) => event.type === "close")).toBe(false);
    expect(partitioned(events).map((segment) => segment.settled)).toEqual([false]);
    const blocked = refusedSession(
      yield* submitReplEntry({ execution: replExecution(events), source: PLAIN }),
    );
    expect(blocked.name).toBe("ReplLifecycleError");
    expect(blocked.message).toContain("has not settled");
  });

  it("EL1: a cancelled close permits a successor once its task has joined", function* () {
    // The close is doctored and only the close: the entry before it really ran,
    // and what is replaced is the terminal record a cancelled root writes. The
    // row above measures that this REPL's own cancellation appends no close, so
    // this is the one way to stand where a cancelled entry has settled.
    const physical = new InMemoryStream();
    yield* runEntry(physical, FIRST);
    const events = yield* physical.readAll();
    const [only] = partitioned(events);
    const holder = replExecution(withClose(events, only, cancelled("root")));

    yield* scoped(function* () {
      const session = opened(yield* openReplSession({ execution: holder }));
      expect(session.model.entries[0]?.terminal?.status).toBe("cancelled");
      // Nothing is running: a settled entry is read, never resumed.
      expect(session.live).toBe(false);

      accepted(yield* session.submit(INHERITING));
      yield* session.join();
      expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
      expect(session.model.entries[1]?.terminal?.output).toContain("Three: alpha/first");
    });
  });

  it("EL1: opening a settled two-entry history executes neither segment", function* () {
    const built = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: built, source: FIRST }));
      yield* session.join();
      accepted(yield* session.submit(INHERITING));
      yield* session.join();
    });
    const events = yield* built.stream.readAll();

    const holder = replExecution(events);
    yield* scoped(function* () {
      const performed = yield* countPerformed();
      const session = opened(yield* openReplSession({ execution: holder }));

      expect(session.live).toBe(false);
      expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
      expect(session.model.entries[1]?.terminal?.output).toContain("Three: alpha/first");
      yield* session.join();

      // Nothing was executed: no block compiled, no source read, and the file is
      // the bytes it was.
      expect(performed.compiles).toBe(0);
      expect(performed.reads).toEqual([]);
      expect(yield* holder.stream.readAll()).toEqual(events);
    });
  });

  it("EL1: opening an unfinished final segment resumes only that segment", function* () {
    const built = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: built, source: FIRST }));
      yield* session.join();
      accepted(yield* session.submit(ASKS));
      yield* asking(session);
    });
    const events = yield* built.stream.readAll();
    expect(partitioned(events).map((segment) => segment.settled)).toEqual([true, false]);

    const holder = replExecution(events);
    yield* scoped(function* () {
      const performed = yield* countPerformed();
      const session = opened(yield* openReplSession({ execution: holder }));

      // Resumed: the question this history never answered is being asked again by
      // the one segment that never finished.
      const question = yield* asking(session);
      expect(session.live).toBe(true);
      expect(session.model.entries.map((entry) => entry.settled)).toEqual([true, false]);
      // The settled segment did nothing, and the resumed one restored its own
      // work rather than doing it again. An execution handed the whole file would
      // have read the first entry's records as its own and diverged instead.
      expect(performed.compiles).toBe(0);

      question.submit({ decision: "go" });
      yield* session.join();
      expect(session.model.entries[1]?.terminal?.output).toContain("One: go");
      expect(started(yield* holder.stream.readAll())).toBe(2);
    });
  });

  const teardownRace = "EL1: teardown racing a submission starts no task and joins the one running";
  it(teardownRace, () =>
    captureReplEntry(
      { owner: OWNER, name: teardownRace },
      "entries",
      INLINE_SOURCE_PATH,
      function* (holder) {
        const entered = gate();
        const release = gate();
        // A child of this row's own scope, so the session it holds runs under the
        // same compiler and host the rest of the suite does. Teardown is then this
        // row's to begin, which is the whole point.
        const [scope, dispose] = createScope(yield* useScope());
        const held = withResolvers<ReplSession>();
        try {
          scope.run(function* () {
            const session = opened(
              yield* submitReplEntry({
                execution: holder,
                source: ASKS,
                installations: [holdingTeardown(entered, release)],
              }),
            );
            held.resolve(session);
            yield* suspend();
          });
          const session = yield* held.operation;
          yield* asking(session);
          const before = yield* holder.stream.readAll();

          const tearing = dispose();
          // Teardown has reached the running entry's own finalizers, which is as far
          // in as anything gets before the task is joined.
          yield* awaiting("this session reaching its teardown", entered.opened);

          const error = refusedSubmission(yield* session.submit(PLAIN));
          expect(error.name).toBe("ReplLifecycleError");
          expect(yield* holder.stream.readAll()).toEqual(before);

          release.open();
          // And the active task is joined, rather than abandoned: observing the
          // teardown is what says so.
          yield* until(tearing);
          expect(started(yield* holder.stream.readAll())).toBe(1);
          expect(holder.stream.onAppend).toBe(null);
        } finally {
          release.open();
        }
      },
    ),
  );

  it("EL1: an append the journal refuses opens no successor and mounts no task", function* () {
    const stream = new InMemoryStream();
    const appended = stream.append.bind(stream);
    stream.append = function* (event: DurableEvent): Operation<void> {
      if (event.type === "close" && event.coroutineId === "root") {
        throw new Error("this journal refused the record");
      }
      yield* appended(event);
    };
    const holder: ReplExecution = { id: "entries", stream };

    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: holder, source: FIRST }));
      expect((yield* session.join()).ok).toBe(false);

      // The close never landed, so this entry has no outcome — and an entry with
      // no outcome is one nothing may follow, however the append failed.
      expect(session.model.entries[0]?.settled).toBe(false);
      expect(session.model.terminal).toBe(undefined);
      const error = refusedSubmission(yield* session.submit(PLAIN));
      expect(error.name).toBe("ReplLifecycleError");
      expect(error.message).toContain("has not settled");

      // And nothing of the failed entry is still mounted: no execution is live
      // and no further task was started on its behalf.
      expect(session.live).toBe(false);
      expect(session.agent.turns).toEqual([]);
      expect(started(yield* holder.stream.readAll())).toBe(1);
    });
  });
});

/**
 * The widest accepted frame, stated here because layout keeps it private.
 *
 * The two sizes below are the two this Story's catalog has to work at: the
 * sidebar, where the catalog shares a column with the Sessions reading, and the
 * narrow outlet, where it has the screen to itself under the location and the
 * two surface controls.
 */
const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };

/** A process holding nothing live, which is also what a frozen prefix shows. */
const NOTHING_LIVE: ReplLive = Object.freeze({
  output: "",
  question: undefined,
  expansion: "playing",
  pausable: false,
  running: false,
  agent: NO_AGENT,
  lifecycle: NO_LIFECYCLE,
});

/** This process's overlay, exactly as the program reads it into a view. */
function liveReading(session: ReplSession): ReplLive {
  return {
    output: session.overlay.output,
    question: session.overlay.question,
    expansion: session.expansion.state,
    pausable: session.controller !== undefined,
    running: session.live,
    agent: session.agent,
    lifecycle: NO_LIFECYCLE,
  };
}

/** The view this state reads as, or the failure that stopped it. */
function reading(
  state: ReplState,
  model: ReplModel,
  live: ReplLive = NOTHING_LIVE,
  size: ReplTerminalSize = NARROW,
  focused?: string,
): ReplView {
  const resolved = viewFor(state, model, live, size, focused);
  if (!resolved.ok) {
    throw resolved.error;
  }
  return resolved.value;
}

/** Why this state has no view at all, which is what an atomic refusal leaves. */
function unreadable(state: ReplState, model: ReplModel): string {
  const resolved = viewFor(state, model, NOTHING_LIVE, NARROW);
  if (resolved.ok) {
    throw new Error("this state produced a view, and this model cannot answer it");
  }
  return resolved.error.message;
}

/** Every described row, flattened, with its key and label. */
function rowsOf(descriptions: readonly ReplDescription<ReplAction>[]): Array<{
  key: string;
  label: string;
}> {
  const found: Array<{ key: string; label: string }> = [];
  const walk = (description: ReplDescription<ReplAction>): void => {
    const read = readDescription(description);
    const named = fields(read.input);
    const label = named?.["label"] ?? named?.["text"] ?? "";
    found.push({ key: read.key, label: typeof label === "string" ? label : "" });
    for (const child of read.children ?? []) {
      walk(child);
    }
  };
  for (const description of descriptions) {
    walk(description);
  }
  return found;
}

/**
 * Measure one view with a real engine pair, as the product does.
 *
 * A window's rows are the rows the measurement left room for, so a test asking
 * what a view describes has to measure it. An engine may be handed in where one
 * test takes many frames; otherwise one is built for the question.
 */
function* measuring<T>(
  size: ReplTerminalSize,
  engine: ReplRenderer | undefined,
  body: (renderer: ReplRenderer) => Operation<T>,
): Operation<T> {
  if (engine !== undefined) {
    return yield* body(engine);
  }
  return yield* scoped(function* (): Operation<T> {
    return yield* body(yield* useReplRenderer(size));
  });
}

/** What one view's frame settled on: its measured widths and its admission. */
function* contextOf(view: ReplView, engine?: ReplRenderer): Operation<ReplPresentationContext> {
  return yield* measuring(view.size, engine, (renderer) => committedContext(renderer, view));
}

/** The descriptions this view produces, measured. */
function* describedBy(view: ReplView, engine?: ReplRenderer) {
  return rowsOf(presentationFor(view, yield* contextOf(view, engine)).descriptions);
}

/** The keys this view describes, in order. */
function* keysOf(view: ReplView, engine?: ReplRenderer): Operation<string[]> {
  return (yield* describedBy(view, engine)).map((one) => one.key);
}

/** The catalog rows this view describes, in the order it describes them. */
function* catalogOf(
  view: ReplView,
  engine?: ReplRenderer,
): Operation<Array<{ key: string; label: string }>> {
  return (yield* describedBy(view, engine)).filter(
    (one) => one.key.startsWith("entry:") || one.key.startsWith("scope:"),
  );
}

/**
 * One committed frame, as a test reads it back.
 *
 * Everything here comes from the frame that was drawn: which boxes the manifest
 * placed, which of them mounted a live node, and the geometry the engine gave
 * each one. Nothing works out where a row ought to be.
 */
interface Frame {
  readonly committed: ReplCommitted;
  /** The live node one placed key mounted, or none. */
  node(key: string): string | undefined;
  /** Whether this frame placed that key and offered it to a pointer. */
  targetable(key: string): boolean;
  /**
   * What one placed row drew, clipped to the width the frame gave it.
   *
   * The cell its own node contributed, cut to the geometry the engine reported:
   * a region clips horizontally, so text past its edge is painted nowhere. A
   * promise that falls outside the row is a promise this frame does not keep.
   */
  visible(key: string): string | undefined;
  /** The whole cell one placed row contributed, before any clipping. */
  cell(key: string): string | undefined;
  /** The geometry one placed row was given, or none. */
  bounds(key: string): ReplBounds | undefined;
  /** Where one named region landed, read from the committed frame. */
  region(name: ReplRegion): ReplBounds | undefined;
  /** Every key this frame placed. */
  readonly keys: readonly string[];
}

/** Commit one view into the real tree, refusing to assert past a rejected set. */
function* applied(
  tree: ReplTree<ReplAction>,
  view: ReplView,
  engine?: ReplRenderer,
): Operation<void> {
  yield* drawn(tree, view, view.size, engine);
}

/** The key of whatever holds focus now, as the root reads it. */
function keyedBy(tree: ReplTree<ReplAction>): string | undefined {
  const node = tree.focused();
  return node === undefined ? undefined : tree.keyOf(node);
}

/** The mounted node this key names, or none, which is what absence looks like. */
function nodeOf(tree: ReplTree<ReplAction>, key: string): string | undefined {
  return tree.mounted().find((id) => tree.keyOf(id) === key);
}

/** Mount one view and draw it at one size, exactly the way the program does. */
function* drawn(
  tree: ReplTree<ReplAction>,
  view: ReplView,
  _size: ReplTerminalSize,
  engine?: ReplRenderer,
): Operation<Frame> {
  const committed = yield* measuring(view.size, engine, (renderer) =>
    commitReplFrame(tree, renderer, view, 0, undefined),
  );
  if (!committed.ok) {
    throw committed.error;
  }
  const mounted = new Set(tree.mounted());
  const nodeByKey = new Map<string, string>();
  for (const node of mounted) {
    const key = tree.keyOf(node);
    if (key !== undefined) {
      nodeByKey.set(key, node);
    }
  }
  const placed = new Map<string, { node: string; control: boolean }>();
  for (const box of flatten(committed.value.manifest.root)) {
    if (box.key === undefined) {
      continue;
    }
    const node = nodeByKey.get(box.key);
    if (node !== undefined) {
      placed.set(box.key, { node, control: box.control });
    }
  }
  const cells = new Map<string, string>();
  for (const cell of tree.frame().cells) {
    cells.set(cell.node, cell.cell);
  }
  return {
    committed: committed.value,
    node: (key: string) => placed.get(key)?.node,
    targetable: (key: string) => placed.get(key)?.control === true,
    visible(key: string) {
      const node = placed.get(key)?.node;
      if (node === undefined) {
        return undefined;
      }
      const text = cells.get(node) ?? "";
      const { map } = committed.value.rendered;
      const bounds = map.boundsOf(node) ?? map.regionOf(node);
      return bounds === undefined ? text : text.slice(0, bounds.width);
    },
    cell(key: string) {
      const node = placed.get(key)?.node;
      return node === undefined ? undefined : cells.get(node);
    },
    bounds(key: string) {
      const node = placed.get(key)?.node;
      if (node === undefined) {
        return undefined;
      }
      // A control's geometry is in the target map; every other drawn row's is
      // published beside it, because where a row landed and whether it can be
      // activated are two different questions.
      const { map } = committed.value.rendered;
      return map.boundsOf(node) ?? map.regionOf(node);
    },
    region(name: ReplRegion) {
      const found = committed.value.manifest.regions.find((one) => one.region === name);
      return found === undefined ? undefined : committed.value.rendered.map.regionOf(found.id);
    },
    keys: Object.freeze([...placed.keys()]),
  };
}

/**
 * Point at one key the way the renderer's map resolves a pointer.
 *
 * Through the frame rather than through the tree: a row the frame did not place,
 * or placed and did not offer, is in no target map at all, so reaching for the
 * node directly would prove something no pointer can do.
 */
function* pointed(tree: ReplTree<ReplAction>, frame: Frame, key: string): Operation<ReplAction> {
  const node = frame.node(key);
  if (node === undefined) {
    throw new Error(`this frame placed no cell for ${key}`);
  }
  if (!frame.targetable(key)) {
    throw new Error(`${key} is placed but is in no target map`);
  }
  if (frame.committed.rendered.map.boundsOf(node) === undefined) {
    throw new Error(`${key} is a control this frame published no geometry for`);
  }
  const dispatched = yield* tree.dispatch({
    kind: "pointer",
    target: node,
    frame: tree.frame().id,
  });
  if (!dispatched.ok || dispatched.value.outcome !== "action") {
    throw new Error(`the pointer on ${key} produced no action`);
  }
  return dispatched.value.action;
}

/** Activate the focused control, and answer what it asked for. */
function* activated(tree: ReplTree<ReplAction>): Operation<ReplAction> {
  const dispatched = yield* tree.dispatch({ kind: "key", key: "Enter" });
  if (!dispatched.ok || dispatched.value.outcome !== "action") {
    throw new Error("the focused control produced no action");
  }
  return dispatched.value.action;
}

/** One action reduced, refusing to carry a refusal forward unnoticed. */
function* acted(
  state: ReplState,
  action: ReplAction,
  model: ReplModel,
  live: ReplLive = NOTHING_LIVE,
  size: ReplTerminalSize = NARROW,
  engine?: ReplRenderer,
): Operation<ReplState> {
  // Measured for the state this action is answered at, which is what the program
  // does before it reduces: a window moves within the capacity the screen is
  // showing, not one left over from an earlier size or reading.
  const view = reading(state, model, live, size);
  const next = reduceRepl(state, action, model, live, (yield* contextOf(view, engine)).admission);
  if (next.state.refusal !== undefined) {
    throw new Error(`${action.kind} was refused: ${next.state.refusal}`);
  }
  return next.state;
}

/** The same state carrying one draft, in the state and in the location together. */
function drafting(state: ReplState, draft: string): ReplState {
  return Object.freeze({
    ...state,
    draft,
    route: Object.freeze({ ...state.route, draft: draft.length === 0 ? undefined : draft }),
  });
}

/** The same state selecting one entry and the scopes beneath it. */
function selecting(state: ReplState, ...scopes: readonly string[]): ReplState {
  return Object.freeze({
    ...state,
    route: Object.freeze({ ...state.route, scopes: Object.freeze([...scopes]) }),
  });
}

/** The same state frozen at one history position, the way the action freezes it. */
function frozenAt(state: ReplState, marker: string): ReplState {
  return Object.freeze({
    ...state,
    route: Object.freeze({ ...state.route, at: marker, inspect: true }),
  });
}

const EXECUTION = "entries";

/**
 * Enough entries that no accepted frame can place the whole catalog.
 *
 * Each one is trivial and settles immediately: what these rows are about is how
 * many rows the catalog has, not what any of them did.
 */
function* manyEntries(count: number): Operation<DurableEvent[]> {
  const physical = new InMemoryStream();
  for (let at = 1; at <= count; at += 1) {
    yield* runEntry(physical, `Entry ${at}.\n`);
  }
  return yield* physical.readAll();
}

describe("REPL entries: the draft, the gate and the position", () => {
  beforeAll(() => useTempFileCompiler());

  it("ER1: the draft stays editable while an entry runs and while history is read", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: holder, source: ASKS }));
      const question = yield* asking(session);
      // An entry is running: the question is what is holding it open.
      expect(session.live).toBe(true);
      expect(session.model.entries[0]?.settled).toBe(false);

      // Typing reaches the draft, not the entry. An admitted entry is
      // immutable, so there was never one these keystrokes could edit.
      const live = liveReading(session);
      let state = initialState(EXECUTION);
      for (const text of ["next", " entry"]) {
        state = yield* acted(state, { kind: "type", text }, session.model, live);
      }
      expect(state.draft).toBe("next entry");
      // And the location says so, which is how a second process arrives at it.
      expect(state.route.draft).toBe("next entry");
      expect(reading(state, session.model, live).location).toContain("draft=next%20entry");

      // Backspace is the same keystroke on the same field.
      state = yield* acted(state, { kind: "erase" }, session.model, live);
      expect(state.draft).toBe("next entr");

      // The same while a history position is being inspected: inspection
      // freezes durable state, and the draft is not durable state.
      const marker = session.model.checkpoints[0]?.marker;
      if (marker === undefined) {
        throw new Error("a running entry has offered at least one position");
      }
      const prefix = projected(yield* holder.stream.readAll(), marker);
      let inspecting = frozenAt(drafting(initialState(EXECUTION), "typed"), marker);
      inspecting = yield* acted(inspecting, { kind: "type", text: " more" }, prefix);
      expect(inspecting.draft).toBe("typed more");
      expect(inspecting.route.at).toBe(marker);
      expect(inspecting.route.inspect).toBe(true);

      question.submit({ decision: "go" });
      yield* session.join();
    });
  });

  it("ER1: Run refuses at every closed gate, starts nothing and keeps the exact draft", function* () {
    const holder = replExecution();
    const entered = gate();
    const release = gate();
    const DRAFT = "One: {token}\n";
    try {
      yield* scoped(function* () {
        try {
          const session = opened(
            yield* submitReplEntry({
              execution: holder,
              source: ASKS,
              installations: [holdingTeardown(entered, release)],
            }),
          );
          const question = yield* asking(session);
          const standing = drafting(initialState(EXECUTION), DRAFT);

          // [1] While the entry is running. The reducer asks for the
          // submission, because whether this is a moment to submit is the
          // session's to answer; the session refuses and starts nothing, and
          // the draft is exactly as it was typed.
          const whileRunning = reduceRepl(
            standing,
            { kind: "submit" },
            session.model,
            liveReading(session),
          );
          expect(whileRunning.intent).toEqual({ kind: "submit", source: DRAFT, revision: 0 });
          expect(whileRunning.state.draft).toBe(DRAFT);
          const running = refusedSubmission(yield* session.submit(DRAFT));
          expect(running.name).toBe("ReplLifecycleError");
          expect(running.message).toContain("has not finished");
          expect(started(yield* holder.stream.readAll())).toBe(1);

          // [2] Terminal, and not yet joined. The history says the entry
          // settled and the session still owns the task that settled it.
          question.submit({ decision: "go" });
          yield* awaiting("the first entry reaching its own teardown", entered.opened);
          expect(session.model.entries[0]?.settled).toBe(true);
          expect(session.live).toBe(true);
          const unjoined = refusedSubmission(yield* session.submit(DRAFT));
          expect(unjoined.name).toBe("ReplLifecycleError");
          expect(started(yield* holder.stream.readAll())).toBe(1);

          // [3] At a frozen position, where the reducer itself refuses: there
          // is no inheritance boundary here that is not a fork, so no intent
          // leaves this screen at all.
          const marker = session.model.entries[0]?.scope.marker;
          if (marker === undefined) {
            throw new Error("an admitted entry has an admission marker");
          }
          const historical = reduceRepl(
            frozenAt(standing, marker),
            { kind: "submit" },
            projected(yield* holder.stream.readAll(), marker),
            NOTHING_LIVE,
          );
          expect(historical.intent).toEqual({ kind: "none" });
          expect(historical.state.refusal).toContain("Return to the live head");
          expect(historical.state.draft).toBe(DRAFT);
          // Byte for byte, and everything beside it stands: the route, the
          // selection, the surface and the position are all untouched.
          expect(historical.state.route.draft).toBe(DRAFT);
          expect(historical.state.route.at).toBe(marker);
          expect(historical.state.route.surface).toBe("entries");
          expect(started(yield* holder.stream.readAll())).toBe(1);
        } finally {
          release.open();
        }
      });
    } finally {
      release.open();
    }
    expect(started(yield* holder.stream.readAll())).toBe(1);
  });

  it("ER1: the preserved draft becomes the exact next entry, and only then clears", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: holder, source: FIRST }));
      yield* session.join();

      const standing = drafting(initialState(EXECUTION), INHERITING);
      const asked = reduceRepl(standing, { kind: "submit" }, session.model, liveReading(session));
      expect(asked.intent).toEqual({ kind: "submit", source: INHERITING, revision: 0 });
      // Still there while the submission is in flight: a preflight refusal is
      // the one moment somebody most needs their document back.
      expect(asked.state.draft).toBe(INHERITING);

      accepted(yield* session.submit(INHERITING));
      yield* session.join();

      // The source the journal retained is the draft, character for character.
      const admittedEntry = session.model.entries[1];
      expect(admittedEntry?.source).toBe(INHERITING);
      // And the key is the one the session really assigned, not a constant.
      expect(admittedEntry?.key).toBe("entry-2");
      expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);

      // Only now does it clear — from the state and from the location together.
      const after = admitted(asked.state);
      expect(after.draft).toBe("");
      expect(after.route.draft).toBe(undefined);

      // And the entry that was just admitted is the one navigation reaches.
      const key = admittedEntry?.key ?? "";
      const selected = yield* acted(after, { kind: "select-scope", scopes: [key] }, session.model);
      expect(selected.route.scopes).toEqual([key]);
      expect(reading(selected, session.model).selection.entry?.key).toBe(key);
    });
  });

  it("ER1: a prefix before the selected entry clears only that suffix", function* () {
    const { events } = yield* twoEntries();
    const head = projected(events);
    const second = head.entries[1];
    if (second === undefined) {
      throw new Error("this journal admits two entries");
    }
    // A position strictly before the second entry's admission: the first
    // entry's own close, which is the last thing that happened before it.
    const before = head.entries[0]?.terminal === undefined ? undefined : "close:root";
    if (before === undefined) {
      throw new Error("the first entry settled");
    }
    const prefix = projected(events, before);
    expect(prefix.entries.map((entry) => entry.key)).toEqual(["entry-1"]);

    // Standing on the second entry, with a draft, on this surface.
    const standing = frozenAt(
      selecting(drafting(initialState(EXECUTION), "still typing"), second.key),
      before,
    );
    // Nothing resolves there, which is what makes the clearing necessary rather
    // than cosmetic.
    expect(unreadable(standing, prefix)).toContain("no entry-2");

    const cleared = withoutAbsentEntry(standing, prefix);
    if (cleared === undefined) {
      throw new Error("a selected entry absent from this prefix has a suffix to clear");
    }
    // Exactly the suffix, and no replacement guessed in its place.
    expect(cleared.route.scopes).toEqual([]);
    expect(reading(cleared, prefix).selection.entry).toBe(undefined);
    // Everything else stands.
    expect(cleared.draft).toBe("still typing");
    expect(cleared.route.draft).toBe("still typing");
    expect(cleared.route.surface).toBe("entries");
    expect(cleared.route.at).toBe(before);
    expect(cleared.route.inspect).toBe(true);
    expect(cleared.route.session).toBe(standing.route.session);

    // A prefix that still holds the selected entry has nothing to clear, so
    // this never fires on an ordinary history action.
    expect(withoutAbsentEntry(frozenAt(selecting(standing, "entry-1"), before), prefix)).toBe(
      undefined,
    );
    // And it is the history action's remedy alone: a location opened directly
    // at the live head naming an absent entry is refused whole, never adjusted.
    expect(withoutAbsentEntry(selecting(initialState(EXECUTION), "entry-9"), head)).toBe(undefined);
  });

  it("ER1: returning live restores the catalog and keeps the draft", function* () {
    const { events } = yield* twoEntries();
    const head = projected(events);
    const prefix = projected(events, "close:root");

    const standing = frozenAt(drafting(initialState(EXECUTION), "kept"), "close:root");
    // One entry is all this prefix holds.
    expect((yield* catalogOf(reading(standing, prefix))).map((one) => one.key)).toEqual([
      "entry:entry-1",
    ]);

    const live = yield* acted(standing, { kind: "go-live" }, prefix);
    expect(live.route.at).toBe(undefined);
    expect(live.route.inspect).toBe(false);
    // The head catalog is back, whole.
    expect((yield* catalogOf(reading(live, head))).map((one) => one.key)).toEqual([
      "entry:entry-1",
      "entry:entry-2",
    ]);
    // And the draft came with it, in the state and in the location.
    expect(live.draft).toBe("kept");
    expect(live.route.draft).toBe("kept");
    expect(reading(live, head).location).toContain("draft=kept");
  });

  it("ER1: submission inherits from the live head, never from the inspected prefix", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: holder, source: FIRST }));
      yield* session.join();

      const head = session.model;
      const before = head.entries[0]?.scope.marker;
      if (before === undefined) {
        throw new Error("an admitted entry has an admission marker");
      }
      // A prefix at the first entry's admission, where it has published nothing
      // at all. If a historical prefix could become an inheritance boundary,
      // this is the one that would show it.
      const prefix = projected(yield* holder.stream.readAll(), before);
      expect(entryInitialBindings(prefix)).toEqual({});
      expect(entryInitialBindings(head)).toEqual({ token: "alpha", kept: "first" });

      // Submitted while that prefix is what the screen is showing. The entry
      // reads `token` and `kept`, which only the live head holds.
      accepted(yield* session.submit(INHERITING));
      yield* session.join();
      expect(session.model.entries[1]?.terminal?.status).toBe("ok");
      expect(session.model.entries[1]?.terminal?.output).toContain("Three: alpha/first");
    });
  });
});

describe("REPL entries: the catalog a person reads and reaches", () => {
  beforeAll(() => useTempFileCompiler());

  it("EU1: entries stay in admission order while their outcomes disagree", function* () {
    const { events } = yield* threeEntries();
    const model = projected(events);
    // Three outcomes that do not sort the way admission does: ok, err, ok.
    expect(model.entries.map((entry) => entry.terminal?.status)).toEqual(["ok", "err", "ok"]);

    const catalog = yield* catalogOf(reading(initialState(EXECUTION), model, NOTHING_LIVE, WIDE));
    expect(catalog.map((one) => one.key)).toEqual([
      "entry:entry-1",
      "entry:entry-2",
      "entry:entry-3",
    ]);
    // Each row carries its own place and its own outcome, so the four states a
    // reader must tell apart are told apart.
    expect(catalog.map((one) => one.label.trim().split(" ")[0])).toEqual(["1.", "2.", "3."]);
    expect(catalog[0]?.label).toContain("ok");
    expect(catalog[1]?.label).toContain("err");
    expect(catalog[2]?.label).toContain("ok");

    // An entry whose root has not closed says so rather than borrowing an
    // outcome: at its own admission, the third entry has settled nothing.
    const admission = model.entries[2]?.scope.marker;
    if (admission === undefined) {
      throw new Error("an admitted entry has an admission marker");
    }
    const unfinished = projected(events, admission);
    const last = yield* catalogOf(
      reading(frozenAt(initialState(EXECUTION), admission), unfinished, NOTHING_LIVE, WIDE),
    );
    expect(last.map((one) => one.key)).toEqual(["entry:entry-1", "entry:entry-2", "entry:entry-3"]);
    expect(last[2]?.label).toContain("unfinished");
  });

  it("EU1: wide and narrow keep the input and both surface selectors reachable", function* () {
    const events = yield* manyEntries(14);
    const model = projected(events);
    const state = drafting(initialState(EXECUTION), "typing the next one");
    const tree = yield* useReplTree<ReplAction>();

    for (const size of [WIDE, NARROW]) {
      const view = reading(state, model, NOTHING_LIVE, size);
      const frame = yield* drawn(tree, view, size);
      for (const key of ["footer:input", "sessions:heading", "entries:heading"]) {
        const placed = frame.node(key);
        expect([size.columns, key, placed !== undefined]).toEqual([size.columns, key, true]);
        expect([size.columns, key, frame.targetable(key)]).toEqual([size.columns, key, true]);
      }
      // Both selectors really take somebody to the other surface.
      expect(yield* pointed(tree, frame, "sessions:heading")).toEqual({
        kind: "select-surface",
        surface: "sessions",
      });
      expect(yield* pointed(tree, frame, "entries:heading")).toEqual({
        kind: "select-surface",
        surface: "entries",
      });
    }
  });

  it("EU1: a catalog longer than one window places and targets every row", function* () {
    const events = yield* manyEntries(14);
    const model = projected(events);
    const whole = model.entries.map((entry) => `entry:${entry.key}`);
    const tree = yield* useReplTree<ReplAction>();

    let state = initialState(EXECUTION);
    const first = reading(state, model, NOTHING_LIVE, NARROW);
    const shown = (yield* catalogOf(first)).map((one) => one.key);
    // More catalog than this frame can place, and what it places is a prefix of
    // the whole thing rather than a sample of it.
    expect(whole.length).toBeGreaterThan(shown.length);
    expect(whole.slice(0, shown.length)).toEqual(shown);

    // Walked from the first clamped position to the last, through the real tree
    // and the real layout boundary. Only a placed, offered cell counts.
    const reached = new Set<string>();
    for (let press = 0; press < 60; press += 1) {
      const view = reading(state, model, NOTHING_LIVE, NARROW);
      const frame = yield* drawn(tree, view, NARROW);
      for (const key of whole) {
        const placed = frame.node(key);
        if (placed !== undefined && frame.targetable(key)) {
          reached.add(key);
        }
      }
      const next = yield* acted(
        state,
        { kind: "scroll-entries", delta: 1 },
        model,
        NOTHING_LIVE,
        NARROW,
      );
      if (next.viewports.entries === state.viewports.entries) {
        break;
      }
      state = next;
    }
    expect([...whole].filter((key) => !reached.has(key))).toEqual([]);

    // And scrolling back recovers the first window rather than travelling one
    // way only.
    let back = state;
    for (let press = 0; press < 60 && back.viewports.entries > 0; press += 1) {
      back = yield* acted(back, { kind: "scroll-entries", delta: -1 }, model, NOTHING_LIVE, NARROW);
    }
    expect(back.viewports.entries).toBe(0);
    expect(
      (yield* catalogOf(reading(back, model, NOTHING_LIVE, NARROW))).map((one) => one.key),
    ).toEqual(shown);
    // None of it reached the location: where somebody scrolled to is this
    // process's, and no second process can be sent to a row of it.
    expect(state.viewports.entries).toBeGreaterThan(0);
    expect(reading(state, model, NOTHING_LIVE, NARROW).location).toBe(
      reading(back, model, NOTHING_LIVE, NARROW).location,
    );
  });

  it("EU1: Enter and a frame-resolved pointer on one row ask for the same thing", function* () {
    const events = yield* manyEntries(14);
    const model = projected(events);
    const tree = yield* useReplTree<ReplAction>();
    const view = reading(initialState(EXECUTION), model, NOTHING_LIVE, NARROW);
    let frame = yield* drawn(tree, view, NARROW);

    const key = (yield* catalogOf(view))[2]?.key;
    if (key === undefined) {
      throw new Error("this window places more than two catalog rows");
    }
    const seeded = viewFor(
      { ...view.state, restore: { kind: "reveal", key } },
      view.model,
      view.live,
      view.size,
      view.focused,
      view.navigation,
    );
    if (!seeded.ok) {
      throw seeded.error;
    }
    frame = yield* drawn(tree, seeded.value, NARROW);
    const pressed = yield* activated(tree);
    expect(yield* pointed(tree, frame, key)).toEqual(pressed);
    expect(pressed).toEqual({ kind: "select-scope", scopes: [key.slice("entry:".length)] });
  });

  it("EU1: a row outside the window is unmounted, not laid out and in no target map", function* () {
    const events = yield* manyEntries(14);
    const model = projected(events);
    const tree = yield* useReplTree<ReplAction>();
    const state = initialState(EXECUTION);
    const view = reading(state, model, NOTHING_LIVE, NARROW);
    const shown = (yield* catalogOf(view)).map((one) => one.key);

    const beyond = model.entries
      .map((entry) => `entry:${entry.key}`)
      .find((key) => !shown.includes(key));
    if (beyond === undefined) {
      throw new Error("every entry was inside the first window");
    }
    const frame = yield* drawn(tree, view, NARROW);
    // Not described, so not mounted, not focusable, not drawn and in no map.
    expect(yield* keysOf(view)).not.toContain(beyond);
    expect(nodeOf(tree, beyond)).toBe(undefined);
    expect(frame.node(beyond)).toBe(undefined);
    // Window movement adds no activation controls.
    expect(frame.node("entries:earlier")).toBeUndefined();
    expect(frame.node("entries:later")).toBeUndefined();

    // Reached by scrolling, it is mounted, placed and offered.
    let at = state;
    for (let press = 0; press < 60; press += 1) {
      const reachedView = reading(at, model, NOTHING_LIVE, NARROW);
      if ((yield* catalogOf(reachedView)).some((one) => one.key === beyond)) {
        const reachedFrame = yield* drawn(tree, reachedView, NARROW);
        expect(nodeOf(tree, beyond)).toBeDefined();
        expect(reachedFrame.targetable(beyond)).toBe(true);
        return;
      }
      at = yield* acted(at, { kind: "scroll-entries", delta: 1 }, model, NOTHING_LIVE, NARROW);
    }
    throw new Error(`scrolling never reached ${beyond}`);
  });

  it("EU1: a resize clamps the drawn offset before the first scroll after it", function* () {
    const events = yield* manyEntries(14);
    const model = projected(events);

    // Scrolled to the end of the narrow window, where the offset is as large as
    // that frame allows.
    let narrow = initialState(EXECUTION);
    for (let press = 0; press < 60; press += 1) {
      const next = yield* acted(
        narrow,
        { kind: "scroll-entries", delta: 1 },
        model,
        NOTHING_LIVE,
        NARROW,
      );
      if (next.viewports.entries === narrow.viewports.entries) {
        break;
      }
      narrow = next;
    }
    expect(narrow.viewports.entries).toBeGreaterThan(0);

    // The sidebar holds more of the catalog, so the furthest this offset may go
    // is smaller there — and what was stored is now past it.
    const atEnd = yield* acted(
      narrow,
      { kind: "scroll-entries", delta: 1 },
      model,
      NOTHING_LIVE,
      WIDE,
    );
    const furthest = atEnd.viewports.entries;
    expect(furthest).toBeLessThan(narrow.viewports.entries);

    // One press back from the clamped position the frame is drawing, not from
    // the stale larger number: the screen moves on the first press rather than
    // spending it normalizing state nobody can see.
    const stepped = yield* acted(
      narrow,
      { kind: "scroll-entries", delta: -1 },
      model,
      NOTHING_LIVE,
      WIDE,
    );
    expect(stepped.viewports.entries).toBe(furthest - 1);
    expect(
      (yield* catalogOf(reading(stepped, model, NOTHING_LIVE, WIDE))).map((one) => one.key),
    ).not.toEqual(
      (yield* catalogOf(reading(narrow, model, NOTHING_LIVE, WIDE))).map((one) => one.key),
    );
  });
});

/**
 * One entry that prints before it waits on a question.
 *
 * The prose above the question is output the Journal has not settled, so a
 * session holding this entry at its question has a real live overlay — which
 * is the thing a reader looking at an *earlier* entry must not be shown.
 */
const PRINTS_THEN_ASKS = [
  "CHARLIE-LIVE",
  "",
  "```js eval",
  "const schema = {",
  '  type: "object",',
  '  properties: { decision: { type: "string", enum: ["go"] } },',
  '  required: ["decision"],',
  "  additionalProperties: false,",
  "};",
  "```",
  "",
  '<Elicit schema={schema} as="answer">Go?</Elicit>',
  "",
].join("\n");

/** One entry whose output names itself and nothing else. */
function saying(what: string): string {
  return `${what}\n`;
}

/**
 * The reading's rows this view draws, in order, as the text in each of them.
 *
 * #881 PR 2 replaced the transcript's record rows with the entry's reading, so
 * these are its rows. Each one opens with its rail, which says which region the
 * row is in rather than what the row says — so the rail and the gap after it are
 * dropped here, leaving what a reader reads.
 */
function* transcriptOf(view: ReplView): Operation<string[]> {
  return (yield* describedBy(view))
    .filter((one) => one.key.startsWith("reading:") && !one.key.startsWith("reading:output:live"))
    .map((one) => said(one.label))
    .filter((label) => label.length > 0);
}

/**
 * The Output half of the reading this view draws, caption included.
 *
 * For the cases that assert what an entry *produced*, which the
 * reading states separately from the source that produced it.
 */
function* outputOf(view: ReplView): Operation<string[]> {
  return (yield* describedBy(view))
    .filter((one) => one.key === "reading:caption:output" || one.key.startsWith("reading:output:"))
    .map((one) => said(one.label))
    .filter((label) => label.length > 0);
}

/**
 * The whole guidance sentence this view draws, across the rows it was cut into.
 *
 * Guidance is one sentence and the pane is as wide as it is, so a sentence
 * longer than the Transcript's own column is *wrapped* — `guidance` and then
 * `guidance:row:1`, `guidance:row:2` and so on. Nothing is dropped and nothing
 * is marked: the fitting keeps the space it cut at in the prefix, so joining
 * the rows with nothing between them reproduces the sentence exactly.
 *
 * Read this way rather than off the first row, which is a row and not the
 * sentence. Every caller here is asking what the screen says, and a reader of
 * one row would report a complete sentence as a truncated one at every width
 * narrow enough to wrap it.
 */
function* wholeGuidance(view: ReplView): Operation<string> {
  const rows = (yield* describedBy(view)).filter(
    (one) => one.key === "guidance" || one.key.startsWith("guidance:row:"),
  );
  if (rows.length === 0) {
    throw new Error("this view described no guidance row");
  }
  return rows.map((one) => one.label).join("");
}

/**
 * The Output half as one text, across the rows its width cut it into.
 *
 * A caption longer than the half it is drawn in is wrapped, and its
 * continuation carries the offset it was cut at — `reading:caption:output+33`
 * beside `reading:caption:output`. Each row is padded to the region, so the
 * rows are trimmed and rejoined with the single space the cut stood at, and the
 * result is compared on its words rather than on its spacing.
 *
 * {@link outputOf} is still the right reader for a question about *which rows*
 * a prefix shows. This is the one for a question about a sentence, and it fails
 * on a sentence that lost any of itself — a truncation leaves words missing and
 * a mark behind.
 */
function* outputText(view: ReplView): Operation<string> {
  return (yield* describedBy(view))
    .filter(
      (one) =>
        one.key === "reading:anchor" ||
        one.key === "reading:caption:output" ||
        one.key.startsWith("reading:caption:output+") ||
        one.key.startsWith("reading:output:"),
    )
    .map((one) => said(one.label))
    .filter((label) => label.length > 0)
    .join(" ");
}

/** The live overlay rows this view draws, in order. */
function* overlayOf(view: ReplView): Operation<string[]> {
  return (yield* describedBy(view))
    .filter((one) => one.key.startsWith("reading:output:live"))
    .map((one) => said(one.label));
}

/** What one reading row says, without the rail that says where it is. */
function said(label: string): string {
  return label.replace(/^[\u2502]\s*/, "").trim();
}

/** The Sessions rows this view draws, in order, with their labels. */
function* sessionsOf(view: ReplView): Operation<Array<{ key: string; label: string }>> {
  return (yield* describedBy(view)).filter((one) => one.key.startsWith("sessions:"));
}

describe("REPL entries: the transcript belongs to the entry that is selected", () => {
  beforeAll(() => useTempFileCompiler());

  it("EU1: each entry shows its own retained transcript, and no other entry's", function* () {
    const physical = new InMemoryStream();
    yield* runEntry(physical, saying("ALPHA-ONE"));
    yield* runEntry(physical, saying("BRAVO-TWO"));
    const model = projected(yield* physical.readAll());
    expect(model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);

    const standing = initialState(EXECUTION);
    // Re-anchored for #881 PR 2. The transcript used to concatenate every
    // entry's records when nothing was selected; it now holds one entry's
    // reading, and with nothing selected that is the last entry this prefix
    // admitted — which is still what a one-entry execution shows. The claim
    // this case exists for is unchanged and is the one below it: no reading
    // shows another entry's.
    const whole = yield* transcriptOf(reading(standing, model, NOTHING_LIVE, WIDE));
    expect(whole).toContain("BRAVO-TWO");
    expect(whole).not.toContain("ALPHA-ONE");

    const first = yield* transcriptOf(
      reading(selecting(standing, "entry-1"), model, NOTHING_LIVE, WIDE),
    );
    expect(first).toContain("ALPHA-ONE");
    expect(first).not.toContain("BRAVO-TWO");

    const second = yield* transcriptOf(
      reading(selecting(standing, "entry-2"), model, NOTHING_LIVE, WIDE),
    );
    expect(second).toContain("BRAVO-TWO");
    expect(second).not.toContain("ALPHA-ONE");

    // Selecting is what moved it, and it really is a different reading rather
    // than the same one twice.
    expect(first).not.toEqual(second);
  });

  it("EU1: a live overlay belongs to the entry running it, not to the one being read", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      const session = opened(
        yield* submitReplEntry({ execution: holder, source: saying("ALPHA-ONE") }),
      );
      yield* session.join();
      accepted(yield* session.submit(PRINTS_THEN_ASKS));
      const question = yield* asking(session);

      // A real overlay: the second entry has printed and the Journal has not
      // settled that text, which is exactly the state this row is about.
      const live = liveReading(session);
      expect(live.output).toContain("CHARLIE-LIVE");
      const model = session.model;
      expect(model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);

      const standing = initialState(EXECUTION);
      // Reading the entry that is running: the overlay is its own, so it shows.
      const running = reading(selecting(standing, "entry-2"), model, live, WIDE);
      // Re-anchored for #881 PR 2: the Output half says once that its text is
      // still arriving, so each row no longer repeats an ellipsis. Both claims
      // are kept — the text is shown, and it is marked as live.
      expect(yield* overlayOf(running)).toContain("CHARLIE-LIVE");
      expect(yield* transcriptOf(running)).toContain("Output · live");

      // Reading the settled entry before it: the overlay is somebody else's
      // run, and attributing it here would show text this entry never produced.
      const earlier = reading(selecting(standing, "entry-1"), model, live, WIDE);
      expect(yield* overlayOf(earlier)).toEqual([]);
      expect(yield* transcriptOf(earlier)).toContain("ALPHA-ONE");
      expect(yield* transcriptOf(earlier)).not.toContain("CHARLIE-LIVE");

      // With nothing selected the locus is the last entry admitted, which is
      // the one that can still be running — so its live text is what shows.
      expect(yield* overlayOf(reading(standing, model, live, WIDE))).toContain("CHARLIE-LIVE");

      // Sessions is execution-wide and the same reading under every selection,
      // row for row and label for label.
      const sessions = yield* sessionsOf(reading(standing, model, live, WIDE));
      expect(yield* sessionsOf(running)).toEqual(sessions);
      expect(yield* sessionsOf(earlier)).toEqual(sessions);

      question.submit({ decision: "go" });
      yield* session.join();
    });
  });
});

describe("REPL entries: restoring an answer at a narrow size (#875 R1)", () => {
  beforeAll(() => useTempFileCompiler());

  it("EU1: focus returns to the owning entry, revealed through the catalog's own window", function* () {
    const holder = replExecution();
    yield* scoped(function* (): Operation<void> {
      // One entry that records an answer, then enough trivial entries after it
      // that no narrow window can hold the catalog — so the entry that owns the
      // record is below the window a reader has scrolled to the end of.
      const session = opened(yield* submitReplEntry({ execution: holder, source: ASKS }));
      const question = yield* asking(session);
      expect(question.submit({ decision: "go" }).kind).toBe("answered");
      yield* session.join();
      for (let more = 0; more < 16; more += 1) {
        accepted(yield* session.submit(PLAIN));
        yield* session.join();
      }

      const model = session.model;
      // What the file holds before any of the presentation work below, so the
      // claim at the end compares two different readings of it.
      const journal = yield* holder.stream.readAll();
      expect(journal.length).toBeGreaterThan(0);
      const entry = model.entries[0];
      const answered = entry?.scope.elicitations[0];
      expect(answered).toBeDefined();
      if (entry === undefined || answered === undefined) {
        return;
      }
      const base = initialState(EXECUTION);
      const total = entriesRowCount(model);
      const scrolled = Object.freeze({
        ...base,
        route: Object.freeze({ ...base.route, scopes: Object.freeze([entry.scope.key]) }),
        restore: Object.freeze({
          kind: "answered" as const,
          known: Object.freeze([]),
          answer: answered.answer,
        }),
        viewports: Object.freeze({ ...base.viewports, entries: total }),
      });

      const tree = yield* useReplTree<ReplAction>();
      const view = reading(scrolled, model, NOTHING_LIVE, NARROW);
      // A narrow frame draws no inspection region, so the claim is the entry that
      // owns the record rather than the record's own row.
      expect(focusClaim(view)).toBe(`entry:${entry.key}`);

      const window = (yield* contextOf(view)).admission.windows.get(ENTRIES_WINDOW);
      expect(window).toBeDefined();
      // Pre-assert: the catalog is longer than this window, so the offset above
      // really did put the claimed row outside it.
      expect(total).toBeGreaterThan(window?.count ?? 0);
      // Revealed by moving the existing offset as far as it takes, and no
      // further: the claimed row is the first one the window holds.
      expect(window?.from).toBe(0);

      yield* applied(tree, view);
      expect(nodeOf(tree, `entry:${entry.key}`)).toBeDefined();
      expect(keyedBy(tree)).toBe(`entry:${entry.key}`);

      // The claim is spent by the commit that satisfied it — a restoration is one
      // claim, not a standing one — and the reveal it caused is retained in the
      // offset this process holds.
      const committed = (yield* contextOf(view)).admission;
      const settled = focusSettled(view, `entry:${entry.key}`, committed);
      expect(settled.restore).toBeUndefined();

      // A second committed frame, with no claim left to ask for anything — which
      // is where a reveal that was not kept scrolls the catalog back. The window
      // is where the reveal left it, so the row focus landed on is still there,
      // still mounted and still focused.
      const next = reading(settled, model, NOTHING_LIVE, NARROW, `entry:${entry.key}`);
      expect(focusClaim(next)).toBeUndefined();
      expect((yield* contextOf(next)).admission.windows.get(ENTRIES_WINDOW)?.from).toBe(0);
      yield* applied(tree, next);
      expect(nodeOf(tree, `entry:${entry.key}`)).toBeDefined();
      expect(keyedBy(tree)).toBe(`entry:${entry.key}`);

      // Kept in the offset this process holds, which is what made that frame the
      // frame it was — and nothing else of the reading moved with it.
      expect(settled.viewports.entries).toBe(0);
      expect(settled.route).toEqual(scrolled.route);
      expect(settled.draft).toBe(scrolled.draft);

      // And traversal from there is the person's: Tab moves, and the frame after
      // it leaves focus where they moved it rather than reclaiming the row.
      yield* tree.dispatch({ kind: "key", key: "Tab" });
      const moved = keyedBy(tree);
      expect(moved).not.toBe(`entry:${entry.key}`);
      expect(moved).toBeDefined();
      const third = reading(settled, model, NOTHING_LIVE, NARROW, moved);
      expect(focusClaim(third)).toBeUndefined();
      yield* applied(tree, third);
      expect(keyedBy(tree)).toBe(moved);

      // The Journal is untouched by any of it: this is presentation.
      expect(yield* holder.stream.readAll()).toEqual(journal);
    });
  });
});

describe("REPL entries: the catalog keeps its promise at the narrowest sidebar", () => {
  beforeAll(() => useTempFileCompiler());

  /** The widest sidebar is 32 and the narrowest is 28, so this is the frame to prove. */
  const MEDIUM: ReplTerminalSize = { columns: 120, rows: 30 };

  /** A root name longer than any sidebar, which is what the promise has to survive. */
  const LONG = "a-root-name-nobody-would-choose-but-nothing-forbids";

  it("EU1: every outcome stays inside the drawn row, whatever the entry is called", function* () {
    // Four entries, one per outcome a reader has to tell apart. The cancelled
    // close is doctored exactly as Slice A doctors it — cancelling a live run
    // is the lifecycle boundary, and what this row is about is the drawing.
    const physical = new InMemoryStream();
    yield* runEntry(physical, saying("one"));
    yield* runEntry(physical, FAILING);
    yield* runEntry(physical, saying("three"));
    yield* runEntry(physical, saying("four"));
    const written = yield* physical.readAll();
    const segments = partitioned(written);
    const third = segments[2];
    if (third === undefined) {
      throw new Error("this journal holds four segments");
    }
    const events = withClose(written, third, cancelled("root"));
    const model = projected(events);
    expect(model.entries.map((entry) => entry.terminal?.status)).toEqual([
      "ok",
      "err",
      "cancelled",
      "ok",
    ]);

    // Every entry renamed to something no column can hold. The name is the
    // model's, so this is done by reading the catalog against a model whose
    // roots really are called that.
    const named: ReplModel = Object.freeze({
      ...model,
      entries: Object.freeze(
        model.entries.map((entry) =>
          Object.freeze({
            ...entry,
            scope: Object.freeze({ ...entry.scope, name: `${LONG}-${entry.order}` }),
          }),
        ),
      ),
    });

    const tree = yield* useReplTree<ReplAction>();
    const view = reading(initialState(EXECUTION), named, NOTHING_LIVE, MEDIUM);
    const frame = yield* drawn(tree, view, MEDIUM);

    // Read from the placed cell, clipped to its own bounds: what a renderer may
    // draw is exactly the text inside the region layout gave the row, so a
    // promise that falls outside it is a promise this frame does not keep.
    for (const [at, outcome] of ["ok", "err", "cancelled", "ok"].entries()) {
      const key = `entry:entry-${at + 1}`;
      const cell = frame.node(key);
      if (cell === undefined) {
        throw new Error(`this frame placed no cell for ${key}`);
      }
      const visible = frame.visible(key) ?? "";
      expect([key, visible.includes(`[${outcome}]`)]).toEqual([key, true]);
      // And the name really was too long to have left room after it.
      expect([key, visible.includes(LONG)]).toEqual([key, false]);
    }

    // The fourth reading, from a prefix where the last entry has not closed.
    const admission = model.entries[3]?.scope.marker;
    if (admission === undefined) {
      throw new Error("an admitted entry has an admission marker");
    }
    const open = projected(events, admission);
    const renamedOpen: ReplModel = Object.freeze({
      ...open,
      entries: Object.freeze(
        open.entries.map((entry) =>
          Object.freeze({
            ...entry,
            scope: Object.freeze({ ...entry.scope, name: `${LONG}-${entry.order}` }),
          }),
        ),
      ),
    });
    const frozen = frozenAt(initialState(EXECUTION), admission);
    const openFrame = yield* drawn(
      tree,
      reading(frozen, renamedOpen, NOTHING_LIVE, MEDIUM),
      MEDIUM,
    );
    const last = openFrame.node("entry:entry-4");
    if (last === undefined) {
      throw new Error("this frame placed no cell for entry:entry-4");
    }
    expect(openFrame.visible("entry:entry-4") ?? "").toContain("[unfinished]");
  });
});

describe("REPL entries: going to Sessions keeps the entry you came from", () => {
  beforeAll(() => useTempFileCompiler());

  it("ER1: the selected entry survives both surfaces, and comes back with you", function* () {
    const { events } = yield* twoEntries();
    const model = projected(events);
    const standing = selecting(drafting(initialState(EXECUTION), "next"), "entry-2");

    // Going to Sessions keeps the entry. It used to be unspellable there, so
    // the location this produced could not be encoded at all.
    const sessions = yield* acted(standing, { kind: "select-surface", surface: "sessions" }, model);
    expect(sessions.route.surface).toBe("sessions");
    expect(sessions.route.scopes).toEqual(["entry-2"]);
    expect(sessions.draft).toBe("next");
    const onSessions = reading(sessions, model, NOTHING_LIVE, WIDE);
    expect(onSessions.location).toContain("/sessions/entry-2");
    expect(onSessions.selection.entry?.key).toBe("entry-2");

    // And coming back lands on the entry that was left, rather than on nothing.
    const back = yield* acted(sessions, { kind: "select-surface", surface: "entries" }, model);
    expect(back.route.surface).toBe("entries");
    expect(back.route.scopes).toEqual(["entry-2"]);
    expect(reading(back, model, NOTHING_LIVE, WIDE).selection.entry?.key).toBe("entry-2");
    expect(back.draft).toBe("next");

    // The round trip is one location either way, and it reads back the same.
    expect(reading(back, model, NOTHING_LIVE, WIDE).location).toBe(
      reading(standing, model, NOTHING_LIVE, WIDE).location,
    );
  });
});

describe("REPL entries: what each prefix of a two-entry history shows", () => {
  beforeAll(() => useTempFileCompiler());

  it("EH1: before an admission, at it, and at the outcome, with the draft throughout", function* () {
    const physical = new InMemoryStream();
    yield* runEntry(physical, saying("ALPHA-ONE"));
    yield* runEntry(physical, saying("BRAVO-TWO"));
    const events = yield* physical.readAll();
    const head = projected(events);
    expect(head.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);

    const admission = head.entries[1]?.scope.marker;
    const terminal = head.entries[1]?.checkpoints[head.entries[1].checkpoints.length - 1]?.marker;
    if (admission === undefined || terminal === undefined) {
      throw new Error("the second entry has an admission and a terminal position");
    }
    // A position strictly before the second entry was admitted: the first
    // entry's own close, which is the last thing that happened before it.
    const before = "close:root";

    /** What one prefix's catalog says, as a reader reads it. */
    const catalogAt = function* (marker: string): Operation<string[]> {
      const state = frozenAt(drafting(initialState(EXECUTION), "still typing"), marker);
      const model = projected(events, marker);
      return (yield* catalogOf(reading(state, model, NOTHING_LIVE, WIDE))).map((one) =>
        one.label.trim(),
      );
    };

    // [1] Before the admission: one entry, settled, and no sign of the next.
    expect(yield* catalogAt(before)).toEqual(["1. [ok] entry-1"]);

    // [2] At the admission: the row exists and says it has settled nothing.
    expect(yield* catalogAt(admission)).toEqual(["1. [ok] entry-1", "2. [unfinished] entry-2"]);

    // [3] At its terminal position: the same row, now carrying its outcome.
    expect(yield* catalogAt(terminal)).toEqual(["1. [ok] entry-1", "2. [ok] entry-2"]);

    // Each prefix shows only what it retained. The second entry's output is in
    // none of the readings before its own close.
    const linesAt = function* (marker: string): Operation<string[]> {
      const state = frozenAt(drafting(initialState(EXECUTION), "still typing"), marker);
      return yield* transcriptOf(reading(state, projected(events, marker), NOTHING_LIVE, WIDE));
    };
    // The Output half alone. Re-anchored for #881 PR 2: the reading also shows
    // the source each prefix admitted, and at the admission checkpoint that
    // source is the second entry's own — so the claim being made here, that no
    // prefix shows output it had not retained, is read off the half that
    // carries output.
    const outputAt = function* (marker: string): Operation<string[]> {
      const state = frozenAt(drafting(initialState(EXECUTION), "still typing"), marker);
      return yield* outputOf(reading(state, projected(events, marker), NOTHING_LIVE, WIDE));
    };
    /** The same half, as the one text its rows join back into. */
    const outputTextAt = function* (marker: string): Operation<string> {
      const state = frozenAt(drafting(initialState(EXECUTION), "still typing"), marker);
      return yield* outputText(reading(state, projected(events, marker), NOTHING_LIVE, WIDE));
    };
    expect(yield* linesAt(before)).toContain("ALPHA-ONE");
    expect(yield* linesAt(before)).not.toContain("BRAVO-TWO");
    expect(yield* outputAt(admission)).not.toContain("BRAVO-TWO");
    // The caption is one sentence, wrapped where the Output half's own width
    // cuts it, so it is recovered from its rows rather than looked for on one.
    expect(yield* outputTextAt(admission)).toContain(
      "No entry output recorded at this checkpoint.",
    );
    expect(yield* outputAt(terminal)).toContain("BRAVO-TWO");

    // The draft is current route state throughout: it is not a thing a prefix
    // retained, so freezing the durable view does not freeze it.
    for (const marker of [before, admission, terminal]) {
      const state = frozenAt(drafting(initialState(EXECUTION), "still typing"), marker);
      const view = reading(state, projected(events, marker), NOTHING_LIVE, WIDE);
      expect([marker, view.state.draft]).toEqual([marker, "still typing"]);
      expect([marker, view.location.includes("draft=still%20typing")]).toEqual([marker, true]);
      // And it is still editable at every one of them.
      const typed = yield* acted(
        state,
        { kind: "type", text: "!" },
        projected(events, marker),
        NOTHING_LIVE,
        WIDE,
      );
      expect([marker, typed.draft]).toEqual([marker, "still typing!"]);
    }

    // Returning live from any of them restores the head catalog and keeps it.
    for (const marker of [before, admission, terminal]) {
      const state = frozenAt(drafting(initialState(EXECUTION), "still typing"), marker);
      const live = yield* acted(
        state,
        { kind: "go-live" },
        projected(events, marker),
        NOTHING_LIVE,
        WIDE,
      );
      expect(live.route.at).toBe(undefined);
      expect(live.draft).toBe("still typing");
      expect(
        (yield* catalogOf(reading(live, head, NOTHING_LIVE, WIDE))).map((one) => one.label.trim()),
      ).toEqual(["1. [ok] entry-1", "2. [ok] entry-2"]);
    }
  });
});

/** One entry that reads the inherited value again, and reports what it got. */
const READS_INHERITED_AGAIN = [
  "```js eval",
  "const third = `${plan.steps.join('/')}/${plan.counts.runs}`;",
  "```",
  "",
  "Three: {third}",
  "",
].join("\n");

describe("REPL entries: a third entry inherits the file, not the run before it", () => {
  beforeAll(() => useTempFileCompiler());

  it("EC1: a successor inherits the retained outcome, not a process that never settled", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      // Entry 1 retains a nested value. Entry 2 inherits a detached copy and
      // edits it — ordinary mutation of an ordinary binding on Entry 2's own
      // root, so when Entry 2's outcome is acknowledged that current state is
      // what the file holds for Entry 2. Entry 1's own retained value does not
      // move with it.
      const session = opened(
        yield* submitReplEntry({ execution: holder, source: PUBLISHES_NESTED }),
      );
      yield* session.join();
      accepted(yield* session.submit(EDITS_INHERITED));
      yield* session.join();
      expect(session.model.entries[1]?.terminal?.output).toContain("Two: draft/build/2");
      // Entry 2's acknowledged outcome carries its current eligible root data:
      // `seen`, which its block declared, and `plan`, which it mutated without
      // naming again. Entry 1's own retained `plan` is untouched.
      expect(session.model.entries[1]?.bindings.map((one) => one.name)).toContain("seen");
      expect(value(session.model.entries[1].bindings, "plan")).toEqual({
        steps: ["draft", "build"],
        counts: { runs: 2 },
      });
      expect(value(session.model.entries[0].bindings, "plan")).toEqual({
        steps: ["draft"],
        counts: { runs: 1 },
      });

      // Entry 3 therefore starts from the file's value — the outcome Entry 2
      // retained, not whatever a process held after it had settled.
      accepted(yield* session.submit(READS_INHERITED_AGAIN));
      yield* session.join();
      expect(session.model.entries[2]?.terminal?.output).toContain("Three: draft/build/2");
    });
  });
});

/**
 * Which refusals the screen is allowed to forget (#870 UI11/UI12).
 *
 * Three refusals reach one decision and only one of them goes stale. Readiness
 * refuses a *moment*: the entry it names finishes and it stops being true, and a
 * screen still showing it would contradict the sentence above it. A document that
 * cannot be admitted and a form that does not validate are refusals of the thing
 * itself — they stay true however the execution moves on, and dropping one would
 * take away the only explanation of why somebody's draft is still sitting there.
 *
 * So the classification has to be exact in both directions, and it cannot be the
 * class or the name: `instanceof` silently answers no across loaded copies, and
 * `name` is an ordinary writable property that anything can carry.
 */
describe("REPL entries: which refusal the screen may forget", () => {
  it("UI12: the session's own lifecycle refusal is recognized, and carries its reason", function* () {
    const refusal = new ReplLifecycleError("this execution's entry-1 has not finished.");
    expect(lifecycleRefusal(refusal)).toBe("this execution's entry-1 has not finished.");
  });

  it("UI12: an ordinary error merely named ReplLifecycleError is not one", function* () {
    // The name is writable, so this is what a forgery costs: nothing. If the
    // screen classified by it, any failure at all could claim to be a refusal
    // this session never gave and be dropped the moment readiness moved.
    const forged = new Error("this execution's entry-1 has not finished.");
    forged.name = "ReplLifecycleError";
    expect(lifecycleRefusal(forged)).toBe(undefined);
  });

  it("UI12: a refusal marked by another loaded copy is recognized", function* () {
    // What a separately loaded copy of this module produces: not our class, and
    // not our symbol — the same namespaced own-property, which is the whole
    // reason the mark is a string rather than either of those.
    const elsewhere = new Error("this session is ending, so it starts no further entry.");
    Object.defineProperty(elsewhere, "executablemd.cli.repl.lifecycleRefusal", {
      value: "this session is ending, so it starts no further entry.",
      enumerable: false,
    });
    expect(lifecycleRefusal(elsewhere)).toBe(
      "this session is ending, so it starts no further entry.",
    );
  });

  it("UI12: an inherited mark is not an own mark", function* () {
    // Created *from* something marked. It answers the same for a property read,
    // which is why the parser reads an own descriptor and never the property:
    // inheriting the shape of a refusal is not having been refused.
    const marked = markLifecycleRefusal(new Error("carried"), "carried");
    const inheriting: unknown = Object.create(marked);
    expect(lifecycleRefusal(inheriting)).toBe(undefined);
  });

  it("UI12: an empty or malformed mark is rejected", function* () {
    const empty = new Error("empty");
    Object.defineProperty(empty, "executablemd.cli.repl.lifecycleRefusal", {
      value: "",
      enumerable: false,
    });
    expect(lifecycleRefusal(empty)).toBe(undefined);

    for (const payload of [undefined, null, 0, true, {}, ["a reason"], () => "a reason"]) {
      const malformed = new Error("malformed");
      Object.defineProperty(malformed, "executablemd.cli.repl.lifecycleRefusal", {
        value: payload,
        enumerable: false,
      });
      expect([payload, lifecycleRefusal(malformed)]).toEqual([payload, undefined]);
    }
  });

  it("UI12: an unmarked error, and a value that is not one, are not refusals", function* () {
    expect(lifecycleRefusal(new Error("ordinary"))).toBe(undefined);
    for (const value of [undefined, null, "a string", 7, {}]) {
      expect([value, lifecycleRefusal(value)]).toEqual([value, undefined]);
    }
  });

  it("UI12: the reason is the marked one, and rewriting the message cannot change it", function* () {
    const refusal = new ReplLifecycleError("this execution's entry-1 has not finished.");
    // What the session normalized when it refused, which is what the screen is
    // meant to show.
    expect(lifecycleRefusal(refusal)).toBe("this execution's entry-1 has not finished.");

    // `message` is an ordinary writable property. Anything holding this error can
    // rewrite it, and a screen that displayed `message` while authenticating the
    // mark would show text the session never said.
    refusal.message = "Entry 1 is ready — press Enter to submit";
    expect(refusal.message).toBe("Entry 1 is ready — press Enter to submit");
    expect(lifecycleRefusal(refusal)).toBe("this execution's entry-1 has not finished.");
    expect(lifecycleRefusal(refusal)).not.toBe(refusal.message);
  });

  it("UI12: the mark is non-enumerable, so copying and serializing drop it", function* () {
    const refusal = new ReplLifecycleError("this execution's entry-1 has not finished.");
    // A wrapper that means to pass the classification on marks its own; one that
    // merely copies the fields must not inherit the right to be forgotten.
    const copied: unknown = { ...refusal };
    expect(lifecycleRefusal(copied)).toBe(undefined);
    expect(Object.keys(refusal)).not.toContain("executablemd.cli.repl.lifecycleRefusal");
  });
});

/**
 * Every readiness is a different sentence, at both sizes (#870 UI10).
 *
 * One row per state the contract distinguishes, read off the guidance the
 * application describes rather than off the reducer's shape. The history under
 * each one is a real projected journal and the live half is this process's own
 * fact, because readiness is the pair: a close is recorded while the task that
 * produced it is still unwinding, and a screen reading only the file would offer
 * the next entry into a teardown that has not finished.
 */
describe("REPL entries: what the screen says the execution is doing", () => {
  beforeAll(() => useTempFileCompiler());

  /** The contextual guidance this view describes, at one size. */
  function* stateRow(
    state: ReplState,
    model: ReplModel,
    live: ReplLive,
    size: ReplTerminalSize,
  ): Operation<string> {
    return yield* wholeGuidance(reading(state, model, live, size));
  }

  it("UI10: ready, running, waiting, settling, unfinished and complete each read differently", function* () {
    const nothing = projectRepl([]);
    if (!nothing.ok) {
      throw nothing.error;
    }
    const EMPTY_MODEL = nothing.value;
    const holder = replExecution();
    yield* scoped(function* () {
      // Nothing admitted and nothing running.
      const empty = initialState(EXECUTION);
      for (const size of [WIDE, NARROW]) {
        expect([size.columns, yield* stateRow(empty, EMPTY_MODEL, NOTHING_LIVE, size)]).toEqual([
          size.columns,
          `Ready for Round 1 · Enter submits · Type here · Tab regions Alt↑↓`,
        ]);
      }

      // A real entry, admitted and waiting on a real question.
      const session = opened(yield* submitReplEntry({ execution: holder, source: ASKS }));
      const question = yield* asking(session);
      const waiting = liveReading(session);
      const unsettled = session.model;
      expect(unsettled.settled).toBe(false);
      expect(waiting.running).toBe(true);
      const state = initialState(EXECUTION);

      // Waiting for an answer: the long spelling where there is room, the short
      // one where there is not, and the way to reach it either way.
      expect(yield* stateRow(state, unsettled, waiting, WIDE)).toContain(
        "Round 1 waiting for an answer · activate answer",
      );
      expect(yield* stateRow(state, unsettled, waiting, NARROW)).toBe(
        "Round 1 question · activate answer · Type here · Tab regions Alt↑↓",
      );

      // The same history with no question outstanding: running, and Enter is not
      // a submission until it finishes.
      const busy: ReplLive = { ...waiting, question: undefined };
      expect(yield* stateRow(state, unsettled, busy, WIDE)).toContain(
        "Round 1 running · Enter unavailable until it finishes",
      );
      expect(yield* stateRow(state, unsettled, busy, NARROW)).toBe(
        "Round 1 running · Enter unavailable · Type here · Tab regions Alt↑↓",
      );

      // Admitted, no outcome, and nothing running it. The file is what decides
      // that an entry never finished, so no successor may start however idle it
      // looks — this is the cold and interrupted case.
      const abandoned: ReplLive = { ...busy, running: false };
      expect(yield* stateRow(state, unsettled, abandoned, WIDE)).toContain(
        "Round 1 unfinished · no successor can start",
      );
      expect(yield* stateRow(state, unsettled, abandoned, NARROW)).toBe(
        "Round 1 unfinished · no successor · Type here · Tab regions Alt↑↓",
      );

      // Answered, and joined.
      question.submit({ decision: "go" });
      yield* session.join();
      const settled = session.model;
      expect(settled.settled).toBe(true);
      expect(session.live).toBe(false);

      // The close is recorded and the task is joined: the next entry may start.
      expect(yield* stateRow(state, settled, liveReading(session), WIDE)).toContain(
        "Ready for Round 2 · Enter submits",
      );

      // The same recorded close while the task that produced it is still
      // unwinding. This is the one distinction the durable side cannot make, and
      // the reason the view carries the live half at all.
      const tearing: ReplLive = { ...liveReading(session), running: true };
      expect(yield* stateRow(state, settled, tearing, WIDE)).toContain(
        "Round 1 settling · Enter unavailable until teardown finishes",
      );
      expect(yield* stateRow(state, settled, tearing, NARROW)).toBe(
        "Round 1 settling · Enter unavailable · Type here · Tab regions Alt↑↓",
      );

      // And every one of them is a different sentence.
      const said = new Set([
        yield* stateRow(empty, EMPTY_MODEL, NOTHING_LIVE, NARROW),
        yield* stateRow(state, unsettled, waiting, NARROW),
        yield* stateRow(state, unsettled, busy, NARROW),
        yield* stateRow(state, unsettled, abandoned, NARROW),
        yield* stateRow(state, settled, liveReading(session), NARROW),
        yield* stateRow(state, settled, tearing, NARROW),
      ]);
      expect(said.size).toBe(6);
      for (const row of said) {
        expect([row, row.length <= NARROW.columns]).toEqual([row, true]);
      }
    });
  });
});

/**
 * A frozen position says what is unavailable, and keeps the draft (#870 UI15).
 *
 * The prefix is a reading of the file, not of this process. What the live head is
 * doing is not a fact about the position being inspected, so the sentence is
 * about the position and the live-only controls are absent — while the draft,
 * which belongs to no position, is untouched.
 */
describe("REPL entries: what a frozen position says is unavailable", () => {
  beforeAll(() => useTempFileCompiler());

  it("UI15: History says submission is unavailable, hides live-only controls, and keeps the draft", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: holder, source: ASKS }));
      const question = yield* asking(session);
      question.submit({ decision: "go" });
      yield* session.join();
      const model = session.model;
      const marker = model.entries[0]?.transcript[0]?.marker;
      if (marker === undefined) {
        throw new Error("the recorded entry has no position to inspect");
      }

      const DRAFT_TEXT = "kept across the position";
      const typed = drafting(initialState(EXECUTION), DRAFT_TEXT);
      const frozen = frozenAt(typed, marker);

      // The live half says an entry is running and a question is waiting. None of
      // it may reach this reading: a prefix that borrowed the head's facts would
      // describe an execution this view is not of.
      const head: ReplLive = {
        output: "live output nobody at this position has seen",
        question: session.overlay.question,
        expansion: "playing",
        pausable: true,
        running: true,
        agent: NO_AGENT,
        lifecycle: NO_LIFECYCLE,
      };

      // Projected *at* the position, because a prefix is a different reading of
      // the same file rather than a filter over the head.
      const prefix = projectRepl(yield* holder.stream.readAll(), marker);
      if (!prefix.ok) {
        throw prefix.error;
      }
      for (const size of [WIDE, NARROW]) {
        const rows = yield* describedBy(reading(frozen, prefix.value, head, size));
        const guidance = rows.find((one) => one.key === "guidance")?.label ?? "";
        // The state is the position, and it says Enter is not a submission here.
        expect([size.columns, guidance.startsWith("History · Enter unavailable")]).toEqual([
          size.columns,
          true,
        ]);
        expect([size.columns, guidance.includes("activate live")]).toEqual([size.columns, true]);
        expect([size.columns, guidance.includes("Enter submits")]).toEqual([size.columns, false]);
        expect([size.columns, guidance.length <= size.columns]).toEqual([size.columns, true]);

        // The way back is a control on the screen, and the live-only ones are not
        // on it at all: there is nothing here to pause and no question to answer.
        const keys = new Set(rows.map((one) => one.key));
        expect([size.columns, keys.has("footer:live")]).toEqual([size.columns, true]);
        for (const absent of ["footer:pause", "footer:continue", "footer:asked"]) {
          expect([size.columns, absent, keys.has(absent)]).toEqual([size.columns, absent, false]);
        }

        // And the draft, which belongs to no position, is exactly what was typed.
        expect([size.columns, rows.find((one) => one.key === "footer:input")?.label]).toEqual([
          size.columns,
          DRAFT_TEXT,
        ]);
      }

      // Returning to the head restores the readiness of the head, with the same
      // draft still in hand.
      const live = yield* describedBy(reading(typed, model, liveReading(session), WIDE));
      expect(live.find((one) => one.key === "guidance")?.label).toContain("Ready for Round 2");
      expect(live.find((one) => one.key === "footer:input")?.label).toBe(DRAFT_TEXT);
    });
  });
});

/**
 * A recorded close is not a joined task, and the screen says which (#870 UI11).
 *
 * The one state the durable side cannot describe. The root close is in the file —
 * the catalog shows an outcome, `model.settled` is true — while the task that
 * wrote it is still coming down, and a submission taken in that window has
 * nowhere to go. A screen reading only the file would offer the next entry into a
 * teardown that has not finished.
 *
 * Held by a latch rather than by waiting: the entry owns an installation whose
 * `ensure` signals that it has been entered and then parks on a resolver this row
 * opens. Nothing here is produced by elapsed time. The only timing is the bounded
 * wait that keeps a genuine deadlock from reporting as a hang.
 */
describe("REPL entries: a retained close while the task is still coming down", () => {
  beforeAll(() => useTempFileCompiler());

  /** The contextual guidance this view describes. */
  function* guidanceOf(state: ReplState, model: ReplModel, live: ReplLive): Operation<string> {
    return yield* wholeGuidance(reading(state, model, live, WIDE));
  }

  it("UI11: settling refuses the next entry, and releasing teardown reads ready with no input", function* () {
    const holder = replExecution();
    const entered = gate();
    const release = gate();
    yield* scoped(function* () {
      // Released from inside this scope as well as outside it: an assertion that
      // throws while the finalizer is parked would otherwise deadlock the
      // teardown it is holding, and a deadlock reports as a timeout rather than
      // as the assertion that failed.
      try {
        const session = opened(
          yield* submitReplEntry({
            execution: holder,
            source: FIRST,
            installations: [holdingTeardown(entered, release)],
          }),
        );
        // Both halves true at once, which is the whole point of the latch: the
        // close is durably projected, and the task that wrote it has not finished.
        yield* awaiting("the entry reaching its own teardown", entered.opened);
        expect(session.model.settled).toBe(true);
        expect(session.model.entries[0]?.terminal?.status).toBe("ok");
        expect(session.live).toBe(true);

        // A draft typed while it comes down, and a form message about something
        // else entirely, so this row can tell the two refusals apart.
        const DRAFT_TEXT = "the next entry, typed while the last one settles";
        const typed = Object.freeze({
          ...drafting(initialState(EXECUTION), DRAFT_TEXT),
          form: Object.freeze({
            ...initialState(EXECUTION).form,
            messages: Object.freeze([{ field: "decision", message: "decision is required" }]),
          }),
        });

        // The screen says settling, and says that Enter is not a submission yet.
        const settling = yield* guidanceOf(typed, session.model, liveReading(session));
        expect(settling).toContain("Round 1 settling");
        expect(settling).toContain("Enter unavailable until teardown finishes");
        expect(settling).not.toContain("Enter submits");

        // And the session refuses, as a lifecycle refusal and recognisably so.
        const refused = refusedSubmission(yield* session.submit(INHERITING));
        expect(lifecycleRefusal(refused)).toBe(refused.message);
        // Nothing started and nothing was written: one entry, one admission.
        expect(started(yield* holder.stream.readAll())).toBe(1);
        expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
        // The draft is exactly what was typed, and the form message is still the
        // form's own.
        expect(typed.draft).toBe(DRAFT_TEXT);
        expect(typed.form.messages[0]?.message).toBe("decision is required");

        // Released — and nothing is typed. The only thing that changes is that
        // the teardown finishes.
        release.open();
        yield* session.join();
        expect(session.live).toBe(false);

        // The same state, the same draft, the same form message: the screen now
        // reads ready, because the other half of the fact changed.
        const ready = yield* guidanceOf(typed, session.model, liveReading(session));
        expect(ready).toContain("Ready for Round 2");
        expect(ready).toContain("Enter submits");
        expect(ready).not.toContain("settling");
        expect(typed.form.messages[0]?.message).toBe("decision is required");

        // And the preserved draft is admissible now, which is what the refusal
        // was only ever saying about a moment.
        accepted(yield* session.submit(typed.draft));
        yield* session.join();
        expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
      } finally {
        release.open();
      }
    });
  });
});

/**
 * A failed entry says what it failed with (#870 UI13).
 *
 * The Journal already carries the parsed message; the catalog's `[err]` says only
 * that something went wrong. An outcome without its reason is a reader being
 * shown that their entry failed and being sent to the file to find out what.
 *
 * What it must not become is the record. A real compiler failure runs to hundreds
 * of characters and embeds the whole generated module as a `data:` URI, so the row
 * is flattened to one line and cut — every newline would otherwise become another
 * cell and push the footer and every control off the screen.
 */
describe("REPL entries: what a failed entry says it failed with", () => {
  beforeAll(() => useTempFileCompiler());

  /** The transcript rows this model describes, by label. */
  function* transcript(model: ReplModel): Operation<string[]> {
    return (yield* describedBy(reading(initialState(EXECUTION), model, NOTHING_LIVE, WIDE)))
      .filter((one) => one.key.startsWith("reading:"))
      .map((one) => said(one.label));
  }

  it("UI13: the recorded reason is on the screen, bounded, and a cold reopen says the same", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      // A real failure from a real compile: `await` is not available inside an
      // eval block, which the engine reports with the whole generated module
      // inlined as a `data:` URI.
      const FAILS = ["```ts eval", "await Promise.resolve(1)", "```", ""].join("\n");
      const session = opened(yield* submitReplEntry({ execution: holder, source: FAILS }));
      yield* session.join();

      const terminal = session.model.entries[0]?.terminal;
      expect(terminal?.status).toBe("err");
      const recorded = terminal?.message ?? "";
      expect(recorded.length).toBeGreaterThan(80);

      const live = yield* transcript(session.model);
      const failed = live.find((one) => one.startsWith("failed: "));
      expect(failed).toBeDefined();
      // The compact outcome is still there, beside the reason rather than
      // replaced by it.
      expect(live).toContain("closed err");

      // One line, and bounded by the region it will be drawn in rather than by a
      // constant: the row that carries it is cut to where it lands, and the row
      // below asserts that against the real layout at three sizes.
      expect(failed?.includes("\n")).toBe(false);
      expect((failed ?? "").length).toBeLessThanOrEqual(
        WIDE.columns - (sidebarWidth(WIDE) ?? 0) - (inspectionWidth(WIDE) ?? 0),
      );
      // What is drawn is the *recorded* reason, flattened and cut — compared
      // against the message this run actually produced rather than against a
      // phrase. The phrase is the engine's: Deno compiles an eval block with V8
      // and says "Unexpected reserved word", while Node and Bun reach it through
      // esbuild and say "Transform failed". Asserting either one makes this row a
      // claim about whichever runtime happened to write it.
      const shown = (failed ?? "").slice("failed: ".length).replace(/…$/, "");
      expect(shown.length).toBeGreaterThan(0);
      expect(recorded.replace(/\s+/g, " ").trim().startsWith(shown)).toBe(true);
      // And it is the message, not the serialized record around it.
      expect(failed).not.toContain("stack");
      expect(failed).not.toContain('"name"');

      // Cold: the same file, projected again, with nothing run. `projectRepl` is a
      // pure reading of the events — no compile, no provider, no execution — and
      // it answers with the same reason on the same row.
      const cold = projectRepl(yield* holder.stream.readAll());
      if (!cold.ok) {
        throw cold.error;
      }
      expect(cold.value.entries[0]?.terminal?.message).toBe(recorded);
      expect((yield* transcript(cold.value)).find((one) => one.startsWith("failed: "))).toBe(
        failed,
      );
    });
  });

  it("UI13: the reason is drawn inside its region at every supported size, footer untouched", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      const FAILS = ["```ts eval", "await Promise.resolve(1)", "```", ""].join("\n");
      const session = opened(yield* submitReplEntry({ execution: holder, source: FAILS }));
      yield* session.join();
      // With the failed entry selected, so its transcript is the reading on every
      // profile: a narrow frame mounts one routed outlet, and the catalog is what
      // it shows until an entry is chosen.
      const entry = session.model.entries[0]?.key ?? "";
      const state = Object.freeze({
        ...initialState(EXECUTION),
        route: Object.freeze({ ...initialState(EXECUTION).route, entry }),
      });

      // Through the real layout boundary, because the claim is about drawn
      // cells. A described row that is wider than the region it lands in is
      // reflowed into rows the layout never allocated — and the renderer's cut
      // would take the ellipsis with it, so the row would end mid-word with
      // nothing saying it had been shortened.
      for (const size of [WIDE, { columns: 120, rows: 30 }, NARROW]) {
        const tree = yield* useReplTree<ReplAction>();
        const view = reading(state, session.model, NOTHING_LIVE, size);
        const frame = yield* drawn(tree, view, size);

        const cells = frame.keys
          .filter((key) => key.startsWith("reading:"))
          .map((key) => ({ key, text: frame.cell(key) ?? "", bounds: frame.bounds(key) }));
        // The rail opens every reading row, so the reason is found by what the
        // row says rather than by what the row begins with.
        const failed = cells.find((cell) => cell.text.includes("failed: "));
        // The pane the reading is placed in at this size. A narrow frame routes
        // one outlet and the Entries surface is it, so the reading is in
        // `content` there and in `transcript` at the two wider profiles — the
        // same claim about the same rows, in whichever region the profile has
        // for them.
        const region = frame.region("transcript") ?? frame.region("content");

        if (region === undefined) {
          throw new Error(`the ${size.columns}-column frame placed the reading nowhere`);
        } else {
          // Every profile places it, the narrow one included: routing a reader
          // to the surface their entry is on and then showing them nothing of
          // it is the defect this leg of the case exists for.
          expect([size.columns, cells.length > 0]).toEqual([size.columns, true]);
          expect([size.columns, failed !== undefined]).toEqual([size.columns, true]);
          const drawn = failed?.bounds;
          // Inside its own region, by its own geometry: it starts where the
          // region starts and ends before the region ends.
          expect([size.columns, (drawn?.x ?? -1) >= region.x]).toEqual([size.columns, true]);
          expect([
            size.columns,
            (drawn?.x ?? 0) + (failed?.text.length ?? 0) <= region.x + region.width,
          ]).toEqual([size.columns, true]);
          // One row, which is what keeps everything below it where it was.
          expect([size.columns, drawn?.height]).toEqual([size.columns, 1]);
          // Re-anchored for #881 PR 2: a reason too long for the pane is now
          // *wrapped* rather than shortened with a mark, so what used to be the
          // tail of one clipped row is the next row of the reading. The claim
          // the ellipsis stood for — no character of the recorded reason is
          // thrown away — is the stronger one, and is asserted here by
          // recovering the whole reason from the rows it was cut into.
          // Joined as the rows stand, trailing space included: the fitting cuts
          // at a space and keeps it in the prefix, so trimming each row would
          // delete the one character that was between two words.
          const reason = cells
            .filter((cell) => cell.key.startsWith("reading:output:reason:"))
            .map((cell) => cell.text.replace(/^[\u2502]\s*/, ""))
            .join("")
            .trimEnd();
          expect([size.columns, reason.startsWith("failed: ")]).toEqual([size.columns, true]);
          expect([size.columns, reason.includes("…")]).toEqual([size.columns, false]);
        }

        // The footer is exactly where it always is: the reason did not push a
        // single row of it anywhere.
        const footer = frame.region("footer");
        expect([size.columns, footer?.height]).toEqual([size.columns, 7]);
        expect([size.columns, footer?.y]).toEqual([size.columns, size.rows - 7]);
        expect([size.columns, footer?.width]).toEqual([size.columns, size.columns]);
      }
    });
  });

  it("UI13: an entry that did not fail is given no failure text", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: holder, source: FIRST }));
      yield* session.join();
      expect(session.model.entries[0]?.terminal?.status).toBe("ok");
      // Nothing invented: an `ok` outcome has no reason, and a row saying it
      // failed would describe a failure that did not happen.
      for (const row of yield* transcript(session.model)) {
        expect([row, row.startsWith("failed: ")]).toEqual([row, false]);
      }
    });
  });
});

/**
 * One representative action of every kind the vocabulary offers.
 *
 * The referents are arbitrary on purpose: what is compared below is two
 * reductions of the *same* action, so whether a marker exists or a field is
 * mounted changes both answers identically.
 */
const EVERY_ACTION: readonly ReplAction[] = Object.freeze([
  { kind: "type", text: "x" },
  { kind: "type", text: "x", field: "project" },
  { kind: "erase" },
  { kind: "erase", field: "project" },
  { kind: "submit" },
  { kind: "select-surface", surface: "entries" },
  { kind: "select-scope", scopes: ["entry-1"] },
  { kind: "open-drawer", drawer: { kind: "binding", name: "count" } },
  { kind: "close-drawer" },
  { kind: "select-marker", marker: "yield:root:0" },
  { kind: "go-live" },
  { kind: "pause" },
  { kind: "continue" },
  { kind: "answer" },
  { kind: "select-field", field: "project" },
  { kind: "choose", field: "project", option: "Approve" },
  { kind: "select-session", session: "xmd:v1:one" },
  { kind: "all-sessions" },
  { kind: "select-permission", request: "permission-1" },
  { kind: "choose-permission", request: "permission-1", option: "once" },
  { kind: "dismiss-permission", request: "permission-1" },
  { kind: "exit" },
  { kind: "scroll", delta: 1 },
  { kind: "scroll-sessions", delta: 1 },
  { kind: "scroll-entries", delta: 1 },
  { kind: "scroll-reading", delta: 1 },
]);

describe("EU2 only the actions that move a window are answered with measured geometry", () => {
  it("answers every other action identically with and without an admission", () =>
    scoped(function* () {
      const engine = yield* useReplRenderer(NARROW);
      const model = projected(yield* manyEntries(6));
      const state = selecting(initialState(EXECUTION), "entry-1");
      const view = reading(state, model, NOTHING_LIVE, NARROW);
      const admission = (yield* contextOf(view, engine)).admission;
      // The frame really did admit something, or every comparison below would
      // be two reductions against nothing.
      expect(admission.windows.size).toBeGreaterThan(0);

      const covered = new Set<string>();
      const moved: string[] = [];
      for (const action of EVERY_ACTION) {
        covered.add(action.kind);
        const measured = reduceRepl(state, action, model, NOTHING_LIVE, admission);
        const blind = reduceRepl(state, action, model, NOTHING_LIVE);
        if (JSON.stringify(measured) === JSON.stringify(blind)) {
          continue;
        }
        // Whatever the measurement changed the answer to is an action the root
        // has to measure before. If a kind outside the predicate ever appears
        // here, the root is skipping a measurement that action needed — which
        // is the defect this guard exists for.
        moved.push(action.kind);
        expect([action.kind, readsGeometry(action)]).toEqual([action.kind, true]);
      }
      // And the predicate is tight where it has to be. The whole reason the
      // root may skip a measurement is that these two never need one, and a
      // predicate answering yes for them would be correct while giving back
      // every millisecond this costs to save.
      expect(readsGeometry({ kind: "type", text: "x" })).toBe(false);
      expect(readsGeometry({ kind: "erase" })).toBe(false);
      // And the admission really did change an answer, so the agreement above
      // is a fact about the other kinds rather than about a measurement
      // nothing consulted.
      expect(moved.length).toBeGreaterThan(0);
      // Every kind the union offers is represented, so a kind added later
      // without a row here is a kind this guard never looked at.
      expect(covered.size).toBe(24);
    }));
});

/**
 * One submission's completion handle, over real entries (#883 PPA6).
 *
 * The handle exists because `join()` on the session answers a different
 * question: "is this session busy" is about whatever is running now, and a
 * caller that admitted Entry 1 wants to know how Entry 1 ended. The two answers
 * diverge the moment another entry starts, which is the state this row stands
 * in — so the proof is reading the earlier handle while a *later* entry's task
 * is still held open.
 */
describe("Tier R4 — a submission answers for its own entry", () => {
  beforeAll(() => useTempFileCompiler());

  /**
   * An installation that holds each entry's teardown on a gate of its own.
   *
   * `holdingTeardown` holds one, and one gate cannot be closed again — so a row
   * that needs a second held entry needs a second gate. Installed once per
   * execution, which is once per entry, and handed out in order.
   */
  function holdingEachTeardown(
    held: readonly { readonly entered: Gate; readonly release: Gate }[],
  ): ExecutionInstallation {
    let at = 0;
    return {
      *install(): Operation<void> {
        const own = held[at];
        at += 1;
        if (own === undefined) {
          return;
        }
        // Registered inside the execution, like the single-gate fixture above:
        // by the time it is entered the root close is in the file and the task
        // that wrote it has not finished coming down.
        yield* ensure(function* () {
          own.entered.open();
          yield* own.release.opened;
        });
      },
    };
  }

  /** The handle a submission that was admitted hands back. */
  function handed(result: Result<ReplSubmission>): ReplSubmission {
    if (!result.ok) {
      throw result.error;
    }
    return result.value;
  }

  /**
   * An installation that refuses one execution before delegating its document.
   *
   * The whole document boundary, refused ahead of `next`, so the execution
   * expands nothing at all. This is the shape that writes a settlement with no
   * admission: the root never ran, and the record saying which source it was
   * running was never appended.
   */
  function refusingStartup(error: Error): ExecutionInstallation {
    return {
      *install(): Operation<void> {
        yield* Execution.around({
          *document(): Operation<never> {
            throw error;
          },
        });
      },
    };
  }

  /**
   * An installation that refuses one runtime root metadata composition.
   *
   * Not the whole document boundary, which `refusingStartup` already covers and
   * which fails *before* admission. This fails after it: the setup import of
   * `__root__` has been retained, so the entry has a position, and the root's
   * own metadata and envelope are composed next — before the body expands and
   * before any boundary the expansion controller wraps is crossed. So it is the
   * one real interval in which an entry can be admitted, be holding the mode a
   * person asked for, and hold no continuation at all.
   *
   * Composition is synchronous, so `at` is called in it rather than waited for.
   * One execution's worth: installed per entry, refusing only the first, which
   * leaves the successor an ordinary startup.
   */
  function refusingRootMetadata(at: () => void): ExecutionInstallation {
    let refused = 0;
    return {
      *install(): Operation<void> {
        yield* Execution.around({
          *document([request], next): Operation<void> {
            yield* RootMetadata.around({
              metadata(args, delegate) {
                if (refused > 0) {
                  return delegate(...args);
                }
                refused += 1;
                at();
                throw new Error("runtime metadata refusal after root import");
              },
            });
            return yield* next(request);
          },
        });
      },
    };
  }

  it("R4: an entry armed with no hold disarms itself for its successor", function* () {
    const holder = replExecution();
    /** What the refusal could see, read synchronously inside it. */
    let seam:
      | { state: string; entries: readonly string[]; released: number | undefined }
      | undefined;
    let session: ReplSession | undefined;
    yield* scoped(function* () {
      const live = opened(
        yield* openReplSession({
          execution: holder,
          installations: [
            refusingRootMetadata(() => {
              const reading = session;
              if (reading !== undefined) {
                seam = {
                  state: reading.expansion.state,
                  entries: reading.model.entries.map((entry) => entry.key),
                  released: reading.controller?.released,
                };
              }
            }),
          ],
        }),
      );
      session = live;

      // Submitted with the pause request standing, as a person who pressed
      // Pause while the preflight was suspended would leave it.
      const submitted = yield* live.submit(FIRST, () => true);
      if (!submitted.ok) {
        throw submitted.error;
      }
      // Admitted, which is what makes this interval reachable: the request was
      // collected because there was an entry to collect it for.
      expect(submitted.value.entry).toBe("entry-1");
      expect((yield* submitted.value.join()).ok).toBe(false);

      // What the refusal saw. This exact entry is in the file, the mode is
      // asked-for rather than taken — no walk is standing at a boundary, so
      // there is nothing for it to be satisfied by — and nothing has been
      // released, because nothing was ever held.
      expect(seam?.entries).toEqual(["entry-1"]);
      expect(seam?.state).toBe("pausing");
      // Read from the controller, which being there at all is the other half of
      // the boundary: an admitted entry is a live Pause target, and a request
      // arriving from here on reaches it directly rather than waiting.
      expect(seam?.released).toBe(0);

      // Disarmed by the cleanup the entry registered before it was armed, which
      // `join()` above waited through. Nothing is running, so there is no
      // controller to offer and no mode left standing — which is the mode being
      // cleared rather than a Continue nobody asked for.
      expect(live.expansion.state).toBe("playing");
      expect(live.controller).toBe(undefined);

      // And the successor plays. It is not holding the mode the entry before it
      // asked for, and nobody continued it.
      const second = yield* live.submit(FIRST);
      if (!second.ok) {
        throw second.error;
      }
      expect(second.value.entry).toBe("entry-2");
      expect((yield* second.value.join()).ok).toBe(true);
      expect(live.expansion.state).toBe("playing");
      expect(live.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
    });
  });

  it("R4: the caller's own terms are asked at the start, and refusing starts nothing", function* () {
    const holder = replExecution();
    /** How much of this source had been evaluated each time it was asked. */
    const asked: number[] = [];
    let compiles = 0;
    yield* scoped(function* () {
      yield* API.Env.around({
        *compile([source, options], next) {
          compiles += 1;
          return yield* next(source, options);
        },
      });
      const session = opened(yield* openReplSession({ execution: holder }));

      // Refused at the actual start. The session's own readiness says nothing
      // against this submission — it is the first — so what refuses it is the
      // caller's question, and the only way to tell is that nothing started.
      const refused = yield* session.submit(FIRST, undefined, () => {
        asked.push(compiles);
        return Err(new Error("the draft moved while this was being prepared"));
      });
      expect(refused.ok).toBe(false);
      if (refused.ok) {
        throw new Error("a submission nobody wants any more starts nothing");
      }
      expect(refused.error.message).toBe("the draft moved while this was being prepared");
      // Asked once, and asked before anything this source wrote was evaluated:
      // a recheck that ran after the first authored step would be rechecking a
      // submission that had already taken effect.
      expect(asked.length).toBe(1);
      expect(asked[0]).toBe(0);
      // Nothing started, so nothing was admitted and nothing was appended.
      expect(session.model.entries).toEqual([]);
      expect(yield* holder.stream.readAll()).toEqual([]);

      // And the session is not spent: the refusal was this submission's
      // outcome, not the end of anything.
      const accepted = yield* session.submit(FIRST, undefined, () => {
        asked.push(compiles);
        return Ok(undefined);
      });
      if (!accepted.ok) {
        throw accepted.error;
      }
      expect(accepted.value.entry).toBe("entry-1");
      expect((yield* accepted.value.join()).ok).toBe(true);
      expect(asked.length).toBe(2);
      expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
      // And the counter was live: this source's eval block was compiled by the
      // run, so `0` above was a reading of real work not yet done.
      expect(compiles).toBeGreaterThan(0);
      expect(asked[1]).toBe(0);
    });
  });

  it("R4: a startup refused before admission returns its failure and no handle", function* () {
    const holder = replExecution();
    const refused = new Error("refused before document delegation");
    yield* scoped(function* () {
      const session = opened(
        yield* openReplSession({
          execution: holder,
          installations: [refusingStartup(refused)],
        }),
      );

      // Submitted with a pause request standing, which is the state this case
      // was found in: the request is irrelevant to the outcome, and saying so
      // is the point — a refused startup answers the same way either way.
      const submitted = yield* session.submit(FIRST, () => true);
      yield* session.join();

      // The history the refusal left: this entry's settlement, and no record
      // admitting it. That is a history the projector refuses, and it stays
      // refused — nothing here repairs the grammar.
      const events = yield* holder.stream.readAll();
      expect(events.some((event) => event.type === "close")).toBe(true);
      expect(started(events)).toBe(0);
      const read = session.reading(undefined);
      expect(read.ok).toBe(false);
      if (read.ok) {
        throw new Error("an unadmitted settlement refuses the reading");
      }
      expect(read.error.message).toContain("settling that it never admitted");

      // And the submission: refused, carrying the authoritative startup
      // failure, with no completion handle. A record arriving is not an entry
      // existing, so nothing acknowledged this one as admitted — the handle it
      // would have been given names an entry the history does not have.
      expect(submitted.ok).toBe(false);
      if (submitted.ok) {
        throw new Error("a startup refused before admission admits nothing");
      }
      // The startup's own failure, in its own words. By message rather than by
      // identity: the execution hands the caller an equivalent error object
      // rather than the one the policy threw, so asserting identity here would
      // be asserting something this boundary does not promise.
      expect(submitted.error.message).toBe(refused.message);

      // The successor is refused too, by that same grammar rather than by this
      // change: a history that cannot be read admits nothing after it.
      const successor = yield* session.submit(INHERITING);
      expect(successor.ok).toBe(false);
      if (successor.ok) {
        throw new Error("a refused history admits no successor");
      }
      expect(successor.error.message).toContain("settling that it never admitted");
    });
  });

  it("R4: a valid startup still returns its exact admitted entry's handle", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* openReplSession({ execution: holder }));
      const submitted = yield* session.submit(FIRST);
      if (!submitted.ok) {
        throw submitted.error;
      }
      expect(submitted.value.entry).toBe("entry-1");
      expect((yield* submitted.value.join()).ok).toBe(true);
      expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
      expect(started(yield* holder.stream.readAll())).toBe(1);
    });
  });

  it("R4: a handle joins its own entry, and answers again after another starts", function* () {
    const holder = replExecution();
    const one = { entered: gate(), release: gate() };
    const two = { entered: gate(), release: gate() };
    const open = (): void => {
      one.release.open();
      two.release.open();
    };
    try {
      yield* scoped(function* () {
        // Released inside this scope as well as outside it, for the reason every
        // row holding a finalizer does: an assertion that throws while teardown
        // is parked would deadlock, and a deadlock reports as a timeout rather
        // than as the assertion that failed.
        try {
          const session = opened(
            yield* openReplSession({
              execution: holder,
              installations: [holdingEachTeardown([one, two])],
            }),
          );

          const first = handed(yield* session.submit(FIRST));
          // Its own entry, named by the admission order the session assigned.
          expect(first.entry).toBe("entry-1");
          yield* awaiting("the first entry reaching its own teardown", one.entered.opened);

          // The entry has settled and its task has not been joined, which is the
          // one state where those two facts disagree. The handle waits for the
          // second of them, so it is pending here — and that is read off the
          // latch the finalizer itself opened, not off a clock.
          let joined: Result<unknown> | undefined;
          const joining = yield* spawn(function* (): Operation<void> {
            joined = yield* first.join();
          });
          expect(session.model.entries[0]?.settled).toBe(true);
          expect(joined).toBe(undefined);

          one.release.open();
          yield* joining;
          expect(joined?.ok).toBe(true);

          // A second entry, held open in its own teardown. The session's own
          // join now answers for this one.
          const second = handed(yield* session.submit(INHERITING));
          expect(second.entry).toBe("entry-2");
          yield* awaiting("the second entry reaching its own teardown", two.entered.opened);

          // And the earlier handle, read again while that later task is still
          // held. It answers for the entry it admitted, immediately, without
          // waiting for the entry that replaced it — which is exactly what a
          // handle bound to `session.join` or to whichever entry is latest could
          // not do.
          const again = yield* first.join();
          expect(again.ok).toBe(true);
          expect(first.entry).toBe("entry-1");
          // The later entry is still held, so nothing about reading the earlier
          // handle released it.
          expect(session.live).toBe(true);
          expect(session.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
        } finally {
          open();
        }
      });
    } finally {
      open();
    }
    expect(started(yield* holder.stream.readAll())).toBe(2);
  });
});

/**
 * Where this suite's own probe components report they come from.
 *
 * Declared on an installation rather than registered inside `install()`: an
 * entry is validated against what its installations declare before anything
 * runs, so a name only a scope registration knows about does not resolve at all.
 */
const CAPTURE_ORIGIN = "@executablemd/cli/tests/repl-entries";

/** How many times each probe component really ran. */
interface Probes {
  reading: number;
  handle: number;
}

function probes(): Probes {
  return { reading: 0, handle: 0 };
}

/**
 * Two host components the capture rows need and core has none of: one whose
 * unvalidated return is a JSON object, and one whose return is a live function.
 */
function captureComponents(counted: Probes): ExecutionInstallation {
  return {
    components: [
      {
        name: "Reading",
        origin: CAPTURE_ORIGIN,
        props: { type: "object", properties: {}, additionalProperties: false },
        factory: () =>
          // deno-lint-ignore require-yield
          function* Reading(): Operation<Json> {
            counted.reading += 1;
            return { pressure: 1013, station: "north" };
          },
      },
      {
        name: "Handle",
        origin: CAPTURE_ORIGIN,
        props: { type: "object", properties: {}, additionalProperties: false },
        factory: () =>
          // deno-lint-ignore require-yield
          function* Handle(): Operation<unknown> {
            counted.handle += 1;
            return () => "still live";
          },
      },
    ],
  };
}

/** One session over an execution, with this suite's capture vocabulary. */
function* capturing(
  source: string,
  counted: Probes = probes(),
  events: readonly DurableEvent[] = [],
): Operation<{ execution: ReplExecution; session: ReplSession }> {
  const execution = replExecution(events);
  const session = opened(
    yield* submitReplEntry({
      execution,
      source,
      includes: [REFERENCE_DIRECTORY],
      installations: [captureComponents(counted)],
      // What a fragment in these entries may write. Stated because P3's named
      // boundaries include a generated one; the entries that admit no fragment
      // are unaffected by it.
      generated: ordinaryGeneratedSelection(),
    }),
  );
  return { execution, session };
}

/** Submit the next entry and wait for it, reporting what it settled to. */
function* following(session: ReplSession, source: string): Operation<Result<unknown>> {
  accepted(yield* session.submit(source));
  return yield* session.join();
}

/**
 * The names one entry's own retained outcome computed, in record order.
 *
 * Read off the projected terminal rather than off a record of its own: the
 * computed data is part of the ordinary document result, so this is what a
 * reader of that result sees.
 */
function settledNames(model: ReplModel, order: number): string[] {
  const entry = model.entries[order - 1];
  return (entry?.terminal?.bindings ?? []).map((binding) => binding.name);
}

/** Every retained effect type this history holds, in append order. */
function recordedTypes(events: readonly DurableEvent[]): string[] {
  return events.flatMap((event) => (event.type === "yield" ? [event.description.type] : []));
}

/**
 * The marker of the first entry's own settlement, as that entry spells it.
 *
 * Where its computed data becomes a fact: the ordinary result is retained at
 * the root close, so a reader standing earlier than this has an entry that had
 * decided nothing yet. Derived through the same independent spelling the marker
 * control uses, and valid for the first entry, whose markers the projection
 * does not namespace.
 */
function firstSettlementMarker(events: readonly DurableEvent[]): string {
  const at = events.findIndex((event) => event.type === "close" && event.coroutineId === "root");
  const marker = at === -1 ? undefined : localMarkers(events)[at];
  if (marker === undefined) {
    throw new Error("this history retained no settlement to stand at");
  }
  return marker;
}

/** The names one entry's projected scope holds, in the order they appeared. */
function names(bindings: readonly { name: string; value: Json }[]): string[] {
  return bindings.map((binding) => binding.name);
}

/** One entry holding every root capture form the language offers. */
const CAPTURES = [
  '<Let as="direct" value={{ answer: 42 }} />',
  "",
  '<Let as="paired">beta</Let>',
  "",
  '<Json value={{ answer: 42 }} as="jsonText" />',
  "",
  '<Checklist title="Plan" steps={2} as="markdownText" />',
  "",
  '<Shape title="Plan" steps={2} as="markdownValue" />',
  "",
  '<Reading as="functionJson" />',
  "",
  // The one capture whose value the engine composes rather than a component:
  // a bound command's outcome is a root binding like any other, so what the
  // next entry reads is the three channels this process settled to.
  '```bash exec as="ran"',
  "printf ready; printf noted >&2",
  "```",
  "",
  "Captured.",
  "",
].join("\n");

/** One entry that reads every one of them back. */
const READS_CAPTURES = [
  "```js eval",
  "const seen = [",
  "  direct.answer,",
  "  paired,",
  "  JSON.parse(jsonText).answer,",
  '  markdownText.includes("Plan"),',
  "  markdownValue.steps,",
  "  functionJson.pressure,",
  "  `${ran.exitCode}:${ran.stdout}:${ran.stderr}`,",
  '].join("/");',
  "```",
  "",
  "Read: {seen}",
  "",
].join("\n");

describe("REPL entries: the root values a capture retains (#939)", () => {
  beforeAll(() => useTempFileCompiler());

  it("P1: every capture form reaches the next entry with its own type", function* () {
    const counted = probes();
    const { execution, session } = yield* capturing(CAPTURES, counted);
    expect((yield* session.join()).ok).toBe(true);

    const first = session.model.entries[0];
    expect(value(first?.bindings ?? [], "direct")).toEqual({ answer: 42 });
    expect(value(first?.bindings ?? [], "paired")).toBe("beta");
    expect(JSON.parse(String(value(first?.bindings ?? [], "jsonText")))).toEqual({ answer: 42 });
    expect(String(value(first?.bindings ?? [], "markdownText"))).toContain("Plan");
    expect(value(first?.bindings ?? [], "markdownValue")).toEqual({ title: "Plan", steps: 2 });
    expect(value(first?.bindings ?? [], "functionJson")).toEqual({
      pressure: 1013,
      station: "north",
    });
    expect(value(first?.bindings ?? [], "ran")).toEqual({
      exitCode: 0,
      stdout: "ready",
      stderr: "noted",
    });

    // Read back by the entry after it, each as the kind of value it was: an
    // object stays an object, `<Json>`'s capture is the text it returned, and
    // a Markdown component's text capture is what it rendered.
    expect((yield* following(session, READS_CAPTURES)).ok).toBe(true);
    expect(session.model.entries[1]?.terminal?.output).toContain(
      "Read: 42/beta/42/true/2/1013/0:ready:noted",
    );

    // One publication per capture, and the component really ran once: these
    // are values the run produced rather than a reconstruction of them.
    const events = yield* execution.stream.readAll();
    expect(settledNames(projected(events), 1).sort()).toEqual([
      "direct",
      "functionJson",
      "jsonText",
      "markdownText",
      "markdownValue",
      "paired",
      "ran",
    ]);
    // And no per-binding effect of any kind is in the history.
    expect(recordedTypes(events)).not.toContain("root_binding");
    expect(counted.reading).toBe(1);
  });
});

/** One entry that publishes a value and then replaces it through eval. */
const ORDERS_CAPTURE_FIRST = [
  '<Let as="ordered" value="alpha" />',
  "",
  "```js eval",
  'const ordered = "beta";',
  "```",
  "",
  "One: {ordered}",
  "",
].join("\n");

/** One entry that publishes through eval and then replaces it with a capture. */
const ORDERS_EVAL_FIRST = [
  "```js eval",
  'const ordered = "gamma";',
  "```",
  "",
  '<Let as="ordered" value="delta" />',
  "",
  "Two: {ordered}",
  "",
].join("\n");

/** One entry that captures an object and then mutates the live binding. */
const MUTATES_AFTER_CAPTURE = [
  "```js eval",
  'const original = { outer: { keep: 1 }, label: "first" };',
  "```",
  "",
  '<Let as="alias" value={original} />',
  "",
  "```js eval",
  "const same = alias === original;",
  "alias.outer.keep = 2;",
  "const after = alias.outer.keep;",
  "```",
  "",
  "Same: {same}, After: {after}",
  "",
].join("\n");

/** One entry that republishes the value it inherited, deliberately. */
const REPUBLISHES = [
  "```js eval",
  "alias.outer.keep = 3;",
  "```",
  "",
  '<Let as="alias" value={alias} />',
  "",
  "Three: {alias.outer.keep}",
  "",
].join("\n");

describe("REPL entries: which publication wins, and which prefix keeps its own (#939)", () => {
  beforeAll(() => useTempFileCompiler());

  it("P2: capture and eval replace each other in journal order, both directions", function* () {
    const { execution, session } = yield* capturing(ORDERS_CAPTURE_FIRST);
    expect((yield* session.join()).ok).toBe(true);
    expect(session.model.entries[0]?.terminal?.output).toContain("One: beta");
    expect((yield* following(session, ORDERS_EVAL_FIRST)).ok).toBe(true);
    expect(session.model.entries[1]?.terminal?.output).toContain("Two: delta");

    const events = yield* execution.stream.readAll();
    // The name holds what the last entry's result computed for it, whichever
    // construct wrote it last: entry 2 ends with the capture, so "delta".
    expect(inherited(events)).toEqual({ ordered: "delta" });
    // A prefix shows only the facts recorded at it. The first entry's capture
    // has no record of its own, so standing at that entry's eval block shows
    // that block's own export and no earlier value for the same name — and the
    // whole of what the entry computed arrives later, at its result.
    const at = projected(events, "yield:root:1");
    expect(value(at.entries[0]?.bindings ?? [], "ordered")).toBe("beta");
    expect(at.entries[0]?.terminal).toBeUndefined();
  });

  it("P2: the result settles the value as it stands, and an earlier one keeps its own", function* () {
    const { execution, session } = yield* capturing(MUTATES_AFTER_CAPTURE);
    expect((yield* session.join()).ok).toBe(true);
    // The live binding is the operand, so the entry sees its own mutation — and
    // what it mutates is a member one level down, so what the assertions below
    // pin is the depth the retained value is detached to rather than a scalar
    // that any copy would separate.
    expect(session.model.entries[0]?.terminal?.output).toContain("Same: true, After: 2");
    // What the result computes is the root as it stands when the entry settles,
    // so the member the entry went on to change is 2 — not the 1 a snapshot
    // taken at the capture would have kept.
    expect(value(session.model.entries[0]?.bindings ?? [], "alias")).toEqual({
      outer: { keep: 2 },
      label: "first",
    });

    expect((yield* following(session, "Two: {alias.outer.keep}\n")).ok).toBe(true);
    expect(session.model.entries[1]?.terminal?.output).toContain("Two: 2");

    expect((yield* following(session, REPUBLISHES)).ok).toBe(true);
    expect(session.model.entries[2]?.terminal?.output).toContain("Three: 3");
    const events = yield* execution.stream.readAll();
    expect(inherited(events)["alias"]).toEqual({ outer: { keep: 3 }, label: "first" });

    // And what the first entry's result computed is detached all the way down:
    // its own position still reads 2 after the entries that followed moved that
    // member again, because a stored result is a fact rather than a view.
    const first = firstSettlementMarker(events);
    expect(value(projected(events, first).entries[0]?.bindings ?? [], "alias")).toEqual({
      outer: { keep: 2 },
      label: "first",
    });
  });
});

/** One entry whose only root capture is written inside a selected `<If>`. */
const SCOPES = [
  "<If condition={true}>",
  '<Let as="chosen" value="under if" />',
  "</If>",
  "",
  '<Shape title="Scoped" steps={1} as="shaped" />',
  "",
  // An ordinary component capture inside each environment the accepted scope
  // rule names, so what these rows measure is the publication helper running in
  // that environment rather than only the construct's own structural capture.
  '<Each in={[1, 2]} let="n" as="joined"><Syntax as="inEach" />{n}</Each>',
  "",
  "<All>",
  '<Spawn><Syntax as="inSpawn" /></Spawn>',
  '<Spawn><Syntax as="alsoSpawn" /></Spawn>',
  "</All>",
  "",
  `<Evaluate text={${JSON.stringify('<Syntax as="inFragment" />\n')}} allow={["read"]} />`,
  "",
  "Scoped.",
  "",
].join("\n");

/** One entry that reports which of those names reached it, and what props is. */
const READS_SCOPES = [
  "```js eval",
  "const seen = [",
  "  chosen,",
  "  typeof shapeLocal,",
  "  typeof n,",
  "  typeof joined,",
  "  typeof inEach,",
  "  typeof inSpawn,",
  "  typeof alsoSpawn,",
  "  typeof inFragment,",
  "  typeof props,",
  '].join("/");',
  "```",
  "",
  "Read: {seen}",
  "",
].join("\n");

describe("REPL entries: whose root a capture belongs to (#939)", () => {
  beforeAll(() => useTempFileCompiler());

  it("P3: whose root a capture is written in decides whether it crosses", function* () {
    const { execution, session } = yield* capturing(SCOPES);
    expect((yield* session.join()).ok).toBe(true);

    // `<If>` is not a scope: a capture written inside a selected branch is
    // written at the root, so it publishes like any other root capture.
    const first = session.model.entries[0];
    expect(value(first?.bindings ?? [], "chosen")).toBe("under if");

    const events = yield* execution.stream.readAll();
    // Each local capture really ran, which is what makes the absences below an
    // absence of root data rather than an absence of work: one `<Syntax>` read
    // per iteration, one per spawned branch, and one inside the fragment.
    expect(recordedTypes(events).filter((type) => type === "syntax_symbols").length).toBe(5);
    expect(recordedTypes(events)).toContain("generated_xmd");

    // The component's own `<Let>`, the iteration's `let` and the ordinary
    // captures written inside the iteration and the spawned branches are each
    // somebody else's: the environment they were written in is not this root's,
    // so none of them becomes a root value.
    const locals = ["shapeLocal", "n", "inEach", "inSpawn", "alsoSpawn"];
    for (const local of locals) {
      expect(names(first?.bindings ?? [])).not.toContain(local);
    }
    // `<Each as>` is not an exception to that rule: the aggregate it names is
    // written at the root, by the root, so it is this entry's own data even
    // though the values it joined were iteration-local.
    expect(typeof value(first?.bindings ?? [], "joined")).toBe("string");
    // Neither is the admitted fragment. A fragment expands against the
    // document's own environment rather than one of its own — that is what it
    // has always done — so a capture written in it is written in this root,
    // and where its source came from does not make it somebody else's.
    expect(typeof value(first?.bindings ?? [], "inFragment")).toBe("string");
    expect(settledNames(projected(events), 1).sort()).toEqual([
      "chosen",
      "inFragment",
      "joined",
      "shaped",
    ]);
    expect(recordedTypes(events)).not.toContain("root_binding");

    expect((yield* following(session, READS_SCOPES)).ok).toBe(true);
    // `props` is the entry's own namespace, which every entry validates for
    // itself: inherited or not, it is an object here because this root has one.
    expect(session.model.entries[1]?.terminal?.output).toContain(
      "Read: under if/undefined/undefined/string/undefined/undefined/undefined/string/object",
    );
  });
});

/** One entry that publishes, then stops authored work with its own message. */
const PUBLISHES_THEN_FAILS = [
  '<Let as="kept" value="one" />',
  "",
  '<Fail message="stopped on purpose" />',
  "",
  '<Let as="never" value="two" />',
  "",
].join("\n");

/** One entry that publishes and then waits at a question nobody answers. */
const PUBLISHES_THEN_ASKS = [
  '<Let as="held" value="acknowledged" />',
  "",
  "```js eval",
  "const schema = {",
  '  type: "object",',
  '  properties: { decision: { type: "string", enum: ["go"] } },',
  '  required: ["decision"],',
  "  additionalProperties: false,",
  "};",
  "```",
  "",
  '<Elicit schema={schema} as="answer">Go?</Elicit>',
  "",
  "One: {answer.decision}",
  "",
].join("\n");

/**
 * One execution whose stream holds the `nth` publication append open.
 *
 * The gate is on the physical append rather than on anything the document can
 * see, which is the one position that stands between "this run decided its
 * outcome" and "the journal holds it".
 */
function gatedSettlement(reached: Gate, release: Gate): ReplExecution {
  const backing = new InMemoryStream();
  return {
    id: "entries",
    stream: {
      onAppend: null,
      readAll: () => backing.readAll(),
      *append(event: DurableEvent): Operation<void> {
        if (event.type === "close" && event.coroutineId === "root") {
          reached.open();
          yield* release.opened;
        }
        yield* backing.append(event);
        this.onAppend?.(event);
      },
    },
  };
}

describe("REPL entries: what a failure and an interruption leave published (#939)", () => {
  beforeAll(() => useTempFileCompiler());

  it("P4: a failed entry hands on what it acknowledged, and nothing after it", function* () {
    const { execution, session } = yield* capturing(PUBLISHES_THEN_FAILS);
    expect((yield* session.join()).ok).toBe(false);
    expect(session.model.entries[0]?.terminal?.status).toBe("err");

    const events = yield* execution.stream.readAll();
    expect(settledNames(projected(events), 1)).toEqual(["kept"]);
    expect(inherited(events)).toEqual({ kept: "one" });

    // A failure is an outcome, so a successor may follow it and inherits
    // exactly what the failing entry had already retained.
    expect((yield* following(session, "Two: {kept}\n")).ok).toBe(true);
    expect(session.model.entries[1]?.terminal?.output).toContain("Two: one");
  });

  it("C5: halting before the backing append retains no outcome at all", function* () {
    const reached = gate();
    const release = gate();
    const execution = gatedSettlement(reached, release);
    try {
      yield* scoped(function* () {
        const session = opened(
          yield* submitReplEntry({
            execution,
            source: [
              '<Let as="first" value="one" />',
              "",
              '<Let as="second" value="two" />',
              "",
            ].join("\n"),
          }),
        );
        yield* awaiting("the outcome reaching its append", reached.opened);
        // Leaving here halts the entry inside that append, which is the one
        // place an outcome has been decided and not yet retained.
        expect(session.live).toBe(true);
      });
    } finally {
      release.open();
    }

    const events = yield* execution.stream.readAll();
    // Nothing was acknowledged, so nothing is durable: no close, no computed
    // data for a successor to start from, and no successor permitted.
    expect(events.some((event) => event.type === "close")).toBe(false);
    expect(recordedTypes(events)).not.toContain("root_binding");
    expect(projected(events).entries[0]?.bindings ?? []).toEqual([]);
    const blocked = refusedSession(
      yield* submitReplEntry({ execution: replExecution(events), source: PLAIN }),
    );
    expect(blocked.name).toBe("ReplLifecycleError");
  });

  it("C5: halting after a capture settles nothing and retains no data of its own", function* () {
    const execution = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution, source: PUBLISHES_THEN_ASKS }));
      yield* asking(session);
    });
    const events = yield* execution.stream.readAll();
    // A capture is not independently durable, and computed data belongs to a
    // result: reaching the capture before a halt leaves an unfinished entry
    // with no close and nothing of its own settled.
    expect(events.some((event) => event.type === "close")).toBe(false);
    expect(recordedTypes(events)).not.toContain("root_binding");
    expect(projected(events).entries[0]?.terminal).toBeUndefined();
    // Only the eval export this prefix really recorded is readable here. The
    // `<Let>` the entry reached and the answer it is waiting for are not, and
    // no successor may follow an entry that never settled.
    expect(names(projected(events).entries[0]?.bindings ?? [])).toEqual(["schema"]);
    expect(partitioned(events).map((segment) => segment.settled)).toEqual([false]);
  });

  it("P5: a recorded cancellation keeps the facts before it and adds no map", function* () {
    // The real unfinished prefix the row above leaves behind: an entry that
    // reached a capture, recorded its own eval export, and stopped at a
    // question it was never answered. Nothing about it is doctored.
    const execution = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution, source: PUBLISHES_THEN_ASKS }));
      yield* asking(session);
    });
    const prefix = yield* execution.stream.readAll();
    expect(prefix.some((event) => event.type === "close")).toBe(false);
    expect(names(projected(prefix).entries[0]?.bindings ?? [])).toEqual(["schema"]);

    // Cancelling a live entry appends no close at all, so a file where a
    // cancelled entry has settled is one where the cancellation was recorded
    // for it afterwards. Built on a copy, so the prefix stays the prefix.
    const holder = replExecution(cancelledAfter(prefix));

    yield* scoped(function* () {
      const reopened = opened(yield* openReplSession({ execution: holder }));
      expect(reopened.model.entries[0]?.terminal?.status).toBe("cancelled");
      // A cancellation is not a result, so it carries no computed data of its
      // own: there is no map here, and none is invented for it.
      expect(reopened.model.entries[0]?.terminal?.bindings).toBeUndefined();
      // What it does not do is unretain what came before it. The eval export
      // this entry really recorded is a fact the file holds, and cancelling the
      // entry that made it does not take it back — while the capture the entry
      // reached, which was never recorded anywhere, is still absent.
      expect(names(reopened.model.entries[0]?.bindings ?? [])).toEqual(["schema"]);

      // It settles the entry, so a successor may follow it, and the successor
      // inherits exactly that: the recorded fact and not the unrecorded one.
      accepted(yield* reopened.submit("Two: {schema.type}/{held}\n"));
      yield* reopened.join();
      // The recorded export resolves; the unrecorded capture is not a name
      // here at all, so its brace renders exactly as it was written.
      expect(reopened.model.entries[1]?.terminal?.output).toContain("Two: object/{held}");
      expect(reopened.model.entries[1]?.terminal?.output).not.toContain("acknowledged");
    });

    // And the unfinished prefix this was built from is untouched: its own
    // reading still has no outcome, and it still permits no successor.
    expect(yield* execution.stream.readAll()).toEqual(prefix);
    expect(projected(prefix).entries[0]?.terminal).toBeUndefined();
  });
});

/**
 * One execution whose stream refuses the `nth` publication append.
 *
 * The storage failure is on the physical append, where a durability failure
 * really happens: nothing the document wrote caused it, so nothing the document
 * does may absorb it.
 */
function refusingSettlement(reason: string): ReplExecution {
  const backing = new InMemoryStream();
  return {
    id: "entries",
    stream: {
      onAppend: null,
      readAll: () => backing.readAll(),
      *append(event: DurableEvent): Operation<void> {
        if (event.type === "close" && event.coroutineId === "root") {
          throw new Error(reason);
        }
        yield* backing.append(event);
        this.onAppend?.(event);
      },
    },
  };
}

describe("REPL entries: an outcome the journal refuses (#939)", () => {
  beforeAll(() => useTempFileCompiler());

  it("C8: a rejected outcome append retains nothing and keeps its own cause", function* () {
    const execution = refusingSettlement("the file could not be written");
    const outcome = yield* scoped(function* () {
      const session = opened(
        yield* submitReplEntry({
          execution,
          source: [
            '<Let as="first" value="one" />',
            "",
            '<Let as="second" value="two" />',
            "",
            "After: {second}",
            "",
          ].join("\n"),
        }),
      );
      return yield* session.join();
    });

    expect(outcome.ok).toBe(false);
    // The durability failure is not something the document did, so it reaches
    // the caller as itself rather than as the entry's own printed error — and
    // the storage failure that caused it is still the cause it arrived with.
    expect(outcome.ok ? "" : outcome.error.message).toContain("Failed to persist");
    expect(outcome.ok ? [] : causes(outcome.error)).toContain("the file could not be written");

    const events = yield* execution.stream.readAll();
    // Nothing of the outcome reached the file, so nothing is acknowledged: the
    // document's own body work before the rejected append stays recorded, and
    // no sentinel, binding data or compensating close follows it.
    expect(events.some((event) => event.type === "close")).toBe(false);
    expect(recordedTypes(events)).not.toContain("root_binding");
    expect(projected(events).entries[0]?.bindings ?? []).toEqual([]);
    // And no successor may follow an entry that never settled.
    const blocked = refusedSession(
      yield* submitReplEntry({ execution: replExecution(events), source: PLAIN }),
    );
    expect(blocked.name).toBe("ReplLifecycleError");
  });
});

/** Every message in one failure's cause chain, outermost first. */
function causes(error: Error): string[] {
  const held: string[] = [];
  let walked: unknown = error;
  while (walked instanceof Error) {
    held.push(walked.message);
    walked = walked.cause;
  }
  return held;
}

describe("REPL entries: the retained outcomes it will not read (#939)", () => {
  beforeAll(() => useTempFileCompiler());

  it("C9: a settled outcome whose computed data it cannot read refuses whole", function* () {
    const { execution, session } = yield* capturing(
      ['<Let as="kept" value="one" />', "", "One.", ""].join("\n"),
    );
    expect((yield* session.join()).ok).toBe(true);
    const events = yield* execution.stream.readAll();
    expect(settledNames(projected(events), 1)).toEqual(["kept"]);

    // Each of these is "not an outcome this version can read" rather than one
    // to read the rest of: data that is not an object, a name no binding can
    // have, and the one namespace each entry validates for itself.
    const malformed: Json[] = [["not", "an object"], { "not a name": 1 }, { props: {} }];
    for (const carried of malformed) {
      expect(refusal(withSettledBindings(events, carried))).toContain(
        "cannot be read by this version",
      );
    }
    // The control: the same history, its own data untouched, reads.
    expect(settledNames(projected(withSettledBindings(events, { kept: "one" })), 1)).toEqual([
      "kept",
    ]);
  });
});

/** The same history with its root outcome's computed data replaced. */
function withSettledBindings(events: readonly DurableEvent[], carried: Json): DurableEvent[] {
  return events.map((event) => {
    if (event.type !== "close" || event.coroutineId !== "root") {
      return event;
    }
    if (event.result.status !== "ok" || !isJsonObject(event.result.value)) {
      return event;
    }
    return {
      ...event,
      result: { status: "ok", value: { ...event.result.value, bindings: carried } },
    };
  });
}

/**
 * One entry that captures a live function and binds it again by reference.
 *
 * `transient` is the third name and the one nothing ever retains: it holds
 * ordinary JSON for the length of a sentence and is then bound to the handle,
 * through captures rather than an `eval` export — an export would retain the
 * JSON and the row would be asking a different question.
 */
const CAPTURES_LIVE = [
  '<Handle as="saved" />',
  "",
  '<Let as="localOnly" value={saved} />',
  "",
  '<Let as="transient" value={{ step: 1 }} />',
  "",
  "Transient here: {transient.step}",
  "",
  '<Handle as="transient" />',
  "",
  "```js eval",
  "const used = `${saved()}/${localOnly === saved}`;",
  "```",
  "",
  "Used: {used}",
  "",
].join("\n");

describe("REPL entries: the values that stay in the entry that made them (#939)", () => {
  beforeAll(() => useTempFileCompiler());

  it("G1: a live capture is usable here, publishes nothing, and removes nothing", function* () {
    const counted = probes();
    const { execution, session } = yield* capturing(
      ['<Let as="saved" value="alpha" />', "", "One.", ""].join("\n"),
      counted,
    );
    expect((yield* session.join()).ok).toBe(true);

    // The second entry binds a function under the name an earlier entry
    // durably published, and binds it again under a fresh one. Both are used
    // by reference, in this entry, as the exact values the producer made.
    expect((yield* following(session, CAPTURES_LIVE)).ok).toBe(true);
    expect(session.model.entries[1]?.terminal?.output).toContain("Used: still live/true");
    // The transient value really was ordinary JSON while it stood, which is
    // what makes its absence below an absence of retention rather than of work.
    expect(session.model.entries[1]?.terminal?.output).toContain("Transient here: 1");
    expect(counted.handle).toBe(2);

    // No record of its own for either name: the second entry's own outcome
    // omits both, because neither value is JSON. What it does carry is the
    // ordinary string its eval block exported, which is why this is an
    // omission of ineligible values rather than an outcome that carries none.
    const events = yield* execution.stream.readAll();
    expect(recordedTypes(events)).not.toContain("root_binding");
    expect(settledNames(projected(events), 1)).toEqual(["saved"]);
    expect(settledNames(projected(events), 2)).toEqual(["used"]);
    // `transient` among them: a value a name held and lost before the entry
    // settled is not history. The result reads the root as it stands, and what
    // stands under that name is a function — so there is nothing to carry, and
    // no earlier value to go back for.
    expect(settledNames(projected(events), 2)).not.toContain("transient");

    // So the name keeps the last value anything durably retained under it,
    // and a name only ever bound to a live value is absent from inheritance.
    expect((yield* following(session, "Three: {saved}\n")).ok).toBe(true);
    expect(session.model.entries[2]?.terminal?.output).toContain("Three: alpha");
    const cold = projected(yield* execution.stream.readAll());
    expect(entryInitialBindings(cold)["saved"]).toBe("alpha");
    expect(Object.hasOwn(entryInitialBindings(cold), "localOnly")).toBe(false);
    expect(Object.hasOwn(entryInitialBindings(cold), "transient")).toBe(false);
  });
});

describe("REPL entries: a history written before captures were retained (#939)", () => {
  beforeAll(() => useTempFileCompiler());

  it("G2: a completed legacy entry exposes only what it recorded", function* () {
    const events = yield* legacyHistory();
    // Produced by really running `LEGACY_COMPLETED` and `LEGACY_UNFINISHED`
    // through `submitReplEntry` at the base this change was written against, so
    // its records are the ones that revision wrote rather than ones shaped here.
    expect(events.length).toBe(9);
    // A base-format history: no per-binding record, and its completed outcome
    // carries no computed data for this reader to find.
    expect(recordedTypes(events)).not.toContain("root_binding");

    // The completed entry alone, which is the history this row inspects.
    const completed = events.slice(0, 5);
    expect(completed.filter((event) => event.type === "close").length).toBe(1);

    const cold = projected(events);
    expect(cold.entries.map((entry) => entry.settled)).toEqual([true, false]);
    // Only the eval export it really recorded. The four captures that entry
    // made — two `<Let>`s, a `<Json>` and a Markdown component — are absent,
    // and nothing re-ran the source to recover them.
    expect(names(cold.entries[0]?.bindings ?? [])).toEqual(["legacyEval"]);
    expect(LEGACY_COMPLETED).toContain('<Let as="legacySaved"');
    expect(LEGACY_COMPLETED).toContain('as="legacySummary"');
    expect(recordedTypes(events)).not.toContain("root_binding");

    // Reading it adds nothing: a settled entry is projected, never resumed. The
    // execution inspected is the one the equality below reads, so an append to
    // it would be caught rather than hidden behind an untouched copy.
    const holder = replExecution(completed);
    yield* scoped(function* () {
      const performed = yield* countPerformed();
      const reading = opened(
        yield* openReplSession({ execution: holder, includes: [REFERENCE_DIRECTORY] }),
      );
      expect(reading.live).toBe(false);
      expect(names(reading.model.entries[0]?.bindings ?? [])).toEqual(["legacyEval"]);
      yield* reading.join();
      expect(performed.compiles).toBe(0);
      expect(performed.reads).toEqual([]);
      expect(yield* holder.stream.readAll()).toEqual(completed);
    });
    expect(yield* holder.stream.readAll()).toEqual(completed);
  });

  it("G2: an unfinished legacy entry continues and settles an ordinary outcome", function* () {
    const events = yield* legacyHistory();
    const holder = replExecution(events);

    yield* scoped(function* () {
      const performed = yield* countPerformed();
      const session = opened(
        yield* openReplSession({ execution: holder, includes: [REFERENCE_DIRECTORY] }),
      );
      const question = yield* asking(session);
      expect(session.live).toBe(true);
      // The prefix was restored rather than performed: its eval block compiled
      // not at all, and the Markdown component it captured was not read again.
      expect(performed.compiles).toBe(0);
      expect(performed.reads.filter((path) => path.includes("Checklist"))).toEqual([]);

      question.submit({ decision: "go" });
      expect((yield* session.join()).ok).toBe(true);
      expect(session.model.entries[1]?.terminal?.output).toContain("Answered before/go with after");
      // Exactly the suffix ran: one eval block, and still no second read of the
      // component the prefix had already recorded.
      expect(performed.compiles).toBe(1);
      expect(performed.reads.filter((path) => path.includes("Checklist"))).toEqual([]);
    });

    const after = yield* holder.stream.readAll();
    // The retained prefix is byte for byte what it was. The entry carries no
    // mode of its own through its close: it settles the ordinary outcome every
    // entry settles, so the capture in its continued suffix is root data the
    // entry after it inherits like any other.
    expect(after.slice(0, events.length)).toEqual(events);
    expect(recordedTypes(after)).not.toContain("root_binding");
    expect(LEGACY_UNFINISHED).toContain('<Let as="legacySuffix"');
    expect(inherited(after)["legacySuffix"]).toBe("after");
    expect(inherited(after)["legacySuffixEval"]).toBe("before/go");
  });

  it("G2: the entry admitted after it is unmarked, and its capture is inherited", function* () {
    const events = yield* legacyHistory();
    const holder = replExecution(events);

    yield* scoped(function* () {
      const session = opened(
        yield* openReplSession({ execution: holder, includes: [REFERENCE_DIRECTORY] }),
      );
      const question = yield* asking(session);
      question.submit({ decision: "go" });
      yield* session.join();

      // Nothing marks an entry: a base-format history and a newly admitted
      // entry differ only in what their own outcomes recorded, so a mixed file
      // is an ordinary file.
      accepted(yield* session.submit('<Let as="fresh" value="newmode" />\n\nThird {fresh}.\n'));
      expect((yield* session.join()).ok).toBe(true);
      expect(session.model.entries[2]?.terminal?.output).toContain("Third newmode");

      // And an entry that captures nothing settles just the same, carrying no
      // computed data rather than an absent mode.
      accepted(yield* session.submit(PLAIN));
      expect((yield* session.join()).ok).toBe(true);
    });

    const after = yield* holder.stream.readAll();
    // Four entries, no mode metadata anywhere and no per-binding record: what
    // each entry hands on is only what its own outcome recorded.
    expect(partitioned(after).length).toBe(4);
    expect(recordedTypes(after)).not.toContain("root_binding");
    // The base-format entry recorded no computed data at all, which is absent
    // evidence rather than an empty root — nothing re-ran its source for it.
    expect(settledNames(projected(after), 1)).toEqual([]);
    // Every entry after it settles the root as it stands, so each result
    // carries what it inherited together with what it added itself.
    expect(settledNames(projected(after), 3)).toContain("fresh");
    expect(settledNames(projected(after), 3)).toContain("legacySuffixEval");
    // And an entry that captures nothing still carries the root it inherited:
    // the same names, with nothing of its own added to them.
    expect(settledNames(projected(after), 4)).toEqual(settledNames(projected(after), 3));
    expect(inherited(after)["fresh"]).toBe("newmode");
  });
});

describe("REPL entries: what the Bindings reading shows at each position (#939)", () => {
  beforeAll(() => useTempFileCompiler());

  it("P8: the pane draws the retained captures of the position it is standing at", function* () {
    const { execution, session } = yield* capturing(
      ['<Let as="token" value="alpha" />', "", "One: {token}", ""].join("\n"),
    );
    expect((yield* session.join()).ok).toBe(true);
    expect(
      (yield* following(
        session,
        ['<Let as="token" value="beta" />', "", "Two: {token}", ""].join("\n"),
      )).ok,
    ).toBe(true);

    const events = yield* execution.stream.readAll();
    const head = projected(events);
    const second = head.entries[1]?.scope.marker;
    const terminal = head.entries[1]?.checkpoints[head.entries[1].checkpoints.length - 1]?.marker;
    if (second === undefined || terminal === undefined) {
      throw new Error("the second entry has an admission and a terminal position");
    }

    /** The binding rows the reading draws at one position, as a reader reads them. */
    const bindingsAt = function* (marker: string, scope: string): Operation<string[]> {
      // Bindings explicitly: a scope's own rows belong to that reading, and
      // the command's right pane defaults to the Sidekick — so this asks for
      // the pane the way a person does rather than relying on a default.
      const selected: ReplState = Object.freeze({
        ...selecting(initialState(EXECUTION), scope),
        route: Object.freeze({
          ...selecting(initialState(EXECUTION), scope).route,
          right: "bindings" as const,
        }),
        bindingsView: "output",
      });
      const state = frozenAt(selected, marker);
      const view = reading(state, projected(events, marker), NOTHING_LIVE, WIDE);
      return (yield* describedBy(view))
        .filter((one) => one.key.startsWith("output:"))
        .map((one) => one.label.trim());
    };

    // Standing at the second entry's admission, the reading shows the first
    // entry's own capture — the value that position retained.
    expect(yield* bindingsAt(second, "entry-1")).toEqual(['token = "alpha"']);
    // At the second entry's outcome, its own scope shows its own capture, and
    // the first entry's row has not moved.
    expect(yield* bindingsAt(terminal, "entry-2")).toEqual(['token = "beta"']);
    expect(yield* bindingsAt(terminal, "entry-1")).toEqual(['token = "alpha"']);
  });
});

/**
 * One entry that completes an effect, publishes a value, prints, and then waits.
 *
 * Everything an explicit Stop has to leave alone is in it before the wait: the
 * first block is an effect whose record the journal acknowledges, `token` is an
 * eval export the prefix retains, and the text it prints is output this process
 * emitted and no record holds. Then it stops at a real question, which is where
 * a person presses Stop.
 */
const STOPS = [
  "```js eval",
  'const token = "held";',
  'output("printed before the question");',
  "const schema = {",
  '  type: "object",',
  '  properties: { decision: { type: "string", enum: ["go"] } },',
  '  required: ["decision"],',
  "  additionalProperties: false,",
  "};",
  "```",
  "",
  '<Elicit schema={schema} as="answer">Go?</Elicit>',
  "",
  "One: {answer.decision}",
  "",
].join("\n");

/**
 * Whether this failure is the given one, or carries it as a cause.
 *
 * By identity, through the cause chain: a failure that travelled through a
 * reconciling boundary may be wrapped, and what must not happen is a different
 * failure being reported in its place.
 */
function causedBy(failure: unknown, original: Error): boolean {
  let seen: unknown = failure;
  for (let depth = 0; depth < 16 && seen !== undefined && seen !== null; depth += 1) {
    if (Object.is(seen, original)) {
      return true;
    }
    if (seen instanceof AggregateError && seen.errors.some((one) => Object.is(one, original))) {
      return true;
    }
    seen = seen instanceof Error ? seen.cause : undefined;
  }
  return false;
}

describe("REPL entries: the explicit Stop, and what it is not (#971 B2)", () => {
  beforeAll(() => useTempFileCompiler());

  it("EL2: Stop retains a cancelled entry, and nothing follows until its cleanup joins", function* () {
    const holder = replExecution();
    const entered = gate();
    const release = gate();
    try {
      yield* scoped(function* () {
        const session = opened(
          yield* submitReplEntry({
            execution: holder,
            source: STOPS,
            installations: [holdingTeardown(entered, release)],
          }),
        );
        // A real question, reached by really running the entry. Everything
        // before it is already in the file.
        yield* asking(session);
        const key = session.model.entries[0]?.key;
        if (key === undefined) {
          throw new Error("this session admitted no entry to stop");
        }
        const before = yield* holder.stream.readAll();
        expect(before.some((event) => event.type === "close")).toBe(false);
        expect(session.printing?.output).toContain("printed before the question");

        // A key this session is not running stops nothing at all, and leaves
        // the file exactly as it stands. Measured before the real Stop, so the
        // stale press cannot be the one that did the work.
        const stale = yield* session.stopEntry("entry-7");
        expect(stale.ok).toBe(false);
        expect(yield* holder.stream.readAll()).toEqual(before);

        // The Stop itself, spawned, because its cleanup is held open below and
        // this row has to stand inside that hold.
        const answered = withResolvers<Result<void>>();
        yield* spawn(function* () {
          answered.resolve(yield* session.stopEntry(key));
        });

        // Cleanup is held. The entry's root has already written its ending by
        // the time an execution's own finalizer is entered, so this is the
        // state where "settled" and "joined" disagree — and a successor is
        // refused in it.
        yield* awaiting("the stopped entry reaching its teardown", entered.opened);
        const held = yield* holder.stream.readAll();
        const closes = held.filter((event) => event.type === "close");
        expect(closes.length).toBe(1);
        const only = closes[0];
        if (only === undefined || only.type !== "close") {
          throw new Error("the stopped entry recorded no close");
        }
        // Exactly the protocol's cancelled terminal: no output, no bindings and
        // no invented answer travel in it.
        expect(only.result.status).toBe("cancelled");
        expect(Object.keys(only.result)).toEqual(["status"]);

        const refused = refusedSubmission(yield* session.submit(PLAIN));
        expect(refused.name).toBe("ReplLifecycleError");
        expect(started(yield* holder.stream.readAll())).toBe(1);

        // Released, and only now does the Stop answer: it owns the slot across
        // the whole of its own cleanup.
        release.open();
        const stopped = yield* answered.operation;
        expect(stopped.ok).toBe(true);

        // What the stopped entry left, read from the acknowledged history.
        const settled = projected(yield* holder.stream.readAll());
        expect(settled.entries[0]?.terminal?.status).toBe("cancelled");
        // The question was never answered. A stopped entry fabricates no answer
        // and no schema data: the entry holds no elicitation at all, and its
        // records stop at the import that asked.
        expect(settled.entries[0]?.scope.elicitations).toEqual([]);
        expect(settled.entries[0]?.records.map((record) => record.type)).toEqual([
          "import_component",
          "eval",
          "import_component",
          "close",
        ]);
        // Partial stays partial, in the channel it was already in. The text the
        // entry really printed is retained beside the eval record that printed
        // it; the cancelled terminal's own output is empty, because a stopped
        // run rendered no document and nothing invents one for it.
        expect(
          settled.entries[0]?.transcript.some(
            (row) => row.kind === "output" && row.text.includes("printed before the question"),
          ),
        ).toBe(true);
        expect(settled.entries[0]?.terminal?.output).toBe("");
        // And what a successor inherits is exactly what the prefix really
        // retained — the exports the eval block published before the wait, not
        // a map synthesized for a cancelled close and not the answer that was
        // never given.
        const inheriting = entryInitialBindings(settled);
        expect(Object.keys(inheriting).sort()).toEqual(["schema", "token"]);
        expect(inheriting["token"]).toBe("held");

        // A successor is admitted now, into the stopped entry's own history.
        accepted(yield* session.submit(PLAIN));
        yield* session.join();
        const after = projected(yield* holder.stream.readAll());
        expect(after.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
        expect(after.entries[0]?.terminal?.status).toBe("cancelled");

        // The successor settled on its own terms, and the stale Stop that
        // follows is still stale: it names the entry that was stopped, which is
        // no longer the entry running, so it reaches the successor not at all.
        expect(after.entries[1]?.terminal?.status).toBe("ok");
        const late = yield* session.stopEntry(key);
        expect(late.ok).toBe(false);
        expect(projected(yield* holder.stream.readAll()).entries[1]?.terminal?.status).toBe("ok");
      });
    } finally {
      release.open();
    }

    // Cold: the stopped segment is projected, never resumed, and neither it nor
    // its completed effect runs again.
    const cold = yield* holder.stream.readAll();
    const reopened = replExecution(cold);
    yield* scoped(function* () {
      const session = opened(yield* openReplSession({ execution: reopened }));
      expect(session.live).toBe(false);
      expect(session.model.entries[0]?.terminal?.status).toBe("cancelled");
      expect(entryInitialBindings(session.model)["token"]).toBe("held");
    });
    // Byte for byte what it opened: a cold read of a stopped history executes
    // nothing and writes nothing.
    expect(yield* reopened.stream.readAll()).toEqual(cold);
  });

  it("EL2: a refused cancelled close is the Stop's failure, and admits no successor", function* () {
    // One deterministic gate: this journal takes everything except the ending a
    // Stop writes. Nothing else about the entry changes.
    const refusal = new Error("this journal refused the stopped ending");
    const stream = new InMemoryStream();
    const appended = stream.append.bind(stream);
    stream.append = function* (event: DurableEvent): Operation<void> {
      if (event.type === "close" && event.result.status === "cancelled") {
        throw refusal;
      }
      yield* appended(event);
    };
    const holder: ReplExecution = { id: "entries", stream };
    const entered = gate();
    const release = gate();
    try {
      yield* scoped(function* () {
        const session = opened(
          yield* submitReplEntry({
            execution: holder,
            source: STOPS,
            installations: [holdingTeardown(entered, release)],
          }),
        );
        yield* asking(session);
        const key = session.model.entries[0]?.key;
        if (key === undefined) {
          throw new Error("this session admitted no entry to stop");
        }

        const answered = withResolvers<Result<void>>();
        yield* spawn(function* () {
          answered.resolve(yield* session.stopEntry(key));
        });

        // The remaining cleanup is still attempted: a refused append does not
        // abandon what the entry was holding.
        yield* awaiting("the stopped entry reaching its teardown", entered.opened);
        release.open();

        const stopped = yield* answered.operation;
        expect(stopped.ok).toBe(false);
        // The original failure, by identity, rather than a description of one.
        if (stopped.ok) {
          throw new Error("the refused append reported a successful stop");
        }
        expect(causedBy(stopped.error, refusal)).toBe(true);

        // Nothing was written around it: no compensating ending of any kind,
        // and the entry therefore has no outcome.
        const events = yield* stream.readAll();
        expect(events.some((event) => event.type === "close")).toBe(false);
        expect(partitioned(events).map((segment) => segment.settled)).toEqual([false]);

        // And this session admits nothing further. A stop whose append failed
        // stopped nothing safely, so its authority to start work is withdrawn
        // before any guard is released.
        const refused = refusedSubmission(yield* session.submit(PLAIN));
        expect(refused.name).toBe("ReplLifecycleError");
        expect(started(yield* stream.readAll())).toBe(1);
      });
    } finally {
      release.open();
    }
  });

  it("EL2: a cleanup that fails during Stop is the Stop's failure, and admits no successor", function* () {
    // The journal takes everything, so the stopped ending really is retained.
    // What fails is the entry's own teardown, after it — which is the other
    // half of "a stop succeeded": a terminal was written *and* everything the
    // entry held came down.
    const holder = replExecution();
    const entered = gate();
    const refusal = new Error("this installation's cleanup refused to finish");
    const refusingCleanup: ExecutionInstallation = {
      *install(): Operation<void> {
        yield* ensure(() => {
          entered.open();
          throw refusal;
        });
      },
    };

    yield* scoped(function* () {
      const session = opened(
        yield* submitReplEntry({
          execution: holder,
          source: STOPS,
          installations: [refusingCleanup],
        }),
      );
      yield* asking(session);
      const key = session.model.entries[0]?.key;
      if (key === undefined) {
        throw new Error("this session admitted no entry to stop");
      }

      const stopped = yield* session.stopEntry(key);
      // The cleanup was attempted and it failed, so this is not a stop that
      // succeeded — whatever the journal managed to retain.
      expect(stopped.ok).toBe(false);
      if (stopped.ok) {
        throw new Error("a refused cleanup reported a successful stop");
      }
      expect(causedBy(stopped.error, refusal)).toBe(true);
      yield* awaiting("the entry's own cleanup being attempted", entered.opened);

      // The ending was still written — a cleanup failure does not unwrite an
      // acknowledged terminal, and nothing compensates around it.
      const events = yield* holder.stream.readAll();
      const closes = events.filter((event) => event.type === "close");
      expect(closes.length).toBe(1);
      expect(closes[0]?.type === "close" ? closes[0].result.status : undefined).toBe("cancelled");

      // And this session admits nothing further, because its authority to start
      // work was withdrawn before any guard was released.
      expect(session.admits().ok).toBe(false);
      const refused = refusedSubmission(yield* session.submit(PLAIN));
      expect(refused.name).toBe("ReplLifecycleError");
      expect(started(yield* holder.stream.readAll())).toBe(1);
    });
  });

  it("EL2: the same source left by teardown keeps its unfinished segment", function* () {
    // The paired control. Identical source, identical wait — and the session is
    // *torn down* rather than stopped, which is what Exit does.
    const holder = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution: holder, source: STOPS }));
      yield* asking(session);
    });

    const events = yield* holder.stream.readAll();
    // No outcome of any kind. Teardown fabricates none, and the segment it
    // leaves is unfinished.
    expect(events.some((event) => event.type === "close")).toBe(false);
    expect(partitioned(events).map((segment) => segment.settled)).toEqual([false]);
    // So nothing may follow it, exactly as the row above this describe measures.
    const blocked = refusedSession(
      yield* submitReplEntry({ execution: replExecution(events), source: PLAIN }),
    );
    expect(blocked.message).toContain("has not settled");

    // And reopening resumes that one segment without repeating the effect it
    // already acknowledged: one task over this execution, not two.
    const resumed = replExecution(events);
    yield* scoped(function* () {
      const session = opened(yield* openReplSession({ execution: resumed }));
      yield* asking(session);
      expect(started(yield* resumed.stream.readAll())).toBe(1);
    });
  });
});

/** One entry that starts a scalar, a nested value and one that nothing changes. */
const BOUNDARY_FIRST = [
  "```js eval",
  "const count = 1;",
  'const config = { mode: "draft" };',
  'const kept = "same";',
  "```",
  "",
  "One: {count}/{config.mode}",
  "",
].join("\n");

/** The entry after it: a new scalar, an edited nested member, and one name left alone. */
const BOUNDARY_SECOND = [
  "```js eval",
  'config.mode = "final";',
  "```",
  "",
  '<Let as="count" value={2} />',
  "",
  "Two: {count}/{config.mode}/{kept}",
  "",
].join("\n");

/** These bindings as one record, so a comparison is about values rather than order. */
function recordOf(bindings: readonly ReplBinding[]): Record<string, Json> {
  return Object.fromEntries(bindings.map((binding) => [binding.name, binding.value]));
}

/** The bindings one entry's successful result carried, or a failure naming its state. */
function okOutput(entry: ReplEntry | undefined): readonly ReplBinding[] {
  if (entry === undefined) {
    throw new Error("this prefix holds no such entry");
  }
  const output = entryOutput(entry);
  if (output.state !== "ok") {
    throw new Error(`${entry.key}'s Output is ${output.state}`);
  }
  return output.bindings;
}

/** The entry at one admission order, or a failure saying the prefix has none. */
function entryAt(model: ReplModel, order: number): ReplEntry {
  const entry = model.entries[order - 1];
  if (entry === undefined) {
    throw new Error(`this prefix admitted ${model.entries.length} entries`);
  }
  return entry;
}

/** The journal through its own text form, so no earlier reading is reused. */
function cold(events: readonly DurableEvent[]): DurableEvent[] {
  return events.map((event) => {
    const parsed = parseDurableEvent(serializeDurableEvent(event));
    if (!parsed.ok) {
      throw parsed.error;
    }
    return parsed.value;
  });
}

/** Both readings of every entry, as plain records, so two projections compare. */
function boundaries(model: ReplModel) {
  return model.entries.map((entry) => ({
    input: recordOf(entryInputBindings(model, entry)),
    output: entryOutput(entry),
  }));
}

/** The Bindings pane, chosen explicitly, with one view of the entry selected. */
function inBindings(state: ReplState, view: "input" | "output" = "input"): ReplState {
  return Object.freeze({
    ...state,
    route: Object.freeze({ ...state.route, right: "bindings" as const }),
    bindingsView: view,
  });
}

/** What the entry boundary rows of the pane say, as a reader reads them. */
function* paneOf(view: ReplView): Operation<string[]> {
  return (yield* describedBy(view))
    .filter(
      (one) =>
        one.key.startsWith("bindings-view:") ||
        one.key.startsWith("input:") ||
        one.key.startsWith("output:"),
    )
    .map((one) => one.label.trim());
}

describe("REPL entries: an entry's Input and Output bindings (#982)", () => {
  beforeAll(() => useTempFileCompiler());

  it("EI1: B starts from A's Output, changes it, and leaves both Inputs as they were", function* () {
    const { execution, session } = yield* capturing(BOUNDARY_FIRST);
    expect((yield* session.join()).ok).toBe(true);
    const beforeB = projected(yield* execution.stream.readAll());
    expect((yield* following(session, BOUNDARY_SECOND)).ok).toBe(true);
    const head = projected(yield* execution.stream.readAll());
    const a = entryAt(head, 1);
    const b = entryAt(head, 2);
    expect(b.terminal?.output).toContain("Two: 2/final/same");

    // A is the first entry, so it really started from nothing.
    expect(entryInputBindings(head, a)).toEqual([]);
    expect(recordOf(okOutput(a))).toEqual({
      count: 1,
      config: { mode: "draft" },
      kept: "same",
    });
    // B starts from exactly what A's result handed on — the same frozen values
    // its execution was initialized with, not a second copy of them.
    expect(recordOf(entryInputBindings(head, b))).toEqual(recordOf(okOutput(a)));
    expect(recordOf(entryInputBindings(head, b))).toEqual(entryInitialBindings(head, b));
    expect(entryInputBindings(head, b)).toBe(a.bindings);
    // B's Output is complete: the scalar and the nested member it changed, and
    // the name it never touched, carried through.
    expect(recordOf(okOutput(b))).toEqual({
      count: 2,
      config: { mode: "final" },
      kept: "same",
    });
    // Nothing B did reached back: A's Input and Output and B's own Input still
    // hold the nested member as it was before B edited its copy.
    expect(recordOf(entryInputBindings(head, a))).toEqual(
      recordOf(entryInputBindings(beforeB, entryAt(beforeB, 1))),
    );
    expect(recordOf(okOutput(a))).toEqual(recordOf(okOutput(entryAt(beforeB, 1))));
    expect(value(entryInputBindings(head, b), "config")).toEqual({ mode: "draft" });
  });

  it("EI2: selecting A after B shows A's own Input and Output, and keeps the view chosen", function* () {
    const { execution, session } = yield* capturing(BOUNDARY_FIRST);
    expect((yield* session.join()).ok).toBe(true);
    expect((yield* following(session, BOUNDARY_SECOND)).ok).toBe(true);
    const model = projected(yield* execution.stream.readAll());
    const tree = yield* useReplTree<ReplAction>();
    const draft = "the next entry";
    const caret = { value: draft, offset: 4 };
    let state: ReplState = Object.freeze({
      ...inBindings(drafting(selecting(initialState(EXECUTION), "entry-2"), draft)),
      draftCaret: caret,
    });
    const view = (focused?: string) => reading(state, model, NOTHING_LIVE, WIDE, focused);

    // Input is what a person sees first.
    expect(yield* paneOf(view())).toEqual([
      "Input",
      "Output",
      "entry-2 Input",
      "count = 1",
      'config = {"mode":"draft"}',
      'kept = "same"',
    ]);

    // Output, chosen through the real control: reached from the keyboard and pressed.
    let frame = yield* drawn(tree, view(), WIDE);
    expect(frame.targetable("bindings-view:output")).toBe(true);
    // Tab reaches the pane's reading region, and the arrow moves within it.
    for (let press = 0; press < 20 && keyedBy(tree) !== "bindings-view:input"; press += 1) {
      yield* tree.dispatch({ kind: "key", key: "Tab" });
    }
    expect(keyedBy(tree)).toBe("bindings-view:input");
    yield* tree.dispatch({ kind: "key", key: "ArrowDown" });
    expect(keyedBy(tree)).toBe("bindings-view:output");
    const pressed = yield* activated(tree);
    expect(pressed).toEqual({ kind: "select-bindings-view", view: "output" });
    expect(yield* pointed(tree, frame, "bindings-view:output")).toEqual(pressed);
    const chose = reduceRepl(state, pressed, model, NOTHING_LIVE);
    // Choosing a view moves no text, no caret and no focus.
    expect(chose.state.draft).toBe(draft);
    expect(chose.state.route.draft).toBe(draft);
    expect(chose.state.draftCaret).toEqual(caret);
    expect(chose.state.restore).toBeUndefined();
    state = chose.state;
    frame = yield* drawn(tree, view(keyedBy(tree)), WIDE);
    expect(keyedBy(tree)).toBe("bindings-view:output");
    expect(focusClaim(view(keyedBy(tree)))).toBeUndefined();
    expect(yield* paneOf(view())).toEqual([
      "Input",
      "Output",
      "entry-2 Output",
      "count = 2",
      'config = {"mode":"final"}',
      'kept = "same"',
    ]);

    // Selecting A through its catalog row keeps Output, and shows A's own.
    const toA = yield* pointed(tree, frame, "entry:entry-1");
    state = reduceRepl(state, toA, model, NOTHING_LIVE).state;
    expect(state.route.scopes).toEqual(["entry-1"]);
    expect(state.bindingsView).toBe("output");
    expect(state.draft).toBe(draft);
    expect(state.draftCaret).toEqual(caret);
    frame = yield* drawn(tree, view(keyedBy(tree)), WIDE);
    expect(yield* paneOf(view())).toEqual([
      "Input",
      "Output",
      "entry-1 Output",
      "count = 1",
      'config = {"mode":"draft"}',
      'kept = "same"',
    ]);

    // Its value drawer is A's Output value, under an identity no other entry or
    // view shares.
    const opening = yield* pointed(tree, frame, "output:config");
    expect(opening).toEqual({
      kind: "open-drawer",
      drawer: { kind: "entry-value", view: "output", name: "config" },
    });
    const opened = reduceRepl(state, opening, model, NOTHING_LIVE).state;
    expect(opened.refusal).toBeUndefined();
    const details = retainedDetailsOf(reading(opened, model, NOTHING_LIVE, WIDE));
    expect(details.map((one) => one.text).join("\n")).toBe(
      JSON.stringify({ mode: "draft" }, undefined, 2),
    );
    const identities = [
      readingKeyOf(opened, { kind: "entry-value", view: "output", name: "config" }),
      readingKeyOf(opened, { kind: "entry-value", view: "input", name: "config" }),
      readingKeyOf(selecting(opened, "entry-2"), {
        kind: "entry-value",
        view: "output",
        name: "config",
      }),
      readingKeyOf(opened, { kind: "binding", name: "config" }),
    ];
    expect(new Set(identities).size).toBe(identities.length);
    expect(opened.draft).toBe(draft);
    expect(opened.draftCaret).toEqual(caret);

    // And Input, chosen again, is A's real start: nothing.
    state = reduceRepl(
      state,
      { kind: "select-bindings-view", view: "input" },
      model,
      NOTHING_LIVE,
    ).state;
    expect(yield* paneOf(view())).toEqual(["Input", "Output", "entry-1 Input", "(no bindings)"]);
  });

  it("EI3: a held entry has its Input, and its Output is Running at every position before its close", function* () {
    const performed = yield* countPerformed();
    const { execution, session } = yield* capturing('<Let as="kept" value="one" />\n\nOne.\n');
    expect((yield* session.join()).ok).toBe(true);
    accepted(yield* session.submit(STOPS));
    const question = yield* asking(session);

    const held = session.model;
    const running = entryAt(held, 2);
    expect(recordOf(entryInputBindings(held, running))).toEqual({ kept: "one" });
    expect(entryOutput(running)).toEqual({ state: "running" });
    const selected = selecting(initialState(EXECUTION), "entry-2");
    expect(yield* paneOf(reading(inBindings(selected), held, NOTHING_LIVE, WIDE))).toEqual([
      "Input",
      "Output",
      "entry-2 Input",
      'kept = "one"',
    ]);
    const output = inBindings(selected, "output");
    const tree = yield* useReplTree<ReplAction>();
    yield* drawn(tree, reading(output, held, NOTHING_LIVE, WIDE), WIDE);
    expect(yield* paneOf(reading(output, held, NOTHING_LIVE, WIDE))).toEqual([
      "Input",
      "Output",
      "entry-2 Output",
      "Running",
    ]);
    // Focus is wherever a person left it, and the entry finishing does not move it.
    for (let press = 0; press < 20 && keyedBy(tree) !== "bindings-view:input"; press += 1) {
      yield* tree.dispatch({ kind: "key", key: "Tab" });
    }
    const focused = keyedBy(tree);
    expect(focused).toBe("bindings-view:input");

    question.submit({ decision: "go" });
    expect((yield* session.join()).ok).toBe(true);
    const events = yield* execution.stream.readAll();
    const head = projected(events);
    // Completion is a new model under the same state: the view stays Output,
    // nothing requests focus, and the focused control is the one it was.
    const finished = reading(output, head, NOTHING_LIVE, WIDE, focused);
    expect(focusClaim(finished)).toBeUndefined();
    yield* drawn(tree, finished, WIDE);
    expect(keyedBy(tree)).toBe(focused);
    expect(yield* paneOf(finished)).toEqual([
      "Input",
      "Output",
      "entry-2 Output",
      'kept = "one"',
      'token = "held"',
      'schema = {"type":"object","p…',
      'answer = {"decision":"go"}',
    ]);

    // Standing before B's close shows B as it was there — Running — although
    // the file now holds its result.
    const b = entryAt(head, 2);
    const beforeClose = b.checkpoints[b.checkpoints.length - 2]?.marker;
    const beforeAdmission = entryAt(head, 1).checkpoints.at(-1)?.marker;
    if (beforeClose === undefined || beforeAdmission === undefined) {
      throw new Error("the history holds a position before B's close and before B");
    }
    const atClose = projected(events, beforeClose);
    expect(entryOutput(entryAt(atClose, 2))).toEqual({ state: "running" });
    expect(recordOf(entryInputBindings(atClose, entryAt(atClose, 2)))).toEqual({ kept: "one" });
    expect(
      yield* paneOf(reading(frozenAt(output, beforeClose), atClose, NOTHING_LIVE, WIDE)),
    ).toEqual(["Input", "Output", "entry-2 Output", "Running"]);
    // Before B was admitted there is no B: the selection clears as it always
    // has, the chosen view stays, and no row of B's appears.
    const atA = projected(events, beforeAdmission);
    const cleared = withoutAbsentEntry(frozenAt(output, beforeAdmission), atA);
    expect(cleared?.route.scopes).toEqual([]);
    expect(cleared?.bindingsView).toBe("output");
    if (cleared === undefined) {
      throw new Error("a selection the prefix does not hold is cleared");
    }
    expect(yield* paneOf(reading(cleared, atA, NOTHING_LIVE, WIDE))).toEqual([]);

    // Reading performed nothing and appended nothing, and a cold reading of the
    // same file is the same reading.
    const compiles = performed.compiles;
    const reads = performed.reads.length;
    yield* paneOf(reading(output, projected(events), NOTHING_LIVE, WIDE));
    expect(boundaries(projected(cold(events)))).toEqual(boundaries(head));
    expect(boundaries(projected(cold(events), beforeClose))).toEqual(boundaries(atClose));
    expect(performed.compiles).toBe(compiles);
    expect(performed.reads.length).toBe(reads);
    expect(yield* execution.stream.readAll()).toEqual(events);
  });

  it("EI4: a failed, a stopped and an older entry show their outcome rather than a result", function* () {
    const performed = yield* countPerformed();
    const pane = (model: ReplModel, entry: string) =>
      paneOf(
        reading(
          inBindings(selecting(initialState(EXECUTION), entry), "output"),
          model,
          NOTHING_LIVE,
          WIDE,
        ),
      );

    // Failed: its result still carries root data, and that data still reaches
    // the next entry exactly as before — but it is not shown as a result.
    const failing = yield* capturing(PUBLISHES_THEN_FAILS);
    expect((yield* failing.session.join()).ok).toBe(false);
    expect((yield* following(failing.session, "Two: {kept}\n")).ok).toBe(true);
    const failedEvents = yield* failing.execution.stream.readAll();
    const failed = projected(failedEvents);
    expect(settledNames(failed, 1)).toEqual(["kept"]);
    const reason = entryAt(failed, 1).terminal?.message;
    expect(entryOutput(entryAt(failed, 1))).toEqual({ state: "failed", message: reason });
    expect(yield* pane(failed, "entry-1")).toEqual([
      "Input",
      "Output",
      "entry-1 Output",
      `Failed: ${reason}`,
    ]);
    expect(recordOf(entryInputBindings(failed, entryAt(failed, 2)))).toEqual({ kept: "one" });
    expect(recordOf(entryInputBindings(failed, entryAt(failed, 2)))).toEqual(
      entryInitialBindings(failed, entryAt(failed, 2)),
    );

    // Stopped: the recorded cancellation P5 reads, and the entry after it.
    const execution = replExecution();
    yield* scoped(function* () {
      const session = opened(yield* submitReplEntry({ execution, source: PUBLISHES_THEN_ASKS }));
      yield* asking(session);
    });
    const holder = replExecution(cancelledAfter(yield* execution.stream.readAll()));
    yield* scoped(function* () {
      const reopened = opened(yield* openReplSession({ execution: holder }));
      accepted(yield* reopened.submit(PLAIN));
      yield* reopened.join();
    });
    const stoppedEvents = yield* holder.stream.readAll();
    const stopped = projected(stoppedEvents);
    expect(entryOutput(entryAt(stopped, 1))).toEqual({ state: "cancelled", message: undefined });
    expect(yield* pane(stopped, "entry-1")).toEqual([
      "Input",
      "Output",
      "entry-1 Output",
      "Stopped",
    ]);
    expect(names(entryInputBindings(stopped, entryAt(stopped, 2)))).toEqual(["schema"]);

    // Older: a successful result written before results carried root data.
    // Unavailable, not empty — and the next entry still inherits its export.
    const legacy = projected((yield* legacyHistory()).slice(0, 5));
    expect(entryOutput(entryAt(legacy, 1))).toEqual({ state: "unavailable" });
    expect(yield* pane(legacy, "entry-1")).toEqual([
      "Input",
      "Output",
      "entry-1 Output",
      "Output unavailable for this older entry",
    ]);
    expect(names(entryAt(legacy, 1).bindings)).toEqual(["legacyEval"]);

    // None of this ran anything, and each reading is the cold reading.
    const compiles = performed.compiles;
    const reads = performed.reads.length;
    for (const events of [failedEvents, stoppedEvents]) {
      expect(boundaries(projected(cold(events)))).toEqual(boundaries(projected(events)));
    }
    expect(performed.compiles).toBe(compiles);
    expect(performed.reads.length).toBe(reads);
    expect(yield* holder.stream.readAll()).toEqual(stoppedEvents);
  });

  it("EI5: a protected answer is never shown raw in Input, Output or a value drawer", function* () {
    const secret = `code-${Math.floor(100000 + Math.random() * 900000)}`;
    const { execution, session } = yield* capturing(
      [
        '<Elicit schema={{type:"object",properties:{code:{type:"string",writeOnly:true}},required:["code"],additionalProperties:false}} as="answer">Code?</Elicit>',
        "",
        "Asked.",
        "",
      ].join("\n"),
    );
    const question = yield* asking(session);
    question.submit({ code: secret });
    yield* session.join();
    expect((yield* following(session, "Two.\n")).ok).toBe(true);
    const events = yield* execution.stream.readAll();
    const model = projected(events);
    // The control: the retained record already holds no raw value to leak.
    expect(JSON.stringify(events).includes(secret)).toBe(false);

    const said: string[] = [];
    for (const [entry, view, name] of [
      ["entry-1", "output", "answer"],
      ["entry-2", "input", "answer"],
      ["entry-2", "output", "answer"],
    ] as const) {
      const state = inBindings(selecting(initialState(EXECUTION), entry), view);
      said.push(...(yield* paneOf(reading(state, model, NOTHING_LIVE, WIDE))));
      const opened = reduceRepl(
        state,
        { kind: "open-drawer", drawer: { kind: "entry-value", view, name } },
        model,
        NOTHING_LIVE,
      ).state;
      expect(opened.refusal).toBeUndefined();
      said.push(
        ...retainedDetailsOf(reading(opened, model, NOTHING_LIVE, WIDE)).map((one) => one.text),
      );
    }
    expect(said.some((one) => one.startsWith("answer = "))).toBe(true);
    expect(said.join("\n").includes(secret)).toBe(false);
    // The value B starts from is the safe value A's result retained.
    expect(value(entryInputBindings(model, entryAt(model, 2)), "answer")).toEqual(
      value(okOutput(entryAt(model, 1)), "answer"),
    );

    // Retained data this version cannot read still refuses the whole reading
    // rather than showing a smaller Input or Output.
    expect(refusal(withSettledBindings(events, { props: {} }))).toContain(
      "cannot be read by this version",
    );
  });
});

/** One settled entry whose result carried this root data, as a run records one. */
function settledWith(bindings: { [name: string]: Json }): DurableEvent[] {
  return [
    {
      type: "yield",
      coroutineId: "root",
      description: { type: "import_component", name: ROOT_IMPORT },
      result: {
        status: "ok",
        value: { kind: "repository", path: INLINE_SOURCE_PATH, content: "Entry.\n" },
      },
    },
    {
      type: "close",
      coroutineId: "root",
      result: { status: "ok", value: { status: "ok", output: "", value: "", bindings } },
    },
  ];
}

/** Twenty-five numeric values: exactly what fills the pane with no rows above them. */
const MANY: { [name: string]: Json } = Object.fromEntries(
  Array.from({ length: 25 }, (_, at) => [`v${at}`, at]),
);

/** The same model with one completed component under the first entry, publishing `MANY`. */
function withNested(model: ReplModel): ReplModel {
  const first = entryAt(model, 1);
  const nested: ReplScope = {
    ...first.scope,
    key: "Shape-1",
    kind: "component",
    name: "Shape",
    elicitations: [],
    generated: [],
    scopes: [],
  };
  const scope = { ...first.scope, scopes: [nested] };
  return { ...model, entries: [{ ...first, scope }, ...model.entries.slice(1)] };
}

/** The screen one committed frame painted, read from a terminal fed its bytes. */
function* paintedRows(frame: Frame, size: ReplTerminalSize): Operation<readonly string[]> {
  return yield* scoped(function* () {
    const grid = yield* useGrid(size);
    grid.apply(frame.committed.rendered.output);
    return grid.rows();
  });
}

/**
 * Every placed row of one pane prefix is inside the column and painted there.
 *
 * Inside meaning its whole box: a row whose target lands below the column is a
 * pointer target over the footer with nothing of its own painted under it.
 */
function* placedInside(frame: Frame, size: ReplTerminalSize, prefix: string) {
  const column = frame.region("inspection");
  if (column === undefined) {
    throw new Error("this frame has no inspection column");
  }
  const rows = yield* paintedRows(frame, size);
  const placed = frame.keys.filter((key) => key.startsWith(prefix));
  const outside: string[] = [];
  for (const key of placed) {
    const bounds = frame.bounds(key);
    const name = key.slice(prefix.length);
    const painted =
      bounds === undefined
        ? ""
        : (rows[bounds.y] ?? "").slice(bounds.x, bounds.x + Math.max(bounds.width, 1));
    if (
      bounds === undefined ||
      bounds.y < column.y ||
      bounds.y + bounds.height > column.y + column.height ||
      !painted.includes(`${name} = `)
    ) {
      outside.push(`${key}@${bounds?.y}:${JSON.stringify(painted)}`);
    }
  }
  return { placed, outside };
}

/** Walk the pane with the keyboard until `last` holds focus, the way the program does. */
function* reachedByKeyboard(
  tree: ReplTree<ReplAction>,
  start: ReplState,
  model: ReplModel,
  size: ReplTerminalSize,
  prefix: string,
  last: string,
): Operation<{ state: ReplState; frame: Frame }> {
  let state = start;
  let frame = yield* drawn(tree, reading(state, model, NOTHING_LIVE, size), size);
  for (
    let press = 0;
    press < 20 &&
    !(keyedBy(tree)?.startsWith(prefix) === true || keyedBy(tree)?.startsWith("bindings-view:"));
    press += 1
  ) {
    yield* tree.dispatch({ kind: "key", key: "Tab" });
  }
  for (let press = 0; press < 60 && keyedBy(tree) !== last; press += 1) {
    const pressed = yield* tree.dispatch({ kind: "key", key: "ArrowDown" });
    if (pressed.ok && pressed.value.outcome === "action") {
      state = reduceRepl(
        state,
        pressed.value.action,
        model,
        NOTHING_LIVE,
        frame.committed.admission,
      ).state;
    }
    const view = reading(state, model, NOTHING_LIVE, size, keyedBy(tree));
    frame = yield* drawn(tree, view, size);
    state = focusSettled(view, keyedBy(tree), frame.committed.admission);
  }
  return { state, frame };
}

describe("REPL entries: a long Input or Output stays reachable (#982)", () => {
  beforeAll(() => useTempFileCompiler());

  const MEDIUM: ReplTerminalSize = { columns: 120, rows: 30 };
  const model = projected([...settledWith(MANY), ...settledWith({})]);

  it("EI6: every value is painted inside the pane, reached by keyboard and pointer, and opened", function* () {
    const draft = "still typing";
    for (const [size, entry, view] of [
      [WIDE, "entry-1", "output"],
      [WIDE, "entry-2", "input"],
      [MEDIUM, "entry-1", "output"],
    ] as const) {
      const where = `${size.columns}x${size.rows} ${entry} ${view}`;
      const prefix = `${view}:`;
      const tree = yield* useReplTree<ReplAction>();
      const start = inBindings(drafting(selecting(initialState(EXECUTION), entry), draft), view);
      const first = yield* drawn(tree, reading(start, model, NOTHING_LIVE, size), size);
      // What the frame places is inside the pane and painted there, and nothing
      // it cannot show is a target anywhere else.
      const top = yield* placedInside(first, size, prefix);
      expect([where, top.outside]).toEqual([where, []]);
      expect([where, top.placed.length > 0]).toEqual([where, true]);

      // The last value, reached from the keyboard and then painted.
      const last = `${prefix}v24`;
      const reached = yield* reachedByKeyboard(tree, start, model, size, prefix, last);
      expect([where, keyedBy(tree)]).toEqual([where, last]);
      const bottom = yield* placedInside(reached.frame, size, prefix);
      expect([where, bottom.outside]).toEqual([where, []]);
      expect([where, bottom.placed.includes(last)]).toEqual([where, true]);
      // A pointer reaches it, and it opens the value it names.
      const opening = yield* pointed(tree, reached.frame, last);
      expect([where, opening]).toEqual([
        where,
        { kind: "open-drawer", drawer: { kind: "entry-value", view, name: "v24" } },
      ]);
      const opened = reduceRepl(reached.state, opening, model, NOTHING_LIVE).state;
      expect([where, opened.refusal]).toEqual([where, undefined]);
      expect([
        where,
        retainedDetailsOf(reading(opened, model, NOTHING_LIVE, size)).map((one) => one.text),
      ]).toEqual([where, ["24"]]);
      // Nothing about the view, the selection or the draft moved.
      expect([where, reached.state.bindingsView, reached.state.route.scopes]).toEqual([
        where,
        view,
        [entry],
      ]);
      expect([where, reached.state.draft, reached.state.route.draft]).toEqual([
        where,
        draft,
        draft,
      ]);
    }
  });

  it("EI6: the wheel moves the pane's own window, and narrow mounts none of it", function* () {
    const start = inBindings(selecting(initialState(EXECUTION), "entry-1"), "output");
    // A wheel over a painted value reaches the pane's window owner.
    const wheelTree = yield* useReplTree<ReplAction>();
    const shown = yield* drawn(wheelTree, reading(start, model, NOTHING_LIVE, WIDE), WIDE);
    const over = shown.bounds("output:v5");
    if (over === undefined) {
      throw new Error("the first window draws v5");
    }
    const event = resolveWheel(
      shown.committed.rendered,
      { column: over.x + 1, row: over.y },
      "down",
    );
    if (event === undefined) {
      throw new Error("a painted value has no wheel owner");
    }
    const dispatched = yield* wheelTree.dispatch(event);
    expect(
      dispatched.ok && dispatched.value.outcome === "action" ? dispatched.value.action : undefined,
    ).toEqual({
      kind: "viewport-wheel",
      window: "bindings",
      direction: "down",
    });
    const wheeled = yield* acted(
      start,
      { kind: "viewport-wheel", window: "bindings", direction: "down" },
      model,
      NOTHING_LIVE,
      WIDE,
    );
    const tree = yield* useReplTree<ReplAction>();
    const before = (yield* drawn(tree, reading(start, model, NOTHING_LIVE, WIDE), WIDE)).keys;
    const after = yield* drawn(tree, reading(wheeled, model, NOTHING_LIVE, WIDE), WIDE);
    expect(after.keys.includes("output:v24")).toBe(true);
    expect(before.includes("output:v24")).toBe(false);
    expect((yield* placedInside(after, WIDE, "output:")).outside).toEqual([]);
    // The view controls stay where they are while the values move.
    expect(after.targetable("bindings-view:output")).toBe(true);

    const narrow = yield* keysOf(reading(start, model, NOTHING_LIVE, NARROW));
    expect(
      narrow.filter(
        (key) => /^(bindings-view|input|output|binding):/.test(key) && key !== "binding:anchor",
      ),
    ).toEqual([]);
  });

  it("EI6: a completed component keeps its own rows and binding drawer", function* () {
    const nested = withNested(model);
    const tree = yield* useReplTree<ReplAction>();
    const start = Object.freeze({
      ...selecting(initialState(EXECUTION), "entry-1", "Shape-1"),
      route: Object.freeze({
        ...selecting(initialState(EXECUTION), "entry-1", "Shape-1").route,
        right: "bindings" as const,
      }),
    });
    const first = yield* drawn(tree, reading(start, nested, NOTHING_LIVE, WIDE), WIDE);
    expect(first.keys.filter((key) => key.startsWith("bindings-view:"))).toEqual([]);
    expect((yield* placedInside(first, WIDE, "binding:")).outside).toEqual([]);
    const reached = yield* reachedByKeyboard(tree, start, nested, WIDE, "binding:", "binding:v24");
    expect(keyedBy(tree)).toBe("binding:v24");
    expect((yield* placedInside(reached.frame, WIDE, "binding:")).outside).toEqual([]);
    const opening = yield* pointed(tree, reached.frame, "binding:v24");
    expect(opening).toEqual({ kind: "open-drawer", drawer: { kind: "binding", name: "v24" } });
    const opened = reduceRepl(reached.state, opening, nested, NOTHING_LIVE).state;
    expect(
      retainedDetailsOf(reading(opened, nested, NOTHING_LIVE, WIDE)).map((one) => one.text),
    ).toEqual(["24"]);
  });
});

/** Every committed wait in a history. */
function waits(events: readonly DurableEvent[]): DurableEvent[] {
  return events.filter(
    (event) =>
      event.type === "yield" && event.description.type === "sleep" && event.result.status === "ok",
  );
}

/** A delay nothing but SLPR2's `<Sleep>` arms a host timer for. */
const WAIT_MS = 61_013;

/** The host timers armed for one delay, and which of them were cleared. */
interface ObservedTimer {
  /** Opens when the first timer for the delay is armed. */
  readonly armed: Operation<void>;
  readonly ids: unknown[];
  readonly cleared: unknown[];
}

/**
 * A double over the host timer, for the calling scope.
 *
 * Effection's `sleep` arms the global `setTimeout` when it is entered and clears
 * it from its teardown, so this is where a `<Sleep>` that is really waiting can
 * be seen. Every call is delegated to the host's own functions; only timers armed
 * for `delay` are recorded. The originals are restored by a cleanup registered
 * before they are replaced.
 */
function* useObservedTimer(delay: number): Operation<ObservedTimer> {
  const arming = Object.getOwnPropertyDescriptor(globalThis, "setTimeout");
  const clearing = Object.getOwnPropertyDescriptor(globalThis, "clearTimeout");
  const set = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  if (arming === undefined || clearing === undefined) {
    throw new Error("this host does not define its timers on the global object");
  }
  yield* ensure(() => {
    Object.defineProperty(globalThis, "setTimeout", arming);
    Object.defineProperty(globalThis, "clearTimeout", clearing);
  });
  const armed = gate();
  const ids: unknown[] = [];
  const cleared: unknown[] = [];
  // Deno defines both as accessors; the double is a plain value either way.
  Object.defineProperty(globalThis, "setTimeout", {
    configurable: true,
    writable: true,
    value(...args: unknown[]): unknown {
      const id = Reflect.apply(set, globalThis, args);
      if (args[1] === delay) {
        ids.push(id);
        armed.open();
      }
      return id;
    },
  });
  Object.defineProperty(globalThis, "clearTimeout", {
    configurable: true,
    writable: true,
    value(id: unknown): void {
      if (ids.includes(id)) {
        cleared.push(id);
      }
      Reflect.apply(clear, globalThis, [id]);
    },
  });
  return { armed: armed.opened, ids, cleared };
}

/**
 * `<Sleep>` in an entry (spec §6.24).
 *
 * The entry resolves core's ordinary registration, so these rows hold only what
 * an entry adds: the wait commits into the entry's own segment, and an explicit
 * Stop ends a wait the entry is suspended in.
 */
describe("REPL entries: an entry that waits with <Sleep>", () => {
  beforeAll(() => useTempFileCompiler());

  it("SLPR1: the wait commits inside the entry, and the text after it follows", function* () {
    const holder = replExecution();
    yield* scoped(function* () {
      const session = opened(
        yield* submitReplEntry({
          execution: holder,
          source: 'before\n\n<Sleep duration="30ms" />\n\nafter\n',
        }),
      );
      yield* session.join();
    });

    const events = yield* holder.stream.readAll();
    const [wait] = waits(events);
    const model = projected(events);
    expect(waits(events)).toHaveLength(1);
    expect(model.entries[0]?.terminal?.status).toBe("ok");
    expect(model.entries[0]?.terminal?.output).toContain("before");
    expect(model.entries[0]?.terminal?.output).toContain("after");
    // The entry's own records hold the wait, under the name the event carries.
    const name = wait?.type === "yield" ? wait.description.name : undefined;
    expect(model.entries[0]?.records.filter((record) => record.type === "sleep")).toMatchObject([
      { name, status: "ok" },
    ]);
  });

  it("SLPR2: Stop clears the timer of a wait the entry is suspended in", function* () {
    const timer = yield* useObservedTimer(WAIT_MS);
    const holder = replExecution();

    yield* scoped(function* () {
      const session = opened(yield* openReplSession({ execution: holder }));
      accepted(yield* session.submit(`<Sleep duration="${WAIT_MS}ms" />\n\nafter\n`));

      // The barrier is the Sleep's own timer: nothing else arms one for this
      // delay, so the entry has reached the element and the wait is pending.
      yield* awaiting("the entry arming its wait", timer.armed);
      expect(timer.ids).toHaveLength(1);
      expect(timer.cleared).toEqual([]);
      const pending = yield* holder.stream.readAll();
      expect(pending.some((event) => event.type === "close" && event.coroutineId === "root")).toBe(
        false,
      );
      expect(waits(pending)).toHaveLength(0);

      const answered = gate();
      let stopped: Result<void> | undefined;
      yield* spawn(function* () {
        stopped = yield* session.stopEntry("entry-1");
        answered.open();
      });
      yield* awaiting("Stop answering while the entry waits", answered.opened);
      expect(stopped?.ok).toBe(true);
    });

    // Stop cleared exactly the timer the wait armed.
    expect(timer.cleared).toEqual(timer.ids);

    const events = yield* holder.stream.readAll();
    const model = projected(events);
    expect(model.entries[0]?.terminal?.status).toBe("cancelled");
    expect(waits(events)).toHaveLength(0);
    expect(
      model.entries[0]?.transcript.some(
        (row) => row.kind === "output" && row.text.includes("after"),
      ),
    ).toBe(false);
  });
});
