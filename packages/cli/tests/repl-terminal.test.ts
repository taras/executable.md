/**
 * The terminal platform (#848 F1, H1, H2).
 *
 * One real Freedom tree, one real layout engine, and a terminal the test owns
 * completely. What is under test is the platform Slice E sits on: that a
 * described screen lays out the same way every time at four sizes, that what
 * was rendered is what a pointer resolves against, that presentation time has
 * one owner, and that every way out of the terminal gives it back.
 *
 * The terminal is injected through the contextual Api, so nothing here reads
 * `Deno`, `process` or a platform name, and the same corpus runs under Deno,
 * Node and Bun. The runtime adapters are constructed but never installed — that
 * is Slice E's turn.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { useTempFileCompiler } from "@executablemd/core";
import { API } from "@executablemd/runtime";
import {
  ensure,
  Err,
  type Operation,
  resource,
  type Result,
  scoped,
  sleep,
  spawn,
  type Stream,
  type Subscription,
  suspend,
  withResolvers,
} from "effection";

import { projectRepl } from "../src/repl/model.ts";
import type { ReplModel } from "../src/repl/model.ts";
import { navigationOf } from "../src/repl/navigation.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import { commitReplFrame } from "../src/repl/program.ts";
import {
  initialState,
  NO_AGENT,
  reduceRepl,
  viewFor,
  withWorkspace,
  workspaceOf,
} from "../src/repl/application.ts";
import type { ReplLive, ReplState, ReplView } from "../src/repl/application.ts";
import type { ReplAction } from "../src/repl/components/actions.ts";
import { flatten } from "../src/repl/layout.ts";
import type { ReplBounds } from "../src/repl/layout.ts";
import { ReplRenderError, resolvePointer, useReplRenderer } from "../src/repl/renderer.ts";
import { REPL_PALETTE, terminalColour } from "../src/repl/presentation-style.ts";
import type { ReplMeasured, ReplRenderer } from "../src/repl/renderer.ts";
import { emptyModel, journalModel } from "./fixtures/repl/journals.ts";
import { useGrid, usePresenter } from "./fixtures/repl/presentation.ts";
import type { Observed, Presenter } from "./fixtures/repl/presentation.ts";
import { referenceEvents } from "./fixtures/repl/reference.ts";
import { useTerminalScreen } from "./support/terminal-screen.ts";
import { close, fit, fixed, grow, open, percent, snapshot, text } from "../generated/tty/mod.js";
import type { Op } from "../generated/tty/mod.js";
import { nearestCommonAncestor, ReplClock, useReplFrames } from "../src/repl/frame.ts";
import type { ReplFrameSubscription } from "../src/repl/frame.ts";
import { useReplDecoder } from "../src/repl/input.ts";
import { promptModes, replModes, useReplScreen } from "../src/repl/screen.ts";
import type { ReplScreenEvent } from "../src/repl/screen.ts";
import { installReplTerminal, nodeInputStream } from "../src/repl/terminal-host.ts";
import { readerStream } from "../src/deno-terminal-surface.ts";
import type { NodeShapedInput, ReplTerminalCapabilities } from "../src/repl/terminal-host.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useReplTree } from "../src/repl/reconcile.ts";
import type { ReplDispatched } from "../src/repl/reconcile.ts";
import type { ReplInputEvent } from "../src/repl/description.ts";
import { useReplPage } from "./support/repl-page.ts";
import { settledReading } from "./support/mounted-history.ts";
import type { ReplPage } from "./support/repl-page.ts";
import {
  chooseInlineRound,
  DRAFT_VALUE,
  draftOpen,
  draftShows,
  draftText,
  drawerOpen,
  entrySettles,
  intoDraft,
  newestNumber,
  KEPT_READING,
  openBindingDrawer,
  retainBinding,
  pasteDraft,
  pressClose,
  RAIL,
  railMark,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-terminal.test.ts";

const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };
const MEDIUM: ReplTerminalSize = { columns: 120, rows: 30 };
const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };
const TOO_SMALL: ReplTerminalSize = { columns: 40, rows: 10 };

/** The drawer layer's region, as the running command reports it. */
const LAYER = "box:drawer:layer";

/** What a REPL at rest holds: nothing running, nothing asked, no Sidekick. */
const IDLE: ReplLive = Object.freeze({
  output: "",
  question: undefined,
  expansion: "playing" as const,
  pausable: false,
  running: false,
  agent: NO_AGENT,
  lifecycle: NO_LIFECYCLE,
});

/** Let every task that is ready take its turn. */
function* settled(): Operation<void> {
  yield* sleep(0);
  yield* sleep(0);
  yield* sleep(0);
}

/** What one dispatch produced, or the failure it ended in. */
function acted(outcome: Result<ReplDispatched<ReplAction>>): ReplDispatched<ReplAction> {
  if (!outcome.ok) {
    throw outcome.error;
  }
  return outcome.value;
}

