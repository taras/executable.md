/** The button at the upper left, which opens the REPL's details. */
export const DETAILS_BUTTON = "XMD REPL";

/** The way out those details hold. */
export const EXIT = "Exit REPL";

/** The same control where leaving ends this terminal's attachment and not the run. */
export const DETACH = "Detach REPL";

/**
 * Whether the workspace is on the screen, with its button.
 *
 * A location being restored shows the same name in its own heading, followed by
 * what it is resuming, before there is anything to press.
 */
export function frameOpened(rows: readonly string[]): boolean {
  return rows.some((row) => /XMD REPL(?!\s+resuming)/.test(row));
}

/** How the rail marks an entry whose outcome is recorded. */
const SETTLED = "[\u2713\u00d7-]";

/** Whether the identity row states nothing beside its button. */
export function identityQuiet(rows: readonly string[]): boolean {
  return rows[0]?.trim() === DETAILS_BUTTON;
}

/**
 * Whether this screen admits a submission as Round `next`.
 *
 * Two facts, because neither is enough. The rail marks the newest entry as soon
 * as its outcome is recorded, while its work may still be unwinding; and the
 * identity row names settlement but stays quiet during ordinary running.
 * The rail distinguishes that running Round from one with an outcome.
 */
export function readyForRound(rows: readonly string[], next: number): boolean {
  const rail = rows.findLast((row) => row.trim() !== "") ?? "";
  return (
    identityQuiet(rows) &&
    (next === 1
      ? /\bEMPTY\b/.test(rail)
      : new RegExp(`(?:^|\\s)${next - 1} Live\\s*${SETTLED}`).test(rail))
  );
}
