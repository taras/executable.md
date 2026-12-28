/**
 * The reading an entry is shown as (#881 PR 2, rows S1–S4).
 *
 * One real layout engine answers every width here. Nothing in this file works
 * out where a character lands: a test that counted code units would agree with
 * itself while the terminal drew something else, and the two cases this tier
 * exists to catch — a wide character and a combining mark — are exactly the
 * ones a count gets wrong.
 *
 * What is under test:
 *
 *   - **S1** generated source *replaces* its producer inside the enclosure the
 *     author wrote, at the recorded position, in the owner that recorded it —
 *     and a missing or ambiguous ownership keeps the producer rather than
 *     guessing;
 *   - **S2** every logical line is recoverable from the rows it was cut into,
 *     with its roles, across a long schema, an unbroken token, wide and
 *     combining text and explicit blank lines;
 *   - **S3** the output half says what actually happened, read from the record
 *     rather than from any word in the prose;
 *   - **S4** a phase-only change reuses the same cuts and the same status
 *     column, and static syntax acquires no phase.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { Ok, scoped } from "effection";
import type { Operation, Result } from "effection";

import { healSegment } from "@executablemd/core";

import { inertCommandText } from "../src/repl/command-output.ts";
import { createMarkdownStore, markdownLines, parseMarkdown } from "../src/repl/markdown.ts";
import {
  createSourceInspectionStore,
  documentLines,
  entryReading,
  NO_READING,
  READING_STATUSES,
  receiptReading,
  readingLines,
} from "../src/repl/source-reading.ts";
import type { ReplReadingLine } from "../src/repl/source-reading.ts";
import {
  createFitStore,
  createPlainFitStore,
  fitCells,
  fitCellsTogether,
  fitPlain,
  measureCellWidths,
  fitTable,
  prepareReading,
  readingRuns,
  reserveFor,
} from "../src/repl/fitting.ts";
import type { ReplFittedLine, ReplPreparedReading } from "../src/repl/fitting.ts";
import {
  measuringContext,
  useCountingRenderer,
  usePresenter,
  windowOf,
} from "./fixtures/repl/presentation.ts";
import type { ReplCountingRenderer } from "./fixtures/repl/presentation.ts";
import { useReplRenderer } from "../src/repl/renderer.ts";
import type { ReplRenderer } from "../src/repl/renderer.ts";
import { fields, readDescription, runText, tokenRuns } from "../src/repl/description.ts";
import type { ReplDescription } from "../src/repl/description.ts";
import type { ReplAction } from "../src/repl/components/actions.ts";
import { roundDocument, roundSources } from "../src/repl/round-document.ts";
import { retainedStates } from "../src/repl/execution-rail.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type { ReplLifecycleReading, ReplOccurrence } from "../src/repl/lifecycle.ts";
import type { ReplEntry, ReplModel, ReplScope, ReplTerminal } from "../src/repl/model.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { LIFECYCLE, RAIL } from "./fixtures/repl/reference-style.ts";
import { REPL_PALETTE, runStyleOf, styleOf } from "../src/repl/presentation-style.ts";
import {
  focusSettled,
  initialState,
  NO_AGENT,
  presentationFor,
  READING_WINDOW,
  reduceRepl,
  readingColumns,
  selectedWorkLines,
  sideView,
  SOURCE_WINDOW,
  TRANSCRIPT_BODY,
  viewFor,
  withWorkspace,
  workspaceOf,
} from "../src/repl/application.ts";
import type { ReplLive } from "../src/repl/application.ts";
import { prepareFrame } from "../src/repl/program.ts";

describe("verbatim file receipt selection", () => {
  it("copies the recorded tab across its terminal-safe spelling", function* () {
    const { output } = receiptReading("", "part\t007", "output", undefined, undefined, true);
    const line = output.lines[0];
    expect(line.text).toEqual("part\\x09007");
    expect(line.sourceSlice?.(0, line.text.length)).toEqual("part\t007");
    expect(line.sourceSlice?.(4, 8)).toEqual("\t");
  });
});

describe("source inspection reuse", () => {
  it("keys inspection by exact text and source kind, and drops unread bodies", function* () {
    const store = createSourceInspectionStore();
    const text = "---\n<Header />\n---\n<Output />";
    const document = store.inspect(text, "document");
    store.settle();

    expect(store.inspect(text, "document")).toBe(document);
    expect(store.inspect(text, "fragment")).toMatchObject({
      ok: true,
      value: [{ name: "Header" }, { name: "Output" }],
    });
    const changed = store.inspect(text.replace("Output", "Changed"), "document");
    expect(changed).toMatchObject({ ok: true, value: [{ name: "Changed" }] });
    expect(document).toMatchObject({ ok: true, value: [{ name: "Output" }] });

    store.settle();
    store.inspect("<Other />", "document");
    store.settle();
    expect(store.inspect(text, "document")).not.toBe(document);
  });
});

const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };
const NARROW_SIZE: ReplTerminalSize = { columns: 72, rows: 20 };

function withRenderer<T>(body: (renderer: ReplRenderer) => Operation<T>): Operation<T> {
  return scoped(function* () {
    return yield* body(yield* useReplRenderer(WIDE));
  });
}

function scope(over: Partial<ReplScope> = {}): ReplScope {
  return Object.freeze({
    key: "entry-1",
    kind: "entry",
    name: "entry",
    path: "repl://entry-1",
    source: "",
    position: undefined,
    marker: "m1",
    bindings: Object.freeze([]),
    elicitations: Object.freeze([]),
    generated: Object.freeze([]),
    scopes: Object.freeze([]),
    ...over,
  });
}

function entryOf(source: string, over: Partial<ReplEntry> = {}): ReplEntry {
  return Object.freeze({
    key: "entry-1",
    order: 1,
    source,
    path: "repl://entry-1",
    scope: scope({ source }),
    transcript: Object.freeze([]),
    checkpoints: Object.freeze([]),
    terminal: undefined,
    settled: false,
    bindings: Object.freeze([]),
    turns: Object.freeze([]),
    records: Object.freeze([]),
    ...over,
  });
}

function settled(status: "ok" | "err" | "cancelled", output: string): ReplTerminal {
  return Object.freeze({ status, output, message: undefined, location: undefined });
}

function observing(occurrences: readonly Partial<ReplOccurrence>[]): ReplLifecycleReading {
  return Object.freeze({
    entry: "entry-1",
    occurrences: Object.freeze(
      occurrences.map((one, index) =>
        Object.freeze({
          key: `entry-1#${index + 1}`,
          expansion: "x",
          name: "Elicit",
          parent: undefined,
          position: undefined,
          phase: "active" as const,
          waiting: Object.freeze([]),
          ...one,
        }),
      ),
    ),
  });
}

/** The lines whose angle brackets say their call is running. */
function runningBrackets(lines: readonly ReplReadingLine[]): readonly string[] {
  return lines
    .filter((line) =>
      line.runs.some((run) => run.token === "lifecycle-active" && /[<>]/.test(run.text)),
    )
    .map((line) => line.text);
}

function at(offset: number) {
  return Object.freeze({
    path: "repl://entry-1",
    generatedSource: undefined,
    offset,
    line: 1,
    column: 1,
  });
}

const COMPLETED_OUTPUT_SIZE: ReplTerminalSize = { columns: 219, rows: 70 };

function stagedRoundView(options: {
  readonly source: string;
  readonly output?: string;
  readonly liveOutput?: string;
  readonly lifecycle?: ReplLifecycleReading;
  readonly tab?: "source" | "output";
  readonly size?: ReplTerminalSize;
}) {
  const completed = options.output !== undefined;
  const entry = entryOf(options.source, {
    terminal: options.output === undefined ? undefined : settled("ok", options.output),
    settled: completed,
  });
  const model: ReplModel = Object.freeze({
    selection: undefined,
    head: true,
    entries: Object.freeze([entry]),
    settled: completed,
    terminal: entry.terminal,
    checkpoints: Object.freeze([]),
    transcript: Object.freeze([]),
    turns: Object.freeze([]),
    sessions: Object.freeze([]),
  });
  const base = initialState("exec-1");
  const state = Object.freeze({
    ...base,
    route: Object.freeze({
      ...base.route,
      scopes: Object.freeze([entry.key]),
      ...(options.tab === undefined ? {} : { tab: options.tab }),
    }),
  });
  const live: ReplLive = Object.freeze({
    output: options.liveOutput ?? "",
    question: undefined,
    expansion: "playing",
    pausable: false,
    running: !completed,
    agent: NO_AGENT,
    lifecycle: options.lifecycle ?? NO_LIFECYCLE,
  });
  const built = viewFor(state, model, live, options.size ?? COMPLETED_OUTPUT_SIZE);
  if (!built.ok) {
    throw built.error;
  }
  return withWorkspace(built.value, workspaceOf(model));
}

