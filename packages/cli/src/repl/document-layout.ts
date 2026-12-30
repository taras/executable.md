import { Err, Ok } from "effection";
import type { Operation, Result } from "effection";
import type { ReplTerminalSize } from "./terminal.ts";
import { boundaries, moveCaret } from "./caret.ts";
import type { ReplCaret, ReplCaretRange, ReplCaretRow } from "./caret.ts";
import type { ReplCaretKey } from "./components/actions.ts";
import type { ReplDocumentMark } from "./document-mount.ts";
import { markEditorRows, measureCellWidths, ReplFitRefusal } from "./fitting.ts";
import type { ReplEditor, ReplEditorInlineGap, ReplEditorPassageTrigger } from "./fitting.ts";
import { SOURCE_START, sourceLineRuns } from "./presentation-text.ts";
import type { ReplSourceState } from "./presentation-text.ts";
import type { ReplRenderer } from "./renderer.ts";
import { tokenRuns } from "./description.ts";
import type { ReplTokenRun } from "./description.ts";

/** One soft-wrapped row cut of a source line, at offsets into that line. */
interface LineCut {
  readonly from: number;
  readonly length: number;
  readonly indent: number;
}

/** One line's incrementally cut prefix of rows, extended only as far as asked. */
interface LineLayout {
  readonly text: string;
  readonly hanging: number;
  readonly cuts: LineCut[];
  /** Offset in `text` where the next uncut row begins. */
  at: number;
  done: boolean;
}

/** One visible row, by its source line and which of that line's rows it is. */
interface RowPosition {
  readonly line: number;
  readonly row: number;
}

/** Where the document's pane is scrolled to, kept while another view is shown. */
export interface ReplDocumentWindow {
  first: RowPosition;
  /** The caret the window last followed. */
  caret?: ReplCaret;
  /** Whether wheel input holds the window away from that caret. */
  manual?: boolean;
}

/** An inline UI block anchored directly after a passage's final visual row. */
export interface ReplDocumentInline {
  readonly range: ReplCaretRange;
  /** Visual rows the inline block occupies when fully shown. */
  readonly rows: number;
  /** Keep the anchor and its inline block scrolled into view unless manually scrolled. */
  readonly keepVisible?: boolean;
}

/**
 * One line's highlighting in an open document.
 *
 * A fence is drawn in grey and what it holds as plain text, where a draft and a
 * Source reading give both the code colour.
 */
function documentLineRuns(text: string, state: ReplSourceState): readonly ReplTokenRun[] {
  const { runs, next } = sourceLineRuns(text, state);
  if (state.fence === undefined && next.fence === undefined) {
    return runs;
  }
  const held = state.fence !== undefined && next.fence !== undefined;
  return tokenRuns([{ text, token: held ? "source" : "metadata" }]);
}

/** Lines whose gutter carries a bar, or a short edge where lines beside one were deleted. */
export interface ReplLineBar extends ReplDocumentMark {
  readonly token: ReplTokenRun["token"];
}

const BAR_GLYPHS: Readonly<Record<ReplLineBar["kind"], string>> = {
  changed: "▎",
  "deleted-above": "▔",
  "deleted-below": "▁",
};

/** The bar one visible row carries: the first that names its line and stands on this row of it. */
function barAt(
  bars: readonly ReplLineBar[],
  line: number,
  first: boolean,
  last: boolean,
): ReplLineBar | undefined {
  return bars.find(
    ({ from, to, kind }) =>
      from <= line &&
      line <= to &&
      (kind === "changed" || (kind === "deleted-above" ? first : last)),
  );
}

export interface ReplDocumentLayout {
  /** Return the source line-number gutter width, reusing the cached line index. */
  gutterWidth(value: string): number;
  /** Fit the rows the pane shows, scrolling the window to the caret it follows. */
  fit(
    renderer: ReplRenderer,
    size: ReplTerminalSize,
    caret: ReplCaret,
    room: number,
    count: number,
    focused: boolean,
    window: ReplDocumentWindow,
    marked?: ReplCaretRange,
    inline?: ReplDocumentInline,
    /** The passage to place a button over the rows for, without moving any. */
    offered?: ReplCaretRange,
    bars?: readonly ReplLineBar[],
    /** The one-based line whose number is drawn as a fault. */
    fault?: number,
  ): Operation<Result<ReplEditor>>;
  /** Move a caret by one key, over the rows of the last fit. */
  move(renderer: ReplRenderer, caret: ReplCaret, key: ReplCaretKey): Operation<Result<ReplCaret>>;
  /** Scroll the window by rows, and hold it there until the caret moves. */
  scroll(
    renderer: ReplRenderer,
    caret: ReplCaret,
    rows: number,
    window: ReplDocumentWindow,
  ): Operation<Result<void>>;
}

/** Where a scrollable literal conflict proposal is scrolled to. */
export interface ReplProposalWindow {
  first: RowPosition;
}

/** One fitted window of a literal conflict replacement. */
export interface ReplFittedProposal {
  /** Visible wrapped rows (literal text with drawable tabs/CR, no line numbers). */
  readonly rows: readonly string[];
  /** True only when the replacement is the empty string `""` (deleting the passage). */
  readonly empty: boolean;
  /** True when the replacement exceeds `maxNoScroll` visual rows or is scrolled past row 0. */
  readonly scrollable: boolean;
  readonly hasAbove: boolean;
  readonly hasBelow: boolean;
}

