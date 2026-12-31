/** Sidekick's loop as a person meets it: the Loop button, the editor, and what a failed step says. */

import { rename, writeFile } from "node:fs/promises";
import { when } from "@effectionx/converge";
import { exists, readTextFile } from "@effectionx/fs";
import { API } from "@executablemd/runtime";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { sleep, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { join } from "node:path";

import { readPackagedDocument, SIDEKICK_LOOP_DOCUMENT } from "../src/packaged-document.ts";
import { editorPlugin } from "../src/repl/editor/plugin.ts";
import { DOUBLE_CLICK_SECONDS } from "../src/repl/program.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { awaited, awaitedFact, useMountedHost } from "./support/mounted-repl.ts";
import { settledReading } from "./support/mounted-history.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading, ScreenScope } from "./support/repl-page.ts";
import {
  CUSTOMIZED_LOOP,
  LOOP,
  REPLY_ONLY_LOOP,
  sidekickIdle,
  stopSidekick,
  typed,
} from "./support/screen-journeys.ts";

const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };
const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };
const SIZES: readonly ReplTerminalSize[] = [WIDE, { columns: 120, rows: 30 }, NARROW];

const STOPS = '<Fail message="Not today." />';
const STOPS_FIRST = `${STOPS}\n\n${REPLY_ONLY_LOOP}`;
const FAILED = REPL_PALETTE.failure;

const editing = (one: ScreenReading) => one.shows(" Undo ") && one.shows("Sidekick loop");

/** Show the pane that holds the message box, which 72 columns shows one of. */
function* toSidekick(page: ReplPage): Operation<void> {
  if (page.screen().size.columns === NARROW.columns) {
    yield* page.press("Sidekick", { onRow: "Sessions" });
    yield* page.until("the Sidekick view", (one) => one.composer !== undefined);
  }
}

function* openLoop(page: ReplPage): Operation<ScreenReading> {
  yield* page.press(page.screen().loop === "customized" ? CUSTOMIZED_LOOP : LOOP);
  return yield* page.until("the loop in the editor", editing);
}

/** Press a button that stands where the last press was, once that is no double-click. */
function* pressAgain(page: ReplPage, label: string, scope?: ScreenScope): Operation<void> {
  yield* sleep(DOUBLE_CLICK_SECONDS * 1000);
  yield* page.press(label, scope);
}

function* say(page: ReplPage, message: string): Operation<void> {
  yield* typed(page, message);
  yield* page.press("Send");
}

/** The ink of the first cell of `text`. */
function ink(page: ReplPage, text: string): number | undefined {
  const at = page.screen().locate(text);
  return page.repl.terminal.screen?.styleAt(at.column, at.row).foreground;
}

function* useProjectPage(size: ReplTerminalSize) {
  const project = yield* useTemporary("xmd-loop-screen-");
  const host = yield* useMountedHost({ plugins: [editorPlugin], projectCwd: project });
  return { project, page: yield* useReplPage({ host, size }) };
}

/** A page whose loop is a file this case can change from outside. */
function* useFilePage(size: ReplTerminalSize, text: string) {
  const path = join(yield* useTemporary("xmd-loop-screen-file-"), "loop.md");
  yield* until(writeFile(path, text));
  const page = yield* useReplPage({ size, plugins: [editorPlugin], loopPath: path });
  return {
    page,
    path,
    *replace(next: string): Operation<void> {
      yield* until(writeFile(`${path}.new`, next));
      yield* until(rename(`${path}.new`, path));
    },
  };
}

