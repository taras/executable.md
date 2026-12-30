import type { ScreenReading } from "./support/repl-page.ts";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { sleep } from "effection";
import type { Operation } from "effection";

import {
  focusSettled,
  initialState,
  NO_AGENT,
  reduceRepl,
  viewFor,
  withWorkspace,
  workspaceOf,
} from "../src/repl/application.ts";
import type { ReplLive, ReplState } from "../src/repl/application.ts";
import type { ReplKey } from "../src/repl/description.ts";
import { checklistSource, taskKey } from "./fixtures/repl/todo-presentation.ts";
import { SIDEKICK_TAB_WINDOW, tabHeader, tabTrailing } from "../src/repl/tabs.ts";
import { parseTodo } from "../src/repl/todo/document.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import { usePresenter } from "./fixtures/repl/presentation.ts";
import type { Presenter } from "./fixtures/repl/presentation.ts";
import { journalModel } from "./fixtures/repl/journals.ts";
import { REFERENCE_DIRECTORY } from "./fixtures/repl/reference.ts";
import { useReplPage } from "./support/repl-page.ts";
import {
  answeringSidekick,
  drawerOpen,
  formOpen,
  numberFocused,
} from "./support/screen-journeys.ts";
import type { PageKey, ReplPage } from "./support/repl-page.ts";

import {
  COMPOSER_VALUE,
  composerShown,
  DRAFT_VALUE,
  intoDraft,
  pasteDraft,
  RAIL,
  railMark,
  sidekickStopShown,
} from "./support/screen-journeys.ts";
import { openTab } from "./support/focused-control.ts";

const OWNER = "packages/cli/tests/repl-focus-regions.test.ts";

const WIDE = { columns: 160, rows: 36 };
const MEDIUM = { columns: 120, rows: 30 };
const NARROW = { columns: 72, rows: 20 };

function readingContains(one: ScreenReading, side: "source" | "output", row: number): boolean {
  const divider = one.rows.findIndex((line) => line.includes("│  Output ─"));
  return (
    divider >= 0 &&
    one.rows.some(
      (line, at) =>
        (side === "source" ? at < divider : at > divider) && line.includes(`Reading row ${row} `),
    )
  );
}

function* key(page: ReplPage, name: PageKey): Operation<void> {
  const before = page.screen().index;
  yield* page.key(name);
  yield* page.until(`a write after ${name}`, (one) => one.index > before);
  // Reveal can publish its window before the follow-up presentation. Keep the
  // keyboard cadence independent of focus cues or a guessed frame count.
  yield* sleep(30);
}

function* typed(page: ReplPage, text: string): Operation<void> {
  yield* page.type(text);
  yield* page.until(`text ${JSON.stringify(text)}`, (one) => one.shows(text));
}

function* draftFocus(page: ReplPage): Operation<void> {
  yield* intoDraft(page);
}

