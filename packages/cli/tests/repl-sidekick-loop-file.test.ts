/**
 * Sidekick's loop as a file: when a changed one replaces the running document,
 * what an unusable one leaves alone, and how a loop that stopped goes on.
 */

import { rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { when } from "@effectionx/converge";
import { Stdio } from "@effectionx/process";
import { exists, readTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "expect";
import { scoped, sleep, spawn, until } from "effection";
import type { Operation, Result } from "effection";

import { readPackagedDocument, SIDEKICK_LOOP_DOCUMENT } from "../src/packaged-document.ts";
import { createSidekickAdmission, useSidekickDispatch } from "../src/repl/sidekick/dispatch.ts";
import type { SidekickRecord } from "../src/repl/sidekick/history.ts";
import { isLoopRecord } from "../src/repl/sidekick/loop-record.ts";
import { useSidekickLoopFile } from "../src/repl/sidekick/loop-file.ts";
import { createFakeAcp, makeStore } from "./support/fake-acp.ts";
import { records, useHarness, useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import type { Harness } from "./fixtures/repl/issue-883/sidekick-harness.ts";

const DONE = "<Output>Done.</Output>\n";
const BROKEN = "<Nowhere />\n";

function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

function said(prompt: string | undefined): string | undefined {
  return prompt?.split("The person says:\n\n")[1]?.trim();
}

function* kept<K extends SidekickRecord["kind"]>(
  held: Harness,
  kind: K,
): Operation<Extract<SidekickRecord, { kind: K }>[]> {
  return (yield* records(held.execution)).filter(
    (one): one is Extract<SidekickRecord, { kind: K }> => one.kind === kind,
  );
}

/** One case's loop file, and the log its revisions write as they start and stop. */
function* useLoop() {
  const directory = yield* useTemporary("xmd-loop-file-");
  const path = join(directory, "loop.md");
  const log = join(directory, "log");
  const packaged = yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT);
  return {
    path,
    /** A loop that holds a service for as long as it runs. */
    source: (name: string, before = "") => `\`\`\`bash daemon exec
trap 'printf "down ${name}\\n" >> ${log}; exit 0' TERM INT
printf "up ${name}\\n" >> ${log}
while :; do sleep 0.02; done
\`\`\`

${before}${packaged}`,
    /** A loop whose one setup step says it ran, and fails until `ready` is there. */
    failing: (ready: string) => `\`\`\`bash exec
printf "tried\\n" >> ${log}
\`\`\`

\`\`\`bash exec
test -e ${ready} || { echo "no database" >&2; exit 3; }
\`\`\`

${packaged}`,
    *write(text: string) {
      yield* until(writeFile(path, text));
    },
    /** Replace the file the way an editor does: a new one renamed over it. */
    *replace(text: string) {
      const next = join(dirname(path), "loop.md.new");
      yield* until(writeFile(next, text));
      yield* until(rename(next, path));
    },
    *logged(): Operation<string[]> {
      return (yield* exists(log)) ? (yield* readTextFile(log)).trim().split("\n") : [];
    },
    *logs(expected: string[]) {
      const own = this.logged.bind(this);
      yield* when(
        function* () {
          expect(yield* own()).toEqual(expected);
        },
        { timeout: 5000 },
      );
    },
  };
}

function dispatchFor(held: Harness) {
  return useSidekickDispatch({
    owner: held.owner,
    admission: createSidekickAdmission(),
    execution: held.execution.id,
    workspace: held.workspace,
    changed() {},
  });
}

function* stopped(held: Harness, reason: string): Operation<void> {
  yield* when(
    // deno-lint-ignore require-yield
    function* () {
      expect(held.owner.loopStopped?.reason).toContain(reason);
    },
    { timeout: 5000 },
  );
}

describe("a changed loop file", () => {
  it("replaces an idle loop once, after everything the old one held is down", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    expect(yield* loop.logged()).toEqual([]);
    for (const text of ["one", "two"]) {
      held.fake.script({ reply: DONE });
      valueOf(yield* held.owner.message(text));
    }
    yield* loop.logs(["up A"]);

    valueOf(yield* held.loop.save(loop.source("B"), loop.source("A")));
    yield* loop.logs(["up A", "down A", "up B"]);
    expect(yield* readTextFile(loop.path)).toBe(loop.source("B"));

    yield* loop.replace(loop.source("C"));
    yield* loop.logs(["up A", "down A", "up B", "down B", "up C"]);

    held.fake.script({ reply: DONE });
    expect(valueOf(yield* held.owner.message("three")).output).toBe("Done.");
    expect(held.fake.prompts.map(said)).toEqual(["one", "two", "three"]);
    expect(
      (yield* kept(held, "conversation")).filter((one) => one.phase === "activated").length,
    ).toBe(1);
    yield* loop.logs(["up A", "down A", "up B", "down B", "up C"]);
  });

  it("does not restart for the same bytes", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("one"));
    yield* loop.logs(["up A"]);
    yield* loop.write(loop.source("A"));
    yield* loop.replace(loop.source("A"));
    yield* sleep(600);
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("two"));
    expect(yield* loop.logged()).toEqual(["up A"]);
    expect(yield* kept(held, "loop-run")).toHaveLength(1);
  });

  it("starts nothing before the first message", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    yield* loop.replace(loop.source("B"));
    yield* when(
      // deno-lint-ignore require-yield
      function* () {
        expect(held.loop.inUse.source).toBe(loop.source("B"));
      },
      { timeout: 5000 },
    );
    expect(yield* loop.logged()).toEqual([]);
    expect((yield* records(held.execution)).filter(isLoopRecord)).toEqual([]);
  });

  it("finishes a Round and its result first, then uses only the newest of several saves", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    held.fake.script({
      reply:
        '<Let as="code" select="code">\n````xmd\nRan the work.\n````\n</Let>\n' +
        "<REPL.EntryInput>{code}</REPL.EntryInput>\n<REPL.Submit />\n",
      held: true,
    });
    const first = valueOf(yield* dispatch.send("run it"));
    yield* held.fake.holdingTurns(1);
    const second = valueOf(yield* dispatch.send("next"));
    yield* loop.logs(["up A"]);
    for (const name of ["B", "C", "D"]) {
      yield* loop.replace(loop.source(name));
    }
    yield* when(
      // deno-lint-ignore require-yield
      function* () {
        expect(held.loop.latest).toBe(loop.source("D"));
      },
      { timeout: 5000 },
    );
    expect(held.loop.inUse.source).toBe(loop.source("A"));
    expect(yield* loop.logged()).toEqual(["up A"]);

    held.fake.script({ reply: DONE });
    held.fake.script({ reply: DONE });
    held.fake.releaseTurn();
    valueOf(yield* first.completion);
    valueOf(yield* second.completion);
    yield* loop.logs(["up A", "down A", "up D"]);
    expect(held.session.model.entries).toHaveLength(1);
    expect(held.fake.prompts).toHaveLength(3);
    expect(held.fake.prompts[1]).toContain("Entry entry-1");
    expect(held.fake.prompts[1]).not.toContain("next");
    expect(said(held.fake.prompts[2])).toBe("next");
  });

  it("changes nothing while the file cannot run, and goes on once it can", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("one"));
    yield* loop.logs(["up A"]);

    yield* loop.replace(`Words.\n\n${BROKEN}`);
    yield* when(
      // deno-lint-ignore require-yield
      function* () {
        expect(held.loop.problem).toMatchObject({ from: "outside", line: 3 });
      },
      { timeout: 5000 },
    );
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("two"));
    expect(yield* loop.logged()).toEqual(["up A"]);

    valueOf(yield* held.loop.save(BROKEN, `Words.\n\n${BROKEN}`));
    expect(held.loop.problem).toMatchObject({ from: "save", line: 1 });
    yield* until(rm(loop.path));
    yield* when(
      // deno-lint-ignore require-yield
      function* () {
        expect(held.loop.problem?.reason).toBe("The loop file does not exist.");
      },
      { timeout: 5000 },
    );
    yield* loop.write(loop.source("A"));
    yield* when(
      // deno-lint-ignore require-yield
      function* () {
        expect(held.loop.problem).toBeUndefined();
      },
      { timeout: 5000 },
    );
    expect(yield* loop.logged()).toEqual(["up A"]);
    yield* loop.replace(loop.source("B"));
    yield* loop.logs(["up A", "down A", "up B"]);
    expect(held.fake.prompts.map(said)).toEqual(["one", "two"]);
  });

  it("is used by the message after a Stop, which sends nothing again", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    held.fake.script({ reply: "", manual: true });
    const sent = yield* spawn(() => held.owner.message("one"));
    yield* held.fake.startedTurns(1);
    yield* loop.logs(["up A"]);
    yield* loop.replace(loop.source("B"));
    yield* held.owner.stop("human");
    expect((yield* sent).ok).toBe(false);
    yield* loop.logs(["up A", "down A"]);

    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("two"));
    yield* loop.logs(["up A", "down A", "up B"]);
    expect(held.fake.prompts.map(said)).toEqual(["one", "two"]);
    expect((yield* kept(held, "message")).map((one) => one.text)).toEqual(["one", "two"]);
  });
});