/** The reference journal, read the way the application reads one. */
function* referenceModel(): Operation<ReplModel> {
  yield* useTempFileCompiler();
  const result = projectRepl(yield* referenceEvents());
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

/** The screen the application draws for one model, as the program hands it to a frame. */
function viewOf(
  model: ReplModel,
  size: ReplTerminalSize,
  options: { readonly state?: ReplState; readonly focused?: string } = {},
): ReplView {
  const view = viewFor(
    options.state ?? initialState("reference"),
    model,
    IDLE,
    size,
    options.focused,
    navigationOf(model.checkpoints, "live"),
  );
  if (!view.ok) {
    throw view.error;
  }
  return withWorkspace(view.value, workspaceOf(model));
}

/**
 * The production pipeline over the application's own screen.
 *
 * One engine pair, one tree and one grid throughout, because what a later frame
 * writes is the difference from the frame before it — which is the whole subject
 * of the isolation and stale-text rows.
 */
interface Application {
  readonly presenter: Presenter;
  /** The state a person reaches by opening the first binding's drawer from the first screen. */
  readonly opened: ReplState;
  /** The state after that drawer is closed again. */
  readonly closed: ReplState;
  /**
   * Commit one screen at one size, composed from the focus the tree answers with.
   *
   * The first frame carries no focus, so the Draft takes it exactly as it does
   * when a command opens; every frame after composes from the tree's own answer.
   */
  commit(options?: {
    readonly size?: ReplTerminalSize;
    readonly state?: ReplState;
  }): Operation<Observed>;
}

function* useApplication(model: ReplModel, size: ReplTerminalSize = WIDE): Operation<Application> {
  const presenter = yield* usePresenter(size);
  const first = initialState("reference");
  const opened = (): ReplState => {
    const entry = model.entries.find((one) => one.scope.bindings.length > 0);
    const binding = entry?.scope.bindings[0]?.name;
    if (entry === undefined || binding === undefined) {
      throw new Error("this model has no binding whose drawer could open");
    }
    const reading = reduceRepl(
      first,
      { kind: "select-scope", scopes: [entry.key] },
      model,
      IDLE,
    ).state;
    const drawn = reduceRepl(
      reading,
      { kind: "open-drawer", drawer: { kind: "binding", name: binding } },
      model,
      IDLE,
    );
    if (drawn.state.route.drawers.length === 0) {
      throw new Error(`the ${binding} drawer did not open: ${drawn.state.refusal}`);
    }
    return drawn.state;
  };
  let current = size;
  return {
    presenter,
    get opened() {
      return opened();
    },
    get closed() {
      return reduceRepl(opened(), { kind: "close-drawer" }, model, IDLE).state;
    },
    *commit(options = {}) {
      if (presenter.last() === undefined && options.state !== undefined) {
        // A command opens on its first screen, and a drawer is opened from it.
        yield* presenter.commit(viewOf(model, current));
      }
      const at = options.size ?? current;
      if (at.columns !== current.columns || at.rows !== current.rows) {
        presenter.resize(at);
        current = at;
      }
      const node = presenter.tree.focused();
      const focused = node === undefined ? undefined : presenter.tree.keyOf(node);
      return yield* presenter.commit(viewOf(model, at, { state: options.state, focused }));
    },
  };
}

/** Submit one entry through the Draft and wait for the History rail to mark it settled. */
function* submit(page: ReplPage, order: number, source: string): Operation<void> {
  yield* pasteDraft(page, source);
  yield* page.key("Tab");
  yield* page.key("Tab");
  yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
  yield* page.key("Enter");
  yield* entrySettles(page, order, "ok");
}

/** Whether one rectangle is drawn wholly inside another. */
function within(outer: ReplBounds | undefined, inner: ReplBounds | undefined): boolean {
  if (outer === undefined || inner === undefined) {
    return false;
  }
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** The keys of the controls one frame published a pointer target for, in draw order. */
function targetKeys(presenter: Presenter, observed: Observed): string[] {
  return observed.targets.flatMap((one) => {
    const key = presenter.tree.keyOf(one.node);
    return key === undefined ? [] : [key];
  });
}

/** The keys of the controls one frame drew wholly inside this rectangle. */
function keysInside(
  presenter: Presenter,
  observed: Observed,
  bounds: ReplBounds | undefined,
): string[] {
  return targetKeys(presenter, observed).filter((key) => within(bounds, observed.boundsOf(key)));
}

/** Every region this frame placed, by the id the skeleton names it with. */
function placedRegions(observed: Observed): string[] {
  return flatten(observed.committed.manifest.root)
    .filter((box) => box.key === undefined && observed.regionOf(box.id) !== undefined)
    .map((box) => box.id);
}

/** The key of the control holding focus, or none. */
function focusedKey(presenter: Presenter): string | undefined {
  const node = presenter.tree.focused();
  return node === undefined ? undefined : presenter.tree.keyOf(node);
}

/**
 * The action one control answers a pointer with, through the frame that drew it.
 *
 * Through the frame rather than the tree: a row the frame did not place, or
 * placed and did not offer, is in no target map, so reaching for its node
 * directly would prove something no pointer can do.
 */
function* actionOf(presenter: Presenter, observed: Observed, key: string): Operation<ReplAction> {
  const { tree } = presenter;
  const target = observed.targets.find((one) => tree.keyOf(one.node) === key);
  if (target === undefined) {
    throw new Error(`this frame published no target for ${key}`);
  }
  const dispatched = acted(
    yield* tree.dispatch({
      kind: "pointer",
      target: target.node,
      frame: tree.frame().id,
    }),
  );
  if (dispatched.outcome !== "action") {
    throw new Error(`the pointer on ${key} produced no action`);
  }
  return dispatched.action;
}

/** The rows the reading's viewport holds on the screen one frame left. */
function readingRows(presenter: Presenter, observed: Observed): readonly string[] {
  const viewport = observed.regionOf("box:reading:viewport");
  if (viewport === undefined) {
    throw new Error("this frame placed no reading viewport");
  }
  return presenter.grid.textIn(viewport);
}

describe("REPL terminal: responsive semantic frames", () => {
  it("F1: a wide frame carries the identity row, three columns and the fixed footer", function* () {
    const app = yield* useApplication(yield* emptyModel(), WIDE);
    const frame = yield* app.commit();
    const bounds = (id: string): ReplBounds | undefined => frame.regionOf(id);

    expect(frame.committed.manifest.profile).toBe("wide");
    // The spec's first composition: the columns are 36, 66 and 58 cells,
    // dividers included, with 34 body rows above History.
    expect(bounds("box:identity")).toEqual({
      x: 0,
      y: 0,
      width: 160,
      height: 1,
    });
    expect(bounds("box:sidebar")).toEqual({
      x: 0,
      y: 1,
      width: 36,
      height: 33,
    });
    expect(bounds("box:transcript")).toEqual({
      x: 36,
      y: 1,
      width: 54,
      height: 33,
    });
    expect(bounds("box:inspection")).toEqual({
      x: 90,
      y: 1,
      width: 70,
      height: 33,
    });
    expect(bounds("box:round-editor:body")).toBeUndefined();
    expect(bounds("box:round-bar")?.y).toBe(33);
    // History spans the full width on the final row.
    expect(bounds("box:history")).toEqual({
      x: 0,
      y: 35,
      width: 160,
      height: 1,
    });
    expect(bounds("box:guidance")).toBeUndefined();

    // Each pane holds its own controls and no other pane's.
    expect(within(bounds("box:sidebar"), frame.boundsOf("conversation:tab:sessions"))).toBe(true);
    expect(within(bounds("box:transcript"), frame.boundsOf("work:crumbs"))).toBe(true);
    expect(within(bounds("box:transcript"), frame.boundsOf("draft:new"))).toBe(true);
    for (const key of ["tab:bindings", "tab:sidekick"]) {
      expect([key, within(bounds("box:inspection"), frame.boundsOf(key))]).toEqual([key, true]);
    }
    expect(frame.keys).toContain("sidekick:absent");
    expect(within(bounds("box:identity"), frame.boundsOf("identity:repl"))).toBe(true);
    expect(frame.keys).not.toContain("footer:exit");
    // No Round, so the timeline numbers nothing.
    expect(frame.keys.filter((key) => key.startsWith("rail:"))).toEqual([]);
    expect(frame.keys).not.toContain("tray:queue");
    expect(frame.keys).not.toContain("follow");
  });

  it("F1: a medium frame keeps every region, narrower", function* () {
    const app = yield* useApplication(yield* emptyModel(), MEDIUM);
    const frame = yield* app.commit();
    const bounds = (id: string): ReplBounds | undefined => frame.regionOf(id);

    expect(frame.committed.manifest.profile).toBe("medium");
    const [left, centre, right] = ["box:sidebar", "box:transcript", "box:inspection"].map(bounds);
    if (left === undefined || centre === undefined || right === undefined) {
      throw new Error("a medium frame drew fewer than three columns");
    }
    // The same three columns, tiling the width, with the centre and the right
    // pane giving cells up from the 66 and 58 they hold at 160.
    expect(left.x).toBe(0);
    expect(centre.x).toBe(left.x + left.width);
    expect(right.x).toBe(centre.x + centre.width);
    expect(right.x + right.width).toBe(120);
    expect(centre.width).toBeLessThan(66);
    expect(right.width).toBeLessThan(58);
    for (const column of [left, centre, right]) {
      expect(column.y).toBe(1);
      expect(column.height).toBe(27);
    }
    expect(bounds("box:history")).toEqual({
      x: 0,
      y: 29,
      width: 120,
      height: 1,
    });
    expect(bounds("box:guidance")).toBeUndefined();
    expect(frame.keys).not.toContain("tray:queue");
    expect(frame.keys).not.toContain("follow");
  });

  it("F1: a narrow frame routes one content surface and keeps the drawer and footer", function* () {
    const app = yield* useApplication(yield* referenceModel(), NARROW);
    const frame = yield* app.commit();

    expect(frame.committed.manifest.profile).toBe("narrow");
    expect(frame.regionOf("box:content")).toEqual({
      x: 0,
      y: 2,
      width: 72,
      height: 16,
    });
    for (const column of ["box:sidebar", "box:transcript", "box:inspection"]) {
      expect([column, frame.regionOf(column)]).toEqual([column, undefined]);
    }
    // History stays on the final row at the narrowest width.
    expect(frame.regionOf("box:history")).toEqual({
      x: 0,
      y: 19,
      width: 72,
      height: 1,
    });
    expect(frame.regionOf("box:guidance")).toBeUndefined();
    expect(frame.keys).not.toContain("tray:queue");
    expect(frame.keys).not.toContain("follow");

    const opened = yield* app.commit({ state: app.opened });
    const body = opened.regionOf("box:body");
    const layer = opened.regionOf(LAYER);
    if (body === undefined || layer === undefined) {
      throw new Error("the narrow frame drew no drawer over its body");
    }
    expect(layer.x).toBeGreaterThanOrEqual(body.x);
    expect(layer.y).toBeGreaterThanOrEqual(body.y);
    expect(layer.x + layer.width).toBeLessThanOrEqual(body.x + body.width);
    expect(layer.y + layer.height).toBeLessThanOrEqual(body.y + body.height);
    // Its title, admitted content and the way out.
    expect(keysInside(app.presenter, opened, layer)).toContain("drawer:close");
    const history = opened.regionOf("box:history");
    if (history === undefined) {
      throw new Error("the narrow drawer lost its History band");
    }
    expect(history).toEqual({ x: 0, y: NARROW.rows - 1, width: 72, height: 1 });
    expect(layer.y + layer.height).toBeLessThanOrEqual(history.y);
    expect(app.presenter.grid.textIn(layer).join("\n")).toContain("Esc");
    expect(opened.keys).toContain("identity:repl");
  });

  it("F1: narrow shows the routed surface, and no other surface is reachable", function* () {
    const model = yield* emptyModel();
    const app = yield* useApplication(model, NARROW);
    const surfaces = ["sessions:heading", "entries:heading"];

    // Entries is the route a command opens on.
    const entries = yield* app.commit();
    expect(entries.keys).toContain("draft:new");
    expect(entries.keys).not.toContain("footer:input");
    expect(entries.keys).not.toContain("draft:send");
    expect(entries.regionOf("box:reading:viewport")).toBeDefined();
    // The other surface is **absent**, not hidden. A narrow frame has one
    // region, so a row of the surface it is not showing would be focusable with
    // nowhere to be drawn — which is why it is in no control and no cell.
    for (const key of [
      "conversation:tab:sessions",
      "conversation:tab:transcript",
      "sessions:earlier",
      "sessions:later",
    ]) {
      expect([key, entries.keys.includes(key)]).toEqual([key, false]);
    }
    expect(entries.regionOf("box:sessions:viewport")).toBeUndefined();
    expect(app.presenter.grid.rows().join("\n")).not.toContain("none retained");

    // Routed the way a person routes it: the pointer on the surface's own
    // heading, reduced into the state the next frame is composed from.
    const routing = yield* actionOf(app.presenter, entries, "sessions:heading");
    const routed = reduceRepl(initialState("reference"), routing, model, IDLE).state;
    const sessions = yield* app.commit({ state: routed });
    expect(sessions.keys).toContain("conversation:tab:sessions");
    expect(sessions.keys).toContain("conversation:tab:transcript");
    expect(sessions.regionOf("box:sessions:viewport")).toBeDefined();
    for (const key of ["footer:input", "draft:send", "reading:earlier", "reading:later"]) {
      expect([key, sessions.keys.includes(key)]).toEqual([key, false]);
    }
    expect(sessions.regionOf("box:reading:viewport")).toBeUndefined();
    expect(sessions.regionOf("box:draft")).toBeUndefined();
    expect(app.presenter.grid.rows().join("\n")).not.toContain("DRAFT");

    // What stays is the way between them, on either route. A narrow frame has
    // no inspection column, so the Bindings and the Sidekick are not on it.
    for (const frame of [entries, sessions]) {
      for (const key of surfaces) {
        expect([key, frame.keys.includes(key)]).toEqual([key, true]);
      }
      for (const key of ["tab:bindings", "tab:sidekick", "sidekick:message"]) {
        expect([key, frame.keys.includes(key)]).toEqual([key, false]);
      }
    }
  });

  it("F1: below the minimum the frame is an explicit refusal with nothing targetable", function* () {
    const sizes = [{ columns: 71, rows: 20 }, { columns: 72, rows: 19 }, TOO_SMALL];
    const app = yield* useApplication(yield* emptyModel(), sizes[0]);
    for (const size of sizes) {
      const frame = yield* app.commit({ size });
      expect(frame.committed.manifest.profile).toBe("too-small");
      expect(placedRegions(frame)).toEqual(["box:root", "box:refusal"]);
      // A control that is not in the frame cannot be reached by a pointer either.
      expect(targetKeys(app.presenter, frame)).toEqual([]);
      // It says the minimum, that growing recovers, and that Escape leaves.
      const shown = app.presenter.grid.rows().join(" ");
      expect(shown).toContain("72x20");
      expect(shown).toContain("larger");
      expect(shown).toContain("Escape");
    }
    const recovered = yield* app.commit({ size: NARROW });
    expect(recovered.committed.manifest.profile).toBe("narrow");
    expect(targetKeys(app.presenter, recovered).length).toBeGreaterThan(0);
  });

  it("F1: Sessions says so when there is nothing in it", function* () {
    const app = yield* useApplication(yield* emptyModel(), WIDE);
    const frame = yield* app.commit();
    const shown = (id: string): string => {
      const bounds = frame.regionOf(id);
      if (bounds === undefined) {
        throw new Error(`this frame placed no ${id}`);
      }
      return app.presenter.grid.textIn(bounds).join("\n");
    };

    expect(shown("box:sidebar")).toContain("(none retained)");
    expect(shown("box:transcript")).toContain("No Round yet");
    // Nothing is read, and nothing pretends to be: the reading is blank cells.
    expect(readingRows(app.presenter, frame).join("").trim()).toBe("");
    expect(frame.committed.manifest.profile).toBe("wide");
  });

  // Retired for #881 PR 3: "F1: compact geometry groups marker labels and
  // keeps every marker's identity".
  //
  // It asserted that a compact band shares *labels* and that each marker
  // names the others it shares one with. The band no longer has labels: it
  // places marks at engine-measured columns, and a group is the positions
  // that landed on the same one. Its surviving claim — a compact band never
  // costs a reader the ability to reach an exact position — is now
  // `repl-history.test.ts`'s "groups collisions deterministically, and keeps
  // every member", which makes it against the real engine at two widths and
  // checks the ordinals as well as the markers.

  it("F1: resizing through every profile renames no control, and refuses below the minimum", function* () {
    const app = yield* useApplication(yield* emptyModel(), WIDE);
    const first = yield* app.commit();
    // Already a fresh array, so it is sorted in place: the Node typecheck's
    // `lib` is ES2022 and `toSorted` is ES2023.
    const keys = [...first.keys].sort();
    expect(keys.length).toBeGreaterThan(0);

    // Across the three drawable profiles, a smaller frame admits fewer rows —
    // that is what measured admission is for. What resizing must not do is
    // *rename* anything: every control that is still shown is the same key it
    // was.
    const profiles = [first.committed.manifest.profile];
    for (const size of [MEDIUM, NARROW]) {
      const frame = yield* app.commit({ size });
      profiles.push(frame.committed.manifest.profile);
      const shared = frame.keys.filter((key) => keys.includes(key));
      expect(shared).toEqual(expect.arrayContaining(["draft:new", "identity:repl"]));
      expect(frame.keys).toContain(focusedKey(app.presenter));
    }

    // Below the minimum there is nothing to keep: that frame draws its refusal
    // and places no control.
    const refused = yield* app.commit({ size: TOO_SMALL });
    profiles.push(refused.committed.manifest.profile);
    expect(profiles).toEqual(["wide", "medium", "narrow", "too-small"]);
    expect(targetKeys(app.presenter, refused)).toEqual([]);

    // The refusal clears focus; recovery enters the first wide region.
    const back = yield* app.commit({ size: WIDE });
    expect([...back.keys].sort()).toEqual(keys);
    expect(focusedKey(app.presenter)).toBe("conversation:tab:sessions");
  });

  it("UI5: the timeline is placed in the footer, not at the frame's origin", function* () {
    const app = yield* useApplication(yield* referenceModel(), WIDE);
    for (const size of [WIDE, NARROW]) {
      const frame = yield* app.commit({ size });
      const history = frame.regionOf("box:history");
      const bar = frame.regionOf("box:round-bar");
      if (history === undefined || bar === undefined) {
        throw new Error("every drawable frame has a footer");
      }

      // One row, full width, with a divider between it and the round bar.
      expect(history).toEqual({
        x: 0,
        y: size.rows - 1,
        width: size.columns,
        height: 1,
      });
      expect(history.y).toBeGreaterThan(frame.regionOf("box:identity")?.y ?? 0);
      expect(bar.y + bar.height).toBe(history.y - 1);
      expect(app.presenter.grid.rows()[history.y - 1]).toBe("─".repeat(size.columns));
      // And what the terminal actually holds on that row is the band's own
      // surface, for the full width of the footer: the controls it carries sit
      // inside it.
      const rows = app.presenter.grid.rows();
      expect(rows[history.y]).toMatch(/^\s*1 \S/);
      expect(within(history, frame.boundsOf("rail:round:1"))).toBe(true);
      expect(within(frame.regionOf("box:identity"), frame.boundsOf("identity:repl"))).toBe(true);
    }
  });

  it("UI5: a refusal has no band to place and no cell to aim at", function* () {
    const app = yield* useApplication(yield* emptyModel(), TOO_SMALL);
    const frame = yield* app.commit();

    expect(frame.committed.manifest.profile).toBe("too-small");
    // No band row placed at all rather than an empty rectangle: a renderer given
    // a zero rectangle draws rows into it.
    expect(frame.regionOf("box:history")).toBeUndefined();
    // The sentence and nothing else. It is the frame's own — below the minimum
    // there is no row to describe — and nothing on this screen is a target.
    expect(targetKeys(app.presenter, frame)).toEqual([]);
    const shown = app.presenter.grid.rows().join(" ");
    expect(shown).toContain("larger");
    expect(shown).toContain("Escape");
  });

  it("UI5: every visible action has its own geometry in the frame's target map", function* () {
    const app = yield* useApplication(yield* journalModel(["one", "two"]));
    const frame = yield* app.commit();
    const history = frame.regionOf("box:history");
    if (history === undefined) {
      throw new Error("every drawable frame has a History row");
    }
    const { map } = frame.committed.rendered;

    // The timeline's numbers sit side by side on one row, each as wide as its
    // own label — so a pointer on one reaches that one and not its neighbour.
    const placed = frame.targets.filter((target) => target.bounds.y === history.y);
    expect(placed.length).toBeGreaterThan(1);
    for (const one of placed) {
      expect(one.bounds.height).toBe(1);
      // And every column of it answers with this node and no other.
      for (let x = one.bounds.x; x < one.bounds.x + one.bounds.width; x += 1) {
        expect([x, map.at(x, one.bounds.y)]).toEqual([x, one.node]);
      }
    }

    // No two of them overlap, which is what makes the column a pointer lands
    // on an unambiguous answer.
    const sorted = [...placed].sort((one, other) => one.bounds.x - other.bounds.x);
    for (let at = 1; at < sorted.length; at += 1) {
      const left = sorted[at - 1].bounds;
      expect(sorted[at].bounds.x).toBeGreaterThanOrEqual(left.x + left.width);
    }

    // Each number owns its cells. The rest of the row has no pointer target.
    const band = history;
    for (let x = band.x; x < band.x + band.width; x += 1) {
      const chip = placed.find(
        (target) => target.bounds.x <= x && x < target.bounds.x + target.bounds.width,
      );
      expect([x, map.at(x, band.y)]).toEqual([x, chip?.node]);
    }
  });

  it("F1: a pointer against a control the refusal hides reaches nothing", function* () {
    const app = yield* useApplication(yield* referenceModel(), NARROW);
    const closed = yield* app.commit();
    const opening = yield* actionOf(app.presenter, closed, "draft:new");
    const model = yield* referenceModel();
    const state = reduceRepl(initialState("reference"), opening, model, IDLE).state;
    const visible = yield* app.commit({ state });
    const input = visible.targets.find(
      (target) => app.presenter.tree.keyOf(target.node) === "footer:input",
    );
    expect(input).toBeDefined();
    if (input === undefined) {
      throw new Error("the narrow frame draws the footer input");
    }
    // The same place, now under a refusal.
    const refused = yield* app.commit({ size: TOO_SMALL });
    expect(refused.targets).toEqual([]);
    expect(
      resolvePointer(refused.committed.rendered, {
        column: input.bounds.x,
        row: input.bounds.y,
      }),
    ).toBeUndefined();
  });
});

/** A clock the test moves, so "no timer" is something it can observe. */
interface TestClock {
  /** How many waits were ever scheduled. */
  waits: number;
  now: number;
  install(): Operation<void>;
  /** Advance and release every wait outstanding right now. */
  tick(seconds: number): Operation<void>;
}

function controllableClock(): TestClock {
  let pending: (() => void)[] = [];
  const clock: TestClock = {
    waits: 0,
    now: 0,
    install(): Operation<void> {
      return ReplClock.around(
        {
          // deno-lint-ignore require-yield
          *now(): Operation<number> {
            return clock.now;
          },
          *wait(): Operation<void> {
            clock.waits += 1;
            const waiter = withResolvers<void>();
            pending.push(() => waiter.resolve());
            yield* waiter.operation;
          },
        },
        { at: "min" },
      );
    },
    *tick(seconds: number): Operation<void> {
      clock.now += seconds;
      const releasing = pending;
      pending = [];
      for (const release of releasing) {
        release();
      }
      yield* settled();
    },
  };
  return clock;
}

describe("REPL terminal: a screen without colour", () => {
  /** One frame with the first tab stop focused, drawn while `NO_COLOR` has this value. */
  function* drawn(model: ReplModel, size: ReplTerminalSize, value: string | undefined) {
    return yield* scoped(function* () {
      yield* API.Env.around({
        *env([name], next) {
          return name === "NO_COLOR" ? value : yield* next(name);
        },
      });
      const presenter = yield* usePresenter(size);
      yield* presenter.commit(viewOf(model, size));
      yield* presenter.tree.dispatch({ kind: "key", key: "Tab" });
      const node = presenter.tree.focused();
      const focused = node === undefined ? undefined : presenter.tree.keyOf(node);
      const observed = yield* presenter.commit(viewOf(model, size, { focused }));
      // The screen as a new terminal receives it, rather than what changed since.
      presenter.renderer.invalidate();
      yield* presenter.commit(viewOf(model, size, { focused }));
      const output = new TextDecoder().decode(presenter.renderer.last()?.output);
      return {
        output,
        focused,
        rows: presenter.grid.rows(),
        bounds: observed.keys.map((key) => [key, observed.boundsOf(key)]),
      };
    });
  }

  it("writes no colour and moves nothing while NO_COLOR is set to anything but nothing", function* () {
    const model = yield* referenceModel();
    // Every SGR parameter that sets a foreground or a background.
    // deno-lint-ignore no-control-regex
    const colour = /\x1b\[(?:\d+;)*(?:[34][0-8]|9[0-7]|10[0-7])(?:;\d+)*m/;
    // deno-lint-ignore no-control-regex
    const underline = /\x1b\[(?:\d+;)*4m/;
    for (const size of [WIDE, MEDIUM, NARROW]) {
      const coloured = yield* drawn(model, size, undefined);
      expect(coloured.output).toMatch(colour);
      expect(coloured.output).not.toMatch(underline);
      expect((yield* drawn(model, size, "")).output).toBe(coloured.output);
      for (const value of ["1", "0", "false"]) {
        const plain = yield* drawn(model, size, value);
        expect(plain.focused).toBe(coloured.focused);
        expect(plain.output).not.toMatch(colour);
        expect(plain.output).toMatch(underline);
        expect(plain.bounds).toEqual(coloured.bounds);
        expect(plain.rows).toEqual(coloured.rows);
      }
    }
  });
});

describe("REPL terminal: frame and renderer ownership", () => {
  it("H1: a frame advances only once every subscriber has applied the last one", function* () {
    const clock = controllableClock();
    yield* clock.install();
    const frames = yield* useReplFrames();

    // One ancestor, two participants beneath it: one animation, one clock.
    const first = yield* frames.subscribe({
      owner: "page",
      participants: [
        ["left", "page", "root"],
        ["right", "page", "root"],
      ],
    });
    const second = yield* frames.subscribe({
      owner: "footer",
      participants: [["footer"]],
    });
    if (!first.ok) {
      throw first.error;
    }
    if (!second.ok) {
      throw second.error;
    }
    yield* settled();

    expect(frames.demanded()).toBe(true);
    expect(frames.published()).toBe(0);
    expect(clock.waits).toBe(1);

    yield* clock.tick(1 / 60);
    expect(frames.published()).toBe(1);
    expect(frames.outstanding()).toBe(2);
    // Nothing further is scheduled while anybody still owes this frame.
    expect(clock.waits).toBe(1);

    const received = yield* first.value.next();
    expect(received.id).toBe(1);
    expect(received.delta).toBe(0);
    yield* settled();
    // Received, not applied: drawing with a timestamp suspends, and the stream
    // has to wait for the drawing rather than for the handover.
    expect(first.value.received()).toBe(1);
    expect(first.value.applied()).toBe(0);
    expect(frames.outstanding()).toBe(2);
    expect(clock.waits).toBe(1);

    first.value.acknowledge();
    yield* settled();
    expect(first.value.applied()).toBe(1);
    expect(frames.outstanding()).toBe(1);
    expect(clock.waits).toBe(1);

    yield* second.value.next();
    second.value.acknowledge();
    yield* settled();
    expect(frames.outstanding()).toBe(0);
    // Now, and only now.
    expect(clock.waits).toBe(2);

    yield* clock.tick(1 / 30);
    expect(frames.published()).toBe(2);
    const later = yield* first.value.next();
    expect(later.id).toBe(2);
    // Seconds, because that is what the layout engine's transitions take.
    expect(later.delta).toBeCloseTo(1 / 30, 6);
  });

  it("H1: a subscriber holding a frame holds the whole stream until it applies it", function* () {
    const clock = controllableClock();
    yield* clock.install();
    const frames = yield* useReplFrames();

    const holding = yield* frames.subscribe({
      owner: "page",
      participants: [["page"]],
    });
    const prompt = yield* frames.subscribe({
      owner: "footer",
      participants: [["footer"]],
    });
    if (!holding.ok) {
      throw holding.error;
    }
    if (!prompt.ok) {
      throw prompt.error;
    }
    yield* settled();
    yield* clock.tick(1 / 60);

    // One receives its frame and holds it, as a subscriber does while it is
    // laying out and drawing.
    const held = yield* holding.value.next();
    expect(held.id).toBe(1);
    // The other applies and says so.
    yield* prompt.value.next();
    prompt.value.acknowledge();
    yield* settled();

    // Still one frame, still one timer: the holder's work has not finished.
    expect(frames.published()).toBe(1);
    expect(frames.outstanding()).toBe(1);
    expect(clock.waits).toBe(1);
    // Releasing the clock changes nothing while the frame is unapplied.
    yield* clock.tick(1 / 60);
    expect(frames.published()).toBe(1);
    expect(clock.waits).toBe(1);

    holding.value.acknowledge();
    yield* settled();
    expect(frames.outstanding()).toBe(0);
    expect(clock.waits).toBe(2);
  });

  it("H1: cancelling a holder drops its demand without claiming it applied anything", function* () {
    const clock = controllableClock();
    yield* clock.install();
    const frames = yield* useReplFrames();

    const prompt = yield* frames.subscribe({
      owner: "footer",
      participants: [["footer"]],
    });
    if (!prompt.ok) {
      throw prompt.error;
    }

    // The handle is read *after* the cancellation has fully unwound, not from
    // inside a destructor: destructors run in reverse, so a reading registered
    // by the holder would run before the subscription's own teardown and would
    // miss anything that teardown did.
    let handle: ReplFrameSubscription | undefined;
    const holder = yield* spawn(function* (): Operation<void> {
      const held = yield* frames.subscribe({
        owner: "page",
        participants: [["page"]],
      });
      if (!held.ok) {
        throw held.error;
      }
      handle = held.value;
      // Received, and then cancelled part-way through applying it.
      yield* held.value.next();
      yield* suspend();
    });
    yield* settled();
    yield* clock.tick(1 / 60);
    yield* settled();

    yield* prompt.value.next();
    prompt.value.acknowledge();
    yield* settled();
    expect(frames.outstanding()).toBe(1);
    expect(clock.waits).toBe(1);

    yield* holder.halt();
    yield* settled();

    // Its demand is gone, so the stream moves; its acknowledgement never
    // arrived, because it never finished the frame.
    expect(handle?.received()).toBe(1);
    expect(handle?.applied()).toBe(0);
    expect(frames.outstanding()).toBe(0);
    expect(clock.waits).toBe(2);
    // The frame it was holding is not counted as drawn anywhere.
    expect(frames.published()).toBe(1);
  });

  it("H1: no demand outlives a subscription, at any turn of its life", function* () {
    // The same walk, for the other resource this slice publishes: whichever turn
    // puts the subscriber in the demand set, the removal for it already exists.
    for (let turns = 0; turns <= 6; turns += 1) {
      const clock = controllableClock();
      yield* scoped(function* (): Operation<void> {
        yield* clock.install();
        const frames = yield* useReplFrames();

        const task = yield* spawn(function* (): Operation<void> {
          const held = yield* frames.subscribe({
            owner: "page",
            participants: [["page"]],
          });
          if (!held.ok) {
            throw held.error;
          }
          yield* suspend();
        });
        for (let turn = 0; turn < turns; turn += 1) {
          yield* sleep(0);
        }
        yield* task.halt();
        yield* settled();

        expect(frames.demanded()).toBe(false);
        expect(frames.outstanding()).toBe(0);
      });
    }
  });

  it("H1: a settled tree schedules no timer at all", function* () {
    const clock = controllableClock();
    yield* clock.install();
    const frames = yield* useReplFrames();

    yield* settled();
    expect(frames.demanded()).toBe(false);
    expect(clock.waits).toBe(0);

    const holder = yield* spawn(function* (): Operation<void> {
      const held = yield* frames.subscribe({
        owner: "page",
        participants: [["page"]],
      });
      if (!held.ok) {
        throw held.error;
      }
      yield* suspend();
    });
    yield* settled();
    expect(clock.waits).toBe(1);

    yield* holder.halt();
    yield* settled();
    expect(frames.demanded()).toBe(false);
    yield* clock.tick(1);
    yield* settled();
    // The released wait published nothing and scheduled nothing after it.
    expect(frames.published()).toBe(0);
    expect(clock.waits).toBe(1);
  });

  it("H1: a cross-component animation belongs to exactly its nearest common ancestor", function* () {
    const clock = controllableClock();
    yield* clock.install();
    const frames = yield* useReplFrames();
    const participants = [
      ["left", "page", "root"],
      ["right", "page", "root"],
    ];

    expect(nearestCommonAncestor(participants)).toBe("page");

    const owned = yield* frames.subscribe({ owner: "page", participants });
    expect(owned.ok).toBe(true);

    // A participant cannot own it: its own lifetime is shorter than the
    // animation's.
    const byParticipant = yield* frames.subscribe({
      owner: "left",
      participants,
    });
    expect(byParticipant.ok).toBe(false);
    // Nor can a grandparent: it would hold the clock for a subtree that stopped.
    const byAncestor = yield* frames.subscribe({ owner: "root", participants });
    expect(byAncestor.ok).toBe(false);
    if (byAncestor.ok) {
      throw new Error("a distant ancestor must not own this animation");
    }
    expect(byAncestor.error.name).toBe("ReplFrameOwnerError");
    expect(byAncestor.error.message).toContain("page");

    yield* settled();
    // The two refusals registered no demand, so there is exactly one clock.
    expect(clock.waits).toBe(1);
    yield* clock.tick(1 / 60);
    expect(frames.outstanding()).toBe(1);
  });

  it("H1: rendered bytes are copied out before the engine reuses its view", function* () {
    const app = yield* useApplication(yield* referenceModel(), NARROW);
    const narrow = yield* app.commit();
    const held = narrow.committed.rendered.output;
    const witnessed = Array.from(held);
    expect(witnessed.length).toBeGreaterThan(0);

    // A second render writes over the engine's output region, and a resize
    // grows its memory, which detaches every view into the old buffer.
    yield* app.commit({ size: MEDIUM });
    yield* app.commit({ size: WIDE });

    expect(Array.from(held)).toEqual(witnessed);
  });

  it("H1: what a caller does to bytes it holds cannot change a later render", function* () {
    // The same three frames through two renderers. One caller scribbles over
    // every result it is handed; the other leaves them alone. A renderer whose
    // result aliased the engine's memory would have the scribbling corrupt the
    // state the next frame is diffed against, and the two sequences would part.
    const model = yield* referenceModel();
    const sequence: readonly ReplTerminalSize[] = [NARROW, MEDIUM, NARROW];

    const tampered: number[][] = [];
    yield* scoped(function* (): Operation<void> {
      const app = yield* useApplication(model, NARROW);
      for (const size of sequence) {
        const rendered = (yield* app.commit({ size })).committed.rendered;
        tampered.push(Array.from(rendered.output));
        rendered.output.fill(0);
      }
    });

    const clean: number[][] = [];
    yield* scoped(function* (): Operation<void> {
      const app = yield* useApplication(model, NARROW);
      for (const size of sequence) {
        clean.push(Array.from((yield* app.commit({ size })).committed.rendered.output));
      }
    });

    expect(tampered[0].length).toBeGreaterThan(0);
    expect(tampered).toEqual(clean);
  });

  it("H1: a frame drawn after a removal draws only what is still mounted", function* () {
    const app = yield* useApplication(yield* referenceModel());
    const { tree } = app.presenter;
    const before = yield* app.commit({ state: app.opened });
    const going = tree.mounted().find((id) => tree.keyOf(id) === "drawer:close");
    if (going === undefined) {
      throw new Error("the drawer's Close is mounted before the removal");
    }
    expect(before.keys).toContain("drawer:close");

    // The reading loses the drawer, and the next frame is committed from it.
    const after = yield* app.commit({ state: app.closed });
    expect(tree.mounted()).not.toContain(going);

    // The mounted tree is the only source of renderable nodes: a row that has
    // gone is not drawn, and is therefore not a target either.
    expect(after.committed.rendered.map.targets.map((target) => target.node)).not.toContain(going);
    expect(after.keys).not.toContain("drawer:close");
    expect(after.committed.rendered.map.targets.length).toBeGreaterThan(0);
  });

  it("H1: both engines recover geometry when historical element ids fill the table", function* () {
    const renderer = yield* useReplRenderer(WIDE);
    const frames = 140;
    for (let frame = 0; frame < frames; frame += 1) {
      const ids = Array.from({ length: 32 }, (_, row) => `saturation-${frame}-${row}`);
      const ops = [
        open("root", { layout: { direction: "ttb" } }),
        ...ids.flatMap((id) => [
          open(id, { layout: { width: fixed(8), height: fixed(1) } }),
          text("target"),
          close(),
        ]),
        close(),
      ];
      const measured = yield* renderer.measure(ops, WIDE);
      if (!measured.ok) {
        throw measured.error;
      }
      expect(ids.filter((id) => measured.value.boundsOf(id) === undefined)).toEqual([]);

      const drawn = yield* renderer.draw({
        ops,
        boxes: ids.map((id) => ({ id, node: id, control: true })),
        scrolls: [],
        regions: ["root"],
        tree: frame,
        size: WIDE,
        deltaTime: 0,
        pointer: undefined,
      });
      if (!drawn.ok) {
        throw drawn.error;
      }
      expect(drawn.value.map.targets.map((target) => target.id)).toEqual(ids);
      expect(drawn.value.map.regionOf("root")).toBeDefined();
      expect(drawn.value.tree).toBe(frame);
    }
    expect(renderer.engines()).toEqual({ measuring: 2, drawing: 2 });
  });

  it("H1: capacity replacement redraws the identical logical frame", function* () {
    // Deliberately more than any of the supported profiles produces: the
    // engine's measurement arenas are sized from the dimensions it was built
    // for, and what this proves is that a renderer built when the terminal was
    // tiny recovers rather than refusing the frame the terminal now needs.
    const rows = 1000;
    const huge: ReplTerminalSize = { columns: 160, rows: rows + 10 };
    const ops: Op[] = [
      open("root", {
        layout: {
          width: fixed(huge.columns),
          height: fixed(huge.rows),
          direction: "ttb",
        },
      }),
    ];
    const ids: string[] = [];
    for (let at = 0; at < rows; at += 1) {
      const id = `row-${at}`;
      ids.push(id);
      ops.push(
        open(id, { layout: { width: fixed(huge.columns), height: fixed(1) } }),
        text(`a fairly long recorded value for row number ${at}`),
        close(),
      );
    }
    ops.push(close());
    const request = {
      ops,
      scrolls: [],
      boxes: ids.map((id) => ({ id, node: id, control: true })),
      regions: [] as string[],
      tree: 1,
      size: huge,
      deltaTime: 0,
      pointer: undefined,
    };

    yield* scoped(function* (): Operation<void> {
      // Built for a terminal far smaller than the frame it is about to be given.
      const renderer = yield* useReplRenderer({ columns: 20, rows: 5 });
      const measured = yield* renderer.measure(ops, huge);
      if (!measured.ok) {
        throw measured.error;
      }
      const drawn = yield* renderer.draw(request);
      if (!drawn.ok) {
        throw drawn.error;
      }

      expect(drawn.value.recovered).toBe(true);
      // The same logical frame: every row is a real target. Recovery is
      // invisible above this line.
      expect(drawn.value.map.targets.length).toBe(rows);
      expect(drawn.value.tree).toBe(1);

      // One replacement each, and no more: a frame this much larger than the
      // terminal these engines were built for overflows both arenas, so each
      // refuses once on its own pass and is rebuilt at the frame's own size.
      expect(renderer.engines()).toEqual({ measuring: 2, drawing: 2 });

      // Drawn again at the same size, it needs no recovery and places the same
      // controls under the same ids.
      const repeated = yield* renderer.draw(request);
      if (!repeated.ok) {
        throw repeated.error;
      }
      expect(repeated.value.recovered).toBe(false);
      expect(repeated.value.map.targets.map((target) => target.id)).toEqual(
        drawn.value.map.targets.map((target) => target.id),
      );
      // Reused, not rebuilt: drawing the same frame again creates nothing.
      expect(renderer.engines()).toEqual({ measuring: 2, drawing: 2 });
    });
  });
});

/** Everything the fake terminal was asked to do, and what it still holds. */
interface TerminalLog {
  /** Every raw-mode change, in order. */
  readonly raw: boolean[];
  /** Suspending writes that completed. */
  writes: number;
  readonly applied: string[];
  readonly reverted: string[];
  /** Unsuspending writes, which is how the final reset is written. */
  resets: number;
  /** Resize listeners still attached. */
  listeners: number;
  /** Byte sources still open. */
  readers: number;
  /** Byte sources ever opened. */
  opened: number;
  /** Whether a read is outstanding right now. */
  reading: boolean;
  /** How many times the input stream's cleanup has run. */
  cleanups: number;
  /** When set, the input stream's cleanup suspends on this until it is released. */
  holdCleanup: Operation<void> | undefined;
  /** Make the next cleanup suspend, so a test can prove the owner joins it. */
  holdNextCleanup(): void;
  /** Release a held cleanup. */
  releaseCleanup(): void;
  /** Fail the outstanding read, the way a terminal that broke mid-read does. */
  fail(cause: Error): void;
  size: ReplTerminalSize;
  /** When set, a suspending write never completes. */
  hold: boolean;
  feed(bytes: Uint8Array): void;
  end(): void;
  resized(size: ReplTerminalSize): void;
}

/** A terminal the test owns completely, and a host that installs it. */
function recordingTerminal(size: ReplTerminalSize = { columns: 160, rows: 36 }): {
  log: TerminalLog;
  install(): Operation<void>;
} {
  const queue: Uint8Array[] = [];
  const watchers = new Set<() => void>();
  /** The outstanding read, which only the fake or its cleanup may settle. */
  let waiting:
    | {
        resolve(result: IteratorResult<Uint8Array, void>): void;
        reject(cause: Error): void;
      }
    | undefined;
  let ended = false;
  let release: (() => void) | undefined;

  const log: TerminalLog = {
    raw: [],
    writes: 0,
    applied: [],
    reverted: [],
    resets: 0,
    listeners: 0,
    readers: 0,
    opened: 0,
    reading: false,
    cleanups: 0,
    holdCleanup: undefined,
    size,
    hold: false,
    holdNextCleanup(): void {
      const held = withResolvers<void>();
      release = held.resolve;
      log.holdCleanup = held.operation;
    },
    releaseCleanup(): void {
      const open = release;
      release = undefined;
      log.holdCleanup = undefined;
      open?.();
    },
    fail(cause: Error): void {
      const pending = waiting;
      waiting = undefined;
      log.reading = false;
      pending?.reject(cause);
    },
    feed(bytes: Uint8Array): void {
      const pending = waiting;
      if (pending === undefined) {
        queue.push(bytes);
        return;
      }
      waiting = undefined;
      log.reading = false;
      pending.resolve({ done: false, value: bytes });
    },
    end(): void {
      ended = true;
      const pending = waiting;
      if (pending !== undefined) {
        waiting = undefined;
        log.reading = false;
        pending.resolve({ done: true, value: undefined });
      }
    },
    resized(next: ReplTerminalSize): void {
      log.size = next;
      for (const watcher of watchers) {
        watcher();
      }
    },
  };

  const host: ReplTerminalCapabilities = {
    interactive: () => true,
    size(): ReplTerminalSize {
      return log.size;
    },
    *write(bytes: Uint8Array): Operation<void> {
      if (log.hold) {
        // Never completes: what a terminal that has stopped accepting bytes
        // looks like from here, and where a cancellation can land.
        yield* suspend();
      }
      log.applied.push(new TextDecoder().decode(bytes));
      log.writes += 1;
      // A write that completed, which still costs the caller a turn.
      yield* sleep(0);
    },
    writeNow(bytes: Uint8Array): void {
      log.reverted.push(new TextDecoder().decode(bytes));
      log.resets += 1;
    },
    setRaw(raw: boolean): void {
      log.raw.push(raw);
    },
    input(): Stream<Uint8Array, void> {
      return resource<Subscription<Uint8Array, void>>(function* (provide) {
        let open = false;
        // Registered before the reader is acquired: a scope cancelled between
        // the two must leave nothing holding the terminal's input.
        yield* ensure(function* (): Operation<void> {
          log.cleanups += 1;
          if (open) {
            open = false;
            log.readers -= 1;
            // Actively cancelled. A cleanup that waited for this read to end on
            // its own would need another keystroke to get one — which is the
            // defect this stream exists to remove.
            const pending = waiting;
            waiting = undefined;
            log.reading = false;
            pending?.resolve({ done: true, value: undefined });
          }
          const held = log.holdCleanup;
          if (held !== undefined) {
            yield* held;
          }
        });
        log.readers += 1;
        log.opened += 1;
        open = true;
        yield* provide({
          *next(): Operation<IteratorResult<Uint8Array, void>> {
            // Always one suspension per chunk, buffered or not: the reader turns
            // one chunk into many decoded events, and draining a buffer without
            // yielding hands them over faster than the scanner takes them.
            const pending = withResolvers<IteratorResult<Uint8Array, void>>();
            const head = queue.shift();
            if (head !== undefined) {
              pending.resolve({ done: false, value: head });
            } else if (ended) {
              pending.resolve({ done: true, value: undefined });
            } else {
              log.reading = true;
              waiting = { resolve: pending.resolve, reject: pending.reject };
            }
            return yield* pending.operation;
          },
        });
      });
    },
    onResize(listener: () => void): () => void {
      watchers.add(listener);
      log.listeners += 1;
      return () => {
        watchers.delete(listener);
        log.listeners -= 1;
      };
    },
  };

  return { log, install: () => installReplTerminal(host) };
}

/** What every exit owes the terminal. */
function givenBack(log: TerminalLog): void {
  // Exactly once, however the owner ended.
  expect(log.resets).toBe(1);
  expect(log.reverted).toHaveLength(1);
  expect(log.reverted[0]).toContain("\x1b[?2004l");
  if (log.applied.length > 0) {
    expect(log.applied[0]).toContain("\x1b[?2004h");
  }
  expect(log.raw[log.raw.length - 1]).toBe(false);
  expect(log.listeners).toBe(0);
  expect(log.readers).toBe(0);
  expect(log.reading).toBe(false);
  // One cleanup for each time the source was opened, and no more: a cleanup that
  // ran twice would release something twice, and one that never ran would have
  // left a reader on the terminal. A scope cancelled before the stream was ever
  // subscribed opened nothing and so owes nothing — 0 and 0 is the same claim.
  expect(log.cleanups).toBe(log.opened);
}

const BYTES = new TextEncoder();

/** Wait for one screen event of this kind, over a bounded number of turns. */
function* until_(
  events: { next(): Operation<IteratorResult<ReplScreenEvent, void>> },
  kind: ReplScreenEvent["kind"],
): Operation<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    const next = yield* events.next();
    if (next.done === true) {
      throw new Error(`the screen ended before it said ${kind}`);
    }
    if (next.value.kind === kind) {
      return;
    }
  }
  throw new Error(`the screen never said ${kind}`);
}

/**
 * A readable whose reader fails the way a host's can.
 *
 * Structural, so a row can put a rejecting `cancel()` or a throwing
 * `releaseLock()` behind the production stream — which `Deno.stdin` will never do
 * on request, and which is exactly the case that decides whether a command
 * reports an orderly exit over a read it never joined.
 */
function failingReadable(options: {
  readonly cancel?: "reject" | "resolve";
  readonly release?: "throw" | "return";
}): {
  readonly source: object;
  readonly steps: () => string[];
} {
  const steps: string[] = [];
  const source = {
    getReader(): object {
      return {
        read(): Promise<IteratorResult<Uint8Array>> {
          steps.push("read");
          // Never settles on its own: what a terminal with nobody typing at it
          // looks like, and the only state in which releasing it is interesting.
          return new Promise<IteratorResult<Uint8Array>>(() => {});
        },
        cancel(): Promise<void> {
          steps.push("cancel");
          return options.cancel === "reject"
            ? Promise.reject(new Error("the host would not cancel the read"))
            : Promise.resolve();
        },
        releaseLock(): void {
          steps.push("releaseLock");
          if (options.release === "throw") {
            throw new Error("the host would not release the lock");
          }
        },
      };
    },
  };
  return { source, steps: () => [...steps] };
}

describe("REPL terminal: releasing this host's standard input", () => {
  it("UI2: a cancellation that fails is a terminal failure, not a quiet exit", function* () {
    const readable = failingReadable({ cancel: "reject" });
    let raised: Error | undefined;

    try {
      yield* scoped(function* (): Operation<void> {
        const reading = yield* readerStream(readable.source);
        yield* spawn(function* (): Operation<void> {
          // One read outstanding, which nothing will ever satisfy.
          yield* reading.next();
        });
        yield* sleep(0);
      });
    } catch (error) {
      raised = error instanceof Error ? error : new Error(String(error));
    }

    // The failure is reported rather than swallowed: a command that returned an
    // orderly outcome here would be claiming it joined a read it did not.
    expect(raised).toBeDefined();
    expect(raised?.message).toContain("would not cancel");
    // And both steps were still attempted: the lock is what the next thing to run
    // needs released, so it is not skipped because cancelling failed.
    expect(readable.steps()).toEqual(["read", "cancel", "releaseLock"]);
  });

  it("UI2: a lock that will not release is a terminal failure too", function* () {
    const readable = failingReadable({ release: "throw" });
    let raised: Error | undefined;

    try {
      yield* scoped(function* (): Operation<void> {
        const reading = yield* readerStream(readable.source);
        yield* spawn(function* (): Operation<void> {
          yield* reading.next();
        });
        yield* sleep(0);
      });
    } catch (error) {
      raised = error instanceof Error ? error : new Error(String(error));
    }

    expect(raised?.message).toContain("would not release");
    expect(readable.steps()).toEqual(["read", "cancel", "releaseLock"]);
  });

  it("UI2: a release that fails fabricates no end of input, and restores once", function* () {
    const readable = failingReadable({ cancel: "reject" });
    const terminal = recordingTerminal();
    const clock = controllableClock();
    const seen: string[] = [];
    let raised: Error | undefined;

    try {
      yield* scoped(function* (): Operation<void> {
        // The production stream, behind the production terminal host and screen,
        // over a reader that cannot be released.
        yield* installReplTerminal({
          interactive: () => true,
          size: () => terminal.log.size,
          write: () => sleep(0),
          writeNow: () => {
            terminal.log.resets += 1;
          },
          setRaw: (raw: boolean) => {
            terminal.log.raw.push(raw);
          },
          input: () => readerStream(readable.source),
          onResize: () => () => {},
        });
        yield* clock.install();
        const screen = yield* useReplScreen();
        const events = yield* screen.events();
        yield* spawn(function* (): Operation<void> {
          while (true) {
            const next = yield* events.next();
            if (next.done === true) {
              seen.push("closed");
              return;
            }
            seen.push(next.value.kind);
          }
        });
        yield* settled();
      });
    } catch (error) {
      raised = error instanceof Error ? error : new Error(String(error));
    }

    expect(raised?.message).toContain("would not cancel");
    // No end of input was invented on the way out. An `eof` here would tell the
    // command the person had closed their terminal, which nobody did.
    expect(seen).not.toContain("eof");
    expect(seen).not.toContain("closed");
    // And the modes still went back, exactly once, before the failure propagated.
    expect(terminal.log.resets).toBe(1);
    expect(terminal.log.raw[terminal.log.raw.length - 1]).toBe(false);
  });

  it("UI2: releasing is attempted once, however many times teardown runs", function* () {
    const readable = failingReadable({});
    yield* scoped(function* (): Operation<void> {
      const reading = yield* readerStream(readable.source);
      yield* spawn(function* (): Operation<void> {
        yield* reading.next();
      });
      yield* sleep(0);
    });
    // One acquisition, one release of each kind: idempotent by construction,
    // because the reader is cleared before either step is attempted.
    expect(readable.steps()).toEqual(["read", "cancel", "releaseLock"]);
  });
});

describe("REPL terminal: an owned input stream, and what releasing it costs", () => {
  it("UI2: cleanup cancels the read it was holding, with no further byte", function* () {
    const terminal = recordingTerminal();
    const clock = controllableClock();

    yield* scoped(function* (): Operation<void> {
      yield* terminal.install();
      yield* clock.install();
      yield* useReplScreen();
      // A read is outstanding and nothing will satisfy it: no byte is fed, and
      // none is fed for the rest of this row.
      yield* settled();
      expect(terminal.log.reading).toBe(true);
      expect(terminal.log.readers).toBe(1);
    });

    // The scope that owned the stream has gone, and it did not wait for a byte
    // to do it. Cleanup cancelled the read instead, which is the whole change.
    yield* settled();
    expect(terminal.log.reading).toBe(false);
    expect(terminal.log.readers).toBe(0);
    expect(terminal.log.cleanups).toBe(1);
  });

  it("UI2: the owner does not return until the stream's cleanup has finished", function* () {
    const terminal = recordingTerminal();
    const clock = controllableClock();
    let returned = false;

    const owner = yield* spawn(function* (): Operation<void> {
      yield* scoped(function* (): Operation<void> {
        yield* terminal.install();
        yield* clock.install();
        yield* useReplScreen();
        yield* settled();
        expect(terminal.log.reading).toBe(true);
        // Held from here on: the cleanup this scope is about to run suspends.
        terminal.log.holdNextCleanup();
      });
      returned = true;
    });

    // Several turns with the cleanup held. The owner is unwinding and has not
    // finished: a cleanup that were started and not awaited would let it.
    yield* settled();
    yield* settled();
    expect(terminal.log.cleanups).toBe(1);
    expect(returned).toBe(false);

    terminal.log.releaseCleanup();
    yield* owner;
    expect(returned).toBe(true);
    expect(terminal.log.readers).toBe(0);
    expect(terminal.log.reading).toBe(false);
  });

  it("UI2: end of input closes the stream and leaves nothing holding the terminal", function* () {
    const terminal = recordingTerminal();
    const clock = controllableClock();

    yield* scoped(function* (): Operation<void> {
      yield* terminal.install();
      yield* clock.install();
      const screen = yield* useReplScreen();
      const events = yield* screen.events();
      // The first frame is the size this screen opened at.
      expect((yield* events.next()).done).toBe(false);
      yield* settled();
      terminal.log.end();
      // End of input is an ending, not a failure: the screen says so and the
      // stream closes under it.
      yield* until_(events, "eof");
    });

    yield* settled();
    givenBack(terminal.log);
  });

  it("UI2: a read that fails is a terminal failure, and still releases everything", function* () {
    const terminal = recordingTerminal();
    const clock = controllableClock();
    let raised: Error | undefined;

    try {
      yield* scoped(function* (): Operation<void> {
        yield* terminal.install();
        yield* clock.install();
        const screen = yield* useReplScreen();
        const events = yield* screen.events();
        expect((yield* events.next()).done).toBe(false);
        yield* settled();
        // A live terminal that broke mid-read. Not an ending: a command that
        // treated this as end of input would report an orderly finish for a
        // terminal it can no longer read.
        terminal.log.fail(new Error("the terminal stopped answering"));
        yield* suspend();
      });
    } catch (error) {
      raised = error instanceof Error ? error : new Error(String(error));
    }

    expect(raised?.message).toContain("stopped answering");
    yield* settled();
    // The same release a success owes, performed before the failure propagated.
    expect(terminal.log.resets).toBe(1);
    expect(terminal.log.raw[terminal.log.raw.length - 1]).toBe(false);
    expect(terminal.log.listeners).toBe(0);
    expect(terminal.log.readers).toBe(0);
    expect(terminal.log.cleanups).toBe(1);
  });
});

/**
 * A Node-shaped standard input this row pushes into by hand.
 *
 * The real `process.stdin` decides for itself when a paste becomes one chunk or
 * several, which is exactly what the assertion below must not depend on. This one
 * delivers precisely the chunks it is told to, so "two chunks were already
 * waiting" is a fact of the row rather than a hope about the host.
 */
function pushableInput(): NodeShapedInput & { push(text: string): void } {
  // oxlint-disable-next-line typescript/no-explicit-any
  const listeners = new Map<string, Array<(...args: any[]) => void>>();
  return {
    // oxlint-disable-next-line typescript/no-explicit-any
    on(event: string, listener: (...args: any[]) => void): unknown {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return undefined;
    },
    // oxlint-disable-next-line typescript/no-explicit-any
    off(event: string, listener: (...args: any[]) => void): unknown {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((one) => one !== listener),
      );
      return undefined;
    },
    resume(): unknown {
      return undefined;
    },
    pause(): unknown {
      return undefined;
    },
    push(text: string): void {
      for (const listener of listeners.get("data") ?? []) {
        listener(BYTES.encode(text));
      }
    },
  };
}

describe("REPL terminal: one suspension per chunk, buffered or not", () => {
  it("UI2: a ready continuation runs between two chunks that were already waiting", function* () {
    const stdin = pushableInput();
    const order: string[] = [];

    yield* scoped(function* (): Operation<void> {
      const subscription = yield* nodeInputStream(stdin);

      // Two distinct chunks, both delivered before anything consumes either.
      // This is the paste case: one chunk is not one keystroke, and the reader
      // downstream turns each of these into several decoded events.
      stdin.push("first");
      stdin.push("second");

      // A continuation that is ready the entire time. It is the measuring
      // instrument: if handing over an already-buffered chunk completes without
      // suspending, this never gets a turn between the two deliveries, and the
      // reader has drained its buffer faster than anyone could take from it.
      yield* spawn(function* (): Operation<void> {
        while (true) {
          order.push("other");
          yield* sleep(0);
        }
      });

      for (const expected of ["first", "second"]) {
        const next = yield* subscription.next();
        if (next.done) {
          throw new Error(`the stream ended before delivering ${expected}`);
        }
        order.push(`chunk:${new TextDecoder().decode(next.value)}`);
      }
    });

    const first = order.indexOf("chunk:first");
    const second = order.indexOf("chunk:second");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThan(first);
    // The whole claim, and the one a settled resolver cannot satisfy: something
    // else ran in between.
    expect(order.slice(first + 1, second)).toContain("other");
  });
});

describe("REPL terminal: giving the terminal back", () => {
  it("H2: a run that finishes stops the reader, drops every listener and resets once", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    const finished = yield* spawn(function* (): Operation<void> {
      const screen = yield* useReplScreen();
      const events = yield* screen.events();
      const first = yield* events.next();
      expect(first.done).toBe(false);
      if (first.done !== true) {
        expect(first.value.kind).toBe("resize");
      }
      // The reader is a task, and a task starts a turn after it is spawned.
      yield* settled();
      expect(terminal.log.raw).toEqual([true]);
      expect(terminal.log.opened).toBe(1);
      expect(terminal.log.resets).toBe(0);
    });

    yield* finished;
    yield* settled();
    givenBack(terminal.log);
    expect(terminal.log.opened).toBe(1);
  });

  it("H2: a refusal restores everything a success would have", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    const refusing = yield* spawn(function* (): Operation<Error> {
      yield* useReplScreen();
      yield* settled();
      // The owner decided it cannot go on. That is an outcome, not an exception,
      // and it owes the terminal exactly what any other outcome does.
      return new Error("this REPL needs a terminal at least 72x20");
    });

    const refusal = yield* refusing;
    expect(refusal.message).toContain("72x20");
    yield* settled();
    givenBack(terminal.log);
  });

  it("H2: a failure restores everything before it propagates", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    let raised: Error | undefined;
    try {
      // Its own scope, not a spawned task: a task's failure raises into its
      // owner, and what this test needs is the failure delivered to the caller
      // with the screen's own scope already unwound.
      yield* scoped(function* (): Operation<void> {
        yield* useReplScreen();
        yield* settled();
        throw new Error("the renderer could not draw this frame");
      });
    } catch (error) {
      raised = error instanceof Error ? error : new Error(String(error));
    }
    expect(raised?.message).toContain("could not draw");
    yield* settled();
    givenBack(terminal.log);
  });

  it("H2: a cancellation restores everything, including a reader mid-read", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    const task = yield* spawn(function* (): Operation<void> {
      yield* useReplScreen();
      yield* suspend();
    });
    yield* settled();
    // The reader is blocked on bytes that will never come, which is the state a
    // person pressing nothing leaves it in.
    expect(terminal.log.reading).toBe(true);
    expect(terminal.log.readers).toBe(1);

    yield* task.halt();
    yield* settled();
    givenBack(terminal.log);
  });

  it("H2: end of input is a lifecycle outcome, and shuts down like the others", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    const seen: ReplScreenEvent["kind"][] = [];
    const reading = yield* spawn(function* (): Operation<void> {
      const screen = yield* useReplScreen();
      const events = yield* screen.events();
      terminal.log.feed(BYTES.encode("\r"));
      terminal.log.end();
      while (true) {
        const next = yield* events.next();
        if (next.done === true) {
          return;
        }
        seen.push(next.value.kind);
        if (next.value.kind === "eof") {
          // The owner shuts down on end of input; it is not a key anybody claims.
          return;
        }
      }
    });

    yield* reading;
    expect(seen).toEqual(["resize", "input", "eof"]);
    yield* settled();
    givenBack(terminal.log);
  });

  it("H2: a cancellation during registration leaves no half-taken terminal", function* () {
    const terminal = recordingTerminal();
    terminal.log.hold = true;
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    const task = yield* spawn(function* (): Operation<void> {
      yield* useReplScreen();
      yield* suspend();
    });
    yield* settled();
    // Raw mode was taken; the mode sequence never landed.
    expect(terminal.log.raw).toEqual([true]);
    expect(terminal.log.writes).toBe(0);
    expect(terminal.log.opened).toBe(0);

    yield* task.halt();
    yield* settled();
    // Restored anyway, because the undo was registered before the do.
    givenBack(terminal.log);
  });

  it("H2: no reader and no resize listener outlives a cancellation, at any turn", function* () {
    // The mode write is the one window the other cancellation case can hold, and
    // it stops short of the reader and the listener. So this walks the owner's
    // whole life a turn at a time and cancels at each of them: whichever turn
    // opens the byte source or attaches the resize listener, the release for it
    // was already registered, so nothing is left behind.
    for (let turns = 0; turns <= 8; turns += 1) {
      const terminal = recordingTerminal();
      yield* scoped(function* (): Operation<void> {
        yield* terminal.install();
        const clock = controllableClock();
        yield* clock.install();

        const task = yield* spawn(function* (): Operation<void> {
          yield* useReplScreen();
          yield* suspend();
        });
        for (let turn = 0; turn < turns; turn += 1) {
          yield* sleep(0);
        }
        yield* task.halt();
        yield* settled();

        expect(terminal.log.readers).toBe(0);
        expect(terminal.log.listeners).toBe(0);
        // At most one reset, and exactly one once anything at all was taken.
        expect(terminal.log.resets).toBeLessThanOrEqual(1);
        if (terminal.log.raw.includes(true)) {
          expect(terminal.log.resets).toBe(1);
          expect(terminal.log.raw[terminal.log.raw.length - 1]).toBe(false);
        }
      });
    }
  });

  it("H2: nothing survives its owner, even the modes it never finished applying", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    const modes = replModes();
    expect(new TextDecoder().decode(modes.apply)).toContain("\x1b[?2004h");
    expect(new TextDecoder().decode(modes.revert)).toContain("\x1b[?2004l");
    expect(modes.apply.length).toBeGreaterThan(0);
    expect(modes.revert.length).toBeGreaterThan(0);

    const task = yield* spawn(function* (): Operation<void> {
      yield* useReplScreen();
      yield* suspend();
    });
    yield* settled();
    yield* task.halt();
    yield* settled();

    // Halting twice must not reset twice: the reset is the terminal's, and it
    // happens once.
    yield* task.halt();
    yield* settled();
    givenBack(terminal.log);
  });

  it("H2: the REPL screen brackets presentations while renderer bytes stay raw", function* () {
    const renderer = yield* useReplRenderer({ columns: 20, rows: 3 });
    const ops = [
      open("root", { layout: { width: fixed(20), height: fixed(3) } }),
      text("frame one"),
      close(),
    ];
    const request = {
      ops,
      boxes: [],
      scrolls: [],
      regions: [],
      tree: 1,
      size: { columns: 20, rows: 3 },
      deltaTime: 0,
      pointer: undefined,
    };
    const first = yield* renderer.draw(request);
    if (!first.ok) {
      throw first.error;
    }
    const output = new TextDecoder().decode(first.value.output);
    expect(output.startsWith("\x1b[?2026h")).toBe(false);
    expect(output.endsWith("\x1b[?2026l")).toBe(false);
    expect(output).toContain("frame one");

    const terminal = recordingTerminal();
    yield* terminal.install();
    const screen = yield* useReplScreen();
    yield* screen.present(first.value.output);
    const applied = terminal.log.applied.at(-1) ?? "";
    expect(applied.startsWith("\x1b[?2026h")).toBe(true);
    expect(applied.endsWith("\x1b[?2026l")).toBe(true);
    expect(applied).toContain("frame one");
    yield* screen.present(new Uint8Array());
    expect(terminal.log.applied.at(-1)).toBe("");

    const unchanged = yield* renderer.draw({ ...request, tree: 2 });
    if (!unchanged.ok) {
      throw unchanged.error;
    }
    expect(unchanged.value.output.length).toBe(0);

    const revert = new TextDecoder().decode(replModes().revert);
    expect(revert.indexOf("\x1b[?2026l")).toBeGreaterThanOrEqual(0);
    expect(revert.indexOf("\x1b[?2026l")).toBeLessThan(revert.indexOf("\x1b[?1049l"));
  });
});

