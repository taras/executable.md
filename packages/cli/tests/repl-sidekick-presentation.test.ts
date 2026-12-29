import { SIDEKICK_TABS } from "./support/screen-journeys.ts";
import { makeRegistry } from "./support/fake-acp.ts";
/** Read Sidekick work from the pane and controls the terminal actually shows. */

import {
  MOUNTED_AGENT,
  OTHER_MOUNTED_AGENT,
  mountedExecution,
  awaited,
  appendGate,
  operationGate,
  useMountedHost,
} from "./support/mounted-repl.ts";
import { FsApi, ensureDir, readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import { join } from "node:path";
import { chmod, realpath } from "node:fs/promises";
import { API } from "@executablemd/runtime";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { ensure, withResolvers, scoped, sleep, spawn, until } from "effection";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { decodeLocation, encodeLocation } from "../src/repl/route.ts";
import { requestAttachment } from "../src/sidekick-acp/client.ts";
import { usePosixSidekickTransport } from "../src/sidekick-acp/posix.ts";
import {
  initialState,
  NO_AGENT,
  presentationFor,
  reduceRepl,
  viewFor,
} from "../src/repl/application.ts";
import type { ReplLive, ReplState } from "../src/repl/application.ts";
import { fields, readDescription } from "../src/repl/description.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type { ReplModel } from "../src/repl/model.ts";
import { committedContext, useMeasuringRenderer } from "./fixtures/repl/presentation.ts";
import { ReplHost } from "../src/repl/host.ts";
import {
  ENTRIES_FILE,
  PAIRED_DIRECTORY,
  SIDEKICK_FILE,
  SidekickHistoryError,
  readSidekickRecords,
} from "../src/repl/sidekick/history.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import type { CellStyle } from "./support/terminal-screen.ts";
import { renderReceipt } from "../src/repl/sidekick/controls.ts";
import { projectSidekick } from "../src/repl/sidekick/model.ts";
import { projectRepl } from "../src/repl/model.ts";
import { sidekickChatRows, sidekickTurnRows } from "../src/repl/program.ts";
import type { MountedHost } from "./support/mounted-repl.ts";
import type { SidekickRecord } from "../src/repl/sidekick/history.ts";
import { parseEntryRecords } from "../src/repl/sidekick/history.ts";
import { AGENT_PROMPT, parsePromptRecord } from "@executablemd/agent/host";
import { awaitedFact } from "./support/mounted-repl.ts";
import { settledReading } from "./support/mounted-history.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import type { Operation } from "effection";
import { expect } from "@executablemd/test-support/expect";

import { readsHistoryPosition, useReplPage } from "./support/repl-page.ts";
import {
  answeringSidekick,
  answerField,
  applyConfigure,
  chooseInlineRound,
  chooseOffered,
  chooseOption,
  chosen,
  closeConfigure,
  closeDrawer,
  COMPOSER_VALUE,
  composerAt,
  composerFocused,
  composerHolds,
  composerShown,
  configureLabel,
  inlineFailure,
  DRAFT_VALUE,
  draftHolds,
  draftOpen,
  draftShows,
  draftText,
  drawerOpen,
  ENQUEUE,
  entrySettles,
  fieldShows,
  FORM_SUBMIT,
  formOpen,
  intoComposer,
  intoDraft,
  intoSecondField,
  LOOP,
  newestNumber,
  numberFocused,
  openBindingDrawer,
  openConfigure,
  paneLines,
  pasteDraft,
  PLACEHOLDER,
  pressClose,
  pressLive,
  replaceAgent,
  retainBinding,
  scrollDrawerTo,
  selectPane,
  SEND,
  sendMessage,
  SIDEKICK,
  sidekickIdle,
  sidekickShows,
  sidekickStopShown,
  STOP,
  stopSidekick,
  submitForm,
  tab,
  TRAY_CONTROLS,
  trayFound,
  typed,
} from "./support/screen-journeys.ts";
import { openTab } from "./support/focused-control.ts";

const OWNER = "packages/cli/tests/repl-sidekick-presentation.test.ts";

const WIDE = { columns: 160, rows: 36 };
const NARROW = { columns: 72, rows: 20 };
const MEDIUM = { columns: 120, rows: 30 };

function* completedKey(page: ReplPage, key: Parameters<ReplPage["key"]>[0]): Operation<void> {
  const before = page.screen().index;
  yield* page.key(key);
  yield* page.until(`the completed ${key} frame`, (one) => one.index > before);
}

/**
 * Walk the keyboard from the composer to the Draft, and prove it arrived.
 *
 * The Draft's own value is the oracle, not a phrase somewhere on the screen:
 * `Type here` is optional guidance that required recovery and placement
 * advice can crowd out, so a traversal that waited for it would be waiting on
 * the layout rather than on focus. One probe character is typed at each stop
 * and erased again; the stop where it lands in the Draft's own rows, and not
 * the composer's, is the one these keystrokes are reaching.
 *
 * The probe is polled rather than awaited, because a stop that is not a text
 * field swallows the key and draws nothing — which is an answer about focus,
 * not a reason to fail.
 */
function* draftFromComposer(page: ReplPage): Operation<void> {
  yield* intoDraft(page);
  yield* intoComposer(page);
  // A token no part of this screen draws: a single letter would collide with
  // ordinary labels like QUEUE and make every stop look like the Draft.
  const probe = "zq7";
  function* settles(holds: (one: ScreenReading) => boolean): Operation<boolean> {
    for (let poll = 0; poll < 25; poll += 1) {
      if (holds(page.screen())) {
        return true;
      }
      yield* sleep(20);
    }
    return holds(page.screen());
  }
  const route: string[] = [];
  for (let stop = 0; stop < 24; stop += 1) {
    yield* page.type(probe);
    const landed = yield* settles((one) => draftHolds(one, probe));
    const anywhere = landed || (yield* settles((one) => one.shows(probe)));
    if (anywhere) {
      for (let erase = 0; erase < probe.length; erase += 1) {
        yield* page.key("Backspace");
      }
      yield* settles((one) => !one.shows(probe));
    }
    if (landed) {
      return;
    }
    route.push(anywhere ? "field" : "control");
    const before = page.screen().index;
    yield* page.key("Tab");
    yield* page.until("the next keyboard traversal", (one) => one.index > before);
  }
  throw new Error(
    `the keyboard never reached the Draft from the composer. stops=${JSON.stringify(route)} ` +
      `${page.describe()}`,
  );
}

function* focusMessage(page: ReplPage): Operation<void> {
  for (let step = 0; step < 12 && !composerFocused(page.screen()); step++) {
    yield* page.key("Tab");
    yield* sleep(30);
  }
  yield* page.until("the Message keyboard region", (one) => composerFocused(one));
}

describe("987 — mounted original recovery", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const size of [WIDE, { columns: 120, rows: 30 }, NARROW]) {
    it(`reads actual saved multiline entry feedback by keyboard at ${size.columns} columns`, function* () {
      const page = yield* useReplPage({ size: WIDE });
      const lines = [
        "OUTPUT-BEGIN: verified",
        ...Array.from(
          { length: 8 },
          (_, at) => `ROW${String(at + 1).padStart(2, "0")}: item verified`,
        ),
        "OUTPUT-END: retained",
      ];
      page.repl.fake.script({
        reply: `<Let as="code" select="code">\n\`\`\`xmd\n<Output>${lines.join("\n")}</Output>\n\`\`\`\n</Let><REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit /><REPL.Entry.Output entry={1} offset={0} />`,
      });
      page.repl.fake.script({ reply: "", failure: "Internal error" });
      yield* sendMessage(page, "Inspect output.");
      yield* inlineFailure(page);
      yield* page.until("the failed feedback recovery action", (one) =>
        one.shows("Feedback receipt unknown"),
      );
      const before = yield* settledReading(page.repl);
      const feedback = before.chat.find((one) => one.kind === "feedback");
      if (feedback?.kind !== "feedback") {
        throw new Error("The actual entry feedback is missing.");
      }
      for (const line of lines) {
        expect(feedback.text.split(line)).toHaveLength(2);
      }
      if (size !== WIDE) {
        yield* page.resize(size);
      }
      yield* page.until("the saved receipt status", (one) =>
        one.shows("Feedback receipt unknown."),
      );
      yield* focusMessage(page);
      const passive = yield* settledReading(page.repl);
      expect(passive.chat).toEqual(before.chat);
      expect(passive.model.entries).toEqual(before.model.entries);
      expect(page.repl.fake.prompts).toHaveLength(2);
      const instruction = "Summarize the verified inventory.";
      yield* completedKey(page, "End");
      yield* page.type(instruction);
      yield* page.until("the distinct instruction is visible", (one) => one.shows("inventory."));
      page.repl.fake.script({ reply: "<Output>Inventory recovery continued once.</Output>" });
      yield* page.key("Enter");
      yield* awaited("one new recovery prompt", () => page.repl.fake.prompts.length === 3);
      yield* page.until("the recovery exchange settling", sidekickIdle);
      const after = yield* settledReading(page.repl);
      expect(page.repl.fake.prompts).toHaveLength(3);
      expect(page.repl.fake.prompts[2]).toContain(instruction);
      expect(page.repl.fake.prompts[2]).not.toContain("OUTPUT-BEGIN:");
      expect(page.repl.fake.turns[2]?.handle.sessionKey).toBe(
        page.repl.fake.turns[0]?.handle.sessionKey,
      );
      expect(after.model.entries).toEqual(before.model.entries);
    });
  }
  it("keeps recovery closed through healthy idle and running work, and removes the action on an exact completed match", function* () {
    const page = yield* useReplPage({ size: WIDE });
    expect(page.screen().shows("Feedback receipt unknown")).toBe(false);
    page.repl.fake.script({ reply: "<REPL.Bindings />", held: true });
    page.repl.fake.script({ reply: "<Output>Healthy completed match.</Output>", held: true });
    yield* sendMessage(page, "An ordinary healthy request.");
    yield* page.repl.fake.holdingTurns(1);
    expect(page.screen().shows("Feedback receipt unknown")).toBe(false);
    page.repl.fake.releaseTurn();
    yield* page.repl.fake.startedTurns(2);
    yield* page.repl.fake.holdingTurns(1);
    yield* page.until("the ordinary feedback turn running", (one) => sidekickStopShown(one));
    page.repl.fake.releaseTurn();
    yield* page.until(
      "the healthy feedback completing",
      (one) => sidekickIdle(one) && one.shows("Healthy completed match."),
    );
    expect(page.screen().shows("Feedback receipt unknown")).toBe(false);
  });
  it("keeps the ordinary composer editable during resize", function* () {
    const page = yield* useReplPage({ size: WIDE });
    page.repl.fake.script({ reply: "<REPL.Bindings />" });
    page.repl.fake.script({ reply: "", failure: "Internal error" });
    yield* sendMessage(page, "Inspect the established result.");
    yield* inlineFailure(page);
    yield* page.until("unknown feedback", (one) => one.shows("Feedback receipt unknown"));
    yield* intoComposer(page);
    yield* typed(page, "A distinct instruction.");
    yield* page.resize(NARROW);
    yield* page.until(
      "message and status together",
      (one) =>
        composerHolds(one, "A distinct instruction.") && one.shows("Feedback receipt unknown"),
    );
    yield* completedKey(page, "Home");
    yield* typed(page, "New: ");
    yield* page.until("the edited message", (one) =>
      composerHolds(one, "New: A distinct instruction."),
    );
    expect(page.repl.fake.prompts).toHaveLength(2);
  });
  it("keeps an independent entry question waiting through recovery inspection and resize", function* () {
    const page = yield* useReplPage({ size: WIDE });
    page.repl.fake.script({ reply: "<REPL.Bindings />" });
    page.repl.fake.script({ reply: "", failure: "Internal error" });
    yield* sendMessage(page, "Inspect established work.");
    yield* inlineFailure(page);
    yield* page.until("unknown feedback", (one) => one.shows("Feedback receipt unknown"));
    yield* draftFromComposer(page);
    yield* pasteDraft(
      page,
      '<Elicit as="answer"><Form.Input name="answer" label="answer" required />Independent entry question.</Elicit>',
    );
    yield* page.key("Tab");
    yield* page.key("Tab");
    yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
    yield* page.key("Enter");
    yield* page.until("the independent question", (one) => one.shows("Answer"));
    yield* page.press("Answer");
    yield* page.until("the entry's form", (one) => formOpen(one));
    yield* page.press("answer  Required");
    yield* typed(page, "An unfinished answer.");
    yield* page.key("Escape");
    yield* page.until("closed entry form", (one) => !formOpen(one));
    yield* selectPane(page, "sidekick");
    yield* page.until("unknown feedback", (one) => one.shows("Feedback receipt unknown"));
    yield* page.resize(NARROW);
    yield* page.resize(WIDE);
    yield* page.press("Answer");
    yield* page.until(
      "the original waiting question",
      (one) => one.shows("Independent entry question.") && formOpen(one),
    );
    expect(page.repl.fake.prompts).toHaveLength(2);
    expect(page.screen().shows("Independent entry question.")).toBe(true);
  });
  it("preserves a newer Message while the recovery prompt runs", function* () {
    const page = yield* useReplPage({ size: WIDE });
    page.repl.fake.script({ reply: "<REPL.Bindings />" });
    page.repl.fake.script({ reply: "", failure: "Internal error" });
    yield* sendMessage(page, "Inspect established work.");
    yield* inlineFailure(page);
    yield* page.until("unresolved feedback", (one) => one.shows("Feedback receipt unknown"));
    yield* draftFromComposer(page);
    yield* typed(page, "A held Draft.");
    yield* intoComposer(page);
    page.repl.fake.script({ reply: "<Output>Recovery completed once.</Output>", held: true });
    yield* sendMessage(page, "The authorized instruction.");
    yield* page.repl.fake.holdingTurns(1);
    yield* intoComposer(page);
    yield* typed(page, "A newer unused instruction.");
    page.repl.fake.releaseTurn();
    yield* page.until("continued", (one) => one.shows("Recovery completed once."));
    expect(draftHolds(page.screen(), "A held Draft.")).toBe(true);
    expect(composerHolds(page.screen(), "A newer unused instruction.")).toBe(true);
    expect(page.screen().shows("Feedback receipt unknown")).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(3);
    expect(page.repl.fake.prompts[2]).toContain("The authorized instruction.");
    expect(page.repl.fake.prompts[2]).not.toContain("A newer unused instruction.");
  });
});

describe("Sidekick presentation: visible work owns its controls", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("draws the person marker on the conversation surface and aligns wrapped text", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const message =
      "Review the invoice totals and write down any unexpected values before you send the final summary to the customer.";
    page.repl.fake.script({ reply: "<Output>Review noted.</Output>" });
    yield* intoComposer(page);
    yield* composerPaste(page, message);
    yield* sendComposed(page);
    yield* page.until("the settled review reply", (one) => sidekickShows(one, "Review noted."));
    const terminal = page.repl.terminal.screen;
    if (terminal === undefined) {
      throw new Error("the mounted terminal has no screen");
    }
    for (const size of [WIDE, { columns: 120, rows: 30 }, NARROW]) {
      yield* page.resize(size);
      const screen = page.screen();
      const start = screen.locate("[U] Review the invoice");
      const end = screen.locate("customer.");
      expect(end.row).toBeGreaterThan(start.row);
      const surface = size === NARROW ? 0x0b0d0f : 0x0a0c0e;
      for (let offset = 0; offset < 3; offset += 1) {
        expect(terminal.styleAt(start.column + offset, start.row).background).toBe(surface);
      }
      for (let row = start.row; row <= end.row; row += 1) {
        expect(screen.rows[row]?.[start.column]).toBe(row === start.row ? "[" : " ");
        expect(screen.rows[row]?.[start.column + 4]).toMatch(/\S/);
        expect(terminal.styleAt(start.column + 4, row).foreground).toBe(0xe6ecf1);
      }
    }
    yield* page.press("[U] Review the invoice");
    yield* page.until("the person message inspector", (one) => one.shows("You · Message"));
  });

  it("keeps the composer separate from the Draft", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* intoDraft(page);
    yield* intoComposer(page);
    yield* typed(page, "a Sidekick question");
    const reading = page.screen();
    expect(composerHolds(reading, "a Sidekick question")).toBe(true);
    expect(draftShows(reading, "a Sidekick question")).toBe(false);
    expect(reading.found("Submit", { onRow: "Discard" })).toBe(1);
  });

  it("routes Entries when Message is unfocused and restores Sidekick when widened", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* tab(page);
    expect(composerFocused(page.screen())).toBe(false);
    const narrow = yield* page.resize(NARROW);
    expect(narrow.rows[2]).not.toContain(SIDEKICK);
    expect(composerShown(narrow)).toBe(false);
    expect(trayFound(narrow, SEND)).toBe(0);
    expect(draftOpen(narrow)).toBe(false);
    yield* intoDraft(page);
    const editing = page.screen();
    expect(editing.found("Submit", { onRow: "Discard" })).toBe(1);
    expect(trayFound(editing, SEND)).toBe(0);
    const wide = yield* page.resize(WIDE);
    expect(wide.shows(SIDEKICK)).toBe(true);
    expect(composerShown(wide)).toBe(true);
    expect(trayFound(wide, SEND)).toBe(1);
    expect(wide.found("Submit", { onRow: "Discard" })).toBe(1);
  });

  it("shows Stop while a Sidekick turn is held and restores Send after Stop", function* () {
    const page = yield* useReplPage({ size: WIDE });
    page.repl.fake.script({
      held: true,
      reply: "<Output>never reached</Output>\n",
    });
    yield* sendMessage(page, "hold this turn");
    yield* page.until("the Sidekick Stop", (one) => trayFound(one, STOP) === 1);
    yield* stopSidekick(page);
    yield* page.until("the Sidekick returning to Send", sidekickIdle);
    expect(page.screen().shows("never reached")).toBe(false);
    expect(page.screen().shows("the Sidekick was stopped")).toBe(false);
  });
});

function chatHas(reading: ScreenReading, text: string): boolean {
  return sidekickShows(reading, text);
}

function chatLines(reading: ScreenReading, anchor: string): string[] {
  const pane = paneLines(reading);
  const anchors = pane.filter((row) => row.includes(anchor));
  if (anchors.length !== 1) {
    throw new Error(
      `expected one Sidekick row containing ${JSON.stringify(anchor)}, saw ${anchors.length}`,
    );
  }
  const column = anchors[0].indexOf(anchor);
  const end = composerShown(reading) ? composerAt(reading).row - 2 : reading.rows.length - 1;

  const start = reading.locate(SIDEKICK, SIDEKICK_TABS).row;
  return pane.slice(start + 1, end).map((row) => {
    const text = row.slice(column).trim();
    return text.startsWith("Sidekick total") || /^\d+ turns? unavailable$/.test(text) ? "" : text;
  });
}

function* exchange(page: ReplPage, text: string, answer: string): Operation<void> {
  page.repl.fake.script({ reply: `<Output>${answer}</Output>\n` });
  yield* sendMessage(page, text);
  yield* page.until("the reply", (one) => chatHas(one, answer.split("\n")[0]));
  yield* page.until("the Sidekick at rest", sidekickIdle);
}

describe("Tier CF — complete messages and following the newest reply", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("CF1: a message with its own lines keeps every one of them when the next arrives", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const wide = "a-very-long-line-that-cannot-fit-this-pane-and-must-be-cut-across-rows";
    const first = ["one-A", "one-B", "", "one-C", wide].join("\n");
    yield* exchange(page, "first", first);
    const before = chatLines(page.screen(), "[S] one-A");
    const at = (rows: readonly string[], text: string): number =>
      rows.findIndex((row) => row.endsWith(text));
    for (const part of ["one-A", "one-B", "one-C"]) {
      expect(before.some((row) => row.endsWith(part))).toBe(true);
    }
    expect(before.join("")).toContain(wide);
    expect(at(before, "one-A")).toBeLessThan(at(before, "one-B"));
    expect(before[at(before, "one-B") + 1]).toBe("");
    yield* exchange(page, "second", "two-A\ntwo-B");
    const after = chatLines(page.screen(), "[S] one-A");
    for (const part of ["one-A", "one-B", "one-C", "two-A", "two-B"]) {
      expect(after.some((row) => row.endsWith(part))).toBe(true);
    }
    expect(after.join("")).toContain(wide);
    expect(at(after, "one-C")).toBeLessThan(at(after, "two-A"));
    expect(at(after, "two-A")).toBeLessThan(at(after, "two-B"));
    expect(composerShown(page.screen())).toBe(true);
    yield* intoDraft(page);
    expect(page.screen().found("Submit", { onRow: "Discard" })).toBe(1);
    yield* awaitedFact("two saved replies", function* () {
      return (
        (yield* settledReading(page.repl)).chat.filter((one) => one.kind === "response").length ===
        2
      );
    });
    const replies = (yield* settledReading(page.repl)).chat.filter(
      (one) => one.kind === "response",
    );
    expect(JSON.stringify(replies[0])).toContain("one-C");
  });

  it("CF2: a chat whose window filled shows its newest reply, at every size", function* () {
    const page = yield* useReplPage({ size: WIDE });
    for (let number = 1; number <= 12; number += 1) {
      yield* exchange(page, `ask-${number}`, `ANSWER-${number}`);
    }
    const read = yield* settledReading(page.repl);
    expect(read.chat.filter((one) => one.kind === "response")).toHaveLength(12);
    const fed = page.repl.terminal.fed;
    yield* page.until("the latest reply following without input", (one) =>
      chatHas(one, "[S] ANSWER-12"),
    );
    expect(page.repl.terminal.fed).toBe(fed);
    expect(page.screen().rows.some((row) => row.trimEnd().endsWith("[S] ANSWER-1"))).toBe(false);
    expect(JSON.stringify(read.chat)).toContain("ANSWER-1");
    for (const size of [{ columns: 120, rows: 30 }, NARROW, WIDE]) {
      const reading = yield* page.resize(size);
      expect(chatHas(reading, "[S] ANSWER-12")).toBe(true);
    }
    for (
      let press = 0;
      press < 60 && !page.screen().rows.some((row) => row.trimEnd().endsWith("[S] ANSWER-1"));
      press += 1
    ) {
      const before = page.screen().index;
      yield* chatWheel(page, "up");
      yield* page.until("the earlier messages", (one) => one.index > before);
      if (
        page.screen().rows.some((row) => row.trimEnd().endsWith("[S] ANSWER-1")) &&
        !chatHas(page.screen(), "[S] ANSWER-12")
      ) {
        break;
      }
    }
    expect(page.screen().rows.some((row) => row.trimEnd().endsWith("[S] ANSWER-1"))).toBe(true);
  });
});

function* finishDraft(page: ReplPage): Operation<string | undefined> {
  page.repl.terminal.end();
  yield* awaited("the command returning", () => page.repl.outcome() !== undefined);
  const outcome = page.repl.outcome();
  if (outcome === undefined || !outcome.ok) {
    throw new Error("the command returned no successful location");
  }
  const decoded = decodeLocation(outcome.value.location);
  if (!decoded.ok) {
    throw decoded.error;
  }
  return decoded.value.draft;
}

function* filesHeld(root: string, prefix = ""): Operation<string[]> {
  const found: string[] = [];
  for (const entry of yield* FsApi.operations.readdirDirents(root)) {
    const name = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      found.push(...(yield* filesHeld(join(root, entry.name), name)));
    } else {
      found.push(name);
    }
  }
  return found.sort();
}

function* publishedPairs(root: string): Operation<string[]> {
  try {
    return (yield* readdir(join(root, PAIRED_DIRECTORY))).sort();
  } catch {
    return [];
  }
}

function personMessages(records: readonly SidekickRecord[]): string[] {
  return records.filter((record) => record.kind === "message").map((record) => record.text);
}

const TWO_STEP_ENTRY = [
  "```js eval",
  'const first = "the held step";',
  "```",
  "",
  "<Output>{first}</Output>",
  "",
  "```js eval",
  'const second = "step-two";',
  "```",
  "",
  "<Output>{second}</Output>",
  "",
].join("\n");
const FILLING_REPLY = [
  '<Let as="code" select="code">',
  "````xmd",
  "Replaced by the reply.",
  "````",
  "</Let>",
  "<REPL.EntryInput>{code}</REPL.EntryInput>",
  "<Output>Filled it.</Output>",
  "",
].join("\n");

function* compose(page: ReplPage, text: string): Operation<void> {
  yield* intoComposer(page);
  yield* typed(page, text);
}

function sendComposed(page: ReplPage): Operation<void> {
  return page.press(SEND, TRAY_CONTROLS);
}

/** The foreground of each cell of a title, from its first cell. */
function controlInks(
  ink: (column: number, row: number) => CellStyle,
  at: { readonly column: number; readonly row: number },
  title: string,
): (number | undefined)[] {
  return Array.from(title, (_, offset) => ink(at.column + offset, at.row).foreground);
}

/** The same ink on every cell of a title. */
function inks(title: string, colour: number): number[] {
  return Array.from(title, () => colour);
}

/** The revised Flow 1 spec's exact composer colours. */
const SPEC = Object.freeze({
  pane: 0x0a0c0e,
  loopOn: 0x7ed3e8,
  loopOff: 0x7b858d,
  buttonFill: 0x26343e,
  sendMuted: 0x495259,
  sendLight: 0xe6ecf0,
  stopCoral: 0xc3756e,
});

