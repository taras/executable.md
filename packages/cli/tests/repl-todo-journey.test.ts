import { SIDEKICK_TABS } from "./support/screen-journeys.ts";
import { all, scoped, sleep } from "effection";
import type { Operation } from "effection";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { API } from "@executablemd/runtime";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { useReplPage } from "./support/repl-page.ts";
import {
  SIDEKICK_PANE,
  composerAt,
  composerFocused,
  intoComposer,
  sidekickIdle,
  asked,
  LOOP,
  TRAY_CONTROLS,
} from "./support/screen-journeys.ts";
import { settledReading } from "./support/mounted-history.ts";
import { generateTypingHistory } from "./support/typing-history.ts";
import { awaitedFact, useMountedHost } from "./support/mounted-repl.ts";
import { pairedLocation } from "../src/repl/sidekick/history.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { TODO_WAKE } from "../src/repl/todo/wake.ts";

const TODO_TABS = { top: 2, bottom: 3, left: 0, right: Infinity };

const OWNER = "packages/cli/tests/repl-todo-journey.test.ts";

/** The row of the task checkbox drawn with focus, or -1 while no task holds it. */
function focusedTaskRow(one: ScreenReading, glyphs: readonly string[]): number {
  const held = one.focused.find(({ text }) =>
    glyphs.some((glyph) => text.trimStart().startsWith(glyph)),
  );
  return held?.row ?? -1;
}

/** The controls drawn with focus, for noticing that focus moved. */
const focusOf = (one: ScreenReading): string => JSON.stringify(one.focused);

/** Whether focus is on this control of the row holding this text. */
function focusedOnRow(one: ScreenReading, row: string, control: string): boolean {
  return one.focused.some(
    (held) => one.rows[held.row].includes(row) && held.text.trim() === control,
  );
}

/**
 * Whether the inert last task is the focused one, by its own row and rows.
 *
 * Scoped to that task rather than to any focused control: the focused label has
 * to be the row that begins this task, and the row carrying its text has to
 * belong to the same task. At a narrow width the label wraps, so the text
 * arrives on a continuation row — which is why the focused row and the text row
 * may differ while still being one task. No checkbox may appear between them,
 * because a checkbox is where the next task begins: another task's focus
 * therefore cannot stand in for this one.
 *
 * `glyph` is the checkbox this task is expected to be drawn with, because an
 * outside edit may complete it without changing which task it is.
 */
function inertFocused(one: ScreenReading, glyph: "☐" | "☑" = "☐"): boolean {
  const marker = focusedTaskRow(one, [glyph]);
  const text = one.rows.findIndex((row) => row.includes("<Sidekick.Tod"));
  if (marker < 0 || text < marker) {
    return false;
  }
  return !one.rows.slice(marker + 1, text + 1).some((row) => /[☐☑]/.test(row));
}

/** Whether this task's own continuation rows still carry its escaped text. */
function inertTextBelowFocus(one: ScreenReading): boolean {
  const marker = focusedTaskRow(one, ["☐", "☑"]);
  if (marker < 0) {
    return false;
  }
  const own = one.rows.slice(marker).join("\n");
  const next = one.rows.slice(marker + 1).findIndex((row) => /[☐☑]/.test(row));
  const mine = next < 0 ? own : one.rows.slice(marker, marker + 1 + next).join("\n");
  return mine.includes("<Sidekick.Tod") && mine.includes("{inert}") && mine.includes("\\u{1b}");
}

/**
 * The cell this task's own checkbox is drawn in, and the glyph it holds.
 *
 * Found from the row carrying this task's text rather than from focus, so it is
 * the same answer whether this task holds focus or not: a task's own row is the
 * last one at or above its text that begins a task. Nothing but spaces is drawn
 * before the checkbox, so its offset in the row is the column it was drawn in.
 */
function inertCheckbox(
  one: ScreenReading,
): { readonly column: number; readonly row: number; readonly glyph: string } | undefined {
  const text = one.rows.findIndex((row) => row.includes("<Sidekick.Tod"));
  if (text < 0) {
    return undefined;
  }
  for (let row = text; row >= 0; row -= 1) {
    const found = /[☐☑]/.exec(one.rows[row]);
    if (found !== null) {
      return { column: found.index, row, glyph: found[0] };
    }
  }
  return undefined;
}

/**
 * What one reading says about this task's focus.
 *
 * Focus is drawn from the frame's own answer: `commitReplFrame` draws with
 * `tree.focused()` after the reconcile, so a row whose node holds focus is drawn
 * highlighted and bold, and a completed row that does not is drawn dim.
 *
 * `"settled"` is this task drawn with focus. `"moved"` is its completed row drawn
 * as a row that does not hold focus — which is an answer rather than an
 * unfinished stage. Anything else is a pass still in flight and is not accepted
 * either way.
 *
 * The decoration is read from the emulator rather than from the reading, which
 * is sound because a page hands a predicate only its latest reading and the
 * emulator holds exactly the cells that write left.
 */
