import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenCell, ScreenReading } from "./support/repl-page.ts";
import { join } from "node:path";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { intoComposer, intoDraft, typed } from "./support/screen-journeys.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";

const QUESTION = "Discard draft?";

/** A two-line draft, with its caret one cell before the end of the second line. */
function* drafted(page: ReplPage): Operation<ScreenReading> {
  yield* intoDraft(page);
  yield* page.type("First line.");
  yield* page.key("Enter");
  yield* page.type("Second line.");
  yield* page.until("the second line", (one) => one.shows("Second line."));
  yield* page.key("ArrowLeft");
  yield* page.type("?");
  yield* page.until("the caret before the stop", (one) => one.shows("Second line?."));
  yield* page.key("Backspace");
  return yield* page.until("the draft", (one) => one.shows("Second line.") && !one.shows("?."));
}

function editing(one: ScreenReading): boolean {
  return one.focuses("New round draft") && !one.shows(QUESTION);
}

function asked(one: ScreenReading): boolean {
  return one.shows(QUESTION) && one.focuses("Cancel");
}

function inkAt(page: ReplPage, at: ScreenCell): number | undefined {
  return page.repl.terminal.screen?.styleAt(at.column, at.row).foreground;
}

for (const size of [
  { columns: 72, rows: 20 },
  { columns: 120, rows: 30 },
]) {
  describe(`The draft's discard question at ${size.columns}x${size.rows}`, () => {
    it("asks in the action row and keeps the draft on Cancel, Escape and a repeated Enter", function* () {
      const page = yield* useReplPage({ size });
      yield* drafted(page);

      // Enter on Discard asks, with the draft still in view and Cancel first.
      yield* page.key("Tab");
      yield* page.until("Discard focused", (one) => one.focuses("Discard"));
      yield* page.key("Enter");
      const shown = yield* page.until("the question", asked);
      const row = shown.rows[shown.locate(QUESTION).row] ?? "";
      expect(row).toMatch(/Discard draft\? +Cancel +Discard\b/);
      expect(shown.shows("First line.")).toBe(true);
      expect(shown.shows("Second line.")).toBe(true);
      expect(shown.shows("Format")).toBe(false);
      expect(shown.shows("Submit")).toBe(false);
      expect(inkAt(page, shown.locate("Discard", { rightOf: "Cancel" }))).toBe(
        REPL_PALETTE.stopTitle,
      );

      // The repeated Enter reaches Cancel, and the caret is where it was.
      yield* page.key("Enter");
      yield* page.until("editing again", editing);
      yield* page.type("!");
      yield* page.until("typed at the caret", (one) => one.shows("Second line!."));

      // Escape answers Cancel as well, from either answer.
      yield* page.key("Tab");
      yield* page.until("Discard focused again", (one) => one.focuses("Discard"));
      yield* page.key("Enter");
      yield* page.until("the question again", asked);
      yield* page.key("ArrowRight");
      yield* page.until(
        "the Discard answer",
        (one) => one.shows(QUESTION) && one.focuses("Discard"),
      );
      yield* page.key("Escape");
      yield* page.until("editing after Escape", editing);
      yield* page.type("?");
      yield* page.until("typed at the same caret", (one) => one.shows("Second line!?."));

      // Discard drops the draft.
      yield* page.key("Tab");
      yield* page.key("Enter");
      yield* page.until("the question a third time", asked);
      yield* page.key("ArrowRight");
      yield* page.until("Discard chosen", (one) => one.focuses("Discard"));
      yield* page.key("Enter");
      const gone = yield* page.until(
        "no draft",
        (one) => one.shows("+ New Round") && !one.shows("New round draft"),
      );
      expect(gone.shows("First line.")).toBe(false);
    });

    it("ignores the second press of a double-click and cancels on a press in the text", function* () {
      const page = yield* useReplPage({ size });
      const before = yield* drafted(page);
      const discard = before.locate("Discard", { onRow: "Submit" });

      // The second press of a double-click on Discard reaches the frame that asks.
      yield* page.click(discard);
      const shown = yield* page.until("the question", asked);
      yield* page.click(discard);
      // It lands on an answer, so only ignoring it keeps the question.
      const cancel = shown.locate("Cancel");
      const answer = shown.locate("Discard", { rightOf: "Cancel" });
      expect(cancel.row).toBe(discard.row);
      expect(discard.column).toBeGreaterThanOrEqual(cancel.column - 1);
      expect(discard.column).toBeLessThanOrEqual(answer.column + "Discard".length);
      // A later key reaches the question that is still standing.
      yield* page.key("ArrowRight");
      yield* page.until(
        "the question still standing",
        (one) => one.shows(QUESTION) && one.focuses("Discard"),
      );
      expect(page.screen().shows("Second line.")).toBe(true);
      yield* page.key("ArrowLeft");
      yield* page.until("Cancel again", asked);

      // A press in the text answers Cancel and puts the caret where it landed.
      yield* page.click(shown.locate("Second"));
      yield* page.until("editing at the press", editing);
      yield* page.type("Y");
      yield* page.until("typed at the press", (one) => one.shows("YSecond line."));
      expect(page.screen().shows("First line.")).toBe(true);
    });

    it("answers Cancel when focus moves back into the text", function* () {
      const page = yield* useReplPage({ size });
      yield* drafted(page);
      yield* page.key("Tab");
      yield* page.key("Enter");
      yield* page.until("the question", asked);

      // Backtab reaches the text, which answers Cancel with the caret kept.
      yield* page.key("Backtab");
      const back = yield* page.until("editing by traversal", editing);
      expect(back.shows("Submit")).toBe(true);
      yield* page.type("!");
      yield* page.until("typed at the caret", (one) => one.shows("Second line!."));
      expect(page.screen().shows(QUESTION)).toBe(false);
    });

    if (size.columns >= 120) {
      it("still asks when a draft left while asking is opened again", function* () {
        const project = yield* useTemporary("xmd-repl-draft-discard-");
        yield* writeTextFile(join(project, "notes.md"), "A note.\n");
        const page = yield* useReplPage({ size, projectCwd: project, plugins: [editorPlugin] });
        yield* drafted(page);
        yield* page.key("Tab");
        yield* page.key("Enter");
        yield* page.until("the question", asked);

        // A document opened in its place closes the editor, and + New Round brings
        // it back still asking.
        page.repl.fake.script({ reply: `<Editor.Open path="notes.md" />` });
        page.repl.fake.script({ reply: "<Output>Opened.</Output>" });
        yield* intoComposer(page);
        yield* typed(page, "Open the note.");
        yield* page.press("Send");
        yield* page.until("the reply", (one) => one.shows("Opened.") && one.shows("notes.md"));
        yield* page.press("Open", { onRow: "notes.md" });
        yield* page.until(
          "the document",
          (one) => one.shows("A note.") && !one.shows("Second line."),
        );
        yield* page.press("+ New Round");
        yield* page.until("the draft returned", (one) => one.shows("Second line.") && asked(one));
        yield* page.key("Escape");
        yield* page.until("editing after the return", editing);
        yield* page.type("!");
        yield* page.until("typed at the caret", (one) => one.shows("Second line!."));
      });

      it("holds off a double-click on a document's question while the draft's question waits", function* () {
        const project = yield* useTemporary("xmd-repl-draft-discard-");
        yield* writeTextFile(join(project, "notes.md"), "A note.\n");
        const page = yield* useReplPage({ size, projectCwd: project, plugins: [editorPlugin] });
        yield* drafted(page);
        yield* page.key("Tab");
        yield* page.key("Enter");
        yield* page.until("the question", asked);
        page.repl.fake.script({ reply: `<Editor.Open path="notes.md" />` });
        page.repl.fake.script({ reply: "<Output>Opened.</Output>" });
        yield* intoComposer(page);
        yield* typed(page, "Open the note.");
        yield* page.press("Send");
        yield* page.until("the reply", (one) => one.shows("Opened.") && one.shows("notes.md"));
        yield* page.press("Open", { onRow: "notes.md" });
        const shown = yield* page.until(
          "the document",
          (one) => one.shows("A note.") && !one.shows("Second line."),
        );
        const text = shown.locate("A note.");
        yield* page.click({ row: text.row, column: text.column + 2 });
        yield* page.after(shown.index);
        yield* page.type("my ");
        const edited = yield* page.until("the edit", (one) => one.shows("A my note."));

        // Close stands where the document's Discard is then drawn.
        const close = edited.locate("Close");
        yield* page.click(close);
        yield* page.until(
          "its question",
          (one) => one.shows("Save changes?") && one.focuses("Cancel"),
        );
        yield* page.click(close);
        yield* page.key("ArrowRight");
        yield* page.until(
          "its question still standing",
          (one) => one.shows("Save changes?") && one.focuses("Save"),
        );
        expect(page.screen().shows("A my note.")).toBe(true);
        expect(yield* readTextFile(join(project, "notes.md"))).toBe("A note.\n");

        yield* page.key("Escape");
        yield* page.until("editing the document", (one) => !one.shows("Save changes?"));

        // The draft's own question still waits for it.
        yield* page.press("+ New Round");
        yield* page.until(
          "the draft still asking",
          (one) => one.shows("Second line.") && asked(one),
        );
      });
    }
  });
}