describe("REPL focus regions: the normal screen", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const size of [WIDE, MEDIUM]) {
    it(`R1/R2: fixed region entries deliver Draft and Message input at ${size.columns}x${size.rows}`, function* () {
      const page = yield* useReplPage({ size });
      yield* draftFocus(page);
      yield* typed(page, "draft-kept");
      // Draft -> Discard -> Submit -> Tabs -> Right reading -> TODO -> Message.
      yield* key(page, "Tab");
      yield* key(page, "Tab");
      yield* key(page, "Tab");
      yield* key(page, "Tab");
      yield* key(page, "Tab");
      yield* key(page, "Tab");
      yield* typed(page, "message-kept");
      expect(page.screen().found("message-kept", COMPOSER_VALUE)).toBe(1);
      expect(page.screen().found("draft-kept", DRAFT_VALUE)).toBe(1);
      expect(page.repl.fake.prompts).toHaveLength(0);

      yield* draftFocus(page);
      yield* typed(page, "-returned");
      expect(page.screen().shows("draft-kept-returned")).toBe(true);
      for (const name of [
        "ArrowLeft",
        "ArrowUp",
        "ArrowDown",
        "Home",
        "End",
        "ArrowRight",
      ] satisfies PageKey[]) {
        yield* page.key(name);
      }
      yield* key(page, "Alt+ArrowDown");
      expect(page.screen().shows("draft-kept-returned")).toBe(true);
      expect(page.screen().admitting).toBe(true);
      yield* draftFocus(page);
      yield* key(page, "Tab");
      yield* key(page, "Backtab");
      yield* typed(page, "-fixed");
      expect(page.screen().shows("draft-kept-returned-fixed")).toBe(true);
      expect(page.screen().shows("message-kept")).toBe(true);
    });
  }

  it("R3: tabs and History arrows move without activation; Enter selects", function* () {
    const page = yield* useReplPage({ size: WIDE });
    // The timeline has a number only once a Round has been admitted.
    yield* pasteDraft(page, "# Round one\n\nFirst reading.\n");
    yield* page.press("Submit");
    yield* page.until("the first Round settled", (one) => one.readyFor(2));
    yield* draftFocus(page);
    yield* key(page, "Tab");
    yield* key(page, "Tab");
    yield* key(page, "ArrowLeft");
    expect(page.screen().focuses("Sidekick")).toBe(true);
    yield* key(page, "ArrowRight");
    expect(page.screen().focuses("Bindings")).toBe(true);
    expect(composerShown(page.screen())).toBe(true);
    expect(page.screen().shows("Refresh")).toBe(false);
    yield* page.key("Enter");
    yield* page.until("Bindings selected", (one) => !composerShown(one));
    for (let at = 0; at < 5 && !numberFocused(page.screen(), 1); at++) {
      yield* key(page, "Tab");
    }
    expect(numberFocused(page.screen(), 1)).toBe(true);
    yield* key(page, "ArrowRight");
    expect(page.repl.terminal.ending).toBe(undefined);
    yield* key(page, "ArrowLeft");
    // Enter on the number of the Round being read asks for nothing.
    const read = page.screen().rows;
    yield* page.key("Enter");
    yield* sleep(100);
    expect(page.screen().rows).toEqual(read);
    expect(numberFocused(page.screen(), 1)).toBe(true);
    expect(drawerOpen(page.screen())).toBe(false);
  });

  it("R4: narrowing from Tabs recovers to the bar and widening keeps its destination", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* draftFocus(page);
    yield* typed(page, "survives-resize");
    yield* key(page, "Tab");
    yield* key(page, "Tab");
    yield* page.resize(NARROW);
    yield* draftFocus(page);
    yield* typed(page, "-narrow");
    expect(page.screen().shows("survives-resize-narrow")).toBe(true);
    yield* page.resize(WIDE);
    yield* typed(page, "-wide");
    expect(page.screen().shows("survives-resize-narrow-wide")).toBe(true);
  });
});

describe("REPL focus regions: Unicode caret editing", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("reveals both ends of a source line longer than the terminal", function* () {
    const page = yield* useReplPage({ size: MEDIUM });
    yield* draftFocus(page);
    const source = `START ${"界".repeat(100)} END`;
    yield* page.type(source);
    yield* page.until("the end of the source", (one) => one.found(" END", DRAFT_VALUE) === 1);
    expect(page.screen().found("START ", DRAFT_VALUE)).toBe(0);
    yield* key(page, "Home");
    expect(page.screen().found("START ", DRAFT_VALUE)).toBe(1);
    expect(page.screen().found(" END", DRAFT_VALUE)).toBe(0);
    yield* key(page, "End");
    expect(page.screen().found(" END", DRAFT_VALUE)).toBe(1);
  });

  it("PV3: Draft and Message edit at independent carets across rows, focus and resize", function* () {
    const page = yield* useReplPage({ size: MEDIUM });
    yield* draftFocus(page);
    yield* page.type("é界\nsecond");
    yield* page.until("both Draft rows", (one) => one.shows("é界") && one.shows("second"));
    yield* key(page, "Home");
    yield* key(page, "ArrowUp");
    yield* key(page, "ArrowRight");
    yield* typed(page, "中");
    expect(page.screen().shows("é中界")).toBe(true);
    yield* page.resize(NARROW);
    yield* typed(page, "!");
    expect(page.screen().shows("é中!界")).toBe(true);
    yield* key(page, "Tab");
    yield* key(page, "Backtab");
    yield* typed(page, "?");
    expect(page.screen().shows("é中!?界")).toBe(true);
    yield* key(page, "Backspace");
    yield* page.resize(MEDIUM);
    yield* page.type("\x071");
    yield* page.type(" m界\nXYZ");
    yield* page.until("both Message rows", (one) => one.shows(" m界") && one.shows("XYZ"));
    yield* key(page, "Home");
    yield* key(page, "ArrowUp");
    yield* key(page, "ArrowRight");
    yield* page.type("M");
    yield* page.until("Message middle insertion", (one) => one.shows(" Mm界"));
    yield* key(page, "Backspace");
    yield* key(page, "ArrowDown");
    yield* page.type("中");
    yield* page.until("Message second-row insertion", (one) => one.shows("X中YZ"));
    yield* key(page, "Alt+ArrowUp");
    yield* key(page, "Tab");
    yield* key(page, "Backtab");
    yield* page.type("!");
    yield* page.until("Message preserved caret", (one) => one.shows("X中!YZ"));
    expect(page.screen().shows("é中!界")).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(0);
    expect(page.screen().admitting).toBe(true);
  });
});

