import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";

import {
  historyPagesOf,
  initialState,
  NO_AGENT,
  reduceRepl,
  stateFor,
  viewFor,
  withWorkspace,
  workspaceOf,
} from "../src/repl/application.ts";
import type { ReplAction, ReplLive, ReplState, ReplView } from "../src/repl/application.ts";
import type { ReplKey } from "../src/repl/description.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type { ReplModel, ReplRecord } from "../src/repl/model.ts";
import { navigationOf } from "../src/repl/navigation.ts";
import type { ReplHistoryNavigation } from "../src/repl/navigation.ts";
import { encodeLocation } from "../src/repl/route.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { journalModel } from "./fixtures/repl/journals.ts";
import { usePresenter } from "./fixtures/repl/presentation.ts";
import type { Observed, Presenter } from "./fixtures/repl/presentation.ts";

const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };
const MEDIUM: ReplTerminalSize = { columns: 120, rows: 30 };
const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };

const LIVE_SETTLED: ReplLive = {
  output: "",
  question: undefined,
  expansion: "playing",
  pausable: false,
  running: false,
  agent: NO_AGENT,
  lifecycle: NO_LIFECYCLE,
};

const LIVE_PAUSED: ReplLive = {
  output: "",
  question: undefined,
  expansion: "paused",
  pausable: true,
  running: true,
  agent: NO_AGENT,
  lifecycle: NO_LIFECYCLE,
};

function manyEntries(count: number): Operation<ReplModel> {
  return journalModel(Array.from({ length: count }, (_, at) => `Sample round ${at + 1}.\n`));
}

function viewOf(
  state: ReplState,
  model: ReplModel,
  size: ReplTerminalSize,
  live: ReplLive = LIVE_SETTLED,
  focused?: string,
  navigation: ReplHistoryNavigation = navigationOf(
    model.checkpoints,
    live.pausable ? "paused" : "settled",
  ),
): ReplView {
  const view = viewFor(state, model, live, size, focused, navigation);
  if (!view.ok) {
    throw view.error;
  }
  return withWorkspace(view.value, workspaceOf(model));
}

/** The model with `count` recorded File reads added to the Round at `order`. */
function withSteps(model: ReplModel, order: number, count: number): ReplModel {
  const records: ReplRecord[] = Array.from({ length: count }, (_, index) => ({
    marker: `file-step-${index + 1}`,
    type: "repl-repository-local",
    name: "file-read",
    status: "ok",
    position: undefined,
    prompt: undefined,
    agent: undefined,
    exec: undefined,
    fileRead: { path: `part-${index + 1}.md`, lines: index + 1 },
  }));
  return Object.freeze({
    ...model,
    entries: Object.freeze(
      model.entries.map((entry) =>
        entry.order === order
          ? Object.freeze({ ...entry, records: Object.freeze([...entry.records, ...records]) })
          : entry,
      ),
    ),
  });
}

function* pointerAction(
  presenter: Presenter,
  observed: Observed,
  key: string,
  repeat?: true,
): Operation<ReplAction> {
  const bounds = observed.boundsOf(key);
  if (bounds === undefined) {
    throw new Error(`expected mounted control ${key}, have ${observed.keys.join(" ")}`);
  }
  const result = yield* presenter.tree.dispatch({
    kind: "pointer",
    target: observed.committed.rendered.map.at(bounds.x, bounds.y) ?? "",
    frame: observed.committed.rendered.tree,
    ...(repeat === undefined ? {} : { repeat }),
  });
  if (!result.ok || result.value.outcome !== "action") {
    throw new Error(`pointer on ${key} produced no action`);
  }
  return result.value.action;
}

