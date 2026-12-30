import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { sleep, until } from "effection";
import type { Operation } from "effection";

import { ReplClock } from "../src/repl/frame.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import {
  agentName,
  composerShown,
  draftOpen,
  numberFocused,
  openConfigure,
  pasteDraft,
  permissionOpen,
  pressClose,
  REPLY_ONLY_LOOP,
  SEND,
  TRAY_CONTROLS,
  typed,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-round-permission.test.ts";
const SIZES: readonly ReplTerminalSize[] = [
  { columns: 160, rows: 36 },
  { columns: 120, rows: 30 },
  { columns: 72, rows: 20 },
];
const COMMAND = "git push";
/** The request as the conversation draws it, behind its edge. */
const COMMAND_IN_CHAT = `│ ${COMMAND}`;
const LATER = "git tag v2";
const DRAFT = "The next Round";
const HANDED_OVER = "[Permission requested]";

/** A Round that asks for permission and asks a question, each once its own file exists. */
function bothAsk(root: string): string {
  const gate = (name: string) =>
    `\`\`\`sh exec\nwhile [ ! -f ${join(root, name)} ]; do sleep 0.02; done\n\`\`\``;
  return [
    "<All>",
    "<Spawn>",
    "",
    gate("permission"),
    "",
    '<Session><Prompt text="publish" /></Session>',
    "</Spawn>",
    "<Spawn>",
    "",
    gate("question"),
    "",
    '<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>Load the van?</Elicit>',
    "</Spawn>",
    "</All>",
    "",
    "All done.",
  ].join("\n");
}

/** A Round that asks for permission twice, the second time once `second` exists. */
function asksTwice(second: string): string {
  return [
    "<All>",
    '<Spawn><Session name="push"><Prompt text="publish" /></Session></Spawn>',
    "<Spawn>",
    "",
    `\`\`\`sh exec\nwhile [ ! -f ${second} ]; do sleep 0.02; done\n\`\`\``,
    "",
    '<Session name="tag"><Prompt text="label" /></Session>',
    "</Spawn>",
    "</All>",
  ].join("\n");
}

/** A Sidekick reply that starts `round`. */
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

function timeline(reading: ScreenReading): string {
  return reading.rows.at(-1) ?? "";
}

function answerShown(reading: ScreenReading): boolean {
  return timeline(reading).trimEnd().endsWith("Answer");
}

/** The row that says what the Round is doing, or nothing where its pane is not drawn. */
function runningRow(reading: ScreenReading): string | undefined {
  const start = /[●?] Round 1 {2}/;
  const row = reading.rows.find((one) => start.test(one));
  return row?.slice(row.search(start)).split("│")[0]?.trimEnd();
}

function* row(page: ReplPage, start: string, end: string): Operation<void> {
  yield* page.until(`the row "${start} … ${end}"`, (one) => {
    const shown = runningRow(one);
    return shown?.startsWith(start) === true && shown.endsWith(`  ${end}`);
  });
}

function questionOpen(reading: ScreenReading): boolean {
  return reading.shows("Submit to Round 1");
}

/** Whether focus is on the form's reading rather than on a choice: its row is filled. */
function decisionFocused(page: ReplPage): boolean {
  const reading = page.screen();
  if (reading.found("Your decision") !== 1) {
    return false;
  }
  const { column, row } = reading.locate("Your decision");
  return (
    page.repl.terminal.screen?.styleAt(column, row)?.background === REPL_PALETTE.highlightSurface
  );
}

/** From wherever focus is to Answer, and open what it offers. */
function* answerByKeyboard(page: ReplPage): Operation<void> {
  yield* page.type("\x073");
  yield* page.until("focus on the timeline", (one) => numberFocused(one, 1));
  yield* page.key("Tab");
  yield* page.until("focus on Answer", (one) => one.focuses("Answer"));
  yield* page.key("Enter");
}

function* pressAnswer(page: ReplPage): Operation<void> {
  yield* page.press("Answer", {
    within: {
      top: page.screen().size.rows - 1,
      left: 0,
      bottom: page.screen().size.rows,
      right: page.screen().size.columns,
    },
  });
}

/** The draft is on the screen again with its text, and typing goes on where it stopped. */
function* draftBack(page: ReplPage, text: string): Operation<void> {
  yield* page.until(
    "the draft with focus",
    (one) => draftOpen(one) && one.focuses("New round draft") && one.shows(text),
  );
}

/**
 * A decision Sidekick cannot make, for the consultation each request starts with. It
 * leaves its reason under the command, with a button that asks Sidekick again.
 */
const UNDECIDED = { reply: '{"optionId":"approve-all"}' };
const BOTH_BUTTONS = "Answer permission   Let Sidekick decide";

/** Read further up in the conversation until it shows this. */
function* readUp(page: ReplPage, text: string): Operation<void> {
  const { column } = page.screen().locate("↳ Started by Sidekick");
  while (!page.screen().shows(text)) {
    const before = page.screen().index;
    yield* page.wheel("up", { row: 6, column }, 1);
    yield* page.after(before);
  }
}

/** Put the keyboard on the request's first button, from the conversation. */
function* toAnswer(page: ReplPage): Operation<void> {
  yield* page.type("\x076");
  yield* page.key("ArrowDown");
  for (const step of ["Alt+ArrowDown", "Alt+ArrowUp"] as const) {
    for (let press = 0; press < 12 && !page.screen().focuses("Answer permission"); press += 1) {
      yield* page.key(step);
      yield* sleep(50);
    }
  }
  expect(page.screen().focuses("Answer permission")).toBe(true);
}