describe("REPL focus regions: reading and narrow recovery", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("PV5: the selected reading reaches both boundaries without activating or editing", function* () {
    const page = yield* useReplPage({ size: MEDIUM });
    yield* draftFocus(page);
    yield* page.type(Array.from({ length: 50 }, (_, at) => `Reading row ${at}`).join("\n"));
    yield* page.until("the complete source", (one) => one.shows("Reading row 49"));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the entry settled", (one) => one.readyFor(2));
    yield* draftFocus(page);
    yield* typed(page, "Another Round.");
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the second Round settled", (one) => one.readyFor(3));
    yield* draftFocus(page);
    yield* typed(page, "kept-draft");
    yield* page.type("\x073");
    yield* page.until("the Round number focused", (one) => numberFocused(one, 2));
    yield* key(page, "ArrowLeft");
    yield* key(page, "Enter");
    yield* page.until("the selected Round", (one) => !one.shows("New round draft"));
    yield* page.type("\x075");
    yield* page.until("the Round reading focused", (one) => one.focuses("Round 1"));
    yield* page.press("Reading row 0", { onRow: "(none retained)" });
    yield* page.key("End");
    yield* page.until("the reading's final row", (one) => readingContains(one, "source", 49));
    yield* key(page, "Home");
    yield* page.until("the reading's first row", (one) => readingContains(one, "source", 0));
    yield* key(page, "PageDown");
    yield* key(page, "ArrowUp");
    yield* key(page, "Enter");
    yield* page.press("Output", { onRow: "Output ─" });
    yield* page.key("Home");
    yield* page.until(
      "the Output reading's first row",
      (one) => readingContains(one, "output", 0) && !readingContains(one, "output", 49),
    );
    yield* key(page, "End");
    yield* page.until("the final Output row", (one) => readingContains(one, "output", 49));
    // Leaving for the other reading and coming back keeps both places reached.
    const reached = page.screen().rows;
    yield* key(page, "Tab");
    yield* key(page, "Backtab");
    yield* page.until("the same final row", (one) => readingContains(one, "output", 49));
    expect(page.screen().rows).toEqual(reached);
    yield* draftFocus(page);
    expect(page.screen().shows("kept-draft")).toBe(true);
    expect(page.screen().admitting).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(0);
  });

  it("PV6: running work and both texts survive narrow access and minimum-size recovery", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* draftFocus(page);
    yield* page.type(
      '<Elicit as="response"><Form.Input name="response" label="response" required />Waiting for your answer.</Elicit>',
    );
    yield* page.until("the source ready", (one) => one.shows("Waiting for your answer."));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the entry waiting", (one) => one.shows("Answer"));
    yield* draftFocus(page);
    yield* typed(page, "next-draft");
    yield* page.type("\x071");
    yield* typed(page, "next-message");
    yield* page.resize(MEDIUM);
    yield* page.resize(NARROW);
    yield* page.type("\x071");
    yield* page.until("narrow Sidekick", (one) => composerShown(one));
    expect(openTab(page.screen().rows, "Sidekick")).toBe(true);
    expect(openTab(page.screen().rows, "Rounds")).toBe(false);
    expect(openTab(page.screen().rows, "Sessions")).toBe(false);
    yield* page.type("-narrow");
    yield* page.until("the narrow Message", (one) => one.shows("next-message-narrow"));
    yield* page.resize({ columns: 71, rows: 19 });
    yield* page.until("the minimum-size refusal", (one) => one.shows("needs at least 72x20"));
    yield* page.resize(NARROW);
    yield* page.until("the routed reading recovered", (one) => composerShown(one));
    yield* page.type("\x071");
    yield* page.type("-recovered");
    yield* page.until("the recovered Message", (one) => one.shows("next-message-narrow-recovered"));
    yield* page.resize(WIDE);
    yield* page.type("-wide");
    yield* page.until("no widening focus jump", (one) =>
      one.shows("next-message-narrow-recovered-wide"),
    );
    expect(page.screen().shows("next-draft")).toBe(true);
    expect(page.screen().shows("Answer")).toBe(true);
    yield* draftFocus(page);
    expect(page.screen().shows("next-draft")).toBe(true);
    expect(page.screen().found("Stop", { onRow: "Pause" })).toBe(1);
    expect(page.repl.fake.prompts).toHaveLength(0);
  });
});

