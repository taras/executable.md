import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { openHistoryPositions, pasteDraft } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-history-reveal.test.ts";

interface Participant {
  readonly name: string;
  readonly prompts: number;
}

function* submitRound(
  page: ReplPage,
  order: number,
  participants: readonly Participant[],
): Operation<void> {
  const body = participants.map(({ name, prompts }) => {
    const turns = Array.from({ length: prompts }, (_, at) => {
      page.repl.fake.script({ reply: `${name} reply ${at}` });
      return `<Prompt text="${name} ask ${at}" />`;
    });
    return [`<Session name="${name}">`, ...turns, "</Session>"].join("\n");
  });
  yield* pasteDraft(
    page,
    body.length === 0 ? `<Output>Round ${order} has no agents</Output>` : body.join("\n"),
  );
  yield* page.press("Submit");
  yield* page.until(`Round ${order} retained`, (one) => one.shows(`Ready for Round ${order + 1}`));
}

/**
 * Round 1 has no Agent group. Round 2 is taller than either tab. Round 3 is
 * the only Round alpha joins and is taller than its filtered Transcript.
 * Rounds 4 and 5 fit, and each is taller than one wheel notch.
 */
function* fiveRounds(page: ReplPage): Operation<void> {
  yield* submitRound(page, 1, []);
  yield* submitRound(
    page,
    2,
    Array.from({ length: 34 }, (_, at) => ({
      name: `s${String(at).padStart(2, "0")}`,
      prompts: 1,
    })),
  );
  yield* submitRound(page, 3, [{ name: "alpha", prompts: 12 }]);
  yield* submitRound(
    page,
    4,
    ["gamma", "g1", "g2", "g3", "g4"].map((name) => ({ name, prompts: 1 })),
  );
  yield* submitRound(page, 5, [{ name: "delta", prompts: 2 }]);
}

/** The left conversation pane, one string per terminal row above History. */
function pane(reading: ScreenReading): string[] {
  const border = reading.rows[1]?.indexOf("│") ?? -1;
  if (border < 0) {
    throw new Error(`no conversation pane border: ${JSON.stringify(reading.rows)}`);
  }
  return reading.rows.slice(0, -1).map((row) => row.slice(0, border));
}

function rowOf(reading: ScreenReading, text: string): number {
  return pane(reading).findIndex((row) => row.includes(text));
}

/** Whether focus is on this History control, which the History row draws as `>label`. */
function historyFocusedOn(reading: ScreenReading, label: string): boolean {
  return (reading.rows.at(-1) ?? "").includes(">" + label);
}

/** Whether focus is on a row the pane scrolls through. */
function paneFocused(reading: ScreenReading): boolean {
  return pane(reading)
    .slice(2)
    .some((row) => row.trimStart().startsWith(">"));
}

/** The last terminal row the pane scrolls through. */
function bottomOf(reading: ScreenReading): number {
  return reading.size.rows - 2;
}

/** From a Round's recorded steps, restore the chips with that Round focused. */
function* backToChips(page: ReplPage, order: number): Operation<void> {
  yield* page.press(`Round ${order}`, { onRow: "[exit]" });
  yield* page.until(`chip ${order} focused`, (one) => one.shows(`> ${order} ✓`));
}

/**
 * The Round reading, with focus on the step row's first control. These Rounds
 * record no steps, so that control is the Round button.
 */
function opened(page: ReplPage, order: number): Operation<ScreenReading> {
  return page.until(
    `Round ${order} opened with its Round button focused`,
    (one) => one.shows(`Round ${order} ·`) && historyFocusedOn(one, `Round ${order}`),
  );
}

/** Activate a chip by pointer. */
function* clickRound(page: ReplPage, order: number): Operation<ScreenReading> {
  yield* page.press(`${order} ✓`, { onRow: "[exit]" });
  return yield* opened(page, order);
}

/** From the focused chip `from`, reach `order` with arrows and activate it with Enter. */
function* enterRound(page: ReplPage, from: number, order: number): Operation<ScreenReading> {
  for (let at = from; at !== order; at += order > from ? 1 : -1) {
    yield* page.key(order > from ? "ArrowRight" : "ArrowLeft");
    const next = at + (order > from ? 1 : -1);
    yield* page.until(`chip ${next} focused`, (one) => one.shows(`> ${next} ✓`));
  }
  yield* page.key("Enter");
  return yield* opened(page, order);
}

