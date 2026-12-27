import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { caretFor, eraseAt, insertAt, moveCaret } from "../src/repl/caret.ts";
import type { ReplCaret } from "../src/repl/caret.ts";
import type { ReplCaretKey } from "../src/repl/components/actions.ts";
import { runText, tokenRuns } from "../src/repl/description.ts";
import { createDocumentLayout, createProposalLayout } from "../src/repl/document-layout.ts";
import type { ReplDocumentWindow, ReplProposalWindow } from "../src/repl/document-layout.ts";
import { fitEditor, slicedRuns } from "../src/repl/fitting.ts";
import { sourceDocumentRuns } from "../src/repl/presentation-text.ts";
import { useReplRenderer } from "../src/repl/renderer.ts";
import type { ReplRenderer } from "../src/repl/renderer.ts";
import { useCountingRenderer } from "./fixtures/repl/presentation.ts";

const SIZE = { columns: 120, rows: 30 };
const COUNT = 9;
const BLOCK = [
  "# Release",
  "",
  "Check that every test has passed and that the changelog names each change first.",
  "- 日本語のテキストは二つのセルを取ります and 👍🏽 joins e\u0301 marks",
  "```ts",
  'const wrapped = "a fenced line long enough to wrap in the pane it is given";',
  "```",
  "\ttwo\ttabs",
  "<File",
  '  path="docs/release.md"',
  "  value={one.two.three.four.five.six.seven.eight.nine} />",
  "anunbrokenwordlongerthantherowitstandsinwhichhastobecutsomewhere\r",
].join("\n");

/** What stands in the cell of a character the terminal cannot draw. */
function drawn(text: string): string {
  return text.replaceAll("\t", "→").replaceAll("\r", " ");
}

/** The whole document fitted at once, which is what the visible rows must be a part of. */
function* whole(renderer: ReplRenderer, caret: ReplCaret, room: number, focused: boolean) {
  const lines = caret.value.split("\n");
  const digits = Math.max(2, String(lines.length).length);
  const fitted = yield* fitEditor(renderer, SIZE, caret, room - digits - 1, focused);
  if (!fitted.ok) {
    throw fitted.error;
  }
  // A document's fences are grey and the code in them is plain text.
  let fenced = false;
  const highlighted = sourceDocumentRuns(lines).map((runs, at) => {
    const text = lines[at];
    if (fenced ? /^```\s*$/.test(text) : text.startsWith("```")) {
      fenced = !fenced;
      return tokenRuns([{ text, token: "metadata" }]);
    }
    return fenced ? tokenRuns([{ text, token: "source" }]) : runs;
  });
  let line = -1;
  const display = fitted.value.display.map((one, at) => {
    const from = fitted.value.rows[at].stops[0].offset;
    const first = from === 0 || caret.value[from - 1] === "\n";
    line += Number(first);
    const start = caret.value.slice(0, from).lastIndexOf("\n") + 1;
    return {
      text: `${(first ? String(line + 1) : "").padStart(digits)} ${one.text}`,
      tokens: slicedRuns(highlighted[line], from - start, Infinity),
    };
  });
  return { rows: fitted.value.rows, display, active: fitted.value.active };
}

function* fit(
  renderer: ReplRenderer,
  layout: ReturnType<typeof createDocumentLayout>,
  caret: ReplCaret,
  window: ReplDocumentWindow,
  room: number,
) {
  const fitted = yield* layout.fit(renderer, SIZE, caret, room, COUNT, true, window);
  if (!fitted.ok) {
    throw fitted.error;
  }
  return fitted.value;
}

