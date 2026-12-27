import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import type { Operation } from "effection";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import {
  documentPane,
  documentRows,
  EDITOR_SIZES,
  gutter,
  openDocument,
} from "./support/document-editor.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";

const OWNER = "packages/cli/tests/repl-document-instruction.test.ts";
const SOURCE = Array.from({ length: 40 }, (_, at) => `row ${String(at + 1).padStart(2, "0")}`).join(
  "\n",
);
const HINT = "What should change?";
const LONG =
  "Say this in one short sentence that a new reader can follow without the changelog open";

function cell(shown: ScreenReading, text: string, offset = 0) {
  const at = shown.locate(text, { within: documentPane(shown) });
  return { row: at.row, column: at.column + offset };
}

function* opened(page: ReplPage, from: string, to: string): Operation<ScreenReading> {
  const shown = page.screen();
  yield* page.drag(cell(shown, from), cell(shown, to, to.length - 1));
  yield* page.until("Change", (one) => one.shows("Change"));
  yield* page.press("Change");
  return yield* page.until("the instruction box", (one) => one.shows(HINT));
}

/** What the document's pane shows on one screen row. */
function row(shown: ScreenReading, at: number): string {
  const { left, right } = documentPane(shown);
  return shown.rows[at].slice(left, right).trimEnd();
}

for (const size of EDITOR_SIZES) {
  describe(`Passage instruction at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    it("stands in a box as wide as the text, above Cancel and Change at its right edge", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const before = page.screen();
      const shown = yield* opened(page, "row 02", "row 03");
      const under = cell(before, "row 03").row;
      const top = row(shown, under + 1);
      const middle = row(shown, under + 2);
      const bottom = row(shown, under + 3);
      const actions = row(shown, under + 4);

      expect(top.trim()).toMatch(/^┌─+┐$/);
      expect(bottom.trim()).toMatch(/^└─+┘$/);
      expect(top.length).toBe(bottom.length);
      expect(middle.length).toBe(top.length);
      expect(top.indexOf("┌")).toBe(row(shown, under).indexOf("row 03"));
      expect(middle).toMatch(/│ {2}What should change\? +│$/);
      expect(actions).toMatch(/ {2}Cancel {3}Change$/);
      // The last button's own padding ends where the box does.
      expect(actions.length + 1).toBe(top.length);
      // The lines under the passage moved down once, by the rows of the box and its buttons.
      expect(cell(shown, "row 04").row).toBe(under + 5);
      for (const label of [" Undo ", " Format ", " Close"]) {
        expect(cell(shown, label)).toEqual(cell(before, label));
      }

      yield* page.type("Zq ");
      yield* page.until("the first letter", (one) => one.shows("│ Zq"));
      // The box's edge shows focus, so its text has no fill of its own.
      const { screen } = page.repl.terminal;
      const letter = cell(page.screen(), "│ Zq", 2);
      const surface = screen?.styleAt(letter.column, letter.row).background;
      expect(surface).toBe(REPL_PALETTE.draftSurface);
      expect(screen?.styleAt(letter.column + 3, letter.row).background).toBe(REPL_PALETTE.focus);
      expect(screen?.styleAt(letter.column + 6, letter.row).background).toBe(surface);

      yield* page.type(LONG);
      const typed = yield* page.until("the end of a long instruction", (one) =>
        one.shows("changelog open"),
      );
      expect(row(typed, under + 1)).toBe(top);
      expect(row(typed, under + 2).length).toBe(top.length);
      expect(row(typed, under + 2)).toMatch(/changelog open +│$/);
      expect(gutter(typed)).toEqual(gutter(shown));
    });

    it("reaches Cancel and Change from the keyboard and submits what was typed", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      yield* opened(page, "row 02", "row 03");
      yield* page.type("Tighten");
      yield* page.until("the instruction", (one) => one.shows("Tighten"));
      yield* page.key("Tab");
      yield* page.until("focus on Cancel", (one) => one.focuses("Cancel"));
      const turn = page.repl.fake.prompts.length + 1;
      page.repl.fake.script({ reply: "<Output>Nothing.</Output>", held: true });
      yield* page.key("ArrowRight");
      yield* page.until("focus on Change", (one) => one.focuses("Change"));
      yield* page.key("Enter");
      yield* page.repl.fake.startedTurns(turn);
      expect(page.repl.fake.prompts[turn - 1]).toContain("Tighten");
      expect(page.repl.fake.prompts[turn - 1]).toContain("row 02\nrow 03\n");
    });

    it("closes from Cancel and from Escape, and leaves the selection and every line", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const standing = gutter(page.screen());
      yield* opened(page, "row 02", "row 03");
      yield* page.press("Cancel");
      const cancelled = yield* page.until(
        "the selection button after Cancel",
        (one) => one.shows("Change") && !one.shows(HINT),
      );
      expect(gutter(cancelled)).toEqual(standing);
      yield* page.press("Change");
      yield* page.until("the instruction box", (one) => one.shows(HINT));
      yield* page.key("Escape");
      const escaped = yield* page.until(
        "the selection button after Escape",
        (one) => one.shows("Change") && !one.shows(HINT),
      );
      expect(gutter(escaped)).toEqual(standing);
    });

    it("shows the whole box and the end of a passage that ends on the last visible row", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const before = page.screen();
      const { to } = documentRows(before);
      const last = row(before, to).trim().slice(-6);
      const first = row(before, to - 1)
        .trim()
        .slice(-6);
      const shown = yield* opened(page, first, last);
      const at = cell(shown, last).row;
      expect(row(shown, at + 1).trim()).toMatch(/^┌─+┐$/);
      expect(row(shown, at + 4)).toMatch(/ {2}Cancel {3}Change$/);
      expect(at + 4).toBeLessThanOrEqual(to);
      for (const label of [" Undo ", " Close"]) {
        expect(cell(shown, label)).toEqual(cell(before, label));
      }
    });
  });
}