describe("inline Round reading", () => {
  const rate = "<DemoTaxRate />";
  const sleep = '<Sleep duration="6s" />';
  const source = [rate, rate, sleep, "Pending receipt"].join("\n");
  const definition = '# Rate\n\n<Sleep duration="10s" />\nLocal tax rate: 8%';
  const recorded = entryOf(source, {
    scope: scope({
      source,
      scopes: [0, rate.length + 1].map((offset, index) =>
        scope({
          kind: "component",
          name: "DemoTaxRate",
          key: "rate-" + index,
          path: "DemoTaxRate.md",
          source: definition,
          position: at(offset),
        }),
      ),
    }),
  });
  const first = {
    name: "DemoTaxRate",
    position: at(0),
    phase: "settled" as const,
    rendered: "First rate",
  };
  const second = { name: "DemoTaxRate", position: at(rate.length + 1) };
  const timer = {
    name: "Sleep",
    parent: "entry-1#2",
    position: { ...at(definition.indexOf("<Sleep")), path: "DemoTaxRate.md" },
  };
  function projection(calls: readonly Partial<ReplOccurrence>[], pin?: string) {
    const document = roundDocument(recorded, observing(calls), pin, undefined, roundSources());
    if (document === undefined) {
      throw new Error("Expected a reading for the sequential Round");
    }
    return { document, lines: documentLines(document.passages) };
  }

  it("marks only the current instruction and keeps each returned call's authored line", function* () {
    const live = projection([first, second, timer]).lines;
    expect(live.filter((line) => line.badge)).toEqual([]);
    expect(runningBrackets(live)).toEqual(['<Sleep duration="10s" />']);
    expect(live.filter((line) => line.instruction).map((line) => line.text)).toEqual([
      '<Sleep duration="10s" />',
    ]);
    const exiting = projection([
      first,
      { ...second, phase: "exit" },
      { ...timer, phase: "settled" },
    ]).lines;
    expect(
      exiting.filter((line) => line.badge).map((line) => [line.text, runText(line.badge!)]),
    ).toEqual([]);
    // The first call returned, and Source keeps the line that called it: what
    // it returned reads only in Output.
    expect(exiting[0]?.text).toBe(rate);
    expect(exiting.map((line) => line.text)).not.toContain("First rate");
    const returned = projection([
      first,
      { ...second, phase: "settled", rendered: "Local tax rate: 8%" },
      { ...timer, phase: "settled" },
      { name: "Sleep", position: at(source.indexOf(sleep)) },
    ]).lines;
    expect(returned.map((line) => line.text)).toEqual([rate, rate, sleep, "Pending receipt"]);
    expect(returned.filter((line) => line.badge)).toEqual([]);
    expect(runningBrackets(returned)).toEqual([sleep]);
    expect(live.at(-1)?.key).toBe(returned.at(-1)?.key);
  });

  it("reads the caller’s Markdown child through two forwarding definitions and returns to its line", function* () {
    const source = "<C>\n  <B />\n</C>";
    const content = "<Content />";
    const c = scope({
      kind: "component",
      key: "C-1",
      name: "C",
      path: "C.md",
      position: at(0),
      source: "<D>\n  <Content />\n</D>",
      scopes: [
        scope({
          kind: "component",
          key: "D-1",
          name: "D",
          source: content,
          path: "D.md",
          position: { ...at(0), path: "C.md" },
        }),
      ],
    });
    const b = scope({
      kind: "component",
      key: "B-1",
      name: "B",
      path: "B.md",
      position: at(source.indexOf("<B")),
      source: "<CountParcel />",
    });
    const entry = entryOf(source, { scope: scope({ source, scopes: [c, b] }) });
    const calls = [
      { name: "C", position: c.position },
      { name: "D", parent: "entry-1#1", position: c.scopes[0].position },
      { name: "B", parent: "entry-1#2", position: b.position },
      { name: "CountParcel", parent: "entry-1#3", position: { ...at(0), path: "B.md" } },
    ];
    const sources = roundSources();
    const live = roundDocument(entry, observing(calls), undefined, undefined, sources);
    expect(live?.crumbs.map((crumb) => crumb.name)).toEqual([
      "Round 1",
      "C",
      "D",
      "B",
      "CountParcel",
    ]);
    expect(live?.crumbs.find((crumb) => crumb.name === "B")?.scopes).toEqual(["entry-1", "B-1"]);
    expect(documentLines(live?.passages ?? []).map((line) => line.text)).toEqual([
      "<C>",
      "  <CountParcel />",
      "</C>",
    ]);
    const returned = observing(
      calls.map((call, i) =>
        i === 0 ? call : { ...call, phase: "settled", rendered: "Parcel counted." },
      ),
    );
    expect(
      documentLines(
        roundDocument(entry, returned, undefined, undefined, sources)?.passages ?? [],
      ).map((line) => line.text),
    ).toEqual(["<C>", "  <B />", "</C>"]);
  });

  it("preserves the authored columns of a multiline delimiter at both sizes", () =>
    withRenderer(function* (renderer) {
      const text = '  <Sleep\n    duration="10s"\n  />';
      const document = roundDocument(
        entryOf(text),
        observing([{ name: "Sleep", position: at(text.indexOf("<")) }]),
        undefined,
        undefined,
        roundSources(),
      );
      const lines = documentLines(document?.passages ?? []);
      expect(lines.map((line) => line.text)).toEqual(text.split("\n"));
      expect(lines.filter((line) => line.badge)).toEqual([]);
      expect(runningBrackets(lines)).toEqual(["  <Sleep", "  />"]);
      for (const size of [WIDE, NARROW_SIZE]) {
        const prepared = yield* prepareReading(renderer, size, lines, size === WIDE ? 53 : 72);
        if (!prepared.ok) {
          throw prepared.error;
        }
        const rows = prepared.value.rows.map((row) => runText(readingRuns(prepared.value, row)));
        expect(rows.map((row, i) => row.indexOf(["<Sleep", "duration", "/>"][i]))).toEqual([
          5, 7, 5,
        ]);
      }
    }));

  it("gives parallel running instructions a marker each and reserves no status column", () =>
    withRenderer(function* (renderer) {
      const first = '<Sleep duration="10 seconds" />';
      const second = '<Sleep duration="20 seconds" />';
      const source = [first, second].join("\n");
      const lifecycle = observing([
        { name: "Sleep", position: at(0) },
        { name: "Sleep", position: at(first.length + 1) },
      ]);
      const view = sideView(stagedRoundView({ source, lifecycle }), "source");
      const columns = readingColumns(view);
      const lines = selectedWorkLines(view);
      const prepared = yield* prepareReading(renderer, WIDE, lines, 41, undefined, columns);
      if (!prepared.ok) {
        throw prepared.error;
      }
      expect(prepared.value.reservation.status).toBe(0);
      expect(runningBrackets(lines)).toEqual([first, second]);
      const rows = prepared.value.rows.map((row) => runText(readingRuns(prepared.value, row)));
      expect(rows.filter((row) => row.startsWith("▶")).map((row) => row.trimEnd())).toEqual([
        "▶  " + first,
        "▶  " + second,
      ]);
      expect(rows.some((row) => row.includes("ACTIVE"))).toBe(false);
    }));

  it("keeps the marker on the first display line of a wrapped invocation without an active badge", () =>
    withRenderer(function* (renderer) {
      const lines = projection([first, second, timer]).lines;
      for (const width of [28, 72]) {
        const prepared = yield* prepareReading(renderer, WIDE, lines, width);
        if (!prepared.ok) {
          throw prepared.error;
        }
        const rows = prepared.value.rows.map((row) => runText(readingRuns(prepared.value, row)));
        expect(rows.some((text) => text.includes("ACTIVE"))).toBe(false);
        const marked = rows.filter((text) => text.startsWith("▶"));
        expect(marked.length).toBe(1);
        expect(marked[0]).toMatch(/^▶ +<Slee/);
        if (width === 28) {
          expect(
            prepared.value.rows.some(
              (row) => row.line === "instruction:entry-1#3" && row.continuation,
            ),
          ).toBe(true);
        }
      }
    }));

  it("reveals an instruction by the smallest displacement and holds a scrolled row as the call returns", function* () {
    const lead = Array.from({ length: 40 }, (_, i) => `Line ${i}`);
    const tail = Array.from({ length: 50 }, (_, i) => `Pending ${i}`);
    const lines = [
      ...lead,
      "<DemoCheckoutTaxRate>",
      "Inside",
      sleep,
      "</DemoCheckoutTaxRate>",
      sleep,
      ...tail,
    ];
    const text = lines.join("\n");
    const round = stagedRoundView({ source: text, size: WIDE });
    const presenter = yield* usePresenter(WIDE);
    const branch = {
      name: "DemoCheckoutTaxRate",
      position: at(text.indexOf("<DemoCheckoutTaxRate")),
    };
    const child = { name: "Sleep", parent: "entry-1#1", position: at(text.indexOf(sleep)) };
    const entered = observing([branch, child]);
    const returned = observing([
      { ...branch, phase: "settled", rendered: "Inside" },
      { ...child, phase: "settled" },
      { name: "Sleep", position: at(text.lastIndexOf(sleep)) },
    ]);
    function view(lifecycle: ReplLifecycleReading, state = round.state) {
      const result = viewFor(state, round.model, { ...round.live, lifecycle }, WIDE);
      if (!result.ok) {
        throw result.error;
      }
      return withWorkspace(result.value, workspaceOf(round.model));
    }

    const live = view(entered);
    const before = (yield* presenter.commit(live)).committed.admission;
    const window = windowOf(before, SOURCE_WINDOW);
    expect(window.from).toBeGreaterThan(0);
    expect(window.round?.rows[window.from + window.count - 1]?.key).toBe("instruction:entry-1#2");
    const followed = focusSettled(live, undefined, before);
    const after = windowOf(
      (yield* presenter.commit(view(returned, followed))).committed.admission,
      SOURCE_WINDOW,
    );
    // The pair keeps its authored rows, so the next instruction, two rows
    // further down, is brought to the last row and no further.
    expect(after.from).toBe(window.from + 2);
    expect(after.round?.rows[after.from + after.count - 1]?.key).toBe("instruction:entry-1#3");

    // Read a pending line below the open call, which stays where it was read as the call returns.
    const scrolled = reduceRepl(
      followed,
      { kind: "scroll-reading", side: "source", delta: window.capacity + 5 },
      live.model,
      live.live,
      before,
    ).state;
    const held = windowOf(
      (yield* presenter.commit(view(entered, scrolled))).committed.admission,
      SOURCE_WINDOW,
    );
    const pendingRow = presenter.grid.rows().findIndex((row) => /Pending \d+/.test(row));
    const pending = presenter.grid.rows()[pendingRow]?.match(/Pending \d+/)?.[0];
    expect(pending).toBeDefined();
    const folded = windowOf(
      (yield* presenter.commit(view(returned, scrolled))).committed.admission,
      SOURCE_WINDOW,
    );
    // Nothing folds, so the window moves only as far as its own top did.
    expect(folded.from - (folded.round?.top ?? 0)).toBe(held.from - (held.round?.top ?? 0));
    expect(presenter.grid.rows()[pendingRow]).toContain(pending);

    // Resuming live follow clears the manual anchor and moves upward only far
    // enough to place the earlier instruction on the first visible row.
    const resumed = reduceRepl(scrolled, { kind: "go-live" }, live.model, live.live, before).state;
    expect(resumed.viewports.roundAnchor).toBeUndefined();
    const liveTop = windowOf(
      (yield* presenter.commit(view(entered, resumed))).committed.admission,
      SOURCE_WINDOW,
    );
    expect(liveTop.round?.rows[liveTop.from]?.key).toBe("instruction:entry-1#2");
  });

  it("aligns wait badges at the inner status column across authored indentation and wrapping", () =>
    withRenderer(function* (renderer) {
      const longCall = '<Sleep duration="10s" label="very-long-wrapped-attribute-value" />';
      const pairedText = ["<Outer>", `  ${longCall}`, `  ${sleep}`, "</Outer>"].join("\n");
      const pairedDocument = roundDocument(
        entryOf(pairedText),
        observing([
          { name: "Outer", position: at(0), waiting: ["expansion"] },
          {
            name: "Sleep",
            parent: "entry-1#1",
            position: at(pairedText.indexOf(longCall)),
            waiting: ["question"],
          },
        ]),
        undefined,
        undefined,
        roundSources(),
      );
      if (pairedDocument === undefined) {
        throw new Error("Expected a reading for the paired Round");
      }
      const lines = documentLines(pairedDocument.passages);
      const pendingLine = lines.find((line) => line.text === `  ${sleep}`);
      if (pendingLine === undefined) {
        throw new Error("Expected pending sibling line in paired Round");
      }
      expect(pendingLine.badge).toBeUndefined();
      expect(runningBrackets(lines)).toEqual(["<Outer>", `  ${longCall}`, "</Outer>"]);
      for (const width of [42, 56]) {
        const prepared = yield* prepareReading(renderer, WIDE, lines, width);
        if (!prepared.ok) {
          throw prepared.error;
        }
        const rows = prepared.value.rows.map((row) => runText(readingRuns(prepared.value, row)));
        const badged = rows.filter((text) => text.endsWith("● WAITING"));
        expect(badged.length).toBe(2);
        expect(badged.map((text) => text.length)).toEqual([width, width]);
        expect(badged.every((text) => / ● WAITING$/.test(text))).toBe(true);
        expect(badged[0]).toContain("<Outer>");
        expect(badged[1]).toContain("  <Sleep");
        expect(rows.filter((text) => text.startsWith("▶"))).toEqual([badged[1]]);
        expect(
          prepared.value.rows.some(
            (row) => row.line === "instruction:entry-1#2" && row.continuation,
          ),
        ).toBe(true);
        expect(
          prepared.value.rows
            .filter((row) => row.continuation)
            .every((row) => row.badge === undefined),
        ).toBe(true);
        expect(recovered(prepared.value).get(pendingLine.key)).toBe(`  ${sleep}`);
        const pendingPrepared = prepared.value.rows.filter((row) => row.line === pendingLine.key);
        expect(pendingPrepared.length).toBeGreaterThan(0);
        if (width === 56) {
          expect(pendingPrepared.length).toBe(1);
        }
        expect(pendingPrepared.every((row) => row.badge === undefined)).toBe(true);
        expect(
          pendingPrepared.every((row) => !runText(readingRuns(prepared.value, row)).includes("●")),
        ).toBe(true);
      }
    }));

  it("reads the recorded definition and identifies a call without a recorded definition", function* () {
    const calls = [first, second, timer];
    expect(projection(calls, "entry-1#2").document).toMatchObject({
      inspection: "Markdown definition",
      source: definition,
      passages: [],
    });
    expect(projection(calls, "entry-1#3").document).toMatchObject({
      inspection: "Invocation",
      source: '<Sleep duration="10s" />',
      passages: [],
    });
    const tsSource = "<TaxRate />";
    const tsEntry = entryOf(tsSource, {
      scope: scope({
        source: tsSource,
        scopes: [
          scope({
            kind: "component",
            name: "TaxRate",
            key: "tax-rate-ts",
            path: "TaxRate.ts",
            source: "export default function TaxRate() { return '8%'; }",
            position: at(0),
          }),
        ],
      }),
    });
    const tsDocument = roundDocument(
      tsEntry,
      observing([{ name: "TaxRate", position: at(0) }]),
      "entry-1#1",
      undefined,
      roundSources(),
    );
    expect(tsDocument).toMatchObject({
      inspection: "Invocation",
      source: tsSource,
      passages: [],
    });
  });

  it("offers the follow control only to a pinned reader, then Completed at completion", function* () {
    function followInput(state: ReturnType<typeof initialState>, model: ReplModel, live: ReplLive) {
      const built = viewFor(state, model, live, WIDE);
      if (!built.ok) {
        throw built.error;
      }
      const view = withWorkspace(built.value, workspaceOf(model));
      const stack: ReplDescription<ReplAction>[] = [
        ...presentationFor(view, measuringContext(WIDE)).descriptions,
      ];
      for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
        const read = readDescription(current);
        if (read.key === "work:follow") {
          return fields(read.input);
        }
        stack.push(...read.children);
      }
      return undefined;
    }

    const activeLifecycle = observing([first, second, timer]);
    const runningModel: ReplModel = Object.freeze({
      selection: undefined,
      head: true,
      entries: Object.freeze([recorded]),
      settled: false,
      terminal: undefined,
      checkpoints: Object.freeze([]),
      transcript: Object.freeze([]),
      turns: Object.freeze([]),
      sessions: Object.freeze([]),
    });
    const base = initialState("exec-1");
    const runningState = Object.freeze({
      ...base,
      route: Object.freeze({ ...base.route, scopes: Object.freeze([recorded.key]) }),
    });
    const runningLive: ReplLive = Object.freeze({
      output: "",
      question: undefined,
      expansion: "playing",
      pausable: false,
      running: true,
      agent: NO_AGENT,
      lifecycle: activeLifecycle,
    });
    expect(followInput(runningState, runningModel, runningLive)).toBeUndefined();

    // A running call the document cannot place leaves no projected document,
    // and no anchor to scroll away from: the footer says Running, the header
    // offers nothing to resume.
    const unplaced = observing([{ name: "Sleep", position: at(source.length + 40) }]);
    expect(roundDocument(recorded, unplaced, undefined, undefined, roundSources())).toBeUndefined();
    expect(
      followInput(
        runningState,
        runningModel,
        Object.freeze({ ...runningLive, lifecycle: unplaced }),
      ),
    ).toBeUndefined();

    const pinnedDoc = roundDocument(
      recorded,
      activeLifecycle,
      "entry-1#2",
      undefined,
      roundSources(),
    );
    expect(
      followInput(
        Object.freeze({ ...runningState, pinnedDocument: pinnedDoc }),
        runningModel,
        runningLive,
      ),
    ).toMatchObject({
      label: "● running",
      name: "Follow running component",
      select: "live",
    });
    const finishedEntry = entryOf(source, {
      scope: recorded.scope,
      terminal: settled("ok", "Final receipt"),
      settled: true,
    });
    const finishedModel: ReplModel = Object.freeze({
      ...runningModel,
      entries: Object.freeze([finishedEntry]),
      settled: true,
      terminal: finishedEntry.terminal,
    });
    const finishedLive: ReplLive = Object.freeze({
      ...runningLive,
      running: false,
      lifecycle: NO_LIFECYCLE,
    });
    const pinnedState = Object.freeze({ ...runningState, pinnedDocument: pinnedDoc });
    expect(followInput(pinnedState, finishedModel, finishedLive)).toMatchObject({
      label: "Completed",
      select: "read-round",
      entry: finishedEntry.key,
      tab: "output",
    });
    const opened = reduceRepl(
      pinnedState,
      { kind: "read-round", entry: finishedEntry.key, tab: "output" },
      finishedModel,
      finishedLive,
    ).state;
    expect(opened.pinnedDocument).toBeUndefined();
    expect(opened.route.tab).toBe("output");
  });
});

/** Every logical line's text, recovered from the rows it was cut into. */
function recovered(prepared: ReplPreparedReading): Map<string, string> {
  const joined = new Map<string, string>();
  for (const row of prepared.rows) {
    joined.set(row.line, (joined.get(row.line) ?? "") + row.text);
  }
  return joined;
}

/**
 * Whether every badge of a reading ends where the reading ends.
 *
 * The accepted presentation aligns these at the pane's right inner edge, so
 * what has to agree across rows is where a badge *finishes*, not where it
 * starts: `\u25b6 ENTER` and `\u2713 SETTLED` are different widths and would start in
 * different columns if they were right-aligned correctly.
 */
function rightAligned(prepared: ReplPreparedReading): readonly boolean[] {
  const ends: boolean[] = [];
  for (const row of prepared.rows) {
    if (row.badge === undefined) {
      continue;
    }
    ends.push(runText(readingRuns(prepared, row)).endsWith(runText(row.badge)));
  }
  return ends;
}

/** Each bracketed line, with the role of every angle-bracket run on it. */
function bracketRoles(lines: readonly ReplReadingLine[]) {
  return lines.flatMap((line) => {
    const marks = line.runs.filter((run) => /^[</>]+$/.test(run.text)).map((run) => run.token);
    return marks.length === 0 ? [] : [[line.text.trim(), marks] as const];
  });
}

