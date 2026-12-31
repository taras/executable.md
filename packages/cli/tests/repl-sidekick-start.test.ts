import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { ensure, sleep } from "effection";
import type { Operation } from "effection";
import { awaited, awaitedFact } from "./support/mounted-repl.ts";
import { settledReading } from "./support/mounted-history.ts";
import type { MountedHistory } from "./support/mounted-history.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import {
  COMPOSER_VALUE,
  composerFocused,
  ENQUEUE,
  formOpen,
  inlineFailure,
  intoComposer,
  intoDraft,
  SEND,
  sendMessage,
  sidekickIdle,
  sidekickStopShown,
  STOP,
  submitForm,
  tab,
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
      reply:
        fills("<Output>Round 1030 finished.</Output>") +
        "\n<REPL.Submit />\n<Output>Round 1030 started.</Output>",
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

  it("lets the message Start sends past an unknown receipt submit a Round after a hand-written one", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({
      reply: fills("<Output>First Round finished.</Output>") + "\n<REPL.Submit />",
    });
    page.repl.fake.script({ reply: "", held: true });
    yield* sendMessage(page, "Run the first Round.");
    yield* page.repl.fake.holdingTurns(1);
    yield* page.press(STOP, TRAY_CONTROLS);
    yield* page.until(
      "stopped with an unknown receipt",
      (one) => startShown(one) && one.shows("Feedback receipt unknown."),
    );
    yield* intoDraft(page);
    yield* typed(page, "<Output>Written by hand.</Output>");
    yield* page.press("Submit", { onRow: "Discard" });
    yield* awaitedFact("the hand-written Round", function* () {
      const { model } = yield* settledReading(page.repl);
      return model.entries.length === 2 && model.entries[1]?.settled === true;
    });

    yield* enqueue(page, "Run the next Round.");
    page.repl.fake.script({
      reply: fills("<Output>Next Round finished.</Output>") + "\n<REPL.Submit />",
    });
    page.repl.fake.script({ reply: "<Output>Next Round reported.</Output>" });
    yield* page.press(START, TRAY_CONTROLS);
    yield* page.until("the next Round's report", (one) => one.shows("Next Round reported."));
    const after = yield* settledReading(page.repl);
    expect(after.model.entries).toHaveLength(3);
    expect(after.model.entries[2]?.source).toContain("Next Round finished.");
    expect(page.repl.fake.prompts).toHaveLength(4);
    expect(page.repl.fake.prompts[3]).not.toContain("automatic submission is paused");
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
    yield* page.until(
      "Start waiting for a message",
      (one) => sidekickIdle(one) && !startShown(one),
    );
    yield* quiet(page, 1);

    page.repl.fake.script({ reply: "<Output>Started fresh.</Output>" });
    yield* sendMessage(page, "After Start.");
    yield* page.until("the next message's answer", (one) => one.shows("Started fresh."));
    expect(page.repl.fake.prompts).toHaveLength(2);
    expect(page.repl.fake.prompts[1]).toContain("After Start.");
    expect(page.repl.fake.prompts[1]).not.toContain("Queued while stopped.");
    expect(messages(yield* settledReading(page.repl))).toEqual(["Think about it.", "After Start."]);
  });

  it("refuses a composer Send behind a failed exchange's older message, keeping its text and the hold", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "<REPL.Bindings />" });
    page.repl.fake.script({ reply: "", held: true, failure: "Internal error" });
    yield* sendMessage(page, "Read the bindings.");
    yield* page.repl.fake.holdingTurns(1);
    yield* enqueue(page, "Older waiting message.");
    page.repl.fake.releaseTurn();
    yield* page.until(
      "the failure hold",
      (one) => startShown(one) && one.found("Internal error", { after: "Queue" }) === 1,
    );
    yield* sendMessage(page, "Newer composer message.");
    yield* quiet(page, 2);
    const held = yield* page.until(
      "the refused message still in Message",
      (one) => one.found("Newer composer message.", COMPOSER_VALUE) === 1,
    );
    expect(held.found("Internal error", { after: "Queue" })).toBe(1);
    expect(held.shows("Held · Sidekick stopped")).toBe(false);

    page.repl.fake.script({ reply: "<Output>Older answered.</Output>" });
    yield* page.press(START, TRAY_CONTROLS);
    yield* page.until(
      "the older message's answer",
      (one) => one.shows("Older answered.") && sidekickIdle(one),
    );
    expect(page.repl.fake.prompts).toHaveLength(3);
    expect(page.repl.fake.prompts[2]).toContain("Older waiting message.");
    expect(page.screen().found("Newer composer message.", COMPOSER_VALUE)).toBe(1);
  });

  it("offers Start only after Stop joins, inside Message's keyboard region", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
    yield* sendMessage(page, "Think about it.");
    yield* page.repl.fake.streamingTurns(1);
    yield* enqueue(page, "Next in line.");
    const cleanup = page.repl.fake.holdCancellation();
    yield* ensure(() => cleanup.release());
    yield* page.press(STOP, TRAY_CONTROLS);
    yield* cleanup.reached;
    const joining = yield* page.until("the stopping queue", (one) =>
      one.shows("Held · Sidekick stopped"),
    );
    expect(startShown(joining)).toBe(false);
    expect(sidekickStopShown(joining)).toBe(true);
    cleanup.release();
    yield* page.until("Start after the join", (one) => startShown(one) && !sidekickStopShown(one));

    yield* page.key("Ctrl+G");
    yield* page.key("1");
    yield* page.until("Message focused", composerFocused);
    let stops = 0;
    do {
      yield* tab(page);
      stops += 1;
      expect(page.screen().focuses(START)).toBe(false);
    } while (!composerFocused(page.screen()) && stops < 20);
    expect(composerFocused(page.screen())).toBe(true);
    for (let step = 0; step < 6 && !page.screen().focuses(START); step += 1) {
      const before = page.screen().index;
      yield* page.key("Alt+ArrowUp");
      yield* page.until("the next Message control", (one) => one.index > before);
    }
    expect(page.screen().focuses(START)).toBe(true);
    page.repl.fake.script({ reply: "<Output>Started by key.</Output>" });
    yield* page.key("Enter");
    yield* page.until("the next message's answer", (one) => one.shows("Started by key."));
    expect(page.repl.fake.prompts).toHaveLength(2);
    expect(page.repl.fake.prompts[1]).toContain("Next in line.");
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
