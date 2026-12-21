/**
 * Choosing an older Round, and its recorded steps, through inline History.
 *
 * History has one chooser: the footer's `History` button opens ranges, a range
 * opens its Round chips, and a chip reads that Round and offers its recorded
 * steps. `[live]` is the way back from any older reading. Every frame here is
 * checked for the same agreement: what is drawn, what the pointer hits and what
 * keyboard focus can reach are the same set of controls, all inside the map.
 */

import { collect, inlineSource, useTempFileCompiler } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { describe, it } from "@executablemd/test-support/bdd";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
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
import { readQuestionForm } from "../src/repl/elicitation.ts";
import type { ReplQuestion } from "../src/repl/elicitation.ts";
import { EntrySegmentStream } from "../src/repl/entries.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import { entryInitialBindings, projectRepl } from "../src/repl/model.ts";
import type { ReplModel, ReplRecord } from "../src/repl/model.ts";
import { navigationOf, numbered } from "../src/repl/navigation.ts";
import type { ReplHistoryNavigation } from "../src/repl/navigation.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { emptyModel, projected } from "./fixtures/repl/journals.ts";
import { usePresenter } from "./fixtures/repl/presentation.ts";
import type { Observed, Presenter } from "./fixtures/repl/presentation.ts";

const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };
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

type Method = "pointer" | "keyboard";

/**
 * The journal of entries that really ran, and the model it projects.
 *
 * A source in `failing` is expected to end in an error, which its entry records
 * as its outcome; any other failure is the fixture's own and is raised.
 */
function* journal(
  sources: readonly string[],
  failing: readonly number[] = [],
): Operation<{ readonly events: readonly DurableEvent[]; readonly model: ReplModel }> {
  yield* useTempFileCompiler();
  const physical = new InMemoryStream();
  for (const [index, source] of sources.entries()) {
    const settled = yield* physical.readAll();
    const execution = yield* executeInstalled(
      { ...inlineSource(source), stream: new EntrySegmentStream(physical) },
      [],
      {
        initialBindings: settled.length === 0 ? {} : entryInitialBindings(projected(settled)),
      },
    );
    let failed = false;
    try {
      yield* collect(execution);
    } catch (error) {
      if (!failing.includes(index + 1)) {
        throw error;
      }
      failed = true;
    }
    expect([index + 1, failed]).toEqual([index + 1, failing.includes(index + 1)]);
  }
  const events = yield* physical.readAll();
  return { events, model: projected(events) };
}

function rounds(count: number): readonly string[] {
  return Array.from({ length: count }, (_, at) => `Sample round ${at + 1}.\n`);
}

/** The step marker this file gives the recorded read of one Round. */
function fileStep(order: number): string {
  return `file-step-${order}`;
}

/** The same model with one recorded File read in the Round of this order. */
function withFileRead(model: ReplModel, order: number): ReplModel {
  const read: ReplRecord = {
    marker: fileStep(order),
    type: "repl-repository-local",
    name: "file-read",
    status: "ok",
    position: undefined,
    prompt: undefined,
    agent: undefined,
    exec: undefined,
    fileRead: { path: `round-${order}.md`, lines: order },
  };
  return Object.freeze({
    ...model,
    entries: Object.freeze(
      model.entries.map((entry) =>
        entry.order === order
          ? Object.freeze({ ...entry, records: Object.freeze([...entry.records, read]) })
          : entry,
      ),
    ),
  });
}

/** Everything one frame is built from besides the state it reads. */
interface Scene {
  readonly presenter: Presenter;
  readonly model: ReplModel;
  readonly size: ReplTerminalSize;
  readonly live: ReplLive;
  readonly navigation: ReplHistoryNavigation;
}

function sceneOf(
  presenter: Presenter,
  model: ReplModel,
  size: ReplTerminalSize,
  live: ReplLive = LIVE_SETTLED,
  navigation: ReplHistoryNavigation = navigationOf(model.checkpoints, "settled"),
): Scene {
  return { presenter, model, size, live, navigation };
}

function viewOf(scene: Scene, state: ReplState, focused?: string): ReplView {
  const view = viewFor(state, scene.model, scene.live, scene.size, focused, scene.navigation);
  if (!view.ok) {
    throw view.error;
  }
  return withWorkspace(view.value, workspaceOf(scene.model));
}

