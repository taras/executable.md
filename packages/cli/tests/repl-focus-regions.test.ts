import type { ScreenReading } from "./support/repl-page.ts";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { sleep } from "effection";
import type { Operation } from "effection";

import {
  DRAWER_WINDOW,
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
import { navigationOf } from "../src/repl/navigation.ts";
import { checklistSource, taskKey } from "./fixtures/repl/todo-presentation.ts";
import { SIDEKICK_TAB_WINDOW, tabHeader, tabTrailing } from "../src/repl/tabs.ts";
import { parseTodo } from "../src/repl/todo/document.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import { usePresenter, windowOf } from "./fixtures/repl/presentation.ts";
import type { Presenter } from "./fixtures/repl/presentation.ts";
import { journalModel } from "./fixtures/repl/journals.ts";
import { REFERENCE_DIRECTORY } from "./fixtures/repl/reference.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { PageKey, ReplPage } from "./support/repl-page.ts";

import {
  COMPOSER_VALUE,
  composerShown,
  DRAFT_VALUE,
  intoDraft,
  sidekickStopShown,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-focus-regions.test.ts";

const WIDE = { columns: 160, rows: 36 };
const MEDIUM = { columns: 120, rows: 30 };
const NARROW = { columns: 72, rows: 20 };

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
      expect(page.screen().shows("Ready for Round 1")).toBe(true);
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
    yield* draftFocus(page);
    yield* key(page, "Tab");
    yield* key(page, "Tab");
    yield* key(page, "ArrowLeft");
    expect(page.screen().shows("> SIDEKICK")).toBe(true);
    yield* key(page, "ArrowRight");
    expect(page.screen().shows("> BINDINGS")).toBe(true);
    expect(composerShown(page.screen())).toBe(true);
    expect(page.screen().shows("[refresh]")).toBe(false);
    yield* page.key("Enter");
    yield* page.until("Bindings selected", (one) => !composerShown(one));
    for (let at = 0; at < 5 && !page.screen().shows(">History"); at++) {
      yield* key(page, "Tab");
    }
    expect(page.screen().shows(">History")).toBe(true);
    yield* key(page, "ArrowRight");
    expect(page.repl.terminal.ending).toBe(undefined);
    yield* key(page, "ArrowLeft");
    yield* page.key("Enter");
    yield* page.until("History opened", (one) => one.shows("[close]"));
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
    expect(page.screen().shows("Ready for Round 1")).toBe(true);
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
    yield* page.until("the entry settled", (one) => one.shows("Ready for Round 2"));
    yield* draftFocus(page);
    yield* typed(page, "kept-draft");
    yield* page.type("\x073");
    yield* key(page, "Alt+ArrowDown");
    yield* key(page, "Alt+ArrowDown");
    yield* key(page, "Alt+ArrowDown");
    yield* key(page, "Alt+ArrowDown");
    yield* key(page, "End");
    const outputContains = (one: ScreenReading, row: number) =>
      one.rows.some((line) => line.includes(`│  Reading row ${row} `));
    const sourceContains = (one: ScreenReading, row: number) =>
      one.rows.some(
        (line, at) => line.includes("│  Reading row") && one.rows[at + 1]?.includes(`│  ${row} `),
      );
    yield* page.until("the reading's final row", (one) => outputContains(one, 49));
    yield* key(page, "Home");
    yield* page.until("the reading's first row", (one) => outputContains(one, 0));
    yield* key(page, "PageDown");
    yield* key(page, "ArrowUp");
    yield* key(page, "Enter");
    yield* key(page, "End");
    yield* page.until("the final Output row", (one) => outputContains(one, 49));
    yield* page.press("Source", { onRow: "Output" });
    yield* page.until("the first Source row", (one) => sourceContains(one, 0));
    yield* page.press("Output", { onRow: "Source" });
    yield* page.until("the same final Output row", (one) => outputContains(one, 49));
    yield* draftFocus(page);
    expect(page.screen().shows("kept-draft")).toBe(true);
    expect(page.screen().shows("Ready for Round 2")).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(0);
  });

  it("PV6: running work and both texts survive narrow access and minimum-size recovery", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* draftFocus(page);
    yield* page.type(
      '<Elicit as="response" schema={{type:"object",properties:{response:{type:"string"}},required:["response"],additionalProperties:false}}>Waiting for your answer.</Elicit>',
    );
    yield* page.until("the source ready", (one) => one.shows("Waiting for your answer."));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the entry waiting", (one) => one.shows("[answer]"));
    yield* draftFocus(page);
    yield* typed(page, "next-draft");
    yield* page.type("\x071");
    yield* typed(page, "next-message");
    yield* page.resize(MEDIUM);
    yield* page.resize(NARROW);
    yield* page.type("\x071");
    yield* page.until("narrow Sidekick", (one) => composerShown(one));
    expect(page.screen().shows("* Sidekick")).toBe(true);
    expect(page.screen().shows("* Rounds")).toBe(false);
    expect(page.screen().shows("* Sessions")).toBe(false);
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
    expect(page.screen().shows("[answer]")).toBe(true);
    yield* draftFocus(page);
    expect(page.screen().shows("next-draft")).toBe(true);
    expect(page.screen().found("Stop", { onRow: "Discard" })).toBe(1);
    expect(page.repl.fake.prompts).toHaveLength(0);
  });
});

