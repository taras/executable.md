import { dirname, join } from "node:path";
import { when } from "@effectionx/converge";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { scoped } from "effection";
import type { Operation } from "effection";

import {
  NO_AGENT,
  stateFor,
  viewFor,
  withView,
  withWorkspace,
  workspaceOf,
} from "../src/repl/application.ts";
import type { ReplLive, ReplView } from "../src/repl/application.ts";
import { createDocumentLayout } from "../src/repl/document-layout.ts";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { NO_LIFECYCLE } from "../src/repl/lifecycle.ts";
import type { ReplModel } from "../src/repl/model.ts";
import { navigationOf } from "../src/repl/navigation.ts";
import { prepareFrame } from "../src/repl/program.ts";
import { useReplRenderer } from "../src/repl/renderer.ts";
import type { ReplRenderer } from "../src/repl/renderer.ts";
import { documentLocation } from "../src/repl/route.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { journalModel } from "./fixtures/repl/journals.ts";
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

/** A renderer that counts the label fits it is asked for: cell probes naming a document path. */
function* useFitCounter(size: ReplTerminalSize) {
  const renderer = yield* useReplRenderer(size);
  let fits = 0;
  const counted: ReplRenderer = {
    colour: renderer.colour,
    *measure(ops, measured) {
      const said = JSON.stringify(ops);
      if (said.includes('"fit:root"') && said.includes("docs/")) {
        fits += 1;
      }
      return yield* renderer.measure(ops, measured);
    },
    draw: (input) => renderer.draw(input),
    resize: (next) => renderer.resize(next),
    last: () => renderer.last(),
    engines: () => renderer.engines(),
    invalidate: () => renderer.invalidate(),
  };
  return {
    renderer: counted,
    /** The label fits since the last time this was asked. */
    taken(): number {
      const seen = fits;
      fits = 0;
      return seen;
    },
  };
}

/** A settled Round shown in its pane, with the open document collapsed to its bar. */
function collapsedView(
  model: ReplModel,
  input: {
    readonly size: ReplTerminalSize;
    readonly path: string;
    readonly edited: boolean;
    readonly draft: string;
    readonly documentFit: ReplView["documentFit"];
  },
): ReplView {
  const decoded = stateFor("xmd://repl/document-bar-1953/entries/entry-1?right=sidekick");
  if (!decoded.ok) {
    throw decoded.error;
  }
  const live: ReplLive = {
    output: "",
    question: undefined,
    expansion: "playing",
    pausable: false,
    running: false,
    agent: NO_AGENT,
    lifecycle: NO_LIFECYCLE,
    document: {
      path: input.path,
      edited: input.edited,
      caret: { value: TEXT, offset: 0 },
      line: 1,
      loaded: 1,
      opening: 1,
      controls: [],
    },
  };
  const state = { ...decoded.value, documentLeft: 1, draft: input.draft };
  const resolved = viewFor(
    state,
    model,
    live,
    input.size,
    undefined,
    navigationOf(model.checkpoints, "settled"),
  );
  if (!resolved.ok) {
    throw resolved.error;
  }
  const view = withWorkspace(resolved.value, workspaceOf(model, undefined, undefined, "default"));
  return input.documentFit === undefined
    ? view
    : withView(view, { documentFit: input.documentFit });
}

describe("Issue #1953: the collapsed document label's measured fit", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("reuses one fit across unrelated frames, and fits again when what it was fitted to changes", function* () {
    const model = yield* journalModel(["# Saved entry\n\nRetained output.\n"]);
    const counter = yield* useFitCounter(REPRO_SIZE);
    // What one process keeps for its open document across frames.
    const documentFit: ReplView["documentFit"] = {
      layout: createDocumentLayout(),
      window: { first: { line: 0, row: 0 } },
    };
    const saved = {
      size: REPRO_SIZE,
      path: LONG_PATH,
      edited: false,
      draft: "",
      documentFit,
    };
    function* labelOf(
      renderer: ReplRenderer,
      input: Parameters<typeof collapsedView>[1],
    ): Operation<string | undefined> {
      const prepared = yield* prepareFrame(renderer, collapsedView(model, input));
      if (!prepared.ok) {
        throw prepared.error;
      }
      return prepared.value.context.documentLabel;
    }

    const cold = yield* labelOf(counter.renderer, saved);
    expect(cold).toMatch(/^docs\/release-engineering\/.*…$/);
    expect(counter.taken()).toBeGreaterThan(0);

    // Frames that change nothing the label was fitted to measure it again for nothing.
    for (const draft of ["unrelated", "unrelated draft", ""]) {
      expect(yield* labelOf(counter.renderer, { ...saved, draft })).toBe(cold);
      expect(counter.taken()).toBe(0);
    }

    // Its edited state, its path and the room it has each fit it again.
    const edited = yield* labelOf(counter.renderer, { ...saved, edited: true });
    expect(edited?.endsWith("…  Edited")).toBe(true);
    expect(counter.taken()).toBeGreaterThan(0);
    expect(yield* labelOf(counter.renderer, { ...saved, edited: true, draft: "x" })).toBe(edited);
    expect(counter.taken()).toBe(0);

    expect(yield* labelOf(counter.renderer, saved)).toBe(cold);
    expect(counter.taken()).toBeGreaterThan(0);

    const wide = yield* labelOf(counter.renderer, { ...saved, path: WIDE_PATH });
    expect(wide?.startsWith(headOf(WIDE_PATH))).toBe(true);
    expect(wide?.endsWith("…")).toBe(true);
    expect(counter.taken()).toBeGreaterThan(0);

    const wider = { columns: 187, rows: 64 };
    counter.renderer.resize(wider);
    const resized = yield* labelOf(counter.renderer, { ...saved, size: wider });
    expect(resized).not.toBe(cold);
    expect(counter.taken()).toBeGreaterThan(0);
    counter.renderer.resize(REPRO_SIZE);
    expect(yield* labelOf(counter.renderer, saved)).toBe(cold);
    expect(counter.taken()).toBeGreaterThan(0);

    // Another renderer measures for itself, and a caller holding one frame keeps nothing.
    const other = yield* useFitCounter(REPRO_SIZE);
    expect(yield* labelOf(other.renderer, saved)).toBe(cold);
    expect(other.taken()).toBeGreaterThan(0);
    const unheld = { ...saved, documentFit: undefined };
    expect(yield* labelOf(counter.renderer, unheld)).toBe(cold);
    expect(counter.taken()).toBeGreaterThan(0);
    expect(yield* labelOf(counter.renderer, unheld)).toBe(cold);
    expect(counter.taken()).toBeGreaterThan(0);
  });
});
