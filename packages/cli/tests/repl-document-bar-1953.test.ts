import { dirname, join } from "node:path";
import { when } from "@effectionx/converge";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { scoped } from "effection";
import type { Operation } from "effection";

import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { documentLocation } from "../src/repl/route.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { mountedExecution } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { entrySettles, intoComposer, pasteDraft, typed } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-document-bar-1953.test.ts";
const REPRO_SIZE: ReplTerminalSize = { columns: 186, rows: 64 };

/** A saved project document whose path is longer than the collapsed document bar. */
const LONG_PATH =
  "docs/release-engineering/quarterly-planning/executable-markdown/collapsed-document-bar-review.md";
/**
 * A path of wide characters: 55 code units, but two cells for each of its 44
 * Japanese characters, so a count of code units finds room for all of it.
 */
const WIDE_PATH =
  "docs/リリース工学/四半期計画/実行可能なマークダウン/折りたたまれた文書バーの確認メモと追加の説明.md";
const TEXT = "The collapsed bar keeps its Open button.";

/** Fail with the refusal itself when a frame ended the command. */
function expectRunning(page: ReplPage): void {
  const outcome = page.repl.outcome();
  if (outcome !== undefined && !outcome.ok) {
    throw outcome.error;
  }
  expect(outcome).toBeUndefined();
}

/** What the bar's row starts with: enough of the path to find it by. */
function headOf(path: string): string {
  return path.slice(0, path.indexOf("/", "docs/".length));
}

/** The row naming the document while its text is not shown, which is the bar's. */
function pathRow(shown: ScreenReading, path: string): string | undefined {
  return shown.shows(TEXT) ? undefined : shown.rows.find((row) => row.includes(headOf(path)));
}

/**
 * Whether the bar keeps both its parts whole: the path cut at a character and
 * marked as cut, the edited state when there is one, then the whole six-cell
 * ` Open ` button inside the pane's edge. A cut before a wide character can
 * leave one cell it could not use, which the spacer takes.
 */
function expectWholeBar(shown: ScreenReading, edited: boolean, path = LONG_PATH): void {
  const row = pathRow(shown, path);
  if (row === undefined) {
    throw new Error(`expected the collapsed document bar. ${JSON.stringify(shown.rows)}`);
  }
  const state = edited ? " {2}Edited" : "";
  // Inside a pane's edge, or alone across a narrow screen whose row ends with Open.
  const parsed = new RegExp(`(?:^|│) (docs/[^…│]*)…${state}( {2,3}) Open(?: {2}│|$)`).exec(row);
  if (parsed === null) {
    throw new Error(`expected a whole collapsed document bar, saw ${JSON.stringify(row)}`);
  }
  expect(path.startsWith(parsed[1])).toBe(true);
  expect(parsed[2].length).toBeLessThanOrEqual(path === LONG_PATH ? 2 : 3);
}

/**
 * Click one of the cells padding ` Open `, which are inside its pointer target
 * only while the engine gave the button all six of its cells.
 */
function* clickOpenEdge(page: ReplPage, onRow: string, edge: "first" | "last"): Operation<void> {
  const button = page.screen().locate(" Open ", { onRow });
  yield* page.click({ row: button.row, column: button.column + (edge === "first" ? 0 : 5) });
}

function* openViaSidekick(page: ReplPage, path: string, answer: string): Operation<void> {
  page.repl.fake.script({ reply: `<Editor.Open path=${JSON.stringify(path)} />` });
  page.repl.fake.script({ reply: `<Output>${answer}</Output>` });
  yield* intoComposer(page);
  yield* typed(page, `Request ${page.repl.fake.prompts.length}.`);
  yield* page.press("Send");
  yield* page.until("the reply", (one) => one.shows(answer) && !one.shows("Stop Sidekick"));
}

/** A project holding the long-pathed document, and a data root a later session reopens. */
function* project(path = LONG_PATH) {
  const cwd = yield* useTemporary("xmd-repl-1953-project-");
  const dataRoot = yield* useTemporary("xmd-repl-1953-root-");
  const file = join(cwd, path);
  yield* ensureDir(dirname(file));
  yield* writeTextFile(file, `# Notes\n\n${TEXT}\n`);
  return { cwd, dataRoot };
}

/** Wait for the bar, or for the frame that ended the command trying to draw it. */
function* barShown(page: ReplPage, what: string, path = LONG_PATH): Operation<ScreenReading> {
  const shown = yield* page.until(
    what,
    (one) => page.repl.outcome() !== undefined || pathRow(one, path) !== undefined,
  );
  expectRunning(page);
  return shown;
}

/** Leave the session as a person does. */
function* exitSession(page: ReplPage): Operation<void> {
  yield* page.press("XMD REPL");
  yield* page.until("exit panel", (one) => one.shows("Exit REPL"));
  yield* page.key("Enter");
  // deno-lint-ignore require-yield
  yield* when(function* () {
    expect(page.repl.outcome()).toBeDefined();
  });
  expect(page.repl.outcome()?.ok).toBe(true);
}

/** Resize past the bar's room in both directions, then back, checking every frame. */
function* resizeAround(page: ReplPage, edited: boolean, path = LONG_PATH): Operation<void> {
  for (const size of [
    { columns: 185, rows: 64 },
    { columns: 187, rows: 64 },
    { columns: 186, rows: 63 },
    { columns: 160, rows: 36 },
    { columns: 120, rows: 30 },
    { columns: 72, rows: 20 },
    REPRO_SIZE,
  ]) {
    const shown = yield* page.resize(size);
    expectRunning(page);
    if (pathRow(shown, path) !== undefined) {
      expectWholeBar(shown, edited, path);
    }
  }
  expectWholeBar(yield* barShown(page, "the bar after resizing", path), edited, path);
}

