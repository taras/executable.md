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
 * whole command line, longer than the Round header's row at this size.
 */
const COMMAND =
  "Run git -C /private/tmp/xmd-transcript-cell-width log --oneline --decorate --graph " +
  "--max-count=400 -- packages/cli/src/repl/application.ts packages/cli/tests";

/** The row that holds `text`, or nothing when no row does. */
function rowWith(screen: ScreenReading, text: string): string | undefined {
  return screen.rows.find((row) => row.includes(text));
}

describe("Round header: a running tool call's label in whole cells", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("draws a shell command longer than its header row elided beside the running control", function* () {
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
      "the running tool call in the Round header",
      (screen) => page.repl.outcome() !== undefined || rowWith(screen, "Run git -C") !== undefined,
    );

    // A frame the engine placed on a fraction of a cell is refused, which ends
    // the command: the label it could not place is the failure this guards.
    const outcome = page.repl.outcome();
    if (outcome !== undefined && !outcome.ok) {
      throw outcome.error;
    }
    expect(outcome).toBeUndefined();

    // The command is cut where its row ends and marked as cut, and the control
    // that says the Round is running keeps its whole label on the same row.
    const row = rowWith(shown, "Run git -C") ?? "";
    expect(row.includes(COMMAND)).toBe(false);
    expect(row).toContain("\u2026");
    expect(row).toContain("\u25cf running");
    const cut = row.slice(row.indexOf("Run git -C"), row.indexOf("\u2026"));
    expect(COMMAND.startsWith(cut)).toBe(true);
    // And it uses every cell the row leaves it. The spacer in front of it is
    // empty, so the name begins after the column's divider, the row's one-cell
    // gutter and the spacer's gap; a shorter cut would leave the spacer a cell.
    const start = row.indexOf("Run git -C");
    expect(start - row.lastIndexOf("\u2502", start)).toBe(3);
    // Behind it, the gap and the one cell the control is drawn wider than its label.
    expect(row.slice(row.indexOf("\u2026") + 1, row.indexOf("\u25cf running"))).toBe("  ");

    fake.releaseDeltas();
    page.repl.terminal.end();
  });
});
