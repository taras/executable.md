import { Ok } from "effection";
import type { Operation, Result } from "effection";
import type { ReplDocumentPassage } from "./document-mount.ts";
import { elapsedTime } from "./elapsed-time.ts";
import { fitCells, fitPlain, measureCellWidths } from "./fitting.ts";
import type { ReplRenderer } from "./renderer.ts";
import type { ReplTerminalSize } from "./terminal.ts";

/** What stands under a passage about its request, fitted to the document's text. */
export interface ReplPassageWords {
  /** The mark in front of the first row, and the cell after it. */
  readonly mark: string;
  readonly said: readonly string[];
  /** Why it failed, as far as there is room to say it. */
  readonly detail: readonly string[];
  /** Whether the buttons stand at the right end of the one row that says it. */
  readonly beside: boolean;
}

export const SIDEKICK_SPINNER = ["⠋", "⠙", "⠹", "⠸"];

const CONFLICT = "You changed these lines while Sidekick was working. Its version:";

const MARKS = {
  queued: "◌ ",
  held: "◌ ",
  cancelled: "■ ",
  failed: "× ",
} as const;

/** The most rows a reason takes, so a long one leaves the text it is about in view. */
const REASON_ROWS = 4;

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The start of a text, at most this many graphemes long. */
function opening(text: string, graphemes: number): string {
  let seen = 0;
  for (const { index } of GRAPHEMES.segment(text)) {
    if (seen === graphemes) {
      return text.slice(0, index);
    }
    seen += 1;
  }
  return text;
}

/**
 * Wrap a reason over at most `REASON_ROWS` rows, the last ending in `…` where it says more.
 *
 * Only as much as could fill those rows and one more is measured, because a
 * reason can be a whole program's output and this runs for every frame.
 */
function* fitReason(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  reason: string,
  room: number,
): Operation<Result<readonly string[]>> {
  const whole = reason.replace(/\s+/g, " ").trim();
  const text = opening(whole, (REASON_ROWS + 1) * (Math.max(0, room) + 1));
  const fitted = yield* fitPlain(renderer, size, [{ key: "reason", text }], room);
  if (!fitted.ok) {
    return fitted;
  }
  const rows = fitted.value.map((one) => one.text);
  if (rows.length === 0 || (rows.length <= REASON_ROWS && text.length === whole.length)) {
    return Ok(rows);
  }
  const kept = rows.slice(0, REASON_ROWS);
  const rest = `${kept[kept.length - 1]}${rows[REASON_ROWS] ?? ""}…`;
  const last = yield* fitCells(renderer, size, rest, "", room);
  return last.ok ? Ok([...kept.slice(0, -1), last.value.text]) : last;
}

/**
 * Fit what a passage's request says of itself, beside `buttons` cells of controls.
 *
 * A count or a time changes while it is shown, so a status holding one says less
 * when it grows rather than taking another row: nothing under it moves.
 */
export function* fitPassageWords(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  passage: ReplDocumentPassage,
  room: number,
  buttons: number,
  frameAt: number | undefined,
): Operation<Result<ReplPassageWords | undefined>> {
  if (passage.kind === "conflict") {
    const said = yield* fitPlain(renderer, size, [{ key: "conflict", text: CONFLICT }], room);
    return said.ok
      ? Ok({ mark: "", said: said.value.map((one) => one.text), detail: [], beside: false })
      : said;
  }
  if (passage.kind !== "running") {
    return Ok(undefined);
  }
  if (passage.state === "queued" || passage.state === "working") {
    const started = passage.state === "working" ? passage.started : undefined;
    const seconds =
      started === undefined ? 0 : Math.max(0, Math.floor((frameAt ?? started) - started));
    const time = started === undefined ? "" : ` · ${elapsedTime(seconds, "running")}`;
    const mark =
      passage.state === "working"
        ? `${SIDEKICK_SPINNER[seconds % SIDEKICK_SPINNER.length]} `
        : MARKS.queued;
    const beside = room - mark.length - buttons - 1;
    const long = passage.status + time;
    const said = yield* fitCells(
      renderer,
      size,
      long.length <= beside ? long : passage.short + time,
      "",
      Math.max(1, beside),
    );
    return said.ok ? Ok({ mark, said: [said.value.text], detail: [], beside: true }) : said;
  }
  const mark = MARKS[passage.state];
  const said = yield* fitReason(renderer, size, passage.status, room - mark.length);
  if (!said.ok) {
    return said;
  }
  const detail =
    passage.reason === undefined
      ? Ok([])
      : yield* fitReason(renderer, size, passage.reason, room - mark.length);
  if (!detail.ok) {
    return detail;
  }
  const rows = said.value;
  const cells = yield* measureCellWidths(renderer, size, [rows[0] ?? ""]);
  if (!cells.ok) {
    return cells;
  }
  return Ok({
    mark,
    said: rows,
    detail: detail.value,
    beside: rows.length === 1 && mark.length + cells.value[0] + 1 + buttons <= room,
  });
}
