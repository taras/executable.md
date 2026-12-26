/**
 * Choosing an older Round through the timeline, and opening saved addresses
 * inside one.
 *
 * The timeline has one chooser: the last row's Round numbers, one page of them
 * at a time. A number reads that Round's Source, and asks for nothing once it is
 * read; the newest number is the way back to the live reading from any older one. Every frame here is checked for the same
 * agreement: what is drawn, what the pointer hits and what keyboard focus can
 * reach are the same set of controls.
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
  stateFor,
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
import type { ReplModel, ReplRecord, ReplScope } from "../src/repl/model.ts";
import { navigationOf, numbered } from "../src/repl/navigation.ts";
import type { ReplHistoryNavigation } from "../src/repl/navigation.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { encodeLocation, resolveLocation } from "../src/repl/route.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { emptyModel, projected } from "./fixtures/repl/journals.ts";
import { frozenJournal, ownerRun } from "./fixtures/repl/source-ownership.ts";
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

function timelineKey(key: string | undefined): key is string {
  return key !== undefined && key.startsWith("rail:");
}

/** The number that stands for one entry. */
function numberOf(entry: { readonly order: number }): string {
  return `rail:round:${entry.order}`;
}

/** One arrow press, taking the reveal a control asks for the way the program does. */
function* press(
  scene: Scene,
  state: ReplState,
  key: "ArrowLeft" | "ArrowRight",
): Operation<ReplState> {
  const result = yield* scene.presenter.tree.dispatch({ kind: "key", key });
  if (result.ok && result.value.outcome === "action" && result.value.action.kind === "reveal") {
    return yield* focusOn(scene, state, result.value.action.key);
  }
  return state;
}

/** Focus one control the way the frame's own reveal does, and return that frame. */
function* focusOn(scene: Scene, state: ReplState, key: string): Operation<ReplState> {
  const revealed = reduceRepl(state, { kind: "reveal", key }, scene.model, scene.live).state;
  yield* scene.presenter.commit(viewOf(scene, revealed, key));
  expect([key, focusedKey(scene.presenter)]).toEqual([key, key]);
  return revealed;
}

/**
 * Every timeline control keyboard focus reaches along its row.
 *
 * The History region is horizontal, so the arrows walk it end to end; a stop
 * the walk reaches that is not a drawn target would be a dead stop, and a
 * target it never reaches would be unreachable by keyboard.
 */
function* focusWalk(scene: Scene, state: ReplState, start: string): Operation<readonly string[]> {
  let at = yield* focusOn(scene, state, start);
  const { presenter } = scene;
  for (let pressed = 0; pressed < 200; pressed += 1) {
    const before = focusedKey(presenter);
    at = yield* press(scene, at, "ArrowRight");
    if (focusedKey(presenter) === before) {
      break;
    }
  }
  const walked: string[] = [];
  for (let pressed = 0; pressed < 200; pressed += 1) {
    const here = focusedKey(presenter);
    if (here !== undefined) {
      walked.push(here);
    }
    at = yield* press(scene, at, "ArrowLeft");
    if (focusedKey(presenter) === here) {
      break;
    }
  }
  return walked.filter(timelineKey);
}

function assertRailBounds(observed: Observed, size: ReplTerminalSize): void {
  for (const key of observed.keys.filter((one) => one.startsWith("rail:"))) {
    const bounds = observed.boundsOf(key);
    expect([key, bounds !== undefined]).toEqual([key, true]);
    if (bounds !== undefined) {
      expect([key, bounds.y, bounds.height]).toEqual([key, size.rows - 1, 1]);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.columns);
    }
  }
}

/**
 * Commit one state and check what every frame here must agree on.
 *
 * Returns the frame as committed again after the focus walk, so a pointer that
 * follows aims at the frame the tree is actually holding.
 */
