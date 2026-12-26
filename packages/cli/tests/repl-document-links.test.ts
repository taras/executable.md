import { symlink } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { when } from "@effectionx/converge";
import { ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { Ok, scoped, until } from "effection";
import type { Operation } from "effection";
import { captureHostFilesAccess, useHostFiles } from "@executablemd/runtime";
import { replGrammarError } from "../src/cli.ts";
import { ReplClipboard } from "../src/repl/clipboard.ts";
import { ReplProjectAccess } from "../src/repl/document-mount.ts";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { recoveryPath } from "../src/repl/editor/recovery.ts";
import { useEditor } from "../src/repl/editor/service.ts";
import { ReplHost } from "../src/repl/host.ts";
import { useNodeReplPrivateFile } from "../src/node-repl-private-file.ts";
import { runReplProgram } from "../src/repl/program.ts";
import { documentLocation } from "../src/repl/route.ts";
import { PAIRED_DIRECTORY } from "../src/repl/sidekick/history.ts";
import { REPL_DIRECTORY } from "../src/repl/storage.ts";
import { mountedExecution, useMountedHost } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { intoComposer, typed } from "./support/screen-journeys.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";

const LONG =
  "Check that every test has passed and that the changelog names each change before you publish the packages to every target.";
const SOURCE = `# Release\n\n${LONG}\n\nTell the channel.\n`;
const OTHER = "# Other\n\nTarget third line.\nFourth line.\n";

function* setupProject() {
  const project = yield* useTemporary("xmd-repl-doclink-project-");
  const dataRoot = yield* useTemporary("xmd-repl-doclink-root-");
  yield* ensureDir(join(project, "docs"));
  yield* writeTextFile(join(project, "docs/release.md"), SOURCE);
  yield* writeTextFile(join(project, "docs/release notes.md"), SOURCE);
  yield* writeTextFile(join(project, "docs/other.md"), OTHER);
  return { project, dataRoot };
}

function* intoMessage(page: ReplPage): Operation<void> {
  if (page.screen().size.columns >= 120) {
    return yield* intoComposer(page);
  }
  yield* page.press("Sidekick", { onRow: "Sessions" });
  const shown = yield* page.until("the Sidekick view", (one) => one.shows("scribe  ∞"));
  const agent = shown.locate("scribe  ∞");
  yield* page.click({ row: agent.row + 2, column: agent.column + 2 });
  yield* page.after(shown.index);
}

function* openViaSidekick(page: ReplPage, path: string, answer: string): Operation<void> {
  page.repl.fake.script({ reply: `<Editor.Open path=${JSON.stringify(path)} />` });
  page.repl.fake.script({ reply: `<Output>${answer}</Output>` });
  yield* intoMessage(page);
  yield* typed(page, `Request ${page.repl.fake.prompts.length}.`);
  yield* page.press("Send");
  yield* page.until("the reply", (one) => one.shows(answer) && !one.shows("Stop Sidekick"));
}

function* createSession(
  project: string,
  dataRoot: string,
  size: { columns: number; rows: number } = { columns: 160, rows: 36 },
): Operation<string> {
  let execution = "";
  yield* scoped(function* () {
    const page = yield* useReplPage({
      size,
      projectCwd: project,
      dataRoot,
      plugins: [editorPlugin],
    });
    yield* page.until("ready", (one) => one.shows("XMD REPL"));
    execution = yield* mountedExecution(page.repl);
    yield* page.press("XMD REPL");
    yield* page.until("exit panel", (one) => one.shows("Exit REPL"));
    yield* page.key("Enter");
    // deno-lint-ignore require-yield
    yield* when(function* () {
      expect(page.repl.outcome()).toBeDefined();
    });
  });
  return execution;
}

function* exitSession(page: ReplPage): Operation<string> {
  yield* page.press("XMD REPL");
  yield* page.until("exit panel", (one) => one.shows("Exit REPL"));
  yield* page.key("Enter");
  // deno-lint-ignore require-yield
  yield* when(function* () {
    expect(page.repl.outcome()).toBeDefined();
  });
  const outcome = page.repl.outcome();
  if (outcome === undefined || !outcome.ok) {
    throw new Error("expected clean exit outcome");
  }
  return outcome.value.location;
}

function* clickDocumentLine(
  page: ReplPage,
  size: { columns: number },
  snippet: string,
): Operation<ScreenReading> {
  if (size.columns < 120 && !page.screen().shows(snippet)) {
    yield* page.press("Rounds", { onRow: "Sessions" });
  }
  const shown = yield* page.until(`document showing ${snippet}`, (one) => one.shows(snippet));
  const at = shown.locate(snippet);
  const { index } = page.screen();
  yield* page.click(at);
  yield* page.after(index);
  return shown;
}

describe("Project document editor deep links (#1869)", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/repl-document-links.test.ts"));

  for (const size of [
    { columns: 160, rows: 36 },
    { columns: 120, rows: 30 },
    { columns: 72, rows: 20 },
  ]) {
    it(`opens a percent-encoded document at a numbered source line independent of soft wrap at ${size.columns}x${size.rows}`, function* () {
      const { project, dataRoot } = yield* setupProject();
      const execution = yield* createSession(project, dataRoot, size);
      const deepLink = documentLocation(execution, "docs/release notes.md", 5);
      expect(deepLink).toBe(
        `xmd://repl/${execution}/entries?document=docs%2Frelease%20notes.md#L5`,
      );

      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          location: deepLink,
          plugins: [editorPlugin],
        });
        // Opens and reveals directly in Rounds (even at 72x20) at source line 5.
        const shown = yield* page.until(
          "opened percent-encoded document at line 5",
          (one) =>
            one.shows("docs/release notes.md") &&
            one.shows("5 Tell the channel.") &&
            one.shows("Copy #L5"),
        );
        // Line 3 wraps across multiple visual rows, yet #L5 lands on source line 5.
        const line3 = shown.locate("3 Check that every");
        const line5 = shown.locate("5 Tell the channel.");
        expect(line5.row).toBeGreaterThan(line3.row + 2);

        // Typing immediately proves the caret is at the start of source line 5.
        yield* page.type(">");
        yield* page.until("caret at start of source line 5", (one) =>
          one.shows("5 >Tell the channel."),
        );

        // Moving onto a wrapped continuation visual row of line 3 reports Copy #L3.
        const wrapContinuationRow = line3.row + 1;
        const continuationText = shown.rows[wrapContinuationRow]
          .slice(line3.column)
          .trim()
          .split(" ")[0];
        const continuationCell = shown.locate(continuationText, {
          within: {
            top: wrapContinuationRow,
            bottom: wrapContinuationRow + 1,
            left: line3.column,
            right: size.columns,
          },
        });
        yield* page.click(continuationCell);
        yield* page.until("source line 3 on wrapped visual row", (one) => one.shows("Copy #L3"));

        // Undo returns to clean, and clean exit leaves no recovery or sticky document route.
        yield* page.press("Undo");
        yield* page.until("clean again", (one) => !one.shows("Edited"));
        const leftLocation = yield* exitSession(page);
        expect(leftLocation).toBe(`xmd://repl/${execution}/entries`);
      });

      const workspace = join(dataRoot, ...REPL_DIRECTORY, PAIRED_DIRECTORY, execution);
      expect(yield* exists(recoveryPath(workspace))).toBe(false);
    });
  }

  it("provides discoverable keyboard and pointer copy actions without leaking text, recovery, or Round draft", function* () {
    const { project, dataRoot } = yield* setupProject();
    const size = { columns: 160, rows: 36 };
    const writes: string[] = [];
    let mode: "confirmed" | "request-only" = "confirmed";
    yield* ReplClipboard.around({
      // deno-lint-ignore require-yield
      *write([text]) {
        writes.push(text);
        return Ok({ kind: mode });
      },
    });

    let execution = "";
    let copiedDocLink = "";
    let copiedLineLink = "";

    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        plugins: [editorPlugin],
      });
      // Put private text in a Round draft so we prove it never leaks into copied document URLs.
      yield* page.press("+ New Round");
      yield* page.until("draft open", (one) => one.focuses("New round draft"));
      yield* page.type("PRIVATE_ROUND_DRAFT_SHOULD_NOT_LEAK");
      yield* page.until("draft typed", (one) => one.shows("PRIVATE_ROUND_DRAFT_SHOULD_NOT_LEAK"));

      yield* openViaSidekick(page, "docs/release.md", "Opened.");
      execution = yield* mountedExecution(page.repl);
      yield* page.press("Open", { onRow: "docs/release.md" });
      const shown = yield* clickDocumentLine(page, size, "Check that every");

      // Create unsaved edits (and private recovery data) in the document.
      yield* page.type("UNSAVED_DOC_TEXT ");
      yield* page.until("unsaved edit", (one) => one.shows("3 UNSAVED_DOC_TEXT Check"));

      // Place caret on a wrapped continuation visual row of source line 3.
      const line3 = shown.locate("3 Check that every");
      const wrapRow = line3.row + 1;
      const wrappedWord = page
        .screen()
        .rows[wrapRow].slice(line3.column)
        .trim()
        .split(" ")[0];
      const wrappedCell = page.screen().locate(wrappedWord, {
        within: {
          top: wrapRow,
          bottom: wrapRow + 1,
          left: line3.column,
          right: size.columns,
        },
      });
      yield* page.click(wrappedCell);
      yield* page.until("Copy #L3 on wrapped row", (one) => one.shows("Copy #L3"));

      // Keyboard reachability: Tab from the document body lands on Copy link,
      // Enter copies the document link, ArrowRight reaches Copy #L3, Enter copies #L3.
      yield* page.key("Tab");
      yield* page.until("Copy link focused", (one) => one.focuses("Copy link"));
      yield* page.key("Enter");
      yield* page.until(
        "confirmed copy receipt for document link",
        (one) => writes.length === 1 && one.shows(`Copied ${writes[0].length} characters`),
      );
      copiedDocLink = writes[0];
      expect(copiedDocLink).toBe(`xmd://repl/${execution}/entries?document=docs%2Frelease.md`);
      expect(copiedDocLink).not.toContain("PRIVATE_ROUND_DRAFT");
      expect(copiedDocLink).not.toContain("UNSAVED_DOC_TEXT");
      expect(copiedDocLink).not.toContain("draft=");
      expect(copiedDocLink).not.toContain("#L");

      yield* page.key("ArrowRight");
      yield* page.until("Copy #L3 focused", (one) => one.focuses("Copy #L3"));
      yield* page.key("Enter");
      yield* page.until(
        "confirmed copy receipt for line link",
        (one) => writes.length === 2 && one.shows(`Copied ${writes[1].length} characters`),
      );
      copiedLineLink = writes[1];
      expect(copiedLineLink).toBe(`xmd://repl/${execution}/entries?document=docs%2Frelease.md#L3`);
      expect(copiedLineLink).not.toContain("PRIVATE_ROUND_DRAFT");
      expect(copiedLineLink).not.toContain("UNSAVED_DOC_TEXT");
      expect(copiedLineLink).not.toContain("draft=");

      // Request-only clipboard transport (OSC 52) writes without showing a false receipt.
      mode = "request-only";
      yield* page.press("Copy link");
      yield* page.until("request-only copy issued", () => writes.length === 3);
      expect(page.screen().shows(`Copied ${writes[2].length} characters`)).toBe(false);

      yield* exitSession(page);
    });

    // Round-trip: reopening the exact copied #L3 URL restores the dirty live buffer at line 3.
    yield* scoped(function* () {
      const reopened = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: copiedLineLink,
        plugins: [editorPlugin],
      });
      yield* reopened.until(
        "round-tripped dirty live buffer",
        (one) => one.shows("docs/release.md  Edited") && one.shows("3 UNSAVED_DOC_TEXT Check"),
      );
      yield* reopened.type("*");
      yield* reopened.until("caret at start of line 3", (one) =>
        one.shows("3 *UNSAVED_DOC_TEXT Check"),
      );
    });
  });

  it("operates on the open live buffer for same-file links without reloading disk", function* () {
    const { project, dataRoot } = yield* setupProject();
    const size = { columns: 160, rows: 36 };
    let execution = "";

    // Session 1: prepend two unsaved lines so line 5 in the live buffer differs from disk.
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        plugins: [editorPlugin],
      });
      yield* openViaSidekick(page, "docs/release.md", "Opened.");
      execution = yield* mountedExecution(page.repl);
      yield* clickDocumentLine(page, size, "# Release");
      yield* page.type("Live line one");
      yield* page.key("Enter");
      yield* page.type("Live line two");
      yield* page.key("Enter");
      yield* page.until(
        "shifted live lines",
        (one) => one.shows("1 Live line one") && one.shows("5 Check that every"),
      );
      yield* exitSession(page);
    });

    // Disk file is completely unchanged (line 5 on disk is "Tell the channel.").
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);

    // Session 2: same-file link #L5 lands on line 5 of the LIVE buffer ("Check that every..."),
    // not line 5 on disk ("Tell the channel."), preserving unsaved edits.
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: documentLocation(execution, "docs/release.md", 5),
        plugins: [editorPlugin],
      });
      yield* page.until(
        "same-file link on live buffer",
        (one) =>
          one.shows("docs/release.md  Edited") &&
          one.shows("1 Live line one") &&
          one.shows("5 Check that every") &&
          one.shows("Copy #L5"),
      );
      yield* page.type("@");
      yield* page.until("typed at start of live line 5", (one) =>
        one.shows("5 @Check that every"),
      );
    });

    // Service-level check: same-file openLocation on an in-memory live buffer works even
    // after disk is deleted, preserving the live buffer and any existing notice.
    yield* scoped(function* () {
      const access = yield* captureHostFilesAccess({
        project,
        private: dataRoot,
        assets: join(dataRoot, "assets"),
        components: join(dataRoot, "components"),
      });
      yield* useHostFiles({ access, excludeGitMetadata: true });
      yield* ReplProjectAccess.set(access);
      const editor = yield* useEditor();
      const opened = yield* editor.openLocation!("docs/other.md", 1);
      expect(opened.ok).toBe(true);
      editor.edit({ kind: "type", text: "Live first\n" });
      yield* rm(join(project, "docs/other.md"));
      const same = yield* editor.openLocation!("docs/other.md", 4);
      expect(same.ok).toBe(true);
      if (same.ok) {
        expect(same.value).toEqual({ path: "docs/other.md", status: "revealed", line: 4 });
      }
      expect(editor.current?.edited).toBe(true);
      expect(editor.current?.line).toBe(4);
      expect(editor.current?.caret.value.startsWith("Live first\n")).toBe(true);
    });
  });

  it("preserves unsaved edits through switch confirmation for Keep editing, Save and open, Discard and open, and disk conflicts", function* () {
    const { project, dataRoot } = yield* setupProject();
    const size = { columns: 160, rows: 36 };
    let execution = "";

    // Seed dirty edits in docs/release.md.
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        plugins: [editorPlugin],
      });
      yield* openViaSidekick(page, "docs/release.md", "Opened.");
      execution = yield* mountedExecution(page.repl);
      yield* clickDocumentLine(page, size, "# Release");
      yield* page.type("DIRTY ");
      yield* page.until("dirty edit", (one) => one.shows("1 DIRTY # Release"));
      yield* exitSession(page);
    });

    const otherLink = documentLocation(execution, "docs/other.md", 3);

    // 1. Keep editing preserves docs/release.md and its unsaved edits.
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: otherLink,
        plugins: [editorPlugin],
      });
      yield* page.until(
        "switch prompt",
        (one) =>
          one.shows("Open docs/other.md instead?") &&
          one.focuses("Keep editing") &&
          one.shows("Save and open") &&
          one.shows("Discard and open"),
      );
      yield* page.key("Enter");
      yield* page.until(
        "kept editing dirty doc",
        (one) => one.shows("docs/release.md  Edited") && one.shows("1 DIRTY # Release"),
      );
      yield* exitSession(page);
    });
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);

    // 2. Save and open when disk changed enters ordinary disk-conflict flow without opening other.md.
    yield* writeTextFile(join(project, "docs/release.md"), "Changed externally.\n");
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: otherLink,
        plugins: [editorPlugin],
      });
      yield* page.until("switch prompt on conflict", (one) => one.shows("Save and open"));
      yield* page.press("Save and open");
      yield* page.until(
        "disk conflict instead of switching",
        (one) =>
          one.shows("× Changed on disk since you opened it") &&
          one.focuses("Keep editing") &&
          one.shows("Overwrite") &&
          one.shows("docs/release.md  Edited"),
      );
      yield* exitSession(page);
    });
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe("Changed externally.\n");

    // 3. Discard and open drops unsaved edits, removes recovery, and opens other.md at #L3.
    yield* writeTextFile(join(project, "docs/release.md"), SOURCE);
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: otherLink,
        plugins: [editorPlugin],
      });
      yield* page.until("switch prompt for discard", (one) => one.shows("Discard and open"));
      yield* page.press("Discard and open");
      yield* page.until(
        "switched to other.md at line 3",
        (one) =>
          one.shows("docs/other.md") &&
          !one.shows("Edited") &&
          one.shows("3 Target third line.") &&
          one.shows("Copy #L3"),
      );
      yield* page.type(">");
      yield* page.until("caret on line 3 of other.md", (one) => one.shows("3 >Target third line."));
      yield* page.press("Undo");
      yield* page.until("clean other.md", (one) => !one.shows("Edited"));
      yield* exitSession(page);
    });
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);

    // 4. Save and open saves clean base to disk and opens other.md at #L3.
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: documentLocation(execution, "docs/release.md", 1),
        plugins: [editorPlugin],
      });
      yield* page.until("release opened", (one) => one.shows("1 # Release"));
      yield* page.type("SAVED ");
      yield* page.until("release dirty", (one) => one.shows("1 SAVED # Release"));
      yield* exitSession(page);
    });
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: otherLink,
        plugins: [editorPlugin],
      });
      yield* page.until("switch prompt for save", (one) => one.shows("Save and open"));
      yield* page.press("Save and open");
      yield* page.until(
        "saved release.md and opened other.md at line 3",
        (one) =>
          one.shows("docs/other.md") &&
          one.shows("3 Target third line.") &&
          one.shows("Copy #L3"),
      );
      yield* page.type("!");
      yield* page.until("caret at line 3", (one) => one.shows("3 !Target third line."));
    });
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(`SAVED ${SOURCE}`);
  });

  it("handles malformed anchors, inaccessible files, unavailable lines, frozen history, and --attach non-destructively", function* () {
    const { project, dataRoot } = yield* setupProject();
    const outside = yield* useTemporary("xmd-repl-doclink-outside-");
    yield* writeTextFile(join(outside, "outside.md"), "Outside secret.\n");
    yield* until(symlink(join(outside, "outside.md"), join(project, "docs/escape-link.md")));
    const size = { columns: 160, rows: 36 };
    yield* ensureDir(join(project, ".git"));
    yield* writeTextFile(join(project, ".git/config"), "[core]\n");
    yield* writeTextFile(
      join(project, "docs/key.txt"),
      "token=ghp_1234567890abcdefghijklmnopqrstuvwxyz\n",
    );

    // Seed dirty edits in docs/release.md so we verify every failure leaves them untouched.
    let execution = "";
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        plugins: [editorPlugin],
      });
      yield* openViaSidekick(page, "docs/release.md", "Opened.");
      execution = yield* mountedExecution(page.repl);
      yield* clickDocumentLine(page, size, "# Release");
      yield* page.type("KEEP_ME ");
      yield* page.until("dirty edit seeded", (one) => one.shows("1 KEEP_ME # Release"));
      yield* exitSession(page);
    });

    const workspace = join(dataRoot, ...REPL_DIRECTORY, PAIRED_DIRECTORY, execution);

    // 1. Malformed anchors and frozen-history document routes refuse before opening anything,
    // both at CLI grammar scanning and at runReplProgram.
    for (const [bad, expected] of [
      [`xmd://repl/${execution}/entries?document=docs%2Frelease.md#L0`, "#L"],
      [`xmd://repl/${execution}/entries?document=docs%2Frelease.md#top`, "#L"],
      [
        `xmd://repl/${execution}/entries?at=yield:root:1&inspect&document=docs%2Frelease.md#L1`,
        "frozen",
      ],
    ] as const) {
      expect(replGrammarError(["repl", bad], bad)).toContain(expected);
    }
    yield* scoped(function* () {
      const host = yield* useMountedHost({
        projectCwd: project,
        dataRoot,
        plugins: [editorPlugin],
      });
      for (const bad of [
        `xmd://repl/${execution}/entries?document=docs%2Frelease.md#L0`,
        `xmd://repl/${execution}/entries?document=docs%2Frelease.md#top`,
        `xmd://repl/${execution}/entries?at=yield:root:1&inspect&document=docs%2Frelease.md#L1`,
      ]) {
        const result = yield* runReplProgram({
          profile: host.profile,
          location: bad,
        });
        expect(result.ok).toBe(false);
      }
    });
    expect(yield* exists(recoveryPath(workspace))).toBe(true);

    // 2. --attach refuses cold document locations.
    const docLink = documentLocation(execution, "docs/release.md", 3);
    expect(replGrammarError(["repl", docLink, "--attach", "live-child-1"], docLink)).toContain(
      "--attach",
    );

    // 3. Inaccessible files (missing, lexical escape, absolute, symlink escape, .git, secret)
    // keep the recovered dirty document intact and report a non-destructive notice without reading outside.
    for (const [badPath, expectedReason] of [
      ["docs/missing.md", "does not exist"],
      ["../outside.md", "outside the project"],
      ["/outside.md", "is absolute"],
      ["docs/escape-link.md", "outside the project"],
      [".git/config", "not a file Sidekick may read"],
      ["docs/key.txt", "looks like a secret"],
    ] as const) {
      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          location: documentLocation(execution, badPath),
          plugins: [editorPlugin],
        });
        const shown = yield* page.until(
          `non-destructive notice for ${badPath}`,
          (one) =>
            one.shows("docs/release.md  Edited") &&
            one.shows("1 KEEP_ME # Release") &&
            one.shows(expectedReason),
        );
        expect(shown.shows("Outside secret.")).toBe(false);
      });
    }

    // 4. Unavailable line on same-file dirty buffer preserves edits and caret with a notice.
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: documentLocation(execution, "docs/release.md", 99),
        plugins: [editorPlugin],
      });
      yield* page.until(
        "unavailable line notice on dirty doc",
        (one) =>
          one.shows("docs/release.md  Edited") &&
          one.shows("1 KEEP_ME # Release") &&
          one.shows("Line 99 is unavailable"),
      );
      // Discard dirty edits so we can also verify clean inaccessible-file & unavailable-line behavior.
      yield* page.press("Close");
      yield* page.until("close prompt", (one) => one.shows("Close without saving"));
      yield* page.press("Close without saving");
      yield* page.until("closed", (one) => !one.shows("docs/release.md"));
      yield* exitSession(page);
    });

    // 5. Clean open with inaccessible file opens Rounds non-destructively with a notice.
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: documentLocation(execution, "docs/missing.md"),
        plugins: [editorPlugin],
      });
      yield* page.until(
        "clean missing file notice",
        (one) => one.shows("+ New Round") && one.shows("does not exist"),
      );
    });

    // 6. Clean open with unavailable line opens the document non-destructively with a notice.
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: documentLocation(execution, "docs/other.md", 99),
        plugins: [editorPlugin],
      });
      yield* page.until(
        "clean unavailable line notice",
        (one) =>
          one.shows("docs/other.md") &&
          one.shows("1 # Other") &&
          one.shows("Line 99 is unavailable"),
      );
    });
  });

  it("preserves exact one-based source lines and copy anchors across edits, selections, undo/redo, Sidekick patches, recovery, and replacement", function* () {
    const { project, dataRoot } = yield* setupProject();
    const workspace = yield* useTemporary("xmd-repl-doclink-workspace-");
    const execution = "lineacc01";
    const oracleLine = (text: string, offset: number): number => {
      let line = 1;
      const limit = Math.max(0, Math.min(offset, text.length));
      for (let at = 0; at < limit; at += 1) {
        if (text.charCodeAt(at) === 0x0a) {
          line += 1;
        }
      }
      return line;
    };
    const assertExactLine = (reading: ReturnType<typeof Object.assign> | undefined) => {
      expect(reading).toBeDefined();
      const expected = oracleLine(reading.caret.value, reading.caret.offset);
      expect(reading.line).toBe(expected);
      expect(documentLocation(execution, reading.path, reading.line)).toBe(
        `xmd://repl/${execution}/entries?document=${encodeURIComponent(reading.path)}#L${expected}`,
      );
      return expected;
    };

    const baseText = [
      "line 1 alpha",
      "line 2 beta",
      "line 3 gamma",
      "line 4 delta",
      "line 5 epsilon",
      "line 6 zeta",
      "line 7 eta",
      "line 8 theta",
      "",
    ].join("\n");
    yield* writeTextFile(join(project, "docs/lines.md"), baseText);

    yield* useNodeReplPrivateFile();
    let idCounter = 0;
    yield* ReplHost.around(
      {
        // deno-lint-ignore require-yield
        *identify() {
          idCounter += 1;
          return `tmp-${idCounter}`;
        },
      },
      { at: "min" },
    );

    const access = yield* captureHostFilesAccess({
      project,
      private: dataRoot,
      assets: join(dataRoot, "assets"),
      components: join(dataRoot, "components"),
    });
    yield* useHostFiles({ access, excludeGitMetadata: true });
    yield* ReplProjectAccess.set(access);

    let persistedLine = 0;
    let persistedText = "";

    yield* scoped(function* () {
      const editor = yield* useEditor(workspace);
      const opened = yield* editor.openLocation!("docs/lines.md", 4);
      expect(opened.ok).toBe(true);
      expect(assertExactLine(editor.current)).toBe(4);

      // Local caret moves (forward across lines, backward, jump to start, jump to end).
      for (const offset of [
        editor.current!.caret.offset + 5,
        editor.current!.caret.value.indexOf("line 6"),
        0,
        editor.current!.caret.value.length,
        editor.current!.caret.value.indexOf("line 4"),
      ]) {
        editor.edit({ kind: "move-caret", caret: { value: editor.current!.caret.value, offset } });
        assertExactLine(editor.current);
      }

      // Newline insert, multi-line insert, and newline erase.
      editor.edit({ kind: "type", text: "\n" });
      expect(assertExactLine(editor.current)).toBe(5);
      editor.edit({ kind: "type", text: "inserted A\ninserted B\n" });
      expect(assertExactLine(editor.current)).toBe(7);
      editor.edit({ kind: "erase" });
      expect(assertExactLine(editor.current)).toBe(6);

      // Forward multi-line selection replacement (collapsing multiple lines).
      const beforeForward = editor.current!.caret.value;
      const forwardFrom = beforeForward.indexOf("line 2");
      const forwardTo = beforeForward.indexOf("inserted B") + "inserted B".length;
      editor.edit({
        kind: "move-caret",
        caret: { value: beforeForward, anchor: forwardFrom, offset: forwardTo },
      });
      assertExactLine(editor.current);
      editor.edit({ kind: "type", text: "collapsed" });
      expect(assertExactLine(editor.current)).toBe(2);

      // Backward multi-line selection replacement (offset < anchor, expanding lines).
      const beforeBackward = editor.current!.caret.value;
      const backStart = beforeBackward.indexOf("collapsed");
      const backEnd = beforeBackward.indexOf("line 5") + 4;
      editor.edit({
        kind: "move-caret",
        caret: { value: beforeBackward, anchor: backEnd, offset: backStart },
      });
      assertExactLine(editor.current);
      editor.edit({ kind: "type", text: "one\ntwo\nthree" });
      expect(assertExactLine(editor.current)).toBe(4);

      // Selection erase.
      const beforeErase = editor.current!.caret.value;
      editor.edit({
        kind: "move-caret",
        caret: {
          value: beforeErase,
          anchor: beforeErase.indexOf("two"),
          offset: beforeErase.indexOf("three") + 5,
        },
      });
      assertExactLine(editor.current);
      editor.edit({ kind: "erase" });
      expect(assertExactLine(editor.current)).toBe(3);

      // Multi-step Undo and Redo stay exact at every step.
      for (let step = 0; step < 5; step += 1) {
        yield* editor.use("undo");
        assertExactLine(editor.current);
      }
      for (let step = 0; step < 5; step += 1) {
        yield* editor.use("redo");
        assertExactLine(editor.current);
      }

      // Multi-hunk Sidekick patch with hunks before, straddling, and after the caret,
      // plus Undo and Redo of the atomic patch batch.
      const prePatch = editor.current!.caret.value;
      const patchCaretAt = prePatch.indexOf("line 6") + 3;
      editor.edit({
        kind: "move-caret",
        caret: { value: prePatch, offset: patchCaretAt },
      });
      assertExactLine(editor.current);
      const diff = [
        "@@ -1,2 +1,3 @@",
        "-line 1 alpha",
        "+line 1 alpha-a",
        "+line 1 alpha-b",
        " one",
        "@@ -4,3 +5,2 @@",
        "-line 6 zeta",
        "-line 7 eta",
        "+line 6+7 merged",
        " line 8 theta",
      ].join("\n");
      yield* editor.patch("docs/lines.md", diff);
      assertExactLine(editor.current);
      yield* editor.use("undo");
      assertExactLine(editor.current);
      yield* editor.use("redo");
      persistedLine = assertExactLine(editor.current);
      persistedText = editor.current!.caret.value;
      yield* editor.flush!();
    });

    // Recovery restores exact line and copy anchor on reopen, and replacement/reload stay exact.
    yield* scoped(function* () {
      const reopened = yield* useEditor(workspace);
      expect(reopened.current?.path).toBe("docs/lines.md");
      expect(reopened.current?.caret.value).toBe(persistedText);
      expect(assertExactLine(reopened.current)).toBe(persistedLine);

      // Same-file openLocation moves to a different line on the live buffer.
      const jumped = yield* reopened.openLocation!("docs/lines.md", 2);
      expect(jumped.ok).toBe(true);
      expect(assertExactLine(reopened.current)).toBe(2);

      // Reload from disk (via Save detecting disk change -> Reload) keeps line accurate to reloaded text.
      yield* writeTextFile(join(project, "docs/lines.md"), "a\nb\nc\nd\ne\n");
      yield* reopened.use("save");
      yield* reopened.use("reload");
      expect(reopened.current?.edited).toBe(false);
      assertExactLine(reopened.current);

      // Document replacement via openLocation resets to the new file's requested line.
      const replaced = yield* reopened.openLocation!("docs/other.md", 3);
      expect(replaced.ok).toBe(true);
      expect(reopened.current?.path).toBe("docs/other.md");
      expect(assertExactLine(reopened.current)).toBe(3);
    });
  });

  it("keeps tail navigation and editing incremental without prefix scans on a large document", function* () {
    const { project, dataRoot } = yield* setupProject();
    const totalLines = 50_000;
    const lineTemplate = `${"a".repeat(99)}\n`;
    const largeText = lineTemplate.repeat(totalLines);
    yield* writeTextFile(join(project, "docs/large.md"), largeText);

    const access = yield* captureHostFilesAccess({
      project,
      private: dataRoot,
      assets: join(dataRoot, "assets"),
      components: join(dataRoot, "components"),
    });
    yield* useHostFiles({ access, excludeGitMetadata: true });
    yield* ReplProjectAccess.set(access);

    yield* scoped(function* () {
      const editor = yield* useEditor();
      const opened = yield* editor.openLocation!("docs/large.md", 49_995);
      expect(opened.ok).toBe(true);
      expect(editor.current?.line).toBe(49_995);

      // Verify exact line tracking through tail navigation, edits, selection replace, undo/redo, and jump to head.
      const tailStart = editor.current!.caret.offset;
      editor.edit({
        kind: "move-caret",
        caret: { value: editor.current!.caret.value, offset: tailStart + 10 },
      });
      expect(editor.current?.line).toBe(49_995);
      editor.edit({
        kind: "move-caret",
        caret: { value: editor.current!.caret.value, offset: tailStart + 205 },
      });
      expect(editor.current?.line).toBe(49_997);
      editor.edit({ kind: "type", text: "tail-edit\nsecond-line" });
      expect(editor.current?.line).toBe(49_998);
      editor.edit({ kind: "erase" });
      expect(editor.current?.line).toBe(49_998);
      // Erase back across the inserted newline.
      for (let i = 0; i < "second-lin".length + 1; i += 1) {
        editor.edit({ kind: "erase" });
      }
      expect(editor.current?.line).toBe(49_997);
      yield* editor.use("undo");
      expect(editor.current?.line).toBe(49_998);
      yield* editor.use("undo");
      expect(editor.current?.line).toBe(49_997);
      yield* editor.use("redo");
      expect(editor.current?.line).toBe(49_998);

      // Jump from tail straight to offset 0 (head) and back to tail.
      editor.edit({ kind: "move-caret", caret: { value: editor.current!.caret.value, offset: 0 } });
      expect(editor.current?.line).toBe(1);
      const backToTail = editor.current!.caret.value.length - 2;
      editor.edit({
        kind: "move-caret",
        caret: { value: editor.current!.caret.value, offset: backToTail },
      });
      expect(editor.current?.line).toBe(totalLines + 1);

      // Self-calibrating head-vs-tail complexity check on the same 5 MB document:
      // local caret moves at line 49,995 must stay within a small factor of moves at line 2
      // (a prefix scan from offset 0 is ~25,000x more work at the tail).
      const measureLocalMoves = (anchorOffset: number): number => {
        editor.edit({
          kind: "move-caret",
          caret: { value: editor.current!.caret.value, offset: anchorOffset },
        });
        const samples: number[] = [];
        for (let i = 0; i < 60; i += 1) {
          const text = editor.current!.caret.value;
          const nextOffset = anchorOffset + (i % 2 === 0 ? 1 : 0);
          const started = performance.now();
          editor.edit({ kind: "move-caret", caret: { value: text, offset: nextOffset } });
          samples.push(performance.now() - started);
        }
        samples.sort((a, b) => a - b);
        return samples[Math.floor(samples.length / 2)];
      };

      const headMedian = measureLocalMoves(150);
      const tailMedian = measureLocalMoves(editor.current!.caret.value.length - 150);
      expect(tailMedian).toBeLessThan(Math.max(headMedian * 25, 1));
    });
  });
});
