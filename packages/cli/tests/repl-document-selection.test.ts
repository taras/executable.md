import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import type { Operation } from "effection";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import {
  documentPane,
  documentRows,
  documentSpacing,
  EDITOR_SIZES,
  gutter,
  openDocument,
} from "./support/document-editor.ts";
import type { PageKey, ReplPage, ScreenReading } from "./support/repl-page.ts";

const OWNER = "packages/cli/tests/repl-document-selection.test.ts";
const WRAPPED =
  "Check that every test has passed and that the changelog names each change before anybody publishes.";
const LINES = Array.from({ length: 60 }, (_, at) =>
  at === 4 ? WRAPPED : `row ${String(at + 1).padStart(2, "0")} of the checks`,
);
const SOURCE = LINES.join("\n");
const ACTIONS = ["Copy link", " Undo ", " Redo ", " Save ", " Close"];
const TRIGGER = "Change";
/** Both buttons as they are drawn, one blank cell apart. */
const BUTTONS = " Change   Ask ";

/** Press or move one step and answer with the frame it drew. */
function* framed(page: ReplPage, step: Operation<void>): Operation<ScreenReading> {
  const { index } = page.screen();
  yield* step;
  yield* page.after(index);
  return page.screen();
}

function cell(shown: ScreenReading, text: string, offset = 0) {
  const at = shown.locate(text, { within: documentPane(shown) });
  return { row: at.row, column: at.column + offset };
}

function* offered(page: ReplPage): Operation<ScreenReading> {
  return yield* page.until("Change", (one) => one.shows(TRIGGER));
}

/** Ask about the selection, and answer with the prompt Sidekick was sent. */
function* asked(page: ReplPage): Operation<string> {
  const turn = page.repl.fake.prompts.length + 1;
  page.repl.fake.script({ reply: "<Output>Nothing.</Output>", held: true });
  yield* page.type("Tighten");
  yield* page.until("the instruction", (one) => one.shows("Tighten"));
  yield* page.key("Enter");
  yield* page.repl.fake.startedTurns(turn);
  return page.repl.fake.prompts[turn - 1];
}

for (const size of EDITOR_SIZES) {
  describe(`Document selection at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    it("keeps every line on its row through a drag, its release and the button it offers", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const before = page.screen();
      const standing = gutter(before);
      const start = cell(before, "row 03");
      const last = cell(before, "row 08", 5);

      yield* framed(page, page.pointerDown(start));
      // Down over the wrapped line, back to where the drag began, and down again.
      const path = [1, 2, 3, 4, 5, 4, 3, 2, 1, 0, 2, 5].map((step) => ({
        row: Math.min(start.row + step, last.row),
        column: start.column + 5,
      }));
      for (const at of [...path, last]) {
        const shown = yield* framed(page, page.pointerMove(at));
        expect(gutter(shown)).toEqual(standing);
        expect(shown.shows(TRIGGER)).toBe(false);
      }

      yield* page.pointerUp(last);
      const released = yield* offered(page);
      expect(gutter(released)).toEqual(standing);
      const trigger = released.locate(TRIGGER);
      expect(trigger).toEqual({ row: last.row + 1, column: start.column + 1 });
      const label = page.repl.terminal.screen?.styleAt(trigger.column, trigger.row);
      expect(label?.foreground).toBe(REPL_PALETTE.focus);
      expect(label?.background).toBe(REPL_PALETTE.buttonSurface);
      // The buttons and the blank between them cover the start of the next line and leave the rest.
      expect(released.rows[trigger.row]).toContain(`9 ${BUTTONS}${LINES[8].slice(BUTTONS.length)}`);
      const grounds = Array.from(
        { length: BUTTONS.length + 1 },
        (_, at) => page.repl.terminal.screen?.styleAt(start.column + at, trigger.row).background,
      );
      const ground = grounds[BUTTONS.length];
      expect(ground).not.toBe(REPL_PALETTE.buttonSurface);
      expect(grounds).toEqual([
        ...Array.from(" Change ", () => REPL_PALETTE.buttonSurface),
        ground,
        ...Array.from(" Ask ", () => REPL_PALETTE.buttonSurface),
        ground,
      ]);

      yield* page.press(TRIGGER);
      yield* page.until("the instruction field", (one) => one.shows("What should change?"));
      const prompt = yield* asked(page);
      expect(prompt).toContain(LINES.slice(2, 7).join("\n") + "\nrow 08\n");
    });

    it("offers a passage ending on the last visible row without a row of its own", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const before = page.screen();
      const standing = gutter(before);
      const { to } = documentRows(before);
      const { left } = documentPane(before);
      const start = { row: to - 2, column: left + 5 };
      const end = { row: to, column: left + 9 };

      yield* page.drag(start, end);
      const shown = yield* offered(page);
      expect(gutter(shown)).toEqual(standing);
      const spacing = documentSpacing(shown);
      // A row's trailing blanks are not in its text, and narrow ends at the last button.
      expect(shown.locate(BUTTONS.trimEnd()).row).toBe(to + spacing);
      // The passage stays readable: all of it over a blank row, else its start.
      const kept = spacing > 0 ? before.rows[to].length : left + 9;
      expect(shown.rows[to].slice(left, kept)).toBe(before.rows[to].slice(left, kept));
      for (const action of ACTIONS) {
        expect(shown.locate(action, { within: documentPane(shown) }).row).toBe(
          before.locate(action, { within: documentPane(before) }).row,
        );
      }

      yield* page.press(TRIGGER);
      yield* page.until("the instruction field", (one) => one.shows("What should change?"));
      const last = Number(standing[standing.length - 1]);
      expect(yield* asked(page)).toContain(`lines ${last - 2}-${last}`);
    });

    it("selects with the keyboard and reaches the button without moving a line", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const at = cell(page.screen(), "row 03");
      const placed = yield* framed(page, page.click(at));
      const standing = gutter(placed);
      const keys: readonly PageKey[] = [
        "Shift+ArrowDown",
        "Shift+ArrowDown",
        "Shift+ArrowDown",
        "Shift+ArrowUp",
        "Shift+End",
      ];
      for (const key of keys) {
        const shown = yield* framed(page, page.key(key));
        expect(gutter(shown)).toEqual(standing);
        expect(shown.shows(TRIGGER)).toBe(false);
      }
      const settled = yield* offered(page);
      expect(gutter(settled)).toEqual(standing);

      yield* page.key("Tab");
      const reached = yield* page.until("focus on the button", (one) => one.focuses("Change"));
      expect(gutter(reached)).toEqual(standing);
      yield* page.key("Enter");
      yield* page.until("the instruction field", (one) => one.shows("What should change?"));
      expect(yield* asked(page)).toContain("row 03 of the checks\nrow 04 of the checks\nCheck");
    });

    it("reaches the button in the same burst as the selection, and clears both elsewhere", function* () {
      const { page } = yield* openDocument(size, SOURCE);
      const at = cell(page.screen(), "row 02");
      yield* framed(page, page.click(at));
      yield* page.type("\x1b[1;2B\x1b[1;2B\t");
      const reached = yield* page.until("focus on the button", (one) => one.focuses("Change"));
      const standing = gutter(reached);

      yield* page.click(cell(reached, "row 07"));
      const cleared = yield* page.until("no button", (one) => !one.shows(TRIGGER));
      expect(gutter(cleared)).toEqual(standing);
    });
  });
}
