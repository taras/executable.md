import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { sleep } from "effection";
import type { Operation } from "effection";
import { awaited, awaitedFact } from "./support/mounted-repl.ts";
import { settledReading } from "./support/mounted-history.ts";
import type { MountedHistory } from "./support/mounted-history.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import {
  COMPOSER_VALUE,
  ENQUEUE,
  formOpen,
  inlineFailure,
  intoComposer,
  SEND,
  sendMessage,
  sidekickIdle,
  sidekickStopShown,
  STOP,
  submitForm,
  TRAY_CONTROLS,
  trayFound,
  typed,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-sidekick-start.test.ts";
const START = "Start Sidekick";
const QUEUED = "supervise the stack and get it merged";

function fills(source: string): string {
  return [
    '<Let as="code" select="code">',
    "```xmd",
    source,
    "```",
    "</Let>",
    "<REPL.EntryInput>{code}</REPL.EntryInput>",
  ].join("\n");
}

const GATE =
  '<Elicit as="gate"><Form.Input name="answer" label="answer" required />Open the gate?</Elicit>\n' +
  "<Output>Gate opened.</Output>";

function messages(history: MountedHistory): readonly string[] {
  return history.chat.flatMap((one) => (one.kind === "message" ? [one.text] : []));
}

function feedbackTexts(history: MountedHistory): readonly string[] {
  return history.chat.flatMap((one) => (one.kind === "feedback" ? [one.text] : []));
}

function startShown(reading: ScreenReading): boolean {
  return trayFound(reading, START) === 1;
}

function* enqueue(page: ReplPage, text: string): Operation<void> {
  yield* intoComposer(page);
  yield* typed(page, text);
  const reading = yield* page.until(
    "the Sidekick composer action",
    (one) => trayFound(one, SEND) === 1 || trayFound(one, ENQUEUE) === 1,
  );
  yield* page.press(trayFound(reading, ENQUEUE) === 1 ? ENQUEUE : SEND, TRAY_CONTROLS);
  yield* page.until(
    `${JSON.stringify(text)} waiting`,
    (one) =>
      one.found(text, COMPOSER_VALUE) === 0 &&
      one.rows.some((row) => row.includes(text) && /\sX\s*$/.test(row)),
  );
}

/** No further provider turn starts, for long enough that a late one would have. */
function* quiet(page: ReplPage, prompts: number): Operation<void> {
  for (let tick = 0; tick < 20; tick += 1) {
    yield* sleep(25);
    expect(page.repl.fake.prompts).toHaveLength(prompts);
  }
}

