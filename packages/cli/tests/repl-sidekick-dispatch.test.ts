import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { ensure, Ok, scoped, sleep, spawn, suspend, withResolvers } from "effection";
import type { Operation, Result } from "effection";
import { parseDurableEvent } from "@executablemd/durable-streams";
import { AGENT_PROMPT } from "@executablemd/agent/host";
import { API } from "@executablemd/runtime";
import { coldReservations, retainResolution } from "../src/repl/sidekick/admission.ts";
import type { SidekickRecord } from "../src/repl/sidekick/history.ts";
import { projectSidekick } from "../src/repl/sidekick/model.ts";
import {
  createSidekickAdmission,
  SidekickOrigin,
  SidekickRecoveryCurrent,
  useSidekickDispatch,
} from "../src/repl/sidekick/dispatch.ts";
import type { SidekickDispatch, SidekickExchange } from "../src/repl/sidekick/dispatch.ts";
import { ReplHost } from "../src/repl/host.ts";
import { SidekickOwnerError, SidekickStopped } from "../src/repl/sidekick/owner.ts";
import { SIDEKICK_MESSAGE_BYTES } from "../src/repl/sidekick/repository.ts";
import { records, useHarness } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import type { Harness } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { awaited, awaitedFact } from "./support/mounted-repl.ts";
import { settledReading } from "./support/mounted-history.ts";
import { useReplDecoder } from "../src/repl/input.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ScreenReading } from "./support/repl-page.ts";
import {
  asked,
  sendMessage,
  intoComposer,
  typed,
  composerFocused,
  COMPOSER_VALUE,
  draftText,
  DRAFT_VALUE,
  sidekickIdle,
  trayFound,
  ENQUEUE,
  SEND,
  STOP,
  TRAY_CONTROLS,
  sidekickStopShown,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-sidekick-dispatch.test.ts";

function service(
  held: Harness,
  admission = createSidekickAdmission(),
): Operation<SidekickDispatch> {
  return useSidekickDispatch({
    owner: held.owner,
    admission,
    execution: held.execution.id,
    workspace: held.workspace,
    changed() {},
  });
}
function* send(dispatch: SidekickDispatch, text: string): Operation<SidekickExchange> {
  const admitted = yield* dispatch.send(text);
  if (!admitted.ok) {
    throw admitted.error;
  }
  return admitted.value;
}

function* queueComposer(page: Parameters<typeof sendMessage>[0]): Operation<void> {
  yield* page.key("Ctrl+G");
  yield* page.key("1");
  yield* page.until("Message region", (one) => composerFocused(one));
}

function* queueSend(
  page: Parameters<typeof sendMessage>[0],
  text: string,
  action: typeof SEND | typeof ENQUEUE = SEND,
): Operation<void> {
  yield* queueComposer(page);
  yield* typed(page, text);
  yield* page.press(action, TRAY_CONTROLS);
}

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

describe("shared Sidekick dispatch", () => {
  beforeEach(journalBeforeEach(OWNER));
  // Message focus is read from the box's ink, which a run under NO_COLOR would leave out.
  beforeEach(function* () {
    yield* API.Env.around({
      *env([name], next) {
        return name === "NO_COLOR" ? "" : yield* next(name);
      },
    });
  });
  for (const busy of [false, true]) {
    it(`keeps one pasted Message at its caret while ${busy ? "busy" : "idle"}`, function* () {
      const page = yield* useReplPage();
      if (busy) {
        page.repl.fake.script({ reply: "<Output>original joined</Output>", held: true });
        yield* sendMessage(page, "original request");
        yield* page.repl.fake.startedTurns(1);
      }
      yield* intoComposer(page);
      yield* typed(page, "beforeafter");
      for (let at = 0; at < "after".length; at += 1) {
        const before = page.screen().index;
        yield* page.key("ArrowLeft");
        yield* page.until("middle caret", (one) => one.index > before);
      }
      const payload = "first\n\n\t  é界🙂\nlast";
      const raw = new TextEncoder().encode(`\x1b[200~${payload.replaceAll("\n", "\r\n")}\x1b[201~`);
      const decoder = yield* useReplDecoder();
      expect((yield* decoder.scan(raw)).events).toEqual([
        { kind: "text", text: payload, pasted: true },
      ]);
      const initial = yield* settledReading(page.repl);
      page.repl.terminal.bytes(raw);
      yield* page.until(
        "pasted tail at the middle caret",
        (one) => one.found("lastafter", COMPOSER_VALUE) > 0,
      );
      expect(page.screen().rows.some((row) => /\sX\s*$/.test(row))).toBe(false);
      expect(page.repl.fake.prompts).toHaveLength(busy ? 1 : 0);
      const pasted = yield* settledReading(page.repl);
      expect(pasted.chat.filter((one) => one.kind === "message")).toEqual(
        initial.chat.filter((one) => one.kind === "message"),
      );
      expect(pasted.model.entries).toEqual(initial.model.entries);
      if (busy) {
        page.repl.fake.releaseTurn();
        yield* page.until(
          "joined idle without queued paste",
          (one) => sidekickIdle(one) && one.shows("original joined"),
        );
        expect(page.screen().found("lastafter", COMPOSER_VALUE)).toBe(1);
        expect(page.screen().rows.some((row) => /\sX\s*$/.test(row))).toBe(false);
        expect(page.repl.fake.prompts).toHaveLength(1);
        expect(
          (yield* settledReading(page.repl)).chat.filter((one) => one.kind === "message"),
        ).toHaveLength(1);
      }
      page.repl.fake.script({ reply: "<Output>paste submitted once</Output>" });
      yield* page.key("Enter");
      yield* page.until(
        "one deliberate full submission",
        (one) => sidekickIdle(one) && one.shows("paste submitted once"),
      );
      const after = yield* settledReading(page.repl);
      const messages = after.chat.filter((one) => one.kind === "message");
      expect(messages).toHaveLength(busy ? 2 : 1);
      expect(messages.at(-1)?.text).toBe(`before${payload}after`);
      expect(page.repl.fake.prompts).toHaveLength(busy ? 2 : 1);
      expect(after.model.entries).toEqual(initial.model.entries);
    });
  }
  it("rechecks TODO eligibility after the origin read suspends and retains no deferred wake", function* () {
    const held = yield* useHarness();
    let eligible = true;
    const dispatch = yield* useSidekickDispatch({
      owner: held.owner,
      admission: createSidekickAdmission(),
      execution: held.execution.id,
      workspace: held.workspace,
      changed() {},
      idleEligible: () => eligible,
    });
    const entered = withResolvers<void>();
    const release = withResolvers<void>();
    const original = SidekickOrigin.expect;
    try {
      SidekickOrigin.expect = function* () {
        entered.resolve();
        yield* release.operation;
        return { kind: "todo" };
      };
      const asking = yield* spawn(() => dispatch.sendWhenIdle("TODO wake"));
      yield* entered.operation;
      eligible = false;
      release.resolve();
      expect((yield* asking).ok).toBe(false);
    } finally {
      SidekickOrigin.expect = original;
    }
    eligible = true;
    expect(dispatch.current).toBeUndefined();
    expect(dispatch.queue.pending).toEqual([]);
    expect(held.fake.prompts).toEqual([]);
    held.fake.script({ reply: "<Output>explicit</Output>" });
    const explicit = yield* send(dispatch, "explicit later");
    expect((yield* explicit.completion).ok).toBe(true);
    expect(held.fake.prompts).toHaveLength(1);
  });

  it("rechecks TODO eligibility after the recovery lookup suspends and retains no deferred wake", function* () {
    const held = yield* useHarness();
    let eligible = true;
    const dispatch = yield* useSidekickDispatch({
      owner: held.owner,
      admission: createSidekickAdmission(),
      execution: held.execution.id,
      workspace: held.workspace,
      changed() {},
      idleEligible: () => eligible,
    });
    const entered = withResolvers<void>();
    const release = withResolvers<void>();
    const original = SidekickRecoveryCurrent.get;
    try {
      SidekickRecoveryCurrent.get = function* () {
        entered.resolve();
        yield* release.operation;
        return undefined;
      };
      const asking = yield* spawn(function* () {
        yield* SidekickOrigin.set({ kind: "todo" });
        return yield* dispatch.sendWhenIdle("TODO wake");
      });
      yield* entered.operation;
      eligible = false;
      release.resolve();
      expect((yield* asking).ok).toBe(false);
    } finally {
      SidekickRecoveryCurrent.get = original;
    }
    eligible = true;
    expect(dispatch.current).toBeUndefined();
    expect(dispatch.queue.pending).toEqual([]);
    expect(held.fake.prompts).toEqual([]);
    held.fake.script({ reply: "<Output>explicit</Output>" });
    const explicit = yield* send(dispatch, "explicit later");
    expect((yield* explicit.completion).ok).toBe(true);
    expect(held.fake.prompts).toHaveLength(1);
  });

  it("keeps the mounted UI's real controls, generated entry and final answer", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    repl.fake.script({
      reply: fills("<Output>generated</Output>\n") + "\n<REPL.Submit />\n<Output>Working.</Output>",
    });
    repl.fake.script({ reply: "<Output>Done through shared dispatch.</Output>" });
    yield* asked(page, "write the controlled entry", "Done through shared dispatch.");
    yield* awaitedFact("both replies being saved", function* () {
      return (
        (yield* settledReading(repl)).chat.filter((record) => record.kind === "response").length ===
        2
      );
    });
    const read = yield* settledReading(repl);
    expect(repl.fake.prompts).toHaveLength(2);
    expect(read.model.entries[0]?.source).toBe("<Output>generated</Output>\n");
    expect(read.model.entries[0]?.terminal?.output).toContain("generated");
    const message = read.chat.find((one) => one.kind === "message");
    if (message?.kind !== "message") {
      throw new Error("saved UI message missing");
    }
    expect(message.origin).toEqual({ kind: "ui" });
    expect(typeof message.id).toBe("string");
    expect(read.chat.filter((one) => one.kind === "control").length).toBeGreaterThan(0);
    expect(read.chat.filter((one) => one.kind === "response")).toHaveLength(2);
  });

  it("prepares one frame for an isolated preview and still presents overlapping queue changes", function* () {
    const page = yield* useReplPage();
    const { fake, terminal } = page.repl;
    const releasePresentation = () => {
      terminal.holdPresent?.release();
      terminal.holdPresent = undefined;
    };
    fake.script({
      deltas: ["<Output>Start preview.", " Isolated delta.", "\nOverlapping delta.</Output>"],
      holdsEachPiece: true,
      holdAfter: 3,
    });
    fake.script({ held: true, reply: "<Output>Queued answer.</Output>" });
    yield* sendMessage(page, "stream a reply");
    yield* fake.streamingTurns(1);
    yield* page.until("initial preview", (one) => one.shows("Start preview."));
    yield* typed(page, "queued during preview");

    // Let the initial prompt and typing frames drain while the provider holds.
    yield* sleep(60);
    const before = terminal.presented.length;
    terminal.holdNextPresent();
    fake.releaseDeltas();
    yield* fake.streamingTurns(1);
    yield* awaited("isolated preview write in flight", () => terminal.holdPresent !== undefined);
    const sizedAtWrite = terminal.sized;
    releasePresentation();
    yield* page.until("isolated delta visible before settlement", (one) =>
      one.shows("Isolated delta."),
    );
    yield* sleep(60);
    const delta = terminal.presented.slice(before);
    expect(delta.map((bytes) => bytes.length > 0)).toEqual([true]);
    expect(terminal.sized).toBe(sizedAtWrite);

    terminal.holdNextPresent();
    fake.releaseDeltas();
    yield* fake.streamingTurns(1);
    yield* awaited("overlapping preview write in flight", () => terminal.holdPresent !== undefined);
    yield* page.key("Enter");
    releasePresentation();
    yield* page.until(
      "preview and queued message visible",
      (one) =>
        one.shows("Overlapping delta.") &&
        one.rows.some((row) => row.includes("queued during preview") && /\sX\s*$/.test(row)) &&
        one.found("queued during preview", COMPOSER_VALUE) === 0,
    );
    fake.releaseDeltas();
    yield* fake.holdingTurns(1);
    yield* page.until(
      "queue advanced without another key",
      (one) =>
        one.shows("queued during preview") &&
        !one.rows.some((row) => row.includes("queued during preview") && /\sX\s*$/.test(row)) &&
        sidekickStopShown(one),
    );
    fake.releaseTurn();
    yield* page.until(
      "queued reply settled",
      (one) => one.shows("Queued answer.") && sidekickIdle(one),
    );
    expect(fake.prompts).toHaveLength(2);
  });

  it("accepts busy UI Enqueue and preserves a newer composer while the queued message starts", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "<Output>first answer</Output>", held: true });
    page.repl.fake.script({ reply: fills("<Output>replacement</Output>") });
    page.repl.fake.script({ reply: "<Output>queued answer</Output>" });
    yield* sendMessage(page, "first request");
    yield* page.repl.fake.startedTurns(1);
    yield* page.until(
      "busy Enqueue beside Stop",
      (one) => trayFound(one, ENQUEUE) === 1 && trayFound(one, STOP) === 1,
    );
    yield* sendMessage(page, "waiting request");
    yield* page.key("Enter");
    yield* page.until(
      "accepted queue row and cleared composer",
      (one) => one.shows("waiting request") && one.found("waiting request", COMPOSER_VALUE) === 0,
    );
    yield* intoComposer(page);
    yield* typed(page, "newer unsent text");
    yield* draftText(page, "newer held draft");
    expect(page.repl.fake.prompts).toHaveLength(1);
    const before = yield* settledReading(page.repl);
    expect(before.chat.filter((one) => one.kind === "message")).toHaveLength(1);
    page.repl.fake.releaseTurn();
    yield* page.until("the queued answer", (one) => one.shows("queued answer"));
    expect(page.screen().found("newer unsent text", COMPOSER_VALUE)).toBe(1);
    expect(page.repl.fake.prompts).toHaveLength(3);
    expect(page.screen().found("newer held draft", DRAFT_VALUE)).toBe(1);
    expect(page.repl.fake.prompts[2]).toContain("taken the shared draft over");
    expect(
      (yield* settledReading(page.repl)).chat.filter((one) => one.kind === "message"),
    ).toHaveLength(2);
  });

  for (const size of [
    { columns: 160, rows: 36 },
    { columns: 120, rows: 30 },
    { columns: 72, rows: 20 },
  ]) {
    it(`withdraws exact waiting UI work and starts the held FIFO at ${size.columns}x${size.rows}`, function* () {
      const page = yield* useReplPage();
      yield* intoComposer(page);
      if (page.screen().size.columns !== size.columns || page.screen().size.rows !== size.rows) {
        yield* page.resize(size);
      }
      page.repl.fake.script({ reply: "", manual: true });
      page.repl.fake.script({ reply: "<Output>remaining answer</Output>" });
      page.repl.fake.script({ reply: "<Output>appended answer</Output>" });
      yield* queueSend(page, "active request");
      yield* page.repl.fake.startedTurns(1);
      yield* queueSend(page, "withdraw me", ENQUEUE);
      yield* page.until("first waiting row", (one) =>
        one.rows.some((row) => row.includes("withdraw me") && /\sX\s*$/.test(row)),
      );
      yield* queueSend(page, "remaining request", ENQUEUE);
      if (size.columns === 72) {
        yield* page.until("two queued messages", (one) => one.shows("↓ 1 more"));
        const slot = page.screen().locate("withdraw me");
        yield* page.wheel("down", slot);
        yield* page.until("the second waiting row", (one) =>
          one.rows.some((row) => row.includes("remaining request") && /\sX\s*$/.test(row)),
        );
        yield* page.wheel("up", slot);
        yield* page.until("the first waiting row again", (one) => one.shows("withdraw me"));
      } else {
        yield* page.until(
          "two waiting rows",
          (one) =>
            one.shows("withdraw me") &&
            one.rows.some((row) => row.includes("remaining request") && /\sX\s*$/.test(row)),
        );
      }
      yield* page.press(STOP, TRAY_CONTROLS);
      yield* page.until(
        "fixed Start after Stop",
        (one) => one.shows("Start Sidekick") && !sidekickStopShown(one),
      );
      expect(page.screen().shows("Held · Sidekick stopped")).toBe(true);
      yield* page.press("X", { onRow: "withdraw me" });
      yield* page.until(
        "exact withdrawal",
        (one) => one.shows("remaining request") && !one.shows("withdraw me"),
      );
      yield* queueSend(page, "appended while held");
      if (size.columns === 72) {
        yield* page.until("overflow after appending", (one) => one.shows("↓ 1 more"));
        yield* page.wheel("down", page.screen().locate("remaining request"));
      }
      yield* page.until("held append", (one) =>
        one.rows.some((row) => row.includes("appended while held") && /\sX\s*$/.test(row)),
      );
      expect(page.repl.fake.prompts).toHaveLength(1);
      yield* queueComposer(page);
      yield* typed(page, "unsent newer text");
      yield* page.press("Start Sidekick");
      yield* page.until("started FIFO completion", (one) => one.shows("appended answer"));
      expect(page.repl.fake.prompts).toHaveLength(3);
      expect(page.screen().found("unsent newer text", COMPOSER_VALUE)).toBe(1);
      const messages = (yield* settledReading(page.repl)).chat.filter(
        (one) => one.kind === "message",
      );
      expect(messages.map((one) => one.text)).toEqual([
        "active request",
        "remaining request",
        "appended while held",
      ]);
    });
  }

  it("reaches queue overflow by keyboard and wheel while fixed controls and composer remain owned", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    page.repl.fake.script({ reply: "", manual: true });
    yield* queueSend(page, "active request");
    yield* page.repl.fake.startedTurns(1);
    for (let at = 0; at < 16; at += 1) {
      const message = `waiting-${String(at).padStart(2, "0")}`;
      yield* queueSend(page, message, ENQUEUE);
      yield* page.until(
        "the admitted text leaves Message",
        (one) => one.found(message, COMPOSER_VALUE) === 0,
      );
    }
    yield* queueSend(page, "refused seventeenth", ENQUEUE);
    yield* page.until("full queue refusal", (one) => one.shows("queue is full"));
    expect(page.screen().found("refused seventeenth", COMPOSER_VALUE)).toBe(1);
    expect(page.screen().shows("waiting-15")).toBe(false);
    const cell = page.screen().locate("waiting-00");
    yield* page.wheel("down", cell);
    yield* page.until(
      "queue wheel scroll",
      (one) => !one.shows("waiting-00") && one.shows("waiting-03"),
    );
    yield* page.wheel("up", cell);
    yield* page.until("queue wheel return", (one) => one.shows("waiting-00"));
    yield* page.press("X", { onRow: "waiting-00" });
    yield* page.until(
      "first exact withdrawal",
      (one) => !one.shows("waiting-00") && one.shows("waiting-01"),
    );
    yield* queueComposer(page);
    // Which queued message's withdrawal holds focus, by the message drawn beside it.
    const withdrawing = (one: ScreenReading): number | undefined => {
      const at = one.focused.find((label) => label.text.trim() === "X");
      const beside = at === undefined ? undefined : /waiting-(\d+)/.exec(one.rows[at.row]);
      return beside === null || beside === undefined ? undefined : Number(beside[1]);
    };
    for (let step = 0; step < 8 && withdrawing(page.screen()) === undefined; step += 1) {
      const before = page.screen().index;
      yield* page.key("Alt+ArrowUp");
      yield* page.until("local focus step", (one) => one.index > before);
    }
    const queued = withdrawing(
      yield* page.until("queue focus", (one) => withdrawing(one) !== undefined),
    );
    if (queued === undefined) {
      throw new Error("focused queue control missing");
    }
    for (let at = queued + 1; at < 16; at += 1) {
      yield* page.key("Alt+ArrowDown");
      yield* page.until("next logical queue control", (one) => withdrawing(one) === at);
    }
    yield* page.until("last pending control revealed", (one) => withdrawing(one) === 15);
    const focused = page.screen().locate("waiting-15");
    yield* page.wheel("up", focused);
    const before = page.screen().index;
    yield* page.key("Enter");
    yield* page.until(
      "keyboard exact withdrawal",
      (one) => one.index > before && !one.shows("waiting-15"),
    );
    expect(page.repl.fake.prompts).toHaveLength(1);
    expect(page.screen().found("refused seventeenth", COMPOSER_VALUE)).toBe(1);
    expect(trayFound(page.screen(), ENQUEUE)).toBe(1);
    expect(trayFound(page.screen(), STOP)).toBe(1);
    yield* page.press(ENQUEUE, TRAY_CONTROLS);
    yield* page.until(
      "freed capacity accepts the previously refused text",
      (one) => one.found("refused seventeenth", COMPOSER_VALUE) === 0,
    );
    yield* page.wheel("down", page.screen().locate("waiting-14"));
    yield* page.until("newly accepted text has a queue removal control", (one) =>
      one.rows.some((row) => row.includes("refused seventeenth") && /\sX\s*$/.test(row)),
    );
    expect(page.repl.fake.prompts).toHaveLength(1);
    const visibleWaiting = () =>
      page.screen().rows.flatMap((row) => row.match(/waiting-\d+/)?.[0] ?? []);
    const beforeSwitch = visibleWaiting();
    yield* page.press("Todo");
    yield* page.until("TODO opens without moving the queue", (one) => one.focuses("Todo"));
    expect(visibleWaiting()).toEqual(beforeSwitch);
    yield* page.press("Sidekick", { onRow: "Todo" });
    yield* page.until("Message returns with the same queue", (one) => composerFocused(one));
    expect(visibleWaiting()).toEqual(beforeSwitch);
  });

  it("shows failure hold, preserves blocked Send text and starts only remaining work", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "incomplete", stopReason: "max_tokens", held: true });
    page.repl.fake.script({ reply: "<Output>next after failure</Output>" });
    yield* queueSend(page, "fails once");
    yield* page.repl.fake.startedTurns(1);
    yield* queueSend(page, "next request", ENQUEUE);
    yield* page.until("pending before failure", (one) =>
      one.rows.some((row) => row.includes("next request") && /\sX\s*$/.test(row)),
    );
    page.repl.fake.releaseTurn();
    yield* page.until("Start after failure", (one) => one.shows("Start Sidekick"));
    yield* queueSend(page, "blocked composer");
    yield* page.until(
      "blocked Send remains",
      (one) =>
        one.found("blocked composer", COMPOSER_VALUE) === 1 &&
        one.rows.some((row) => row.includes("next request") && /\sX\s*$/.test(row)),
    );
    expect(page.repl.fake.prompts).toHaveLength(1);
    yield* page.press("Start Sidekick");
    yield* page.until("remaining item only", (one) => one.shows("next after failure"));
    expect(page.repl.fake.prompts).toHaveLength(2);
    expect(page.screen().found("blocked composer", COMPOSER_VALUE)).toBe(1);
  });

  it("holds messages enqueued while an initially empty Stop joins", function* () {
    const held = yield* useHarness();
    held.fake.script({ deltas: ["<Output>Working", ".</Output>"], holdAfter: 1 });
    held.fake.script({ reply: "<Output>next</Output>" });
    const dispatch = yield* service(held, createSidekickAdmission());
    const first = yield* send(dispatch, "active");
    yield* held.fake.streamingTurns(1);
    const cleanup = held.fake.holdCancellation();
    yield* ensure(() => cleanup.release());
    dispatch.hold();
    expect(dispatch.queue.held).toBeUndefined();
    const stopping = yield* spawn(() => first.cancel("human"));
    yield* cleanup.reached;

    const next = yield* send(dispatch, "next");
    expect(dispatch.queue.held?.kind).toBe("stopped");
    cleanup.release();
    yield* stopping;
    expect(next.snapshot.state).toBe("queued");
    expect(held.fake.prompts).toHaveLength(1);
    expect((yield* dispatch.start()).ok).toBe(true);
    expect((yield* next.completion).ok).toBe(true);
    expect(held.fake.prompts).toHaveLength(2);
  });

  it("holds FIFO after human Stop, bounds waiting text, and starts without retry", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "", manual: true });
    held.fake.script({ reply: "<Output>next</Output>" });
    const admission = createSidekickAdmission();
    const dispatch = yield* service(held, admission);
    const first = yield* send(dispatch, "active");
    yield* held.fake.startedTurns(1);
    const next = yield* send(dispatch, "next");
    expect(next.snapshot.state).toBe("queued");
    expect(next.snapshot.message).toBe(undefined);
    expect(admission.configure("replace", undefined).ok).toBe(false);
    dispatch.hold();
    yield* first.cancel();
    const removed = yield* send(dispatch, "remove");
    yield* removed.cancel();
    expect((yield* removed.completion).ok).toBe(false);
    expect(dispatch.queue.held?.kind).toBe("stopped");
    expect(held.fake.prompts).toHaveLength(1);
    expect((yield* dispatch.send("é".repeat(32769))).ok).toBe(false);
    const boundary = yield* send(dispatch, "é".repeat(32768));
    const waiting: SidekickExchange[] = [next, boundary];
    for (let index = 2; index < 16; index += 1) {
      waiting.push(yield* send(dispatch, `waiting ${index}`));
    }
    expect(dispatch.queue.pending).toHaveLength(16);
    expect((yield* dispatch.send("seventeenth")).ok).toBe(false);
    for (const exchange of waiting.slice(1)) {
      yield* exchange.cancel();
    }
    expect((yield* dispatch.start()).ok).toBe(true);
    expect((yield* next.completion).ok).toBe(true);
    expect(held.fake.prompts).toHaveLength(2);
    yield* first.cancel();
    expect(dispatch.queue.pending).toHaveLength(0);
  });

  it("joins held control cleanup before advancing mixed-origin FIFO", function* () {
    const entered = withResolvers<void>();
    const cleaning = withResolvers<void>();
    const release = withResolvers<void>();
    const held = yield* useHarness(undefined, {
      *fill() {
        yield* ensure(function* () {
          cleaning.resolve();
          yield* release.operation;
        });
        entered.resolve();
        yield* suspend();
        return Ok(undefined);
      },
    });
    held.fake.script({ reply: fills("blocked") });
    held.fake.script({ reply: "<Output>UI successor</Output>", held: true });
    held.fake.script({ reply: "<Output>ACP successor</Output>" });
    const dispatch = yield* service(held);
    const first = yield* send(dispatch, "control owner");
    yield* entered.operation;
    const ui = yield* send(dispatch, "UI successor");
    const acp = yield* scoped(function* () {
      yield* SidekickOrigin.set({ kind: "acp", attachment: "queued attachment" });
      return yield* send(dispatch, "ACP successor");
    });
    const cancelling = yield* spawn(() => first.cancel());
    yield* cleaning.operation;
    expect(dispatch.current).toBe(first);
    expect(dispatch.queue.pending.map((one) => one.text)).toEqual([
      "UI successor",
      "ACP successor",
    ]);
    expect(held.fake.prompts).toHaveLength(1);
    expect(ui.snapshot.message).toBe(undefined);
    expect(acp.snapshot.live).toBe(undefined);
    release.resolve();
    yield* cancelling;
    yield* held.fake.startedTurns(2);
    expect(dispatch.current).toBe(ui);
    expect(acp.snapshot.message).toBe(undefined);
    yield* first.cancel();
    held.fake.releaseTurn();
    expect((yield* ui.completion).ok).toBe(true);
    expect((yield* acp.completion).ok).toBe(true);
    const saved = (yield* records(held.execution)).filter((one) => one.kind === "message");
    expect(saved.map((one) => one.text)).toEqual([
      "control owner",
      "UI successor",
      "ACP successor",
    ]);
    expect(saved[2].origin).toEqual({ kind: "acp", attachment: "queued attachment" });
  });

  it("holds ordinary failure until Start and never retries the failed item", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "incomplete", stopReason: "max_tokens", held: true });
    held.fake.script({ reply: "<Output>started successor</Output>" });
    const dispatch = yield* service(held);
    const first = yield* send(dispatch, "failed item");
    yield* held.fake.startedTurns(1);
    const next = yield* send(dispatch, "remaining item");
    held.fake.releaseTurn();
    expect((yield* first.completion).ok).toBe(false);
    expect(dispatch.queue.held?.kind).toBe("failure");
    expect((yield* dispatch.send("blocked new work")).ok).toBe(false);
    expect(held.fake.prompts).toHaveLength(1);
    expect((yield* dispatch.start()).ok).toBe(true);
    expect((yield* next.completion).ok).toBe(true);
    expect(held.fake.prompts).toHaveLength(2);
  });

  it("takes only waiting local composer items for a clean Exit", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "", manual: true });
    const dispatch = yield* service(held);
    const instruction = { from: "composer", message: 0, draft: 0 } satisfies NonNullable<
      Parameters<SidekickDispatch["send"]>[1]
    >;

    yield* dispatch.send("Already active.", instruction);
    yield* held.fake.startedTurns(1);
    yield* dispatch.send("Receipt alpha.", instruction);
    yield* scoped(function* () {
      yield* SidekickOrigin.set({ kind: "acp", attachment: "client" });
      yield* send(dispatch, "Waiting client request.");
    });
    const withdrawn = yield* dispatch.send("Withdrawn before Exit.", instruction);
    if (!withdrawn.ok) {
      throw withdrawn.error;
    }
    yield* withdrawn.value.cancel();
    yield* dispatch.send("Tax beta.", instruction);

    expect(dispatch.closeQueue()).toEqual({
      conversation: conversationOf(held),
      messages: ["Receipt alpha.", "Tax beta."],
    });
    expect(held.fake.prompts).toHaveLength(1);
  });

  it("takes only waiting editor questions, not their Retry or another origin's, for a clean Exit", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "", manual: true });
    const dispatch = yield* service(held);
    yield* send(dispatch, "Already active.");
    yield* held.fake.startedTurns(1);
    const conversation = conversationOf(held);
    if (conversation === undefined) {
      throw new Error("the active turn has no conversation");
    }
    function* asks(
      text: string,
      instruction?: Parameters<SidekickDispatch["send"]>[1],
    ): Operation<void> {
      const sent = yield* dispatch.send(text, instruction, {
        display: `${text} shown`,
        answerOnly: true,
      });
      if (!sent.ok) {
        throw sent.error;
      }
    }

    yield* asks("Editor question.");
    yield* asks("Retried question.", { from: "saved", conversation, message: 0, draft: 0 });
    yield* SidekickOrigin.with({ kind: "acp", attachment: "client" }, () =>
      asks("Client question."),
    );
    yield* SidekickOrigin.with({ kind: "todo" }, () => asks("Automatic question."));
    const shown = dispatch.queue.pending.map((one) => one.text);
    expect(shown).toEqual([
      "Editor question. shown",
      "Retried question. shown",
      "Client question. shown",
      "Automatic question. shown",
    ]);
    for (const display of [undefined, " \n", "é".repeat(SIDEKICK_MESSAGE_BYTES / 2 + 1)]) {
      const refused = yield* dispatch.send("Unshowable question.", undefined, {
        ...(display === undefined ? {} : { display }),
        answerOnly: true,
      });
      expect(refused.ok).toBe(false);
    }
    expect(dispatch.queue.pending.map((one) => one.text)).toEqual(shown);

    const saved = dispatch.closeQueue();
    expect(saved).toEqual({
      conversation,
      messages: [{ text: "Editor question.", display: "Editor question. shown" }],
    });
    if (saved === undefined) {
      throw new Error("the editor question was not saved");
    }

    // Restored and left waiting, it is saved again by the next Exit.
    const reopened = yield* service(held);
    yield* reopened.restoreQueue(saved);
    expect(reopened.closeQueue()).toEqual(saved);
  });

  it("disposes unsaved pending handles when the live owner ends", function* () {
    const handles: SidekickExchange[] = [];
    yield* scoped(function* () {
      const held = yield* useHarness();
      held.fake.script({ reply: "", manual: true });
      const dispatch = yield* service(held);
      handles.push(yield* send(dispatch, "active at exit"));
      yield* held.fake.startedTurns(1);
      handles.push(yield* send(dispatch, "unsaved at exit"));
      expect(handles[1].snapshot.message).toBe(undefined);
      expect((yield* records(held.execution)).filter((one) => one.kind === "message")).toHaveLength(
        1,
      );
    });
    expect((yield* handles[0].completion).ok).toBe(false);
    expect((yield* handles[1].completion).ok).toBe(false);
    expect(handles[1].snapshot.state).toBe("settled");
    expect(handles[1].snapshot.message).toBe(undefined);
  });

  it("captures lexical origins while detached observers leave the producer reserved", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>one</Output>", held: true });
    held.fake.script({ reply: "<Output>two</Output>" });
    const admission = createSidekickAdmission();
    const dispatch = yield* service(held, admission);
    const dormant = dispatch.send("never executed");
    expect(held.fake.prompts).toHaveLength(0);
    expect(admission.message).toBe(undefined);
    void dormant;
    const first = yield* scoped(function* () {
      yield* SidekickOrigin.set({ kind: "acp", attachment: "first" });
      return yield* send(dispatch, "one");
    });
    yield* held.fake.startedTurns(1);
    yield* scoped(function* () {
      yield* first.observe();
    });
    const queued = yield* send(dispatch, "withdraw this waiting message");
    expect(queued.snapshot.state).toBe("queued");
    expect(queued.snapshot.live).toBe(undefined);
    expect(queued.snapshot.preview).toBe(undefined);
    yield* queued.cancel();
    expect((yield* queued.completion).ok).toBe(false);
    expect(held.fake.prompts).toHaveLength(1);
    expect((yield* records(held.execution)).filter((one) => one.kind === "message")).toHaveLength(
      1,
    );
    expect(admission.message === undefined).toBe(false);
    held.fake.releaseTurn();
    const done = yield* first.completion;
    expect(done.ok).toBe(true);
    const second = yield* scoped(function* () {
      yield* SidekickOrigin.set({ kind: "acp", attachment: "second" });
      return yield* send(dispatch, "two");
    });
    expect((yield* second.completion).ok).toBe(true);
    expect(first.snapshot.origin).toEqual({ kind: "acp", attachment: "first" });
    expect(second.snapshot.origin).toEqual({ kind: "acp", attachment: "second" });
    const one = first.snapshot.message;
    if (one === undefined) {
      throw new Error("acknowledged message association missing");
    }
    expect(dispatch.follow(one).ok).toBe(true);
    expect(dispatch.follow({ ...one, execution: "other" }).ok).toBe(false);
    const before = yield* records(held.execution);
    dispatch.follow(one);
    expect(yield* records(held.execution)).toEqual(before);
  });

  it("keeps completed exchange facts while a successor streams and passive readers follow", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>Completed A.</Output>" });
    held.fake.script({ deltas: ["<Output>Streaming B.</Output>", "\n"], holdAfter: 1 });
    const dispatch = yield* service(held);
    const first = yield* send(dispatch, "exchange A");
    const result = yield* first.completion;
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw result.error;
    }
    expect(result.value.output).toContain("Completed A.");
    const completed = first.snapshot;
    expect(completed.terminal).toBe(result);
    const reference = completed.message;
    if (reference === undefined) {
      throw new Error("A saved reference missing");
    }
    const changes = yield* held.owner.changes;
    const second = yield* send(dispatch, "exchange B");
    yield* held.fake.streamingTurns(1);
    while (held.owner.previewing?.output !== "Streaming B.") {
      yield* changes.next();
    }
    expect(second.snapshot.live?.phase).toBe("generating");
    expect(second.snapshot.preview?.output).toBe("Streaming B.");
    const turns = held.fake.prompts.length;
    const chat = yield* records(held.execution);
    const entries = yield* held.execution.stream.readAll();
    expect(first.snapshot).toEqual(completed);
    const direct = yield* scoped(function* () {
      return (yield* first.observe()).snapshot;
    });
    expect(direct).toEqual(completed);
    const followed = dispatch.follow(reference);
    if (!followed.ok) {
      throw followed.error;
    }
    expect(followed.value.snapshot).toEqual(completed);
    const observed = yield* scoped(function* () {
      return (yield* followed.value.observe()).snapshot;
    });
    expect(observed).toEqual(completed);
    expect(observed.message).toEqual(reference);
    expect(observed.terminal).toBe(result);
    expect(observed.preview?.output).not.toBe("Streaming B.");
    expect(observed.live?.response).not.toBe(second.snapshot.live?.response);
    expect(held.fake.prompts).toHaveLength(turns);
    expect(yield* records(held.execution)).toEqual(chat);
    expect(yield* held.execution.stream.readAll()).toEqual(entries);
    expect(held.owner.busy).toBe(true);
    expect(dispatch.current).toBe(second);
    held.fake.releaseDeltas();
    expect((yield* second.completion).ok).toBe(true);
    expect(first.snapshot).toEqual(completed);
  });

  it("reports a failed follow-up with earlier answer as partial evidence", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>Earlier answer.</Output>\n<REPL.Bindings />" });
    held.fake.script({ reply: "incomplete", stopReason: "max_tokens" });
    const dispatch = yield* service(held);
    const exchange = yield* send(dispatch, "inspect then answer");
    const observed = yield* exchange.observe();
    const observer = yield* spawn(function* () {
      let snapshot = observed.snapshot;
      while (snapshot.terminal === undefined) {
        snapshot = (yield* observed.changes.next()).value;
      }
      return snapshot;
    });
    const result = yield* exchange.completion;
    expect(result.ok).toBe(false);
    if (result.ok || !(result.error instanceof SidekickOwnerError)) {
      throw new Error("whole-exchange failure missing");
    }
    expect(result.error.partial?.output).toContain("Earlier answer.");
    expect((yield* observer).terminal?.ok).toBe(false);
    expect(held.fake.prompts).toHaveLength(2);
  });

  it("keeps composer and held draft ownership for ACP-origin work", function* () {
    let acknowledgements = 0;
    const held = yield* useHarness(undefined, {
      state: (initial) =>
        Object.freeze({
          ...initial,
          message: "unsent human text",
          draft: "held human draft",
          takenOver: true,
        }),
      *acknowledge() {
        acknowledgements += 1;
      },
    });
    held.fake.script({ reply: fills("replacement") });
    held.fake.script({ reply: "<Output>Draft remained held.</Output>" });
    const dispatch = yield* service(held);
    const exchange = yield* scoped(function* () {
      yield* SidekickOrigin.set({ kind: "acp", attachment: "external" });
      return yield* send(dispatch, "try the held draft");
    });
    yield* exchange.completion;
    expect(acknowledgements).toBe(0);
    expect(held.state().message).toBe("unsent human text");
    expect(held.state().draft).toBe("held human draft");
    expect(held.fake.prompts[1]).toContain("draft");
  });

  it("joins cancellation and fences an old handle from a successor", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "", manual: true });
    held.fake.script({ reply: "<Output>successor</Output>", held: true });
    const dispatch = yield* service(held);
    const first = yield* send(dispatch, "stop this");
    yield* held.fake.startedTurns(1);
    yield* first.cancel();
    expect((yield* first.completion).ok).toBe(false);
    expect(held.owner.busy).toBe(false);
    const second = yield* send(dispatch, "keep this");
    yield* held.fake.startedTurns(2);
    yield* first.cancel();
    expect(held.owner.busy).toBe(true);
    held.fake.releaseTurn();
    expect((yield* second.completion).ok).toBe(true);
  });

  it("joins control teardown before releasing admission", function* () {
    const entered = withResolvers<void>();
    let cleaned = false;
    const held = yield* useHarness(undefined, {
      *fill() {
        yield* ensure(function* () {
          cleaned = true;
        });
        entered.resolve();
        yield* suspend();
        return Ok(undefined);
      },
    });
    held.fake.script({ reply: fills("blocked") });
    const admission = createSidekickAdmission();
    const dispatch = yield* service(held, admission);
    const exchange = yield* send(dispatch, "hold control");
    yield* entered.operation;
    expect(admission.message === undefined).toBe(false);
    yield* exchange.cancel();
    expect(cleaned).toBe(true);
    expect(admission.message).toBe(undefined);
  });

  it("retains configuration reservations and the save/replace exceptions", function* () {
    const held = yield* useHarness();
    const admission = createSidekickAdmission();
    const dispatch = yield* service(held, admission);
    const inspecting = admission.configure("inspect", undefined);
    if (!inspecting.ok) {
      throw inspecting.error;
    }
    expect((yield* dispatch.send("refuse before turn")).ok).toBe(false);
    expect(held.fake.prompts).toHaveLength(0);
    expect((yield* records(held.execution)).filter((one) => one.kind === "message")).toHaveLength(
      0,
    );
    admission.releaseConfiguration(inspecting.value);
    held.fake.script({ reply: "", manual: true });
    const exchange = yield* send(dispatch, "working");
    yield* held.fake.startedTurns(1);
    expect(admission.configure("inspect", undefined).ok).toBe(false);
    const save = admission.configure("save", undefined);
    if (!save.ok) {
      throw save.error;
    }
    expect(admission.configure("replace", undefined).ok).toBe(false);
    admission.releaseConfiguration(save.value);
    const replace = admission.configure("replace", undefined);
    expect(replace.ok).toBe(true);
    if (replace.ok) {
      admission.releaseConfiguration(replace.value);
    }
    yield* exchange.cancel();
  });
  it("publishes the opaque reference only after actual message append acknowledgement", function* () {
    const held = yield* useHarness();
    const entered = withResolvers<void>();
    const release = withResolvers<void>();
    yield* ReplHost.around({
      *appendRecord([file, record], next) {
        if (JSON.parse(record).kind === "message") {
          entered.resolve();
          yield* release.operation;
        }
        yield* next(file, record);
      },
    });
    held.fake.script({ reply: "<Output>acknowledged</Output>" });
    const dispatch = yield* service(held);
    const exchange = yield* send(dispatch, "hold the append");
    yield* entered.operation;
    expect(exchange.snapshot.message).toBe(undefined);
    expect(held.fake.prompts).toHaveLength(0);
    release.resolve();
    expect((yield* exchange.completion).ok).toBe(true);
    const reference = exchange.snapshot.message;
    if (reference === undefined) {
      throw new Error("saved reference missing after acknowledgement");
    }
    expect(
      (yield* records(held.execution)).some(
        (one) => one.kind === "message" && one.id === reference.id,
      ),
    ).toBe(true);
  });

  it("joins cancellation requested immediately after admission", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "", manual: true });
    const dispatch = yield* service(held);
    const exchange = yield* send(dispatch, "cancel immediately");
    yield* exchange.cancel();
    expect((yield* exchange.completion).ok).toBe(false);
    expect(held.owner.busy).toBe(false);
    expect(dispatch.current).toBe(undefined);
  });
});

