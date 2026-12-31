import type { Stats } from "node:fs";
import { chmod, stat } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { when } from "@effectionx/converge";
import { ensureDir, exists, FsApi, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { forEach } from "@effectionx/stream-helpers";
import { ensure, Ok, resource, scoped, sleep, suspend, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { DOUBLE_CLICK_SECONDS } from "../src/repl/program.ts";
import { Component, retainedSource } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { InMemoryStream } from "@executablemd/durable-streams";
import { API, captureHostFilesAccess, useHostFiles } from "@executablemd/runtime";
import { ReplClipboard } from "../src/repl/clipboard.ts";
import { ReplProjectAccess } from "../src/repl/document-mount.ts";
import { editorDeclaration, editorOpenDeclaration } from "../src/repl/editor/component.ts";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { readRecovery, sha256Text } from "../src/repl/editor/recovery.ts";
import { useEditor } from "../src/repl/editor/service.ts";
import { PAIRED_DIRECTORY } from "../src/repl/sidekick/history.ts";
import { TodoDirectoryWatch } from "../src/repl/todo/watch.ts";
import { mountedExecution, useMountedHost } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading, ScreenScope } from "./support/repl-page.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import {
  backspace,
  chooseOption,
  intoComposer,
  openQuestion,
  typed,
} from "./support/screen-journeys.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";

const LONG =
  "Check that every test has passed and that the changelog names each change before you publish the packages.";
const SOURCE = `# Release\n\n${LONG}\n\nTell the channel.\n`;
/** The answers to a question in the action row, after the question's own words. */
const ANSWERS: ScreenScope = { rightOf: "Cancel" };

/** Mount the REPL over a project of two documents. */
function* mounted(size: { columns: number; rows: number }) {
  const project = yield* useTemporary("xmd-repl-document-");
  yield* ensureDir(join(project, "docs"));
  yield* writeTextFile(join(project, "docs/release.md"), SOURCE);
  yield* writeTextFile(join(project, "docs/other.md"), "Another document.\n");
  const page = yield* useReplPage({ size, projectCwd: project, plugins: [editorPlugin] });
  return { page, project };
}

/** Give the message composer the keystrokes. At 72 columns its pane is a view of its own. */
function* intoMessage(page: ReplPage): Operation<void> {
  if (page.screen().size.columns >= 120) {
    return yield* intoComposer(page);
  }
  yield* page.press("Sidekick", { onRow: "Sessions" });
  const shown = yield* page.until("the Sidekick view", (one) => one.shows("scribe   ↻"));
  const agent = shown.locate("scribe   ↻");
  yield* page.click({ row: agent.row + 2, column: agent.column + 2 });
  yield* page.after(shown.index);
}

/** Have a Sidekick reply ask for one document, and script what it says of the result. */
function* send(page: ReplPage, path: string, answer: string): Operation<void> {
  page.repl.fake.script({ reply: `<Editor.Open path="${path}" />` });
  page.repl.fake.script({ reply: `<Output>${answer}</Output>` });
  yield* intoMessage(page);
  // Numbered, so an earlier message in the chat is not taken for it.
  yield* typed(page, `Message ${page.repl.fake.prompts.length}.`);
  yield* page.press("Send");
}

function* replied(page: ReplPage, answer: string): Operation<void> {
  yield* page.until("the reply", (one) => one.shows(answer) && !one.shows("Stop Sidekick"));
}

/** Ask for a document that cannot be opened until the person answers. */
function* askFor(page: ReplPage, path: string, answer: string): Operation<void> {
  yield* send(page, path, answer);
  yield* page.until("Sidekick's question", (one) => one.shows("Answer Sidekick"));
}

function* answer(page: ReplPage, choice: string): Operation<void> {
  yield* openQuestion(page);
  yield* chooseOption(page, choice);
  yield* page.press("Submit to Sidekick");
}

/** Have a Sidekick reply open one document, and wait for its feedback to be answered. */
function* open(page: ReplPage, path: string, answer: string): Operation<void> {
  yield* send(page, path, answer);
  yield* replied(page, answer);
}

/** Script one multi-step Sidekick exchange and wait for its final Output. */
function* exchange(page: ReplPage, replies: readonly string[], answer: string): Operation<void> {
  for (const one of replies) {
    page.repl.fake.script({ reply: one });
  }
  page.repl.fake.script({ reply: `<Output>${answer}</Output>` });
  yield* intoMessage(page);
  yield* typed(page, `Message ${page.repl.fake.prompts.length}.`);
  yield* page.press("Send");
  yield* replied(page, answer);
}

/** Return keyboard focus to the open document without moving its caret. */
function* focusDocument(page: ReplPage): Operation<void> {
  page.repl.terminal.feed("\x07");
  yield* page.until("focus hints", (one) => one.shows("│ 5 ──"));
  const { index } = page.screen();
  page.repl.terminal.feed("5");
  yield* page.until("hints dismissed", (one) => one.index > index && !one.shows("│ 5 ──"));
}

/** Wrap a unified diff inside a paired `<Editor>` tag with structural indent. */
function editorPatch(path: string, diff: string): string {
  const body = diff
    .replace(/\r?\n$/, "")
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
  return `<Editor path=${JSON.stringify(path)}>\n  \`\`\`diff\n${body}\n  \`\`\`\n</Editor>`;
}

/** Record the text of every write to one project file. */
function* recordWrites(path: string): Operation<readonly string[]> {
  const writes: string[] = [];
  yield* API.Files.around({
    *writeTextFile([request], next) {
      if (request.path === path) {
        writes.push(request.content);
      }
      return yield* next(request);
    },
  });
  return writes;
}

/** Hold the first write of the release notes, before it starts or once its text is on disk. */
function* holdWrite(timing: "before" | "after") {
  const started = withResolvers<void>();
  const release = withResolvers<void>();
  let gated = true;
  yield* API.Files.around({
    *writeTextFile([request], next) {
      if (request.path !== "docs/release.md" || !gated) {
        return yield* next(request);
      }
      gated = false;
      if (timing === "after") {
        const written = yield* next(request);
        started.resolve();
        yield* release.operation;
        return written;
      }
      started.resolve();
      yield* release.operation;
      return yield* next(request);
    },
  });
  return { started: started.operation, release: release.resolve };
}

/** Type before the paragraph, press Save, and have a patch take the typing out while it writes. */
function* restoreDuringSave(page: ReplPage, started: Operation<void>): Operation<string> {
  yield* open(page, "docs/release.md", "Opened.");
  yield* intoDocument(page, page.screen().size);
  yield* page.type("mine ");
  yield* page.until("unsaved edit", (one) => one.shows("3 mine Check"));
  const reply = editorPatch("docs/release.md", `@@ -3,1 +3,1 @@\n-mine ${LONG}\n+${LONG}\n`);
  const before = page.repl.fake.prompts.length;
  page.repl.fake.script({ deltas: [reply.slice(0, 20), reply.slice(20)], holdAfter: 1 });
  page.repl.fake.script({ reply: "<Output>Restored during save.</Output>" });
  yield* intoMessage(page);
  yield* typed(page, "Patch while saving.");
  yield* page.press("Send");
  yield* page.repl.fake.streamingTurns(1);
  yield* page.press("Save", { onRow: "Format" });
  yield* started;
  page.repl.fake.releaseDeltas();
  // deno-lint-ignore require-yield
  yield* when(function* () {
    expect(page.repl.fake.prompts.length).toBeGreaterThanOrEqual(before + 2);
  });
  // Longer than a clean document takes to follow its file.
  yield* sleep(900);
  return page.repl.fake.prompts[before + 1] ?? "";
}

function* showRounds(page: ReplPage, size: { columns: number }): Operation<void> {
  if (size.columns < 120) {
    yield* page.press("Rounds", { onRow: "Sessions" });
  }
}

function* intoDocument(page: ReplPage, size: { columns: number }): Operation<ScreenReading> {
  yield* showRounds(page, size);
  const shown = yield* page.until("the document", (one) => one.shows(" 3 Check that every"));
  const first = shown.locate("Check that every");
  const { index } = page.screen();
  yield* page.click(first);
  // Focus lands with the frame the click asks for.
  yield* page.after(index);
  return shown;
}

