import {
  drawerOpen,
  formHeading,
  FORM_SUBMIT,
  formOpen,
  numberFocused,
  submitTranscriptTurns,
} from "./support/screen-journeys.ts";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { sleep, spawn, withResolvers } from "effection";
import type { Operation } from "effection";
import { ReplTerminal } from "../src/repl/terminal.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { PageKey, ReplPage, ScreenCell } from "./support/repl-page.ts";
import {
  chooseInlineRound,
  draftText,
  intoComposer,
  intoDraft,
  SIDEKICK_PANE,
  sidekickStopShown,
  groupHeaded,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-wheel-scroll.test.ts";

function* key(page: ReplPage, name: PageKey): Operation<void> {
  const before = page.screen().index;
  yield* page.key(name);
  yield* page.until(`write after ${name}`, (one) => one.index > before);
  yield* sleep(30);
}

// Stacked below 121 cells: Source above the Output heading, Output below it.
function panelShows(page: ReplPage, panel: "source" | "output", text: string): boolean {
  const rows = page.screen().rows;
  const heading = rows.findIndex((row) => /│ {2}Output ─/.test(row));
  if (heading < 0) {
    throw new Error(`no Output heading: ${page.describe()}`);
  }
  const shown = panel === "source" ? rows.slice(0, heading) : rows.slice(heading + 1);
  return shown.some((row) => row.includes(text));
}

function* wheel(page: ReplPage, direction: "up" | "down", at: ScreenCell): Operation<void> {
  const before = page.screen().index;
  yield* page.wheel(direction, at);
  yield* page.until(`write after wheel ${direction}`, (one) => one.index > before);
  yield* sleep(30);
}

function firstChatRow(page: ReplPage): number {
  for (const row of page.screen().rows) {
    const match = /Chat row (\d+)/.exec(row);
    if (match !== null) {
      return Number(match[1]);
    }
  }
  throw new Error(`no numbered chat row: ${page.describe()}`);
}

function* typed(page: ReplPage, text: string): Operation<void> {
  yield* page.type(text);
  yield* page.until(`typed ${text}`, (one) => one.shows(text));
}

function turnLabel(turn: number): string {
  return `turn-${String(turn).padStart(2, "0")}`;
}

function* eighteenTurns(page: ReplPage): Operation<void> {
  yield* submitTranscriptTurns(page, 18);
  yield* intoComposer(page);
  yield* typed(page, "message-kept");
}

// A later write can be a frame prepared before the key, so only the row the key
// focuses acknowledges it.
function* nextTurn(page: ReplPage, turn: number): Operation<void> {
  const target = `[A] ${turnLabel(turn)}`;
  yield* page.key("ArrowDown");
  const moved = yield* page.until(
    "next prompt or preceding reply",
    (one) => one.focuses(target) || one.focuses(`Reply witness ${turn - 1}`),
  );
  if (!moved.focuses(target)) {
    yield* page.key("ArrowDown");
    yield* page.until(`${turnLabel(turn)} focused`, (one) => one.focuses(target));
  }
}

// Message -> History -> Transcript; its fixed entry is the Sessions tab.
function* transcriptThrough(page: ReplPage, last: number): Operation<void> {
  yield* page.key("Tab");
  yield* page.until("the timeline focused", (one) => numberFocused(one));
  yield* page.key("Tab");
  yield* page.until("XMD REPL focused", (one) => one.focuses("XMD REPL"));
  yield* page.key("Tab");
  yield* page.until("Sessions tab focused", (one) => one.focuses("Sessions"));
  for (let tick = 0; tick < 30 && !groupHeaded(page.screen(), 1); tick += 1) {
    yield* wheel(page, "up", { row: 6, column: 4 });
  }
  yield* page.key("ArrowDown");
  yield* page.until("Round 1 divider focused", (one) =>
    one.focused.some((label) => label.row < one.rows.length - 1 && label.text.trim() === "1"),
  );
  yield* page.key("ArrowDown");
  yield* page.until("first real turn focused", (one) => one.focuses(`[A] ${turnLabel(0)}`));
  for (let turn = 1; turn <= last; turn += 1) {
    yield* nextTurn(page, turn);
  }
}

describe("wheel real consumers", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("the Round pane scrolls under Draft and keeps its exact keyboard route", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    yield* intoDraft(page);
    yield* page.type(Array.from({ length: 70 }, (_, at) => `Work row ${at}`).join("\n"));
    yield* page.until("source ready", (one) => one.shows("Work row 69"));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("work settled", (one) => one.readyFor(2));
    yield* intoDraft(page);
    yield* typed(page, "draft-kept");
    yield* page.key("Ctrl+G");
    yield* page.type("3");
    yield* page.type("\x075");
    yield* page.until(
      "the Round pane",
      (one) => one.shows("Work row 0") && !one.shows("New round draft"),
    );
    const sourceRow = page.screen().rows.findIndex((row) => row.includes("Work row 0"));
    const at = { row: sourceRow, column: page.screen().rows[sourceRow].indexOf("Work row 0") };
    const outputAtEnd = panelShows(page, "output", "Work row 69");
    const outputAtStart = panelShows(page, "output", "Work row 0");
    yield* wheel(page, "down", at);
    expect(panelShows(page, "source", "Work row 0")).toBe(false);
    expect(panelShows(page, "source", "Work row 3")).toBe(true);
    expect(panelShows(page, "output", "Work row 69")).toBe(outputAtEnd);
    expect(panelShows(page, "output", "Work row 0")).toBe(outputAtStart);
    yield* wheel(page, "up", at);
    expect(panelShows(page, "source", "Work row 0")).toBe(true);
    expect(page.screen().focuses("Round 1")).toBe(true);
    // Tab enters Source, then Output; each reading's keys scroll only it.
    yield* key(page, "Tab");
    yield* key(page, "End");
    expect(panelShows(page, "source", "Work row 69")).toBe(true);
    expect(panelShows(page, "source", "Work row 0")).toBe(false);
    yield* key(page, "Home");
    expect(panelShows(page, "source", "Work row 0")).toBe(true);
    yield* key(page, "PageDown");
    expect(panelShows(page, "source", "Work row 0")).toBe(false);
    yield* key(page, "PageUp");
    expect(panelShows(page, "source", "Work row 0")).toBe(true);
    expect(panelShows(page, "output", "Work row 69")).toBe(outputAtEnd);
    expect(panelShows(page, "output", "Work row 0")).toBe(outputAtStart);
    yield* key(page, "Tab");
    yield* key(page, "Home");
    expect(panelShows(page, "output", "Work row 0")).toBe(true);
    expect(panelShows(page, "output", "Work row 69")).toBe(false);
    expect(panelShows(page, "source", "Work row 0")).toBe(true);
    yield* key(page, "End");
    expect(panelShows(page, "output", "Work row 69")).toBe(true);
    yield* intoDraft(page);
    expect(page.screen().shows("draft-kept")).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(0);
  });

  it("Configure keeps its Agent caret under wheel", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    page.repl.fake.configuration({
      model: {
        selected: "model-0",
        choices: Array.from({ length: 40 }, (_, at) => ({
          id: `model-${at}`,
          name: `Model choice ${at}`,
        })),
      },
      effort: { "model-0": { selected: "medium", choices: [{ id: "medium", name: "Medium" }] } },
    });
    const inspecting = page.repl.fake.holdStatus();
    yield* page.press("scribe");
    yield* inspecting.reached;
    yield* page.until(
      "Configure waiting for its choices",
      (one) => one.shows("Agent   scribe") && one.shows("Reading what this agent"),
    );
    expect(page.screen().shows("Model choice 0")).toBe(false);
    inspecting.release();
    yield* page.until(
      "Configure choices mounted",
      (one) => one.shows("Agent   scribe") && one.shows("Model choice 0"),
    );
    yield* key(page, "ArrowLeft");
    yield* key(page, "Tab");
    const cell = page.screen().locate("Agent   scribe");
    yield* wheel(page, "down", cell);
    expect(page.screen().shows("Agent   scribe")).toBe(false);
    yield* wheel(page, "up", cell);
    expect(page.screen().shows("Agent   scribe")).toBe(true);
    for (let tick = 0; tick < 24; tick += 1) {
      yield* wheel(page, "down", cell);
    }
    expect(page.screen().shows("Model choice 39")).toBe(true);
    for (let tick = 0; tick < 24; tick += 1) {
      yield* wheel(page, "up", cell);
    }
    yield* key(page, "Backtab");
    yield* page.type("X");
    yield* page.until("Agent retained caret", (one) => one.shows("Agent   scribXe"));
    yield* key(page, "Tab");
    yield* key(page, "Backtab");
    yield* page.type("Y");
    yield* page.until("Agent caret after leaving the field", (one) =>
      one.shows("Agent   scribXYe"),
    );
    expect(page.repl.fake.prompts).toHaveLength(0);
  });

  it("Sidekick question retains values while scrolling and closing its held form", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    const preview = Array.from({ length: 45 }, (_, at) => `Side question ${at}`).join("\n");
    page.repl.fake.script({
      reply: `<Elicit as="response"><Form.Input name="value" label="value" required />${preview}</Elicit>`,
    });
    yield* intoComposer(page);
    yield* typed(page, "question please");
    yield* page.key("Enter");
    yield* page.until("Sidekick waiting", (one) => one.shows("Answer Sidekick"));
    yield* page.press("Answer Sidekick");
    yield* page.until("Sidekick form", (one) => formOpen(one));
    yield* typed(page, "held-value");
    yield* key(page, "Tab");
    const cell = page.screen().locate("▎ held-value");
    yield* wheel(page, "up", cell);
    expect(page.screen().shows("held-value")).toBe(false);
    yield* wheel(page, "down", cell);
    expect(page.screen().shows("held-value")).toBe(true);
    yield* key(page, "Backtab");
    for (let at = 0; at < 8; at += 1) {
      yield* key(page, "PageUp");
    }
    expect(page.screen().shows("Side question 0")).toBe(true);
    const previewCell = page.screen().locate("Side question 0");
    const seen: string[] = [];
    for (let tick = 0; tick < 24; tick += 1) {
      yield* wheel(page, "down", previewCell);
      seen.push(...page.screen().rows);
    }
    expect(seen.join("\n")).toContain("Side question 22");
    expect(seen.join("\n")).toContain("Side question 44");
    expect(page.screen().shows("held-value")).toBe(true);
    yield* page.key("Escape");
    yield* page.until(
      "closed held question",
      (one) => one.focuses("Answer Sidekick") && !formOpen(one),
    );
    yield* page.press("Answer Sidekick");
    yield* page.until("reopened held value", (one) => one.shows("held-value"));
    expect(formOpen(page.screen())).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(1);
  });

  it("Transcript acknowledges its last turn only once that turn is presented", function* () {
    const olderHeld = withResolvers<void>();
    const releaseOlder = withResolvers<void>();
    const newerHeld = withResolvers<void>();
    const releaseNewer = withResolvers<void>();
    let holdOlder = false;
    let holdNewer = false;
    yield* ReplTerminal.around({
      *write([bytes], next) {
        if (holdOlder) {
          holdOlder = false;
          olderHeld.resolve();
          yield* releaseOlder.operation;
        } else if (holdNewer) {
          holdNewer = false;
          newerHeld.resolve();
          yield* releaseNewer.operation;
        }
        yield* next(bytes);
      },
    });
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    yield* eighteenTurns(page);
    yield* transcriptThrough(page, 16);
    // A resize frame prepared before the key completes only after the key is sent.
    holdOlder = true;
    page.repl.terminal.resized({ columns: 161, rows: 36 });
    yield* olderHeld.operation;
    holdNewer = true;
    const before = page.screen().index;
    let acknowledged = false;
    const last = yield* spawn(function* () {
      yield* nextTurn(page, 17);
      acknowledged = true;
    });
    releaseOlder.resolve();
    yield* newerHeld.operation;
    yield* page.until("a write after the last ArrowDown", (one) => one.index > before);
    yield* sleep(30);
    expect(acknowledged).toBe(false);
    expect(page.screen().focuses("[A] turn-16")).toBe(true);
    releaseNewer.resolve();
    yield* last;
    expect(acknowledged).toBe(true);
    expect(page.screen().focuses("[A] turn-17")).toBe(true);
    expect(page.screen().shows("message-kept")).toBe(true);
    expect(page.screen().shows("Back to current chat")).toBe(false);
    expect(page.repl.fake.prompts).toHaveLength(18);
  });

  it("retained binding reads both ends and reopens at its own position", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    const value = Array.from({ length: 60 }, (_, at) => `Binding row ${at}`);
    yield* intoDraft(page);
    yield* page.type(`<Let as="retained" value={${JSON.stringify(value)}} />`);
    yield* page.until("binding source ready", (one) => one.shows('row 59"]}'));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("binding retained", (one) => one.readyFor(2));
    yield* chooseInlineRound(page, 1);
    yield* page.press("Bindings");
    // The entry's own result is its Output; the pane opens on its Input.
    yield* page.until("binding views", (one) => one.shows("Round 1 input"));
    yield* page.press("Output", SIDEKICK_PANE);
    yield* page.until("binding opener", (one) => one.shows("retained ="));
    yield* page.press("retained =");
    yield* page.until(
      "binding drawer",
      (one) => one.shows("Binding row 0") && drawerOpen(one) && one.shows("Enter does nothing"),
    );
    const cell = page.screen().locate('"Binding row 0"', { after: "Binding · retained" });
    yield* wheel(page, "down", cell);
    expect(page.screen().found('"Binding row 0"', { after: "Binding · retained" }) > 0).toBe(false);
    yield* wheel(page, "up", cell);
    expect(page.screen().found('"Binding row 0"', { after: "Binding · retained" }) > 0).toBe(true);
    yield* key(page, "End");
    expect(page.screen().shows('"Binding row 59"')).toBe(true);
    yield* page.key("Escape");
    yield* page.until("binding closed", (one) => !drawerOpen(one));
    yield* page.press("retained =");
    yield* page.until(
      "binding held end",
      (one) => one.shows('"Binding row 59"') && drawerOpen(one) && one.shows("Enter does nothing"),
    );
    yield* key(page, "Home");
    expect(page.screen().found('"Binding row 0"', { after: "Binding · retained" }) > 0).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(0);
  });

  it("retained multiline string fits complete JSON rows before wheel admission", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    const value =
      "VALUE-BEGIN\n" +
      Array.from({ length: 180 }, (_, at) => `Value line ${at}`).join("\n") +
      "\nVALUE-END";
    yield* intoDraft(page);
    yield* page.type(`<Let as="retained" value={${JSON.stringify(value)}} />`);
    yield* page.until("string source ready", (one) => one.shows("VALUE-END"));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("string retained", (one) => one.readyFor(2));
    yield* chooseInlineRound(page, 1);
    yield* page.press("Bindings");
    // The entry's own result is its Output; the pane opens on its Input.
    yield* page.until("string views", (one) => one.shows("Round 1 input"));
    yield* page.press("Output", SIDEKICK_PANE);
    yield* page.until("string opener", (one) => one.shows("retained ="));
    yield* page.press("retained =");
    yield* page.until(
      "string reading owning its keys",
      (one) => one.shows("Binding · retained") && one.shows("Enter does nothing"),
    );
    const scope = { after: "Binding · retained" };
    expect(page.screen().found('"VALUE-BEGIN\\n', scope)).toBe(1);
    expect(page.screen().found("VALUE-END", scope)).toBe(0);
    const cell = page.screen().locate("VALUE-BEGIN", scope);
    yield* wheel(page, "down", cell);
    expect(page.screen().found("VALUE-BEGIN", scope)).toBe(0);
    yield* wheel(page, "up", cell);
    expect(page.screen().found("VALUE-BEGIN", scope)).toBe(1);
    for (let tick = 0; tick < 30; tick += 1) {
      yield* wheel(page, "down", cell);
    }
    expect(page.screen().found('VALUE-END"', scope)).toBe(1);
    yield* key(page, "End");
    expect(page.screen().found('VALUE-END"', scope)).toBe(1);
    yield* page.key("Escape");
    yield* page.until("string closed", (one) => !drawerOpen(one));
    yield* page.press("retained =");
    yield* page.until(
      "string end held on reopen",
      (one) =>
        one.shows("Binding · retained") &&
        one.found('VALUE-END"', scope) === 1 &&
        one.shows("Enter does nothing"),
    );
    yield* key(page, "Home");
    expect(page.screen().found('"VALUE-BEGIN\\n', scope)).toBe(1);
    expect(page.repl.fake.prompts).toHaveLength(0);
    expect(drawerOpen(page.screen())).toBe(true);
  });

  for (const size of [
    { columns: 160, rows: 36 },
    { columns: 120, rows: 30 },
  ]) {
    it(`Sidekick chat retains composer caret and follows only at the tail at ${size.columns}x${size.rows}`, function* () {
      const page = yield* useReplPage({ size });
      yield* draftText(page, "draft-kept");
      yield* intoComposer(page);
      const rows = (from: number, to: number) =>
        Array.from({ length: to - from }, (_, at) => `Chat row ${from + at}`).join("\n");
      page.repl.fake.script({
        deltas: [`<Output>${rows(0, 40)}`, `\n${rows(40, 60)}`, `\n${rows(60, 80)}</Output>`],
        holdsEachPiece: true,
      });
      yield* typed(page, "read this");
      yield* page.key("Enter");
      yield* page.repl.fake.streamingTurns(1);
      yield* page.until("live row 39", (one) => one.shows("Chat row 39"));
      yield* typed(page, "message-kept");
      yield* key(page, "ArrowLeft");
      const cell = page.screen().locate("Chat row 39");
      const start = firstChatRow(page);
      yield* wheel(page, "up", cell);
      expect(firstChatRow(page)).toBe(start - 3);
      const trailing = { column: cell.column + 20, row: cell.row };
      yield* wheel(page, "up", trailing);
      expect(firstChatRow(page)).toBe(start - 6);
      yield* wheel(page, "down", trailing);
      expect(firstChatRow(page)).toBe(start - 3);
      yield* page.type("!");
      yield* page.until("retained Message caret", (one) => one.shows("message-kep!t"));
      const inspected = firstChatRow(page);
      page.repl.fake.releaseDeltas();
      yield* page.repl.fake.streamingTurns(1);
      yield* sleep(60);
      expect(firstChatRow(page)).toBe(inspected);
      expect(page.screen().shows("Chat row 59")).toBe(false);
      for (let tick = 0; tick < 16; tick += 1) {
        yield* wheel(page, "down", trailing);
      }
      yield* page.until("new tail reached", (one) => one.shows("Chat row 59"));
      page.repl.fake.releaseDeltas();
      yield* page.until("following resumed", (one) => one.shows("Chat row 79"));
      yield* page.until("turn completed", (one) => !sidekickStopShown(one));
      expect(page.screen().shows("draft-kept")).toBe(true);
      expect(page.screen().shows("message-kep!t")).toBe(true);
      expect(page.screen().found("[↑ earlier]", SIDEKICK_PANE) > 0).toBe(false);
      expect(page.screen().found("[↓ later]", SIDEKICK_PANE) > 0).toBe(false);
      expect(page.repl.fake.prompts).toHaveLength(1);
      expect(page.screen().admitting).toBe(true);
      yield* intoDraft(page);
      yield* key(page, "ArrowLeft");
      const tail = page.screen().locate("Chat row 79");
      yield* wheel(page, "up", tail);
      yield* page.type("?");
      yield* page.until("retained Draft caret", (one) => one.shows("draft-kep?t"));
      expect(page.screen().shows("message-kep!t")).toBe(true);
      expect(page.repl.fake.prompts).toHaveLength(1);
    });
  }

  for (const size of [
    { columns: 120, rows: 30 },
    { columns: 72, rows: 20 },
  ]) {
    it(`entry question pages through a long choice field and wheel keeps its focused option at ${size.columns}x${size.rows}`, function* () {
      const page = yield* useReplPage({ size });
      const choices = Array.from({ length: 35 }, (_, at) => `pick-${at}`);
      const preview = Array.from({ length: 40 }, (_, at) => `Preview row ${at}`).join("\n");
      const options = choices
        .map((choice) => `<Form.Item label="${choice}" value="${choice}" />`)
        .join("");
      yield* intoDraft(page);
      yield* page.type(
        `<Elicit as="response"><Form.Select1 name="decision" label="decision" required>${options}</Form.Select1><Form.Input name="final" label="final" help="Final field witness" required />${preview}</Elicit>`,
      );
      yield* page.until("source prepared", (one) => one.shows("</Elicit>"));
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until("entry waiting", (one) => one.shows("Answer"));
      yield* page.press("Answer");
      yield* page.until("question opened", (one) => formOpen(one) && one.focuses("○ pick-0"));
      const title = formHeading(page.screen());
      const form = {
        within: {
          top: title.top,
          bottom: page.screen().locate(FORM_SUBMIT).row + 1,
          left: title.left,
          right: size.columns,
        },
      };
      const formShows = (text: string) => page.screen().found(text, form) > 0;
      expect(formShows("Preview row 0")).toBe(false);
      // Space takes the option and stays on it; Enter would go on to the text.
      yield* page.type(" ");
      yield* page.until("option chosen", (one) => one.shows("◉ pick-0"));
      const option = page.screen().locate("◉ pick-0");
      const choicesShown = () => page.screen().rows.filter((row) => /[◉○] pick-/.test(row));
      const lastChoice = () => Number(/pick-(\d+)/.exec(choicesShown().at(-1) ?? "")?.[1]);
      const last = lastChoice();
      yield* key(page, "Tab");
      yield* wheel(page, "down", option);
      expect(lastChoice()).toBe(last + 3);
      yield* wheel(page, "up", option);
      expect(lastChoice()).toBe(last);
      yield* key(page, "Backtab");
      expect(page.screen().focuses("◉ pick-0")).toBe(true);
      for (let tick = 0; tick < 14; tick += 1) {
        yield* wheel(page, "down", option);
      }
      const visible = choicesShown();
      expect(visible.length).toBeGreaterThan(1);
      yield* wheel(page, "down", option);
      expect(choicesShown()).toEqual(visible);
      expect(page.screen().focuses("◉ pick-0")).toBe(true);
      for (let pageNo = 0; pageNo < 90 && !formShows("Preview row 0"); pageNo += 1) {
        yield* key(page, "PageUp");
      }
      expect(formShows("Preview row 0")).toBe(true);
      expect(formOpen(page.screen())).toBe(true);
      for (let pageNo = 0; pageNo < 90 && !formShows("Final field witness"); pageNo += 1) {
        yield* key(page, "PageDown");
      }
      expect(formShows("Final field witness")).toBe(true);
      for (let pageNo = 0; pageNo < 90 && !page.screen().shows("◉ pick-0"); pageNo += 1) {
        yield* key(page, "PageUp");
      }
      expect(page.screen().shows("◉ pick-0")).toBe(true);
      yield* key(page, "PageUp");
      yield* wheel(page, "down", { column: option.column + 15, row: option.row });
      expect(formOpen(page.screen())).toBe(true);
      yield* page.key("Escape");
      yield* page.until(
        "question closed without answering",
        (one) => one.shows("Answer") && !drawerOpen(one),
      );
      expect(page.repl.fake.prompts).toHaveLength(0);
    });
  }
});
