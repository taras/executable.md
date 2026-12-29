import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { Stdio } from "@effectionx/process";
import { withResolvers } from "effection";
import type { Operation } from "effection";
import { API } from "@executablemd/runtime";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import {
  pasteDraft,
  pressNumber,
  RAIL,
  railMark,
  sendMessage,
  sidekickIdle,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-round-panels.test.ts";

const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };
const MEDIUM: ReplTerminalSize = { columns: 160, rows: 36 };
const WIDE: ReplTerminalSize = { columns: 320, rows: 50 };

/**
 * A Round whose first step settles with a rendered result before the command
 * that holds. The settled step's result belongs in Output, never in Source.
 */
const ROUND = [
  "<!-- Run the watcher tests. -->",
  "",
  "<Json value={41 + 1} />",
  "",
  "```sh exec",
  "deno task test main-health-watch",
  "```",
].join("\n");

const LINES = Array.from({ length: 12 }, (_, at) => `line-${String(at + 1).padStart(2, "0")}`);

interface Held {
  readonly page: ReplPage;
  /** Let the command write `line-13` and hold again. */
  readonly more: () => void;
  /** Let the command write `line-final`, exit, and the Round settle. */
  readonly release: () => Operation<void>;
}

/** The Round running, its command holding after it has written twelve lines. */
function* running(size: ReplTerminalSize): Operation<Held> {
  const more = withResolvers<void>();
  const gate = withResolvers<void>();
  const wrote = withResolvers<void>();
  const encoder = new TextEncoder();
  yield* API.Process.around({
    *exec() {
      for (const one of LINES) {
        yield* Stdio.operations.stdout(encoder.encode(`${one}\n`));
      }
      wrote.resolve();
      yield* more.operation;
      yield* Stdio.operations.stdout(encoder.encode("line-13\n"));
      yield* gate.operation;
      yield* Stdio.operations.stdout(encoder.encode("line-final\n"));
      return { exitCode: 0, stdout: undefined, stderr: undefined };
    },
  });
  const page = yield* useReplPage({ size });
  yield* pasteDraft(page, ROUND);
  yield* page.press("Submit", { onRow: "Discard" });
  yield* page.until("Round 1 admitted", (one) => railMark(one, 1) !== undefined);
  yield* wrote.operation;
  yield* page.until("the twelfth line in Output", (one) => one.shows("line-12"));
  return {
    page,
    more: () => more.resolve(),
    *release() {
      more.resolve();
      gate.resolve();
      yield* page.until(
        "the settled Round without an activity row",
        (one) => railMark(one, 1) === RAIL.ok && !one.shows("● Round 1"),
      );
    },
  };
}

/** Press, and wait for the screen it draws before anything else is sent. */
function* settle(page: ReplPage, press: () => Operation<void>): Operation<void> {
  const before = page.screen().index;
  yield* press();
  yield* page.until("the screen after the press", (one) => one.index > before);
}

/** The row a text first appears on. */
function rowOf(one: ScreenReading, text: string): number {
  return one.rows.findIndex((row) => row.includes(text));
}

/** The rows of the Round pane between two row indexes, exclusive. */
function between(one: ScreenReading, after: number, before: number): readonly string[] {
  return one.rows.slice(after + 1, before);
}

/** The row Output's heading stands on when it is drawn on the rule. */
function stackedHeading(one: ScreenReading): number {
  return one.rows.findIndex((row) => /Output ─{8,}/.test(row));
}

/** The Round pane's title rule: the first rule below the Round's title. */
function titleRule(one: ScreenReading): number {
  const title = rowOf(one, "Round 1");
  return one.rows.findIndex((row, at) => at > title && /─{20,}/.test(row));
}

/**
 * A Round that renders a heading, a line too long for Output's width and a
 * second heading before the command that holds.
 */
const REPORT = [
  "# Report",
  "First finding: the watcher reports a cancelled run as passing when its last poll times out.",
  "",
  "",
  "## Next",
  "Second finding.",
  "",
  "```sh exec",
  "deno task test main-health-watch",
  "```",
].join("\n");