/** Check the visible rows against the same rows of the whole document. */
function* matches(
  renderer: ReplRenderer,
  layout: ReturnType<typeof createDocumentLayout>,
  caret: ReplCaret,
  window: ReplDocumentWindow,
  room: number,
): Operation<void> {
  const shown = yield* fit(renderer, layout, caret, window, room);
  const all = yield* whole(renderer, caret, room, true);
  const from = all.rows.findIndex(
    (one, at) =>
      one.stops[0].offset === shown.rows[0].stops[0].offset &&
      drawn(all.display[at].text).trimEnd() === shown.display[0].text.trimEnd(),
  );
  expect(from).toBeGreaterThanOrEqual(0);
  expect(shown.rows).toEqual(all.rows.slice(from, from + COUNT));
  expect(shown.display.map((one) => one.text)).toEqual(
    all.display.slice(from, from + COUNT).map((one) => drawn(one.text)),
  );
  expect(shown.rows).toHaveLength(Math.min(COUNT, all.rows.length));
  if (window.manual !== true) {
    expect(from + shown.active).toBe(all.active);
    expect(shown.active).toBeGreaterThanOrEqual(0);
  }
  for (const [at, one] of shown.display.entries()) {
    expect(runText(one.runs)).toBe(one.text);
    if (at !== shown.active) {
      const digits = layout.gutterWidth(caret.value);
      const own = slicedRuns(one.runs, digits, one.text.length);
      const expected = all.display[from + at].tokens.map((run) => ({
        ...run,
        text: drawn(run.text),
      }));
      const text = runText(own);
      const indent =
        text.length - (shown.rows[at].stops.at(-1)!.offset - shown.rows[at].stops[0].offset);
      expect(slicedRuns(own, indent, text.length)).toEqual(
        tokenRuns(slicedRuns(expected, 0, text.length - indent)),
      );
    }
  }
}

