/**
 * Writing selected text to a clipboard, and counting what was written.
 *
 * The default adapter emits an OSC 52 terminal request through {@link ReplTerminal}
 * and reports `{ kind: "request-only" }`, because a terminal escape carries no
 * acknowledgement of what the host clipboard accepted. Runtime hosts install a
 * platform adapter that confirms writes through the system clipboard helper and
 * falls back to the terminal request when no helper is available.
 */

import { type Api, createApi } from "@effectionx/context-api";
import { Err, Ok, type Operation, type Result } from "effection";

import { ReplTerminal } from "./terminal.ts";

/** Outcome of an accepted clipboard write. */
export type ReplClipboardWrite =
  /** The host confirmed that the clipboard received the exact payload. */
  | { readonly kind: "confirmed" }
  /** Only a request-only transport (such as OSC 52) was issued, with no host acknowledgement. */
  | { readonly kind: "request-only" };

export interface ReplClipboardApi {
  /** Write `text` to the clipboard, returning whether the host confirmed the write. */
  write(text: string): Operation<Result<ReplClipboardWrite>>;
}

/** How long a confirmed-copy receipt stays visible, in seconds. */
export const COPY_RECEIPT_SECONDS = 2;

const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * Count the written string in extended grapheme clusters, including one for
 * each logical line feed (`\n`).
 */
export function countGraphemes(text: string): number {
  let count = 0;
  for (const _segment of GRAPHEME_SEGMENTER.segment(text)) {
    count += 1;
  }
  return count;
}

/** Label for one confirmed clipboard write receipt. */
export function copyReceiptLabel(text: string): string {
  const count = countGraphemes(text);
  return count === 1 ? "Copied 1 character" : `Copied ${count} characters`;
}

/** Encode a string as an OSC 52 clipboard write request (`ESC ] 52 ; c ; <base64> BEL`). */
export function encodeOsc52(text: string): Uint8Array {
  const utf8 = new TextEncoder().encode(text);
  let binary = "";
  const chunk = 0x8000;
  for (let at = 0; at < utf8.length; at += chunk) {
    binary += String.fromCharCode(...utf8.subarray(at, at + chunk));
  }
  return new TextEncoder().encode(`\x1b]52;c;${btoa(binary)}\x07`);
}

export const ReplClipboard: Api<ReplClipboardApi> = createApi<ReplClipboardApi>("ReplClipboard", {
  *write(text: string): Operation<Result<ReplClipboardWrite>> {
    try {
      yield* ReplTerminal.operations.write(encodeOsc52(text));
      return Ok({ kind: "request-only" });
    } catch (error) {
      return Err(error instanceof Error ? error : new Error(String(error)));
    }
  },
});
