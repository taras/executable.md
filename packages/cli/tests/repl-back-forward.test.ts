import { join } from "node:path";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { ensureDir, rm, writeTextFile } from "@effectionx/fs";
import { sleep } from "effection";
import type { Operation } from "effection";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { PageKey, ReplPage, ScreenReading, ScreenScope } from "./support/repl-page.ts";
import {
  draftOpen,
  draftShows,
  intoComposer,
  pasteDraft,
  pressNumber,
  typed,
} from "./support/screen-journeys.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";

const OWNER = "packages/cli/tests/repl-back-forward.test.ts";
/** The answers to a question in the action row, after the question's own words. */
const ANSWERS: ScreenScope = { rightOf: "Cancel" };
const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };
const MEDIUM: ReplTerminalSize = { columns: 120, rows: 30 };
const LONG =
  "Check that every test has passed and that the changelog names each change before you publish.";
const SOURCE = `# Release\n\n${LONG}\n\nTell the channel.\n`;
const BAR = { onRow: "XMD REPL" };

function* mounted(size: ReplTerminalSize) {
  const project = yield* useTemporary("xmd-repl-back-forward-");
  yield* ensureDir(join(project, "docs"));
  yield* writeTextFile(join(project, "docs/release.md"), SOURCE);
  yield* writeTextFile(join(project, "docs/other.md"), "Another document.\n");
  const page = yield* useReplPage({ size, projectCwd: project, plugins: [editorPlugin] });
  return { page, project };
}

/** Have a Sidekick reply open one document, and wait for its answer. */
function* open(page: ReplPage, path: string, answer: string): Operation<void> {
  page.repl.fake.script({ reply: `<Editor.Open path="${path}" />` });
  page.repl.fake.script({ reply: `<Output>${answer}</Output>` });
  yield* intoComposer(page);
  yield* typed(page, `Message ${page.repl.fake.prompts.length}.`);
  yield* page.press("Send");
  yield* page.until("the reply", (one) => one.shows(answer) && !one.shows("Stop Sidekick"));
}

function settledRound(order: number): (one: ScreenReading) => boolean {
  return (one) => new RegExp(`(^|\\s)${order} ✓`).test(one.rows.at(-1) ?? "");
}

function* firstRound(page: ReplPage): Operation<void> {
  yield* pasteDraft(page, "# Round one\n\nFirst reading.\n");
  yield* page.press("Submit");
  yield* page.until("the first Round settled", settledRound(1));
}

/** Whether Back or Forward is drawn as a control that can act. */
function active(page: ReplPage, arrow: "←" | "→"): boolean {
  const at = page.screen().locate(arrow, BAR);
  return (
    page.repl.terminal.screen?.styleAt(at.column, at.row).foreground !== REPL_PALETTE.inactiveAction
  );
}

function roundShown(one: ScreenReading): boolean {
  return one.shows("First reading.") && !one.shows(" 3 ");
}

/** Press a key or an arrow in the bar, and wait for the screen it leads to. */
function* go(
  page: ReplPage,
  how: "←" | "→" | Extract<PageKey, "Alt+ArrowLeft" | "Alt+ArrowRight">,
  what: string,
  arrived: (one: ScreenReading) => boolean,
): Operation<ScreenReading> {
  if (how === "←" || how === "→") {
    yield* page.press(how, BAR);
  } else {
    yield* page.key(how);
  }
  return yield* page.until(what, arrived);
}

/** The cell of this text on the document's third line. */
function onThirdLine(one: ScreenReading, text: string) {
  const line = one.locate(" 3 ");
  return one.locate(text, {
    within: { top: line.row, bottom: line.row + 1, left: line.column, right: one.size.columns },
  });
}

