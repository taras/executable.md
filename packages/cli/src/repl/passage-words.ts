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
const DETAIL_ROWS = 4;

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
  const said = yield* fitPlain(
    renderer,
    size,
    [{ key: "said", text: passage.status }],
    room - mark.length,
  );
  if (!said.ok) {
    return said;
  }
  const detail: string[] = [];
  if (passage.reason !== undefined) {
    const fitted = yield* fitPlain(
      renderer,
      size,
      [{ key: "reason", text: passage.reason.replace(/\s+/g, " ").trim() }],
      room - mark.length,
    );
    if (!fitted.ok) {
      return fitted;
    }
    detail.push(...fitted.value.slice(0, DETAIL_ROWS).map((one) => one.text));
    if (fitted.value.length > DETAIL_ROWS) {
      const last = yield* fitCells(
        renderer,
        size,
        `${detail[DETAIL_ROWS - 1]}${fitted.value[DETAIL_ROWS].text}`,
        "",
        room - mark.length,
      );
      if (!last.ok) {
        return last;
      }
      detail[DETAIL_ROWS - 1] = last.value.text;
    }
  }
  const rows = said.value.map((one) => one.text);
  const cells = yield* measureCellWidths(renderer, size, [rows[0] ?? ""]);
  if (!cells.ok) {
    return cells;
  }
  return Ok({
    mark,
    said: rows,
    detail,
    beside: rows.length === 1 && mark.length + cells.value[0] + 1 + buttons <= room,
  });
}