for (const size of [
  { columns: 160, rows: 36 },
  { columns: 120, rows: 30 },
  { columns: 72, rows: 20 },
]) {
  describe(`Document editor at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach("packages/cli/tests/repl-document-editor.test.ts"));

    it("selects across a soft wrap, copies it and types over it", function* () {
      const writes: string[] = [];
      yield* ReplClipboard.around({
        // deno-lint-ignore require-yield
        *write([text]) {
          writes.push(text);
          return Ok({ kind: "confirmed" });
        },
      });
      const { page, project } = yield* mounted(size);
      yield* open(page, "docs/release.md", "It is in Rounds.");
      const shown = yield* intoDocument(page, size);
      const from = shown.locate("every test");
      // The row under it holds the same source line, after the wrap.
      const words = shown.rows[from.row + 1]
        .slice(from.column - 11)
        .trim()
        .split(" ");
      const to = shown.locate(words[0], {
        within: {
          top: from.row + 1,
          bottom: from.row + 2,
          left: from.column - 11,
          right: size.columns,
        },
      });
      yield* page.drag(from, { row: to.row, column: to.column + words[0].length - 1 });
      yield* page.key("Copy");
      const end = LONG.indexOf(` ${words[0]} `, LONG.indexOf("every test")) + 1 + words[0].length;
      const expected = LONG.slice(LONG.indexOf("every test"), end);
      yield* page.until("the copy receipt", () => writes.length === 1);
      expect(writes).toEqual([expected]);
      yield* page.type("<cut>");
      const cut = yield* page.until("the typed replacement", (one) =>
        one.shows("Check that <cut>"),
      );
      expect(cut.shows("docs/release.md  Edited")).toBe(true);
      expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);
    });

    it("applies every arrow of a burst from the caret the last one left", function* () {
      const { page } = yield* mounted(size);
      yield* open(page, "docs/release.md", "It is in Rounds.");
      yield* intoDocument(page, size);
      page.repl.terminal.feed("\x1b[C".repeat(3) + "\x1b[B" + "\x1b[A" + "\x1b[C".repeat(3) + "!");
      yield* page.until("the caret the burst reached", (one) => one.shows("3 Check !that every"));
    });

    it("undoes, redoes and saves, and asks before closing unsaved text", function* () {
      const { page, project } = yield* mounted(size);
      const file = join(project, "docs/release.md");
      yield* open(page, "docs/release.md", "It is in Rounds.");
      yield* intoDocument(page, size);
      yield* page.type("one ");
      yield* page.type("two ");
      yield* page.until("both words", (one) => one.shows("3 one two Check"));
      yield* page.press("Undo");
      yield* page.until("the first word alone", (one) => one.shows("3 one Check"));
      yield* page.press("Undo");
      yield* page.until("the text as opened", (one) => !one.shows("Edited"));
      yield* page.press("Redo");
      yield* page.until("the first word again", (one) => one.shows("3 one Check"));
      yield* page.press("Save");
      yield* page.until("the save", (one) => one.shows("3 one Check") && !one.shows("Edited"));
      expect(yield* readTextFile(file)).toBe(SOURCE.replace("Check", "one Check"));

      // Saving gives the text its keys back, and erasing is undone as typing is.
      yield* backspace(page);
      yield* page.until("the erased cell", (one) => one.shows("3 oneCheck"));
      yield* page.press("Close");
      const asked = yield* page.until("the question", (one) => one.focuses("Cancel"));
      expect(asked.shows("Save changes?")).toBe(true);
      // The text stays on screen while the question is answered.
      expect(asked.shows("3 oneCheck")).toBe(true);
      yield* page.key("Enter");
      yield* page.until(
        "the text again",
        (one) => one.shows("3 oneCheck") && !one.shows("Save changes?"),
      );
      yield* page.press("Close");
      yield* page.until("the question again", (one) => one.focuses("Cancel"));
      yield* page.press("Discard", ANSWERS);
      yield* page.until(
        "no document",
        (one) => !one.shows("docs/release.md") && one.focuses("+ New Round"),
      );
      expect(yield* readTextFile(file)).toBe(SOURCE.replace("Check", "one Check"));
    });

    it("keeps, reloads or overwrites a file that changed under unsaved text", function* () {
      const { page, project } = yield* mounted(size);
      const file = join(project, "docs/release.md");
      yield* open(page, "docs/release.md", "It is in Rounds.");
      yield* intoDocument(page, size);
      yield* page.type("mine ");
      yield* page.until("the edit", (one) => one.shows("3 mine Check"));
      yield* writeTextFile(file, "Newer.\n");
      yield* page.press("Save");
      yield* page.until(
        "the choices",
        (one) =>
          one.shows("× Changed on disk") && one.focuses("Cancel") && one.shows("3 mine Check"),
      );
      expect(yield* readTextFile(file)).toBe("Newer.\n");
      yield* page.press("Cancel");
      yield* page.until("the ordinary controls", (one) => one.shows("Undo"));
      yield* page.press("Save");
      yield* page.until("the choices again", (one) => one.focuses("Cancel"));
      yield* page.press("Reload");
      yield* page.until("the newer file", (one) => one.shows("1 Newer.") && !one.shows("Edited"));

      yield* page.type("mine ");
      yield* page.until("the edit of it", (one) => one.shows("mine"));
      yield* writeTextFile(file, "Newest.\n");
      yield* page.press("Save");
      yield* page.until("the choices for it", (one) => one.focuses("Cancel"));
      // Overwrite stands where Save was, so a press there waits out a double-click.
      yield* sleep(DOUBLE_CLICK_SECONDS * 1000);
      yield* page.press("Overwrite");
      yield* page.until("the save", (one) => one.shows("mine") && !one.shows("Edited"));
      expect(yield* readTextFile(file)).toContain("mine ");
      expect(yield* readTextFile(file)).toContain("Newer.");
    });

    it("asks before another file takes the place of unsaved text", function* () {
      const { page, project } = yield* mounted(size);
      yield* open(page, "docs/release.md", "It is in Rounds.");
      yield* intoDocument(page, size);
      yield* page.type("mine ");
      yield* page.until("the edit", (one) => one.shows("3 mine Check"));

      yield* askFor(page, "docs/other.md", "Still the first.");
      yield* answer(page, "Not now");
      yield* replied(page, "Still the first.");
      expect(page.repl.fake.prompts.at(-1)).toContain(
        "docs/other.md was not opened: the person chose to keep editing docs/release.md.",
      );

      yield* askFor(page, "docs/other.md", "Now the second.");
      yield* answer(page, "Save and open");
      yield* replied(page, "Now the second.");
      expect(page.repl.fake.prompts.at(-1)).toContain("Opened docs/other.md in Rounds.");
      expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(
        SOURCE.replace("Check", "mine Check"),
      );
      yield* showRounds(page, size);
      yield* page.until("the second file", (one) => one.shows("1 Another document."));
    });
  });
}

/** The first numbered entry the document's window shows. */
function firstEntry(one: ScreenReading): string | undefined {
  return one.rows.map((row) => /entry (\d\d)/.exec(row)?.[1]).find((at) => at !== undefined);
}

function inkAt(page: ReplPage, at: { column: number; row: number }): number | undefined {
  return page.repl.terminal.screen?.styleAt(at.column, at.row).foreground;
}

for (const size of [
  { columns: 72, rows: 20 },
  { columns: 120, rows: 30 },
]) {
  describe(`Document editor questions in the action row at ${size.columns}x${size.rows}`, () => {
    beforeEach(journalBeforeEach("packages/cli/tests/repl-document-editor.test.ts"));

    it("asks beside or above its answers and keeps the text, caret and window on Cancel", function* () {
      const { page, project } = yield* mounted(size);
      const lines = Array.from(
        { length: 60 },
        (_, at) => `entry ${String(at + 1).padStart(2, "0")}`,
      );
      const file = join(project, "docs/long.md");
      yield* writeTextFile(file, `${lines.join("\n")}\n`);
      yield* open(page, "docs/long.md", "It is in Rounds.");
      yield* showRounds(page, size);
      const shown = yield* page.until("the document", (one) => one.shows("entry 01"));
      yield* page.click(shown.locate("entry 01"));
      yield* page.after(shown.index);
      for (let at = 0; at < 30; at += 1) {
        yield* page.key("ArrowDown");
      }
      yield* page.type("x");
      const edited = yield* page.until(
        "the edit far down",
        (one) => one.shows("xentry 31") && !one.shows("entry 01"),
      );
      const first = firstEntry(edited);

      yield* page.press("Close");
      const asked = yield* page.until(
        "the question",
        (one) => one.shows("Save changes?") && one.focuses("Cancel"),
      );
      const answers = asked.locate("Cancel").row;
      expect(asked.rows[answers]).toMatch(/Cancel +Save +Discard\b/);
      // Beside its answers where the pane is wide enough, and above them where it is not.
      expect(asked.locate("Save changes?").row).toBe(size.columns < 120 ? answers : answers - 1);
      expect(asked.shows("xentry 31")).toBe(true);
      expect(firstEntry(asked)).toBe(first);
      expect(inkAt(page, asked.locate("Save", ANSWERS))).toBe(REPL_PALETTE.focus);
      expect(inkAt(page, asked.locate("Discard", ANSWERS))).toBe(REPL_PALETTE.stopTitle);

      yield* page.key("Escape");
      yield* page.until("editing after Escape", (one) => !one.shows("Save changes?"));
      yield* page.type("!");
      const kept = yield* page.until("typed at the caret", (one) => one.shows("x!entry 31"));
      expect(firstEntry(kept)).toBe(first);

      yield* page.press("Close");
      yield* page.until("the question again", (one) => one.focuses("Cancel"));
      yield* page.key("Enter");
      yield* page.until("editing after Enter", (one) => !one.shows("Save changes?"));
      yield* page.type("?");
      yield* page.until("typed at the same caret", (one) => one.shows("x!?entry 31"));

      // A press in the text answers Cancel and puts the caret where it landed.
      yield* page.press("Close");
      const third = yield* page.until("the question a third time", (one) => one.focuses("Cancel"));
      yield* page.click(third.locate("entry 30"));
      yield* page.until("editing at the press", (one) => !one.shows("Save changes?"));
      yield* page.after(page.screen().index);
      yield* page.type("Z");
      yield* page.until("typed at the press", (one) => one.shows("Zentry 30"));

      yield* page.press("Close");
      yield* page.until("the last question", (one) => one.focuses("Cancel"));
      yield* page.press("Discard", ANSWERS);
      yield* page.until("no document", (one) => !one.shows("docs/long.md"));
      expect(yield* readTextFile(file)).toBe(`${lines.join("\n")}\n`);
    });

    it("ignores the second press of a double-click on Close and on Save", function* () {
      const { page, project } = yield* mounted(size);
      const file = join(project, "docs/release.md");
      yield* open(page, "docs/release.md", "It is in Rounds.");
      yield* intoDocument(page, size);
      yield* page.type("mine ");
      const edited = yield* page.until("the edit", (one) => one.shows("3 mine Check"));

      // Close stands where Discard is then drawn.
      const close = edited.locate("Close");
      yield* page.click(close);
      const asked = yield* page.until("the question", (one) => one.focuses("Cancel"));
      const discard = asked.locate("Discard", ANSWERS);
      expect([discard.row, close.column >= discard.column]).toEqual([close.row, true]);
      yield* page.click(close);
      yield* page.key("ArrowRight");
      yield* page.until(
        "the question still standing",
        (one) => one.shows("Save changes?") && one.focuses("Save"),
      );
      yield* page.key("Escape");
      yield* page.until("editing again", (one) => !one.shows("Save changes?"));
      expect(page.screen().shows("3 mine Check")).toBe(true);

      // Save, then a file changed on disk: the second press reaches no answer.
      yield* writeTextFile(file, "Newer.\n");
      const save = page.screen().locate("Save");
      yield* page.click(save);
      const conflict = yield* page.until(
        "the disk conflict",
        (one) => one.shows("× Changed on disk") && one.focuses("Cancel"),
      );
      expect(conflict.rows[conflict.locate("Cancel").row]).toMatch(/Cancel +Reload +Overwrite\b/);
      expect(inkAt(page, conflict.locate("Reload"))).toBe(REPL_PALETTE.stopTitle);
      expect(inkAt(page, conflict.locate("Overwrite"))).toBe(REPL_PALETTE.stopTitle);
      yield* page.click(save);
      yield* page.key("ArrowRight");
      yield* page.until(
        "the conflict still standing",
        (one) => one.shows("× Changed on disk") && one.focuses("Reload"),
      );
      expect(yield* readTextFile(file)).toBe("Newer.\n");
      expect(page.screen().shows("3 mine Check")).toBe(true);

      // Typing after the conflict resumes editing.
      yield* page.key("ArrowLeft");
      yield* page.until("Cancel again", (one) => one.focuses("Cancel"));
      yield* page.type("more ");
      yield* page.until("editing once more", (one) => !one.shows("× Changed on disk"));
      yield* page.until("typed on", (one) => one.shows("3 mine more Check"));
    });

    it("answers Cancel when focus moves back into the text or a press lands in it", function* () {
      const { page } = yield* mounted(size);
      yield* open(page, "docs/release.md", "It is in Rounds.");
      yield* intoDocument(page, size);
      yield* page.type("mine ");
      yield* page.until("the edit", (one) => one.shows("3 mine Check"));
      yield* page.press("Close");
      yield* page.until(
        "the question",
        (one) => one.shows("Save changes?") && one.focuses("Cancel"),
      );

      // Backtab reaches the text, which answers Cancel with the caret kept.
      yield* page.key("Backtab");
      yield* page.until(
        "editing by traversal",
        (one) => !one.shows("Save changes?") && one.shows("Close"),
      );
      yield* page.type("more ");
      yield* page.until("typed at the caret", (one) => one.shows("3 mine more Check"));

      // Keys sent straight after a press in the text land where it did.
      yield* page.press("Close");
      const asked = yield* page.until(
        "the question again",
        (one) => one.shows("Save changes?") && one.focuses("Cancel"),
      );
      yield* page.click(asked.locate("Check"));
      yield* page.type("Z");
      yield* page.until("typed at the press", (one) => one.shows("3 mine more ZCheck"));
      expect(page.screen().shows("Save changes?")).toBe(false);
    });

    for (const disk of ["changed", "deleted"] as const) {
      it(`keeps the text and the file when a double-click on Save meets a ${disk} file`, function* () {
        const { page, project } = yield* mounted(size);
        const file = join(project, "docs/release.md");
        yield* open(page, "docs/release.md", "It is in Rounds.");
        yield* intoDocument(page, size);
        yield* page.type("mine ");
        yield* page.until("the edit", (one) => one.shows("3 mine Check"));
        if (disk === "changed") {
          yield* writeTextFile(file, "Newer.\n");
        } else {
          yield* rm(file);
        }
        yield* page.press("Close");
        const asked = yield* page.until(
          "the question",
          (one) => one.shows("Save changes?") && one.focuses("Cancel"),
        );
        // The second press moves a cell within the same Save.
        const save = asked.locate("Save", ANSWERS);
        yield* page.click(save);
        const conflict = yield* page.until(
          "the disk conflict",
          (one) =>
            one.shows(disk === "changed" ? "× Changed on disk" : "× Deleted on disk") &&
            one.focuses("Cancel"),
        );
        yield* page.click({ row: save.row, column: save.column + 1 });
        yield* page.key("ArrowRight");
        const standing = yield* page.until(
          "the conflict still standing",
          (one) =>
            one.shows(disk === "changed" ? "× Changed on disk" : "× Deleted on disk") &&
            one.focuses(disk === "changed" ? "Reload" : "Save"),
        );
        expect(standing.shows("3 mine Check")).toBe(true);
        expect(conflict.shows("3 mine Check")).toBe(true);
        if (disk === "changed") {
          expect(yield* readTextFile(file)).toBe("Newer.\n");
        } else {
          expect(yield* exists(file)).toBe(false);
        }
      });
    }
  });
}

describe("Document editor", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/repl-document-editor.test.ts"));
  const size = { columns: 120, rows: 30 };

  it("withdraws the question when Sidekick is stopped, and changes nothing", function* () {
    const { page, project } = yield* mounted(size);
    yield* open(page, "docs/release.md", "It is in Rounds.");
    yield* intoDocument(page, size);
    yield* page.type("mine ");
    yield* page.until("the edit", (one) => one.shows("3 mine Check"));
    yield* askFor(page, "docs/other.md", "Never said.");
    yield* page.press("Stop Sidekick");
    yield* page.until(
      "no question",
      (one) => !one.shows("Answer Sidekick") && !one.shows("Stop Sidekick"),
    );
    const { rows } = page.screen();
    expect(rows.some((row) => row.includes("○ Discard"))).toBe(false);
    expect(page.screen().shows("3 mine Check")).toBe(true);
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);
  });

  it("discards the first file's edits when the person says so", function* () {
    const { page, project } = yield* mounted(size);
    yield* open(page, "docs/release.md", "It is in Rounds.");
    yield* intoDocument(page, size);
    yield* page.type("mine ");
    yield* page.until("the edit", (one) => one.shows("3 mine Check"));
    yield* askFor(page, "docs/other.md", "Now the second.");
    yield* answer(page, "Discard");
    yield* page.until(
      "the second file",
      (one) => one.shows("1 Another document.") && !one.shows("Edited"),
    );
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);
  });

  it("shows a file it has open again, with its unsaved text", function* () {
    const { page } = yield* mounted(size);
    yield* open(page, "docs/release.md", "It is in Rounds.");
    yield* intoDocument(page, size);
    yield* page.type("mine ");
    yield* page.press("+ New Round");
    yield* page.type("Check the tags");
    yield* page.until("the draft", (one) => one.shows("Check the tags"));
    // Asked for again, it leaves the draft being written where it is.
    yield* open(page, "docs/../docs/release.md", "It was open already.");
    expect(page.repl.fake.prompts.at(-1)).toContain(
      "docs/release.md is open in Rounds, with unsaved edits.",
    );
    expect(page.screen().shows("New round draft")).toBe(true);
    yield* page.press("Open", { onRow: "docs/release.md  Edited" });
    const shown = yield* page.until("the edited text", (one) => one.shows("3 mine Check"));
    expect(/\+ New Round +Draft/.test(shown.rows.join("\n"))).toBe(true);
  });

  it("leaves the document showing when Sidekick writes a round draft", function* () {
    const { page } = yield* mounted(size);
    yield* open(page, "docs/release.md", "It is in Rounds.");
    page.repl.fake.script({ reply: "<REPL.EntryInput>\nCheck the tags.\n</REPL.EntryInput>" });
    page.repl.fake.script({ reply: "<Output>It is drafted.</Output>" });
    yield* intoComposer(page);
    yield* typed(page, "Draft a round");
    yield* page.press("Send");
    const shown = yield* page.until("the reply", (one) => one.shows("It is drafted."));
    expect(/\+ New Round +Draft/.test(shown.rows.join("\n"))).toBe(true);
    expect(shown.shows(" 3 Check that every")).toBe(true);
    yield* page.press("+ New Round");
    yield* page.until("the draft", (one) => one.shows("Check the tags."));
  });

  it("takes a newer file while nothing is unsaved, and keeps unsaved text over one", function* () {
    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    yield* open(page, "docs/release.md", "It is in Rounds.");
    yield* intoDocument(page, size);
    yield* writeTextFile(file, SOURCE.replace("Check", "Verify"));
    yield* page.until("the newer file", (one) => one.shows("3 Verify that every"));
    yield* page.type("mine ");
    yield* page.until("the edit", (one) => one.shows("mine"));
    yield* writeTextFile(file, "Newest.\n");
    // Longer than a clean document takes to follow its file.
    yield* sleep(600);
    expect(page.screen().shows("mine")).toBe(true);
    expect(page.screen().shows("Newest.")).toBe(false);
  });

  it("restores unsaved edits on reopen without replaying prompts, and opens nothing when clean", function* () {
    const project = yield* useTemporary("xmd-repl-document-");
    const file = join(project, "release.md");
    yield* writeTextFile(file, SOURCE);
    const plugins = [editorPlugin];
    const host = yield* useMountedHost({ projectCwd: project, plugins });
    const page = yield* useReplPage({ size, host, projectCwd: project, plugins });
    yield* open(page, "release.md", "It is in Rounds.");
    yield* intoDocument(page, size);
    yield* page.type("mine ");
    yield* page.until("the edit", (one) => one.shows("3 mine Check"));
    const { length } = host.fake.prompts;
    page.repl.terminal.end();
    yield* when(function* () {
      expect(page.repl.outcome()?.ok).toBe(true);
    });
    const outcome = page.repl.outcome();
    if (outcome === undefined || !outcome.ok) {
      throw new Error("the command returned no location");
    }
    expect(outcome.value.unsavedDocument).toBe("release.md");
    const { location } = outcome.value;
    const again = yield* useReplPage({ size, host, projectCwd: project, plugins, location });
    const shown = yield* again.until(
      "the restored unsaved document",
      (one) =>
        one.shows("It is in Rounds.") &&
        one.shows("release.md  Edited") &&
        one.shows("3 mine Check"),
    );
    expect(shown.shows("Changed on disk")).toBe(false);
    expect(host.fake.prompts).toHaveLength(length);
    expect(yield* readTextFile(file)).toBe(SOURCE);
    // Discarding removes the kept copy so a later reopen opens nothing again.
    yield* again.press("Close");
    yield* again.until("close prompt", (one) => one.focuses("Cancel"));
    yield* again.press("Discard", ANSWERS);
    yield* again.until("document closed", (one) => !one.shows("release.md"));
    // The reply's records are done with, so asking again reads the file afresh.
    yield* open(again, "release.md", "It is open again.");
    yield* again.until(
      "the file",
      (one) => one.shows("3 Check that every") && !one.shows("Edited"),
    );
    again.repl.terminal.end();
    yield* when(function* () {
      expect(again.repl.outcome()?.ok).toBe(true);
    });
    const cleanOutcome = again.repl.outcome();
    if (cleanOutcome === undefined || !cleanOutcome.ok) {
      throw new Error("the command returned no location");
    }
    expect(cleanOutcome.value.unsavedDocument).toBeUndefined();
    const third = yield* useReplPage({
      size,
      host,
      projectCwd: project,
      plugins,
      location: cleanOutcome.value.location,
    });
    const cleanShown = yield* third.until("the saved chat", (one) =>
      one.shows("It is open again."),
    );
    expect(cleanShown.shows("release.md")).toBe(false);
  });

  it("keeps what was saved while an older reading of the file was still arriving", function* () {
    const held = withResolvers<void>();
    const release = withResolvers<void>();
    let reads = 0;
    yield* API.Fs.around({
      *readTextFile([path], next) {
        const text = yield* next(path);
        reads += path.endsWith("release.md") ? 1 : 0;
        // The first reading opens the file, and the second looks for a newer one.
        if (path.endsWith("release.md") && reads === 2) {
          held.resolve();
          yield* release.operation;
        }
        return text;
      },
    });
    const { page } = yield* mounted(size);
    yield* open(page, "docs/release.md", "It is in Rounds.");
    yield* intoDocument(page, size);
    yield* held.operation;
    yield* page.type("mine ");
    yield* page.until("the edit", (one) => one.shows("3 mine Check"));
    yield* page.press("Save");
    yield* page.until("the save", (one) => !one.shows("Edited"));
    release.resolve();
    yield* sleep(300);
    expect(page.screen().shows("3 mine Check")).toBe(true);
  });

  it("says when the file was deleted, and writes it back when asked", function* () {
    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    yield* open(page, "docs/release.md", "It is in Rounds.");
    yield* intoDocument(page, size);
    yield* page.type("mine ");
    yield* page.until("the edit", (one) => one.shows("3 mine Check"));
    yield* rm(file);
    yield* page.press("Save");
    yield* page.until("the choices", (one) => one.shows("× Deleted on disk"));
    expect(yield* exists(file)).toBe(false);
    yield* page.press("Save", ANSWERS);
    yield* page.until("the save", (one) => !one.shows("Edited"));
    expect(yield* readTextFile(file)).toBe(SOURCE.replace("Check", "mine Check"));
  });

  it("writes back the line endings a file came with", function* () {
    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/windows.md");
    yield* writeTextFile(file, "One\r\nTwo\r\n");
    yield* open(page, "docs/windows.md", "It is in Rounds.");
    const { index } = page.screen();
    yield* page.click(page.screen().locate("One"));
    yield* page.after(index);
    yield* page.key("End");
    yield* page.key("Enter");
    yield* page.type("Half");
    yield* page.until("the new line", (one) => one.shows("2 Half") && one.shows("3 Two"));
    yield* page.press("Save");
    yield* page.until("the save", (one) => !one.shows("Edited"));
    expect(yield* readTextFile(file)).toBe("One\r\nHalf\r\nTwo\r\n");
  });

  if (process.platform !== "win32") {
    it("saves a script without taking its execute permission", function* () {
      const { page, project } = yield* mounted(size);
      const file = join(project, "docs/publish.sh");
      yield* writeTextFile(file, "echo one\n");
      yield* until(chmod(file, 0o755));
      yield* open(page, "docs/publish.sh", "It is in Rounds.");
      const { index } = page.screen();
      yield* page.click(page.screen().locate("echo one"));
      yield* page.after(index);
      yield* page.type("x");
      yield* page.until("the edit", (one) => one.shows("Edited"));
      yield* page.press("Save");
      yield* page.until("the save", (one) => !one.shows("Edited"));
      expect(yield* readTextFile(file)).toBe("xecho one\n");
      expect(((yield* until(stat(file))).mode & 0o777).toString(8)).toBe("755");
    });
  }

  it("refuses a file Sidekick may not read, and says why", function* () {
    const { page, project } = yield* mounted(size);
    yield* ensureDir(join(project, ".git"));
    yield* writeTextFile(join(project, ".git/config"), "[core]\n");
    yield* writeTextFile(join(project, "image.md"), "\0\0");
    yield* writeTextFile(
      join(project, "keys.md"),
      `-----BEGIN RSA PRIVATE KEY-----\n${"MIIEpAIBAAKCAQEA".repeat(8)}\n-----END RSA PRIVATE KEY-----\n`,
    );
    for (const [path, why] of [
      ["docs/none.md", "docs/none.md does not exist"],
      ["docs", "docs is a directory"],
      ["../outside.md", "../outside.md is outside the project"],
      ["/etc/hosts", "/etc/hosts is absolute"],
      [".git/config", ".git/config is not a file Sidekick may read"],
      ["image.md", "image.md is not a UTF-8 text file"],
      ["keys.md", "keys.md holds text that looks like a secret"],
    ]) {
      yield* open(page, path, `Refused ${path}.`);
      expect(page.repl.fake.prompts.at(-1)).toContain(`${why}`);
      expect(page.repl.fake.prompts.at(-1)).toContain("so it was not opened.");
      expect(page.screen().shows("Undo")).toBe(false);
    }
  });

  it("opens, switches and closes without registering native directory watches or waiting on slow file checks", function* () {
    const nativeWatches: string[] = [];
    const baseWatch = yield* TodoDirectoryWatch.expect();
    yield* TodoDirectoryWatch.set((events) =>
      resource(function* (provide) {
        nativeWatches.push(`${events.base}:${events.name}`);
        yield* baseWatch(events);
        yield* provide(undefined);
      }),
    );

    const releaseStarted = withResolvers<void>();
    const releaseGate = withResolvers<void>();
    const releaseClosed = withResolvers<void>();
    let releaseBlocked = true;
    let inRuntimeStat = 0;

    yield* API.Fs.around({
      *stat([path], next) {
        inRuntimeStat += 1;
        try {
          return yield* next(path);
        } finally {
          inRuntimeStat -= 1;
        }
      },
    });
    yield* FsApi.around({
      *stat([path], next) {
        const key = String(path);
        if (inRuntimeStat === 0 && key.endsWith("docs/release.md") && releaseBlocked) {
          releaseBlocked = false;
          return yield* scoped(function* () {
            yield* ensure(() => {
              releaseClosed.resolve();
            });
            releaseStarted.resolve();
            yield* releaseGate.operation;
            return yield* next(path);
          });
        }
        return yield* next(path);
      },
    });

    const { page, project } = yield* mounted(size);
    const afterMount = nativeWatches.length;

    // Opening settles the reply even while the document's initial stat check is still blocked.
    yield* open(page, "docs/release.md", "Release is in Rounds.");
    expect(page.screen().shows(" 3 Check that every")).toBe(true);
    yield* releaseStarted.operation;

    // An external write arriving during the read-to-watch handoff is loaded once the check finishes.
    yield* writeTextFile(join(project, "docs/release.md"), SOURCE.replace("Check", "Confirm"));
    releaseGate.resolve();
    yield* releaseClosed.operation;
    yield* page.until("the handoff reload", (one) => one.shows("3 Confirm that every"));

    // Switching and closing register no native directory watches.
    yield* open(page, "docs/other.md", "Other is in Rounds.");
    expect(page.screen().shows("1 Another document.")).toBe(true);
    yield* page.press("Close");
    yield* page.until("closed document", (one) => !one.shows("docs/other.md"));
    expect(nativeWatches.slice(afterMount)).toEqual([]);
  });

  it("cancels slow teardown during fast switches and close without applying stale reads", function* () {
    const firstStarted = withResolvers<void>();
    const firstTeardownStarted = withResolvers<void>();
    const firstTeardownGate = withResolvers<void>();
    const thirdInitialCheckDone = withResolvers<void>();
    const observed: string[] = [];
    let firstBlocked = true;
    let inRuntimeStat = 0;
    let thirdReads = 0;

    yield* API.Fs.around({
      *stat([path], next) {
        inRuntimeStat += 1;
        try {
          return yield* next(path);
        } finally {
          inRuntimeStat -= 1;
        }
      },
      *readTextFile([path], next) {
        const text = yield* next(path);
        if (path.endsWith("docs/third.md")) {
          thirdReads += 1;
          // Read 1 opens third.md; read 2 completes its initial handoff check.
          if (thirdReads === 2) {
            thirdInitialCheckDone.resolve();
          }
        }
        return text;
      },
    });
    yield* FsApi.around({
      *stat([path], next) {
        if (inRuntimeStat === 0) {
          const key = String(path);
          if (
            key.endsWith("docs/release.md") ||
            key.endsWith("docs/other.md") ||
            key.endsWith("docs/third.md")
          ) {
            observed.push(key.slice(key.indexOf("docs/")));
          }
          if (key.endsWith("docs/release.md") && firstBlocked) {
            firstBlocked = false;
            return yield* scoped(function* () {
              yield* ensure(function* () {
                firstTeardownStarted.resolve();
                yield* firstTeardownGate.operation;
              });
              firstStarted.resolve();
              yield* withResolvers<void>().operation;
              return yield* next(path);
            });
          }
        }
        return yield* next(path);
      },
    });

    const { page, project } = yield* mounted(size);
    const third = join(project, "docs/third.md");
    yield* writeTextFile(third, "Third file.\n");

    yield* open(page, "docs/release.md", "First open.");
    yield* firstStarted.operation;

    // Switch to other.md, starting release.md's blocked teardown, then immediately switch to third.md.
    yield* open(page, "docs/other.md", "Second open.");
    yield* firstTeardownStarted.operation;
    yield* open(page, "docs/third.md", "Third open.");
    expect(page.screen().shows("1 Third file.")).toBe(true);

    // Releasing teardown skips the superseded other.md watch and follows third.md directly.
    firstTeardownGate.resolve();
    yield* thirdInitialCheckDone.operation;
    expect(observed.includes("docs/other.md")).toBe(false);

    // Write after third.md's initial check finishes so steady-state polling must detect it.
    yield* writeTextFile(third, "Third updated.\n");
    yield* page.until("the third file reload", (one) => one.shows("1 Third updated."));

    // Closing stops following so later external writes never reopen or mutate the pane.
    yield* page.press("Close");
    yield* page.until("no document after close", (one) => !one.shows("docs/third.md"));
    const countAfterClose = observed.length;
    yield* writeTextFile(third, "After close.\n");
    yield* sleep(400);
    expect(observed.length).toBe(countAfterClose);
    expect(page.screen().shows("After close.")).toBe(false);
  });

  it("closes immediately while previous teardown is gated without following the closed path", function* () {
    const firstStarted = withResolvers<void>();
    const firstTeardownStarted = withResolvers<void>();
    const firstTeardownGate = withResolvers<void>();
    const observed: string[] = [];
    let firstBlocked = true;
    let inRuntimeStat = 0;

    yield* API.Fs.around({
      *stat([path], next) {
        inRuntimeStat += 1;
        try {
          return yield* next(path);
        } finally {
          inRuntimeStat -= 1;
        }
      },
    });
    yield* FsApi.around({
      *stat([path], next) {
        if (inRuntimeStat === 0) {
          const key = String(path);
          if (key.endsWith("docs/release.md") || key.endsWith("docs/other.md")) {
            observed.push(key.slice(key.indexOf("docs/")));
          }
          if (key.endsWith("docs/release.md") && firstBlocked) {
            firstBlocked = false;
            return yield* scoped(function* () {
              yield* ensure(function* () {
                firstTeardownStarted.resolve();
                yield* firstTeardownGate.operation;
              });
              firstStarted.resolve();
              yield* withResolvers<void>().operation;
              return yield* next(path);
            });
          }
        }
        return yield* next(path);
      },
    });

    const { page, project } = yield* mounted(size);
    yield* open(page, "docs/release.md", "First open.");
    yield* firstStarted.operation;

    // Switch to other.md (gating release.md's teardown), then Close while teardown is still blocked.
    yield* open(page, "docs/other.md", "Second open.");
    yield* firstTeardownStarted.operation;
    yield* page.press("Close");
    yield* page.until("closed during gated teardown", (one) => !one.shows("docs/other.md"));

    firstTeardownGate.resolve();
    yield* writeTextFile(join(project, "docs/other.md"), "Written after close.\n");
    yield* sleep(400);
    expect(observed.includes("docs/other.md")).toBe(false);
    expect(page.screen().shows("Written after close.")).toBe(false);
  });

  it("reconciles a clean document after the initial check when metadata is constant or unavailable", function* () {
    const initialDone = withResolvers<void>();
    const failingBaselineDone = withResolvers<void>();
    let releaseReads = 0;
    let inRuntimeStat = 0;
    let mode: "live" | "frozen" | "failing" = "live";
    let frozenStat: Stats | undefined;

    yield* API.Fs.around({
      *stat([path], next) {
        inRuntimeStat += 1;
        try {
          return yield* next(path);
        } finally {
          inRuntimeStat -= 1;
        }
      },
      *readTextFile([path], next) {
        const text = yield* next(path);
        if (path.endsWith("docs/release.md")) {
          releaseReads += 1;
          if (releaseReads === 2) {
            initialDone.resolve();
          }
          if (mode === "failing") {
            failingBaselineDone.resolve();
          }
        }
        return text;
      },
    });
    yield* FsApi.around({
      *stat([path], next) {
        const key = String(path);
        if (inRuntimeStat === 0 && key.endsWith("docs/release.md")) {
          if (mode === "failing") {
            throw new Error("stat unavailable");
          }
          if (mode === "frozen" && frozenStat !== undefined) {
            return frozenStat;
          }
          const info = yield* next(path);
          frozenStat ??= info;
          return info;
        }
        return yield* next(path);
      },
    });

    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    yield* open(page, "docs/release.md", "It is in Rounds.");
    yield* intoDocument(page, size);
    yield* initialDone.operation;

    // Bounded idle cost: clean idle does not read on every 200 ms poll or on caret movement.
    mode = "frozen";
    const readsAtIdleStart = releaseReads;
    yield* page.key("ArrowRight");
    yield* page.key("ArrowRight");
    yield* sleep(500);
    expect(releaseReads - readsAtIdleStart).toBeLessThanOrEqual(1);

    // Same-length write with completely frozen metadata still reconciles via periodic check.
    yield* writeTextFile(file, SOURCE.replace("Check", "Probe"));
    yield* page.until("reload with constant metadata", (one) => one.shows("3 Probe that every"));

    // Wait for one read under failing stat so stamp is already undefined, then verify repeated
    // undefined === undefined metadata failures still reconcile clean content on disk.
    mode = "failing";
    yield* failingBaselineDone.operation;
    yield* writeTextFile(file, SOURCE.replace("Check", "Audit"));
    yield* page.until("reload with unavailable metadata", (one) => one.shows("3 Audit that every"));
  });

  it("retains the reload obligation across an edit during a gated read, Undo, and a failed read", function* () {
    const initialDone = withResolvers<void>();
    const gatedReadStarted = withResolvers<void>();
    const gatedReadRelease = withResolvers<void>();
    let releaseReads = 0;
    let failNextRead = false;

    yield* API.Fs.around({
      *readTextFile([path], next) {
        if (path.endsWith("docs/release.md")) {
          releaseReads += 1;
          if (releaseReads === 3) {
            gatedReadStarted.resolve();
            yield* gatedReadRelease.operation;
          }
          if (failNextRead) {
            failNextRead = false;
            throw new Error("transient read failure");
          }
          const text = yield* next(path);
          if (releaseReads === 2) {
            initialDone.resolve();
          }
          return text;
        }
        return yield* next(path);
      },
    });

    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    yield* open(page, "docs/release.md", "It is in Rounds.");
    yield* intoDocument(page, size);
    yield* initialDone.operation;

    // External change triggers read 3; edit arrives while read 3 is in flight.
    yield* writeTextFile(file, SOURCE.replace("Check", "Fresh"));
    yield* gatedReadStarted.operation;
    yield* page.type("mine ");
    yield* page.until("dirty edit during read", (one) => one.shows("3 mine Check"));
    gatedReadRelease.resolve();
    yield* sleep(300);
    expect(page.screen().shows("3 mine Check")).toBe(true);

    // Undo returns to clean; without another disk write, the retained check reloads the file.
    yield* page.press("Undo");
    yield* page.until("reload after Undo", (one) => one.shows("3 Fresh that every"));

    // A transient read failure does not permanently consume the check either.
    failNextRead = true;
    yield* writeTextFile(file, SOURCE.replace("Check", "Again"));
    yield* page.until("reload after failed read", (one) => one.shows("3 Again that every"));
  });

  it("reads and patches an unsaved document while a Round runs, refuses stale diffs, preserves caret and Undo, and keeps disk reads separate", function* () {
    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    const initial = [
      "# Release",
      "",
      "Intro line.",
      "",
      "Check that all tests pass.",
      "Keep notes updated.",
      "",
      "Footer line.",
      "",
    ].join("\n");
    yield* writeTextFile(file, initial);

    // Start a running Round that reads docs/release.md from disk before and after pausing.
    const roundSource = [
      '<File path="docs/release.md" as="diskBefore" />',
      "DISK-BEFORE:{diskBefore}",
      '<Elicit as="held">',
      "Hold Round 1",
      '<Form.Input name="go" label="Go" required />',
      "</Elicit>",
      '<File path="docs/release.md" as="diskAfter" />',
      "DISK-AFTER:{diskAfter}",
    ].join("\n");
    yield* page.press("+ New Round");
    yield* page.until("empty draft", (one) => one.focuses("New round draft"));
    yield* page.type(roundSource);
    yield* page.until("draft populated", (one) => one.shows("DISK-BEFORE:"));
    yield* page.press("Submit");
    yield* page.until("running Round 1", (one) => one.shows("● Round 1") && one.shows("Stop"));

    // Open the document while Round 1 is running and add an unsaved paragraph.
    yield* open(page, "docs/release.md", "Opened release.");
    const shown = yield* page.until("release text", (one) => one.shows("5 Check that all tests"));
    const atLine5 = shown.locate("Check that all tests");
    const { index: clickIndex } = page.screen();
    yield* page.click(atLine5);
    yield* page.after(clickIndex);
    yield* page.type("UNSAVED-PARA ");
    yield* page.until(
      "unsaved paragraph",
      (one) => one.shows("5 UNSAVED-PARA Check") && one.shows("docs/release.md  Edited"),
    );

    // Sidekick receives the open path and unsaved state, reads live text via <Editor>,
    // while REPL.File.Read and REPL.Search read disk.
    const beforeExchange = page.repl.fake.prompts.length;
    yield* exchange(
      page,
      [
        [
          '<Editor path="docs/release.md" />',
          '<REPL.File.Read request={{"path":"docs/release.md"}} />',
          '<REPL.Search query="UNSAVED-PARA" scope="files" />',
        ].join("\n"),
      ],
      "Read live and disk.",
    );
    expect(page.repl.fake.prompts[beforeExchange]).toContain(
      'Open document in Rounds: docs/release.md (unsaved edits). Read its live text with <Editor path="docs/release.md" />',
    );
    const readFeedback = page.repl.fake.prompts[beforeExchange + 1] ?? "";
    expect(readFeedback).toContain('"path": "docs/release.md"');
    expect(readFeedback).toContain('"saved": false');
    expect(readFeedback).toContain("UNSAVED-PARA Check that all tests pass.");
    expect(readFeedback).toContain("## REPL.File.Read");
    expect(readFeedback).toContain("## REPL.Search");
    // REPL.File.Read returns disk text only, and REPL.Search finds no matches on disk.
    const fileReadSection =
      (readFeedback.split("## REPL.File.Read")[1] ?? "").split("## REPL.Search")[0] ?? "";
    expect(fileReadSection).toContain("Check that all tests pass.");
    expect(fileReadSection).not.toContain("UNSAVED-PARA");
    const searchSection = readFeedback.split("## REPL.Search")[1] ?? "";
    expect(searchSection).toContain('"matches": []');

    // Person edits line 6 before a stale patch targeting lines 5-6 arrives.
    const line6 = page.screen().locate("Keep notes updated.");
    const { index: line6Click } = page.screen();
    yield* page.click(line6);
    yield* page.after(line6Click);
    yield* page.type("PERSON-EDIT ");
    yield* page.until("person edit", (one) => one.shows("6 PERSON-EDIT Keep notes"));

    const staleDiff = [
      "@@ -5,2 +5,2 @@",
      "-UNSAVED-PARA Check that all tests pass.",
      "-Keep notes updated.",
      "+Stale replacement.",
      "+Still stale.",
    ].join("\n");
    const beforeStale = page.repl.fake.prompts.length;
    yield* exchange(page, [editorPatch("docs/release.md", staleDiff)], "Stale refused.");
    const staleFeedback = page.repl.fake.prompts[beforeStale + 1] ?? "";
    expect(staleFeedback).toContain("no longer matches");
    // Buffer, disk and undo stack are intact after refusal.
    expect(page.screen().shows("6 PERSON-EDIT Keep notes")).toBe(true);
    expect(yield* readTextFile(file)).toBe(initial);

    // Sidekick rereads and patches line 5; place caret on Footer line below to verify preservation.
    const footer = page.screen().locate("Footer line.");
    const { index: footerClick } = page.screen();
    yield* page.click(footer);
    yield* page.after(footerClick);
    const freshDiff = [
      "@@ -5,2 +5,2 @@",
      "-UNSAVED-PARA Check that all tests pass.",
      "+SIDEKICK-REVISED tests and changelog.",
      " PERSON-EDIT Keep notes updated.",
    ].join("\n");
    const beforeRetry = page.repl.fake.prompts.length;
    yield* exchange(
      page,
      ['<Editor path="docs/release.md" />', editorPatch("docs/release.md", freshDiff)],
      "Patched after reread.",
    );
    const patchFeedback = page.repl.fake.prompts[beforeRetry + 2] ?? "";
    expect(patchFeedback).toContain('"saved": false');
    expect(patchFeedback).toContain('"notice": "In the editor, not saved."');
    expect(page.screen().shows("5▎SIDEKICK-REVISED tests")).toBe(true);
    expect(page.screen().shows("docs/release.md  Edited")).toBe(true);
    expect(yield* readTextFile(file)).toBe(initial);

    // Caret stayed anchored on Footer line even though line 5 changed length above it.
    yield* focusDocument(page);
    yield* page.type(">");
    yield* page.until("caret stayed on footer", (one) => one.shows("8 >Footer line."));

    // Undo reverts the '>' typing, then one Undo reverts Sidekick's patch restoring the person's paragraph.
    yield* page.press("Undo");
    yield* page.until("typing undone", (one) => one.shows("8 Footer line."));
    yield* page.press("Undo");
    yield* page.until("patch undone", (one) => one.shows("5 UNSAVED-PARA Check"));
    expect(page.screen().shows("6 PERSON-EDIT Keep notes")).toBe(true);

    // Control: unrelated edit below the patch target (on line 8) still lets a patch on line 5 apply.
    const footerAgain = page.screen().locate("Footer line.");
    const { index: footerAgainClick } = page.screen();
    yield* page.click(footerAgain);
    yield* page.after(footerAgainClick);
    yield* page.type("BELOW ");
    yield* page.until("edit below patch", (one) => one.shows("8 BELOW Footer line."));
    yield* exchange(page, [editorPatch("docs/release.md", freshDiff)], "Applied with edit below.");
    expect(page.screen().shows("5▎SIDEKICK-REVISED tests")).toBe(true);
    expect(page.screen().shows("8 BELOW Footer line.")).toBe(true);
    // Caret stayed right after "BELOW " on line 8.
    yield* focusDocument(page);
    yield* page.type("!");
    yield* page.until("caret kept below patch", (one) => one.shows("8 BELOW !Footer line."));

    // Disk was never modified while dirty; Round 1 still sees disk text.
    expect(yield* readTextFile(file)).toBe(initial);
    expect(page.screen().shows("Round 1")).toBe(true);
    expect(page.screen().shows("Stop")).toBe(true);
    // Discard and inspect Round 1's output to confirm disk-only reads.
    yield* page.press("Close");
    yield* page.until("close question", (one) => one.focuses("Cancel"));
    yield* page.press("Discard", ANSWERS);
    yield* page.until("back to Round 1", (one) => one.shows("Hold Round 1"));
    expect(page.screen().shows("DISK-BEFORE:")).toBe(true);
    expect(page.screen().shows("UNSAVED-PARA")).toBe(false);
    expect(page.screen().shows("SIDEKICK-REVISED")).toBe(false);
  });

  for (const typedFirst of [false, true]) {
    it(`holds a patch to a ${typedFirst ? "typed-in" : "freshly opened"} document until Save, through Undo and Redo`, function* () {
      const { page, project } = yield* mounted(size);
      const file = join(project, "docs/script.sh");
      const onDisk = "#!/bin/sh\r\necho old\r\necho end\r\n";
      yield* writeTextFile(file, onDisk);
      if (process.platform !== "win32") {
        yield* until(chmod(file, 0o755));
      }
      const writes = yield* recordWrites("docs/script.sh");
      yield* open(page, "docs/script.sh", "Opened script.");
      yield* page.until("script shown", (one) => one.shows("2 echo old"));
      const last = typedFirst ? "mine echo end" : "echo end";
      if (typedFirst) {
        const { index } = page.screen();
        yield* page.click(page.screen().locate("echo end"));
        yield* page.after(index);
        yield* page.type("mine ");
        yield* page.until("the typing", (one) => one.shows("3 mine echo end"));
      }

      const before = page.repl.fake.prompts.length;
      yield* exchange(
        page,
        [editorPatch("docs/script.sh", "@@ -1,2 +1,2 @@\n #!/bin/sh\n-echo old\n+echo new\n")],
        "Patched script.",
      );
      expect(page.repl.fake.prompts[before]).toContain(
        `Open document in Rounds: docs/script.sh (${typedFirst ? "unsaved edits" : "saved"}).`,
      );
      const feedback = page.repl.fake.prompts[before + 1] ?? "";
      expect(feedback).toContain('"saved": false');
      expect(feedback).toContain('"lines": "2"');
      expect(feedback).toContain('"notice": "In the editor, not saved."');
      const patched = page.screen();
      expect(patched.shows("2▎echo new")).toBe(true);
      expect(patched.shows(`3 ${last}`)).toBe(true);
      expect(patched.shows("docs/script.sh  Edited")).toBe(true);
      expect(yield* readTextFile(file)).toBe(onDisk);

      yield* page.press("Undo");
      yield* page.until(
        "only the patch undone",
        (one) =>
          one.shows("2 echo old") &&
          one.shows(`3 ${last}`) &&
          one.shows("docs/script.sh  Edited") === typedFirst,
      );
      yield* page.press("Redo");
      yield* page.until(
        "the patch again",
        (one) =>
          one.shows("2 echo new") && one.shows(`3 ${last}`) && one.shows("docs/script.sh  Edited"),
      );
      expect(yield* readTextFile(file)).toBe(onDisk);
      expect(writes).toEqual([]);

      yield* page.press("Save");
      yield* page.until("the save", (one) => !one.shows("Edited"));
      const saved = `#!/bin/sh\r\necho new\r\n${last}\r\n`;
      expect(yield* readTextFile(file)).toBe(saved);
      expect(writes).toEqual([saved]);
      if (process.platform !== "win32") {
        expect(((yield* until(stat(file))).mode & 0o777).toString(8)).toBe("755");
      }
    });
  }

  it("clears Edited without writing when a patch restores the saved text, and keeps the save state when one changes nothing", function* () {
    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    const writes = yield* recordWrites("docs/release.md");
    const nothing = editorPatch("docs/release.md", "@@ -1 +1 @@\n-# Release\n+# Release\n");
    yield* open(page, "docs/release.md", "Opened release.");

    let before = page.repl.fake.prompts.length;
    yield* exchange(page, [nothing], "Nothing changed.");
    expect(page.repl.fake.prompts[before + 1]).toContain('"saved": true');
    expect(page.repl.fake.prompts[before + 1]).not.toContain("not saved");
    expect(page.screen().shows("Edited")).toBe(false);

    const footer = "@@ -4,2 +4,2 @@\n \n";
    yield* exchange(
      page,
      [editorPatch("docs/release.md", `${footer}-Tell the channel.\n+Tell everyone.\n`)],
      "Changed.",
    );
    expect(page.screen().shows("docs/release.md  Edited")).toBe(true);
    before = page.repl.fake.prompts.length;
    yield* exchange(page, [nothing], "Still nothing changed.");
    expect(page.repl.fake.prompts[before + 1]).toContain('"saved": false');
    expect(page.repl.fake.prompts[before + 1]).toContain('"notice": "In the editor, not saved."');
    expect(page.screen().shows("docs/release.md  Edited")).toBe(true);

    before = page.repl.fake.prompts.length;
    yield* exchange(
      page,
      [editorPatch("docs/release.md", `${footer}-Tell everyone.\n+Tell the channel.\n`)],
      "Restored.",
    );
    expect(page.repl.fake.prompts[before + 1]).toContain('"saved": true');
    expect(page.repl.fake.prompts[before + 1]).toContain('"lines": "5"');
    expect(page.repl.fake.prompts[before + 1]).not.toContain("not saved");
    expect(page.screen().shows("5▎Tell the channel.")).toBe(true);
    expect(page.screen().shows("Edited")).toBe(false);

    // The patch that restored the text is one step of its own.
    yield* page.press("Undo");
    yield* page.until(
      "the restoring patch undone",
      (one) => one.shows("5 Tell everyone.") && one.shows("docs/release.md  Edited"),
    );
    expect(writes).toEqual([]);
    expect(yield* readTextFile(file)).toBe(SOURCE);
  });

  it("offers the disk choices when a patched file changed or was deleted before Save, and loads the newer file after Undo", function* () {
    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    yield* open(page, "docs/release.md", "Opened release.");
    yield* exchange(
      page,
      [
        editorPatch(
          "docs/release.md",
          "@@ -1,3 +1,3 @@\n # Release\n \n-" + LONG + "\n+Patched line.\n",
        ),
      ],
      "Patched.",
    );
    const newerDisk = SOURCE.replace("Check", "Disk!");
    yield* writeTextFile(file, newerDisk);

    yield* page.press("Save");
    yield* page.until(
      "save conflict choices",
      (one) =>
        one.shows("× Changed on disk") &&
        one.focuses("Cancel") &&
        one.shows("Reload") &&
        one.shows("Overwrite"),
    );
    expect(yield* readTextFile(file)).toBe(newerDisk);
    yield* page.press("Cancel");
    yield* page.until(
      "ordinary controls back",
      (one) => one.shows("Undo") && one.shows("3 Patched line.") && one.shows("Edited"),
    );

    // Undoing the patch leaves no unsaved edits, so the editor loads the newer disk file.
    yield* page.press("Undo");
    yield* page.until(
      "reconciled newer disk file",
      (one) => one.shows("3 Disk! that every") && !one.shows("Edited"),
    );

    yield* exchange(
      page,
      [editorPatch("docs/release.md", "@@ -1,2 +1,2 @@\n-# Release\n+# Reborn\n \n")],
      "Patched again.",
    );
    yield* rm(file);
    yield* page.press("Save");
    yield* page.until(
      "deleted save choices",
      (one) => one.shows("× Deleted on disk") && one.focuses("Cancel"),
    );
    expect(yield* exists(file)).toBe(false);
    yield* page.press("Save", ANSWERS);
    yield* page.until("the save", (one) => !one.shows("Edited"));
    expect(yield* readTextFile(file)).toBe(newerDisk.replace("# Release", "# Reborn"));
  });

  it("keeps typing and serializes Save while Save and open is still writing a patch", function* () {
    const writeStarted = withResolvers<void>();
    const writeRelease = withResolvers<void>();
    let gated = true;

    yield* API.Files.around({
      *writeTextFile([request], next) {
        if (request.path === "docs/release.md" && gated) {
          gated = false;
          writeStarted.resolve();
          yield* writeRelease.operation;
        }
        return yield* next(request);
      },
    });

    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    yield* open(page, "docs/release.md", "Opened.");
    yield* exchange(
      page,
      [editorPatch("docs/release.md", "@@ -4,2 +4,2 @@\n \n-Tell the channel.\n+Tell everyone.\n")],
      "Patched.",
    );
    yield* askFor(page, "docs/other.md", "Open settled.");
    yield* answer(page, "Save and open");
    yield* writeStarted.operation;

    yield* page.until("Stop Sidekick visible", (one) => one.shows("Stop Sidekick"));
    yield* focusDocument(page);
    yield* page.type("CONCURRENT ");
    yield* page.until("concurrent typing", (one) => one.shows("1 CONCURRENT # Release"));
    yield* page.press("Save", { onRow: "Format" });
    expect(yield* readTextFile(file)).toBe(SOURCE);

    // Both writes land in order, and the second does not take the first for another writer's.
    writeRelease.resolve();
    yield* replied(page, "Open settled.");
    yield* page.until(
      "both edits saved cleanly",
      (one) =>
        one.shows("1 CONCURRENT # Release") &&
        one.shows("5 Tell everyone.") &&
        !one.shows("Edited") &&
        !one.shows("Changed on disk"),
    );
    expect(yield* readTextFile(file)).toBe(
      `CONCURRENT ${SOURCE.replace("the channel", "everyone")}`,
    );
  });

  it("keeps the document open when a Sidekick patch arrives during a gated Save from the close question", function* () {
    const writeStarted = withResolvers<void>();
    const writeRelease = withResolvers<void>();
    let gated = true;

    yield* API.Files.around({
      *writeTextFile([request], next) {
        if (request.path === "docs/release.md" && gated) {
          gated = false;
          writeStarted.resolve();
          yield* writeRelease.operation;
        }
        return yield* next(request);
      },
    });

    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    yield* open(page, "docs/release.md", "Opened.");
    yield* intoDocument(page, size);
    yield* page.type("mine ");
    yield* page.until("unsaved edit", (one) => one.shows("3 mine Check"));

    // Start a Sidekick patch turn paused before delivering the <Editor> tag.
    const patchReply = editorPatch(
      "docs/release.md",
      "@@ -4,2 +4,2 @@\n \n-Tell the channel.\n+Tell the team.\n",
    );
    const splitAt = Math.floor(patchReply.length / 2);
    const beforePatch = page.repl.fake.prompts.length;
    page.repl.fake.script({
      deltas: [patchReply.slice(0, splitAt), patchReply.slice(splitAt)],
      holdAfter: 1,
    });
    page.repl.fake.script({ reply: "<Output>Patched during close.</Output>" });
    yield* intoMessage(page);
    yield* typed(page, "Patch while saving.");
    yield* page.press("Send");
    yield* page.repl.fake.streamingTurns(1);

    // Start Save from the close question and pause inside writeTextFile.
    yield* page.press("Close");
    yield* page.until("close prompt", (one) => one.focuses("Cancel"));
    yield* page.press("Save", ANSWERS);
    yield* writeStarted.operation;

    // Release Sidekick while that Save is paused: the patch edits the dirty buffer and reports unsaved.
    page.repl.fake.releaseDeltas();
    yield* when(function* () {
      expect(page.repl.fake.prompts.length).toBeGreaterThanOrEqual(beforePatch + 2);
    });
    expect(page.repl.fake.prompts[beforePatch + 1]).toContain('"saved": false');
    expect(page.repl.fake.prompts[beforePatch + 1]).toContain("In the editor, not saved.");

    // Release the gated write: older text lands on disk, but the unsaved patch stays open.
    writeRelease.resolve();
    yield* replied(page, "Patched during close.");
    yield* page.until(
      "document stays open with unsaved patch",
      (one) =>
        one.shows("docs/release.md  Edited") &&
        one.shows("3 mine Check") &&
        one.shows("5▎Tell the team."),
    );
    const diskAfterOlderWrite = yield* readTextFile(file);
    expect(diskAfterOlderWrite).toContain("mine Check");
    expect(diskAfterOlderWrite).toContain("Tell the channel.");

    // Saving now writes the surviving Sidekick patch to disk.
    yield* page.press("Save");
    yield* page.until(
      "patch saved",
      (one) => one.shows("5 Tell the team.") && !one.shows("Edited"),
    );
    expect(yield* readTextFile(file)).toContain("Tell the team.");
  });

  for (const timing of ["before", "after"] as const) {
    it(`keeps a patch that restores the saved text while Save is held ${timing} its write lands`, function* () {
      const write = yield* holdWrite(timing);
      const { page, project } = yield* mounted(size);
      const file = join(project, "docs/release.md");
      const written = SOURCE.replace("Check", "mine Check");
      const feedback = yield* restoreDuringSave(page, write.started);
      expect(yield* readTextFile(file)).toBe(timing === "before" ? SOURCE : written);

      write.release();
      yield* replied(page, "Restored during save.");
      yield* page.until(
        "the restored text beside the written file",
        (one) => one.shows("3▎Check that every") && one.shows("docs/release.md  Edited"),
      );
      expect(yield* readTextFile(file)).toBe(written);
      expect(feedback).toContain('"saved": false');
      expect(feedback).toContain('"lines": "3"');
      expect(feedback).toContain('"notice": "In the editor, not saved."');
      const workspace = join(page.repl.root, PAIRED_DIRECTORY, yield* mountedExecution(page.repl));
      yield* when(function* () {
        const kept = yield* readRecovery(workspace);
        expect(kept?.text).toBe(SOURCE);
        expect(kept?.baseSha256).toBe(sha256Text(written));
      });

      // Undo returns to what Save wrote, and the clean document follows its file again.
      yield* page.press("Undo");
      yield* page.until(
        "the written text",
        (one) => one.shows("3 mine Check") && !one.shows("Edited"),
      );
      yield* writeTextFile(file, "Newer.\n");
      yield* page.until("the newer file", (one) => one.shows("1 Newer.") && !one.shows("Edited"));
    });
  }

  for (const failure of ["changed", "unwritable"] as const) {
    if (failure === "unwritable" && process.platform === "win32") {
      continue;
    }
    it(`compares a restoring patch with the previous saved copy when Save meets ${failure === "changed" ? "a changed" : "an unwritable"} file`, function* () {
      const write = yield* holdWrite("before");
      const { page, project } = yield* mounted(size);
      const docs = join(project, "docs");
      const file = join(docs, "release.md");
      yield* restoreDuringSave(page, write.started);
      if (failure === "unwritable") {
        yield* scoped(function* () {
          yield* ensure(() => until(chmod(docs, 0o755)));
          yield* until(chmod(docs, 0o555));
          write.release();
          yield* page.until(
            "why it was not saved",
            (one) =>
              one.shows("× Not saved: this file cannot be") &&
              one.shows("3▎Check that every") &&
              !one.shows("Edited"),
          );
        });
        expect(yield* readTextFile(file)).toBe(SOURCE);
        yield* writeTextFile(file, "Newer.\n");
      } else {
        yield* writeTextFile(file, "Newer.\n");
        write.release();
      }
      yield* page.until("the newer file", (one) => one.shows("1 Newer.") && !one.shows("Edited"));
      expect(yield* readTextFile(file)).toBe("Newer.\n");
    });
  }

  for (const stopped of [false, true]) {
    it(`keeps an Undo to the saved text while Save and open is writing${stopped ? " and is stopped" : ""}`, function* () {
      const write = yield* holdWrite("after");
      const { page, project } = yield* mounted(size);
      const file = join(project, "docs/release.md");
      const written = SOURCE.replace("Check", "mine Check");
      yield* open(page, "docs/release.md", "Opened.");
      yield* intoDocument(page, size);
      yield* page.type("mine ");
      yield* page.until("unsaved edit", (one) => one.shows("3 mine Check"));
      yield* askFor(page, "docs/other.md", "Open settled.");
      yield* answer(page, "Save and open");
      yield* write.started;
      yield* page.until("Stop Sidekick visible", (one) => one.shows("Stop Sidekick"));
      yield* page.press("Undo");
      yield* page.until(
        "the undone text while its Save writes",
        (one) => one.shows("3 Check that every") && one.shows("docs/release.md  Edited"),
      );
      yield* sleep(900);
      if (stopped) {
        yield* page.press("Stop Sidekick");
        yield* page.until("Sidekick stopped", (one) => !one.shows("Stop Sidekick"));
      } else {
        write.release();
        yield* replied(page, "Open settled.");
        expect(page.repl.fake.prompts.at(-1)).toContain("received more unsaved edits while saving");
      }
      yield* sleep(900);
      expect(page.screen().shows("3 Check that every")).toBe(true);
      expect(page.screen().shows("docs/release.md  Edited")).toBe(true);
      expect(yield* readTextFile(file)).toBe(written);
      yield* page.press("Redo");
      yield* page.until(
        "the written text",
        (one) => one.shows("3 mine Check") && !one.shows("Edited"),
      );
    });
  }

  it("keeps the first document open when edits arrive during a gated Save and open write", function* () {
    const writeStarted = withResolvers<void>();
    const writeRelease = withResolvers<void>();
    let gated = true;

    yield* API.Files.around({
      *writeTextFile([request], next) {
        if (request.path === "docs/release.md" && gated) {
          gated = false;
          writeStarted.resolve();
          yield* writeRelease.operation;
        }
        return yield* next(request);
      },
    });

    const { page, project } = yield* mounted(size);
    const file = join(project, "docs/release.md");
    yield* open(page, "docs/release.md", "Opened.");
    yield* intoDocument(page, size);
    yield* page.type("mine ");
    yield* page.until("unsaved edit", (one) => one.shows("3 mine Check"));

    // Ask Sidekick to open docs/other.md and choose Save and open; writeTextFile pauses.
    yield* askFor(page, "docs/other.md", "Open settled.");
    yield* answer(page, "Save and open");
    yield* writeStarted.operation;

    // While Save and open is saving the snapshot, the person adds another edit.
    yield* page.until("Stop Sidekick visible", (one) => one.shows("Stop Sidekick"));
    yield* focusDocument(page);
    yield* page.type("extra ");
    yield* page.until("extra edit during save-and-open", (one) => one.shows("3 mine extra Check"));

    // Release the save: docs/release.md stays open with the new edit and docs/other.md is not opened.
    writeRelease.resolve();
    yield* replied(page, "Open settled.");
    expect(page.repl.fake.prompts.at(-1)).toContain(
      "docs/other.md was not opened: docs/release.md received more unsaved edits while saving.",
    );
    expect(page.screen().shows("docs/release.md  Edited")).toBe(true);
    expect(page.screen().shows("3 mine extra Check")).toBe(true);
    expect(yield* readTextFile(file)).toContain("mine Check");
    expect(yield* readTextFile(file)).not.toContain("extra ");
  });

  it("refuses closed paths, wrong paths, secrets, unanchored insertions and read-only writes, and admits empty-file insertions", function* () {
    const { page, project } = yield* mounted(size);
    const emptyFile = join(project, "docs/empty.md");
    yield* writeTextFile(emptyFile, "");

    // Closed document: read and patch refuse without touching disk.
    const beforeClosed = page.repl.fake.prompts.length;
    yield* exchange(
      page,
      [
        '<Editor path="docs/release.md" />',
        editorPatch("docs/release.md", "@@ -1 +1 @@\n-# Release\n+# Changed\n"),
      ],
      "Refused closed.",
    );
    expect(page.repl.fake.prompts[beforeClosed + 1]).toContain(
      "docs/release.md is not open in the editor.",
    );
    expect(page.repl.fake.prompts[beforeClosed + 2]).toContain(
      "docs/release.md is not open in the editor.",
    );
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);

    // Wrong open path: refuses and names the open file.
    yield* open(page, "docs/other.md", "Opened other.");
    const beforeWrong = page.repl.fake.prompts.length;
    yield* exchange(
      page,
      [
        '<Editor path="docs/release.md" />',
        editorPatch("docs/release.md", "@@ -1 +1 @@\n-# Release\n+# Changed\n"),
      ],
      "Refused wrong path.",
    );
    expect(page.repl.fake.prompts[beforeWrong + 1]).toContain(
      "docs/release.md is not open in the editor (docs/other.md is open).",
    );
    expect(page.repl.fake.prompts[beforeWrong + 2]).toContain(
      "docs/release.md is not open in the editor (docs/other.md is open).",
    );

    // Insertion-only hunk without context in non-empty document refuses.
    const beforePureInsert = page.repl.fake.prompts.length;
    yield* exchange(
      page,
      [editorPatch("docs/other.md", "@@ -1,0 +2,1 @@\n+Unanchored.\n")],
      "Refused pure insert.",
    );
    expect(page.repl.fake.prompts[beforePureInsert + 1]).toContain(
      "insertion-only hunks require surrounding context",
    );
    expect(yield* readTextFile(join(project, "docs/other.md"))).toBe("Another document.\n");

    // Empty document admits an insertion-only hunk, and the file stays empty.
    yield* open(page, "docs/empty.md", "Opened empty.");
    yield* exchange(
      page,
      [editorPatch("docs/empty.md", "@@ -0,0 +1,2 @@\n+First line\n+Second line\n")],
      "Populated empty.",
    );
    expect(yield* readTextFile(emptyFile)).toBe("");

    // Secret-looking text typed into the live buffer refuses <Editor /> read without leaking it.
    yield* page.until("empty populated", (one) => one.shows("1▎First line"));
    const first = page.screen().locate("First line");
    const { index: secretClick } = page.screen();
    yield* page.click(first);
    yield* page.after(secretClick);
    yield* page.type("-----BEGIN RSA PRIVATE KEY-----");
    yield* page.key("Enter");
    yield* page.type("MIIEpAIBAAKCAQEA".repeat(8));
    yield* page.key("Enter");
    yield* page.type("-----END RSA PRIVATE KEY-----");
    yield* page.key("Enter");
    yield* page.until("secret typed", (one) => one.shows("END RSA PRIVATE"));
    const beforeSecret = page.repl.fake.prompts.length;
    yield* exchange(page, ['<Editor path="docs/empty.md" />'], "Secret refused.");
    const secretFeedback = page.repl.fake.prompts[beforeSecret + 1] ?? "";
    expect(secretFeedback).toContain("holds text that looks like a secret");
    expect(secretFeedback).not.toContain("MIIEpAIBAAKCAQEA");

    // A patch to a file that cannot be written applies, and Save says why it cannot.
    yield* page.press("Close");
    yield* page.until("close secret doc", (one) => one.focuses("Cancel"));
    yield* page.press("Discard", ANSWERS);
    yield* page.until("closed secret doc", (one) => one.shows("No Round yet"));
    const lockedDir = join(project, "docs/locked");
    const readonlyFile = join(lockedDir, "readonly.md");
    yield* ensureDir(lockedDir);
    yield* writeTextFile(readonlyFile, "Locked line.\n");
    yield* open(page, "docs/locked/readonly.md", "Opened readonly.");
    if (process.platform !== "win32") {
      yield* scoped(function* () {
        yield* ensure(() => until(chmod(lockedDir, 0o755)));
        yield* until(chmod(lockedDir, 0o555));
        const beforeDenied = page.repl.fake.prompts.length;
        yield* exchange(
          page,
          [editorPatch("docs/locked/readonly.md", "@@ -1 +1 @@\n-Locked line.\n+Edited line.\n")],
          "Patched readonly.",
        );
        expect(page.repl.fake.prompts[beforeDenied + 1]).toContain(
          '"notice": "In the editor, not saved."',
        );
        yield* page.press("Save");
        yield* page.until(
          "permission notice",
          (one) =>
            one.shows("× Not saved: this file cannot be") &&
            one.shows("docs/locked/readonly.md  Edited"),
        );
        expect(yield* readTextFile(readonlyFile)).toBe("Locked line.\n");
      });
    }
  });

  it("replays recorded Editor reads and patches without repeating effects and enforces read-only admission", function* () {
    const project = yield* useTemporary("xmd-repl-editor-replay-");
    const privateRoot = yield* useTemporary("xmd-repl-editor-private-");
    yield* ensureDir(join(project, "docs"));
    yield* ensureDir(join(privateRoot, "workspace/assets"));
    yield* ensureDir(join(privateRoot, "workspace/components"));
    const file = join(project, "docs/release.md");
    yield* writeTextFile(file, "Line one\nLine two\n");

    yield* useHostFiles();
    const access = yield* captureHostFilesAccess({
      project,
      private: privateRoot,
      assets: join(privateRoot, "workspace/assets"),
      components: join(privateRoot, "workspace/components"),
    });
    yield* ReplProjectAccess.set(access);
    const editor = yield* useEditor();

    function invokeEditor(source: string, history = new InMemoryStream()) {
      return scoped(function* () {
        const execution = yield* executeInstalled(
          { ...retainedSource("editor-reply.md", source), stream: history },
          [{ components: [editorOpenDeclaration(), editorDeclaration()] }],
        );
        yield* forEach(function* (_chunk: string) {}, execution.output);
        return yield* execution;
      });
    }

    const opened = yield* invokeEditor('<Editor.Open path="docs/release.md" />');
    expect(opened.ok).toBe(true);
    expect(editor.current?.path).toBe("docs/release.md");

    const readHistory = new InMemoryStream();
    const readSource = '<Editor path="docs/release.md" as="doc" />\n<Json value={doc} />';
    const firstRead = yield* invokeEditor(readSource, readHistory);
    expect(firstRead.ok).toBe(true);
    if (!firstRead.ok) {
      throw firstRead.error;
    }
    expect(firstRead.value).toContain('"text": "Line one\\nLine two\\n"');
    expect(firstRead.value).toContain('"saved": true');

    const patchHistory = new InMemoryStream();
    const patchSource =
      editorPatch("docs/release.md", "@@ -1,2 +1,2 @@\n-Line one\n+Line ONE\n Line two\n").replace(
        '<Editor path="docs/release.md">',
        '<Editor path="docs/release.md" as="patched">',
      ) + "\n<Json value={patched} />";
    const firstPatch = yield* invokeEditor(patchSource, patchHistory);
    expect(firstPatch.ok).toBe(true);
    if (!firstPatch.ok) {
      throw firstPatch.error;
    }
    expect(firstPatch.value).toContain('"saved": false');
    expect(editor.current?.caret.value).toBe("Line ONE\nLine two\n");
    expect(yield* readTextFile(file)).toBe("Line one\nLine two\n");

    // Mutate the file and discard the open document, then replay both durable streams.
    yield* writeTextFile(file, "Later disk text\n");
    yield* editor.use("close");
    yield* editor.use("drop");
    expect(editor.current).toBeUndefined();

    // Replay returns recorded outcomes without re-reading, re-patching or touching disk.
    expect(yield* invokeEditor(readSource, readHistory)).toEqual(firstRead);
    expect(yield* invokeEditor(patchSource, patchHistory)).toEqual(firstPatch);
    expect(editor.current).toBeUndefined();
    expect(yield* readTextFile(file)).toBe("Later disk text\n");

    // Partial replay: cut immediately after each Editor durable record (no root Close).
    yield* writeTextFile(file, "Line one\nLine two\n");
    const openForPartial = yield* invokeEditor('<Editor.Open path="docs/release.md" />');
    expect(openForPartial.ok).toBe(true);
    const combinedSource = [
      '<Editor path="docs/release.md" as="doc" />',
      editorPatch("docs/release.md", "@@ -1,2 +1,2 @@\n-Line one\n+Line ONE\n Line two\n").replace(
        '<Editor path="docs/release.md">',
        '<Editor path="docs/release.md" as="patched">',
      ),
      "<Json value={{ doc, patched }} />",
    ].join("\n");
    const fullHistory = new InMemoryStream();
    const fullResult = yield* invokeEditor(combinedSource, fullHistory);
    expect(fullResult.ok).toBe(true);
    if (!fullResult.ok) {
      throw fullResult.error;
    }

    const events = fullHistory.snapshot();
    const recordIndex = (kind: "editor_read" | "editor_patch"): number =>
      events.findIndex(
        (event) =>
          event.type === "yield" &&
          typeof event.description === "object" &&
          event.description !== null &&
          event.description.type === kind,
      );
    const readAt = recordIndex("editor_read");
    const patchAt = recordIndex("editor_patch");
    expect(readAt).toBeGreaterThanOrEqual(0);
    expect(patchAt).toBeGreaterThan(readAt);
    expect(patchAt).toBeLessThan(events.length - 1);

    // Cut immediately after editor_read: replays stored read without re-reading, then runs patch live.
    yield* editor.use("close");
    yield* editor.use("drop");
    yield* writeTextFile(file, "Line one\nLine two\nExtra line\n");
    expect((yield* invokeEditor('<Editor.Open path="docs/release.md" />')).ok).toBe(true);
    const afterReadStream = new InMemoryStream(events.slice(0, readAt + 1));
    const replayedAfterRead = yield* invokeEditor(combinedSource, afterReadStream);
    expect(replayedAfterRead.ok).toBe(true);
    if (replayedAfterRead.ok) {
      expect(replayedAfterRead.value).toContain('"text": "Line one\\nLine two\\n"');
      expect(replayedAfterRead.value).not.toContain("Extra line");
      expect(replayedAfterRead.value).toContain('"saved": true');
      expect(replayedAfterRead.value).toContain('"saved": false');
    }
    expect(editor.current?.caret.value).toBe("Line ONE\nLine two\nExtra line\n");
    expect(yield* readTextFile(file)).toBe("Line one\nLine two\nExtra line\n");

    // Cut immediately after editor_patch (no root Close): replays both records even after close.
    yield* editor.use("close");
    yield* editor.use("drop");
    yield* writeTextFile(file, "Later disk text\n");
    const afterPatchStream = new InMemoryStream(events.slice(0, patchAt + 1));
    const replayedAfterPatch = yield* invokeEditor(combinedSource, afterPatchStream);
    expect(replayedAfterPatch).toEqual(fullResult);
    expect(editor.current).toBeUndefined();
    expect(yield* readTextFile(file)).toBe("Later disk text\n");

    // Reopen and verify generated admission: read-only admits <Editor /> and refuses paired <Editor>.
    const reopened = yield* invokeEditor('<Editor.Open path="docs/release.md" />');
    expect(reopened.ok).toBe(true);
    const stream = yield* useJournalStream("editor-admission.md");
    const ready = withResolvers<void>();
    const execution = yield* executeInstalled(
      { ...retainedSource("editor-host.md", "<EditorHost />"), stream },
      [
        {
          components: [
            editorDeclaration(),
            {
              name: "EditorHost",
              origin: "test://editor-host",
              props: { type: "object", properties: {}, additionalProperties: false },
              factory: () =>
                function* () {
                  ready.resolve();
                  yield* suspend();
                  return "";
                },
            },
          ],
          *install() {
            yield* Component.around({
              generated: () => ({ Editor: ["self-closing", "paired"] }),
            });
          },
        },
      ],
    );
    yield* ready.operation;

    const readAllowed = yield* execution.evaluateGeneratedXmdRoot({
      id: "read-only-ok",
      source: '<Editor path="docs/release.md" as="doc" />\n<Json value={doc} />',
      allow: ["read"],
    });
    expect(readAllowed.ok).toBe(true);
    if (readAllowed.ok) {
      expect(readAllowed.value.output).toContain("Later disk text");
    }

    const patchRefused = yield* execution.evaluateGeneratedXmdRoot({
      id: "read-only-refused",
      source: editorPatch("docs/release.md", "@@ -1 +1 @@\n-Later disk text\n+Blocked\n"),
      allow: ["read"],
    });
    expect(patchRefused.ok).toBe(false);
    expect(yield* readTextFile(file)).toBe("Later disk text\n");
  });
});