describe("Flow 1 composer presentation", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("F1: the bordered input shows focus on its edge, a muted placeholder and the caret", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const ink = (column: number, row: number) => {
      const screen = page.repl.terminal.screen;
      if (screen === undefined) {
        throw new Error("the mounted terminal has no screen");
      }
      return screen.styleAt(column, row);
    };
    const empty = yield* page.until(
      "the focused empty composer",
      (one) => composerFocused(one) && one.found(PLACEHOLDER, COMPOSER_VALUE) === 1,
    );
    const corner = composerAt(empty);
    expect(ink(corner.column, corner.row).foreground).toBe(REPL_PALETTE.focus);
    const hint = empty.locate(PLACEHOLDER, COMPOSER_VALUE);
    expect(ink(hint.column, hint.row).foreground).toBe(REPL_PALETTE.muted);
    expect(ink(hint.column - 1, hint.row).background).toBe(REPL_PALETTE.focus);
    const send = empty.locate(SEND, TRAY_CONTROLS);
    const loop = empty.locate(LOOP, TRAY_CONTROLS);
    expect(loop.row).toBe(send.row);
    // The controls touch the box from above.
    expect(send.row).toBe((empty.composer?.top ?? 0) - 2);
    // Only ∞, active cyan, directly after the settings, and a six-cell filled
    // Send whose fill ends on the box's right edge column. The toggle is its
    // marker cell, its glyph and one cell, so one blank cell separates the glyph
    // from the settings' fill.
    const fill = { from: send.column - 1, to: send.column + SEND.length };
    expect(fill.to).toBe(empty.composer?.right);
    expect(empty.loop).toBe("pressed");
    expect(ink(loop.column, loop.row).foreground).toBe(SPEC.loopOn);
    // Disabled and muted while the draft is empty.
    expect(controlInks(ink, send, SEND)).toEqual(inks(SEND, SPEC.sendMuted));
    const configure = empty.locate("scribe");
    const configFill = {
      from: configure.column - 1,
      to: configure.column + "scribe".length,
    };
    expect(loop.column - configFill.to).toBe(2);
    // Only the two buttons fill their own cells.
    for (let column = corner.column - 1; column < WIDE.columns; column += 1) {
      expect([column, ink(column, send.row).background]).toEqual([
        column,
        (column >= fill.from && column <= fill.to) ||
        (column >= configFill.from && column <= configFill.to)
          ? SPEC.buttonFill
          : SPEC.pane,
      ]);
    }

    yield* page.type("Hello World!");
    const typed = yield* page.until("the typed draft", (one) => composerHolds(one, "Hello World!"));
    expect(typed.found(PLACEHOLDER, COMPOSER_VALUE)).toBe(0);
    // With something to send, Send takes the active action ink on the same fill.
    const ready = typed.locate(SEND, TRAY_CONTROLS);
    expect(controlInks(ink, ready, SEND)).toEqual(inks(SEND, SPEC.sendLight));
    expect(ready.column).toBe(send.column);
    expect(ink(ready.column - 1, ready.row).background).toBe(SPEC.buttonFill);
    expect(ink(ready.column - 2, ready.row).background).toBe(SPEC.pane);

    // Keyboard focus on Send, the nearest control above the box: the focus colour
    // replaces the fill, with the title and the row unmoved and the cell before
    // the title still blank.
    yield* page.key("Alt+ArrowUp");
    const focused = yield* page.until("keyboard focus on Send", (one) => one.focuses(SEND));
    expect(focused.locate(SEND, TRAY_CONTROLS)).toEqual(ready);
    expect(focused.locate(LOOP, TRAY_CONTROLS)).toEqual(loop);
    expect(focused.rows[ready.row]?.charAt(ready.column - 1)).toBe(" ");
    for (let column = fill.from; column <= fill.to; column += 1) {
      expect([column, ink(column, ready.row).background]).toEqual([column, REPL_PALETTE.focus]);
    }
    expect(ink(fill.from - 1, ready.row).background).toBe(SPEC.pane);

    // Keyboard focus on the toggle, one step left of Send: the focus colour
    // fills its three cells, with the glyph unmoved. Space and Enter each toggle it in place.
    yield* page.key("Alt+ArrowUp");
    const onToggle = yield* page.until("keyboard focus on the loop toggle", (one) =>
      one.focuses(LOOP),
    );
    expect(onToggle.locate(LOOP, TRAY_CONTROLS)).toEqual(loop);
    expect(onToggle.locate(SEND, TRAY_CONTROLS)).toEqual(ready);
    expect(onToggle.loop).toBe("pressed");
    for (const column of [loop.column - 1, loop.column, loop.column + 1]) {
      expect([column, ink(column, loop.row).background]).toEqual([column, REPL_PALETTE.focus]);
    }
    yield* page.type(" ");
    const released = yield* page.until(
      "Space releasing the toggle",
      (one) => one.loop === "released",
    );
    expect(released.focuses(LOOP)).toBe(true);
    expect(ink(loop.column, loop.row).foreground).toBe(REPL_PALETTE.inactiveAction);
    expect(released.locate(LOOP, TRAY_CONTROLS)).toEqual(loop);
    yield* page.key("Enter");
    yield* page.until("Enter pressing the toggle again", (one) => one.loop === "pressed");
    expect(ink(loop.column, loop.row).foreground).toBe(REPL_PALETTE.filledInk);
    expect(page.screen().focuses(LOOP)).toBe(true);
    // Neither key sent the draft.
    expect(composerHolds(page.screen(), "Hello World!")).toBe(true);
    yield* page.key("Alt+ArrowDown");
    yield* page.key("Alt+ArrowDown");
    yield* page.until("keyboard focus back in the composer", (one) => composerFocused(one));
    const text = typed.locate("Hello World!", COMPOSER_VALUE);
    expect(ink(text.column + "Hello World!".length, text.row).background).toBe(REPL_PALETTE.focus);
    expect(composerRows(typed, "Hello World!")).toEqual(["Hello World!", "", ""]);
    expect(typed.composer).toEqual(empty.composer);

    yield* page.key("Tab");
    const blurred = yield* page.until(
      "the blurred draft",
      (one) => !composerFocused(one) && composerHolds(one, "Hello World!"),
    );
    const edge = composerAt(blurred);
    expect(ink(edge.column, edge.row).foreground).toBe(REPL_PALETTE.muted);
    expect(page.repl.fake.prompts).toHaveLength(0);
  });
});

describe("Flow 1 composer beside waiting messages", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("F1: waiting messages keep the shaded tray while the controls row stays unshaded", function* () {
    const page = yield* useReplPage({ size: WIDE });
    page.repl.fake.script({ reply: "<Output>Held answer.</Output>", held: true });
    yield* sendMessage(page, "first message");
    yield* page.repl.fake.holdingTurns(1);
    yield* typed(page, "waiting message");
    yield* page.press(ENQUEUE, TRAY_CONTROLS);
    const queued = yield* page.until("the waiting message", (one) =>
      one.rows.some((row) => row.includes("waiting message") && /\sX\s*$/.test(row)),
    );
    const screen = page.repl.terminal.screen;
    if (screen === undefined) {
      throw new Error("the mounted terminal has no screen");
    }
    const item = queued.locate("[U] waiting message");
    expect(queued.locate(ENQUEUE, TRAY_CONTROLS).row).toBe(item.row + 2);
    expect(queued.composer?.top).toBe(item.row + 4);

    const corner = composerAt(queued);
    const enqueue = queued.locate(ENQUEUE, TRAY_CONTROLS);
    // The tray's gutter column and the waiting row keep the shaded tray.
    for (const column of [corner.column - 1, item.column, WIDE.columns - 1]) {
      expect([column, screen.styleAt(column, item.row).background]).toEqual([
        column,
        REPL_PALETTE.composerSurface,
      ]);
    }
    for (const column of [corner.column - 1, WIDE.columns - 1]) {
      expect([column, screen.styleAt(column, enqueue.row).background]).toEqual([
        column,
        REPL_PALETTE.conversationSurface,
      ]);
    }
    // The pictured busy state: a red Stop and a dim Enqueue, each a filled button
    // with one unfilled cell between them.
    const ink = (column: number, row: number) => screen.styleAt(column, row);
    const busyRow = (reading: ScreenReading) => {
      const stop = reading.locate(STOP, TRAY_CONTROLS);
      const enqueue = reading.locate(ENQUEUE, TRAY_CONTROLS);
      const loop = reading.locate(LOOP, TRAY_CONTROLS);
      expect([loop.row, stop.row]).toEqual([enqueue.row, enqueue.row]);
      // Enqueue, then Stop: filled buttons with one unfilled cell between them.
      const stopFill = { from: stop.column - 1, to: stop.column + STOP.length };
      const enqueueFill = { from: enqueue.column - 1, to: enqueue.column + ENQUEUE.length };
      expect(stopFill.from - enqueueFill.to).toBe(2);
      expect(stopFill.to).toBe(reading.composer?.right);
      expect(reading.loop).toBe("pressed");
      expect(ink(loop.column, enqueue.row).foreground).toBe(SPEC.loopOn);
      expect(controlInks(ink, stop, STOP)).toEqual(inks(STOP, SPEC.stopCoral));
      expect(controlInks(ink, enqueue, ENQUEUE)).toEqual(inks(ENQUEUE, SPEC.sendMuted));
      for (let column = enqueueFill.from - 1; column <= stopFill.to; column += 1) {
        const filled =
          (column >= stopFill.from && column <= stopFill.to) ||
          (column >= enqueueFill.from && column <= enqueueFill.to);
        expect([column, ink(column, enqueue.row).background]).toEqual([
          column,
          filled ? SPEC.buttonFill : SPEC.pane,
        ]);
      }
    };
    busyRow(queued);
    // The busiest staged row still fits one row at the medium size.
    const medium = yield* page.resize({ columns: 120, rows: 30 });
    busyRow(medium);
    // The keyboard walks up from the message as the controls are drawn: Stop
    // Sidekick, Enqueue, ∞, the settings, then the waiting message's X.
    yield* focusMessage(page);
    for (const control of [STOP, ENQUEUE, LOOP, "scribe", "X"]) {
      yield* page.key("Alt+ArrowUp");
      yield* page.until(`keyboard focus on ${control}`, (one) => one.focuses(control));
    }
    expect(page.screen().loop).toBe("pressed");
    page.repl.fake.releaseTurn();
  });
});

describe("Sidekick acquisition, durable handoff and acknowledgements", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("M1: a fresh command shows its Sidekick, asks the agent nothing, and focuses Message", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const first = page.screen();
    for (const label of ["Bindings", "Sidekick", "No messages yet."]) {
      expect(first.shows(label)).toBe(true);
    }
    expect(composerShown(first)).toBe(true);
    expect(trayFound(first, SEND)).toBe(1);
    expect([
      page.repl.fake.created,
      page.repl.fake.ensured,
      page.repl.fake.prompts,
      page.repl.fake.started,
    ]).toEqual([[], [], [], false]);
    yield* typed(page, "startup composer");
    expect(composerHolds(page.screen(), "startup composer")).toBe(true);
    yield* draftText(page, "startup draft");
    expect(draftHolds(page.screen(), "startup draft")).toBe(true);
    expect(composerHolds(page.screen(), "startup composer")).toBe(true);
    expect([page.repl.fake.ensured, page.repl.fake.prompts]).toEqual([[], []]);
    expect(yield* finishDraft(page)).toBe("startup draft");
  });

  it("M1: a legacy execution is reopened unchanged, and publishes no pair", function* () {
    const host = yield* useMountedHost();
    yield* ensureDir(host.root);
    const path = join(host.root, "legacy-one.jsonl");
    yield* writeTextFile(path, "");
    const before = yield* readTextFile(path);
    const files = yield* filesHeld(host.root);
    const page = yield* useReplPage({ host, location: "xmd://repl/legacy-one/entries" });
    yield* page.until("the empty Sidekick", (one) => one.shows("No messages yet."));
    expect(yield* readTextFile(path)).toBe(before);
    yield* intoComposer(page);
    expect(yield* filesHeld(host.root)).toEqual(files);
    expect(host.fake.ensured).toEqual([]);
    expect(host.fake.prompts).toEqual([]);
  });

  it("M2: a legacy Send waits for the entry record in flight, then publishes one pair", function* () {
    const gate = appendGate();
    const host = yield* useMountedHost({ gate });
    const execution = "legacy-hot";
    const legacy = join(host.root, `${execution}.jsonl`);
    yield* ensureDir(host.root);
    yield* writeTextFile(legacy, "");
    host.fake.script({ reply: "<Output>Noted.</Output>\n" });
    const pair = {
      entries: join(host.root, PAIRED_DIRECTORY, execution, ENTRIES_FILE),
      sidekick: join(host.root, PAIRED_DIRECTORY, execution, SIDEKICK_FILE),
    };
    // A native append can expose its body before its final newline reaches disk.
    yield* ReplHost.around(
      {
        *appendRecord([path, record], next) {
          if (path === pair.sidekick && record.startsWith('{"kind":"response"')) {
            yield* next(path, record.slice(0, -1));
            yield* next(path, "\n");
          } else {
            yield* next(path, record);
          }
        },
      },
      { at: "max" },
    );
    const finishing = gate.holdNext((path, record) => path === pair.sidekick && record === "\n");
    try {
      const page = yield* useReplPage({ host, location: `xmd://repl/${execution}/entries` });
      const running = gate.holdNext((path) => path === legacy && gate.reaching(legacy) >= 1);
      try {
        yield* pasteDraft(page, TWO_STEP_ENTRY);
        yield* page.key("Tab");
        yield* page.key("Tab");
        yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
        yield* page.key("Enter");
        yield* running.started();
        yield* page.until("the admitted source leaving the draft", (one) => !draftOpen(one));
        yield* compose(page, "explain");
        yield* sendComposed(page);
        yield* sleep(100);
        expect(host.fake.ensured).toEqual([]);
        expect(host.fake.prompts).toEqual([]);
        expect(running.released).toBe(false);
        expect(yield* publishedPairs(host.root)).toEqual([]);
        yield* compose(page, "!");
        expect(composerHolds(page.screen(), "!")).toBe(true);
        yield* draftText(page, "next");
        running.release();
        yield* page.until("the reply arriving", (one) => one.shows("Noted."));
        yield* finishing.started();
        expect(sidekickIdle(page.screen())).toBe(false);
        let refusal: unknown;
        try {
          yield* readSidekickRecords(pair.sidekick);
        } catch (caught) {
          refusal = caught;
        }
        expect(refusal).toBeInstanceOf(SidekickHistoryError);
        expect(refusal).toMatchObject({
          message:
            "this execution's chat history ends in a record that was never finished writing.",
        });
        finishing.release();
        yield* page.until("the Sidekick finishing its saved reply", sidekickIdle);
        yield* entrySettles(page, 1, "ok");
        expect(yield* publishedPairs(host.root)).toEqual([execution]);
        const retained = yield* readTextFile(legacy);
        const records = retained.split("\n").filter((line) => line.length > 0);
        expect(records.length).toBeGreaterThan(1);
        expect((yield* readTextFile(pair.entries)).startsWith(retained)).toBe(true);
        expect((yield* host.repository.open(execution)).chat.form).toBe("paired");
        expect((yield* readSidekickRecords(pair.sidekick))[0]).toMatchObject({
          kind: "owner",
          execution,
          origin: { bytes: new TextEncoder().encode(retained).length, records: records.length },
        });
        expect(host.fake.prompts).toHaveLength(1);
        expect(host.fake.ensured).toHaveLength(1);
        expect(host.fake.prompts[0]).toContain("explain");
        expect(host.fake.prompts[0]).not.toContain("explain!");
        expect(personMessages(yield* readSidekickRecords(pair.sidekick))).toEqual(["explain"]);
        expect(page.screen().shows("[U] explain")).toBe(true);
        const reachedLegacy = gate.reaching(legacy);
        yield* awaited("the next record reaching the pair", () => gate.reaching(pair.entries) > 0);
        expect(gate.reaching(legacy)).toBe(reachedLegacy);
        expect(yield* readTextFile(legacy)).toBe(retained);
        expect(yield* finishDraft(page)).toBe("next");
      } finally {
        running.release();
      }
    } finally {
      finishing.release();
    }
  });

  it("M4: acceptance clears Message while delayed saved acknowledgement preserves newer edits", function* () {
    const gate = appendGate();
    const page = yield* useReplPage({ gate });
    page.repl.fake.script({ reply: FILLING_REPLY });
    page.repl.fake.script({ reply: "<Output>Understood.</Output>\n" });
    yield* draftText(page, "mine");
    const saving = gate.holdNext(
      (path, record) => path.endsWith(SIDEKICK_FILE) && record.includes('"kind":"message"'),
    );
    try {
      yield* compose(page, "ask");
      yield* sendComposed(page);
      yield* saving.started();
      yield* compose(page, "!");
      yield* draftText(page, "X");
      saving.release();
      yield* page.until("the reply arriving", (one) => one.shows("Understood."));
      expect(personMessages((yield* settledReading(page.repl)).chat)).toEqual(["ask"]);
      expect(page.repl.fake.prompts[0]).toContain("ask");
      expect(page.repl.fake.prompts[0]).not.toContain("ask!");
      expect(composerHolds(page.screen(), "!")).toBe(true);
      expect(draftHolds(page.screen(), "mineX")).toBe(true);
      expect(page.repl.fake.prompts[1] ?? "").toContain("taken the shared draft over");
      expect(yield* finishDraft(page)).toBe("mineX");
    } finally {
      saving.release();
    }
  });

  it("M4: control — with nothing typed after it, the same message clears the box", function* () {
    const gate = appendGate();
    const page = yield* useReplPage({ gate });
    page.repl.fake.script({ reply: FILLING_REPLY });
    page.repl.fake.script({ reply: "<Output>Understood.</Output>\n" });
    yield* draftText(page, "mine");
    const saving = gate.holdNext(
      (path, record) => path.endsWith(SIDEKICK_FILE) && record.includes('"kind":"message"'),
    );
    try {
      yield* compose(page, "ask");
      yield* sendComposed(page);
      yield* saving.started();
      saving.release();
      yield* page.until("the reply arriving", (one) => one.shows("Understood."));
      expect(composerHolds(page.screen(), "ask")).toBe(false);
      expect(page.repl.fake.prompts[1] ?? "").toContain("Entry input updated.");
      expect(page.repl.fake.prompts[1] ?? "").not.toContain("taken the shared draft over");
      expect(page.screen().found("Replaced by the reply.", DRAFT_VALUE)).toBe(1);
    } finally {
      saving.release();
    }
  });

  it("M5: while generation is held, Enqueue remains beside Stop without starting unrequested work", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ held: true, reply: "<Output>Done.</Output>\n" });
    yield* intoDraft(page);
    yield* compose(page, "ask");
    yield* page.type("\r\r");
    yield* page.repl.fake.holdingTurns(1);
    expect(page.repl.fake.prompts).toHaveLength(1);
    expect(personMessages((yield* settledReading(page.repl)).chat)).toEqual(["ask"]);
    yield* page.until("the Sidekick working", (one) => one.shows("Sidekick · working"));
    expect(trayFound(page.screen(), STOP)).toBe(1);
    expect(trayFound(page.screen(), ENQUEUE)).toBe(1);
    expect(page.screen().found("Submit", { onRow: "Discard" })).toBe(1);
    yield* compose(page, "then this");
    page.repl.fake.releaseTurn();
    yield* page.until("the reply arriving", (one) => one.shows("Done."));
    yield* page.until("the pane at rest", sidekickIdle);
    expect(composerHolds(page.screen(), "then this")).toBe(true);
    expect(page.repl.fake.prompts).toHaveLength(1);
  });

  it("M5: the first reply appears while its follow-up is held, with nothing pressed", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "<Output>First answer.</Output>\n<REPL.Bindings />\n" });
    page.repl.fake.script({ held: true, reply: "<Output>Second answer.</Output>\n" });
    yield* sendMessage(page, "ask");
    yield* page.repl.fake.holdingTurns(1);
    const fed = page.repl.terminal.fed;
    yield* page.until("the first answer without input", (one) => one.shows("[S] First answer."));
    expect(page.repl.terminal.fed).toBe(fed);
    expect(trayFound(page.screen(), STOP)).toBe(1);
    expect(page.screen().shows("Second answer.")).toBe(false);
    expect(page.repl.fake.prompts).toHaveLength(2);
    page.repl.fake.releaseTurn();
    yield* page.until("the follow-up", (one) => one.shows("[S] Second answer."));
    yield* page.until("the pane at rest", sidekickIdle);
    expect(page.repl.fake.prompts).toHaveLength(2);
  });

  it("M5: control — an ordinary entry's own progress reaches the screen with no further key", function* () {
    const page = yield* useReplPage();
    yield* pasteDraft(page, TWO_STEP_ENTRY);
    yield* page.key("Tab");
    yield* page.key("Tab");
    yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
    yield* page.key("Enter");
    const fed = page.repl.terminal.fed;
    yield* page.until("the entry output without input", (one) => one.shows("step-two"));
    expect(page.repl.terminal.fed).toBe(fed);
    expect([page.repl.fake.ensured, page.repl.fake.prompts]).toEqual([[], []]);
  });
});

const PROFILES = [WIDE, { columns: 120, rows: 30 }, NARROW];
const TOO_SMALL = { columns: 60, rows: 15 };

function entryTrail(reading: ScreenReading): string {
  return reading.rows[2] ?? "";
}

describe("Sidekick texts and reading across every profile", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("M7: all three profiles keep both texts, the footer and one body", function* () {
    const page = yield* useReplPage();
    yield* draftText(page, "note");
    yield* compose(page, "ask");
    for (const size of PROFILES) {
      const drawn =
        page.screen().size.columns === size.columns && page.screen().size.rows === size.rows
          ? page.screen()
          : yield* page.resize(size);
      expect(drawn.rows).toHaveLength(size.rows);
      expect(drawn.shows("XMD REPL")).toBe(true);
      expect(composerHolds(drawn, "ask")).toBe(true);
      expect(composerShown(drawn)).toBe(true);
      expect(trayFound(drawn, SEND)).toBe(1);
      if (size.columns > NARROW.columns) {
        expect(draftHolds(drawn, "note")).toBe(true);
      } else {
        expect(draftOpen(drawn)).toBe(false);
        yield* page.press("Rounds", { onRow: "Sessions" });
        yield* page.until("the Round draft", draftOpen);
        expect(draftShows(page.screen(), "note")).toBe(true);
        yield* page.resize(WIDE);
        expect(composerHolds(page.screen(), "ask")).toBe(true);
        expect(draftHolds(page.screen(), "note")).toBe(true);
      }
    }
    expect(yield* finishDraft(page)).toBe("note");
  });

  it("M7: selecting Bindings removes the Sidekick's body and its input targets", function* () {
    const page = yield* useReplPage();
    yield* draftText(page, "my entry");
    yield* compose(page, "my question");
    yield* selectPane(page, "bindings");
    expect(composerShown(page.screen())).toBe(false);
    expect(trayFound(page.screen(), SEND)).toBe(0);
    expect(page.screen().found("Submit", { onRow: "Discard" })).toBe(1);
    expect(page.screen().found("my entry", DRAFT_VALUE)).toBe(1);
    yield* intoComposer(page);
    expect(composerHolds(page.screen(), "my question")).toBe(true);
    expect(yield* finishDraft(page)).toBe("my entry");
  });

  it("M7: narrowing with focus outside Message follows the selected route", function* () {
    const page = yield* useReplPage();
    expect(composerShown(page.screen())).toBe(true);
    yield* tab(page);
    const narrow = yield* page.resize(NARROW);
    expect(openTab(narrow.rows, "Rounds")).toBe(true);
    yield* page.resize(WIDE);
    yield* compose(page, "kept");
    yield* tab(page);
    expect(composerFocused(page.screen())).toBe(false);
    const kept = yield* page.resize(NARROW);
    expect(openTab(kept.rows, "Sidekick")).toBe(true);
    expect(composerShown(kept)).toBe(true);
    expect(composerHolds(kept, "kept")).toBe(true);
    const expanded = yield* page.resize(WIDE);
    expect(composerShown(expanded)).toBe(true);
    expect(composerHolds(expanded, "kept")).toBe(true);
  });

  it("M7: an older entry stays frozen while the Sidekick works, and Bindings still reads it", function* () {
    const page = yield* useReplPage();
    yield* pasteDraft(page, TWO_STEP_ENTRY);
    yield* page.key("Tab");
    yield* page.key("Tab");
    yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
    yield* page.key("Enter");
    yield* entrySettles(page, 1, "ok");
    yield* chooseInlineRound(page, 1);
    expect(entryTrail(page.screen())).toMatch(/Round 1\b/);
    page.repl.fake.script({
      reply: [
        '<Let as="code" select="code">',
        "````xmd",
        "```js eval",
        'const second = "the second entry";',
        "```",
        "",
        "<Output>{second}</Output>",
        "````",
        "</Let>",
        "<REPL.EntryInput>{code}</REPL.EntryInput>",
        "<REPL.Submit />",
        "",
      ].join("\n"),
    });
    page.repl.fake.script({ reply: "<Output>Both ran.</Output>\n" });
    yield* sendMessage(page, "run two");
    yield* page.until("the second entry reported", (one) => one.shows("[S] Both ran."));
    expect(entryTrail(page.screen())).toMatch(/Round 1\b/);
    expect((yield* settledReading(page.repl)).model.entries).toHaveLength(2);
    expect(page.screen().shows("step-two")).toBe(true);
    yield* selectPane(page, "bindings");
    expect(entryTrail(page.screen())).toMatch(/Round 1\b/);
    expect(page.screen().shows("step-two")).toBe(true);
    expect(composerShown(page.screen())).toBe(false);
    yield* intoComposer(page);
    expect(page.screen().shows("[S] Both ran.")).toBe(true);
    expect(page.screen().shows("[U] run two")).toBe(true);
  });

  it("M7: a terminal below the minimum refuses, and recovers with both texts", function* () {
    const page = yield* useReplPage();
    yield* draftText(page, "my entry");
    yield* compose(page, "my question");
    const refused = yield* page.resize(TOO_SMALL);
    expect(refused.shows("needs at least 72x20")).toBe(true);
    expect(refused.shows("[")).toBe(false);
    expect(composerShown(refused)).toBe(false);
    yield* page.resize(WIDE);
    expect(draftHolds(page.screen(), "my entry")).toBe(true);
    expect(composerHolds(page.screen(), "my question")).toBe(true);
    expect(yield* finishDraft(page)).toBe("my entry");
  });
});

const GATED_ENTRY_REPLY = [
  '<Let as="entry" select="code">',
  "```md",
  "<GateThing />",
  "```",
  "</Let>",
  "<REPL.EntryInput>{entry}</REPL.EntryInput>",
  "<REPL.Submit />",
  "",
].join("\n");