function* frame(scene: Scene, state: ReplState): Operation<Observed> {
  const { presenter, size } = scene;
  const observed = yield* presenter.commit(viewOf(scene, state));
  const rows = presenter.grid.rows();
  expect(rows.filter((row) => row.includes("Positions"))).toEqual([]);
  expect(observed.keys.filter((key) => /positions/i.test(key))).toEqual([]);
  expect(
    observed.keys.filter((key) => key.startsWith("drawer:") || key.startsWith("footer:top:")),
  ).toEqual([]);
  expect(observed.keys.filter((key) => /^footer:(?:history|live)$/.test(key))).toEqual([]);
  expect(observed.keys).toContain("identity:repl");
  // The newest number ends the row on every page and every reading.
  const newest = numbered(scene.navigation).at(-1)?.entry ?? 0;
  expect(observed.keys.findLast(timelineKey)).toBe(`rail:round:${newest}`);
  assertRailBounds(observed, size);

  const targeted = new Set(observed.targets.map((one) => one.node));
  const controls: string[] = [];
  for (const key of observed.keys.filter(timelineKey)) {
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
  // From the control this frame claims focus for, where it claims one, so the
  // walk starts in the frame the person is looking at.
  const claimed =
    state.restore !== undefined && "key" in state.restore ? state.restore.key : undefined;
  const start = claimed !== undefined && controls.includes(claimed) ? claimed : controls[0];
  const walked = yield* focusWalk(scene, state, start);
  expect(walked.toSorted()).toEqual(controls.toSorted());

  // Only the timeline's divider stands between it and the panes.
  expect(observed.keys.filter((key) => key.startsWith("history:"))).toEqual([]);
  expect(observed.regionOf("box:footer")?.height).toBe(2);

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

/** Activate one control and require that it asks for nothing and moves no focus. */
function* asksNothing(
  scene: Scene,
  observed: Observed,
  state: ReplState,
  key: string,
  method: Method,
): Operation<void> {
  const { tree } = scene.presenter;
  const bounds = observed.boundsOf(key);
  if (bounds === undefined) {
    throw new Error(`expected mounted control ${key}`);
  }
  if (method === "keyboard") {
    yield* focusOn(scene, state, key);
  }
  const before = focusedKey(scene.presenter);
  const result = yield* tree.dispatch(
    method === "keyboard"
      ? { kind: "key", key: "Enter" }
      : {
          kind: "pointer",
          target: observed.committed.rendered.map.at(bounds.x, bounds.y) ?? "",
          frame: observed.committed.rendered.tree,
        },
  );
  expect([key, result.ok && result.value.outcome === "action"]).toEqual([key, false]);
  expect(focusedKey(scene.presenter)).toBe(before);
}

/** The state one saved address opens. */
function opened(route: ReplState["route"]): ReplState {
  const state = stateFor(encodeLocation(route));
  if (!state.ok) {
    throw state.error;
  }
  return state.value;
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
      it(`reads an older Round's Source, asks nothing when it is already read, and returns through the newest number by ${method} at ${size.columns}x${size.rows}`, function* () {
        const ran = yield* journal(rounds(4));
        const model = withFileRead(ran.model, 2);
        const presenter = yield* usePresenter(size);
        const scene = sceneOf(presenter, model, size);
        const newest = model.entries.at(-1)?.key;
        const older = model.entries[1];

        let state = initialState("history-rounds-older");
        let observed = yield* frame(scene, state);
        expect(drawnLabel(presenter, observed, "rail:round:4")).toBe("4 ✓");
        expect(observed.keys.filter((key) => key.startsWith("rail:round:"))).toEqual([
          "rail:round:1",
          "rail:round:2",
          "rail:round:3",
          "rail:round:4",
        ]);

        state = yield* activate(scene, observed, state, "rail:round:2", method);
        expect(state.route.scopes).toEqual([older.key]);
        expect(state.route.tab).toBe("source");
        expect(state.route.at).toBeUndefined();
        observed = yield* frame(scene, state);
        yield* asksNothing(scene, observed, state, "rail:round:2", method);
        // The Round's title keeps focus and opens nothing either.
        observed = yield* frame(scene, state);
        const title = yield* activate(scene, observed, state, "work:crumbs", method);
        expect(title.route).toEqual(state.route);
        yield* frame(scene, title);

        // A saved address that names the recorded read still opens on it.
        state = opened({ ...state.route, tab: undefined, step: fileStep(2) });
        observed = yield* frame(scene, state);
        expect(presenter.grid.rows().join("\n")).toContain("read round-2.md · 2 lines");
        yield* asksNothing(scene, observed, state, "rail:round:2", method);
        observed = yield* frame(scene, state);

        state = yield* activate(scene, observed, state, "rail:round:4", method);
        expect(state.route.at).toBeUndefined();
        expect(state.route.scopes).toEqual([newest]);
        expect(state.route.tab).toBe("output");
        expect(state.restore).toEqual({ kind: "focus", key: "rail:round:4" });
        observed = yield* frame(scene, state);
        expect(drawnLabel(presenter, observed, "work:crumbs")).toContain("Round 4");
      });
    }
  }

  it("offers only the newest number on a frozen position, by pointer and keyboard", function* () {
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
        const observed = yield* frame(scene, frozen);
        expect(presenter.grid.rows().join("\n")).toContain("Reading history");
        // The prefix ends before Rounds 3 and 4, so nothing is said of their outcomes.
        expect(railLabels(presenter, observed)).toEqual(["1 ✓", "2 ✓", "3", "4"]);
        const { action: live } = yield* requested(scene, observed, frozen, "rail:round:4", method);
        expect(live).toEqual({
          kind: "go-live",
          round: { entry: "entry-4", order: 4, settled: true },
        });
        const returned = reduceRepl(frozen, live, prefix.value, LIVE_SETTLED).state;
        expect(returned.route.at).toBeUndefined();
        expect(returned.route.scopes).toEqual(["entry-4"]);
      }
    }
  });

  it("draws no number on an empty execution and inert ones under an open modal", function* () {
    const empty = yield* emptyModel();
    const settled = (yield* journal(rounds(3))).model;
    for (const size of [WIDE, NARROW]) {
      const presenter = yield* usePresenter(size);
      const nothing = sceneOf(presenter, empty, size);
      const fresh = initialState("history-rounds-empty");
      const blank = yield* presenter.commit(viewOf(nothing, fresh));
      expect(blank.keys.filter((key) => key.startsWith("rail:"))).toEqual([]);
      expect(blank.keys).toContain("identity:repl");
      expect(presenter.grid.rows().filter((row) => row.includes("Positions"))).toEqual([]);

      const scene = sceneOf(presenter, settled, size);
      const head = initialState("history-rounds-modal");
      const before = yield* presenter.commit(viewOf(scene, head));
      expect(before.keys).toContain("rail:round:3");
      // A live question's drawer covers the screen.
      const asking = sceneOf(presenter, settled, size, {
        ...LIVE_SETTLED,
        running: true,
        question: pendingQuestion(),
      });
      const waiting = yield* presenter.commit(viewOf(asking, head));
      expect(waiting.keys).toContain("footer:asked");
      const question = reduceRepl(
        head,
        { kind: "open-drawer", drawer: { kind: "live-elicit" } },
        settled,
        asking.live,
      ).state;
      const answering = yield* presenter.commit(viewOf(asking, question));
      // The numbers stay where they were and answer nothing.
      const rail = answering.keys.filter((key) => key.startsWith("rail:"));
      expect(rail).toEqual(["rail:round:1", "rail:round:2", "rail:round:3"]);
      for (const key of rail) {
        expect(answering.boundsOf(key)).toEqual(before.boundsOf(key));
        const node = answering.nodeOf(key);
        expect(answering.targets.some((one) => one.node === node)).toBe(false);
      }
      expect(answering.keys).toContain("identity:repl");
      const exit = answering.nodeOf("identity:repl");
      expect(answering.targets.some((one) => one.node === exit)).toBe(true);
      expect(presenter.grid.rows().filter((row) => row.includes("Positions"))).toEqual([]);
    }
  });

  it("opens a saved address that names a Round's own admission, read or outcome marker", function* () {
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
      const base = initialState("history-rounds-identity").route;
      for (const [step, heading] of [
        [admission, "Step 1 · source"],
        [fileStep(2), "Step 2 · File"],
        [outcome, "Step 3 · return"],
      ] as const) {
        const state = opened({ ...base, scopes: [model.entries[1].key], step });
        expect(state.route.at).toBeUndefined();
        const observed = yield* frame(scene, state);
        expect(presenter.grid.rows().join("\n")).toContain(heading);
        // Its tabs are the way back to the Round's own readings.
        const source = yield* activate(scene, observed, state, "round-tab:source", method);
        expect([source.route.step, source.route.tab]).toEqual([undefined, "source"]);
      }
    }
    expect(model.checkpoints.map((one) => one.marker)).toEqual(original);
  });

  it("draws a failed Round's glyph on its inline number in the failure colour at 72x20", function* () {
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
    const ranges = initialState("history-rounds-failure");
    const observed = yield* frame(scene, ranges);
    expect(drawnLabel(presenter, observed, "rail:round:2")).toBe("2 ×");
    expect(drawnLabel(presenter, observed, "rail:round:2")).not.toMatch(/failed/i);
    expect(glyphIn(presenter, observed, "rail:round:2", "×")).toBe(REPL_PALETTE.failure);
    // Focus fills the number, and its glyph takes the ink that reads on that fill.
    yield* focusOn(scene, ranges, "rail:round:2");
    expect(drawnLabel(presenter, observed, "rail:round:2")).toBe("2 ×");
    expect(glyphIn(presenter, observed, "rail:round:2", "×")).toBe(REPL_PALETTE.filledInk);
    expect(glyphIn(presenter, observed, "rail:round:1", "✓")).toBe(REPL_PALETTE.success);
  });

  it("marks the latest Round with ? while it awaits an answer", function* () {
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
      const chips = initialState("history-rounds-unfinished");
      const observed = yield* frame(scene, chips);
      expect(observed.keys).toContain("footer:asked");
      expect(drawnLabel(presenter, observed, "rail:round:3")).toBe("3 ?");
      expect(presenter.grid.rows().join("\n")).toContain("? Round 3  Waiting for your answer");
      expect(glyphIn(presenter, observed, "rail:round:3", "?")).toBe(REPL_PALETTE.waiting);
      expect(glyphIn(presenter, observed, "rail:round:2", "✓")).toBe(REPL_PALETTE.success);
    }
  });
});