describe("Issue #1953: the collapsed document bar in whole terminal cells", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("shows a long saved path beside a whole Open in a Round at 186x64, across resizes, and opens it", function* () {
    expect(LONG_PATH.length).toBe(96);
    const { cwd } = yield* project();
    const page = yield* useReplPage({ size: REPRO_SIZE, projectCwd: cwd, plugins: [editorPlugin] });

    yield* openViaSidekick(page, LONG_PATH, "Opened.");
    yield* pasteDraft(page, "# Saved entry\n\nRetained output.\n");
    yield* page.press("Submit", { onRow: "Discard" });
    yield* entrySettles(page, 1, "ok");
    expectWholeBar(yield* barShown(page, "the collapsed document bar"), false);

    yield* resizeAround(page, false);

    yield* clickOpenEdge(page, "docs/release-engineering", "last");
    const opened = yield* page.until(
      "the document in the Round pane",
      (one) => page.repl.outcome() !== undefined || one.shows(TEXT),
    );
    expectRunning(page);
    expect(opened.shows(TEXT)).toBe(true);

    page.repl.terminal.end();
  });

  it("keeps an edited long path beside a whole Open, across resizes", function* () {
    const { cwd } = yield* project();
    const page = yield* useReplPage({ size: REPRO_SIZE, projectCwd: cwd, plugins: [editorPlugin] });

    yield* openViaSidekick(page, LONG_PATH, "Opened.");
    const shown = yield* page.until("the document", (one) => one.shows(TEXT));
    const { index } = page.screen();
    yield* page.click(shown.locate(TEXT));
    yield* page.after(index);
    yield* page.type("mine ");
    yield* page.until("the edit", (one) => one.shows("mine "));

    yield* page.press("+ New Round");
    expectWholeBar(yield* barShown(page, "the edited document bar"), true);

    yield* resizeAround(page, true);

    yield* clickOpenEdge(page, "Edited", "first");
    const opened = yield* page.until(
      "the edited document in the Round pane",
      (one) => page.repl.outcome() !== undefined || one.shows("mine "),
    );
    expectRunning(page);
    expect(opened.shows("mine ")).toBe(true);

    page.repl.terminal.end();
  });

  it("reopens a saved session's Round with its long document path at 186x64", function* () {
    const { cwd, dataRoot } = yield* project();
    const execution = yield* scoped(function* () {
      const page = yield* useReplPage({
        size: REPRO_SIZE,
        projectCwd: cwd,
        dataRoot,
        plugins: [editorPlugin],
      });
      yield* openViaSidekick(page, LONG_PATH, "Opened.");
      yield* pasteDraft(page, "# Saved entry\n\nRetained output.\n");
      yield* page.press("Submit", { onRow: "Discard" });
      yield* entrySettles(page, 1, "ok");
      expectWholeBar(yield* barShown(page, "the collapsed document bar"), false);
      const saved = yield* mountedExecution(page.repl);
      yield* exitSession(page);
      return saved;
    });

    const page = yield* useReplPage({
      size: REPRO_SIZE,
      projectCwd: cwd,
      dataRoot,
      location: documentLocation(execution, LONG_PATH),
      plugins: [editorPlugin],
    });
    yield* page.until(
      "the reopened document",
      (one) => page.repl.outcome() !== undefined || one.shows(TEXT),
    );
    expectRunning(page);
    // Choosing the saved Round from the timeline leaves the document to its bar.
    yield* page.press("1 ✓");
    expectWholeBar(yield* barShown(page, "the reopened document bar"), false);

    yield* page.press("Open", { onRow: "docs/release-engineering" });
    const opened = yield* page.until(
      "the reopened document in the Round pane",
      (one) => page.repl.outcome() !== undefined || one.shows(TEXT),
    );
    expectRunning(page);
    expect(opened.shows(TEXT)).toBe(true);

    page.repl.terminal.end();
  });

  it("cuts a wide-character path in measured cells, saved and edited, beside a whole Open", function* () {
    const { cwd } = yield* project(WIDE_PATH);
    const page = yield* useReplPage({ size: REPRO_SIZE, projectCwd: cwd, plugins: [editorPlugin] });
    const head = headOf(WIDE_PATH);

    yield* openViaSidekick(page, WIDE_PATH, "Opened.");
    yield* pasteDraft(page, "# Saved entry\n\nRetained output.\n");
    yield* page.press("Submit", { onRow: "Discard" });
    yield* entrySettles(page, 1, "ok");
    expectWholeBar(yield* barShown(page, "the wide document bar", WIDE_PATH), false, WIDE_PATH);

    yield* resizeAround(page, false, WIDE_PATH);

    yield* clickOpenEdge(page, head, "last");
    const shown = yield* page.until(
      "the wide document in the Round pane",
      (one) => page.repl.outcome() !== undefined || one.shows(TEXT),
    );
    expectRunning(page);
    const { index } = page.screen();
    yield* page.click(shown.locate(TEXT));
    yield* page.after(index);
    yield* page.type("mine ");
    yield* page.until("the edit", (one) => one.shows("mine "));

    // Choosing the Round leaves the edited document to its bar.
    yield* page.press("1 ✓");
    expectWholeBar(yield* barShown(page, "the edited wide bar", WIDE_PATH), true, WIDE_PATH);

    yield* resizeAround(page, true, WIDE_PATH);

    yield* clickOpenEdge(page, head, "first");
    const opened = yield* page.until(
      "the edited wide document in the Round pane",
      (one) => page.repl.outcome() !== undefined || one.shows("mine "),
    );
    expectRunning(page);
    expect(opened.shows("mine ")).toBe(true);

    page.repl.terminal.end();
  });
});