for (const size of SIZES) {
  const at = `${size.columns}x${size.rows}`;
  describe(`a Round that waits for permission at ${at}`, () => {
    beforeEach(journalBeforeEach(OWNER));
    const words = {
      permission: "Waiting for permission",
      question: size.columns === 120 ? "Waiting for you" : "Waiting for your answer",
    };

    for (const first of ["permission", "question"] as const) {
      it(`offers the ${first} first where it is the older of the two, over a draft`, function* () {
        const clock = yield* stoppedClock();
        const root = yield* useTemporary("xmd-round-permission-");
        const page = yield* useReplPage({ size });
        page.repl.fake.script({ requestsTool: COMMAND, reply: "Pushed." });
        yield* pasteDraft(page, bothAsk(root));
        yield* page.press("Submit", { onRow: "Discard" });
        yield* page.until(
          "the Round at work",
          // Both parallel steps wait on their files, so the status counts them.
          (one) => one.shows("● Round 1  2 steps") && one.shows("Stop") && !draftOpen(one),
        );
        yield* pasteDraft(page, DRAFT);
        const quiet = timeline(page.screen()).indexOf("1 ");

        clock.now = 1007;
        yield* until(writeFile(join(root, first), ""));
        const second = first === "permission" ? "question" : "permission";
        yield* row(page, `? Round 1  ${words[first]}`, "7s");
        yield* page.until("Answer", answerShown);
        const waiting = page.screen();
        expect(waiting.shows(HANDED_OVER)).toBe(false);
        expect(permissionOpen(waiting)).toBe(false);
        expect(timeline(waiting).indexOf("1 ?")).toBe(quiet);
        expect(timeline(waiting).trimEnd().length).toBe(size.columns - 2);
        const mark = page.repl.terminal.screen?.styleAt(quiet + 2, size.rows - 1);
        expect(mark?.foreground).toBe(REPL_PALETTE.waiting);

        // The other one arrives, and what waits longest is still what is named.
        clock.now = 1009;
        yield* until(writeFile(join(root, second), ""));
        yield* page.until(
          "the later one",
          (one) => second === "question" || size.columns === 72 || one.shows("asks: git push"),
        );
        clock.now = 1010;
        const waitingLabel = size.columns === 120 ? "Waiting for you" : words[first];
        yield* row(page, `? Round 1  ${waitingLabel}`, "10s");
        clock.now = 1000 + 24 * 60 + 2;
        yield* row(page, "? Round 1  Waiting for ", "24m 02s");
        clock.now = 1000 + 3600 + 5 * 60;
        yield* row(page, "? Round 1  Waiting for ", "1h 05m");

        // By pointer for one, by keyboard for the other. The draft comes back each time.
        if (first === "permission") {
          yield* pressAnswer(page);
          yield* page.until("the permission request", permissionOpen);
          expect(questionOpen(page.screen())).toBe(false);
          // Close gives the draft back too, and the request still leads.
          yield* pressClose(page);
          yield* draftBack(page, DRAFT);
          yield* page.until("Answer again", answerShown);
          expect(page.repl.fake.decisions).toEqual([]);
          yield* pressAnswer(page);
          yield* page.until("the permission request", permissionOpen);
          yield* page.press("Allow", { onRow: "Reject" });
          yield* page.until("the request gone", (one) => !permissionOpen(one));
        } else {
          yield* pressAnswer(page);
          yield* page.until("the question", questionOpen);
          // Answer stays in the timeline for the request waiting beside it.
          yield* page.until("Answer for the request", answerShown);
          expect(page.screen().shows(HANDED_OVER)).toBe(false);
          yield* page.key("Escape");
          yield* draftBack(page, DRAFT);
          yield* page.until("Answer again", answerShown);
          yield* pressAnswer(page);
          yield* page.until("the question", (one) => one.focuses("○ go"));
          yield* page.key("Enter");
          yield* page.until("the choice taken", (one) => one.shows("◉ go"));
          // Answer opens the request over the question, and Close gives the
          // question back with its choice.
          yield* pressAnswer(page);
          yield* page.until("the request over the question", permissionOpen);
          yield* pressClose(page);
          yield* page.until(
            "the question as it was",
            (one) => questionOpen(one) && one.shows("◉ go") && answerShown(one),
          );
          expect(page.repl.fake.decisions).toEqual([]);
          yield* page.press("Submit to Round 1");
        }
        yield* draftBack(page, DRAFT);
        yield* row(page, "? Round 1  Waiting for ", "1h 05m");
        yield* page.until("Answer for the other", answerShown);
        yield* page.type("!");
        yield* draftBack(page, `${DRAFT}!`);

        if (first === "permission") {
          yield* answerByKeyboard(page);
          yield* page.until("the question", (one) => one.focuses("○ go"));
          yield* page.key("Enter");
          yield* page.until("the choice taken", (one) => one.shows("◉ go"));
          yield* page.press("Submit to Round 1");
        } else {
          yield* pressAnswer(page);
          yield* page.until("the permission request", permissionOpen);
          yield* page.press("Allow", { onRow: "Reject" });
        }
        yield* draftBack(page, `${DRAFT}!`);
        yield* page.until(
          "the Round over",
          (one) => timeline(one).includes("1 ✓") && !answerShown(one),
        );
        expect(timeline(page.screen())).not.toContain("2 ");
      });
    }

    it("names the wait beside the Round in every view", function* () {
      const clock = yield* stoppedClock();
      const page = yield* useReplPage({ size, loop: REPLY_ONLY_LOOP });
      const { fake } = page.repl;
      const view = function* (name: "Rounds" | "Sidekick" | "Sessions"): Operation<void> {
        if (size.columns === 72) {
          yield* page.press(name, { within: { top: 0, left: 0, bottom: 1, right: 72 } });
        }
      };
      fake.script({
        reply: submits('<Session name="release"><Prompt text="publish" /></Session>'),
      });
      fake.script({ held: true, requestsTool: COMMAND, reply: "Pushed." });
      fake.script(UNDECIDED);
      yield* page.until("the composer", composerShown);
      yield* typed(page, "publish it");
      yield* page.press(SEND, TRAY_CONTROLS);
      yield* page.until("the running Round", (one) => one.shows("[R] Round 1 · ● running"));
      yield* fake.holdingTurns(1);
      // An unsent message holds the keyboard, so the request does not open by itself.
      yield* page.type("\x071");
      yield* typed(page, "still typing");
      const top = page.screen().rows.slice(0, 3);
      clock.now = 1012;
      fake.releaseTurn();

      const heading = "[R] Round 1 · ? waiting for permission";
      yield* page.until("its buttons", (one) => one.shows(BOTH_BUTTONS));
      // A 72x20 conversation following its newest row leaves the Round's heading above it.
      yield* readUp(page, heading);
      expect(page.screen().shows("Session (release) › Prompt")).toBe(true);
      yield* page.until("the heading", (one) =>
        one.rows.some((line) => line.includes(heading) && line.includes("  12s")),
      );
      const shown = page.screen();
      const line = shown.rows.findIndex((one) => one.includes(heading));
      const mark = page.repl.terminal.screen?.styleAt(shown.rows[line].indexOf("? wait"), line);
      expect(mark?.foreground).toBe(REPL_PALETTE.waiting);
      expect(answerShown(shown)).toBe(true);
      expect(shown.shows(HANDED_OVER)).toBe(false);
      expect(shown.shows("still typing")).toBe(true);
      expect(shown.rows.slice(0, 3)).toEqual(top);

      // Leaving the message does not open a request the conversation already offers.
      yield* view("Sessions");
      yield* page.until("the Transcript heading", (one) => one.shows("1 · ? Waiting"));
      if (size.columns === 72) {
        expect(page.screen().rows[2]).toContain("Transcript");
      }
      expect(answerShown(page.screen())).toBe(true);
      expect(page.screen().shows(HANDED_OVER)).toBe(false);
      yield* view("Rounds");
      yield* row(
        page,
        `? Round 1  ${size.columns === 120 ? "Waiting for you" : "Waiting for permission"}`,
        "12s",
      );
      yield* view("Sidekick");
      yield* answerByKeyboard(page);
      yield* page.until("the permission request", permissionOpen);
      expect(answerShown(page.screen())).toBe(false);

      // Close hides it, and the conversation's own button opens it again.
      yield* pressClose(page);
      yield* page.until("Answer again", (one) => answerShown(one) && !permissionOpen(one));
      yield* page.press("Answer permission");
      yield* page.until("the permission request", permissionOpen);
      expect(decisionFocused(page)).toBe(true);
      expect(fake.decisions).toEqual([]);
      yield* page.press("Allow", { onRow: "Reject" });
      yield* page.until("the Round over", (one) => timeline(one).includes("1 ✓"));
      yield* page.until("Answer gone", (one) => !answerShown(one));
    });

    it("reaches the older question by keyboard, and then the permission", function* () {
      const root = yield* useTemporary("xmd-round-permission-");
      const page = yield* useReplPage({ size, loop: REPLY_ONLY_LOOP });
      page.repl.fake.script({ reply: submits(bothAsk(root)) });
      page.repl.fake.script({ requestsTool: COMMAND, reply: "Pushed." });
      yield* page.until("the composer", composerShown);
      yield* typed(page, "publish it");
      yield* page.press(SEND, TRAY_CONTROLS);
      yield* page.until("the running Round", (one) => one.shows("[R] Round 1 · ● running"));
      yield* page.type("\x071");
      yield* typed(page, "still typing");
      yield* until(writeFile(join(root, "question"), ""));
      yield* page.until("the question's wait", (one) =>
        one.shows("[R] Round 1 · ? waiting for your answer"),
      );
      yield* until(writeFile(join(root, "permission"), ""));
      yield* page.until("the request", (one) => one.shows("Answer permission"));
      expect(page.screen().shows("[R] Round 1 · ? waiting for your answer")).toBe(true);

      yield* answerByKeyboard(page);
      yield* page.until("the question", (one) => one.focuses("○ go"));
      expect(permissionOpen(page.screen())).toBe(false);
      yield* page.key("Enter");
      yield* page.until("the choice taken", (one) => one.shows("◉ go"));
      yield* page.press("Submit to Round 1");
      yield* page.until("the question gone", (one) => !questionOpen(one) && answerShown(one));
      expect(permissionOpen(page.screen())).toBe(false);
      yield* answerByKeyboard(page);
      yield* page.until("the permission request", permissionOpen);
      yield* page.press("Allow", { onRow: "Reject" });
      yield* page.until("the Round over", (one) => timeline(one).includes("1 ✓"));
      expect(answerShown(page.screen())).toBe(false);
    });

    it("leaves a question that arrives alone under model settings where it was", function* () {
      const root = yield* useTemporary("xmd-round-permission-");
      const page = yield* useReplPage({ size });
      yield* pasteDraft(
        page,
        [
          `\`\`\`sh exec\nwhile [ ! -f ${join(root, "question")} ]; do sleep 0.02; done\n\`\`\``,
          "",
          '<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /></Form.Select1>Load the van?</Elicit>',
        ].join("\n"),
      );
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until("the Round at work", (one) => one.shows("Round 1") && !draftOpen(one));
      if (size.columns === 72) {
        yield* page.press("Sidekick", { within: { top: 0, left: 0, bottom: 1, right: 72 } });
      }
      yield* page.until("the composer", composerShown);
      yield* openConfigure(page);
      yield* until(writeFile(join(root, "question"), ""));
      yield* page.until("the waiting question", (one) => timeline(one).includes("1 ?"));
      expect(answerShown(page.screen())).toBe(false);

      // Only a waiting permission is offered over the settings: the question
      // has no timeline shortcut while settings own input.
      for (let press = 0; press < 12; press += 1) {
        const before = page.screen().index;
        yield* page.key("Tab");
        yield* page.until("focus moving", (one) => one.index > before);
        expect(page.screen().focuses("Answer")).toBe(false);
      }
      expect(questionOpen(page.screen())).toBe(false);
      expect(page.screen().shows("Refresh")).toBe(true);
    });

    it("offers Answer by pointer and Tab over model settings, and gives them back", function* () {
      const root = yield* useTemporary("xmd-round-permission-");
      const clock = yield* stoppedClock();
      const page = yield* useReplPage({ size });
      const { fake } = page.repl;
      fake.script({ requestsTool: COMMAND, reply: "Pushed." });
      yield* pasteDraft(page, bothAsk(root));
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until("the Round at work", (one) => one.shows("Round 1") && !draftOpen(one));
      if (size.columns === 72) {
        yield* page.press("Sidekick", { within: { top: 0, left: 0, bottom: 1, right: 72 } });
      }
      yield* page.until("the composer", composerShown);
      yield* openConfigure(page);
      const typedAgent = `${agentName(page.screen())}-next`;
      yield* page.type("-next");
      yield* page.until("the Agent field typed into", (one) => agentName(one) === typedAgent);
      const settingsKept = (one: ScreenReading) =>
        one.shows("Refresh") && !permissionOpen(one) && agentName(one) === typedAgent;

      // The request arrives under the settings, which keep the keyboard.
      yield* until(writeFile(join(root, "question"), ""));
      yield* page.until("the older question is waiting", (one) => timeline(one).includes("1 ?"));
      clock.now += 1;
      yield* until(writeFile(join(root, "permission"), ""));
      yield* page.until(
        "the permission's turn under settings",
        (one) => fake.prompts.includes("publish") && answerShown(one) && settingsKept(one),
      );
      expect(page.screen().shows(HANDED_OVER)).toBe(false);
      expect(page.screen().shows("Permission requested")).toBe(false);

      for (let press = 0; press < 12 && !page.screen().focuses("Answer"); press += 1) {
        const before = page.screen().index;
        yield* page.key("Tab");
        yield* page.until("focus moving", (one) => one.index > before);
      }
      expect(page.screen().focuses("Answer")).toBe(true);

      // By pointer: the request opens over the settings, and Close gives them back.
      yield* pressAnswer(page);
      yield* page.until("the permission request", permissionOpen);
      yield* pressClose(page);
      yield* page.until("the settings again", (one) => settingsKept(one) && answerShown(one));
      expect(fake.responses).toEqual([]);

      // By Tab from inside the settings: answering gives them back too.
      for (let press = 0; press < 12 && !page.screen().focuses("Answer"); press += 1) {
        const before = page.screen().index;
        yield* page.key("Tab");
        yield* page.until("focus moving", (one) => one.index > before);
      }
      expect(page.screen().focuses("Answer")).toBe(true);
      yield* page.key("Enter");
      yield* page.until("the permission request", permissionOpen);
      yield* page.press("Allow", { onRow: "Reject" });
      yield* page.until(
        "the settings after the answer",
        (one) => settingsKept(one) && !answerShown(one),
      );
      expect(fake.responses).toEqual([{ prompt: "publish", optionId: "allow" }]);
      // Typing goes on in the settings' own field.
      yield* page.type("!");
      yield* page.until(
        "the Agent field still focused",
        (one) => agentName(one) === `${typedAgent}!`,
      );
    });

    it("still opens the request by itself on a free screen", function* () {
      const page = yield* useReplPage({ size });
      page.repl.fake.script({ requestsTool: COMMAND, reply: "Pushed." });
      yield* pasteDraft(page, '<Session><Prompt text="publish" /></Session>');
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until("the permission request", permissionOpen);
      const open = page.screen();
      expect(timeline(open)).toContain("1 ?");
      expect(answerShown(open)).toBe(false);
      expect(open.focuses("Allow")).toBe(false);
      yield* page.key("Escape");
      yield* page.until("the request still waiting", answerShown);
      expect(page.repl.fake.responses).toEqual([]);
      yield* pressAnswer(page);
      yield* page.until("the same request", permissionOpen);
      yield* page.press("Reject", { onRow: "Allow" });
      yield* page.until("the refusal", (one) => timeline(one).includes("1 ✓"));
      expect(answerShown(page.screen())).toBe(false);
    });
  });

  describe(`the permission form at ${at}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    it("lays the request out in order, hides on Close and opens itself once", function* () {
      const root = yield* useTemporary("xmd-permission-form-");
      const second = join(root, "second");
      const page = yield* useReplPage({ size });
      const { fake } = page.repl;
      fake.script({
        requestsTool: { title: "Publish the branch?", command: `${COMMAND}\ngit status` },
        reply: "Pushed.",
      });
      fake.script({ requestsTool: LATER, reply: "Tagged." });
      yield* pasteDraft(page, asksTwice(second));
      yield* page.press("Submit", { onRow: "Discard" });
      const open = yield* page.until("the request", permissionOpen);

      // One blank row between the parts, everything from the same column.
      const top = open.rows.findIndex((one) => /Permission requested +Close/.test(one));
      const left = open.rows[top].indexOf("Permission requested");
      const right = open.rows[top].indexOf("Close");
      const body = open.rows.slice(top + 1).map((one) => one.slice(left, right + 5).trimEnd());
      expect(body[0]).toMatch(/^─+$/);
      expect(body.slice(1, 6)).toEqual([
        "",
        "Publish the branch?",
        "",
        `│ ${COMMAND}`,
        "│ git status",
      ]);
      expect(body[6]).toBe("");
      expect(body[7]).toMatch(/^publish · xmd:v1:/);
      expect(body.slice(8, 12)).toEqual(["", "Your decision", "", " Allow   Reject"]);
      if (size.columns === 72) {
        expect(top).toBe(2);
        expect(left).toBe(1);
      }
      const screen = page.repl.terminal.screen;
      expect(screen?.styleAt(left, top)?.foreground).toBe(REPL_PALETTE.output);
      expect(screen?.styleAt(right, top)?.background).toBe(REPL_PALETTE.buttonSurface);
      expect(screen?.styleAt(left, top + 5)?.foreground).toBe(REPL_PALETTE.muted);
      expect(decisionFocused(page)).toBe(true);
      expect(open.focuses("Allow")).toBe(false);

      yield* pressClose(page);
      const hidden = (one: ScreenReading) =>
        !permissionOpen(one) && answerShown(one) && one.focuses("Answer");
      yield* page.until("the request hidden", hidden);
      expect(timeline(page.screen())).toContain("1 ?");
      expect(fake.responses).toEqual([]);

      // Moving about on a free screen does not bring it back.
      yield* page.type("\x073");
      yield* page.until("focus on the timeline", (one) => numberFocused(one, 1));
      yield* sleep(300);
      expect(permissionOpen(page.screen())).toBe(false);

      yield* answerByKeyboard(page);
      yield* page.until("the request again", (one) => permissionOpen(one) && decisionFocused(page));
      yield* page.key("Tab");
      yield* page.until("focus on Close", (one) => one.focuses("Close"));
      yield* page.key("Enter");
      yield* page.until("the request hidden again", hidden);

      // Another request is new, so it opens itself while the first still waits.
      yield* until(writeFile(second, ""));
      yield* page.until("the later request", (one) => permissionOpen(one) && one.shows(LATER));
      yield* pressClose(page);
      yield* page.until("both hidden", hidden);
      yield* sleep(300);
      expect(permissionOpen(page.screen())).toBe(false);
      expect(fake.responses).toEqual([]);

      // The form stands in the same place whichever tab is open beside it.
      if (size.columns !== 72) {
        yield* page.press("Bindings");
        yield* page.until("the bindings", (one) => !one.shows("Send sidekick a message"));
      }
      yield* pressAnswer(page);
      const older = yield* page.until("the older request", (one) =>
        one.shows("Publish the branch?"),
      );
      expect(older.rows[top].slice(0, right + 5)).toBe(open.rows[top].slice(0, right + 5));
      expect(older.shows("Bindings")).toBe(size.columns !== 72);
      yield* page.press("Allow", { onRow: "Reject" });
      yield* page.until("the older request answered", (one) => !permissionOpen(one));
      yield* sleep(300);
      expect(permissionOpen(page.screen())).toBe(false);
      yield* pressAnswer(page);
      yield* page.until("the later request", (one) => permissionOpen(one) && one.shows(LATER));
      yield* page.press("Reject", { onRow: "Allow" });
      yield* page.until("the Round over", (one) => timeline(one).includes("1 ✓"));
      expect(fake.responses).toEqual([
        { prompt: "publish", optionId: "allow" },
        { prompt: "label", optionId: "reject" },
      ]);
    });

    it("keeps Close in view and shows each choice as focus reaches it", function* () {
      const page = yield* useReplPage({ size });
      const { fake } = page.repl;
      const names = Array.from(
        { length: 40 },
        (_, one) => `Choice ${String(one).padStart(2, "0")}`,
      );
      fake.script({
        requestsTool: Array.from({ length: 24 }, (_, one) => `git show ${one}`).join("\n"),
        permissionChoices: names.map((name) => ({ optionId: name, name, kind: "allow_once" })),
        reply: "Shown.",
      });
      yield* pasteDraft(page, '<Session><Prompt text="read" /></Session>');
      yield* page.press("Submit", { onRow: "Discard" });
      const open = yield* page.until(
        "the request",
        (one) => permissionOpen(one) && decisionFocused(page),
      );
      const headingAt = (one: ScreenReading) =>
        one.rows.findIndex((line) => /Permission requested +Close/.test(line));
      const top = headingAt(open);
      expect(open.shows(names[0])).toBe(true);
      for (const name of names) {
        yield* page.key("ArrowDown");
        const shown = yield* page.until(`focus on ${name}`, (one) => one.focuses(name));
        expect(headingAt(shown)).toBe(top);
      }
      expect(page.screen().shows("Your decision")).toBe(size.columns !== 72);

      // One blank row between the rows of choices, which holds no stop of its own.
      const last = page.screen().locate(names.at(-1) ?? "").row;
      const rows = page.screen().rows;
      expect(rows[last - 2]).toContain("Choice ");
      expect(rows[last - 1].slice(0, rows[top].indexOf("Close")).trim()).toBe("");
      for (const name of names.slice(0, -1).reverse()) {
        yield* page.key("ArrowUp");
        yield* page.until(`focus back on ${name}`, (one) => one.focuses(name));
      }
      for (const name of names.slice(1)) {
        yield* page.key("ArrowDown");
        yield* page.until(`focus again on ${name}`, (one) => one.focuses(name));
      }
      yield* pressClose(page);
      yield* page.until("the request hidden", (one) => !permissionOpen(one) && answerShown(one));
      expect(fake.responses).toEqual([]);
      yield* pressAnswer(page);
      yield* page.until(
        "the request from its start",
        (one) => permissionOpen(one) && decisionFocused(page),
      );
      yield* page.key("ArrowDown");
      yield* page.until("the first choice", (one) => one.focuses(names[0]));
      yield* page.key("Enter");
      yield* page.until("the Round over", (one) => timeline(one).includes("1 ✓"));
      expect(fake.responses).toEqual([{ prompt: "read", optionId: names[0] }]);
    });
  });

  describe(`a permission request in the conversation at ${at}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    /** Send a message whose Round asks `tool`, over an unsent one so the form stays closed. */
    const asks = function* (
      page: ReplPage,
      tool: { readonly title?: string; readonly command?: string },
    ): Operation<void> {
      const { fake } = page.repl;
      fake.script({
        reply: submits('<Session name="release"><Prompt text="publish" /></Session>'),
      });
      fake.script({ held: true, requestsTool: tool, reply: "Pushed." });
      fake.script(UNDECIDED);
      yield* page.until("the composer", composerShown);
      yield* typed(page, "publish it");
      yield* page.press(SEND, TRAY_CONTROLS);
      yield* page.until("the running Round", (one) => one.shows("[R] Round 1 · ● running"));
      yield* fake.holdingTurns(1);
      yield* page.type("\x071");
      yield* typed(page, "still typing");
      fake.releaseTurn();
      yield* page.until("the undecided request", (one) => one.shows("Sidekick could not decide"));
    };
    const compact = size.columns === 72;
    const profile = size;
    /** The conversation's rows from `start` on, from the column its text begins at. */
    const below = (page: ReplPage, start: string): string[] => {
      const reading = page.screen();
      const text = reading.locate(start);
      const column =
        reading.rows[text.row].indexOf("│ ", text.column - 2) === text.column - 2
          ? text.column - 2
          : text.column;
      return reading.rows.slice(text.row).map((one) => one.slice(column).trimEnd());
    };

    it("keeps the status rows together, then the command, its buttons and Sidekick", function* () {
      yield* stoppedClock();
      const page = yield* useReplPage({ size, loop: REPLY_ONLY_LOOP });
      const { fake } = page.repl;
      yield* asks(page, { command: COMMAND });
      const heading = "Round 1 · ? waiting for permission";
      yield* page.until("the whole request", (one) => one.shows(COMMAND_IN_CHAT));
      const newest = below(page, COMMAND_IN_CHAT);
      const reason = newest.findIndex((one) => one.startsWith(" Answer permission"));
      expect(newest[0]).toBe(COMMAND_IN_CHAT);
      expect(newest[1]).toMatch(/^Sidekick could not decide/);
      expect(newest.slice(1, reason).filter((one) => one === "")).toHaveLength(compact ? 0 : 1);
      expect(newest[reason - 1] === "").toBe(!compact);
      expect(newest.slice(reason, reason + 4).map((one) => one.split("  ")[0])).toEqual([
        " Answer permission",
        "",
        "↳ Started by Sidekick",
        expect.stringMatching(/^\S Sidekick · waiting for Round 1$/),
      ]);
      const text = page.screen().locate(COMMAND_IN_CHAT);
      const screen = page.repl.terminal.screen;
      const buttons = text.row + reason;
      expect(screen?.styleAt(text.column, text.row)?.foreground).toBe(REPL_PALETTE.muted);
      expect(screen?.styleAt(text.column + 2, text.row)?.foreground).toBe(REPL_PALETTE.output);
      expect(screen?.styleAt(text.column - 1, buttons)?.background).not.toBe(
        REPL_PALETTE.buttonSurface,
      );
      expect(screen?.styleAt(text.column, buttons)?.background).toBe(REPL_PALETTE.buttonSurface);

      // A 72x20 conversation following its newest row leaves the Round's heading above it.
      yield* readUp(page, heading);
      const command = page.screen().locate(COMMAND_IN_CHAT);
      const above = page
        .screen()
        .rows.slice(0, command.row)
        .map((one) => one.slice(command.column).trimEnd());
      expect(above.at(-4)).toMatch(/^Round 1 · \? waiting for permission +(?:<1|\d+)s$/);
      expect(above.at(-3)).toMatch(/ · release · .* · \d+s$|^\S+ · .* · (?:<1|\d+)s$/);
      expect(above.at(-2)).toMatch(/^Session \(release\) › Prompt · /);
      expect(above.at(-1)).toBe("");
      if (compact) {
        yield* page.wheel("down", command, command.row);
        yield* page.until("the command where it was", (one) =>
          one.rows[text.row].includes(COMMAND_IN_CHAT),
        );
      }

      // Its first cell is part of the button, and nothing typed is lost by using it.
      yield* page.click({ column: text.column, row: buttons });
      yield* page.until("the permission request", permissionOpen);
      expect(fake.responses).toEqual([]);
      yield* pressClose(page);
      yield* page.until(
        "the request in the conversation",
        (one) =>
          !permissionOpen(one) && one.shows("Answer permission") && one.shows("still typing"),
      );

      // Delegated by keyboard, focus stays with the request's other button.
      fake.script({ held: true, reply: '{"optionId":"allow"}' });
      yield* toAnswer(page);
      yield* page.key("ArrowRight");
      yield* page.until("the other button", (one) => one.focuses("Let Sidekick decide"));
      yield* page.key("Enter");
      yield* page.until("the button kept", (one) => one.focuses("Answer permission"));
      expect(page.screen().shows("Sidekick is deciding…")).toBe(true);
      yield* fake.holdingTurns(1);
      fake.releaseTurn();
      yield* page.until("the Round over", (one) => timeline(one).includes("1 ✓"));
      expect(fake.responses).toEqual([{ prompt: "publish", optionId: "allow" }]);
      expect(page.screen().shows("still typing")).toBe(true);
    });

    it("draws the grey edge on every row a command takes", function* () {
      const page = yield* useReplPage({ size, loop: REPLY_ONLY_LOOP });
      const paths = Array.from({ length: compact ? 7 : 12 }, (_, one) => `packages/part-${one}`);
      const command = `git add ${paths.join(" ")}\ngit push`;
      yield* asks(page, { command });
      yield* page.until("the end of the command", (one) => one.shows("│ git push"));
      yield* readUp(page, BOTH_BUTTONS);
      const shown = page.screen();
      const last = shown.locate("│ git push");
      let first = last.row;
      while (shown.rows[first - 1]?.slice(last.column).startsWith("│ ")) {
        first -= 1;
      }
      const rows = shown.rows
        .slice(first, last.row + 1)
        .map((one) => one.slice(last.column + 2).trimEnd());
      expect(rows.length).toBeGreaterThan(3);
      expect(`${rows.slice(0, -1).join(" ")}\n${rows.at(-1)}`).toBe(command);
      for (let at = first; at <= last.row; at += 1) {
        const screen = page.repl.terminal.screen;
        expect(screen?.styleAt(last.column, at)?.foreground).toBe(REPL_PALETTE.muted);
        expect(screen?.styleAt(last.column + 2, at)?.foreground).toBe(REPL_PALETTE.output);
      }
      expect(shown.rows[last.row + 1]).toContain("Sidekick could not decide");

      // The keyboard reaches both buttons from the conversation, and Enter opens the form.
      yield* toAnswer(page);
      yield* page.key("ArrowRight");
      yield* page.until("the other button", (one) => one.focuses("Let Sidekick decide"));
      yield* page.key("ArrowLeft");
      yield* page.until("the first button", (one) => one.focuses("Answer permission"));
      yield* page.key("Enter");
      yield* page.until("the permission request", permissionOpen);
      yield* page.press("Allow", { onRow: "Reject" });
      yield* page.until("the Round over", (one) => timeline(one).includes("1 ✓"));
    });

    it("shows the request's headline where it has no command", function* () {
      const page = yield* useReplPage({ size, loop: REPLY_ONLY_LOOP });
      yield* asks(page, { title: "Publish the branch?" });
      expect(page.screen().shows("│ Publish the branch?")).toBe(true);
      yield* page.press("Answer permission");
      yield* page.until("the permission request", permissionOpen);
      yield* page.press("Reject", { onRow: "Allow" });
      yield* page.until("the Round over", (one) => timeline(one).includes("1 ✓"));
      expect(page.repl.fake.responses).toEqual([{ prompt: "publish", optionId: "reject" }]);
    });

    const ANSWER = "Answer permission";
    const DELEGATE = "Let Sidekick decide";

    it("offers a request's buttons only while its whole command is in view", function* () {
      // Two requests with their reasons need more rows than a 72x20 pane with a queue has.
      const size = { columns: profile.columns, rows: profile.rows + (compact ? 4 : 0) };
      const page = yield* useReplPage({ size, loop: REPLY_ONLY_LOOP });
      const { fake } = page.repl;
      const second = join(yield* useTemporary("xmd-permission-window-"), "second");
      const paths = Array.from({ length: 8 }, (_, one) => `packages/part-${one}`);
      const wrapped = `git add ${paths.join(" ")}`;
      fake.script({ reply: submits(asksTwice(second)) });
      fake.script({ held: true, requestsTool: { command: wrapped }, reply: "Pushed." });
      fake.script(UNDECIDED);
      yield* page.until("the composer", composerShown);
      yield* typed(page, "publish it");
      yield* page.press(SEND, TRAY_CONTROLS);
      yield* page.until("the running Round", (one) => one.shows("[R] Round 1 · ● running"));
      yield* fake.holdingTurns(1);
      yield* page.type("\x071");
      yield* typed(page, "still typing");
      fake.releaseTurn();
      yield* page.until("the first request", (one) => one.shows(BOTH_BUTTONS));
      const asked = page.screen();
      const why = asked.locate("Sidekick could not decide").row;
      yield* page.key("Enter");
      yield* page.until("the queued message", (one) => one.shows("[U] still typing"));
      yield* typed(page, "a draft");

      // The later command is as long as it takes to push the first one just out of the pane.
      const top = 4;
      // From a command's last row to its buttons, with Sidekick's reason between them.
      const gap = asked.locate(BOTH_BUTTONS).row - why + 1;
      const reasons = gap - (compact ? 1 : 2);
      const height = page.screen().locate("Queue").row - 1 - top;
      // Below the later command: its buttons, the blank ending the requests, Started by
      // Sidekick and the waiting row. A 72x20 pane leaves no row for the command, so its one
      // row pushes the first request that much further out, and so do the rows that follow.
      const room = height - 4 - 2 * gap;
      const steps = Array.from({ length: Math.max(1, room) }, (_, one) => `step ${one}`);
      const further = steps.length - room;
      fake.script({ requestsTool: steps.join("\n"), reply: "Tagged." });
      fake.script(UNDECIDED);
      yield* until(writeFile(second, ""));
      const offers = (one: ScreenReading): number[] =>
        one.rows.flatMap((text, at) => (text.includes(`${ANSWER}   ${DELEGATE}`) ? [at] : []));
      const step = (one: ScreenReading, at: number) =>
        one.rows.findIndex((text) => text.trimEnd().endsWith(`│ step ${at}`));
      const resting = (one: ScreenReading) =>
        step(one, 0) === top + gap + 1 - further &&
        one.shows(BOTH_BUTTONS) &&
        one.shows("Sidekick · waiting for Round 1");
      yield* page.until("both requests", resting);
      const column = page.screen().locate("│ step 0").column;
      const later = step(page.screen(), steps.length - 1) + gap;
      /** The conversation's rows drawn as focused. One can be blank, so it is not found by label. */
      const reading = () =>
        Array.from({ length: height }, (_, at) => top + at).filter(
          (at) =>
            page.repl.terminal.screen?.styleAt(column, at)?.background ===
            REPL_PALETTE.highlightSurface,
        );

      // The first request's buttons leave their row blank, and nothing else moves.
      const rest = page.screen();
      expect(offers(rest)).toEqual([later]);
      for (let at = top + reasons; at <= top + gap - further; at += 1) {
        expect(rest.rows[at].slice(column, column + 45).trim()).toBe("");
      }

      // The pointer finds nothing there, and the keyboard goes past it.
      const blank = top + gap - 1;
      yield* page.click({ column: column + 1, row: blank });
      yield* page.click({ column: column + ANSWER.length + 5, row: blank });
      yield* page.type("\x076");
      yield* page.key("ArrowDown");
      yield* page.key("Alt+ArrowDown");
      yield* page.until("the later request's button", (one) =>
        (one.focusedAt(later) ?? "").startsWith(ANSWER),
      );
      expect(permissionOpen(page.screen())).toBe(false);
      expect(fake.responses).toEqual([]);

      // One row at a time: a command that is partly in view offers nothing.
      yield* page.key("Alt+ArrowUp");
      yield* page.until("the conversation", (one) => !one.focuses(ANSWER));
      let shown = 0;
      while (!page.screen().shows("│ git add ")) {
        const from = step(page.screen(), 0);
        yield* page.key("ArrowUp");
        yield* page.until("one row further up", (one) => step(one, 0) === from + 1);
        shown += 1;
        const whole = page.screen().shows("│ git add ");
        const first = top + shown - 1 + gap - further;
        expect(offers(page.screen()).includes(first)).toBe(whole);
        expect(
          page
            .screen()
            .rows[first + 1].slice(column, column + 45)
            .trim(),
        ).toBe("");
      }
      expect(shown).toBeGreaterThan(2);

      // A focused button that is hidden gives focus to the conversation, and Enter does nothing.
      yield* page.key("Alt+ArrowDown");
      yield* page.key("ArrowRight");
      yield* page.until("the first request's button", (one) => one.focuses(DELEGATE));
      yield* page.wheel("down", { column, row: top + 1 });
      yield* page.until("the first command cut", (one) => !one.shows("│ git add "));
      yield* page.until("focus in the conversation", () => reading().length === 1);
      expect(page.screen().focuses(ANSWER)).toBe(false);
      expect(page.screen().focuses(DELEGATE)).toBe(false);
      yield* page.key("Enter");
      yield* sleep(100);
      expect(permissionOpen(page.screen())).toBe(false);
      expect(fake.responses).toEqual([]);

      // The wheel keeps a focused button in view. One that a smaller window leaves out below
      // its command gives focus to the command.
      yield* page.resize({ columns: size.columns, rows: size.rows + 1 });
      yield* page.key("End");
      yield* page.type("\x076");
      yield* page.key("ArrowDown");
      yield* page.key("Alt+ArrowDown");
      yield* page.key("ArrowRight");
      yield* page.until("the later request's button", (one) => one.focuses(DELEGATE));
      const last = top + height;
      while (offers(page.screen()).at(-1) !== last) {
        const from = step(page.screen(), 0);
        yield* page.wheel("up", { column, row: top + 1 });
        yield* page.until("further up", (one) => step(one, 0) > from);
      }
      yield* page.wheel("up", { column, row: top + 1 });
      yield* sleep(100);
      expect(page.screen().focusedAt(last)).toContain(DELEGATE);
      yield* page.resize(size);
      yield* page.until("focus on the command", (one) => reading()[0] === step(one, 0));
      yield* page.key("Enter");
      while (!offers(page.screen()).some((at) => at > step(page.screen(), 0))) {
        const from = step(page.screen(), 0);
        yield* page.key("ArrowDown");
        yield* page.until("one row further down", (one) => step(one, 0) < from);
      }
      expect(reading()).toEqual([step(page.screen(), 0)]);
      yield* page.key("ArrowRight");
      yield* page.until("its button again", (one) => one.focuses(ANSWER));
      expect(fake.responses).toEqual([]);

      // The timeline's Answer opens each request whatever is in view, the older one first.
      yield* page.key("End");
      yield* pressAnswer(page);
      yield* page.until("the older request", (one) => permissionOpen(one) && one.shows("part-0"));
      yield* page.press("Allow", { onRow: "Reject" });
      yield* page.until("it answered", (one) => !permissionOpen(one) && answerShown(one));
      expect(page.screen().shows("[U] still typing")).toBe(true);
      expect(page.screen().shows("a draft")).toBe(true);
      yield* pressAnswer(page);
      yield* page.until("the later request", permissionOpen);
      yield* page.press("Reject", { onRow: "Allow   Reject" });
      yield* page.until("both answered", () => fake.responses.length === 2);
      expect(fake.responses).toEqual([
        { prompt: "publish", optionId: "allow" },
        { prompt: "label", optionId: "reject" },
      ]);
    });
  });
}