describe("987 — held recovery admission and queue", () => {
  for (const replace of [false, true]) {
    it(`reserves one recovery and preserves waiting associations (${replace ? "replacement" : "original"})`, function* () {
      const held = yield* useHarness();
      const admission = createSidekickAdmission();
      const dispatch = yield* service(held, admission);
      held.fake.script({ held: true, reply: "<REPL.Bindings />" });
      held.fake.script({ reply: "", failure: "Internal error" });
      const first = yield* send(dispatch, "Inspect established work.");
      yield* held.fake.holdingTurns(1);
      const queued = [yield* send(dispatch, "Waiting one."), yield* send(dispatch, "Waiting two.")];
      held.fake.releaseTurn();
      yield* first.completion;
      const review = yield* held.owner.reviewRecovery();
      if (!review.ok) {
        throw review.error;
      }
      const reservation = admission.configure("recover", review.value.conversation);
      if (!reservation.ok) {
        throw reservation.error;
      }
      dispatch.hold();
      for (const kind of ["recover", "replace", "inspect", "save"]) {
        if (kind === "recover" || kind === "replace" || kind === "inspect" || kind === "save") {
          expect(admission.configure(kind, review.value.conversation).ok).toBe(false);
        }
      }
      expect((yield* dispatch.send("Conflicting Send.")).ok).toBe(false);
      expect(dispatch.queue.pending.map((one) => one.text)).toEqual([
        "Waiting one.",
        "Waiting two.",
      ]);
      held.fake.script({ reply: "<Output>A distinct new instruction.</Output>" });
      const result = yield* held.owner.recover(
        review.value,
        "Propose a distinct next step.",
        replace,
        { current: () => true },
      );
      if (!result.ok) {
        throw result.error;
      }
      admission.releaseConfiguration(reservation.value);
      expect(held.fake.prompts).toHaveLength(3);
      expect(dispatch.queue.pending.map((one) => one.text)).toEqual([
        "Waiting one.",
        "Waiting two.",
      ]);
      expect(dispatch.queue.held).toBeDefined();
      if (!replace) {
        held.fake.script({ reply: "<Output>One.</Output>" });
        held.fake.script({ reply: "<Output>Two.</Output>" });
      }
      const started = yield* dispatch.start();
      if (replace) {
        expect(started.ok).toBe(true);
        yield* awaitedFact(
          "the original queue association refusing the new conversation",
          function* () {
            return dispatch.queue.held?.kind === "failure";
          },
        );
        expect(dispatch.queue.pending).toHaveLength(2);
      } else {
        for (const exchange of queued) {
          yield* exchange.completion;
        }
      }
      expect(held.fake.prompts).toHaveLength(replace ? 3 : 5);
    });
  }
});

