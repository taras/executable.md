import { join } from "node:path";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { pasteDraft } from "./support/screen-journeys.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";

const OWNER = "packages/cli/tests/repl-top-bar.test.ts";
const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };
const MEDIUM: ReplTerminalSize = { columns: 120, rows: 30 };
const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };
const BAR = { onRow: "XMD REPL" };

function* mounted(size: ReplTerminalSize): Operation<ReplPage> {
  const project = yield* useTemporary("xmd-repl-top-bar-");
  yield* ensureDir(join(project, "docs"));
  return yield* useReplPage({ size, projectCwd: project });
}

function surface(page: ReplPage, row: number, column: number): number | undefined {
  return page.repl.terminal.screen?.styleAt(column, row).background;
}

function ink(page: ReplPage, row: number, column: number): number | undefined {
  return page.repl.terminal.screen?.styleAt(column, row).foreground;
}

/** The surfaces of `count` cells of the top bar from `from`. */
function surfaces(page: ReplPage, from: number, count: number): readonly (number | undefined)[] {
  return Array.from({ length: count }, (_, at) => surface(page, 0, from + at));
}

const repeat = <T>(value: T, count: number): readonly T[] =>
  Array.from({ length: count }, () => value);

/**
 * Where the top bar's parts start, from the first cell of the XMD REPL label:
 * its fill ends one cell after the label, two empty cells follow, then the six
 * cells of Back and Forward, two more empty cells and the reopen button.
 */
function places(one: ScreenReading) {
  const title = one.locate("XMD REPL").column;
  const travel = title + "XMD REPL".length + 1 + 2;
  return { title, travel, reopen: travel + 6 + 2 };
}

function* firstRound(page: ReplPage): Operation<void> {
  yield* pasteDraft(page, "# Round one\n\nFirst reading.\n");
  yield* page.press("Submit");
  yield* page.until("the first Round settled", (one) => /(^|\s)1 ✓/.test(one.rows.at(-1) ?? ""));
}

