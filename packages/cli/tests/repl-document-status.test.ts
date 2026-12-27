import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import type { Operation } from "effection";
import { PASSAGE_REPLACEMENT_INFO } from "../src/repl/editor/passage.ts";
import { fitPassageWords } from "../src/repl/passage-words.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { useReplRenderer } from "../src/repl/renderer.ts";
import { useCountingRenderer } from "./fixtures/repl/presentation.ts";
import {
  documentPane,
  EDITOR_SIZES,
  gutter,
  intoSidekick,
  openDocument,
} from "./support/document-editor.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { PLACEHOLDER, typed } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-document-status.test.ts";
const LINES = ["# Release", "", "one", "two", "three", "", "tail"];
const SOURCE = `${LINES.join("\n")}\n`;

function cell(shown: ScreenReading, text: string, offset = 0) {
  const at = shown.locate(text, { within: documentPane(shown) });
  return { row: at.row, column: at.column + offset };
}

function row(shown: ScreenReading, at: number): string {
  const { left, right } = documentPane(shown);
  return shown.rows[at].slice(left, right).trimEnd();
}

function barred(shown: ScreenReading): readonly string[] {
  return gutter(shown)
    .map((one) => one.trim())
    .filter((one) => one.includes("▎"));
}

function replacing(text: string): string {
  return `<Output>Rewritten.</Output>\n\n\`\`\`\`\`${PASSAGE_REPLACEMENT_INFO}\n${text}\n\`\`\`\`\`\n`;
}

/** Select two lines and ask about them. */
function* asked(page: ReplPage, instruction: string): Operation<void> {
  const shown = page.screen();
  yield* page.drag(cell(shown, "one"), cell(shown, "two", 2));
  yield* page.until("Ask Sidekick", (one) => one.shows("Ask Sidekick"));
  yield* page.press("Ask Sidekick");
  yield* page.type(instruction);
  yield* page.until("the instruction", (one) => one.shows(instruction));
  yield* page.key("Enter");
}

/** Show the document again where the pane shows one tab at a time. */
function* intoRounds(page: ReplPage): Operation<void> {
  if (page.screen().size.columns < 120) {
    yield* page.press("Rounds", { onRow: "Sessions" });
  }
  yield* page.until("the document", (one) => one.shows(" Undo "));
}

/** Press a button under the passage, wherever its row is. */
function* pressed(page: ReplPage, label: string): Operation<void> {
  yield* page.click(cell(page.screen(), ` ${label}`, 1));
}

function* sent(page: ReplPage, text: string, button: string): Operation<void> {
  yield* typed(page, text);
  yield* page.press(button);
  yield* page.until("an empty message box", (one) => one.shows(PLACEHOLDER));
}