describe("Start Sidekick", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("delivers the waiting message once past an unknown feedback receipt", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({
      reply: fills("<Output>Round 1030 finished.</Output>") + "\n<REPL.Submit />\n<Output>Round 1030 started.</Output>",
    });
    page.repl.fake.script({ reply: "", held: true, failure: "Internal error" });
    yield* sendMessage(page, "Run Round 1030.");
    yield* page.repl.fake.holdingTurns(1);
    yield* enqueue(page, QUEUED);
    page.repl.fake.releaseTurn();
    yield* inlineFailure(page);
    const held = yield* page.until(
      "the screenshot state",
      (one) =>
        one.shows("Feedback receipt unknown.") &&
        one.rows.some((row) => row.includes(QUEUED) && /\sX\s*$/.test(row)) &&
        startShown(one) &&
        !sidekickStopShown(one),
    );
    expect(held.shows("Resume queue")).toBe(false);
    const before = yield* settledReading(page.repl);
    const old = feedbackTexts(before);
    expect(old).toHaveLength(1);
    expect(before.model.entries).toHaveLength(1);
    expect(before.model.entries[0]?.settled).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(2);

    page.repl.fake.script({ reply: "<Output>Supervising the stack.</Output>" });
    yield* page.press(START, TRAY_CONTROLS);
    yield* page.until(
      "the delivered message's answer",
      (one) => one.shows("Supervising the stack.") && sidekickIdle(one),
    );
    yield* quiet(page, 3);
    const prompt = page.repl.fake.prompts[2] ?? "";
    expect(prompt).toContain(QUEUED);
    expect(prompt).not.toContain(old[0]);
    expect(prompt).not.toContain("Run Round 1030.");
    const after = yield* settledReading(page.repl);
    expect(messages(after)).toEqual(["Run Round 1030.", QUEUED]);
    expect(feedbackTexts(after)).toEqual(old);
    expect(after.model.entries).toEqual(before.model.entries);
    expect(page.screen().shows("Feedback receipt unknown.")).toBe(true);
    expect(startShown(page.screen())).toBe(false);
  });

  it("stays stopped with an empty queue until Start, which then waits for the next message", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
    yield* sendMessage(page, "Think about it.");
    yield* page.repl.fake.streamingTurns(1);
    yield* page.press(STOP, TRAY_CONTROLS);
    yield* page.until(
      "Start offered after Stop with nothing waiting",
      (one) => startShown(one) && !sidekickStopShown(one),
    );
    expect(page.screen().shows("Queue")).toBe(false);

    yield* enqueue(page, "Queued while stopped.");
    yield* quiet(page, 1);
    expect(startShown(page.screen())).toBe(true);
    yield* page.press("X", { onRow: "Queued while stopped." });
    yield* page.until(
      "the withdrawn message leaving a stopped Sidekick",
      (one) => !one.shows("Queued while stopped.") && startShown(one),
    );

    yield* page.press(START, TRAY_CONTROLS);
    yield* page.until("Start waiting for a message", (one) => sidekickIdle(one) && !startShown(one));
    yield* quiet(page, 1);

    page.repl.fake.script({ reply: "<Output>Started fresh.</Output>" });
    yield* sendMessage(page, "After Start.");
    yield* page.until("the next message's answer", (one) => one.shows("Started fresh."));
    expect(page.repl.fake.prompts).toHaveLength(2);
    expect(page.repl.fake.prompts[1]).toContain("After Start.");
    expect(page.repl.fake.prompts[1]).not.toContain("Queued while stopped.");
    expect(messages(yield* settledReading(page.repl))).toEqual(["Think about it.", "After Start."]);
  });

  it("leaves a running admitted Round alone, and its late completion resumes nothing", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({
      reply: fills(GATE) + "\n<REPL.Submit />\n<Output>Gated Round started.</Output>",
    });
    yield* sendMessage(page, "Run the gated Round.");
    yield* page.until("the gated Round asking", (one) => one.shows("Open the gate?"));
    yield* page.until("the Sidekick waiting on its Round", sidekickStopShown);
    yield* page.press(STOP, TRAY_CONTROLS);
    yield* page.until("stopped with Start", (one) => startShown(one) && !sidekickStopShown(one));

    yield* enqueue(page, "Work on while the Round runs.");
    yield* quiet(page, 1);
    page.repl.fake.script({ reply: "<Output>Fresh exchange answered.</Output>" });
    yield* page.press(START, TRAY_CONTROLS);
    yield* page.until(
      "the fresh exchange settling beside the running Round",
      (one) => one.shows("Fresh exchange answered.") && sidekickIdle(one),
    );
    expect(page.repl.fake.prompts).toHaveLength(2);
    expect(page.repl.fake.prompts[1]).toContain("Work on while the Round runs.");
    const running = yield* settledReading(page.repl);
    expect(running.model.entries).toHaveLength(1);
    expect(running.model.entries[0]?.settled).toBe(false);

    yield* page.press("Answer");
    yield* page.until("the Round's form", (one) => formOpen(one));
    yield* page.press("answer  Required");
    yield* typed(page, "open");
    yield* submitForm(page);
    yield* awaitedFact("the Round's late completion", function* () {
      const history = yield* settledReading(page.repl);
      return history.model.entries[0]?.settled === true;
    });
    yield* quiet(page, 2);
    const after = yield* settledReading(page.repl);
    expect(after.model.entries).toHaveLength(1);
    expect(after.model.entries[0]?.terminal?.status).toBe("ok");
    expect(messages(after)).toEqual(["Run the gated Round.", "Work on while the Round runs."]);
    // The only feedback is the account of the stopped response, delivered once
    // with the new message: the Round's late outcome reaches neither exchange.
    const accounts = new Set(feedbackTexts(after));
    expect(accounts.size).toBe(1);
    const [account] = accounts;
    expect(account).toContain("Work on while the Round runs.");
    expect(account).toContain("nobody recorded what became of it");
    expect(account).not.toContain("Gate opened.");
    expect(page.repl.fake.prompts.some((one) => one.includes("Gate opened."))).toBe(false);
    yield* awaited("the Sidekick still idle", () => sidekickIdle(page.screen()));
  });
});