function* submittedUnderEdit(
  edit: boolean,
): Operation<{ entries: string[]; draft: string; edited: string | undefined }> {
  const directory = yield* useTemporary("xmd-mounted-preflight-");
  yield* writeTextFile(join(directory, "GateThing.md"), "The reserved entry ran.\n");
  const reached = withResolvers<void>();
  const allow = withResolvers<void>();
  yield* ensure(() => allow.resolve());
  let first = true;
  yield* API.Fs.around({
    *readTextFile([path], next) {
      if (first && path.endsWith("GateThing.md")) {
        first = false;
        reached.resolve();
        yield* allow.operation;
      }
      return yield* next(path);
    },
  });
  const host = yield* useMountedHost({ includes: [directory] });
  host.fake.script({ reply: GATED_ENTRY_REPLY });
  host.fake.script({ reply: "<Output>Done.</Output>\n" });
  const page = yield* useReplPage({ host });
  yield* sendMessage(page, "run this");
  yield* reached.operation;
  let edited: string | undefined;
  if (edit) {
    yield* draftText(page, "mine now");
    expect(page.screen().found("mine now", DRAFT_VALUE)).toBe(1);
    edited = "<GateThing />mine now";
  }
  allow.resolve();
  yield* page.until("the response completing", (one) => one.shows("Done."));
  const read = yield* settledReading(page.repl);
  return {
    entries: read.model.entries.map((entry) => entry.key),
    draft: (yield* finishDraft(page)) ?? "",
    edited,
  };
}

describe("Sidekick submission held to the current Draft", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("M-P2: a Draft edit during preflight admits no stale entry, and the edit survives", function* () {
    const result = yield* submittedUnderEdit(true);
    expect(result.entries).toEqual([]);
    expect(result.draft).toBe(result.edited);
    expect(result.draft).toContain("mine now");
  });
  it("M-P2: control — an unchanged Draft admits the requested entry once", function* () {
    const result = yield* submittedUnderEdit(false);
    expect(result.entries).toEqual(["entry-1"]);
    expect(result.draft).toBe("");
  });
});

const ONE_FIELD = '<Form.Input name="message" label="message" required />';
const REVIEW_FIELDS =
  '<Form.Select1 name="decision" label="decision" required><Form.Item label="approve" value="approve" /><Form.Item label="reject" value="reject" /></Form.Select1>' +
  ONE_FIELD;
function askingReply(message: string, fields: string = REVIEW_FIELDS): string {
  return `<Elicit as="answer">${fields}${message}</Elicit>\n`;
}
const ENTRY_ASKS =
  '<Elicit as="said"><Form.Select1 name="ok" label="ok" required><Form.Item label="yes" value="yes" /></Form.Select1>The entry is asking.</Elicit>\n';
const ADVERTISED = {
  model: {
    selected: "balanced",
    choices: [
      { id: "balanced", name: "Balanced" },
      { id: "fast", name: "Fast" },
    ],
  },
  effort: { balanced: { selected: "medium", choices: [{ id: "medium", name: "Medium" }] } },
};

function* pendingQuestion(
  page: ReplPage,
  message = "Sidekick asks.",
  fields: string = ONE_FIELD,
): Operation<void> {
  page.repl.fake.script({ reply: askingReply(message, fields) });
  yield* sendMessage(page, "ask");
  yield* page.until("the question notice", (one) => one.shows("Answer Sidekick"));
}

function* openedQuestion(page: ReplPage): Operation<void> {
  yield* page.press("Answer Sidekick");
  yield* page.until("the question form", answeringSidekick);
}

/** Whether the timeline draws any Round at all. */
function historyLauncher(one: ScreenReading): boolean {
  return newestNumber(one) !== undefined;
}

/** A modal keeps focus off the timeline, and the XMD REPL button stays where it always is. */
function historyCovered(one: ScreenReading): boolean {
  return one.focusedAt(-1) === undefined && one.shows("XMD REPL");
}

/** One admitted Round, so the footer has a History launcher to offer or withhold. */
function* admittedRound(page: ReplPage): Operation<void> {
  yield* entryRun(page, HI_FIRST, 1);
  yield* page.until("the History launcher", historyLauncher);
}

function* filledQuestion(): Operation<ReplPage> {
  const page = yield* useReplPage();
  yield* admittedRound(page);
  yield* pendingQuestion(page);
  yield* openedQuestion(page);
  yield* page.press("message  Required");
  yield* page.type("partial");
  yield* page.until("the partial answer", (one) => fieldShows(one, "message", "partial"));
  return page;
}

describe("Sidekick question announcement and modal ownership", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("keeps an offscreen password focused when Enter and text arrive together", function* () {
    const page = yield* useReplPage({ size: { columns: 120, rows: 30 } });
    const names = [
      "Harbour",
      "Station",
      "Market",
      "Mill",
      "Quarry",
      "Depot",
      "North",
      "South",
      "East",
      "West",
    ];
    const fields =
      names.map((name) => `<Form.Input name="${name.toLowerCase()}" label="${name}" />`).join("") +
      '<Form.Secret name="token" label="Token" />';
    const fieldLine = (one: ScreenReading, name: string) => {
      const at = one.rows.findIndex((row) => row.trim().endsWith(`┃ ${name}`));
      return at < 0 ? undefined : one.rows[at + 1]?.split("┃").at(-1)?.trim();
    };
    yield* pendingQuestion(page, "Where?", fields);
    yield* openedQuestion(page);
    yield* page.until("Harbour focused", (one) => fieldLine(one, "Harbour") === "▎");
    for (const [at, name] of names.entries()) {
      yield* page.type(String(at + 1));
      yield* page.until(
        `${name} holding its value`,
        (one) => fieldLine(one, name) === `▎ ${at + 1}`,
      );
      if (at + 1 < names.length) {
        yield* page.key("Enter");
        yield* page.until(
          `${names[at + 1]} focused`,
          (one) => fieldLine(one, names[at + 1]) === "▎",
        );
      }
    }
    expect(fieldLine(page.screen(), "Token")).toBe(undefined);
    const secret = "synthetic-7319";
    yield* page.type(`\r\x1b[200~${secret}\x1b[201~`);
    const shown = yield* page.until(
      "Token holding a masked value",
      (one) => fieldLine(one, "Token") === `▎ ${"•".repeat(secret.length)}`,
    );
    expect(shown.rows.join("\n")).not.toContain(secret);
    expect(
      page.repl.terminal.presented.map((part) => new TextDecoder().decode(part)).join(""),
    ).not.toContain(secret);
  });
  it("MQ1: the form arrives with nothing pressed, and only opening it takes the keys", function* () {
    const gate = appendGate();
    const page = yield* useReplPage({ gate });
    page.repl.fake.script({ reply: askingReply("Approve the plan?") });
    page.repl.fake.script({ reply: "<Output>Noted.</Output>\n" });
    const filing = gate.holdNext(
      (path, record) => path.endsWith(SIDEKICK_FILE) && record.includes('"component":"Elicit"'),
    );
    try {
      yield* pasteDraft(page, TWO_STEP_ENTRY);
      yield* page.key("Tab");
      yield* page.key("Tab");
      yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
      yield* page.key("Enter");
      yield* entrySettles(page, 1, "ok");
      yield* chooseInlineRound(page, 1);
      yield* sendMessage(page, "review it");
      yield* filing.started();
      yield* page.until("the reply evaluating", (one) =>
        chatHas(one, "Sidekick · evaluating reply"),
      );
      yield* selectPane(page, "bindings");
      yield* draftText(page, "mine");
      const fed = page.repl.terminal.fed;
      filing.release();
      yield* page.until("the question announcing without input", (one) => one.shows("Sidekick ?"));
      expect(page.repl.terminal.fed).toBe(fed);
      expect(composerShown(page.screen())).toBe(false);
      expect(formOpen(page.screen())).toBe(false);
      yield* page.type("-still-draft");
      yield* page.until(
        "the original input still receiving text",
        (one) => one.found("mine-still-draft", DRAFT_VALUE) === 1,
      );
      yield* page.type("\x073");
      yield* page.type("\x075");
      yield* page.until("the selected entry", (one) => /Round 1\b/.test(entryTrail(one)));
      expect(entryTrail(page.screen())).toMatch(/Round 1\b/);
      yield* intoDraft(page);
      expect(draftShows(page.screen(), "mine-still-draft")).toBe(true);
      yield* selectPane(page, "sidekick");
      yield* page.until(
        "the notice and wait in its pane",
        (one) => one.shows("Answer Sidekick") && chatHas(one, "? Sidekick asks"),
      );
      expect(formOpen(page.screen())).toBe(true);
      expect(composerHolds(page.screen(), "review it")).toBe(false);
      yield* openedQuestion(page);
      expect(page.screen().shows("Approve the plan?")).toBe(true);
      expect(page.screen().shows("approve")).toBe(true);
      expect(page.screen().shows("reject")).toBe(true);
      expect(yield* finishDraft(page)).toBe("mine-still-draft");
    } finally {
      filing.release();
    }
  });

  it("MQ1: control — an ordinary entry's question announces itself the same way", function* () {
    const page = yield* useReplPage();
    yield* pasteDraft(page, ENTRY_ASKS);
    yield* page.key("Tab");
    yield* page.key("Tab");
    yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
    yield* page.key("Enter");
    const fed = page.repl.terminal.fed;
    yield* page.until("the entry announcing without input", (one) => one.shows("Answer"));
    expect(page.repl.terminal.fed).toBe(fed);
    expect(page.repl.fake.ensured).toEqual([]);
    expect(page.repl.fake.prompts).toEqual([]);
  });

  it("Q-P2: an open form offers no History launcher and leaves the form waiting", function* () {
    const page = yield* filledQuestion();
    expect(historyCovered(page.screen())).toBe(true);
    yield* page.key("Escape");
    yield* page.until(
      "the held question beside a returned History launcher",
      (one) => one.shows("Answer Sidekick") && !formOpen(one) && historyLauncher(one),
    );
    yield* openedQuestion(page);
    expect(historyCovered(page.screen())).toBe(true);
    expect(page.repl.outcome()).toBeUndefined();
    expect(page.screen().shows("Sidekick asks.")).toBe(true);
    expect(fieldShows(page.screen(), "message", "partial")).toBe(true);
  });

  it("Q-P2: control — with no form open, inline History leaves the question waiting", function* () {
    const page = yield* filledQuestion();
    yield* closeDrawer(page);
    yield* page.until("the question notice", (one) => one.shows("Answer Sidekick"));
    expect(newestNumber(page.screen())).toBe(1);
    yield* page.key("Ctrl+G");
    yield* page.type("3");
    yield* page.until("Round 1's number focused", (one) => numberFocused(one, 1));
    yield* page.key("Enter");
    yield* sleep(100);
    expect(page.repl.outcome()).toBeUndefined();
    expect(page.screen().shows("Answer Sidekick")).toBe(true);
    expect(formOpen(page.screen())).toBe(false);
  });
});

function* configureOpened(page: ReplPage): Operation<void> {
  yield* openConfigure(page);
  yield* page.until("the advertised models", (one) => one.shows("Balanced"));
}

function* configured(page: ReplPage): Operation<void> {
  yield* page.until("Configure closing", (one) => !one.shows("Refresh"));
}

describe("PV3/PV4: question and Configure editing", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("keeps each value's middle caret across close and leaving the field", function* () {
    const page = yield* useReplPage();
    page.repl.fake.configuration(ADVERTISED);
    yield* draftText(page, "draft-kept");
    yield* pendingQuestion(page);
    yield* openedQuestion(page);
    yield* page.type("ab界");
    yield* page.until("the answer value", (one) => fieldShows(one, "message", "ab界"));
    yield* page.key("ArrowLeft");
    yield* sleep(30);
    yield* page.type("!");
    yield* page.until("the answer middle caret", (one) => fieldShows(one, "message", "ab!界"));
    yield* page.key("Escape");
    yield* page.until(
      "the held question notice",
      (one) => one.shows("Answer Sidekick") && !formOpen(one),
    );
    yield* openedQuestion(page);
    yield* page.type("?");
    yield* page.until("the reopened answer caret", (one) => fieldShows(one, "message", "ab!?界"));
    yield* page.key("Escape");
    yield* page.until("the question closing", (one) => !formOpen(one));
    yield* openConfigure(page);
    yield* page.key("Home");
    yield* sleep(30);
    yield* page.key("ArrowRight");
    yield* sleep(30);
    yield* page.type("X");
    yield* page.until("the Agent middle caret", (one) => one.shows("Agent   sXcribe"));
    yield* page.key("Backspace");
    yield* page.until("the Agent value restored", (one) => one.shows("Agent   scribe"));
    yield* tab(page);
    yield* page.until("focus leaving the Agent field", (one) => !one.focuses("Agent"));
    yield* page.key("Backtab");
    yield* page.until("the Agent field focused again", (one) => one.focuses("Agent"));
    yield* page.type("!");
    yield* page.until("the Agent caret survived leaving", (one) => one.shows("Agent   s!cribe"));
    expect(draftShows(page.screen(), "draft-kept")).toBe(true);
  });
});

describe("Model settings geometry and colours", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const size of [NARROW, MEDIUM, WIDE]) {
    it(`keeps the tab, field and actions aligned at ${size.columns} columns`, function* () {
      const page = yield* useReplPage({ size });
      page.repl.fake.configuration(ADVERTISED);
      if (size === NARROW) {
        yield* page.press("Sidekick", SIDEKICK_TABS);
        yield* page.until("the compact composer", (one) => one.shows("scribe"));
      }
      yield* configureOpened(page);
      const frame = page.screen();
      const grid = page.repl.terminal.screen!;
      const tab = frame.locate("Sidekick", SIDEKICK_TABS);
      for (let x = tab.column; x < tab.column + 8; x++) {
        expect(grid.styleAt(x, tab.row + 1).foreground).toBe(0x7fd3e8);
      }
      const agent = frame.locate("Agent");
      const value = frame.locate("scribe", { onRow: "Agent" });
      const apply = frame.locate("Apply");
      const end = apply.column + "Apply".length;
      expect(grid.styleAt(value.column - 2, agent.row).background).toBe(0x0a0c0e);
      expect(grid.styleAt(value.column - 1, agent.row).background).toBe(0x1c262d);
      expect(grid.styleAt(value.column, agent.row).background).toBe(0x1c262d);
      expect(grid.styleAt(end, agent.row).background).toBe(0x1c262d);
      expect(grid.styleAt(end + 1, agent.row).background).toBe(0x0a0c0e);
      for (const label of ["Refresh", "Close", "Apply"]) {
        const at = frame.locate(label);
        for (let x = at.column - 1; x <= at.column + label.length; x++) {
          expect(grid.styleAt(x, at.row).background).toBe(0x26343e);
        }
      }
      // A click returns focus to the field at its retained caret.
      yield* completedKey(page, "ArrowLeft");
      yield* completedKey(page, "Alt+ArrowDown");
      yield* page.until("model focused", (one) => one.focuses("○ Balanced"));
      yield* page.click({ row: value.row, column: end });
      yield* page.until("Agent focused at its right edge", (one) => one.focuses("Agent"));
      yield* page.type("X");
      yield* page.until("the retained caret", (one) => one.shows("scribXe"));
    });
  }
});

describe("Configure keyboard, retained values and window ownership", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("Configure fills both actions and a no-op Agent edit preserves staged settings", function* () {
    const page = yield* useReplPage();
    page.repl.fake.configuration(ADVERTISED);
    yield* configureOpened(page);
    const reading = page.screen();
    const trigger = reading.locate("scribe", { onRow: "∞" });
    const agent = reading.locate("Agent");
    const value = reading.locate("scribe", { onRow: "Agent" });
    const model = reading.locate("Model");
    const balanced = reading.locate("○ Balanced");
    const fast = reading.locate("○ Fast");
    expect(model.column).toBe(agent.column);
    expect([balanced.column, fast.column]).toEqual([value.column - 1, value.column - 1]);
    expect(fast.row).toBe(balanced.row + 1);
    expect(reading.locate("balanced").column).toBe(reading.locate("fast").column);
    expect(reading.locate("Refresh").column).toBe(agent.column);
    expect(reading.locate("Close").column).toBeLessThan(reading.locate("Apply").column);
    const terminal = page.repl.terminal.screen;
    if (terminal === undefined) {
      throw new Error("the mounted terminal has no screen");
    }
    for (const label of ["Refresh", "Apply", "Close"]) {
      const at = reading.locate(label, { onRow: "Refresh" });
      for (let column = at.column - 1; column <= at.column + label.length; column++) {
        expect(terminal.styleAt(column, at.row).background).toBe(
          terminal.styleAt(trigger.column, trigger.row).background,
        );
      }
    }
    yield* chooseOffered(page, "Fast");
    const selected = page.screen().locate("◉ Fast");
    const unselected = page.screen().locate("○ Balanced");
    expect(terminal.styleAt(selected.column, selected.row).foreground).toBe(REPL_PALETTE.focus);
    expect(terminal.styleAt(unselected.column, unselected.row).background).not.toBe(
      REPL_PALETTE.highlightSurface,
    );
    yield* page.press("Agent");
    yield* completedKey(page, "Home");
    yield* completedKey(page, "Backspace");
    expect(page.screen().shows("Agent   scribe")).toBe(true);
    expect(chosen(page, "Fast")).toBe(true);
  });

  it("wraps provider efforts as whole choices and reaches the next row by keyboard and pointer", function* () {
    const page = yield* useReplPage();
    const choices = Array.from({ length: 6 }, (_, index) => ({
      id: `level-${index}`,
      name: `Provider effort ${index + 1}`,
    }));
    page.repl.fake.configuration({
      model: ADVERTISED.model,
      effort: { balanced: { selected: choices[0].id, choices } },
    });
    yield* configureOpened(page);
    yield* chooseOffered(page, "Balanced");
    yield* page.press("Refresh");
    const last = choices.at(-1)!;
    const reading = yield* page.until("all efforts offered", (one) => one.shows(last.name));
    const first = reading.locate(choices[0].name);
    const wrapped = choices.find((choice) => reading.locate(choice.name).row > first.row);
    if (wrapped === undefined) {
      throw new Error("no effort wrapped to a second row");
    }
    const next = reading.locate(wrapped.name);
    const label = reading.locate("Effort", { onRow: choices[0].name });
    expect(next.row).toBe(first.row + 1);
    expect(next.column).toBe(first.column);
    expect(reading.rows[next.row].slice(label.column, next.column - 2).trim()).toBe("");

    yield* page.press("Agent", { onRow: "Agent   scribe" });
    for (let index = 0; index < choices.length + ADVERTISED.model.choices.length; index++) {
      yield* completedKey(page, "Alt+ArrowDown");
      if (page.screen().focuses(`○ ${wrapped.name}`)) {
        break;
      }
    }
    expect(page.screen().focuses(`○ ${wrapped.name}`)).toBe(true);
    yield* page.key("Enter");
    yield* page.until("wrapped choice selected by keyboard", () => chosen(page, wrapped.name));
    yield* chooseOffered(page, last.name);
    expect(chosen(page, wrapped.name)).toBe(false);
    const at = page.screen().locate(last.name);
    const ink = page.repl.terminal.screen?.styleAt(at.column - 2, at.row);
    expect(ink?.foreground).toBe(REPL_PALETTE.focus);
    expect(ink?.attrs).not.toContain(4);
  });

  it("CFG6: local arrows reach Configure choices, and Close or Escape return to its opener", function* () {
    const page = yield* useReplPage();
    page.repl.fake.configuration(ADVERTISED);
    yield* draftText(page, "note");
    yield* configureOpened(page);
    yield* page.key("Alt+ArrowDown");
    yield* page.key("Alt+ArrowDown");
    yield* page.key("Enter");
    yield* page.until("the second choice selected by keyboard", () => chosen(page, "Fast"));
    yield* page.key("ArrowUp");
    yield* page.key("Enter");
    yield* page.until("Up returning to the first choice", () => chosen(page, "Balanced"));
    yield* page.type("zz");
    yield* page.key("Escape");
    yield* configured(page);
    expect(draftHolds(page.screen(), "note")).toBe(true);
    expect(composerHolds(page.screen(), "zz")).toBe(false);
    yield* page.key("Enter");
    yield* page.until("the opener receiving Enter after Escape", (one) => one.shows("Refresh"));
    yield* page.press("Close", { onRow: "Refresh" });
    yield* configured(page);
    yield* page.key("Enter");
    yield* page.until("the opener receiving Enter after Close", (one) => one.shows("Refresh"));
    yield* page.key("Escape");
    yield* configured(page);
    yield* draftText(page, "-more");
    expect(yield* finishDraft(page)).toBe("note-more");
  });

  it("CFG6: a choice below the drawer's window is reached by scrolling to it", function* () {
    const page = yield* useReplPage();
    const many = Array.from({ length: 64 }, (_, at) => ({
      id: `model-${at + 1}`,
      name: `Model ${at + 1}`,
    }));
    page.repl.fake.configuration({ model: { selected: "model-1", choices: many }, effort: {} });
    yield* page.press("scribe");
    yield* page.until(
      "the model choices and focused Agent field",
      (one) => one.rows.some((row) => row.trimEnd().endsWith("model-1")) && one.focuses("Agent"),
    );
    expect(page.screen().shows("model-64")).toBe(false);
    for (const choice of many) {
      yield* page.key("Alt+ArrowDown");
      yield* page.until(`keyboard focus on ${choice.name}`, (one) =>
        one.focuses(`○ ${choice.name} `),
      );
    }
    yield* page.key("Enter");
    yield* page.until("Model 64 selected by keyboard", () => chosen(page, "Model 64"));
    yield* scrollDrawerTo(page, "Apply");
    yield* applyConfigure(page);
    yield* configured(page);
    yield* page.until("the pane's Send", sidekickIdle);
    yield* awaitedFact("the saved preference", function* () {
      return (yield* settledReading(page.repl)).chat.some((one) => one.kind === "preferences");
    });
    const saved = (yield* settledReading(page.repl)).chat.filter(
      (one) => one.kind === "preferences",
    );
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ model: "model-64" });
  });

  it("CFG6: a half-filled Sidekick question keeps its values across Configure", function* () {
    const page = yield* useReplPage();
    page.repl.fake.configuration(ADVERTISED);
    page.repl.fake.script({ reply: "<Output>Ready.</Output>\n" });
    yield* sendMessage(page, "hello");
    yield* page.until("the first reply", (one) => one.shows("Ready."));
    yield* page.until("the idle Sidekick", sidekickIdle);
    yield* configureOpened(page);
    yield* closeConfigure(page);
    yield* pendingQuestion(page, "Approve the plan?", REVIEW_FIELDS);
    page.repl.fake.script({ reply: "<Output>Thanks for deciding.</Output>\n" });
    yield* openedQuestion(page);
    yield* answerField(page, "message", "ok");
    yield* chooseOption(page, "approve");
    yield* page.until("the partial answer", (one) => fieldShows(one, "message", "ok"));
    yield* closeDrawer(page);
    yield* configureOpened(page);
    yield* chooseOffered(page, "Fast");
    yield* closeConfigure(page);
    yield* openedQuestion(page);
    expect(page.screen().shows("◉ approve")).toBe(true);
    expect(fieldShows(page.screen(), "message", "ok")).toBe(true);
    yield* intoSecondField(page);
    yield* page.type("ay");
    yield* page.until("the complete value", (one) => fieldShows(one, "message", "okay"));
    yield* submitForm(page);
    yield* page.until("the reply that was waiting", (one) => one.shows("Thanks for deciding."));
    expect(JSON.parse(page.repl.fake.prompts[2] ?? "")).toEqual({
      decision: "approve",
      message: "okay",
    });
  });

  it("CFG6: control — an explicitly selected narrow Sidekick draws Configure and takes its keys", function* () {
    const page = yield* useReplPage();
    page.repl.fake.configuration(ADVERTISED);
    yield* draftText(page, "note");
    yield* intoComposer(page);
    yield* configureOpened(page);
    yield* page.resize(NARROW);
    expect(page.screen().shows("Balanced")).toBe(true);
    yield* page.type("-two");
    yield* page.until("the narrow Agent field taking keys", (one) =>
      one.shows("Agent   scribe-two"),
    );
    expect(draftOpen(page.screen())).toBe(false);
    yield* closeConfigure(page);
    yield* configured(page);
    yield* intoDraft(page);
    expect(draftShows(page.screen(), "note")).toBe(true);
    expect(yield* finishDraft(page)).toBe("note");
  });

  it("CX3: Escape closes Configure under its own rule after an unapplied choice", function* () {
    const page = yield* useReplPage();
    page.repl.fake.configuration(ADVERTISED);
    yield* admittedRound(page);
    yield* draftText(page, "note");
    yield* configureOpened(page);
    yield* chooseOffered(page, "Fast");
    // Configure is modal: no History launcher is offered over it to Escape first.
    expect(historyCovered(page.screen())).toBe(true);
    yield* page.press("Agent", { onRow: "Agent   scribe" });
    yield* page.until(
      "the Agent field focused in Configure",
      (one) => one.shows("Refresh") && one.focuses("Agent"),
    );
    yield* page.key("End");
    yield* page.type("X");
    yield* page.until("restored Configure input is usable", (one) => one.shows("Agent   scribeX"));
    yield* page.key("Backspace");
    yield* page.until(
      "restored Configure input is unchanged",
      (one) => one.shows("Agent   scribe") && !one.shows("scribeX"),
    );
    expect(page.repl.outcome()).toBeUndefined();
    expect(chosen(page, "Fast")).toBe(false);
    yield* page.key("Escape");
    yield* configured(page);
    expect((yield* settledReading(page.repl)).chat.some((one) => one.kind === "preferences")).toBe(
      false,
    );
    yield* configureOpened(page);
    expect(chosen(page, "Fast")).toBe(false);
    expect(yield* finishDraft(page)).toBe("note");
  });
});

function transcriptWidth(reading: ScreenReading): number {
  const header = reading.rows.find((row) => /^\s*TRANSCRIPT\b/.test(row));
  const divider = header?.indexOf("│") ?? -1;
  return divider < 0 ? reading.size.columns : divider;
}