function focusedKey(presenter: Presenter): string | undefined {
  const node = presenter.tree.focused();
  return node === undefined ? undefined : presenter.tree.keyOf(node);
}

function footerKey(key: string | undefined): key is string {
  return key !== undefined && (key.startsWith("rail:") || key.startsWith("footer:"));
}

/** Focus one control the way the frame's own reveal does, and return that frame. */
function* focusOn(scene: Scene, state: ReplState, key: string): Operation<ReplState> {
  const revealed = reduceRepl(state, { kind: "reveal", key }, scene.model, scene.live).state;
  yield* scene.presenter.commit(viewOf(scene, revealed, key));
  expect([key, focusedKey(scene.presenter)]).toEqual([key, key]);
  return revealed;
}

/**
 * Every footer and History control keyboard focus reaches along its row.
 *
 * The History region is horizontal, so the arrows walk it end to end; a stop
 * the walk reaches that is not a drawn target would be a dead stop, and a
 * target it never reaches would be unreachable by keyboard.
 */
function* focusWalk(scene: Scene, state: ReplState, start: string): Operation<readonly string[]> {
  yield* focusOn(scene, state, start);
  const { presenter } = scene;
  for (let press = 0; press < 200; press += 1) {
    const before = focusedKey(presenter);
    yield* presenter.tree.dispatch({ kind: "key", key: "ArrowLeft" });
    if (focusedKey(presenter) === before) {
      break;
    }
  }
  const walked: string[] = [];
  for (let press = 0; press < 200; press += 1) {
    const at = focusedKey(presenter);
    if (at !== undefined) {
      walked.push(at);
    }
    yield* presenter.tree.dispatch({ kind: "key", key: "ArrowRight" });
    if (focusedKey(presenter) === at) {
      break;
    }
  }
  return walked.filter(footerKey);
}

function assertRailBounds(observed: Observed, size: ReplTerminalSize): void {
  const map = observed.regionOf("box:history:map");
  if (map === undefined) {
    throw new Error("box:history:map was not measured");
  }
  for (const key of observed.keys.filter((one) => one.startsWith("rail:"))) {
    const bounds = observed.boundsOf(key);
    expect([key, bounds !== undefined]).toEqual([key, true]);
    if (bounds !== undefined) {
      expect([key, bounds.y, bounds.height]).toEqual([key, size.rows - 1, 1]);
      expect(bounds.x).toBeGreaterThanOrEqual(map.x);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(map.x + map.width);
    }
  }
}

interface Expected {
  readonly history: boolean;
  readonly live: boolean;
}

/**
 * Commit one state and check what every frame here must agree on.
 *
 * Returns the frame as committed again after the focus walk, so a pointer that
 * follows aims at the frame the tree is actually holding.
 */
function* frame(scene: Scene, state: ReplState, expected: Expected): Operation<Observed> {
  const { presenter, size } = scene;
  const observed = yield* presenter.commit(viewOf(scene, state));
  const rows = presenter.grid.rows();
  expect(rows.filter((row) => row.includes("Positions"))).toEqual([]);
  expect(observed.keys.filter((key) => /positions/i.test(key))).toEqual([]);
  expect(
    observed.keys.filter((key) => key.startsWith("drawer:") || key.startsWith("footer:top:")),
  ).toEqual([]);
  expect({
    history: observed.keys.includes("footer:history"),
    live: observed.keys.includes("footer:live"),
  }).toEqual(expected);
  expect(observed.keys).toContain("footer:exit");
  if (observed.keys.some((key) => key.startsWith("rail:"))) {
    assertRailBounds(observed, size);
  }

  const targeted = new Set(observed.targets.map((one) => one.node));
  const controls: string[] = [];
  for (const key of observed.keys.filter(footerKey)) {
    const node = observed.nodeOf(key);
    if (node === undefined || !targeted.has(node)) {
      continue;
    }
    controls.push(key);
    const bounds = observed.boundsOf(key);
    if (bounds === undefined) {
      throw new Error(`${key} is a target with no bounds`);
    }
    // Drawn, inside the screen, and what the pointer meets where it was drawn.
    expect([key, presenter.grid.blank(bounds)]).toEqual([key, false]);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.columns);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(size.rows);
    expect([key, observed.committed.rendered.map.at(bounds.x, bounds.y)]).toEqual([key, node]);
  }
  expect(controls.length).toBeGreaterThan(0);
  // From the control this frame claims focus for, where it claims one: focus
  // leaving `[live]` is what takes it away, so starting anywhere else would
  // walk a different frame.
  const claimed =
    state.restore !== undefined && "key" in state.restore ? state.restore.key : undefined;
  const start = claimed !== undefined && controls.includes(claimed) ? claimed : controls[0];
  const walked = yield* focusWalk(scene, state, start);
  expect(walked.toSorted()).toEqual(controls.toSorted());

  const again = yield* presenter.commit(viewOf(scene, state));
  expect(again.keys).toEqual(observed.keys);
  return again;
}