describe("REPL focus regions: the catalog drawer at the narrow size", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("R5: nested arrows reveal hidden entries, fixed Content entry and modal close restore", function* () {
    const page = yield* useReplPage({ size: NARROW, includes: [REFERENCE_DIRECTORY] });
    for (let order = 1; order <= 6; order += 1) {
      yield* draftFocus(page);
      yield* typed(page, `<Checklist title="Plan ${order}" steps={1} />`);
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until(`entry ${order} settled`, (one) => one.shows(`${order} ✓`));
      yield* page.until(`ready for entry ${order + 1}`, (one) =>
        one.shows(`Ready for Round ${order + 1}`),
      );
    }
    // The current breadcrumb opens the nested catalog.
    yield* page.press("Round 6", { onRow: "completed" });
    yield* page.until("catalog open", (one) => one.shows("[close]"));
    expect(page.screen().shows("1. [")).toBe(true);
    expect(page.screen().shows("6. [")).toBe(false);

    yield* key(page, "ArrowDown");
    yield* key(page, "ArrowRight");
    yield* page.key("ArrowDown");
    yield* key(page, "ArrowLeft");
    yield* key(page, "Alt+ArrowDown");
    yield* key(page, "Alt+ArrowUp");
    for (let order = 3; order <= 6; order += 1) {
      yield* key(page, "ArrowDown");
    }
    expect(page.screen().shows("6. [")).toBe(true);
    expect(page.screen().shows("1. [")).toBe(false);
    // Activate the reached row: the selected entry's source is the oracle.
    yield* page.key("Enter");
    yield* page.until("entry 6 selected", (one) => one.shows("Plan 6") && !one.shows("[close]"));
    expect(page.screen().shows("Ready for Round 7")).toBe(true);

    // Closing selection restores the breadcrumb. Reopen, then use all three regions.
    yield* page.key("Enter");
    yield* page.until("catalog reopened", (one) => one.shows("[close]"));
    yield* key(page, "Tab");
    yield* key(page, "Tab");
    yield* key(page, "Tab");
    yield* key(page, "Tab");
    yield* page.key("Enter");
    yield* page.until("fixed first admitted Content row selected", (one) => !one.shows("[close]"));
    // Reopen at the restored opener; Actions is Close, never the Draft behind it.
    yield* page.key("Enter");
    yield* page.until("catalog reopened for Close", (one) => one.shows("[close]"));
    yield* key(page, "Backtab");
    yield* key(page, "Backtab");
    yield* page.key("Enter");
    yield* page.until("catalog closed by Actions", (one) => !one.shows("[close]"));
    yield* page.type("\x079");
    yield* page.key("Enter");
    yield* page.until(
      "fixed Sessions entry routes without reopening catalog",
      (one) => one.shows("Sessions") && one.shows("Transcript"),
    );
    expect(page.screen().shows("[close]")).toBe(false);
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
    expect(shown.keys).toContain("reading:anchor");
    expect(shown.keys.some((key) => key.startsWith("work:crumb:"))).toBe(false);
    expect(focused(presenter)).toBe("reading:anchor");
    yield* dispatched(presenter, "Tab");
    yield* dispatched(presenter, "Focus3");
    expect(focused(presenter)).toBe("reading:anchor");
  });

  it("recovers from below-minimum refusal into selected content rather than Draft", function* () {
    const model = yield* journalModel(["# Selected work\n\nKeep reading."]);
    const presenter = yield* usePresenter(WIDE);
    const state = { ...initialState("selected"), draft: "unsent draft" };
    const before = viewFor(state, model, IDLE, WIDE);
    if (!before.ok) {
      throw before.error;
    }
    yield* presenter.commit(withWorkspace(before.value, workspaceOf(model)));
    yield* dispatched(presenter, "Focus5");
    expect(focused(presenter)).toBe("tab:bindings");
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
    expect(shown.keys).toContain("reading:anchor");
    expect(focused(presenter)).toBe("reading:anchor");
    expect(state.draft).toBe("unsent draft");
    expect(recovered.value.selection.entry?.key).toBe(before.value.selection.entry?.key);
    expect(recovered.value.state.route).toEqual(before.value.state.route);
    presenter.resize(WIDE);
    const widened = viewFor(state, model, IDLE, WIDE, focused(presenter));
    if (!widened.ok) {
      throw widened.error;
    }
    yield* presenter.commit(withWorkspace(widened.value, workspaceOf(model)));
    expect(focused(presenter)).toBe("reading:anchor");
  });

  for (const size of [WIDE, MEDIUM]) {
    it(`R1: the seven entries in both directions at ${size.columns}x${size.rows}`, function* () {
      const model = yield* journalModel([]);
      const view = viewFor(initialState("owned"), model, IDLE, size);
      if (!view.ok) {
        throw view.error;
      }
      const presenter = yield* usePresenter(size);
      yield* presenter.commit(withWorkspace(view.value, workspaceOf(model)));
      yield* dispatched(presenter, "Focus4");
      expect(focused(presenter)).toBe("draft:new");
      const entries = [
        "tab:bindings",
        "sidekick:anchor",
        "sidekick:message",
        "footer:history",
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
        "footer:history",
        "sidekick:message",
        "sidekick:anchor",
        "tab:bindings",
        "draft:new",
      ]);
    });
  }

  it("PV3: the rendered Draft keeps its caret visible in the value window", function* () {
    const model = yield* journalModel([]);
    const presenter = yield* usePresenter(MEDIUM);
    let state: ReplState = {
      ...initialState("caret"),
      draftOpen: true,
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
    yield* dispatched(presenter, "Focus4");
    yield* commit();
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
    expect(presenter.grid.styleAt(value.x, value.y).background).toBe(REPL_PALETTE.focus);
    expect(focused(presenter)).toBe("footer:input");
    expect(state.draft).toBe("first\nsecond\nthird\nfourth\nfifth");
  });

  it("R5: catalog Content re-entry uses the first admitted row rather than the last focus", function* () {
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
    yield* send("Focus3");
    for (let move = 0; move < 4 && focused(presenter) !== "work:crumbs"; move++) {
      yield* send("Alt+ArrowUp");
    }
    expect(focused(presenter)).toBe("work:crumbs");
    yield* send("Enter");
    expect(focused(presenter)).toBe("entry:entry-1");
    for (let row = 2; row <= 12; row += 1) {
      yield* send("ArrowDown");
      expect(focused(presenter)).toBe(`entry:entry-${row}`);
    }
    const shown = yield* commit();
    const window = windowOf(shown.committed.admission, DRAWER_WINDOW);
    expect(window.from).toBeGreaterThan(0);
    const first = shown.keys.find((one) => one.startsWith("entry:"));
    expect(first).not.toBe("entry:entry-12");
    yield* send("Tab");
    expect(focused(presenter)).toBe("drawer:close");
    yield* send("Tab");
    expect(focused(presenter)).toBe("footer:history");
    yield* send("Tab");
    expect(focused(presenter)).toBe(first);
    yield* send("Backtab");
    yield* send("Backtab");
    yield* send("Enter");
    expect(focused(presenter)).toBe("work:crumbs");
  });
});

