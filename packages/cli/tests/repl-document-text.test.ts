import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import {
  DOCUMENT_PATH,
  documentPane,
  EDITOR_SIZES,
  openDocument,
} from "./support/document-editor.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";

const OWNER = "packages/cli/tests/repl-document-text.test.ts";
const FENCED = [
  "Run `npm pack` first.",
  "````bash exec",
  "npm test",
  "```inner",
  "<File>",
  "````",
  "Then publish.",
].join("\n");

/** The colour one character of a text is drawn in: its first, unless some are skipped. */
function inkOf(page: ReplPage, text: string, skipped = 0): number | undefined {
  const shown = page.screen();
  const { row, column } = shown.locate(text, { within: documentPane(shown) });
  return page.repl.terminal.screen?.styleAt(column + skipped, row).foreground;
}

for (const size of EDITOR_SIZES) {
  describe(`Document text at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    it("draws a fence in grey and the code in it as text", function* () {
      const { page } = yield* openDocument(size, FENCED);
      const text = REPL_PALETTE.source;
      expect(inkOf(page, "Then publish.")).toBe(text);
      expect(inkOf(page, "````bash exec")).toBe(REPL_PALETTE.muted);
      expect(inkOf(page, "npm test")).toBe(text);
      // A shorter fence and a tag inside the fence are code like the rest of it.
      expect(inkOf(page, "```inner")).toBe(text);
      expect(inkOf(page, "<File>")).toBe(text);
      expect(inkOf(page, " 6 ````", 3)).toBe(REPL_PALETTE.muted);
      expect(inkOf(page, "`npm pack`")).toBe(REPL_PALETTE.quoted);
    });

    it("leaves a blank row above and below the text where there is room", function* () {
      const lines = Array.from({ length: 60 }, (_, at) => `row ${at + 1} of the checks`);
      const { page } = yield* openDocument(size, lines.join("\n"));
      const spacing = size.columns >= 120 ? 1 : 0;
      const top = page.screen();
      const pane = documentPane(top);
      const inside = (shown: ScreenReading, row: number) =>
        shown.rows[row].slice(pane.left, pane.right).trim();
      const rule = top.locate(DOCUMENT_PATH, { within: pane }).row + 1;
      const actions = top.rows.findIndex((row, at) => at > rule && /Copy link| Undo /.test(row));
      const edges = (shown: ScreenReading) => ({
        above: Array.from({ length: spacing }, (_, at) => inside(shown, rule + 1 + at)),
        first: inside(shown, rule + 1 + spacing),
        last: inside(shown, actions - 1 - spacing),
        below: Array.from({ length: spacing }, (_, at) => inside(shown, actions - 1 - at)),
      });
      const blank = Array.from({ length: spacing }, () => "");
      const count = actions - rule - 1 - 2 * spacing;
      expect(edges(top)).toEqual({
        above: blank,
        first: "1 row 1 of the checks",
        last: `${count} row ${count} of the checks`,
        below: blank,
      });

      yield* page.wheel("down", top.locate("row 5 of", { within: pane }), 4);
      const paged = yield* page.until("later rows", (one) => !one.shows(" 1 row 1 of the checks"));
      expect(edges(paged).above).toEqual(blank);
      expect(edges(paged).below).toEqual(blank);
      expect(edges(paged).first).toMatch(/^\d+ row \d+ of the checks$/);
      expect(edges(paged).last).toMatch(/^\d+ row \d+ of the checks$/);
    });
  });
}
