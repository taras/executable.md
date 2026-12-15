import { openHistoryRounds } from "./support/screen-journeys.ts";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { sleep, scoped } from "effection";
import { useReplPage } from "./support/repl-page.ts";
import { generateTypingHistory } from "./support/typing-history.ts";
import { intoDraft, sendMessage } from "./support/screen-journeys.ts";

import { awaited } from "./support/mounted-repl.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { decodeLocation } from "../src/repl/route.ts";

function hasRound(row: string, round: number): boolean {
  return new RegExp(`(?:^|\\s)in +${round}(?:\\s|$)`).test(row);
}
const OWNER = "packages/cli/tests/repl-history-rounds.test.ts";
describe("History round controls", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("follows admissions in the recent range while keeping historical readings in place", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    yield* generateTypingHistory(page, 11, 24);
    for (let order = 12; order <= 17; order++) {
      page.repl.fake.script({
        held: true,
        reply: `<REPL.EntryInput>Parcel ${order} received.</REPL.EntryInput><REPL.Submit />`,
      });
    }
    page.repl.fake.script({ reply: "<Output>All parcels received.</Output>" });
    yield* sendMessage(page, "Record the parcels.");
    yield* page.repl.fake.holdingTurns(1);
    const footer = { onRow: "+ New Round" };
    yield* page.press("11 ✓", footer);
    yield* page.until(
      "steps for the selected Round",
      (one) => one.rows.at(-1)?.includes("Round 11") === true,
    );
    yield* page.press("Source");
    const source = yield* page.until("saved source", (one) => one.shows("<Output>TAIL-BEGIN"));
    yield* page.wheel("down", source.locate("TAIL-BEGIN"), 3);
    const scrolled = yield* page.until(
      "scrolled source",
      (one) => !one.shows("TAIL-BEGIN") && one.shows("TAIL-LINE"),
    );
    const anchor = scrolled.rows.findIndex((line) => line.includes("TAIL-LINE"));
    const [sourceLine] = scrolled.rows[anchor].match(/TAIL-LINE-\d+/) ?? [];
    expect(sourceLine).toBeDefined();
    yield* page.press("Round 11", footer);
    yield* page.until("recent range focused", (one) => one.shows("> 11 ✓"));
    for (let order = 12; order <= 15; order++) {
      yield* page.repl.fake.holdingTurns(1);
      page.repl.fake.releaseTurn();
      yield* page.until("new admission beside the selected Round", (one) =>
        one.shows(`11/${order}`),
      );
      const row = yield* page.until(
        "recent chip completes",
        (one) => one.rows.at(-1)?.includes(`${order} ✓`) === true,
      );
      expect(row.rows.at(-1)).toContain("> 11 ✓");
      expect(
        row.rows
          .at(-1)
          ?.match(/\d+(?= ✓)/g)
          ?.map(Number),
      ).toEqual(Array.from({ length: 10 }, (_, index) => order - 9 + index));
      expect(row.rows[anchor].match(/TAIL-LINE-\d+/)?.[0]).toBe(sourceLine);
    }
    yield* page.press("15 ✓", footer);
    yield* page.until("new chip opens its Output", (one) => one.shows("Parcel 15 received."));
    yield* page.repl.fake.holdingTurns(1);
    page.repl.fake.releaseTurn();
    yield* page.until(
      "steps stay open",
      (one) => one.shows("15/16") && one.rows.at(-1)?.includes("Round 15") === true,
    );
    yield* page.press("Round 15", footer);
    yield* page.until("returned chip focus", (one) => one.shows("> 15 ✓"));
    yield* page.press("History", footer);
    yield* page.until("older range available", (one) => one.shows("1–6"));
    yield* page.press("1–6", footer);
    yield* page.until("older range focused", (one) => one.shows("> 6 ✓"));
    yield* page.repl.fake.holdingTurns(1);
    page.repl.fake.releaseTurn();
    const older = yield* page.until("older range survives admission", (one) => one.shows("15/17"));
    expect(older.rows.at(-1)).toContain("> 6 ✓");
    expect(older.rows.at(-1)).not.toContain("17 ✓");
  });
  for (const size of [
    { columns: 160, rows: 36 },
    { columns: 72, rows: 20 },
  ]) {
    it(`selects both retained positions by pointer and keyboard at ${size.columns}`, function* () {
      const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
      yield* generateTypingHistory(page, 3, 1);
      if (size.columns === 72) {
        yield* page.resize(size);
      }
      for (const method of ["pointer", "keyboard"]) {
        for (const destination of ["Input", "Output"]) {
          yield* openHistoryRounds(page);
          yield* page.until("round controls", (one) => one.shows("in 3 ") && one.shows("out"));
          const input = page.screen().locate("in", { onRow: "in 3 " });
          const output = page.screen().locate("out", { onRow: "in 3 " });
          expect(input.row).toBe(output.row);
          expect(page.screen().rows[input.row]).toContain("✓");
          expect(page.screen().rows[input.row]).not.toMatch(
            /COMPLETED|ACTIVE|FAILED|INTERRUPTED|UNFINISHED/,
          );
          const glyph = page.screen().locate("✓", { onRow: "in 3 " });
          expect(page.repl.terminal.screen?.styleAt(glyph.column, glyph.row).foreground).toBe(
            REPL_PALETTE.success,
          );
          const number = page.screen().locate(" 3 ", { onRow: "in 3 " });
          expect(input.column).toBeLessThan(number.column);
          expect(number.column).toBeLessThan(output.column);
          expect(output.column).toBeLessThan(glyph.column);
          expect(page.repl.terminal.screen?.styleAt(number.column + 1, number.row).foreground).toBe(
            REPL_PALETTE.output,
          );
          expect(page.repl.terminal.screen?.styleAt(output.column, output.row).background).toBe(
            REPL_PALETTE.draftSurface,
          );
          const heading = page.screen().rows.findIndex((row) => row.trimEnd().endsWith("History"));
          expect(input.row).toBe(heading + 1);
          expect(page.screen().shows("Enter or click activates")).toBe(false);
          expect(page.screen().shows("Round 3:")).toBe(false);
          if (size.columns === 160) {
            expect(input.row).toBeLessThan(page.screen().locate("in", { onRow: "in 2 " }).row);
          }
          if (method === "pointer") {
            yield* page.press(destination === "Input" ? "in" : "out", { onRow: "in 3 " });
          } else {
            yield* page.until("Input focus", (one) =>
              one.rows.some((row) => hasRound(row, 3) && row.includes("> in")),
            );
            if (destination === "Output") {
              yield* page.key("ArrowRight");
              yield* page.until("Output focused", (one) => one.shows("> out"));
              const number = page.screen().locate(" 3 ", { onRow: "in 3 " });
              expect(
                page.repl.terminal.screen?.styleAt(number.column + 1, number.row).foreground,
              ).toBe(REPL_PALETTE.output);
              yield* page.until("Output focus", (one) => one.shows("> out"));
              yield* page.key("ArrowUp");
            }
            yield* page.key("Enter");
          }
          yield* page.until(
            "selected retained position",
            (one) =>
              one.shows("[live]") &&
              one.shows(destination === "Input" ? "UNFINISHED" : "COMPLETED"),
          );
          yield* page.key("Escape");
          yield* page.until("launcher restored", (one) => one.shows(">History"));
          yield* page.press("[live]");
          yield* page.until("live restored", (one) => !one.shows("[live]"));
          yield* sleep(30);
        }
      }
    });
  }
  it("keeps single-round Input and Output at their vertical edges", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    yield* generateTypingHistory(page, 1, 1);
    for (const destination of ["Input", "Output"]) {
      yield* openHistoryRounds(page);
      yield* page.until("single Input focused", (one) =>
        one.rows.some((row) => hasRound(row, 1) && row.includes("> in")),
      );
      if (destination === "Output") {
        yield* page.key("ArrowRight");
        yield* page.until("single Output focused", (one) => one.shows("> out"));
        yield* page.key("ArrowUp");
      } else {
        yield* page.key("ArrowDown");
      }
      yield* page.key("Enter");
      yield* page.until(
        "single edge selects intended position",
        (one) =>
          one.shows("[live]") && one.shows(destination === "Input" ? "UNFINISHED" : "COMPLETED"),
      );
      yield* page.key("Escape");
      yield* page.until("single edge launcher", (one) => one.shows(">History"));
      yield* page.press("[live]");
      yield* page.until("single edge live", (one) => !one.shows("[live]"));
    }
  });
  it("switches Positions and Rounds through the fixed Actions keyboard group", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    yield* generateTypingHistory(page, 2, 1);
    yield* openHistoryRounds(page);
    yield* page.until("Actions round drawer", (one) => one.shows("in 2 "));
    for (const target of ["Positions", "Rounds"]) {
      yield* page.key("Tab");
      yield* page.until("Actions enters Close", (one) => one.shows("> [close]"));
      yield* page.key("ArrowLeft");
      yield* page.until("mode action reached", (one) => one.shows(`> [${target}]`));
      yield* page.key("ArrowRight");
      yield* page.until("Close reached again", (one) => one.shows("> [close]"));
      yield* page.key("ArrowLeft");
      yield* page.until("mode action restored", (one) => one.shows(`> [${target}]`));
      yield* page.key("Enter");
      yield* page.until("mode switches", (one) =>
        one.shows(target === "Positions" ? "4 · Entry outcome recorded" : "in 2 "),
      );
    }
  });
  it("reaches an offscreen round and both positions by keyboard at narrow width", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    yield* generateTypingHistory(page, 20, 1);
    yield* page.resize({ columns: 72, rows: 20 });
    yield* openHistoryRounds(page);
    yield* page.until("Alt traversal drawer", (one) => one.shows("[Positions]"));
    yield* page.key("Home");
    const stops = Array.from({ length: 20 }, (_, at) => 20 - at).flatMap((round) =>
      ["Input", "Output"].map((destination) => ({ round, destination })),
    );
    const focused = (round: number, destination: string) => (one: { rows: readonly string[] }) =>
      one.rows.some(
        (row) =>
          hasRound(row, round) && row.includes(`> ${destination === "Input" ? "in" : "out"}`),
      );
    yield* page.until("Alt first Input", focused(20, "Input"));
    for (const stop of stops.slice(1)) {
      yield* page.key("Alt+ArrowDown");
      yield* page.until("Alt older control", focused(stop.round, stop.destination));
    }
    for (const stop of stops.slice(0, -1).reverse()) {
      yield* page.key("Alt+ArrowUp");
      yield* page.until("Alt newer control", focused(stop.round, stop.destination));
    }
    expect(page.screen().shows("[live]")).toBe(false);
    yield* page.key("Escape");
    yield* page.until("Alt traversal closes", (one) => one.shows(">History"));
    for (const destination of ["Input", "Output"]) {
      yield* openHistoryRounds(page);
      yield* page.until("round drawer ready", (one) => one.shows("[Positions]"));
      yield* page.key("Home");
      yield* page.until("newest round focused", (one) =>
        one.rows.some((row) => hasRound(row, 20) && row.includes("> in")),
      );
      expect(page.screen().rows.some((row) => hasRound(row, 1))).toBe(false);
      yield* page.key("End");
      yield* page.until("oldest round focused", (one) =>
        one.rows.some((row) => hasRound(row, 1) && row.includes("> in")),
      );
      if (destination === "Input") {
        yield* page.key("ArrowDown");
      }
      if (destination === "Output") {
        yield* page.key("ArrowRight");
        yield* page.until("oldest Output focused", (one) =>
          one.rows.some((row) => hasRound(row, 1) && row.includes("> out")),
        );
      }
      yield* page.key("Enter");
      yield* page.until(
        "oldest position selected",
        (one) =>
          one.shows("[live]") && one.shows(destination === "Input" ? "UNFINISHED" : "COMPLETED"),
      );
      yield* page.key("Escape");
      yield* page.until("oldest drawer dismissed", (one) => one.shows(">History"));
      yield* page.press("[live]");
      yield* page.until("oldest selection returned live", (one) => !one.shows("[live]"));
    }
  });
  it("keeps the retained admission and outcome marker identities", function* () {
    for (const destination of ["Input", "Output"]) {
      yield* scoped(function* () {
        const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
        const retained = yield* generateTypingHistory(page, 2, 1);
        const markers = retained.model.checkpoints.map((one) => one.marker);
        const expected = destination === "Input" ? markers.at(-2) : markers.at(-1);
        yield* openHistoryRounds(page);
        yield* page.until("identity round row", (one) => one.shows("in 2 "));
        if (destination === "Input") {
          yield* page.press("in", { onRow: "in 2 " });
        } else {
          yield* page.until("identity Input focus", (one) =>
            one.rows.some((row) => hasRound(row, 2) && row.includes("> in")),
          );
          yield* page.key("ArrowRight");
          yield* page.until("identity Output focus", (one) => one.shows("> out"));
          yield* page.key("Enter");
        }
        yield* page.until("identity selected", (one) => one.shows("[live]"));
        page.repl.terminal.end();
        yield* awaited("identity command ends", () => page.repl.outcome() !== undefined);
        const result = page.repl.outcome();
        if (result === undefined || !result.ok) {
          throw new Error("identity command failed");
        }
        const route = decodeLocation(result.value.location);
        if (!route.ok) {
          throw route.error;
        }
        expect(route.value.at).toBe(expected);
        expect(retained.model.checkpoints.map((one) => one.marker)).toEqual(markers);
      });
    }
  });
  it("renders a failed glyph in its status color at narrow width", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    yield* intoDraft(page);
    yield* page.type('```js eval\nthrow new Error("glyph failure");\n```');
    yield* page.until("failure source", (one) => one.shows("glyph failure"));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("failed round", (one) => one.shows("FAILED"));
    yield* page.resize({ columns: 72, rows: 20 });
    yield* openHistoryRounds(page);
    yield* page.until("failure glyph", (one) =>
      one.rows.some((row) => hasRound(row, 1) && row.includes("×")),
    );
    for (const key of ["ArrowRight", "ArrowLeft"] as const) {
      yield* page.key(key);
      const glyph = page.screen().locate("×", { onRow: "in 1 " });
      expect(page.repl.terminal.screen?.styleAt(glyph.column, glyph.row).foreground).toBe(
        REPL_PALETTE.failure,
      );
      expect(page.screen().rows[glyph.row]).not.toContain("FAILED");
    }
  });

  it("omits Output while the latest admitted round waits for an answer", function* () {
    const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
    yield* generateTypingHistory(page, 2, 1);
    yield* intoDraft(page);
    yield* page.type(
      '```js eval\nconst retained = 1;\n```\n<Elicit as="answer" schema={{ type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false }}>Pending round</Elicit>',
    );
    yield* page.until("pending source", (one) => one.shows("</Elicit>"));
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("round waits", (one) => one.shows("[answer]"));
    yield* openHistoryRounds(page);
    yield* page.until("pending round row", (one) => one.shows("in 3 "));
    expect(page.screen().rows[page.screen().locate(" 3 ", { onRow: "in 3 " }).row]).toContain("●");
    const active = page.screen().locate("●", { onRow: "in 3 " });
    const completed = page.screen().locate("✓", { onRow: "in 2 " });
    expect(active.column).toBe(completed.column);
    expect(page.repl.terminal.screen?.styleAt(active.column, active.row).foreground).toBe(
      REPL_PALETTE.lifecycleActive,
    );
    expect(page.screen().rows[active.row]).not.toContain("ACTIVE");
    expect(page.screen().found("out", { onRow: "in 3 " })).toBe(0);
    expect(page.screen().found("out", { onRow: "in 2 " })).toBe(1);
    yield* page.until("pending Input focus", (one) =>
      one.rows.some((row) => hasRound(row, 3) && row.includes("> in")),
    );
    yield* page.key("Alt+ArrowDown");
    yield* page.until("pending Output skipped", (one) =>
      one.rows.some((row) => hasRound(row, 2) && row.includes("> in")),
    );
    yield* page.key("Alt+ArrowUp");
    yield* page.until("pending Input restored", (one) =>
      one.rows.some((row) => hasRound(row, 3) && row.includes("> in")),
    );
    yield* page.press("[Positions]");
    yield* page.until(
      "intermediate positions",
      (one) => one.shows("Bindings recorded") && one.shows("[Rounds]"),
    );
    yield* page.press("[Rounds]");
    yield* page.until("round list restored", (one) => one.shows("in 3 "));
    yield* page.press("in", { onRow: "in 3 " });
    yield* page.until(
      "pending input selected",
      (one) => one.shows("[live]") && one.shows("UNFINISHED"),
    );
    yield* page.key("Escape");
    yield* page.until("pending input drawer closed", (one) => one.shows(">History"));
    yield* page.press("[live]");
    yield* page.until("pending answer preserved", (one) => one.shows("[answer]"));
  });
});