describe("reopening an interrupted exchange with another program", () => {
  it("starts that program with the next message, and sends nothing again", function* () {
    const dataRoot = yield* useTemporary("xmd-loop-interrupted-");
    const fake = createFakeAcp();
    const acp = { createRuntime: fake.create, sessionStore: makeStore() };
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const reopen = yield* scoped(function* () {
      const held = yield* useHarness(undefined, { dataRoot, acp, loopPath: loop.path });
      fake.script({ reply: "", manual: true });
      yield* spawn(() => held.owner.message("one"));
      yield* fake.startedTurns(1);
      yield* loop.logs(["up A"]);
      return held.execution.id;
    });
    yield* loop.logs(["up A", "down A"]);
    yield* loop.write(loop.source("B"));
    yield* scoped(function* () {
      const held = yield* useHarness(undefined, { dataRoot, acp, loopPath: loop.path, reopen });
      yield* sleep(100);
      expect(yield* loop.logged()).toEqual(["up A", "down A"]);
      expect(fake.prompts).toHaveLength(1);
      fake.script({ reply: DONE });
      valueOf(yield* held.owner.message("two"));
      expect(yield* loop.logged()).toEqual(["up A", "down A", "up B"]);
      expect(fake.prompts.map(said)).toEqual(["one", "two"]);
      expect((yield* kept(held, "message")).map((one) => one.text)).toEqual(["one", "two"]);
      const runs = yield* kept(held, "loop-run");
      expect(runs.map((one) => one.source)).toEqual([loop.source("A"), loop.source("B")]);
    });
  });
});