/** Each nested occurrence under one scope, depth first, with the path that selects it. */
function occurrences(
  scope: ReplScope,
  path: readonly string[],
): readonly { readonly scope: ReplScope; readonly path: readonly string[] }[] {
  return scope.scopes.flatMap((child) => [
    { scope: child, path: [...path, child.key] },
    ...occurrences(child, [...path, child.key]),
  ]);
}

/** The answer one saved OwnerLeaf reading holds. */
function answerOf(view: ReplView): unknown {
  return view.selection.scope?.elicitations.map((one) => one.answer);
}

describe("Nested Round components by their saved addresses (#1781)", () => {
  for (const size of [WIDE, NARROW]) {
    for (const method of ["pointer", "keyboard"] as const) {
      it(`opens each saved nested occurrence and returns through its ancestors by ${method} at ${size.columns}x${size.rows}`, function* () {
        yield* useTempFileCompiler();
        const run = yield* ownerRun();
        const model = projected(run.events);
        const round = model.entries[0];
        const nested = occurrences(round.scope, [round.key]);
        expect(nested.map((one) => one.scope.name)).toEqual([
          "OwnerWrapper",
          "OwnerLeaf",
          "OwnerWrapper",
          "OwnerLeaf",
        ]);
        const presenter = yield* usePresenter(size);
        const scene = sceneOf(presenter, model, size);
        const base = initialState("saved-occurrences").route;

        const readings: unknown[] = [];
        for (const one of nested) {
          const state = opened({ ...base, scopes: one.path });
          expect(state.route.scopes).toEqual(one.path);
          let observed = yield* frame(scene, state);
          expect(drawnLabel(presenter, observed, "work:crumbs")).toContain(one.scope.name);
          if (one.scope.name === "OwnerLeaf") {
            readings.push(answerOf(viewOf(scene, state)));
          }
          // Neither its own name nor the number of the Round it is in leaves it.
          yield* asksNothing(scene, observed, state, numberOf(round), method);
          observed = yield* frame(scene, state);
          const named = yield* activate(scene, observed, state, "work:crumbs", method);
          expect(named.route).toEqual(state.route);
          observed = yield* frame(scene, state);
          const back = yield* activate(scene, observed, state, "work:crumb:0", method);
          expect(back.route.scopes).toEqual([round.key]);
        }
        // Two calls to one component open their own saved readings.
        expect(readings).toEqual([[{ value: "first" }], [{ value: "second" }]]);
      });
    }
  }
});