describe("REPL focus regions: logical drawer reveal", () => {
  it("PV5: History reaches every hidden checkpoint without selecting it", function* () {
    const model = yield* journalModel(Array.from({ length: 8 }, (_, at) => `Reading ${at}`));
    const presenter = yield* usePresenter(NARROW);
    let state = initialState("reveal");
    function* commit() {
      const read = viewFor(
        state,
        model,
        IDLE,
        NARROW,
        focused(presenter),
        navigationOf(model.checkpoints, "settled"),
      );
      if (!read.ok) {
        throw read.error;
      }
      const view = withWorkspace(read.value, workspaceOf(model));
      const shown = yield* presenter.commit(view);
      state = focusSettled(view, focused(presenter), shown.committed.admission);
      return shown;
    }
    function* send(name: ReplKey) {
      const result = yield* dispatched(presenter, name);
      if (result.outcome === "action") {
        state = reduceRepl(
          state,
          result.action,
          model,
          IDLE,
          presenter.last()?.committed.admission,
        ).state;
      }
      return yield* commit();
    }
    yield* commit();
    state = reduceRepl(
      state,
      { kind: "open-drawer", drawer: { kind: "history" } },
      model,
      IDLE,
    ).state;
    state = reduceRepl(state, { kind: "history-positions" }, model, IDLE).state;
    const opened = yield* commit();
    const markers = [...model.checkpoints].reverse().map((one) => `drawer:marker:${one.marker}`);
    const last = markers.at(-1);
    expect(last).toBeDefined();
    expect(opened.keys).not.toContain(last);
    for (const expected of markers) {
      expect(focused(presenter)).toBe(expected);
      expect(presenter.last()?.nodeOf(expected)).toBeDefined();
      expect(state.route.at).toBeUndefined();
      if (expected !== last) {
        yield* send("ArrowDown");
      }
    }
    expect(
      windowOf(presenter.last()?.committed.admission ?? opened.committed.admission, DRAWER_WINDOW)
        .from,
    ).toBeGreaterThan(0);
    const selected = yield* dispatched(presenter, "Enter");
    if (selected.outcome !== "action") {
      throw new Error("History did not select its position");
    }
    state = reduceRepl(
      state,
      selected.action,
      model,
      IDLE,
      presenter.last()?.committed.admission,
    ).state;
    expect(state.route.at).toBe(model.checkpoints.at(0)?.marker);
  });

  it("a revealed feedback toggle and its linked entry stay in place after focus settles", function* () {
    const model = yield* journalModel(["# Round result\n\nResult output."]);
    const entry = model.entries[0];
    if (entry === undefined) {
      throw new Error("the journal recorded no entry");
    }
    expect(entry.terminal?.output).toBeDefined();
    const presenter = yield* usePresenter(NARROW);
    let state = reduceRepl(
      initialState("feedback"),
      { kind: "select-pane", pane: "sidekick" },
      model,
      IDLE,
    ).state;
    function* commit() {
      const resolved = viewFor(state, model, IDLE, NARROW, focused(presenter));
      if (!resolved.ok) {
        throw resolved.error;
      }
      const view = withWorkspace(resolved.value, {
        ...workspaceOf(model),
        feedback: [
          {
            conversation: "owned",
            response: "r1",
            turn: 1,
            source: 1,
            text: "results",
            key: "owned:r1:1",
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
      { kind: "inspect-sidekick", target: "feedback", key: "owned:r1:1" },
      model,
      IDLE,
    ).state;
    const toggle = "drawer:inspection:feedback";
    const link = `drawer:inspection:entry:${entry.key}`;
    // The toggle is the sixth content row of a five-row window, so the frame
    // answering the request can only show it by starting one row down.
    const opened = yield* commit();
    const first = {
      from: windowOf(opened.committed.admission, DRAWER_WINDOW).from,
      focused: focused(presenter),
      toggle: opened.boundsOf(toggle),
      link: opened.boundsOf(link),
    };
    expect(first.from).toBe(1);
    expect(first.focused).toBe(toggle);
    expect(first.toggle).toBeDefined();
    expect(first.link).toBeDefined();
    expect(presenter.grid.rows()[first.toggle?.y ?? -1]).toContain("Show recorded feedback");
    expect(state.inspection?.offset).toBe(1);
    expect(state.restore).toBeUndefined();

    const settled = yield* commit();
    expect(windowOf(settled.committed.admission, DRAWER_WINDOW).from).toBe(first.from);
    expect(focused(presenter)).toBe(toggle);
    expect(settled.boundsOf(toggle)).toEqual(first.toggle);
    expect(settled.boundsOf(link)).toEqual(first.link);
    expect(presenter.grid.rows()[first.toggle?.y ?? -1]).toContain("> Show recorded feedback");
  });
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
        '<Elicit as="answer" schema={{type:"object",properties:{decision:{type:"string"}},required:["decision"],additionalProperties:false}}>Background question?</Elicit>',
    });
    yield* typed(page, "ask");
    yield* page.key("Enter");
    yield* page.repl.fake.holdingTurns(1);
    yield* typed(page, "ab界");
    yield* key(page, "ArrowLeft");
    page.repl.fake.releaseTurn();
    yield* page.until("background question announced", (one) => one.shows("[answer sidekick]"));
    yield* page.type("!");
    yield* page.until("Message kept its middle caret", (one) => one.shows("ab!界"));
    expect(page.screen().shows("kept draft")).toBe(true);
    expect(page.screen().shows("[close]")).toBe(false);
    yield* page.press("[answer sidekick]");
    yield* page.until("question opened", (one) => one.shows("[submit]"));
    yield* page.key("Escape");
    yield* page.until("question closed", (one) => !one.shows("[close]"));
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
    expect(page.screen().shows("Ready for Round 1")).toBe(true);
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
