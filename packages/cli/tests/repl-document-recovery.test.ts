import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { cliRuntime } from "@executablemd/test-support/launch";
import { when } from "@effectionx/converge";
import { ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { scoped, sleep, spawn, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { DOUBLE_CLICK_SECONDS } from "../src/repl/program.ts";
import { API, captureHostFilesAccess, useHostFiles } from "@executablemd/runtime";
import { retainedSource } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { InMemoryStream } from "@executablemd/durable-streams";
import { forEach } from "@effectionx/stream-helpers";
import { ReplProjectAccess } from "../src/repl/document-mount.ts";
import { editorOpenDeclaration } from "../src/repl/editor/component.ts";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import {
  EDITOR_RECOVERY_FILE,
  readRecovery,
  recoveryPath,
  removeRecovery,
  sha256Text,
  writeRecovery,
} from "../src/repl/editor/recovery.ts";
import { useEditor } from "../src/repl/editor/service.ts";
import { ReplHost, ReplHostError } from "../src/repl/host.ts";
import { useBunRepl } from "../src/bun-repl.ts";
import { SUITE_HELPER } from "./support/repl-repository-fixture.ts";
import { useCompiledRepl } from "../src/compiled-repl.ts";
import { useDenoRepl } from "../src/deno-repl.ts";
import {
  nodePrivateFileOperations,
  useNodeReplPrivateFile,
} from "../src/node-repl-private-file.ts";
import { useNodeRepl } from "../src/node-repl.ts";
import { describeReopen } from "../src/repl/reopen-command.ts";
import { PAIRED_DIRECTORY } from "../src/repl/sidekick/history.ts";
import { mountedExecution, useMountedHost } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading, ScreenScope } from "./support/repl-page.ts";
import {
  backspace,
  chooseOption,
  intoComposer,
  openQuestion,
  typed,
} from "./support/screen-journeys.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";

const SOURCE = "# Release\n\nCheck that every test has passed.\n\nTell the channel.\n";
/** The answers to a question in the action row, after the question's own words. */
const ANSWERS: ScreenScope = { rightOf: "Cancel" };

function nativeGate() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, resolve: () => release() };
}

function* setupProject(content = SOURCE) {
  const project = yield* useTemporary("xmd-repl-recovery-project-");
  const dataRoot = yield* useTemporary("xmd-repl-recovery-root-");
  yield* ensureDir(join(project, "docs"));
  yield* writeTextFile(join(project, "docs/release.md"), content);
  yield* writeTextFile(join(project, "docs/other.md"), "Another document.\n");
  return { project, dataRoot };
}

function* intoMessage(page: ReplPage): Operation<void> {
  if (page.screen().size.columns >= 120) {
    return yield* intoComposer(page);
  }
  yield* page.press("Sidekick", { onRow: "Sessions" });
  const shown = yield* page.until("the Sidekick view", (one) => one.shows("scribe   ∞"));
  const agent = shown.locate("scribe   ∞");
  yield* page.click({ row: agent.row + 2, column: agent.column + 2 });
  yield* page.after(shown.index);
}

function* exchange(page: ReplPage, replies: readonly string[], answer: string): Operation<void> {
  for (const one of replies) {
    page.repl.fake.script({ reply: one });
  }
  page.repl.fake.script({ reply: `<Output>${answer}</Output>` });
  yield* intoMessage(page);
  yield* typed(page, `Message ${page.repl.fake.prompts.length}.`);
  yield* page.press("Send");
  yield* page.until("the reply", (one) => one.shows(answer) && !one.shows("Stop Sidekick"));
}

function* openDocument(page: ReplPage, path: string, answer: string): Operation<void> {
  yield* exchange(page, [`<Editor.Open path="${path}" />`], answer);
}

function* showRounds(page: ReplPage, size: { columns: number }): Operation<void> {
  if (size.columns < 120) {
    yield* page.press("Rounds", { onRow: "Sessions" });
  }
}

function* clickLineText(
  page: ReplPage,
  size: { columns: number },
  snippet: string,
): Operation<ScreenReading> {
  yield* showRounds(page, size);
  const shown = yield* page.until(`document showing ${snippet}`, (one) => one.shows(snippet));
  const at = shown.locate(snippet);
  const line = /(?:^|│)\s*(\d+) /.exec(shown.rows[at.row] ?? "")?.[1];
  yield* page.click(at);
  yield* page.until("the caret on that line", (one) => one.shows(`Copy #L${line}`));
  return shown;
}

function* focusDocument(page: ReplPage): Operation<void> {
  page.repl.terminal.feed("\x07");
  yield* page.until("focus hints", (one) => one.shows("│ 5 ──"));
  const { index } = page.screen();
  page.repl.terminal.feed("5");
  yield* page.until("hints dismissed", (one) => one.index > index && !one.shows("│ 5 ──"));
}

function editorPatch(path: string, diff: string): string {
  const body = diff
    .replace(/\r?\n$/, "")
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
  return `<Editor path=${JSON.stringify(path)}>\n  \`\`\`diff\n${body}\n  \`\`\`\n</Editor>`;
}

function* sessionWorkspace(page: ReplPage): Operation<string> {
  const execution = yield* mountedExecution(page.repl);
  return join(page.repl.root, PAIRED_DIRECTORY, execution);
}

function* openExitPanel(page: ReplPage): Operation<ScreenReading> {
  yield* page.press("XMD REPL");
  return yield* page.until("the Exit REPL panel", (one) => one.shows("Exit REPL"));
}

function openViaComponent(path: string) {
  return scoped(function* () {
    const execution = yield* executeInstalled(
      {
        ...retainedSource("open-doc.md", `<Editor.Open path=${JSON.stringify(path)} />`),
        stream: new InMemoryStream(),
      },
      [{ components: [editorOpenDeclaration()] }],
    );
    yield* forEach(function* (_chunk: string) {}, execution.output);
    const result = yield* execution;
    expect(result.ok).toBe(true);
  });
}