for (const size of EDITOR_SIZES) {
  describe(`Passage request status at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    it("counts the seconds on one row beside Stop, and nothing under it moves", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const turn = page.repl.fake.prompts.length + 1;
      page.repl.fake.script({ reply: replacing("never"), manual: true });
      yield* asked(page, "Tighten");
      yield* page.repl.fake.startedTurns(turn);
      const first = yield* page.until("the time", (one) => /Asking.* · \ds/.test(one.rows.join()));
      const at = cell(first, "two").row + 1;
      expect(row(first, at)).toMatch(/ {4}[⠋⠙⠹⠸] Asking (Sidekick )?· \ds .*Stop$/);
      expect(barred(first)).toEqual(["3▎", "4▎"]);
      const later = yield* page.until("two seconds", (one) =>
        /Asking.* · [2-9]s/.test(one.rows.join()),
      );
      expect(gutter(later)).toEqual(gutter(first));
      expect(cell(later, " Stop").row).toBe(at);
      expect(cell(later, "three").row).toBe(at + 1);

      yield* pressed(page, "Stop");
      const stopped = yield* page.until("Stopped", (one) => one.shows("■ Stopped."));
      expect(stopped.shows("Your text is")).toBe(true);
      expect(stopped.shows("Ask again")).toBe(true);
      expect(barred(stopped)).toEqual(["3▎", "4▎"]);
      expect(stopped.shows("Edited")).toBe(false);
    });

    it("asks again with the same instruction about the text as it is now", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      page.repl.fake.script({ reply: "<Output>No replacement here.</Output>" });
      yield* asked(page, "Tighten this");
      // Sidekick's own notice of the failure stands over the pane until it is closed.
      yield* page.until("Sidekick's notice", (one) => one.shows("Sidekick reply failed"));
      yield* page.key("Escape");
      const failed = yield* page.until(
        "the failure",
        (one) => one.shows("× Sidekick couldn't reply.") && !one.shows("press Esc"),
      );
      // The reason stays, whole, under what it means for the text.
      const said = failed.rows.map((_, at) => row(failed, at)).join(" ");
      expect(said.replace(/\s+/g, " ")).toContain(
        "Sidekick reply did not include a passive xmd-passage-replacement block outside <Output>.",
      );
      expect(failed.shows("Dismiss")).toBe(true);

      // Edit the passage before asking again.
      yield* page.click(cell(failed, "two"));
      yield* page.type("twenty-");
      yield* page.until("the edited passage", (one) => one.shows("twenty-two"));
      const before = page.repl.fake.prompts.length;
      yield* pressed(page, "Ask again");
      const reopened = yield* page.until("the instruction again", (one) =>
        one.shows("│ Tighten this"),
      );
      expect(barred(reopened)).toEqual([]);
      const end = cell(reopened, "│ Tighten this", "│ Tighten this".length);
      yield* page.until(
        "the caret after the instruction",
        () =>
          page.repl.terminal.screen?.styleAt(end.column, end.row).background === REPL_PALETTE.focus,
      );
      expect(page.repl.fake.prompts).toHaveLength(before);
      page.repl.fake.script({ reply: replacing("first\nsecond") });
      yield* page.type(" more");
      yield* page.until("the changed instruction", (one) => one.shows("Tighten this more"));
      yield* page.key("Enter");
      yield* page.until("the replacement", (one) => one.shows("Sidekick changed lines 3–4"));
      expect(page.repl.fake.prompts[before]).toContain("one\ntwenty-two\n");
      expect(page.repl.fake.prompts[before]).toContain("Instruction: Tighten this more");
      expect(page.screen().shows("4▎second")).toBe(true);
    });

    it("dismisses a stopped request, and cannot ask again about text that is gone", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const turn = page.repl.fake.prompts.length + 1;
      page.repl.fake.script({ reply: replacing("never"), manual: true });
      yield* asked(page, "Tighten");
      yield* page.repl.fake.startedTurns(turn);
      yield* page.until("Stop", (one) => /Asking.*Stop/.test(row(one, cell(one, "two").row + 1)));
      yield* pressed(page, "Stop");
      yield* page.until("Stopped", (one) => one.shows("■ Stopped."));
      // The passage is still selected, so one key deletes it.
      yield* page.key("Backspace");
      yield* page.until(
        "the text gone",
        (one) => one.found("two", { within: documentPane(one) }) === 0,
      );
      yield* pressed(page, "Ask again");
      yield* page.type("x");
      const kept = yield* page.until("typing in the text", (one) => one.shows("3▎x"));
      expect(kept.shows("■ Stopped.")).toBe(true);
      yield* pressed(page, "Dismiss");
      const dismissed = yield* page.until("dismissed", (one) => !one.shows("Stopped."));
      expect(barred(dismissed)).toEqual([]);
    });

    it("counts the messages ahead of it, and says when the queue is held", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const turn = page.repl.fake.prompts.length + 1;
      page.repl.fake.script({ reply: "<Output>First.</Output>", held: true });
      page.repl.fake.script({ reply: "<Output>Second.</Output>", held: true });
      yield* intoSidekick(page);
      yield* sent(page, "One", "Send");
      yield* page.repl.fake.startedTurns(turn);
      yield* sent(page, "Two", "Enqueue");
      yield* intoRounds(page);
      yield* asked(page, "Tighten");
      const two = yield* page.until("two ahead", (one) =>
        /◌ Waiting · 2 (messages )?ahead/.test(one.rows.join()),
      );
      const at = cell(two, "two").row + 1;
      expect(row(two, at)).toMatch(/ {4}◌ Waiting · 2 (messages )?ahead .*Cancel$/);
      expect(barred(two)).toEqual(["3▎", "4▎"]);

      page.repl.fake.releaseTurn();
      yield* page.repl.fake.startedTurns(turn + 1);
      const one = yield* page.until("one ahead", (shown) =>
        /◌ Waiting · 1 (message )?ahead/.test(shown.rows.join()),
      );
      expect(cell(one, "three").row).toBe(cell(two, "three").row);

      if (size.columns < 120) {
        yield* page.press("Sidekick", { onRow: "Sessions" });
        yield* page.until("Sidekick's buttons", (shown) => shown.shows("Stop Sidekick"));
      }
      yield* page.press("Stop Sidekick");
      yield* page.until("the held queue", (shown) => shown.shows("Resume queue"));
      yield* intoRounds(page);
      const held = yield* page.until("held", (shown) => shown.shows("◌ Held · Sidekick stopped"));
      expect(held.shows(" Cancel")).toBe(true);
      yield* pressed(page, "Cancel");
      const cancelled = yield* page.until("the button", (shown) => shown.shows("Ask Sidekick"));
      expect(barred(cancelled)).toEqual([]);
    });

    it("says that the person changed the lines first, above Sidekick's version", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const turn = page.repl.fake.prompts.length + 1;
      page.repl.fake.script({ reply: replacing("theirs"), held: true });
      yield* asked(page, "Tighten");
      yield* page.repl.fake.startedTurns(turn);
      yield* page.click(cell(page.screen(), "two"));
      yield* page.type("my ");
      yield* page.until("the edit", (one) => one.shows("my two"));
      page.repl.fake.releaseTurn();
      const conflict = yield* page.until("the choice", (one) => one.shows("Keep mine"));
      const from = cell(conflict, "my two").row + 1;
      const version = cell(conflict, "│ theirs").row;
      const said = conflict.rows
        .slice(from, version)
        .map((_, at) => row(conflict, from + at).trim())
        .join(" ");
      expect(said).toBe("You changed these lines while Sidekick was working. Its version:");
      expect(barred(conflict)).toEqual(["3▎", "4▎"]);
      expect(row(conflict, version + 1)).toMatch(/Keep mine {3}Use Sidekick's$/);
    });
  });
}

describe("Passage request status in a narrow pane", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("says less rather than taking another row as the time grows", function* () {
    const size = { columns: 120, rows: 30 };
    const renderer = yield* useReplRenderer(size);
    function* said(seconds: number): Operation<string> {
      const fitted = yield* fitPassageWords(
        renderer,
        size,
        {
          kind: "running",
          range: { from: 0, to: 1 },
          span: { from: 1, to: 1 },
          state: "working",
          status: "Asking Sidekick",
          short: "Asking",
          started: 0,
          controls: [],
        },
        32,
        6,
        seconds,
      );
      if (!fitted.ok) {
        throw fitted.error;
      }
      expect(fitted.value?.beside).toBe(true);
      expect(fitted.value?.said).toHaveLength(1);
      return fitted.value?.said[0] ?? "";
    }
    expect(yield* said(4)).toBe("Asking Sidekick · 4s");
    expect(yield* said(59)).toBe("Asking Sidekick · 59s");
    expect(yield* said(65)).toBe("Asking · 1m 05s");
  });

  it("shows the start of a long reason without measuring the rest of it", function* () {
    const size = { columns: 120, rows: 30 };
    const renderer = yield* useCountingRenderer(size);
    function* detail(reason: string) {
      renderer.reset();
      const fitted = yield* fitPassageWords(
        renderer,
        size,
        {
          kind: "running",
          range: { from: 0, to: 1 },
          span: { from: 1, to: 1 },
          state: "failed",
          status: "Sidekick couldn't reply. Your text is unchanged.",
          short: "Sidekick couldn't reply.",
          reason,
          controls: [],
        },
        32,
        22,
        0,
      );
      if (!fitted.ok) {
        throw fitted.error;
      }
      return { rows: fitted.value?.detail ?? [], texts: renderer.texts() };
    }
    expect((yield* detail("No reply came.\nTry again.")).rows).toEqual([
      "No reply came. Try again.",
    ]);
    for (const part of ["a few words ", "x", "日本語", "e\u0301 "]) {
      const some = yield* detail(part.repeat(400));
      const many = yield* detail(part.repeat(20_000));
      expect(many).toEqual(some);
      expect(some.rows).toHaveLength(4);
      expect(some.rows.slice(0, 3).join("")).toBe(
        part.repeat(400).slice(0, some.rows.slice(0, 3).join("").length),
      );
      expect(some.rows[3]).toMatch(/^.+…$/);
    }
  });
});