describe("The top bar", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const size of [WIDE, MEDIUM, NARROW]) {
    const at = `${size.columns}x${size.rows}`;

    it(`keeps Back and Forward in one six-cell block two cells after XMD REPL at ${at}`, function* () {
      const page = yield* mounted(size);
      const opened = yield* page.until("the top bar", (one) => one.shows("XMD REPL"));
      const { travel } = places(opened);
      expect(opened.locate("←", BAR).column).toBe(travel + 1);
      expect(opened.locate("→", BAR).column).toBe(travel + 4);
      expect(surfaces(page, travel - 2, 2)).toEqual(repeat(REPL_PALETTE.chromeSurface, 2));
      expect(surfaces(page, travel, 6)).toEqual(repeat(REPL_PALETTE.buttonSurface, 6));
      expect(surface(page, 0, travel + 6)).toBe(REPL_PALETTE.chromeSurface);
      // Nowhere to go: both dimmed, and the block keeps its shape.
      expect(ink(page, 0, travel + 1)).toBe(REPL_PALETTE.inactiveAction);
      expect(ink(page, 0, travel + 4)).toBe(REPL_PALETTE.inactiveAction);
      if (size === NARROW) {
        // The views stay at the right end of the same row.
        expect(opened.rows[0]?.trimEnd().endsWith("Sessions    Rounds    Sidekick")).toBe(true);
      }

      yield* firstRound(page);
      const ready = yield* page.until("Back active", (one) => one.shows("1 ✓"));
      expect(places(ready).travel).toBe(travel);
      expect(ink(page, 0, travel + 1)).not.toBe(REPL_PALETTE.inactiveAction);
      expect(ink(page, 0, travel + 4)).toBe(REPL_PALETTE.inactiveAction);

      // Focus on Back fills only its own three cells.
      yield* page.key("Ctrl+G");
      yield* page.until("the numbers", (one) => /(^|\s)3(\s|$)/.test(one.rows.at(-2) ?? ""));
      yield* page.type("3");
      yield* page.until("the timeline focused", (one) => one.focusedAt(-1) !== undefined);
      yield* page.key("Tab");
      yield* page.until("XMD REPL focused", (one) => one.focuses("XMD REPL"));
      yield* page.key("ArrowRight");
      yield* page.until("Back focused", (one) => one.focuses("←"));
      expect(surfaces(page, travel, 6)).toEqual([
        ...repeat(REPL_PALETTE.focus, 3),
        ...repeat(REPL_PALETTE.buttonSurface, 3),
      ]);

      // Something else holding the keys dims both, and nothing moves.
      yield* page.key("ArrowLeft");
      yield* page.until("XMD REPL focused again", (one) => one.focuses("XMD REPL"));
      yield* page.key("Enter");
      const details = yield* page.until("the details", (one) => one.shows("Exit REPL"));
      expect(details.locate("←", BAR).column).toBe(travel + 1);
      expect(ink(page, 0, travel + 1)).toBe(REPL_PALETTE.inactiveAction);
      expect(surfaces(page, travel, 6)).toEqual(repeat(REPL_PALETTE.buttonSurface, 6));
      yield* page.key("Alt+ArrowLeft");
      yield* page.key("Escape");
      const closed = yield* page.until("the details closed", (one) => !one.shows("Exit REPL"));
      expect(ink(page, 0, travel + 1)).not.toBe(REPL_PALETTE.inactiveAction);
      expect(ink(page, 0, travel + 4)).toBe(REPL_PALETTE.inactiveAction);
      expect(closed.locate("←", BAR).column).toBe(travel + 1);

      // Back goes where it goes at every size, and Forward can then come back.
      yield* page.press("←", BAR);
      yield* page.until(
        "Forward active",
        () => ink(page, 0, travel + 4) !== REPL_PALETTE.inactiveAction,
      );
      expect(page.screen().locate("→", BAR).column).toBe(travel + 4);
    });
  }

  for (const size of [WIDE, MEDIUM]) {
    const at = `${size.columns}x${size.rows}`;

    it(`folds Sessions and Transcript into one button named for the open tab at ${at}`, function* () {
      const page = yield* mounted(size);
      const opened = yield* page.until("the fold button", (one) => one.shows("‹"));
      const { reopen } = places(opened);
      const fold = opened.locate("‹");
      // Grey and unfilled until it has keyboard focus.
      expect(ink(page, fold.row, fold.column)).toBe(REPL_PALETTE.muted);
      expect(surface(page, fold.row, fold.column)).toBe(surface(page, fold.row, fold.column - 1));
      expect(surface(page, fold.row, fold.column)).not.toBe(REPL_PALETTE.buttonSurface);

      yield* page.key("Ctrl+G");
      yield* page.until("the numbers", (one) => one.shows(" 4 "));
      yield* page.key("4");
      yield* page.until("the tabs focused", (one) => one.focuses("Sessions"));
      yield* page.key("ArrowRight");
      yield* page.until("Transcript focused", (one) => one.focuses("Transcript"));
      yield* page.key("ArrowRight");
      yield* page.until("the fold button focused", (one) => one.focuses("‹"));
      expect(surface(page, fold.row, fold.column)).toBe(REPL_PALETTE.focus);

      // Folded by keyboard: one filled button, two cells after the arrows.
      yield* page.key("Enter");
      const folded = yield* page.until("folded", (one) => !one.shows("‹"));
      expect(folded.found("Sessions", BAR)).toBe(0);
      expect(folded.locate("Transcript", BAR).column).toBe(reopen + 1);
      expect(folded.focuses("Transcript")).toBe(true);
      expect(surfaces(page, reopen - 2, 2)).toEqual(repeat(REPL_PALETTE.chromeSurface, 2));

      // Resizing neither folds nor opens it.
      const other = size === WIDE ? MEDIUM : WIDE;
      yield* page.resize(other);
      const resized = yield* page.until(
        "folded at the other size",
        (one) => one.shows("Transcript") && !one.shows("‹"),
      );
      expect(resized.locate("Transcript", BAR).column).toBe(reopen + 1);
      yield* page.resize(size);
      yield* page.until("folded again", (one) => one.shows("Transcript") && !one.shows("‹"));

      // Its number sits under it, and reaches it.
      yield* page.key("Ctrl+G");
      const hinted = yield* page.until("the numbers", (one) => one.shows(" 4 "));
      const digit = (hinted.rows[1]?.indexOf(" 4 ") ?? -1) + 1;
      expect(digit).toBeGreaterThanOrEqual(reopen);
      expect(digit).toBeLessThan(reopen + "Transcript".length + 2);
      yield* page.key("4");
      yield* page.until("the numbers gone", (one) => !one.shows(" 4 "));

      // Reopened by keyboard on the same tab, with focus on it.
      expect(page.screen().focuses("Transcript")).toBe(true);
      yield* page.key("Enter");
      const back = yield* page.until("open on Transcript", (one) => one.shows("‹"));
      expect(back.found("Transcript", BAR)).toBe(0);
      expect(back.focuses("Transcript")).toBe(true);

      // Folded by click on Sessions: the button is named Sessions and reopens it.
      yield* page.press("Sessions", { onRow: "‹" });
      yield* page.until("Sessions selected", (one) => one.focuses("Sessions"));
      yield* page.press("‹");
      const sessions = yield* page.until("folded on Sessions", (one) => !one.shows("‹"));
      expect(sessions.locate("Sessions", BAR).column).toBe(reopen + 1);
      expect(sessions.found("Transcript", BAR)).toBe(0);
      expect(surfaces(page, reopen, "Sessions".length + 2)).toEqual(
        repeat(REPL_PALETTE.focus, "Sessions".length + 2),
      );
      yield* page.key("Enter");
      const reopened = yield* page.until("open on Sessions", (one) => one.shows("‹"));
      expect(reopened.focuses("Sessions")).toBe(true);
    });
  }
});