function reconciling(held: Harness): () => Operation<Result<void>> {
  return function* () {
    if (held.execution.chat.form !== "paired") {
      throw new Error("Expected paired history.");
    }
    yield* held.execution.stream.settled();
    const entries = held.session.reading(undefined);
    if (!entries.ok) {
      throw entries.error;
    }
    const findings = yield* coldReservations(
      yield* held.execution.chat.writer.readAll(),
      entries.value.model.entries,
      held.execution.chat.location.entries,
    );
    if (!findings.ok) {
      return findings;
    }
    for (const finding of findings.value) {
      yield* retainResolution(held.execution.chat.writer, finding);
    }
    return Ok(undefined);
  };
}
function stopping(held: Harness): Operation<SidekickDispatch> {
  return useSidekickDispatch({
    owner: held.owner,
    admission: createSidekickAdmission(),
    execution: held.execution.id,
    workspace: held.workspace,
    changed() {},
    reconcile: reconciling(held),
  });
}
function* counted(): Operation<{ held: Harness; effects(): number }> {
  let effects = 0;
  const held = yield* useHarness(undefined, {
    entryInstallation: {
      components: [
        {
          name: "CountedEffect",
          origin: "test",
          props: { type: "object", additionalProperties: false },
          factory: () =>
            function* () {
              effects++;
              return "counted once";
            },
        },
      ],
    },
  });
  return { held, effects: () => effects };
}
const SUBMIT = fills("<CountedEffect />") + "\n<REPL.Submit />\n<Output>Working.</Output>";

