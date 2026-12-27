import type { ReplCaretKey } from "./components/actions.ts";

export interface ReplCaret {
  readonly value: string;
  readonly offset: number;
  readonly anchor?: number;
  readonly column?: number;
  readonly backward?: true;
}

export interface ReplCaretRange {
  readonly from: number;
  readonly to: number;
}

export interface ReplCaretRow {
  readonly stops: readonly { readonly offset: number; readonly column: number }[];
}

const MASK = "•";

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function boundaries(value: string): readonly number[] {
  return [...GRAPHEMES.segment(value)].map((one) => one.index).concat(value.length);
}

/**
 * The grapheme holding one offset inside the value.
 *
 * A grapheme never crosses a line feed, so only the offset's own line is
 * segmented: the segmenter copies whatever text it is given.
 */
function graphemeAt(value: string, raw: number): ReplCaretRange {
  const at = Math.trunc(raw);
  const start = at === 0 ? 0 : value.lastIndexOf("\n", at - 1) + 1;
  const end = value.indexOf("\n", at);
  const line = value.slice(start, end < 0 ? value.length : end + 1);
  const segment = GRAPHEMES.segment(line).containing(at - start);
  if (segment === undefined) {
    return { from: at, to: at };
  }
  let from = segment.index;
  let to = from + segment.segment.length;
  // Bun can include the preceding grapheme at an emoji boundary. Iteration
  // resolves that small segment without scanning the line.
  for (const one of GRAPHEMES.segment(segment.segment)) {
    const boundary = segment.index + one.index;
    if (start + boundary > at) {
      to = boundary;
      break;
    }
    from = boundary;
  }
  return { from: start + from, to: start + to };
}

function snapOffset(value: string, raw: number): number {
  if (raw >= value.length) {
    return value.length;
  }
  return raw > 0 ? graphemeAt(value, raw).from : 0;
}

/** The grapheme boundary before an offset, or the start of the value. */
function boundaryBefore(value: string, offset: number): number {
  return offset > 0 ? graphemeAt(value, offset - 1).from : 0;
}

/** The grapheme boundary after an offset, or the end of the value. */
function boundaryAfter(value: string, offset: number): number {
  return offset < value.length ? graphemeAt(value, offset).to : value.length;
}

export function selectionRange(caret: ReplCaret): ReplCaretRange | undefined {
  if (caret.anchor === undefined || caret.anchor === caret.offset) {
    return undefined;
  }
  return caret.anchor < caret.offset
    ? { from: caret.anchor, to: caret.offset }
    : { from: caret.offset, to: caret.anchor };
}

export function selectedText(caret: ReplCaret): string {
  const range = selectionRange(caret);
  return range === undefined ? "" : caret.value.slice(range.from, range.to);
}

export function caretFor(value: string, held: ReplCaret | undefined): ReplCaret {
  if (held === undefined || held.value !== value) {
    return { value, offset: value.length };
  }
  const offset = snapOffset(value, held.offset);
  const anchor = held.anchor === undefined ? undefined : snapOffset(value, held.anchor);
  const { anchor: _ignored, ...rest } = held;
  return anchor !== undefined && anchor !== offset
    ? { ...rest, offset, anchor }
    : { ...rest, offset };
}

/** What a caret over hidden text shows: one dot for each character, at the same place. */
export function maskedCaret({ value, offset }: ReplCaret): ReplCaret {
  return {
    value: MASK.repeat(boundaries(value).length - 1),
    offset: boundaries(value).filter((at) => at < offset).length,
  };
}

/** A caret moved over what {@link maskedCaret} shows, as a caret over the hidden text. */
export function unmaskedCaret(value: string, masked: ReplCaret): ReplCaret {
  return { value, offset: boundaries(value)[masked.offset] ?? value.length };
}

/** A physical line starts after LF, CRLF or a lone CR, as the formatter reads them. */
export const LINE_START = /(?<=\n|\r(?!\n))/u;

/**
 * The caret on the same characters after formatting changed line indentation.
 *
 * `value` holds the same lines with spaces added or removed at their starts, so
 * each end of a selection moves by its own line's difference. An end inside
 * removed indentation stops at the start of its line.
 */
export function reindentedCaret(caret: ReplCaret, value: string): ReplCaret {
  const before = caret.value.split(LINE_START);
  const after = value.split(LINE_START);
  function moved(offset: number): number {
    let from = 0;
    let to = 0;
    for (const [at, line] of before.entries()) {
      if (offset < from + line.length || at === before.length - 1) {
        return to + Math.max(0, offset - from + after[at].length - line.length);
      }
      from += line.length;
      to += after[at].length;
    }
    return to;
  }
  return {
    value,
    offset: moved(caret.offset),
    ...(caret.anchor === undefined ? {} : { anchor: moved(caret.anchor) }),
    ...(caret.backward ? { backward: true } : {}),
  };
}

