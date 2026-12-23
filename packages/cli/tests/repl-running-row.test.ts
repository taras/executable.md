import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { scoped, sleep } from "effection";
import type { Operation } from "effection";

import { ReplClock } from "../src/repl/frame.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage } from "./support/repl-page.ts";
import { pasteDraft } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-running-row.test.ts";
const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };
const MEDIUM: ReplTerminalSize = { columns: 120, rows: 30 };
const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };

const COMMAND = "deno test --allow-all --filter repl packages/cli/tests/repl-running-row.test.ts";
const QUESTION =
  '<Elicit schema={{type:"object",properties:{decision:{type:"string",enum:["go"]}},' +
  'required:["decision"],additionalProperties:false}} as="answer">Go?</Elicit>';

/** A clock that stands still until a row moves it. */
function* stoppedClock(): Operation<{ now: number }> {
  const clock = { now: 1000 };
  yield* ReplClock.around(
    {
      // deno-lint-ignore require-yield
      *now(): Operation<number> {
        return clock.now;
      },
      *wait([seconds]): Operation<void> {
        yield* sleep(Math.min(20, seconds * 1000));
      },
    },
    { at: "min" },
  );
  return clock;
}

/** The running Round's row, from its glyph to the last cell its pane gives it. */
function runningRow(page: ReplPage): string | undefined {
  const row = page.screen().rows.find((one) => /[●‖] Round 1 /.test(one));
  if (row === undefined) {
    return undefined;
  }
  const start = row.search(/[●‖] Round 1 /);
  return (row.slice(start).split("│")[0] ?? "").replace("[Permission requested]", "").trimEnd();
}

function* shows(page: ReplPage, start: string, end: string): Operation<void> {
  yield* page.until(`the row "${start} … ${end}"`, () => {
    const row = runningRow(page);
    return (
      row !== undefined &&
      row.startsWith(start) &&
      row.endsWith(`  ${end}`) &&
      row.slice(start.length, -end.length).trim() === ""
    );
  });
}