describe("1151 — ordinary Send after a joined human Stop", () => {
  function promptEvents(all: readonly SidekickRecord[]): number {
    return all.filter((one) => {
      if (one.kind !== "event") {
        return false;
      }
      const event = parseDurableEvent(one.event);
      return (
        event.ok && event.value.type === "yield" && event.value.description.type === AGENT_PROMPT
      );
    }).length;
  }

  it("queues a fresh composer Send behind older work after Stop, and Start delivers both once", function* () {
    const { held, effects } = yield* counted();
    held.fake.script({ reply: SUBMIT });
    held.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
    const dispatch = yield* stopping(held);
    const first = yield* send(dispatch, "Run the counted effect.");
    yield* held.fake.streamingTurns(1);
    const older = yield* send(dispatch, "Keep this queued.");
    const oldPayload = held.fake.prompts[1];
    const native = held.fake.turns[0]?.handle.sessionKey;
    const cleanup = held.fake.holdCancellation();
    yield* ensure(() => cleanup.release());
    dispatch.stop();
    const stop = yield* spawn(() => first.cancel("human"));
    yield* cleanup.reached;
    expect(held.fake.prompts).toHaveLength(2);
    expect(dispatch.queue.pending.map((one) => one.exchange)).toEqual([older]);
    cleanup.release();
    yield* stop;
    const instruction = { from: "composer" as const, message: 3, draft: 0 };
    const fresh = yield* SidekickRecoveryCurrent.with(
      () => true,
      function* () {
        const retry = yield* dispatch.send("Retry.", {
          ...instruction,
          from: "saved",
          conversation: first.snapshot.message?.conversation ?? "",
        });
        expect(retry.ok).toBe(false);
        yield* SidekickOrigin.with({ kind: "acp", attachment: "other" }, function* () {
          expect((yield* dispatch.send("ACP instruction.", instruction)).ok).toBe(false);
        });
        yield* SidekickOrigin.with({ kind: "todo" }, function* () {
          expect((yield* dispatch.send("TODO instruction.", instruction)).ok).toBe(false);
        });
        return yield* dispatch.send("Fresh instruction.", instruction);
      },
    );
    if (!fresh.ok) {
      throw fresh.error;
    }
    // Stopped: the fresh Send waits behind the older message rather than starting.
    expect(fresh.value.snapshot.state).toBe("queued");
    expect(dispatch.queue.pending.map((one) => one.exchange)).toEqual([older, fresh.value]);
    expect(dispatch.queue.held?.kind).toBe("stopped");
    expect(held.fake.prompts).toHaveLength(2);

    held.fake.script({ reply: "<Output>Older answer.</Output>" });
    held.fake.script({ reply: "<Output>Fresh only.</Output>" });
    expect((yield* dispatch.start()).ok).toBe(true);
    for (const exchange of [older, fresh.value]) {
      const done = yield* exchange.completion;
      if (!done.ok) {
        throw done.error;
      }
    }
    expect(held.fake.prompts).toHaveLength(4);
    expect(held.fake.prompts[2]).toContain("Keep this queued.");
    expect(held.fake.prompts[2]).toContain("acceptance remains unknown");
    expect(held.fake.prompts[2]).not.toContain(oldPayload!);
    expect(held.fake.prompts[3]).toContain("Fresh instruction.");
    expect(held.fake.prompts[3]).not.toContain(oldPayload!);
    expect(held.fake.turns[3]?.handle.sessionKey).toBe(native);
    const after = yield* records(held.execution);
    expect(after.filter((one) => one.kind === "recovery-decision")).toHaveLength(1);
    expect(after.flatMap((one) => (one.kind === "message" ? [one.text] : []))).toEqual([
      "Run the counted effect.",
      "Keep this queued.",
      "Fresh instruction.",
    ]);
    expect(dispatch.queue.pending).toHaveLength(0);
    expect(dispatch.queue.held).toBe(undefined);
    expect(effects()).toBe(1);
  });
  it("A1: Start sends only the post-Stop UI instruction once and keeps old acceptance unknown", function* () {
    const { held, effects } = yield* counted();
    held.fake.script({ reply: SUBMIT });
    held.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
    const dispatch = yield* stopping(held);
    const first = yield* send(dispatch, "Run the counted effect.");
    yield* held.fake.streamingTurns(1);
    expect(held.fake.prompts[1]).toContain("Entry entry-1 completed.");
    expect(held.fake.prompts[1]).toContain("Output length: 12 Unicode code points.");
    expect(held.fake.prompts[1]).not.toContain("counted once");
    dispatch.stop();
    yield* first.cancel("human");
    expect((yield* first.completion).ok).toBe(false);
    const stopped = yield* records(held.execution);
    const feedback = stopped.findIndex((one) => one.kind === "feedback" && one.turn === null);
    const stops = stopped.flatMap((one, at) => (one.kind === "human-stop" ? [at] : []));
    expect(feedback).toBeGreaterThan(-1);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toBeGreaterThan(feedback);
    expect(promptEvents(stopped)).toBe(1);
    expect(stopped.filter((one) => one.kind === "response")).toHaveLength(1);
    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    const conversation = reading.value.active;
    expect(reading.value.delivered).toEqual([]);
    expect(reading.value.unestablished).toEqual([{ conversation, turn: null }]);
    expect(reading.value.recoveryPending).toBe(true);
    expect(reading.value.humanStops).toHaveLength(1);
    expect(held.session.model.entries).toHaveLength(1);
    expect(effects()).toBe(1);
    const key = held.fake.turns[0]?.handle.sessionKey;
    expect(held.fake.turns[1]?.handle.sessionKey).toBe(key);

    const next = yield* send(dispatch, "Propose the next step from the counted result.");
    expect(next.snapshot.state).toBe("queued");
    expect(dispatch.queue.held?.kind).toBe("stopped");
    expect(held.fake.prompts).toHaveLength(2);
    expect(yield* records(held.execution)).toEqual(stopped);

    held.fake.script({ reply: "<Output>The next step.</Output>" });
    expect((yield* dispatch.start()).ok).toBe(true);
    const sent = yield* next.completion;
    if (!sent.ok) {
      throw sent.error;
    }
    expect(held.fake.prompts).toHaveLength(3);
    const old = stopped[feedback];
    if (old?.kind !== "feedback") {
      throw new Error("Expected the retained feedback record.");
    }
    expect(held.fake.prompts[2]).toContain("Propose the next step from the counted result.");
    expect(held.fake.prompts[2]).toContain("acceptance remains unknown");
    expect(held.fake.prompts[2]).not.toContain(old.text);
    const after = yield* records(held.execution);
    const decisions = after.filter((one) => one.kind === "recovery-decision");
    expect(decisions.map((one) => [one.action, one.basis])).toEqual([
      ["continue-original", "joined-owned-exchange"],
    ]);
    const settled = held.owner.reading;
    if (!settled.ok) {
      throw settled.error;
    }
    expect(settled.value.recoveries.map((one) => one.used)).toEqual([true]);
    expect(settled.value.unestablished).toEqual([{ conversation, turn: null }]);
    expect(held.session.model.entries).toHaveLength(1);
    expect(effects()).toBe(1);
    expect(held.fake.turns[2]?.handle.sessionKey).toBe(key);
    expect(next.snapshot.message?.conversation).toBe(conversation);
  });

  it("A1b (1234): a post-Stop instruction that reads gets its own response, and its feedback names it", function* () {
    const { held, effects } = yield* counted();
    held.fake.script({ reply: SUBMIT });
    held.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
    const dispatch = yield* stopping(held);
    const first = yield* send(dispatch, "Run the counted effect.");
    yield* held.fake.streamingTurns(1);
    dispatch.stop();
    yield* first.cancel("human");
    expect((yield* first.completion).ok).toBe(false);
    const stopped = yield* records(held.execution);
    const slot = (one: { response: string; order: number }) => `${one.response}\0${one.order}`;
    const oldSlots = stopped.flatMap((one) => (one.kind === "control" ? [slot(one)] : []));
    const oldResponses = new Set(
      stopped.flatMap((one) =>
        one.kind === "control" || one.kind === "response" ? [one.response] : [],
      ),
    );
    expect(oldSlots.length).toBeGreaterThan(0);
    expect(held.session.model.entries).toHaveLength(1);
    expect(effects()).toBe(1);
    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    const conversation = reading.value.active;
    expect(reading.value.unestablished).toEqual([{ conversation, turn: null }]);

    // The post-Stop instruction reads, and the automatic answer to that read
    // asks for nothing.
    const next = yield* send(dispatch, "Read the bindings after the counted result.");
    expect(next.snapshot.state).toBe("queued");
    held.fake.script({ reply: "<REPL.Bindings />" });
    held.fake.script({ reply: "<Output>Read them.</Output>" });
    expect((yield* dispatch.start()).ok).toBe(true);
    const sent = yield* next.completion;
    if (!sent.ok) {
      throw sent.error;
    }
    expect(held.fake.prompts).toHaveLength(4);

    const after = yield* records(held.execution);
    // The effect ran once and nothing was submitted again.
    expect(held.session.model.entries).toHaveLength(1);
    expect(effects()).toBe(1);

    // The recovery decision is the existing one, used once, and it selected
    // only the stopped response's controls.
    const decisions = after.flatMap((one) => (one.kind === "recovery-decision" ? [one] : []));
    expect(decisions.map((one) => [one.action, one.basis])).toEqual([
      ["continue-original", "joined-owned-exchange"],
    ]);
    for (const control of decisions[0]?.controls ?? []) {
      expect(oldSlots).toContain(slot(control));
    }

    // The read is the new instruction's response's own order-0 control: a name
    // no stopped response used, at a slot no control already holds.
    const reads = after.flatMap((one) =>
      one.kind === "control" && one.component === "REPL.Bindings" ? [one] : [],
    );
    expect(reads).toHaveLength(1);
    const reader = reads[0]!.response;
    expect(reads[0]!.order).toBe(0);
    expect(oldResponses.has(reader)).toBe(false);
    const allSlots = after.flatMap((one) => (one.kind === "control" ? [slot(one)] : []));
    expect(new Set(allSlots).size).toBe(allSlots.length);

    // The new responses are attributed to the canonical turns they ran in, and
    // the read's automatic feedback was delivered into the turn after it,
    // against the response that read.
    const responses = after.flatMap((one) =>
      one.kind === "response" ? [{ response: one.response, turn: one.turn }] : [],
    );
    const fresh = responses.filter((one) => !oldResponses.has(one.response));
    expect(fresh).toHaveLength(2);
    expect(fresh[0]?.response).toBe(reader);
    expect(fresh[1]?.response).not.toBe(reader);
    expect(fresh[1]!.turn).toBe(fresh[0]!.turn! + 1);
    const claims = after.flatMap((one) =>
      one.kind === "feedback" && one.turn !== null ? [[one.response, one.turn]] : [],
    );
    expect(claims.at(-1)).toEqual([reader, fresh[1]!.turn]);
    expect(
      after.every((one) => !("conversation" in one) || one.conversation === conversation),
    ).toBe(true);

    // The old delivery stays unknown; the new one is established.
    const settled = held.owner.reading;
    if (!settled.ok) {
      throw settled.error;
    }
    expect(settled.value.recoveries.map((one) => one.used)).toEqual([true]);
    expect(settled.value.unestablished).toEqual([{ conversation, turn: null }]);
    expect(settled.value.delivered).toEqual([{ conversation, turn: fresh[1]!.turn }]);

    // Read again from the retained records alone, the same operations stand,
    // and reading admitted nothing and asked the provider nothing.
    const reopened = projectSidekick(after);
    if (!reopened.ok) {
      throw reopened.error;
    }
    expect(reopened.value.operations).toEqual(settled.value.operations);
    expect(yield* records(held.execution)).toEqual(after);
    expect(held.fake.prompts).toHaveLength(4);
    expect(held.session.model.entries).toHaveLength(1);
    expect(effects()).toBe(1);
  });

  it("A3: Start consents for older UI work, then older ACP work follows in FIFO", function* () {
    const { held, effects } = yield* counted();
    held.fake.script({ reply: SUBMIT, held: true });
    held.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
    const dispatch = yield* stopping(held);
    const first = yield* send(dispatch, "Run the counted effect.");
    yield* held.fake.holdingTurns(1);
    const olderUi = yield* send(dispatch, "Older UI work.");
    const olderAcp = yield* scoped(function* () {
      yield* SidekickOrigin.set({ kind: "acp", attachment: "older attachment" });
      return yield* send(dispatch, "Older ACP work.");
    });
    dispatch.stop();
    held.fake.releaseTurn();
    yield* held.fake.streamingTurns(1);
    yield* first.cancel("human");
    const stopped = yield* records(held.execution);
    expect(stopped.filter((one) => one.kind === "human-stop")).toHaveLength(1);
    const lateAcp = yield* scoped(function* () {
      yield* SidekickOrigin.set({ kind: "acp", attachment: "late attachment" });
      return yield* dispatch.send("Late ACP work.");
    });
    expect(lateAcp.ok ? "" : lateAcp.error.message).toContain("Feedback receipt is unknown");
    const fresh = yield* send(dispatch, "The post-Stop instruction.");
    const waiting = ["Older UI work.", "Older ACP work.", "The post-Stop instruction."];
    expect(dispatch.queue.pending.map((one) => one.text)).toEqual(waiting);
    expect(held.fake.prompts).toHaveLength(2);
    expect(yield* records(held.execution)).toEqual(stopped);

    held.fake.script({ reply: "<Output>Older UI answer.</Output>" });
    held.fake.script({ reply: "<Output>Older ACP answer.</Output>" });
    held.fake.script({ reply: "<Output>The post-Stop answer.</Output>" });
    expect((yield* dispatch.start()).ok).toBe(true);
    for (const exchange of [olderUi, olderAcp, fresh]) {
      const done = yield* exchange.completion;
      if (!done.ok) {
        throw done.error;
      }
    }
    expect(held.fake.prompts).toHaveLength(5);
    expect(held.fake.prompts[2]).toContain("Older UI work.");
    expect(held.fake.prompts[2]).toContain("acceptance remains unknown");
    expect(held.fake.prompts[3]).toContain("Older ACP work.");
    expect(held.fake.prompts[4]).toContain("The post-Stop instruction.");
    const after = yield* records(held.execution);
    const decisions = after.flatMap((one) => (one.kind === "recovery-decision" ? [one] : []));
    expect(decisions).toHaveLength(1);
    const saved = after.flatMap((one) => (one.kind === "message" ? [one] : []));
    expect(saved.map((one) => [one.text, one.origin.kind])).toEqual([
      ["Run the counted effect.", "ui"],
      ["Older UI work.", "ui"],
      ["Older ACP work.", "acp"],
      ["The post-Stop instruction.", "ui"],
    ]);
    expect(saved[1]?.id).toBe(decisions[0]?.message);
    expect(held.session.model.entries).toHaveLength(1);
    expect(effects()).toBe(1);
  });

  it("A3: Start sends an admitted attachment head once with its own origin, then the local message", function* () {
    const { held, effects } = yield* counted();
    held.fake.script({ reply: SUBMIT, held: true });
    held.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
    const dispatch = yield* stopping(held);
    const first = yield* send(dispatch, "Run the counted effect.");
    yield* held.fake.holdingTurns(1);
    const olderAcp = yield* attached(dispatch, "Older ACP work.");
    dispatch.stop();
    held.fake.releaseTurn();
    yield* held.fake.streamingTurns(1);
    const old = held.fake.prompts[1] ?? "";
    yield* first.cancel("human");
    const local = yield* send(dispatch, "The local instruction.");
    const late = yield* SidekickOrigin.with({ kind: "acp", attachment: "late attachment" }, () =>
      dispatch.send("Late ACP work."),
    );
    expect(late.ok ? "" : late.error.message).toContain("Feedback receipt is unknown");

    held.fake.script({ reply: "<Output>The attachment answer.</Output>" });
    held.fake.script({ reply: "<Output>The local answer.</Output>" });
    expect((yield* dispatch.start()).ok).toBe(true);
    for (const exchange of [olderAcp, local]) {
      yield* settledOk(exchange);
    }
    expect(held.fake.prompts).toHaveLength(4);
    expect(held.fake.prompts[2]).toContain("Older ACP work.");
    expect(held.fake.prompts[2]).toContain("acceptance remains unknown");
    expect(held.fake.prompts[2]).not.toContain(old);
    expect(held.fake.prompts[3]).toContain("The local instruction.");
    const after = yield* records(held.execution);
    const saved = after.flatMap((one) => (one.kind === "message" ? [one] : []));
    expect(saved.map((one) => [one.text, one.origin])).toEqual([
      ["Run the counted effect.", { kind: "ui" }],
      ["Older ACP work.", { kind: "acp", attachment: "older attachment" }],
      ["The local instruction.", { kind: "ui" }],
    ]);
    const decisions = after.flatMap((one) => (one.kind === "recovery-decision" ? [one] : []));
    expect(decisions.map((one) => [one.message, one.action, one.origin])).toEqual([
      [saved[1]?.id, "continue-original", { kind: "ui" }],
    ]);
    // The saved history reads the same way in a process that never sent it.
    const reopened = projectSidekick(after);
    if (!reopened.ok) {
      throw reopened.error;
    }
    expect(reopened.value.recoveries.map((one) => one.used)).toEqual([true]);
    expect(effects()).toBe(1);
  });

  it("passes Start on when the attachment cancels its head during preparation", function* () {
    const { held, dispatch, first, gate } = yield* gatedStop();
    const acp = yield* attached(dispatch, "Attachment head.");
    const local = yield* send(dispatch, "The local instruction.");
    dispatch.stop();
    yield* first.cancel("human");
    held.fake.script({ reply: "<Output>The local answer.</Output>" });
    expect((yield* dispatch.start()).ok).toBe(true);
    yield* gate.reached.operation;
    const cancelling = yield* spawn(() => acp.cancel());
    gate.open.resolve();
    yield* cancelling;
    expect((yield* acp.completion).ok).toBe(false);
    yield* settledOk(local);
    expect(held.fake.prompts).toHaveLength(3);
    expect(held.fake.prompts.some((one) => one.includes("Attachment head."))).toBe(false);
  });

  it("keeps Start chosen during cleanup until the join, and a later Stop replaces it", function* () {
    const { held } = yield* counted();
    held.fake.script({ reply: SUBMIT });
    held.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
    const dispatch = yield* stopping(held);
    const first = yield* send(dispatch, "Run the counted effect.");
    yield* held.fake.streamingTurns(1);
    const next = yield* send(dispatch, "Waiting through the join.");
    const cleanup = held.fake.holdCancellation();
    yield* ensure(() => cleanup.release());
    dispatch.stop();
    const stop = yield* spawn(() => first.cancel("human"));
    yield* cleanup.reached;
    const replaced = yield* spawn(() => dispatch.start());
    yield* sleep(0);
    expect(dispatch.queue.held?.kind).toBe("stopped");
    expect(dispatch.queue.working).toBe(true);
    dispatch.stop();
    cleanup.release();
    yield* stop;
    expect((yield* replaced).ok).toBe(true);
    expect(dispatch.queue).toMatchObject({ held: { kind: "stopped" }, working: false });
    expect(next.snapshot.state).toBe("queued");
    expect(held.fake.prompts).toHaveLength(2);

    const last = yield* send(dispatch, "After the second Stop.");
    held.fake.script({ deltas: ["<Output>Delivered", ".</Output>"], holdAfter: 1 });
    expect((yield* dispatch.start()).ok).toBe(true);
    yield* held.fake.streamingTurns(2);
    const again = held.fake.holdCancellation();
    yield* ensure(() => again.release());
    dispatch.stop();
    const stopAgain = yield* spawn(() => next.cancel("human"));
    yield* again.reached;
    held.fake.script({ reply: "<Output>Started after the join.</Output>" });
    const start = yield* spawn(() => dispatch.start());
    yield* sleep(0);
    expect(held.fake.prompts).toHaveLength(3);
    again.release();
    yield* stopAgain;
    expect((yield* start).ok).toBe(true);
    yield* settledOk(last);
    expect(held.fake.prompts).toHaveLength(4);
    expect(held.fake.prompts[3]).toContain("After the second Stop.");
  });

  it("keeps the head and sends nothing when Stop lands during preparation, then starts it once", function* () {
    const { held, dispatch, first, gate } = yield* gatedStop();
    const next = yield* send(dispatch, "Prepared once.");
    dispatch.stop();
    yield* first.cancel("human");
    const stopped = yield* records(held.execution);
    expect((yield* dispatch.start()).ok).toBe(true);
    yield* gate.reached.operation;
    expect(dispatch.queue).toMatchObject({ held: undefined, working: true });
    dispatch.stop();
    // Chosen before the stopped preparation has come down.
    const start = yield* spawn(() => dispatch.start());
    yield* sleep(0);
    dispatch.stop();
    gate.open.resolve();
    expect((yield* start).ok).toBe(true);
    yield* awaitedFact("the stopped preparation joining", function* () {
      return !dispatch.queue.working;
    });
    expect(dispatch.queue.held?.kind).toBe("stopped");
    expect(dispatch.queue.pending.map((one) => one.exchange)).toEqual([next]);
    expect(yield* records(held.execution)).toEqual(stopped);
    expect(held.fake.prompts).toHaveLength(2);

    held.fake.script({ reply: "<Output>Prepared answer.</Output>" });
    expect((yield* dispatch.start()).ok).toBe(true);
    yield* settledOk(next);
    expect(held.fake.prompts).toHaveLength(3);
    const after = yield* records(held.execution);
    expect(after.filter((one) => one.kind === "recovery-decision")).toHaveLength(1);
    expect(after.filter((one) => one.kind === "message")).toHaveLength(2);
  });

  it("sends nothing when Stop lands while a composer recovery message is prepared", function* () {
    const { held, dispatch, first, gate } = yield* gatedStop();
    dispatch.stop();
    yield* first.cancel("human");
    expect((yield* dispatch.start()).ok).toBe(true);
    const sending = yield* spawn(() => composed(dispatch, "Prepared from Message."));
    yield* gate.reached.operation;
    dispatch.stop();
    gate.open.resolve();
    const sent = yield* sending;
    expect(sent.ok ? undefined : sent.error).toBeInstanceOf(SidekickStopped);
    expect(dispatch.queue).toMatchObject({
      held: { kind: "stopped" },
      pending: [],
      working: false,
    });
    expect(held.fake.prompts).toHaveLength(2);
  });

  it("starts the editor's next message after an empty Start, and keeps the stop through a failed transition", function* () {
    const { held, dispatch, first, gate } = yield* gatedStop();
    gate.open.resolve();
    dispatch.stop();
    yield* first.cancel("human");
    // What Start new chat asks for; a transition that fails releases nothing.
    dispatch.hold();
    expect(dispatch.queue).toMatchObject({ held: { kind: "stopped" }, pending: [] });

    expect((yield* dispatch.start()).ok).toBe(true);
    expect(dispatch.queue).toMatchObject({ held: undefined, working: false });
    const acp = yield* SidekickOrigin.with({ kind: "acp", attachment: "client" }, () =>
      dispatch.send("New attachment work."),
    );
    expect(acp.ok ? "" : acp.error.message).toContain("Feedback receipt is unknown");
    held.fake.script({ reply: "<Output>The editor answer.</Output>" });
    const asked = yield* dispatch.send("The editor question.", undefined, {
      display: "Question shown",
      answerOnly: true,
    });
    if (!asked.ok) {
      throw asked.error;
    }
    yield* settledOk(asked.value);
    expect(held.fake.prompts).toHaveLength(3);
  });

  it("keeps a failure hold and FIFO when the composer sends behind an older message", function* () {
    const { held } = yield* counted();
    held.fake.script({ reply: SUBMIT });
    held.fake.script({ reply: "", held: true, failure: "The provider failed the feedback." });
    const dispatch = yield* stopping(held);
    const first = yield* send(dispatch, "Run the counted effect.");
    yield* held.fake.holdingTurns(1);
    const older = yield* send(dispatch, "Older waiting message.");
    held.fake.releaseTurn();
    expect((yield* first.completion).ok).toBe(false);
    const failure = dispatch.queue.held;
    expect(failure?.kind).toBe("failure");
    const newer = yield* composed(dispatch, "Newer composer message.");
    expect(newer.ok ? "" : newer.error.message).toBe(failure?.reason);
    expect(dispatch.queue.held).toEqual(failure);
    expect(dispatch.queue.pending.map((one) => one.exchange)).toEqual([older]);
    expect(held.fake.prompts).toHaveLength(2);
  });
});

