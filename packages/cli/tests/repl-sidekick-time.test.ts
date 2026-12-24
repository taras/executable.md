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
import {
  composerShown,
  entrySettles,
  paneLines,
  pressNumber,
  SEND,
  sidekickIdle,
  TRAY_CONTROLS,
  typed,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-sidekick-time.test.ts";
const SIZES: readonly ReplTerminalSize[] = [
  { columns: 160, rows: 36 },
  { columns: 120, rows: 30 },
  { columns: 72, rows: 20 },
];

const ROUND = [
  '<Session name="review"><Prompt text="look" /></Session>',
  "",
  '<Elicit schema={{type:"object",properties:{decision:{type:"string",enum:["go"]}},' +
    'required:["decision"],additionalProperties:false}} as="answer">Go?</Elicit>',
].join("\n");

function submits(round: string): string {
  return [
    '<Let as="code" select="code">',
    "````xmd",
    round,
    "````",
    "</Let>",
    "<REPL.EntryInput>{code}</REPL.EntryInput>",
    "<REPL.Submit />",
  ].join("\n");
}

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

const HEADING = "[R] Round 1 · ● running";

/** The one row of the conversation that says `words`. */
function saying(page: ReplPage, words: string): string {
  return (
    paneLines(page.screen())
      .find((row) => row.includes(words))
      ?.trimEnd() ?? ""
  );
}

/** Wait for `words` with `time` at the right end of the same row. */
function* totals(page: ReplPage, words: string, time: string): Operation<void> {
  yield* page.until(`"${words}" ending in ${time}`, () =>
    saying(page, words).endsWith(`  ${time}`),
  );
}

/** Wait for the row that says `words` to end in a dot and `time`, however its label was cut. */
function* counts(page: ReplPage, words: string, time: string): Operation<void> {
  yield* page.until(`"${words}" counting ${time}`, () =>
    saying(page, words).endsWith(` · ${time}`),
  );
}

/** Open a view where one is drawn at a time. */
function* open(page: ReplPage, view: "Rounds" | "Sidekick"): Operation<void> {
  const { columns } = page.screen().size;
  if (columns === 72) {
    yield* page.press(view, { within: { top: 0, bottom: 1, left: 0, right: columns } });
    yield* page.until(
      `the ${view} view`,
      (one) => one.shows("Send sidekick a message") === (view === "Sidekick"),
    );
  }
}

function colourOf(page: ReplPage, on: string, words: string): number | undefined {
  const { rows } = page.screen();
  const row = rows.findIndex((one) => one.includes(on));
  return page.repl.terminal.screen?.styleAt(rows[row].lastIndexOf(words), row).foreground;
}

describe("the Sidekick conversation: whose time each row shows", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const size of SIZES) {
    it(`gives the Round and the Sidekick's turn their totals at ${size.columns}x${size.rows}`, function* () {
      const clock = yield* stoppedClock();
      const page = yield* useReplPage({ size });
      const { fake } = page.repl;
      fake.script({ held: true, reply: submits(ROUND) });
      fake.script({ held: true, reply: "Looked." });
      fake.script({ held: true, reply: "<Output>Noted.</Output>\n" });

      yield* page.until("the composer", composerShown);
      yield* typed(page, "check");
      yield* page.press(SEND, TRAY_CONTROLS);
      yield* totals(page, "[S] ⠋ Sidekick · working", "0s");
      yield* fake.holdingTurns(1);
      clock.now = 1030;
      yield* totals(page, "[S] ⠹ Sidekick · working", "30s");
      fake.releaseTurn();

      // The Round starts its own count, and the Sidekick's turn goes on with its.
      yield* totals(page, HEADING, "0s");
      yield* counts(page, "· review · ", "0s");
      yield* totals(page, "Sidekick · waiting for Round 1", "30s");
      yield* fake.holdingTurns(1);
      clock.now = 1090;
      yield* totals(page, HEADING, "1m 00s");
      yield* counts(page, "· review · ", "1m 00s");
      yield* totals(page, "⠹ Sidekick · waiting for Round 1", "1m 30s");
      const ends = [HEADING, "Sidekick · waiting"].map(
        (words) =>
          page
            .screen()
            .rows.find((row) => row.includes(words))
            ?.trimEnd()
            .replace(/│$/, "")
            .trimEnd().length,
      );
      expect(ends[0]).toBe(ends[1]);
      expect(colourOf(page, HEADING, "1m 00s")).toBe(REPL_PALETTE.muted);
      expect(colourOf(page, "Sidekick · waiting", "1m 30s")).toBe(REPL_PALETTE.muted);
      expect(colourOf(page, "Sidekick · waiting", "waiting")).toBe(REPL_PALETTE.waiting);

      // A pause is inside the Round's time. A time that has stopped drops its zero.
      yield* open(page, "Rounds");
      yield* page.press("Pause");
      yield* page.until("the pause asked for", (one) => one.shows("‖ Round 1  Paus"));
      fake.releaseTurn();
      yield* page.until("the pause held", (one) => one.shows("‖ Round 1  Paused"));
      clock.now = 1130;
      yield* open(page, "Sidekick");
      yield* totals(page, HEADING, "1m 40s");
      yield* counts(page, "· review · ", "1m");
      yield* open(page, "Rounds");
      yield* page.press("Resume");
      yield* page.until("the question", (one) => one.shows("Answer"));

      // So is a wait for an answer.
      clock.now = 1030 + 3600 + 5 * 60;
      yield* open(page, "Sidekick");
      yield* totals(page, "[R] Round 1 · ? waiting for your answer", "1h 05m");
      yield* totals(page, "Sidekick · waiting for Round 1", "1h 05m");
      yield* counts(page, "Elicit", "1h 03m");
    });

    it(`keeps the time a completed or failed Round took at ${size.columns}x${size.rows}`, function* () {
      const clock = yield* stoppedClock();
      const dataRoot = yield* useTemporary("xmd-sidekick-time-");
      const look = '<Session name="review"><Prompt text="look" /></Session>';
      const rounds = [
        { round: look, seconds: 200, heading: "Round 1 · ✓ completed ›", time: "3m 20s" },
        {
          round: `${look}\n\n\`\`\`sh exec\nexit 3\n\`\`\``,
          seconds: 1800,
          heading: "Round 2 · × failed ›",
          time: "30m",
        },
        { round: look, seconds: 0, heading: "Round 3 · ✓ completed ›", time: "<1s" },
      ];
      const location = yield* scoped(function* () {
        const page = yield* useReplPage({ size, dataRoot });
        const { fake } = page.repl;
        yield* page.until("the composer", composerShown);
        for (const [at, one] of rounds.entries()) {
          fake.script({ reply: submits(one.round) });
          fake.script({ held: true, reply: "Looked." });
          fake.script({ held: true, reply: "<Output>Noted.</Output>\n" });
          yield* typed(page, "check");
          yield* page.press(SEND, TRAY_CONTROLS);
          yield* totals(page, `[R] Round ${at + 1} · ● running`, "0s");
          yield* fake.holdingTurns(1);
          clock.now += one.seconds;
          fake.releaseTurn();

          // The Round is over while the Sidekick's turn goes on, and only one time moves.
          yield* totals(page, one.heading, one.time);
          yield* fake.holdingTurns(1);
          clock.now += 65;
          yield* page.until("the Sidekick's time moving", () =>
            /  \d+m \d\ds$/.test(saying(page, " Sidekick · ")),
          );
          yield* totals(page, one.heading, one.time);
          expect(colourOf(page, one.heading, one.time)).toBe(REPL_PALETTE.muted);
          expect(colourOf(page, one.heading, "Round")).not.toBe(REPL_PALETTE.muted);
          fake.releaseTurn();
          yield* page.until("the Sidekick idle", sidekickIdle);
          yield* totals(page, one.heading, one.time);
        }

        if (size.columns !== 72) {
          // Reading an earlier Round changes no time.
          for (const one of rounds.slice(1)) {
            yield* totals(page, one.heading, one.time);
          }
          yield* pressNumber(page, 2);
          yield* page.until("Round 2 being read", (one) => one.rows[2].includes("Round 2"));
          yield* totals(page, "Round 2 · × failed ›", "30m");
        }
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

      // Nothing saved how long they took, so the next process does not say.
      const page = yield* useReplPage({ size, dataRoot, location });
      yield* entrySettles(page, 3, "ok");
      yield* open(page, "Sidekick");
      for (const one of size.columns === 72 ? rounds.slice(2) : rounds.slice(1)) {
        yield* page.until(`"${one.heading}" without a time`, () =>
          saying(page, one.heading).endsWith(one.heading),
        );
      }
    });
  }
});