describe("Document editor questions at the edge of fitting beside their answers", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/repl-document-editor.test.ts"));

  // At 150 columns the Round pane's footer is 48 cells, at 154 it is 49.
  for (const { columns, beside } of [
    { columns: 150, beside: false },
    { columns: 154, beside: true },
  ]) {
    it(`asks ${beside ? "beside" : "above"} answers that stay whole at ${columns}x30`, function* () {
      const size = { columns, rows: 30 };
      const { page, project } = yield* mounted(size);
      yield* open(page, "docs/release.md", "It is in Rounds.");
      yield* intoDocument(page, size);
      yield* page.type("mine ");
      yield* page.until("the edit", (one) => one.shows("3 mine Check"));
      yield* writeTextFile(join(project, "docs/release.md"), "Newer.\n");
      yield* page.press("Save");
      const conflict = yield* page.until(
        "the conflict",
        (one) => one.shows("× Changed on disk") && one.focuses("Cancel"),
      );
      const answers = conflict.locate("Cancel").row;
      expect(conflict.locate("× Changed on disk").row).toBe(beside ? answers : answers - 1);
      // Every answer is drawn whole, inside the pane's right edge.
      expect(conflict.rows[answers]).toMatch(/Cancel +Reload +Overwrite +│/);
    });
  }
});