/** Read the next event the screen reports, failing if the stream ended. */
function* reported(events: {
  next(): Operation<IteratorResult<ReplScreenEvent, void>>;
}): Operation<ReplScreenEvent> {
  const next = yield* events.next();
  if (next.done === true) {
    throw new Error("the screen ended while this test was waiting for an event");
  }
  return next.value;
}

/**
 * Everything the screen reports within a bounded number of turns.
 *
 * Bounded on purpose: a test that blocked on the next event could only fail by
 * hanging, and a hang names nothing. Draining lets the assertion be the exact
 * sequence, so a missing event is a diff rather than a timeout.
 */
function* drained(events: {
  next(): Operation<IteratorResult<ReplScreenEvent, void>>;
}): Operation<ReplScreenEvent[]> {
  const seen: ReplScreenEvent[] = [];
  const collector = yield* spawn(function* (): Operation<void> {
    while (true) {
      const next = yield* events.next();
      if (next.done === true) {
        return;
      }
      seen.push(next.value);
    }
  });
  for (let turn = 0; turn < 12; turn += 1) {
    yield* sleep(0);
  }
  yield* collector.halt();
  return seen;
}

/** The normalized events out of a drained sequence, resizes and all else aside. */
function normalizedFrom(reported: readonly ReplScreenEvent[]): ReplInputEvent[] {
  const events: ReplInputEvent[] = [];
  for (const one of reported) {
    if (one.kind === "input") {
      events.push(one.event);
    }
  }
  return events;
}

