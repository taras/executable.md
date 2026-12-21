/**
 * History opens over a long retained history without exhausting measurement (#1220).
 *
 * Opening History once measured a row per retained position, and a long
 * history at a tall window filled the engine's measured-word storage before
 * anything could be drawn. Inline History measures only what its one row
 * holds: one page of Round numbers placed inside the History map, with `‹` and
 * `›` turning to the pages either side of it.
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

/** One hundred and fifty-five settled plain-text Rounds. */
function largeHistory(): Operation<ReplModel> {
  return journalModel(
    Array.from({ length: ROUNDS }, (_, at) => `Public history sample ${at + 1}.\n`),
  );
}

/** Every Round History offers numbers for: all but the newest, which is Live. */
const EARLIER = Array.from({ length: ROUNDS - 1 }, (_, at) => at + 1);

function numbersOf(placed: readonly { readonly key: string }[]): number[] {
  return placed
    .filter((one) => one.key.startsWith("rail:round:"))
    .map((one) => Number(one.key.slice("rail:round:".length)));
}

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
  pressed: "Enter" | "ArrowLeft" = "Enter",
): Operation<ReplAction> {
  const revealed = reduceRepl(state, { kind: "reveal", key }, model, LIVE).state;
  yield* presenter.commit(viewOf(revealed, model, size, key));
  expect([key, focusedKey(presenter)]).toEqual([key, key]);
  const result = yield* presenter.tree.dispatch({ kind: "key", key: pressed });
  if (!result.ok || result.value.outcome !== "action") {
    throw new Error(`${pressed} on ${key} produced no action`);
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

describe("History over a long retained history", () => {
  it("H1: draws one page of numbers inside the map at 316x120 and reaches Round 1", function* () {
    const model = yield* largeHistory();
    expect(model.entries.length).toBe(ROUNDS);
    const presenter = yield* usePresenter(TALL);
    const closed = initialState("public-history-capacity");
    const first = yield* presenter.commit(viewOf(closed, model, TALL));
    const again = yield* presenter.commit(viewOf(closed, model, TALL));
    expect(first.keys.filter((key) => key === "footer:history")).toHaveLength(1);
    const heading = first.boundsOf("footer:history");
    if (heading === undefined) {
      throw new Error("this frame drew no History control");
    }
    expect(heading.x).toBe(0);
    // Nobody has chosen a Round at the head, so the heading still says History.
    expect(presenter.grid.textIn(heading).join(" ").trim()).toBe("History");
    expect(presenter.grid.styleAt(heading.x + heading.width - 1, heading.y).background).toBe(
      REPL_PALETTE.buttonSurface,
    );
    const placed = assertPlacedInMap(again, TALL);
    expect(again.keys).toEqual(first.keys);
    // Only the newest page is mounted, ending at the Round before Live.
    const shown = numbersOf(placed);
    expect(shown.at(-1)).toBe(ROUNDS - 1);
    expect(shown.length).toBeLessThan(ROUNDS - 1);
    expect(labelOf(presenter, again, `rail:round:${ROUNDS - 1}`)).toBe(`${ROUNDS - 1} ✓`);
    expect(again.keys).toContain("rail:older");

    const original = model.checkpoints.map((one) => one.marker);
    let state = closed;
    let frame = again;
    while (frame.keys.includes("rail:older")) {
      state = reduceRepl(
        state,
        yield* pointerAction(presenter, frame, "rail:older"),
        model,
        LIVE,
      ).state;
      frame = yield* presenter.commit(viewOf(state, model, TALL));
      assertPlacedInMap(frame, TALL);
    }
    const byKey = yield* keyAction(presenter, state, model, TALL, "rail:round:1");
    const byPointer = yield* pointerAction(
      presenter,
      yield* presenter.commit(viewOf(state, model, TALL)),
      "rail:round:1",
    );
    expect(byKey).toEqual(byPointer);
    const chosen = reduceRepl(state, byPointer, model, LIVE).state;
    expect(chosen.route.scopes).toEqual(["entry-1"]);
    expect(chosen.route.tab).toBe("source");
    expect(chosen.route.at).toBeUndefined();
    expect(model.checkpoints.map((one) => one.marker)).toEqual(original);
    expect(presenter.renderer.engines()).toEqual({ measuring: 1, drawing: 1 });
  });

  for (const size of [TALL, MEDIUM]) {
    it(`walks ‹ to Round 1 meeting every number once at ${size.columns}x${size.rows}`, function* () {
      const model = yield* largeHistory();
      const presenter = yield* usePresenter(size);
      let state = initialState("history-capacity-older");
      let frame = yield* presenter.commit(viewOf(state, model, size));
      const seen: number[] = [];
      for (;;) {
        const shown = numbersOf(assertPlacedInMap(frame, size));
        expect(shown.length).toBeGreaterThan(0);
        seen.unshift(...shown);
        if (!frame.keys.includes("rail:older")) {
          break;
        }
        // The pointer turns the page; the keyboard steps over its edge.
        const byPointer = yield* pointerAction(presenter, frame, "rail:older");
        const byKey = yield* keyAction(
          presenter,
          state,
          model,
          size,
          `rail:round:${shown[0]}`,
          "ArrowLeft",
        );
        expect(byKey).toEqual({ kind: "reveal", key: `rail:round:${(shown[0] ?? 0) - 1}` });
        state = reduceRepl(state, byPointer, model, LIVE).state;
        frame = yield* presenter.commit(viewOf(state, model, size));
      }
      expect(seen).toEqual(EARLIER);
      const chosen = reduceRepl(
        state,
        yield* pointerAction(presenter, frame, "rail:round:1"),
        model,
        LIVE,
      ).state;
      expect(chosen.route.scopes).toEqual(["entry-1"]);
      expect(chosen.route.tab).toBe("source");
    });
  }

  for (const from of ["an older Round", "the head"] as const) {
    it(`keeps an older page of numbers in place after a pointer selection from ${from}`, function* () {
      const model = yield* largeHistory();
      const presenter = yield* usePresenter(NARROW);
      const commit = (state: ReplState) => presenter.commit(viewOf(state, model, NARROW));
      const reduce = (state: ReplState, action: ReplAction) =>
        reduceRepl(state, action, model, LIVE).state;
      let start = initialState("history-round-alignment");
      if (from === "an older Round") {
        start = reduce(start, { kind: "history-round", entry: "entry-150", order: 150 });
        expect(start.route.scopes).toEqual(["entry-150"]);
      }
      const newest = yield* commit(start);
      // Live is there throughout, so the row the numbers share keeps one width.
      expect(newest.keys).toContain("footer:live");
      const paged = reduce(start, yield* pointerAction(presenter, newest, "rail:older"));
      const before = yield* commit(paged);
      expect(before.keys).toContain("rail:newer");
      const page = assertPlacedInMap(before, NARROW).filter((one) =>
        one.key.startsWith("rail:round:"),
      );
      expect(page.length).toBeGreaterThan(1);
      const target = page[page.length - 1].key;
      const order = Number(target.slice("rail:round:".length));
      expect(order).toBeLessThan(numbersOf(assertPlacedInMap(newest, NARROW))[0] ?? 0);

      const selected = reduce(paged, yield* pointerAction(presenter, before, target));
      expect(selected.route.scopes).toEqual([`entry-${order}`]);
      expect(selected.restore).toEqual({ kind: "reveal", key: "footer:history" });
      const reading = yield* commit(selected);
      expect(focusedKey(presenter)).toBe("footer:history");
      expect(labelOf(presenter, reading, "footer:history")).toBe(`Round ${order}`);
      expect(reading.keys).toContain("footer:live");
      // The same page in the same places.
      expect(
        assertPlacedInMap(reading, NARROW).filter((one) => one.key.startsWith("rail:round:")),
      ).toEqual(page);
      // And Enter on the heading, where focus now is, opens its steps.
      expect(
        yield* keyAction(presenter, selected, model, NARROW, "footer:history", "Enter"),
      ).toEqual({ kind: "history-steps", entry: `entry-${order}`, open: true });
    });
  }

  it("H4: draws a browsed page fresh after focus moves, a close and a resize", function* () {
    const model = yield* largeHistory();
    const closed = initialState("public-history-capacity");
    const anchor = 100;
    const opened = reduceRepl(
      closed,
      { kind: "history-page", anchor, focus: `rail:round:${anchor}` },
      model,
      LIVE,
    ).state;
    const [first, second] = [`rail:round:${anchor}`, `rail:round:${anchor - 1}`];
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
    expect(incremental.keys).toContain(second);
    expect(incremental.cells).toEqual(fresh.cells);
    expect(incremental.keys).toEqual(fresh.keys);
  });
});