function* settledOk(exchange: SidekickExchange): Operation<void> {
  const done = yield* exchange.completion;
  if (!done.ok) {
    throw done.error;
  }
}
function attached(dispatch: SidekickDispatch, text: string): Operation<SidekickExchange> {
  return SidekickOrigin.with({ kind: "acp", attachment: "older attachment" }, () =>
    send(dispatch, text),
  );
}
/** The Message composer's own route while feedback receipt is unknown. */
function composed(dispatch: SidekickDispatch, text: string): Operation<Result<SidekickExchange>> {
  return SidekickRecoveryCurrent.with(
    () => true,
    () => dispatch.send(text, { from: "composer", message: 1, draft: 0 }),
  );
}
/** Live automatic feedback to stop, and a gate every later preparation waits at. */
function* gatedStop() {
  const { held } = yield* counted();
  held.fake.script({ reply: SUBMIT });
  held.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
  const gate = { reached: withResolvers<void>(), open: withResolvers<void>() };
  const reconcile = reconciling(held);
  const dispatch = yield* useSidekickDispatch({
    owner: held.owner,
    admission: createSidekickAdmission(),
    execution: held.execution.id,
    workspace: held.workspace,
    changed() {},
    *reconcile() {
      gate.reached.resolve();
      yield* gate.open.operation;
      return yield* reconcile();
    },
  });
  const first = yield* send(dispatch, "Run the counted effect.");
  yield* held.fake.streamingTurns(1);
  return { held, dispatch, first, gate };
}

