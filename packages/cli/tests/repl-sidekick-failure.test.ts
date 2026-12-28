import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import {
  composerFocused,
  composerHolds,
  sidekickIdle,
  SIDEKICK_TABS,
  typed,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-sidekick-failure.test.ts";
const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };
const WIDE: readonly ReplTerminalSize[] = [
  { columns: 160, rows: 36 },
  { columns: 120, rows: 30 },
];
const BAR = { onRow: "XMD REPL" };
const FIRST = "The provider dropped the first reply.";
const SECOND = "The provider dropped the second reply.";
const THIRD = "The provider dropped the third reply.";

/** Whether the narrow switcher carries the red failure mark after Sidekick. */
function marked(reading: ScreenReading): boolean {
  return (reading.rows[0] ?? "").trimEnd().endsWith("Sidekick ×");
}

/** Whether the line under the conversation's tabs marks the one at `column`. */
function underlined(reading: ScreenReading, column: number): boolean {
  return reading.rows[3]?.[column + 1] === "━";
}

/** Where the wide tabs after Sidekick stand, and the line under the open one. */
function tabLine(reading: ScreenReading) {
  return {
    todo: reading.locate("Todo", SIDEKICK_TABS).column,
    bindings: reading.locate("Bindings", SIDEKICK_TABS).column,
    line: reading.rows[3],
  };
}

/** Whether the wide Sidekick tab carries `mark` in the cells after its label. */
function tabMarked(reading: ScreenReading, mark: string): boolean {
  return reading.found(`Sidekick ${mark}`, SIDEKICK_TABS) === 1;
}

/** Select Sidekick's conversation from its Todo tab, so the composer takes the keys. */
function* intoMessage(page: ReplPage): Operation<void> {
  const todo = page.screen().locate("Todo", SIDEKICK_TABS).column;
  const sidekick = page.screen().locate("Sidekick", SIDEKICK_TABS).column;
  yield* page.press("Todo", SIDEKICK_TABS);
  yield* page.until("Todo open", (one) => underlined(one, todo));
  yield* page.press("Sidekick", SIDEKICK_TABS);
  yield* page.until(
    "the conversation with its composer focused",
    (one) => underlined(one, sidekick) && composerFocused(one),
  );
}

function* send(page: ReplPage, text: string): Operation<void> {
  yield* intoMessage(page);
  yield* typed(page, text);
  yield* page.key("Enter");
  yield* page.until("the message sent", (one) => !composerHolds(one, text));
}

function submitting(source: string): string {
  return [
    '<Let as="code" select="code">',
    "````xmd",
    source,
    "````",
    "</Let>",
    "<REPL.EntryInput>{code}</REPL.EntryInput>",
    "<REPL.Submit />",
    "",
  ].join("\n");
}

/** A reason that takes more rows than the chat has at 72x20. */
const LONG = Array.from(
  { length: 12 },
  (_, at) => `Reason part ${at + 1} says why the automatic reply failed.`,
).join(" ");