/** Lazy viewport fitter for a literal multi-line conflict replacement. */
export interface ReplProposalLayout {
  fit(
    renderer: ReplRenderer,
    size: ReplTerminalSize,
    replacement: string,
    room: number,
    maxNoScroll: number,
    maxWithScroll: number,
    window: ReplProposalWindow,
  ): Operation<Result<ReplFittedProposal>>;
  scroll(
    renderer: ReplRenderer,
    replacement: string,
    rows: number,
    window: ReplProposalWindow,
  ): Operation<Result<void>>;
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const WIDTHS_PER_RENDER = 1024;
const WORDS_PER_RENDER = 8192;
const MAX_GRAPHEME_CACHE = 4096;

function isSinglePrintableAscii(segment: string): boolean {
  if (segment.length !== 1) {
    return false;
  }
  const code = segment.charCodeAt(0);
  return code >= 0x20 && code <= 0x7e;
}

function sameState(one: ReplSourceState, other: ReplSourceState): boolean {
  return (
    one.tag === other.tag &&
    one.comment === other.comment &&
    one.fence?.marker === other.fence?.marker &&
    one.fence?.length === other.fence?.length
  );
}

/** One cell each, as they are measured, where the terminal would draw a replacement character. */
function drawable(text: string): string {
  return text.replaceAll("\t", "→").replaceAll("\r", " ");
}

function isPrintableAsciiRange(text: string, from: number, to: number): boolean {
  for (let at = from; at < to; at += 1) {
    const code = text.charCodeAt(at);
    if (code < 0x20 || code > 0x7e) {
      return false;
    }
  }
  return true;
}

function hangingIndent(text: string, room: number): number {
  const limit = Math.max(0, Math.floor(room / 2));
  let lead = 0;
  while (lead < text.length && lead < limit && /\s/.test(text[lead])) {
    lead += 1;
  }
  return lead;
}

function asciiWordBoundary(text: string, from: number, longest: number): number | undefined {
  let boundary: number | undefined;
  for (let index = 0; index < longest; index += 1) {
    const here = text.charCodeAt(from + index);
    const next = from + index + 1 < text.length ? text.charCodeAt(from + index + 1) : 0x78;
    if (here === 0x20 && next !== 0x20) {
      boundary = index + 1;
    }
  }
  if (boundary === undefined) {
    return undefined;
  }
  for (let index = 0; index < boundary; index += 1) {
    if (text.charCodeAt(from + index) !== 0x20) {
      return boundary;
    }
  }
  return undefined;
}

function wordBoundaryAt(text: string, from: number, longest: number): number | undefined {
  let boundary: number | undefined;
  for (let index = 0; index < longest; index += 1) {
    const here = text[from + index];
    const next = from + index + 1 < text.length ? text[from + index + 1] : "x";
    if (/\s/.test(here) && !/\s/.test(next)) {
      boundary = index + 1;
    }
  }
  if (boundary === undefined) {
    return undefined;
  }
  for (let index = 0; index < boundary; index += 1) {
    if (!/\s/.test(text[from + index])) {
      return boundary;
    }
  }
  return undefined;
}

function wordsIn(text: string): number {
  let parts = 1;
  for (let at = 0; at < text.length; at += 1) {
    if (text.charCodeAt(at) === 0x20) {
      parts += 1;
    }
  }
  return parts;
}

function* measureBatched(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  texts: readonly string[],
): Operation<Result<readonly number[]>> {
  if (texts.length === 0) {
    return Ok([]);
  }
  const answers: number[] = [];
  let from = 0;
  while (from < texts.length) {
    let to = from;
    let carried = 0;
    while (to < texts.length && to - from < WIDTHS_PER_RENDER) {
      const cost = wordsIn(texts[to]);
      if (to > from && carried + cost > WORDS_PER_RENDER) {
        break;
      }
      carried += cost;
      to += 1;
    }
    const batch = yield* measureCellWidths(renderer, size, texts.slice(from, to));
    if (!batch.ok) {
      return batch;
    }
    answers.push(...batch.value);
    from = to;
  }
  return Ok(answers);
}

function* measureGraphemeWidths(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  segments: readonly string[],
  cache: Map<string, number>,
): Operation<Result<readonly number[]>> {
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (const segment of segments) {
    if (!isSinglePrintableAscii(segment) && !cache.has(segment) && !seen.has(segment)) {
      seen.add(segment);
      unknown.push(segment);
    }
  }
  if (unknown.length > 0) {
    const measured = yield* measureBatched(renderer, size, unknown);
    if (!measured.ok) {
      return measured;
    }
    for (const [index, segment] of unknown.entries()) {
      if (cache.size < MAX_GRAPHEME_CACHE) {
        cache.set(segment, measured.value[index]);
      }
    }
    const local = new Map(unknown.map((segment, index) => [segment, measured.value[index]]));
    return Ok(
      segments.map((segment) =>
        isSinglePrintableAscii(segment) ? 1 : (cache.get(segment) ?? local.get(segment) ?? 0),
      ),
    );
  }
  return Ok(
    segments.map((segment) => (isSinglePrintableAscii(segment) ? 1 : (cache.get(segment) ?? 0))),
  );
}

/**
 * Cut one row starting at `from`, matching `fitting.ts`'s engine measurement.
 *
 * Printable ASCII (`0x20..0x7E`) is always 1 cell per code unit and has no
 * multi-codepoint graphemes, so rows whose prefix and following code unit are
 * printable ASCII skip engine renders entirely. Any other row measures only
 * unseen non-ASCII graphemes through the engine over a bounded chunk.
 */
function* cutOneRow(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  text: string,
  from: number,
  rowRoom: number,
  cache: Map<string, number>,
): Operation<Result<number>> {
  const remaining = text.length - from;
  if (
    rowRoom < size.columns &&
    isPrintableAsciiRange(text, from, Math.min(text.length, from + rowRoom + 1))
  ) {
    if (remaining <= rowRoom) {
      return Ok(remaining);
    }
    return Ok(asciiWordBoundary(text, from, rowRoom) ?? rowRoom);
  }
  let span = Math.min(remaining, Math.max(rowRoom * 2, 64));
  while (true) {
    const probeEnd = Math.min(text.length, from + span);
    const lookahead = probeEnd < text.length ? Math.min(text.length, probeEnd + 32) : probeEnd;
    const segments: string[] = [];
    const ends: number[] = [];
    for (const { index, segment } of GRAPHEMES.segment(text.slice(from, lookahead))) {
      const segEnd = index + segment.length;
      if (segEnd > span && probeEnd < text.length) {
        break;
      }
      segments.push(segment);
      ends.push(segEnd);
      if (segEnd >= probeEnd - from) {
        break;
      }
    }
    if (segments.length === 0 && span < remaining) {
      span = Math.min(remaining, span * 2);
      continue;
    }
    const measured = yield* measureGraphemeWidths(renderer, size, segments, cache);
    if (!measured.ok) {
      return measured;
    }
    let width = 0;
    let longest = 0;
    let overflowed = false;
    for (let index = 0; index < segments.length; index += 1) {
      const nextWidth = width + measured.value[index];
      if (nextWidth > rowRoom) {
        overflowed = true;
        break;
      }
      width = nextWidth;
      longest = ends[index];
    }
    if (!overflowed) {
      if (from + longest >= text.length) {
        return Ok(longest);
      }
      if (span < remaining) {
        span = Math.min(remaining, span * 2);
        continue;
      }
    }
    if (longest === 0) {
      return Err(
        new ReplFitRefusal(
          `${rowRoom} columns hold no grapheme of ${JSON.stringify(segments[0] ?? text[from] ?? "")}`,
        ),
      );
    }
    return Ok(
      from + longest === text.length ? longest : (wordBoundaryAt(text, from, longest) ?? longest),
    );
  }
}

function caretRowOfCuts(cuts: readonly LineCut[], offset: number, backward = false): number {
  let at = 0;
  let end = cuts.length;
  while (at + 1 < end) {
    const middle = Math.floor((at + end) / 2);
    if (cuts[middle].from <= offset) {
      at = middle;
    } else {
      end = middle;
    }
  }
  const previous = cuts[at - 1];
  return backward && previous !== undefined && previous.from + previous.length === offset
    ? at - 1
    : at;
}

/** How many leading cuts of `before` remain valid after editing to `after`. */
function reusablePrefixCount(before: LineLayout, after: string): number {
  const shared = Math.min(before.text.length, after.length);
  let prefix = 0;
  while (prefix < shared && before.text.charCodeAt(prefix) === after.charCodeAt(prefix)) {
    prefix += 1;
  }
  let low = 0;
  let high = before.cuts.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const cut = before.cuts[middle];
    if (cut.from + cut.length < prefix) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  // Drop two rows before the edit point so word-boundary lookahead, hanging
  // indent and wide/combining boundaries around the edit are always recut.
  return Math.max(0, low - 2);
}

/** A document's lines, where each starts, and what its highlighting starts from. */
interface SourceIndex {
  readonly value: string;
  readonly lines: readonly string[];
  readonly starts: readonly number[];
  /** Known from the first line down to the last one shown. */
  readonly states: ReplSourceState[];
  /** A changed line that shares a prefix with a previous line (edit, split or join). */
  readonly edited?: { readonly before: string; readonly after: string };
}

function indexSource(value: string, held: SourceIndex | undefined): SourceIndex {
  const lines = value.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  if (held === undefined) {
    return { value, lines, starts, states: [SOURCE_START] };
  }
  const shared = Math.min(lines.length, held.lines.length);
  let first = 0;
  while (first < shared && lines[first] === held.lines[first]) {
    first += 1;
  }
  let tail = 0;
  while (
    tail < shared - first &&
    lines[lines.length - 1 - tail] === held.lines[held.lines.length - 1 - tail]
  ) {
    tail += 1;
  }
  const states = held.states.slice(0, first + 1);
  const before = held.lines.length - tail;
  const after = lines.length - tail;
  const edited =
    (before === first + 1 && after === first + 1) ||
    (before === first + 1 && after === first + 2) ||
    (before === first + 2 && after === first + 1)
      ? { edited: { before: held.lines[first], after: lines[first] } }
      : {};
  if (held.states.length <= before) {
    return { value, lines, starts, states, ...edited };
  }
  while (states.length <= after) {
    states.push(sourceLineRuns(lines[states.length - 1], states[states.length - 1]).next);
  }
  // The lines below the edit read as they did when they still start alike.
  return {
    value,
    lines,
    starts,
    states: sameState(states[after], held.states[before])
      ? states.concat(held.states.slice(before + 1))
      : states,
    ...edited,
  };
}

function lineAt(starts: readonly number[], offset: number): number {
  let at = 0;
  let end = starts.length;
  while (at + 1 < end) {
    const middle = Math.floor((at + end) / 2);
    if (starts[middle] <= offset) {
      at = middle;
    } else {
      end = middle;
    }
  }
  return at;
}

/**
 * Lay out a soft-wrapped document by the rows its pane shows.
 *
 * Each line is cut lazily only as far as the visible window or caret asks for,
 * and caret stops are measured only for the rows shown or navigated, so long
 * documents and long single lines stay proportional to the viewport.
 */
export function createDocumentLayout(): ReplDocumentLayout {
  let source: SourceIndex | undefined;
  let at = { columns: 0, rows: 0, room: 1, count: 1 };
  let lastInline: ReplDocumentInline | undefined;
  // The lines of the last fit, and the ones asked for since.
  let held = new Map<string, LineLayout>();
  let used = new Map<string, LineLayout>();
  const graphemeWidths = new Map<string, number>();
  let lastHighlight:
    | {
        readonly text: string;
        readonly state: ReplSourceState;
        readonly runs: readonly ReplTokenRun[];
      }
    | undefined;

  function indexed(value: string): SourceIndex {
    if (source?.value !== value) {
      source = indexSource(value, source);
    }
    return source;
  }

  function cutRoom(): number {
    return Math.max(1, at.room - 1);
  }

  function layoutOf(index: SourceIndex, line: number): LineLayout {
    const text = index.lines[line];
    const kept = used.get(text) ?? held.get(text);
    if (kept !== undefined) {
      used.set(text, kept);
      return kept;
    }
    let created: LineLayout;
    if (text.length === 0) {
      created = {
        text,
        hanging: 0,
        cuts: [{ from: 0, length: 0, indent: 0 }],
        at: 0,
        done: true,
      };
    } else {
      const room = cutRoom();
      const hanging = hangingIndent(text, room);
      const edited = index.edited;
      const before =
        edited !== undefined && edited.after === text
          ? (used.get(edited.before) ?? held.get(edited.before))
          : undefined;
      if (before !== undefined && before.hanging === hanging && before.cuts.length > 0) {
        const count = reusablePrefixCount(before, text);
        const cuts = before.cuts.slice(0, count);
        const last = cuts.at(-1);
        created = {
          text,
          hanging,
          cuts,
          at: last === undefined ? 0 : last.from + last.length,
          done: false,
        };
      } else {
        created = { text, hanging, cuts: [], at: 0, done: false };
      }
    }
    used.set(text, created);
    return created;
  }

  function* cutMore(
    renderer: ReplRenderer,
    layout: LineLayout,
    stop: (current: LineLayout) => boolean,
  ): Operation<Result<LineLayout>> {
    const room = cutRoom();
    while (!layout.done && !stop(layout)) {
      const from = layout.at;
      const indent = from > 0 ? layout.hanging : 0;
      const rowRoom = room - indent;
      const length = yield* cutOneRow(renderer, at, layout.text, from, rowRoom, graphemeWidths);
      if (!length.ok) {
        return length;
      }
      layout.cuts.push({ from, length: length.value, indent });
      layout.at = from + length.value;
      if (layout.at >= layout.text.length) {
        layout.done = true;
      }
    }
    return Ok(layout);
  }

  function ensureLineRows(
    renderer: ReplRenderer,
    index: SourceIndex,
    line: number,
    needed: number,
  ): Operation<Result<LineLayout>> {
    return cutMore(renderer, layoutOf(index, line), (one) => one.cuts.length >= needed);
  }

  function ensureLineOffset(
    renderer: ReplRenderer,
    index: SourceIndex,
    line: number,
    offset: number,
  ): Operation<Result<LineLayout>> {
    return cutMore(renderer, layoutOf(index, line), (one) => one.at > offset);
  }

  function ensureLineComplete(
    renderer: ReplRenderer,
    index: SourceIndex,
    line: number,
  ): Operation<Result<LineLayout>> {
    return cutMore(renderer, layoutOf(index, line), () => false);
  }

  function* stopsOf(
    renderer: ReplRenderer,
    text: string,
    indent: number,
  ): Operation<Result<ReplCaretRow>> {
    if (isPrintableAsciiRange(text, 0, text.length)) {
      const stops = Array.from({ length: text.length + 1 }, (_, offset) => ({
        offset,
        column: indent + offset,
      }));
      return Ok({ stops });
    }
    const offsets = boundaries(text);
    const segments = offsets.slice(1).map((end, index) => text.slice(offsets[index], end));
    const measured = yield* measureGraphemeWidths(renderer, at, segments, graphemeWidths);
    if (!measured.ok) {
      return measured;
    }
    let column = indent;
    const stops = [{ offset: 0, column }];
    for (let index = 0; index < segments.length; index += 1) {
      column += measured.value[index];
      stops.push({ offset: offsets[index + 1], column });
    }
    return Ok({ stops });
  }

  /** Up to `count` rows from one position down. */
  function* below(
    renderer: ReplRenderer,
    index: SourceIndex,
    first: RowPosition,
    count: number,
  ): Operation<Result<readonly RowPosition[]>> {
    const found: RowPosition[] = [];
    let { line, row } = first;
    while (found.length < count && line < index.lines.length) {
      const own = yield* ensureLineRows(renderer, index, line, row + (count - found.length));
      if (!own.ok) {
        return own;
      }
      for (; row < own.value.cuts.length && found.length < count; row += 1) {
        found.push({ line, row });
      }
      line += 1;
      row = 0;
    }
    return Ok(found);
  }

  /** The position a number of rows above another, or the first one. */
  function* above(
    renderer: ReplRenderer,
    index: SourceIndex,
    from: RowPosition,
    count: number,
  ): Operation<Result<RowPosition>> {
    let { line, row } = from;
    let left = count;
    while (left > row && line > 0) {
      left -= row + 1;
      line -= 1;
      const own = yield* ensureLineComplete(renderer, index, line);
      if (!own.ok) {
        return own;
      }
      row = own.value.cuts.length - 1;
    }
    return Ok({ line, row: Math.max(0, row - left) });
  }

  function* caretPosition(
    renderer: ReplRenderer,
    index: SourceIndex,
    caret: ReplCaret,
  ): Operation<Result<RowPosition>> {
    const line = lineAt(index.starts, caret.offset);
    const offset = caret.offset - index.starts[line];
    const fitted = yield* ensureLineOffset(renderer, index, line, offset);
    return fitted.ok
      ? Ok({
          line,
          row: caretRowOfCuts(fitted.value.cuts, offset, caret.backward),
        })
      : fitted;
  }

  interface SettledWindow {
    readonly shown: readonly RowPosition[];
    readonly inlineGap?: ReplEditorInlineGap;
  }

  function comparePosition(one: RowPosition, other: RowPosition): number {
    return one.line !== other.line ? one.line - other.line : one.row - other.row;
  }

  function anchorEndOf(
    text: string,
    range: ReplCaretRange,
  ): { readonly offset: number; readonly backward: boolean } {
    const from = Math.max(0, Math.min(text.length, range.from));
    const to = Math.max(from, Math.min(text.length, range.to));
    const offset = to > from && text[to - 1] === "\n" ? to - 1 : to;
    return { offset, backward: to > from };
  }

  /** Locate the visible row that ends a passage without measuring offscreen lines. */
  function findAnchorIndex(
    index: SourceIndex,
    shown: readonly RowPosition[],
    endOffset: number,
    backward: boolean,
  ): number {
    if (shown.length === 0) {
      return -1;
    }
    const anchorLine = lineAt(index.starts, endOffset);
    if (anchorLine < shown[0].line || anchorLine > shown[shown.length - 1].line) {
      return -1;
    }
    let firstIdx = -1;
    let lastIdx = -1;
    for (let i = 0; i < shown.length; i += 1) {
      if (shown[i].line === anchorLine) {
        if (firstIdx < 0) {
          firstIdx = i;
        }
        lastIdx = i;
      }
    }
    if (firstIdx < 0) {
      return -1;
    }
    const own = layoutOf(index, anchorLine);
    const localOffset = endOffset - index.starts[anchorLine];
    const firstRow = shown[firstIdx].row;
    const firstCut = own.cuts[firstRow];
    if (
      firstRow > 0 &&
      (localOffset < firstCut.from || (localOffset === firstCut.from && backward))
    ) {
      return -1;
    }
    const lastRow = shown[lastIdx].row;
    const lastCut = own.cuts[lastRow];
    const lastEnd = lastCut.from + lastCut.length;
    if (
      (!own.done || lastRow + 1 < own.cuts.length) &&
      (localOffset > lastEnd || (localOffset === lastEnd && !backward))
    ) {
      return -1;
    }
    for (let i = firstIdx; i <= lastIdx; i += 1) {
      const nextCut = own.cuts[shown[i].row + 1];
      if (
        nextCut === undefined ||
        localOffset < nextCut.from ||
        (localOffset === nextCut.from && backward)
      ) {
        return i;
      }
    }
    return -1;
  }

  /** The row a passage's button covers, or none while the passage is out of view. */
  function triggerFor(
    index: SourceIndex,
    shown: readonly RowPosition[],
    range: ReplCaretRange,
  ): ReplEditorPassageTrigger | undefined {
    const end = anchorEndOf(index.value, range);
    const last = findAnchorIndex(index, shown, end.offset, end.backward);
    if (last >= 0) {
      return last + 1 < at.count
        ? { row: last + 1, trailing: false }
        : { row: last, trailing: true };
    }
    const bottom = shown[shown.length - 1];
    if (bottom === undefined) {
      return undefined;
    }
    const cut = layoutOf(index, bottom.line).cuts[bottom.row];
    const bottomTo = index.starts[bottom.line] + cut.from + cut.length;
    return end.offset >= bottomTo && range.from <= bottomTo
      ? { row: shown.length - 1, trailing: true }
      : undefined;
  }

  /** Keep the window full, accounting for any visible inline passage rows. */
  function* settleWithInline(
    renderer: ReplRenderer,
    index: SourceIndex,
    first: RowPosition,
    inline: ReplDocumentInline | undefined,
  ): Operation<Result<SettledWindow>> {
    const raw = yield* below(renderer, index, first, at.count);
    if (!raw.ok) {
      return raw;
    }
    if (inline === undefined || inline.rows <= 0) {
      if (raw.value.length === at.count || (first.line === 0 && first.row === 0)) {
        return Ok({ shown: raw.value });
      }
      const start = yield* above(renderer, index, first, at.count - raw.value.length);
      if (!start.ok) {
        return start;
      }
      const filled = yield* below(renderer, index, start.value, at.count);
      return filled.ok ? Ok({ shown: filled.value }) : filled;
    }
    const end = anchorEndOf(index.value, inline.range);
    let rows = raw.value;
    let afterRow = findAnchorIndex(index, rows, end.offset, end.backward);
    let inlineRows =
      afterRow >= 0 ? Math.min(inline.rows, Math.max(0, at.count - (afterRow + 1))) : 0;
    if (rows.length + inlineRows < at.count && (first.line > 0 || first.row > 0)) {
      const deficit = at.count - (rows.length + inlineRows);
      const start = yield* above(renderer, index, first, deficit);
      if (!start.ok) {
        return start;
      }
      const filled = yield* below(renderer, index, start.value, at.count);
      if (!filled.ok) {
        return filled;
      }
      rows = filled.value;
      afterRow = findAnchorIndex(index, rows, end.offset, end.backward);
      inlineRows =
        afterRow >= 0 ? Math.min(inline.rows, Math.max(0, at.count - (afterRow + 1))) : 0;
    }
    const kept = inlineRows > 0 ? rows.slice(0, Math.max(1, at.count - inlineRows)) : rows;
    return Ok({
      shown: kept,
      ...(afterRow >= 0 && inlineRows > 0 ? { inlineGap: { afterRow, rows: inlineRows } } : {}),
    });
  }

  /** The visible rows, once the window has followed a caret it is not held away from. */
  function* follow(
    renderer: ReplRenderer,
    index: SourceIndex,
    caret: ReplCaret,
    window: ReplDocumentWindow,
    inline: ReplDocumentInline | undefined,
  ): Operation<Result<SettledWindow>> {
    const line = Math.min(window.first.line, index.lines.length - 1);
    const own = yield* ensureLineRows(renderer, index, line, window.first.row + 1);
    if (!own.ok) {
      return own;
    }
    let first = { line, row: Math.min(window.first.row, own.value.cuts.length - 1) };
    const still = window.caret?.value === caret.value && window.caret.offset === caret.offset;
    window.manual = window.manual === true && still;
    window.caret = caret;
    let caretPos: RowPosition | undefined;
    if (!window.manual) {
      const found = yield* caretPosition(renderer, index, caret);
      if (!found.ok) {
        return found;
      }
      caretPos = found.value;
      if (comparePosition(caretPos, first) < 0) {
        first = caretPos;
      } else {
        const lowest = yield* above(renderer, index, caretPos, at.count - 1);
        if (!lowest.ok) {
          return lowest;
        }
        if (comparePosition(lowest.value, first) > 0) {
          first = lowest.value;
        }
      }
      if (inline !== undefined && inline.rows > 0 && inline.keepVisible === true) {
        const end = anchorEndOf(index.value, inline.range);
        const anchor = yield* caretPosition(renderer, index, {
          value: index.value,
          offset: end.offset,
          ...(end.backward ? { backward: true } : {}),
        });
        if (!anchor.ok) {
          return anchor;
        }
        if (comparePosition(anchor.value, first) < 0) {
          first = anchor.value;
        } else {
          const maxAbove = Math.max(0, at.count - 1 - inline.rows);
          const needed = yield* above(renderer, index, anchor.value, maxAbove);
          if (!needed.ok) {
            return needed;
          }
          if (comparePosition(needed.value, first) > 0) {
            first = needed.value;
          }
        }
      }
    }
    let settled = yield* settleWithInline(renderer, index, first, inline);
    if (!settled.ok) {
      return settled;
    }
    if (
      !window.manual &&
      caretPos !== undefined &&
      inline !== undefined &&
      inline.rows > 0 &&
      inline.keepVisible !== true &&
      settled.value.inlineGap !== undefined &&
      !settled.value.shown.some((one) => one.line === caretPos.line && one.row === caretPos.row)
    ) {
      const raw = yield* below(renderer, index, settled.value.shown[0], at.count);
      if (!raw.ok) {
        return raw;
      }
      const rawIdx = raw.value.findIndex(
        (one) => one.line === caretPos.line && one.row === caretPos.row,
      );
      if (rawIdx >= 0) {
        const overflow = rawIdx + settled.value.inlineGap.rows - (at.count - 1);
        if (overflow > 0) {
          const shifted = yield* below(renderer, index, settled.value.shown[0], overflow + 1);
          if (!shifted.ok) {
            return shifted;
          }
          settled = yield* settleWithInline(
            renderer,
            index,
            shifted.value[shifted.value.length - 1],
            inline,
          );
          if (!settled.ok) {
            return settled;
          }
        }
      }
    }
    window.first = settled.value.shown[0];
    return settled;
  }

  interface MeasuredCaretRow {
    readonly from: number;
    readonly text: string;
    readonly indent: number;
    readonly caret: ReplCaretRow;
  }

  /** One visible row's stops, at offsets into the document. */
  function* rowsAt(
    renderer: ReplRenderer,
    index: SourceIndex,
    positions: readonly RowPosition[],
  ): Operation<Result<readonly MeasuredCaretRow[]>> {
    const rows: MeasuredCaretRow[] = [];
    for (const { line, row } of positions) {
      const own = yield* ensureLineRows(renderer, index, line, row + 1);
      if (!own.ok) {
        return own;
      }
      const cut = own.value.cuts[row];
      const text = own.value.text.slice(cut.from, cut.from + cut.length);
      const localStops = yield* stopsOf(renderer, text, cut.indent);
      if (!localStops.ok) {
        return localStops;
      }
      const start = index.starts[line] + cut.from;
      const stops = localStops.value.stops.map(({ offset, column }) => ({
        offset: start + offset,
        column,
      }));
      rows.push({ from: cut.from, text, indent: cut.indent, caret: { stops } });
    }
    return Ok(rows);
  }

  function highlightFor(text: string, state: ReplSourceState): readonly ReplTokenRun[] {
    if (
      lastHighlight !== undefined &&
      lastHighlight.text === text &&
      sameState(lastHighlight.state, state)
    ) {
      return lastHighlight.runs;
    }
    const runs = documentLineRuns(text, state);
    lastHighlight = { text, state, runs };
    return runs;
  }

  return {
    gutterWidth(value) {
      const index = indexed(value);
      return Math.max(2, String(index.lines.length).length) + 1;
    },
    *fit(
      renderer,
      size,
      caret,
      room,
      count,
      focused,
      window,
      marked,
      inline,
      offered,
      bars,
      fault,
    ) {
      const index = indexed(caret.value);
      const digits = Math.max(2, String(index.lines.length).length);
      const gutter = digits + 1;
      const next = { ...size, room: Math.max(1, room - gutter), count };
      if (next.room !== at.room || next.columns !== at.columns || next.rows !== at.rows) {
        held = new Map();
        used = new Map();
        if (next.columns !== at.columns || next.rows !== at.rows) {
          graphemeWidths.clear();
        }
      }
      at = next;
      lastInline = inline;
      const followed = yield* follow(renderer, index, caret, window, inline);
      if (!followed.ok) {
        return followed;
      }
      const { shown, inlineGap } = followed.value;
      const passageTrigger = offered === undefined ? undefined : triggerFor(index, shown, offered);
      const found = yield* rowsAt(renderer, index, shown);
      if (!found.ok) {
        return found;
      }
      const rows = found.value.map((one) => ({ ...one, text: drawable(one.text) }));
      const position = yield* caretPosition(renderer, index, caret);
      if (!position.ok) {
        return position;
      }
      const { states } = index;
      let lineRuns: readonly ReplTokenRun[] = [];
      let runIndex = 0;
      let runOffset = 0;
      const display = shown.map(({ line }, position) => {
        while (states.length <= line) {
          states.push(
            sourceLineRuns(index.lines[states.length - 1], states[states.length - 1]).next,
          );
        }
        if (position === 0 || shown[position - 1].line !== line) {
          lineRuns = highlightFor(index.lines[line], states[line]);
          runIndex = 0;
          runOffset = 0;
        }
        const { from, text, indent } = rows[position];
        const to = from + text.length;
        // Advance one cursor through consecutive slices of the same line.
        while (runIndex < lineRuns.length && runOffset + lineRuns[runIndex].text.length <= from) {
          runOffset += lineRuns[runIndex].text.length;
          runIndex += 1;
        }
        const parts: { readonly text: string; readonly token: ReplTokenRun["token"] }[] = [
          { text: " ".repeat(indent), token: "source" },
        ];
        let cursor = runIndex;
        let offset = runOffset;
        while (cursor < lineRuns.length && offset < to) {
          const run = lineRuns[cursor];
          const start = Math.max(offset, from);
          const end = Math.min(offset + run.text.length, to);
          if (end > start) {
            parts.push({
              text: drawable(run.text.slice(start - offset, end - offset)),
              token: run.token,
            });
          }
          offset += run.text.length;
          cursor += 1;
        }
        return {
          text: " ".repeat(indent) + text,
          runs: tokenRuns(parts),
        };
      });
      const active = shown.findIndex(
        ({ line, row }) => line === position.value.line && row === position.value.row,
      );
      const stops = rows.map((one) => one.caret);
      markEditorRows(
        display,
        rows,
        stops,
        caret,
        focused && active >= 0 ? active : undefined,
        marked,
      );
      held = used;
      used = new Map();
      return Ok({
        caret,
        rows: stops,
        display: display.map((one, position) => {
          const { line, row } = shown[position];
          const number = (row === 0 ? String(line + 1) : "").padStart(digits);
          const bar = barAt(bars ?? [], line + 1, row === 0, shown[position + 1]?.line !== line);
          const edge = bar === undefined ? " " : BAR_GLYPHS[bar.kind];
          return {
            text: number + edge + one.text,
            runs: tokenRuns([
              { text: number, token: line + 1 === fault ? "failed-outcome" : "metadata" },
              { text: edge, token: bar?.token ?? "metadata" },
              ...one.runs,
            ]),
          };
        }),
        active,
        left: -gutter,
        ...(inlineGap === undefined ? {} : { inlineGap }),
        ...(passageTrigger === undefined ? {} : { passageTrigger }),
      });
    },
    *move(renderer, caret, key) {
      if (key === "ArrowLeft" || key === "ArrowRight") {
        return Ok(moveCaret(caret, key, []));
      }
      const index = indexed(caret.value);
      const found = yield* caretPosition(renderer, index, caret);
      if (!found.ok) {
        return found;
      }
      const { line, row } = found.value;
      const before =
        row > 0 || line > 0 ? yield* above(renderer, index, found.value, 1) : undefined;
      if (before !== undefined && !before.ok) {
        return before;
      }
      const after = yield* below(renderer, index, { line, row }, 2);
      if (!after.ok) {
        return after;
      }
      const rows = yield* rowsAt(renderer, index, [
        ...(before === undefined ? [] : [before.value]),
        ...after.value,
      ]);
      return rows.ok
        ? Ok(
            moveCaret(
              caret,
              key,
              rows.value.map((one) => one.caret),
            ),
          )
        : rows;
    },
    *scroll(renderer, caret, rows, window) {
      const index = indexed(caret.value);
      // An edit earlier in the same burst is followed before the wheel holds the window.
      const shown = yield* follow(renderer, index, caret, window, lastInline);
      if (!shown.ok) {
        return shown;
      }
      let first = window.first;
      if (rows < 0) {
        const up = yield* above(renderer, index, first, -rows);
        if (!up.ok) {
          return up;
        }
        first = up.value;
      } else {
        const down = yield* below(renderer, index, first, rows + 1);
        if (!down.ok) {
          return down;
        }
        first = down.value[down.value.length - 1];
      }
      const settled = yield* settleWithInline(renderer, index, first, lastInline);
      if (!settled.ok) {
        return settled;
      }
      window.first = settled.value.shown[0];
      window.manual = true;
      return Ok();
    },
  };
}

/**
 * Lay out a literal conflict replacement lazily by its visible proposal rows.
 *
 * Preserves leading, trailing, and blank lines verbatim with zero synthetic
 * hanging indent on wrapped continuations, and measures only the rows currently
 * visible (plus one lookahead row) so tall proposals stay O(viewport) per frame.
 */
export function createProposalLayout(): ReplProposalLayout {
  let cachedValue: string | undefined;
  let cachedLines: readonly string[] = [""];
  let at = { columns: 0, rows: 0, room: 1, count: 1 };
  let held = new Map<string, LineLayout>();
  let used = new Map<string, LineLayout>();
  const graphemeWidths = new Map<string, number>();

  function linesOf(value: string): readonly string[] {
    if (cachedValue !== value) {
      cachedValue = value;
      cachedLines = value.split("\n");
    }
    return cachedLines;
  }

  function layoutOf(lines: readonly string[], line: number): LineLayout {
    const text = lines[line];
    const kept = used.get(text) ?? held.get(text);
    if (kept !== undefined) {
      used.set(text, kept);
      return kept;
    }
    const created: LineLayout =
      text.length === 0
        ? { text, hanging: 0, cuts: [{ from: 0, length: 0, indent: 0 }], at: 0, done: true }
        : { text, hanging: 0, cuts: [], at: 0, done: false };
    used.set(text, created);
    return created;
  }

  function* cutMore(
    renderer: ReplRenderer,
    layout: LineLayout,
    stop: (current: LineLayout) => boolean,
  ): Operation<Result<LineLayout>> {
    const room = Math.max(1, at.room);
    while (!layout.done && !stop(layout)) {
      const from = layout.at;
      const length = yield* cutOneRow(renderer, at, layout.text, from, room, graphemeWidths);
      if (!length.ok) {
        return length;
      }
      layout.cuts.push({ from, length: length.value, indent: 0 });
      layout.at = from + length.value;
      if (layout.at >= layout.text.length) {
        layout.done = true;
      }
    }
    return Ok(layout);
  }

  function ensureLineRows(
    renderer: ReplRenderer,
    lines: readonly string[],
    line: number,
    needed: number,
  ): Operation<Result<LineLayout>> {
    return cutMore(renderer, layoutOf(lines, line), (one) => one.cuts.length >= needed);
  }

  function ensureLineComplete(
    renderer: ReplRenderer,
    lines: readonly string[],
    line: number,
  ): Operation<Result<LineLayout>> {
    return cutMore(renderer, layoutOf(lines, line), () => false);
  }

  function* below(
    renderer: ReplRenderer,
    lines: readonly string[],
    first: RowPosition,
    count: number,
  ): Operation<Result<readonly RowPosition[]>> {
    const found: RowPosition[] = [];
    let { line, row } = first;
    while (found.length < count && line < lines.length) {
      const own = yield* ensureLineRows(renderer, lines, line, row + (count - found.length));
      if (!own.ok) {
        return own;
      }
      for (; row < own.value.cuts.length && found.length < count; row += 1) {
        found.push({ line, row });
      }
      line += 1;
      row = 0;
    }
    return Ok(found);
  }

  function* above(
    renderer: ReplRenderer,
    lines: readonly string[],
    from: RowPosition,
    count: number,
  ): Operation<Result<RowPosition>> {
    let { line, row } = from;
    let left = count;
    while (left > row && line > 0) {
      left -= row + 1;
      line -= 1;
      const own = yield* ensureLineComplete(renderer, lines, line);
      if (!own.ok) {
        return own;
      }
      row = own.value.cuts.length - 1;
    }
    return Ok({ line, row: Math.max(0, row - left) });
  }

  function* sliceText(
    renderer: ReplRenderer,
    lines: readonly string[],
    positions: readonly RowPosition[],
  ): Operation<Result<readonly string[]>> {
    const rows: string[] = [];
    for (const { line, row } of positions) {
      const own = yield* ensureLineRows(renderer, lines, line, row + 1);
      if (!own.ok) {
        return own;
      }
      const cut = own.value.cuts[row];
      rows.push(drawable(own.value.text.slice(cut.from, cut.from + cut.length)));
    }
    return Ok(rows);
  }

  function* clampFirst(
    renderer: ReplRenderer,
    lines: readonly string[],
    first: RowPosition,
  ): Operation<Result<RowPosition>> {
    const line = Math.max(0, Math.min(first.line, lines.length - 1));
    const own = yield* ensureLineRows(renderer, lines, line, Math.max(1, first.row + 1));
    if (!own.ok) {
      return own;
    }
    return Ok({ line, row: Math.max(0, Math.min(first.row, own.value.cuts.length - 1)) });
  }

  function* settle(
    renderer: ReplRenderer,
    lines: readonly string[],
    first: RowPosition,
    count: number,
  ): Operation<Result<readonly RowPosition[]>> {
    const probe = yield* below(renderer, lines, first, count + 1);
    if (!probe.ok || probe.value.length >= count || (first.line === 0 && first.row === 0)) {
      return probe;
    }
    const start = yield* above(renderer, lines, first, count - probe.value.length);
    if (!start.ok) {
      return start;
    }
    return yield* below(renderer, lines, start.value, count + 1);
  }

  return {
    *fit(renderer, size, replacement, room, maxNoScroll, maxWithScroll, window) {
      const next = {
        ...size,
        room: Math.max(1, room),
        count: Math.max(1, maxWithScroll),
      };
      if (next.room !== at.room || next.columns !== at.columns || next.rows !== at.rows) {
        held = new Map();
        used = new Map();
        if (next.columns !== at.columns || next.rows !== at.rows) {
          graphemeWidths.clear();
        }
      }
      at = next;
      if (replacement === "") {
        window.first = { line: 0, row: 0 };
        held = used;
        used = new Map();
        return Ok({
          rows: [],
          empty: true,
          scrollable: false,
          hasAbove: false,
          hasBelow: false,
        });
      }
      const lines = linesOf(replacement);
      const clamped = yield* clampFirst(renderer, lines, window.first);
      if (!clamped.ok) {
        return clamped;
      }
      const first = clamped.value;
      const noScrollLimit = Math.max(1, maxNoScroll);
      if (first.line === 0 && first.row === 0) {
        const probe = yield* below(renderer, lines, first, noScrollLimit + 1);
        if (!probe.ok) {
          return probe;
        }
        if (probe.value.length <= noScrollLimit) {
          const rows = yield* sliceText(renderer, lines, probe.value);
          if (!rows.ok) {
            return rows;
          }
          window.first = first;
          held = used;
          used = new Map();
          return Ok({
            rows: rows.value,
            empty: false,
            scrollable: false,
            hasAbove: false,
            hasBelow: false,
          });
        }
      }
      const limit = Math.max(1, maxWithScroll);
      const settled = yield* settle(renderer, lines, first, limit);
      if (!settled.ok) {
        return settled;
      }
      const start = settled.value[0] ?? { line: 0, row: 0 };
      window.first = start;
      const shown = settled.value.slice(0, limit);
      const rows = yield* sliceText(renderer, lines, shown);
      if (!rows.ok) {
        return rows;
      }
      held = used;
      used = new Map();
      return Ok({
        rows: rows.value,
        empty: false,
        scrollable: true,
        hasAbove: start.line > 0 || start.row > 0,
        hasBelow: settled.value.length > limit,
      });
    },
    *scroll(renderer, replacement, rows, window) {
      if (replacement === "") {
        window.first = { line: 0, row: 0 };
        return Ok();
      }
      const lines = linesOf(replacement);
      const clamped = yield* clampFirst(renderer, lines, window.first);
      if (!clamped.ok) {
        return clamped;
      }
      let first = clamped.value;
      if (rows < 0) {
        const up = yield* above(renderer, lines, first, -rows);
        if (!up.ok) {
          return up;
        }
        first = up.value;
      } else {
        const down = yield* below(renderer, lines, first, rows + 1);
        if (!down.ok) {
          return down;
        }
        first = down.value[down.value.length - 1] ?? first;
      }
      const settled = yield* settle(renderer, lines, first, at.count);
      if (!settled.ok) {
        return settled;
      }
      window.first = settled.value[0] ?? { line: 0, row: 0 };
      held = used;
      used = new Map();
      return Ok();
    },
  };
}