for (const size of [WIDE, MEDIUM]) {
  const at = `${size.columns}x${size.rows}`;

  describe(`Back and Forward at ${at}`, () => {
    beforeEach(journalBeforeEach(OWNER));

    it("returns to a dirty document with its exact selection and undo, by button and by Alt key", function* () {
      const { page } = yield* mounted(size);
      yield* firstRound(page);
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(false);

      yield* open(page, "docs/release.md", "It is in Rounds.");
      const opened = yield* page.until("the document", (one) => one.shows(" 3 Check that every"));
      yield* page.click(onThirdLine(opened, "Check"));
      yield* page.after(opened.index);
      yield* page.type("one ");
      yield* page.type("two ");
      const typedIn = yield* page.until("both words", (one) => one.shows("3 one two Check"));
      // A mid-line selection of exactly `every`.
      const from = onThirdLine(typedIn, "every");
      yield* page.drag(from, { row: from.row, column: from.column + "every".length - 1 });
      yield* sleep(50);

      // Somewhere new: the Round, from History.
      yield* pressNumber(page, 1);
      yield* page.until("the Round", roundShown);
      expect(active(page, "→")).toBe(false);

      // Back, by the button, reveals the document as it was left.
      const back = yield* go(page, "←", "the edited document", (one) =>
        one.shows("3 one two Check that every"),
      );
      expect(back.shows("Edited")).toBe(true);
      expect(active(page, "→")).toBe(true);

      // Forward from inside the focused document, by its key.
      yield* go(page, "Alt+ArrowRight", "the Round again", roundShown);
      expect(active(page, "→")).toBe(false);
      yield* go(page, "Alt+ArrowLeft", "the document again", (one) =>
        one.shows("3 one two Check that every"),
      );

      // The selection is still exactly `every`: typing replaces it.
      yield* page.type("X");
      yield* page.until("the selection replaced", (one) =>
        one.shows("3 one two Check that X test"),
      );
      // And Undo still takes back each edit in turn: the replacement, then
      // each of the two words typed before leaving.
      yield* page.press("Undo");
      yield* page.until("the selection back", (one) => one.shows("3 one two Check that every"));
      yield* page.press("Undo");
      yield* page.until("one word", (one) => one.shows("3 one Check that every"));
      yield* page.press("Undo");
      yield* page.until("the text as opened", (one) => !one.shows("Edited"));
    });

    it("replaces Forward with a new destination after going Back", function* () {
      const { page } = yield* mounted(size);
      yield* firstRound(page);
      yield* open(page, "docs/release.md", "It is in Rounds.");
      const opened = yield* page.until("the document", (one) => one.shows(" 3 Check that every"));
      // Moving the caret to another line and scrolling add no step: the
      // first Back still leaves the document.
      yield* page.click(onThirdLine(opened, "Check"));
      yield* page.until("the caret on line 3", (one) => one.shows("Copy #L3"));
      yield* page.wheel("down", onThirdLine(opened, "Check"));
      yield* sleep(50);
      yield* go(page, "←", "the Round", roundShown);
      expect(active(page, "→")).toBe(true);

      // Entering the Round's Source is focus, not somewhere new: Forward stays.
      const round = page.screen();
      yield* page.click(round.locate("# Round one"));
      yield* page.after(round.index);
      yield* sleep(50);
      expect(active(page, "→")).toBe(true);

      // Somewhere new from here: what the Sidekick received.
      yield* firstReceipt(page);
      expect(active(page, "→")).toBe(false);
      yield* page.key("Alt+ArrowRight");
      yield* sleep(100);
      expect(receiptShown(page.screen())).toBe(true);
      expect(page.screen().shows(" 3 Check that every")).toBe(false);

      // Back returns to the Round.
      yield* go(page, "Alt+ArrowLeft", "the Round", (one) => roundShown(one) && !receiptShown(one));
      expect(active(page, "→")).toBe(true);
    });
  });
}