describe("recorded instruction outcomes in a settled reading", () => {
  const SOURCE = '<Each in={[1, 2]} let="n">\n<Json value={n} />\n</Each>\n\n<Json value={3} />\n';
  const INNER = SOURCE.indexOf("<Json");
  const LAST = SOURCE.lastIndexOf("<Json");

  function finished(instructions: ReplTerminal["instructions"], source = SOURCE): ReplEntry {
    return entryOf(source, {
      scope: scope({ source }),
      terminal: Object.freeze({ ...settled("err", ""), ...(instructions && { instructions }) }),
      settled: true,
    });
  }

  const recorded = [
    { offset: 0, outcome: "ok" as const },
    { offset: INNER, outcome: "err" as const },
  ];
  const expected = [
    ['<Each in={[1, 2]} let="n">', ["successful-outcome", "successful-outcome"]],
    ["<Json value={n} />", ["failed-outcome", "failed-outcome"]],
    ["</Each>", ["successful-outcome", "successful-outcome"]],
    ["<Json value={3} />", ["xmd-delimiter", "xmd-delimiter"]],
  ];

  it("colours each recorded instruction where the formatter moved it, and no other", function* () {
    const reading = entryReading({
      tab: "source",
      entry: finished(recorded),
      lifecycle: NO_LIFECYCLE,
      live: "",
      inspected: false,
    });
    // The formatter indents the nested call by two cells; its brackets follow.
    expect(reading.source.lines.map((line) => line.text)).toContain("  <Json value={n} />");
    expect(bracketRoles(reading.source.lines)).toEqual(expected);
    // The same at a retained history position, and in the untabbed reading.
    for (const request of [
      { tab: "source" as const, inspected: true },
      { tab: undefined, inspected: false },
    ]) {
      const other = entryReading({
        ...request,
        entry: finished(recorded),
        lifecycle: NO_LIFECYCLE,
        live: "",
      });
      expect(bracketRoles(other.source.lines)).toEqual(expected);
    }
  });

  it("keeps source colours where nothing is recorded", function* () {
    for (const instructions of [undefined, Object.freeze([])]) {
      const reading = entryReading({
        tab: "source",
        entry: finished(instructions),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      expect(bracketRoles(reading.source.lines).flatMap(([, marks]) => marks)).toEqual(
        Array(8).fill("xmd-delimiter"),
      );
    }
  });

  it("does not colour a generated element whose offset coincides with a recorded one", function* () {
    const source = '<Evaluate lang="ts">\nconst x = 1;\n</Evaluate>\n';
    const fragment = '<Elicit as="q" />\n';
    const generated = scope({
      key: "entry-1/generated-1",
      kind: "generated",
      name: "generated",
      marker: "g1",
      source: fragment,
      position: Object.freeze({
        path: "repl://entry-1",
        generatedSource: undefined,
        offset: 0,
        line: 1,
        column: 1,
      }),
    });
    const entry = entryOf(source, {
      scope: scope({
        source,
        generated: Object.freeze([
          Object.freeze({
            marker: "g1",
            source: fragment,
            decision: "admitted",
            construct: undefined,
          }),
        ]),
        scopes: Object.freeze([generated]),
      }),
      terminal: Object.freeze({
        ...settled("ok", ""),
        instructions: Object.freeze([{ offset: 0, outcome: "ok" as const }]),
      }),
      settled: true,
    });
    const reading = entryReading({ entry, lifecycle: NO_LIFECYCLE, live: "", inspected: false });
    expect(bracketRoles(reading.source.lines)).toEqual([
      ['<Evaluate lang="ts">', ["successful-outcome", "successful-outcome"]],
      ['<Elicit as="q" />', ["xmd-delimiter", "xmd-delimiter"]],
      ["</Evaluate>", ["successful-outcome", "successful-outcome"]],
    ]);
  });

  it("reads identical source with different outcomes as two readings", function* () {
    const store = createSourceInspectionStore();
    const style = styleOf("source");
    const first = store.settledSource(SOURCE, style, retainedStates(recorded, "ok"));
    expect(store.settledSource(SOURCE, style, retainedStates(recorded, "ok"))).toBe(first);
    const other = store.settledSource(
      SOURCE,
      style,
      retainedStates([{ offset: LAST, outcome: "ok" }], "ok"),
    );
    expect(other).not.toBe(first);
    expect(bracketRoles(other).map(([, marks]) => marks[0])).toEqual([
      "xmd-delimiter",
      "xmd-delimiter",
      "xmd-delimiter",
      "successful-outcome",
    ]);
    expect(
      bracketRoles(store.settledSource(SOURCE, style, retainedStates(recorded, "ok"))),
    ).toEqual(expected);
  });
});

describe("the reading one entry is shown as", () => {
  describe("S1 generated source replaces its producer where it was written", () => {
    // `<Evaluate>` is written at offset 0 and the fragment it admitted is
    // recorded against that offset in this owner.
    const SOURCE = '<Evaluate lang="ts">\nconst x = 1;\n</Evaluate>\n';
    const FRAGMENT = '# generated\n\n<Elicit as="q" />\n';

    function owning(decision: "admitted" | "refused", offset: number): ReplEntry {
      const child = scope({
        key: "entry-1/generated-1",
        kind: "generated",
        name: "generated",
        marker: "g1",
        source: FRAGMENT,
        position: Object.freeze({
          path: "repl://entry-1",
          generatedSource: undefined,
          offset,
          line: 1,
          column: 1,
        }),
      });
      return entryOf(SOURCE, {
        scope: scope({
          source: SOURCE,
          generated: Object.freeze([
            Object.freeze({
              marker: "g1",
              source: decision === "admitted" ? FRAGMENT : undefined,
              decision,
              construct: undefined,
            }),
          ]),
          scopes: Object.freeze([child]),
        }),
      });
    }

    it("shows the fragment inside the author's own enclosure bytes", function* () {
      const reading = entryReading({
        entry: owning("admitted", 0),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      const text = reading.source.lines.map((one) => one.text);
      // The enclosure the author wrote, exactly as they wrote it.
      expect(text).toContain('<Evaluate lang="ts">');
      expect(text).toContain("</Evaluate>");
      // What it produced, where its producer was.
      expect(text).toContain("# generated");
      expect(text).toContain('<Elicit as="q" />');
      // And not the producer itself.
      expect(text).not.toContain("const x = 1;");
      // Replaced, never appended: the fragment is between the two delimiters.
      const open = text.indexOf('<Evaluate lang="ts">');
      const close = text.indexOf("</Evaluate>");
      expect(open).toBeLessThan(text.indexOf("# generated"));
      expect(text.indexOf("# generated")).toBeLessThan(close);
    });

    it("keeps the fragment's own offsets, so its elements are its own", function* () {
      const reading = entryReading({
        entry: owning("admitted", 0),
        // The `<Elicit>` is at offset 14 of the *fragment*, which is nowhere
        // near offset 14 of the entry's own source.
        lifecycle: observing([
          {
            name: "Elicit",
            position: Object.freeze({
              path: undefined,
              generatedSource: "g1",
              offset: FRAGMENT.indexOf("<Elicit"),
              line: 3,
              column: 1,
            }),
            phase: "active",
          },
        ]),
        live: "",
        inspected: false,
      });
      const elicit = reading.source.lines.find((one) => one.text.includes("<Elicit"));
      expect(elicit).toBeDefined();
      expect(runText(elicit?.badge ?? [])).toBe(
        `${LIFECYCLE.active.glyph} ${LIFECYCLE.active.word}`,
      );
      // It is nested one deeper than the enclosure that produced it.
      expect(elicit?.depth).toBe(1);
    });

    it("keeps the producer when the admission refused", function* () {
      const reading = entryReading({
        entry: owning("refused", 0),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      const text = reading.source.lines.map((one) => one.text);
      expect(text).toContain("const x = 1;");
      expect(text).not.toContain("# generated");
    });

    it("keeps the producer when the recorded position is not this opening", function* () {
      const reading = entryReading({
        entry: owning("admitted", 99),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      expect(reading.source.lines.map((one) => one.text)).toContain("const x = 1;");
    });

    it("keeps the producer when two admissions claim the same opening", function* () {
      const base = owning("admitted", 0);
      const twice = entryOf(SOURCE, {
        scope: scope({
          source: SOURCE,
          generated: Object.freeze([
            ...base.scope.generated,
            Object.freeze({
              marker: "g2",
              source: "# other\n",
              decision: "admitted" as const,
              construct: undefined,
            }),
          ]),
          scopes: Object.freeze([
            ...base.scope.scopes,
            scope({
              key: "entry-1/generated-2",
              kind: "generated",
              marker: "g2",
              source: "# other\n",
              position: Object.freeze({
                path: "repl://entry-1",
                generatedSource: undefined,
                offset: 0,
                line: 1,
                column: 1,
              }),
            }),
          ]),
        }),
      });
      const reading = entryReading({
        entry: twice,
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      const text = reading.source.lines.map((one) => one.text);
      expect(text).toContain("const x = 1;");
      expect(text).not.toContain("# generated");
      expect(text).not.toContain("# other");
    });

    it("gives a self-closing Evaluate a connected child region underneath", function* () {
      const source = '<Evaluate lang="ts" src="./read.ts" />\n';
      const fragment = "read\n";
      const reading = entryReading({
        entry: entryOf(source, {
          scope: scope({
            source,
            generated: Object.freeze([
              Object.freeze({
                marker: "g1",
                source: fragment,
                decision: "admitted" as const,
                construct: undefined,
              }),
            ]),
            scopes: Object.freeze([
              scope({
                key: "entry-1/generated-1",
                kind: "generated",
                marker: "g1",
                source: fragment,
                position: Object.freeze({
                  path: "repl://entry-1",
                  generatedSource: undefined,
                  offset: 0,
                  line: 1,
                  column: 1,
                }),
              }),
            ]),
          }),
        }),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      const text = reading.source.lines.map((one) => one.text);
      // Its own row is kept, and the region is under it.
      expect(text[0]).toBe('<Evaluate lang="ts" src="./read.ts" />');
      expect(text).toContain("read");
      expect(reading.source.lines.find((one) => one.text === "read")?.depth).toBe(1);
    });
  });

  describe("S2 every logical line is recoverable from the rows it was cut into", () => {
    const PROFILES = [48, 72, 100];

    // A long field line, an unbroken token no boundary can break, wide and
    // combining text, and explicit blank lines.
    const SOURCE = [
      '<Elicit as="project">',
      '  <Form.Input name="budget" label="Budget" type="number" help="What it is held against" required />',
      "  Enter the project details, including the owner and the budget it is held against.",
      "</Elicit>",
      "",
      `x${"x".repeat(159)}`,
      "",
      "界é🙂 and é combining",
      "",
    ].join("\n");

    for (const room of PROFILES) {
      it(`recovers every line and its roles at ${room} columns`, () =>
        withRenderer(function* (renderer) {
          const reading = entryReading({
            entry: entryOf(SOURCE),
            lifecycle: NO_LIFECYCLE,
            live: "",
            inspected: false,
          });
          const prepared = yield* prepareReading(renderer, WIDE, reading.source.lines, room);
          expect(prepared.ok).toBe(true);
          if (!prepared.ok) {
            return;
          }
          const joined = recovered(prepared.value);
          for (const line of reading.source.lines) {
            // Nothing dropped, nothing trimmed, nothing shortened.
            expect(joined.get(line.key)).toBe(line.text);
          }
          // Every row's runs still concatenate to exactly its text, so no
          // character lost its role on the way through the cut.
          for (const row of prepared.value.rows) {
            expect(runText(row.runs)).toBe(row.text);
          }
          // The unbroken token did get broken — into rows, not into nothing.
          const unbroken = reading.source.lines.find((one) => one.text.startsWith("xxx"));
          expect(unbroken).toBeDefined();
          const pieces = prepared.value.rows.filter((one) => one.line === unbroken?.key);
          expect(pieces.length).toBeGreaterThan(1);
          // One owner, and no second badge on any continuation.
          expect(pieces.filter((one) => one.continuation).length).toBe(pieces.length - 1);
          expect(pieces.filter((one) => one.badge !== undefined).length).toBeLessThanOrEqual(1);
          // A blank logical line is one row.
          for (const line of reading.source.lines.filter((one) => one.text === "")) {
            expect(prepared.value.rows.filter((one) => one.line === line.key).length).toBe(1);
          }
        }));
    }

    it("sets a continuation in to the column its own line was written at", () =>
      withRenderer(function* (renderer) {
        // An indented line, long enough to wrap. Its continuations have to
        // start where it started: a continuation further left than the row it
        // continues reads as a new, shallower line, which is a claim about
        // structure the source does not make.
        const indented =
          "      " +
          "an indented line of prose, written long enough that it cannot be held on one row";
        const reading = entryReading({
          entry: entryOf(indented + "\n"),
          lifecycle: NO_LIFECYCLE,
          live: "",
          inspected: false,
        });
        const prepared = yield* prepareReading(renderer, WIDE, reading.source.lines, 56);
        expect(prepared.ok).toBe(true);
        if (!prepared.ok) {
          return;
        }
        const rows = prepared.value.rows;
        expect(rows.length).toBeGreaterThan(1);
        // The first row carries the source's own whitespace in its text; each
        // continuation carries the same amount as a display indent instead.
        expect(rows[0].indent).toBe(0);
        for (const row of rows.slice(1)) {
          expect(row.indent).toBe(6);
        }
        // Each composed row therefore begins its text at the same column.
        const columns = rows.map((one) => {
          const whole = runText(readingRuns(prepared.value, one));
          return whole.length - whole.trimStart().length;
        });
        expect(new Set(columns).size).toBe(1);
        // And the line is still recoverable exactly: the indent is display,
        // and no source byte moved.
        expect(recovered(prepared.value).get(reading.source.lines[0].key)).toBe(indented);
      }));

    it("never measures a row wider than the region it was cut for", () =>
      withRenderer(function* (renderer) {
        const reading = entryReading({
          entry: entryOf(SOURCE),
          lifecycle: NO_LIFECYCLE,
          live: "",
          inspected: false,
        });
        const prepared = yield* prepareReading(renderer, WIDE, reading.source.lines, 48);
        expect(prepared.ok).toBe(true);
        if (!prepared.ok) {
          return;
        }
        for (const row of prepared.value.rows) {
          expect(row.width).toBeLessThanOrEqual(prepared.value.reservation.content);
        }
      }));

    it("cuts wide and combining text at graphemes the engine agrees on", () =>
      withRenderer(function* (renderer) {
        // Four code units, five cells, and two of the three graphemes are not
        // one unit wide.
        const line: ReplReadingLine = Object.freeze({
          key: "one",
          text: "界é🙂",
          runs: Object.freeze([Object.freeze({ text: "界é🙂", token: "source" as const })]),
          rail: "rail-pending" as const,
          depth: 0,
          badge: undefined,
          style: Object.freeze({ role: "source" as const, selected: false, inspected: false }),
        });
        const reservation = yield* reserveFor(renderer, WIDE, 80);
        expect(reservation.ok).toBe(true);
        if (!reservation.ok) {
          return;
        }
        // A region with room for three cells holds `界` and `é` and not the
        // emoji — which a code-unit count would get wrong in both directions.
        const room =
          reservation.value.rail + reservation.value.separator * 2 + reservation.value.status + 3;
        const prepared = yield* prepareReading(renderer, WIDE, [line], room);
        expect(prepared.ok).toBe(true);
        if (!prepared.ok) {
          return;
        }
        expect(prepared.value.rows.map((one) => one.text)).toEqual(["界é", "🙂"]);
      }));

    /**
     * The tail of a wrapped line, which the engine measures as fitting whole.
     *
     * Four leading spaces, so the hanging indent its continuations are set in
     * to is four as well, and a tail that has a space in it — which is what
     * makes a whitespace backoff applicable where it must not apply.
     */
    const FITTING_TAIL = "    I started the Architect review and will say what it asks for.";
    /** The room that line is fitted to, and what it is cut into there. */
    const TAIL_ROOM = 55;
    const TAIL_ROWS: readonly { readonly text: string; readonly indent: number }[] = [
      { text: "    I started the Architect review and will say what ", indent: 0 },
      { text: "it asks for.", indent: 4 },
    ];

    /** One logical line of plain text, as `fitPlain` is handed them. */
    const plain = (text: string) => ({ key: "one", text });

    it("D10: a remainder the engine measures as fitting stays on one row", () =>
      withRenderer(function* (renderer) {
        // The tail fits the room it is left with, so it is one row. Backing off
        // to its last space would cut a row the engine had already accepted,
        // and the reader would find `for.` alone on a row of its own.
        const fitted = yield* fitPlain(renderer, WIDE, [plain(FITTING_TAIL)], TAIL_ROOM);
        expect(fitted.ok).toBe(true);
        if (!fitted.ok) {
          return;
        }
        expect(fitted.value.map((one) => ({ text: one.text, indent: one.indent }))).toEqual(
          TAIL_ROWS,
        );
        // Still exactly what was written: the cuts put nothing in and take
        // nothing out, and each row's runs spell the row.
        expect(fitted.value.map((one) => one.text).join("")).toBe(FITTING_TAIL);
        for (const row of fitted.value) {
          expect(runText(row.runs)).toBe(row.text);
          expect(row.text.length + row.indent).toBeLessThanOrEqual(TAIL_ROOM);
        }

        // And a remainder exactly as wide as the room it has: the bound is
        // inclusive, so it is one row rather than two.
        const exact = yield* fitPlain(renderer, WIDE, [plain("1234567 abc defg")], 8);
        expect(exact.ok).toBe(true);
        if (!exact.ok) {
          return;
        }
        expect(exact.value.map((one) => ({ text: one.text, indent: one.indent }))).toEqual([
          { text: "1234567 ", indent: 0 },
          { text: "abc defg", indent: 0 },
        ]);
        expect(exact.value.map((one) => one.text).join("")).toBe("1234567 abc defg");
      }));

    it("D10: a reserved reading keeps a fitting remainder whole", () =>
      withRenderer(function* (renderer) {
        const line: ReplReadingLine = Object.freeze({
          key: "one",
          text: FITTING_TAIL,
          runs: Object.freeze([Object.freeze({ text: FITTING_TAIL, token: "source" as const })]),
          rail: "rail-pending" as const,
          depth: 0,
          badge: undefined,
          style: Object.freeze({ role: "source" as const, selected: false, inspected: false }),
        });
        const reservation = yield* reserveFor(renderer, WIDE, 80);
        expect(reservation.ok).toBe(true);
        if (!reservation.ok) {
          return;
        }
        // The same content room the plain case has, once the rail, its two
        // separators and the status column this reading reserves are taken.
        const room =
          reservation.value.rail +
          reservation.value.separator * 2 +
          reservation.value.status +
          TAIL_ROOM;
        const prepared = yield* prepareReading(renderer, WIDE, [line], room);
        expect(prepared.ok).toBe(true);
        if (!prepared.ok) {
          return;
        }
        expect(prepared.value.reservation.content).toBe(TAIL_ROOM);
        expect(prepared.value.rows.map((one) => ({ text: one.text, indent: one.indent }))).toEqual(
          TAIL_ROWS,
        );
        expect(prepared.value.rows.map((one) => one.text).join("")).toBe(FITTING_TAIL);
        for (const row of prepared.value.rows) {
          expect(runText(row.runs)).toBe(row.text);
          // Measured, not counted: every row fits the content it was reserved.
          expect(row.width + row.indent).toBeLessThanOrEqual(prepared.value.reservation.content);
        }
      }));

    it("refuses rather than clipping when not one grapheme fits", () =>
      withRenderer(function* (renderer) {
        const line: ReplReadingLine = Object.freeze({
          key: "one",
          text: "界界界",
          runs: Object.freeze([Object.freeze({ text: "界界界", token: "source" as const })]),
          rail: "rail-pending" as const,
          depth: 0,
          badge: undefined,
          style: Object.freeze({ role: "source" as const, selected: false, inspected: false }),
        });
        const reservation = yield* reserveFor(renderer, WIDE, 80);
        expect(reservation.ok).toBe(true);
        if (!reservation.ok) {
          return;
        }
        // One column of content, and the narrowest grapheme is two cells wide.
        const room =
          reservation.value.rail + reservation.value.separator * 2 + reservation.value.status + 1;
        const prepared = yield* prepareReading(renderer, WIDE, [line], room);
        expect(prepared.ok).toBe(false);
        if (prepared.ok) {
          return;
        }
        expect(prepared.error.name).toBe("ReplFitRefusal");
      }));
  });

  describe("S3 the output half says what actually happened", () => {
    it("reads text still arriving under the heading it keeps once settled", function* () {
      const reading = entryReading({
        entry: entryOf("hello\n"),
        lifecycle: NO_LIFECYCLE,
        live: "partial outp",
        inspected: false,
      });
      expect(reading.output.caption).toBe("Output");
      expect(reading.output.lines.map((one) => one.text)).toEqual(["partial outp"]);
      // A live Round that has rendered nothing yet still has an open Output.
      const quiet = entryReading({
        entry: entryOf("hello\n"),
        lifecycle: NO_LIFECYCLE,
        live: "",
        liveInstructions: true,
        inspected: false,
      });
      expect(quiet.output.caption).toBe("Output");
      expect(quiet.output.lines.map((one) => one.text).join("")).toBe("");
    });

    it("replaces it with the retained result, once, unlabelled", function* () {
      const reading = entryReading({
        entry: entryOf("hello\n", { terminal: settled("ok", "hello"), settled: true }),
        lifecycle: NO_LIFECYCLE,
        // Live text from the run that just finished must not be shown beside
        // the result that replaced it.
        live: "partial outp",
        inspected: false,
      });
      expect(reading.output.caption).toBe("Output");
      expect(reading.output.lines.map((one) => one.text)).toEqual(["hello"]);
    });

    it("says the outcome when nothing was rendered", function* () {
      const reading = entryReading({
        entry: entryOf("<Evaluate />", { terminal: settled("ok", ""), settled: true }),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      expect(reading.output.caption).toBe("No rendered output.");
      expect(reading.output.lines.map((one) => one.text)).toEqual(["closed ok"]);
      expect(reading.output.lines[0].style.role).toBe("successful-outcome");
    });

    it("reads the outcome from the record, not from the prose", function* () {
      // Output containing the word `failed` from a root that closed `ok`.
      const reading = entryReading({
        entry: entryOf("doc", {
          terminal: settled("ok", "the retry failed and the fallback succeeded"),
          settled: true,
        }),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      expect(reading.output.caption).toBe("Output");
      expect(reading.output.lines[0].style.role).toBe("output");
    });

    it("says a prefix recorded no entry output rather than borrowing later text", function* () {
      const reading = entryReading({
        entry: entryOf("doc"),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: true,
      });
      expect(reading.output.caption).toBe("No entry output recorded at this checkpoint.");
      expect(reading.output.lines).toEqual([]);
    });

    it("shows a bound value that emitted nothing as no output", function* () {
      const reading = entryReading({
        entry: entryOf('<Evaluate as="total">1 + 1</Evaluate>', {
          terminal: settled("ok", ""),
          settled: true,
        }),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      expect(reading.output.caption).toBe("No rendered output.");
      // No synthesized receipt, and no rendered value invented for it.
      expect(reading.output.lines.map((one) => one.text)).toEqual(["closed ok"]);
    });

    it("puts output before source", function* () {
      const reading = entryReading({
        entry: entryOf('<Elicit as="q" />\n', { terminal: settled("ok", "done"), settled: true }),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      // One reading, two captioned sections, and the result is the first.
      expect(Object.keys(reading)).toEqual(["output", "commands", "failure", "source"]);
      expect(reading.output.caption).toBe("Output");
      expect(reading.source.caption).toBe("Source");
    });

    it("ends what a failed entry produced with its reason", function* () {
      const read = (output: string, tab?: "source" | "output") =>
        readingLines(
          entryReading({
            entry: entryOf("<Weigh />", {
              terminal: Object.freeze({
                ...settled("err", output),
                message: "The parcel is lost.",
              }),
              settled: true,
            }),
            lifecycle: NO_LIFECYCLE,
            live: "",
            commandOutput: [{ channel: "stdout", text: "Scanned bay 6" }],
            inspected: false,
            tab,
          }),
        );
      const texts = (lines: ReturnType<typeof read>) => lines.map((one) => one.text);

      expect(texts(read("Two parcels weighed.", "output"))).toEqual([
        "Two parcels weighed.",
        "Command stdout",
        "Scanned bay 6",
        "failed: The parcel is lost.",
      ]);
      expect(read("Two parcels weighed.", "output").at(-1)?.style.role).toBe("failed-outcome");
      expect(texts(read("", "output"))).toEqual([
        "No rendered output.",
        "closed err",
        "Command stdout",
        "Scanned bay 6",
        "failed: The parcel is lost.",
      ]);
      // Untabbed, the reason still ends the output half rather than the source.
      expect(texts(read("Two parcels weighed.")).slice(-3)).toEqual([
        "failed: The parcel is lost.",
        "Source",
        "<Weigh />",
      ]);
      expect(texts(read("Two parcels weighed.", "source"))).toEqual(["<Weigh />"]);
    });

    it("reads nothing for a prefix that admitted no entry", function* () {
      expect(NO_READING.output.caption).toBe("No entry output recorded at this checkpoint.");
      expect(NO_READING.source.lines).toEqual([]);
    });
  });

  describe("S4 phases are observed, never inferred from syntax", () => {
    const SOURCE = '<Elicit as="project">\n  Details.\n</Elicit>\n';

    it("gives static source the rail that means nothing was observed", function* () {
      const reading = entryReading({
        entry: entryOf(SOURCE),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: true,
      });
      for (const line of reading.source.lines) {
        expect(line.rail).toBe("rail-pending");
        expect(line.badge).toBeUndefined();
      }
      expect(REPL_PALETTE.railPending).toBe(RAIL.pend);
    });

    it("gives an observed element its own phase, in the archive's literals", function* () {
      const cases = [
        { phase: "enter" as const, rail: RAIL.active, badge: LIFECYCLE.enter },
        { phase: "active" as const, rail: RAIL.active, badge: LIFECYCLE.active },
        { phase: "settled" as const, rail: RAIL.settled, badge: LIFECYCLE.settled },
        { phase: "failed" as const, rail: RAIL.settled, badge: LIFECYCLE.fail },
      ];
      for (const one of cases) {
        const reading = entryReading({
          entry: entryOf(SOURCE),
          lifecycle: observing([{ position: at(0), phase: one.phase }]),
          live: "",
          inspected: false,
        });
        const badged = reading.source.lines.filter((line) => line.badge !== undefined);
        expect(badged.length).toBe(1);
        expect(runText(badged[0].badge ?? [])).toBe(`${one.badge.glyph} ${one.badge.word}`);
        // The rail is the archive's value for that phase, read through the
        // product's own role rather than compared to the product's palette.
        const rail = reading.source.lines[0].rail;
        expect(runStyleOf(rail, reading.source.lines[0].style, false).colour).toBe(one.rail);
        // And the badge is the archive's colour.
        const ink = runStyleOf((badged[0].badge ?? [])[0].token, badged[0].style, false);
        expect(ink.colour).toBe(one.badge.colour);
      }
    });

    it("says WAITING on the element that is waiting, with the waiting rail", function* () {
      const reading = entryReading({
        entry: entryOf(SOURCE),
        lifecycle: observing([
          { position: at(0), phase: "active", waiting: Object.freeze(["question" as const]) },
        ]),
        live: "",
        inspected: false,
      });
      const badged = reading.source.lines.filter((line) => line.badge !== undefined);
      expect(runText(badged[0].badge ?? [])).toBe(`${LIFECYCLE.hold.glyph} ${LIFECYCLE.hold.word}`);
      expect(runStyleOf(reading.source.lines[0].rail, badged[0].style, false).colour).toBe(
        RAIL.hold,
      );
    });

    it("keeps EXIT's rail during a cleanup wait, and says both readings", function* () {
      const reading = entryReading({
        entry: entryOf(SOURCE),
        lifecycle: observing([
          { position: at(0), phase: "exit", waiting: Object.freeze(["expansion" as const]) },
        ]),
        live: "",
        inspected: false,
      });
      expect(
        runStyleOf(reading.source.lines[0].rail, reading.source.lines[0].style, false).colour,
      ).toBe(RAIL.exit);
      const badged = reading.source.lines.filter((line) => line.badge !== undefined);
      // On the closing delimiter, which is where the exit is happening.
      expect(badged.length).toBe(1);
      expect(badged[0].text).toBe("</Elicit>");
      expect(runText(badged[0].badge ?? [])).toBe(
        `${LIFECYCLE.exit.glyph} ${LIFECYCLE.exit.word} · ` +
          `${LIFECYCLE.hold.glyph} ${LIFECYCLE.hold.word}`,
      );
      // Two readings, two accents, neither of them the separator's.
      const inks = (badged[0].badge ?? []).map(
        (run) => runStyleOf(run.token, badged[0].style, false).colour,
      );
      expect(inks).toContain(LIFECYCLE.exit.colour);
      expect(inks).toContain(LIFECYCLE.hold.colour);
      expect(new Set(inks).size).toBe(3);
    });

    it("keeps this terminal's word for a reading that stopped", function* () {
      const reading = entryReading({
        entry: entryOf(SOURCE),
        lifecycle: observing([{ position: at(0), phase: "cancelled" }]),
        live: "",
        inspected: false,
      });
      const badged = reading.source.lines.filter((line) => line.badge !== undefined);
      expect(runText(badged[0].badge ?? [])).toBe("cancelled");
    });

    it("reuses the same cuts and the same status column when only a phase changed", () =>
      withRenderer(function* (renderer) {
        const long =
          '<Elicit as="project"><Form.Input name="owner" label="Owner" required />\n' +
          "  Enter the project details, including its owner and the budget it is held against.\n" +
          "</Elicit>\n";
        const of = (phase: "enter" | "settled") =>
          entryReading({
            entry: entryOf(long),
            lifecycle: observing([{ position: at(0), phase }]),
            live: "",
            inspected: false,
          });
        const first = yield* prepareReading(renderer, WIDE, of("enter").source.lines, 56);
        const second = yield* prepareReading(renderer, WIDE, of("settled").source.lines, 56);
        expect(first.ok && second.ok).toBe(true);
        if (!first.ok || !second.ok) {
          return;
        }
        // The same source, cut the same way.
        expect(second.value.rows.map((one) => one.text)).toEqual(
          first.value.rows.map((one) => one.text),
        );
        // The same reservation, so the column does not move.
        expect(second.value.reservation.status).toBe(first.value.reservation.status);
        expect(rightAligned(first.value)).toEqual([true]);
        expect(rightAligned(second.value)).toEqual([true]);
      }));

    it("reserves for every reading a badge can hold, measured not counted", () =>
      withRenderer(function* (renderer) {
        const reservation = yield* reserveFor(renderer, WIDE, 80);
        expect(reservation.ok).toBe(true);
        if (!reservation.ok) {
          return;
        }
        // Every phase, the cleanup wait that says two things, and the word this
        // terminal keeps for a cancellation.
        for (const one of READING_STATUSES) {
          expect(reservation.value.statusWidths.get(one)).toBeDefined();
          expect(reservation.value.statusWidths.get(one) ?? 0).toBeLessThanOrEqual(
            reservation.value.status,
          );
        }
        expect(READING_STATUSES).toContain("cancelled");
        expect(READING_STATUSES).toContain(
          `${LIFECYCLE.exit.glyph} ${LIFECYCLE.exit.word} · ` +
            `${LIFECYCLE.hold.glyph} ${LIFECYCLE.hold.word}`,
        );
        // The widest is the cleanup wait, which is the point of reserving for
        // it: the column cannot grow when an element starts releasing.
        expect(reservation.value.status).toBe(
          reservation.value.statusWidths.get(
            `${LIFECYCLE.exit.glyph} ${LIFECYCLE.exit.word} · ` +
              `${LIFECYCLE.hold.glyph} ${LIFECYCLE.hold.word}`,
          ),
        );
      }));

    it("attributes nothing to an entry whose observations belong to another", function* () {
      const reading = entryReading({
        entry: entryOf(SOURCE),
        lifecycle: Object.freeze({
          entry: "entry-2",
          occurrences: observing([{ position: at(0), phase: "active" }]).occurrences,
        }),
        live: "",
        inspected: false,
      });
      for (const line of reading.source.lines) {
        expect(line.badge).toBeUndefined();
        expect(line.rail).toBe("rail-pending");
      }
    });

    it("gives each call of one element its own reading, in its own source group", function* () {
      // Two calls of one authored element — what a `<Loop>` produces. Showing
      // only the last would say the first never happened, and one badge for both
      // would say two calls were one.
      const source = '<Step as="each" />\n';
      const reading = entryReading({
        entry: entryOf(source),
        lifecycle: observing([
          { key: "entry-1#1", name: "Step", position: at(0), phase: "settled" },
          { key: "entry-1#2", name: "Step", position: at(0), phase: "active" },
        ]),
        live: "",
        inspected: false,
      });
      const rows = reading.source.lines.filter((one) => one.text.includes("<Step"));
      expect(rows.length).toBe(2);
      // Each reads as the call it is, in the order they were observed.
      expect(rows.map((one) => runText(one.badge ?? []))).toEqual([
        `${LIFECYCLE.settled.glyph} ${LIFECYCLE.settled.word}`,
        `${LIFECYCLE.active.glyph} ${LIFECYCLE.active.word}`,
      ]);
      // And each is its own group: two rows, two keys, two rails.
      expect(new Set(rows.map((one) => one.key)).size).toBe(2);
      expect(rows.map((one) => one.rail)).toEqual(["rail-settled", "rail-active"]);
    });

    it("reads an element nothing was observed of exactly once", function* () {
      const source = '<Step as="each" />\n';
      const reading = entryReading({
        entry: entryOf(source),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      expect(reading.source.lines.filter((one) => one.text.includes("<Step")).length).toBe(1);
    });

    it("draws a rail on every row, in the colour of the region it is in", () =>
      withRenderer(function* (renderer) {
        // The gap K1 found. Every other case here reads `line.rail`, which is
        // the model's answer; none of them asked whether a rail reaches the
        // row. Removing it from the composed runs broke nothing, so a reading
        // could have lost its rails entirely and every test would have passed.
        const source = '<Elicit as="q">\n  Ask.\n</Elicit>\n';
        const reading = entryReading({
          entry: entryOf(source),
          lifecycle: observing([{ position: at(0), phase: "active" }]),
          live: "",
          inspected: false,
        });
        const prepared = yield* prepareReading(renderer, WIDE, reading.source.lines, 72);
        expect(prepared.ok).toBe(true);
        if (!prepared.ok) {
          return;
        }
        expect(prepared.value.rows.length).toBeGreaterThan(0);
        for (const row of prepared.value.rows) {
          const runs = readingRuns(prepared.value, row);
          // It is the first thing in the row, it is the rail glyph, and it is
          // drawn under the rail role that says which region the row is in.
          expect([row.key, runs[0].text]).toEqual([row.key, "\u2502"]);
          expect([row.key, runs[0].token]).toEqual([row.key, row.rail]);
          expect([row.key, runText(runs).startsWith("\u2502")]).toEqual([row.key, true]);
        }
        // And the observed region's rail really is the observed one, so this is
        // not satisfied by painting every row the same.
        const observed = prepared.value.rows.filter((one) => one.rail === "rail-active");
        expect(observed.length).toBeGreaterThan(0);
      }));

    it("aligns every badge at the same measured column", () =>
      withRenderer(function* (renderer) {
        const source = '<Elicit as="a" />\n<Elicit as="b" />\n';
        const reading = entryReading({
          entry: entryOf(source),
          lifecycle: observing([
            { position: at(0), phase: "active" },
            { position: at(source.indexOf('<Elicit as="b"')), phase: "settled" },
          ]),
          live: "",
          inspected: false,
        });
        const prepared = yield* prepareReading(renderer, WIDE, reading.source.lines, 72);
        expect(prepared.ok).toBe(true);
        if (!prepared.ok) {
          return;
        }
        const ends = rightAligned(prepared.value);
        expect(ends.length).toBe(2);
        expect(ends).toEqual([true, true]);
        // And both composed rows are exactly as wide as each other, which is
        // what "the same right inner edge" means once the badges differ in
        // width.
        const composed = prepared.value.rows
          .filter((one) => one.badge !== undefined)
          .map((one) => runText(readingRuns(prepared.value, one)).length);
        expect(new Set(composed).size).toBe(1);
      }));
  });
});

/**
 * A reading of this many lines, long enough that measuring it is the
 * expensive thing a frame does.
 */
function longSource(lines: number): string {
  return Array.from({ length: lines }, (_, at) =>
    at % 4 === 3
      ? ""
      : `<Json value={{ ordinal: ${at}, note: "line ${at} of a long entry" }} as="n${at}" />`,
  ).join("\n");
}

/** The lines a reading of this source is drawn from, at one lifecycle. */
function linesOf(source: string, lifecycle = NO_LIFECYCLE, inspected = false) {
  return entryReading({ entry: entryOf(source), lifecycle, live: "", inspected }).source.lines;
}

function withCounting<T>(body: (renderer: ReplCountingRenderer) => Operation<T>): Operation<T> {
  return scoped(function* () {
    return yield* body(yield* useCountingRenderer(WIDE));
  });
}

describe("S5 a reading is measured once for the inputs it was measured for", () => {
  it("measures nothing again when only the draft beside it moved", () =>
    withCounting(function* (renderer) {
      const store = createFitStore();
      const lines = linesOf(longSource(222));
      const first = yield* prepareReading(renderer, WIDE, lines, 100, store);
      expect(first.ok).toBe(true);
      // The reading was measured: this is the work a keystroke used to repeat.
      expect(renderer.measures()).toBeGreaterThan(0);

      // Three more frames, as three keystrokes into the draft would ask for.
      // The reading is rebuilt from the model every frame, so these are fresh
      // line objects carrying the same text — a store keyed on identity would
      // miss every time and prove nothing.
      renderer.reset();
      for (let press = 0; press < 3; press += 1) {
        const again = yield* prepareReading(renderer, WIDE, linesOf(longSource(222)), 100, store);
        expect(again.ok).toBe(true);
        if (!again.ok || !first.ok) {
          return;
        }
        expect(again.value.rows.map((one) => one.text)).toEqual(
          first.value.rows.map((one) => one.text),
        );
        expect(again.value.rows.map((one) => one.width)).toEqual(
          first.value.rows.map((one) => one.width),
        );
      }
      expect(renderer.measures()).toBe(0);
    }));

  /**
   * One logical line, built here so a single input can move on its own.
   *
   * A reading built from source carries its depth from the nesting its text
   * has, so changing depth alone means stating the line rather than deriving
   * it. The text wraps at the rooms below, which is what makes a change of
   * depth or room visible in the cuts.
   */
  function line(key: string, text: string, depth: number): ReplReadingLine {
    return Object.freeze({
      key,
      text,
      runs: tokenRuns([{ text, token: "source" }]),
      rail: "rail-pending" as const,
      depth,
      badge: undefined,
      style: Object.freeze({ role: "source" as const, selected: false, inspected: false }),
    });
  }

  const WRAPPING = [
    line(
      "l1",
      '<Json value={{ note: "a sentence long enough to be cut more than once" }} as="a" />',
      0,
    ),
    line(
      "l2",
      "  a second line, indented, also long enough that the room decides where it ends",
      0,
    ),
  ];

  const deeper = (lines: readonly ReplReadingLine[]) =>
    lines.map((one) => line(one.key, one.text, one.depth + 3));

  /** The cuts, widths and recovered text one prepared reading produced. */
  function shapeOf(prepared: ReplPreparedReading) {
    return {
      rows: prepared.rows.map((one) => ({ key: one.key, text: one.text, width: one.width })),
      recovered: [...recovered(prepared).entries()],
    };
  }

  /**
   * The same inputs fitted with no store at all, which is the answer the
   * cached path has to agree with.
   */
  function* fresh(
    renderer: ReplCountingRenderer,
    size: ReplTerminalSize,
    lines: readonly ReplReadingLine[],
    room: number,
  ): Operation<ReplPreparedReading> {
    const measured = yield* prepareReading(renderer, size, lines, room);
    if (!measured.ok) {
      throw measured.error;
    }
    return measured.value;
  }

  it("measures again when only the depth changed, and cuts for the new depth", () =>
    withCounting(function* (renderer) {
      const store = createFitStore();
      // Warmed on the exact inputs this pair is about, immediately before.
      const warm = yield* prepareReading(renderer, WIDE, WRAPPING, 60, store);
      if (!warm.ok) {
        throw warm.error;
      }
      renderer.reset();

      // Only the depth moves: same text, same room, same size.
      const nested = deeper(WRAPPING);
      const cached = yield* prepareReading(renderer, WIDE, nested, 60, store);
      expect(renderer.measures()).toBeGreaterThan(0);
      if (!cached.ok) {
        throw cached.error;
      }
      // It is the fit this depth deserves, not the one the store was holding.
      expect(shapeOf(cached.value)).toEqual(shapeOf(yield* fresh(renderer, WIDE, nested, 60)));
      // And a deeper reading really is cut differently, or the comparison
      // above would hold for a store that ignored depth entirely.
      expect(shapeOf(cached.value)).not.toEqual(shapeOf(warm.value));
    }));

  it("measures again when only the room changed, and cuts for the new room", () =>
    withCounting(function* (renderer) {
      const store = createFitStore();
      const warm = yield* prepareReading(renderer, WIDE, WRAPPING, 60, store);
      if (!warm.ok) {
        throw warm.error;
      }
      renderer.reset();

      const cached = yield* prepareReading(renderer, WIDE, WRAPPING, 40, store);
      expect(renderer.measures()).toBeGreaterThan(0);
      if (!cached.ok) {
        throw cached.error;
      }
      expect(shapeOf(cached.value)).toEqual(shapeOf(yield* fresh(renderer, WIDE, WRAPPING, 40)));
      expect(shapeOf(cached.value)).not.toEqual(shapeOf(warm.value));
    }));

  it("measures again when only the terminal size changed", () =>
    withCounting(function* (renderer) {
      const store = createFitStore();
      const warm = yield* prepareReading(renderer, WIDE, WRAPPING, 60, store);
      if (!warm.ok) {
        throw warm.error;
      }
      renderer.reset();

      // Only the size moves: same lines, same room.
      const cached = yield* prepareReading(renderer, NARROW_SIZE, WRAPPING, 60, store);
      expect(renderer.measures()).toBeGreaterThan(0);
      if (!cached.ok) {
        throw cached.error;
      }
      expect(shapeOf(cached.value)).toEqual(
        shapeOf(yield* fresh(renderer, NARROW_SIZE, WRAPPING, 60)),
      );
    }));

  it("measures again when only one line's text changed", () =>
    withCounting(function* (renderer) {
      const store = createFitStore();
      const warm = yield* prepareReading(renderer, WIDE, WRAPPING, 60, store);
      if (!warm.ok) {
        throw warm.error;
      }
      renderer.reset();

      const edited = [line("l1", `${WRAPPING[0].text} and one more clause`, 0), WRAPPING[1]];
      const cached = yield* prepareReading(renderer, WIDE, edited, 60, store);
      expect(renderer.measures()).toBeGreaterThan(0);
      if (!cached.ok) {
        throw cached.error;
      }
      expect(shapeOf(cached.value)).toEqual(shapeOf(yield* fresh(renderer, WIDE, edited, 60)));
      expect(shapeOf(cached.value)).not.toEqual(shapeOf(warm.value));
    }));

  it("draws a phase that arrived without measuring the source again", () =>
    withCounting(function* (renderer) {
      const store = createFitStore();
      const source = longSource(40);
      const settled = yield* prepareReading(renderer, WIDE, linesOf(source), 100, store);
      expect(settled.ok).toBe(true);

      // The same text, observed differently: one element is now waiting. The
      // badge, the rail and the role are live, and none of them is a cut.
      renderer.reset();
      const observed = linesOf(
        source,
        observing([
          { phase: "active", position: at(0), waiting: Object.freeze(["question" as const]) },
        ]),
      );
      const held = yield* prepareReading(renderer, WIDE, observed, 100, store);
      expect(renderer.measures()).toBe(0);
      if (!held.ok || !settled.ok) {
        throw held.ok ? new Error("the settled reading refused") : held.error;
      }
      // Same cuts.
      expect(held.value.rows.map((one) => one.text)).toEqual(
        settled.value.rows.map((one) => one.text),
      );
      // And the new reading is on the row, immediately.
      expect(held.value.rows.some((one) => one.badge !== undefined)).toBe(true);
      expect(settled.value.rows.every((one) => one.badge === undefined)).toBe(true);
    }));
});

/**
 * S6 a reading longer than one measuring render (A1).
 *
 * The engine takes a bounded number of elements per render, and a finished
 * reading is as long as the entry that produced it: a viewport limits what is
 * drawn, never what exists. Measuring every candidate in one render therefore
 * failed on a long enough entry, and failed misleadingly — the engine reported
 * unbalanced structure for a perfectly balanced list, which is not a capacity
 * refusal and so came back as a real error before any frame could be drawn.
 *
 * Both arms go through the real fitter and a real engine. The short one is the
 * control that always worked; the long one is past the old ceiling, which sat
 * between 4,000 and 4,096 rows.
 */
describe("S6 a reading longer than one measuring render is still measured whole", () => {
  for (const count of [900, 5000]) {
    it(`recovers all ${count} lines, their exact text and their written order`, () =>
      withRenderer(function* (renderer) {
        const lines = linesOf(longSource(count));
        const prepared = yield* prepareReading(renderer, WIDE, lines, 100);
        if (!prepared.ok) {
          throw prepared.error;
        }

        // Every logical line is there, and no row belongs to a line that was
        // not asked for.
        const whole = recovered(prepared.value);
        expect(whole.size).toBe(lines.length);

        // Exact text, line by line, blank ones included: nothing dropped,
        // trimmed, shortened or invented to make the engine accept the list.
        for (const line of lines) {
          expect([line.key, whole.get(line.key)]).toEqual([line.key, line.text]);
        }

        // And in the order they were written. The rows arrive as one run per
        // line, so the lines in row order are the reading's own sequence —
        // which is the claim a batched measurement could break by returning
        // its answers out of order.
        const order: string[] = [];
        for (const row of prepared.value.rows) {
          if (order[order.length - 1] !== row.line) {
            order.push(row.line);
          }
        }
        expect(order).toEqual(lines.map((one) => one.key));

        // Every row still carries exactly its own text through its runs, so a
        // width answered from the wrong batch would show up here.
        for (const row of prepared.value.rows) {
          expect(runText(row.runs)).toBe(row.text);
        }
      }));
  }
});

/**
 * S7 a reading with more words than one measuring render.
 *
 * The engine's element budget is not its only one. It keeps every
 * space-separated part of every text a render measures in a cache it refuses
 * from, and that cache holds 16,384 of them however few elements carry them —
 * measured on a freshly built engine, 1,366 texts of twelve parts and one text
 * of 16,384 both refuse. A refusal a bigger engine cannot fix is the one the
 * renderer's recovery cannot absorb, so it reached the screen as the error that
 * ends it.
 *
 * Both arms are the shape the reported crash had. An entry whose recorded
 * output holds one line of 20,000 parts is the real one — a journal of this
 * product holds lines of 19,999 — and it refused inside the first measurement
 * of that single line, which no batch size bounds. A reading of 1,400 ordinary
 * lines is the other half: each line measures on its own, and the pass that
 * measures every finished row at once asked for more parts than the cache holds
 * even though it asked for fewer elements than the element budget.
 */
/** One line of `count` space-separated parts, which is what the engine counts. */
function parts(count: number): string {
  return Array.from({ length: count }, (_, at) => `${at % 10}`).join(" ");
}

describe("S7 a reading with more words than one measuring render is still measured whole", () => {
  /** One recorded output line, as the reading an entry is shown as. */
  function outputLinesOf(output: string): readonly ReplReadingLine[] {
    return entryReading({
      entry: entryOf('<Json value={{ a: 1 }} as="a" />', {
        terminal: settled("ok", output),
        settled: true,
      }),
      lifecycle: NO_LIFECYCLE,
      live: "",
      inspected: false,
    }).output.lines;
  }

  it("recovers one line of 20,000 parts, exactly and in order", () =>
    withRenderer(function* (renderer) {
      const line = parts(20000);
      const lines = outputLinesOf(line);
      const prepared = yield* prepareReading(renderer, WIDE, lines, 100);
      if (!prepared.ok) {
        throw prepared.error;
      }

      // One line of somebody's output, whole: it was wrapped into many rows and
      // nothing was shortened to make the engine accept it.
      const whole = recovered(prepared.value);
      expect(whole.size).toBe(lines.length);
      for (const one of lines) {
        expect([one.key, whole.get(one.key)]).toEqual([one.key, one.text]);
      }
      const rows = prepared.value.rows.filter((one) => one.line === lines[lines.length - 1].key);
      expect(rows.length).toBeGreaterThan(1);

      // And every row still fits the region it was cut for, which is the claim a
      // width answered for a bounded prefix could break.
      const { reservation } = prepared.value;
      for (const row of prepared.value.rows) {
        expect(row.width).toBeLessThanOrEqual(reservation.content - row.indent);
        expect(runText(row.runs)).toBe(row.text);
      }
    }));

  it("recovers 1,400 ordinary lines whose parts outgrow one render", () =>
    withRenderer(function* (renderer) {
      // Distinct lines, because the engine caches one entry per exact text: a
      // thousand copies of one line cost it the parts of a single line and
      // would prove nothing about what a batch of them asks for.
      const lines = outputLinesOf(
        Array.from({ length: 1400 }, (_, at) => `line ${at} ${parts(20)}`).join("\n"),
      );
      const prepared = yield* prepareReading(renderer, WIDE, lines, 100);
      if (!prepared.ok) {
        throw prepared.error;
      }

      const whole = recovered(prepared.value);
      expect(whole.size).toBe(lines.length);
      for (const one of lines) {
        expect([one.key, whole.get(one.key)]).toEqual([one.key, one.text]);
      }
    }));
});

/**
 * Tier S8 — lines fitted together are cut exactly as each is cut alone.
 *
 * A reading's lines and a plain list's unheld lines share their measuring
 * renders: each search step for every line travels in one batch. The oracle is
 * the same public call given one line at a time, which always searches alone —
 * so every row, width and refusal below is compared with the real engine's
 * sequential answer rather than with numbers written down here.
 */
describe("S8 lines fitted together are cut as each is cut alone", () => {
  function fixed(key: string, text: string, depth: number): ReplReadingLine {
    return Object.freeze({
      key,
      text,
      runs: tokenRuns([{ text, token: "source" }]),
      rail: "rail-pending" as const,
      depth,
      badge: undefined,
      style: Object.freeze({ role: "source" as const, selected: false, inspected: false }),
    });
  }

  /** Everything a row says, so two rows can only be equal by being the same row. */
  function rowsOf(prepared: ReplPreparedReading) {
    return prepared.rows.map((one) => ({
      key: one.key,
      text: one.text,
      runs: one.runs,
      line: one.line,
      continuation: one.continuation,
      indent: one.indent,
      depth: one.depth,
      width: one.width,
    }));
  }

  /** Each line prepared on its own, which searches it alone. */
  function* alone(
    renderer: ReplRenderer,
    size: ReplTerminalSize,
    lines: readonly ReplReadingLine[],
    room: number,
  ): Operation<Result<ReturnType<typeof rowsOf>>> {
    const rows: ReturnType<typeof rowsOf> = [];
    for (const one of lines) {
      const prepared = yield* prepareReading(renderer, size, [one], room);
      if (!prepared.ok) {
        return prepared;
      }
      rows.push(...rowsOf(prepared.value));
    }
    return Ok(rows);
  }

  /** The texts that make a cut hard: every case the measurement contract names. */
  function corpus(exact: number): readonly string[] {
    return [
      "",
      "short",
      "x".repeat(exact),
      "y".repeat(exact + 1),
      "mixed widths: ascii, 界界界 wide, é combining, and a closing clause that wraps",
      "\tTabbed\tline  with   runs   of    spaces that    continue past one row",
      "      indented text whose continuations hang at the column it was written at",
      "é".repeat(90),
      "👩‍💻🇺🇦✨".repeat(40),
      "u".repeat(3000),
      "界".repeat(150),
      Array.from({ length: 240 }, (_, at) => `w${at}`).join(" "),
      '  File "m.py", line 12, in call(*args, **kwargs)',
      "repeated line that wraps once the room is narrow enough to need it",
      "repeated line that wraps once the room is narrow enough to need it",
      "   ",
      "end",
    ];
  }

  it("cuts mixed depths, widths and graphemes as each line alone at several rooms", () =>
    withRenderer(function* (renderer) {
      const reserved = yield* reserveFor(renderer, WIDE, 100);
      if (!reserved.ok) {
        throw reserved.error;
      }
      const overhead = 100 - reserved.value.content;
      // Rooms from the measured reservation: the content widths named are what
      // the text gets, the deepest line losing six of them to its indent.
      for (const content of [80, 33, 12, 8]) {
        const lines = corpus(content).map((text, at) => fixed(`c${at}`, text, at % 4));
        const room = overhead + content;
        const together = yield* prepareReading(renderer, WIDE, lines, room);
        const oracle = yield* alone(renderer, WIDE, lines, room);
        if (!together.ok || !oracle.ok) {
          throw new Error(`content ${content} refused`);
        }
        expect(rowsOf(together.value)).toEqual(oracle.value);
        const whole = recovered(together.value);
        for (const one of lines) {
          expect([content, one.key, whole.get(one.key)]).toEqual([content, one.key, one.text]);
        }
      }
    }));

  it("cuts a plain list's unheld lines as each alone, and keeps what the store holds", () =>
    withRenderer(function* (renderer) {
      // Down to five cells, which every grapheme here fits: a joined emoji
      // sequence measures as wide as its parts.
      for (const room of [80, 33, 12, 5]) {
        const lines = corpus(room).map((text, at) => ({ key: `p${at}`, text }));
        const store = createPlainFitStore();
        // Half of them held already, so the batch is only what the store lacks.
        const warm = yield* fitPlain(
          renderer,
          WIDE,
          lines.filter((_, at) => at % 2 === 0),
          room,
          store,
        );
        expect(warm.ok).toBe(true);
        const together = yield* fitPlain(renderer, WIDE, lines, room, store);
        const oracle: ReplFittedLine[] = [];
        for (const one of lines) {
          const single = yield* fitPlain(renderer, WIDE, [one], room);
          if (!single.ok) {
            throw single.error;
          }
          oracle.push(...single.value);
        }
        if (!together.ok) {
          throw together.error;
        }
        expect([room, together.value]).toEqual([room, oracle]);
      }
    }));

  it("reports the refusal the first refusing line reaches, wherever the batch found one", () =>
    withRenderer(function* (renderer) {
      const reserved = yield* reserveFor(renderer, WIDE, 100);
      if (!reserved.ok) {
        throw reserved.error;
      }
      // Three cells of content; a depth-1 line keeps one, which holds no wide
      // grapheme. The first line refuses on its third row, the second at once:
      // a search over both reaches the second line's refusal first.
      const room = 100 - reserved.value.content + 3;
      const lines = [fixed("first", "ab界", 1), fixed("second", "🙂x", 1)];
      const together = yield* prepareReading(renderer, WIDE, lines, room);
      const first = yield* prepareReading(renderer, WIDE, [lines[0]], room);
      expect(together.ok).toBe(false);
      expect(first.ok).toBe(false);
      if (together.ok || first.ok) {
        return;
      }
      expect(together.error.message).toBe(first.error.message);
      expect(together.error.message).toContain("界");

      // A plain list keeps what it had already cut before the refusing line,
      // exactly as cutting the lines in order does.
      const store = createPlainFitStore();
      const plain = yield* fitPlain(
        renderer,
        WIDE,
        [
          { key: "fits", text: "ok" },
          { key: "first", text: "ab界" },
          { key: "second", text: "🙂x" },
        ],
        1,
        store,
      );
      const firstPlain = yield* fitPlain(renderer, WIDE, [{ key: "first", text: "ab界" }], 1);
      expect(plain.ok).toBe(false);
      expect(firstPlain.ok).toBe(false);
      if (plain.ok || firstPlain.ok) {
        return;
      }
      expect(plain.error.message).toBe(firstPlain.error.message);
      expect(store.held("ok", 1, WIDE)).not.toBe(undefined);
      expect(store.held("ab界", 1, WIDE)).toBe(undefined);
    }));

  it("cuts one line at a time where a room reaches the measuring columns", () =>
    scoped(function* () {
      // A text wider than the engine's columns is answered from the layout it
      // shares: alone a breakable one reports the columns, beside a wider
      // unbreakable one its own width. So these rooms must not share renders.
      // The engine is opened at these columns, as the REPL's own is.
      const size: ReplTerminalSize = { columns: 60, rows: 20 };
      const renderer = yield* useReplRenderer(size);
      const texts = [
        Array.from({ length: 30 }, (_, at) => `word${at}`).join(" "),
        "z".repeat(150),
        "a breakable line of ordinary prose that is a good deal wider than sixty cells in all",
        "short",
      ];
      for (const room of [60, 61, 100]) {
        const lines = texts.map((text, at) => ({ key: `n${at}`, text }));
        const together = yield* fitPlain(renderer, size, lines, room);
        const oracle: ReplFittedLine[] = [];
        for (const one of lines) {
          const single = yield* fitPlain(renderer, size, [one], room);
          expect(single.ok).toBe(true);
          if (single.ok) {
            oracle.push(...single.value);
          }
        }
        expect(together.ok).toBe(true);
        if (together.ok) {
          expect([room, together.value]).toEqual([room, oracle]);
        }
      }
      const reserved = yield* reserveFor(renderer, size, 100);
      if (!reserved.ok) {
        throw reserved.error;
      }
      // A reading's final pass measures every finished row in one batch, as it
      // always has, so at these rooms a row's reported width depends on its
      // neighbours. The cut is what the search decides, and what this pins.
      const cutsOf = (rows: ReturnType<typeof rowsOf>) => rows.map(({ width: _, ...cut }) => cut);
      const overhead = 100 - reserved.value.content;
      for (const room of [overhead + 60, overhead + 80]) {
        const lines = texts.map((text, at) => fixed(`r${at}`, text, 0));
        const together = yield* prepareReading(renderer, size, lines, room);
        const oracle = yield* alone(renderer, size, lines, room);
        expect([room, together.ok, oracle.ok]).toEqual([room, true, true]);
        if (together.ok && oracle.ok) {
          expect([room, cutsOf(rowsOf(together.value))]).toEqual([room, cutsOf(oracle.value)]);
        }
      }
    }));

  it("fits a cold 1,000-line wrapping entry in a bounded number of renders", () =>
    withCounting(function* (renderer) {
      const text = Array.from(
        { length: 1000 },
        (_, at) => `  File "m.py", line ${at}, in call(*args, **kwargs)`,
      ).join("\n");
      const reading = entryReading({
        entry: entryOf(text, { terminal: settled("ok", text), settled: true }),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });
      const lines = [...reading.output.lines, ...reading.source.lines];
      expect(lines.length).toBeGreaterThanOrEqual(2000);
      renderer.reset();
      // The reading pane's room at 160x36, where every one of these lines wraps.
      const prepared = yield* prepareReading(renderer, WIDE, lines, 49);
      if (!prepared.ok) {
        throw prepared.error;
      }
      expect(prepared.value.rows.length).toBeGreaterThanOrEqual(lines.length * 2);
      // Searched alone, each line costs a render per search step: thousands.
      // Together the count follows the search depth and the batch limits.
      expect(renderer.measures()).toBeLessThan(150);
      const oracle = yield* alone(renderer, WIDE, lines, 49);
      if (!oracle.ok) {
        throw oracle.error;
      }
      expect(rowsOf(prepared.value)).toEqual(oracle.value);
    }));

  it("keeps the batched search within what a small terminal's engine holds", () =>
    scoped(function* () {
      // An engine opened at 80x24 holds fewer measured parts than one at
      // 160x36, so a search step carrying every line of a long reading can
      // overrun it, be refused, and leave the reading to be cut line by line.
      const size: ReplTerminalSize = { columns: 80, rows: 24 };
      const renderer = yield* useCountingRenderer(size);
      const lines = Array.from({ length: 1000 }, (_, at) =>
        fixed(`t${at}`, `  File "m.py", line ${at}, in call(*args, **kwargs)`, 0),
      );
      renderer.reset();
      const prepared = yield* prepareReading(renderer, size, lines, 49);
      if (!prepared.ok) {
        throw prepared.error;
      }
      expect(prepared.value.rows.length).toBeGreaterThanOrEqual(lines.length * 2);
      // Cut line by line this reading takes about twelve thousand renders.
      expect(renderer.measures()).toBeLessThan(150);
      const oracle = yield* alone(renderer, size, lines, 49);
      if (!oracle.ok) {
        throw oracle.error;
      }
      expect(rowsOf(prepared.value)).toEqual(oracle.value);
    }));
});

/**
 * S9 — one-row message lines fitted together are cut as each is cut alone.
 *
 * The Transcript cuts every message to one row of its pane in one batched
 * search, keeping a prompt's status whole behind the cut. The oracle is
 * `fitCells`, which cuts one name and its kept tail at grapheme boundaries in
 * searches of its own, so every cut below is the real engine's answer for that
 * line alone, and every row is measured again to fit the room it was cut for.
 */
describe("S9 message lines fitted together are cut as each is cut alone", () => {
  const lines = [
    { text: "", keep: "" },
    { text: "short", keep: "" },
    {
      text: "Count the northbound parcels and compare every carton label with the printed manifest",
      keep: "",
    },
    { text: "\u754c".repeat(40), keep: "" },
    { text: "a\u754c".repeat(30), keep: " \u00b7 running" },
    { text: "e\u0301".repeat(80), keep: "" },
    {
      text: "\u{1F469}\u200D\u{1F4BB}\u{1F1FA}\u{1F1E6}\u2728".repeat(20),
      keep: " \u00b7 completed",
    },
    { text: "x", keep: " \u00b7 waiting for permission" },
  ];

  it("cuts wide, combining and joined glyphs, with and without a kept status, as fitCells does", () =>
    withRenderer(function* (renderer) {
      for (const room of [0, 1, 2, 3, 9, 18, 24, 66]) {
        const together = yield* fitCellsTogether(renderer, WIDE, lines, room);
        if (!together.ok) {
          throw together.error;
        }
        for (const [index, one] of lines.entries()) {
          const single = yield* fitCells(renderer, WIDE, one.text, one.keep, room);
          if (!single.ok) {
            throw single.error;
          }
          const fitted = together.value[index];
          expect([room, one.text, fitted.text]).toEqual([room, one.text, single.value.text]);
          // What a copy takes is the line's own text on the row: a prefix of
          // the line that ends on a grapheme boundary, never the mark or tail.
          expect(one.text.startsWith(fitted.visible)).toBe(true);
          expect(fitted.visible.includes("\u2026")).toBe(false);
          const cells = yield* measureCellWidths(renderer, WIDE, [fitted.text]);
          if (!cells.ok) {
            throw cells.error;
          }
          expect(cells.value[0]).toBeLessThanOrEqual(Math.max(0, room));
        }
      }
    }));

  it("measures nothing when every line is already fitted", () =>
    scoped(function* () {
      const renderer = yield* useCountingRenderer(WIDE);
      renderer.reset();
      const fitted = yield* fitCellsTogether(renderer, WIDE, [], 20);
      if (!fitted.ok) {
        throw fitted.error;
      }
      expect([fitted.value, renderer.measures()]).toEqual([[], 0]);
    }));

  it("fits a long feed on a small terminal within one search render's budget", () =>
    scoped(function* () {
      // The engine's part budget scales with the terminal it was opened at, and
      // at 40x12 it is about 4,095. Six hundred distinct messages, each longer
      // than the row, ask for more than that in their first question.
      const small: ReplTerminalSize = { columns: 40, rows: 12 };
      const renderer = yield* useReplRenderer(small);
      const feed = Array.from({ length: 600 }, (_, index) => ({
        text: `message ${index} ${parts(40)}`,
        keep: "",
      }));
      const fitted = yield* fitCellsTogether(renderer, small, feed, 20);
      if (!fitted.ok) {
        throw fitted.error;
      }
      expect(fitted.value.length).toBe(feed.length);
      for (const [index, one] of fitted.value.entries()) {
        expect(one.text).toBe(`${one.visible}\u2026`);
        expect(feed[index].text.startsWith(one.visible)).toBe(true);
      }
    }));
});

/**
 * #1342 — written Markdown as display lines.
 *
 * Input and output only: the mounted journey in `repl-sidekick-journey.test.ts`
 * reads both production surfaces off real terminal cells. These rows hold the
 * limits a streamed or arbitrary body reaches and that journey cannot stage
 * through a live provider: a fence nobody closed, delimiters nobody closed, raw
 * HTML, a carriage return and plain text that must draw exactly as it did.
 */
function markdownShown(source: string): string[] {
  return markdownLines(source, "output").map((line) => line.text);
}

function markdownRoles(source: string): string[][] {
  return markdownLines(source, "output").map((line) =>
    line.runs.map((run) => `${run.token}:${run.text}`),
  );
}

describe("1342 written Markdown as display lines", () => {
  it("draws plain text exactly as its written lines, in the body's own role", function* () {
    const plain = "\n\nfirst line\n   indented second\n\n\nafter two blank lines\n";
    expect(markdownShown(plain)).toEqual(plain.split("\n"));
    expect(
      markdownLines(plain, "waiting").every((line) =>
        line.runs.every((run) => run.token === "waiting"),
      ),
    ).toBe(true);
    expect(markdownShown("")).toEqual([""]);
  });

  it("keeps the written spaces of a whitespace-only line, which still fits as one row", () =>
    withRenderer(function* (renderer) {
      expect(
        markdownLines("foo\n   \nbar", "output").map((line) => ({
          text: line.text,
          runs: line.runs.map((run) => run.token),
        })),
      ).toEqual([
        { text: "foo", runs: ["output"] },
        { text: "   ", runs: ["output"] },
        { text: "bar", runs: ["output"] },
      ]);
      expect(markdownShown("foo\n\n   \n\nbar\n  ")).toEqual(["foo", "", "   ", "", "bar", "  "]);
      const lines = entryReading({
        entry: entryOf('<Json value={{ a: 1 }} as="a" />', {
          terminal: settled("ok", "foo\n   \nbar"),
          settled: true,
        }),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      }).output.lines;
      const prepared = yield* prepareReading(renderer, WIDE, lines, 100);
      if (!prepared.ok) {
        throw prepared.error;
      }
      expect(prepared.value.rows.map((one) => one.text)).toEqual(["foo", "   ", "bar"]);
    }));

  it("keeps an unclosed fence's payload literal through the available end", function* () {
    expect(markdownRoles("Before\n```ts\n  open payload\n\n# still code *here*")).toEqual([
      ["output:Before"],
      ["punctuation:```ts"],
      ["markdown-code:  open payload"],
      [],
      ["markdown-code:# still code *here*"],
    ]);
    // A shorter run of the opener's character cannot close it, so it is payload.
    expect(markdownRoles("````text\n   tail\n```")).toEqual([
      ["punctuation:````text"],
      ["markdown-code:   tail"],
      ["markdown-code:```"],
    ]);
    expect(markdownRoles("~~~\nx\n```")).toEqual([
      ["punctuation:~~~"],
      ["markdown-code:x"],
      ["markdown-code:```"],
    ]);
    expect(markdownRoles("````text\nx\n````` ")).toEqual([
      ["punctuation:````text"],
      ["markdown-code:x"],
      ["punctuation:````` "],
    ]);
  });

  it("reads unclosed delimiters, raw HTML and component-like text as written", function* () {
    expect(markdownShown("**half bold and `half code")).toEqual(["**half bold and `half code"]);
    expect(markdownShown('<Output>{said}</Output>\n<span title="x">raw</span>')).toEqual([
      "<Output>{said}</Output>",
      '<span title="x">raw</span>',
    ]);
  });

  it("shows a link's label and never its target", function* () {
    const lines = markdownLines("See [the label](https://example.test/secret) now", "output");
    expect(lines.map((line) => line.text)).toEqual(["See the label now"]);
    expect(lines[0].runs.find((run) => run.token === "markdown-link")?.text).toBe("the label");
    expect(JSON.stringify(lines)).not.toContain("example.test");
  });

  it("shows only validated web destinations in the fallback", function* () {
    const url = "https://example.test/path?q=one&next=two#end";
    const source = [
      `See [the **label**](<${url}> "title") now`,
      `[${url}](${url}) [\`${url}\`](${url}) <${url}> ${url}`,
      "[escaped](https://example.test/\\(path\\))",
      "[ref][KEY] [key][] [key] [missing][x]",
      "[unsafe](javascript:alert(1)) [local](/path) [mail](mailto:a@example.test)",
      "[bad](https:///no-host) [bad-port](https://example.test:99x)",
      "[control](https://example.test/\x1b\x07) [entity](https://example.test/&#27;)",
      "",
      "[key]: https://example.test/ref",
      "[KEY]: https://example.test/second",
    ].join("\n");
    const store = createMarkdownStore();
    expect(store.lines(source, "output", true).map((line) => line.text)).toEqual([
      `See the label (${url}) now`,
      `${url} ${url} ${url} ${url}`,
      "escaped (https://example.test/(path))",
      "ref (https://example.test/ref) key (https://example.test/ref) key (https://example.test/ref) [missing][x]",
      "unsafe local mail",
      "bad bad-port",
      "control entity",
      "",
      "[key]: https://example.test/ref",
      "[KEY]: https://example.test/second",
    ]);
    expect(store.lines(source, "output")[0].text).toBe("See the label  now");
  });

  it("keeps a task's marker, checkbox and first text on one line", function* () {
    // Tight, loose and ordered items, each written once as itself.
    expect(markdownRoles("- [ ] todo\n- [x] done")).toEqual([
      ["punctuation:• [ ] ", "output:todo"],
      ["punctuation:• [x] ", "output:done"],
    ]);
    expect(markdownRoles("- [ ] todo\n\n- [x] done")).toEqual([
      ["punctuation:• [ ] ", "output:todo"],
      [],
      ["punctuation:• [x] ", "output:done"],
    ]);
    expect(markdownRoles("1. [ ] **first** step\n2. [x] second\n   more")).toEqual([
      ["punctuation:1. [ ] ", "markdown-strong:first", "output: step"],
      ["punctuation:2. [x] ", "output:second"],
      ["punctuation:   ", "output:more"],
    ]);
  });

  it("draws a reference as a link only where the body defines its label", function* () {
    const lines = markdownLines(
      "[known][r], [R][], [r] and [missing][x]\n\n[r]: https://example.test/defined",
      "output",
    );
    expect(lines.map((line) => line.text)).toEqual([
      "known, R, r and [missing][x]",
      "",
      "[r]: https://example.test/defined",
    ]);
    expect(
      lines[0].runs.filter((run) => run.token === "markdown-link").map((run) => run.text),
    ).toEqual(["known", "R", "r"]);
    // A bare address the GFM grammar recognizes is a link too, drawn as written.
    expect(markdownRoles("see https://bare.test/x now")).toEqual([
      ["output:see ", "markdown-link:https://bare.test/x", "output: now"],
    ]);
  });

  it("prepares a long emphasis run as written beside ordinary formatting", function* () {
    const marks = "*".repeat(16_000);
    const literal = `${marks}x${marks}`;
    const output = `**before** ${literal} and _after_`;
    const reading = entryReading({
      entry: entryOf(output, { terminal: settled("ok", output), settled: true }),
      lifecycle: NO_LIFECYCLE,
      live: "",
      inspected: false,
    });

    expect(reading.output.lines.map((line) => line.text)).toEqual([`before ${literal} and after`]);
    expect(reading.output.lines[0].runs.map((run) => run.token)).toEqual([
      "markdown-strong",
      "output",
      "markdown-em",
    ]);
  });

  it("prepares a dense inline section without losing nearby Markdown", function* () {
    const escaped = "\\" + "*".repeat(257);
    const denseSections = [
      `${"*a ".repeat(8_500)}x${" a*".repeat(8_500)}`,
      `${`${escaped}a `.repeat(64)}x${` a${escaped}`.repeat(64)}`,
    ];
    for (const literal of denseSections) {
      const output = `**before**\n\n${literal}\n\n[after](https://example.test/retained)`;
      const reading = entryReading({
        entry: entryOf(output, { terminal: settled("ok", output), settled: true }),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
      });

      expect(reading.output.lines.map((line) => line.text)).toEqual([
        "before",
        "",
        literal.replaceAll("\\*", "*"),
        "",
        "after (https://example.test/retained)",
      ]);
      expect(reading.output.lines[0].runs[0].token).toBe("markdown-strong");
      expect(reading.output.lines[4].runs[0].token).toBe("markdown-link");
    }
  });

  it("makes controls inert before the lexer reads them", function* () {
    const source = "a\rb \x1b]8;;https://x.test\x07link\x1b]8;;\x07 **c\x9b**";
    const lines = markdownShown(source);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(
      inertCommandText("a\rb \x1b]8;;https://x.test\x07link\x1b]8;;\x07 c\x9b"),
    );
    expect(lines[0]).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
  });

  const outputRoles = (output: string) =>
    entryReading({
      entry: entryOf(output, { terminal: settled("ok", output), settled: true }),
      lifecycle: NO_LIFECYCLE,
      live: "",
      inspected: false,
    }).output.lines.map((line) => line.runs.map((run) => `${run.token}:${run.text}`));

  it("draws the terminal styles Output holds, and ends each at its reset", function* () {
    const log = [
      "\x1b[1m\x1b[31mFAILED\x1b[0m | 1 failed \x1b[38;5;245m(3s)\x1b[0m",
      "  \x1b[32mok\x1b[39m plain \x1b[1mbold\x1b[22m plain",
      "\x1b[31mred",
      "still\x1b[m **\x1b[90mgray\x1b[0m**",
      "\x1b[4;36;48;5;1mother\x1b[38;2;1;31;1m styles\x1b[0m",
    ].join("\n");
    const drawn = [
      ["failed-strong:FAILED", "output: | 1 failed ", "metadata:(3s)"],
      [
        "output:  ",
        "successful-outcome:ok",
        "output: plain ",
        "markdown-strong:bold",
        "output: plain",
      ],
      ["failed-outcome:red"],
      ["failed-outcome:still", "output: ", "metadata-strong:gray"],
      ["output:other styles"],
    ];
    expect(outputRoles(log)).toEqual(drawn);
    expect(outputRoles(log.replaceAll("\x1b", "\\x1b"))).toEqual(drawn);
  });

  it("keeps a spelled-out style in code, and styles the bytes there", function* () {
    const example = "\\x1b[31mFAILED\\x1b[0m";
    expect(outputRoles(`\`${example}\` ${example} \\${example}`)[0]).toEqual([
      `markdown-code:${example}`,
      "output: ",
      "failed-outcome:FAILED",
      "output: \\x1b[31mFAILED",
    ]);
    expect(outputRoles("```\n" + example + "\n\x1b[31mFAILED\x1b[0m 1\n```")).toEqual([
      ["punctuation:```"],
      [`markdown-code:${example}`],
      ["failed-outcome:FAILED", "markdown-code: 1"],
      ["punctuation:```"],
    ]);
  });

  it("keeps every other control inert beside a style", function* () {
    expect(outputRoles("\x1b[31ma\x1b[2Jb\x1b]0;t\x07\x1b[0m\x1b[?25l\x9b31mc")).toEqual([
      ["failed-outcome:a\\x1b[2Jb\\x1b]0;t\\x07", "output:\\x1b[?25l\\x9b31mc"],
    ]);
  });

  it("leaves terminal styles as text where the reader asks for none, as a person's message does", function* () {
    expect(markdownShown("\x1b[31mFAILED\x1b[0m")).toEqual(["\\x1b[31mFAILED\\x1b[0m"]);
  });

  it("styles a test report's indented diff whether its escapes are bytes or spelled out", function* () {
    const report = [
      "\x1b[31mERRORS\x1b[0m",
      "",
      "    \x1b[31m[Diff]\x1b[0m Actual / \x1b[32mExpected\x1b[0m",
      "    \x1b[31m-   3\x1b[0m",
      "    \x1b[32m+   4\x1b[0m",
    ].join("\n");
    const drawn = [
      ["failed-outcome:ERRORS"],
      [],
      [
        "markdown-code:    ",
        "failed-outcome:[Diff]",
        "markdown-code: Actual / ",
        "successful-outcome:Expected",
      ],
      ["markdown-code:    ", "failed-outcome:-   3"],
      ["markdown-code:    ", "successful-outcome:+   4"],
    ];
    expect(outputRoles(report)).toEqual(drawn);
    expect(outputRoles(report.replaceAll("\x1b", "\\x1b"))).toEqual(drawn);
    // A fence is an example somebody wrote, and keeps its spelling.
    const fenced = "```\n    \\x1b[31m-   3\\x1b[0m\n```";
    expect(outputRoles(fenced)[1]).toEqual(["markdown-code:    \\x1b[31m-   3\\x1b[0m"]);
  });

  it("reads the bytes and the spelling as one run of styles", function* () {
    expect(outputRoles("\x1b[31mred\\x1b[0m plain \\x1b[32mgreen\x1b[39m plain")).toEqual([
      ["failed-outcome:red", "output: plain ", "successful-outcome:green", "output: plain"],
    ]);
  });

  it("styles a running Round's prose and what its settled calls returned", function* () {
    const lines = documentLines([
      { key: "prose", text: "Ran: \x1b[31mFAILED\x1b[0m | `\\x1b[32m` kept", indent: "" },
    ]);
    expect(lines.map((line) => line.runs.map((run) => `${run.token}:${run.text}`))).toEqual([
      [
        "output:Ran: ",
        "failed-outcome:FAILED",
        "output: | ",
        "markdown-code:\\x1b[32m",
        "output: kept",
      ],
    ]);
  });

  it("reads a command's styles beside its tabs, once for as long as its text is held", function* () {
    const chunk = Object.freeze({
      channel: "stdout" as const,
      text: "\x1b[31ma\tb\x1b[0m\tc\r\n\x1b[1mbold\x1b[22m",
    });
    const sourceInspections = createSourceInspectionStore();
    const read = () =>
      entryReading({
        entry: entryOf("x", {}),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
        commandOutput: [chunk],
        sourceInspections,
      }).commands?.[0]?.lines ?? [];
    const first = read();
    expect(first.map((line) => line.runs.map((run) => `${run.token}:${run.text}`))).toEqual([
      ["failed-outcome:a\\x09b", "output:\\x09c\\x0d"],
      ["markdown-strong:bold"],
    ]);
    sourceInspections.settle();
    expect(read()).toBe(first);
  });

  it("draws no link end that healing wrote for a terminal escape", function* () {
    const end = "](streamdown:incomplete-link)";
    const shown = (written: string) => {
      const recorded = healSegment(written);
      expect(recorded).toContain(end);
      return outputRoles(recorded);
    };
    const report =
      "Quoted run: \\x1b[31mFAILED\\x1b[0m | 1 failed \\x1b[90m(3s)\\x1b[0m, example `\\x1b[31m` stays";
    const drawn = [
      [
        "output:Quoted run: ",
        "failed-outcome:FAILED",
        "output: | 1 failed ",
        "metadata:(3s)",
        "output:, example ",
        "markdown-code:\\x1b[31m",
        "output: stays",
      ],
    ];
    expect(shown(report)).toEqual(drawn);
    expect(shown(`${report}\n`)).toEqual(drawn);
    expect(shown("\x1b[31mFAILED\x1b[0m now")).toEqual([["failed-outcome:FAILED", "output: now"]]);
    expect(shown("Log\n\n    \\x1b[31m- 3\\x1b[0m\n")).toEqual([
      ["output:Log"],
      [],
      ["markdown-code:    ", "failed-outcome:- 3"],
    ]);
    // An escape that stays as text keeps its bracket.
    expect(shown("clear \\x1b[2J now")).toEqual([["output:clear \\x1b[2J now"]]);
    expect(shown("clear \x1b[2J now")).toEqual([["output:clear \\x1b[2J now"]]);
    expect(shown("write \\\\x1b[31mred")).toEqual([["output:write \\x1b[31mred"]]);
  });

  it("keeps links and link ends that no terminal escape caused", function* () {
    const red = "\\x1b[31mred\\x1b[0m";
    // Healing finishes a real link, whether its bracket or an escape's came last.
    expect(outputRoles(healSegment(`${red} see [docs`))).toEqual([
      ["failed-outcome:red", "output: see ", "markdown-link:docs"],
    ]);
    expect(outputRoles(healSegment("see [docs \\x1b[2J"))).toEqual([
      ["output:see ", "markdown-link:docs \\x1b[2J"],
    ]);
    expect(outputRoles(healSegment(`${red} [docs](https://x.test/a) end`))).toEqual([
      ["failed-outcome:red", "output: ", "markdown-link:docs", "output: (https://x.test/a) end"],
    ]);
    const example = "`](streamdown:incomplete-link)`";
    expect(outputRoles(`${red} ${example}`)).toEqual([
      ["failed-outcome:red", "output: ", "markdown-code:](streamdown:incomplete-link)"],
    ]);
    expect(outputRoles(`${red}\n\n\`\`\`\n](streamdown:incomplete-link)\n\`\`\``)[3]).toEqual([
      "markdown-code:](streamdown:incomplete-link)",
    ]);
    // Nothing here is an escape's, so the text is somebody's.
    expect(outputRoles("a](streamdown:incomplete-link)")).toEqual([
      ["output:a](streamdown:incomplete-link)"],
    ]);
  });

  it("keeps a code span's line break as a line break", function* () {
    expect(markdownRoles("`one\ntwo`")).toEqual([["markdown-code:one"], ["markdown-code:two"]]);
  });
});

/**
 * #1535 — a table reads as its cells, laid out in the room it is drawn in.
 *
 * Its written rows stay what a reading without room draws, each one carrying
 * the same table; {@link fitTable} answers for that table at a measured width.
 */
describe("1535 a written table as cells and as a measured layout", () => {
  it("shows inline and reference link destinations in table cells when requested", function* () {
    const source = [
      "| Inline | Reference |",
      "| --- | --- |",
      "| [docs](https://example.com/docs) | [guide][ref] |",
      "",
      "[ref]: https://example.com/guide",
    ].join("\n");
    const cells = (showDestinations: boolean) =>
      markdownLines(source, "output", showDestinations)[0]?.table?.table.rows[0]?.map(
        (cell) => cell.text,
      );
    expect(cells(false)).toEqual(["docs", "guide"]);
    expect(cells(true)).toEqual([
      "docs (https://example.com/docs)",
      "guide (https://example.com/guide)",
    ]);
  });

  const TABLE = [
    "> | Name | Count | Note |",
    "> | :--- | ---: | :---: |",
    "> | **bold** `a \\| b` | 7 |",
    "> | x | 12 | wide note | extra |",
  ].join("\n");

  it("reads every cell as formatted text and keeps each written row as written", function* () {
    const lines = markdownLines(TABLE, "output");
    expect(lines.map((line) => line.text)).toEqual(
      TABLE.split("\n").map((line) => `│ ${line.slice(2)}`),
    );
    const marks = lines.map((line) => line.table);
    expect(marks.every((one) => one !== undefined && one.prefix === 2)).toBe(true);
    const table = marks[0]?.table;
    expect(marks.every((one) => one?.table === table)).toBe(true);
    if (table === undefined) {
      throw new Error("the table was not read");
    }
    expect(table.align).toEqual(["left", "right", "center", "left"]);
    expect(table.header.map((cell) => cell.text)).toEqual(["Name", "Count", "Note", ""]);
    expect(table.header[0].runs).toEqual([{ text: "Name", token: "markdown-strong" }]);
    // An escaped pipe is the cell's text, code span included, and a short row
    // is filled while a long one keeps its extra cell.
    expect(table.rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ["bold a | b", "7", "", ""],
      ["x", "12", "wide note", "extra"],
    ]);
    expect(table.rows[0][0].runs.map((run) => `${run.token}:${run.text}`)).toEqual([
      "markdown-strong:bold",
      "output: ",
      "markdown-code:a | b",
    ]);
    expect(
      markdownLines("```\n| a | b |\n| - | - |\n```", "output").map((one) => one.table),
    ).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("lays out aligned columns where they fit and stacks headings over values where they do not", () =>
    withRenderer(function* (renderer) {
      const table = markdownLines(TABLE, "output")[0].table?.table;
      if (table === undefined) {
        throw new Error("the table was not read");
      }
      const lead = tokenRuns([{ text: "> ", token: "punctuation" }]);
      const wide = yield* fitTable(renderer, WIDE, table, 60, lead, lead);
      if (!wide.ok) {
        throw wide.error;
      }
      expect(wide.value.map((one) => one.text)).toEqual([
        "> Name       │ Count │   Note    │ ",
        "> ───────────┼───────┼───────────┼──────",
        "> bold a | b │     7 │           │ ",
        "> x          │    12 │ wide note │ extra",
      ]);
      const narrow = yield* fitTable(renderer, WIDE, table, 24, lead, lead);
      if (!narrow.ok) {
        throw narrow.error;
      }
      expect(narrow.value.map((one) => one.text)).toEqual([
        "> Name",
        ">   bold a | b",
        "> Count",
        ">   7",
        "> ──────────────────────",
        "> Name",
        ">   x",
        "> Count",
        ">   12",
        "> Note",
        ">   wide note",
        "> extra",
      ]);
    }));

  it("starts every row in one column behind an unequal label and aligns a wrapped cell's words", () =>
    withRenderer(function* (renderer) {
      const source = [
        "| Key | Right | Middle |",
        "| --- | ---: | :---: |",
        "| k | alpha beta gamma | one two three |",
      ].join("\n");
      const table = markdownLines(source, "output")[0].table?.table;
      if (table === undefined) {
        throw new Error("the table was not read");
      }
      const lead = tokenRuns([{ text: "agent (preview): ", token: "waiting" }]);
      const fitted = yield* fitTable(renderer, WIDE, table, 43, lead, []);
      if (!fitted.ok) {
        throw fitted.error;
      }
      expect(fitted.value.map((one) => one.text)).toEqual([
        "agent (preview): Key │     Right │  Middle",
        "                 ────┼───────────┼─────────",
        "                 k   │     alpha │ one two",
        "                     │      beta │  three",
        "                     │     gamma │ ",
      ]);
    }));
});

describe("incremental Markdown for a live preview", () => {
  const earlier = "Earlier **styled** prose. ".repeat(76) + "\n\n";

  function previewFrames() {
    const parsed: {
      readonly tree: ReturnType<typeof parseMarkdown>;
      readonly fragments: Parameters<typeof parseMarkdown>[1];
    }[] = [];
    const store = createMarkdownStore((text, fragments) => {
      const tree = parseMarkdown(text, fragments);
      parsed.push({ tree, fragments });
      return tree;
    });

    return {
      parsed,
      frame(
        text: string,
        role: "waiting" | "output" = "waiting",
        destinations = false,
        key = "reply",
      ) {
        const lines = store.lines(text, role, destinations, key);
        expect(lines).toEqual(markdownLines(text, role, destinations));
        store.settle();
        return lines;
      },
      close() {
        store.settle();
      },
    };
  }

  it("reuses completed parser blocks while resolving a newly defined earlier link", function* () {
    const { parsed, frame } = previewFrames();
    const body = earlier + "[manual][guide]\n\nTail";
    expect(frame(body)[2].text).toBe("[manual][guide]");
    frame(body);
    expect(parsed).toHaveLength(1);
    const first = parsed[0].tree.topNode.firstChild?.tree;
    expect(first).not.toBe(undefined);

    const link = frame(body + " grows.\n\n[guide]: https://example.test/guide")[2];
    expect(parsed[1].tree.topNode.firstChild?.tree).toBe(first);
    expect(link.runs).toEqual([{ text: "manual", token: "markdown-link" }]);
  });

  it("reparses a trailing paragraph that becomes a heading", function* () {
    const { parsed, frame } = previewFrames();
    expect(frame(earlier + "Title\n")[2].runs).toEqual([{ text: "Title", token: "waiting" }]);
    const before = parsed[0].tree.topNode.firstChild;
    expect(before?.tree).not.toBe(undefined);
    const heading = frame(earlier + "Title\n-----\n")[2];
    const after = parsed[1].tree.topNode.firstChild;
    expect(after?.tree).toBe(before?.tree);
    expect(after?.nextSibling?.name).toBe("SetextHeading2");
    expect(heading.runs).toEqual([{ text: "Title", token: "source-heading" }]);
  });

  it("streams terminal styles as the settled body draws them, reusing completed lines", function* () {
    const parsed: Parameters<typeof parseMarkdown>[1][] = [];
    const store = createMarkdownStore((text, fragments) => {
      parsed.push(fragments);
      return parseMarkdown(text, fragments);
    });
    const report = "\\x1b[32mok\\x1b[0m step\n".repeat(200) + "\n";
    const frames = [
      report + "\\x1b[31mFAI",
      report + "\\x1b[31mFAILED\\x1b[0m | `\\x1b[31m",
      report + "\\x1b[31mFAILED\\x1b[0m | `\\x1b[31m` is red\n",
      report + "\\x1b[31mFAILED\\x1b[0m | `\\x1b[31m` is red\n\x1b[90m(3s)\x1b[0m",
    ];
    for (const text of frames) {
      expect(store.lines(text, "waiting", false, "reply", false, true)).toEqual(
        markdownLines(text, "waiting", false, false, true),
      );
      store.settle();
    }
    const last = store.lines(frames[3], "waiting", false, "reply", false, true);
    expect(last[0].runs).toEqual([
      { text: "ok", token: "successful-outcome" },
      { text: " step", token: "waiting" },
    ]);
    expect(last.at(-2)?.runs.map((run) => run.token)).toEqual([
      "failed-outcome",
      "waiting",
      "markdown-code",
      "waiting",
    ]);
    expect(last.at(-1)?.runs).toEqual([{ text: "(3s)", token: "metadata" }]);
    // Each frame parses to find the examples, then the text it draws. Every
    // frame after the first reused the report's completed lines for both.
    expect(parsed).toHaveLength(8);
    expect(parsed.slice(0, 2)).toEqual([undefined, undefined]);
    expect(parsed.slice(2).every((one) => one !== undefined)).toBe(true);
  });

  it("starts fresh for a replacement, presentation change, different reply or closed preview", function* () {
    const { parsed, frame, close } = previewFrames();
    const replacement =
      earlier.replace("Earlier", "Changed") + "[manual](https://example.test/guide)\n\n";
    frame(earlier + "Original");
    frame(replacement);
    frame(replacement + "Output", "output");
    const visible = frame(replacement + "Output grows", "output", true);
    expect(visible[2].text).toBe("manual (https://example.test/guide)");
    frame(replacement + "Output grows and changes turn", "output", true, "other");
    close();
    frame(replacement + "Output grows and changes turn after close", "output", true, "other");
    expect(parsed.map((one) => one.fragments)).toEqual(Array(6).fill(undefined));
  });
});

describe("Settled Round documents fill the padded body", () => {
  const COMPLETED_OUTPUT_LINE =
    "The parcel arrived at the north depot before the evening shift began.";
  const COMPLETED_OUTPUT = `${COMPLETED_OUTPUT_LINE}\n\nReceipt filed.`;

  it("fits a 69-cell completed Output line on one row and preserves the blank line at 219x70", () =>
    scoped(function* () {
      expect(COMPLETED_OUTPUT_LINE.length).toBe(69);
      const defaultView = stagedRoundView({
        source: COMPLETED_OUTPUT,
        output: COMPLETED_OUTPUT,
      });
      const outputView = stagedRoundView({
        source: COMPLETED_OUTPUT,
        output: COMPLETED_OUTPUT,
        tab: "output",
      });
      expect(readingColumns(defaultView)).toBe("none");
      expect(readingColumns(outputView)).toBe("none");

      const presenter = yield* usePresenter(COMPLETED_OUTPUT_SIZE);
      const prepared = yield* prepareFrame(presenter.renderer, outputView);
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) {
        return;
      }
      const { widths, reading } = prepared.value.context;
      expect(widths?.surface).toBe(76);
      expect(widths?.surfaceBody).toBe(72);
      expect(reading).toBeDefined();
      if (reading === undefined) {
        return;
      }
      expect(reading.reservation.rail).toBe(0);
      expect(reading.reservation.separator).toBe(0);
      expect(reading.reservation.status).toBe(0);
      expect(reading.reservation.content).toBe(72);
      expect(reading.rows.map((one) => one.text)).toEqual([
        COMPLETED_OUTPUT_LINE,
        "",
        "Receipt filed.",
      ]);
      expect(reading.rows[0].width).toBe(69);
      expect(runText(readingRuns(reading, reading.rows[0]))).toBe(COMPLETED_OUTPUT_LINE.padEnd(72));

      const observed = yield* presenter.commit(outputView);
      const pane = observed.regionOf("box:transcript:content");
      const body = observed.regionOf(TRANSCRIPT_BODY);
      expect(pane?.width).toBe(76);
      expect(body?.width).toBe(72);
      if (pane === undefined || body === undefined) {
        return;
      }
      expect(body.x - pane.x).toBe(2);
      expect(pane.x + pane.width - (body.x + body.width)).toBe(2);
      const drawn = presenter.grid.textIn(body).slice(0, 3);
      expect(drawn[0]).toBe(COMPLETED_OUTPUT_LINE.padEnd(72));
      expect(drawn.map((row) => row.trimEnd())).toEqual([
        COMPLETED_OUTPUT_LINE,
        "",
        "Receipt filed.",
      ]);
    }));

  it("wraps overflowing completed Output at 72 cells while preserving blank lines and hard breaks", () =>
    scoped(function* () {
      const overflow = `${COMPLETED_OUTPUT_LINE.slice(0, -1)} tomorrow morning.`;
      const output = `${overflow}\n\nFirst line.\nSecond line.`;
      const view = stagedRoundView({
        source: output,
        output,
        tab: "output",
      });
      const renderer = yield* useReplRenderer(COMPLETED_OUTPUT_SIZE);
      const prepared = yield* prepareFrame(renderer, view);
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) {
        return;
      }
      const reading = prepared.value.context.reading;
      expect(reading).toBeDefined();
      if (reading === undefined) {
        return;
      }
      expect(reading.reservation.status).toBe(0);
      expect(reading.reservation.content).toBe(72);
      expect(reading.rows.map((one) => one.text)).toEqual([
        "The parcel arrived at the north depot before the evening shift began ",
        "tomorrow morning.",
        "",
        "First line.",
        "Second line.",
      ]);
      expect(recovered(reading).get("output:0")).toBe(overflow);
      for (const one of reading.rows) {
        expect(one.width).toBeLessThanOrEqual(reading.reservation.content);
      }
    }));

  it("keeps the rail beside Source and gives Output the padded body, live or settled, at 219x70", () =>
    scoped(function* () {
      const renderer = yield* useReplRenderer(COMPLETED_OUTPUT_SIZE);
      const read = function* (view: ReturnType<typeof stagedRoundView>) {
        const frame = yield* prepareFrame(renderer, view);
        if (!frame.ok) {
          throw frame.error;
        }
        const { reading, sourceReading } = frame.value.context;
        if (reading === undefined || sourceReading === undefined) {
          throw new Error("Expected the Round's Source and Output readings");
        }
        return { source: sourceReading, output: reading };
      };
      const settledView = stagedRoundView({
        source: COMPLETED_OUTPUT,
        output: COMPLETED_OUTPUT,
        tab: "source",
      });
      expect(readingColumns(sideView(settledView, "source"))).toBe("rail");
      expect(readingColumns(sideView(settledView, "output"))).toBe("none");
      const settled = yield* read(settledView);
      // Source keeps the rail it ran with, and no status column.
      expect(settled.source.reservation).toMatchObject({ rail: 1, separator: 2, status: 0 });
      expect(settled.source.rows.map((one) => one.text)).toEqual([
        COMPLETED_OUTPUT_LINE,
        "",
        "Receipt filed.",
      ]);
      expect(settled.output.reservation.status).toBe(0);
      expect(settled.output.reservation.content).toBe(72);

      const liveView = stagedRoundView({
        source: COMPLETED_OUTPUT,
        liveOutput: COMPLETED_OUTPUT,
      });
      expect(readingColumns(sideView(liveView, "output"))).toBe("none");
      const live = yield* read(liveView);
      // Text still arriving takes the same padded body the settled text does.
      expect(live.output.reservation.status).toBe(0);
      expect(live.output.reservation.content).toBe(settled.output.reservation.content);
      expect(
        live.output.rows.filter((one) => one.line === "output:live:0").map((one) => one.text),
      ).toEqual([COMPLETED_OUTPUT_LINE]);
    }));

  it("keeps only the rail beside a running Round's document and beside an inspected call", () =>
    scoped(function* () {
      const text = `<Outer>\n  ${COMPLETED_OUTPUT_LINE}\n</Outer>`;
      const round = stagedRoundView({ source: text });
      const lifecycle = observing([{ name: "Outer", position: at(0) }]);
      const entry = round.model.entries[0];
      const pinnedDocument = roundDocument(
        entry,
        lifecycle,
        "entry-1#1",
        undefined,
        roundSources(),
      );
      expect(pinnedDocument?.inspection).toBe("Invocation");
      const renderer = yield* useReplRenderer(COMPLETED_OUTPUT_SIZE);
      const read = function* (state: typeof round.state) {
        const built = viewFor(
          state,
          round.model,
          { ...round.live, lifecycle },
          COMPLETED_OUTPUT_SIZE,
        );
        if (!built.ok) {
          throw built.error;
        }
        const view = withWorkspace(built.value, workspaceOf(round.model));
        const frame = yield* prepareFrame(renderer, view);
        if (!frame.ok) {
          throw frame.error;
        }
        const { reading, sourceReading } = frame.value.context;
        if (reading === undefined) {
          throw new Error("Expected a prepared reading");
        }
        // A running Round's document is its Source; an inspected call keeps the pane.
        return {
          columns: readingColumns(sourceReading === undefined ? view : sideView(view, "source")),
          reading,
          source: sourceReading ?? reading,
        };
      };

      const running = yield* read(round.state);
      expect(running.columns).toBe("rail");
      expect(running.source.reservation).toMatchObject({
        rail: 1,
        separator: 2,
        status: 0,
        content: 69,
      });
      expect(running.source.rows.map((one) => one.text)).toEqual([
        "<Outer>",
        "  The parcel arrived at the north depot before the evening shift ",
        "began.",
        "</Outer>",
      ]);

      // A call opened from the breadcrumb keeps the rail and gives its text the rest.
      const inspected = yield* read({ ...round.state, pinnedDocument });
      expect(inspected.columns).toBe("rail");
      expect(inspected.reading.reservation).toMatchObject({ status: 0, content: 69 });
    }));

  it("cuts a running Round's rows the same whether or not its call waits", () =>
    withRenderer(function* (renderer) {
      const width = 40;
      const short = "<Outer>";
      const filled = `<Outer${' a="1"'.repeat(10)} />`;
      for (const [text, shown] of [
        [short + "\n</Outer>", true],
        [filled, false],
      ] as const) {
        const read = function* (waiting: ReplOccurrence["waiting"]) {
          const document = roundDocument(
            entryOf(text),
            observing([{ name: "Outer", position: at(0), waiting }]),
            undefined,
            undefined,
            roundSources(),
          );
          const prepared = yield* prepareReading(
            renderer,
            WIDE,
            documentLines(document?.passages ?? []),
            width,
            undefined,
            "rail",
          );
          if (!prepared.ok) {
            throw prepared.error;
          }
          return {
            texts: prepared.value.rows.map((one) => one.text),
            drawn: prepared.value.rows.map((one) => runText(readingRuns(prepared.value, one))),
          };
        };
        const active = yield* read([]);
        const waiting = yield* read(["question"]);
        expect(waiting.texts).toEqual(active.texts);
        expect(waiting.drawn.map((row) => row.length)).toEqual(active.drawn.map(() => width));
        expect(waiting.drawn.some((row) => row.endsWith("  ● WAITING"))).toBe(shown);
      }
    }));

  it("re-measures when only the kept columns change in a shared fit store", () =>
    scoped(function* () {
      const renderer = yield* useCountingRenderer(COMPLETED_OUTPUT_SIZE);
      const store = createFitStore();
      const reading = entryReading({
        entry: entryOf(COMPLETED_OUTPUT, {
          terminal: settled("ok", COMPLETED_OUTPUT),
          settled: true,
        }),
        lifecycle: NO_LIFECYCLE,
        live: "",
        inspected: false,
        tab: "output",
      });
      const lines = readingLines(reading);

      const completed = yield* prepareReading(
        renderer,
        COMPLETED_OUTPUT_SIZE,
        lines,
        72,
        store,
        "none",
      );
      expect(completed.ok).toBe(true);
      if (!completed.ok) {
        return;
      }
      expect(completed.value.reservation.status).toBe(0);
      expect(completed.value.reservation.content).toBe(72);
      expect(completed.value.rows.map((one) => one.text)).toEqual([
        COMPLETED_OUTPUT_LINE,
        "",
        "Receipt filed.",
      ]);

      renderer.reset();
      const reserved = yield* prepareReading(
        renderer,
        COMPLETED_OUTPUT_SIZE,
        lines,
        72,
        store,
        "status",
      );
      expect(renderer.measures()).toBeGreaterThan(0);
      expect(reserved.ok).toBe(true);
      if (!reserved.ok) {
        return;
      }
      expect(reserved.value.reservation.status).toBeGreaterThan(0);
      expect(reserved.value.reservation.content).toBe(49);
      expect(reserved.value.rows.map((one) => one.text)).toEqual([
        "The parcel arrived at the north depot before the ",
        "evening shift began.",
        "",
        "Receipt filed.",
      ]);
    }));
});