describe("Sidekick's loop on the screen", () => {
  // These cases read inks, which a run under NO_COLOR would leave out.
  beforeEach(function* () {
    yield* API.Env.around({
      *env([name], next) {
        return name === "NO_COLOR" ? "" : yield* next(name);
      },
    });
  });

  for (const size of SIZES) {
    const at = `${size.columns}x${size.rows}`;
    it(`opens the default at ${at}, asks where to save it, and shows which loop is in use`, function* () {
      const { project, page } = yield* useProjectPage(size);
      const file = join(project, "sidekick-loop.md");
      expect(page.screen().loop).toBe("default");
      const opened = yield* openLoop(page);
      expect(opened.shows("Sidekick loop  Default")).toBe(true);
      expect(opened.shows("Edited")).toBe(false);
      expect(opened.shows("Copy link")).toBe(false);
      expect(opened.shows("Restore default")).toBe(false);
      // The person asked for it, so the keyboard is in its text.
      yield* page.type("Checked.\n\n");
      yield* page.until("the edit", (one) => one.shows("Edited"));

      yield* page.press("Save");
      yield* page.until("the path field", (one) => one.shows("Save the loop as"));
      expect(page.screen().shows("sidekick-loop.md")).toBe(true);
      yield* pressAgain(page, "Cancel");
      yield* page.until("the edit still open", (one) => editing(one) && one.shows("Edited"));
      expect(yield* exists(file)).toBe(false);
      expect(page.screen().shows("Sidekick loop  Default")).toBe(true);

      yield* page.press("Save");
      yield* page.until("the path field again", (one) => one.shows("Save the loop as"));
      yield* page.key("Enter");
      yield* page.until(
        "the saved loop",
        (one) => one.shows("Sidekick loop  Customized") && !one.shows("Edited"),
      );
      expect(yield* readTextFile(file)).toContain("Checked.\n\n");
      // Nothing is running, so there is nothing to wait for and nothing to say.
      expect(page.screen().shows("Starts after")).toBe(false);

      yield* page.press("Restore default");
      yield* page.until("the default text", (one) => one.shows("Edited") && !one.shows("Checked."));
      yield* page.press("Undo");
      yield* page.until("the change back", (one) => one.shows("Checked.") && !one.shows("Edited"));

      // A later save goes to the same file without asking.
      yield* page.press("Restore default");
      yield* page.until("the default text again", (one) => one.shows("Edited"));
      yield* page.press("Save");
      yield* page.until(
        "the default in use",
        (one) => one.shows("Sidekick loop  Default") && !one.shows("Edited"),
      );
      expect(yield* readTextFile(file)).toBe(yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT));
      yield* page.press("Undo");
      yield* page.until("the change once more", (one) => one.shows("Edited"));
      yield* page.press("Save");
      yield* page.until("the customized loop", (one) => one.shows("Sidekick loop  Customized"));

      yield* page.press("Close");
      yield* page.until("the loop closed", (one) => !editing(one));
      yield* toSidekick(page);
      yield* page.until("the changed loop", (one) => one.loop === "customized");
      expect(ink(page, CUSTOMIZED_LOOP)).toBe(REPL_PALETTE.loopCustomized);
      expect(page.repl.fake.prompts).toHaveLength(0);

      // The loop this session chose for itself is the one the exit names.
      page.repl.terminal.end();
      yield* awaited("the command over", () => page.repl.outcome() !== undefined);
      const left = page.repl.outcome();
      expect(left?.ok && left.value.loopPath).toBe(file);
    });

    it(`says at ${at} why the loop stopped, keeps the message, and starts again when asked`, function* () {
      const ready = join(yield* useTemporary("xmd-loop-ready-"), "ready");
      const { page } = yield* useFilePage(
        size,
        `Set up.\n\n\`\`\`bash exec\ntest -e ${ready} || { echo "no database" >&2; exit 3; }\n\`\`\`\n\n${REPLY_ONLY_LOOP}`,
      );
      yield* say(page, "publish it");
      yield* page.until(
        "the stopped loop",
        (one) => one.shows("× Loop stopped") && one.shows("publish it"),
      );
      const shown = page.screen();
      expect(shown.shows("Line 3:")).toBe(true);
      expect(shown.shows("publish it")).toBe(true);
      expect(ink(page, "× Loop stopped")).toBe(FAILED);
      const [retry, open] = [shown.locate("Retry"), shown.locate("Open loop")];
      expect(open.row).toBe(retry.row);
      expect(open.column).toBeGreaterThan(retry.column);
      expect(page.repl.fake.prompts).toHaveLength(0);

      yield* page.press("Open loop");
      const editor = yield* page.until("the loop in the editor", editing);
      expect(editor.shows("Sidekick loop  Customized")).toBe(true);
      expect(editor.shows("× Loop stopped. Line 3:")).toBe(true);
      yield* page.press("Close");
      yield* page.until("the loop closed", (one) => !editing(one));
      yield* toSidekick(page);

      page.repl.fake.script({ reply: "<Output>All published.</Output>" });
      yield* until(writeFile(ready, ""));
      yield* page.press("Retry");
      yield* page.until(
        "the message answered",
        (one) => one.shows("All published.") && sidekickIdle(one),
      );
      expect(page.screen().shows("× Loop stopped")).toBe(false);
      expect(page.screen().shows("Retry")).toBe(false);
      expect(page.repl.fake.prompts).toHaveLength(1);
    });
  }

  for (const size of [WIDE, NARROW]) {
    it(`says at ${size.columns}x${size.rows} the whole reason a step failed after the message was sent, and goes on`, function* () {
      const reason = `The check of the published packages found that the ${"very ".repeat(30)}last one is missing.`;
      const { page } = yield* useFilePage(
        size,
        `<Loop>
<Sidekick.NextMessage as="input" />
<Prompt as="code">{input}</Prompt>
<If condition={input === "publish it"}><Fail message="${reason}" /></If>
<Sidekick.Evaluate code={code} as="result" />
</Loop>
`,
      );
      const { fake } = page.repl;
      fake.script({ reply: "<Output>Not shown.</Output>" });
      yield* say(page, "publish it");
      const shown = yield* page.until(
        "the failed step",
        (one) => one.shows("× Loop step failed") && one.shows("missing.") && sidekickIdle(one),
      );
      const { row, column } = shown.locate("× Loop step failed");
      const said = shown.rows
        .slice(row)
        .map((one) =>
          one
            .slice(column)
            .split(/[│┃▌▐█]/)[0]
            .trim(),
        )
        .join(" ");
      expect(said).toContain(`Line 4: ${reason}`);
      expect(shown.shows("Open loop")).toBe(true);
      expect(shown.shows("Retry")).toBe(false);
      expect(shown.shows("× Sidekick's loop stopped")).toBe(false);

      fake.script({ reply: "<Output>Went on.</Output>" });
      yield* say(page, "go on");
      yield* page.until("the next reply", (one) => one.shows("Went on.") && sidekickIdle(one));
      expect(page.screen().shows("× Loop step failed")).toBe(false);
      expect(fake.prompts).toHaveLength(2);
    });

    it(`keeps a message at ${size.columns}x${size.rows} that Stop reached during setup, until Start Sidekick`, function* () {
      const directory = yield* useTemporary("xmd-loop-screen-stop-");
      const [started, ready] = [join(directory, "started"), join(directory, "ready")];
      const { page } = yield* useFilePage(
        size,
        `\`\`\`bash exec\ntouch ${started}\nwhile ! test -e ${ready}; do sleep 0.02; done\n\`\`\`\n\n${REPLY_ONLY_LOOP}`,
      );
      yield* toSidekick(page);
      yield* say(page, "Keep this one.");
      yield* when(function* () {
        expect(yield* exists(started)).toBe(true);
      });
      yield* stopSidekick(page);
      const kept = yield* page.until("the message kept", (one) => one.shows("Start Sidekick"));
      expect(kept.occurrences("Keep this one.")).toBe(1);
      expect(kept.shows("Held · Sidekick stopped")).toBe(true);
      const { chat } = yield* settledReading(page.repl);
      expect(chat.filter((one) => one.kind === "message")).toEqual([]);
      expect(page.repl.fake.prompts).toEqual([]);

      yield* until(writeFile(ready, ""));
      page.repl.fake.script({ reply: "<Output>Got it.</Output>\n" });
      yield* page.press("Start Sidekick");
      yield* page.until("the reply", (one) => one.shows("Got it.") && !one.shows("Start Sidekick"));
      expect(page.repl.fake.prompts).toHaveLength(1);
    });
  }

  it("keeps a message that Exit finds during setup, held in the queue of the reopened session", function* () {
    const directory = yield* useTemporary("xmd-loop-screen-exit-");
    const [path, started, ready] = ["loop.md", "started", "ready"].map((one) =>
      join(directory, one),
    );
    yield* until(
      writeFile(
        path,
        `\`\`\`bash exec\ntouch ${started}\nwhile ! test -e ${ready}; do sleep 0.02; done\n\`\`\`\n\n${REPLY_ONLY_LOOP}`,
      ),
    );
    const host = yield* useMountedHost();
    const page = yield* useReplPage({ host, size: WIDE, loopPath: path });
    yield* say(page, "Keep this one.");
    yield* when(function* () {
      expect(yield* exists(started)).toBe(true);
    });
    page.repl.terminal.feed("\x03");
    yield* awaited("the command over", () => page.repl.outcome() !== undefined);
    const left = page.repl.outcome();
    if (left === undefined || !left.ok) {
      throw new Error("the first command failed");
    }
    yield* until(writeFile(ready, ""));
    const { location } = left.value;
    const again = yield* useReplPage({ host, size: WIDE, location, loopPath: path });
    const kept = yield* again.until("the message kept", (one) => one.shows("Start Sidekick"));
    expect(kept.occurrences("Keep this one.")).toBe(1);
    expect(host.fake.prompts).toEqual([]);
    host.fake.script({ reply: "<Output>Got it.</Output>\n" });
    yield* again.press("Start Sidekick");
    yield* again.until("the reply", (one) => one.shows("Got it.") && !one.shows("Start Sidekick"));
    expect(host.fake.prompts).toHaveLength(1);
  });

  it("asks before it replaces a file, and says why a path cannot be written", function* () {
    const { project, page } = yield* useProjectPage(WIDE);
    const file = join(project, "sidekick-loop.md");
    yield* until(writeFile(file, "Theirs.\n"));
    yield* openLoop(page);
    yield* page.type("Mine.\n\n");
    yield* page.until("the edit", (one) => one.shows("Edited"));
    yield* page.press("Save");
    yield* page.until("the path field", (one) => one.shows("Save the loop as"));
    yield* pressAgain(page, "Save", { onRow: "Cancel" });
    yield* page.until("the question", (one) => one.shows("Replace sidekick-loop.md?"));
    yield* pressAgain(page, "Cancel");
    yield* page.until("the editor back", (one) => editing(one) && one.shows("Edited"));
    expect(yield* readTextFile(file)).toBe("Theirs.\n");

    yield* page.press("Save");
    yield* page.until("the path field again", (one) => one.shows("Save the loop as"));
    for (let count = 0; count < "sidekick-loop.md".length; count += 1) {
      yield* page.key("Backspace");
    }
    yield* page.type(".");
    yield* page.key("Enter");
    yield* page.until("why not", (one) => one.shows("Not saved: this path is a directory"));
    yield* page.key("Backspace");
    yield* page.type("sidekick-loop.md");
    yield* page.key("Enter");
    yield* page.until("the question again", (one) => one.shows("Replace sidekick-loop.md?"));
    yield* pressAgain(page, "Replace", { rightOf: "Cancel" });
    yield* page.until("the saved loop", (one) => one.shows("Sidekick loop  Customized"));
    expect(yield* readTextFile(file)).toContain("Mine.");
  });

  it("shows changes from outside, and keeps a person's unsaved edit apart from them", function* () {
    const { page, path, replace } = yield* useFilePage(WIDE, `One.\n\n${REPLY_ONLY_LOOP}`);
    expect(page.screen().loop).toBe("customized");
    yield* openLoop(page);
    yield* replace(`Two.\n\n${REPLY_ONLY_LOOP}`);
    yield* page.until("the newer text", (one) => one.shows("1 Two.") && !one.shows("Edited"));

    yield* replace(`Two.\n\n<Nowhere />\n`);
    yield* page.until("why it is not used", (one) =>
      one.shows("× Changed on disk, but not used. Line 3:"),
    );
    expect(ink(page, "3 <Nowhere />")).toBe(FAILED);
    yield* replace(`Three.\n\n${REPLY_ONLY_LOOP}`);
    yield* page.until("the corrected text", (one) => one.shows("1 Three.") && !one.shows("× "));

    yield* page.type("Mine. ");
    yield* page.until("the edit", (one) => one.shows("Edited"));
    yield* replace(`Newer.\n\n${REPLY_ONLY_LOOP}`);
    // Longer than the loop's own look at its file, so only Undo is left to load it.
    yield* sleep(2500);
    yield* page.press("Undo");
    yield* page.until("the newer file", (one) => one.shows("1 Newer.") && !one.shows("Edited"));

    yield* page.type("Mine. ");
    yield* page.until("the edit again", (one) => one.shows("Edited"));
    yield* replace(`Theirs.\n\n${REPLY_ONLY_LOOP}`);
    yield* awaitedFact("the newer file in place", function* () {
      return (yield* readTextFile(path)).startsWith("Theirs.");
    });
    yield* page.press("Save");
    yield* page.until("the conflict's own question", (one) => one.shows("Overwrite"));
    expect(yield* readTextFile(path)).toBe(`Theirs.\n\n${REPLY_ONLY_LOOP}`);
    yield* pressAgain(page, "Overwrite");
    yield* page.until("the person's own", (one) => one.shows("1 Mine. ") && !one.shows("Edited"));
    expect(yield* readTextFile(path)).toContain("Mine. ");
  });

  it("says what a save waits for, and which one cannot be used", function* () {
    const { page } = yield* useFilePage(WIDE, REPLY_ONLY_LOOP);
    page.repl.fake.script({ reply: "<Output>Carried on.</Output>", held: true });
    yield* say(page, "work");
    yield* page.repl.fake.holdingTurns(1);
    yield* openLoop(page);
    yield* page.press("Restore default");
    yield* page.until("the default text", (one) => one.shows("Edited"));
    yield* page.press("Save");
    yield* page.until("what it waits for", (one) => one.shows("Saved. Starts after this message."));
    expect(page.screen().loop).toBe("customized");
    expect(page.screen().shows("Sidekick loop  Customized")).toBe(true);
    expect(ink(page, "Saved. Starts")).toBe(REPL_PALETTE.focus);

    page.repl.fake.releaseTurn();
    yield* page.until(
      "the default in use",
      (one) =>
        one.shows("Carried on.") &&
        sidekickIdle(one) &&
        one.loop === "default" &&
        !one.shows("Starts after"),
    );

    yield* page.type("<Nowhere />\n\n");
    yield* page.until("the second edit", (one) => one.shows("Edited"));
    yield* page.press("Save");
    yield* page.until("why it is not used", (one) => one.shows("× Saved, but not used. Line 1:"));
    expect(page.screen().loop).toBe("default");
    expect(page.repl.fake.prompts).toHaveLength(1);
  });

  for (const size of [WIDE, NARROW]) {
    it(`edits the loop with Sidekick at ${size.columns}x${size.rows}, even while it is stopped`, function* () {
      const { page, path } = yield* useFilePage(size, STOPS_FIRST);
      const { fake } = page.repl;
      yield* say(page, "waits");
      yield* page.until("the stopped loop", (one) => one.shows("× Loop stopped"));
      yield* openLoop(page);
      const select = function* (text: string): Operation<void> {
        const start = page.screen().locate(text);
        yield* page.drag(start, { row: start.row, column: start.column + text.length - 1 });
        yield* page.until("both actions", (one) => one.shows("Change   Ask"));
      };

      yield* select(STOPS);
      fake.script({ reply: "<Output>It always fails.</Output>" });
      yield* page.press("Ask", { onRow: "Change   Ask" });
      yield* page.until("the question box", (one) => one.shows("What do you want to know?"));
      yield* page.type("Why stop?");
      yield* page.key("Enter");
      yield* fake.startedTurns(1);
      yield* toSidekick(page);
      yield* page.until("the answer", (one) => one.shows("It always fails.") && sidekickIdle(one));
      if (size === NARROW) {
        yield* page.press("Rounds", { onRow: "Sessions" });
        yield* page.until("the loop again", editing);
      }

      yield* select(STOPS);
      fake.script({ reply: JSON.stringify({ replacement: "Checked first." }) });
      yield* page.press("Change");
      yield* page.until("the instruction box", (one) => one.shows("What should change?"));
      yield* page.type("Only say it");
      yield* page.key("Enter");
      yield* page.until(
        "the changed line",
        (one) => one.shows("Checked first.") && one.shows("Edited"),
      );
      expect(yield* readTextFile(path)).toBe(STOPS_FIRST);

      // The person's own save is what starts it, with the message that waited.
      fake.script({ reply: "<Output>Done waiting.</Output>" });
      yield* page.press("Save");
      yield* page.until("the saved loop", (one) => editing(one) && !one.shows("Edited"));
      yield* toSidekick(page);
      yield* page.until(
        "the waiting message answered",
        (one) => one.shows("Done waiting.") && sidekickIdle(one),
      );
      expect(page.screen().shows("× Loop stopped")).toBe(false);
      const read = yield* settledReading(page.repl);
      expect(read.chat.flatMap((one) => (one.kind === "message" ? [one.display] : []))).toEqual([
        "Why stop?\n\nSidekick loop, line 1",
        "Only say it\n\nSidekick loop, line 1",
        undefined,
      ]);
    });
  }

  it("leaves a change Sidekick makes from the chat for the person to save", function* () {
    const { project, page } = yield* useProjectPage(WIDE);
    const { fake } = page.repl;
    const [first = "", second = ""] = (yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT)).split(
      "\n",
    );
    fake.script({ reply: '<Editor.Open path="sidekick:loop" />' });
    fake.script({
      reply: [
        '<Editor path="sidekick:loop">',
        "  ```diff",
        "  @@ -1,2 +1,4 @@",
        "  +Checked.",
        "  +",
        `   ${first}`,
        `   ${second}`,
        "  ```",
        "</Editor>",
      ].join("\n"),
    });
    fake.script({ reply: "<Output>Read it, then save it.</Output>" });
    yield* say(page, "check first");
    yield* page.until(
      "the change",
      (one) =>
        one.shows("Sidekick loop  Default  Edited") &&
        one.shows("Checked.") &&
        one.shows("Read it, then save it.") &&
        sidekickIdle(one),
    );
    expect(yield* exists(join(project, "sidekick-loop.md"))).toBe(false);
    expect(page.screen().loop).toBe("default");
  });

  for (const first of [true, false]) {
    it(`keeps a change that restores the saved loop while Save writes ${first ? "its first file" : "it"}`, function* () {
      const started = withResolvers<void>();
      const release = withResolvers<void>();
      let gated = true;
      yield* API.Files.around({
        *writeTextFile([request], next) {
          const written = yield* next(request);
          if (gated && request.path.includes("loop.md")) {
            gated = false;
            started.resolve();
            yield* release.operation;
          }
          return written;
        },
      });
      const project = yield* useTemporary("xmd-loop-race-");
      const path = join(project, first ? "sidekick-loop.md" : "loop.md");
      const packaged = yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT);
      const saved = first ? packaged : `Mine.\n\n${packaged}`;
      if (!first) {
        yield* until(writeFile(path, saved));
      }
      const host = yield* useMountedHost({ plugins: [editorPlugin], projectCwd: project });
      const page = yield* useReplPage({ host, size: WIDE, ...(first ? {} : { loopPath: path }) });
      const { fake } = page.repl;
      const [line = ""] = saved.split("\n");
      yield* openLoop(page);
      yield* page.type("Checked. ");
      yield* page.until("the edit", (one) => one.shows("Edited") && one.shows("1 Checked. "));

      const reply = [
        '<Editor path="sidekick:loop">',
        "  ```diff",
        "  @@ -1,1 +1,1 @@",
        `  -Checked. ${line}`,
        `  +${line}`,
        "  ```",
        "</Editor>",
      ].join("\n");
      fake.script({ deltas: [reply.slice(0, 20), reply.slice(20)], holdAfter: 1 });
      fake.script({ reply: "<Output>Taken out.</Output>" });
      yield* page.press("Send sidekick a message");
      yield* say(page, "Take it out.");
      yield* fake.streamingTurns(1);
      yield* page.press("Save", { onRow: "Format" });
      if (first) {
        yield* page.until("the path field", (one) => one.shows("Save the loop as"));
        yield* page.key("Enter");
      }
      yield* started.operation;
      fake.releaseDeltas();
      yield* awaited("the change's result sent", () => fake.prompts.length === 2);
      expect(fake.prompts[1]).toContain('"saved": false');
      expect(fake.prompts[1]).toContain('"notice": "In the editor, not saved."');

      release.resolve();
      yield* page.until(
        "the change beside the written file",
        (one) => one.shows("Taken out.") && one.shows("Edited") && !one.shows("Checked. "),
      );
      expect(yield* readTextFile(path)).toBe(`Checked. ${saved}`);
      yield* page.press("Undo");
      yield* page.until(
        "the written text",
        (one) => one.shows("1 Checked. ") && !one.shows("Edited"),
      );
    });
  }

  it("keeps an unsaved loop over a reopen, and names a file a save would replace", function* () {
    const path = join(yield* useTemporary("xmd-loop-reopen-"), "loop.md");
    yield* until(writeFile(path, REPLY_ONLY_LOOP));
    const host = yield* useMountedHost({ plugins: [editorPlugin] });
    const page = yield* useReplPage({ host, size: WIDE, loopPath: path });
    yield* openLoop(page);
    yield* page.type("Mine. ");
    yield* page.until("the edit", (one) => one.shows("Edited") && one.shows("1 Mine. "));
    page.repl.terminal.end();
    yield* awaited("the command over", () => page.repl.outcome() !== undefined);
    const left = page.repl.outcome();
    if (left === undefined || !left.ok) {
      throw new Error("the first command failed");
    }
    const { location } = left.value;
    const again = yield* useReplPage({ host, size: WIDE, location, loopPath: path });
    yield* again.until(
      "the unsaved loop",
      (one) => one.shows("Sidekick loop  Customized  Edited") && one.shows("1 Mine. "),
    );
    yield* again.press("Save");
    yield* again.until("the saved loop", (one) => editing(one) && !one.shows("Edited"));
    expect(yield* readTextFile(path)).toBe(`Mine. ${REPLY_ONLY_LOOP}`);
    expect(host.fake.prompts).toHaveLength(0);
  });
});