describe("REPL focus regions: the Round being read at the narrow size", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("R5: Enter on the heading or on its own number changes nothing, and another number still reads", function* () {
    const page = yield* useReplPage({ size: NARROW, includes: [REFERENCE_DIRECTORY] });
    for (let order = 1; order <= 2; order += 1) {
      yield* draftFocus(page);
      yield* typed(page, `<Checklist title="Plan ${order}" steps={1} />`);
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until(`entry ${order} settled`, (one) => railMark(one, order) === RAIL.ok);
      yield* page.until(`ready for entry ${order + 1}`, (one) => one.readyFor(order + 1));
    }
    yield* page.key("Ctrl+G");
    yield* page.type("5");
    yield* page.until("the Round region focused", (one) => one.focused.length > 0);
    for (let move = 0; move < 4 && !page.screen().focuses("Round 2"); move += 1) {
      yield* key(page, "Alt+ArrowUp");
    }
    expect(page.screen().focuses("Round 2")).toBe(true);
    const read = page.screen().rows;
    yield* page.key("Enter");
    yield* sleep(100);
    expect(page.screen().rows).toEqual(read);
    expect(page.screen().focuses("Round 2")).toBe(true);
    yield* page.key("Ctrl+G");
    yield* page.type("3");
    yield* page.until("the read number focused", (one) => numberFocused(one, 2));
    const onNumber = page.screen().rows;
    yield* page.key("Enter");
    yield* sleep(100);
    expect(page.screen().rows).toEqual(onNumber);
    expect(numberFocused(page.screen(), 2)).toBe(true);
    yield* key(page, "ArrowLeft");
    yield* page.key("Enter");
    yield* page.until("Round 1 read", (one) => one.rows[2].includes("Round 1"));
    expect(numberFocused(page.screen(), 1)).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(0);
  });
});

const IDLE: ReplLive = {
  output: "",
  question: undefined,
  expansion: "playing",
  pausable: false,
  running: false,
  agent: NO_AGENT,
  lifecycle: NO_LIFECYCLE,
  sidekick: {
    chat: [],
    busy: false,
    agent: "scribe",
    refusal: undefined,
    question: undefined,
    requested: undefined,
    verified: undefined,
    conversation: "owned",
    reading: "owned",
    current: true,
    turns: [],
    availability: { chats: ["owned"], sessions: [], refusal: undefined },
  },
};

function focused(presenter: Presenter): string | undefined {
  const node = presenter.tree.focused();
  return node === undefined ? undefined : presenter.tree.keyOf(node);
}