function inertFocusAnswer(
  page: ReplPage,
  one: ScreenReading,
  glyph: "☐" | "☑",
): "settled" | "moved" | "in-flight" {
  const screen = page.repl.terminal.screen;
  if (screen === undefined) {
    throw new Error("The terminal emulator is absent.");
  }
  const checkbox = inertCheckbox(one);
  if (one.index !== page.screen().index || checkbox === undefined || checkbox.glyph !== glyph) {
    return "in-flight";
  }
  const attrs = screen.styleAt(checkbox.column, checkbox.row).attrs;
  const held = focusedTaskRow(one, [glyph]) === checkbox.row;
  if (held && attrs.includes(1)) {
    return "settled";
  }
  // Dim is the decoration a completed row that does not hold focus is drawn
  // with, so this half is only an answer once the task is completed. Before
  // that, an unfocused row is drawn with nothing to tell it apart.
  return !held && glyph === "☑" && attrs.includes(2) ? "moved" : "in-flight";
}

/** Whether this task's own local controls are drawn on its row. */
function inertActions(one: ScreenReading): boolean {
  const checkbox = inertCheckbox(one);
  if (checkbox === undefined) {
    return false;
  }
  const row = one.rows[checkbox.row];
  return row.includes("↑") && row.includes("↓") && row.includes("x");
}

/**
 * Replace todo.md the way an outside change actually replaces it.
 *
 * Through a sibling and a rename, which is what this product's own Files
 * boundary does and what an editor does. A writer that truncated the file in
 * place and refilled it would leave it momentarily empty or cut off mid-line,
 * and a reader polling it would then see a checklist this file was never
 * supposed to hold — a task that is gone is gone, so the row goes with it and
 * focus goes to its survivor. That is a different stimulus from the one the
 * checklist promises to survive, and asserting against it would be asserting
 * that a task outlives its own removal.
 */
function* replaceOutside(file: string, text: string): Operation<void> {
  const staging = `${file}.outside`;
  yield* writeTextFile(staging, text);
  yield* API.Fs.operations.rename(staging, file);
}

function capture(page: ReplPage, name: string, timings: readonly number[] = []) {
  const screen = page.repl.terminal.screen;
  const size = page.screen().size;
  if (screen === undefined) {
    throw new Error("The terminal emulator is absent.");
  }
  const cells = screen.cells();
  const styles = cells.map((row, y) => row.map((_cell, x) => screen.styleAt(x, y)));
  console.log(
    JSON.stringify({
      capture: name,
      size,
      rows: page.screen().rows,
      cells,
      styles,
      timingsMs: timings,
      timingBoundary: "input to completed terminal write; not physical paint",
    }),
  );
}