function transcriptLines(reading: ScreenReading): string[] {
  const width = transcriptWidth(reading);
  return reading.rows.map((row) => row.slice(0, width));
}

function transcriptLabel(row: string): string {
  return (row.split("│", 1)[0] ?? "").trimEnd();
}

function matchesTurn(row: string, text: string): boolean {
  const label = transcriptLabel(row);
  return label.includes(text) || label.endsWith(text.trimEnd());
}

function transcriptHas(reading: ScreenReading, text: string): boolean {
  return transcriptLines(reading).some((row) => matchesTurn(row, text));
}

function settledTranscriptHas(reading: ScreenReading, label: string): boolean {
  return transcriptLines(reading).some((row) => transcriptLabel(row).endsWith(label));
}

function* chooseTurn(page: ReplPage, text: string): Operation<void> {
  const reading = page.screen();
  const rows = transcriptLines(reading);
  const at = rows.findIndex((row) => matchesTurn(row, text));
  if (at < 0) {
    throw new Error(`no Transcript row says ${text}. ${page.describe()}`);
  }
  yield* page.press(rows[at].trim(), {
    within: { top: at, bottom: at + 1, left: 0, right: transcriptWidth(reading) },
  });
}

function* newConversation(page: ReplPage): Operation<void> {
  yield* openConfigure(page);
  yield* replaceAgent(page, OTHER_MOUNTED_AGENT);
  yield* page.until("the new conversation offer", (one) => one.shows("Start new chat"));
  yield* applyConfigure(page);
  yield* configured(page);
  yield* page.until("the new empty conversation", (one) => one.shows("No messages yet."));
}

function* twoChats(page: ReplPage, withOlderFailure = false): Operation<void> {
  page.repl.fake.configuration(ADVERTISED);
  page.repl.fake.script({ reply: "<Output>Older answer.</Output>\n" });
  if (withOlderFailure) {
    page.repl.fake.script({ reply: "<Output>Older attempt.</Output>\n", stopReason: "max_tokens" });
  }
  page.repl.fake.script({ reply: "<Output>Newer answer.</Output>\n" });
  yield* sendMessage(page, "older ask");
  yield* page.until("the older answer", (one) => sidekickShows(one, "Older answer."));
  yield* page.until("the first chat idle", sidekickIdle);
  if (withOlderFailure) {
    yield* sendMessage(page, "older failed");
    yield* inlineFailure(page);
    yield* page.until(
      "the older failure",
      (one) =>
        sidekickShows(one, "× Reply failed") &&
        sidekickShows(one, "Older attempt.") &&
        sidekickIdle(one),
    );
  }
  yield* newConversation(page);
  if (withOlderFailure) {
    yield* page.until("the empty queue is unheld", (one) => !one.shows("Resume queue"));
  }
  yield* sendMessage(page, "newer ask");
  yield* page.until("the newer answer", (one) => sidekickShows(one, "Newer answer."));
  yield* page.until("the new chat idle", sidekickIdle);
}

function assertReadOnly(reading: ScreenReading): void {
  expect(reading.shows("Back to current chat")).toBe(true);
  expect(composerShown(reading)).toBe(false);
  for (const absent of ["[configure", "Retry", "Answer Sidekick"]) {
    expect(reading.shows(absent)).toBe(false);
  }
  expect(trayFound(reading, SEND)).toBe(0);
  expect(sidekickStopShown(reading)).toBe(false);
}

function* backToCurrent(page: ReplPage, reply = "Newer answer."): Operation<void> {
  yield* page.press("Back to current chat");
  yield* page.until("the current chat", (one) => sidekickShows(one, reply));
}

function* attachSidekick(prefix: string): Operation<{
  readonly path: string;
  prompt(text: string): Operation<unknown>;
}> {
  yield* usePosixSidekickTransport(process.platform);
  const home = yield* until(realpath(yield* useTemporary(prefix)));
  yield* until(chmod(home, 0o700));
  const path = join(home, "attachment.json");
  let attached: string | undefined;
  return {
    path,
    *prompt(text: string) {
      if (attached === undefined) {
        const descriptor = JSON.parse(yield* readTextFile(path)) as { readonly cwd: string };
        const result = (yield* requestAttachment(path, {
          method: "attach",
          cwd: descriptor.cwd,
        })) as { readonly attachment: string };
        attached = result.attachment;
      }
      return yield* requestAttachment(path, {
        method: "prompt",
        attachment: attached,
        text,
      });
    },
  };
}

/**
 * Set up a mounted session on `host`, exit cleanly, and return a `?sidekick=`
 * location URI pointing at either the older (`"older"`) or active (`"active"`)
 * conversation so live Sidekick-pane tests reach older/pinned chats without
 * relying on superseded Sidekick rows in Transcript.
 */
function* pinnedChatLocation(
  host: ReturnType<typeof useMountedHost> extends Operation<infer H> ? H : never,
  which: "older" | "active",
  setup: (page: ReplPage) => Operation<void>,
  extra = "",
): Operation<{
  readonly execution: string;
  readonly conversation: string;
  readonly location: string;
}> {
  return yield* scoped(function* () {
    const first = yield* useReplPage({ host });
    yield* setup(first);
    const execution = yield* mountedExecution(first.repl);
    const projected = projectSidekick((yield* settledReading(first.repl)).chat);
    if (!projected.ok) {
      throw projected.error;
    }
    const conversation =
      which === "older"
        ? (projected.value.conversations[0]?.id ?? "")
        : (projected.value.active ?? "");
    if (conversation === "") {
      throw new Error(`expected a ${which} Sidekick conversation to pin`);
    }
    yield* leaveLocation(first);
    return {
      execution,
      conversation,
      location: `xmd://repl/${execution}/entries?view=sidekick&sidekick=${encodeURIComponent(conversation)}${extra}`,
    };
  });
}

describe("Transcript ownership and immutable older chat readings", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("SS1: both sections hold their own work, settled in the order each finishes", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ held: true, reply: "ENTRY-DONE" });
    page.repl.fake.script({ deltas: ["<Output>Side ans", "wer.</Output>\n"], holdAfter: 1 });
    yield* pasteDraft(page, '<Session name="planner"><Prompt text="ask-entry" /></Session>\n');
    yield* page.key("Tab");
    yield* page.key("Tab");
    yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
    yield* page.key("Enter");
    yield* page.repl.fake.holdingTurns(1);
    yield* sendMessage(page, "ask side");
    yield* page.repl.fake.streamingTurns(1);
    yield* page.until(
      "entry prompt listed while Sidekick streams",
      (one) => transcriptHas(one, "ask-entry") && sidekickShows(one, "Side ans"),
    );
    expect(transcriptHas(page.screen(), "Entry agents")).toBe(false);
    expect(transcriptHas(page.screen(), "ask side")).toBe(false);
    page.repl.fake.releaseDeltas();
    yield* page.until(
      "the later-started Sidekick turn completing first",
      (one) => sidekickShows(one, "Side answer.") && sidekickIdle(one),
    );
    expect((yield* settledReading(page.repl)).model.turns).toEqual([]);
    page.repl.fake.releaseTurn();
    yield* page.until("the entry turn being recorded in Transcript", (one) =>
      transcriptHas(one, "ENTRY-DONE"),
    );
    expect(transcriptHas(page.screen(), "ask side")).toBe(false);
    const lines = transcriptLines(page.screen());
    expect(lines.filter((line) => line.includes("[A] ask-e"))).toHaveLength(1);
    const read = yield* settledReading(page.repl);
    expect(read.model.turns).toHaveLength(1);
    expect(read.model.turns[0]?.input).toBe("ask-entry");
    expect(read.chat.some((record) => record.kind === "message")).toBe(true);
    expect(read.model.sessions).toHaveLength(1);
    yield* page.press("Sessions");
    yield* page.until("Round session listed in Sessions without private Sidekick", (one) =>
      transcriptHas(one, "planner"),
    );
    expect(transcriptHas(page.screen(), "ask side")).toBe(false);
  });

  it("SS1: a turn that renders nothing keeps its silent projection and live-slot identity deduplication", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "<Output>First answer.</Output>\n<REPL.Bindings />\n" });
    page.repl.fake.script({ held: true, reply: '<Let as="note">Silent internal working.</Let>\n' });
    yield* sendMessage(page, "read it");
    yield* page.until("the first reply", (one) => sidekickShows(one, "First answer."));
    yield* page.repl.fake.holdingTurns(1);
    const fed = page.repl.terminal.fed;
    expect(page.screen().shows("<REPL.Bindings")).toBe(false);
    page.repl.fake.releaseTurn();
    yield* page.until("the empty follow-up idle", sidekickIdle);
    expect(page.repl.terminal.fed).toBe(fed);
    expect(page.screen().shows("<REPL.Bindings")).toBe(false);
    expect(page.repl.fake.prompts).toHaveLength(2);
    const read = yield* settledReading(page.repl);
    const responses = read.chat.flatMap((one) => (one.kind === "response" ? [one] : []));
    expect(responses).toHaveLength(2);
    expect(responses.map((one) => one.outcome.status)).toEqual(["ok", "ok"]);
    expect(responses.map((one) => one.hasOutput)).toEqual([true, false]);
    expect(responses[1]?.output).toBe("");
    expect(
      read.chat.some((one) => one.kind === "feedback" && one.response === responses[1]?.response),
    ).toBe(false);
    expect(sidekickShows(page.screen(), "Silent internal working.")).toBe(false);
    const projected = projectSidekick(read.chat);
    if (!projected.ok) {
      throw projected.error;
    }
    const saved = projected.value.turns.at(-1);
    if (saved?.reply === undefined) {
      throw new Error("this exchange saved no replied turn to address");
    }
    const slot = {
      conversation: saved.conversation,
      agent: saved.agent,
      asked: saved.asked ?? "automatic",
      title: saved.title,
      phase: "evaluating",
      sessionKey: saved.sessionKey,
      turn: saved.turn,
      output: "",
      incomplete: false,
    } as const;
    const addressed = sidekickTurnRows(projected.value, {
      ...slot,
      response: saved.reply.response,
    });
    expect(addressed).toHaveLength(projected.value.turns.length);
    expect(new Set(addressed.map((one) => one.key)).size).toBe(addressed.length);
    expect(addressed.map((one) => one.key)).toContain(
      `sidekick:${saved.conversation}:${saved.reply.response}`,
    );
    const separate = sidekickTurnRows(projected.value, {
      ...slot,
      response: `${saved.reply.response}:later`,
      turn: null,
    });
    expect(separate).toHaveLength(projected.value.turns.length + 1);
    expect(new Set(separate.map((one) => one.key)).size).toBe(separate.length);
    expect(separate.at(-1)?.key).toBe(
      `sidekick:${saved.conversation}:${saved.reply.response}:later`,
    );
  });

  it("SS1: a turn that renders nothing is announced at begin and keeps its row", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "<Output>First answer.</Output>\n<REPL.Bindings />\n" });
    page.repl.fake.script({ held: true, reply: '<Let as="note">Silent internal working.</Let>\n' });
    yield* sendMessage(page, "read it");
    yield* page.until("the first reply", (one) => sidekickShows(one, "First answer."));
    yield* page.repl.fake.holdingTurns(1);
    const fed = page.repl.terminal.fed;
    yield* page.until("the empty follow-up announced in the Sidekick pane", (one) =>
      shownChat(one).some((row) => row.includes("Automatic feed") && row.includes("generating")),
    );
    const heading = (said: string) => {
      const at = page.screen().locate(`[S] ${said}`);
      return page.repl.terminal.screen?.styleAt(at.column + 4, at.row).foreground;
    };
    expect(heading("Exploring")).toBe(REPL_PALETTE.lifecycleActive);
    expect(page.repl.terminal.fed).toBe(fed);
    expect(page.screen().shows("<REPL.Bindings")).toBe(false);
    page.repl.fake.releaseTurn();
    yield* page.until(
      "the empty follow-up saved in the Sidekick pane",
      (one) =>
        sidekickIdle(one) &&
        shownChat(one).some((row) => row.includes("[S] Explored")) &&
        shownChat(one).some((row) => row.includes("↳ Ran REPL.Bindings")),
    );
    expect(page.repl.terminal.fed).toBe(fed);
    expect(page.screen().shows("<REPL.Bindings")).toBe(false);
    expect(heading("Explored")).toBe(REPL_PALETTE.muted);
    expect(shownChat(page.screen()).some((row) => row.includes("Automatic feed"))).toBe(false);
    expect(shownChat(page.screen()).filter((row) => row.includes("read it"))).toHaveLength(1);
    expect(page.repl.fake.prompts).toHaveLength(2);
    const read = yield* settledReading(page.repl);
    const responses = read.chat.flatMap((one) => (one.kind === "response" ? [one] : []));
    expect(responses).toHaveLength(2);
    expect(responses.map((one) => one.outcome.status)).toEqual(["ok", "ok"]);
    expect(responses.map((one) => one.hasOutput)).toEqual([true, false]);
    expect(responses[1]?.output).toBe("");
    expect(
      read.chat.some((one) => one.kind === "feedback" && one.response === responses[1]?.response),
    ).toBe(false);
    expect(sidekickShows(page.screen(), "Silent internal working.")).toBe(false);
    const projected = projectSidekick(read.chat);
    if (!projected.ok) {
      throw projected.error;
    }
    const saved = projected.value.turns.at(-1);
    if (saved?.reply === undefined) {
      throw new Error("this exchange saved no replied turn to address");
    }
    const slot = {
      conversation: saved.conversation,
      agent: saved.agent,
      asked: saved.asked ?? "automatic",
      title: saved.title,
      phase: "evaluating",
      sessionKey: saved.sessionKey,
      turn: saved.turn,
      output: "",
      incomplete: false,
    } as const;
    const addressed = sidekickTurnRows(projected.value, {
      ...slot,
      response: saved.reply.response,
    });
    expect(addressed).toHaveLength(projected.value.turns.length);
    expect(new Set(addressed.map((one) => one.key)).size).toBe(addressed.length);
    expect(addressed.map((one) => one.key)).toContain(
      `sidekick:${saved.conversation}:${saved.reply.response}`,
    );
    const separate = sidekickTurnRows(projected.value, {
      ...slot,
      response: `${saved.reply.response}:later`,
      turn: null,
    });
    expect(separate).toHaveLength(projected.value.turns.length + 1);
    expect(new Set(separate.map((one) => one.key)).size).toBe(separate.length);
    expect(separate.at(-1)?.key).toBe(
      `sidekick:${saved.conversation}:${saved.reply.response}:later`,
    );
  });

  it("SS7: a fresh Transcript says nothing is retained, and an unreadable chat history is refused with its reason", function* () {
    yield* scoped(function* () {
      const page = yield* useReplPage();
      expect(transcriptHas(page.screen(), "(none retained)")).toBe(true);
      for (const label of ["Entry agents", "No entry turns", "No Sidekick turns"]) {
        expect(transcriptHas(page.screen(), label)).toBe(false);
      }
      expect(page.screen().shows("No messages yet.")).toBe(true);
    });
    const host = yield* useMountedHost();
    const first = yield* useReplPage({ host });
    yield* exchange(first, "say once", "Said once.");
    const execution = yield* mountedExecution(first.repl);
    yield* finishDraft(first);
    const path = join(host.root, PAIRED_DIRECTORY, execution, SIDEKICK_FILE);
    yield* writeTextFile(path, (yield* readTextFile(path)) + "{not a record\n");
    const page = yield* useReplPage({ host, location: `xmd://repl/${execution}/entries` });
    yield* page.until(
      "the unreadable chat reason",
      (one) => one.shows("chat history holds a record this") && one.shows("cannot read (record"),
    );
    expect(page.screen().shows("Session could not be opened")).toBe(true);
    expect(page.screen().shows("Quit")).toBe(true);
    expect(composerShown(page.screen())).toBe(false);
    expect(page.screen().shows("No messages yet.")).toBe(false);
    expect(page.screen().shows("(none retained)")).toBe(false);
  });

  it("SS4: activating an older turn opens its chat read-only, and Back comes home", function* () {
    const dataRoot = yield* useTemporary("xmd-ss4-readonly-");
    const { execution, older } = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host });
      yield* twoChats(page);
      yield* compose(page, "not sent yet");
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation;
      if (id === undefined) {
        throw new Error("no saved older conversation");
      }
      yield* leaveLocation(page);
      return { execution: read.execution, older: id };
    });
    const host = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({
      host,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}`,
    });
    const reading = yield* page.until("the older chat", (one) =>
      sidekickShows(one, "[S] Older answer."),
    );
    expect(sidekickShows(reading, "Newer answer.")).toBe(false);
    assertReadOnly(reading);
    expect(host.fake.prompts).toHaveLength(0);
    expect(host.fake.ensured).toHaveLength(0);
    yield* backToCurrent(page);
    expect(composerHolds(page.screen(), "not sent yet")).toBe(true);
    expect(trayFound(page.screen(), SEND)).toBe(1);
    expect(page.screen().shows("Back to current chat")).toBe(false);
  });

  it("SS4: Ask from a document beside an older chat returns to the current chat", function* () {
    const project = yield* useTemporary("xmd-ss4-ask-");
    yield* writeTextFile(join(project, "notes.md"), "# Notes\n\nA context witness.\n");
    const host = yield* useMountedHost({ projectCwd: project, plugins: [editorPlugin] });
    const { execution, older } = yield* scoped(function* () {
      const page = yield* useReplPage({ host });
      yield* twoChats(page);
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation;
      if (id === undefined) {
        throw new Error("no saved older conversation");
      }
      yield* leaveLocation(page);
      return { execution: read.execution, older: id };
    });
    const page = yield* useReplPage({
      host,
      size: WIDE,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}&document=notes.md`,
    });
    const opened = yield* page.until(
      "the document beside the older chat",
      (one) => one.shows("A context witness.") && sidekickShows(one, "Older answer."),
    );
    assertReadOnly(opened);
    const passage = opened.locate("A context witness.");
    yield* page.drag(passage, {
      row: passage.row,
      column: passage.column + "A context witness.".length - 1,
    });
    yield* page.until("both passage actions", (one) => one.shows("Change   Ask"));
    yield* page.press("Ask", { onRow: "Change   Ask" });
    yield* page.until("the question box", (one) => one.shows("What do you want to know?"));
    yield* page.type("Why is this here?");
    host.fake.script({ reply: "<Output>It explains the release.</Output>" });
    yield* page.key("Enter");
    const answered = yield* page.until(
      "the answer in the current chat",
      (one) => sidekickShows(one, "It explains the release.") && composerFocused(one),
    );
    expect(sidekickShows(answered, "Newer answer.")).toBe(true);
    expect(sidekickShows(answered, "Older answer.")).toBe(false);
    yield* page.type("Follow-up");
    yield* page.until("typing in the composer", (one) => composerHolds(one, "Follow-up"));

    // The question chose no narrow view, so shrinking keeps the document a person went back to.
    yield* page.click(page.screen().locate("# Notes"));
    yield* page.until("the document caret", (one) => one.shows("Copy #L1"));
    yield* page.resize(NARROW);
    yield* page.until(
      "the document at narrow",
      (one) => one.size.columns === NARROW.columns && one.shows("A context witness."),
    );
    const left = decodeLocation(yield* leaveLocation(page));
    if (!left.ok) {
      throw left.error;
    }
    expect(left.value.view).toBe(undefined);
    expect(left.value.sidekick).toBe(undefined);
  });

  it("SS4: the active chat keeps its controls, and a current update leaves the reading alone", function* () {
    const host = yield* useMountedHost();
    const { execution, older } = yield* scoped(function* () {
      const page = yield* useReplPage({ host });
      yield* twoChats(page);
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation;
      if (id === undefined) {
        throw new Error("no saved older conversation");
      }
      yield* leaveLocation(page);
      return { execution: read.execution, older: id };
    });
    const client = yield* attachSidekick("xmd-ss4-active-acp-");
    const page = yield* useReplPage({
      host,
      sidekickAcp: client.path,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}`,
    });
    yield* page.until("the older chat", (one) => sidekickShows(one, "Older answer."));
    host.fake.script({ held: true, reply: "<Output>Arrived later.</Output>\n" });
    const background = yield* spawn(() => client.prompt("one more"));
    yield* host.fake.holdingTurns(1);
    const fed = page.repl.terminal.fed;
    host.fake.releaseTurn();
    yield* background;
    expect(page.repl.terminal.fed).toBe(fed);
    expect(sidekickShows(page.screen(), "Older answer.")).toBe(true);
    expect(sidekickShows(page.screen(), "Arrived later.")).toBe(false);
    expect(composerShown(page.screen())).toBe(false);
    yield* backToCurrent(page, "Arrived later.");
    expect(trayFound(page.screen(), SEND)).toBe(1);
    expect(configureLabel(page.screen())).toBe(OTHER_MOUNTED_AGENT);
  });

  it("SS4: a pending question and its partial answer survive reading an older chat", function* () {
    const host = yield* useMountedHost();
    const { execution, older, active } = yield* scoped(function* () {
      const page = yield* useReplPage({ host });
      yield* twoChats(page);
      const read = yield* settledReading(page.repl);
      const conversations = read.chat
        .filter((record) => record.kind === "conversation")
        .map((record) => record.conversation);
      if (conversations.length < 2) {
        throw new Error("expected two saved conversations");
      }
      yield* leaveLocation(page);
      return { execution: read.execution, older: conversations[0], active: conversations[1] };
    });
    const client = yield* attachSidekick("xmd-ss4-question-acp-");
    const page = yield* useReplPage({
      host,
      sidekickAcp: client.path,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}`,
    });
    yield* page.until("the older chat", (one) => sidekickShows(one, "Older answer."));
    const promptsBefore = host.fake.prompts.length;
    host.fake.script({ reply: askingReply("Approve the plan?", REVIEW_FIELDS) });
    host.fake.script({ reply: "<Output>Noted.</Output>\n" });
    const asked = yield* spawn(() => client.prompt("ask review"));
    yield* awaitedFact("the current-chat question pending", function* () {
      return (
        host.fake.prompts.length > promptsBefore &&
        (yield* settledReading(page.repl)).chat.some(
          (record) => record.kind === "control" && record.component === "Elicit",
        )
      );
    });
    for (const absent of ["Approve the plan?", FORM_SUBMIT, "Answer Sidekick"]) {
      expect(page.screen().shows(absent)).toBe(false);
    }
    expect(composerShown(page.screen())).toBe(false);
    assertReadOnly(page.screen());
    expect(sidekickShows(page.screen(), "Older answer.")).toBe(true);
    yield* draftText(page, "my entry");
    yield* backToCurrent(page);
    yield* page.until("the question notice coming home", (one) => one.shows("Answer Sidekick"));
    expect(formOpen(page.screen())).toBe(true);
    yield* openedQuestion(page);
    yield* page.key("Enter");
    yield* page.until("the partial decision", (one) => one.shows("◉ approve"));
    expect(page.screen().shows("Noted.")).toBe(false);
    expect(draftShows(page.screen(), "my entry")).toBe(true);
    yield* closeDrawer(page);
    yield* asked.halt();
    expect(yield* finishDraft(page)).toBe("my entry");

    // Typed partial values across in-process switching to an older chat: in the
    // staged workspace there is no in-process control to switch to an older chat,
    // so exercise the reducer's read-sidekick-turn -> read-current-chat boundary directly.
    const empty = projectRepl([]);
    if (!empty.ok) {
      throw empty.error;
    }
    const model = empty.value;
    const question = {
      key: "q1",
      message: "Approve the plan?",
      form: {
        title: undefined,
        description: undefined,
        condition: undefined,
        fields: [
          {
            name: "decision",
            title: "decision",
            description: undefined,
            required: true,
            minLength: undefined,
            choices: undefined,
            secret: false,
          },
        ],
      },
    };
    const live: ReplLive = {
      running: false,
      output: "",
      question: undefined,
      expansion: "playing",
      pausable: false,
      lifecycle: NO_LIFECYCLE,
      agent: NO_AGENT,
      sidekick: {
        chat: [],
        turns: [],
        busy: false,
        agent: OTHER_MOUNTED_AGENT,
        conversation: active,
        reading: active,
        current: true,
        refusal: undefined,
        requested: undefined,
        verified: undefined,
        question,
        availability: {
          chats: [older, active],
          sessions: [],
          refusal: undefined,
        },
        submits: [],
      },
    };
    const opened = reduceRepl(
      initialState(execution),
      { kind: "open-sidekick-question", question: "q1" },
      model,
      live,
    ).state;
    const typed = reduceRepl(
      opened,
      { kind: "type", text: "appr", purpose: "sidekick-answer", question: "q1", field: "decision" },
      model,
      live,
    ).state;
    expect(typed.asking?.open).toBe(true);
    expect(typed.asking?.form.values["decision"]).toBe("appr");
    const readingOlder = reduceRepl(
      typed,
      { kind: "read-sidekick-turn", conversation: older, turn: 1 },
      model,
      live,
    ).state;
    expect(readingOlder.route.sidekick).toBe(older);
    expect(readingOlder.asking?.open).toBe(true);
    expect(readingOlder.asking?.form.values["decision"]).toBe("appr");
    const returned = reduceRepl(readingOlder, { kind: "read-current-chat" }, model, live).state;
    expect(returned.route.sidekick).toBeUndefined();
    expect(returned.asking?.form.values["decision"]).toBe("appr");
  });
});

function* questionThroughKeyboard(explicit: boolean): Operation<ReplPage> {
  const page = yield* useReplPage();
  page.repl.fake.script({ reply: askingReply("Sidekick asks.", ONE_FIELD) });
  if (explicit) {
    yield* intoComposer(page);
  } else {
    yield* intoDraft(page);
    for (let press = 0; press < 4; press += 1) {
      yield* page.key("Backtab");
    }
  }
  yield* page.type("ask");
  yield* page.until("the composer reached by keyboard", (one) => composerHolds(one, "ask"));
  const screen = page.screen();
  if (draftOpen(screen)) {
    expect(draftShows(screen, "ask")).toBe(false);
  }
  yield* sendComposed(page);
  yield* page.until("the question notice", (one) => one.shows("Answer Sidekick"));
  yield* openedQuestion(page);
  yield* page.type("partial");
  yield* page.until("the partial answer", (one) => fieldShows(one, "message", "partial"));
  return page;
}