function* decoded(chunks: readonly Uint8Array[]): Operation<ReplInputEvent[]> {
  return yield* scoped(function* () {
    const decoder = yield* useReplDecoder();
    const events: ReplInputEvent[] = [];
    for (const bytes of chunks) {
      const scan = yield* decoder.scan(bytes);
      expect(scan.pointers).toEqual([]);
      expect(scan.ordered.every((one) => one.kind === "input")).toBe(true);
      events.push(...scan.events);
    }
    return events;
  });
}

function framed(text: string): Uint8Array {
  return BYTES.encode(`\x1b[200~${text}\x1b[201~`);
}

describe("REPL terminal background", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("leaves the background alone for an inline terminal form", function* () {
    yield* API.Env.around({
      *env([name], next) {
        return name === "NO_COLOR" ? "" : yield* next(name);
      },
    });
    const terminal = recordingTerminal();
    yield* terminal.install();
    const screen = yield* useReplScreen({ modes: promptModes() });
    yield* screen.present(BYTES.encode("inline form"));
    expect(terminal.log.applied.at(-1)).toBe("inline form");
  });

  it("recognizes a split light reply without treating it as a key or paste", function* () {
    yield* API.Env.around({
      *env([name], next) {
        return name === "NO_COLOR" ? "" : yield* next(name);
      },
    });
    const terminal = recordingTerminal();
    yield* terminal.install();
    const screen = yield* useReplScreen();
    const events = yield* screen.events();
    expect((yield* reported(events)).kind).toBe("resize");
    expect(screen.lightBackground?.()).toBe(false);

    yield* screen.present(BYTES.encode("first frame"));
    expect(terminal.log.applied.at(-1)).toBe("\x1b[?2026hfirst frame\x1b]11;?\x1b\\\x1b[?2026l");
    yield* screen.present(BYTES.encode("next frame"));
    expect(terminal.log.applied.at(-1)).toBe("\x1b[?2026hnext frame\x1b[?2026l");

    terminal.log.feed(BYTES.encode("a\x1b]11;rgb:ffff/"));
    terminal.log.feed(BYTES.encode("ffff/ffff\x1b"));
    terminal.log.feed(BYTES.encode("\\b"));
    expect(yield* reported(events)).toEqual({ kind: "input", event: { kind: "text", text: "a" } });
    expect(yield* reported(events)).toEqual({ kind: "input", event: { kind: "text", text: "b" } });
    expect((yield* reported(events)).kind).toBe("resize");
    expect(screen.lightBackground?.()).toBe(true);

    const renderer = yield* useReplRenderer(WIDE, screen.lightBackground);
    const rendered = yield* renderer.draw({
      ops: [
        open("light", {
          bg: terminalColour(REPL_PALETTE.applicationSurface),
          layout: { width: fixed(20), height: fixed(2) },
        }),
        text("Focused", {
          bg: terminalColour(REPL_PALETTE.focus),
          color: terminalColour(REPL_PALETTE.filledInk),
        }),
        close(),
      ],
      boxes: [],
      regions: [],
      scrolls: [],
      tree: 1,
      size: WIDE,
      deltaTime: 0,
      pointer: undefined,
    });
    if (!rendered.ok) {
      throw rendered.error;
    }
    const written = new TextDecoder().decode(rendered.value.output);
    expect(written).toContain("\x1b[38;2;255;255;255m");
    expect(written).toContain("\x1b[48;2;0;106;133m");
    expect(written).toContain("\x1b[48;2;251;252;253m");

    const pasted = "\x1b]11;rgb:0000/0000/0000\x07";
    terminal.log.feed(framed(pasted));
    expect(yield* reported(events)).toEqual({
      kind: "input",
      event: { kind: "text", text: pasted, pasted: true },
    });
    expect(screen.lightBackground?.()).toBe(true);
  });
});