for (const size of [
  { columns: 160, rows: 36 },
  { columns: 120, rows: 30 },
  { columns: 72, rows: 20 },
]) {
  describe(`Shared TODO terminal at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach(OWNER));
    it("creates a shared task and keeps it when switching tabs", function* () {
      const page = yield* useReplPage({ size });
      if (size.columns < 120) {
        yield* page.press("Sidekick", { onRow: "Sessions" });
      } else {
        yield* intoComposer(page);
      }
      yield* page.until("TODO tab", (one) => one.shows("Todo"));
      yield* page.press("Todo", { within: TODO_TABS });
      capture(page, "empty");
      page.repl.fake.script({ reply: "<Output>Reviewed task.</Output>" });
      yield* page.until("Add task is visible", (one) => one.found("+", SIDEKICK_PANE) === 1);
      yield* page.press("+", SIDEKICK_PANE);
      yield* page.until("task editor", (one) => one.shows("Task:"));
      const start = performance.now();
      yield* page.type("**one** `code` [label](https://example.com)");
      yield* page.key("Enter");
      yield* page.until("committed task", (one) => one.shows("☐ one") && one.shows("Todo 1"));
      yield* page.repl.fake.startedTurns(1);
      capture(page, "short", [performance.now() - start]);
      expect(page.repl.fake.prompts).toHaveLength(1);
      expect(page.repl.fake.prompts[0]).toContain(TODO_WAKE);
      const reading = yield* settledReading(page.repl);
      const message = reading.chat.find((one) => one.kind === "message");
      expect(message?.kind === "message" && message.origin).toEqual({ kind: "todo" });
      const document = pairedLocation(page.repl.root, reading.execution).directory + "/todo.md";
      expect(yield* readTextFile(document)).toBe(
        "- [ ] **one** `code` [label](https://example.com)\n",
      );
      yield* page.press("Sidekick", SIDEKICK_TABS);
      yield* page.until(
        "Sidekick tab restores the answer",
        (one) => !one.shows("☐ one") && one.shows("Reviewed task."),
      );
      capture(page, "sidekick-selected");
      expect(page.screen().shows("Remove task")).toBe(false);
      yield* page.press("Todo", { within: TODO_TABS });
      yield* page.until("Add task is visible", (one) => one.found("+", SIDEKICK_PANE) === 1);
      yield* page.press("+", SIDEKICK_PANE);
      yield* page.until("checklist editor", (one) => one.shows("Task:"));

      yield* page.key("Escape");
      yield* page.until("creation cancelled", (one) => !one.shows("Task:"));
      expect(yield* readTextFile(document)).toBe(
        "- [ ] **one** `code` [label](https://example.com)\n",
      );
      expect(page.repl.fake.prompts).toHaveLength(1);
      page.repl.terminal.end();
      yield* awaitedFact("joined command cleanup", function* () {
        return page.repl.outcome() !== undefined;
      });
      expect(page.repl.outcome()?.ok).toBe(true);
    });

    it("bounds wrapped rows and preserves keyboard access, tab selection and external refresh", function* () {
      const page = yield* useReplPage({ size });
      if (size.columns < 120) {
        yield* page.press("Sidekick", { onRow: "Sessions" });
      } else {
        yield* intoComposer(page);
      }
      yield* page.until("TODO tab", (one) => one.shows("Todo"));
      yield* page.press("Todo", { within: TODO_TABS });
      const read = yield* settledReading(page.repl);
      const file = pairedLocation(page.repl.root, read.execution).directory + "/todo.md";
      const source =
        Array.from(
          { length: 12 },
          (_, index) =>
            `- [${index === 0 ? "x" : " "}] task-${index} ${"wrapped label ".repeat(6)}`,
        ).join("\n") + "\n- [ ] <Sidekick.Todo> {inert} \u001b[31m\n";
      yield* replaceOutside(file, source);
      yield* page.until("external task rows", (one) => one.shows("task-1 "));
      expect(page.screen().shows("task-0")).toBe(false);
      expect(page.repl.fake.prompts).toHaveLength(0);
      capture(page, "overflow-wrapped");
      yield* page.press("task-1 ");
      yield* page.until("editing preserves source", (one) => one.shows("Task:"));
      yield* page.key("Escape");
      yield* page.until("editor cancelled", (one) => !one.shows("Task:"));
      yield* page.press("Sidekick", SIDEKICK_TABS);
      yield* page.until("Sidekick hides the checklist", (one) => !one.shows("task-1 "));
      yield* replaceOutside(file, source.replace("task-1 ", "background-1 "));
      const before = page.screen().index;
      yield* page.until("collapsed refresh", (one) => one.index > before);
      expect(page.screen().shows("background-1")).toBe(false);
      capture(page, "collapsed-background-change");
      yield* page.press("Todo", { within: TODO_TABS });
      yield* page.until("expanded current tasks", (one) => one.shows("background-1"));
      yield* page.until("expanded header owns focus", (one) => one.focuses("Todo"));
      const timings: number[] = [];
      let navigationInputs = 0;
      for (let taskIndex = 1; taskIndex < 13; taskIndex++) {
        const expected = taskIndex === 1 ? "☐ background-1" : `☐ task-${taskIndex}`;
        const matches =
          taskIndex === 12 ? inertFocused : (one: ScreenReading) => one.focuses(expected);
        for (
          let attempt = 0;
          attempt < (taskIndex === 1 ? 10 : 1) && !matches(page.screen());
          attempt++
        ) {
          const previousFocus = focusOf(page.screen());
          const start = performance.now();
          navigationInputs++;
          yield* page.key("ArrowDown");
          yield* page.until(
            "keyboard focus write",
            (one) => matches(one) || (taskIndex === 1 && focusOf(one) !== previousFocus),
          );
          timings.push(performance.now() - start);
        }
        yield* page.until(`focus on task ${taskIndex}`, (one) => matches(one));
      }
      const taskText = page
        .screen()
        .rows.slice(
          page.screen().locate("Todo", { within: TODO_TABS }).row + 1,
          composerAt(page.screen()).row,
        )
        .map((row) => row.slice(composerAt(page.screen()).column).trim())
        .join("");
      expect(taskText).toContain("{inert}");
      expect(taskText).toContain("\\u{1b}");
      const focusedLast = page.screen().locate("<Sidekick.Tod");
      yield* page.wheel("up", focusedLast);
      yield* page.until("wheel retains focused task", (one) => inertFocused(one));
      const resizeTimings: number[] = [];
      for (const resized of [
        { columns: 160, rows: 36 },
        { columns: 120, rows: 30 },
        { columns: 72, rows: 20 },
        size,
      ]) {
        if (
          resized.columns === page.screen().size.columns &&
          resized.rows === page.screen().size.rows
        ) {
          continue;
        }
        const started = performance.now();
        // A drag rather than one step, because a window being dragged outruns
        // the frame being prepared for it: every read answers with the size
        // that was there and leaves a different one behind. Draining those
        // reads says the drag is over and nothing more — the frame that saw the
        // last of them may still be on its way, and a presentation already
        // carrying the new geometry can be the first half of a pass whose focus
        // has yet to settle. So the drain only says no further size is owed.
        // What is accepted is a committed frame at this geometry whose own
        // answer and whose view agree that this task holds focus, with its
        // local controls drawn and its continuation rows carrying its text.
        page.repl.terminal.churnSize(12, resized);
        page.repl.terminal.resized(resized);
        yield* awaitedFact(`the drag to ${resized.columns}x${resized.rows} draining`, function* () {
          return page.repl.terminal.churning() === 0;
        });
        yield* page.until(
          `the settled pass at ${resized.columns}x${resized.rows} still focuses this task`,
          (one) =>
            one.size.columns === resized.columns &&
            one.size.rows === resized.rows &&
            inertFocusAnswer(page, one, "☐") === "settled" &&
            inertFocused(one) &&
            inertTextBelowFocus(one) &&
            inertActions(one),
        );
        resizeTimings.push(performance.now() - started);
      }
      // Completed items stay hidden until their heading is opened, and this task
      // has to stay on the screen once it joins them.
      yield* page.key("ArrowDown");
      yield* page.until("the completed heading focused", (one) => one.focuses("▸ Completed 1"));
      yield* page.key("Enter");
      yield* page.until("the completed items opened", (one) => one.focuses("▾ Completed 1"));
      capture(page, "completed-opened");
      yield* page.key("ArrowUp");
      yield* page.until(
        "the last open task focused again, with its actions",
        (one) =>
          inertFocusAnswer(page, one, "☐") === "settled" && inertFocused(one) && inertActions(one),
      );
      // The baseline this refresh is measured against, asserted rather than
      // assumed: the last completed pass settled with this task holding focus,
      // its local controls are drawn and its escaped text is on screen.
      expect(inertFocusAnswer(page, page.screen(), "☐")).toBe("settled");
      expect(inertFocused(page.screen())).toBe(true);
      expect(inertTextBelowFocus(page.screen())).toBe(true);
      expect(inertActions(page.screen())).toBe(true);
      // Not yet completed, so the observation below is a state this screen does
      // not already satisfy: waiting for it cannot pass on the baseline.
      expect(inertFocused(page.screen(), "☑")).toBe(false);
      expect(inertFocusAnswer(page, page.screen(), "☑")).toBe("in-flight");
      // The outside edit completes this same task as well as renaming two
      // offscreen ones. Its text and occurrence are unchanged, so its semantic
      // key is unchanged and it must stay the focused task — while the checkbox
      // it is drawn with changes, which is what makes adoption observable at
      // every profile, even when the renamed tasks are outside the window.
      const changed = source
        .replace("task-0", "background-0")
        .replace("task-1 ", "background-1 ")
        .replace("- [ ] <Sidekick.Todo>", "- [x] <Sidekick.Todo>");
      yield* replaceOutside(file, changed);
      // The first pass that settles after the change has to be one that still
      // focuses this task. A pass settling the other way is an answer too, and
      // it is this observation's failure rather than its deadline: the reading
      // that carries it is reported where it happened, because what a drop
      // needs is the transition it happened on.
      yield* page.until(
        "the first settled pass after the adopted change still focuses this task",
        (one) => {
          if (inertFocusAnswer(page, one, "☑") === "moved") {
            throw new Error(
              `a settled pass adopted the change and moved focus off this task. ${page.describe()}`,
            );
          }
          return (
            inertFocusAnswer(page, one, "☑") === "settled" &&
            inertFocused(one, "☑") &&
            inertTextBelowFocus(one) &&
            inertActions(one)
          );
        },
      );
      console.log(
        JSON.stringify({
          profile: "wrapped-navigation",
          size,
          tasks: 13,
          navigationInputs,
          navigationTimingsMs: timings,
          resizeTimingsMs: resizeTimings,
          backgroundMutation: true,
          timingBoundary: "input to completed terminal write; not physical paint",
        }),
      );
      const visibleRows = (one: ScreenReading) =>
        one.rows
          .slice(
            one.locate("Todo", { within: TODO_TABS }).row + 1,
            one.locate(LOOP, TRAY_CONTROLS).row,
          )
          .map((row) =>
            row
              .replace(/▎ (?=[☐☑])/, "  ")
              .replace(/ {2,}[↑↓x >]+(?=\s*$)/, "")
              .trimEnd(),
          );
      const beforeSwitch = visibleRows(page.screen());
      yield* page.press("Sidekick", SIDEKICK_TABS);
      yield* page.until("queue hides checklist", (one) => !one.shows("<Sidekick.Tod"));
      yield* page.press("Todo", { within: TODO_TABS });
      yield* page.until(
        "checklist reading restored",
        (one) => one.shows("<Sidekick.Tod") && one.focuses("Todo"),
      );
      expect(visibleRows(page.screen())).toEqual(beforeSwitch);
      yield* page.key("Tab");
      yield* page.until("Message fixed entry", (one) => composerFocused(one));
      yield* page.key("Backtab");
      yield* page.until("TODO reverse fixed entry", (one) => one.focuses("Todo"));
      capture(page, "keyboard-navigation", timings);
      expect(yield* readTextFile(file)).toBe(changed);
      expect(page.repl.fake.prompts).toHaveLength(0);
      page.repl.terminal.end();
      yield* awaitedFact("overflow command cleanup joined", function* () {
        return page.repl.outcome() !== undefined;
      });
      expect(page.repl.terminal.listeners).toBe(0);
      expect(page.repl.terminal.readers).toBe(0);
    });
  });
}

describe("TODO human semantic actions", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("adds, renames, completes, reopens, reorders and removes through mounted controls", function* () {
    const page = yield* useReplPage();
    let inputCount = 0;
    yield* intoComposer(page);
    yield* page.press("Todo", { within: TODO_TABS });
    page.repl.fake.script({ reply: "<Output>review complete</Output>", held: true });
    inputCount++;
    yield* page.until("Add task is visible", (one) => one.found("+", SIDEKICK_PANE) === 1);
    yield* page.press("+", SIDEKICK_PANE);
    yield* page.until("new task editor", (one) => one.shows("Task:"));
    inputCount++;
    yield* page.type("**rich** `code` [label](https://example.com)");
    inputCount++;
    yield* page.key("Enter");
    yield* sleep(30);
    yield* page.repl.fake.startedTurns(1);
    yield* page.until("rich task", (one) => one.shows("☐ rich code label"));
    const read = yield* settledReading(page.repl);
    const file = pairedLocation(page.repl.root, read.execution).directory + "/todo.md";
    const timings: number[] = [];
    const inputs = ["duplicate", "duplicate"];
    for (const text of inputs) {
      const start = performance.now();
      inputCount++;
      yield* page.until("Add task is visible", (one) => one.found("+", SIDEKICK_PANE) === 1);
      yield* page.press("+", SIDEKICK_PANE);
      yield* page.until("append editor", (one) => one.shows("Task:"));
      inputCount++;
      yield* page.type(text);
      inputCount++;
      yield* page.key("Enter");
      yield* sleep(30);
      yield* page.until("append committed", (one) => !one.shows("Task:"));
      timings.push(performance.now() - start);
    }
    expect(yield* readTextFile(file)).toBe(
      "- [ ] **rich** `code` [label](https://example.com)\n- [ ] duplicate\n- [ ] duplicate\n",
    );
    inputCount++;
    yield* page.press("rich code label");
    yield* page.until("rename editor", (one) => one.shows("Task:"));
    inputCount++;
    yield* page.key("Home");
    yield* sleep(30);
    inputCount++;
    yield* page.key("ArrowUp");
    yield* sleep(30);
    inputCount++;
    yield* page.key("Home");
    yield* sleep(30);
    inputCount++;
    yield* page.type("renamed ");
    yield* page.resize({ columns: 120, rows: 30 });
    yield* page.until("Configure is visible after resize", (one) =>
      one.rows.some((row) => row.includes("∞") && row.includes("scribe")),
    );
    inputCount++;
    yield* page.press("scribe", { onRow: "∞" });
    yield* page.until("Configure covers task editor", (one) => one.shows("Refresh"));
    inputCount++;
    yield* page.press("Close", { onRow: "Refresh" });
    yield* page.until("task editor returns", (one) => one.shows("Task:") && !one.shows("Refresh"));
    inputCount += 2;
    yield* page.key("Ctrl+G");
    yield* page.until("TODO shortcut", (one) => one.shows(" 6 "));
    yield* page.type("6");
    yield* page.until("TODO after modal", (one) => one.focuses("Todo"));
    for (let at = 0; at < 10 && !page.screen().focuses("Task:"); at++) {
      const before = page.screen().index;
      inputCount++;
      yield* page.key("ArrowDown");
      yield* sleep(30);
      yield* page.until("editor navigation write", (one) => one.index > before);
      yield* sleep(30);
    }
    yield* page.until("task editor focus returns", (one) => one.focuses("Task:"));
    inputCount++;
    yield* page.type("X");
    inputCount++;
    yield* page.key("Backspace");
    yield* sleep(30);
    yield* page.resize({ columns: 160, rows: 36 });
    inputCount++;
    yield* page.key("Enter");
    yield* sleep(30);
    yield* page.until("renamed task", (one) => one.shows("☐ renamed rich code label"));
    inputCount++;
    yield* page.press("Sidekick", SIDEKICK_TABS);
    yield* page.until(
      "Sidekick hides task before navigation",
      (one) => !one.shows("☐ renamed rich code label"),
    );
    inputCount++;
    yield* page.press("Todo", { within: TODO_TABS });
    yield* page.until("expanded for keyboard", (one) => one.shows("☐ renamed rich code label"));
    for (
      let attempt = 0;
      attempt < 10 && !page.screen().focuses("☐ renamed rich code label");
      attempt++
    ) {
      const before = page.screen().index;
      inputCount++;
      yield* page.key("ArrowDown");
      yield* sleep(30);
      yield* page.until("task focus write", (one) => one.index > before);
    }
    yield* page.until("task focused", (one) => one.focuses("☐ renamed rich code label"));
    const extent = page.screen().locate("renamed rich code label");
    inputCount++;
    yield* page.type(" ");
    yield* page.until(
      "the completed task counted, and the next open one focused",
      (one) =>
        one.shows("▸ Completed 1") &&
        !one.shows("renamed rich code label") &&
        one.focuses("☐ duplicate"),
    );
    inputCount++;
    yield* page.press("▸ Completed 1");
    yield* page.until(
      "the completed task shown",
      (one) => one.focuses("▾ Completed 1") && one.shows("☑ renamed rich code label"),
    );
    inputCount++;
    yield* page.key("ArrowDown");
    yield* page.until("completed task", (one) => one.focuses("☑ renamed rich code label"));
    inputCount++;
    yield* page.type(" ");
    yield* page.until("reopened task", (one) => one.focuses("☐ renamed rich code label"));
    expect(page.screen().locate("renamed rich code label")).toEqual(extent);
    expect(page.screen().shows("Completed")).toBe(false);
    inputCount++;
    yield* page.press("↓", { onRow: "renamed rich code label" });
    yield* page.until(
      "move committed",
      (one) =>
        one.focuses("☐ renamed rich code label") &&
        one.rows.findIndex((row) => row.includes("☐ duplicate")) <
          one.rows.findIndex((row) => row.includes("☐ renamed rich code label")),
    );
    yield* awaitedFact("physical move", function* () {
      return (yield* readTextFile(file)).startsWith("- [ ] duplicate\n");
    });
    inputCount++;
    yield* page.press("x", { onRow: "renamed rich code label" });
    yield* page.until(
      "removed selected moved task",
      (one) => !one.shows("renamed rich code label"),
    );
    expect(yield* readTextFile(file)).toBe("- [ ] duplicate\n- [ ] duplicate\n");
    expect(page.repl.fake.prompts).toHaveLength(1);
    inputCount++;
    yield* page.press("Sidekick", SIDEKICK_TABS);
    yield* page.until("Sidekick hides list after remove", (one) => !one.shows("☐ duplicate"));
    inputCount++;
    yield* page.press("Todo", { within: TODO_TABS });
    yield* page.until("expand after remove", (one) => one.shows("☐ duplicate"));
    for (let at = 0; at < 10 && !page.screen().shows("Task:"); at++) {
      const before = page.screen().index;
      inputCount++;
      yield* page.key("ArrowDown");
      yield* sleep(30);
      yield* page.until("Down-from-last write", (one) => one.index > before);
      yield* sleep(30);
    }
    yield* page.until("Down-from-last creates editor", (one) => one.shows("Task:"));
    inputCount++;
    yield* page.key("Escape");
    yield* sleep(30);
    yield* page.until("creation cancelled", (one) => !one.shows("Task:"));
    expect(yield* readTextFile(file)).toBe("- [ ] duplicate\n- [ ] duplicate\n");
    capture(page, "human-editing", timings);
    console.log(
      JSON.stringify({
        profile: "human-editing",
        size: page.screen().size,
        startingTasks: 0,
        finalTasks: 2,
        duplicateLabels: true,
        inputCount,
        appendGestureTimingsMs: timings,
        timingBoundary: "append gesture through completed terminal write; not physical paint",
      }),
    );
    page.repl.fake.releaseTurn();
    yield* page.press("Sidekick", SIDEKICK_TABS);
    yield* page.until("held review complete", (one) => one.shows("review complete"));
    expect(page.repl.fake.prompts).toHaveLength(1);
    page.repl.terminal.end();
    yield* awaitedFact("editing cleanup joined", function* () {
      return page.repl.outcome() !== undefined;
    });
  });
});

describe("TODO background task focus", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("keeps the surviving target and its local actions after an external prepend", function* () {
    const page = yield* useReplPage();
    yield* intoComposer(page);
    yield* page.press("Todo", { within: TODO_TABS });
    const read = yield* settledReading(page.repl);
    const file = pairedLocation(page.repl.root, read.execution).directory + "/todo.md";
    const source = "- [ ] first\n- [ ] target\n- [ ] last\n";
    yield* replaceOutside(file, source);
    yield* page.until("initial tasks", (one) => one.shows("☐ target"));
    yield* page.until("TODO header focus", (one) => one.focuses("Todo"));
    for (let attempt = 0; attempt < 10 && !page.screen().focuses("☐ target"); attempt++) {
      const before = focusOf(page.screen());
      yield* page.key("ArrowDown");
      yield* page.until("task focus advances", (one) => focusOf(one) !== before);
    }
    yield* page.until("target focused", (one) => one.focuses("☐ target"));
    for (const icon of ["↑", "↓", "x"]) {
      yield* page.key("ArrowRight");
      yield* page.until("target local action focused", (one) =>
        focusedOnRow(one, "☐ target", icon),
      );
    }
    console.log(JSON.stringify({ correctionCapture: "before-prepend", rows: page.screen().rows }));
    yield* replaceOutside(file, "- [ ] inserted-before\n" + source);
    yield* page.until("real outside refresh", (one) => one.shows("☐ inserted-before"));
    expect(focusedOnRow(page.screen(), "☐ target", "x")).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(0);
    console.log(JSON.stringify({ correctionCapture: "after-prepend", rows: page.screen().rows }));
    for (const size of [
      { columns: 120, rows: 30 },
      { columns: 72, rows: 20 },
      { columns: 160, rows: 36 },
    ]) {
      yield* page.resize(size);
      yield* page.until("task action survives resize", (one) => focusedOnRow(one, "☐ target", "x"));
    }
    page.repl.fake.script({ reply: "<Output>reviewed removal</Output>" });
    yield* page.key("Enter");
    yield* awaitedFact("local action removes target", function* () {
      return (yield* readTextFile(file)) === "- [ ] inserted-before\n- [ ] first\n- [ ] last\n";
    });
    yield* page.press("Sidekick", { within: TODO_TABS });
    yield* page.until("human removal wake joined", (one) => one.shows("reviewed removal"));
    page.repl.terminal.end();
    yield* awaitedFact("background focus command joined", function* () {
      return page.repl.outcome() !== undefined;
    });
    expect(page.repl.outcome()?.ok).toBe(true);
  });
});

describe("TODO fills the mounted Sidekick reading slot", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("shows all sixteen wrapped tasks on tall and reaches both endpoints after shrinking", function* () {
    const host = yield* useMountedHost();
    const profile = yield* host.profile.finalize();
    expect(profile.repl?.flatMap((one) => one.tabs?.map((tab) => tab.id) ?? [])).toContain("todo");
    const page = yield* useReplPage({ host, size: { columns: 112, rows: 64 } });
    const read = yield* settledReading(page.repl);
    const file = pairedLocation(page.repl.root, read.execution).directory + "/todo.md";
    const tasks =
      Array.from(
        { length: 16 },
        (_, index) => `- [ ] TASK-${index} ${"wrapped label ".repeat(10)} END-${index}`,
      ).join("\n") + "\n";
    yield* replaceOutside(file, tasks);
    yield* page.until("sixteen TODOs", (one) => one.shows("Todo 16"));
    yield* page.press("Todo", { within: TODO_TABS });
    const tall = yield* page.until("the head of the tall checklist", (one) => one.shows("TASK-0"));
    expect(tall.shows("END-15")).toBe(true);

    for (const size of [
      { columns: 112, rows: 20 },
      { columns: 160, rows: 20 },
    ]) {
      yield* page.resize(size);
      const first = yield* page.until(
        "resized checklist head",
        (one) =>
          one.size.columns === size.columns && one.size.rows === size.rows && one.shows("TASK-0"),
      );
      const composer = composerAt(first);
      const task = first.locate("TASK-0");
      expect(first.shows("END-15")).toBe(false);
      const rows = first.rows
        .slice(task.row, composer.row)
        .filter((row) => row.slice(task.column).includes("wrapped label"));
      expect(rows.length).toBeGreaterThan(2);
      yield* page.wheel("down", task);
      const stepped = yield* page.until(
        "one notch moves off the first task",
        (one) => !one.shows("TASK-0"),
      );
      expect(stepped.rows[task.row].slice(task.column)).toBe(
        first.rows[task.row + 3].slice(task.column),
      );
      yield* page.wheel("down", task, 40);
      const last = yield* page.until("the final wrapped row", (one) => one.shows("END-15"));
      expect(composerAt(last)).toEqual(composer);
      expect(last.locate("END-15").row).toBeLessThan(composer.row);
      expect(last.rows[last.locate("END-15").row]).not.toContain("TASK-15");
      yield* page.wheel("up", task, 40);
      yield* page.until("the first task returns", (one) => one.shows("TASK-0"));
    }
  });
});

describe("TODO viewport after a long mounted session", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("scrolls wrapped tasks after history has churned the renderer's element ids", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 64 } });
    const read = yield* generateTypingHistory(page, 20, 32, true);
    const file = pairedLocation(page.repl.root, read.execution).directory + "/todo.md";
    const tasks =
      Array.from(
        { length: 40 },
        (_, index) => `- [ ] TASK-${index} ${"wrapped label ".repeat(4)} END-${index}`,
      ).join("\n") + "\n";
    yield* replaceOutside(file, tasks);
    yield* page.until("the updated TODO tab", (reading) => reading.shows("Todo 40"));
    yield* page.press("Todo", { within: TODO_TABS });
    const before = yield* page.until("wrapped TODO tasks", (reading) => reading.shows("TASK-0"));
    expect(before.shows("END-39")).toBe(false);

    yield* page.wheel("down", before.locate("TASK-1 wrapped"));
    yield* page.until(
      "wheel scrolls the wrapped viewport",
      (reading) => !reading.shows("TASK-0 wrapped") && reading.shows("TASK-2 wrapped"),
    );
  });
});

describe("TODO default launch refresh", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("reopens the acknowledged TODO origin without the Todo Plugin", function* () {
    const dataRoot = yield* useTemporary("xmd-repl-todo-origin-");
    const { execution, messages } = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host });
      const initial = yield* settledReading(page.repl);
      const file = pairedLocation(page.repl.root, initial.execution).directory + "/todo.md";
      yield* page.press("Todo", { within: TODO_TABS });
      yield* writeTextFile(file, "- [ ] externally refreshed\n");
      yield* page.until("outside task without a wake", (one) =>
        one.shows("☐ externally refreshed"),
      );
      expect(page.repl.fake.prompts).toEqual([]);
      expect(
        (yield* settledReading(page.repl)).chat.filter((one) => one.kind === "message"),
      ).toEqual([]);

      page.repl.fake.script({ reply: "<Output>Human edit acknowledged.</Output>" });
      for (let at = 0; at < 4 && !page.screen().focuses("☐ externally refreshed"); at++) {
        const before = page.screen().index;
        yield* page.key("ArrowDown");
        yield* page.until("task navigation", (one) => one.index > before);
      }
      yield* page.until("task focused", (one) => one.focuses("☐ externally refreshed"));
      yield* page.type(" ");
      yield* page.until(
        "task checked",
        (one) => one.focuses("▸ Completed 1") && !one.shows("externally refreshed"),
      );
      yield* page.press("Sidekick", SIDEKICK_TABS);
      yield* page.until("Todo wake answered", (one) => one.shows("Human edit acknowledged."));
      expect(page.repl.fake.prompts[0]).toContain(TODO_WAKE);
      page.repl.fake.script({ reply: "<Output>Ordinary message acknowledged.</Output>" });
      yield* asked(page, "ordinary message", "Ordinary message acknowledged.");
      const { execution, chat } = yield* settledReading(page.repl);
      const messages = chat.filter((one) => one.kind === "message");
      expect(messages.map((one) => one.origin)).toEqual([{ kind: "todo" }, { kind: "ui" }]);
      expect(messages[0].id).not.toBe(messages[1].id);
      expect(page.repl.fake.prompts).toHaveLength(2);
      page.repl.terminal.end();
      yield* awaitedFact("joined shutdown before reopen", function* () {
        return page.repl.outcome() !== undefined;
      });
      expect(page.repl.outcome()?.ok).toBe(true);
      return { execution, messages };
    });

    const cold = yield* useMountedHost({
      dataRoot,
      withoutTodo: true,
    });
    const reopened = yield* useReplPage({
      host: cold,
      location: `xmd://repl/${execution}/entries?view=sidekick`,
    });
    yield* reopened.until("retained Todo origin", (one) => one.shows("[T] TODO change"));
    expect(reopened.screen().found("Todo", { within: TODO_TABS })).toBe(0);
    yield* reopened.key("Ctrl+G");
    const hints = yield* reopened.until("focus hints without a Todo tab", (one) =>
      one.shows("move focus"),
    );
    expect(hints.shows(" 6 ")).toBe(true);
    expect(
      (yield* settledReading(reopened.repl)).chat.filter((one) => one.kind === "message"),
    ).toEqual(messages);
    expect(reopened.repl.fake.prompts).toEqual([]);
  });

  it("observes outside writes, same-length edits, replacement and recovery across viewports", function* () {
    const sizes = [
      { columns: 160, rows: 36 },
      { columns: 120, rows: 30 },
      { columns: 72, rows: 20 },
    ];
    yield* all(sizes.map((size) => observeExternalTodo(size)));
  });
});