/** The OwnerLeaf occurrences one prefix admitted under its second Round. */
function leavesOf(model: ReplModel) {
  const round = model.entries[1];
  return round === undefined
    ? []
    : occurrences(round.scope, [round.key]).filter((one) => one.scope.name === "OwnerLeaf");
}

/** One prefix of this journal, read the way a frozen session reads it. */
function prefixAt(events: readonly DurableEvent[], marker: string): ReplModel {
  const prefix = projectRepl(events, marker);
  if (!prefix.ok) {
    throw prefix.error;
  }
  return prefix.value;
}

/** The timeline's controls, without the numbers that answer nothing here. */
function railTargets(observed: Observed): readonly string[] {
  const targeted = new Set(observed.targets.map((one) => one.node));
  return observed.keys.filter((key) => {
    const node = observed.nodeOf(key);
    return key.startsWith("rail:") && node !== undefined && targeted.has(node);
  });
}

/** The labels the timeline draws, in order. */
function railLabels(presenter: Presenter, observed: Observed): readonly string[] {
  return observed.keys
    .filter((key) => key.startsWith("rail:round:"))
    .map((key) => drawnLabel(presenter, observed, key));
}

describe("Saved addresses at a frozen position (#1781)", () => {
  it("refuses a component marker as a step and an occurrence the prefix has not admitted", function* () {
    const run = yield* frozenJournal();
    const between = run.model.checkpoints.findLast(
      (point) => leavesOf(prefixAt(run.events, point.marker)).length === 1,
    );
    if (!between) {
      throw new Error("missing checkpoint between calls");
    }
    const model = prefixAt(run.events, between.marker);
    const [first, future] = leavesOf(run.model);
    const round = model.entries[1];
    const base = initialState("frozen-addresses");
    const route = { ...base.route, scopes: [round.key], at: between.marker, inspect: true };
    for (const [candidate, message] of [
      [{ ...route, step: first.scope.marker }, "no recorded step"],
      [{ ...route, scopes: future.path }, "holds no"],
    ] as const) {
      const result = resolveLocation(model, candidate);
      expect(result.ok ? "accepted" : result.error.message).toContain(message);
    }
    for (const candidate of [
      { ...route, step: round.scope.marker },
      { ...route, scopes: first.path },
    ]) {
      expect(resolveLocation(model, candidate).ok).toBe(true);
    }
  });

  for (const size of [WIDE, NARROW]) {
    for (const method of ["pointer", "keyboard"] as const) {
      it(`keeps the position and its older numbers inert by ${method} at ${size.columns}x${size.rows}`, function* () {
        const run = yield* frozenJournal();
        const whole = run.model;
        expect(whole.entries.map((one) => one.order)).toEqual([1, 2, 3]);
        const navigation = navigationOf(whole.checkpoints, "settled");
        const second = whole.entries[1];
        const outcome = second.checkpoints.findLast((point) => point.kind === "terminal");
        // The last checkpoint at which Round 2 has admitted one OwnerLeaf: the
        // first call has entered and the second has not.
        const between = whole.checkpoints.findLast(
          (point) => leavesOf(prefixAt(run.events, point.marker)).length === 1,
        );
        if (outcome === undefined || between === undefined) {
          throw new Error("Round 2 has no outcome, or no checkpoint falls between its calls");
        }
        const presenter = yield* usePresenter(size);
        const base = initialState("frozen-addresses").route;
        for (const [marker, answers] of [
          [outcome.marker, [{ value: "first" }, { value: "second" }]],
          [between.marker, [{ value: "first" }]],
        ] as const) {
          const prefix = prefixAt(run.events, marker);
          const scene = sceneOf(presenter, prefix, size, LIVE_SETTLED, navigation);
          const route = { ...base, scopes: [second.key], at: marker, inspect: true };
          const leaves = leavesOf(prefix);
          expect(leaves).toHaveLength(answers.length);
          for (const [index, leaf] of leaves.entries()) {
            expect(answerOf(viewOf(scene, opened({ ...route, scopes: leaf.path })))).toEqual([
              answers[index],
            ]);
          }
          for (const address of [
            route,
            { ...route, step: second.scope.marker },
            { ...route, scopes: leaves[0].path },
          ]) {
            const state = opened(address);
            expect(state.route).toMatchObject({ at: marker, inspect: true });
            let observed = yield* frame(scene, state);
            expect(railTargets(observed)).toEqual(["rail:round:3"]);
            // The innermost name opens nothing, so nothing wakes the numbers.
            const named = yield* activate(scene, observed, state, "work:crumbs", method);
            expect(named.route).toEqual(state.route);
            observed = yield* frame(scene, named);
            expect(railTargets(observed)).toEqual(["rail:round:3"]);
            // The newest number is still the way to the head.
            const { action: live } = yield* requested(
              scene,
              observed,
              named,
              "rail:round:3",
              method,
            );
            expect(reduceRepl(named, live, prefix, LIVE_SETTLED).state.route.at).toBeUndefined();
          }
        }
      });
    }
  }
});