function* dispatched(presenter: Presenter, name: ReplKey) {
  const result = yield* presenter.tree.dispatch({ kind: "key", key: name });
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

describe("REPL focus regions: owned composition invariants", () => {
  it("enters the reading anchor when no outer breadcrumb exists", function* () {
    const model = yield* journalModel(["# Selected work\n\nKeep reading."]);
    const presenter = yield* usePresenter(NARROW);
    const resolved = viewFor(initialState("selected"), model, IDLE, NARROW);
    if (!resolved.ok) {
      throw resolved.error;
    }
    const shown = yield* presenter.commit(withWorkspace(resolved.value, workspaceOf(model)));
    expect(shown.keys).toContain("source:anchor");
    expect(shown.keys).toContain("reading:anchor");
    expect(shown.keys.some((key) => key.startsWith("work:crumb:"))).toBe(false);
    // The Round's first reading takes focus, and Tab reaches its Output.
    expect(focused(presenter)).toBe("source:anchor");
    yield* dispatched(presenter, "Tab");
    expect(focused(presenter)).toBe("reading:anchor");
    yield* dispatched(presenter, "Focus5");
    expect(focused(presenter)).toBe("source:anchor");
  });

  it("recovers from below-minimum refusal into selected content rather than Draft", function* () {
    const model = yield* journalModel(["# Selected work\n\nKeep reading."]);
    const presenter = yield* usePresenter(WIDE);
    const state = { ...initialState("selected"), draft: "unsent draft" };
    const before = viewFor(
      { ...state, restore: { kind: "reveal", key: "tab:sidekick" } },
      model,
      IDLE,
      WIDE,
    );
    if (!before.ok) {
      throw before.error;
    }
    yield* presenter.commit(withWorkspace(before.value, workspaceOf(model)));
    expect(focused(presenter)).toBe("tab:sidekick");
    const below = { columns: 71, rows: 19 };
    presenter.resize(below);
    const refused = viewFor(state, model, IDLE, below, focused(presenter));
    if (!refused.ok) {
      throw refused.error;
    }
    yield* presenter.commit(withWorkspace(refused.value, workspaceOf(model)));
    expect(focused(presenter)).toBeUndefined();
    expect(presenter.tree.mounted()).toEqual([]);
    presenter.resize(NARROW);
    const recovered = viewFor(state, model, IDLE, NARROW, focused(presenter));
    if (!recovered.ok) {
      throw recovered.error;
    }
    const shown = yield* presenter.commit(withWorkspace(recovered.value, workspaceOf(model)));
    expect(shown.keys).toContain("source:anchor");
    expect(focused(presenter)).toBe("source:anchor");
    expect(state.draft).toBe("unsent draft");
    expect(recovered.value.selection.entry?.key).toBe(before.value.selection.entry?.key);
    expect(recovered.value.state.route).toEqual(before.value.state.route);
    presenter.resize(WIDE);
    const widened = viewFor(state, model, IDLE, WIDE, focused(presenter));
    if (!widened.ok) {
      throw widened.error;
    }
    yield* presenter.commit(withWorkspace(widened.value, workspaceOf(model)));
    expect(focused(presenter)).toBe("source:anchor");
  });

  for (const size of [WIDE, MEDIUM]) {
    it(`R1: the regions in both directions at ${size.columns}x${size.rows}`, function* () {
      const model = yield* journalModel([]);
      const view = viewFor(
        { ...initialState("owned"), restore: { kind: "reveal", key: "draft:new" } },
        model,
        IDLE,
        size,
      );
      if (!view.ok) {
        throw view.error;
      }
      const presenter = yield* usePresenter(size);
      yield* presenter.commit(withWorkspace(view.value, workspaceOf(model)));
      expect(focused(presenter)).toBe("draft:new");
      const entries = [
        "tab:bindings",
        "sidekick:anchor",
        "sidekick:message",
        "identity:repl",
        "conversation:tab:sessions",
        "work:crumbs",
        "draft:new",
      ];
      const walked: (string | undefined)[] = [];
      for (const _entry of entries) {
        yield* dispatched(presenter, "Tab");
        walked.push(focused(presenter));
      }
      expect(walked).toEqual(entries);
      const back: (string | undefined)[] = [];
      for (const _entry of entries) {
        yield* dispatched(presenter, "Backtab");
        back.push(focused(presenter));
      }
      expect(back).toEqual([
        "work:crumbs",
        "conversation:tab:sessions",
        "identity:repl",
        "sidekick:message",
        "sidekick:anchor",
        "tab:bindings",
        "draft:new",
      ]);
      // Before any Round the timeline is blank, so its shortcut moves nothing.
      yield* dispatched(presenter, "Focus3");
      expect(focused(presenter)).toBe("draft:new");
    });
  }

  it("PV3: the rendered Draft keeps its caret visible in the value window", function* () {
    const model = yield* journalModel([]);
    const presenter = yield* usePresenter(MEDIUM);
    let state: ReplState = {
      ...initialState("caret"),
      draftOpen: true,
      restore: { kind: "reveal", key: "footer:input" },
      draft: "first\nsecond\nthird\nfourth\nfifth",
    };
    function* commit() {
      const resolved = viewFor(state, model, IDLE, MEDIUM, focused(presenter));
      if (!resolved.ok) {
        throw resolved.error;
      }
      return yield* presenter.commit(withWorkspace(resolved.value, workspaceOf(model)));
    }
    yield* commit();
    state = { ...state, restore: undefined };
    const moved = yield* dispatched(presenter, "Home");
    if (moved.outcome !== "action") {
      throw new Error("the Draft did not claim Home");
    }
    state = reduceRepl(state, moved.action, model, IDLE).state;
    for (let row = 0; row < 4; row += 1) {
      yield* commit();
      const up = yield* dispatched(presenter, "ArrowUp");
      if (up.outcome !== "action") {
        throw new Error("the Draft did not claim Up");
      }
      state = reduceRepl(state, up.action, model, IDLE).state;
    }
    const shown = yield* commit();
    expect(presenter.grid.rows().some((row) => row.includes("first"))).toBe(true);
    const value = shown.boundsOf("draft:value:0");
    if (value === undefined) {
      throw new Error("the Draft value has no drawn bounds");
    }
    expect(state.draftCaret?.offset).toBe(0);
    expect(focused(presenter)).toBe("footer:input");
    expect(state.draft).toBe("first\nsecond\nthird\nfourth\nfifth");
  });

  it("R5: Enter on the Round heading keeps its focus and its reading", function* () {
    const model = yield* journalModel(
      Array.from({ length: 12 }, (_, index) => `# Reading ${index + 1}`),
    );
    let state: ReplState = initialState("owned");
    const presenter = yield* usePresenter(NARROW);
    function* commit() {
      const resolved = viewFor(state, model, IDLE, NARROW, focused(presenter));
      if (!resolved.ok) {
        throw resolved.error;
      }
      const view = withWorkspace(resolved.value, workspaceOf(model));
      const shown = yield* presenter.commit(view);
      state = focusSettled(view, focused(presenter), shown.committed.admission);
      return shown;
    }
    function* send(name: ReplKey): Operation<void> {
      const next = yield* dispatched(presenter, name);
      if (next.outcome === "action") {
        state = reduceRepl(state, next.action, model, IDLE).state;
      }
      yield* commit();
    }
    yield* commit();
    yield* send("Focus5");
    for (let move = 0; move < 4 && focused(presenter) !== "work:crumbs"; move++) {
      yield* send("Alt+ArrowUp");
    }
    expect(focused(presenter)).toBe("work:crumbs");
    const read = [state, presenter.grid.rows()];
    yield* send("Enter");
    expect([state, presenter.grid.rows()]).toEqual(read);
    expect(focused(presenter)).toBe("work:crumbs");
    const shown = yield* commit();
    expect(presenter.grid.rows().at(-1)).toContain("12 ✓");
    expect(
      shown.keys.filter((key) => key.startsWith("drawer:") || key.startsWith("entry:")),
    ).toEqual([]);
    const ring: (string | undefined)[] = [];
    for (let stop = 0; stop < 8; stop += 1) {
      yield* send("Tab");
      ring.push(focused(presenter));
    }
    expect(ring).toContain("rail:round:12");
    expect(ring.filter((key) => key?.startsWith("drawer:") || key?.startsWith("entry:"))).toEqual(
      [],
    );
  });
});

describe("REPL focus regions: logical drawer reveal", () => {
  for (const [size, target] of [
    [NARROW, "round-tab:output"],
    [{ columns: 268, rows: 45 }, "reading:anchor"],
  ] as const) {
    it(`At ${size.columns} columns a receipt opens on Output and keeps its Round link in place after focus settles`, function* () {
      const model = yield* journalModel(["# Round result\n\nResult output."]);
      const entry = model.entries[0];
      if (entry === undefined) {
        throw new Error("the journal recorded no entry");
      }
      expect(entry.terminal?.output).toBeDefined();
      const presenter = yield* usePresenter(size);
      const live = {
        ...IDLE,
        sidekick: {
          ...IDLE.sidekick!,
          availability: {
            ...IDLE.sidekick!.availability,
            receipts: [{ conversation: "owned", response: "r1", turn: 2 }],
          },
        },
      };
      let state = reduceRepl(
        initialState("feedback"),
        { kind: "select-pane", pane: "sidekick" },
        model,
        live,
      ).state;
      function* commit() {
        const resolved = viewFor(state, model, live, size, focused(presenter));
        if (!resolved.ok) {
          throw resolved.error;
        }
        const view = withWorkspace(resolved.value, {
          ...workspaceOf(model),
          feedback: [
            {
              conversation: "owned",
              response: "r1",
              turn: 2,
              source: 1,
              text: "results",
              key: "owned:r1:2",
              label: "Round 1 result sent to Sidekick",
              controls: ["REPL.EntryInput", "REPL.Submit"],
              entries: [{ key: entry.key, round: entry.order }],
            },
          ],
        });
        const shown = yield* presenter.commit(view);
        state = focusSettled(view, focused(presenter), shown.committed.admission);
        return shown;
      }
      yield* commit();
      state = reduceRepl(
        state,
        { kind: "inspect-sidekick", target: "feedback", key: "owned:r1:2" },
        model,
        live,
      ).state;
      const opened = yield* commit();
      expect(focused(presenter)).toBe(target);
      expect(presenter.grid.rows().join("\n")).toContain("results");
      const link = opened.boundsOf(`work:receipt:${entry.key}`);
      expect(link).toBeDefined();
      const settled = yield* commit();
      expect(focused(presenter)).toBe(target);
      expect(settled.boundsOf(`work:receipt:${entry.key}`)).toEqual(link);
    });
  }
});

describe("REPL focus regions: background input ownership", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("PV7: a reply and question leave a middle Message caret and Draft untouched", function* () {
    const page = yield* useReplPage({ size: MEDIUM });
    yield* draftFocus(page);
    yield* typed(page, "kept draft");
    yield* page.type("\x071");
    page.repl.fake.script({
      held: true,
      reply:
        '<Elicit as="answer"><Form.Input name="decision" label="decision" required />Background question?</Elicit>',
    });
    yield* typed(page, "ask");
    yield* page.key("Enter");
    yield* page.repl.fake.holdingTurns(1);
    yield* typed(page, "ab界");
    yield* key(page, "ArrowLeft");
    page.repl.fake.releaseTurn();
    yield* page.until("background question announced", (one) => one.shows("Answer Sidekick"));
    yield* page.type("!");
    yield* page.until("Message kept its middle caret", (one) => one.shows("ab!界"));
    expect(page.screen().shows("kept draft")).toBe(true);
    expect(drawerOpen(page.screen())).toBe(false);
    yield* page.press("Answer Sidekick");
    yield* page.until("question opened", answeringSidekick);
    yield* page.key("Escape");
    yield* page.until("question closed", (one) => !formOpen(one));
    yield* key(page, "Tab");
    yield* key(page, "Backtab");
    yield* page.type("?");
    yield* page.until("ordinary Message entry after close", (one) => one.shows("ab!?界"));
    expect(page.repl.fake.prompts).toHaveLength(1);
  });
});

