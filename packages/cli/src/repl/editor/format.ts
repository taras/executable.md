import { formatSource } from "@executablemd/core";
import { Ok } from "effection";
import type { Result } from "effection";
import { LINE_START } from "../caret.ts";
import type { PatchSpan } from "./patch.ts";

/** A formatted text, and each stretch of indentation that made it from the one before. */
export interface FormattedDocument {
  readonly text: string;
  /** Empty when the text was formatted already. */
  readonly spans: readonly PatchSpan[];
}

/**
 * Format a document as `xmd fmt` does, line by line.
 *
 * The formatter changes only what a line starts with, so what differs between two
 * versions of a line is all before the text they share.
 */
export function formatDocument(text: string): Result<FormattedDocument> {
  const formatted = formatSource(text);
  if (!formatted.ok) {
    return formatted;
  }
  if (formatted.value === text) {
    return Ok({ text, spans: [] });
  }
  const after = formatted.value.split(LINE_START);
  const spans: PatchSpan[] = [];
  let from = 0;
  for (const [at, before] of text.split(LINE_START).entries()) {
    const line = after[at] ?? "";
    let shared = 0;
    while (
      shared < before.length &&
      shared < line.length &&
      before[before.length - 1 - shared] === line[line.length - 1 - shared]
    ) {
      shared += 1;
    }
    const removed = before.slice(0, before.length - shared);
    const inserted = line.slice(0, line.length - shared);
    if (removed !== "" || inserted !== "") {
      spans.push({ from, to: from + removed.length, removed, inserted });
    }
    from += before.length;
  }
  return Ok({ text: formatted.value, spans });
}
