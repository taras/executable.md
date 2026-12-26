import { eraseAt, insertAt, selectionRange } from "../caret.ts";
import type { ReplCaret } from "../caret.ts";
import type { ReplDocumentEdit } from "../document-mount.ts";
import type { PatchSpan } from "./patch.ts";

type Place = Pick<ReplCaret, "offset" | "anchor" | "backward">;

/** One contiguous replaced span in the text before a step ran. */
export interface SpanChange {
  readonly at: number;
  readonly removed: string;
  readonly inserted: string;
}

/** One undoable step: a single edit or a multi-span patch batch, with caret placement. */
interface Change {
  readonly spans: readonly SpanChange[];
  readonly before: Place;
  readonly after?: Place;
}

/** What Undo and Redo go through. Spans, because a copy of the text per edit would not fit. */
export interface EditHistory {
  readonly past: readonly Change[];
  readonly future: readonly Change[];
  /** Whether the next edit may continue the last change. */
  readonly open: boolean;
}

export const NO_HISTORY: EditHistory = Object.freeze({ past: [], future: [], open: false });

interface Edited {
  readonly caret: ReplCaret;
  readonly history: EditHistory;
  readonly applied: readonly SpanChange[];
}

function placeOf({ offset, anchor, backward }: ReplCaret): Place {
  return {
    offset,
    ...(anchor === undefined ? {} : { anchor }),
    ...(backward === undefined ? {} : { backward }),
  };
}

/** One change continued by the next: a word being typed, or a run being erased. */
function joined(last: Change, next: Change): Change | undefined {
  if (
    last.spans.length !== 1 ||
    next.spans.length !== 1 ||
    last.after !== undefined ||
    next.after !== undefined
  ) {
    return undefined;
  }
  const previous = last.spans[0];
  const following = next.spans[0];
  if (
    previous.removed === "" &&
    following.removed === "" &&
    previous.at + previous.inserted.length === following.at
  ) {
    const word = !/\s$/.test(previous.inserted) || /^\s/.test(following.inserted);
    return word && !/\n/.test(previous.inserted + following.inserted)
      ? {
          ...last,
          spans: [{ ...previous, inserted: previous.inserted + following.inserted }],
        }
      : undefined;
  }
  return previous.inserted === "" &&
    following.inserted === "" &&
    following.at + following.removed.length === previous.at
    ? {
        ...last,
        spans: [{ ...previous, at: following.at, removed: following.removed + previous.removed }],
      }
    : undefined;
}

function applySpansForward(value: string, spans: readonly SpanChange[]): string {
  let cursor = 0;
  let out = "";
  for (const span of spans) {
    out += value.slice(cursor, span.at) + span.inserted;
    cursor = span.at + span.removed.length;
  }
  return out + value.slice(cursor);
}

function applySpansBackward(value: string, spans: readonly SpanChange[]): string {
  let cursor = 0;
  let delta = 0;
  let out = "";
  for (const span of spans) {
    const at = span.at + delta;
    out += value.slice(cursor, at) + span.removed;
    cursor = at + span.inserted.length;
    delta += span.inserted.length - span.removed.length;
  }
  return out + value.slice(cursor);
}

export function applyEdit(
  caret: ReplCaret,
  history: EditHistory,
  edit: Exclude<ReplDocumentEdit, { readonly kind: "move-caret" }>,
): Edited {
  const next = edit.kind === "type" ? insertAt(caret, edit.text) : eraseAt(caret);
  const range = selectionRange(caret);
  const at = range?.from ?? (edit.kind === "type" ? caret.offset : next.offset);
  const removed = caret.value.slice(at, range?.to ?? caret.offset);
  const inserted = edit.kind === "type" ? edit.text : "";
  if (removed === inserted) {
    return { caret: next, history, applied: [] };
  }
  const span: SpanChange = { at, removed, inserted };
  const change: Change = {
    spans: [span],
    before: placeOf(caret),
  };
  const last = history.open ? history.past.at(-1) : undefined;
  const continued = last === undefined ? undefined : joined(last, change);
  return {
    caret: next,
    history: {
      past: continued ? [...history.past.slice(0, -1), continued] : [...history.past, change],
      future: [],
      open: true,
    },
    applied: [span],
  };
}

/** Record a patch's changed spans as one atomic, non-coalescing undo batch. */
export function applyPatchEdit(
  caret: ReplCaret,
  history: EditHistory,
  nextCaret: ReplCaret,
  spans: readonly PatchSpan[],
): Edited {
  if (caret.value === nextCaret.value) {
    return { caret, history, applied: [] };
  }
  const batch: SpanChange[] = [];
  for (const span of spans) {
    if (span.removed !== span.inserted) {
      batch.push({ at: span.from, removed: span.removed, inserted: span.inserted });
    }
  }
  if (batch.length === 0) {
    return { caret, history, applied: [] };
  }
  const change: Change = {
    spans: batch,
    before: placeOf(caret),
    after: placeOf(nextCaret),
  };
  return {
    caret: nextCaret,
    history: {
      past: [...history.past, change],
      future: [],
      open: false,
    },
    applied: batch,
  };
}

function backwardSpans(spans: readonly SpanChange[]): readonly SpanChange[] {
  const reversed: SpanChange[] = [];
  let delta = 0;
  for (const span of spans) {
    reversed.push({ at: span.at + delta, removed: span.inserted, inserted: span.removed });
    delta += span.inserted.length - span.removed.length;
  }
  return reversed;
}

export function undo(caret: ReplCaret, { past, future }: EditHistory): Edited {
  const change = past.at(-1);
  if (change === undefined) {
    return { caret, history: { past, future, open: false }, applied: [] };
  }
  return {
    caret: { value: applySpansBackward(caret.value, change.spans), ...change.before },
    history: { past: past.slice(0, -1), future: [...future, change], open: false },
    applied: backwardSpans(change.spans),
  };
}

export function redo(caret: ReplCaret, { past, future }: EditHistory): Edited {
  const change = future.at(-1);
  if (change === undefined) {
    return { caret, history: { past, future, open: false }, applied: [] };
  }
  const last = change.spans[change.spans.length - 1];
  const fallbackOffset =
    change.spans.reduce((acc, span) => acc + span.inserted.length - span.removed.length, 0) +
    last.at +
    last.removed.length;
  return {
    caret: {
      value: applySpansForward(caret.value, change.spans),
      ...(change.after ?? { offset: fallbackOffset }),
    },
    history: { past: [...past, change], future: future.slice(0, -1), open: false },
    applied: change.spans,
  };
}
