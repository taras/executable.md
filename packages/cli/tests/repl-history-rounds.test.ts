/**
 * Choosing an older Round, and its recorded steps, through inline History.
 *
 * History has one chooser: the footer's row of earlier Round numbers, one page
 * of them at a time. A number reads that Round's Source; the heading, which then
 * names it, opens its recorded steps on the line above; `N Live` is the way back
 * to the newest from any older reading. Every frame here is checked for the same
 * agreement: what is drawn, what the pointer hits and what keyboard focus can
 * reach are the same set of controls, the numbers all inside the map.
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

function footerKey(key: string | undefined): key is string {
  return key !== undefined && (key.startsWith("rail:") || key.startsWith("footer:"));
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
 * Every footer and History control keyboard focus reaches along its row.
 *
 * The History region is horizontal, so the arrows walk it end to end; a stop
 * the walk reaches that is not a drawn target would be a dead stop, and a
 * target it never reaches would be unreachable by keyboard. Right from the
 * heading goes straight to the Round it names, so the walk that counts runs
 * from the right-hand end back to the left.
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
  expect(observed.keys).toContain("identity:repl");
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
  // From the control this frame claims focus for, where it claims one, so the
  // walk starts in the frame the person is looking at.
  const claimed =
    state.restore !== undefined && "key" in state.restore ? state.restore.key : undefined;
  const start = claimed !== undefined && controls.includes(claimed) ? claimed : controls[0];
  const walked = yield* focusWalk(scene, state, start);
  expect(walked.toSorted()).toEqual(controls.toSorted());

  // The steps line is its own row above, drawn where it is targeted.
  for (const key of observed.keys.filter((one) => one.startsWith("history:step:"))) {
    const node = observed.nodeOf(key);
    const bounds = observed.boundsOf(key);
    expect([key, bounds?.y, node !== undefined && targeted.has(node)]).toEqual([
      key,
      size.rows - 2,
      true,
    ]);
  }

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
      it(`reads an older Round's Source and its recorded step and returns through Live by ${method} at ${size.columns}x${size.rows}`, function* () {
        const ran = yield* journal(rounds(4));
        const model = withFileRead(ran.model, 2);
        const presenter = yield* usePresenter(size);
        const scene = sceneOf(presenter, model, size);
        const newest = model.entries.at(-1)?.key;
        const older = model.entries[1];

        let state = initialState("history-rounds-older");
        let observed = yield* frame(scene, state, { history: true, live: true });
        // Nothing is chosen at the head: the heading says History and Live is the newest.
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("History");
        expect(drawnLabel(presenter, observed, "footer:live")).toBe("4 Live ✓");
        expect(observed.keys.filter((key) => key.startsWith("rail:round:"))).toEqual([
          "rail:round:1",
          "rail:round:2",
          "rail:round:3",
        ]);

        state = yield* activate(scene, observed, state, "rail:round:2", method);
        expect(state.route.scopes).toEqual([older.key]);
        expect(state.route.tab).toBe("source");
        expect(state.route.at).toBeUndefined();
        expect(state.historySteps).toBeUndefined();
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("Round 2");
        expect(observed.keys.some((key) => key.startsWith("history:"))).toBe(false);

        state = yield* activate(scene, observed, state, "footer:history", method);
        expect(state.historySteps).toEqual({ entry: older.key });
        expect(state.route.tab).toBe("source");
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(observed.keys).toContain(`history:step:${fileStep(2)}`);

        state = yield* activate(scene, observed, state, `history:step:${fileStep(2)}`, method);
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
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("Round 4");
      });
    }
  }

  it("keeps the inert map and offers numbered Live on a frozen position, by pointer and keyboard", function* () {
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
        // The prefix ends before Round 4, so Live names it and says nothing of its outcome.
        expect(drawnLabel(presenter, observed, "footer:live")).toBe("4 Live");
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
      expect(blank.keys).toContain("identity:repl");
      expect(presenter.grid.rows().filter((row) => row.includes("Positions"))).toEqual([]);

      const scene = sceneOf(presenter, settled, size);
      const head = initialState("history-rounds-modal");
      const before = yield* presenter.commit(viewOf(scene, head));
      expect(before.keys).toContain("footer:history");
      // A live question's drawer covers the screen.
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
      expect(answering.keys.filter((key) => key.startsWith("rail:"))).toEqual([]);
      expect(answering.keys).toContain("identity:repl");
      const exit = answering.nodeOf("identity:repl");
      expect(answering.targets.some((one) => one.node === exit)).toBe(true);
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
      const read = reduceRepl(
        initialState("history-rounds-identity"),
        { kind: "history-round", entry: model.entries[1].key, order: 2 },
        model,
        LIVE_SETTLED,
      ).state;
      const opened = reduceRepl(
        read,
        { kind: "history-steps", entry: model.entries[1].key, open: true },
        model,
        LIVE_SETTLED,
      ).state;
      const observed = yield* frame(scene, opened, { history: true, live: true });
      const steps = observed.keys.filter((key) => key.startsWith("history:step:"));
      expect(steps).toEqual([
        `history:step:${admission}`,
        `history:step:${fileStep(2)}`,
        `history:step:${outcome}`,
      ]);
      for (const marker of [admission, outcome]) {
        const current = yield* presenter.commit(viewOf(scene, opened));
        const chosen = yield* activate(scene, current, opened, `history:step:${marker}`, method);
        expect(chosen.route.step).toBe(marker);
        expect(chosen.route.at).toBeUndefined();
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
    const observed = yield* frame(scene, ranges, { history: true, live: true });
    expect(drawnLabel(presenter, observed, "rail:round:2")).toBe("2 ×");
    expect(drawnLabel(presenter, observed, "rail:round:2")).not.toMatch(/failed/i);
    expect(glyphIn(presenter, observed, "rail:round:2", "×")).toBe(REPL_PALETTE.failure);
    expect(glyphIn(presenter, observed, "rail:round:1", "✓")).toBe(REPL_PALETTE.success);
    // Focus on the number does not change what its glyph says.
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
      const chips = initialState("history-rounds-unfinished");
      const observed = yield* frame(scene, chips, { history: true, live: true });
      expect(observed.keys).toContain("footer:asked");
      // The waiting Round is the newest, so Live carries its glyph and no number does.
      expect(observed.keys).not.toContain("rail:round:3");
      expect(drawnLabel(presenter, observed, "footer:live")).toBe("3 Live ●");
      expect(drawnLabel(presenter, observed, "footer:live")).not.toMatch(/running|active/i);
      expect(glyphIn(presenter, observed, "footer:live", "●")).toBe(REPL_PALETTE.lifecycleActive);
      expect(glyphIn(presenter, observed, "rail:round:2", "✓")).toBe(REPL_PALETTE.success);

      // The settled Round's steps end in its outcome; the waiting Round's have none.
      const terminal = (order: number) =>
        model.entries[order - 1].checkpoints.findLast((point) => point.kind === "terminal");
      expect(terminal(3)).toBeUndefined();
      const opening = (state: ReplState, entry: string) =>
        reduceRepl(state, { kind: "history-steps", entry, open: true }, model, live).state;
      const settled = opening(
        reduceRepl(
          chips,
          { kind: "history-round", entry: model.entries[1].key, order: 2 },
          model,
          live,
        ).state,
        model.entries[1].key,
      );
      const settledSteps = (yield* frame(scene, settled, {
        history: true,
        live: true,
      })).keys.filter((key) => key.startsWith("history:step:"));
      expect(settledSteps.at(-1)).toBe(`history:step:${terminal(2)?.marker}`);
      // The newest Round's steps open from the heading once Live has chosen it.
      const latest = reduceRepl(
        chips,
        { kind: "go-live", round: { entry: model.entries[2].key, settled: false } },
        model,
        live,
      ).state;
      expect(opening(chips, model.entries[2].key).historySteps).toEqual({
        entry: model.entries[2].key,
      });
      const waiting = opening(latest, model.entries[2].key);
      const waitingFrame = yield* frame(scene, waiting, { history: true, live: true });
      expect(waitingFrame.keys.filter((key) => key.startsWith("history:step:"))).toEqual([
        `history:step:${model.entries[2].scope.marker}`,
        `history:step:${fileStep(3)}`,
      ]);
      expect(waitingFrame.keys).toContain("footer:asked");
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

/**
 * Activate one recorded step, paging the History row toward it first.
 *
 * A narrow row pages its steps, so a step on a later page is reached through
 * the row's own `›` control by the same method.
 */