describe("the running Round's row: its own time, and the time of what it is doing", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const size of [WIDE, MEDIUM, NARROW]) {
    const at = `${size.columns}x${size.rows}`;

    it(`counts a command and a wait from their own starts at ${at}`, function* () {
      const clock = yield* stoppedClock();
      const page = yield* useReplPage({ size });
      const { fake } = page.repl;
      for (const [toolCallId, title] of [
        ["status", "git status --short"],
        ["test", COMMAND],
      ]) {
        fake.script({
          activity: [{ type: "tool_call", toolCallId, title, text: "" }],
          holdAfter: 1,
          reply: "Reviewed.",
        });
      }
      yield* pasteDraft(
        page,
        `<Session><Prompt text="look" /><Prompt text="review" /></Session>\n\n${QUESTION}\n\nDecision: {answer.decision}`,
      );
      yield* page.press("Submit", { onRow: "Discard" });
      yield* shows(page, "● Round 1  git status --short", "0s");
      clock.now = 1009.9;
      yield* shows(page, "● Round 1  git status --short", "9s");

      // The next command starts its own count; the Round's goes on.
      fake.releaseDeltas();
      const command = size === MEDIUM ? "deno test --allow" : COMMAND.slice(0, 20);
      yield* page.until("the next command", () => runningRow(page)?.includes("deno test") === true);
      clock.now = 1019.8;
      yield* page.until("nine seconds of it", () => runningRow(page)?.endsWith("  19s") === true);
      expect(runningRow(page)?.startsWith(`● Round 1  ${command}`)).toBe(true);
      expect(runningRow(page)).not.toMatch(/ · \d+s/);
      clock.now = 1019.9;
      yield* page.until("its own time", () => / · 10s {2,}19s$/.test(runningRow(page) ?? ""));
      clock.now = 1000 + 3600 + 5 * 60;
      yield* page.until("both long times", () =>
        /deno t.*… · 1h 04m {2,}1h 05m$/.test(runningRow(page) ?? ""),
      );

      // A time is grey, whatever the words beside it are.
      const row = page.screen().rows.findIndex((one) => one.includes("● Round 1"));
      for (const time of ["1h 04m", "1h 05m"]) {
        const column = page.screen().rows[row].indexOf(time);
        for (let offset = 0; offset < time.length; offset += 1) {
          expect(page.repl.terminal.screen?.styleAt(column + offset, row).foreground).toBe(
            REPL_PALETTE.muted,
          );
        }
      }

      fake.releaseDeltas();
      const asking = size === MEDIUM ? "Waiting for you" : "Waiting for your answer";
      yield* shows(page, `● Round 1  ${asking}`, "1h 05m");
      clock.now += 190;
      yield* shows(page, `● Round 1  ${size === MEDIUM ? asking : `${asking} · 3m 10s`}`, "1h 08m");
    });

    it(`counts a pause from its own start, inside the Round's time, at ${at}`, function* () {
      const clock = yield* stoppedClock();
      const page = yield* useReplPage({ size });
      page.repl.fake.script({ held: true, reply: "Reviewed." });
      yield* pasteDraft(page, '<Session><Prompt text="review" /></Session>\n\nDone.');
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.repl.fake.holdingTurns(1);
      clock.now = 1005;
      yield* page.press("Pause");
      yield* shows(page, "‖ Round 1  Pausing…", "5s");
      clock.now = 1015;
      yield* shows(page, "‖ Round 1  Pausing… · 10s", "15s");
      page.repl.fake.releaseTurn();
      yield* shows(page, "‖ Round 1  Paused", "15s");
      clock.now = 1024;
      yield* shows(page, "‖ Round 1  Paused", "24s");
      clock.now = 1315;
      yield* shows(page, "‖ Round 1  Paused · 5m 00s", "5m 15s");
      yield* page.press("Resume");
      yield* page.until("the Round over", () => runningRow(page) === undefined);
    });

    it(`counts a permission request from its own start at ${at}`, function* () {
      const clock = yield* stoppedClock();
      const page = yield* useReplPage({ size });
      page.repl.fake.script({ held: true, reply: "Ready." });
      page.repl.fake.script({ requestsTool: "git push", reply: "Pushed." });
      yield* pasteDraft(
        page,
        '<Session><Prompt text="prepare" /><Prompt text="publish" /></Session>',
      );
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.repl.fake.holdingTurns(1);
      // A request does not open over a draft someone is writing, so the row stays in view.
      yield* pasteDraft(page, "The next Round");
      clock.now = 1007;
      page.repl.fake.releaseTurn();
      if (size === NARROW) {
        yield* shows(page, "● Round 1  waiting for permission", "7s");
        clock.now = 1016;
        yield* shows(page, "● Round 1  waiting for permission", "16s");
        clock.now = 1017;
        yield* shows(page, "● Round 1  waiting for permission · 10s", "17s");
      } else if (size === WIDE) {
        // [Permission requested] ends the row, so the wait gives up its own time
        // and some of its words before the Round gives up its time.
        yield* shows(page, "● Round 1  waiting for…", "7s");
        clock.now = 1017;
        yield* shows(page, "● Round 1  waiting fo…", "17s");
      } else {
        // It leaves 13 cells here. The Round's time is drawn whole or not at all.
        yield* shows(page, "● Round 1", "7s");
        clock.now = 1017;
        yield* page.until("no part of a time", () => runningRow(page) === "● Round 1  w…");
      }
    });

    it(`gives no time for a Round an earlier process started, at ${at}`, function* () {
      const clock = yield* stoppedClock();
      const dataRoot = yield* useTemporary("xmd-running-row-");
      const location = yield* scoped(function* () {
        const page = yield* useReplPage({ size, dataRoot });
        yield* pasteDraft(page, `${QUESTION}\n\nDecision: {answer.decision}`);
        yield* page.press("Submit", { onRow: "Discard" });
        yield* page.until("the question", (one) => one.shows("Answer"));
        page.repl.terminal.end();
        while (page.repl.outcome() === undefined) {
          yield* sleep(5);
        }
        const outcome = page.repl.outcome();
        if (outcome === undefined || !outcome.ok) {
          throw new Error("the first process did not leave with a location");
        }
        return outcome.value.location;
      });
      const page = yield* useReplPage({ size, dataRoot, location });
      // The question is asked again here, so this process knows when that began.
      const asking = size === MEDIUM ? "Waiting for you" : "Waiting for your answer";
      yield* page.until(
        "the wait",
        () => runningRow(page)?.endsWith("Waiting for your answer") === true,
      );
      clock.now = 1010;
      yield* page.until(
        "the wait's time alone",
        () => runningRow(page) === `● Round 1  ${asking} · 10s`,
      );
    });
  }
});
