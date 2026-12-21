import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";

import {
  initialState,
  NO_AGENT,
  reduceRepl,
  viewFor,
  withWorkspace,
  workspaceOf,
} from "../src/repl/application.ts";
import type { ReplAction, ReplLive, ReplState, ReplView } from "../src/repl/application.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type { ReplModel, ReplRecord } from "../src/repl/model.ts";
import { navigationOf } from "../src/repl/navigation.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { journalModel } from "./fixtures/repl/journals.ts";
import { usePresenter } from "./fixtures/repl/presentation.ts";
import type { Observed, Presenter } from "./fixtures/repl/presentation.ts";

const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };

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
): ReplView {
  const view = viewFor(
    state,
    model,
    live,
    size,
    focused,
    navigationOf(model.checkpoints, live.pausable ? "paused" : "settled"),
  );
  if (!view.ok) {
    throw view.error;
  }
  return withWorkspace(view.value, workspaceOf(model));
}

function* pointerAction(
  presenter: Presenter,
  observed: Observed,
  key: string,
): Operation<ReplAction> {
  const bounds = observed.boundsOf(key);
  if (bounds === undefined) {
    throw new Error(`expected mounted control ${key}`);
  }
  const result = yield* presenter.tree.dispatch({
    kind: "pointer",
    target: observed.committed.rendered.map.at(bounds.x, bounds.y) ?? "",
    frame: observed.committed.rendered.tree,
  });
  if (!result.ok || result.value.outcome !== "action") {
    throw new Error(`pointer on ${key} produced no action`);
  }
  return result.value.action;
}

function* keyAction(
  presenter: Presenter,
  state: ReplState,
  model: ReplModel,
  size: ReplTerminalSize,
  live: ReplLive,
  key: string,
): Operation<ReplAction> {
  const revealed = reduceRepl(state, { kind: "reveal", key }, model, live).state;
  yield* presenter.commit(viewOf(revealed, model, size, live, key));
  const result = yield* presenter.tree.dispatch({ kind: "key", key: "Enter" });
  if (!result.ok || result.value.outcome !== "action") {
    throw new Error(`Enter on ${key} produced no action`);
  }
  return result.value.action;
}

function assertRailBounds(observed: Observed, size: ReplTerminalSize): void {
  const map = observed.regionOf("box:history:map");
  if (map === undefined) {
    throw new Error("box:history:map was not measured");
  }
  const railKeys = observed.keys.filter((key) => key.startsWith("rail:"));
  expect(railKeys.length).toBeGreaterThan(0);
  for (const key of railKeys) {
    const bounds = observed.boundsOf(key);
    expect(bounds).toBeDefined();
    if (bounds !== undefined) {
      expect(bounds.y).toBe(size.rows - 1);
      expect(bounds.height).toBe(1);
      expect(bounds.x).toBeGreaterThanOrEqual(map.x);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(map.x + map.width);
    }
  }
}