function* activateStep(
  scene: Scene,
  state: ReplState,
  key: string,
  method: Method,
  expected: Expected = { history: true, live: true },
): Operation<ReplState> {
  let current = state;
  let observed = yield* frame(scene, current, expected);
  for (let turn = 0; turn < 10 && !observed.keys.includes(key); turn += 1) {
    expect(observed.keys).toContain("history:steps:newer");
    current = yield* activate(scene, observed, current, "history:steps:newer", method);
    observed = yield* frame(scene, current, expected);
  }
  return yield* activate(scene, observed, current, key, method);
}

describe("Nested Round components through recorded steps (#1781)", () => {
  for (const size of [WIDE, NARROW]) {
    for (const method of ["pointer", "keyboard"] as const) {
      it(`opens each saved nested occurrence from the Round heading by ${method} at ${size.columns}x${size.rows}`, function* () {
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
        const leaves = nested.filter((one) => one.scope.name === "OwnerLeaf");
        const presenter = yield* usePresenter(size);
        const scene = sceneOf(presenter, model, size);

        let state = initialState("round-steps");
        let observed = yield* frame(scene, state, { history: true, live: true });
        expect(drawnLabel(presenter, observed, "work:crumbs")).toContain("Round 1");

        // The Round heading is the innermost breadcrumb here, and it opens the
        // Round's recorded steps on the History row: no catalog, no drawer.
        const heading = state.route;
        state = yield* activate(scene, observed, state, "work:crumbs", method);
        expect(state.historySteps?.entry).toBe(round.key);
        // Opening the steps is presentation: the reading and location stand.
        expect(state.route).toEqual(heading);
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("Round 1");
        expect(presenter.grid.rows().filter((row) => /\[close\]|1\. \[ok\]/.test(row))).toEqual([]);
        expect(
          observed.keys.filter((key) => key.startsWith("entry:") || key.startsWith("scope:")),
        ).toEqual([]);

        const readings: unknown[] = [];
        for (const one of nested) {
          state = yield* activateStep(scene, state, `history:step:${one.scope.marker}`, method);
          expect(state.route.scopes).toEqual(one.path);
          expect(state.route.at).toBeUndefined();
          expect(state.historySteps?.entry).toBe(round.key);
          expect(state.restore).toEqual({
            kind: "reveal",
            key: `history:step:${one.scope.marker}`,
          });
          observed = yield* frame(scene, state, { history: true, live: true });
          expect(drawnLabel(presenter, observed, "footer:history")).toBe("Round 1");
          expect(drawnLabel(presenter, observed, "work:crumbs")).toContain(one.scope.name);
          if (one.scope.name === "OwnerLeaf") {
            readings.push(answerOf(viewOf(scene, state)));
          }
        }
        // Two calls to one component open their own saved readings.
        expect(readings).toEqual([["first"], ["second"]]);

        // The innermost breadcrumb of a nested reading opens the same steps.
        const reopened = yield* activate(scene, observed, state, "work:crumbs", method);
        expect(reopened.historySteps?.entry).toBe(round.key);
        expect(reopened.route.scopes).toEqual(leaves[1].path);

        // History stays usable while the component is read.
        state = yield* activate(scene, observed, state, "footer:history", method);
        expect(state.historySteps).toBeUndefined();
        expect(state.route.scopes).toEqual(leaves[1].path);
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(observed.keys).toContain("footer:live");
        state = yield* activate(scene, observed, state, "footer:live", method);
        expect(state.route.scopes).toEqual(leaves[1].path);
        expect(state.historySteps).toBeUndefined();

        // The saved component address reopens read-only on its own reading.
        const location = encodeLocation({
          ...state.route,
          scopes: Object.freeze([...leaves[0].path]),
          tab: undefined,
        });
        const restored = stateFor(location);
        if (!restored.ok) {
          throw restored.error;
        }
        expect(restored.value.route.scopes).toEqual(leaves[0].path);
        expect(answerOf(viewOf(scene, restored.value))).toEqual(["first"]);
        observed = yield* frame(scene, restored.value, { history: true, live: true });
        expect(drawnLabel(presenter, observed, "work:crumbs")).toContain("OwnerLeaf");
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

/** The labels the History row draws, in order. */
function railLabels(presenter: Presenter, observed: Observed): readonly string[] {
  return observed.keys
    .filter((key) => key.startsWith("history:step:") || key.startsWith("rail:round:"))
    .map((key) => drawnLabel(presenter, observed, key));
}

/** What every frozen frame with History open offers: History and the way to the head. */
const FROZEN: Expected = { history: true, live: true };

describe("Recorded steps at a frozen position (#1781)", () => {
  it("refuses a component marker and future scope, switching admitted steps at the same position", function* () {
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
    const base = initialState("frozen-steps");
    const route = { ...base.route, scopes: [round.key], at: between.marker, inspect: true };
    for (const [candidate, message] of [
      [{ ...route, step: first.scope.marker }, "no recorded step"],
      [{ ...route, scopes: future.path }, "holds no"],
    ] as const) {
      const result = resolveLocation(model, candidate);
      expect(result.ok ? "accepted" : result.error.message).toContain(message);
    }
    const opened = reduceRepl(
      { ...base, route },
      { kind: "open-round-steps", entry: round.key },
      model,
      LIVE_SETTLED,
    ).state;
    const source: ReplAction = { kind: "history-step", marker: round.scope.marker };
    const marked = reduceRepl(opened, source, model, LIVE_SETTLED).state;
    expect(marked.route).toMatchObject({ ...route, step: round.scope.marker });
    const nested = reduceRepl(
      marked,
      { kind: "history-scope", marker: first.scope.marker, scopes: first.path },
      model,
      LIVE_SETTLED,
    ).state;
    expect(nested.route).toMatchObject({ ...route, scopes: first.path });
    expect(nested.route.step).toBeUndefined();
    const back = reduceRepl(nested, source, model, LIVE_SETTLED).state;
    expect(back.route).toEqual(marked.route);
    for (const state of [marked, nested, back]) {
      expect(state.refusal).toBeUndefined();
      expect(state.historySteps?.entry).toBe(round.key);
    }
  });

  for (const size of [WIDE, NARROW]) {
    for (const method of ["pointer", "keyboard"] as const) {
      it(`reads the prefix's own occurrences and Rounds by ${method} at ${size.columns}x${size.rows}`, function* () {
        const run = yield* frozenJournal();
        const whole = run.model;
        expect(whole.entries.map((one) => one.order)).toEqual([1, 2, 3]);
        const navigation = navigationOf(whole.checkpoints, "settled");
        const second = whole.entries[1];
        const outcome = second.checkpoints.findLast((point) => point.kind === "terminal");
        if (outcome === undefined) {
          throw new Error("Round 2 retained no outcome");
        }
        // The last checkpoint at which Round 2 has admitted one OwnerLeaf: the
        // first call has entered and the second has not.
        const between = whole.checkpoints.findLast(
          (point) => leavesOf(prefixAt(run.events, point.marker)).length === 1,
        );
        if (between === undefined) {
          throw new Error("no checkpoint falls between the two calls");
        }

        const presenter = yield* usePresenter(size);
        const prefix = prefixAt(run.events, outcome.marker);
        expect(prefix.entries.map((one) => one.order)).toEqual([1, 2]);
        const scene = sceneOf(presenter, prefix, size, LIVE_SETTLED, navigation);
        const base = initialState("frozen-steps");
        const frozen: ReplState = {
          ...base,
          route: Object.freeze({
            ...base.route,
            scopes: Object.freeze([second.key]),
            at: outcome.marker,
            inspect: true,
          }),
        };

        // The whole-file map is inert until the heading asks for the steps.
        let observed = yield* frame(scene, frozen, { history: false, live: true });
        expect(observed.keys.filter((key) => key.startsWith("rail:"))).toEqual([]);
        let state = yield* activate(scene, observed, frozen, "work:crumbs", method);
        expect(state.refusal).toBeUndefined();
        expect(state.route).toEqual(frozen.route);
        expect(state.historySteps?.entry).toBe(second.key);
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("Round 2");

        // Both calls entered before this checkpoint, so each opens its own reading.
        const leaves = leavesOf(prefix);
        const readings: unknown[] = [];
        for (const [index, leaf] of leaves.entries()) {
          state = yield* activateStep(
            scene,
            state,
            `history:step:${leaf.scope.marker}`,
            method,
            FROZEN,
          );
          expect(state.route).toMatchObject({ at: outcome.marker, inspect: true });
          expect(state.route.scopes).toEqual(leaf.path);
          expect(state.historySteps?.entry).toBe(second.key);
          observed = yield* frame(scene, state, { history: true, live: true });
          expect(drawnLabel(presenter, observed, `history:step:${leaf.scope.marker}`)).toBe(
            `OwnerLeaf #${index + 1}`,
          );
          readings.push(answerOf(viewOf(scene, state)));
        }
        expect(readings).toEqual([["first"], ["second"]]);

        // The Round button returns to the Rounds this prefix admitted: Round 1,
        // which held no session, and Round 2, but not the later Round 3.
        state = yield* activate(scene, observed, state, "footer:history", method);
        expect(state.historySteps).toBeUndefined();
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(observed.keys.filter((key) => key.startsWith("rail:round:"))).toEqual([
          "rail:round:1",
          "rail:round:2",
        ]);
        // A new draft is not one of the prefix's Rounds.
        const drafting = yield* presenter.commit(viewOf(scene, { ...state, draftOpen: true }));
        expect(drafting.keys.filter((key) => key.startsWith("rail:"))).toEqual(
          size === WIDE ? ["rail:round:1", "rail:round:2"] : [],
        );
        observed = yield* frame(scene, state, FROZEN);
        state = yield* activate(scene, observed, state, "rail:round:1", method);
        expect(state.route).toMatchObject({
          scopes: [whole.entries[0].key],
          at: outcome.marker,
          inspect: true,
        });
        expect(state.route.tab).toBe("source");
        observed = yield* frame(scene, state, FROZEN);
        state = yield* activate(scene, observed, state, "footer:history", method);
        expect(state.historySteps?.entry).toBe(whole.entries[0].key);
        observed = yield* frame(scene, state, { history: true, live: true });
        expect(drawnLabel(presenter, observed, "footer:history")).toBe("Round 1");
        expect(railLabels(presenter, observed)).not.toContain("OwnerLeaf #1");

        // Entering another position starts with its map inert again.
        const entered = reduceRepl(
          { ...state, route: Object.freeze({ ...state.route, at: undefined }) },
          { kind: "select-marker", marker: outcome.marker },
          prefix,
          LIVE_SETTLED,
        ).state;
        expect(entered.historySteps).toBeUndefined();

        // `[live]` is still the way to the head.
        const { action: live } = yield* requested(scene, observed, state, "footer:live", method);
        expect(reduceRepl(state, live, prefix, LIVE_SETTLED).state.route.at).toBeUndefined();

        // Frozen between the calls, only the admitted occurrence is a step, and
        // its name is numbered by that prefix alone.
        const early = prefixAt(run.events, between.marker);
        const earlyScene = sceneOf(presenter, early, size, LIVE_SETTLED, navigation);
        const pinned: ReplState = {
          ...frozen,
          route: Object.freeze({ ...frozen.route, at: between.marker }),
        };
        observed = yield* frame(earlyScene, pinned, { history: false, live: true });
        state = yield* activate(earlyScene, observed, pinned, "work:crumbs", method);
        observed = yield* frame(earlyScene, state, { history: true, live: true });
        const [only] = leavesOf(early);
        const labels: string[] = [];
        for (let turn = 0; turn < 10; turn += 1) {
          labels.push(...railLabels(presenter, observed));
          if (!observed.keys.includes("history:steps:newer")) {
            break;
          }
          state = yield* activate(earlyScene, observed, state, "history:steps:newer", method);
          observed = yield* frame(earlyScene, state, { history: true, live: true });
        }
        expect(labels.filter((label) => label.startsWith("OwnerLeaf"))).toEqual(["OwnerLeaf"]);
        while (observed.keys.includes("history:steps:older")) {
          state = yield* activate(earlyScene, observed, state, "history:steps:older", method);
          observed = yield* frame(earlyScene, state, FROZEN);
        }
        state = yield* activateStep(
          earlyScene,
          state,
          `history:step:${only.scope.marker}`,
          method,
          FROZEN,
        );
        expect(state.route).toMatchObject({ at: between.marker, inspect: true, scopes: only.path });
        expect(answerOf(viewOf(earlyScene, state))).toEqual(["first"]);

        // The saved frozen component address reopens on the same reading.
        const restored = stateFor(encodeLocation({ ...state.route, tab: undefined }));
        if (!restored.ok) {
          throw restored.error;
        }
        expect(restored.value.route).toMatchObject({ at: between.marker, scopes: only.path });
        expect(answerOf(viewOf(earlyScene, restored.value))).toEqual(["first"]);
      });
    }
  }
});
