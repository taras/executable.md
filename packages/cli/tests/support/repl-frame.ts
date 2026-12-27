/** The button at the upper left, which opens the REPL's details. */
export const DETAILS_BUTTON = "XMD REPL";

/** The way out those details hold. */
export const EXIT = "Exit REPL";

/** The same control where leaving ends this terminal's attachment and not the run. */
export const DETACH = "Detach REPL";

/** A narrow frame's view switcher, whose marker stands at the view on the screen. */
const VIEWS = "(?:\\* )?Sessions\\s+(?:\\* )?Rounds\\s+(?:\\* )?Sidekick";

/**
 * An ASCII workspace header present in every open layout — the right pane's
 * tabs in wide and medium frames, or the top-bar view switcher in narrow ones —
 * and absent from every cold restore screen.
 */
const WORKSPACE_HEADER = new RegExp(`\\bSidekick\\b.*\\bBindings\\b|${VIEWS}`);

/**
 * Whether the workspace is on the screen, with its button.
 *
 * A cold restore shares the same top-bar name while opening or refusing a
 * session, without the workspace's pane headers or narrow view switcher.
 */
export function frameOpened(rows: readonly string[]): boolean {
  return (
    rows.some((row) => row.includes(DETAILS_BUTTON)) &&
    rows.some((row) => WORKSPACE_HEADER.test(row))
  );
}

/** How the rail marks an entry whose outcome is recorded. */
const SETTLED = "[\u2713\u00d7-]";

/** Back and Forward, which stand beside the button at the wide and medium sizes. */
const TRAVEL = "\\s+←\\s+→";

/** Whether the identity row states nothing beside its button, Back and Forward, and the view switcher. */
export function identityQuiet(rows: readonly string[]): boolean {
  return new RegExp(`^${DETAILS_BUTTON}(?:${TRAVEL})?(?:\\s+${VIEWS})?$`).test(
    rows[0]?.trim() ?? "",
  );
}

/**
 * Whether the row above the Round's actions names a Round at work, or a reason none can start.
 *
 * A frame that does not draw the Round pane draws no such row.
 */
export function roundStatusRow(row: string): boolean {
  return /(?:^|│)\s*(?:[●?‖] Round \d+|Round \d+  unfinished|Reading history)\b/.test(row);
}

/**
 * Whether this screen admits a submission as Round `next`.
 *
 * Two facts, because neither is enough. The timeline marks the newest entry as
 * soon as its outcome is recorded, while its work may still be unwinding; and
 * the status row stands until that work is over.
 */
export function readyForRound(rows: readonly string[], next: number): boolean {
  const timeline = rows.at(-1) ?? "";
  return (
    identityQuiet(rows) &&
    !rows.some(roundStatusRow) &&
    (next === 1
      ? timeline.trim() === ""
      : new RegExp(`(?:^|\\s)${next - 1} ${SETTLED}\\s*$`).test(timeline))
  );
}