describe("REPL bracketed paste", () => {
  beforeEach(journalBeforeEach(OWNER));
  const payload = "first\n\n\t  é界🙂\nlast\n";
  for (const separator of ["\r", "\n", "\r\n"]) {
    it(`keeps framed ${JSON.stringify(separator)} as text only`, function* () {
      expect(yield* decoded([framed(payload.replaceAll("\n", separator))])).toEqual([
        { kind: "text", text: payload, pasted: true },
      ]);
    });
  }

  it("keeps every two-read split and byte-by-byte Unicode and framing", function* () {
    const bytes = framed(payload.replaceAll("\n", "\r\n"));
    for (let split = 0; split <= bytes.length; split += 1) {
      expect(yield* decoded([bytes.slice(0, split), bytes.slice(split)])).toEqual([
        { kind: "text", text: payload, pasted: true },
      ]);
    }
    expect(yield* decoded(Array.from(bytes, (byte) => Uint8Array.of(byte)))).toEqual([
      { kind: "text", text: payload, pasted: true },
    ]);
  });

  it("keeps a long paste and subsequent typed text and Enter in order", function* () {
    const payload = `begin${"a".repeat(2200)}\n界🙂middle${"b".repeat(2200)}end`;
    const bytes = BYTES.encode(`before\x1b[200~${payload}\x1b[201~x\r`);
    const chunks: Uint8Array[] = [];
    for (let at = 0; at < bytes.length; ) {
      const next = at + [1, 17, 131, 509][chunks.length % 4];
      chunks.push(bytes.slice(at, next));
      at = next;
    }
    for (const partition of [[bytes], chunks]) {
      const events = yield* decoded(partition);
      expect(
        events
          .filter((one) => one.kind === "text")
          .map((one) => one.text)
          .join(""),
      ).toBe(`before${payload}x`);
      expect(events.filter((one) => one.kind === "key")).toEqual([{ kind: "key", key: "Enter" }]);
      expect(events.at(-2)).toEqual({ kind: "text", text: "x" });
      expect(events.at(-1)).toEqual({ kind: "key", key: "Enter" });
    }
  });

  it("keeps a framed Draft editable until deliberate Send", function* () {
    const page = yield* useReplPage();
    yield* intoDraft(page);
    const source = "<Output>first\n\n  é界🙂 last</Output>";
    page.repl.terminal.bytes(framed(source.replaceAll("\n", "\r\n")));
    yield* page.until(
      "the whole framed Draft",
      (one) => one.found("last</Output>", DRAFT_VALUE) > 0,
    );
    expect(page.repl.fake.prompts).toHaveLength(0);
    expect((yield* settledReading(page.repl)).model.entries).toHaveLength(0);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* entrySettles(page, 1, "ok");
    const history = yield* settledReading(page.repl);
    expect(history.model.entries).toHaveLength(1);
    expect(history.model.entries[0].source).toBe(source);
  });
});