describe("a loop that stops before it sends its message", () => {
  it("keeps the message, tries setup again only when asked, and then goes on", function* () {
    const loop = yield* useLoop();
    const ready = join(dirname(loop.path), "ready");
    yield* loop.write(loop.failing(ready));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one"));
    yield* stopped(held, "3");
    expect(held.owner.loopStopped?.line).toBe(5);
    const two = valueOf(yield* dispatch.send("two"));
    yield* sleep(100);
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["one", "two"]);
    expect(dispatch.queue.held).toBeUndefined();
    expect(yield* loop.logged()).toEqual(["tried"]);
    expect(yield* kept(held, "loop-stopped")).toHaveLength(1);
    expect(yield* kept(held, "message")).toEqual([]);

    yield* held.owner.retryLoop();
    yield* when(function* () {
      expect(yield* kept(held, "loop-stopped")).toHaveLength(2);
    });
    expect(yield* loop.logged()).toEqual(["tried", "tried"]);

    held.fake.script({ reply: DONE });
    held.fake.script({ reply: DONE });
    yield* until(writeFile(ready, ""));
    yield* held.owner.retryLoop();
    valueOf(yield* one.completion);
    valueOf(yield* two.completion);
    expect(held.fake.prompts.map(said)).toEqual(["one", "two"]);
    expect(yield* loop.logged()).toEqual(["tried", "tried", "tried"]);
  });

  it("starts by itself when the file holds another program, after a failed replacement", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    held.fake.script({ reply: DONE });
    valueOf(yield* valueOf(yield* dispatch.send("one")).completion);
    yield* loop.logs(["up A"]);

    yield* loop.replace(loop.source("B", '<Fail message="Not today." />\n\n'));
    yield* stopped(held, "Not today.");
    const two = valueOf(yield* dispatch.send("two"));
    expect(dispatch.queue.pending).toHaveLength(1);

    // The person can still ask Sidekick about it.
    held.fake.script({ reply: "<Output>Remove line 7.</Output>\n" });
    const asked = valueOf(
      yield* dispatch.send("why?", undefined, { display: "why?", answerOnly: true }),
    );
    expect(valueOf(yield* asked.completion).output).toBe("Remove line 7.");
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["two"]);

    held.fake.script({ reply: DONE });
    yield* loop.replace(loop.source("C"));
    valueOf(yield* two.completion);
    expect(held.owner.loopStopped).toBeUndefined();
    expect((yield* loop.logged()).filter((each) => each.startsWith("up"))).toEqual([
      "up A",
      "up B",
      "up C",
    ]);
    expect((yield* loop.logged()).at(-1)).toBe("up C");
  });

  it("returns a message it took and never sent", function* () {
    const loop = yield* useLoop();
    const packaged = yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT);
    yield* loop.write('<Sidekick.NextMessage as="input" />\n\n<Fail message="Not today." />\n');
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one"));
    yield* stopped(held, "Not today.");
    expect(held.owner.loopStopped?.line).toBe(3);
    yield* when(
      // deno-lint-ignore require-yield
      function* () {
        expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["one"]);
      },
    );
    held.fake.script({ reply: DONE });
    yield* loop.replace(packaged);
    valueOf(yield* one.completion);
    expect(held.fake.prompts.map(said)).toEqual(["one"]);
  });

  it("says so for one that finishes without asking for a message", function* () {
    const held = yield* useHarness(undefined, { loop: "Nothing to do.\n" });
    const answered = yield* held.owner.message("one");
    expect(answered).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("finished without asking for a message") },
    });
  });

  it("stays stopped after reopening the same source, and starts another", function* () {
    const dataRoot = yield* useTemporary("xmd-loop-stopped-");
    const fake = createFakeAcp();
    const acp = { createRuntime: fake.create, sessionStore: makeStore() };
    const loop = yield* useLoop();
    const ready = join(dirname(loop.path), "ready");
    yield* loop.write(loop.failing(ready));
    const reopen = yield* scoped(function* () {
      const held = yield* useHarness(undefined, { dataRoot, acp, loopPath: loop.path });
      expect((yield* held.owner.message("one")).ok).toBe(false);
      return held.execution.id;
    });
    yield* scoped(function* () {
      const held = yield* useHarness(undefined, { dataRoot, acp, loopPath: loop.path, reopen });
      yield* stopped(held, "3");
      expect((yield* held.owner.message("one")).ok).toBe(false);
      expect(yield* loop.logged()).toEqual(["tried"]);
    });
    yield* loop.write(loop.source("B"));
    const held = yield* useHarness(undefined, { dataRoot, acp, loopPath: loop.path, reopen });
    expect(held.owner.loopStopped).toBeUndefined();
    fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("one"));
    expect(fake.prompts.map(said)).toEqual(["one"]);
  });
});

