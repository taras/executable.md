import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";

import { useReplPage } from "./support/repl-page.ts";
import type { ScreenReading } from "./support/repl-page.ts";
import { pasteDraft } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-transcript-commands.test.ts";
const WORKTREE = "/tmp/parcels";
const PUSH = `git -C ${WORKTREE} push`;

/** The command rows in the Transcript pane, without its margin or padding. */
function commandRows(screen: ScreenReading): readonly string[] {
  return screen.rows
    .map((row) => (row.split("│", 1)[0] ?? "").trim())
    .filter((row) => row.startsWith("↳"));
}

describe("Transcript commands", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const answer of [
    { choice: "Allow", status: "Allowed by you" },
    { choice: "Reject", status: "× Denied" },
  ]) {
    it(`lists a running Round's commands and keeps the one answered with ${answer.choice}`, function* () {
      const page = yield* useReplPage({ size: { columns: 240, rows: 60 } });
      const { fake } = page.repl;
      fake.script({
        requestsTool: PUSH,
        activity: [
          {
            type: "tool_call",
            toolCallId: "status",
            title: `git -C ${WORKTREE} status --short`,
            text: "",
          },
          { type: "tool_call", toolCallId: "call-1", title: PUSH, text: "" },
          { type: "tool_call", toolCallId: "read", title: "Reading totals", text: "" },
          { type: "tool_call", toolCallId: "read", title: "Reading totals.md", text: "" },
        ],
        holdAfter: 4,
        reply: "Parcels checked.",
      });
      yield* pasteDraft(page, '<Session><Prompt text="check the parcels" /></Session>\n');
      yield* page.press("Submit", { onRow: "Discard" });

      // Until it is answered the request has its own row, and no command row.
      yield* page.until("the request", (screen) => screen.shows("Escape denies this request"));
      expect(commandRows(page.screen())).toEqual([]);
      yield* page.press(answer.choice, { onRow: "Reject" });

      const running = yield* page.until(
        "every command of the running Round",
        (screen) => commandRows(screen).length === 3,
      );
      expect(commandRows(running)).toEqual([
        "↳ git status --short",
        `↳ git push  ${answer.status}`,
        "↳ Reading totals.md",
      ]);

      fake.releaseDeltas();
      const settled = yield* page.until(
        "only the decided command after the Round",
        (screen) => screen.shows("Parcels checked.") && commandRows(screen).length === 1,
      );
      expect(commandRows(settled)).toEqual([`↳ git push  ${answer.status}`]);
      page.repl.terminal.end();
    });
  }
});
