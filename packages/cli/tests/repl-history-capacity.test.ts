/**
 * History opens over a long retained history without exhausting measurement (#1220).
 *
 * Opening History once measured a row per retained position, and a long
 * history at a tall window filled the engine's measured-word storage before
 * anything could be drawn. Inline History measures only what its one row
 * holds: ranges of ten Rounds, the chips of one range, or one Round's steps,
 * each placed inside the History map, with `‹` continuing to whatever the row
 * leaves out.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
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
import type { ReplModel } from "../src/repl/model.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { navigationOf } from "../src/repl/navigation.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { journalModel } from "./fixtures/repl/journals.ts";
import { usePresenter } from "./fixtures/repl/presentation.ts";
import type { Observed, Presenter } from "./fixtures/repl/presentation.ts";

const TALL: ReplTerminalSize = { columns: 316, rows: 120 };
const MEDIUM: ReplTerminalSize = { columns: 120, rows: 30 };
const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };
const ROUNDS = 155;
const LIVE: ReplLive = {
  output: "",
  question: undefined,
  expansion: "playing",
  pausable: false,
  running: false,
  agent: NO_AGENT,
  lifecycle: NO_LIFECYCLE,
};
/** Paused expansion: its Pause control shares the footer, so a range of chips needs pages. */
const PAUSED: ReplLive = { ...LIVE, expansion: "paused", pausable: true, running: true };

/** One hundred and fifty-five settled plain-text Rounds. */
function largeHistory(): Operation<ReplModel> {
  return journalModel(
    Array.from({ length: ROUNDS }, (_, at) => `Public history sample ${at + 1}.\n`),
  );
}

/** Every range a History of this many Rounds has, newest first. */
const RANGES = Array.from(
  { length: Math.ceil(ROUNDS / 10) },
  (_, at) => `rail:range:${ROUNDS - at * 10}`,
);

function viewOf(
  state: ReplState,
  model: ReplModel,
  size: ReplTerminalSize,
  focused?: string,
  live: ReplLive = LIVE,
): ReplView {
  const view = viewFor(state, model, live, size, focused, navigationOf(model.checkpoints, "live"));
  if (!view.ok) {
    throw view.error;
  }
  return withWorkspace(view.value, workspaceOf(model));
}

function focusedKey(presenter: Presenter): string | undefined {
  const node = presenter.tree.focused();
  return node === undefined ? undefined : presenter.tree.keyOf(node);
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
  key: string,
): Operation<ReplAction> {
  const revealed = reduceRepl(state, { kind: "reveal", key }, model, LIVE).state;
  yield* presenter.commit(viewOf(revealed, model, size, key));
  expect([key, focusedKey(presenter)]).toEqual([key, key]);
  const result = yield* presenter.tree.dispatch({ kind: "key", key: "Enter" });
  if (!result.ok || result.value.outcome !== "action") {
    throw new Error(`Enter on ${key} produced no action`);
  }
  return result.value.action;
}

/** The text drawn where one control landed. */
function labelOf(presenter: Presenter, observed: Observed, key: string): string {
  const bounds = observed.boundsOf(key);
  if (bounds === undefined) {
    throw new Error(`${key} was not drawn`);
  }
  return presenter.grid.textIn(bounds).join(" ").trim();
}

/** The rail's controls, each one row high on the footer row, side by side inside the map. */
function assertPlacedInMap(
  observed: Observed,
  size: ReplTerminalSize,
): readonly { readonly key: string; readonly x: number; readonly width: number }[] {
  const map = observed.regionOf("box:history:map");
  if (map === undefined) {
    throw new Error("box:history:map was not measured");
  }
  const rail = observed.keys.filter((key) => key.startsWith("rail:"));
  expect(rail.length).toBeGreaterThan(0);
  const placed = rail.map((key) => {
    const bounds = observed.boundsOf(key);
    if (bounds === undefined) {
      throw new Error(`${key} was mounted and not placed`);
    }
    expect([key, bounds.y, bounds.height]).toEqual([key, size.rows - 1, 1]);
    expect(bounds.x).toBeGreaterThanOrEqual(map.x);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(map.x + map.width);
    return { key, x: bounds.x, width: bounds.width };
  });
  // In the order they were described, none overlapping the next.
  for (const [at, one] of placed.slice(1).entries()) {
    expect(one.x).toBeGreaterThanOrEqual(placed[at].x + placed[at].width);
  }
  return placed;
}

/** Press the frame's own `History` control and reduce what it asked for. */
function* openRanges(
  presenter: Presenter,
  observed: Observed,
  state: ReplState,
  model: ReplModel,
): Operation<ReplState> {
  const bounds = observed.boundsOf("footer:history");
  if (bounds === undefined) {
    throw new Error("this frame drew no History control");
  }
  expect(presenter.grid.textIn(bounds).join(" ").trim()).toBe("History");
  expect(presenter.grid.styleAt(bounds.x + bounds.width - 1, bounds.y).background).toBe(
    REPL_PALETTE.buttonSurface,
  );
  const opened = reduceRepl(
    state,
    yield* pointerAction(presenter, observed, "footer:history"),
    model,
    LIVE,
  ).state;
  expect(opened.historyLevel).toEqual({ level: "ranges", end: ROUNDS });
  return opened;
}