/** What one key does once `key` is revealed and focused, in the frame that draws it. */
function* keyAction(
  presenter: Presenter,
  state: ReplState,
  model: ReplModel,
  size: ReplTerminalSize,
  key: string,
  pressed: ReplKey,
  live: ReplLive = LIVE_SETTLED,
): Operation<ReplAction> {
  const revealed = reduceRepl(state, { kind: "reveal", key }, model, live).state;
  yield* presenter.commit(viewOf(revealed, model, size, live, key));
  const result = yield* presenter.tree.dispatch({ kind: "key", key: pressed });
  if (!result.ok || result.value.outcome !== "action") {
    throw new Error(`${pressed} on ${key} produced no action`);
  }
  return result.value.action;
}

function numbersOf(observed: Observed): number[] {
  return observed.keys
    .filter((key) => key.startsWith("rail:round:"))
    .map((key) => Number(key.slice("rail:round:".length)));
}

/** The numbers of the page shown, without the newest one after them. */
function pageOf(observed: Observed, newest: number): number[] {
  return numbersOf(observed).filter((order) => order !== newest);
}

function lastRow(presenter: Presenter): string {
  return presenter.grid.rows().at(-1) ?? "";
}

function assertOneRow(observed: Observed, size: ReplTerminalSize): void {
  for (const key of observed.keys.filter((one) => one.startsWith("rail:"))) {
    const bounds = observed.boundsOf(key);
    expect([key, bounds?.y, bounds?.height]).toEqual([key, size.rows - 1, 1]);
    if (bounds !== undefined) {
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.columns);
    }
  }
}

