import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { documentPane, EDITOR_SIZES, openDocument } from "./support/document-editor.ts";
import type { ReplPage } from "./support/repl-page.ts";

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
  });
}
