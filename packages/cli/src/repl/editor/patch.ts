import { applyUnifiedDiff, sourceLines, UnifiedDiffError } from "@executablemd/core/host";
import { caretFor, selectionRange } from "../caret.ts";
import type { ReplCaret } from "../caret.ts";

/** One contiguous replaced span in the pre-patch text. */
export interface PatchSpan {
  readonly from: number;
  readonly to: number;
  readonly removed: string;
  readonly inserted: string;
}

/** One 1-based inclusive line range changed in the resulting text. */
export interface LineRange {
  readonly start: number;
  readonly end: number;
}

export interface AppliedDocumentPatch {
  readonly text: string;
  readonly spans: readonly PatchSpan[];
  readonly ranges: readonly LineRange[];
}

export class DocumentPatchError extends Error {
  override name = "DocumentPatchError";
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})[ \t]*(?:diff|patch)?[ \t]*$/;
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/;

/** Unwrap the single fenced unified diff a paired `<Editor>` holds. */
export function extractFencedDiff(source: string): string {
  const rows = source.split(/\r?\n/);
  let first = 0;
  while (first < rows.length && /^[ \t]*$/.test(rows[first])) {
    first += 1;
  }
  let last = rows.length - 1;
  while (last >= first && /^[ \t]*$/.test(rows[last])) {
    last -= 1;
  }
  if (first > last) {
    throw new DocumentPatchError("Editor requires exactly one fenced unified diff.");
  }
  const opener = FENCE_OPEN.exec(rows[first]);
  if (opener === null) {
    throw new DocumentPatchError("Editor requires exactly one fenced unified diff.");
  }
  const marker = opener[1];
  const closePattern = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*$`);
  let closeAt = -1;
  for (let at = first + 1; at <= last; at += 1) {
    if (closePattern.test(rows[at])) {
      closeAt = at;
      break;
    }
  }
  if (closeAt !== last) {
    throw new DocumentPatchError("Editor requires exactly one fenced unified diff.");
  }
  if (closeAt === first + 1) {
    return "";
  }
  return rows.slice(first + 1, closeAt).join("\n") + "\n";
}

interface ParsedHunkLine {
  readonly kind: " " | "-" | "+";
  readonly text: string;
  terminated: boolean;
}

interface ParsedHunk {
  readonly oldStart: number;
  readonly oldCount: number;
  readonly newStart: number;
  readonly newCount: number;
  readonly lines: ParsedHunkLine[];
}

function parseValidatedHunks(patch: string): ParsedHunk[] {
  const rows = patch.split(/\r?\n/);
  if (rows[rows.length - 1] === "") {
    rows.pop();
  }
  let at = rows[0]?.startsWith("--- ") ? 2 : 0;
  const result: ParsedHunk[] = [];
  while (at < rows.length) {
    const header = HUNK_HEADER.exec(rows[at++]);
    if (header === null) {
      break;
    }
    const hunk: ParsedHunk = {
      oldStart: Number(header[1]),
      oldCount: Number(header[2] ?? 1),
      newStart: Number(header[3]),
      newCount: Number(header[4] ?? 1),
      lines: [],
    };
    while (at < rows.length && !rows[at].startsWith("@@ ")) {
      const row = rows[at++];
      if (row === "\\ No newline at end of file") {
        const previous = hunk.lines[hunk.lines.length - 1];
        if (previous !== undefined) {
          previous.terminated = false;
        }
      } else if (row[0] === " " || row[0] === "-" || row[0] === "+") {
        hunk.lines.push({ kind: row[0], text: row.slice(1), terminated: true });
      }
    }
    result.push(hunk);
  }
  return result;
}

/**
 * Apply one unified diff to the live editor text and compute per-block spans
 * so the caret and selection stay anchored across unrelated changes.
 */
export function applyDocumentPatch(
  source: string,
  patch: string,
  path: string,
): AppliedDocumentPatch {
  let text: string;
  try {
    text = applyUnifiedDiff(source, patch, path);
  } catch (error) {
    if (!(error instanceof UnifiedDiffError)) {
      throw error;
    }
    throw new DocumentPatchError(`cannot patch "${path}": ${error.message}`, { cause: error });
  }

  const hunks = parseValidatedHunks(patch);
  if (source.length > 0 && hunks.some((hunk) => hunk.oldCount === 0)) {
    throw new DocumentPatchError(
      `cannot patch "${path}": insertion-only hunks require surrounding context. Include at least one unchanged context line.`,
    );
  }

  const beforeLines = sourceLines(source);
  const afterLines = sourceLines(text);
  const newline = beforeLines.find((line) => line.end !== "")?.end ?? "\n";
  const lineStarts: number[] = new Array(beforeLines.length + 1);
  let offset = 0;
  for (let i = 0; i < beforeLines.length; i += 1) {
    lineStarts[i] = offset;
    offset += beforeLines[i].text.length + beforeLines[i].end.length;
  }
  lineStarts[beforeLines.length] = offset;

  const spans: PatchSpan[] = [];
  const ranges: LineRange[] = [];

  for (const hunk of hunks) {
    let oldCursor = hunk.oldStart - (hunk.oldCount === 0 ? 0 : 1);
    let newCursor = hunk.newStart - (hunk.newCount === 0 ? 0 : 1);
    let i = 0;
    while (i < hunk.lines.length) {
      if (hunk.lines[i].kind === " ") {
        oldCursor += 1;
        newCursor += 1;
        i += 1;
        continue;
      }
      const fromLine = oldCursor;
      const newFromLine = newCursor;
      const removed: (typeof beforeLines)[number][] = [];
      let added = 0;
      let inserted = "";
      while (i < hunk.lines.length && hunk.lines[i].kind !== " ") {
        const line = hunk.lines[i];
        if (line.kind === "-") {
          removed.push(beforeLines[oldCursor]);
          oldCursor += 1;
        } else {
          const previous = removed[added];
          const end = line.terminated ? previous?.end || newline : "";
          inserted += line.text + end;
          added += 1;
          newCursor += 1;
        }
        i += 1;
      }
      const from = lineStarts[fromLine];
      const to = lineStarts[oldCursor];
      if (from !== to || inserted.length > 0) {
        spans.push({ from, to, removed: source.slice(from, to), inserted });
        if (added > 0) {
          ranges.push({ start: newFromLine + 1, end: newFromLine + added });
        } else {
          const anchor = Math.max(1, Math.min(newFromLine + 1, afterLines.length));
          ranges.push({ start: anchor, end: anchor });
        }
      }
    }
  }

  return { text, spans, ranges };
}

/** Where a place in the text before a patch is after it, on either side of what was inserted there. */
export function mapPosition(
  pos: number,
  spans: readonly PatchSpan[],
  stickyRight: boolean,
): number {
  let delta = 0;
  for (const span of spans) {
    if (stickyRight ? pos < span.from : pos <= span.from) {
      break;
    }
    if (pos >= span.to) {
      delta += span.inserted.length - (span.to - span.from);
    } else {
      return span.from + delta + Math.min(pos - span.from, span.inserted.length);
    }
  }
  return pos + delta;
}

/** Keep the caret and any selection on the same characters after a patch. */
export function mapCaretThroughSpans(
  caret: ReplCaret,
  afterText: string,
  spans: readonly PatchSpan[],
): ReplCaret {
  const range = selectionRange(caret);
  if (range === undefined) {
    return caretFor(afterText, {
      value: afterText,
      offset: mapPosition(caret.offset, spans, true),
    });
  }
  const from = mapPosition(range.from, spans, true);
  const to = Math.max(from, mapPosition(range.to, spans, false));
  const backward = caret.anchor !== undefined && caret.anchor > caret.offset;
  return caretFor(afterText, {
    value: afterText,
    anchor: backward ? to : from,
    offset: backward ? from : to,
    ...(backward && caret.backward ? { backward: true as const } : {}),
  });
}

/** Compact 1-based line summary of changed blocks, e.g. `"3"` or `"3, 16-17"`. */
export function formatChangedLines(ranges: readonly LineRange[]): string | undefined {
  if (ranges.length === 0) {
    return undefined;
  }
  const merged: LineRange[] = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous !== undefined && range.start <= previous.end + 1) {
      merged[merged.length - 1] = {
        start: previous.start,
        end: Math.max(previous.end, range.end),
      };
    } else {
      merged.push(range);
    }
  }
  return merged
    .map(({ start, end }) => (start === end ? String(start) : `${start}-${end}`))
    .join(", ");
}