describe("Round Source and Output panels", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("stacks five Source rows over five Output rows at 72×20 and keeps them through settlement", function* () {
    const held = yield* running(NARROW);
    const { page } = held;
    const live = page.screen();
    const heading = stackedHeading(live);
    expect(heading).toBeGreaterThan(0);
    expect(live.shows("Output · live")).toBe(false);
    expect(live.shows("Source")).toBe(false);
    // Output's heading is on the rule, at the column the Round's title starts.
    expect(live.rows[heading].indexOf("Output")).toBe(
      live.rows[rowOf(live, "Round 1")].indexOf("Round 1"),
    );
    expect(heading - titleRule(live) - 1).toBe(5);
    // Five Output rows, then the rule above the Round's status.
    const status = rowOf(live, "● Round 1");
    expect(status - heading - 2).toBe(5);
    expect(live.rows[status - 1]).toMatch(/^─+$/);
    // Source is the admitted document: the settled step keeps its source line.
    const source = between(live, titleRule(live), heading).join("\n");
    expect(source).toContain("<!-- Run the watcher tests. -->");
    expect(source).toContain("<Json");
    expect(source).not.toMatch(/^\s*│?\s*42\s*$/m);
    // Output follows its end: the twelfth line is its last written row, and
    // the running command's band stands below it, in place of the empty line
    // its newline opened, which this short panel has no row for.
    expect(rowOf(live, "line-12")).toBe(heading + 4);
    expect(live.rows[heading + 5].trim()).toMatch(/^[⠋⠙⠹⠸] Shell {2}running +\d+s$/);
    expect(live.shows("line-07")).toBe(false);

    yield* held.release();
    const settled = page.screen();
    expect(stackedHeading(settled)).toBe(heading);
    expect(settled.shows("Source")).toBe(false);
    expect(settled.shows("Output · live")).toBe(false);
    // Five Source rows and five Output rows, as while it ran: the rule stays,
    // and the status row's place is kept blank above the controls.
    expect(heading - titleRule(settled) - 1).toBe(5);
    expect(settled.rows[status - 1]).toMatch(/^─+$/);
    expect(settled.rows[status].trim()).toBe("");
    expect(rowOf(settled, "+ New Round")).toBe(status + 1);
    const output = between(settled, heading, status - 1);
    expect(output.length).toBe(5);
    // Still at its end, with the line that arrived before settling.
    expect(output.some((row) => row.includes("line-final"))).toBe(true);
    expect(output.some((row) => row.includes("line-12"))).toBe(true);
  });

  it("scrolls only the reading under the wheel, and Output follows again from its end", function* () {
    const held = yield* running(NARROW);
    const { page } = held;
    const before = page.screen();
    const heading = stackedHeading(before);
    const sourceRows = between(before, titleRule(before), heading);
    const outputCell = { row: heading + 2, column: 4 };

    yield* page.wheel("up", outputCell, 3);
    const browsed = yield* page.until("Output moved up", (one) => !one.shows("line-12"));
    expect(between(browsed, titleRule(browsed), heading)).toEqual(sourceRows);
    const held13 = between(browsed, heading, heading + 6);

    held.more();
    yield* page.until("the reading after line-13 arrived", (one) => one.index > browsed.index);
    // Browsed away, Output holds where the reader left it.
    expect(between(page.screen(), heading, heading + 6)).toEqual(held13);
    expect(page.screen().shows("line-13")).toBe(false);

    // Source scrolls under its own pointer and leaves Output alone.
    yield* page.wheel("down", { row: titleRule(before) + 2, column: 6 }, 3);
    const moved = yield* page.until(
      "Source moved",
      (one) => between(one, titleRule(one), heading).join("\n") !== sourceRows.join("\n"),
    );
    expect(between(moved, heading, heading + 6)).toEqual(held13);

    // A click enters Source, and Tab moves to Output: Home reaches its first line
    // while Source stays where the wheel left it.
    const sourceMoved = between(moved, titleRule(moved), heading);
    yield* settle(page, () => page.click({ row: titleRule(moved) + 1, column: 6 }));
    yield* settle(page, () => page.key("Tab"));
    yield* page.key("Home");
    const first = yield* page.until("Output at its first line", (one) =>
      between(one, heading, heading + 6).some((row) => row.trim() === "42"),
    );
    expect(between(first, titleRule(first), heading)).toEqual(sourceMoved);

    // Back at its end, Output follows the newest line again.
    yield* page.key("End");
    yield* page.until("Output at its end", (one) => rowOf(one, "line-13") === heading + 4);
    yield* held.release();
    yield* page.until("Output followed to line-final", (one) =>
      between(one, heading, rowOf(one, "+ New Round")).some((row) => row.includes("line-final")),
    );
  });

  it("stacks the readings at 160×36 and enters the reading that is clicked", function* () {
    const held = yield* running(MEDIUM);
    const { page } = held;
    const live = page.screen();
    const heading = stackedHeading(live);
    expect(heading).toBeGreaterThan(0);
    const title = live.rows[rowOf(live, "Round 1")];
    expect(live.rows[heading].indexOf("Output")).toBe(title.indexOf("Round 1"));
    const sourceRows = heading - titleRule(live) - 1;
    const status = rowOf(live, "● Round 1");
    // About half each: Output takes the odd row.
    expect(Math.abs(status - heading - 1 - sourceRows)).toBeLessThanOrEqual(2);

    // A click enters Output: Home takes it to its first line.
    const outputArea = (one: ScreenReading) => between(one, heading, status - 1);
    yield* settle(page, () =>
      page.click({ row: heading + 3, column: title.indexOf("Round 1") + 2 }),
    );
    yield* page.key("Home");
    const top = yield* page.until("Output at its first line", (one) =>
      outputArea(one).some((row) => /│\s+42\s+│/.test(row)),
    );
    // A click enters Source, so End reaches Source and never the Output left at
    // its first line, which holds that place through settlement.
    yield* settle(page, () =>
      page.click({ row: titleRule(live) + 2, column: title.indexOf("Round 1") + 4 }),
    );
    yield* page.key("End");
    yield* held.release();
    const settled = page.screen();
    expect(stackedHeading(settled)).toBe(heading);
    expect(settled.shows("Output · live")).toBe(false);
    expect(outputArea(settled)[0]).toEqual(outputArea(top)[0]);
    expect(outputArea(settled).some((row) => /│\s+42\s+│/.test(row))).toBe(true);
  });

  it("gives text and keys read in one burst with a click to the reading the click entered", function* () {
    const held = yield* running(MEDIUM);
    const { page } = held;
    const live = page.screen();
    const heading = stackedHeading(live);
    const column = live.rows[rowOf(live, "Round 1")].indexOf("Round 1") + 2;
    const status = rowOf(live, "● Round 1");
    const outputArea = (one: ScreenReading) => between(one, heading, status - 1);
    const atFirstLine = (one: ScreenReading) =>
      outputArea(one)[0].includes("<!-- Run the watcher tests. -->");
    expect(atFirstLine(live)).toBe(false);
    /** Press and release on a cell, as bytes to send with whatever follows. */
    const click = (row: number) =>
      `\x1b[<0;${column + 1};${row + 1}M\x1b[<0;${column + 1};${row + 1}m`;

    // With Sidekick's message box focused, a click into Output and the text
    // typed behind it arrive together: the text is never Sidekick's.
    const box = live.locate("Send sidekick a message");
    yield* settle(page, () => page.click(box));
    page.repl.terminal.feed(click(heading + 3) + "Zebra");
    // Home, read after the text, is the reading's too.
    yield* page.key("Home");
    const typed = yield* page.until("Output at its first line after the text", atFirstLine);
    expect(typed.shows("Zebra")).toBe(false);

    // With Sidekick's tab focused, ArrowDown behind a click into Output is the
    // reading's, never the tab's way down into Sidekick.
    yield* page.key("End");
    yield* page.until("Output at its end", (one) => !atFirstLine(one));
    yield* settle(page, () => page.key("Ctrl+G"));
    yield* settle(page, () => page.type("6"));
    page.repl.terminal.feed(click(heading + 3) + "\x1b[B");
    yield* page.key("Home");
    yield* page.until("Output at its first line after ArrowDown", atFirstLine);
    yield* held.release();
  });

  it("puts Output beside Source at 320×50 and keeps both through settlement", function* () {
    const held = yield* running(WIDE);
    const { page } = held;
    const live = page.screen();
    const heading = live.rows.findIndex((row) => /Source\s+│?\s*Output/.test(row));
    expect(heading).toBeGreaterThan(0);
    expect(live.shows("Output · live")).toBe(false);
    const row = live.rows[heading];
    const sourceAt = row.indexOf("Source");
    const outputAt = row.indexOf("Output");
    // One divider between the two readings.
    const divider = row.slice(sourceAt, outputAt);
    expect(divider.split("│").length - 1).toBe(1);
    // Source keeps its document; the settled result reads only in Output.
    const sourceColumn = (one: ScreenReading) =>
      one.rows.map((text) => text.slice(sourceAt, sourceAt + divider.indexOf("│"))).join("\n");
    const outputEnd = row.indexOf("│", outputAt);
    const outputColumn = (one: ScreenReading) =>
      one.rows.map((text) => text.slice(outputAt - 2, outputEnd)).join("\n");
    expect(sourceColumn(live)).toContain("<Json");
    expect(sourceColumn(live)).not.toMatch(/^\s*│?\s*42\s*$/m);
    expect(outputColumn(live)).toMatch(/^\s*42\s*$/m);
    expect(outputColumn(live)).toContain("Command stdout");

    yield* held.release();
    const settled = page.screen();
    expect(settled.rows[heading].indexOf("Source")).toBe(sourceAt);
    expect(settled.rows[heading].indexOf("Output")).toBe(outputAt);
    expect(outputColumn(settled)).toContain("line-final");
  });

  it("reads Output's headings and wrapped lines in the same rows before and after settlement", function* () {
    const gate = withResolvers<void>();
    yield* API.Process.around({
      *exec() {
        yield* Stdio.operations.stdout(new TextEncoder().encode("held\n"));
        yield* gate.operation;
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const page = yield* useReplPage({ size: MEDIUM });
    yield* pasteDraft(page, REPORT);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("the command writing", (one) => one.shows("held"));
    const live = page.screen();
    const heading = stackedHeading(live);
    const title = live.rows[rowOf(live, "Round 1")].indexOf("Round 1");
    const edge = live.rows[heading].indexOf("│", title);
    const output = (one: ScreenReading) =>
      between(one, heading, heading + 9).map((row) => row.slice(title, edge));
    // The running command's band below its line makes Output taller than its
    // panel, and Output follows that band until the reader moves it.
    const band = (one: ScreenReading) =>
      between(one, heading, rowOf(one, "● Round 1"))
        .map((row) => row.slice(title, edge))
        .some((row) => /^\s*[⠋⠙⠹⠸] Shell {2}running +\d+s\s*$/.test(row));
    yield* page.until("Output following its band", band);
    expect(output(page.screen())[0].includes("Report")).toBe(false);
    yield* settle(page, () => page.click({ row: heading + 3, column: title + 2 }));
    yield* page.key("Home");
    const top = yield* page.until("Output at its first line", (one) =>
      output(one)[0].includes("Report"),
    );
    const read = output(top);
    yield* page.key("End");
    yield* page.until(
      "Output at its band again",
      (one) => band(one) && !output(one)[0].includes("Report"),
    );
    // The wheel reaches the same first line.
    yield* page.wheel("up", { row: heading + 3, column: title + 2 }, 3);
    yield* page.until("Output at its first line by the wheel", (one) =>
      output(one)[0].includes("Report"),
    );
    // The wrapped line keeps its words, and one blank row separates it from
    // the next heading.
    const next = read.findIndex((row) => row.includes("Next"));
    expect(read[next - 1].trim()).toBe("");
    expect(read[next - 2].trim()).not.toBe("");

    gate.resolve();
    const settled = yield* page.until("Round 1 settled", (one) => railMark(one, 1) === RAIL.ok);
    expect(stackedHeading(settled)).toBe(heading);
    expect(output(settled)).toEqual(read);
  });

  it("keeps a wide receipt's Output at its first line while a Round runs", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const answer = Array.from(
      { length: 250 },
      (_, at) => `Answer row ${String(at).padStart(3, "0")}`,
    );
    yield* pasteDraft(page, answer.join("\n"));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("Round 1 settled", (one) => railMark(one, 1) === RAIL.ok);
    // Round 2 runs, holding in its command.
    const gate = withResolvers<void>();
    yield* API.Process.around({
      *exec() {
        yield* gate.operation;
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    yield* pasteDraft(page, "```sh exec\ndeno task test held\n```");
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("Round 2 running", (one) => railMark(one, 2) !== undefined);
    page.repl.fake.script({ reply: "<REPL.Entry.Output entry={1} />\n" });
    page.repl.fake.script({ reply: "<Output>Read it.</Output>\n" });
    yield* sendMessage(page, "read round one");
    yield* page.until("the reply", (one) => sidekickIdle(one) && one.shows("Read it."));
    yield* page.press("↳ Read Round 1's output");
    const receipt = yield* page.until(
      "the receipt's Source beside its Output",
      (one) =>
        one.shows("Receipt · turn") &&
        /Source\s+│\s+Output/.test(one.rows.find((row) => row.includes("Source")) ?? "") &&
        (one.shows('"entry": 1') || one.shows('"next": null')),
    );
    // Round 2 is running, but the receipt's Output is not its Output: it opens at
    // its first line rather than following an end.
    expect(railMark(receipt, 2)).not.toBe(RAIL.ok);
    expect(receipt.shows('"entry": 1')).toBe(true);
    expect(receipt.shows('"next": null')).toBe(false);
    gate.resolve();
  });

  it("keeps a running Prompt's reply out of Source, and in the inspected Prompt", function* () {
    const page = yield* useReplPage({ size: MEDIUM });
    page.repl.fake.script({ deltas: ["PARTIAL_REPLY_WITNESS ", "and the rest."], holdAfter: 1 });
    yield* pasteDraft(page, '<Session><Prompt text="review request" /></Session>\n');
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.repl.fake.streamingTurns(1);
    // The Transcript says the reply so far, so the frame has it.
    const live = yield* page.until(
      "the streamed reply in Transcript",
      (one) => one.shows("[A] review request · streaming") && one.shows("PARTIAL_REPLY_WITNESS"),
    );
    const heading = stackedHeading(live);
    const title = live.rows[rowOf(live, "Round 1")];
    const left = title.indexOf("│");
    const right = title.indexOf("│", left + 1);
    const source = between(live, titleRule(live), heading)
      .map((row) => row.slice(left, right))
      .join("\n");
    expect(source).toContain('<Prompt text="review request" />');
    expect(source).toContain("</Session>");
    expect(source).not.toContain("PARTIAL_REPLY_WITNESS");
    expect(source).not.toMatch(/^\W*Reply\s*│?$/m);
    expect(source).not.toContain("▍");
    // The inspected Prompt keeps the reply so far.
    yield* page.press("[A] review request · streaming");
    const inspected = yield* page.until("the inspected Prompt", (one) =>
      one.shows("Component-generated Prompt"),
    );
    const reply = rowOf(inspected, "Reply");
    expect(reply).toBeGreaterThan(rowOf(inspected, "review request"));
    const column = inspected.rows[reply].indexOf("Reply");
    expect(
      inspected.rows
        .slice(reply)
        .some((row) => row.slice(column).includes("PARTIAL_REPLY_WITNESS")),
    ).toBe(true);
    page.repl.fake.releaseDeltas();
  });

  it("says an older Round's position on its title above both readings", function* () {
    const page = yield* useReplPage({ size: MEDIUM });
    for (const [order, text] of [
      [1, "First answer."],
      [2, "Second answer."],
    ] as const) {
      yield* pasteDraft(page, `<Output>${text}</Output>`);
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until(`Round ${order} settled`, (one) => railMark(one, order) === RAIL.ok);
    }
    yield* pressNumber(page, 1);
    const older = yield* page.until(
      "the older Round's title",
      (one) => one.rows[2].includes("Round 1") && stackedHeading(one) > 2,
    );
    // Its number out of the current total, where the title row has room.
    expect(older.rows[2]).toMatch(/Round 1\s.*\b1\/2\b/);
    expect(between(older, stackedHeading(older), older.rows.length).join("\n")).toContain(
      "First answer.",
    );
  });
});