describe("Inline History navigation and pagination", () => {
  it("reaches every older range through ‹ by pointer and keyboard at 72x20 without overflowing", function* () {
    const model = yield* manyEntries(155);
    const presenter = yield* usePresenter(NARROW);
    const closed = initialState("inline-history-older-ranges");
    const first = yield* presenter.commit(viewOf(closed, model, NARROW));

    const openRanges = yield* pointerAction(presenter, first, "footer:history");
    let ranges = reduceRepl(closed, openRanges, model, LIVE_SETTLED).state;
    let rangesFrame = yield* presenter.commit(viewOf(ranges, model, NARROW));
    const seen: string[] = [];
    for (;;) {
      assertRailBounds(rangesFrame, NARROW);
      expect(rangesFrame.keys).not.toContain("rail:positions");
      const shown = rangesFrame.keys.filter((key) => key.startsWith("rail:range:"));
      expect(shown.length).toBeGreaterThan(0);
      seen.push(...shown);
      if (!rangesFrame.keys.includes("rail:older")) {
        break;
      }
      const olderByPointer = yield* pointerAction(presenter, rangesFrame, "rail:older");
      const olderByKey = yield* keyAction(
        presenter,
        ranges,
        model,
        NARROW,
        LIVE_SETTLED,
        "rail:older",
      );
      expect(olderByKey).toEqual(olderByPointer);
      // The older page begins with the first range this one left out.
      const omitted = Number(shown.at(-1)?.slice("rail:range:".length)) - 10;
      ranges = reduceRepl(ranges, olderByPointer, model, LIVE_SETTLED).state;
      expect(ranges.restore).toEqual({ kind: "reveal", key: `rail:range:${omitted}` });
      rangesFrame = yield* presenter.commit(viewOf(ranges, model, NARROW));
      expect(rangesFrame.keys.find((key) => key.startsWith("rail:range:"))).toBe(
        `rail:range:${omitted}`,
      );
    }
    expect(seen).toEqual(Array.from({ length: 16 }, (_, at) => `rail:range:${155 - at * 10}`));

    const openBand = yield* pointerAction(presenter, rangesFrame, "rail:range:5");
    const bandState = reduceRepl(ranges, openBand, model, LIVE_SETTLED).state;
    const bandFrame = yield* presenter.commit(viewOf(bandState, model, NARROW));
    assertRailBounds(bandFrame, NARROW);
    expect(bandFrame.keys).toContain("rail:round:1");
    expect(bandFrame.keys).toContain("rail:round:5");

    const chooseOne = yield* pointerAction(presenter, bandFrame, "rail:round:1");
    const selected = reduceRepl(bandState, chooseOne, model, LIVE_SETTLED).state;
    expect(selected.route.scopes).toEqual(["entry-1"]);
    expect(selected.route.tab).toBe("output");
    expect(selected.historyLevel).toEqual({ level: "steps", end: 5, order: 1 });
  });

  it("paginates overflowing round chips through ‹ and › by pointer and keyboard at 72x20", function* () {
    const model = yield* manyEntries(10);
    const presenter = yield* usePresenter(NARROW);
    const closed = initialState("inline-history-chip-pager");
    const initial = yield* presenter.commit(viewOf(closed, model, NARROW, LIVE_PAUSED));

    const openRanges = yield* pointerAction(presenter, initial, "footer:history");
    const ranges = reduceRepl(closed, openRanges, model, LIVE_PAUSED).state;
    const rangesFrame = yield* presenter.commit(viewOf(ranges, model, NARROW, LIVE_PAUSED));
    assertRailBounds(rangesFrame, NARROW);

    const openBand = yield* pointerAction(presenter, rangesFrame, "rail:range:10");
    const lastPage = reduceRepl(ranges, openBand, model, LIVE_PAUSED).state;
    const lastPageFrame = yield* presenter.commit(viewOf(lastPage, model, NARROW, LIVE_PAUSED));
    assertRailBounds(lastPageFrame, NARROW);

    expect(lastPageFrame.keys).toContain("rail:page:‹");
    expect(lastPageFrame.keys).toContain("rail:round:10");
    expect(lastPageFrame.keys).not.toContain("rail:round:1");

    const prevByPointer = yield* pointerAction(presenter, lastPageFrame, "rail:page:‹");
    const prevByKey = yield* keyAction(
      presenter,
      lastPage,
      model,
      NARROW,
      LIVE_PAUSED,
      "rail:page:‹",
    );
    expect(prevByKey).toEqual(prevByPointer);

    const firstPage = reduceRepl(lastPage, prevByPointer, model, LIVE_PAUSED).state;
    const firstPageFrame = yield* presenter.commit(viewOf(firstPage, model, NARROW, LIVE_PAUSED));
    assertRailBounds(firstPageFrame, NARROW);
    expect(firstPageFrame.keys).toContain("rail:round:1");
    expect(firstPageFrame.keys).toContain("rail:page:›");
    expect(firstPageFrame.keys).not.toContain("rail:round:10");

    const selectOne = yield* pointerAction(presenter, firstPageFrame, "rail:round:1");
    const selected = reduceRepl(firstPage, selectOne, model, LIVE_PAUSED).state;
    expect(selected.route.scopes).toEqual(["entry-1"]);
    expect(selected.route.tab).toBe("output");

    const nextByPointer = yield* pointerAction(presenter, firstPageFrame, "rail:page:›");
    const returnedPage = reduceRepl(firstPage, nextByPointer, model, LIVE_PAUSED).state;
    const returnedFrame = yield* presenter.commit(viewOf(returnedPage, model, NARROW, LIVE_PAUSED));
    assertRailBounds(returnedFrame, NARROW);
    expect(returnedFrame.keys).toContain("rail:round:10");
  });

  it("paginates overflowing steps through › and ‹ and matches entries by order", function* () {
    const base = yield* manyEntries(14);
    const target = base.entries[13];
    const fileRecords: ReplRecord[] = Array.from({ length: 10 }, (_, index) => ({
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
    const steppedEntry = Object.freeze({
      ...target,
      records: Object.freeze([...target.records, ...fileRecords]),
    });
    // Non-contiguous entry slice: order 14 sits at index 0.
    const nonContiguous: ReplModel = Object.freeze({
      ...base,
      entries: Object.freeze([steppedEntry]),
    });

    const closed = initialState("inline-history-step-pager");
    const opened = reduceRepl(
      closed,
      { kind: "history-round", entry: steppedEntry.key, order: 14, end: 20 },
      nonContiguous,
      LIVE_SETTLED,
    ).state;
    expect(opened.historyLevel).toEqual({ level: "steps", end: 20, order: 14 });
    expect(opened.restore).toEqual({ kind: "reveal", key: "footer:history" });

    const presenter = yield* usePresenter(NARROW);
    const pageOneFrame = yield* presenter.commit(viewOf(opened, nonContiguous, NARROW));
    assertRailBounds(pageOneFrame, NARROW);
    expect(pageOneFrame.keys).toContain(`rail:step:${steppedEntry.scope.marker}`);
    expect(pageOneFrame.keys).toContain("rail:page:›");
    expect(pageOneFrame.keys).not.toContain("rail:step:file-step-10");

    const nextPage = yield* pointerAction(presenter, pageOneFrame, "rail:page:›");
    const pageTwo = reduceRepl(opened, nextPage, nonContiguous, LIVE_SETTLED).state;
    const pageTwoFrame = yield* presenter.commit(viewOf(pageTwo, nonContiguous, NARROW));
    assertRailBounds(pageTwoFrame, NARROW);
    expect(pageTwoFrame.keys).toContain("rail:page:‹");
    expect(pageTwoFrame.keys).toContain("rail:step:file-step-10");

    const openStep = yield* pointerAction(presenter, pageTwoFrame, "rail:step:file-step-10");
    const inspected = reduceRepl(pageTwo, openStep, nonContiguous, LIVE_SETTLED).state;
    expect(inspected.route.step).toBe("file-step-10");

    const backPage = yield* pointerAction(presenter, pageTwoFrame, "rail:page:‹");
    const returned = reduceRepl(pageTwo, backPage, nonContiguous, LIVE_SETTLED).state;
    const returnedFrame = yield* presenter.commit(viewOf(returned, nonContiguous, NARROW));
    assertRailBounds(returnedFrame, NARROW);
    expect(returnedFrame.keys).toContain(`rail:step:${steppedEntry.scope.marker}`);
  });

  it("returns through [live] to the head's newest Round and keeps focus on [live]", function* () {
    const model = yield* manyEntries(3);
    const prefix = yield* manyEntries(1);
    const base = initialState("inline-history-live");
    const frozen: ReplState = {
      ...base,
      route: Object.freeze({
        ...base.route,
        scopes: Object.freeze(["entry-1"]),
        tab: "output" as const,
        at: model.checkpoints[0].marker,
      }),
    };
    const presenter = yield* usePresenter(NARROW);
    // The control carries the head's newest Round, so a reducer handed a
    // prefix that ends before it still opens that Round.
    const head: ReplState = { ...frozen, route: Object.freeze({ ...frozen.route, at: undefined }) };
    const headFrame = yield* presenter.commit(
      viewOf(head, model, NARROW, LIVE_SETTLED, "footer:live"),
    );
    const live = yield* pointerAction(presenter, headFrame, "footer:live");
    expect(live).toEqual({ kind: "go-live", round: { entry: "entry-3", settled: true } });
    const returned = reduceRepl(frozen, live, prefix, LIVE_SETTLED).state;
    expect(returned.route.at).toBeUndefined();
    expect(returned.route.scopes).toEqual(["entry-3"]);
    expect(returned.route.tab).toBe("output");
    expect(returned.restore).toEqual({ kind: "focus", key: "footer:live" });

    // At the head, `[live]` stays while it holds focus and goes once it does not.
    const claimed = yield* presenter.commit(viewOf(returned, model, NARROW));
    expect(claimed.keys).toContain("footer:live");
    const spent: ReplState = { ...returned, restore: undefined };
    const held = yield* presenter.commit(viewOf(spent, model, NARROW, LIVE_SETTLED, "footer:live"));
    expect(held.keys).toContain("footer:live");
    const left = yield* presenter.commit(
      viewOf(spent, model, NARROW, LIVE_SETTLED, "footer:history"),
    );
    expect(left.keys).not.toContain("footer:live");

    // Without a Round to carry — the refusal's way back — the reading is kept
    // and nothing claims focus.
    const kept = reduceRepl(frozen, { kind: "go-live" }, prefix, LIVE_SETTLED).state;
    expect(kept.route.scopes).toEqual(["entry-1"]);
    expect(kept.restore).toEqual(frozen.restore);
  });
});