/** Every two-read split of these bytes, and then one read per byte. */
function partitions(bytes: Uint8Array): Uint8Array[][] {
  const all: Uint8Array[][] = [];
  for (let split = 0; split <= bytes.length; split += 1) {
    all.push([bytes.slice(0, split), bytes.slice(split)]);
  }
  all.push(Array.from(bytes, (byte) => Uint8Array.of(byte)));
  return all;
}

describe("REPL newline keys, from recorded terminal bytes", () => {
  const NEWLINE: ReplInputEvent = { kind: "text", text: "\n" };
  const SENTINEL: ReplInputEvent = { kind: "text", text: "z" };

  it("N1: Terminal.app Shift+Return (ESC CR) is one newline at every split", function* () {
    const bytes = BYTES.encode("\x1b\rz");
    for (const chunks of partitions(bytes)) {
      expect(yield* decoded(chunks)).toEqual([NEWLINE, SENTINEL]);
    }
  });

  it("N1: LF and CSI-u Control-J stay newlines, and CR stays Enter", function* () {
    expect(yield* decoded([BYTES.encode("\nz")])).toEqual([NEWLINE, SENTINEL]);
    for (const chunks of partitions(BYTES.encode("\x1b[106;5uz"))) {
      expect(yield* decoded(chunks)).toEqual([NEWLINE, SENTINEL]);
    }
    expect(yield* decoded([BYTES.encode("\rz")])).toEqual([
      { kind: "key", key: "Enter" },
      SENTINEL,
    ]);
  });

  it("N1: a CSI-u shifted Enter press and repeat are newlines, and its release is nothing", function* () {
    for (const chunks of partitions(BYTES.encode("\x1b[13;2uz"))) {
      expect(yield* decoded(chunks)).toEqual([NEWLINE, SENTINEL]);
    }
    for (const chunks of partitions(BYTES.encode("\x1b[13;2:2uz"))) {
      expect(yield* decoded(chunks)).toEqual([NEWLINE, SENTINEL]);
    }
    expect(yield* decoded([BYTES.encode("\x1b[13;2:3uz")])).toEqual([SENTINEL]);
    // Unshifted under the same protocol, Enter still submits.
    expect(yield* decoded([BYTES.encode("\x1b[13uz")])).toEqual([
      { kind: "key", key: "Enter" },
      SENTINEL,
    ]);
  });
});

describe("REPL terminal: what the host normalizes, and what it refuses to guess", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("I1: a key becomes a normalized event and a mouse press becomes a position", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    yield* scoped(function* (): Operation<void> {
      const screen = yield* useReplScreen();
      const events = yield* screen.events();
      expect((yield* reported(events)).kind).toBe("resize");

      terminal.log.feed(BYTES.encode("\r"));
      expect(yield* reported(events)).toEqual({
        kind: "input",
        event: { kind: "key", key: "Enter" },
      });

      terminal.log.feed(BYTES.encode("\t"));
      expect(yield* reported(events)).toEqual({
        kind: "input",
        event: { kind: "key", key: "Tab" },
      });

      // Shift-Tab, which travels the same path rather than through a shortcut of
      // the host's own.
      terminal.log.feed(BYTES.encode("\x1b[Z"));
      expect(yield* reported(events)).toEqual({
        kind: "input",
        event: { kind: "key", key: "Backtab" },
      });

      // A press is a column and a row. Which node is there is the frame's answer.
      // The protocol counts from one and the frame counts from zero.
      terminal.log.feed(BYTES.encode("\x1b[<0;5;3M"));
      const pointer = yield* reported(events);
      expect(pointer.kind).toBe("pointer");
      if (pointer.kind === "pointer") {
        expect(pointer.at).toEqual({ column: 4, row: 2 });
      }

      // A key nothing has a meaning for is dropped rather than invented into one.
      // An arrow is named now — the tree reads it as navigation — so the key
      // nothing has a meaning for is a function key.
      terminal.log.feed(BYTES.encode("\x1bOP"));
      terminal.log.feed(BYTES.encode("\r"));
      expect(yield* reported(events)).toEqual({
        kind: "input",
        event: { kind: "key", key: "Enter" },
      });
    });
  });

  it("I1: typed and pasted text arrives as text, in the order the terminal sent it", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    yield* scoped(function* (): Operation<void> {
      const screen = yield* useReplScreen();
      const events = yield* screen.events();

      // Real bytes, through the real decoder: ASCII, a shifted capital, a space,
      // an accented character and two multi-byte ones; then a pasted newline,
      // which the terminal sends as LF and the decoder reports as Control-J with
      // no text of its own; then editing and submission.
      terminal.log.feed(BYTES.encode("aA é漢字"));
      terminal.log.feed(new Uint8Array([0x0a]));
      terminal.log.feed(BYTES.encode("b"));
      terminal.log.feed(new Uint8Array([0x7f]));
      terminal.log.feed(BYTES.encode("\r"));

      expect(normalizedFrom(yield* drained(events))).toEqual([
        { kind: "text", text: "a" },
        { kind: "text", text: "A" },
        { kind: "text", text: " " },
        { kind: "text", text: "é" },
        { kind: "text", text: "漢" },
        { kind: "text", text: "字" },
        { kind: "text", text: "\n" },
        { kind: "text", text: "b" },
        { kind: "key", key: "Backspace" },
        { kind: "key", key: "Enter" },
      ]);
    });
  });

  it("I1: a chord types nothing, whatever letter it was pressed with", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    yield* scoped(function* (): Operation<void> {
      const screen = yield* useReplScreen();
      const events = yield* screen.events();

      // Every one of these decodes to a letter the person did not ask to type:
      // Control-C is `c`, Alt-a carries the text `a`, Control-H is `h`, and F5 is
      // a key with no meaning here at all. Control-C is named rather than
      // dropped — it is an interrupt — but it is still not the letter it was
      // pressed with, which is what this row is about.
      terminal.log.feed(new Uint8Array([0x03]));
      terminal.log.feed(BYTES.encode("\x1ba"));
      terminal.log.feed(new Uint8Array([0x08]));
      terminal.log.feed(BYTES.encode("\x1b[15~"));
      // A sentinel behind them, so the assertion is the whole sequence and not
      // just the absence of something.
      terminal.log.feed(BYTES.encode("z"));

      expect(normalizedFrom(yield* drained(events))).toEqual([
        { kind: "key", key: "Interrupt" },
        { kind: "text", text: "z" },
      ]);
    });
  });

  it("I1: a shifted Tab goes backward, whichever way the terminal spells it", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    yield* scoped(function* (): Operation<void> {
      const screen = yield* useReplScreen();
      const events = yield* screen.events();

      // This screen asks the terminal for progressive keyboard input, so a
      // shifted Tab arrives as `Tab` carrying a shift rather than as the legacy
      // `Backtab` sequence. Both spellings are the same keystroke, and a reader
      // pressing it is asking to go back either way.
      terminal.log.feed(BYTES.encode("\x1b[Z"));
      terminal.log.feed(BYTES.encode("\x1b[9;2u"));
      // Held down, it repeats — and a repeat of going back is going back.
      terminal.log.feed(BYTES.encode("\x1b[9;2:2u"));
      // Unshifted, both spellings still go forward.
      terminal.log.feed(BYTES.encode("\t"));
      terminal.log.feed(BYTES.encode("\x1b[9;1u"));
      // With Control held it is a chord nothing here claims, shift or no shift.
      terminal.log.feed(BYTES.encode("\x1b[9;5u"));
      terminal.log.feed(BYTES.encode("\x1b[9;6u"));
      // A release is not a press.
      terminal.log.feed(BYTES.encode("\x1b[9;2:3u"));
      // A sentinel, so this is the whole sequence rather than the absence of
      // something at the end of it.
      terminal.log.feed(BYTES.encode("z"));

      expect(normalizedFrom(yield* drained(events))).toEqual([
        { kind: "key", key: "Backtab" },
        { kind: "key", key: "Backtab" },
        { kind: "key", key: "Backtab" },
        { kind: "key", key: "Tab" },
        { kind: "key", key: "Tab" },
        { kind: "text", text: "z" },
      ]);
    });
  });

  it("I1: what a shifted Tab normalizes to actually moves focus back", function* () {
    // The name is only half of it: a key that normalized correctly and then
    // moved focus forward would satisfy the assertions above and still be the
    // defect. So the keystroke is sent to the running command, which answers
    // with the control that holds focus afterwards.
    const page = yield* useReplPage({ size: WIDE });
    yield* intoDraft(page);

    yield* page.key("Tab");
    yield* page.until("focus moving forward", (one) => !one.focuses("New round draft"));
    yield* page.key("Backtab");
    yield* page.until("focus coming back", (one) => one.focuses("New round draft"));
  });

  it("I1: going back inside a drawer stays inside it", function* () {
    // Containment is the drawer's, not this key's. Backtab must traverse the
    // chain the drawer owns rather than escape to the reading behind it. The
    // XMD REPL button belongs to that chain: the way out it holds stays
    // reachable from inside an open drawer. A drawer offers no
    // History launcher.
    const app = yield* useApplication(yield* referenceModel(), WIDE);
    const opened = yield* app.commit({ state: app.opened });
    const owned = new Set([
      ...keysInside(app.presenter, opened, opened.regionOf(LAYER)),
      ...keysInside(app.presenter, opened, opened.regionOf("box:history")),
      ...keysInside(app.presenter, opened, opened.regionOf("box:identity")),
    ]);
    expect([...owned].sort()).toEqual(["drawer:close", "identity:repl"]);
    // The binding drawer owns its reading anchor too.
    owned.add("drawer:reading:anchor");
    expect(owned.has(focusedKey(app.presenter) ?? "")).toBe(true);
    const behind = opened.keys.filter((key) => !owned.has(key));
    expect(behind.length).toBeGreaterThan(0);

    for (let step = 0; step < owned.size + 1; step += 1) {
      const previous = focusedKey(app.presenter);
      yield* app.presenter.tree.dispatch({ kind: "key", key: "Backtab" });
      const moved = focusedKey(app.presenter) ?? "";
      expect([step, moved === previous]).toEqual([step, false]);
      expect([step, owned.has(moved)]).toEqual([step, true]);
      expect([step, behind.includes(moved)]).toEqual([step, false]);
    }
  });

  it("I1: text and Backspace reach the draft through the same ancestry as a key", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* intoDraft(page);

    yield* draftText(page, "é");
    expect(draftShows(page.screen(), "é")).toBe(true);

    // A pasted newline arrives as text of its own, and starts a row: the two
    // halves are drawn on two rows of the field, each beginning where the other
    // does.
    yield* page.type("x\ny");
    const pasted = yield* page.until("the pasted row", (one) => one.shows("éx") && one.shows("y"));
    const first = pasted.locate("éx", DRAFT_VALUE);
    const secondRow = pasted.locate("y", {
      within: {
        top: first.row + 1,
        bottom: first.row + 2,
        left: first.column,
        right: first.column + 1,
      },
    }).row;
    if (secondRow === -1) {
      throw new Error(`the second pasted row was not shown. ${page.describe()}`);
    }
    expect(secondRow).toBe(first.row + 1);

    yield* page.key("Backspace");
    yield* page.key("Backspace");
    yield* page.until(
      "both characters erased",
      (one) => draftShows(one, "éx") && !draftShows(one, "y"),
    );

    yield* page.press("Submit", { onRow: "Discard" });
    yield* entrySettles(page, 1, "ok");
    const settled = yield* page.until("the draft being spent", (one) => !draftOpen(one));
    expect(settled.shows("éx")).toBe(true);
    yield* page.key("Tab");
    yield* page.until("focus moving off the draft", (one) => !one.focuses("New round draft"));
  });

  it("I1: text a row does not claim passes it on the way up", function* () {
    const app = yield* useApplication(yield* referenceModel());
    const { tree } = app.presenter;
    yield* app.commit({ state: app.opened });

    // Focus is inside the drawer, on a row that has no use for text.
    const closer = tree.mounted().find((id) => tree.keyOf(id) === "drawer:close");
    if (closer === undefined) {
      throw new Error("the drawer's Close is mounted");
    }
    yield* tree.dispatch({ kind: "key", key: "Backtab" });
    yield* tree.dispatch({ kind: "key", key: "Backtab" });
    expect(tree.focused()).toBe(closer);

    // Nothing above it claims text either, so this is an explicit failure rather
    // than a keystroke silently swallowed.
    const outcome = yield* tree.dispatch({ kind: "text", text: "a" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.name).toBe("ReplUnownedEventError");
    }

    // Escape still closes it.
    const escaped = acted(yield* tree.dispatch({ kind: "key", key: "Escape" }));
    expect(escaped.outcome).toBe("action");
    if (escaped.outcome === "action") {
      expect(escaped.action.kind).toBe("close-drawer");
    }
  });

  it("I1: a lone Escape waits for the decoder's latency and then arrives", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    yield* scoped(function* (): Operation<void> {
      const screen = yield* useReplScreen();
      const events = yield* screen.events();
      expect((yield* reported(events)).kind).toBe("resize");

      terminal.log.feed(BYTES.encode("\x1b"));
      yield* settled();
      // Undecided: it could still be the start of a sequence.
      expect(clock.waits).toBe(1);

      yield* clock.tick(0.025);
      expect(yield* reported(events)).toEqual({
        kind: "input",
        event: { kind: "key", key: "Escape" },
      });
    });
  });

  it("I1: bytes that follow a pending Escape are rescanned with it, not split", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    yield* scoped(function* (): Operation<void> {
      const screen = yield* useReplScreen();
      const events = yield* screen.events();
      expect((yield* reported(events)).kind).toBe("resize");

      // An escape sequence arriving in two pieces, which is what a slow link does.
      terminal.log.feed(BYTES.encode("\x1b"));
      yield* settled();
      expect(clock.waits).toBe(1);
      terminal.log.feed(BYTES.encode("[Z"));

      // Backtab, and no Escape before it: the held prefix was rescanned with what
      // followed rather than flushed as a keypress nobody made.
      expect(yield* reported(events)).toEqual({
        kind: "input",
        event: { kind: "key", key: "Backtab" },
      });
    });
  });

  it("I1: a resize is a size the host reports, not a key anybody claims", function* () {
    const terminal = recordingTerminal();
    yield* terminal.install();
    const clock = controllableClock();
    yield* clock.install();

    yield* scoped(function* (): Operation<void> {
      const screen = yield* useReplScreen();
      const events = yield* screen.events();
      expect(yield* reported(events)).toEqual({
        kind: "resize",
        size: { columns: 160, rows: 36 },
      });

      terminal.log.resized({ columns: 72, rows: 20 });
      expect(yield* reported(events)).toEqual({
        kind: "resize",
        size: { columns: 72, rows: 20 },
      });
      expect(yield* screen.size()).toEqual({ columns: 72, rows: 20 });

      // A notification at the same size is still reported: the terminal may
      // have moved and come back, which its emulator does not survive intact.
      terminal.log.resized({ columns: 72, rows: 20 });
      terminal.log.feed(BYTES.encode("\r"));
      expect(yield* reported(events)).toEqual({
        kind: "resize",
        size: { columns: 72, rows: 20 },
      });
      expect(yield* reported(events)).toEqual({
        kind: "input",
        event: { kind: "key", key: "Enter" },
      });
    });
  });

  it("I1: a key and a click on one control produce one action", function* () {
    const app = yield* useApplication(yield* referenceModel());
    const { tree } = app.presenter;
    const frame = yield* app.commit();
    const rendered = frame.committed.rendered;

    // Focus is walked to the control the way a person walks it: with Tab.
    for (let press = 0; press < 40; press += 1) {
      const held = tree.focused();
      if (held !== undefined && tree.keyOf(held) === "work:crumbs") {
        break;
      }
      acted(yield* tree.dispatch({ kind: "key", key: "Tab" }));
    }
    const byKey = acted(yield* tree.dispatch({ kind: "key", key: "Enter" }));
    expect(byKey.outcome).toBe("action");

    const control = rendered.map.targets.find(
      (target) => tree.keyOf(target.node) === "work:crumbs",
    );
    if (control === undefined) {
      throw new Error("the Entries breadcrumb is drawn and targetable");
    }
    const pointer = resolvePointer(rendered, {
      column: control.bounds.x,
      row: control.bounds.y,
    });
    expect(pointer).toEqual({
      kind: "pointer",
      target: control.node,
      frame: rendered.tree,
    });
    if (pointer === undefined) {
      throw new Error("a pointer inside a drawn control resolves to it");
    }
    const byPointer = acted(yield* tree.dispatch(pointer));

    expect(byPointer).toEqual(byKey);
  });

  it("I1: a pointer outside the open drawer reaches nothing", function* () {
    const app = yield* useApplication(yield* referenceModel());
    const { tree } = app.presenter;
    const frame = yield* app.commit({ state: app.opened });
    const rendered = frame.committed.rendered;

    const behind = rendered.map.targets.find(
      (target) => tree.keyOf(target.node) === "conversation:tab:sessions",
    );
    if (behind === undefined) {
      throw new Error("the Sessions tab is drawn and targetable behind the drawer");
    }
    const pointer = resolvePointer(rendered, {
      column: behind.bounds.x,
      row: behind.bounds.y,
    });
    if (pointer === undefined) {
      throw new Error("a pointer inside a drawn control resolves to it");
    }

    const outcome = acted(yield* tree.dispatch(pointer));
    expect(outcome.outcome).toBe("dropped");
    if (outcome.outcome === "dropped") {
      expect(outcome.reason).toContain("behind the open drawer");
    }
  });

  it("I1: a pointer resolved against a frame the tree has moved past reaches nothing", function* () {
    const app = yield* useApplication(yield* referenceModel());
    const { tree } = app.presenter;
    const frame = yield* app.commit();
    const rendered = frame.committed.rendered;

    const control = rendered.map.targets.find(
      (target) => tree.keyOf(target.node) === "work:crumbs",
    );
    if (control === undefined) {
      throw new Error("the current breadcrumb is drawn and targetable");
    }
    const pointer = resolvePointer(rendered, {
      column: control.bounds.x,
      row: control.bounds.y,
    });
    if (pointer === undefined) {
      throw new Error("a pointer inside a drawn control resolves to it");
    }

    // The screen moved on.
    yield* app.commit({
      state: { ...initialState("reference"), draft: "yes" },
    });
    expect(tree.frame().id).not.toBe(pointer.frame);

    const outcome = acted(yield* tree.dispatch(pointer));
    expect(outcome.outcome).toBe("dropped");
    if (outcome.outcome === "dropped") {
      expect(outcome.reason).toContain("no longer drawn");
    }
  });

  it("I1: a pointer naming a node the tree removed reaches nothing", function* () {
    const app = yield* useApplication(yield* referenceModel());
    const { tree } = app.presenter;
    const frame = yield* app.commit({ state: app.opened });
    const rendered = frame.committed.rendered;

    const removed = rendered.map.targets.find(
      (target) => tree.keyOf(target.node) === "drawer:close",
    );
    if (removed === undefined) {
      throw new Error("the drawer's Close is drawn and targetable");
    }

    const shorter = yield* app.commit({ state: app.closed });
    expect(tree.mounted()).not.toContain(removed.node);

    // Carrying the current frame's number, so what is under test is the node and
    // not the frame: a pointer cannot reach something that is not there.
    const outcome = acted(
      yield* tree.dispatch({
        kind: "pointer",
        target: removed.node,
        frame: tree.frame().id,
      }),
    );
    expect(outcome.outcome).toBe("dropped");
    if (outcome.outcome === "dropped") {
      expect(outcome.reason).toContain("no longer holds");
    }

    // And the frame that replaced it does not offer the node either.
    expect(shorter.committed.rendered.map.targets.map((target) => target.node)).not.toContain(
      removed.node,
    );
  });
});