function* observeExternalTodo(size: { columns: number; rows: number }): Operation<void> {
  const page = yield* useReplPage({ size });
  const read = yield* settledReading(page.repl);
  const file = pairedLocation(page.repl.root, read.execution).directory + "/todo.md";
  if (size.columns < 120) {
    yield* page.press("Sidekick", { onRow: "Sessions" });
  }
  yield* page.press("Todo", { within: TODO_TABS });

  yield* writeTextFile(file, "- [ ] first\n");
  yield* page.until("first outside task", (one) => one.shows("☐ first"));
  yield* writeTextFile(file, "- [ ] other\n");
  yield* page.until("same-length edit", (one) => one.shows("☐ other") && !one.shows("☐ first"));
  yield* replaceOutside(file, "- [ ] third\n");
  yield* page.until("atomic replacement", (one) => one.shows("☐ third") && !one.shows("☐ other"));

  yield* API.Fs.operations.remove(file);
  yield* page.until("deleted task", (one) => one.shows("Todo") && !one.shows("☐ third"));
  yield* writeTextFile(file, "- [ ] fourth\n");
  yield* page.until("recreated task", (one) => one.shows("☐ fourth"));

  yield* writeTextFile(file, "invalid task syntax\n");
  yield* page.until("invalid source", (one) => one.shows("todo.md:1:") && !one.shows("☐ fourth"));
  yield* API.Fs.operations.remove(file);
  yield* API.Fs.operations.ensureDir(file);
  yield* page.until(
    "unreadable source",
    (one) => one.shows("Files operation failed") && !one.shows("todo.md:1:"),
  );
  yield* API.Fs.operations.remove(file, { recursive: true });
  yield* page.until(
    "missing source",
    (one) => one.shows("Todo") && !one.shows("Files operation failed"),
  );
  yield* writeTextFile(file, "- [ ] final\n");
  yield* page.until("recreated source", (one) => one.shows("☐ final"));
  expect(page.repl.fake.prompts).toHaveLength(0);
}