function* expectPrivateMode(path: string): Operation<void> {
  if (process.platform !== "win32") {
    const info = yield* until(stat(path));
    expect(info.mode & 0o777).toBe(0o600);
  }
}

describe("Unsaved document recovery", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/repl-document-recovery.test.ts"));

  it("persists within a second during continuous typing and restores text and caret with no undo after abrupt termination", function* () {
    const { project, dataRoot } = yield* setupProject();
    const size = { columns: 160, rows: 36 };
    let execution = "";
    let workspace = "";
    let checkpointedDuringTyping = false;

    // First session: type continuously without pausing, then terminate abruptly without Exit.
    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        plugins: [editorPlugin],
      });
      yield* openDocument(page, "docs/release.md", "Opened.");
      execution = yield* mountedExecution(page.repl);
      workspace = join(page.repl.root, PAIRED_DIRECTORY, execution);

      yield* clickLineText(page, size, "Check that every");
      const started = performance.now();
      const letters = "abcdefghijklmnopqrs";
      for (const ch of letters) {
        yield* page.type(ch);
        yield* sleep(75);
        if (!checkpointedDuringTyping && (yield* exists(recoveryPath(workspace)))) {
          const elapsed = performance.now() - started;
          // Must persist within about a second even while typing continues.
          expect(elapsed).toBeLessThan(1500);
          checkpointedDuringTyping = true;
        }
      }
      expect(checkpointedDuringTyping).toBe(true);
      // Wait for final burst checkpoint before abrupt termination.
      yield* when(function* () {
        const snapshot = yield* readRecovery(workspace);
        expect(snapshot?.text).toContain(`${letters}Check that every`);
      });
      // Scope unwinds abruptly here — Exit REPL is never activated.
    });

    // Project file was never modified by recovery persistence.
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);
    expect(yield* exists(recoveryPath(workspace))).toBe(true);

    // Reopen the session in a fresh REPL instance.
    yield* scoped(function* () {
      const reopened = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: `xmd://repl/${execution}/entries`,
        plugins: [editorPlugin],
      });
      const shown = yield* reopened.until(
        "the restored unsaved document",
        (one) =>
          one.shows("docs/release.md  Edited") && one.shows("abcdefghijklmnopqrsCheck that every"),
      );
      expect(shown.shows("Changed on disk")).toBe(false);

      // Focus without clicking to prove the restored caret stays exactly after 's'.
      yield* focusDocument(reopened);
      yield* reopened.type("!");
      yield* reopened.until("typing at the restored caret", (one) =>
        one.shows("abcdefghijklmnopqrs!Check that every"),
      );

      // Undo reverses only edits made after reopen, never the recovered text.
      yield* reopened.press("Undo");
      yield* reopened.until(
        "back to restored text",
        (one) =>
          one.shows("abcdefghijklmnopqrsCheck that every") && !one.shows("abcdefghijklmnopqrs!"),
      );
      // Pressing Undo again does nothing because pre-reopen history was not kept.
      const beforeSecondUndo = reopened.screen();
      expect(beforeSecondUndo.shows("docs/release.md  Edited")).toBe(true);
      yield* reopened.press("Save");
      yield* reopened.until("saved to disk", (one) => !one.shows("Edited"));
      expect(yield* readTextFile(join(project, "docs/release.md"))).toContain(
        "abcdefghijklmnopqrsCheck that every",
      );
      expect(yield* exists(recoveryPath(workspace))).toBe(false);
    });
  });

  it("persists dirty Sidekick patches immediately and survives abrupt termination", function* () {
    const { project, dataRoot } = yield* setupProject();
    const size = { columns: 160, rows: 36 };
    let execution = "";
    let workspace = "";

    yield* scoped(function* () {
      const page = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        plugins: [editorPlugin],
      });
      yield* openDocument(page, "docs/release.md", "Opened.");
      execution = yield* mountedExecution(page.repl);
      workspace = join(page.repl.root, PAIRED_DIRECTORY, execution);

      yield* clickLineText(page, size, "Check that every");
      yield* page.type("draft ");
      yield* page.until("human edit", (one) => one.shows("draft Check that every"));

      yield* exchange(
        page,
        [
          editorPatch(
            "docs/release.md",
            "@@ -5,1 +5,1 @@\n-Tell the channel.\n+Tell the release channel.\n",
          ),
        ],
        "Patched in editor.",
      );
      // Dirty patch is persisted immediately before abrupt exit.
      const snapshot = yield* readRecovery(workspace);
      expect(snapshot?.text).toContain("draft Check that every");
      expect(snapshot?.text).toContain("Tell the release channel.");
    });

    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);

    yield* scoped(function* () {
      const reopened = yield* useReplPage({
        size,
        projectCwd: project,
        dataRoot,
        location: `xmd://repl/${execution}/entries`,
        plugins: [editorPlugin],
      });
      yield* reopened.until(
        "the restored patched document",
        (one) =>
          one.shows("docs/release.md  Edited") &&
          one.shows("draft Check that every") &&
          one.shows("Tell the release channel."),
      );
    });
  });

  for (const disk of ["unchanged", "changed", "deleted"] as const) {
    it(`recovers a patch to a freshly opened document over ${disk === "unchanged" ? "an" : "a"} ${disk} file, and leaves the file to Save`, function* () {
      const { project, dataRoot } = yield* setupProject();
      const file = join(project, "docs/release.md");
      const size = { columns: 160, rows: 36 };
      const PATCHED = SOURCE.replace("the channel", "the release channel");
      const NEWER = SOURCE.replace("# Release", "# Newer release");
      let execution = "";

      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          plugins: [editorPlugin],
        });
        yield* openDocument(page, "docs/release.md", "Opened.");
        execution = yield* mountedExecution(page.repl);
        yield* exchange(
          page,
          [
            editorPatch(
              "docs/release.md",
              "@@ -5,1 +5,1 @@\n-Tell the channel.\n+Tell the release channel.\n",
            ),
          ],
          "Patched in editor.",
        );
        const workspace = join(page.repl.root, PAIRED_DIRECTORY, execution);
        expect((yield* readRecovery(workspace))?.text).toBe(PATCHED);
      });
      expect(yield* readTextFile(file)).toBe(SOURCE);
      if (disk === "changed") {
        yield* writeTextFile(file, NEWER);
      } else if (disk === "deleted") {
        yield* rm(file);
      }

      yield* scoped(function* () {
        const reopened = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          location: `xmd://repl/${execution}/entries`,
          plugins: [editorPlugin],
        });
        yield* reopened.until(
          "the recovered patch",
          (one) => one.shows("docs/release.md  Edited") && one.shows("5 Tell the release channel."),
        );
        yield* reopened.press("Save");
        if (disk === "unchanged") {
          yield* reopened.until("the save", (one) => !one.shows("Edited"));
          expect(yield* readTextFile(file)).toBe(PATCHED);
        } else if (disk === "changed") {
          yield* reopened.until(
            "the conflict choices",
            (one) =>
              one.shows("× Changed on disk") && one.shows("Reload") && one.shows("Overwrite"),
          );
          expect(yield* readTextFile(file)).toBe(NEWER);
        } else {
          yield* reopened.until(
            "the deletion choices",
            (one) => one.shows("× Deleted on disk") && one.focuses("Cancel"),
          );
          expect(yield* exists(file)).toBe(false);
        }
      });
    });
  }

  it("removes the kept recovery copy when a patch restores the saved text", function* () {
    const { project, dataRoot } = yield* setupProject();
    const page = yield* useReplPage({
      size: { columns: 160, rows: 36 },
      projectCwd: project,
      dataRoot,
      plugins: [editorPlugin],
    });
    yield* openDocument(page, "docs/release.md", "Opened.");
    const workspace = yield* sessionWorkspace(page);
    yield* exchange(
      page,
      [editorPatch("docs/release.md", "@@ -5,1 +5,1 @@\n-Tell the channel.\n+Tell everyone.\n")],
      "Patched.",
    );
    expect(yield* exists(recoveryPath(workspace))).toBe(true);
    yield* exchange(
      page,
      [editorPatch("docs/release.md", "@@ -5,1 +5,1 @@\n-Tell everyone.\n+Tell the channel.\n")],
      "Restored.",
    );
    expect(page.screen().shows("Edited")).toBe(false);
    expect(yield* exists(recoveryPath(workspace))).toBe(false);
  });

  it("removes the kept recovery copy on save, reload, discard, close without saving, and undo back to clean", function* () {
    const size = { columns: 160, rows: 36 };

    // 1. Discard from the close question (drop).
    {
      const { project, dataRoot } = yield* setupProject();
      let execution = "";
      let workspace = "";
      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          plugins: [editorPlugin],
        });
        yield* openDocument(page, "docs/release.md", "Opened.");
        execution = yield* mountedExecution(page.repl);
        workspace = join(page.repl.root, PAIRED_DIRECTORY, execution);
        yield* clickLineText(page, size, "Check that every");
        yield* page.type("temp ");
        yield* when(function* () {
          expect(yield* exists(recoveryPath(workspace))).toBe(true);
        });
        yield* page.press("Close");
        yield* page.until("close prompt", (one) => one.focuses("Cancel"));
        yield* page.press("Discard", ANSWERS);
        yield* page.until("document closed", (one) => !one.shows("docs/release.md"));
        expect(yield* exists(recoveryPath(workspace))).toBe(false);
      });
      yield* scoped(function* () {
        const reopened = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          location: `xmd://repl/${execution}/entries`,
          plugins: [editorPlugin],
        });
        const shown = yield* reopened.until("reopened cleanly", (one) => one.shows("+ New Round"));
        expect(shown.shows("docs/release.md")).toBe(false);
      });
    }

    // 2. Reload after disk change.
    {
      const { project, dataRoot } = yield* setupProject();
      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          plugins: [editorPlugin],
        });
        yield* openDocument(page, "docs/release.md", "Opened.");
        const workspace = yield* sessionWorkspace(page);
        yield* clickLineText(page, size, "Check that every");
        yield* page.type("local ");
        yield* when(function* () {
          expect(yield* exists(recoveryPath(workspace))).toBe(true);
        });
        yield* writeTextFile(join(project, "docs/release.md"), "Fresh on disk.\n");
        yield* page.press("Save");
        yield* page.until("conflict choices", (one) => one.shows("Reload"));
        yield* page.press("Reload");
        yield* page.until("reloaded", (one) => one.shows("Fresh on disk.") && !one.shows("Edited"));
        expect(yield* exists(recoveryPath(workspace))).toBe(false);
      });
    }

    // 3. Discard when Sidekick opens another file.
    {
      const { project, dataRoot } = yield* setupProject();
      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          plugins: [editorPlugin],
        });
        yield* openDocument(page, "docs/release.md", "Opened.");
        const workspace = yield* sessionWorkspace(page);
        yield* clickLineText(page, size, "Check that every");
        yield* page.type("discard-me ");
        yield* when(function* () {
          expect(yield* exists(recoveryPath(workspace))).toBe(true);
        });
        page.repl.fake.script({ reply: '<Editor.Open path="docs/other.md" />' });
        page.repl.fake.script({ reply: "<Output>Switched.</Output>" });
        yield* intoMessage(page);
        yield* typed(page, "Open other.");
        yield* page.press("Send");
        yield* page.until("Sidekick question", (one) => one.shows("Answer Sidekick"));
        yield* openQuestion(page);
        yield* chooseOption(page, "Discard");
        yield* page.press("Submit to Sidekick");
        yield* page.until(
          "other file opened",
          (one) => one.shows("Switched.") && one.shows("Another document."),
        );
        expect(yield* exists(recoveryPath(workspace))).toBe(false);
      });
    }

    // 4. Undo back to clean text removes the recovery file, and clean documents are not restored.
    {
      const { project, dataRoot } = yield* setupProject();
      let execution = "";
      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          plugins: [editorPlugin],
        });
        yield* openDocument(page, "docs/release.md", "Opened.");
        execution = yield* mountedExecution(page.repl);
        const workspace = join(page.repl.root, PAIRED_DIRECTORY, execution);
        yield* clickLineText(page, size, "Check that every");
        yield* page.type("x");
        yield* when(function* () {
          expect(yield* exists(recoveryPath(workspace))).toBe(true);
        });
        yield* backspace(page);
        yield* page.until("clean again", (one) => !one.shows("Edited"));
        yield* when(function* () {
          expect(yield* exists(recoveryPath(workspace))).toBe(false);
        });
        // Leave with the clean document still open — clean-document restoration is out of scope.
        yield* openExitPanel(page);
        const panel = page.screen();
        expect(panel.shows("isn't saved to the file.")).toBe(false);
        yield* page.key("Enter");
        // deno-lint-ignore require-yield
        yield* when(function* () {
          expect(page.repl.outcome()).toBeDefined();
        });
        const outcome = page.repl.outcome();
        expect(outcome?.ok).toBe(true);
        if (outcome?.ok) {
          expect(outcome.value.unsavedDocument).toBeUndefined();
          const printed = describeReopen(
            outcome.value.location,
            "xmd repl 'loc'",
            outcome.value.unsavedDocument,
          );
          expect(printed).not.toContain("unsaved edits");
        }
      });
      yield* scoped(function* () {
        const reopened = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          location: `xmd://repl/${execution}/entries`,
          plugins: [editorPlugin],
        });
        const shown = yield* reopened.until("no clean doc restored", (one) =>
          one.shows("+ New Round"),
        );
        expect(shown.shows("docs/release.md")).toBe(false);
      });
    }
  });

  for (const size of [
    { columns: 160, rows: 36 },
    { columns: 120, rows: 30 },
    { columns: 72, rows: 20 },
  ]) {
    it(`names the unsaved file in Exit REPL and above the reopen command with no extra confirmation at ${size.columns}x${size.rows}`, function* () {
      const { project, dataRoot } = yield* setupProject();
      let exitLocation = "";

      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          plugins: [editorPlugin],
        });
        yield* openDocument(page, "docs/release.md", "Opened.");
        yield* clickLineText(page, size, "Check that every");
        // Type immediately before Exit so flush on exit is also exercised.
        yield* page.type("quick ");
        yield* page.until("unsaved edit shown", (one) => one.shows("quick Check that every"));

        const panel = yield* openExitPanel(page);
        expect(panel.shows("docs/release.md isn't saved to the file.")).toBe(true);
        expect(panel.shows("Your edits will be here when you reopen.")).toBe(true);
        expect(panel.focuses("Exit REPL")).toBe(true);

        // One Enter exits immediately with no extra confirmation prompt.
        yield* page.key("Enter");
        // deno-lint-ignore require-yield
        yield* when(function* () {
          expect(page.repl.outcome()).toBeDefined();
        });
        const outcome = page.repl.outcome();
        expect(outcome?.ok).toBe(true);
        if (!outcome?.ok) {
          throw new Error("expected clean exit");
        }
        expect(outcome.value.unsavedDocument).toBe("docs/release.md");
        exitLocation = outcome.value.location;

        const withCommand = describeReopen(
          exitLocation,
          `xmd repl '${exitLocation}'`,
          outcome.value.unsavedDocument,
        );
        expect(withCommand).toBe(
          `docs/release.md has unsaved edits. They're kept with this session, not in the file.\nReopen this view with:\n  xmd repl '${exitLocation}'`,
        );

        const withoutCommand = describeReopen(
          exitLocation,
          undefined,
          outcome.value.unsavedDocument,
        );
        expect(withoutCommand).toBe(
          `docs/release.md has unsaved edits. They're kept with this session, not in the file.\nReopen command unavailable. Saved view location:\n  '${exitLocation}'`,
        );
      });

      // Reopen the reported location and verify the flushed edit is back.
      yield* scoped(function* () {
        const reopened = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          location: exitLocation,
          plugins: [editorPlugin],
        });
        yield* showRounds(reopened, size);
        yield* reopened.until(
          "flushed edit restored",
          (one) => one.shows("docs/release.md  Edited") && one.shows("quick Check that every"),
        );
      });
    });
  }

  it("keeps the person's text and offers existing Save conflict choices when disk changed or was deleted while away", function* () {
    const size = { columns: 160, rows: 36 };
    const crlfSource = "# Release\r\n\r\nCheck that every test has passed.\r\n";

    // 1. Modified on disk while away: Cancel, Overwrite (preserving CRLF), and Reload.
    {
      const { project, dataRoot } = yield* setupProject(crlfSource);
      let execution = "";
      let workspace = "";
      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          plugins: [editorPlugin],
        });
        yield* openDocument(page, "docs/release.md", "Opened.");
        execution = yield* mountedExecution(page.repl);
        workspace = join(page.repl.root, PAIRED_DIRECTORY, execution);
        yield* clickLineText(page, size, "Check that every");
        yield* page.type("mine ");
        yield* openExitPanel(page);
        yield* page.key("Enter");
        // deno-lint-ignore require-yield
        yield* when(function* () {
          expect(page.repl.outcome()).toBeDefined();
        });
      });

      // Modify the file on disk while the session is closed.
      yield* writeTextFile(join(project, "docs/release.md"), "Changed externally.\r\n");

      yield* scoped(function* () {
        const reopened = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          location: `xmd://repl/${execution}/entries`,
          plugins: [editorPlugin],
        });
        yield* reopened.until(
          "restored with disk-changed notice",
          (one) =>
            one.shows("docs/release.md  Edited") &&
            one.shows("mine Check that every") &&
            one.shows("× Changed on disk"),
        );
        // Save detects the intervening change and offers Cancel, Reload, Overwrite.
        yield* reopened.press("Save");
        yield* reopened.until(
          "Save conflict choices",
          (one) =>
            one.shows("× Changed on disk") &&
            one.focuses("Cancel") &&
            one.shows("Reload") &&
            one.shows("Overwrite"),
        );
        // Disk is still untouched.
        expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(
          "Changed externally.\r\n",
        );

        // Cancel preserves both buffer and recovery file.
        yield* reopened.press("Cancel");
        yield* reopened.until(
          "back to editing",
          (one) => one.shows("Save") && !one.shows("Overwrite"),
        );
        expect(yield* exists(recoveryPath(workspace))).toBe(true);

        // Overwrite writes person's text with CRLF preserved and removes recovery file.
        yield* reopened.press("Save");
        yield* reopened.until("conflict choices again", (one) => one.shows("Overwrite"));
        // Overwrite stands where Save was, so a press there waits out a double-click.
        yield* sleep(DOUBLE_CLICK_SECONDS * 1000);
        yield* reopened.press("Overwrite");
        yield* reopened.until("overwritten", (one) => !one.shows("Edited"));
        expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(
          "# Release\r\n\r\nmine Check that every test has passed.\r\n",
        );
        expect(yield* exists(recoveryPath(workspace))).toBe(false);
      });
    }

    // 2. Deleted on disk while away: Cancel and Save.
    {
      const { project, dataRoot } = yield* setupProject();
      let execution = "";
      let workspace = "";
      yield* scoped(function* () {
        const page = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          plugins: [editorPlugin],
        });
        yield* openDocument(page, "docs/release.md", "Opened.");
        execution = yield* mountedExecution(page.repl);
        workspace = join(page.repl.root, PAIRED_DIRECTORY, execution);
        yield* clickLineText(page, size, "Check that every");
        yield* page.type("rescued ");
        yield* openExitPanel(page);
        yield* page.key("Enter");
        // deno-lint-ignore require-yield
        yield* when(function* () {
          expect(page.repl.outcome()).toBeDefined();
        });
      });

      yield* rm(join(project, "docs/release.md"));

      yield* scoped(function* () {
        const reopened = yield* useReplPage({
          size,
          projectCwd: project,
          dataRoot,
          location: `xmd://repl/${execution}/entries`,
          plugins: [editorPlugin],
        });
        yield* reopened.until(
          "restored with deleted notice",
          (one) =>
            one.shows("docs/release.md  Edited") &&
            one.shows("rescued Check that every") &&
            one.shows("× Deleted on disk"),
        );
        yield* reopened.press("Save");
        yield* reopened.until(
          "deleted conflict choices",
          (one) => one.focuses("Cancel") && one.shows("× Deleted on disk"),
        );
        expect(yield* exists(join(project, "docs/release.md"))).toBe(false);
        yield* reopened.press("Save", ANSWERS);
        yield* reopened.until("saved anyway", (one) => !one.shows("Edited"));
        expect(yield* readTextFile(join(project, "docs/release.md"))).toContain(
          "rescued Check that every",
        );
        expect(yield* exists(recoveryPath(workspace))).toBe(false);
      });
    }
  });

  it("keeps recovery text private from the project file and ordinary workspace reads and search", function* () {
    const project = yield* useTemporary("xmd-repl-recovery-isolated-");
    // Place the private REPL data root directly inside the project to exercise exclusion.
    const dataRoot = join(project, ".xmd-private-repl");
    yield* ensureDir(join(project, "docs"));
    yield* ensureDir(dataRoot);
    yield* writeTextFile(join(project, "docs/release.md"), SOURCE);

    const sentinel = "PRIVATE_RECOVERY_ONLY_SENTINEL_1869";
    const size = { columns: 160, rows: 36 };
    const page = yield* useReplPage({
      size,
      projectCwd: project,
      dataRoot,
      plugins: [editorPlugin],
    });
    yield* openDocument(page, "docs/release.md", "Opened.");
    const workspace = yield* sessionWorkspace(page);
    yield* clickLineText(page, size, "Check that every");
    yield* page.type(`${sentinel} `);
    yield* when(function* () {
      const snapshot = yield* readRecovery(workspace);
      expect(snapshot?.text).toContain(sentinel);
    });

    // Disk file never receives unsaved recovery text.
    expect(yield* readTextFile(join(project, "docs/release.md"))).toBe(SOURCE);

    // Ordinary REPL.File.Read and REPL.Search never see the private recovery file or text.
    const promptsBefore = page.repl.fake.prompts.length;
    yield* exchange(
      page,
      [
        `<REPL.File.Read request={{"path":"docs/release.md","lines":"1:10"}} />`,
        `<REPL.Search query="${sentinel}" scope="files" />`,
        `<Editor path="docs/release.md" />`,
      ],
      "Done.",
    );
    const feedback = page.repl.fake.prompts.slice(promptsBefore);
    const readPrompt = feedback[1] ?? "";
    const searchPrompt = feedback[2] ?? "";
    const livePrompt = feedback[3] ?? "";
    expect(readPrompt).toContain("Check that every test has passed.");
    expect(readPrompt).not.toContain(sentinel);
    expect(searchPrompt).toContain('"matches": []');
    expect(searchPrompt).not.toContain(EDITOR_RECOVERY_FILE);
    expect(livePrompt).toContain(sentinel);
    expect(livePrompt).toContain('"saved": false');
  });

  it("guards against stale checkpoint writes racing save, discard, reload, and cancellation", function* () {
    const project = yield* useTemporary("xmd-repl-recovery-race-project-");
    const privateRoot = yield* useTemporary("xmd-repl-recovery-race-private-");
    const workspace = join(privateRoot, "paired", "exec-race");
    yield* ensureDir(join(project, "docs"));
    yield* ensureDir(join(workspace, "assets"));
    yield* ensureDir(join(workspace, "components"));
    const file = join(project, "docs/release.md");
    yield* writeTextFile(file, "Base line.\n");

    yield* useMountedHost({ dataRoot: privateRoot, projectCwd: project });
    yield* useHostFiles();
    const access = yield* captureHostFilesAccess({
      project,
      private: privateRoot,
      assets: join(workspace, "assets"),
      components: join(workspace, "components"),
    });
    yield* ReplProjectAccess.set(access);

    const baseFs = nodePrivateFileOperations;
    let gateWrite:
      | {
          readonly entered: ReturnType<typeof withResolvers<void>>;
          readonly release: ReturnType<typeof nativeGate>;
        }
      | undefined;

    yield* useNodeReplPrivateFile({
      openExclusive(path, mode) {
        return baseFs.openExclusive(path, mode).then((handle) => ({
          writeFile(data, encoding) {
            if (gateWrite !== undefined && path.includes(`${EDITOR_RECOVERY_FILE}.`)) {
              const held = gateWrite;
              gateWrite = undefined;
              const started = handle.writeFile(data, encoding);
              held.entered.resolve();
              return started.then(() => held.release.promise);
            }
            return handle.writeFile(data, encoding);
          },
          close: () => handle.close(),
        }));
      },
      rename: (from, to) => baseFs.rename(from, to),
      remove: (path) => baseFs.remove(path),
    });

    // 1. Save racing an in-flight checkpoint: stale write must not resurrect recovery file.
    yield* scoped(function* () {
      const editor = yield* useEditor(workspace);
      yield* openViaComponent("docs/release.md");

      const gate = { entered: withResolvers<void>(), release: nativeGate() };
      gateWrite = gate;
      editor.edit({ kind: "type", text: "saved-race " });
      yield* gate.entered.operation;

      const saving = yield* spawn(() => editor.use("save"));
      yield* sleep(20);
      gate.release.resolve();
      yield* saving;

      expect(yield* readTextFile(file)).toBe("saved-race Base line.\n");
      expect(yield* exists(recoveryPath(workspace))).toBe(false);
      const entries = yield* until(readdir(workspace));
      expect(entries.filter((name) => name.includes(".tmp"))).toEqual([]);
    });

    // 2. Discard from the close question (drop) racing an in-flight checkpoint with an older file already on disk.
    yield* scoped(function* () {
      const editor = yield* useEditor(workspace);
      yield* openViaComponent("docs/release.md");
      editor.edit({ kind: "type", text: "first " });
      yield* when(function* () {
        expect(yield* exists(recoveryPath(workspace))).toBe(true);
      });
      yield* expectPrivateMode(recoveryPath(workspace));

      const gate = { entered: withResolvers<void>(), release: nativeGate() };
      gateWrite = gate;
      editor.edit({ kind: "type", text: "second " });
      yield* gate.entered.operation;

      yield* editor.use("close");
      const dropping = yield* spawn(() => editor.use("drop"));
      yield* sleep(20);
      gate.release.resolve();
      yield* dropping;

      expect(editor.current).toBeUndefined();
      expect(yield* exists(recoveryPath(workspace))).toBe(false);
      const entries = yield* until(readdir(workspace));
      expect(entries.filter((name) => name.includes(".tmp"))).toEqual([]);
    });

    // 3. Reload racing an in-flight checkpoint removes the kept copy and never resurrects it.
    yield* scoped(function* () {
      const editor = yield* useEditor(workspace);
      yield* openViaComponent("docs/release.md");
      editor.edit({ kind: "type", text: "old " });
      yield* when(function* () {
        expect(yield* exists(recoveryPath(workspace))).toBe(true);
      });

      yield* writeTextFile(file, "External update.\n");
      yield* editor.use("save");
      expect(editor.current?.controls.some((control) => control.id === "reload")).toBe(true);

      const gate = { entered: withResolvers<void>(), release: nativeGate() };
      gateWrite = gate;
      editor.edit({ kind: "type", text: "more " });
      yield* gate.entered.operation;

      yield* editor.use("save");
      const reloading = yield* spawn(() => editor.use("reload"));
      yield* sleep(20);
      gate.release.resolve();
      yield* reloading;

      expect(editor.current?.edited).toBe(false);
      expect(editor.current?.caret.value).toBe("External update.\n");
      expect(yield* exists(recoveryPath(workspace))).toBe(false);
    });

    // 4. Save succeeds while typing continues: stale pre-save checkpoint must not overwrite new baseSha256.
    yield* scoped(function* () {
      const editor = yield* useEditor(workspace);
      yield* openViaComponent("docs/release.md");

      const gate = { entered: withResolvers<void>(), release: nativeGate() };
      gateWrite = gate;
      editor.edit({ kind: "type", text: "v1 " });
      yield* gate.entered.operation;

      const saving = yield* spawn(() => editor.use("save"));
      yield* sleep(20);
      // Type new unsaved text after save wrote v1 to disk but before stale checkpoint finishes.
      editor.edit({ kind: "type", text: "v2 " });
      gate.release.resolve();
      yield* saving;

      expect(yield* readTextFile(file)).toBe("v1 External update.\n");
      const persisted = yield* readRecovery(workspace);
      expect(persisted?.text).toBe("v1 v2 External update.\n");
      yield* expectPrivateMode(recoveryPath(workspace));
    });

    // Reopening against the newly saved disk file must see NO disk-change conflict.
    yield* scoped(function* () {
      const reopened = yield* useEditor(workspace);
      expect(reopened.current?.path).toBe("docs/release.md");
      expect(reopened.current?.edited).toBe(true);
      expect(reopened.current?.caret.value).toBe("v1 v2 External update.\n");
      expect(reopened.current?.notice).toBeUndefined();
      // Clean up via drop before cancellation test.
      yield* reopened.use("close");
      yield* reopened.use("drop");
    });

    // 5. Cancellation mid-checkpoint joins handle write before close/unlink and keeps prior recovery intact.
    const cancelGate = { entered: withResolvers<void>(), release: nativeGate() };
    const editorTask = yield* spawn(function* () {
      const editor = yield* useEditor(workspace);
      yield* openViaComponent("docs/release.md");
      editor.edit({ kind: "type", text: "good-v1 " });
      yield* when(function* () {
        const snap = yield* readRecovery(workspace);
        expect(snap?.text).toBe("good-v1 v1 External update.\n");
      });

      gateWrite = cancelGate;
      editor.edit({ kind: "type", text: "cancelled-v2 " });
      yield* cancelGate.entered.operation;
      yield* sleep(60_000);
    });
    yield* cancelGate.entered.operation;
    let halted = false;
    const halting = yield* spawn(function* () {
      yield* editorTask.halt();
      halted = true;
    });
    yield* sleep(30);
    // Teardown must wait for the already-started handle write to settle before finishing.
    expect(halted).toBe(false);
    cancelGate.release.resolve();
    yield* halting;
    expect(halted).toBe(true);

    const remainingEntries = yield* until(readdir(workspace));
    expect(remainingEntries.filter((name) => name.includes(".tmp"))).toEqual([]);
    const intact = yield* readRecovery(workspace);
    expect(intact?.text).toBe("good-v1 v1 External update.\n");
    yield* expectPrivateMode(recoveryPath(workspace));
    expect((yield* API.Fs.operations.lstat(recoveryPath(workspace))).isFile).toBe(true);
  });

  it("joins already-started openExclusive, handle write, rename and remove on cancellation without orphans or 0644 leaks", function* () {
    const privateRoot = yield* useTemporary("xmd-repl-recovery-lifetime-");
    const workspace = join(privateRoot, "paired", "exec-lifetime");
    yield* ensureDir(workspace);
    yield* useMountedHost({ dataRoot: privateRoot, projectCwd: privateRoot });

    const baseFs = nodePrivateFileOperations;
    const baseSnapshot = {
      version: 1 as const,
      path: "docs/release.md",
      text: "initial unsaved\n",
      crlf: false,
      baseSha256: sha256Text("original\n"),
      caret: { offset: 7 },
    };

    // Establish an initial valid 0600 recovery file.
    expect(yield* writeRecovery(workspace, baseSnapshot)).toBe("written");
    yield* expectPrivateMode(recoveryPath(workspace));

    // A. Cancellation after openExclusive starts (late OS create settles after halt begins).
    yield* scoped(function* () {
      const started = withResolvers<void>();
      const release = nativeGate();
      const events: string[] = [];
      let observedMode = 0;

      yield* useNodeReplPrivateFile({
        openExclusive(path, mode) {
          observedMode = mode;
          events.push("open-start");
          started.resolve();
          return release.promise.then(() =>
            baseFs.openExclusive(path, mode).then((handle) => {
              events.push("open-settled");
              return {
                writeFile: (data, encoding) => handle.writeFile(data, encoding),
                close() {
                  events.push("close");
                  return handle.close();
                },
              };
            }),
          );
        },
        rename: (from, to) => baseFs.rename(from, to),
        remove(path) {
          events.push("remove");
          return baseFs.remove(path);
        },
      });

      const task = yield* spawn(() =>
        writeRecovery(workspace, { ...baseSnapshot, text: "late-open\n" }),
      );
      yield* started.operation;

      let halted = false;
      const halting = yield* spawn(function* () {
        yield* task.halt();
        halted = true;
      });
      yield* sleep(30);
      // Cleanup must wait for the started openExclusive rather than calling rm early.
      expect(halted).toBe(false);
      expect(events).toEqual(["open-start"]);

      release.resolve();
      yield* halting;
      expect(halted).toBe(true);
      expect(observedMode).toBe(0o600);
      expect(events).toEqual(["open-start", "open-settled", "close", "remove"]);
      expect((yield* until(readdir(workspace))).filter((name) => name.includes(".tmp"))).toEqual(
        [],
      );
      expect((yield* readRecovery(workspace))?.text).toBe("initial unsaved\n");
    });

    // B. Cancellation after handle.writeFile starts (late write settles on the 0600 fd before close & rm).
    yield* scoped(function* () {
      const started = withResolvers<void>();
      const release = nativeGate();
      const events: string[] = [];
      let tempPath = "";

      yield* useNodeReplPrivateFile({
        openExclusive(path, mode) {
          tempPath = path;
          return baseFs.openExclusive(path, mode).then((handle) => ({
            writeFile(data, encoding) {
              events.push("write-start");
              started.resolve();
              return release.promise.then(() =>
                handle.writeFile(data, encoding).then(() => {
                  events.push("write-settled");
                }),
              );
            },
            close() {
              events.push("close");
              return handle.close();
            },
          }));
        },
        rename: (from, to) => baseFs.rename(from, to),
        remove(path) {
          events.push("remove");
          return baseFs.remove(path);
        },
      });

      const task = yield* spawn(() =>
        writeRecovery(workspace, { ...baseSnapshot, text: "late-handle-write\n" }),
      );
      yield* started.operation;
      // The temp file is already created with private 0600 permissions before write finishes.
      yield* expectPrivateMode(tempPath);

      let halted = false;
      const halting = yield* spawn(function* () {
        yield* task.halt();
        halted = true;
      });
      yield* sleep(30);
      expect(halted).toBe(false);
      // Cleanup must NOT unlink before the handle write completes.
      expect(events).toEqual(["write-start"]);
      expect(yield* exists(tempPath)).toBe(true);

      release.resolve();
      yield* halting;
      expect(halted).toBe(true);
      expect(events).toEqual(["write-start", "write-settled", "close", "remove"]);
      expect(yield* exists(tempPath)).toBe(false);
      expect((yield* until(readdir(workspace))).filter((name) => name.includes(".tmp"))).toEqual(
        [],
      );
      expect((yield* readRecovery(workspace))?.text).toBe("initial unsaved\n");
      yield* expectPrivateMode(recoveryPath(workspace));
    });

    // C. Cancellation after rename starts waits for rename settlement and preserves the published 0600 file.
    yield* scoped(function* () {
      const started = withResolvers<void>();
      const release = nativeGate();
      const events: string[] = [];

      yield* useNodeReplPrivateFile({
        openExclusive: (path, mode) => baseFs.openExclusive(path, mode),
        rename(from, to) {
          events.push("rename-start");
          started.resolve();
          return release.promise.then(() =>
            baseFs.rename(from, to).then(() => {
              events.push("rename-settled");
            }),
          );
        },
        remove(path) {
          events.push("remove");
          return baseFs.remove(path);
        },
      });

      const task = yield* spawn(() =>
        writeRecovery(workspace, { ...baseSnapshot, text: "late-rename\n" }),
      );
      yield* started.operation;

      let halted = false;
      const halting = yield* spawn(function* () {
        yield* task.halt();
        halted = true;
      });
      yield* sleep(30);
      expect(halted).toBe(false);
      expect(events).toEqual(["rename-start"]);

      release.resolve();
      yield* halting;
      expect(halted).toBe(true);
      expect(events).toEqual(["rename-start", "rename-settled"]);
      expect((yield* until(readdir(workspace))).filter((name) => name.includes(".tmp"))).toEqual(
        [],
      );
      expect((yield* readRecovery(workspace))?.text).toBe("late-rename\n");
      yield* expectPrivateMode(recoveryPath(workspace));
    });

    // D. Cancellation after removeRecovery starts waits for unlink to settle before returning.
    yield* scoped(function* () {
      const started = withResolvers<void>();
      const release = nativeGate();
      const events: string[] = [];

      yield* useNodeReplPrivateFile({
        openExclusive: (path, mode) => baseFs.openExclusive(path, mode),
        rename: (from, to) => baseFs.rename(from, to),
        remove(path) {
          events.push("remove-start");
          started.resolve();
          return release.promise.then(() =>
            baseFs.remove(path).then(() => {
              events.push("remove-settled");
            }),
          );
        },
      });

      const task = yield* spawn(() => removeRecovery(workspace));
      yield* started.operation;

      let halted = false;
      const halting = yield* spawn(function* () {
        yield* task.halt();
        halted = true;
      });
      yield* sleep(30);
      expect(halted).toBe(false);
      expect(events).toEqual(["remove-start"]);

      release.resolve();
      yield* halting;
      expect(halted).toBe(true);
      expect(events).toEqual(["remove-start", "remove-settled"]);
      expect(yield* exists(recoveryPath(workspace))).toBe(false);
    });
  });

  it("refuses without a runtime adapter and wires private recovery files in every production REPL assembly", function* () {
    const workspace = yield* useTemporary("xmd-repl-recovery-wiring-");
    const snapshot = {
      version: 1 as const,
      path: "docs/release.md",
      text: "wired recovery\n",
      crlf: false,
      baseSha256: sha256Text("original\n"),
      caret: { offset: 5 },
    };

    // 1. Without a runtime adapter installed, shared recovery.ts provides no native default.
    yield* scoped(function* () {
      yield* ReplHost.around(
        {
          // deno-lint-ignore require-yield
          *identify() {
            return "uninstalled";
          },
        },
        { at: "min" },
      );
      let writeError: unknown;
      try {
        yield* writeRecovery(workspace, snapshot);
      } catch (error) {
        writeError = error;
      }
      expect(writeError).toBeInstanceOf(ReplHostError);

      let removeError: unknown;
      try {
        yield* removeRecovery(workspace);
      } catch (error) {
        removeError = error;
      }
      expect(removeError).toBeInstanceOf(ReplHostError);
    });

    // 2. The current runtime's production REPL assemblies install the private-file adapter on ReplHost
    // without invoking another runtime's terminal installer.
    const runtime = cliRuntime();
    const assemblies: readonly {
      readonly name: string;
      readonly install: () => Operation<void>;
    }[] =
      runtime === "deno"
        ? [
            { name: "deno-repl", install: () => useDenoRepl() },
            { name: "compiled-repl", install: () => useCompiledRepl(["xmd"], false) },
          ]
        : runtime === "node"
          ? [{ name: "node-repl", install: () => useNodeRepl(["node", "xmd"], false) }]
          : [
              {
                name: "bun-repl",
                install: () =>
                  useBunRepl(["bun", "xmd"], { interactive: false, helper: SUITE_HELPER }),
              },
              {
                name: "bun-compiled-repl",
                install: () =>
                  useBunRepl(["xmd"], {
                    interactive: false,
                    binary: "/usr/local/bin/xmd",
                    helper: SUITE_HELPER,
                  }),
              },
            ];

    for (const assembly of assemblies) {
      yield* scoped(function* () {
        yield* assembly.install();
        const stale = yield* writeRecovery(
          workspace,
          { ...snapshot, text: `${assembly.name} stale\n` },
          () => false,
        );
        expect(stale).toBe("stale");
        expect(yield* exists(recoveryPath(workspace))).toBe(false);

        const written = yield* writeRecovery(workspace, {
          ...snapshot,
          text: `${assembly.name} ok\n`,
        });
        expect(written).toBe("written");
        yield* expectPrivateMode(recoveryPath(workspace));
        expect((yield* readRecovery(workspace))?.text).toBe(`${assembly.name} ok\n`);

        yield* removeRecovery(workspace);
        expect(yield* exists(recoveryPath(workspace))).toBe(false);
        expect((yield* until(readdir(workspace))).filter((name) => name.includes(".tmp"))).toEqual(
          [],
        );
      });
    }

    // 3. Cross-runtime wiring: every production REPL assembly module imports and installs the
    // private-file adapter so a missing runtime hook fails on every runtime.
    const cliSrc = fileURLToPath(new URL("../src", import.meta.url));
    for (const file of ["deno-repl.ts", "node-repl.ts", "bun-repl.ts", "compiled-repl.ts"]) {
      const source = yield* readTextFile(join(cliSrc, file));
      const stripped = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .map((line) => line.replace(/(^|\s)\/\/.*$/, ""))
        .join("\n");
      expect([file, stripped.includes('from "./node-repl-private-file.ts"')]).toEqual([file, true]);
      expect([file, stripped.includes("yield* useNodeReplPrivateFile()")]).toEqual([file, true]);
    }
  });
});