describe("REPL document layout", () => {
  for (const room of [24, 41]) {
    it(`shows the rows of the whole document at ${room} cells through edits and moves`, function* () {
      const renderer = yield* useReplRenderer(SIZE);
      const layout = createDocumentLayout();
      const window: ReplDocumentWindow = { first: { line: 0, row: 0 } };
      let caret: ReplCaret = { value: Array(4).fill(BLOCK).join("\n"), offset: 0 };
      function* press(key: ReplCaretKey, times: number): Operation<void> {
        for (let at = 0; at < times; at += 1) {
          const all = yield* whole(renderer, caret, room, true);
          const moved = yield* layout.move(renderer, caret, key);
          if (!moved.ok) {
            throw moved.error;
          }
          expect(moved.value).toEqual(moveCaret(caret, key, all.rows));
          caret = moved.value;
          yield* matches(renderer, layout, caret, window, room);
        }
      }
      yield* matches(renderer, layout, caret, window, room);
      // The end of a wrapped row is also where the next row starts.
      yield* press("ArrowDown", 2);
      yield* press("End", 2);
      yield* press("ArrowDown", 30);
      yield* press("End", 1);
      yield* press("ArrowRight", 2);
      yield* press("ArrowUp", 14);
      yield* press("Home", 1);
      yield* press("ArrowLeft", 3);
      for (const text of ["x", "\n", "```\n", "<Open ", "```", "/>", "日本", "\n\n\n"]) {
        caret = insertAt(caret, text);
        yield* matches(renderer, layout, caret, window, room);
      }
      for (let at = 0; at < 12; at += 1) {
        caret = eraseAt(caret);
        yield* matches(renderer, layout, caret, window, room);
      }
      for (const rows of [3, 3, 3, -3, 500, 3, -3, -500, -3]) {
        const scrolled = yield* layout.scroll(renderer, caret, rows, window);
        expect(scrolled.ok).toBe(true);
        yield* matches(renderer, layout, caret, window, room);
      }
      caret = { ...caret, offset: caret.value.length };
      yield* matches(renderer, layout, caret, window, room);
      yield* press("ArrowUp", 12);
      caret = { value: "", offset: 0 };
      yield* matches(renderer, layout, caret, window, room);
    });
  }

  it("wraps an edited paragraph as the whole paragraph wraps", function* () {
    const renderer = yield* useReplRenderer(SIZE);
    const layout = createDocumentLayout();
    const window: ReplDocumentWindow = { first: { line: 0, row: 0 } };
    const words = Array.from({ length: 90 }, (_, at) => "abcdefghij".slice(0, 1 + ((at * 7) % 10)));
    let value = `  ${words.join(" ")} 日本語 e\u0301nd`;
    for (const [at, text] of ["x", " ", "longword", "", "  ", "\u0301", "日", ""].entries()) {
      for (const offset of [0, 3, 41, 200, value.length - 9, value.length]) {
        const caret = caretFor(value, { value, offset });
        const next = text === "" ? eraseAt(eraseAt(caret)) : insertAt(caret, text);
        yield* matches(renderer, layout, next, window, at % 2 === 0 ? 30 : 31);
        yield* matches(renderer, layout, eraseAt(next), window, at % 2 === 0 ? 30 : 31);
        value = next.value;
      }
    }
  });

  it("asks no more of a long document than of a short one", function* () {
    const asked: Record<string, number> = {};
    for (const blocks of [10, 90]) {
      const renderer = yield* useCountingRenderer(SIZE);
      const layout = createDocumentLayout();
      const window: ReplDocumentWindow = { first: { line: 0, row: 0 } };
      let caret: ReplCaret = { value: Array(blocks).fill(BLOCK).join("\n"), offset: 0 };
      yield* fit(renderer, layout, caret, window, 41);
      for (let at = 0; at < 12; at += 1) {
        caret = insertAt(caret, "x");
        yield* fit(renderer, layout, caret, window, 41);
      }
      for (let at = 0; at < 20; at += 1) {
        const moved = yield* layout.move(renderer, caret, "ArrowDown");
        if (!moved.ok) {
          throw moved.error;
        }
        caret = moved.value;
        yield* fit(renderer, layout, caret, window, 41);
      }
      asked[blocks] = renderer.texts();
    }
    expect(asked[90]).toBe(asked[10]);
  });

  it("matches whole-document wrapping on ASCII/combining boundaries, Enter splits, joins, and indent changes", function* () {
    const renderer = yield* useReplRenderer(SIZE);
    const layout = createDocumentLayout();
    const window: ReplDocumentWindow = { first: { line: 0, row: 0 } };
    // Places a combining mark right at the wrap boundary and mixes emoji, CJK, tabs, tags and code.
    const tricky =
      "    " +
      "a".repeat(16) +
      "e\u0301 " +
      "日本語のテストと 👨‍👩‍👧‍👦 👍🏽 " +
      '<Tag attr="quoted" value={one.two} /> `inline` ' +
      "b".repeat(45) +
      "\ttrailing\r";

    for (const room of [24, 30, 41]) {
      let caret: ReplCaret = { value: tricky, offset: 0 };
      yield* matches(renderer, layout, caret, window, room);

      // Jump to middle, type, Enter-split, navigate across split, and Backspace-join.
      caret = caretFor(tricky, { value: tricky, offset: Math.floor(tricky.length / 2) });
      yield* matches(renderer, layout, caret, window, room);
      caret = insertAt(caret, "x");
      yield* matches(renderer, layout, caret, window, room);
      caret = insertAt(caret, "\n");
      yield* matches(renderer, layout, caret, window, room);
      const movedUp = yield* layout.move(renderer, caret, "ArrowUp");
      if (!movedUp.ok) {
        throw movedUp.error;
      }
      caret = movedUp.value;
      yield* matches(renderer, layout, caret, window, room);
      const movedDown = yield* layout.move(renderer, caret, "ArrowDown");
      if (!movedDown.ok) {
        throw movedDown.error;
      }
      caret = movedDown.value;
      yield* matches(renderer, layout, caret, window, room);
      caret = eraseAt(caret);
      yield* matches(renderer, layout, caret, window, room);

      // Changing leading whitespace alters hanging indent and must recut cleanly.
      caret = insertAt({ value: caret.value, offset: 0 }, "  ");
      yield* matches(renderer, layout, caret, window, room);
      caret = eraseAt(caret);
      yield* matches(renderer, layout, caret, window, room);
    }
  });

  it("cuts a very long physical line lazily without measuring offscreen text", function* () {
    const asciiChunk = "alpha beta gamma delta epsilon zeta eta theta iota kappa ";
    const asciiLong = asciiChunk.repeat(1500);
    const unbrokenLong = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".repeat(2400);

    for (const value of [asciiLong, unbrokenLong]) {
      const renderer = yield* useCountingRenderer(SIZE);
      const layout = createDocumentLayout();
      const window: ReplDocumentWindow = { first: { line: 0, row: 0 } };
      let caret: ReplCaret = { value, offset: 0 };
      yield* fit(renderer, layout, caret, window, 50);
      yield* fit(renderer, layout, caret, window, 46);
      caret = { value, offset: Math.floor(value.length / 2) };
      yield* fit(renderer, layout, caret, window, 46);
      caret = insertAt(caret, "\n");
      yield* fit(renderer, layout, caret, window, 46);
      caret = eraseAt(caret);
      yield* fit(renderer, layout, caret, window, 46);
      expect(renderer.texts()).toBe(0);
    }

    // Long Unicode lines measure only the distinct non-ASCII graphemes seen near the window.
    const unicodeUnit = "日本語のテスト文字列と 👍🏽 e\u0301 alpha beta ";
    const asked: Record<number, number> = {};
    for (const repeats of [40, 800]) {
      const renderer = yield* useCountingRenderer(SIZE);
      const layout = createDocumentLayout();
      const window: ReplDocumentWindow = { first: { line: 0, row: 0 } };
      const value = unicodeUnit.repeat(repeats);
      yield* fit(renderer, layout, { value, offset: 0 }, window, 50);
      yield* fit(renderer, layout, { value, offset: 0 }, window, 46);
      asked[repeats] = renderer.texts();
    }
    expect(asked[800]).toBe(asked[40]);
    expect(asked[800]).toBeLessThan(30);
  });

  it("jumps cleanly into a cold unbroken CJK line without quadratic suffix scanning", function* () {
    const renderer = yield* useReplRenderer(SIZE);
    const shortCjk = "日".repeat(400);
    // Cold layout jumping directly to the middle and end matches whole-document layout.
    for (const offset of [Math.floor(shortCjk.length / 2), shortCjk.length]) {
      const cold = createDocumentLayout();
      const win: ReplDocumentWindow = { first: { line: 0, row: 0 } };
      const caret: ReplCaret = { value: shortCjk, offset };
      yield* matches(renderer, cold, caret, win, 50);
    }

    // 320,000 unbroken CJK characters jump linearly with a single measured grapheme.
    const counting = yield* useCountingRenderer(SIZE);
    const large = "日".repeat(320_000);
    const cold = createDocumentLayout();
    const win: ReplDocumentWindow = { first: { line: 0, row: 0 } };
    const mid = Math.floor(large.length / 2);
    const began = performance.now();
    const fitted = yield* cold.fit(
      counting,
      SIZE,
      { value: large, offset: mid },
      50,
      20,
      true,
      win,
    );
    const elapsed = performance.now() - began;
    if (!fitted.ok) {
      throw fitted.error;
    }
    expect(counting.texts()).toBe(1);
    expect(fitted.value.rows).toHaveLength(20);
    expect(fitted.value.active).toBeGreaterThanOrEqual(0);
    const activeStops = fitted.value.rows[fitted.value.active].stops;
    expect(activeStops[0].offset).toBeLessThanOrEqual(mid);
    expect(activeStops.at(-1)!.offset).toBeGreaterThanOrEqual(mid);
    // Old quadratic windowOfAt scan took ~2.4 s on this exact workload.
    expect(elapsed).toBeLessThan(1000);
  });

  it("drops per-row caret state across edits and re-measures oversized graphemes on resize", function* () {
    const counting = yield* useCountingRenderer(SIZE);
    const layout = createDocumentLayout();
    const win: ReplDocumentWindow = { first: { line: 0, row: 0 } };
    for (let at = 0; at < 1000; at += 1) {
      const value = `日本語のテスト ${at}`;
      yield* fit(counting, layout, { value, offset: value.length }, win, 41);
    }
    // Only the 7 distinct non-ASCII characters are ever measured across 1,000 distinct rows.
    expect(counting.texts()).toBe(7);
    yield* fit(counting, layout, { value: "", offset: 0 }, win, 41);
    yield* matches(counting, layout, { value: "日本語のテスト 0", offset: 4 }, win, 41);

    // An oversized ZWJ grapheme refused at 72 columns must be re-measured after resizing to 240.
    const renderer = yield* useReplRenderer(SIZE);
    const zwj = `${"👩"}${"\u200d👩".repeat(50)}suffix`;
    const resized = createDocumentLayout();
    const resizeWin: ReplDocumentWindow = { first: { line: 0, row: 0 } };
    const narrow = yield* resized.fit(
      renderer,
      { columns: 72, rows: 30 },
      { value: zwj, offset: 0 },
      62,
      COUNT,
      true,
      resizeWin,
    );
    expect(narrow.ok).toBe(false);

    const wideSize = { columns: 240, rows: 30 };
    const wide = yield* resized.fit(
      renderer,
      wideSize,
      { value: zwj, offset: 0 },
      230,
      COUNT,
      true,
      resizeWin,
    );
    const reference = yield* fitEditor(renderer, wideSize, { value: zwj, offset: 0 }, 227, true);
    if (!wide.ok) {
      throw wide.error;
    }
    if (!reference.ok) {
      throw reference.error;
    }
    expect(wide.value.rows).toEqual(reference.value.rows);
  });

  it("places an inline passage gap after a wrapped passage, keeps lazy fitting, and clips offscreen anchors", function* () {
    const renderer = yield* useReplRenderer(SIZE);
    const wrappedLine =
      "Check that every test has passed and that the changelog names each change first.";
    const lines = [
      "# Release",
      "",
      wrappedLine,
      ...Array.from({ length: 20 }, (_, i) => `Line ${i + 4} follows below.`),
    ];
    const value = lines.join("\n");
    const wrappedStart = value.indexOf(wrappedLine);
    const wrappedEnd = wrappedStart + wrappedLine.length;

    // 1. Anchoring on a wrapped line places inlineGap after its final visual row, above line 4.
    const layout = createDocumentLayout();
    const win: ReplDocumentWindow = { first: { line: 0, row: 0 } };
    const fitted = yield* layout.fit(
      renderer,
      SIZE,
      { value, offset: wrappedEnd, anchor: wrappedStart },
      34,
      COUNT,
      true,
      win,
      { from: wrappedStart, to: wrappedEnd },
      { range: { from: wrappedStart, to: wrappedEnd }, rows: 2, keepVisible: true },
    );
    if (!fitted.ok) {
      throw fitted.error;
    }
    expect(fitted.value.inlineGap).toBeDefined();
    const gap = fitted.value.inlineGap!;
    expect(gap.rows).toBe(2);
    // Total visual rows (document rows + inline rows) fill COUNT without overflow.
    expect(fitted.value.display.length + gap.rows).toBe(COUNT);
    // Row 2 is line 3's first visual row (" 3 Check..."); gap.afterRow is line 3's final wrapped row.
    expect(fitted.value.display[2].text.startsWith(" 3 ")).toBe(true);
    expect(gap.afterRow).toBeGreaterThan(2);
    expect(fitted.value.display[gap.afterRow].text.startsWith("   ")).toBe(true);
    expect(fitted.value.display[gap.afterRow].text).toContain("first.");
    // Source line numbering resumes intact immediately after the inline gap.
    expect(fitted.value.display[gap.afterRow + 1].text).toContain(" 4 Line 4 follows below.");

    // 2. A selection ending with a newline anchors on line 3, not line 4.
    const withNewline = yield* layout.fit(
      renderer,
      SIZE,
      { value, offset: wrappedEnd + 1, anchor: wrappedStart },
      34,
      COUNT,
      true,
      win,
      { from: wrappedStart, to: wrappedEnd + 1 },
      { range: { from: wrappedStart, to: wrappedEnd + 1 }, rows: 2, keepVisible: true },
    );
    if (!withNewline.ok) {
      throw withNewline.error;
    }
    expect(withNewline.value.inlineGap).toEqual(gap);

    // 3. A selection ending at a soft-wrap boundary anchors on the row before the wrap.
    const firstWrapEnd = fitted.value.rows[2].stops.at(-1)!.offset;
    const atBoundary = yield* layout.fit(
      renderer,
      SIZE,
      { value, offset: firstWrapEnd, anchor: wrappedStart },
      34,
      COUNT,
      true,
      win,
      { from: wrappedStart, to: firstWrapEnd },
      { range: { from: wrappedStart, to: firstWrapEnd }, rows: 1, keepVisible: true },
    );
    if (!atBoundary.ok) {
      throw atBoundary.error;
    }
    expect(atBoundary.value.inlineGap).toEqual({ afterRow: 2, rows: 1 });

    // 4. Scrolling the anchor offscreen clips the inline block and restores all COUNT document rows.
    const farOffset = value.indexOf("Line 18");
    const offscreen = yield* layout.fit(
      renderer,
      SIZE,
      { value, offset: farOffset },
      34,
      COUNT,
      true,
      win,
      { from: wrappedStart, to: wrappedEnd },
      { range: { from: wrappedStart, to: wrappedEnd }, rows: 2, keepVisible: false },
    );
    if (!offscreen.ok) {
      throw offscreen.error;
    }
    expect(offscreen.value.inlineGap).toBeUndefined();
    expect(offscreen.value.display).toHaveLength(COUNT);

    // 5. Manual scroll placing the anchor near the bottom edge clips partially (1 row) or fully (0 rows).
    const shortLines = Array.from({ length: 16 }, (_, i) => `Row ${i + 1}`);
    const shortDoc = shortLines.join("\n");
    const row10Start = shortDoc.indexOf("Row 10");
    const row10End = row10Start + "Row 10".length;
    const manualLayout = createDocumentLayout();
    const manualWin: ReplDocumentWindow = {
      first: { line: 1, row: 0 },
      caret: { value: shortDoc, offset: 0 },
      manual: true,
    };
    // Visible lines are 2..10 (indices 0..8), so Row 10 is at index 8 (COUNT - 1) -> 0 rows below.
    const zeroBelow = yield* manualLayout.fit(
      renderer,
      SIZE,
      { value: shortDoc, offset: 0 },
      34,
      COUNT,
      true,
      manualWin,
      { from: row10Start, to: row10End },
      { range: { from: row10Start, to: row10End }, rows: 2, keepVisible: false },
    );
    if (!zeroBelow.ok) {
      throw zeroBelow.error;
    }
    expect(zeroBelow.value.inlineGap).toBeUndefined();
    expect(zeroBelow.value.display).toHaveLength(COUNT);

    // Move manual window to start at line 3 (index 2): Row 10 is at index 7 (COUNT - 2) -> 1 row fits.
    manualWin.first = { line: 2, row: 0 };
    const oneBelow = yield* manualLayout.fit(
      renderer,
      SIZE,
      { value: shortDoc, offset: 0 },
      34,
      COUNT,
      true,
      manualWin,
      { from: row10Start, to: row10End },
      { range: { from: row10Start, to: row10End }, rows: 2, keepVisible: false },
    );
    if (!oneBelow.ok) {
      throw oneBelow.error;
    }
    expect(oneBelow.value.inlineGap).toEqual({ afterRow: COUNT - 2, rows: 1 });
    expect(oneBelow.value.display).toHaveLength(COUNT - 1);

    // 6. Caret reaching the last line below an inline block stays visible at the bottom.
    const bottomWin: ReplDocumentWindow = { first: { line: 0, row: 0 } };
    const row14Start = shortDoc.indexOf("Row 14");
    const row14End = row14Start + "Row 14".length;
    const atEnd = yield* manualLayout.fit(
      renderer,
      SIZE,
      { value: shortDoc, offset: shortDoc.length },
      34,
      COUNT,
      true,
      bottomWin,
      { from: row14Start, to: row14End },
      { range: { from: row14Start, to: row14End }, rows: 2, keepVisible: false },
    );
    if (!atEnd.ok) {
      throw atEnd.error;
    }
    expect(atEnd.value.inlineGap).toEqual({ afterRow: 4, rows: 2 });
    expect(atEnd.value.display.at(-1)?.text).toContain("16 Row 16");
    expect(atEnd.value.active).toBe(atEnd.value.display.length - 1);

    // 7. Lazy fitting: an offscreen inline anchor asks no more of a 90-block doc than a 10-block doc.
    const asked: Record<number, number> = {};
    for (const blocks of [10, 90]) {
      const counting = yield* useCountingRenderer(SIZE);
      const lazy = createDocumentLayout();
      const lazyWin: ReplDocumentWindow = { first: { line: 0, row: 0 } };
      const text = Array(blocks).fill(BLOCK).join("\n");
      const anchorFrom = text.length - 20;
      const anchorTo = text.length - 5;
      const res = yield* lazy.fit(
        counting,
        SIZE,
        { value: text, offset: 0 },
        41,
        COUNT,
        true,
        lazyWin,
        { from: anchorFrom, to: anchorTo },
        { range: { from: anchorFrom, to: anchorTo }, rows: 2, keepVisible: false },
      );
      if (!res.ok) {
        throw res.error;
      }
      expect(res.value.inlineGap).toBeUndefined();
      asked[blocks] = counting.texts();
    }
    expect(asked[90]).toBe(asked[10]);
  });

  it("reuses indexed gutter metadata on large documents and fits/scrolls conflict proposals lazily with verbatim blank and wrapped lines", function* () {
    const renderer = yield* useReplRenderer(SIZE);

    // 1. gutterWidth reuses indexed line metadata and matches fitted gutter width.
    const smallLayout = createDocumentLayout();
    const doc99 = Array.from({ length: 99 }, (_, i) => `l${i + 1}`).join("\n");
    const doc100 = Array.from({ length: 100 }, (_, i) => `l${i + 1}`).join("\n");
    const doc1000 = Array.from({ length: 1000 }, (_, i) => `l${i + 1}`).join("\n");
    expect(smallLayout.gutterWidth(doc99)).toBe(3);
    expect(smallLayout.gutterWidth(doc100)).toBe(4);
    expect(smallLayout.gutterWidth(doc1000)).toBe(5);
    const fit1000 = yield* smallLayout.fit(
      renderer,
      SIZE,
      { value: doc1000, offset: 0 },
      41,
      COUNT,
      true,
      { first: { line: 0, row: 0 } },
    );
    if (!fit1000.ok) {
      throw fit1000.error;
    }
    expect(smallLayout.gutterWidth(doc1000)).toBe(-(fit1000.value.left ?? 0));

    // Matched large-document probe: Ask frames reuse indexed metadata without scanning per frame.
    const askedDoc: Record<number, number> = {};
    for (const blocks of [10, 200]) {
      const counting = yield* useCountingRenderer(SIZE);
      const layout = createDocumentLayout();
      const win: ReplDocumentWindow = { first: { line: 0, row: 0 } };
      const text = Array(blocks).fill(BLOCK).join("\n");
      const anchor = { from: 0, to: 9 };
      for (let frame = 0; frame < 20; frame += 1) {
        const gutter = layout.gutterWidth(text);
        expect(gutter).toBeGreaterThanOrEqual(3);
        const res = yield* layout.fit(
          counting,
          SIZE,
          { value: text, offset: frame % 5 },
          41,
          COUNT,
          true,
          win,
          anchor,
          { range: anchor, rows: 2, keepVisible: true },
        );
        if (!res.ok) {
          throw res.error;
        }
      }
      askedDoc[blocks] = counting.texts();
    }
    expect(askedDoc[200]).toBe(askedDoc[10]);

    // 2. Proposal layout: empty deletion, verbatim leading/trailing/blank lines, wrapping, and scrolling.
    const proposal = createProposalLayout();
    const pWin: ReplProposalWindow = { first: { line: 0, row: 0 } };

    const emptyFit = yield* proposal.fit(renderer, SIZE, "", 32, 6, 5, pWin);
    if (!emptyFit.ok) {
      throw emptyFit.error;
    }
    expect(emptyFit.value).toEqual({
      rows: [],
      empty: true,
      scrollable: false,
      hasAbove: false,
      hasBelow: false,
    });

    const verbatim = "\n  indented first\n\n  trailing spaces   \n";
    const verbatimFit = yield* proposal.fit(renderer, SIZE, verbatim, 32, 8, 7, pWin);
    if (!verbatimFit.ok) {
      throw verbatimFit.error;
    }
    expect(verbatimFit.value).toEqual({
      rows: ["", "  indented first", "", "  trailing spaces   ", ""],
      empty: false,
      scrollable: false,
      hasAbove: false,
      hasBelow: false,
    });

    // Long line wraps with zero synthetic hanging indent on continuation rows.
    const wrapped = "  alpha beta gamma delta epsilon zeta eta theta iota";
    const wrapFit = yield* proposal.fit(renderer, SIZE, wrapped, 20, 6, 5, pWin);
    if (!wrapFit.ok) {
      throw wrapFit.error;
    }
    expect(wrapFit.value.rows.length).toBeGreaterThan(2);
    expect(wrapFit.value.rows[0].startsWith("  alpha")).toBe(true);
    expect(wrapFit.value.rows[1].startsWith(" ")).toBe(false);
    expect(wrapFit.value.rows.join("")).toBe(wrapped);

    // Tall proposal scrolls lazily across pages without losing first or final lines.
    const tall = Array.from({ length: 14 }, (_, i) => `row-${String(i + 1).padStart(2, "0")}`).join(
      "\n",
    );
    const tallWin: ReplProposalWindow = { first: { line: 0, row: 0 } };
    const page1 = yield* proposal.fit(renderer, SIZE, tall, 32, 5, 4, tallWin);
    if (!page1.ok) {
      throw page1.error;
    }
    expect(page1.value).toEqual({
      rows: ["row-01", "row-02", "row-03", "row-04"],
      empty: false,
      scrollable: true,
      hasAbove: false,
      hasBelow: true,
    });
    const down1 = yield* proposal.scroll(renderer, tall, 3, tallWin);
    expect(down1.ok).toBe(true);
    const page2 = yield* proposal.fit(renderer, SIZE, tall, 32, 5, 4, tallWin);
    if (!page2.ok) {
      throw page2.error;
    }
    expect(page2.value).toEqual({
      rows: ["row-04", "row-05", "row-06", "row-07"],
      empty: false,
      scrollable: true,
      hasAbove: true,
      hasBelow: true,
    });
    const downEnd = yield* proposal.scroll(renderer, tall, 50, tallWin);
    expect(downEnd.ok).toBe(true);
    const pageEnd = yield* proposal.fit(renderer, SIZE, tall, 32, 5, 4, tallWin);
    if (!pageEnd.ok) {
      throw pageEnd.error;
    }
    expect(pageEnd.value).toEqual({
      rows: ["row-11", "row-12", "row-13", "row-14"],
      empty: false,
      scrollable: true,
      hasAbove: true,
      hasBelow: false,
    });

    // Bounded per-frame cost: a 500-block Unicode proposal measures no more than a 10-block one.
    const askedProposal: Record<number, number> = {};
    for (const blocks of [10, 500]) {
      const counting = yield* useCountingRenderer(SIZE);
      const lazyProp = createProposalLayout();
      const lazyWin: ReplProposalWindow = { first: { line: 0, row: 0 } };
      const text = Array(blocks).fill(BLOCK).join("\n");
      const fitted = yield* lazyProp.fit(counting, SIZE, text, 32, 6, 5, lazyWin);
      if (!fitted.ok) {
        throw fitted.error;
      }
      expect(fitted.value.scrollable).toBe(true);
      expect(fitted.value.rows).toHaveLength(5);
      askedProposal[blocks] = counting.texts();
    }
    expect(askedProposal[500]).toBe(askedProposal[10]);
  });
});
