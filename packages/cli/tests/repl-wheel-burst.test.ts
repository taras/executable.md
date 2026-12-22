import {
  footerHeading,
  headingFocused,
  liveLabel,
  submitTranscriptTurns,
} from "./support/screen-journeys.ts";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { scoped, sleep } from "effection";
import type { Operation } from "effection";
import { useReplPage, HISTORY_ROW } from "./support/repl-page.ts";
import type { ReplPage, ScreenCell, ScreenReading } from "./support/repl-page.ts";
import {
  draftHolds,
  intoComposer,
  intoDraft,
  paneLines,
  sidekickStopShown,
} from "./support/screen-journeys.ts";
import { generateTypingHistory } from "./support/typing-history.ts";

const OWNER = "packages/cli/tests/repl-wheel-burst.test.ts";

const SIZE = { columns: 160, rows: 36 };

function report(direction: "up" | "down", at: ScreenCell): string {
  return `\x1b[<${direction === "up" ? 64 : 65};${at.column + 1};${at.row + 1}M`;
}

// Every tick in one terminal chunk, so the root reads them as one batch.
function* burst(
  page: ReplPage,
  direction: "up" | "down",
  at: ScreenCell,
  ticks: number,
): Operation<void> {
  const before = page.screen().index;
  page.repl.terminal.feed(report(direction, at).repeat(ticks));
  yield* page.until(`write after ${ticks} ${direction} ticks`, (one) => one.index > before);
  yield* sleep(60);
}

// One acknowledged tick at a time.
function* ticked(
  page: ReplPage,
  direction: "up" | "down",
  at: ScreenCell,
  ticks: number,
): Operation<void> {
  for (let tick = 0; tick < ticks; tick += 1) {
    const before = page.screen().index;
    yield* page.wheel(direction, at);
    yield* page.until(`write after tick ${tick}`, (one) => one.index > before);
    yield* sleep(30);
  }
  yield* sleep(30);
}

function chatRows(page: ReplPage): number[] {
  const shown: number[] = [];
  for (const row of paneLines(page.screen())) {
    for (const match of row.matchAll(/Chat row (\d+)/g)) {
      shown.push(Number(match[1]));
    }
  }
  return shown;
}

// The generated TAIL lines the Sidekick chat shows, right of the Draft pane.
function tailLines(reading: ScreenReading): string[] {
  return paneLines(reading).flatMap(
    (row) => row.slice(row.lastIndexOf("│") + 1).match(/TAIL-(?:LINE|END)-\d+/g) ?? [],
  );
}

// A labelled turn row left of the Sidekick pane.
function transcriptCell(page: ReplPage): ScreenCell {
  const rows = page.screen().rows;
  for (let row = rows.length - 1; row >= 0; row -= 1) {
    const column = rows[row].indexOf("turn-");
    const pane = rows[row].indexOf("│");
    if (column >= 0 && (pane < 0 || column < pane)) {
      return { column, row };
    }
  }
  throw new Error(`no Transcript turn row: ${page.describe()}`);
}

// The footer row inline History draws on.
function band(reading: ScreenReading): string {
  return reading.rows.at(-1) ?? "";
}

function consecutive(from: number, count: number): number[] {
  return Array.from({ length: count }, (_, at) => from + at);
}

function* typed(page: ReplPage, text: string): Operation<void> {
  yield* page.type(text);
  yield* page.until(`typed ${text}`, (one) => one.shows(text));
}