describe("REPL terminal: what a drawer covers, and what it cannot reach", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("TL6: a drawer is visible with its way out while the footer remains readable", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* retainBinding(page);
    yield* openBindingDrawer(page);
    const opened = page.screen();
    expect(opened.shows(`"${KEPT_READING}"`)).toBe(true);
    expect(opened.shows("XMD REPL")).toBe(true);
  });

  it("TL6: the drawer survives a narrow resize and returns to the wide screen", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* retainBinding(page);
    yield* openBindingDrawer(page);

    const narrow = yield* page.resize(NARROW);
    expect(drawerOpen(narrow)).toBe(true);
    expect(narrow.shows("XMD REPL")).toBe(true);

    const wide = yield* page.resize(WIDE);
    expect(drawerOpen(wide)).toBe(true);
    expect(wide.shows(`"${KEPT_READING}"`)).toBe(true);
    expect(wide.shows("XMD REPL")).toBe(true);
  });

  it("TL7: a press behind the modal is dropped by the reconciler, not by the engine's hit test", function* () {
    const app = yield* useApplication(yield* referenceModel());
    const { tree } = app.presenter;
    const frame = yield* app.commit({ state: app.opened });

    // The press names the node directly, so the engine's own narrowing over the
    // drawer's rectangle takes no part: what refuses it has to be the
    // reconciler. Containment is not the engine's to own.
    const behind = frame.targets.find(
      (target) => tree.keyOf(target.node) === "conversation:tab:sessions",
    );
    expect(behind).toBeDefined();
    if (behind === undefined) {
      return;
    }
    const outcome = acted(
      yield* tree.dispatch({
        kind: "pointer",
        target: behind.node,
        frame: tree.frame().id,
      }),
    );
    expect(outcome.outcome).toBe("dropped");
    if (outcome.outcome === "dropped") {
      expect(outcome.reason).toContain("behind the open drawer");
    }

    // And the modal's own control still answers, so containment has not broken
    // the product — only what is behind it.
    const close = frame.targets.find((target) => tree.keyOf(target.node) === "drawer:close");
    expect(close).toBeDefined();
    if (close === undefined) {
      return;
    }
    const inside = acted(
      yield* tree.dispatch({
        kind: "pointer",
        target: close.node,
        frame: tree.frame().id,
      }),
    );
    expect(inside.outcome).toBe("action");
  });

  it("TL7: typing while the drawer is open does not change the Draft", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* retainBinding(page);
    yield* intoDraft(page);
    yield* draftText(page, "kept in the Draft");
    yield* openBindingDrawer(page);
    yield* page.type("stray");
    yield* pressClose(page);
    yield* page.until("the drawer closing", (one) => !drawerOpen(one));
    // Reopening the editor reads what the Draft holds.
    yield* intoDraft(page);
    const reopened = yield* page.until(
      "the Draft again",
      (one) => draftOpen(one) && draftShows(one, "kept in the Draft"),
    );
    expect(draftShows(reopened, "stray")).toBe(false);
  });
});

describe("REPL terminal: committed geometry, and what it promises", () => {
  it("TL8: every target's bounds are whole cells at every profile", function* () {
    const model = yield* referenceModel();
    for (const size of [WIDE, MEDIUM, NARROW]) {
      yield* scoped(function* (): Operation<void> {
        const app = yield* useApplication(model, size);
        const frame = yield* app.commit();
        expect(frame.targets.length).toBeGreaterThan(0);
        for (const target of frame.targets) {
          const { x, y, width, height } = target.bounds;
          for (const [name, value] of [
            ["x", x],
            ["y", y],
            ["width", width],
            ["height", height],
          ]) {
            expect([size.columns, target.id, name, Number.isInteger(value)]).toEqual([
              size.columns,
              target.id,
              name,
              true,
            ]);
          }
          // Inside the terminal, so no target names a column or row that is not
          // on the screen.
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x + width).toBeLessThanOrEqual(size.columns);
          expect(y + height).toBeLessThanOrEqual(size.rows);
        }
      });
    }
  });

  it("TL8: the trailing edge of a target belongs to whatever is after it", function* () {
    const app = yield* useApplication(yield* referenceModel());
    const frame = yield* app.commit();
    const { map } = frame.committed.rendered;
    expect(frame.targets.length).toBeGreaterThan(0);
    for (const target of frame.targets) {
      const { x, y, width, height } = target.bounds;
      // Every interior cell answers with this node.
      expect([target.id, map.at(x, y)]).toEqual([target.id, target.node]);
      expect([target.id, map.at(x + width - 1, y + height - 1)]).toEqual([target.id, target.node]);
      // And the cell just past each trailing edge does not. The engine's own
      // hit test includes it, which is why resolution is half-open: without
      // that, every row of a stacked list is claimed by two neighbours.
      expect([target.id, map.at(x + width, y)]).not.toEqual([target.id, target.node]);
      expect([target.id, map.at(x, y + height)]).not.toEqual([target.id, target.node]);
    }
  });

  it("TL8: an older frame's geometry does not move when a later frame is drawn", function* () {
    const app = yield* useApplication(yield* referenceModel());
    const first = yield* app.commit();
    // Copied out of the result, which is what a caller retains.
    const held = first.targets.map((target) => ({
      ...target,
      bounds: { ...target.bounds },
    }));
    const bytes = Array.from(first.committed.rendered.output);
    expect(held.length).toBeGreaterThan(0);

    // Two more frames, one of them at a different size, which both reuse the
    // engine and invalidate whatever its last result pointed at.
    yield* app.commit({ size: NARROW });
    yield* app.commit({
      size: WIDE,
      state: { ...initialState("reference"), draft: "typed since" },
    });

    // The first frame answers exactly what it answered.
    for (const target of held) {
      expect([target.id, first.committed.rendered.map.boundsOf(target.id)]).toEqual([
        target.id,
        target.bounds,
      ]);
    }
    expect(Array.from(first.committed.rendered.output)).toEqual(bytes);
  });

  it("TL11: exactly two engines are acquired, and reused for every frame", function* () {
    const app = yield* useApplication(yield* referenceModel());
    // Two on acquisition: one that measures and one that draws.
    expect(app.presenter.renderer.engines()).toEqual({
      measuring: 1,
      drawing: 1,
    });

    // Twelve frames across three profiles, with resizes between them. Each one
    // measures at least once and draws once, so a renderer that built an
    // engine per frame would be far past two by now.
    for (let round = 0; round < 4; round += 1) {
      for (const size of [WIDE, MEDIUM, NARROW]) {
        yield* app.commit({
          size,
          state: { ...initialState("reference"), draft: `round ${round}` },
        });
      }
    }
    expect(app.presenter.renderer.engines()).toEqual({
      measuring: 1,
      drawing: 1,
    });
  });
});

describe("REPL terminal: a measurement that does not commit", () => {
  /**
   * A renderer whose measurement can be held open.
   *
   * The seam TL9 needs, and nothing production has: `measure` suspends on a
   * latch, so a test can look at the tree, the focus and the display *while* a
   * frame is owed and nothing has been admitted yet.
   */
  function holding(renderer: ReplRenderer): {
    readonly renderer: ReplRenderer;
    /** Release every measurement waiting right now. */
    release(): void;
    /** How many measurements have been asked for. */
    asked(): number;
  } {
    let waiters: (() => void)[] = [];
    let asked = 0;
    let holdingNow = true;
    return {
      renderer: {
        colour: true,
        *measure(ops, size) {
          asked += 1;
          if (holdingNow) {
            const waiter = withResolvers<void>();
            waiters.push(() => waiter.resolve());
            yield* waiter.operation;
          }
          return yield* renderer.measure(ops, size);
        },
        draw: (request) => renderer.draw(request),
        resize: (size) => renderer.resize(size),
        last: () => renderer.last(),
        engines: () => renderer.engines(),
        invalidate: () => renderer.invalidate(),
      },
      release() {
        holdingNow = false;
        const releasing = waiters;
        waiters = [];
        for (const one of releasing) {
          one();
        }
      },
      asked: () => asked,
    };
  }

  it("TL9: a held measurement mounts nothing, draws nothing and acknowledges nothing", function* () {
    const model = yield* referenceModel();
    const renderer = yield* useReplRenderer(WIDE);
    const tree = yield* useReplTree<ReplAction>();
    const grid = yield* useGrid(WIDE);
    const held = holding(renderer);

    // Nothing has happened yet, and this is what "nothing" looks like.
    const revision = tree.frame().id;
    const mounted = tree.mounted();
    const focused = tree.focused();
    expect(mounted).toEqual([]);

    const running = yield* spawn(() =>
      commitReplFrame(tree, held.renderer, viewOf(model, WIDE), 0, undefined),
    );
    yield* settled();

    // The measurement is outstanding. The tree has not moved, nothing is
    // focused that was not, nothing has been painted, and the renderer has
    // committed no frame — so there is nothing to acknowledge either.
    expect(held.asked()).toBeGreaterThan(0);
    expect(tree.frame().id).toBe(revision);
    expect(tree.mounted()).toEqual(mounted);
    expect(tree.focused()).toBe(focused);
    expect(grid.rows()).toEqual([]);
    expect(renderer.last()).toBeUndefined();

    // Released, the same commit goes through and only then is any of that true.
    held.release();
    const drawn = yield* running;
    if (!drawn.ok) {
      throw drawn.error;
    }
    grid.apply(drawn.value.rendered.output);
    expect(drawn.value.rendered.map.targets.length).toBeGreaterThan(0);
    expect(tree.frame().id).not.toBe(revision);
    expect(grid.rows().length).toBeGreaterThan(0);
    expect(renderer.last()).toBeDefined();
  });

  it("TL9: a measurement that fails mounts nothing and publishes no target", function* () {
    const model = yield* referenceModel();
    const renderer = yield* useReplRenderer(WIDE);
    const tree = yield* useReplTree<ReplAction>();
    const grid = yield* useGrid(WIDE);

    /** A renderer whose measurement refuses for a reason no retry fixes. */
    const refusing: ReplRenderer = {
      colour: true,
      // deno-lint-ignore require-yield
      *measure(): Operation<Result<ReplMeasured>> {
        return Err(new ReplRenderError("this measurement cannot be taken"));
      },
      draw: (request) => renderer.draw(request),
      resize: (next) => renderer.resize(next),
      last: () => renderer.last(),
      engines: () => renderer.engines(),
      invalidate: () => renderer.invalidate(),
    };

    let raised: Error | undefined;
    try {
      const outcome = yield* commitReplFrame(tree, refusing, viewOf(model, WIDE), 0, undefined);
      if (!outcome.ok) {
        raised = outcome.error;
      }
    } catch (error) {
      raised = error instanceof Error ? error : new Error(String(error));
    }
    expect(raised?.message).toContain("cannot be taken");

    // Nothing was mounted, nothing was painted, and no frame was committed:
    // a failure before admission leaves no half-interactive screen behind.
    expect(tree.mounted()).toEqual([]);
    expect(grid.rows()).toEqual([]);
    expect(renderer.last()).toBeUndefined();
  });
});