export function insertAt(caret: ReplCaret, text: string): ReplCaret {
  const range = selectionRange(caret);
  const start = range?.from ?? caret.offset;
  const end = range?.to ?? caret.offset;
  const value = caret.value.slice(0, start) + text + caret.value.slice(end);
  const after = start + text.length;
  const snapped = snapOffset(value, after);
  return { value, offset: snapped < after ? boundaryAfter(value, after) : after };
}

export function eraseAt(caret: ReplCaret): ReplCaret {
  const range = selectionRange(caret);
  if (range !== undefined) {
    return {
      value: caret.value.slice(0, range.from) + caret.value.slice(range.to),
      offset: range.from,
    };
  }
  const before = boundaryBefore(caret.value, caret.offset);
  return { value: caret.value.slice(0, before) + caret.value.slice(caret.offset), offset: before };
}

export function caretRow(rows: readonly ReplCaretRow[], offset: number, backward = false): number {
  // Find the last row starting at or before the caret, including shared seams.
  let at = 0;
  let end = rows.length;
  while (at + 1 < end) {
    const middle = Math.floor((at + end) / 2);
    if ((rows[middle].stops[0]?.offset ?? 0) <= offset) {
      at = middle;
    } else {
      end = middle;
    }
  }
  // A row-end caret retains the preceding row at a shared soft-wrap boundary.
  return backward && rows[at - 1]?.stops.at(-1)?.offset === offset ? at - 1 : at;
}

/**
 * Use the complete, ordered stops of the fitted current row and its immediate
 * neighbors for this text. Offsets are global and can repeat across a row seam.
 */
export function moveCaretFromRows(
  caret: ReplCaret,
  key: "ArrowLeft" | "ArrowRight",
  rows: readonly ReplCaretRow[],
): ReplCaret | undefined {
  const left = key === "ArrowLeft";
  let found = false;
  let neighbor = left ? -1 : caret.value.length + 1;
  for (const { stops } of rows) {
    let low = 0;
    let high = stops.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (stops[middle].offset < caret.offset) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    const exact = stops[low]?.offset === caret.offset;
    found ||= exact && isWholeStop(caret.value, caret.offset);
    let at = left ? low - 1 : low + Number(exact);
    while (stops[at] !== undefined && !isWholeStop(caret.value, stops[at].offset)) {
      at += left ? -1 : 1;
    }
    const offset = stops[at]?.offset;
    if (offset !== undefined) {
      neighbor = left ? Math.max(neighbor, offset) : Math.min(neighbor, offset);
    }
  }
  if (!found) {
    return undefined;
  }
  if (neighbor >= 0 && neighbor <= caret.value.length) {
    return { value: caret.value, offset: neighbor };
  }
  return caret.offset === (left ? 0 : caret.value.length)
    ? { value: caret.value, offset: caret.offset }
    : undefined;
}

function isWholeStop(value: string, offset: number): boolean {
  // LF-split rows include an extra stop between the CR and LF of a CRLF pair.
  return value[offset - 1] !== "\r" || value[offset] !== "\n";
}

export function moveCaret(
  caret: ReplCaret,
  key: ReplCaretKey,
  rows: readonly ReplCaretRow[],
): ReplCaret {
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const { value, offset } = caret;
    return {
      value,
      offset: key === "ArrowLeft" ? boundaryBefore(value, offset) : boundaryAfter(value, offset),
    };
  }
  const rowIndex = caretRow(rows, caret.offset, caret.backward);
  const row = rows[rowIndex];
  if (row === undefined) {
    return caret;
  }
  if (key === "Home" || key === "End") {
    return {
      value: caret.value,
      offset: (key === "Home" ? row.stops[0] : row.stops.at(-1))?.offset ?? caret.offset,
      ...(key === "End" ? { backward: true } : {}),
    };
  }
  const column = caret.column ?? row.stops.find((one) => one.offset === caret.offset)?.column ?? 0;
  const destination = rows[rowIndex + (key === "ArrowUp" ? -1 : 1)];
  if (destination === undefined) {
    return {
      value: caret.value,
      offset: caret.offset,
      column,
      ...(caret.backward ? { backward: true } : {}),
    };
  }
  const closest = destination.stops.reduce((best, one) =>
    Math.abs(one.column - column) < Math.abs(best.column - column) ? one : best,
  );
  return {
    value: caret.value,
    offset: closest.offset,
    column,
    ...(closest === destination.stops.at(-1) ? { backward: true } : {}),
  };
}