describe("wheel bursts in one input chunk", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("overflowing History keeps its heading through resize and keyboard access", function* () {
    const page = yield* useReplPage({ size: SIZE });
    yield* generateTypingHistory(page, 120, 1);
    const numbers = (one: ScreenReading) =>
      [...band(one).matchAll(/(?:^|\s)(\d+) \S(?=\s|$)/g)].map((found) => Number(found[1]));
    for (const size of [SIZE, { columns: 120, rows: 30 }, { columns: 72, rows: 20 }]) {
      if (size !== SIZE) {
        yield* page.resize(size);
      }
      expect(footerHeading(page.screen())).toBe("History");
      expect(liveLabel(page.screen())).toBe("120 Live");
      expect(page.screen().shows("XMD REPL")).toBe(true);
      // The pointer on the heading focuses a number and reads nothing.
      yield* page.press("History", HISTORY_ROW);
      yield* page.until("a Round number focused", (one) => /^\d+ \S/.test(one.focusedAt(-1) ?? ""));
      // The newest Round is Live alone, so the numbers stop before it; the older
      // page control shows the page before this one.
      const shown = numbers(page.screen());
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.includes(120)).toBe(false);
      yield* page.press("‹", HISTORY_ROW);
      yield* page.until("the older page", (one) => Math.max(...numbers(one)) < Math.min(...shown));
      // The keyboard reaches the same heading, which focuses a number again.
      for (let stop = 0; stop < 30 && !headingFocused(page.screen()); stop++) {
        yield* page.key("Tab");
        yield* sleep(30);
      }
      expect(headingFocused(page.screen())).toBe(true);
      yield* page.key("Enter");
      yield* page.until("keyboard reaches a number", (one) =>
        /^\d+ \S/.test(one.focusedAt(-1) ?? ""),
      );
    }
  });

  it("Sidekick chat reaches the sequential endpoint and keeps follow", function* () {
    const page = yield* useReplPage({ size: SIZE });
    yield* intoComposer(page);
    page.repl.fake.script({ reply: "<Output>Settled before streaming.</Output>" });
    yield* typed(page, "first request");
    yield* page.key("Enter");
    yield* page.until(
      "settled prefix",
      (one) => one.shows("Settled before streaming.") && !sidekickStopShown(one),
    );
    const rows = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, at) => `Chat row ${from + at}`).join("\n");
    page.repl.fake.script({
      deltas: [
        `<Output>${rows(0, 120)}`,
        `\n${rows(120, 130)}`,
        `\n${rows(130, 140)}`,
        `\n${rows(140, 150)}</Output>`,
      ],
      holdsEachPiece: true,
    });
    yield* typed(page, "read this");
    yield* page.key("Enter");
    yield* page.repl.fake.streamingTurns(1);
    yield* page.until("live row 119", (one) => one.shows("Chat row 119"));
    yield* sleep(60);
    yield* typed(page, "message-kept");
    const cell = page.screen().locate("Chat row 119");
    const tail = page.screen().rows;
    const visible = chatRows(page);
    const start = visible[0];
    expect(visible).toEqual(consecutive(start, visible.length));

    yield* burst(page, "up", cell, 10);
    const moved = chatRows(page);
    expect(moved).toEqual(consecutive(start - 30, moved.length));
    const burstEnd = page.screen().rows;

    yield* ticked(page, "down", cell, 10);
    expect(page.screen().rows).toEqual(tail);
    yield* ticked(page, "up", cell, 10);
    expect(page.screen().rows).toEqual(burstEnd);

    page.repl.fake.releaseDeltas();
    yield* page.repl.fake.streamingTurns(1);
    expect(chatRows(page)).toEqual(moved);
    // The next burst must use the extent after the held preview grew.
    yield* burst(page, "down", cell, 20);
    expect(chatRows(page).at(-1)).toBe(129);
    page.repl.fake.releaseDeltas();
    yield* page.until("following resumed", (one) => one.shows("Chat row 139"));
    yield* sleep(60);
    const followed = chatRows(page);
    expect(followed.at(-1)).toBe(139);

    // Leaving the tail by a burst stops following.
    const reading = page.screen().locate("Chat row 139");
    yield* burst(page, "up", reading, 10);
    const held = chatRows(page);
    expect(held).toEqual(consecutive(followed[0] - 30, held.length));
    page.repl.fake.releaseDeltas();
    yield* page.until("turn completed", (one) => !sidekickStopShown(one));
    yield* sleep(60);
    expect(chatRows(page)).toEqual(held);
    expect(page.screen().shows("message-kept")).toBe(true);
    page.repl.terminal.feed("!");
    yield* page.until("retained Message caret", (one) => one.shows("message-kept!"));
  });

  it("a tick that clears a staged refusal moves the next one within the freed capacity", function* () {
    // Each dotted segment is one probed path segment, so each stays within a file name.
    const name = ["Unknown", "Missing", "Absent"].map((at) => at + "Component".repeat(27));
    const request = `<${name.join(".")} />`;
    const refusal = "! this entry cannot run here: Cannot resolve component:";
    const cell = { column: 140, row: 13 };

    function* endpoints(move: typeof burst) {
      return yield* scoped(function* () {
        const page = yield* useReplPage({ size: SIZE });
        yield* generateTypingHistory(page, 2, 1, false, 80);
        // The name alone wraps the staged refusal past the searched paths, which
        // vary by platform, so clearing it frees more rows than one tick moves.
        yield* intoDraft(page);
        yield* page.type(request);
        const drafted = yield* page.until("the unknown component in Draft", (one) =>
          draftHolds(one, "/>"),
        );
        const before = tailLines(drafted);
        yield* page.press("Submit", { onRow: "Discard" });
        const refused = yield* page.until("the staged refusal", (one) => one.shows(refusal));
        const start = tailLines(refused);
        expect(start.length + 2).toBeLessThan(before.length);

        yield* move(page, "up", cell, 2);
        expect(page.screen().shows(refusal)).toBe(false);
        const end = tailLines(page.screen());
        expect(end.length).toBeGreaterThan(start.length);
        expect(end[0]).not.toBe(start[0]);
        return { start, end };
      });
    }

    expect(yield* endpoints(burst)).toEqual(yield* endpoints(ticked));
  });

  it("Transcript reaches the sequential endpoint and leaves the chat alone", function* () {
    const page = yield* useReplPage({ size: SIZE });
    yield* submitTranscriptTurns(page, 18);
    yield* intoComposer(page);
    yield* page.key("Tab");
    yield* page.until("History focused", headingFocused);
    yield* page.key("Tab");
    yield* page.until("XMD REPL focused", (one) => one.focuses("XMD REPL"));
    yield* page.key("Tab");
    yield* page.until("Sessions tab focused", (one) => one.focuses("Sessions"));
    yield* sleep(60);
    const cell = transcriptCell(page);
    const chat = paneLines(page.screen());
    const bottom = page.screen().rows;

    yield* burst(page, "up", cell, 10);
    const burstEnd = page.screen().rows;
    expect(burstEnd).not.toEqual(bottom);
    expect(paneLines(page.screen())).toEqual(chat);

    yield* ticked(page, "down", cell, 10);
    expect(page.screen().rows).toEqual(bottom);
    yield* ticked(page, "up", cell, 10);
    expect(page.screen().rows).toEqual(burstEnd);
    expect(paneLines(page.screen())).toEqual(chat);

    // Overrunning the bottom lands on the exact latest page.
    yield* burst(page, "down", cell, 20);
    expect(page.screen().rows).toEqual(bottom);
    expect(paneLines(page.screen())).toEqual(chat);
    expect(page.screen().focuses("Sessions")).toBe(true);
  });
});