describe("REPL focus regions: Sidekick reading keys", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("PV5: Home/End and pages preserve an unsent Message while output arrives", function* () {
    const page = yield* useReplPage({ size: MEDIUM });
    yield* draftFocus(page);
    yield* typed(page, "draft kept");
    yield* page.type("\x071");
    const first = Array.from({ length: 30 }, (_, at) => `Chat row ${at}`).join("\n");
    const last = Array.from({ length: 30 }, (_, at) => `Chat row ${at + 30}`).join("\n");
    page.repl.fake.script({ deltas: [`<Output>${first}`, `\n${last}</Output>`], holdAfter: 1 });
    yield* typed(page, "read this");
    yield* page.key("Enter");
    yield* page.repl.fake.streamingTurns(1);
    yield* page.until("the live preview", (one) => one.shows("Chat row 29"));
    yield* typed(page, "message kept");
    yield* key(page, "Backtab");
    yield* key(page, "Backtab");
    yield* key(page, "Home");
    yield* page.until("the start of the chat", (one) => one.shows("Chat row 0"));
    page.repl.fake.releaseDeltas();
    yield* page.until("the response finished", (one) => !sidekickStopShown(one));
    expect(page.screen().shows("Chat row 0")).toBe(true);
    expect(page.screen().shows("Chat row 59")).toBe(false);
    yield* key(page, "End");
    yield* page.until("the chat end", (one) => one.shows("Chat row 59"));
    yield* key(page, "PageUp");
    yield* key(page, "PageDown");
    yield* key(page, "ArrowUp");
    expect(page.screen().shows("message kept")).toBe(true);
    expect(page.screen().shows("draft kept")).toBe(true);
    expect(page.screen().admitting).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(1);
  });
});

