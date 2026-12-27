import type { ReplDocumentMark } from "../document-mount.ts";
import type { SpanChange } from "./history.ts";
import { passageRangeOf } from "./passage.ts";
import { mapPosition } from "./patch.ts";

interface ChangedText {
  readonly from: number;
  readonly to: number;
  /** Whole lines went and no text came, so only the place is left to point at. */
  readonly deleted: boolean;
}

/** What Sidekick has changed since the person last edited or saved the document. */
export interface SidekickChange {
  readonly texts: readonly ChangedText[];
  readonly marks: readonly ReplDocumentMark[];
  readonly summary: string;
}

function changedText({ removed, inserted }: SpanChange, from: number, text: string): ChangedText {
  const starts = from === 0 || text[from - 1] === "\n";
  const ends = from === text.length || text[from] === "\n";
  return {
    from,
    to: from + inserted.length,
    deleted:
      inserted === "" &&
      ((starts && (removed.endsWith("\n") || from === text.length)) ||
        (ends && removed.startsWith("\n"))),
  };
}

function markOf({ from, to, deleted }: ChangedText, text: string): ReplDocumentMark {
  const { startLine, endLine } = passageRangeOf(text, { from, to });
  const above = from === 0 || text[from - 1] === "\n";
  return {
    from: startLine,
    to: endLine,
    kind: !deleted ? "changed" : above ? "deleted-above" : "deleted-below",
  };
}

function linesOf(marks: readonly ReplDocumentMark[]): string {
  const merged: { from: number; to: number }[] = [];
  for (const { from, to } of marks) {
    const last = merged.at(-1);
    if (last !== undefined && from <= last.to + 1) {
      last.to = Math.max(last.to, to);
    } else {
      merged.push({ from, to });
    }
  }
  const several = merged.length > 1 || merged.some(({ from, to }) => from !== to);
  const named = merged.map(({ from, to }) => (from === to ? String(from) : `${from}–${to}`));
  return `${several ? "lines" : "line"} ${named.join(", ")}`;
}

function summaryOf(marks: readonly ReplDocumentMark[], text: string): string {
  if (marks.some(({ kind }) => kind === "changed")) {
    return `Sidekick changed ${linesOf(marks)}`;
  }
  if (text === "") {
    return "Sidekick deleted all the text";
  }
  const place = marks.every(({ kind }) => kind === "deleted-above")
    ? "before"
    : marks.every(({ kind }) => kind === "deleted-below")
      ? "after"
      : "at";
  return `Sidekick deleted text ${place} ${linesOf(marks)}`;
}

/** Add what Sidekick just changed to what it had changed already. */
export function sidekickChanged(
  previous: SidekickChange | undefined,
  applied: readonly SpanChange[],
  text: string,
): SidekickChange | undefined {
  if (applied.length === 0) {
    return previous;
  }
  const spans = applied.map(({ at, removed, inserted }) => ({
    from: at,
    to: at + removed.length,
    removed,
    inserted,
  }));
  let delta = 0;
  const texts = applied.map((span) => {
    const own = changedText(span, span.at + delta, text);
    delta += span.inserted.length - span.removed.length;
    return own;
  });
  const own = [...texts];
  for (const { from, to, deleted } of previous?.texts ?? []) {
    const start = mapPosition(from, spans, true);
    const end = deleted ? start : mapPosition(to, spans, false);
    // What this change wrote over is marked as this change's own.
    const covered = own.some((one) => !one.deleted && one.from <= start && end <= one.to);
    if (!covered && (deleted || end > start)) {
      texts.push({ from: start, to: end, deleted });
    }
  }
  texts.sort((one, other) => one.from - other.from);
  const marks = texts.map((one) => markOf(one, text));
  return { texts, marks, summary: summaryOf(marks, text) };
}