describe("what a loop's commands print", () => {
  it("never reaches the terminal the REPL draws on, and a failure keeps its reason", function* () {
    const written: string[] = [];
    const decoder = new TextDecoder();
    yield* Stdio.around(
      {
        // deno-lint-ignore require-yield
        *stdout([bytes]) {
          written.push(decoder.decode(bytes));
        },
        // deno-lint-ignore require-yield
        *stderr([bytes]) {
          written.push(decoder.decode(bytes));
        },
      },
      { at: "min" },
    );
    const loop = yield* useLoop();
    const noisy = "```bash exec\necho out\necho err >&2\n```\n\n";
    const daemon =
      "```bash daemon exec\ntrap 'echo ending; exit 0' TERM\necho starting\nwhile :; do sleep 0.02; done\n```\n\n";
    yield* loop.write(`${noisy}${daemon}${loop.source("A")}`);
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("one"));
    yield* loop.replace(`${noisy}${loop.failing(join(dirname(loop.path), "ready"))}`);
    yield* stopped(held, "no database");
    expect(written).toEqual([]);
  });
});

describe("a loop that stops after its message was sent", () => {
  it("continues with the next message, without repeating its setup", function* () {
    const loop = yield* useLoop();
    yield* loop.write(`\`\`\`bash exec
printf "setup\\n" >> ${join(dirname(loop.path), "log")}
\`\`\`

<Loop>
<Sidekick.NextMessage as="input" />
<Prompt as="code">{input}</Prompt>
<If condition={input === "one"}><Fail message="Broken step." /></If>
<Sidekick.Evaluate code={code} as="result" />
</Loop>
`);
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    held.fake.script({ reply: DONE });
    expect(yield* held.owner.message("one")).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("Broken step.") },
    });
    expect(held.owner.loopStopped).toBeUndefined();
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("two"));
    expect(yield* loop.logged()).toEqual(["setup"]);
    expect(held.fake.prompts.map(said)).toEqual(["one", "two"]);
  });
});