/** Wheel the pane one notch at a time until the reading holds. */
function* wheelUntil(
  page: ReplPage,
  direction: "up" | "down",
  what: string,
  holds: (reading: ScreenReading) => boolean,
): Operation<ScreenReading> {
  for (let notch = 0; notch < 60 && !holds(page.screen()); notch += 1) {
    const index = page.screen().index;
    yield* page.wheel(direction, { row: 10, column: 4 });
    yield* page.after(index);
  }
  return yield* page.until(what, holds);
}

describe("History reveals the chosen Round in the conversation pane", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const size of [
    { columns: 160, rows: 36 },
    { columns: 120, rows: 30 },
  ]) {
    it(`Sessions and Transcript at ${size.columns}x${size.rows}`, function* () {
      const page = yield* useReplPage({ size });
      yield* fiveRounds(page);

      // Sessions starts at its first group, which puts Round 2's divider on
      // the first row the pane scrolls through.
      yield* page.press("Sessions", { onRow: "Transcript" });
      const sessions = yield* page.until("Sessions tab", (one) => one.shows("Scribe · s00"));
      const top = rowOf(sessions, "── Round 2");
      expect(top).toBeGreaterThan(1);

      // A partially visible group that fits scrolls only until its last row
      // is the pane's last row.
      let shown = yield* wheelUntil(
        page,
        "down",
        "Round 4 entering the bottom edge",
        (one) => rowOf(one, "── Round 4") >= 0,
      );
      expect(rowOf(shown, "Scribe · g4")).toBe(-1);
      shown = yield* clickRound(page, 4);
      expect(rowOf(shown, "Scribe · g4")).toBe(bottomOf(shown));
      expect(rowOf(shown, "── Round 4")).toBe(bottomOf(shown) - 5);
      expect(rowOf(shown, "── Round 5")).toBe(-1);
      expect(paneFocused(shown)).toBe(false);

      // A wholly visible group moves nothing.
      const before = pane(shown);
      yield* backToChips(page, 4);
      shown = yield* enterRound(page, 4, 3);
      expect(pane(shown).slice(2)).toEqual(before.slice(2));

      // A partially visible group taller than the pane puts its divider first.
      yield* backToChips(page, 3);
      shown = yield* enterRound(page, 3, 2);
      expect(rowOf(shown, "── Round 2")).toBe(top);
      expect(paneFocused(shown)).toBe(false);

      // A group wholly below the window that fits ends on the last row.
      yield* backToChips(page, 2);
      shown = yield* clickRound(page, 5);
      expect(rowOf(shown, "Scribe · delta")).toBe(bottomOf(shown));
      expect(rowOf(shown, "── Round 5")).toBe(bottomOf(shown) - 1);

      // A Round with no group leaves the tab where it stands.
      const standing = pane(shown);
      yield* backToChips(page, 5);
      shown = yield* clickRound(page, 1);
      expect(pane(shown).slice(2)).toEqual(standing.slice(2));

      // Transcript follows its newest Round, where Round 4 is already visible.
      yield* page.press("Transcript", { onRow: "Sessions" });
      shown = yield* page.until("Transcript tab", (one) => one.shows("[A] delta ask 1"));
      expect(rowOf(shown, "delta reply 1")).toBe(bottomOf(shown));
      expect(rowOf(shown, "── Round 4")).toBeGreaterThan(top);
      const following = pane(shown);
      yield* backToChips(page, 1);
      shown = yield* enterRound(page, 1, 4);
      expect(pane(shown).slice(2)).toEqual(following.slice(2));

      // Transcript has no group for Round 1 either.
      yield* backToChips(page, 4);
      shown = yield* enterRound(page, 4, 1);
      expect(pane(shown).slice(2)).toEqual(following.slice(2));

      // Round 2 is above the window and taller than it.
      yield* backToChips(page, 1);
      shown = yield* clickRound(page, 2);
      expect(rowOf(shown, "── Round 2")).toBe(top);
      expect(rowOf(shown, "s00 ask 0")).toBe(top + 1);
      expect(shown.shows("jump to latest")).toBe(false);

      // Round 4 is wholly below the window and fits: its last row lands on the
      // last row, and Round 5 stays out of view.
      yield* backToChips(page, 2);
      shown = yield* enterRound(page, 2, 4);
      expect(rowOf(shown, "g4 reply 0")).toBe(bottomOf(shown));
      expect(rowOf(shown, "── Round 4")).toBeGreaterThan(top);
      expect(rowOf(shown, "── Round 5")).toBe(-1);
      expect(paneFocused(shown)).toBe(false);

      // Round 5 partially visible at the bottom edge scrolls only until its
      // last row is the pane's last row.
      yield* backToChips(page, 4);
      shown = yield* wheelUntil(
        page,
        "down",
        "Round 5 entering the bottom edge",
        (one) => rowOf(one, "── Round 5") >= 0,
      );
      expect(rowOf(shown, "delta reply 1")).toBe(-1);
      const partial = rowOf(shown, "── Round 5");
      shown = yield* clickRound(page, 5);
      expect(rowOf(shown, "delta reply 1")).toBe(bottomOf(shown));
      expect(rowOf(shown, "── Round 5")).toBeLessThan(partial);
      expect(rowOf(shown, "── Round 5")).toBeGreaterThan(top);
      expect(paneFocused(shown)).toBe(false);
    });
  }

  for (const tab of ["Transcript", "Sessions"]) {
    for (const method of ["pointer", "keyboard"]) {
      it(`Live by ${method} returns ${tab} to the newest Round and focuses History`, function* () {
        const page = yield* useReplPage({ size: { columns: 160, rows: 36 } });
        yield* fiveRounds(page);
        if (tab === "Sessions") {
          yield* page.press("Sessions", { onRow: "Transcript" });
          yield* page.until("Sessions tab", (one) => one.shows("Scribe · s00"));
        }
        // Round 2 fills the pane, so Round 5 is out of view in both tabs.
        yield* clickRound(page, 2);
        const newest = tab === "Sessions" ? "Scribe · delta" : "delta reply 1";
        expect(rowOf(page.screen(), newest)).toBe(-1);

        yield* backToChips(page, 2);
        yield* openHistoryPositions(page);
        yield* page.press("Entry 5 admitted");
        yield* page.until("an earlier position", (one) => one.shows("[live]"));
        yield* page.key("Escape");
        let shown = yield* page.until("Positions closed", (one) => !one.shows("[close]"));
        expect(shown.shows("[live]")).toBe(true);
        expect(rowOf(shown, newest)).toBe(-1);

        if (method === "pointer") {
          yield* page.press("[live]");
        } else {
          yield* page.until("History focused", (one) => historyFocusedOn(one, "History"));
          yield* page.key("ArrowRight");
          yield* page.until("[exit] focused", (one) => one.shows("> [exit]"));
          yield* page.key("ArrowRight");
          yield* page.until("[live] focused", (one) => one.shows("> [live]"));
          yield* page.key("Enter");
        }
        shown = yield* page.until(
          "the head with History focused",
          (one) => !one.shows("[live]") && historyFocusedOn(one, "History"),
        );
        expect(rowOf(shown, newest)).toBe(bottomOf(shown));
        expect(rowOf(shown, "── Round 5")).toBeGreaterThan(0);
        expect(shown.shows("jump to latest")).toBe(false);
        expect(paneFocused(shown)).toBe(false);
      });
    }
  }

  it("a filtered Transcript reveals a Round whose group is only its divider", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    yield* fiveRounds(page);
    yield* page.press("Sessions", { onRow: "Transcript" });
    yield* page.until("Sessions tab", (one) => one.shows("Scribe · s00"));
    yield* clickRound(page, 3);
    yield* page.press("Scribe · alpha");
    yield* backToChips(page, 3);
    let shown = yield* page.until(
      "alpha's Transcript",
      (one) => one.shows("Clear") && one.shows("[A] alpha ask 11"),
    );
    expect(rowOf(shown, "alpha reply 11")).toBeLessThan(rowOf(shown, "── Round 4"));
    expect(rowOf(shown, "── Round 2")).toBe(-1);
    const filterRow = rowOf(shown, "Clear");

    shown = yield* clickRound(page, 2);
    expect(shown.shows("Clear")).toBe(true);
    expect(rowOf(shown, "── Round 2")).toBeGreaterThan(filterRow);
    expect(
      pane(shown)
        .slice(filterRow + 1, rowOf(shown, "── Round 2"))
        .join("")
        .trim(),
    ).toBe("");
    expect(rowOf(shown, "[A] alpha ask 0")).toBeGreaterThan(rowOf(shown, "── Round 2"));
    expect(rowOf(shown, "s00")).toBe(-1);
  });
});
