import { ensure, main, sleep } from "effection";
import { useReplPage, type ScreenReading } from "../../../packages/cli/tests/support/repl-page.ts";
import {
  composerHolds,
  intoComposer,
  paneLines,
  sidekickIdle,
} from "../../../packages/cli/tests/support/screen-journeys.ts";
import { SCROLL_CHECK_PREFIX } from "./benchmark-result.ts";

export const SCROLL_SAMPLE_PREFIX = "XMD_SCROLL_SAMPLE ";

export const VIEWPORT = { columns: 160, rows: 36 };
export const FIXTURE = { kind: "mounted-sidekick-scroll", numberedRows: 120 };
interface WheelAction {
  direction: "up" | "down";
  expectedRows: number;
}

const actions: readonly WheelAction[] = [
  { direction: "up", expectedRows: -9 },
  { direction: "down", expectedRows: 9 },
];
export const INPUT = {
  kind: "single-feed-wheel-bursts",
  notchesPerFeed: 3,
  idleBeforeFeedMs: 50,
  actions,
};

interface Sample {
  direction: WheelAction["direction"];
  milliseconds: number;
  writes: number;
}

function marker(reading: ScreenReading) {
  const match = /Bench row (\d{3})/.exec(paneLines(reading).join("\n"));
  return match === null ? null : Number(match[1]);
}

interface Observation {
  expected: number;
  observed: number | null;
  passed: boolean;
}

if (import.meta.main) {
  main(function* () {
    const page = yield* useReplPage({ size: VIEWPORT });
    const movement: Observation[] = [];
    let endpoint: Observation | null = null;
    let finalPane: { passed: boolean } | null = null;
    const samples: Sample[] = [];
    yield* ensure(() => {
      for (const sample of samples) {
        console.log(SCROLL_SAMPLE_PREFIX + JSON.stringify(sample));
      }
      console.log(SCROLL_CHECK_PREFIX + JSON.stringify({ movement, endpoint, finalPane }));
    });
    const rows = Array.from(
      { length: FIXTURE.numberedRows },
      (_, index) => `Bench row ${String(index).padStart(3, "0")}`,
    );
    const tail = rows[rows.length - 1];
    page.repl.fake.script({ reply: `<Output>${rows.join("\n")}</Output>` });
    yield* intoComposer(page);
    yield* page.type("Prepare numbered reading");
    yield* page.until("request in Message", (screen) =>
      composerHolds(screen, "Prepare numbered reading"),
    );
    yield* page.key("Enter");
    const initial = yield* page.until(
      "numbered reply settled",
      (screen) => paneLines(screen).some((line) => line.includes(tail)) && sidekickIdle(screen),
    );
    const anchor = marker(initial);
    if (anchor === null) {
      throw new Error("No numbered row in the Sidekick pane.");
    }
    const cell = initial.locate(tail);
    const point = { row: cell.row - 4, column: cell.column };
    for (const { direction, expectedRows: expected } of INPUT.actions) {
      yield* sleep(INPUT.idleBeforeFeedMs);
      const before = page.screen();
      const from = marker(before);
      if (from === null) {
        throw new Error("No numbered row before the wheel burst.");
      }
      const check: Observation = { expected, observed: null, passed: false };
      movement.push(check);
      const started = performance.now();
      yield* page.wheel(direction, point, INPUT.notchesPerFeed);
      const changed = yield* page.until(`wheel movement of ${expected} rows`, (screen) => {
        if (screen.index <= before.index) {
          return false;
        }
        const to = marker(screen);
        check.observed = to === null ? null : to - from;
        check.passed = check.observed === expected;
        return check.passed;
      });
      samples.push({
        direction,
        milliseconds: performance.now() - started,
        writes: changed.index - before.index,
      });
    }
    yield* sleep(INPUT.idleBeforeFeedMs);
    const final = page.screen();
    const observed = marker(final);
    endpoint = { expected: anchor, observed, passed: observed === anchor };
    finalPane = { passed: JSON.stringify(paneLines(final)) === JSON.stringify(paneLines(initial)) };
    if (!endpoint.passed || !finalPane.passed) {
      throw new Error("The final Sidekick pane did not return to its initial reading.");
    }
  });
}