describe("Sidekick resize ownership", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("Q-P1: a form hidden by a resize does not consume Draft typing", function* () {
    const page = yield* questionThroughKeyboard(false);
    const narrow = yield* page.resize(NARROW);
    expect(formOpen(narrow)).toBe(false);
    yield* draftText(page, "ordinary");
    yield* page.until("the visible Draft taking text", (one) => draftShows(one, "ordinary"));
    yield* page.resize(WIDE);
    yield* page.until("the form returning", (one) => formOpen(one));
    expect(page.screen().shows("partialordinary")).toBe(false);
    expect(fieldShows(page.screen(), "message", "partial")).toBe(true);
    expect(page.screen().found("ordinary", DRAFT_VALUE)).toBe(1);
    expect(yield* finishDraft(page)).toBe("ordinary");
  });

  it("Q-P1: control — an explicitly selected form still edits its own field", function* () {
    const page = yield* questionThroughKeyboard(true);
    const narrow = yield* page.resize(NARROW);
    expect(formOpen(narrow)).toBe(true);
    expect(draftOpen(narrow)).toBe(false);
    yield* page.type(" more");
    yield* page.until("the visible form taking text", (one) =>
      fieldShows(one, "message", "partial more"),
    );
    yield* page.resize(WIDE);
    expect(draftOpen(page.screen())).toBe(false);
    expect(yield* finishDraft(page)).toBeUndefined();
  });

  it("CFG6: Configure offers no History launcher over it, and survives resizing", function* () {
    const page = yield* useReplPage();
    page.repl.fake.configuration(ADVERTISED);
    yield* admittedRound(page);
    yield* draftText(page, "note");
    yield* configureOpened(page);
    expect(historyCovered(page.screen())).toBe(true);
    expect(page.repl.outcome()).toBeUndefined();
    expect(page.screen().shows("Refresh")).toBe(true);
    const narrow = yield* page.resize(NARROW);
    expect(narrow.shows("Refresh")).toBe(true);
    expect(historyCovered(narrow)).toBe(true);
    yield* page.resize(WIDE);
    yield* page.until("Configure returning", (one) => one.shows("Balanced"));
    expect(historyCovered(page.screen())).toBe(true);
    yield* page.key("Escape");
    yield* configured(page);
    yield* draftText(page, "-more");
    expect(yield* finishDraft(page)).toBe("note-more");
  });
});

const LONG_FIELDS = [
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "last",
];
const LONG_FORM = LONG_FIELDS.map(
  (name) =>
    `<Form.Input name="${name}" label="${name}" help="What ${name} is for."${name === "one" ? " required" : ""} />`,
).join("");

function* scrollFormTo(page: ReplPage, label: string, direction: "up" | "down"): Operation<void> {
  for (let press = 0; press < 100 && !page.screen().shows(label); press += 1) {
    const before = page.screen().index;
    yield* page.key(direction === "down" ? "PageDown" : "PageUp");
    yield* page.until("the form scrolling", (one) => one.index > before);
  }
  expect(page.screen().shows(label)).toBe(true);
}

function atSize(page: ReplPage, size: { columns: number; rows: number }): Operation<ScreenReading> {
  return page.screen().size.columns === size.columns && page.screen().size.rows === size.rows
    ? (function* () {
        return page.screen();
      })()
    : page.resize(size);
}

describe("Sidekick drawers across every supported size", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("MQ4: the form stays inside its own pane at every size, and survives a refusal", function* () {
    const page = yield* useReplPage();
    yield* draftText(page, "mine");
    yield* pendingQuestion(page, "Fill this in.", LONG_FORM);
    yield* compose(page, "later");
    yield* page.press("Answer Sidekick");
    yield* page.until(
      "the long form opening",
      (one) => one.shows("Fill this in.") && one.shows("one  Required"),
    );
    yield* page.type("first");
    yield* page.until("the partial value", (one) => fieldShows(one, "one", "first"));
    expect(page.screen().shows("What last is for.")).toBe(false);
    expect(formOpen(page.screen())).toBe(true);
    yield* scrollFormTo(page, "What last is for.", "down");
    expect(page.screen().shows("What last is for.")).toBe(true);
    yield* scrollFormTo(page, "Fill this in.", "up");
    for (const size of PROFILES) {
      const reading = yield* atSize(page, size);
      expect(reading.shows("Fill this in.")).toBe(true);
      expect(fieldShows(reading, "one", "first")).toBe(true);
      expect(reading.occurrences(FORM_SUBMIT)).toBe(1);
      expect(reading.shows("XMD REPL")).toBe(true);
      if (size.columns > NARROW.columns) {
        expect(reading.found("mine", DRAFT_VALUE)).toBe(1);
      } else {
        expect(draftOpen(reading)).toBe(false);
      }
    }
    const refused = yield* page.resize(TOO_SMALL);
    expect(refused.shows("needs at least 72x20")).toBe(true);
    expect(refused.shows("[")).toBe(false);
    for (const size of [NARROW, WIDE]) {
      yield* page.resize(size);
      yield* page.until("the partial form returning", (one) => fieldShows(one, "one", "first"));
    }
    expect(page.screen().found("mine", DRAFT_VALUE)).toBe(1);
    yield* pressClose(page);
    yield* page.until("the question notice returning", (one) => one.shows("Answer Sidekick"));
    expect(drawerOpen(page.screen())).toBe(false);
    yield* selectPane(page, "bindings");
    for (const absent of [FORM_SUBMIT, "Answer Sidekick", "Fill this in."]) {
      expect(page.screen().shows(absent)).toBe(false);
    }
    yield* selectPane(page, "sidekick");
    expect(drawerOpen(page.screen())).toBe(false);
    expect(composerHolds(page.screen(), "later")).toBe(true);
    yield* page.press("Answer Sidekick");
    yield* page.until("the same partial form reopening", (one) => fieldShows(one, "one", "first"));
    expect(yield* finishDraft(page)).toBe("mine");
  });

  it("CFG6: Configure stays inside its pane at every size, and survives a refusal", function* () {
    const page = yield* useReplPage();
    page.repl.fake.configuration(ADVERTISED);
    yield* draftText(page, "note");
    yield* compose(page, "ask");
    yield* configureOpened(page);
    yield* chooseOffered(page, "Fast");
    for (const size of PROFILES) {
      const reading = yield* atSize(page, size);
      expect(chosen(page, "Fast")).toBe(true);
      expect(reading.shows("Refresh")).toBe(true);
      expect(reading.occurrences("Close")).toBe(1);
      expect(reading.shows("XMD REPL")).toBe(true);
      if (size.columns > NARROW.columns) {
        expect(reading.found("note", DRAFT_VALUE)).toBe(1);
      } else {
        expect(draftOpen(reading)).toBe(false);
      }
    }
    const refused = yield* page.resize(TOO_SMALL);
    expect(refused.shows("needs at least 72x20")).toBe(true);
    expect(refused.shows("Refresh")).toBe(false);
    yield* page.resize(WIDE);
    yield* page.until("Configure restoring its unapplied choice", () => chosen(page, "Fast"));
    expect(page.screen().found("note", DRAFT_VALUE)).toBe(1);
    yield* page.key("Escape");
    yield* configured(page);
    expect(composerHolds(page.screen(), "ask")).toBe(true);
    yield* page.key("Enter");
    yield* page.until("the restored opener activating", (one) => one.shows("Refresh"));
    expect(yield* finishDraft(page)).toBe("note");
  });

  it("CX4: Configure choices page without window buttons", function* () {
    const many = Array.from({ length: 64 }, (_, at) => ({
      id: `model-${at + 1}`,
      name: `Model ${at + 1}`,
    }));
    const page = yield* useReplPage();
    page.repl.fake.configuration({ model: { selected: "model-1", choices: many }, effort: {} });
    yield* page.press("scribe");
    yield* page.until("the advertised models", (one) => one.shows("Model 1"));
    for (const { size, choice } of [
      { size: WIDE, choice: 64 },
      { size: { columns: 120, rows: 30 }, choice: 63 },
    ]) {
      yield* atSize(page, size);
      expect(page.screen().found("[↑ scroll up]", { rightOf: "Close" })).toBe(0);
      expect(page.screen().found("[↓ scroll down]", { rightOf: "Close" })).toBe(0);
      expect(page.screen().found("[↑ earlier]", { rightOf: "Close" })).toBe(0);
      expect(page.screen().found("[↓ later]", { rightOf: "Close" })).toBe(0);
      expect(page.screen().shows("[↑ earlier]")).toBe(false);
      expect(page.screen().shows(`model-${choice}`)).toBe(false);
      yield* scrollDrawerTo(page, `model-${choice}`);
      yield* chooseOffered(page, `Model ${choice}`);
      expect(chosen(page, `Model ${choice}`)).toBe(true);
      for (let press = 0; press < 100 && !page.screen().shows("Model 1"); press += 1) {
        const before = page.screen().index;
        yield* page.key("PageUp");
        yield* page.until("the choices scrolling back", (one) => one.index > before);
      }
      expect(page.screen().shows("Model 1")).toBe(true);
    }
  });
});

function* pairBytes(
  root: string,
  execution: string,
): Operation<{ entries: string; sidekick: string }> {
  const directory = join(root, PAIRED_DIRECTORY, execution);
  return {
    entries: yield* readTextFile(join(directory, ENTRIES_FILE)),
    sidekick: yield* readTextFile(join(directory, SIDEKICK_FILE)),
  };
}

function* refusedLocation(host: MountedHost, location: string): Operation<string> {
  return yield* scoped(function* () {
    const page = yield* useReplPage({ host, location });
    expect(page.screen().shows("Session could not be opened")).toBe(true);
    yield* page.press("Quit");
    yield* awaited("the refused command returning", () => page.repl.outcome() !== undefined);
    const result = page.repl.outcome();
    if (result === undefined || result.ok) {
      throw new Error("this location did not refuse");
    }
    return result.error.message;
  });
}

describe("Older chats retain their identity across failure and cold opening", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("SS2: a current failure read beside an older chat leaves its items alone", function* () {
    const host = yield* useMountedHost();
    const { execution, older } = yield* scoped(function* () {
      const page = yield* useReplPage({ host });
      yield* twoChats(page, true);
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation;
      if (id === undefined) {
        throw new Error("no saved older conversation");
      }
      yield* leaveLocation(page);
      return { execution: read.execution, older: id };
    });
    const client = yield* attachSidekick("xmd-ss2-older-acp-");
    const page = yield* useReplPage({
      host,
      sidekickAcp: client.path,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}`,
    });
    yield* page.until("the older answer", (one) => sidekickShows(one, "Older answer."));
    host.fake.script({
      deltas: ["<Output>Current half.</Output>\n", "<REPL.Bindings />\n"],
      holdAfter: 1,
      stopReason: "refusal",
    });
    const background = yield* spawn(() => client.prompt("goes wrong"));
    yield* host.fake.streamingTurns(1);
    const fed = page.repl.terminal.fed;
    host.fake.releaseDeltas();
    yield* background;
    expect(page.repl.terminal.fed).toBe(fed);
    // Not drawn in the older chat being read, so the tab marks it.
    yield* page.until(
      "the current failure's mark",
      (one) => one.found("Sidekick ×", SIDEKICK_TABS) === 1,
    );
    const read = projectSidekick((yield* settledReading(page.repl)).chat);
    if (!read.ok) {
      throw read.error;
    }
    const rows = sidekickChatRows(read.value, undefined).filter(
      (one) => one.conversation === older,
    );
    expect(rows.map((one) => one.kind)).toEqual(["person", "reply", "person", "incomplete"]);
    expect(new Set(rows.map((one) => one.key)).size).toBe(rows.length);
    for (const absent of ["goes wrong", "Current half."]) {
      expect(sidekickShows(page.screen(), absent)).toBe(false);
    }
    // The older chat's own failure, said inline with what it had said.
    expect(sidekickShows(page.screen(), "× Reply failed")).toBe(true);
    expect(sidekickShows(page.screen(), "Older attempt.")).toBe(true);
    expect(chatLines(page.screen(), "[S] Older answer.").join(" ")).toContain("max_tokens");
    yield* page.press("Back to current chat");
    const current = yield* page.until(
      "the failed request in its own chat, seen",
      (one) =>
        sidekickShows(one, "goes wrong") &&
        sidekickShows(one, "× Reply failed") &&
        one.found("Sidekick ×", SIDEKICK_TABS) === 0,
    );
    expect(current.shows("Click X or press Esc")).toBe(false);
    expect(chatLines(current, "[C] goes wrong").join(" ")).toContain("refusal");
    const title = current.locate("× Reply failed");
    expect(current.rows[title.row + 1]?.slice(title.column).trim()).toBe(
      'agent prompt failed with stop reason "refusal"',
    );
    expect(current.rows[title.row + 2]?.slice(title.column).trim()).toBe("Current half.");
  });

  it("SS5: the same older chat is selected read-only, with no provider work and no writes", function* () {
    const dataRoot = yield* useTemporary("xmd-ss5-cold-");
    let root = "";
    let execution = "";
    let older = "";
    yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      root = host.root;
      const page = yield* useReplPage({ host });
      yield* twoChats(page);
      const read = yield* settledReading(page.repl);
      execution = read.execution;
      older = read.chat.find((record) => record.kind === "conversation")?.conversation ?? "";
      yield* leaveLocation(page);
    });
    const before = yield* pairBytes(root, execution);
    const location = `xmd://repl/${execution}/entries?view=sidekick&sidekick=${encodeURIComponent(older)}`;
    const cold = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({ host: cold, location });
    expect(sidekickShows(page.screen(), "Older answer.")).toBe(true);
    expect(sidekickShows(page.screen(), "Newer answer.")).toBe(false);
    assertReadOnly(page.screen());
    expect(cold.fake.created).toEqual([]);
    expect(cold.fake.ensured).toEqual([]);
    expect(cold.fake.prompts).toEqual([]);
    expect(yield* pairBytes(root, execution)).toEqual(before);
  });

  it("SS5: selecting another surface and coming back does not forget the pinned chat", function* () {
    const dataRoot = yield* useTemporary("xmd-ss5-pinned-");
    const { execution, only } = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host });
      yield* exchange(page, "only ask", "Only answer.");
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation;
      if (id === undefined) {
        throw new Error("no saved conversation");
      }
      yield* leaveLocation(page);
      return { execution: read.execution, only: id };
    });
    const host = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({
      host,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(only)}`,
    });
    yield* page.until("the explicit selection", (one) => one.shows("Back to current chat"));
    expect(composerShown(page.screen())).toBe(true);
    expect(trayFound(page.screen(), SEND)).toBe(1);
    yield* selectPane(page, "bindings");
    yield* selectPane(page, "sidekick");
    yield* page.until("the pinned chat returning", (one) => sidekickShows(one, "Only answer."));
    expect(page.screen().shows("Back to current chat")).toBe(true);
    // A route drawer opened and closed over the pinned chat.
    yield* retainBinding(page);
    yield* openBindingDrawer(page);
    yield* closeDrawer(page);
    yield* selectPane(page, "sidekick");
    expect(sidekickShows(page.screen(), "Only answer.")).toBe(true);
    expect(page.screen().shows("Back to current chat")).toBe(true);
  });

  it("SS2: a chat whose setup failed opens read-only, saying what became of it", function* () {
    const dataRoot = yield* useTemporary("xmd-ss2-setup-");
    let root = "";
    let execution = "";
    yield* scoped(function* () {
      const first = yield* useMountedHost({ dataRoot });
      root = first.root;
      const page = yield* useReplPage({ host: first });
      first.fake.configuration(ADVERTISED);
      first.fake.unavailable(OTHER_MOUNTED_AGENT, new Error("that agent will not start here"));
      yield* exchange(page, "only ask", "The only answer.");
      yield* openConfigure(page);
      yield* replaceAgent(page, OTHER_MOUNTED_AGENT);
      yield* applyConfigure(page);
      yield* page.until("the setup failure", (one) => one.shows("will not start"));
      execution = yield* mountedExecution(page.repl);
      yield* finishDraft(page);
    });
    const before = yield* pairBytes(root, execution);
    const read = projectSidekick(
      yield* readSidekickRecords(join(root, PAIRED_DIRECTORY, execution, SIDEKICK_FILE)),
    );
    if (!read.ok) {
      throw read.error;
    }
    const broken = read.value.conversations.find((one) => one.phase === "failed");
    expect(broken?.failure).toContain("will not start");
    expect(read.value.turns.filter((one) => one.conversation === broken?.id)).toEqual([]);
    if (broken === undefined) {
      throw new Error("the failed setup is missing from the history");
    }
    const cold = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({
      host: cold,
      location: `xmd://repl/${execution}/sessions?view=sidekick&right=sidekick&sidekick=${encodeURIComponent(broken.id)}`,
    });
    yield* page.until("the failed chat's status", (one) => sidekickShows(one, "Setup failed:"));
    expect(sidekickShows(page.screen(), "Setup failed: that agent will")).toBe(true);
    expect(sidekickShows(page.screen(), "The only answer.")).toBe(false);
    assertReadOnly(page.screen());
    expect([cold.fake.created, cold.fake.ensured, cold.fake.prompts]).toEqual([[], [], []]);
    expect(yield* pairBytes(root, execution)).toEqual(before);
    yield* backToCurrent(page, "The only answer.");
    expect(configureLabel(page.screen())).toBe(MOUNTED_AGENT);
    expect(yield* pairBytes(root, execution)).toEqual(before);
  });

  it("SS2: an unknown chat refuses cold before an unfinished entry could resume", function* () {
    const dataRoot = yield* useTemporary("xmd-ss2-unfinished-");
    let root = "";
    let execution = "";
    yield* scoped(function* () {
      const first = yield* useMountedHost({ dataRoot });
      root = first.root;
      const page = yield* useReplPage({ host: first });
      yield* exchange(page, "chat ask", "Chat answer.");
      first.fake.script({ held: true, reply: "ENTRY-NEVER" });
      yield* pasteDraft(
        page,
        '<Session name="planner"><Prompt text="unfinished-entry" /></Session>\n',
      );
      yield* page.key("Tab");
      yield* page.key("Tab");
      yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
      yield* page.key("Enter");
      yield* first.fake.holdingTurns(1);
      execution = yield* mountedExecution(page.repl);
    });
    const before = yield* pairBytes(root, execution);
    const cold = yield* useMountedHost({ dataRoot });
    const opened = yield* cold.repository.open(execution);
    const projected = projectRepl(yield* opened.stream.readAll());
    if (!projected.ok) {
      throw projected.error;
    }
    const unfinished = projected.value.entries.filter((entry) => !entry.settled);
    expect(unfinished).toHaveLength(1);
    expect(unfinished[0]?.source).toContain("unfinished-entry");
    expect(
      yield* refusedLocation(
        cold,
        `xmd://repl/${execution}/entries?view=sidekick&sidekick=never-held`,
      ),
    ).toContain("never-held");
    expect([cold.fake.created, cold.fake.ensured, cold.fake.prompts]).toEqual([[], [], []]);
    expect(yield* pairBytes(root, execution)).toEqual(before);
    const page = yield* useReplPage({
      host: cold,
      location: `xmd://repl/${execution}/entries?view=sidekick`,
    });
    yield* page.until("the valid location reaching its screen", (one) => one.shows("Chat answer."));
    expect(page.repl.outcome()).toBeUndefined();
  });

  it("SS2: an unknown or unselectable chat refuses cold, before anything can run", function* () {
    const dataRoot = yield* useTemporary("xmd-ss2-unselectable-");
    let root = "";
    let execution = "";
    yield* scoped(function* () {
      const first = yield* useMountedHost({ dataRoot });
      root = first.root;
      const page = yield* useReplPage({ host: first });
      yield* exchange(page, "only ask", "Only answer.");
      yield* pasteDraft(page, TWO_STEP_ENTRY);
      yield* page.key("Tab");
      yield* page.key("Tab");
      yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
      yield* page.key("Enter");
      yield* entrySettles(page, 1, "ok");
      execution = yield* mountedExecution(page.repl);
      yield* finishDraft(page);
    });
    const before = yield* pairBytes(root, execution);
    const cold = yield* useMountedHost({ dataRoot });
    const legacy = join(cold.root, "legacy-selector.jsonl");
    yield* writeTextFile(legacy, "");
    for (const scenario of [
      {
        location: `xmd://repl/${execution}/entries?view=sidekick&sidekick=never-held`,
        reason: "never-held",
      },
      {
        location: "xmd://repl/legacy-selector/entries?sidekick=anything",
        reason: "no Sidekick history",
      },
    ]) {
      expect(yield* refusedLocation(cold, scenario.location)).toContain(scenario.reason);
      expect([cold.fake.created, cold.fake.ensured, cold.fake.prompts]).toEqual([[], [], []]);
      expect(yield* pairBytes(root, execution)).toEqual(before);
      expect(yield* readTextFile(legacy)).toBe("");
    }
    expect(yield* publishedPairs(root)).toEqual([execution]);
  });
});

function* conversationChoices(page: ReplPage): Operation<string[]> {
  yield* page.press(" ▾", page.screen().size.columns <= 72 ? undefined : { onRow: "TRANSCRIPT" });
  yield* page.until("the offered conversations", (one) => one.shows("All conversations"));
  return page
    .screen()
    .rows.filter((row) => row.trimStart().startsWith("xmd:v1:"))
    .flatMap((row) => {
      const match = row.match(/xmd:v1:[a-z0-9:]+…?/);
      return match === null ? [] : [match[0]];
    });
}

function* filterChoice(page: ReplPage, choice: string): Operation<void> {
  const row = page.screen().rows.find((one) => one.trimStart().startsWith(choice));
  if (row === undefined) {
    throw new Error(`no choice for ${choice}: ${page.describe()}`);
  }
  yield* page.press(choice, { onRow: row });
  yield* page.until("the chosen filter", (one) => !one.shows("All conversations"));
}

function selectedFilter(one: ScreenReading): string | undefined {
  return one.rows.find((row) => row.includes(" ▾"))?.match(/xmd:v1:[a-z0-9:]+…?/)?.[0];
}
function promptEntry(text: string): string {
  return `<Session name="planner"><Prompt text="${text}" /></Session>\n`;
}

function* sessionsSurfaceRows(
  state: ReplState,
  model: ReplModel,
  live: ReplLive,
): Operation<readonly { readonly key: string; readonly label: string }[]> {
  const view = viewFor(state, model, live, WIDE);
  if (!view.ok) {
    throw view.error;
  }
  return yield* scoped(function* () {
    const renderer = yield* useMeasuringRenderer(WIDE);
    const context = yield* committedContext(renderer, view.value);
    const presented = presentationFor(view.value, context);
    const rows: Array<{ readonly key: string; readonly label: string }> = [];
    const walk = (node: (typeof presented.descriptions)[number]): void => {
      const read = readDescription(node);
      const named = fields(read.input);
      const label = named?.["label"] ?? named?.["text"];
      rows.push({ key: read.key, label: typeof label === "string" ? label : "" });
      for (const child of read.children ?? []) {
        walk(child);
      }
    };
    for (const node of presented.descriptions) {
      walk(node);
    }
    return rows;
  });
}
function* appendBoundary(stopped: boolean): Operation<void> {
  const dataRoot = yield* useTemporary("xmd-ss3-boundary-");
  const operations = operationGate();
  let execution = "";
  let observed = "";
  yield* scoped(function* () {
    const host = yield* useMountedHost({ dataRoot, operations });
    const page = yield* useReplPage({ host });
    page.repl.fake.script({ reply: "<Output>Never saved.</Output>\n", turnId: "sk-turn-stop" });
    const hold = operations.holdNext((path, record) => {
      if (!path.endsWith(SIDEKICK_FILE) || !record.includes("agent_prompt")) {
        return false;
      }
      observed = /xmd:v1:[0-9a-f:]+/.exec(record)?.[0] ?? "";
      return true;
    });
    yield* compose(page, "stop me");
    yield* sendComposed(page);
    yield* hold.started();
    expect(observed).not.toBe("");
    expect(hold.holding).toBe(true);
    const heldReading = yield* settledReading(page.repl);
    const heldChat = projectSidekick(heldReading.chat);
    if (!heldChat.ok) {
      throw heldChat.error;
    }
    const activeChat = heldChat.value.active ?? "chat-1";
    const liveWhileHeld: ReplLive = {
      running: false,
      output: "",
      question: undefined,
      expansion: "playing",
      pausable: false,
      lifecycle: NO_LIFECYCLE,
      agent: NO_AGENT,
      sidekick: {
        chat: sidekickChatRows(heldChat.value, undefined),
        turns: sidekickTurnRows(heldChat.value, {
          conversation: activeChat,
          agent: MOUNTED_AGENT,
          asked: "person",
          title: "stop me",
          phase: "generating",
          response: "response:live:1",
          sessionKey: observed,
          turn: null,
          output: "",
          incomplete: false,
        }),
        busy: true,
        agent: MOUNTED_AGENT,
        conversation: activeChat,
        reading: activeChat,
        current: true,
        refusal: undefined,
        requested: undefined,
        verified: undefined,
        question: undefined,
        availability: {
          chats: [activeChat],
          sessions: [observed],
          refusal: undefined,
        },
        submits: [],
      },
    };
    const sessionsState = reduceRepl(
      initialState(heldReading.execution),
      { kind: "select-surface", surface: "sessions" },
      heldReading.model,
      liveWhileHeld,
    ).state;
    const filteredState = reduceRepl(
      sessionsState,
      { kind: "select-session", session: observed },
      heldReading.model,
      liveWhileHeld,
    ).state;
    expect(filteredState.route.session).toBe(observed);
    const filteredRows = yield* sessionsSurfaceRows(
      filteredState,
      heldReading.model,
      liveWhileHeld,
    );
    expect(filteredRows.some((row) => row.key === `sessions:conversation:${observed}`)).toBe(true);
    expect(filteredRows.some((row) => row.label.includes("All conversations (filtered)"))).toBe(
      true,
    );
    expect(filteredRows.some((row) => row.label.includes("stop me"))).toBe(true);
    if (stopped) {
      yield* stopSidekick(page);
      yield* awaited("the operation abandoning its append", () => hold.abandoned);
      expect(hold.holding).toBe(false);
    } else {
      hold.release();
      yield* page.until(
        "the released turn completed",
        (one) => sidekickShows(one, "Never saved.") && sidekickIdle(one),
      );
    }
    expect(
      operations.appended.some(
        (one) => one.path.endsWith(SIDEKICK_FILE) && one.record.includes("agent_prompt"),
      ),
    ).toBe(!stopped);
    const saved = yield* settledReading(page.repl);
    expect(personMessages(saved.chat)).toEqual(["stop me"]);
    expect(
      saved.chat.filter((one) => one.kind === "event" && one.event.includes("agent_prompt")),
    ).toHaveLength(stopped ? 0 : 1);
    const projected = projectSidekick(saved.chat);
    if (!projected.ok) {
      throw projected.error;
    }
    expect(projected.value.turns).toHaveLength(stopped ? 0 : 1);
    execution = yield* mountedExecution(page.repl);
    yield* finishDraft(page);
  });
  const cold = yield* useMountedHost({ dataRoot });
  const location = `xmd://repl/${execution}/sessions?session=${encodeURIComponent(observed)}`;
  if (stopped) {
    expect(yield* refusedLocation(cold, location)).toContain(observed);
  } else {
    const page = yield* useReplPage({ host: cold, location });
    expect(sidekickShows(page.screen(), "Never saved.")).toBe(true);
  }
  expect(cold.fake.created).toEqual([]);
  expect(cold.fake.prompts).toEqual([]);
}