/**
 * The thirteen-task checklist this witness drives, with its inert last item.
 *
 * The same source the TODO journey uses: twelve wrapping labels, the first
 * completed, and a last task whose text is markup and an escape sequence, which
 * is the task whose focus this transition is about.
 */
const THIRTEEN_TASKS =
  Array.from(
    { length: 12 },
    (_, index) => `- [${index === 0 ? "x" : " "}] task-${index} ${"wrapped label ".repeat(6)}`,
  ).join("\n") + "\n- [ ] <Sidekick.Todo> {inert} \u001b[31m\n";

describe("REPL focus regions: one committed TODO replacement", () => {
  it("PV6: the focused task keeps its node, its parent and its local actions across the commit", function* () {
    const model = yield* journalModel([]);
    const presenter = yield* usePresenter(NARROW);
    let source = THIRTEEN_TASKS;
    let state: ReplState = reduceRepl(
      initialState("owned"),
      { kind: "select-sidekick-tab", tab: "todo" },
      model,
      IDLE,
    ).state;
    function* commit() {
      const resolved = viewFor(state, model, IDLE, NARROW, focused(presenter));
      if (!resolved.ok) {
        throw resolved.error;
      }
      const view = checklistSource(resolved.value, source);
      const shown = yield* presenter.commit(view);
      state = focusSettled(view, focused(presenter), shown.committed.admission);
      return shown;
    }
    function* send(name: ReplKey) {
      const next = yield* dispatched(presenter, name);
      if (next.outcome === "action") {
        state = reduceRepl(
          state,
          next.action,
          model,
          IDLE,
          presenter.last()?.committed.admission,
        ).state;
      }
      return yield* commit();
    }
    const text = parseTodo(source).items.at(-1)?.text;
    if (text === undefined) {
      throw new Error("the thirteen-task checklist named no last task");
    }
    const target = taskKey(text);
    const remove = tabTrailing("todo", "tasks", JSON.stringify([text, 0]), "remove");
    yield* commit();
    for (let step = 0; step < 12 && focused(presenter) !== tabHeader("todo"); step += 1) {
      yield* send("Tab");
    }
    expect(focused(presenter)).toBe(tabHeader("todo"));
    for (let step = 0; step < 20 && focused(presenter) !== target; step += 1) {
      yield* send("ArrowDown");
    }
    // Focus arrived by ordinary traversal, and the request that each step made
    // is spent: nothing standing is waiting to put focus anywhere, so what the
    // commit below does with it is the commit's own answer.
    expect(focused(presenter)).toBe(target);
    expect(state.restore).toBeUndefined();
    const before = yield* commit();
    const parent = before.nodeOf(`viewport:${SIDEKICK_TAB_WINDOW}`);
    const node = before.nodeOf(target);
    expect(node).toBeDefined();
    expect(parent).toBeDefined();
    expect(before.keys).toContain(remove);
    expect(presenter.tree.focused()).toBe(node);
    // One replacement, at this geometry, through the same tree: the same task
    // completed and two offscreen labels renamed. Its text and occurrence are
    // untouched, so this is the same task under the same key.
    source = source
      .replace("task-0", "background-0")
      .replace("task-1 ", "background-1 ")
      .replace("- [ ] <Sidekick.Todo>", "- [x] <Sidekick.Todo>");
    const after = yield* commit();
    expect(after.nodeOf(target)).toBe(node);
    expect(after.nodeOf(`viewport:${SIDEKICK_TAB_WINDOW}`)).toBe(parent);
    expect(focused(presenter)).toBe(target);
    expect(presenter.tree.focused()).toBe(node);
    expect(after.keys).toContain(remove);
    expect(presenter.grid.rows().some((row) => row.includes("☑ <Sidekick.Todo>"))).toBe(true);
  });
});
