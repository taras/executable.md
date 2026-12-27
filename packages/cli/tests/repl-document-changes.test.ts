import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { PASSAGE_REPLACEMENT_INFO } from "../src/repl/editor/passage.ts";
import { sidekickChanged } from "../src/repl/editor/sidekick-change.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import {
  documentPane,
  documentRows,
  EDITOR_SIZES,
  gutter,
  intoSidekick,
  openDocument,
  tellSidekick,
} from "./support/document-editor.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { typed } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-document-changes.test.ts";
const LINES = ["# Release", "", "one", "two", "three", "", "tail"];
const SOURCE = `${LINES.join("\n")}\n`;

function cell(shown: ScreenReading, text: string, offset = 0) {
  const at = shown.locate(text, { within: documentPane(shown) });
  return { row: at.row, column: at.column + offset };
}

/** The line numbers a bar stands beside, or the edge of one where lines were deleted. */
function marked(shown: ScreenReading): readonly string[] {
  return gutter(shown)
    .map((one) => one.trim())
    .filter((one) => /[▎▔▁]/.test(one));
}

function* pressed(page: ReplPage, label: string): Operation<void> {
  yield* page.click(cell(page.screen(), ` ${label}`, 1));
}

function* replaced(page: ReplPage, from: string, to: string, text: string): Operation<void> {
  const shown = page.screen();
  yield* page.drag(cell(shown, from), cell(shown, to, to.length - 1));
  yield* page.until("Ask Sidekick", (one) => one.shows("Ask Sidekick"));
  page.repl.fake.script({
    reply: `<Output>Rewritten.</Output>\n\n\`\`\`\`\`${PASSAGE_REPLACEMENT_INFO}\n${text}\n\`\`\`\`\`\n`,
  });
  yield* page.press("Ask Sidekick");
  yield* page.type("Rewrite");
  yield* page.until("the instruction", (one) => one.shows("Rewrite"));
  yield* page.key("Enter");
}

function patch(diff: string): string {
  const body = diff
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
  return `<Editor path="docs/release.md">\n  \`\`\`diff\n${body}\n  \`\`\`\n</Editor>`;
}