describe("Back and Forward between documents", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const size of [WIDE, MEDIUM]) {
    it(`keeps the screen and Forward when an open is declined or fails at ${size.columns}x${size.rows}`, function* () {
      const { page, project } = yield* mounted(size);
      const release = join(project, "docs/release.md");
      yield* firstRound(page);
      yield* open(page, "docs/release.md", "The first is in Rounds.");
      yield* page.until("the first document", (one) => one.shows(" 3 Check that every"));
      yield* open(page, "docs/other.md", "The second is in Rounds.");
      const second = yield* page.until("the second document", (one) =>
        one.shows("1 Another document."),
      );
      yield* page.click(second.locate("Another"));
      yield* page.after(second.index);
      yield* page.type("mine ");
      yield* page.until("the edit", (one) => one.shows("1 mine Another"));
      yield* pressNumber(page, 1);
      yield* page.until("the Round", roundShown);
      yield* go(page, "←", "the edited second document", (one) => one.shows("1 mine Another"));
      expect(active(page, "→")).toBe(true);

      // Going back to the first asks about the second's unsaved edits.
      yield* go(page, "←", "the question", (one) => one.focuses("Cancel"));
      expect(active(page, "←")).toBe(false);
      expect(active(page, "→")).toBe(false);
      yield* page.key("Alt+ArrowRight");
      yield* sleep(100);
      expect(page.screen().focuses("Cancel")).toBe(true);
      // Keeping it leaves the second showing and both directions as they were.
      yield* page.press("Cancel");
      yield* page.until(
        "the second document again",
        (one) => one.shows("1 mine Another") && one.shows("Undo"),
      );
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(true);

      // A file that cannot be read is said, and changes nothing else.
      yield* rm(release);
      const failed = yield* go(page, "←", "the reason", (one) =>
        one.shows("× docs/release.md does not exist"),
      );
      expect(failed.occurrences("docs/release.md does not exist")).toBe(1);
      expect(failed.shows("1 mine Another")).toBe(true);
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(true);

      // Opened once the person lets it replace the unsaved text.
      yield* writeTextFile(release, SOURCE);
      yield* go(page, "Alt+ArrowLeft", "the question again", (one) => one.focuses("Cancel"));
      yield* page.press("Discard", ANSWERS);
      yield* page.until("the first document from disk", (one) => one.shows(" 3 Check that every"));
      expect(active(page, "→")).toBe(true);
      // The second is closed now, so Forward opens it from disk.
      yield* go(page, "→", "the second document from disk", (one) =>
        one.shows("1 Another document."),
      );
      expect(page.screen().shows("Edited")).toBe(false);
      yield* go(page, "→", "the Round", roundShown);
      expect(active(page, "→")).toBe(false);
    });

    it(`reopens a closed document from disk, or says why it cannot at ${size.columns}x${size.rows}`, function* () {
      const { page, project } = yield* mounted(size);
      const release = join(project, "docs/release.md");
      yield* firstRound(page);
      yield* open(page, "docs/release.md", "It is in Rounds.");
      yield* page.until("the document", (one) => one.shows(" 3 Check that every"));
      yield* page.press("Close");
      yield* page.until("the Round", roundShown);

      // Deleted, it cannot be opened: the Round stays and the Round pane says why.
      yield* rm(release);
      const refused = yield* go(page, "←", "the reason", (one) =>
        one.shows("docs/release.md does not exist"),
      );
      expect(roundShown(refused)).toBe(true);
      expect(refused.occurrences("docs/release.md does not exist")).toBe(1);
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(false);

      // Back on disk, it opens from there.
      yield* writeTextFile(release, SOURCE.replace("Check", "Verify"));
      yield* go(page, "Alt+ArrowLeft", "the document from disk", (one) =>
        one.shows(" 3 Verify that every"),
      );
      expect(page.screen().shows("Edited")).toBe(false);
      yield* go(page, "→", "the Round again", roundShown);
    });
  }
});

/**
 * Edit the second of two documents, go to the Round, back to the edited
 * document, and Back again toward the first: the editor asks about the
 * unsaved edits, with the Round still a step Forward.
 */