function conversationOf(held: Harness): string | undefined {
  const reading = held.owner.reading;
  if (!reading.ok) {
    throw reading.error;
  }
  return reading.value.active;
}

describe("1183 — admission behind live automatic feedback", () => {
  const FOLLOW_UP = "When that finishes, explain the changes.";
  function* feedbackHeld(held: Harness, dispatch: SidekickDispatch): Operation<SidekickExchange> {
    const first = yield* send(dispatch, "Run the counted effect.");
    yield* held.fake.holdingTurns(1);
    expect(held.fake.prompts).toHaveLength(2);
    expect(held.fake.prompts[1]).toContain("Entry entry-1 completed.");
    expect(held.fake.prompts[1]).toContain("Output length: 12 Unicode code points.");
    expect(held.fake.prompts[1]).not.toContain("counted once");
    return first;
  }

  it("A5: UI and ACP work wait in FIFO behind the exact live request, and a withdrawn one never starts", function* () {
    const { held, effects } = yield* counted();
    held.fake.script({ reply: SUBMIT });
    held.fake.script({ reply: "<Output>Feedback answer.</Output>", held: true });
    held.fake.script({ reply: "<Output>UI answer.</Output>" });
    held.fake.script({ reply: "<Output>ACP answer.</Output>" });
    const dispatch = yield* stopping(held);
    const first = yield* feedbackHeld(held, dispatch);
    const conversation = conversationOf(held);
    const raw = held.owner.reading;
    if (!raw.ok) {
      throw raw.error;
    }
    expect(raw.value.unestablished).toEqual([{ conversation, turn: null }]);
    expect(raw.value.recoveryPending).toBe(true);
    expect(held.owner.recoveryPending).toBe(false);

    const ui = yield* send(dispatch, FOLLOW_UP);
    const withdrawn = yield* send(dispatch, "Withdrawn before it starts.");
    const acp = yield* scoped(function* () {
      yield* SidekickOrigin.set({ kind: "acp", attachment: "attachment" });
      return yield* send(dispatch, "ACP follow-up.");
    });
    expect([ui, withdrawn, acp].map((one) => one.snapshot.state)).toEqual([
      "queued",
      "queued",
      "queued",
    ]);
    expect(dispatch.queue.held).toBe(undefined);
    yield* withdrawn.cancel();
    expect((yield* withdrawn.completion).ok).toBe(false);
    expect(dispatch.queue.pending.map((one) => one.text)).toEqual([FOLLOW_UP, "ACP follow-up."]);
    expect(dispatch.current).toBe(first);
    expect(held.fake.prompts).toHaveLength(2);

    held.fake.releaseTurn();
    for (const exchange of [first, ui, acp]) {
      const done = yield* exchange.completion;
      if (!done.ok) {
        throw done.error;
      }
    }
    expect(held.fake.prompts).toHaveLength(4);
    expect(held.fake.prompts[2]).toContain(FOLLOW_UP);
    expect(held.fake.prompts[3]).toContain("ACP follow-up.");
    expect(held.fake.prompts.some((one) => one.includes("Withdrawn before it starts."))).toBe(
      false,
    );
    const after = yield* records(held.execution);
    expect(
      after.flatMap((one) =>
        one.kind === "message" ? [[one.text, one.origin.kind, one.conversation]] : [],
      ),
    ).toEqual([
      ["Run the counted effect.", "ui", conversation],
      [FOLLOW_UP, "ui", conversation],
      ["ACP follow-up.", "acp", conversation],
    ]);
    expect(
      after.flatMap((one) => (one.kind === "feedback" ? [one.turn === null ? null : "named"] : [])),
    ).toEqual([null, "named"]);
    const settled = held.owner.reading;
    if (!settled.ok) {
      throw settled.error;
    }
    expect(settled.value.unestablished).toEqual([]);
    expect(settled.value.recoveryPending).toBe(false);
    expect(held.owner.recoveryPending).toBe(false);
    expect(held.session.model.entries).toHaveLength(1);
    expect(effects()).toBe(1);
  });

  it("A3: a failed live request holds the waiting message, and Start delivers it once", function* () {
    const { held, effects } = yield* counted();
    held.fake.script({ reply: SUBMIT });
    held.fake.script({
      reply: "<Output>Unfinished</Output>",
      held: true,
      failure: "The provider failed the feedback.",
    });
    const dispatch = yield* stopping(held);
    const first = yield* feedbackHeld(held, dispatch);
    const next = yield* send(dispatch, FOLLOW_UP);
    expect(next.snapshot.state).toBe("queued");
    held.fake.releaseTurn();
    const failed = yield* first.completion;
    expect(failed.ok ? "" : failed.error.message).toContain("The provider failed the feedback.");
    expect(dispatch.queue.held?.kind).toBe("failure");
    expect(dispatch.queue.pending.map((one) => one.text)).toEqual([FOLLOW_UP]);
    expect(held.owner.recoveryPending).toBe(true);
    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    const conversation = reading.value.active;
    expect(reading.value.unestablished).toEqual([{ conversation, turn: null }]);
    const another = yield* dispatch.send("Another follow-up.");
    expect(another.ok).toBe(false);
    const stopped = yield* records(held.execution);
    const old = stopped.find((one) => one.kind === "feedback");
    if (old?.kind !== "feedback") {
      throw new Error("Expected the retained feedback record.");
    }
    expect(held.fake.prompts).toHaveLength(2);

    held.fake.script({ reply: "<Output>Explained.</Output>" });
    expect((yield* dispatch.start()).ok).toBe(true);
    const sent = yield* next.completion;
    if (!sent.ok) {
      throw sent.error;
    }
    expect(held.fake.prompts).toHaveLength(3);
    expect(held.fake.prompts[2]).toContain(FOLLOW_UP);
    expect(held.fake.prompts[2]).toContain("acceptance remains unknown");
    expect(held.fake.prompts[2]).not.toContain(old.text);
    const after = yield* records(held.execution);
    expect(
      after.flatMap((one) => (one.kind === "recovery-decision" ? [[one.action, one.basis]] : [])),
    ).toEqual([["continue-original", "joined-owned-exchange"]]);
    expect(after.flatMap((one) => (one.kind === "message" ? [one.text] : []))).toEqual([
      "Run the counted effect.",
      FOLLOW_UP,
    ]);
    expect(after.filter((one) => one.kind === "feedback")).toEqual(
      stopped.filter((one) => one.kind === "feedback"),
    );
    const settled = held.owner.reading;
    if (!settled.ok) {
      throw settled.error;
    }
    expect(settled.value.unestablished).toEqual([{ conversation, turn: null }]);
    expect(held.owner.recoveryPending).toBe(false);
    expect(held.session.model.entries).toHaveLength(1);
    expect(effects()).toBe(1);
  });
  it("A3: a human Stop of the live request joins, and Start delivers the waiting message once", function* () {
    const { held, effects } = yield* counted();
    held.fake.script({ reply: SUBMIT });
    held.fake.script({ deltas: ["<Output>Thinking", " further.</Output>"], holdAfter: 1 });
    const dispatch = yield* stopping(held);
    const first = yield* send(dispatch, "Run the counted effect.");
    yield* held.fake.streamingTurns(1);
    const older = yield* send(dispatch, FOLLOW_UP);
    expect(older.snapshot.state).toBe("queued");
    expect(held.owner.recoveryPending).toBe(false);
    dispatch.stop();
    yield* first.cancel("human");
    expect((yield* first.completion).ok).toBe(false);
    const stopped = yield* records(held.execution);
    expect(stopped.filter((one) => one.kind === "human-stop")).toHaveLength(1);
    expect(held.owner.recoveryPending).toBe(true);
    expect(dispatch.queue.held?.kind).toBe("stopped");
    expect(held.fake.prompts).toHaveLength(2);

    held.fake.script({ reply: "<Output>The follow-up answer.</Output>" });
    expect((yield* dispatch.start()).ok).toBe(true);
    const sent = yield* older.completion;
    if (!sent.ok) {
      throw sent.error;
    }
    expect(held.fake.prompts).toHaveLength(3);
    expect(held.fake.prompts[2]).toContain(FOLLOW_UP);
    const after = yield* records(held.execution);
    expect(after.filter((one) => one.kind === "recovery-decision")).toHaveLength(1);
    expect(held.session.model.entries).toHaveLength(1);
    expect(effects()).toBe(1);
  });
});