/**
 * What one control asks for, by the pointer or by Enter while it holds focus,
 * and the state it asks from: focusing by keyboard is itself a reduced reveal.
 */
function* requested(
  scene: Scene,
  observed: Observed,
  state: ReplState,
  key: string,
  method: Method,
): Operation<{ readonly action: ReplAction; readonly from: ReplState }> {
  if (method === "pointer") {
    const bounds = observed.boundsOf(key);
    if (bounds === undefined) {
      throw new Error(`expected mounted control ${key}`);
    }
    const result = yield* scene.presenter.tree.dispatch({
      kind: "pointer",
      target: observed.committed.rendered.map.at(bounds.x, bounds.y) ?? "",
      frame: observed.committed.rendered.tree,
    });
    if (!result.ok || result.value.outcome !== "action") {
      throw new Error(`pointer on ${key} produced no action`);
    }
    return { action: result.value.action, from: state };
  }
  const revealed = yield* focusOn(scene, state, key);
  const result = yield* scene.presenter.tree.dispatch({ kind: "key", key: "Enter" });
  if (!result.ok || result.value.outcome !== "action") {
    throw new Error(`Enter on ${key} produced no action`);
  }
  return { action: result.value.action, from: revealed };
}

/** The state one control's activation reduces to. */
function* activate(
  scene: Scene,
  observed: Observed,
  state: ReplState,
  key: string,
  method: Method,
): Operation<ReplState> {
  const { action, from } = yield* requested(scene, observed, state, key, method);
  return reduceRepl(from, action, scene.model, scene.live).state;
}

/** The text drawn where one control landed. */
function drawnLabel(presenter: Presenter, observed: Observed, key: string): string {
  const bounds = observed.boundsOf(key);
  if (bounds === undefined) {
    throw new Error(`${key} was not drawn`);
  }
  return presenter.grid.textIn(bounds).join(" ").trim();
}

/** Where one glyph was drawn inside one control, and the colour it was drawn in. */
function glyphIn(
  presenter: Presenter,
  observed: Observed,
  key: string,
  glyph: string,
): number | undefined {
  const bounds = observed.boundsOf(key);
  if (bounds === undefined) {
    throw new Error(`${key} was not drawn`);
  }
  const column = (presenter.grid.textIn(bounds)[0] ?? "").indexOf(glyph);
  if (column < 0) {
    throw new Error(`${key} drew no ${glyph}`);
  }
  return presenter.grid.styleAt(bounds.x + column, bounds.y).foreground;
}

/** A question the latest Round is waiting on, as the entry's own Elicit asks it. */
function pendingQuestion(): ReplQuestion {
  return {
    message: "Pending round",
    form: readQuestionForm({
      type: "object",
      properties: { value: { type: "string" } },
      required: ["value"],
      additionalProperties: false,
    }),
    submit: () => ({ kind: "invalid", issues: [] }),
  };
}