function* askedOnTheWayBack(page: ReplPage): Operation<void> {
  yield* firstRound(page);
  yield* open(page, "docs/release.md", "The first is in Rounds.");
  yield* page.until("the first document", (one) => one.shows(" 3 Check that every"));
  yield* open(page, "docs/other.md", "The second is in Rounds.");
  const second = yield* page.until("the second document", (one) =>
    one.shows("1 Another document."),
  );
  yield* page.click(second.locate("Another"));
  yield* page.after(second.index);
  yield* page.type("mine ");
  yield* page.until("the edit", (one) => one.shows("1 mine Another"));
  yield* pressNumber(page, 1);
  yield* page.until("the Round", roundShown);
  yield* go(page, "←", "the edited second document", (one) => one.shows("1 mine Another"));
  yield* go(page, "←", "the question", (one) => one.focuses("Cancel"));
  expect(active(page, "←")).toBe(false);
  expect(active(page, "→")).toBe(false);
}

function receiptShown(one: ScreenReading): boolean {
  return one.shows("Receipt · turn") && !one.shows(" 3 ");
}

/** Open the first result the Sidekick received, which is somewhere new. */
function* firstReceipt(page: ReplPage): Operation<void> {
  const label = "[X] Editor.Open result sent to Sidekick";
  const screen = page.screen();
  const row = screen.rows.findIndex((text) => text.includes(label));
  yield* page.click({ row, column: screen.rows[row].indexOf(label) + 4 });
  yield* page.until("the receipt", receiptShown);
}