for (const size of EDITOR_SIZES) {
  describe(`Sidekick's changes at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    it("marks a replaced passage until the person's next edit", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const before = page.screen();
      yield* replaced(page, "one", "three", "first\nsecond");
      const shown = yield* page.until("the change", (one) =>
        one.shows("Sidekick changed lines 3–4"),
      );
      expect(marked(shown)).toEqual(["3▎", "4▎"]);
      const status = cell(shown, "Sidekick changed").row;
      expect(status).toBeGreaterThan(cell(shown, "tail").row);
      expect(status).toBeLessThan(cell(shown, " Undo ").row);
      expect(cell(shown, " Close")).toEqual(cell(before, " Close"));
      expect(documentRows(shown).from).toBe(documentRows(before).from);

      // Moving the caret is not an edit.
      const { index } = page.screen();
      yield* page.click(cell(shown, "tail", 4));
      yield* page.after(index);
      expect(marked(page.screen())).toEqual(["3▎", "4▎"]);
      yield* page.type("!");
      const edited = yield* page.until("the person's edit", (one) => one.shows("tail!"));
      expect(marked(edited)).toEqual([]);
      expect(edited.shows("Sidekick changed")).toBe(false);
    });

    it("clears on Undo and on Save, and not when Format changes nothing or fails", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      yield* replaced(page, "two", "two", "<Prompt>");
      yield* page.until("the change", (one) => one.shows("Sidekick changed line 4"));
      yield* pressed(page, "Format");
      const refused = yield* page.until("why not", (one) => one.shows("Format: Incomplete"));
      expect(marked(refused)).toEqual(["4▎"]);
      yield* pressed(page, "Undo");
      const undone = yield* page.until("the passage back", (one) => one.shows("4 two"));
      expect(marked(undone)).toEqual([]);
      expect(undone.shows("Sidekick changed")).toBe(false);

      yield* replaced(page, "two", "two", "second");
      yield* page.until("another change", (one) => one.shows("Sidekick changed line 4"));
      const { index } = page.screen();
      yield* pressed(page, "Format");
      yield* page.after(index);
      expect(marked(page.screen())).toEqual(["4▎"]);
      yield* pressed(page, "Save");
      const saved = yield* page.until("saved text", (one) => !one.shows("Edited"));
      expect(marked(saved)).toEqual([]);
      expect(saved.shows("Sidekick changed")).toBe(false);
    });

    it("says on its own row why a patch was not saved, in fewer words at the smallest size", function* () {
      const { page, file } = yield* openDocument(size, SOURCE);
      const turn = page.repl.fake.prompts.length + 1;
      page.repl.fake.script({ reply: patch("@@ -2,2 +2,2 @@\n \n-one\n+1"), held: true });
      page.repl.fake.script({ reply: "<Output>Not numbered.</Output>" });
      yield* intoSidekick(page);
      yield* typed(page, "Number it");
      yield* page.press("Send");
      yield* page.repl.fake.startedTurns(turn);
      if (size.columns < 120) {
        yield* page.press("Rounds", { onRow: "Sessions" });
      }
      // A clean document follows its file, so the file changes only as the patch arrives.
      yield* writeTextFile(file, `${SOURCE}newer\n`);
      page.repl.fake.releaseTurn();
      const shown = yield* page.until("why not", (one) => one.shows("Not saved: "));
      const at = cell(shown, "Not saved: ");
      const { right } = documentPane(shown);
      expect(shown.rows[at.row].slice(at.column, right).trimEnd()).toBe(
        size.columns < 120
          ? "Not saved: file changed on disk"
          : "Not saved: the file changed on disk",
      );
      const { screen } = page.repl.terminal;
      expect(screen?.styleAt(at.column, at.row).foreground).toBe(REPL_PALETTE.waiting);
      expect(cell(shown, "Copy link").row).toBe(at.row + 1);
      expect(yield* readTextFile(file)).toBe(`${SOURCE}newer\n`);
    });

    it("keeps marking a patch to a clean document after it is saved", function* () {
      const { page, file } = yield* openDocument(size, SOURCE);
      yield* tellSidekick(
        page,
        "Number them",
        [patch("@@ -2,4 +2,5 @@\n \n-one\n+1\n+1a\n two\n three")],
        "Numbered.",
      );
      const shown = yield* page.until("the change", (one) =>
        one.shows("Sidekick changed lines 3–4"),
      );
      expect(shown.shows("Edited")).toBe(false);
      expect(yield* readTextFile(file)).toContain("\n1\n1a\ntwo\n");
      expect(marked(shown)).toEqual(["3▎", "4▎"]);

      // A second patch joins the first, which has moved down a line.
      yield* tellSidekick(
        page,
        "Name it",
        [patch("@@ -1,2 +1,3 @@\n # Release\n+Soon.\n ")],
        "Named.",
      );
      const both = yield* page.until("both changes", (one) =>
        one.shows("Sidekick changed lines 2, 4–5"),
      );
      expect(marked(both)).toEqual(["2▎", "4▎", "5▎"]);
    });

    it("points at the place where Sidekick only deleted lines", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      yield* tellSidekick(
        page,
        "Drop two",
        [patch("@@ -3,3 +3,2 @@\n one\n-two\n three")],
        "Dropped.",
      );
      const shown = yield* page.until("the deletion", (one) =>
        one.shows("Sidekick deleted text before line 4"),
      );
      expect(marked(shown)).toEqual(["4▔"]);
      expect(shown.shows("4▔three")).toBe(true);
    });
  });
}

describe("What Sidekick changed, by line", () => {
  function after(text: string, at: number, removed: string, inserted: string) {
    const next = text.slice(0, at) + inserted + text.slice(at + removed.length);
    return { next, change: sidekickChanged(undefined, [{ at, removed, inserted }], next) };
  }

  // deno-lint-ignore require-yield
  it("tells a deleted line from a line that lost some of its text", function* () {
    expect(after("a\nb\nc", 2, "b\n", "").change?.marks).toEqual([
      { from: 2, to: 2, kind: "deleted-above" },
    ]);
    expect(after("a\nb\nc", 1, "\nb", "").change?.marks).toEqual([
      { from: 1, to: 1, kind: "deleted-below" },
    ]);
    expect(after("a\nbold\nc", 2, "bo", "").change?.marks).toEqual([
      { from: 2, to: 2, kind: "changed" },
    ]);
    expect(after("a\nb\nc", 2, "b", "").change?.summary).toBe("Sidekick changed line 2");
    expect(after("a\nb", 1, "\nb", "").change?.summary).toBe("Sidekick deleted text after line 1");
    expect(after("a", 0, "a", "").change?.summary).toBe("Sidekick deleted all the text");
  });

  // deno-lint-ignore require-yield
  it("drops a change that a later one replaced", function* () {
    const first = after("a\nb\nc\n", 2, "b", "B");
    const text = "a\nC\n";
    const both = sidekickChanged(
      first.change,
      [{ at: 2, removed: "B\nc\n", inserted: "C\n" }],
      text,
    );
    expect(both?.marks).toEqual([{ from: 2, to: 2, kind: "changed" }]);
  });
});