describe("A failed Sidekick reply in the workspace", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("marks only a failure nobody has seen and reveals it with focus on its own Retry at 72x20", function* () {
    const page = yield* useReplPage({ size: NARROW });

    // Arriving in view: said inline, no mark, no box, and focus stays put.
    page.repl.fake.script({ reply: "", failure: FIRST });
    yield* send(page, "Where is parcel A-14?");
    const seen = yield* page.until(
      "the first failure inline",
      (one) => one.shows("× Reply failed") && one.shows(FIRST) && sidekickIdle(one),
    );
    expect(marked(seen)).toBe(false);
    expect(seen.shows("Click X or press Esc")).toBe(false);
    expect(seen.shows("× reply failed")).toBe(false);
    expect(seen.shows("Retry")).toBe(true);
    expect(composerFocused(seen)).toBe(true);

    // Arriving behind Rounds: the switcher marks it in its reserved cells.
    page.repl.fake.script({ held: true, reply: "", failure: SECOND });
    yield* send(page, "Weigh parcel A-14.");
    yield* page.repl.fake.holdingTurns(1);
    yield* typed(page, "unsent note");
    const before = page.screen().locate("Sidekick", BAR).column;
    yield* page.press("Rounds", BAR);
    yield* page.until("Rounds open", (one) => one.composer === undefined);
    page.repl.fake.releaseTurn();
    const hidden = yield* page.until("the failure mark", marked);
    const mark = hidden.locate("Sidekick ×", BAR);
    expect(mark.column).toBe(before);
    expect(page.repl.terminal.screen?.styleAt(mark.column + 9, 0).foreground).toBe(
      REPL_PALETTE.failure,
    );

    // Activating the marked view reveals the failure and focuses its Retry.
    yield* page.press("Sidekick", BAR);
    const revealed = yield* page.until(
      "the second failure revealed with Retry focused",
      (one) => one.shows(SECOND) && one.focuses("Retry"),
    );
    expect(marked(revealed)).toBe(false);
    expect(composerHolds(revealed, "unsent note")).toBe(true);

    // That Retry sends the second request again, and the draft stays.
    page.repl.fake.script({ reply: "<Output>Weighed at 2 kg.</Output>" });
    yield* page.key("Enter");
    const retried = yield* page.until(
      "the retried reply",
      (one) => one.shows("Weighed at 2 kg.") && sidekickIdle(one),
    );
    expect(page.repl.fake.prompts.at(-1)).toContain("Weigh parcel A-14.");
    expect(page.repl.fake.prompts.at(-1)).not.toContain("Where is parcel A-14?");
    expect(composerHolds(retried, "unsent note")).toBe(true);
    expect(marked(retried)).toBe(false);

    // Arriving below a conversation scrolled away from its end: marked while open.
    // The kept note is the message this time.
    page.repl.fake.script({ held: true, reply: "", failure: THIRD });
    yield* intoMessage(page);
    yield* page.key("Enter");
    yield* page.repl.fake.holdingTurns(1);
    const chat = page.screen().locate("Weigh parcel A-14.");
    yield* page.wheel("up", chat, 10);
    yield* page.until("scrolled to the first message", (one) => one.shows("[U] Where is"));
    page.repl.fake.releaseTurn();
    const away = yield* page.until("the mark while scrolled away", marked);
    expect(away.shows(THIRD)).toBe(false);
    expect(composerHolds(away, "unsent note")).toBe(false);

    yield* page.press("Sidekick", BAR);
    const back = yield* page.until(
      "the third failure revealed",
      (one) => one.shows(THIRD) && !marked(one),
    );
    expect(back.shows("Click X or press Esc")).toBe(false);
  });

  it("reveals a failure whose reason outgrows the chat from its first row at 72x20", function* () {
    const page = yield* useReplPage({ size: NARROW });
    page.repl.fake.script({ reply: submitting('<Let as="parcel" value="A-14" />') });
    page.repl.fake.script({ held: true, reply: "", failure: LONG });
    yield* send(page, "Record parcel A-14.");
    yield* page.repl.fake.holdingTurns(1);
    yield* typed(page, "kept draft");
    yield* page.press("Rounds", BAR);
    yield* page.until("Rounds open", (one) => one.composer === undefined);
    page.repl.fake.releaseTurn();
    yield* page.until("the failure mark", marked);

    yield* page.press("Sidekick", BAR);
    const revealed = yield* page.until(
      "the automatic failure from its first row",
      (one) => one.shows("↳ × Sidekick reply failed") && !marked(one),
    );
    // Its title and the start of its reason, though the end is out of view.
    expect(revealed.shows("Reason part 1 says")).toBe(true);
    expect(revealed.shows("Reason part 12 says")).toBe(false);
    // No button to focus: the composer takes it, as activation usually does.
    expect(composerFocused(revealed)).toBe(true);
    expect(composerHolds(revealed, "kept draft")).toBe(true);
  });

  for (const size of WIDE) {
    it(`keeps the wide mark in the gap after Sidekick, under a question's, at ${size.columns}x${size.rows}`, function* () {
      const page = yield* useReplPage({ size });
      page.repl.fake.script({ reply: `<Output>${TALL}</Output>` });
      yield* send(page, "Where is parcel A-14?");
      yield* page.until("the tall reply", (one) => one.shows("Line 40.") && sidekickIdle(one));

      // Arriving below a conversation scrolled away from its end: the open tab
      // is marked, and its line and every later tab stay where they were.
      page.repl.fake.script({ held: true, reply: "", failure: LONGER });
      yield* send(page, "Weigh parcel A-14.");
      yield* page.repl.fake.holdingTurns(1);
      const pane = page.screen().locate("Sidekick", SIDEKICK_TABS);
      yield* page.wheel("up", { column: pane.column + 4, row: pane.row + 8 }, 40);
      yield* page.until("scrolled to the first message", (one) => one.shows("[U] Where is"));
      const open = tabLine(page.screen());
      page.repl.fake.releaseTurn();
      const away = yield* page.until("the mark on the open tab", (one) => tabMarked(one, "×"));
      expect(tabLine(away)).toEqual(open);
      const cross = away.locate("Sidekick ×", SIDEKICK_TABS);
      expect(page.repl.terminal.screen?.styleAt(cross.column + 9, cross.row).foreground).toBe(
        REPL_PALETTE.failure,
      );
      expect(away.rows[3]?.slice(cross.column - 1).match(/━+/)?.[0]).toBe("━━━━━━━━");

      // A question asked next, with the failure's title still above the chat's
      // end, takes those cells in amber behind Todo, and the failure's gives way.
      expect(composerFocused(away)).toBe(true);
      page.repl.fake.script({ reply: ASKING });
      yield* typed(page, "Ask me first.");
      yield* page.key("Enter");
      yield* page.until("the question arriving", (one) => one.shows("Answer Sidekick"));
      expect(page.screen().shows("× Reply failed")).toBe(false);
      yield* page.press("Todo", SIDEKICK_TABS);
      const asking = yield* page.until(
        "the question's mark in place of the failure's",
        (one) => underlined(one, open.todo) && tabMarked(one, "?"),
      );
      expect(tabMarked(asking, "×")).toBe(false);
      expect([tabLine(asking).todo, tabLine(asking).bindings]).toEqual([open.todo, open.bindings]);
      const ask = asking.locate("Sidekick ?", SIDEKICK_TABS);
      expect(page.repl.terminal.screen?.styleAt(ask.column + 9, ask.row).foreground).toBe(
        REPL_PALETTE.waiting,
      );

      // Activating Sidekick then goes to the question, as it always did, and
      // never to the failure or its Retry.
      yield* page.press("Sidekick", SIDEKICK_TABS);
      const question = yield* page.until(
        "the question in its pane",
        (one) => underlined(one, ask.column) && one.shows("Answer Sidekick"),
      );
      // The reading somebody scrolled to, not one placed at the failure.
      expect(question.shows("[U] Where is parcel A-14?")).toBe(true);
      expect(question.focuses("Retry")).toBe(false);
      expect(question.shows("× Reply failed")).toBe(false);
      expect(tabMarked(question, "×")).toBe(false);
    });
  }
});

/** A reply that asks something and waits for its answer. */
const ASKING =
  '<Elicit as="answer"><Form.Input name="message" label="message" required />Pick one first.</Elicit>\n';

/** A reason taller than the chat at every wide size. */
const LONGER = Array.from(
  { length: 40 },
  (_, at) => `Reason part ${at + 1} says why the reply failed.`,
).join(" ");

/** A reply taller than the chat at every wide size. */
const TALL = Array.from({ length: 40 }, (_, at) => `Line ${at + 1}.`).join("\n\n");