describe("Sidekick original provider membership and cancelled append", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("SS3: Stop before the canonical append leaves the key local and nothing saved", function* () {
    yield* appendBoundary(true);
  });
  it("SS3: control — released rather than stopped, that boundary saves its turn", function* () {
    yield* appendBoundary(false);
  });
  it("SS3: each owner's provider key is one choice of its own, and filters to that owner's row", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "ENTRY-REPLY" });
    page.repl.fake.script({ reply: "<Output>Shared answer.</Output>\n", turnId: "sk-turn-1" });
    yield* pasteDraft(page, promptEntry("entry-ask"));
    yield* page.key("Tab");
    yield* page.key("Tab");
    yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
    yield* page.key("Enter");
    yield* page.until("the entry turn recorded", (one) => transcriptHas(one, "ENTRY-REPLY"));
    yield* compose(page, "chat ask");
    yield* sendComposed(page);
    yield* page.until(
      "the chat turn saved",
      (one) => sidekickShows(one, "Shared answer.") && sidekickIdle(one),
    );
    yield* page.resize(NARROW);
    yield* page.press("Sessions");
    yield* page.until("the full Transcript outlet", (one) => one.shows("Transcript"));
    expect(page.screen().shows("entry-ask")).toBe(true);
    expect(page.screen().shows("chat ask")).toBe(false);
    yield* page.press("Sessions", { within: { top: 2, bottom: 3, left: 0, right: 48 } });
    yield* page.until("the Round participant", (one) => one.shows(" · planner"));
    yield* page.press(" · planner");
    yield* page.until("the named Transcript filter", (one) => one.shows("Clear"));
    expect(page.screen().shows("entry-ask")).toBe(true);
    yield* page.press("Clear");
    yield* page.until("filter cleared", (one) => !one.shows("Clear"));
  });

  it("SS3: a live key filters its own unsaved row on the Sessions surface, and survives the cycle ending", function* () {
    const gate = appendGate();
    const host = yield* useMountedHost({ gate });
    const page = yield* useReplPage({ host });
    page.repl.fake.script({ reply: "<Output>Said it.</Output>\n", turnId: "sk-turn-1" });
    let observed = "";
    const hold = gate.holdNext((path, record) => {
      if (!path.endsWith(SIDEKICK_FILE) || !record.includes("agent_prompt")) {
        return false;
      }
      observed = /xmd:v1:[0-9a-f:]+/.exec(record)?.[0] ?? "";
      return true;
    });
    try {
      yield* compose(page, "say it");
      yield* sendComposed(page);
      yield* hold.started();
      expect(observed).not.toBe("");
      const heldReading = yield* settledReading(page.repl);
      expect(personMessages(heldReading.chat)).toEqual(["say it"]);
      const heldChat = projectSidekick(heldReading.chat);
      if (!heldChat.ok) {
        throw heldChat.error;
      }
      const activeChat = heldChat.value.active ?? "chat-1";
      const liveWhileHeld: ReplLive = {
        running: false,
        output: "",
        question: undefined,
        expansion: "playing",
        pausable: false,
        lifecycle: NO_LIFECYCLE,
        agent: NO_AGENT,
        sidekick: {
          chat: sidekickChatRows(heldChat.value, undefined),
          turns: sidekickTurnRows(heldChat.value, {
            conversation: activeChat,
            agent: MOUNTED_AGENT,
            asked: "person",
            title: "say it",
            phase: "generating",
            response: "response:live:1",
            sessionKey: observed,
            turn: null,
            output: "",
            incomplete: false,
          }),
          busy: true,
          agent: MOUNTED_AGENT,
          conversation: activeChat,
          reading: activeChat,
          current: true,
          refusal: undefined,
          requested: undefined,
          verified: undefined,
          question: undefined,
          availability: {
            chats: [activeChat],
            sessions: [observed],
            refusal: undefined,
          },
          submits: [],
        },
      };
      const sessionsState = reduceRepl(
        initialState(heldReading.execution),
        { kind: "select-surface", surface: "sessions" },
        heldReading.model,
        liveWhileHeld,
      ).state;
      const filteredState = reduceRepl(
        sessionsState,
        { kind: "select-session", session: observed },
        heldReading.model,
        liveWhileHeld,
      ).state;
      expect(filteredState.route.session).toBe(observed);
      const beforeRows = yield* sessionsSurfaceRows(
        filteredState,
        heldReading.model,
        liveWhileHeld,
      );
      expect(beforeRows.some((row) => row.key === `sessions:conversation:${observed}`)).toBe(true);
      expect(beforeRows.some((row) => row.label.includes("All conversations (filtered)"))).toBe(
        true,
      );
      expect(beforeRows.some((row) => row.label.includes("say it"))).toBe(true);
      hold.release();
      yield* stopSidekick(page);
      yield* page.until("idle after the saved append", sidekickIdle);
      const afterReading = yield* settledReading(page.repl);
      const afterChat = projectSidekick(afterReading.chat);
      if (!afterChat.ok) {
        throw afterChat.error;
      }
      const liveAfter: ReplLive = {
        ...liveWhileHeld,
        sidekick: {
          ...liveWhileHeld.sidekick!,
          busy: false,
          chat: sidekickChatRows(afterChat.value, undefined),
          turns: sidekickTurnRows(afterChat.value, undefined),
        },
      };
      const afterRows = yield* sessionsSurfaceRows(filteredState, afterReading.model, liveAfter);
      expect(filteredState.route.session).toBe(observed);
      expect(afterRows.some((row) => row.key === `sessions:conversation:${observed}`)).toBe(true);
      expect(afterRows.some((row) => row.label.includes("All conversations (filtered)"))).toBe(
        true,
      );
      expect(afterRows.some((row) => row.label.includes("say it"))).toBe(true);
      expect(sidekickShows(page.screen(), "say it")).toBe(true);
    } finally {
      hold.release();
    }
  });

  it("SS3: a Sidekick key is selectable at an entry checkpoint that precedes it", function* () {
    const dataRoot = yield* useTemporary("xmd-ss3-prefix-");
    let execution = "";
    let marker = "";
    let entryKey = "";
    let chatKey = "";
    yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host });
      yield* pasteDraft(page, TWO_STEP_ENTRY);
      yield* page.key("Tab");
      yield* page.key("Tab");
      yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
      yield* page.key("Enter");
      yield* entrySettles(page, 1, "ok");
      const first = yield* settledReading(page.repl);
      marker = first.model.checkpoints.at(-1)?.marker ?? "";
      expect(marker).not.toBe("");
      page.repl.fake.script({ reply: "ENTRY-REPLY" });
      page.repl.fake.script({ reply: "<Output>Chat answer.</Output>\n" });
      yield* pasteDraft(page, promptEntry("later-entry"));
      yield* page.key("Tab");
      yield* page.key("Tab");
      yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
      yield* page.key("Enter");
      yield* page.until("the second entry recorded", (one) =>
        settledTranscriptHas(one, "[A] later-entry"),
      );
      yield* compose(page, "chat ask");
      yield* sendComposed(page);
      yield* page.until(
        "the chat idle",
        (one) => chatHas(one, "Chat answer.") && sidekickIdle(one),
      );
      execution = yield* mountedExecution(page.repl);
      const read = yield* settledReading(page.repl);
      entryKey = read.model.turns.map((one) => one.sessionKey).find((one) => one.length > 0) ?? "";
      const chat = projectSidekick(read.chat);
      if (!chat.ok) {
        throw chat.error;
      }
      chatKey =
        chat.value.turns.map((one) => one.sessionKey).find((one) => one !== undefined) ?? "";
      expect(entryKey).not.toBe("");
      expect(chatKey).not.toBe("");
      expect(entryKey).not.toBe(chatKey);
      yield* finishDraft(page);
    });
    const cold = yield* useMountedHost({ dataRoot });
    const prefix = `xmd://repl/${execution}/sessions?at=${encodeURIComponent(marker)}&inspect&session=`;
    yield* scoped(function* () {
      const page = yield* useReplPage({
        host: cold,
        location: prefix + encodeURIComponent(chatKey),
      });
      expect(sidekickShows(page.screen(), "Chat answer.")).toBe(true);
      expect(transcriptHas(page.screen(), "later-")).toBe(false);
      yield* finishDraft(page);
    });
    const refusal = yield* refusedLocation(cold, prefix + encodeURIComponent(entryKey));
    expect(refusal).toContain(entryKey);
    expect(refusal).toContain("had started at this history position");
  });
});

/** The composer's drawn value rows, read from the column the anchor starts at. */
function composerRows(one: ScreenReading, anchor?: string): string[] {
  const box = one.composer;
  if (box === undefined) {
    throw new Error(`the Sidekick composer is not drawn. rows=${JSON.stringify(one.rows)}`);
  }
  const edge = anchor === undefined ? box.left : one.locate(anchor, COMPOSER_VALUE).column;
  return one.rows.slice(box.top, box.bottom).map((row) => row.slice(edge, box.right).trimEnd());
}

function* composerPaste(
  page: ReplPage,
  text: string,
  visible = (text.split("\n").at(-1) ?? "").split(/\s+/).at(-1) ?? "",
): Operation<void> {
  const index = page.screen().index;
  yield* page.type(text);
  yield* page.until(
    "the composer's newest line",
    (one) => one.index > index && one.found(visible, COMPOSER_VALUE) > 0,
  );
}

function* populateChat(page: ReplPage, count: number, prefix = "SAID"): Operation<void> {
  for (let number = 1; number <= count; number += 1) {
    yield* exchange(page, `ask-${number}`, `${prefix}-${number}`);
  }
}

describe("Sidekick original multiline composer ownership", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("MC5: the value wraps into rows of its own, and the chat gives them room", function* () {
    const page = yield* useReplPage();
    yield* populateChat(page, 10);
    yield* intoComposer(page);
    expect(composerRows(page.screen())).toHaveLength(3);
    yield* composerPaste(page, "a question whose words have to wrap onto another row of the pane");
    const wrapped = composerRows(page.screen(), "a question");
    expect(wrapped.filter(Boolean).length).toBeGreaterThan(1);
    expect(wrapped.join(" ")).toContain("a question whose words");
    expect(wrapped.join(" ")).toContain("another row of the pane");
    yield* composerPaste(page, "\nx\n\né́ 広い", "い");
    const pasted = composerRows(page.screen(), "a question");
    expect(pasted.length).toBeGreaterThan(wrapped.length);
    expect(pasted).toContain("x");
    expect(pasted).toContain("");
    expect(pasted.join(" ")).toContain("広");
    expect(pasted.join(" ")).toContain("い");
    expect(chatHas(page.screen(), "SAID-10")).toBe(true);
    expect(composerShown(page.screen())).toBe(true);
    // The History row keeps its place, and so does the way to the exit.
    expect(page.screen().rows.at(-1)?.trim()).toBe("");
    expect(page.screen().rows[0]).toContain("XMD REPL");
    expect(trayFound(page.screen(), SEND)).toBe(1);
    for (let i = 0; i < 12; i += 1) {
      yield* page.key("Backspace");
    }
    yield* page.until("the value shrinking", (one) => composerRows(one).length < pasted.length);
    expect(yield* finishDraft(page)).toBeUndefined();
  });

  it("MC6: six rows at most, and Send carries the original text once", function* () {
    const gate = appendGate();
    const page = yield* useReplPage({ gate });
    page.repl.fake.script({ reply: "<Output>Understood.</Output>\n" });
    yield* intoComposer(page);
    const text = Array.from({ length: 9 }, (_, i) => `LINE-${i + 1}`).join("\n");
    yield* composerPaste(page, text);
    const shown = composerRows(page.screen(), "LINE-9");
    expect(shown).toHaveLength(6);
    expect(shown.at(-1)).toBe("LINE-9");
    expect(shown).not.toContain("LINE-1");
    const hold = gate.holdNext(
      (path, record) => path.endsWith(SIDEKICK_FILE) && record.includes('"kind":"message"'),
    );
    try {
      yield* sendComposed(page);
      yield* hold.started();
      yield* composerPaste(page, "NEWER-1\nNEWER-2\nNEWER-3");
      const newer = composerRows(
        page.screen(),
        page.screen().shows("NEWER-3") ? "NEWER-3" : "while busy",
      );
      expect(newer.length).toBeGreaterThan(1);
      hold.release();
      yield* page.until("the acknowledged multiline message", (one) => chatHas(one, "Understood."));
      expect(personMessages((yield* settledReading(page.repl)).chat)).toEqual([text]);
      expect(page.repl.fake.prompts).toHaveLength(1);
      expect(page.repl.fake.prompts[0]).toContain("LINE-1");
      expect(page.repl.fake.prompts[0]).toContain("LINE-9");
      expect(page.repl.fake.prompts[0]).not.toContain("NEWER-1");
      expect(
        composerRows(page.screen(), page.screen().shows("NEWER-3") ? "NEWER-3" : "while busy"),
      ).toEqual(newer);
    } finally {
      hold.release();
    }
  });

  it("MC6: control — an acknowledged Send restores three rows with the placeholder", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "<Output>Done.</Output>\n" });
    yield* intoComposer(page);
    yield* composerPaste(page, "one\ntwo\nthree");
    expect(composerRows(page.screen(), "one")).toEqual(["one", "two", "three"]);
    yield* sendComposed(page);
    yield* page.until("the value acknowledged", (one) => chatHas(one, "Done."));
    expect(composerRows(page.screen())).toHaveLength(3);
    expect(composerRows(page.screen())[0]).toContain(PLACEHOLDER);
    expect(personMessages((yield* settledReading(page.repl)).chat)).toEqual(["one\ntwo\nthree"]);
  });

  it("MC7: the value, its focus and its height survive every size and a held turn", function* () {
    const page = yield* useReplPage();
    yield* populateChat(page, 8);
    yield* intoComposer(page);
    const original = Array.from({ length: 8 }, (_, i) => `ROW-${i + 1}`).join("\n");
    yield* composerPaste(page, original);
    expect(composerRows(page.screen())).toHaveLength(6);
    for (const size of [{ columns: 120, rows: 30 }, NARROW]) {
      yield* page.resize(size);
      expect(composerRows(page.screen()).join("\n")).toContain("ROW-8");
      expect(composerRows(page.screen()).length).toBeLessThanOrEqual(6);
      expect(trayFound(page.screen(), SEND)).toBe(1);
      expect(chatHas(page.screen(), "SAID-8")).toBe(true);
    }
    const refused = yield* page.resize(TOO_SMALL);
    expect(refused.shows("72x20")).toBe(true);
    expect(trayFound(refused, SEND) > 0).toBe(false);
    yield* page.resize(WIDE);
    expect(composerRows(page.screen())).toHaveLength(6);
    yield* selectPane(page, "bindings");
    yield* selectPane(page, "sidekick");
    expect(composerRows(page.screen()).join("\n")).toContain("ROW-8");
    page.repl.fake.script({ held: true, reply: "<Output>Held answer.</Output>\n" });
    yield* intoComposer(page);
    yield* composerPaste(page, "go");
    yield* sendComposed(page);
    yield* page.repl.fake.holdingTurns(1);
    yield* composerPaste(page, "while busy\nline two");
    const newer = composerRows(
      page.screen(),
      page.screen().shows("NEWER-3") ? "NEWER-3" : "while busy",
    );
    page.repl.fake.releaseTurn();
    yield* page.until("the held reply arriving", (one) => chatHas(one, "Held answer."));
    expect(
      composerRows(page.screen(), page.screen().shows("NEWER-3") ? "NEWER-3" : "while busy"),
    ).toEqual(newer);
    expect(page.repl.fake.prompts).toHaveLength(9);
    expect(page.repl.fake.prompts[8]).not.toContain("while busy");
    expect(yield* finishDraft(page)).toBeUndefined();
  });
});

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

const HI_FIRST = "<Output>the first entry</Output>";
const HI_SECOND = "<Output>the second entry</Output>";
const HI_THIRD = "<Output>the third entry</Output>";
const HI_FAILING = '```js eval\nthrow new Error("the third entry failed");\n```';

function* entryRun(page: ReplPage, source: string, ordinal: number): Operation<void> {
  yield* pasteDraft(page, source);
  yield* page.key("Tab");
  yield* page.key("Tab");
  yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
  yield* page.key("Enter");
  yield* entrySettles(page, ordinal, "ok");
}

/**
 * Leave the command, and name the first entry's recorded outcome as the frozen
 * position a saved location reopens at: the retained marker this journal holds.
 */
function* firstOutcomeLocation(page: ReplPage): Operation<string> {
  const read = yield* settledReading(page.repl);
  const outcome = read.model.entries[0]?.checkpoints.at(-1);
  if (outcome?.kind !== "terminal") {
    throw new Error("the first entry retained no recorded outcome");
  }
  const left = decodeLocation(yield* leaveLocation(page));
  if (!left.ok) {
    throw left.error;
  }
  return encodeLocation({
    ...left.value,
    surface: "entries",
    scopes: ["entry-1"],
    at: outcome.marker,
    inspect: true,
  });
}

function* leaveLocation(page: ReplPage): Operation<string> {
  page.repl.terminal.end();
  yield* awaited("the command returning its location", () => page.repl.outcome() !== undefined);
  const result = page.repl.outcome();
  if (result === undefined || !result.ok) {
    throw new Error("the command returned no successful location");
  }
  return result.value.location;
}

function* recordedReceipt(page: ReplPage, said: string): Operation<void> {
  yield* awaitedFact(`the saved receipt ${said}`, function* () {
    return (yield* settledReading(page.repl)).chat.some(
      (one) => one.kind === "feedback" && one.text.includes(said),
    );
  });
}

function submitIntent(chat: readonly SidekickRecord[]) {
  for (const one of [...chat].reverse()) {
    if (one.kind === "control" && one.submit !== undefined) {
      return one.submit;
    }
  }
  throw new Error("no Submit intent was retained");
}

function* historicalSubmit(historical: boolean, failed: boolean): Operation<void> {
  const dataRoot = yield* useTemporary("xmd-hi-submit-");
  const location = yield* scoped(function* () {
    const page = yield* useReplPage({ dataRoot });
    yield* entryRun(page, HI_FIRST, 1);
    yield* entryRun(page, HI_SECOND, 2);
    return historical ? yield* firstOutcomeLocation(page) : yield* leaveLocation(page);
  });
  const page = yield* useReplPage({ dataRoot, location });
  if (historical) {
    yield* page.until("the first entry's outcome frozen", (one) => readsHistoryPosition(one));
    yield* pressLive(page);
    yield* page.until("the acknowledged head", (one) => !readsHistoryPosition(one));
  }
  const source = failed ? HI_FAILING : HI_THIRD;
  page.repl.fake.script({ reply: submitting(source) });
  yield* compose(page, "run one more");
  yield* sendComposed(page);
  yield* entrySettles(page, 3, failed ? "err" : "ok");
  const receipt = `Entry entry-3 ${failed ? "failed" : "completed"}.`;
  yield* recordedReceipt(page, receipt);
  const read = yield* settledReading(page.repl);
  expect(read.model.entries.map((one) => one.key)).toEqual(["entry-1", "entry-2", "entry-3"]);
  expect(read.model.entries.map((one) => one.terminal?.status)).toEqual([
    "ok",
    "ok",
    failed ? "err" : "ok",
  ]);
  expect(read.model.entries[2]?.source).toBe(source);
  const intent = submitIntent(read.chat);
  expect([intent.entry, intent.ordinal, intent.source]).toEqual(["entry-3", 2, source]);
  const feedback = read.chat
    .flatMap((one) => (one.kind === "feedback" ? [one.text] : []))
    .join("\n");
  expect(feedback).toContain(receipt);
  expect(feedback).toContain(
    failed
      ? "Inspect its saved evidence with <REPL.Entry.Journal entry={3} />."
      : "Read what it printed with <REPL.Entry.Output entry={3} />.",
  );
  expect(feedback).not.toContain("entry={1}");
  expect(feedback).not.toContain("entry={2}");
  if (failed) {
    expect(feedback).toContain("It failed:");
  }
}

describe("Sidekick original acknowledged history submission identity", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const arm of [
    { name: "opened at the first entry", historical: true },
    { name: "control: opened at the head", historical: false },
  ]) {
    it(`HI1: ${arm.name}, a reply's Submit names the entry it actually ran`, function* () {
      yield* historicalSubmit(arm.historical, false);
    });
  }
  it("HI2: a failed entry's intent, receipt and read target all name that entry", function* () {
    yield* historicalSubmit(true, true);
  });
  it("HI2b: a failure released while an earlier position is selected still names its own entry", function* () {
    const gate = appendGate();
    const page = yield* useReplPage({ gate });
    yield* entryRun(page, HI_FIRST, 1);
    yield* entryRun(page, HI_SECOND, 2);
    const hold = gate.holdNext(
      (path, record) => path.endsWith(ENTRIES_FILE) && record.includes('"type":"close"'),
    );
    try {
      page.repl.fake.script({ reply: submitting(HI_FAILING) });
      page.repl.fake.script({ reply: "<Output>Noted.</Output>\n" });
      yield* compose(page, "run one that fails");
      yield* sendComposed(page);
      yield* hold.started();
      // The earlier position a person selects in a running session: Round 1,
      // read from its number, with the newest number leading back.
      yield* chooseInlineRound(page, 1);
      hold.release();
      yield* page.until("the failure's followup", (one) => sidekickShows(one, "Noted."));
      expect(newestNumber(page.screen())).toBe(3);
      const read = yield* settledReading(page.repl);
      expect(read.model.entries.map((one) => one.key)).toEqual(["entry-1", "entry-2", "entry-3"]);
      expect(read.model.entries[2]?.terminal?.status).toBe("err");
      expect(submitIntent(read.chat).entry).toBe("entry-3");
      const feedback = read.chat
        .flatMap((one) => (one.kind === "feedback" ? [one.text] : []))
        .join("\n");
      expect(feedback).toContain("Entry entry-3 failed.");
      expect(feedback).toContain(
        "Inspect its saved evidence with <REPL.Entry.Journal entry={3} />.",
      );
      expect(feedback).not.toContain("entry={1}");
      expect(feedback).not.toContain("entry={2}");
      expect(
        renderReceipt({
          entry: "entry-3",
          status: "failed",
          failure: "the third entry failed",
          read: "<REPL.Entry.Journal entry={3} />",
        }),
      ).toContain("Inspect its saved evidence with <REPL.Entry.Journal entry={3} />.");
    } finally {
      hold.release();
    }
  });
  it("HI3: frozen, Run establishes nothing; live, it admits the next entry", function* () {
    const dataRoot = yield* useTemporary("xmd-hi-person-");
    const location = yield* scoped(function* () {
      const page = yield* useReplPage({ dataRoot });
      yield* entryRun(page, HI_FIRST, 1);
      yield* entryRun(page, HI_SECOND, 2);
      return yield* firstOutcomeLocation(page);
    });
    const page = yield* useReplPage({ dataRoot, location });
    yield* page.until("the first entry's outcome frozen", (one) => readsHistoryPosition(one));
    yield* intoDraft(page);
    yield* page.type(HI_THIRD);
    yield* page.until("the frozen Draft holding its source", (one) => draftShows(one, HI_THIRD));
    yield* page.press("Submit", { onRow: "Discard" });
    const frozen = yield* page.until("the frozen Run refusal", (one) =>
      one.shows("× this view is frozen at an earlier history"),
    );
    expect(readsHistoryPosition(frozen)).toBe(true);
    expect(frozen.locate("× this view").row).toBe(frozen.locate("Discard").row - 1);
    // At 160 columns the Round notice ends before the recovery advice.
    yield* page.resize({ columns: 240, rows: 36 });
    yield* page.until("the full frozen Run refusal", (one) =>
      one.shows(
        "× this view is frozen at an earlier history position. Return to the live head to submit.",
      ),
    );
    expect((yield* settledReading(page.repl)).model.entries).toHaveLength(2);
    expect(draftShows(page.screen(), HI_THIRD)).toBe(true);
    yield* pressLive(page);
    yield* page.until(
      "the live head restored with its draft",
      (one) => !readsHistoryPosition(one) && draftOpen(one) && draftShows(one, HI_THIRD),
    );
    yield* page.press("Submit", { onRow: "Discard" });
    yield* entrySettles(page, 3, "ok");
    expect(draftOpen(page.screen())).toBe(false);
    const read = yield* settledReading(page.repl);
    expect(read.model.entries.map((one) => one.key)).toEqual(["entry-1", "entry-2", "entry-3"]);
    expect(read.model.entries[2]?.source).toBe(HI_THIRD);
  });
});