describe("Back and Forward while the editor asks", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const size of [WIDE, MEDIUM]) {
    const at = `${size.columns}x${size.rows}`;

    it(`records somewhere else chosen before the question is answered at ${at}`, function* () {
      const { page } = yield* mounted(size);
      yield* askedOnTheWayBack(page);

      // Unanswered, the question stays the editor's, and choosing the Round
      // ends the wait: Back works from there, and what is shown next is recorded.
      yield* pressNumber(page, 1);
      yield* page.until("the Round", roundShown);
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(false);
      yield* firstReceipt(page);
      yield* go(page, "Alt+ArrowLeft", "the Round", (one) => roundShown(one) && !receiptShown(one));
      expect(active(page, "→")).toBe(true);

      // Back to the edited document, where its question still waits.
      yield* go(page, "←", "the edited document and its question", (one) => one.focuses("Cancel"));
      expect(active(page, "←")).toBe(false);
      expect(active(page, "→")).toBe(false);
      yield* page.press("Cancel");
      yield* page.until(
        "the edited text",
        (one) => one.shows("1 mine Another") && one.shows("Undo"),
      );
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(true);
      yield* go(
        page,
        "Alt+ArrowRight",
        "the Round again",
        (one) => roundShown(one) && !receiptShown(one),
      );
    });

    it(`reopens the Round editor it asked over, and lets it leave the question at ${at}`, function* () {
      const { page } = yield* mounted(size);
      yield* askedOnTheWayBack(page);
      yield* page.press("Cancel");
      yield* page.until(
        "the edited text",
        (one) => one.shows("1 mine Another") && one.shows("Undo"),
      );
      yield* pasteDraft(page, "kept draft");

      // Asked from the open Round editor, Cancel opens it again as it is.
      yield* go(page, "Alt+ArrowLeft", "the question", (one) => one.focuses("Cancel"));
      expect(draftOpen(page.screen())).toBe(false);
      yield* page.press("Cancel");
      yield* page.until(
        "the Round editor again",
        (one) => draftOpen(one) && draftShows(one, "kept draft") && one.focuses("New round draft"),
      );
      yield* page.type("!");
      yield* page.until("typing at its caret", (one) => draftShows(one, "kept draft!"));

      // Opening the Round editor over the question leaves it with the editor.
      yield* go(page, "←", "the question again", (one) => one.focuses("Cancel"));
      expect(active(page, "←")).toBe(false);
      yield* page.press("+ New Round");
      yield* page.until(
        "the Round editor",
        (one) => draftOpen(one) && draftShows(one, "kept draft!"),
      );
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(true);
      yield* go(page, "Alt+ArrowRight", "the Round", roundShown);
    });

    it(`stays with the text when a press in it answers the question at ${at}`, function* () {
      const { page } = yield* mounted(size);
      yield* askedOnTheWayBack(page);

      // The press answers Cancel, and keys sent straight after it land there.
      yield* page.click(page.screen().locate("Another"));
      yield* page.type("Z");
      yield* page.until(
        "typed at the press",
        (one) => one.shows("1 mine ZAnother") && !one.shows("Save changes?"),
      );
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(true);

      // Asked from the open Round editor, the press still keeps the document.
      yield* pasteDraft(page, "kept draft");
      yield* go(page, "Alt+ArrowLeft", "the question", (one) => one.focuses("Cancel"));
      yield* page.click(page.screen().locate("ZAnother"));
      yield* page.type("Y");
      const kept = yield* page.until(
        "typed at the second press",
        (one) => one.shows("1 mine YZAnother") && !one.shows("Save changes?"),
      );
      expect(draftOpen(kept)).toBe(false);
      yield* page.press("+ New Round");
      yield* page.until(
        "the draft as it was",
        (one) => draftOpen(one) && draftShows(one, "kept draft"),
      );
    });

    it(`stays with the text when Backtab reaches it while the question stands at ${at}`, function* () {
      const { page } = yield* mounted(size);
      yield* askedOnTheWayBack(page);

      // Focus that reaches the text answers Cancel and ends the wait, with the
      // caret where it was.
      yield* page.key("Backtab");
      yield* page.until("editing by traversal", (one) => !one.shows("Save changes?"));
      yield* page.type("Z");
      yield* page.until("typed at the caret", (one) => one.shows("1 mine ZAnother"));
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(true);

      // Asked from the open Round editor, the text still keeps the keys.
      yield* pasteDraft(page, "kept draft");
      yield* go(page, "Alt+ArrowLeft", "the question", (one) => one.focuses("Cancel"));
      yield* page.key("Backtab");
      yield* page.until("editing by traversal again", (one) => !one.shows("Save changes?"));
      yield* page.type("Y");
      const kept = yield* page.until("typed at the caret again", (one) =>
        one.shows("1 mine ZYAnother"),
      );
      expect(draftOpen(kept)).toBe(false);
      expect(active(page, "←")).toBe(true);
      yield* page.press("+ New Round");
      yield* page.until(
        "the draft as it was",
        (one) => draftOpen(one) && draftShows(one, "kept draft"),
      );
    });

    it(`keeps the place and the history when saving meets a changed file at ${at}`, function* () {
      const { page, project } = yield* mounted(size);
      yield* askedOnTheWayBack(page);
      yield* writeTextFile(join(project, "docs/other.md"), "Changed elsewhere.\n");
      yield* page.press("Save", ANSWERS);
      yield* page.until(
        "the conflict",
        (one) => one.shows("× Changed on disk") && one.focuses("Cancel"),
      );
      expect(active(page, "←")).toBe(false);
      expect(active(page, "→")).toBe(false);
      yield* page.key("Alt+ArrowLeft");
      yield* sleep(100);
      expect(page.screen().shows("× Changed on disk")).toBe(true);

      yield* page.press("Cancel");
      yield* page.until(
        "the edited text",
        (one) => one.shows("1 mine Another") && one.shows("Undo"),
      );
      expect(page.screen().shows(" 3 Check that every")).toBe(false);
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(true);
      // The history is where it was: Forward is the Round, Back asks again.
      yield* go(page, "→", "the Round", roundShown);
      yield* go(page, "←", "the edited document", (one) => one.shows("1 mine Another"));
      yield* go(page, "Alt+ArrowLeft", "the question again", (one) => one.focuses("Cancel"));
    });
  }
});