describe("History round controls", () => {
  for (const size of [WIDE, NARROW]) {
    for (const method of ["pointer", "keyboard"] as const) {
      it(`reads an older Round and its recorded step and returns through [live] by ${method} at ${size.columns}x${size.rows}`, function* () {
        const ran = yield* journal(rounds(4));
        const model = withFileRead(ran.model, 2);
        const presenter = yield* usePresenter(size);
        const scene = sceneOf(presenter, model, size);
        const newest = model.entries.at(-1)?.key;
        const older = model.entries[1];

        let state = initialState("history-rounds-older");
        let observed = yield* frame(scene, state, { history: true, live: false });
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("History");

        state = yield* activate(scene, observed, state, "footer:history", method);
        expect(state.historyLevel?.level).toBe("ranges");
        observed = yield* frame(scene, state, { history: true, live: false });
        expect(observed.keys).toContain("rail:range:4");

        state = yield* activate(scene, observed, state, "rail:range:4", method);
        expect(state.historyLevel?.level).toBe("rounds");
        observed = yield* frame(scene, state, { history: true, live: false });
        for (const order of [1, 2, 3, 4]) {
          expect(observed.keys).toContain(`rail:round:${order}`);
        }

        state = yield* activate(scene, observed, state, "rail:round:2", method);
        expect(state.route.scopes).toEqual([older.key]);
        expect(state.route.tab).toBe("output");
        expect(state.route.at).toBeUndefined();
        expect(state.historyLevel).toEqual({ level: "steps", end: 4, order: 2 });
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("Round 2");
        expect(observed.keys).toContain(`rail:step:${fileStep(2)}`);

        state = yield* activate(scene, observed, state, `rail:step:${fileStep(2)}`, method);
        expect(state.route.step).toBe(fileStep(2));
        expect(state.route.scopes).toEqual([older.key]);
        expect(state.route.at).toBeUndefined();
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("Round 2");

        state = yield* activate(scene, observed, state, "footer:live", method);
        expect(state.route.at).toBeUndefined();
        expect(state.route.scopes).toEqual([newest]);
        expect(state.route.tab).toBe("output");
        expect(state.restore).toEqual({ kind: "focus", key: "footer:live" });
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("History");
      });
    }
  }

  it("keeps the inert map and offers [live] on a frozen position, by pointer and keyboard", function* () {
    const ran = yield* journal(rounds(4));
    const model = ran.model;
    const outcome = model.entries[1].checkpoints.findLast((point) => point.kind === "terminal");
    if (outcome === undefined) {
      throw new Error("Round 2 retained no outcome");
    }
    expect(model.checkpoints.map((one) => one.marker)).toContain(outcome.marker);
    const prefix = projectRepl(ran.events, outcome.marker);
    if (!prefix.ok) {
      throw prefix.error;
    }
    expect(prefix.value.entries.map((one) => one.order)).toEqual([1, 2]);
    const base = initialState("history-rounds-frozen");
    const frozen: ReplState = {
      ...base,
      route: Object.freeze({
        ...base.route,
        scopes: Object.freeze([model.entries[1].key]),
        tab: "output" as const,
        at: outcome.marker,
        inspect: true,
      }),
    };
    for (const size of [WIDE, NARROW]) {
      for (const method of ["pointer", "keyboard"] as const) {
        const presenter = yield* usePresenter(size);
        // The prefix is what a frozen session reads; the navigation is the whole file's.
        const scene = sceneOf(
          presenter,
          prefix.value,
          size,
          LIVE_SETTLED,
          navigationOf(model.checkpoints, "settled"),
        );
        const observed = yield* frame(scene, frozen, { history: false, live: true });
        const map = observed.regionOf("box:history:map");
        if (map === undefined) {
          throw new Error("a frozen reading drew no History map");
        }
        expect(presenter.grid.textIn(map).join(" ")).toContain("reading earlier");
        expect(observed.keys.filter((key) => key.startsWith("rail:"))).toEqual([]);
        const { action: live } = yield* requested(scene, observed, frozen, "footer:live", method);
        expect(live).toEqual({ kind: "go-live", round: { entry: "entry-4", settled: true } });
        const returned = reduceRepl(frozen, live, prefix.value, LIVE_SETTLED).state;
        expect(returned.route.at).toBeUndefined();
        expect(returned.route.scopes).toEqual(["entry-4"]);
      }
    }
  });

  it("offers a focus-only History launcher on an empty execution and none under an open modal", function* () {
    const empty = yield* emptyModel();
    const settled = (yield* journal(rounds(3))).model;
    for (const size of [WIDE, NARROW]) {
      const presenter = yield* usePresenter(size);
      const nothing = sceneOf(presenter, empty, size);
      const fresh = initialState("history-rounds-empty");
      const blank = yield* presenter.commit(viewOf(nothing, fresh));
      // A place for focus with nothing to open: no map beside it, and Enter only
      // keeps focus where it is.
      expect(blank.keys).toContain("footer:history");
      expect(blank.keys.filter((key) => key.startsWith("rail:"))).toEqual([]);
      yield* focusOn(nothing, fresh, "footer:history");
      const entered = yield* presenter.tree.dispatch({ kind: "key", key: "Enter" });
      expect(entered.ok && entered.value.outcome === "action" && entered.value.action).toEqual({
        kind: "reveal",
        key: "footer:history",
      });
      expect(blank.keys).toContain("footer:exit");
      expect(presenter.grid.rows().filter((row) => row.includes("Positions"))).toEqual([]);

      const scene = sceneOf(presenter, settled, size);
      const head = initialState("history-rounds-modal");
      const before = yield* presenter.commit(viewOf(scene, head));
      expect(before.keys).toContain("footer:history");
      const catalog = reduceRepl(head, { kind: "open-catalog" }, settled, LIVE_SETTLED).state;
      expect(catalog.catalog).toBe(true);
      const covered = yield* presenter.commit(viewOf(scene, catalog));
      expect(covered.keys).not.toContain("footer:history");
      expect(covered.keys.filter((key) => key.startsWith("rail:"))).toEqual([]);
      expect(covered.keys).toContain("footer:exit");
      const exit = covered.nodeOf("footer:exit");
      expect(covered.targets.some((one) => one.node === exit)).toBe(true);
      yield* focusOn(scene, catalog, "footer:exit");

      // A live question's drawer covers the screen the same way.
      const asking = sceneOf(presenter, settled, size, {
        ...LIVE_SETTLED,
        running: true,
        question: pendingQuestion(),
      });
      const waiting = yield* presenter.commit(viewOf(asking, head));
      expect(waiting.keys).toContain("footer:history");
      expect(waiting.keys).toContain("footer:asked");
      const question = reduceRepl(
        head,
        { kind: "open-drawer", drawer: { kind: "live-elicit" } },
        settled,
        asking.live,
      ).state;
      const answering = yield* presenter.commit(viewOf(asking, question));
      expect(answering.keys).not.toContain("footer:history");
      expect(answering.keys).toContain("footer:exit");
      expect(presenter.grid.rows().filter((row) => row.includes("Positions"))).toEqual([]);
    }
  });

  it("selects a Round's own admission and outcome markers as its source and return steps", function* () {
    const ran = yield* journal(rounds(3));
    const model = withFileRead(ran.model, 2);
    const original = model.checkpoints.map((one) => one.marker);
    const navigation = navigationOf(model.checkpoints, "settled");
    const points = numbered(navigation).filter((one) => one.entry === 2);
    const admission = points.find((one) => one.point.kind === "entry")?.point.marker;
    const outcome = points.findLast((one) => one.point.kind === "terminal")?.point.marker;
    if (admission === undefined || outcome === undefined) {
      throw new Error("Round 2 has no admission or outcome position");
    }
    for (const method of ["pointer", "keyboard"] as const) {
      const presenter = yield* usePresenter(WIDE);
      const scene = sceneOf(presenter, model, WIDE, LIVE_SETTLED, navigation);
      const opened = reduceRepl(
        initialState("history-rounds-identity"),
        { kind: "history-round", entry: model.entries[1].key, order: 2, end: 3 },
        model,
        LIVE_SETTLED,
      ).state;
      const observed = yield* frame(scene, opened, { history: true, live: true });
      const steps = observed.keys.filter((key) => key.startsWith("rail:step:"));
      expect(steps).toEqual([
        `rail:step:${admission}`,
        `rail:step:${fileStep(2)}`,
        `rail:step:${outcome}`,
      ]);
      for (const marker of [admission, outcome]) {
        const current = yield* presenter.commit(viewOf(scene, opened));
        const chosen = yield* activate(scene, current, opened, `rail:step:${marker}`, method);
        expect(chosen.route.step).toBe(marker);
        expect(chosen.route.at).toBeUndefined();
      }
    }
    expect(model.checkpoints.map((one) => one.marker)).toEqual(original);
  });

  it("draws a failed Round's glyph on its inline chip in the failure colour at 72x20", function* () {
    const ran = yield* journal(
      [
        "Sample round 1.\n",
        '```js eval\nthrow new Error("glyph failure");\n```\n',
        "Sample round 3.\n",
      ],
      [2],
    );
    const model = ran.model;
    expect(model.entries[1].terminal?.status).toBe("err");
    const presenter = yield* usePresenter(NARROW);
    const scene = sceneOf(presenter, model, NARROW);
    const ranges = reduceRepl(
      initialState("history-rounds-failure"),
      { kind: "history-level", level: "rounds", end: 3 },
      model,
      LIVE_SETTLED,
    ).state;
    const observed = yield* frame(scene, ranges, { history: true, live: false });
    expect(drawnLabel(presenter, observed, "rail:round:2")).toBe("2 ×");
    expect(drawnLabel(presenter, observed, "rail:round:2")).not.toMatch(/failed/i);
    expect(glyphIn(presenter, observed, "rail:round:2", "×")).toBe(REPL_PALETTE.failure);
    expect(glyphIn(presenter, observed, "rail:round:1", "✓")).toBe(REPL_PALETTE.success);
    // Focus on the chip does not change what its glyph says.
    yield* focusOn(scene, ranges, "rail:round:2");
    expect(glyphIn(presenter, observed, "rail:round:2", "×")).toBe(REPL_PALETTE.failure);
  });

  it("shows no outcome for an unfinished latest Round awaiting an answer", function* () {
    const ran = yield* journal(rounds(3));
    // The file ends inside Round 3: everything up to its last event, short of its close.
    const complete = ran.model.entries.length;
    let unfinished: ReplModel | undefined;
    for (let end = ran.events.length - 1; end > 0 && unfinished === undefined; end -= 1) {
      const cut = projectRepl(ran.events.slice(0, end));
      if (
        cut.ok &&
        cut.value.entries.length === complete &&
        cut.value.entries.at(-1)?.terminal === undefined
      ) {
        unfinished = cut.value;
      }
    }
    if (unfinished === undefined) {
      throw new Error("no prefix of this file ends inside its last Round");
    }
    const model = withFileRead(withFileRead(unfinished, 2), 3);
    const live: ReplLive = { ...LIVE_SETTLED, running: true, question: pendingQuestion() };
    for (const size of [WIDE, NARROW]) {
      const presenter = yield* usePresenter(size);
      const scene = sceneOf(presenter, model, size, live, navigationOf(model.checkpoints, "live"));
      const chips = reduceRepl(
        initialState("history-rounds-unfinished"),
        { kind: "history-level", level: "rounds", end: 3 },
        model,
        live,
      ).state;
      const observed = yield* frame(scene, chips, { history: true, live: false });
      expect(observed.keys).toContain("footer:asked");
      expect(drawnLabel(presenter, observed, "rail:round:3")).toBe("3 ●");
      expect(drawnLabel(presenter, observed, "rail:round:3")).not.toMatch(/running|active/i);
      expect(glyphIn(presenter, observed, "rail:round:3", "●")).toBe(REPL_PALETTE.lifecycleActive);
      expect(glyphIn(presenter, observed, "rail:round:2", "✓")).toBe(REPL_PALETTE.success);

      // The settled Round's steps end in its outcome; the waiting Round's have none.
      const terminal = (order: number) =>
        model.entries[order - 1].checkpoints.findLast((point) => point.kind === "terminal");
      expect(terminal(3)).toBeUndefined();
      const settled = reduceRepl(
        chips,
        { kind: "history-round", entry: model.entries[1].key, order: 2, end: 3 },
        model,
        live,
      ).state;
      const settledSteps = (yield* frame(scene, settled, {
        history: true,
        live: true,
      })).keys.filter((key) => key.startsWith("rail:step:"));
      expect(settledSteps.at(-1)).toBe(`rail:step:${terminal(2)?.marker}`);
      const waiting = reduceRepl(
        chips,
        { kind: "history-round", entry: model.entries[2].key, order: 3, end: 3 },
        model,
        live,
      ).state;
      const waitingFrame = yield* frame(scene, waiting, { history: true, live: false });
      expect(waitingFrame.keys.filter((key) => key.startsWith("rail:step:"))).toEqual([
        `rail:step:${model.entries[2].scope.marker}`,
        `rail:step:${fileStep(3)}`,
      ]);
      expect(waitingFrame.keys).toContain("footer:asked");
    }
  });
});