function* chatWheel(page: ReplPage, direction: "up" | "down"): Operation<void> {
  const one = page.screen();
  const composer = composerShown(one) ? composerAt(one) : one.locate("Back to current chat");
  yield* page.wheel(direction, {
    column: composer.column,
    row: composer.row - 3,
  });
}
function shownChat(one: ScreenReading): string[] {
  const pane = paneLines(one);
  const anchor = pane
    .flatMap((row) =>
      [...row.matchAll(/\[[US]\] /g)].map((match) => row.slice(match.index).trimEnd()),
    )
    .find((label) => pane.filter((row) => row.includes(label)).length === 1);
  if (anchor === undefined) {
    throw new Error(`no visible chat item: ${one.rows.join("\n")}`);
  }
  return chatLines(one, anchor);
}
function* chatScroll(
  page: ReplPage,
  direction: "up" | "down",
  until: (one: ScreenReading) => boolean,
): Operation<void> {
  for (let press = 0; press < 150 && !until(page.screen()); press += 1) {
    const index = page.screen().index;
    yield* chatWheel(page, direction);
    yield* page.until("the chat's new reading", (one) => one.index > index);
  }
  expect(until(page.screen())).toBe(true);
}
function savedResponseProgress(
  page: ReplPage,
  chat: readonly SidekickRecord[] | undefined,
): string {
  let screen: ScreenReading | undefined;
  try {
    screen = page.screen();
  } catch {
    screen = undefined;
  }
  const ui =
    screen === undefined
      ? "screen=none"
      : `composer=${composerShown(screen)} focused=${composerFocused(screen)} ` +
        `send=${trayFound(screen, SEND)} enqueue=${trayFound(screen, ENQUEUE)} ` +
        `stop=${trayFound(screen, STOP)} idle=${sidekickIdle(screen)}`;
  const prefix =
    `fed=${page.repl.terminal.fed} drawn=${page.repl.terminal.drawn} ${ui} ` +
    `ended=${page.repl.outcome() !== undefined} ` +
    `ensured=${page.repl.fake.ensured.length} prompts=${page.repl.fake.prompts.length} ` +
    `cancels=${page.repl.fake.cancels}`;
  if (chat === undefined) {
    return `${prefix} chat=unread`;
  }
  let messages = 0;
  let controls = 0;
  let controlOutcomes = 0;
  let feedback = 0;
  let acceptedFeedback = 0;
  const responseStates: string[] = [];
  for (const record of chat) {
    if (record.kind === "message") {
      messages += 1;
    } else if (record.kind === "control") {
      controls += 1;
    } else if (record.kind === "control-outcome") {
      controlOutcomes += 1;
    } else if (record.kind === "feedback") {
      feedback += 1;
      if (record.turn !== null) {
        acceptedFeedback += 1;
      }
    } else if (record.kind === "response") {
      responseStates.push(`${record.outcome.status}:${record.hasOutput ? "out" : "silent"}`);
    }
  }
  const outcomes = responseStates.slice(-4).join(",") || "none";
  const tailKinds =
    chat
      .slice(-6)
      .map((record) => record.kind)
      .join(",") || "none";
  return (
    `${prefix} records=${chat.length} messages=${messages} ` +
    `responses=${responseStates.length}(${outcomes}) ` +
    `controls=${controls}/${controlOutcomes} ` +
    `feedback=${feedback}(accepted=${acceptedFeedback}) ` +
    `tailKinds=${tailKinds}`
  );
}
function* savedResponses(page: ReplPage, count: number): Operation<void> {
  let latestChat: readonly SidekickRecord[] | undefined;
  try {
    yield* awaitedFact(`${count} saved responses`, function* () {
      const read = yield* settledReading(page.repl);
      latestChat = read.chat;
      return read.chat.filter((one) => one.kind === "response").length >= count;
    });
  } catch (caught) {
    if (
      caught instanceof Error &&
      caught.message.startsWith(`${count} saved responses never happened within `)
    ) {
      const originalMessage = caught.message;
      const originalStack = caught.stack;
      caught.message = `${originalMessage} [${savedResponseProgress(page, latestChat)}]`;
      if (originalStack !== undefined && originalStack.includes(originalMessage)) {
        caught.stack = originalStack.replace(originalMessage, caught.message);
      }
    }
    throw caught;
  }
  yield* page.until("the saved cycle idle", sidekickIdle);
}
function* reachTurn(
  page: ReplPage,
  label: string,
  direction: "up" | "down" = "down",
): Operation<void> {
  if (!transcriptHas(page.screen(), label)) {
    yield* atSize(page, NARROW);
    yield* page.press("Sessions");
    yield* page.until(
      "the Sessions outlet",
      (one) => one.shows("All sessions") || one.shows("All sessions ▾"),
    );
    for (let press = 0; press < 150 && !transcriptHas(page.screen(), label); press += 1) {
      const index = page.screen().index;
      yield* page.wheel(direction, { column: 2, row: page.screen().locate("Sessions").row + 3 });
      yield* page.until("the Transcript's next rows", (one) => one.index > index);
    }
  }
  yield* chooseTurn(page, label);
  yield* page.until("the selected chat opening", (one) => one.shows("Back to current chat"));
  yield* atSize(page, WIDE);
}
function* twoOverflowingChats(page: ReplPage): Operation<void> {
  page.repl.fake.configuration(ADVERTISED);
  for (let i = 1; i <= 10; i += 1) {
    yield* exchange(page, `old-${i}`, `OLD-${i}\nmore`);
  }
  yield* newConversation(page);
  for (let i = 1; i <= 10; i += 1) {
    yield* exchange(page, `new-${i}`, `NEW-${i}\nmore`);
  }
}

describe("Sidekick original independent readings and streaming rows", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("CF-P1: scrolling an older chat leaves the current chat's own reading alone", function* () {
    const dataRoot = yield* useTemporary("xmd-cfp1-older-");
    const { execution, older } = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host });
      yield* twoOverflowingChats(page);
      expect(chatHas(page.screen(), "NEW-10")).toBe(true);
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation ?? "";
      yield* leaveLocation(page);
      return { execution: read.execution, older: id };
    });
    const host = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({
      host,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}`,
    });
    yield* page.until("older tail", (one) => chatHas(one, "OLD-10"));
    yield* chatScroll(page, "up", (one) => !chatHas(one, "OLD-10"));
    yield* backToCurrent(page, "NEW-10");
    expect(chatHas(page.screen(), "NEW-10")).toBe(true);
  });
  it("CF-P1: control — a deliberate current reading also survives the visit", function* () {
    const dataRoot = yield* useTemporary("xmd-cfp1-control-");
    const { execution, older } = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host });
      yield* twoOverflowingChats(page);
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation ?? "";
      yield* leaveLocation(page);
      return { execution: read.execution, older: id };
    });
    const host = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({
      host,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}`,
    });
    yield* page.until("older tail", (one) => chatHas(one, "OLD-10"));
    yield* page.press("Back to current chat");
    yield* page.until("the current controls returning", (one) => composerShown(one));
    yield* chatScroll(page, "up", (one) => !chatHas(one, "NEW-10"));
    const held = shownChat(page.screen());
    yield* selectPane(page, "bindings");
    yield* selectPane(page, "sidekick");
    yield* page.until("the current controls returning", (one) => composerShown(one));
    expect(shownChat(page.screen())).toEqual(held);
  });
  it("CF3: a reading somebody scrolled to stays put while the next reply saves", function* () {
    const page = yield* useReplPage();
    yield* populateChat(page, 12, "ANSWER");
    yield* chatScroll(page, "up", (one) => !chatHas(one, "ANSWER-12"));
    const held = shownChat(page.screen());
    page.repl.fake.script({ held: true, reply: "<Output>ANSWER-13</Output>\n" });
    yield* compose(page, "ask-13");
    yield* sendComposed(page);
    yield* page.repl.fake.holdingTurns(1);
    page.repl.fake.releaseTurn();
    yield* savedResponses(page, 13);
    expect(JSON.stringify((yield* settledReading(page.repl)).chat)).toContain("ANSWER-13");
    expect(chatHas(page.screen(), "ANSWER-13")).toBe(false);
    expect(shownChat(page.screen())).toEqual(held);
    yield* chatScroll(page, "down", (one) => chatHas(one, "ANSWER-13"));
    yield* exchange(page, "ask-14", "ANSWER-14");
  });
  it("CF-E1: a held reply grows into another row, and settles in the same item", function* () {
    const page = yield* useReplPage();
    yield* draftText(page, "mine");
    const first = `<Output>BEGIN\n${Array.from({ length: 30 }, (_, i) => `ROW-${i + 1}`).join("\n")}`;
    page.repl.fake.script({
      deltas: [first, "\nTAIL-LAST</Output>\n"],
      holdsEachPiece: true,
      holdAfter: 2,
    });
    yield* compose(page, "grow");
    yield* sendComposed(page);
    yield* page.repl.fake.streamingTurns(1);
    yield* composerPaste(page, "later");
    yield* page.until("the preview's newest row", (one) => chatHas(one, "ROW-30"));
    const fed = page.repl.terminal.fed;
    expect(
      (yield* settledReading(page.repl)).chat.filter((one) => one.kind === "response"),
    ).toHaveLength(0);
    expect(chatHas(page.screen(), "BEGIN")).toBe(false);
    page.repl.fake.releaseDeltas();
    yield* page.until("the preview growing", (one) => chatHas(one, "TAIL-LAST"));
    expect(page.repl.terminal.fed).toBe(fed);
    expect(
      (yield* settledReading(page.repl)).chat.filter((one) => one.kind === "response"),
    ).toHaveLength(0);
    page.repl.fake.releaseDeltas();
    yield* savedResponses(page, 1);
    const responses = (yield* settledReading(page.repl)).chat.filter(
      (one) => one.kind === "response",
    );
    expect(responses).toHaveLength(1);
    expect(responses[0]).toMatchObject({ turn: 1, hasOutput: true });
    expect(chatHas(page.screen(), "TAIL-LAST")).toBe(true);
    expect(page.repl.terminal.fed).toBe(fed);
    expect(composerHolds(page.screen(), "later")).toBe(true);
    expect(yield* finishDraft(page)).toBe("mine");
  });

  it("SS7: a held turn's every material fact arrives with nothing pressed", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ deltas: ["<Output>Half", " said.</Output>\n"], holdsEachPiece: true });
    yield* compose(page, "hold it");
    yield* sendComposed(page);
    yield* page.repl.fake.streamingTurns(1);
    const fed = page.repl.terminal.fed;
    yield* page.until("the streaming preview", (one) => chatHas(one, "Half"));
    expect(page.repl.terminal.fed).toBe(fed);
    yield* page.until(
      "the acknowledged composer clearing",
      (one) => !composerHolds(one, "hold it"),
    );
    page.repl.fake.releaseDeltas();
    yield* page.until(
      "the completed reply",
      (one) => chatHas(one, "Half said.") && sidekickIdle(one),
    );
    expect(page.repl.terminal.fed).toBe(fed);
  });
  it("SS7: a saved Prompt and a reply still being evaluated are two facts, unpressed", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: submitting(promptEntry("held entry")) });
    page.repl.fake.script({ held: true, reply: "ENTRY-ANSWER" });
    page.repl.fake.script({ reply: "<Output>Evaluated.</Output>\n" });
    yield* compose(page, "evaluate it");
    yield* sendComposed(page);
    yield* page.repl.fake.holdingTurns(1);
    const fed = page.repl.terminal.fed;
    yield* page.until("the Sidekick waiting for Round 1", (one) =>
      chatHas(one, "waiting for Round 1"),
    );
    const read = yield* settledReading(page.repl);
    expect(
      read.chat.filter((one) => one.kind === "event" && one.event.includes("agent_prompt")),
    ).toHaveLength(1);
    expect(read.chat.some((one) => one.kind === "response")).toBe(false);
    page.repl.fake.releaseTurn();
    yield* page.until(
      "the completed evaluation",
      (one) => transcriptHas(one, "ENTRY-ANSWER") && sidekickIdle(one),
    );
    expect(chatHas(page.screen(), "evaluate it")).toBe(true);
    expect(page.repl.terminal.fed).toBe(fed);
  });
});

describe("Sidekick original interrupted identities and native input routes", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("SS6: an interrupted first message leaves every later row its own identity", function* () {
    const host = yield* useMountedHost();
    const first = yield* useReplPage({ host });
    first.repl.fake.script({ held: true, reply: "<Output>Unrecorded.</Output>\n" });
    yield* compose(first, "unrecorded");
    yield* sendComposed(first);
    yield* first.repl.fake.holdingTurns(1);
    yield* stopSidekick(first);
    yield* first.until("the cancelled first generation", sidekickIdle);
    const execution = yield* mountedExecution(first.repl);
    yield* leaveLocation(first);
    const page = yield* useReplPage({ host, location: `xmd://repl/${execution}/entries` });
    yield* exchange(page, "saved ask", "Saved reply.");
    page.repl.fake.script({ reply: "<Output>Half said.</Output>\n", stopReason: "max_tokens" });
    yield* compose(page, "failed ask");
    yield* sendComposed(page);
    yield* inlineFailure(page);
    const later = yield* page.until(
      "the later failed turn",
      (one) =>
        sidekickShows(one, "× Reply failed") &&
        sidekickShows(one, "Half said.") &&
        sidekickIdle(one),
    );
    const title = later.locate("× Reply failed");
    expect(later.rows[title.row + 1]?.slice(title.column).trim()).toBe(
      'agent prompt failed with stop reason "max_tokens"',
    );
    expect(later.rows[title.row + 2]?.slice(title.column).trim()).toBe("Half said.");
    const read = yield* settledReading(page.repl);
    const named = read.chat.flatMap((one) => (one.kind === "response" ? [one.response] : []));
    expect(named).toHaveLength(1);
    const projected = projectSidekick(read.chat);
    if (!projected.ok) {
      throw projected.error;
    }
    const turns = sidekickTurnRows(projected.value, undefined);
    expect(new Set(turns.map((one) => one.key)).size).toBe(turns.length);
    expect(turns.map((one) => [one.turn, one.state])).toEqual([
      [1, "completed"],
      [2, "failed"],
    ]);
    expect(turns[0]?.key).toContain(named[0]);
    expect(turns[1]?.key).toContain(":turn:");
    const chat = sidekickChatRows(projected.value, undefined);
    expect(new Set(chat.map((one) => one.key)).size).toBe(chat.length);
    expect(sidekickShows(page.screen(), "[U] saved ask")).toBe(true);
    expect(sidekickShows(page.screen(), "[U] failed ask")).toBe(true);
  });

  it("SS6: a real automatic turn nobody answered opens as its own inert anchor", function* () {
    const dataRoot = yield* useTemporary("xmd-ss6-inert-");
    const operations = operationGate();
    const execution = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot, operations });
      const page = yield* useReplPage({ host });
      page.repl.fake.script({ reply: "<Output>First answer.</Output>\n<REPL.Bindings />\n" });
      page.repl.fake.script({ reply: "<REPL.Bindings />\n" });
      let seen = 0;
      const held = operations.holdNext(
        (path, record) =>
          path.endsWith(SIDEKICK_FILE) && record.includes('"kind":"response"') && ++seen === 2,
      );
      yield* compose(page, "read it");
      yield* sendComposed(page);
      yield* held.started();
      return yield* mountedExecution(page.repl);
    });
    const cold = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({ host: cold, location: `xmd://repl/${execution}/entries` });
    yield* page.until("the inert automatic anchor", (one) =>
      sidekickShows(one, "Automatic feedback · Turn saved"),
    );
    const rows = shownChat(page.screen()).map((row) => row.replace(/^\s*\[[US]\]\s/, "").trim());
    const at = rows.findIndex((row) => row.includes("Automatic feedback"));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(rows[at]).toBe("Automatic feedback · Turn saved; no evaluated reply recorded.");
    expect(sidekickShows(page.screen(), "First answer.")).toBe(true);
    expect(page.screen().shows("<REPL.Bindings")).toBe(false);
    expect(cold.fake.created).toEqual([]);
    expect(cold.fake.prompts).toEqual([]);
  });

  it("UH2: pointer and keyboard each reach both tabs, and neither composer loses text", function* () {
    const page = yield* useReplPage();
    yield* draftText(page, "kept entry");
    yield* compose(page, "kept question");
    for (let press = 0; press < 2; press += 1) {
      const index = page.screen().index;
      yield* page.key("Backtab");
      yield* page.until("the preceding control", (one) => one.index > index);
    }
    yield* page.key("Backtab");
    yield* page.key("Enter");
    yield* page.until("keyboard selecting Bindings", (one) => !composerShown(one));
    yield* completedKey(page, "ArrowLeft");
    yield* completedKey(page, "ArrowLeft");
    yield* page.key("Enter");
    yield* page.until("keyboard selecting Sidekick", (one) => composerShown(one));
    expect(composerHolds(page.screen(), "kept question")).toBe(true);
    yield* selectPane(page, "bindings");
    yield* selectPane(page, "sidekick");
    expect(page.screen().shows("[selected]")).toBe(false);
    expect(composerHolds(page.screen(), "kept question")).toBe(true);
    expect(yield* finishDraft(page)).toBe("kept entry");
  });

  it("UH5: Enter on the number of the Round being read keeps both texts", function* () {
    const page = yield* useReplPage();
    yield* admittedRound(page);
    yield* draftText(page, "kept entry");
    yield* compose(page, "kept question");
    yield* tab(page);
    yield* page.until(
      "the Round's number focused",
      (one) => one.focusedAt(-1)?.startsWith("1 ") === true,
    );
    const read = page.screen().rows;
    yield* page.key("Enter");
    yield* sleep(100);
    expect(page.screen().rows).toEqual(read);
    expect(drawerOpen(page.screen())).toBe(false);
    expect(composerHolds(page.screen(), "kept question")).toBe(true);
    expect(yield* finishDraft(page)).toBe("kept entry");
  });

  it("UH4: resizing through narrow and back keeps both texts, and narrow grows no tabs", function* () {
    const page = yield* useReplPage();
    yield* draftText(page, "kept entry");
    for (let i = 0; i < 4; i += 1) {
      const index = page.screen().index;
      yield* page.key("Backtab");
      yield* page.until("the default composer's route", (one) => one.index > index);
    }
    yield* typed(page, "kept question");
    yield* page.resize({ columns: 120, rows: 30 });
    expect(page.screen().shows("Bindings")).toBe(true);
    expect(page.screen().shows("Sidekick")).toBe(true);
    expect(page.screen().shows("[selected]")).toBe(false);
    yield* tab(page);
    expect(composerFocused(page.screen())).toBe(false);
    const narrow = yield* page.resize(NARROW);
    expect(narrow.shows("Bindings")).toBe(false);
    expect(narrow.rows[2]).not.toContain(SIDEKICK);
    expect(composerShown(narrow)).toBe(false);
    expect(narrow.found("kept entry", DRAFT_VALUE)).toBe(1);
    yield* page.resize(WIDE);
    expect(composerHolds(page.screen(), "kept question")).toBe(true);
    expect(yield* finishDraft(page)).toBe("kept entry");
  });

  it("R3: the form takes the keys through its own action and its field takes text", function* () {
    const page = yield* useReplPage();
    yield* intoComposer(page);
    yield* page.resize(NARROW);
    page.repl.fake.script({
      reply: askingReply(
        "Which rounding rule?",
        '<Form.Input name="rule" label="Rounding rule" required />',
      ),
    });
    yield* typed(page, "which rule");
    yield* sendComposed(page);
    yield* page.until(
      "the question's own notice",
      (one) => one.shows("Answer Sidekick") && !drawerOpen(one),
    );
    yield* openedQuestion(page);
    yield* page.type("half up, to the cent");
    yield* page.until("the named field receiving text", (one) => one.shows("half up, to the cent"));
    expect(page.screen().shows("Which rounding rule?")).toBe(true);
    expect(page.screen().shows("Rounding rule")).toBe(true);
    expect(drawerOpen(page.screen())).toBe(false);
  });
});

function* silentTurns(page: ReplPage, withFailure: boolean): Operation<number> {
  page.repl.fake.configuration(ADVERTISED);
  page.repl.fake.script({ reply: "<REPL.Bindings />\n" });
  page.repl.fake.script({ reply: '<Let as="note">Nothing to add.</Let>\n' });
  yield* compose(page, "run it");
  yield* sendComposed(page);
  yield* savedResponses(page, 2);
  let count = 2;
  if (withFailure) {
    page.repl.fake.script({ reply: "<REPL.Delete />\n" });
    page.repl.fake.script({ reply: "<Output>Fixed it.</Output>\n" });
    yield* compose(page, "break it");
    yield* sendComposed(page);
    yield* savedResponses(page, 4);
    count = 4;
  }
  yield* exchange(page, "say it", "SPOKE-ALOUD");
  for (let number = 1; number <= 10; number += 1) {
    yield* exchange(page, `ask-${number}`, `ANSWER-${number}`);
  }
  return count + 11;
}

describe("Sidekick original reveal and cold decision coverage", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("SS4: a turn past the chat's window is revealed, and this screen keeps its own", function* () {
    const dataRoot = yield* useTemporary("xmd-ss4-window-");
    const { execution, older } = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host });
      page.repl.fake.configuration(ADVERTISED);
      for (let i = 1; i <= 12; i += 1) {
        yield* exchange(page, `ask-${i}`, `ANSWER-${i}`);
      }
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation ?? "";
      yield* newConversation(page);
      yield* exchange(page, "newer ask", "Newer answer.");
      page.repl.fake.script({ reply: "ENTRY-ANSWER" });
      yield* entryRun(page, promptEntry("kept-entry"), 1);
      yield* compose(page, "still drafting");
      yield* leaveLocation(page);
      return { execution: read.execution, older: id };
    });
    const host = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({
      host,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}`,
    });
    yield* page.until("the selected older turn", (one) => sidekickShows(one, "ANSWER-12"));
    expect(shownChat(page.screen()).some((row) => /ANSWER-1\b/.test(row))).toBe(false);
    assertReadOnly(page.screen());
    yield* draftText(page, "my entry");
    yield* backToCurrent(page);
    expect(composerHolds(page.screen(), "still drafting")).toBe(true);
    expect(configureLabel(page.screen())).toBe(OTHER_MOUNTED_AGENT);
    yield* page.type("\x073");
    yield* page.type("\x075");
    yield* page.until("the selected entry", (one) => entryTrail(one).includes("Round 1"));
    expect(entryTrail(page.screen())).toContain("Round 1");
    expect(yield* finishDraft(page)).toBe("my entry");
  });

  it("ER4: a silent turn reveals the request it answered, and composes no anchor", function* () {
    const dataRoot = yield* useTemporary("xmd-er4-silent-");
    const { execution, older } = yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host });
      yield* silentTurns(page, false);
      const read = yield* settledReading(page.repl);
      const id = read.chat.find((record) => record.kind === "conversation")?.conversation ?? "";
      yield* newConversation(page);
      yield* exchange(page, "newer ask", "Newer answer.");
      page.repl.fake.script({ reply: "ENTRY-ANSWER" });
      yield* entryRun(page, promptEntry("kept-entry"), 1);
      yield* compose(page, "still drafting");
      yield* leaveLocation(page);
      return { execution: read.execution, older: id };
    });
    const host = yield* useMountedHost({ dataRoot });
    const page = yield* useReplPage({
      host,
      location: `xmd://repl/${execution}/entries?sidekick=${encodeURIComponent(older)}`,
    });
    yield* page.until("the older chat tail", (one) => sidekickShows(one, "ANSWER-10"));
    yield* chatScroll(page, "up", (one) => sidekickShows(one, "SPOKE-ALOUD"));
    yield* chatScroll(page, "up", (one) => sidekickShows(one, "[U] run it"));
    expect(sidekickShows(page.screen(), "Newer answer.")).toBe(false);
    expect(sidekickShows(page.screen(), "Nothing to add.")).toBe(false);
    expect(sidekickShows(page.screen(), "answered without saying")).toBe(false);
    expect(sidekickShows(page.screen(), "<REPL.Bindings")).toBe(false);
    yield* draftText(page, "my entry");
    yield* backToCurrent(page);
    expect(composerHolds(page.screen(), "still drafting")).toBe(true);
    yield* page.type("\x073");
    yield* page.type("\x075");
    yield* page.until("the selected entry", (one) => entryTrail(one).includes("Round 1"));
    expect(entryTrail(page.screen())).toContain("Round 1");
    expect(yield* finishDraft(page)).toBe("my entry");
  });

  it("ER5: the same chat reopened cold makes the same decisions, and costs nothing", function* () {
    const host = yield* useMountedHost();
    const first = yield* useReplPage({ host });
    yield* silentTurns(first, true);
    const execution = yield* mountedExecution(first.repl);
    const asked = host.fake.prompts.length;
    const opened = host.fake.ensured.length;
    yield* leaveLocation(first);
    const before = yield* pairBytes(host.root, execution);
    const page = yield* useReplPage({ host, location: `xmd://repl/${execution}/entries` });
    yield* page.until("the cold latest reply", (one) => sidekickShows(one, "ANSWER-10"));
    yield* chatScroll(page, "up", (one) =>
      sidekickShows(one, "program refused: unknown syntax REPL.Delete"),
    );
    yield* chatScroll(page, "up", (one) => sidekickShows(one, "SPOKE-ALOUD"));
    yield* chatScroll(page, "up", (one) => sidekickShows(one, "[U] run it"));
    expect(sidekickShows(page.screen(), "ANSWER-10")).toBe(false);
    expect(sidekickShows(page.screen(), "Nothing to add.")).toBe(false);
    expect(sidekickShows(page.screen(), "answered without saying")).toBe(false);
    expect(sidekickShows(page.screen(), "<REPL.Bindings")).toBe(false);
    expect(host.fake.prompts).toHaveLength(asked);
    expect(host.fake.ensured).toHaveLength(opened);
    expect(yield* pairBytes(host.root, execution)).toEqual(before);
  });

  it("SS7: control — an ordinary entry turn reaches the Transcript reading under its Round", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "ENTRY-REPLY" });
    yield* pasteDraft(page, '<Session name="planner"><Prompt text="control-ask" /></Session>\n');
    yield* page.key("Tab");
    yield* page.key("Tab");
    yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
    yield* page.key("Enter");
    yield* page.until(
      "the entry's recorded provider turn",
      (one) => transcriptHas(one, "control-ask") && transcriptHas(one, "ENTRY-REPLY"),
    );
    expect(page.screen().shows("Entry agents")).toBe(false);
    expect(transcriptHas(page.screen(), "ENTRY-REPLY")).toBe(true);
    expect(
      transcriptLines(page.screen()).filter((row) => transcriptLabel(row).includes("contr")),
    ).toHaveLength(1);
    yield* page.press("Sessions");
    yield* page.until("the entry's session listed", (one) => transcriptHas(one, "planner"));
  });
});