describe("Back and Forward when a confirmed open fails", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const size of [WIDE, MEDIUM]) {
    const at = `${size.columns}x${size.rows}`;

    it(`says why over the Round editor it returns to at ${at}`, function* () {
      const { page, project } = yield* mounted(size);
      const release = join(project, "docs/release.md");
      yield* askedOnTheWayBack(page);
      yield* page.press("Cancel");
      yield* page.until(
        "the edited text",
        (one) => one.shows("1 mine Another") && one.shows("Undo"),
      );
      yield* pasteDraft(page, "kept draft");

      yield* go(page, "Alt+ArrowLeft", "the question", (one) => one.focuses("Cancel"));
      yield* rm(release);
      yield* page.press("Discard", ANSWERS);
      const failed = yield* page.until(
        "the Round editor and the reason",
        (one) =>
          draftOpen(one) &&
          draftShows(one, "kept draft") &&
          one.shows("docs/release.md does not exist"),
      );
      expect(failed.occurrences("docs/release.md does not exist")).toBe(1);
      expect(failed.focuses("New round draft")).toBe(true);
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(true);
      yield* page.type("!");
      yield* page.until("typing at its caret", (one) => draftShows(one, "kept draft!"));

      // Keeping the edits is no failure: nothing is said once the question goes.
      yield* writeTextFile(release, SOURCE);
      yield* go(page, "←", "the question again", (one) => one.focuses("Cancel"));
      expect(page.screen().shows("does not exist")).toBe(false);
      yield* page.press("Cancel");
      yield* page.until(
        "the Round editor again",
        (one) => draftOpen(one) && draftShows(one, "kept draft!"),
      );
      expect(page.screen().shows("does not exist")).toBe(false);
      yield* go(page, "→", "the Round", roundShown);
    });

    it(`says why over the Round it returns to at ${at}`, function* () {
      const { page, project } = yield* mounted(size);
      yield* firstRound(page);
      yield* open(page, "docs/other.md", "The other is in Rounds.");
      yield* page.until("the other document", (one) => one.shows("1 Another document."));
      yield* pressNumber(page, 1);
      yield* page.until("the Round", roundShown);
      yield* open(page, "docs/release.md", "The release is in Rounds.");
      const opened = yield* page.until("the release document", (one) =>
        one.shows(" 3 Check that every"),
      );
      yield* page.click(onThirdLine(opened, "Check"));
      yield* page.after(opened.index);
      yield* page.type("mine ");
      yield* page.until("the edit", (one) => one.shows("3 mine Check"));
      yield* go(page, "←", "the Round", roundShown);

      // Toward the other document, under the Round, the editor asks first.
      yield* go(page, "←", "the question", (one) => one.focuses("Cancel"));
      yield* rm(join(project, "docs/other.md"));
      yield* page.press("Discard", ANSWERS);
      const failed = yield* page.until(
        "the Round and the reason",
        (one) => roundShown(one) && one.shows("docs/other.md does not exist"),
      );
      expect(failed.occurrences("docs/other.md does not exist")).toBe(1);
      expect(active(page, "←")).toBe(true);
      expect(active(page, "→")).toBe(true);
      yield* go(page, "→", "the edited release document", (one) => one.shows("3 mine Check"));
    });
  }
});

describe("Back and Forward beside running work", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const size of [WIDE, MEDIUM]) {
    it(`leaves a running Round and the Round draft as they are at ${size.columns}x${size.rows}`, function* () {
      const { page } = yield* mounted(size);
      page.repl.fake.script({ held: true, reply: "Prepared." });
      yield* pasteDraft(page, '<Session><Prompt text="prepare" /></Session>');
      yield* page.press("Submit");
      yield* page.repl.fake.holdingTurns(1);
      yield* open(page, "docs/release.md", "It is in Rounds.");
      yield* page.until("the document", (one) => one.shows(" 3 Check that every"));
      yield* pasteDraft(page, "kept draft");
      yield* go(
        page,
        "Alt+ArrowLeft",
        "the running Round",
        (one) => one.shows("Round 1") && !one.shows(" 3 Check that every"),
      );
      expect(page.screen().shows("1 ✓")).toBe(false);
      yield* go(page, "Alt+ArrowRight", "the document", (one) => one.shows(" 3 Check that every"));
      yield* go(page, "←", "the running Round again", (one) => !one.shows(" 3 Check that every"));
      page.repl.fake.releaseTurn();
      yield* page.until("the Round finished", settledRound(1));
      yield* page.press("+ New Round");
      yield* page.until("the draft", (one) => one.shows("kept draft"));
    });
  }
});