describe("REPL terminal: a frame that cannot be placed on cell boundaries", () => {
  /** What a person typed into the refused element, which no refusal may quote. */
  const TYPED = "typed-in-the-refused-box";

  /**
   * The shapes this engine answers with half a cell.
   *
   * Measured: centring a twelve-row element in a twenty-nine-row parent puts it
   * at `y=8.5`; a four-column element centred in nine columns lands at `x=2.5`;
   * and a third of ten columns is `3.3333334922790527` wide. Each of them is a
   * bound naming a row or column that does not exist.
   *
   * Each shape also states what its refusal has to say to be located without
   * the tree in hand: which fields are not whole, and the refused element's
   * enclosing elements with their raw bounds and placement props.
   */
  const SHAPES: readonly {
    readonly name: string;
    readonly ops: readonly Op[];
    readonly bounds: string;
    readonly fraction: string;
    readonly layout: readonly string[];
  }[] = Object.freeze([
    {
      name: "a centred odd span",
      ops: [
        open("root", {
          layout: { width: fixed(60), height: fixed(40), direction: "ttb" },
        }),
        open("parent", {
          layout: {
            width: fixed(29),
            height: fixed(29),
            direction: "ttb",
            alignY: "center",
          },
        }),
        open("target", { layout: { width: fixed(12), height: fixed(12) } }),
        text(TYPED),
        close(),
        close(),
        close(),
      ],
      bounds: "x=0, y=8.5, width=12, height=12",
      fraction: "y=8.5",
      layout: [
        "target (0, 8.5) 12x12 · width fixed(12) · height fixed(12)",
        "parent (0, 0) 29x29 · width fixed(29) · height fixed(29) · ttb · alignY center",
        "root (0, 0) 60x40 · width fixed(60) · height fixed(40) · ttb",
      ],
    },
    {
      name: "a width stated as a share",
      ops: [
        open("root", {
          layout: { width: fixed(60), height: fixed(40), direction: "ttb" },
        }),
        open("parent", {
          layout: { width: fixed(10), height: fixed(10), direction: "ttb" },
        }),
        open("target", {
          layout: { width: percent(1 / 3), height: percent(1 / 3) },
        }),
        text(TYPED),
        close(),
        close(),
        close(),
      ],
      bounds: "x=0, y=0, width=3.3333334922790527, height=3.3333334922790527",
      fraction: "width=3.3333334922790527, height=3.3333334922790527",
      layout: [
        "target (0, 0) 3.3333334922790527x3.3333334922790527 · " +
          `width percent(${1 / 3}) · height percent(${1 / 3})`,
        "parent (0, 0) 10x10 · width fixed(10) · height fixed(10) · ttb",
        "root (0, 0) 60x40 · width fixed(60) · height fixed(40) · ttb",
      ],
    },
    {
      // A zero fit or grow bound is the engine's "none", which is what the
      // constructors default to: only a positive bound is a constraint.
      name: "a capped fit centred in a growing band",
      ops: [
        open("root", {
          layout: { width: fixed(60), height: fixed(40), direction: "ttb" },
        }),
        open("parent", {
          layout: { width: grow(), height: fit(3), alignX: "center" },
        }),
        open("target", { layout: { width: fit(0, 7), height: fixed(1) } }),
        text(TYPED),
        close(),
        close(),
        close(),
      ],
      bounds: "x=26.5, y=0, width=7, height=1",
      fraction: "x=26.5",
      layout: [
        "target (26.5, 0) 7x1 · width fit(max 7) · height fixed(1)",
        "parent (0, 0) 60x3 · width grow · height fit(min 3) · alignX center",
        "root (0, 0) 60x40 · width fixed(60) · height fixed(40) · ttb",
      ],
    },
  ]);

  it("TL8: a fractional layout is refused, not rounded into a hit box", function* () {
    for (const shape of SHAPES) {
      yield* scoped(function* (): Operation<void> {
        const size = { columns: 60, rows: 40 };
        const renderer = yield* useReplRenderer(size);

        // The engine really does answer with half a cell here, which is what
        // makes this a test rather than an assertion about nothing.
        const measured = yield* renderer.measure(shape.ops, size);
        if (!measured.ok) {
          throw measured.error;
        }
        const raw = measured.value.boundsOf("target");
        expect(raw).toBeDefined();
        const whole =
          raw === undefined
            ? true
            : Number.isInteger(raw.x) &&
              Number.isInteger(raw.y) &&
              Number.isInteger(raw.width) &&
              Number.isInteger(raw.height);
        expect([shape.name, whole]).toEqual([shape.name, false]);

        // Drawing it is refused. A rounded hit box would disagree with the text
        // underneath it, and a person aiming at the half that is not there would
        // reach whatever is behind — so this frame is not drawn at all.
        const drawn = yield* renderer.draw({
          ops: shape.ops,
          scrolls: [],
          boxes: [{ id: "target", node: "target", control: true }],
          regions: ["parent"],
          tree: 1,
          size,
          deltaTime: 0,
          pointer: undefined,
        });
        expect([shape.name, drawn.ok]).toEqual([shape.name, false]);
        if (!drawn.ok) {
          expect(drawn.error.name).toBe("ReplRenderError");
          // The refusal locates itself: the element, the fields that are not
          // whole, the size the frame requested, and the refused element's
          // enclosing elements as the engine actually placed them.
          expect([shape.name, drawn.error.message.split("\n")]).toEqual([
            shape.name,
            [
              "Layout error · a frame requires whole terminal cells",
              "  Element: target",
              `  Bounds: ${shape.bounds}`,
              `  Fraction: ${shape.fraction}`,
              "  Viewport: 60x40 (requested)",
              "  Enclosing layout, nearest first:",
              ...shape.layout.map((line) => `    ${line}`),
            ],
          ]);
          expect(drawn.error.message).not.toContain(TYPED);
        }
      });
    }
  });

  it("TL8: a refusal names the size the frame requested, not one the engine was told", function* () {
    // Built for one size and asked to draw a frame for another, as a frame
    // drawn after a rebuild or an unannounced resize is. The engine exposes no
    // size of its own, so the refusal names only what the frame requested.
    const renderer = yield* useReplRenderer({ columns: 80, rows: 24 });
    const size = { columns: 60, rows: 40 };
    const drawn = yield* renderer.draw({
      ops: SHAPES[0].ops,
      scrolls: [],
      boxes: [{ id: "target", node: "target", control: true }],
      regions: ["parent"],
      tree: 1,
      size,
      deltaTime: 0,
      pointer: undefined,
    });
    expect(drawn.ok).toBe(false);
    if (!drawn.ok) {
      expect(drawn.error.message.split("\n").slice(0, 5)).toEqual([
        "Layout error · a frame requires whole terminal cells",
        "  Element: target",
        "  Bounds: x=0, y=8.5, width=12, height=12",
        "  Fraction: y=8.5",
        "  Viewport: 60x40 (requested)",
      ]);
      expect(drawn.error.message).not.toContain("80x24");
    }
    expect(renderer.last()).toBeUndefined();
  });

  it("reports both opens when the layout engine rejects a duplicate ID", function* () {
    const size = { columns: 80, rows: 24 };
    const renderer = yield* useReplRenderer(size);
    const ops = [
      open("root"),
      open("left"),
      open("repeated"),
      text(TYPED),
      close(),
      close(),
      open("right"),
      open("repeated"),
      close(),
      close(),
      close(),
    ];
    const measured = yield* renderer.measure(ops, size);
    const drawn = yield* renderer.draw({
      ops,
      scrolls: [],
      boxes: [],
      regions: [],
      tree: 42,
      size,
      deltaTime: 0,
      pointer: undefined,
    });
    for (const [result, pass] of [
      [measured, "measure"],
      [drawn, "draw (tree revision 42)"],
    ] as const) {
      if (result.ok) {
        throw new Error(`the layout engine accepted a duplicate ID during ${pass}`);
      }
      expect(result.error.name).toBe("ReplRenderError");
      expect(result.error.message).toContain("DUPLICATE_ID");
      expect(result.error.message).toContain(`Pass: ${pass}`);
      expect(result.error.message).toContain("Viewport: 80x24 (requested)");
      expect(result.error.message).toContain("5 explicit opens, 4 distinct IDs");
      expect(result.error.message).toContain('Op 3: "root" > "left" > "repeated"');
      expect(result.error.message).toContain('Op 8: "root" > "right" > "repeated"');
      expect(result.error.message).not.toContain(TYPED);
    }
    expect(renderer.last()).toBeUndefined();
  });

  it("keeps both paths for reported IDs when a repeated subtree exceeds the limit", function* () {
    const size = { columns: 80, rows: 24 };
    const renderer = yield* useReplRenderer(size);
    const children = Array.from({ length: 65 }, (_, index) => [
      open(`repeat-${index}`),
      close(),
    ]).flat();
    const result = yield* renderer.measure(
      [
        open("root"),
        open("first"),
        ...children,
        close(),
        open("second"),
        ...children,
        close(),
        close(),
      ],
      size,
    );
    if (result.ok) {
      throw new Error("the layout engine accepted the repeated subtree");
    }
    const paths = result.error.message.split("\n").filter((line) => line.startsWith("    Op "));
    expect(paths).toHaveLength(64);
    for (let index = 0; index < 32; index++) {
      expect(paths[index]).toContain(`"root" > "first" > "repeat-${index}"`);
      expect(paths[index + 32]).toContain(`"root" > "second" > "repeat-${index}"`);
    }
    expect(result.error.message).toContain("… 66 more opens");
  });

  it("samples distinct opens when two IDs collide inside the engine", function* () {
    const size = { columns: 80, rows: 24 };
    const renderer = yield* useReplRenderer(size);
    // These distinct strings have the same ID in the pinned layout engine.
    const result = yield* renderer.measure(
      [
        open("root"),
        open("box:325b7c88efadd4b5"),
        close(),
        open("box:355af95bd5d757e7"),
        close(),
        close(),
      ],
      size,
    );
    if (result.ok) {
      throw new Error("the layout engine accepted the colliding IDs");
    }
    expect(result.error.message).toContain("DUPLICATE_ID");
    expect(result.error.message).toContain("3 explicit opens, 3 distinct IDs");
    expect(result.error.message).toContain("No explicit ID repeats in the frame.");
    expect(result.error.message).toContain('Op 2: "root" > "box:325b7c88efadd4b5"');
    expect(result.error.message).toContain('Op 4: "root" > "box:355af95bd5d757e7"');
  });

  it("TL8: a refused element inside a snapshot has no enclosing layout to name", function* () {
    // A snapshot carries its ops packed, so the element the engine measured
    // inside one is not opened by any op this frame can walk.
    const size = { columns: 60, rows: 40 };
    const renderer = yield* useReplRenderer(size);
    const drawn = yield* renderer.draw({
      ops: [
        open("root", {
          layout: { width: fixed(60), height: fixed(40), direction: "ttb" },
        }),
        open("parent", {
          layout: { width: fixed(29), height: fixed(29), direction: "ttb", alignY: "center" },
        }),
        snapshot([
          open("target", { layout: { width: fixed(12), height: fixed(12) } }),
          text(TYPED),
          close(),
        ]),
        close(),
        close(),
      ],
      scrolls: [],
      boxes: [{ id: "target", node: "target", control: true }],
      regions: ["parent"],
      tree: 1,
      size,
      deltaTime: 0,
      pointer: undefined,
    });
    expect(drawn.ok).toBe(false);
    if (!drawn.ok) {
      expect(drawn.error.message.split("\n")).toEqual([
        "Layout error · a frame requires whole terminal cells",
        "  Element: target",
        "  Bounds: x=0, y=8.5, width=12, height=12",
        "  Fraction: y=8.5",
        "  Viewport: 60x40 (requested)",
        "  Enclosing layout unavailable",
      ]);
    }
  });
});

/**
 * Submit one plain entry and wait for the next one to be invited.
 *
 * Not `submit()`/`entrySettles`: once the row is past its row-full point the
 * compact rail clips a late entry's own mark, which is exactly the shortened
 * band this correction accepts — so an entry settling is read from the next
 * prompt rather than from a mark the band may no longer have room to show.
 */
function* submitPast(page: ReplPage, order: number): Operation<void> {
  yield* pasteDraft(page, `Entry ${order} text.`);
  yield* page.key("Tab");
  yield* page.key("Tab");
  yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
  yield* page.key("Enter");
  yield* page.until(`ready for entry ${order + 1}`, (one) => one.readyFor(order + 1));
}

describe("REPL terminal: History past the row-full point (#1017)", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("keeps every action reachable and preserves results, selection and the draft", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* intoDraft(page);
    // Past the row-full point: the compact map's text grows roughly three
    // cells an entry and nothing else bounds it, so twenty-four entries at
    // this width overruns what the row's two controls leave long before the
    // correction here shortens the map instead.
    const total = 24;
    for (let order = 1; order <= total; order += 1) {
      yield* submitPast(page, order);
      // The timeline ends with the Round just submitted.
      expect([order, newestNumber(page.screen()), page.screen().rows[0]?.trim()]).toEqual([
        order,
        order,
        "XMD REPL    ←  →",
      ]);
    }
    // The draft survives every entry submitted before it.
    yield* draftText(page, "kept past the row-full point");
    expect(draftShows(page.screen(), "kept past the row-full point")).toBe(true);
    // The earliest Round is still reachable from History's own pages — not
    // from the transcript, which shows an entry's text whether or not History
    // can reach it.
    yield* chooseInlineRound(page, 1);
    // Reading that earlier Round keeps the selection, and the draft it put
    // away is untouched when the editor opens again.
    expect(page.screen().rows[2].includes("Round 1")).toBe(true);
    expect(newestNumber(page.screen())).toBe(total);
    // The earliest entry's own result is still on its number, on the page
    // that holds it.
    expect(railMark(page.screen(), 1)).toBe(RAIL.ok);
    yield* intoDraft(page);
    yield* page.until(
      "the draft again",
      (one) => draftOpen(one) && draftShows(one, "kept past the row-full point"),
    );
  });

  it("bounds the same row at 200x36 without losing a control", function* () {
    const page = yield* useReplPage({ size: { columns: 200, rows: 36 } });
    yield* intoDraft(page);
    // Past this width's own row-full point (twenty-five, measured) without
    // adding a viewport matrix: one further size, driven through the same
    // harness as the 160-column case above.
    for (let order = 1; order <= 30; order += 1) {
      yield* submitPast(page, order);
    }
    expect(newestNumber(page.screen())).toBe(30);
    expect(page.screen().rows[0]?.trim()).toBe("XMD REPL    ←  →");
  });
});

describe("Termless screen adapter", () => {
  const SMALL = { columns: 12, rows: 3 };

  it("erases what an erase-line clears, rather than keeping the frame beneath it", function* () {
    const screen = yield* useTerminalScreen(SMALL);
    screen.feed("\u001B[1;1Hstale text\u001B[2;1Hkeep this");
    screen.feed("\u001B[1;1H\u001B[2K\u001B[2;5H\u001B[K");
    expect(screen.rows()).toEqual(["", "keep", ""]);
  });

  it("keeps the truecolor, the weight and a reset each cell was written under", function* () {
    const grid = yield* useGrid(SMALL);
    const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
    grid.apply(encode("\u001B[1m\u001B[38;2;127;211;232m\u001B[48;2;18;32;38m\u001B[1;1Hab"));
    grid.apply(encode("\u001B[0m\u001B[1;3Hc"));
    expect(grid.styleAt(0, 0)).toEqual({
      foreground: 0x7fd3e8,
      background: 0x122026,
      attrs: [1],
    });
    expect(grid.styleAt(2, 0)).toEqual({
      foreground: undefined,
      background: undefined,
      attrs: [],
    });
    expect(grid.styledIn({ x: 1, y: 0, width: 2, height: 1 })).toEqual([
      "b|7fd3e8|122026|1 c|-|-|",
    ]);
  });

  it("gives a wide glyph both of its cells, and names it once", function* () {
    const screen = yield* useTerminalScreen(SMALL);
    screen.feed("\u001B[1;1Habcd\u001B[1;1H界g");
    expect(screen.rows()[0]).toBe("界gd");
    expect([screen.at(0, 0), screen.at(1, 0), screen.at(2, 0), screen.at(4, 0)]).toEqual([
      "界",
      "",
      "g",
      " ",
    ]);
  });

  it("joins a character whose bytes arrive in two writes", function* () {
    const screen = yield* useTerminalScreen(SMALL);
    const bytes = new TextEncoder().encode("界✓");
    screen.feed(bytes.slice(0, 2));
    screen.feed(bytes.slice(2));
    expect(screen.rows()[0]).toBe("界✓");
  });

  it("is released with the scope that owns it and still reports what it last showed", function* () {
    const screen = yield* scoped(function* () {
      const owned = yield* useTerminalScreen(SMALL);
      owned.feed("\u001B[2;1Hlast");
      expect(owned.closed).toBe(false);
      return owned;
    });
    expect(screen.closed).toBe(true);
    expect(screen.rows()).toEqual(["", "last", ""]);
    expect(() => screen.feed("more")).toThrow("this screen has been closed");
  });
});
