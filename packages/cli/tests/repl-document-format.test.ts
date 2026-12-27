import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { readTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { PASSAGE_REPLACEMENT_INFO } from "../src/repl/editor/passage.ts";
import {
  documentPane,
  documentRows,
  EDITOR_SIZES,
  gutter,
  openDocument,
} from "./support/document-editor.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";

const OWNER = "packages/cli/tests/repl-document-format.test.ts";
const UNFORMATTED = [
  "# Release",
  "",
  '<Agent name="reviewer">',
  "<Prompt>",
  "List the risks.",
  "Then stop.",
  "</Prompt>",
  "</Agent>",
  "",
  "Tail.",
];
const FORMATTED = [
  "# Release",
  "",
  '<Agent name="reviewer">',
  "  <Prompt>",
  "    List the risks.",
  "    Then stop.",
  "  </Prompt>",
  "</Agent>",
  "",
  "Tail.",
];
/** The nested opening tag beside its line number, before and after Format. */
const PLAIN = "4 <Prompt>";
const INDENTED = "4   <Prompt>";
const BUTTONS = [" Undo ", " Redo ", " Format ", " Save ", " Close"];

/** The document's text as it is drawn, without its line numbers. */
function text(shown: ScreenReading, lines: number): readonly string[] {
  const { from } = documentRows(shown);
  const { left, right } = documentPane(shown);
  const digits = String(lines).length;
  return shown.rows.slice(from, from + lines).map((row) =>
    row
      .slice(left, right)
      .trimEnd()
      .slice(digits + 3),
  );
}

function cell(shown: ScreenReading, sought: string, offset = 0) {
  const at = shown.locate(sought, { within: documentPane(shown) });
  return { row: at.row, column: at.column + offset };
}

function* clicked(page: ReplPage, at: { row: number; column: number }): Operation<void> {
  const { index } = page.screen();
  yield* page.click(at);
  yield* page.after(index);
}

/** Press one of the document's buttons, and answer with the frame that shows what it did. */
function* pressed(page: ReplPage, label: string, shows: string): Operation<ScreenReading> {
  yield* page.click(cell(page.screen(), ` ${label}`, 1));
  return yield* page.until(`${label} to show ${shows}`, (one) => one.shows(shows));
}

function replacing(replacement: string): string {
  return `<Output>Rewritten.</Output>\n\n\`\`\`\`\`${PASSAGE_REPLACEMENT_INFO}\n${replacement}\n\`\`\`\`\`\n`;
}

/** Select from one text to the end of another, and ask Sidekick about it. */
function* asked(page: ReplPage, from: string, to: string, reply: string): Operation<string> {
  const shown = page.screen();
  yield* page.drag(cell(shown, from), cell(shown, to, to.length - 1));
  yield* page.until("Ask Sidekick", (one) => one.shows("Ask Sidekick"));
  const turn = page.repl.fake.prompts.length + 1;
  page.repl.fake.script({ reply, held: true });
  yield* page.press("Ask Sidekick");
  yield* page.type("Tighten");
  yield* page.until("the instruction", (one) => one.shows("Tighten"));
  yield* page.key("Enter");
  yield* page.repl.fake.startedTurns(turn);
  return page.repl.fake.prompts[turn - 1];
}

for (const size of EDITOR_SIZES) {
  describe(`Document Format at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    it("indents the document as one unsaved edit that a single Undo takes back", function* () {
      const source = UNFORMATTED.join("\n");
      const { page, file } = yield* openDocument(size, source);
      yield* clicked(page, cell(page.screen(), "risks", 1));
      const before = page.screen();
      expect(text(before, 10)).toEqual(UNFORMATTED);
      const at = BUTTONS.map((label) => cell(before, label));
      const order = at.map(({ row, column }) => row * size.columns + column);
      expect(order).toEqual([...order].sort((one, other) => one - other));

      const after = yield* pressed(page, "Format", INDENTED);
      expect(text(after, 10)).toEqual(FORMATTED);
      expect(gutter(after)).toEqual(gutter(before));
      expect(after.shows("docs/release.md  Edited")).toBe(true);
      expect(yield* readTextFile(file)).toBe(source);

      const undone = yield* pressed(page, "Undo", PLAIN);
      expect(text(undone, 10)).toEqual(UNFORMATTED);
      expect(undone.shows("Edited")).toBe(false);
      // The text still has the keyboard, and its caret is where it was.
      yield* page.type("X");
      yield* page.until("typing at the caret", (one) => one.shows("List the rXisks."));
      yield* pressed(page, "Undo", "List the risks.");
      yield* pressed(page, "Format", INDENTED);
      yield* page.type("X");
      yield* page.until("typing after Format", (one) => one.shows("    List the rXisks."));
    });

    it("keeps both ends of a selection on the text they were on", function* () {
      const { page } = yield* openDocument(size, UNFORMATTED.join("\n"));
      const shown = page.screen();
      yield* page.drag(cell(shown, "the risks."), cell(shown, "Then", 3));
      yield* page.until("Ask Sidekick", (one) => one.shows("Ask Sidekick"));
      yield* pressed(page, "Format", INDENTED);

      const turn = page.repl.fake.prompts.length + 1;
      page.repl.fake.script({ reply: "<Output>Nothing.</Output>", held: true });
      yield* page.press("Ask Sidekick");
      yield* page.type("Tighten");
      yield* page.until("the instruction", (one) => one.shows("Tighten"));
      yield* page.key("Enter");
      yield* page.repl.fake.startedTurns(turn);
      expect(page.repl.fake.prompts[turn - 1]).toContain("\nthe risks.\n    Then\n");
    });

    it("keeps the first visible line, and focus on a button that was pressed by keyboard", function* () {
      const padded = [...UNFORMATTED, ...Array.from({ length: 60 }, (_, at) => `row ${at + 11}`)];
      const { page } = yield* openDocument(size, padded.join("\n"));
      yield* clicked(page, cell(page.screen(), "risks"));
      const { row, column } = cell(page.screen(), "Tail.");
      yield* page.wheel("down", { row, column }, 4);
      const scrolled = yield* page.until("scrolled text", (one) => gutter(one)[0].trim() !== "1");
      const standing = gutter(scrolled);

      for (let step = 0; step < 12 && !page.screen().focuses("Format"); step += 1) {
        const { index } = page.screen();
        yield* page.key(step === 0 ? "Tab" : "ArrowRight");
        yield* page.after(index);
      }
      expect(page.screen().focuses("Format")).toBe(true);
      const focusedFirst = gutter(page.screen());
      yield* page.key("Enter");
      const after = yield* page.until("the formatted document", (one) => one.shows("Edited"));
      expect(gutter(after)).toEqual(focusedFirst);
      expect(focusedFirst).toEqual(standing);
      expect(after.focuses("Format")).toBe(true);
    });

    it("changes nothing when the document is formatted already or cannot be", function* () {
      const { page, file } = yield* openDocument(size, FORMATTED.join("\n"));
      yield* clicked(page, cell(page.screen(), "Tail.", 5));
      const same = page.screen();
      yield* page.click(cell(same, " Format ", 1));
      yield* page.type("<Prompt>");
      const broken = yield* page.until("an open element", (one) => one.shows("Tail.<Prompt>"));
      // Only the typing was there to take back.
      yield* page.click(cell(page.screen(), " Undo", 1));
      const back = yield* page.until("the typing gone", (one) => !one.shows("Edited"));
      expect(text(back, 10)).toEqual(FORMATTED);
      yield* pressed(page, "Redo", "Tail.<Prompt>");

      const refused = yield* pressed(page, "Format", "at 10:6");
      expect(refused.shows("Tail.<Prompt>")).toBe(true);
      const why = "Format: Incomplete XMD element";
      const row = cell(refused, why).row;
      expect(row).toBeLessThan(cell(refused, " Undo ").row);
      expect(row).toBeGreaterThan(cell(refused, "Tail.").row);
      for (const label of BUTTONS) {
        expect(cell(refused, label)).toEqual(cell(broken, label));
      }
      yield* page.click(cell(page.screen(), " Undo", 1));
      const cleared = yield* page.until("the typing gone", (one) => !one.shows("Edited"));
      expect(cleared.shows(why)).toBe(false);
      expect(text(cleared, 10)).toEqual(FORMATTED);
      expect(yield* readTextFile(file)).toBe(FORMATTED.join("\n"));
    });

    it("carries a passage Sidekick is working on when only other lines change", function* () {
      const { page } = yield* openDocument(size, UNFORMATTED.join("\n"));
      yield* asked(page, "Tail.", "Tail.", replacing("New tail."));
      yield* pressed(page, "Format", INDENTED);
      page.repl.fake.releaseTurn();
      const applied = yield* page.until("the replacement", (one) => one.shows("New tail."));
      expect(text(applied, 10)).toEqual([...FORMATTED.slice(0, -1), "New tail."]);
      expect(text(yield* pressed(page, "Undo", "10 Tail."), 10)).toEqual(FORMATTED);
      expect(text(yield* pressed(page, "Undo", PLAIN), 10)).toEqual(UNFORMATTED);
    });

    it("asks which version to keep when it changes the passage Sidekick is working on", function* () {
      const { page } = yield* openDocument(size, UNFORMATTED.join("\n"));
      const prompt = yield* asked(page, "the risks.", "Then stop.", replacing("Name the risks."));
      expect(prompt).toContain("\nthe risks.\nThen stop.\n");
      yield* pressed(page, "Format", INDENTED);
      page.repl.fake.releaseTurn();
      const conflict = yield* page.until("the choice", (one) => one.shows("Keep mine"));
      expect(conflict.shows("    Then stop.")).toBe(true);
      yield* page.press("Keep mine");
      yield* page.until("the choice made", (one) => !one.shows("Keep mine"));
      yield* page.click(cell(page.screen(), "# Release"));
      const kept = yield* page.until("no selection", (one) => !one.shows("Ask Sidekick"));
      expect(text(kept, 10)).toEqual(FORMATTED);
    });
  });
}

describe("Document Format on an empty document", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("is unavailable until there is text", function* () {
    const { page } = yield* openDocument(EDITOR_SIZES[0], "");
    const empty = page.screen();
    yield* clicked(page, { row: documentRows(empty).from, column: documentPane(empty).left + 6 });
    yield* page.click(cell(empty, " Format ", 1));
    yield* page.type("<Agent>");
    yield* page.until("typed text", (one) => one.shows("<Agent>"));
    yield* pressed(page, "Format", "Format: Incomplete XMD element <Agent> at 1:1");
  });
});