describe("History over a long retained history", () => {
  it("H1: opens from its control at 316x120 with every range placed inside the map", function* () {
    const model = yield* largeHistory();
    expect(model.entries.length).toBe(ROUNDS);
    const presenter = yield* usePresenter(TALL);
    const closed = initialState("public-history-capacity");
    const first = yield* presenter.commit(viewOf(closed, model, TALL));
    expect(first.keys.filter((key) => key === "footer:history")).toHaveLength(1);
    expect(first.boundsOf("footer:history")?.x).toBe(0);
    const opened = yield* openRanges(presenter, first, closed, model);

    const drawn = yield* presenter.commit(viewOf(opened, model, TALL));
    const again = yield* presenter.commit(viewOf(opened, model, TALL));
    const placed = assertPlacedInMap(drawn, TALL);
    expect(again.keys).toEqual(drawn.keys);
    // A row this wide holds every range, newest first, each exactly once.
    expect(placed.map((one) => one.key)).toEqual(RANGES);
    expect(drawn.keys).not.toContain("rail:older");
    expect(labelOf(presenter, drawn, RANGES[0])).toBe("146–155");
    expect(labelOf(presenter, drawn, RANGES.at(-1) ?? "")).toBe("1–5");

    const original = model.checkpoints.map((one) => one.marker);
    const byKey = yield* keyAction(presenter, opened, model, TALL, "rail:range:5");
    const byPointer = yield* pointerAction(
      presenter,
      yield* presenter.commit(viewOf(opened, model, TALL)),
      "rail:range:5",
    );
    expect(byKey).toEqual(byPointer);
    const oldest = reduceRepl(opened, byPointer, model, LIVE).state;
    const chips = yield* presenter.commit(viewOf(oldest, model, TALL));
    expect(assertPlacedInMap(chips, TALL).map((one) => one.key)).toEqual(
      [1, 2, 3, 4, 5].map((order) => `rail:round:${order}`),
    );
    const chosen = reduceRepl(
      oldest,
      yield* pointerAction(presenter, chips, "rail:round:1"),
      model,
      LIVE,
    ).state;
    expect(chosen.route.scopes).toEqual(["entry-1"]);
    expect(chosen.route.at).toBeUndefined();
    expect(model.checkpoints.map((one) => one.marker)).toEqual(original);
    expect(presenter.renderer.engines()).toEqual({ measuring: 1, drawing: 1 });
  });

  for (const size of [TALL, MEDIUM]) {
    it(`walks ‹ to Round 1 meeting every range once at ${size.columns}x${size.rows}`, function* () {
      const model = yield* largeHistory();
      const presenter = yield* usePresenter(size);
      const closed = initialState("history-capacity-older");
      const first = yield* presenter.commit(viewOf(closed, model, size));
      let ranges = yield* openRanges(presenter, first, closed, model);
      let frame = yield* presenter.commit(viewOf(ranges, model, size));
      const seen: string[] = [];
      let pages = 0;
      for (;;) {
        assertPlacedInMap(frame, size);
        const shown = frame.keys.filter((key) => key.startsWith("rail:range:"));
        expect(shown.length).toBeGreaterThan(0);
        seen.push(...shown);
        pages += 1;
        if (!frame.keys.includes("rail:older")) {
          break;
        }
        const byPointer = yield* pointerAction(presenter, frame, "rail:older");
        const byKey = yield* keyAction(presenter, ranges, model, size, "rail:older");
        expect(byKey).toEqual(byPointer);
        ranges = reduceRepl(ranges, byPointer, model, LIVE).state;
        frame = yield* presenter.commit(viewOf(ranges, model, size));
      }
      expect(seen).toEqual(RANGES);
      // The tall row holds every range at once; the medium one needs ‹ to reach Round 1.
      expect(pages > 1).toBe(size === MEDIUM);
      const oldest = reduceRepl(
        ranges,
        yield* pointerAction(presenter, frame, "rail:range:5"),
        model,
        LIVE,
      ).state;
      const chips = yield* presenter.commit(viewOf(oldest, model, size));
      assertPlacedInMap(chips, size);
      const chosen = reduceRepl(
        oldest,
        yield* pointerAction(presenter, chips, "rail:round:1"),
        model,
        LIVE,
      ).state;
      expect(chosen.route.scopes).toEqual(["entry-1"]);
      expect(chosen.route.tab).toBe("output");
    });
  }

  for (const from of ["an older Round", "the head"] as const) {
    it(`keeps an older page of Round chips and its focus after a pointer selection from ${from}`, function* () {
      const model = yield* largeHistory();
      // From the head the footer has a Pause control and no `[live]`; once a
      // Round is chosen `[live]` joins it. From an older Round `[live]` is
      // there throughout, so the row the chips share keeps one width.
      const live = from === "the head" ? PAUSED : LIVE;
      const presenter = yield* usePresenter(NARROW);
      const commit = (state: ReplState) =>
        presenter.commit(viewOf(state, model, NARROW, undefined, live));
      const reduce = (state: ReplState, action: ReplAction) =>
        reduceRepl(state, action, model, live).state;
      let start = initialState("history-round-alignment");
      if (from === "an older Round") {
        start = reduce(start, { kind: "history-round", entry: "entry-150", order: 150, end: 155 });
        expect(start.route.scopes).toEqual(["entry-150"]);
      }
      const ranges = reduce(start, { kind: "history-level", level: "ranges", end: ROUNDS });
      const rangeFrame = yield* commit(ranges);
      expect(rangeFrame.keys.includes("footer:live")).toBe(from === "an older Round");
      const olderRange = rangeFrame.keys.filter((key) => key.startsWith("rail:range:"))[1];
      expect(olderRange).toBe("rail:range:145");
      let chips = reduce(ranges, yield* pointerAction(presenter, rangeFrame, olderRange));
      let before = yield* commit(chips);
      // The range's chips do not fit one row; it opens on the page holding its
      // newest Round, so turn back to the page before it.
      expect(before.keys).toContain("rail:page:‹");
      chips = reduce(chips, yield* pointerAction(presenter, before, "rail:page:‹"));
      before = yield* commit(chips);
      expect(before.keys).toContain("rail:page:›");
      const page = assertPlacedInMap(before, NARROW).filter((one) =>
        one.key.startsWith("rail:round:"),
      );
      expect(page.length).toBeGreaterThan(1);
      const target = page[page.length - 1].key;
      const order = Number(target.slice("rail:round:".length));
      expect(order).toBeLessThan(145);
      expect(page.map((one) => one.key)).not.toContain("rail:round:145");

      const selected = reduce(chips, yield* pointerAction(presenter, before, target));
      expect(selected.route.scopes).toEqual([`entry-${order}`]);
      expect(selected.historyLevel).toEqual({ level: "steps", end: 145, order });
      const reading = yield* commit(selected);
      expect(labelOf(presenter, reading, "footer:history")).toBe(`Round ${order}`);
      expect(reading.keys).toContain("footer:live");

      // Back to the chips the Round was chosen from, with focus on the chip
      // that was chosen.
      const back = reduce(selected, yield* pointerAction(presenter, reading, "footer:history"));
      expect(back.restore).toEqual({ kind: "reveal", key: target });
      const after = yield* commit(back);
      expect(focusedKey(presenter)).toBe(target);
      const returned = assertPlacedInMap(after, NARROW).filter((one) =>
        one.key.startsWith("rail:round:"),
      );
      expect(returned.map((one) => one.key)).toContain(target);
      if (from === "an older Round") {
        // The same page in the same places.
        expect(returned).toEqual(page);
      }
    });
  }

  it("H4: restores the opened ranges fresh after focus moves, a close and a resize", function* () {
    const model = yield* largeHistory();
    const closed = initialState("public-history-capacity");
    const opened = reduceRepl(
      closed,
      { kind: "history-level", level: "ranges", end: ROUNDS },
      model,
      LIVE,
    ).state;
    const [first, second] = RANGES;
    const whole = (presenter: Presenter): readonly string[] =>
      presenter.grid.styledIn({ x: 0, y: 0, width: TALL.columns, height: TALL.rows });

    const incremental = yield* scoped(function* () {
      const presenter = yield* usePresenter(TALL);
      yield* presenter.commit(viewOf(closed, model, TALL));
      yield* presenter.commit(viewOf(opened, model, TALL));
      yield* presenter.commit(viewOf(opened, model, TALL, second));
      yield* presenter.commit(viewOf(opened, model, TALL, first));
      yield* presenter.commit(viewOf(closed, model, TALL));
      yield* presenter.commit(viewOf(opened, model, TALL));
      presenter.resize(NARROW);
      yield* presenter.commit(viewOf(opened, model, NARROW));
      presenter.resize(TALL);
      const last = yield* presenter.commit(viewOf(opened, model, TALL, first));
      expect(presenter.renderer.engines()).toEqual({ measuring: 1, drawing: 1 });
      return { cells: whole(presenter), keys: last.keys.toSorted() };
    });

    const fresh = yield* scoped(function* () {
      const presenter = yield* usePresenter(TALL);
      const last = yield* presenter.commit(viewOf(opened, model, TALL, first));
      return { cells: whole(presenter), keys: last.keys.toSorted() };
    });

    expect(incremental.keys).toContain(first);
    expect(incremental.cells).toEqual(fresh.cells);
    expect(incremental.keys).toEqual(fresh.keys);
  });
});