describe("selecting a loop file", () => {
  const environment = { installations: [], includes: [] };

  it("refuses one that is missing or cannot run, and says where", function* () {
    const directory = yield* useTemporary("xmd-loop-select-");
    const missing = yield* useSidekickLoopFile({ environment, directory, path: "none.md" });
    expect(missing).toMatchObject({
      ok: false,
      error: { message: "The loop file does not exist." },
    });
    yield* until(writeFile(join(directory, "bad.md"), `One.\n\n${BROKEN}`));
    const bad = yield* useSidekickLoopFile({ environment, directory, path: "bad.md" });
    expect(bad).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("The loop cannot run on line 3:") },
    });
  });

  it("selects the file a first save names, and asks before replacing one", function* () {
    const directory = yield* useTemporary("xmd-loop-save-as-");
    const loop = valueOf(yield* useSidekickLoopFile({ environment, directory }));
    expect(loop.path).toBeUndefined();
    yield* until(writeFile(join(directory, "taken.md"), "Theirs.\n"));
    const mine = "Mine.\n";
    expect(valueOf(yield* loop.saveAs("taken.md", mine, false))).toBe("exists");
    expect(yield* readTextFile(join(directory, "taken.md"))).toBe("Theirs.\n");
    expect(loop.path).toBeUndefined();
    expect(yield* loop.saveAs(".", mine, false)).toMatchObject({
      ok: false,
      error: { message: "this path is a directory" },
    });
    expect(valueOf(yield* loop.saveAs("loops/mine.md", mine, false))).toBe("saved");
    expect(loop.path).toBe(join("loops", "mine.md"));
    expect(loop.latest).toBe(mine);

    const yours = "Yours.\n";
    yield* until(writeFile(join(directory, "loops/mine.md"), yours));
    yield* when(
      // deno-lint-ignore require-yield
      function* () {
        expect(loop.latest).toBe(yours);
      },
      { timeout: 5000 },
    );
    expect((yield* loop.save(mine, mine)).ok).toBe(false);
    expect(yield* readTextFile(join(directory, "loops/mine.md"))).toBe(yours);
  });
});
