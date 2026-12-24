import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";

import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useReplPage } from "./support/repl-page.ts";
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

describe("Round activity row: a running tool call's label in whole cells", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("elides a shell command longer than the running Round's row before its time", function* () {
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
      (screen) =>
        page.repl.outcome() !== undefined ||
        screen.rows.some((row) => /● Round 1 {2}Run git -C/.test(row)),
    );

    // A frame the engine placed on a fraction of a cell is refused, which ends
    // the command: the label it could not place is the failure this guards.
    const outcome = page.repl.outcome();
    if (outcome !== undefined && !outcome.ok) {
      throw outcome.error;
    }
    expect(outcome).toBeUndefined();

    // The command is cut where its row ends and marked as cut, and the time it
    // has been running keeps its whole label on the same row. In the Round pane
    // only that row names the command: the Round header carries no tool.
    const paned = shown.rows.filter((one) =>
      one.slice(one.indexOf("│") + 1).includes("Run git -C"),
    );
    expect(paned.length).toBe(1);
    const row = paned[0];
    expect(row.includes(COMMAND)).toBe(false);
    expect(row).toMatch(/● Round 1 {2}Run git -C .*… {2}\d+s /);
    const from = row.indexOf("● Round 1  ") + "● Round 1  ".length;
    const cut = row.slice(from, row.indexOf("…", from));
    expect(COMMAND.startsWith(cut)).toBe(true);
    // The row uses every cell the pane leaves it: it starts at the divider and
    // the time ends one cell before the next one.
    const start = row.indexOf("● Round 1");
    expect(start - row.lastIndexOf("│", start)).toBe(1);
    expect(row.slice(start)).toMatch(/^[^│]*\ds │/);

    fake.releaseDeltas();
    page.repl.terminal.end();
  });
});