describe("Sidekick original populated chat profiles", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("SS7: three profiles keep a populated older reading, its window and the way home", function* () {
    const host = yield* useMountedHost();
    const { location } = yield* pinnedChatLocation(host, "older", function* (first) {
      host.fake.configuration(ADVERTISED);
      for (let i = 1; i <= 6; i += 1) {
        yield* exchange(first, `old-${i}`, `OLD-${i}`);
      }
      yield* newConversation(first);
      yield* exchange(first, "current ask", "Current answer.");
    });
    const page = yield* useReplPage({ host, location });
    yield* page.until("the populated older reading", (one) => chatHas(one, "OLD-6"));
    yield* draftText(page, "my entry");
    for (const size of PROFILES) {
      let one = yield* atSize(page, size);
      if (size.columns === NARROW.columns && !chatHas(one, "OLD-6")) {
        yield* page.press("Sidekick", { onRow: "Sessions" });
        one = yield* page.until("narrow Sidekick reading", (frame) => chatHas(frame, "OLD-6"));
      }
      if (!chatHas(one, "OLD-6")) {
        throw new Error(`the older last turn at ${size.columns}: ${page.describe()}`);
      }
      expect(one.shows("Back to current chat")).toBe(true);
      expect(one.shows("XMD REPL")).toBe(true);
      assertReadOnly(one);
      if (size.columns >= 120) {
        expect(one.shows("Transcript")).toBe(true);
        expect(one.shows("Sidekick")).toBe(true);
        expect(one.found("my entry", DRAFT_VALUE)).toBe(1);
      } else {
        expect(draftOpen(one)).toBe(false);
      }
    }
    yield* page.resize(WIDE);
    yield* backToCurrent(page, "Current answer.");
    expect(yield* finishDraft(page)).toBe("my entry");
  });

  it("SS7: three profiles keep both sections, the window, Back and both texts", function* () {
    const host = yield* useMountedHost();
    const { location } = yield* pinnedChatLocation(host, "active", function* (first) {
      yield* exchange(first, "older ask", "Older answer.");
    });
    const page = yield* useReplPage({ host, location });
    yield* page.until("the current chat explicitly selected", (one) =>
      one.shows("Back to current chat"),
    );
    yield* draftText(page, "my entry");
    yield* compose(page, "my q");
    for (const size of PROFILES) {
      const one = yield* atSize(page, size);
      expect(one.shows("XMD REPL")).toBe(true);
      expect(one.shows("Back to current chat")).toBe(true);
      expect(composerHolds(one, "my q")).toBe(true);
      expect(chatHas(one, "Older answer.")).toBe(true);
      expect(trayFound(one, SEND)).toBe(1);
      if (size.columns >= 120) {
        expect(one.shows("Transcript")).toBe(true);
        expect(one.shows("Sidekick")).toBe(true);
        expect(one.found("my entry", DRAFT_VALUE)).toBe(1);
      } else {
        expect(draftOpen(one)).toBe(false);
      }
    }
    yield* page.resize(WIDE);
    expect(yield* finishDraft(page)).toBe("my entry");
  });
});

describe("Sidekick original independent body controls", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("BP3: both bodies stay usable through their own controls across resize", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({ reply: "ENTRY-REPLY" });
    yield* entryRun(page, '<Session name="planner"><Prompt text="entry-ask" /></Session>\n', 1);
    yield* draftText(page, "kept entry");
    yield* compose(page, "kept question");
    yield* page.press("Transcript");
    yield* page.until("the Transcript tab active", (one) => transcriptHas(one, "entry-ask"));
    yield* page.press("Sessions");
    yield* page.until("the Sessions tab active", (one) => transcriptHas(one, "planner"));
    const execution = yield* mountedExecution(page.repl);
    const before = yield* pairBytes(page.repl.root, execution);
    for (const size of [WIDE, { columns: 120, rows: 30 }]) {
      yield* atSize(page, size);
      for (const anchor of ["kept entry", undefined]) {
        const screen = page.screen();
        const target =
          anchor === undefined ? composerAt(screen) : screen.locate(anchor, DRAFT_VALUE);
        yield* page.wheel("down", {
          column: target.column,
          row: target.row - (anchor === undefined ? 3 : 0),
        });
        yield* page.until("the body's own scroll response", (one) => one.index > screen.index);
        expect(draftShows(page.screen(), "kept entry")).toBe(true);
        expect(composerHolds(page.screen(), "kept question")).toBe(true);
      }
      yield* page.type("\x073");
      yield* page.type("\x075");
      yield* page.until("the selected entry", (one) => entryTrail(one).includes("Round 1"));
      expect(entryTrail(page.screen())).toContain("Round 1");
      yield* intoDraft(page);
      expect(draftShows(page.screen(), "kept entry")).toBe(true);
    }
    yield* page.resize(NARROW);
    yield* page.press("Rounds", { onRow: "Sessions" });
    yield* page.until("the Round draft", draftOpen);
    expect(draftOpen(page.screen())).toBe(true);
    expect(page.screen().found("kept entry", DRAFT_VALUE)).toBe(1);
    yield* page.resize(WIDE);
    expect(composerHolds(page.screen(), "kept question")).toBe(true);
    expect(yield* finishDraft(page)).toBe("kept entry");
    expect(yield* pairBytes(page.repl.root, execution)).toEqual(before);
    expect(page.repl.fake.prompts).toHaveLength(1);
  });
});

describe("Follow: the running command owns the mounted control", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const size of PROFILES) {
    it(`Follow: keyboard and pointer at ${size.columns}x${size.rows} retain the live setting`, function* () {
      const page = yield* useReplPage();
      yield* intoComposer(page);
      if (size.columns !== WIDE.columns) {
        yield* page.resize(size);
      }
      yield* page.until("checked Follow", (one) => one.loop === "pressed");
      yield* page.key("Alt+ArrowUp");
      yield* page.key("Alt+ArrowUp");
      yield* page.key("Enter");
      yield* page.until("keyboard unchecked Follow", (one) => one.loop === "released");
      yield* page.press(LOOP, TRAY_CONTROLS);
      yield* page.until("pointer checked Follow", (one) => one.loop === "pressed");
      yield* page.press(LOOP, TRAY_CONTROLS);
      yield* page.until("Follow off before navigation", (one) => one.loop === "released");
      yield* page.resize(size.columns === WIDE.columns ? { columns: 120, rows: 30 } : WIDE);
      expect(page.screen().loop).toBe("released");
      yield* atSize(page, WIDE);
      yield* selectPane(page, "bindings");
      expect(page.screen().loop).toBeUndefined();
      yield* selectPane(page, "sidekick");
      if (size.columns !== WIDE.columns) {
        yield* page.resize(size);
      }
      expect(page.screen().loop).toBe("released");
      yield* page.press(LOOP, TRAY_CONTROLS);
      yield* page.until("deliberately enabled Follow", (one) => one.loop === "pressed");
      expect(page.repl.fake.prompts).toHaveLength(0);
      expect(page.screen().shows("Todo")).toBe(true);
      if (size.columns === 72) {
        yield* page.press("Rounds", { onRow: "Sessions" });
        yield* page.until("inactive Sidekick outlet", (one) => !composerShown(one));
        expect(page.screen().loop).toBeUndefined();
      }
    });
  }

  it("Follow: cold reopen defaults checked and starts no work", function* () {
    const host = yield* useMountedHost();
    const page = yield* useReplPage({ host });
    host.fake.script({ reply: "<Output>Retained explicit reply.</Output>" });
    yield* sendMessage(page, "retain this execution");
    yield* page.until(
      "reply joined",
      (one) => one.shows("Retained explicit reply.") && sidekickIdle(one),
    );
    yield* page.press(LOOP, TRAY_CONTROLS);
    yield* page.until("Follow unchecked", (one) => one.loop === "released");
    page.repl.terminal.end();
    yield* awaited("first command joined", () => page.repl.outcome() !== undefined);
    const result = page.repl.outcome();
    if (result === undefined || !result.ok) {
      throw new Error("first command failed");
    }
    const before = host.fake.prompts.length;
    const cold = yield* useReplPage({ host, location: result.value.location });
    expect(cold.screen().loop).toBe("pressed");
    expect(host.fake.prompts).toHaveLength(before);
  });
});

describe("1137 — recovery stays among the fixed conversation controls", () => {
  beforeEach(journalBeforeEach(OWNER));
  const LONG = Array.from(
    { length: 60 },
    (_, at) => `LONG${String(at + 1).padStart(2, "0")} retained reply row`,
  );
  const RECOVERY = "Feedback receipt unknown";
  /** The person's own message, which is this chat's first item. */
  const ASKED = "A long retained reply.";
  const FEEDBACK_FAILED = "↳ × Sidekick reply failed";

  /** Whether the chat says the interrupted feedback, its full reason under its title. */
  function interrupted(reading: ScreenReading): boolean {
    if (!chatShows(reading, FEEDBACK_FAILED)) {
      return false;
    }
    const title = reading.locate(FEEDBACK_FAILED);
    return reading.rows[title.row + 1]?.slice(title.column).trim() === "Internal error";
  }

  /** The Sidekick's own reading, which a narrow frame routes as the whole screen. */
  function chatShows(reading: ScreenReading, text: string): boolean {
    return reading.shows(SIDEKICK) ? sidekickShows(reading, text) : reading.shows(text);
  }

  /** Retain a long conversation whose automatic feedback was interrupted, and leave. */
  function* retainedRecovery(
    dataRoot: string,
  ): Operation<{ readonly root: string; readonly execution: string; readonly location: string }> {
    return yield* scoped(function* () {
      const host = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host, size: WIDE });
      host.fake.script({ reply: `<Output>${LONG.join("\n")}</Output>` });
      yield* sendMessage(page, ASKED);
      yield* page.until(
        "the long reply at rest",
        (one) => sidekickIdle(one) && sidekickShows(one, "LONG60"),
      );
      expect(page.screen().shows(RECOVERY)).toBe(false);
      host.fake.script({ reply: "<REPL.Bindings />" });
      host.fake.script({ reply: "", failure: "Internal error" });
      yield* sendMessage(page, "Inspect established work.");
      yield* inlineFailure(page);
      yield* page.until(
        "the interrupted automatic feedback",
        (one) => one.shows(RECOVERY) && interrupted(one),
      );
      expect(host.fake.prompts).toHaveLength(3);
      const execution = yield* mountedExecution(page.repl);
      yield* page.leave();
      yield* awaited("the first command returning", () => page.repl.outcome() !== undefined);
      const outcome = page.repl.outcome();
      if (outcome === undefined || !outcome.ok) {
        throw new Error("the first command did not return its location");
      }
      return { root: host.root, execution, location: outcome.value.location };
    });
  }

  for (const size of [WIDE, NARROW]) {
    it(`keeps recovery and Message available on cold reopen at ${size.columns} columns`, function* () {
      const dataRoot = yield* useTemporary("xmd-inline-recovery-");
      const retained = yield* retainedRecovery(dataRoot);
      const before = yield* pairBytes(retained.root, retained.execution);
      const cold = yield* useMountedHost({ dataRoot });
      const page = yield* useReplPage({ host: cold, location: retained.location, size });
      yield* page.until("the retained chat tail", interrupted);
      yield* page.until(
        "the inline fallback",
        (one) => one.shows(RECOVERY) && one.shows("Start new chat"),
      );
      expect(page.screen().locate(RECOVERY).row).toBeLessThan(composerAt(page.screen()).row);
      expect(chatShows(page.screen(), "LONG01")).toBe(false);
      yield* focusMessage(page);
      yield* typed(page, "A held message.");
      yield* page.resize(size === WIDE ? NARROW : WIDE);
      yield* page.until(
        "status and composer after resizing",
        (one) => one.shows(RECOVERY) && composerHolds(one, "A held message."),
      );
      expect(cold.fake.prompts).toHaveLength(0);
      expect(yield* pairBytes(retained.root, retained.execution)).toEqual(before);
      if (page.screen().size.columns !== WIDE.columns) {
        yield* page.resize(WIDE);
      }
      yield* draftFromComposer(page);
      yield* typed(page, "A held Draft.");
      yield* page.press("Start new chat");
      yield* page.until(
        "the new composer",
        (one) => !one.shows("Start new chat") && composerHolds(one, "A held message."),
      );
      expect(draftHolds(page.screen(), "A held Draft.")).toBe(true);
      expect(cold.fake.prompts).toHaveLength(0);
      const after = yield* pairBytes(retained.root, retained.execution);
      expect(after.entries).toEqual(before.entries);
      const history = projectSidekick(
        yield* readSidekickRecords(
          join(retained.root, PAIRED_DIRECTORY, retained.execution, SIDEKICK_FILE),
        ),
      );
      if (!history.ok) {
        throw history.error;
      }
      const selected = history.value.conversations.find((one) => one.id === history.value.active);
      expect(selected?.previous).toBeDefined();
      expect(selected?.agent).toBe(
        history.value.conversations.find((one) => one.id === selected?.previous)?.agent,
      );
      expect(
        history.value.chat.some(
          (one) =>
            one.kind === "person" && one.conversation === selected?.previous && one.text === ASKED,
        ),
      ).toBe(true);
    });
  }
});

describe("Retained Sidekick token usage", () => {
  beforeEach(journalBeforeEach(OWNER));
  const USAGE_OFF = "☐ Show token usage";
  const USAGE_ON = "☑ Show token usage";

  it("toggles from the foot of the Transcript and preserves both draft and message", function* () {
    const page = yield* useReplPage();
    yield* admittedRound(page);
    yield* page.resize(NARROW);
    yield* intoDraft(page);
    yield* typed(page, "unsent Draft");
    yield* page.type("\x074");
    yield* page.until("Transcript visible", (one) => one.shows(USAGE_OFF));
    yield* page.press(USAGE_OFF);
    yield* page.until("the usage checkbox is checked", (one) => one.shows(USAGE_ON));
    yield* page.press(USAGE_ON);
    yield* page.until("the usage checkbox is unchecked", (one) => one.shows(USAGE_OFF));
    yield* intoDraft(page);
    expect(page.screen().shows("unsent Draft")).toBe(true);
    yield* page.type("\x071");
    yield* page.until("Message focused", (one) => composerFocused(one));
    yield* typed(page, "unsent Message");
    yield* page.resize(WIDE);
    yield* page.press(USAGE_OFF);
    const checked = yield* page.until(
      "click shows usage without changing focus",
      (one) => one.shows(USAGE_ON) && composerFocused(one),
    );
    expect(composerHolds(checked, "unsent Message")).toBe(true);
    expect(page.repl.fake.prompts).toEqual([]);
  });

  it("shows a turn's whole usage in the narrowest Transcript pane", function* () {
    const page = yield* useReplPage({ size: WIDE });
    page.repl.fake.script({ reply: "Entry output." });
    yield* entryRun(page, '<Session name="r"><Prompt text="count" /></Session>', 1);
    yield* page.until("the turn in the Transcript", (one) => one.shows("[A] count"));
    yield* page.press(USAGE_OFF);
    yield* page.until("usage shown", (one) => one.shows(USAGE_ON));
    yield* page.resize(MEDIUM);
    const shown = yield* page.until("the usage beneath the turn", (one) =>
      one.rows.some((row) => row.startsWith("       Usage")),
    );
    const turn = shown.rows.findIndex((row) => row.startsWith("   [A] count"));
    const pane = shown.rows.slice(turn).map((row) => (row.split("│")[0] ?? "").trimEnd());
    const usage = pane.slice(pane.findIndex((row) => row.startsWith("       Usage")));
    const lines = usage.slice(0, usage.indexOf(""));
    expect(lines.map((row) => row.trim()).join(" ")).toBe("Usage unavailable");
    expect(lines.every((row) => /^ {7}\S/.test(row))).toBe(true);
  });

  it("keeps retained turn, round and Sidekick usage separate across toggle and reopen", function* () {
    const dataRoot = yield* useTemporary("xmd-repl-token-usage-");
    const options = {
      dataRoot,
      defaultAgent: "claude",
      sidekickAgent: "codex",
      usageAcp: {
        agentRegistry: makeRegistry({ claude: "claude", codex: "codex" }),
        advertiseNativeLaunch: [],
        advertiseClientNativeAttachment: [],
        promptUsageHost: { host: "deno-source" as const, xmd: {} },
        adapterBuild: (agent: string) => ({ version: agent === "codex" ? "1.8.0" : "0.70.0" }),
        *agentProcessEnv() {
          return {
            CLAUDE_CODE_EXECUTABLE: new URL(
              "../../acp/tests/fixtures/fake-claude-cli.cjs",
              import.meta.url,
            ).pathname,
          };
        },
      },
    };
    const size = { columns: 160, rows: 50 };
    const sessionTotal = "↓ 2,000+ ↑ 296+";
    const turnUsage = "↓ 600+ ↑ 90+";
    const usageShown = (one: ScreenReading): boolean =>
      one.shows("Total ·") && one.shows(sessionTotal) && one.shows(turnUsage);
    /** The saved turns as one line, whatever width they were wrapped at. */
    const savedTurns = (one: ScreenReading): string => {
      const at = one.rows.findIndex((row) => row.includes("SAVED TURNS"));
      const column = (one.rows[at] ?? "").indexOf("SAVED TURNS");
      return at < 0
        ? ""
        : one.rows
            .slice(at)
            .map((row) => (row.slice(column).split("│")[0] ?? "").trim())
            .join(" ");
    };
    /** Read one saved Sidekick turn, which is where its own usage is said. */
    function* readSaved(page: ReplPage, reply: string, usage: readonly string[]): Operation<void> {
      yield* page.press(`[S] ${reply}`);
      yield* page.until(`the saved turn saying ${usage.join(", ")}`, (one) => {
        const said = savedTurns(one);
        return usage.every((part) => said.includes(part));
      });
      yield* page.key("Escape");
      yield* page.until("the saved turn closed", (one) => !one.shows("SAVED TURNS"));
    }
    const location = yield* scoped(function* () {
      const host = yield* useMountedHost(options);
      const page = yield* useReplPage({ host, size });
      for (const step of [
        { reply: "<Output>Missing report.</Output>" },
        {
          reply: "<Output>Reported zero.</Output>",
          usage: { response: { inputTokens: 0, outputTokens: 0 } },
        },
        {
          reply: "<Output>Missing input count.</Output>",
          usage: { response: { outputTokens: 6 } },
        },
      ]) {
        host.fake.script(step);
        yield* sendMessage(page, "Report your usage.");
        yield* page.until("the usage example settling", sidekickIdle);
      }
      host.fake.script({
        reply:
          "<Output>Running the token example.</Output>\n" +
          submitting('<Session name="round"><Prompt text="count this entry" /></Session>'),
        usage: {
          response: { inputTokens: 1200, outputTokens: 180, cachedReadTokens: 700 },
          quota: { tokenCount: { inputTokens: 9999, outputTokens: 999 } },
        },
      });
      host.fake.script({
        reply: "Entry output.",
        usage: {
          response: { inputTokens: 600, outputTokens: 90 },
          quota: { modelUsage: [{ model: "example", tokenCount: { totalTokens: 8000 } }] },
        },
      });
      host.fake.script({
        failure: "Controlled feedback failure",
        usage: { response: { inputTokens: 200, outputTokens: 20 } },
      });
      yield* sendMessage(page, "Run the token example.");
      const hidden = yield* page.until(
        "the failed feedback settling while usage stays hidden",
        (one) => one.shows("Controlled feedback failure") && sidekickIdle(one),
      );
      for (const label of ["Usage unavailable", "Total ·", "Entry agents ·", "↓", "↑"]) {
        expect(hidden.shows(label)).toBe(false);
      }
      expect(hidden.shows(USAGE_OFF)).toBe(true);
      yield* inlineFailure(page);
      yield* page.press(USAGE_OFF);
      const settled = yield* page.until(
        "the turn's usage and the session total in the Transcript",
        usageShown,
      );
      expect(settled.shows(USAGE_ON)).toBe(true);
      expect(settled.shows("1 turn unavailable")).toBe(true);
      expect(settled.shows("↓ 1,200")).toBe(false);
      yield* readSaved(page, "Missing report.", ["Usage unavailable · final report unavailable"]);
      yield* readSaved(page, "Reported zero.", ["↓ 0+ ↑ 0+"]);
      yield* readSaved(page, "Missing input count.", ["↓ ? ↑ 6+"]);
      yield* readSaved(page, "Running the token example.", ["↓ 1,200+ ↑ 180+", "↓ 200+ ↑ 20+"]);
      expect(host.fake.prompts).toHaveLength(6);
      expect((yield* settledReading(page.repl)).model.turns).toHaveLength(1);
      return yield* leaveLocation(page);
    });
    const cold = yield* useMountedHost(options);
    const page = yield* useReplPage({ host: cold, location, size });
    expect(page.screen().shows(USAGE_OFF)).toBe(true);
    expect(page.screen().shows("Total ·")).toBe(false);
    expect(page.screen().shows(turnUsage)).toBe(false);
    const read = yield* settledReading(page.repl);
    const before = yield* pairBytes(cold.root, read.execution);
    yield* page.press(USAGE_OFF);
    yield* page.until("the retained usage and session total", usageShown);
    expect(cold.fake.prompts).toHaveLength(0);
    expect(cold.fake.ensured).toHaveLength(0);
    expect((yield* settledReading(page.repl)).model.turns).toHaveLength(1);
    expect(yield* pairBytes(cold.root, read.execution)).toEqual(before);
  });
});

describe("1141: a failed Sidekick turn reads the agent's structured reason", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("shows a safe reason instead of the generic message, and the generic message without one", function* () {
    const page = yield* useReplPage({ size: WIDE });
    const reason = "You've hit your usage limit. Try again later.";
    const feedbackReason = "The provider is over capacity. Try again shortly.";
    const facts = (data?: { message?: string; details?: string }) => ({
      code: "RUNTIME",
      origin: "runtime" as const,
      acp: { code: -32603, message: "Internal error", ...(data === undefined ? {} : { data }) },
    });
    // The newest inline failure's three rows below its title, cut to the
    // title's own column: its reason first, whole on one row at this size.
    const notice = (one: ScreenReading) => {
      const at = one.rows.findLastIndex(
        (row) => row.includes("× Reply failed") || row.includes("× Sidekick reply failed"),
      );
      const title = one.rows[at] ?? "";
      const column = Math.min(
        ...["[S] ×", "↳ ×"].map((mark) => title.indexOf(mark)).filter((at) => at >= 0),
      );
      return at < 0
        ? undefined
        : [1, 2, 3].map((below) => one.rows[at + below]?.slice(column).trim() ?? "");
    };
    page.repl.fake.script({
      reply: "",
      failure: "Internal error",
      failureFacts: facts({ message: reason, details: "" }),
    });
    yield* sendMessage(page, "Summarize the entry.");
    const first = yield* page.until("the structured reason", (one) => notice(one)?.[0] === reason);
    // Its own Retry under the reason, after a blank row, and no box to dismiss.
    expect(notice(first)?.slice(1)).toEqual(["", "Retry"]);
    expect(first.shows("Internal error")).toBe(false);
    expect(first.shows("Click X or press Esc")).toBe(false);
    // Automatic feedback reads its own turn's reason the same way.
    page.repl.fake.script({ reply: "<REPL.Bindings />" });
    page.repl.fake.script({
      reply: "",
      failure: "Internal error",
      failureFacts: facts({ message: feedbackReason }),
    });
    yield* sendMessage(page, "Inspect the bindings.");
    const feedback = yield* page.until(
      "the automatic feedback's reason",
      (one) => one.shows("↳ × Sidekick reply failed") && notice(one)?.[0] === feedbackReason,
    );
    expect(feedback.shows("Internal error")).toBe(false);
    // The same sentence streamed as reply text is not a failure fact: without a
    // structured reason the generic message remains.
    page.repl.fake.script({ reply: reason, failure: "Internal error", failureFacts: facts() });
    yield* sendMessage(page, "Try once more.");
    const generic = yield* page.until(
      "the generic failure",
      (one) => notice(one)?.[0] === "Internal error",
    );
    expect(notice(generic)?.join("\n")).not.toContain("usage limit");
    expect(page.repl.fake.prompts).toHaveLength(4);
    const failed = (yield* settledReading(page.repl)).chat.flatMap((one) =>
      one.kind === "event"
        ? parseEntryRecords(one.event).flatMap((event) => {
            if (
              event.type !== "yield" ||
              event.description.type !== AGENT_PROMPT ||
              event.result.status !== "ok"
            ) {
              return [];
            }
            const error = parsePromptRecord(event.result.value)?.error;
            return error === undefined ? [] : [error];
          })
        : [],
    );
    // The saved facts keep the protocol's own message for debugging.
    expect(failed.map((error) => error.diagnostic?.acp)).toEqual([
      { code: -32603, message: "Internal error", reason, details: "" },
      { code: -32603, message: "Internal error", reason: feedbackReason },
      { code: -32603, message: "Internal error" },
    ]);
    expect(failed.map((error) => error.message)).toEqual([
      "Internal error",
      "Internal error",
      "Internal error",
    ]);
  });
});
