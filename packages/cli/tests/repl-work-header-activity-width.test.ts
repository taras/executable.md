import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";

import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ScreenReading } from "./support/repl-page.ts";
import { pasteDraft } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-work-header-activity-width.test.ts";
const SIZE: ReplTerminalSize = { columns: 159, rows: 70 };

/**
 * A shell command as an agent reports it: one tool call whose title is the
 * whole command line, longer than the Round pane's activity row at this size.
 */
const COMMAND =
  "Run git -C /private/tmp/xmd-transcript-cell-width log --oneline --decorate --graph " +
  "--max-count=400 -- packages/cli/src/repl/application.ts packages/cli/tests";

/** The row that holds `text`, or nothing when no row does. */
function rowWith(screen: ScreenReading, text: string): string | undefined {
  return screen.rows.find((row) => row.includes(text));
}

describe("Round activity row: a running tool call's label in whole cells", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("draws a shell command longer than its activity row elided beside Running", function* () {
    const page = yield* useReplPage({ size: SIZE });
    const { fake } = page.repl;
    fake.script({
      activity: [{ type: "tool_call", toolCallId: "shell", title: COMMAND, text: "" }],
      holdAfter: 1,
      reply: "Reviewed.",
    });

    yield* pasteDraft(page, '<Session><Prompt text="review request" /></Session>\n');
    yield* page.press("Submit", { onRow: "Discard" });

    const shown = yield* page.until(
      "the running tool call in the Round activity row",
      (screen) => page.repl.outcome() !== undefined || rowWith(screen, "Run git -C") !== undefined,
    );

    // A frame the engine placed on a fraction of a cell is refused, which ends
    // the command: the label it could not place is the failure this guards.
    const outcome = page.repl.outcome();
    if (outcome !== undefined && !outcome.ok) {
      throw outcome.error;
    }
    expect(outcome).toBeUndefined();

    // The command is cut where its row ends and marked as cut, and the status
    // that says the Round is running keeps its whole label on the same row.
    // Only that row names the command: the Round header carries no tool.
    expect(shown.rows.filter((one) => one.includes("Run git -C")).length).toBe(1);
    const row = rowWith(shown, "Run git -C") ?? "";
    expect(row.includes(COMMAND)).toBe(false);
    expect(row).toContain("\u2026 \u00b7 \u25cf Running");
    const cut = row.slice(row.indexOf("Run git -C"), row.indexOf("\u2026"));
    expect(COMMAND.startsWith(cut)).toBe(true);
    // And it uses every cell the row leaves it. The row starts at the pane's
    // left edge and its spacer is empty, so the name begins one cell, the
    // spacer's gap, after the column's divider; a shorter cut would leave the
    // spacer a cell and start it further in.
    const start = row.indexOf("Run git -C");
    expect(start - row.lastIndexOf("\u2502", start)).toBe(2);
    // Running ends the row one pane cell before the pane's right edge.
    const end = row.indexOf("\u25cf Running") + "\u25cf Running".length;
    expect(row.slice(end, row.indexOf("\u2502", end))).toBe(" ");

    fake.releaseDeltas();
    page.repl.terminal.end();
  });
});