describe("Inline History: one flat paged row of Round numbers", () => {
  it("divides Rounds into pages from the newest end, by width alone", function* () {
    const labels = Array.from({ length: 20 }, (_, at) => `${at + 1} ✓`);
    const pages = historyPagesOf(labels, 40);
    expect(pages.flat()).toEqual(labels.map((_, at) => at));
    // The newest page is full; only the oldest may be short.
    const room = 40 - 6;
    const cells = (page: readonly number[]) =>
      page.reduce((sum, at) => sum + (labels[at]?.length ?? 0) + 2, 0);
    for (const page of pages) {
      expect(cells(page)).toBeLessThanOrEqual(room);
    }
    for (const page of pages.slice(1)) {
      expect(cells(page) + (labels[(page[0] ?? 0) - 1]?.length ?? 0) + 2).toBeGreaterThan(room);
    }
    expect(historyPagesOf(labels.slice(0, 3), 40)).toEqual([[0, 1, 2]]);
  });

  for (const size of [NARROW, MEDIUM, WIDE]) {
    it(`reaches 1–154 page by page both ways at ${size.columns}x${size.rows}, with 155 at the end of every page`, function* () {
      const model = yield* manyEntries(155);
      const presenter = yield* usePresenter(size);
      let state = initialState("inline-history-pages");
      let frame = yield* presenter.commit(viewOf(state, model, size));
      const older: number[][] = [];
      for (;;) {
        assertOneRow(frame, size);
        const shown = pageOf(frame, 155);
        expect(shown.length).toBeGreaterThan(0);
        // Contiguous within the page, and contiguous with the page before it.
        expect(shown).toEqual(shown.map((_, at) => (shown[0] ?? 0) + at));
        if (older.length > 0) {
          expect((shown.at(-1) ?? 0) + 1).toBe(older.at(-1)?.[0]);
        }
        older.push(shown);
        expect(lastRow(presenter)).toMatch(/\s155 ✓$/);
        // Numbers and what turns their pages are all the row holds.
        expect(lastRow(presenter)).toMatch(/^\s*(?:‹\s+)?(?:\d+ ✓\s*)+(?:›\s+155 ✓)?$/);
        if (!frame.keys.includes("rail:older")) {
          break;
        }
        const paged = yield* pointerAction(presenter, frame, "rail:older");
        expect(paged).toEqual({
          kind: "history-page",
          anchor: (shown[0] ?? 0) - 1,
          focus: `rail:round:${(shown[0] ?? 0) - 1}`,
        });
        state = reduceRepl(state, paged, model, LIVE_SETTLED).state;
        // Browsing moves focus and nothing else.
        expect(state.route).toEqual(initialState("inline-history-pages").route);
        frame = yield* presenter.commit(viewOf(state, model, size));
      }
      expect(older.flat().toSorted((a, b) => a - b)).toEqual(
        Array.from({ length: 154 }, (_, at) => at + 1),
      );
      const newer: number[][] = [pageOf(frame, 155)];
      while (frame.keys.includes("rail:newer")) {
        const shown = pageOf(frame, 155);
        const paged = yield* pointerAction(presenter, frame, "rail:newer");
        expect(paged).toEqual({
          kind: "history-page",
          anchor: (shown.at(-1) ?? 0) + 1,
          focus: `rail:round:${(shown.at(-1) ?? 0) + 1}`,
        });
        state = reduceRepl(state, paged, model, LIVE_SETTLED).state;
        frame = yield* presenter.commit(viewOf(state, model, size));
        assertOneRow(frame, size);
        newer.push(pageOf(frame, 155));
      }
      // The same boundaries, crossed the other way.
      expect(newer).toEqual(older.toReversed());
    });
  }

  it("crosses a page boundary one Round at a time from the keyboard, reading nothing", function* () {
    const model = yield* manyEntries(155);
    const presenter = yield* usePresenter(NARROW);
    const state = initialState("inline-history-keys");
    const newest = yield* presenter.commit(viewOf(state, model, NARROW));
    const edge = numbersOf(newest)[0] ?? 0;
    const left = yield* keyAction(
      presenter,
      state,
      model,
      NARROW,
      `rail:round:${edge}`,
      "ArrowLeft",
    );
    expect(left).toEqual({ kind: "reveal", key: `rail:round:${edge - 1}` });
    const moved = reduceRepl(state, left, model, LIVE_SETTLED).state;
    expect(moved.route).toEqual(state.route);
    const olderFrame = yield* presenter.commit(viewOf(moved, model, NARROW));
    expect(pageOf(olderFrame, 155).at(-1)).toBe(edge - 1);
    expect(olderFrame.keys).toContain(`rail:round:${edge - 1}`);
    const right = yield* keyAction(
      presenter,
      moved,
      model,
      NARROW,
      `rail:round:${edge - 1}`,
      "ArrowRight",
    );
    expect(right).toEqual({ kind: "reveal", key: `rail:round:${edge}` });
    const back = reduceRepl(moved, right, model, LIVE_SETTLED).state;
    const backFrame = yield* presenter.commit(viewOf(back, model, NARROW));
    expect(numbersOf(backFrame)).toEqual(numbersOf(newest));
  });

  it("reads Source by pointer and by Enter, keeps every number where it was, and keeps focus on it", function* () {
    const model = yield* manyEntries(155);
    for (const size of [NARROW, WIDE]) {
      const presenter = yield* usePresenter(size);
      const start = initialState("inline-history-source");
      const page: ReplState = { ...start, historyPage: 148 };
      const before = yield* presenter.commit(viewOf(page, model, size));
      expect(numbersOf(before)).toContain(148);
      expect(numbersOf(before)).toContain(149);
      const byPointer = yield* pointerAction(presenter, before, "rail:round:148");
      const byEnter = yield* keyAction(presenter, page, model, size, "rail:round:148", "Enter");
      expect(byPointer).toEqual({ kind: "history-round", entry: "entry-148", order: 148 });
      expect(byEnter).toEqual(byPointer);
      const read = reduceRepl(page, byPointer, model, LIVE_SETTLED).state;
      expect(read.route.scopes).toEqual(["entry-148"]);
      expect(read.route.tab).toBe("source");
      expect(read.restore).toEqual({ kind: "reveal", key: "rail:round:148" });
      expect(read.roundReveal).toEqual({ entry: "entry-148" });

      const after = yield* presenter.commit(viewOf(read, model, size));
      expect(numbersOf(after)).toEqual(numbersOf(before));
      for (const order of numbersOf(before)) {
        expect(after.boundsOf(`rail:round:${order}`)).toEqual(
          before.boundsOf(`rail:round:${order}`),
        );
      }

      // The next Round is one action away, and reads its own Source.
      const next = yield* pointerAction(presenter, after, "rail:round:149");
      const nextRead = reduceRepl(read, next, model, LIVE_SETTLED).state;
      expect([nextRead.route.scopes, nextRead.route.tab]).toEqual([["entry-149"], "source"]);
      // Output stays one tab away.
      const output = reduceRepl(
        nextRead,
        { kind: "read-round", tab: "output", entry: "entry-149" },
        model,
        LIVE_SETTLED,
      ).state;
      expect(output.route.tab).toBe("output");
    }
  });

  it("opens and closes the selected Round's steps from its number, above the numbers, reading nothing", function* () {
    const model = withSteps(yield* manyEntries(155), 148, 1);
    for (const size of [NARROW, MEDIUM, WIDE]) {
      const presenter = yield* usePresenter(size);
      const read = reduceRepl(
        initialState("inline-history-steps"),
        { kind: "history-round", entry: "entry-148", order: 148 },
        model,
        LIVE_SETTLED,
      ).state;
      const closed = yield* presenter.commit(viewOf(read, model, size));
      const body = closed.regionOf("box:body");
      const open = yield* keyAction(presenter, read, model, size, "rail:round:148", "Enter");
      expect(open).toEqual({
        kind: "history-steps",
        entry: "entry-148",
        order: 148,
        open: true,
      });
      const opened = reduceRepl(read, open, model, LIVE_SETTLED).state;
      expect(opened.route).toEqual(read.route);
      const shown = yield* presenter.commit(viewOf(opened, model, size));
      const steps = shown.keys.filter((key) => key.startsWith("history:step:"));
      expect(steps).toEqual([
        `history:step:${model.entries[147]?.scope.marker}`,
        "history:step:file-step-1",
        `history:step:${model.entries[147]?.checkpoints.findLast((one) => one.kind === "terminal")?.marker}`,
      ]);
      for (const key of steps) {
        expect(shown.boundsOf(key)?.y).toBe(size.rows - 2);
      }
      // A real row: the body gives it up, and every number is still drawn.
      expect(shown.regionOf("box:body")?.height).toBe((body?.height ?? 0) - 1);
      expect(numbersOf(shown)).toEqual(numbersOf(closed));
      assertOneRow(shown, size);

      // Up from any number reaches the steps, and Down from them returns to the number.
      expect(yield* keyAction(presenter, opened, model, size, "rail:round:149", "ArrowUp")).toEqual(
        { kind: "reveal", key: steps[0] },
      );
      expect(yield* keyAction(presenter, opened, model, size, steps[0], "ArrowDown")).toEqual({
        kind: "reveal",
        key: "rail:round:148",
      });

      // Activating the number again puts them away.
      const close = yield* keyAction(presenter, opened, model, size, "rail:round:148", "Enter");
      expect(close).toEqual({
        kind: "history-steps",
        entry: "entry-148",
        order: 148,
        open: false,
      });
      const put = yield* presenter.commit(
        viewOf(reduceRepl(opened, close, model, LIVE_SETTLED).state, model, size),
      );
      expect(put.keys.some((key) => key.startsWith("history:"))).toBe(false);

      // A step reads its recorded occurrence; another Round closes stale steps.
      const reshown = yield* presenter.commit(viewOf(opened, model, size));
      const step = yield* pointerAction(presenter, reshown, "history:step:file-step-1");
      const occurrence = reduceRepl(opened, step, model, LIVE_SETTLED).state;
      expect([occurrence.route.step, occurrence.route.tab]).toEqual(["file-step-1", undefined]);
      const other = reduceRepl(
        opened,
        { kind: "history-round", entry: "entry-149", order: 149 },
        model,
        LIVE_SETTLED,
      ).state;
      expect(other.historySteps).toBeUndefined();

      // The draft is the next Round: opening it puts the chosen Round's steps
      // away, and putting the empty draft away does not bring them back.
      const drafting = reduceRepl(opened, { kind: "open-round-draft" }, model, LIVE_SETTLED).state;
      expect(drafting.historySteps).toBeUndefined();
      const drafted = yield* presenter.commit(viewOf(drafting, model, size));
      expect(drafted.keys.some((key) => key.startsWith("history:step"))).toBe(false);
      const back = reduceRepl(drafting, { kind: "close-round-draft" }, model, LIVE_SETTLED).state;
      const after = yield* presenter.commit(viewOf(back, model, size));
      expect(after.keys.some((key) => key.startsWith("history:step"))).toBe(false);
    }
  });

  it("opens steps on the second of two quick clicks on a number that was not selected", function* () {
    const model = withSteps(yield* manyEntries(155), 148, 1);
    const presenter = yield* usePresenter(WIDE);
    const start: ReplState = { ...initialState("inline-history-double"), historyPage: 148 };
    const opening = { kind: "history-steps", entry: "entry-148", order: 148, open: true };
    // The second click reaches the number whether or not the first has been drawn.
    const frame = yield* presenter.commit(viewOf(start, model, WIDE));
    const first = yield* pointerAction(presenter, frame, "rail:round:148");
    expect(first).toEqual({ kind: "history-round", entry: "entry-148", order: 148 });
    expect(yield* pointerAction(presenter, frame, "rail:round:148", true)).toEqual(opening);
    const read = reduceRepl(start, first, model, LIVE_SETTLED).state;
    const drawn = yield* presenter.commit(viewOf(read, model, WIDE));
    expect(yield* pointerAction(presenter, drawn, "rail:round:148", true)).toEqual(opening);
  });

  it("pages overflowing steps on their own line", function* () {
    const model = withSteps(yield* manyEntries(14), 13, 10);
    const presenter = yield* usePresenter(NARROW);
    const read = reduceRepl(
      initialState("inline-history-step-pager"),
      { kind: "history-round", entry: "entry-13", order: 13 },
      model,
      LIVE_SETTLED,
    ).state;
    const opened = reduceRepl(
      read,
      { kind: "history-steps", entry: "entry-13", order: 13, open: true },
      model,
      LIVE_SETTLED,
    ).state;
    const first = yield* presenter.commit(viewOf(opened, model, NARROW));
    expect(first.keys).toContain("history:steps:newer");
    expect(first.keys).not.toContain("history:step:file-step-10");
    const next = yield* pointerAction(presenter, first, "history:steps:newer");
    const paged = reduceRepl(opened, next, model, LIVE_SETTLED).state;
    expect(paged.route).toEqual(opened.route);
    const second = yield* presenter.commit(viewOf(paged, model, NARROW));
    expect(second.keys).toContain("history:steps:older");
    expect(second.keys).toContain("history:step:file-step-10");
    for (const key of second.keys.filter((one) => one.startsWith("history:"))) {
      const bounds = second.boundsOf(key);
      expect(bounds?.y).toBe(NARROW.rows - 2);
      expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(NARROW.columns);
    }
  });

  it("reopens a saved step on its own later page, from the record, with the main page unmoved", function* () {
    const model = withSteps(yield* manyEntries(155), 13, 10);
    const presenter = yield* usePresenter(NARROW);
    const read = reduceRepl(
      initialState("inline-history-step-reopen"),
      { kind: "history-round", entry: "entry-13", order: 13 },
      model,
      LIVE_SETTLED,
    ).state;
    const opened = reduceRepl(
      read,
      { kind: "history-steps", entry: "entry-13", order: 13, open: true },
      model,
      LIVE_SETTLED,
    ).state;
    const first = yield* presenter.commit(viewOf(opened, model, NARROW));
    const paged = reduceRepl(
      opened,
      yield* pointerAction(presenter, first, "history:steps:newer"),
      model,
      LIVE_SETTLED,
    ).state;
    const second = yield* presenter.commit(viewOf(paged, model, NARROW));
    const chosen = reduceRepl(
      paged,
      yield* pointerAction(presenter, second, "history:step:file-step-10"),
      model,
      LIVE_SETTLED,
    ).state;
    expect(chosen.route.step).toBe("file-step-10");
    const before = yield* presenter.commit(viewOf(chosen, model, NARROW));

    // A cold open of the saved location, in a presenter that has drawn nothing.
    const saved = stateFor(encodeLocation(chosen.route));
    if (!saved.ok) {
      throw saved.error;
    }
    expect(saved.value.route).toEqual(chosen.route);
    const cold = yield* usePresenter(NARROW);
    const reopened = yield* cold.commit(viewOf(saved.value, model, NARROW));
    const steps = reopened.keys.filter((key) => key.startsWith("history:step"));
    expect(steps).toContain("history:step:file-step-10");
    expect(steps).toContain("history:steps:older");
    expect(steps).not.toContain("history:step:file-step-1");
    expect(reopened.boundsOf("history:step:file-step-10")?.y).toBe(NARROW.rows - 2);
    // The occurrence is the recorded read, and the main row holds the same
    // page of numbers with nothing remembered about paging it.
    expect(cold.grid.rows().join("\n")).toContain("read part-10.md · 10 lines");
    expect(saved.value.historyPage).toBeUndefined();
    expect(numbersOf(reopened)).toEqual(numbersOf(before));
    expect(numbersOf(reopened)).toContain(13);
  });

  it("returns to the newest Round from its number, which then opens and closes its steps", function* () {
    const model = yield* manyEntries(155);
    const presenter = yield* usePresenter(NARROW);
    const newest = "rail:round:155";
    const start = initialState("inline-history-live");
    const head = yield* presenter.commit(viewOf(start, model, NARROW));
    // The head reads the newest Round without anybody choosing it, so its number
    // is the selected one and toggles steps.
    const opened = yield* pointerAction(presenter, head, newest);
    expect(opened).toEqual({ kind: "history-steps", entry: "entry-155", order: 155, open: true });

    const read = reduceRepl(
      start,
      { kind: "history-round", entry: "entry-148", order: 148 },
      model,
      LIVE_SETTLED,
    ).state;
    const older = yield* presenter.commit(
      viewOf(read, model, NARROW, LIVE_SETTLED, "identity:repl"),
    );
    const live = yield* pointerAction(presenter, older, newest);
    expect(live).toEqual({
      kind: "go-live",
      round: { entry: "entry-155", order: 155, settled: true },
    });
    const returned = reduceRepl({ ...read, historyPage: 140 }, live, model, LIVE_SETTLED).state;
    expect(returned.route.scopes).toEqual(["entry-155"]);
    expect(returned.restore).toEqual({ kind: "focus", key: newest });
    expect([returned.historyPage, returned.historySteps]).toEqual([undefined, undefined]);
    const again = yield* presenter.commit(viewOf(returned, model, NARROW));
    const steps = yield* pointerAction(presenter, again, newest);
    expect(steps).toEqual(opened);
    const shown = yield* presenter.commit(
      viewOf(reduceRepl(returned, steps, model, LIVE_SETTLED).state, model, NARROW),
    );
    expect(shown.keys.some((key) => key.startsWith("history:"))).toBe(true);
    expect(yield* pointerAction(presenter, shown, newest)).toEqual({ ...opened, open: false });
  });

  it("returns through the newest number from a real frozen frame to the head's newest Round", function* () {
    const model = yield* manyEntries(3);
    const recorded = yield* manyEntries(1);
    const at = recorded.checkpoints.at(-1)?.marker;
    // The model a saved location is opened with: only the prefix it names.
    const prefix: ReplModel = Object.freeze({ ...recorded, selection: at });
    const base = initialState("inline-history-frozen-live");
    const frozen: ReplState = {
      ...base,
      route: Object.freeze({
        ...base.route,
        scopes: Object.freeze(["entry-1"]),
        tab: "output" as const,
        at,
        inspect: true,
      }),
    };
    const presenter = yield* usePresenter(NARROW);
    const frame = yield* presenter.commit(
      viewOf(
        frozen,
        prefix,
        NARROW,
        LIVE_SETTLED,
        undefined,
        navigationOf(model.checkpoints, "settled"),
      ),
    );
    // Every number is there, and the prefix knows nothing of the later outcomes.
    expect(numbersOf(frame)).toEqual([1, 2, 3]);
    expect(lastRow(presenter).trim()).toBe("1 ✓  2  3");
    expect(presenter.grid.rows().join("\n")).toContain(
      "Reading history  Send unavailable · 3 is live",
    );
    const targeted = new Set(frame.targets.map((one) => one.node));
    const offered = frame.keys.filter((key) => {
      const node = frame.nodeOf(key);
      return key.startsWith("rail:") && node !== undefined && targeted.has(node);
    });
    expect(offered).toEqual(["rail:round:3"]);
    const live = yield* pointerAction(presenter, frame, "rail:round:3");
    expect(live).toEqual({
      kind: "go-live",
      round: { entry: "entry-3", order: 3, settled: true },
    });
    const returned = reduceRepl(frozen, live, prefix, LIVE_SETTLED).state;
    expect([returned.route.at, returned.route.inspect]).toEqual([undefined, false]);
    expect(returned.route.scopes).toEqual(["entry-3"]);
    expect(returned.restore).toEqual({ kind: "focus", key: "rail:round:3" });

    // Without a Round to carry — the refusal's way back — the reading is kept.
    const kept = reduceRepl(frozen, { kind: "go-live" }, prefix, LIVE_SETTLED).state;
    expect(kept.route.scopes).toEqual(["entry-1"]);
  });

  it("is blank before the first Round, and one number with one", function* () {
    const none = yield* manyEntries(0);
    const one = yield* manyEntries(1);
    const presenter = yield* usePresenter(NARROW);
    const empty = yield* presenter.commit(
      viewOf(initialState("inline-history-empty"), none, NARROW),
    );
    expect(empty.keys.filter((key) => key.startsWith("rail:"))).toEqual([]);
    expect(lastRow(presenter).trim()).toBe("");
    const single = yield* presenter.commit(viewOf(initialState("inline-history-one"), one, NARROW));
    expect(numbersOf(single)).toEqual([1]);
    expect(lastRow(presenter).trim()).toBe("1 ✓");
  });

  it("keeps its page of numbers while a Round is paused", function* () {
    const model = yield* manyEntries(155);
    const presenter = yield* usePresenter(NARROW);
    const state = initialState("inline-history-paused");
    const playing = numbersOf(
      yield* presenter.commit(
        viewOf(state, model, NARROW, { ...LIVE_PAUSED, expansion: "playing" }),
      ),
    );
    const paused = yield* presenter.commit(viewOf(state, model, NARROW, LIVE_PAUSED));
    assertOneRow(paused, NARROW);
    expect(numbersOf(paused)).toEqual(playing);
  });

  it("follows admissions on the newest page and keeps a browsed page and an older reading", function* () {
    const before = yield* manyEntries(30);
    const after = yield* manyEntries(31);
    const presenter = yield* usePresenter(NARROW);
    const newest = yield* presenter.commit(
      viewOf(initialState("inline-history-follow"), before, NARROW),
    );
    expect(numbersOf(newest).at(-1)).toBe(30);
    const followed = yield* presenter.commit(
      viewOf(initialState("inline-history-follow"), after, NARROW),
    );
    expect(numbersOf(followed).at(-1)).toBe(31);
    const browsed: ReplState = { ...initialState("inline-history-follow"), historyPage: 5 };
    expect(numbersOf(yield* presenter.commit(viewOf(browsed, after, NARROW)))).toContain(5);
    const read = reduceRepl(
      initialState("inline-history-follow"),
      { kind: "history-round", entry: "entry-12", order: 12 },
      before,
      LIVE_SETTLED,
    ).state;
    const kept = yield* presenter.commit(viewOf({ ...read, restore: undefined }, after, NARROW));
    expect(numbersOf(kept)).toContain(12);
    expect(read.route.scopes).toEqual(["entry-12"]);
  });
});
