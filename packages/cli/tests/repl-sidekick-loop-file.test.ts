/**
 * Sidekick's loop as a file: when a changed one replaces the running document,
 * what an unusable one leaves alone, and how a loop that stopped goes on.
 */

import {
  appendFile,
  mkdir,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { when } from "@effectionx/converge";
import { timebox } from "@effectionx/timebox";
import { Stdio } from "@effectionx/process";
import { exists, readTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { ensure, run, scoped, sleep, spawn, suspend, until, withResolvers } from "effection";
import type { Operation, Result } from "effection";

import { API } from "@executablemd/runtime";
import { useTodoDirectory } from "../src/node-todo-watch.ts";
import { readPackagedDocument, SIDEKICK_LOOP_DOCUMENT } from "../src/packaged-document.ts";
import { RecordWrite, ReplHost } from "../src/repl/host.ts";
import {
  createSidekickAdmission,
  SidekickOrigin,
  useSidekickDispatch,
} from "../src/repl/sidekick/dispatch.ts";
import { readSidekickRecords } from "../src/repl/sidekick/history.ts";
import type { SidekickRecord } from "../src/repl/sidekick/history.ts";
import { isLoopRecord } from "../src/repl/sidekick/loop-record.ts";
import { useSidekickLoopFile } from "../src/repl/sidekick/loop-file.ts";
import { TodoDirectoryWatch } from "../src/repl/todo/watch.ts";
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

/** A host whose first write of a record holding `text` waits for `release`. */
function slowWrites(text: string, failure?: Error) {
  const reached = withResolvers<void>();
  const release = withResolvers<void>();
  let waited = false;
  return {
    reached,
    release,
    append(path: string, record: string): Promise<void> {
      if (waited || !record.includes(text)) {
        return appendFile(path, record);
      }
      waited = true;
      reached.resolve();
      return run(() => release.operation).then(() => {
        if (failure !== undefined) {
          throw failure;
        }
        return appendFile(path, record);
      });
    },
  };
}

/**
 * Suspend the next append of a record holding `text`, on one side of the host's own write.
 *
 * Nothing resumes it, so whoever waits for the append rather than for its bytes waits for ever.
 */
function* useSuspendedAppend(text: string, side: "before" | "after") {
  const reached = withResolvers<void>();
  let waited = false;
  yield* ReplHost.around({
    *appendRecord([path, record], next) {
      const mine = !waited && record.includes(text);
      waited ||= mine;
      if (side === "after" || !mine) {
        yield* next(path, record);
      }
      if (mine) {
        reached.resolve();
        yield* suspend();
      }
    },
  });
  return reached.operation;
}

/** Whether it ends, for work that would otherwise hang the whole file. */
function* ends(work: () => Operation<void>): Operation<void> {
  const ended = yield* timebox(5000, work);
  expect(ended.timeout).toBe(false);
}

/** What the writer remembers is what its file holds. */
function* inStep(held: Harness): Operation<void> {
  const { chat } = held.execution;
  if (chat.form !== "paired") {
    throw new Error("Expected a paired history.");
  }
  expect(yield* readSidekickRecords(chat.location.sidekick)).toEqual(yield* chat.writer.readAll());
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
    /** A loop whose one setup step says it ran, and lasts until `ready` is there. */
    waiting: (ready: string) => `\`\`\`bash exec
printf "setup\\n" >> ${log}
while ! test -e ${ready}; do sleep 0.02; done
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

  it("replaces an idle loop where the system reports no change to the file", function* () {
    // deno-lint-ignore require-yield
    yield* TodoDirectoryWatch.set(function* () {});
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("one"));
    // Past the reads that starting the watch and finishing the message make.
    yield* sleep(500);
    yield* loop.replace(loop.source("B"));
    yield* loop.logs(["up A", "down A", "up B"]);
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
      yield* loop.logs(["up A", "down A", "up B"]);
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

    // A daemon block does not wait for its command, so B fails only once its service is up.
    const up = `\`\`\`bash exec
until grep -qx "up B" ${join(dirname(loop.path), "log")}; do sleep 0.02; done
\`\`\``;
    yield* loop.replace(loop.source("B", `${up}\n\n<Fail message="Not today." />\n\n`));
    yield* stopped(held, "Not today.");
    yield* loop.logs(["up A", "down A", "up B", "down B"]);
    const two = valueOf(yield* dispatch.send("two"));
    expect(dispatch.queue.pending).toHaveLength(1);

    // The person can still ask Sidekick about it.
    held.fake.script({ reply: "<Output>Remove line 11.</Output>\n" });
    const asked = valueOf(
      yield* dispatch.send("why?", undefined, { display: "why?", answerOnly: true }),
    );
    expect(valueOf(yield* asked.completion).output).toBe("Remove line 11.");
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["two"]);

    held.fake.script({ reply: DONE });
    yield* loop.replace(loop.source("C"));
    valueOf(yield* two.completion);
    expect(held.owner.loopStopped).toBeUndefined();
    yield* loop.logs(["up A", "down A", "up B", "down B", "up C"]);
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

  it("repeats its setup on Retry where it had taken the message, also after reopening", function* () {
    const dataRoot = yield* useTemporary("xmd-loop-retry-");
    const fake = createFakeAcp();
    const acp = { createRuntime: fake.create, sessionStore: makeStore() };
    const loop = yield* useLoop();
    const ready = join(dirname(loop.path), "ready");
    yield* loop.write(`\`\`\`bash exec
printf "setup\\n" >> ${join(dirname(loop.path), "log")}
\`\`\`

<Loop>
  <Sidekick.NextMessage as="input" />
  \`\`\`bash exec
  test -e ${ready} || { echo "not ready" >&2; exit 3; }
  \`\`\`
  <Prompt as="code">{input}</Prompt>
  <Sidekick.Evaluate code={code} as="result" />
</Loop>
`);
    const reopen = yield* scoped(function* () {
      const held = yield* useHarness(undefined, { dataRoot, acp, loopPath: loop.path });
      const dispatch = yield* dispatchFor(held);
      valueOf(yield* dispatch.send("one"));
      yield* stopped(held, "not ready");
      expect(yield* loop.logged()).toEqual(["setup"]);
      yield* held.owner.retryLoop();
      yield* loop.logs(["setup", "setup"]);
      yield* when(function* () {
        expect(yield* kept(held, "loop-stopped")).toHaveLength(2);
      });
      return held.execution.id;
    });
    const held = yield* useHarness(undefined, { dataRoot, acp, loopPath: loop.path, reopen });
    yield* stopped(held, "not ready");
    yield* until(writeFile(ready, ""));
    yield* held.owner.retryLoop();
    yield* loop.logs(["setup", "setup", "setup"]);
    fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("one"));
    fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("two"));
    expect(yield* loop.logged()).toEqual(["setup", "setup", "setup"]);
    const runs = yield* kept(held, "loop-run");
    expect(new Set(runs.map((one) => one.run)).size).toBe(3);
    expect(fake.prompts.map(said)).toEqual(["one", "two"]);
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

describe("Stop before the loop sends a message", () => {
  const composer = { from: "composer", message: 1, draft: 0 } as const;

  it("keeps it first in the held queue, and sends it once when Start takes it", function* () {
    const loop = yield* useLoop();
    const ready = join(dirname(loop.path), "ready");
    yield* loop.write(loop.waiting(ready));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* loop.logs(["setup"]);
    const two = valueOf(yield* dispatch.send("two", composer));
    dispatch.stop();
    yield* one.cancel("human");

    expect(dispatch.current).toBeUndefined();
    expect(held.owner.busy).toBe(false);
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["one", "two"]);
    expect(dispatch.queue.held?.kind).toBe("stopped");
    expect(one.snapshot).toMatchObject({ state: "queued", message: undefined });
    yield* sleep(100);
    expect(yield* loop.logged()).toEqual(["setup"]);
    expect(yield* kept(held, "message")).toEqual([]);

    // Stopping it again keeps it again.
    valueOf(yield* dispatch.start());
    yield* loop.logs(["setup", "setup"]);
    yield* one.cancel("human");
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["one", "two"]);
    expect(dispatch.queue.held?.kind).toBe("stopped");

    yield* until(writeFile(ready, ""));
    held.fake.script({ reply: DONE });
    held.fake.script({ reply: DONE });
    valueOf(yield* dispatch.start());
    valueOf(yield* one.completion);
    valueOf(yield* two.completion);
    expect(held.fake.prompts.map(said)).toEqual(["one", "two"]);
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one", "two"]);
  });

  it("gives it to a Start chosen while Stop is still joining, once", function* () {
    const loop = yield* useLoop();
    const ready = join(dirname(loop.path), "ready");
    yield* loop.write(loop.waiting(ready));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* loop.logs(["setup"]);
    const two = valueOf(yield* dispatch.send("two", composer));
    dispatch.stop();
    const stopping = yield* spawn(() => one.cancel("human"));
    yield* ends(function* () {
      valueOf(yield* dispatch.start());
    });
    yield* stopping;
    yield* loop.logs(["setup", "setup"]);
    expect(dispatch.queue).toMatchObject({ held: undefined, working: true });
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["two"]);

    held.fake.script({ reply: DONE });
    held.fake.script({ reply: DONE });
    yield* until(writeFile(ready, ""));
    valueOf(yield* one.completion);
    valueOf(yield* two.completion);
    expect(held.fake.prompts.map(said)).toEqual(["one", "two"]);
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one", "two"]);
  });

  it("starts a changed loop with the message Start takes, and nothing before it", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.source("A"));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    held.fake.script({ deltas: ["<Output>Half", " done.</Output>"], holdAfter: 1 });
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* held.fake.streamingTurns(1);
    const two = valueOf(yield* dispatch.send("two", composer));
    dispatch.stop();
    yield* one.cancel("human");
    yield* loop.replace(loop.source("B"));
    yield* when(
      // deno-lint-ignore require-yield
      function* () {
        expect(held.loop.inUse.source).toBe(loop.source("B"));
      },
      { timeout: 5000 },
    );
    expect(yield* loop.logged()).toEqual(["up A", "down A"]);
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["two"]);

    held.fake.script({ reply: DONE });
    valueOf(yield* dispatch.start());
    valueOf(yield* two.completion);
    yield* loop.logs(["up A", "down A", "up B"]);
    expect(held.fake.prompts.map(said)).toEqual(["one", "two"]);
  });

  it("is released by Start without starting a stopped loop, and goes on with Retry", function* () {
    const loop = yield* useLoop();
    const ready = join(dirname(loop.path), "ready");
    yield* loop.write(loop.failing(ready));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* stopped(held, "no database");
    yield* when(
      // deno-lint-ignore require-yield
      function* () {
        expect(dispatch.queue.working).toBe(false);
      },
      { timeout: 5000 },
    );
    dispatch.stop();
    valueOf(yield* dispatch.start());
    yield* sleep(100);
    expect(yield* loop.logged()).toEqual(["tried"]);
    expect(dispatch.queue.held).toBeUndefined();
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["one"]);

    yield* until(writeFile(ready, ""));
    held.fake.script({ reply: DONE });
    yield* held.owner.retryLoop();
    valueOf(yield* one.completion);
    expect(held.fake.prompts.map(said)).toEqual(["one"]);
  });

  it("saves it with the queue when the session closes, for the conversation it opened", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.waiting(join(dirname(loop.path), "ready")));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* loop.logs(["setup"]);
    for (let index = 0; index < 16; index += 1) {
      valueOf(yield* dispatch.send(`waiting ${index}`, composer));
    }
    yield* one.cancel("human");
    const active = valueOf(held.owner.reading).active;
    expect(active).toBeDefined();
    const saved = dispatch.closeQueue();
    expect(saved?.conversation).toBe(active);
    expect(saved?.messages).toHaveLength(17);
    expect(saved?.messages[0]).toBe("one");

    const again = yield* dispatchFor(held);
    if (saved !== undefined) {
      yield* again.restoreQueue(saved);
    }
    expect(again.queue.pending).toHaveLength(17);
    expect(again.queue.pending[0]?.text).toBe("one");
  });

  it("takes it back between the document and its Prompt, with the Round's result it carries", function* () {
    const loop = yield* useLoop();
    const hold = join(dirname(loop.path), "hold");
    yield* loop.write(`\`\`\`bash exec
printf "setup\\n" >> ${join(dirname(loop.path), "log")}
\`\`\`

<Loop>
  <Sidekick.NextMessage as="input" />
  \`\`\`bash exec
  test -e ${hold} && touch ${hold}.reached
  while test -e ${hold}; do sleep 0.02; done
  \`\`\`
  <Prompt as="code">{input}</Prompt>
  <Sidekick.Evaluate code={code} as="result" />
</Loop>
`);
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
    yield* until(writeFile(hold, ""));
    held.fake.releaseTurn();
    valueOf(yield* first.completion);
    yield* when(function* () {
      expect(yield* exists(`${hold}.reached`)).toBe(true);
    });
    yield* second.cancel("human");
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["next"]);
    expect(held.fake.prompts).toHaveLength(1);

    yield* until(rm(hold));
    held.fake.script({ reply: DONE });
    valueOf(yield* dispatch.start());
    valueOf(yield* second.completion);
    expect(held.fake.prompts).toHaveLength(2);
    expect(said(held.fake.prompts[1])).toBe("next");
    expect(held.fake.prompts[1]?.split("Entry entry-1")).toHaveLength(2);
    // Stop still leaves a run that can be continued, so its setup is not repeated.
    expect(yield* loop.logged()).toEqual(["setup"]);

    held.fake.script({ reply: DONE });
    valueOf(yield* valueOf(yield* dispatch.send("last")).completion);
    expect(held.fake.prompts[2]).not.toContain("Entry entry-1");
  });

  it("waits for a message's record that is being written, however long, and keeps it once", function* () {
    const slow = slowWrites('"kind":"message"');
    const held = yield* useHarness(undefined, { appendRecord: slow.append });
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* slow.reached.operation;
    let stopped = false;
    const stopping = yield* spawn(function* () {
      yield* one.cancel("human");
      stopped = true;
    });
    yield* sleep(1500);
    expect(stopped).toBe(false);
    slow.release.resolve();
    yield* stopping;
    expect((yield* one.completion).ok).toBe(false);
    expect(dispatch.queue.pending).toEqual([]);
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one"]);
    yield* inStep(held);
    expect(held.fake.prompts).toEqual([]);

    held.fake.script({ reply: DONE });
    valueOf(yield* valueOf(yield* dispatch.send("two", composer)).completion);
    yield* inStep(held);
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one", "two"]);
  });

  it("does not wait for a message's record the host has not begun to write", function* () {
    const reached = yield* useSuspendedAppend('"kind":"message"', "before");
    const held = yield* useHarness();
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* reached;
    yield* ends(() => one.cancel("human"));
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["one"]);
    expect(dispatch.queue.held?.kind).toBe("stopped");
    expect(yield* kept(held, "message")).toEqual([]);
    yield* inStep(held);

    held.fake.script({ reply: DONE });
    valueOf(yield* dispatch.start());
    valueOf(yield* one.completion);
    expect(held.fake.prompts.map(said)).toEqual(["one"]);
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one"]);
    yield* inStep(held);
  });

  it("waits for a message's record that middleware writes in the host's place", function* () {
    const slow = slowWrites('"kind":"message"');
    yield* ReplHost.around({
      *appendRecord([path, record]) {
        const started = yield* RecordWrite.get();
        const write = slow.append(path, record);
        started?.(write);
        yield* until(write);
      },
    });
    const held = yield* useHarness();
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* slow.reached.operation;
    const stopping = yield* spawn(() => one.cancel("human"));
    yield* sleep(50);
    slow.release.resolve();
    yield* stopping;
    expect(dispatch.queue.pending).toEqual([]);
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one"]);
    yield* inStep(held);
  });

  it("does not wait for what follows a message's write, and keeps the record", function* () {
    const reached = yield* useSuspendedAppend('"kind":"message"', "after");
    const held = yield* useHarness();
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* reached;
    yield* ends(() => one.cancel("human"));
    expect((yield* one.completion).ok).toBe(false);
    expect(dispatch.queue.pending).toEqual([]);
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one"]);
    yield* inStep(held);
  });

  it("saves a message for a clean Exit where the host has not begun to write it", function* () {
    const reached = yield* useSuspendedAppend('"kind":"message"', "before");
    const held = yield* useHarness();
    const dispatch = yield* dispatchFor(held);
    valueOf(yield* dispatch.send("one", composer));
    yield* reached;
    valueOf(yield* dispatch.send("two", composer));
    yield* ends(() => dispatch.keepUnsent());
    expect(dispatch.closeQueue()?.messages).toEqual(["one", "two"]);
    expect(yield* kept(held, "message")).toEqual([]);
    yield* inStep(held);
  });

  it("does not queue a message for a clean Exit where the host is writing it", function* () {
    const slow = slowWrites('"kind":"message"');
    const held = yield* useHarness(undefined, { appendRecord: slow.append });
    const dispatch = yield* dispatchFor(held);
    valueOf(yield* dispatch.send("one", composer));
    yield* slow.reached.operation;
    const leaving = yield* spawn(() => dispatch.keepUnsent());
    yield* sleep(50);
    slow.release.resolve();
    yield* leaving;
    expect(dispatch.closeQueue()).toBeUndefined();
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one"]);
    yield* inStep(held);
  });

  it("remembers any record it was writing, and returns the message that record was not", function* () {
    const slow = slowWrites('"kind":"loop-event"');
    const held = yield* useHarness(undefined, { appendRecord: slow.append });
    const dispatch = yield* dispatchFor(held);
    const one = valueOf(yield* dispatch.send("one", composer));
    yield* slow.reached.operation;
    const stopping = yield* spawn(() => one.cancel("human"));
    yield* sleep(50);
    slow.release.resolve();
    yield* stopping;
    yield* inStep(held);
    expect(dispatch.queue.pending.map((each) => each.text)).toEqual(["one"]);

    held.fake.script({ reply: DONE });
    valueOf(yield* dispatch.start());
    valueOf(yield* one.completion);
    yield* inStep(held);
    expect(held.fake.prompts.map(said)).toEqual(["one"]);
  });

  it("cancels a record that waits for the file, and lets the one before it finish", function* () {
    const slow = slowWrites("first in line");
    const held = yield* useHarness(undefined, { appendRecord: slow.append });
    const { chat } = held.execution;
    if (chat.form !== "paired") {
      throw new Error("Expected a paired history.");
    }
    const { writer } = chat;
    const record = (text: string): SidekickRecord => ({
      id: text,
      origin: { kind: "ui" },
      kind: "message",
      conversation: "one",
      turn: 1,
      revision: 0,
      text,
    });
    const first = yield* spawn(() => writer.append(record("first in line")));
    yield* slow.reached.operation;
    const remembered: string[] = [];
    const second = yield* spawn(() =>
      writer.append(record("second"), () => remembered.push("second")),
    );
    yield* sleep(20);
    yield* second.halt();
    slow.release.resolve();
    yield* first;
    yield* writer.append(record("third"), () => remembered.push("third"));
    expect(remembered).toEqual(["third"]);
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual([
      "first in line",
      "third",
    ]);
    yield* inStep(held);
  });

  it("remembers nothing of a write that failed after its caller was halted", function* () {
    const slow = slowWrites("doomed", new Error("The disk is gone."));
    const held = yield* useHarness(undefined, { appendRecord: slow.append });
    const { chat } = held.execution;
    if (chat.form !== "paired") {
      throw new Error("Expected a paired history.");
    }
    const { writer } = chat;
    const doomed = yield* spawn(() =>
      writer.append({
        kind: "loop-stopped",
        run: "doomed",
        reason: "never saved",
      }),
    );
    yield* slow.reached.operation;
    const halting = yield* spawn(() => doomed.halt());
    yield* sleep(20);
    slow.release.resolve();
    yield* halting;
    expect(yield* kept(held, "loop-stopped")).toEqual([]);
    yield* writer.append({ kind: "loop-stopped", run: "next", reason: "saved" });
    expect((yield* kept(held, "loop-stopped")).map((each) => each.run)).toEqual(["next"]);
    yield* inStep(held);
  });

  it("returns a message that a clean Exit finds unsent to the saved queue", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.waiting(join(dirname(loop.path), "ready")));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    valueOf(yield* dispatch.send("one", composer));
    yield* loop.logs(["setup"]);
    valueOf(yield* dispatch.send("two", composer));
    // An attachment's waiting prompts are ended first, and that must not lose it.
    dispatch.cancelWaitingAttachmentsOnExit();
    yield* dispatch.keepUnsent();
    expect(dispatch.closeQueue()).toEqual({
      conversation: valueOf(held.owner.reading).active,
      messages: ["one", "two"],
    });
    expect(held.fake.prompts).toEqual([]);
  });

  it("returns an Ask that a clean Exit finds unsent to the saved queue", function* () {
    const reached = withResolvers<void>();
    yield* ReplHost.around({
      *appendRecord([path, record], next) {
        if (record.includes('"kind":"reference"')) {
          reached.resolve();
          yield* suspend();
        }
        yield* next(path, record);
      },
    });
    const asking = yield* useHarness();
    const questions = yield* dispatchFor(asking);
    const shown = { display: "why? shown", answerOnly: true } as const;
    valueOf(yield* questions.send("why?", undefined, shown));
    yield* reached.operation;
    yield* questions.keepUnsent();
    expect(questions.closeQueue()?.messages).toEqual([{ text: "why?", display: "why? shown" }]);
  });

  it("leaves a message that was sent to the conversation's recovery at a clean Exit", function* () {
    const held = yield* useHarness();
    const dispatch = yield* dispatchFor(held);
    held.fake.script({ reply: "", manual: true });
    valueOf(yield* dispatch.send("one", composer));
    yield* held.fake.startedTurns(1);
    yield* dispatch.keepUnsent();
    expect(dispatch.current).toBeDefined();
    expect(dispatch.closeQueue()).toBeUndefined();
  });

  it("does not queue again a message another session was given, and saves it", function* () {
    const loop = yield* useLoop();
    yield* loop.write(`<Loop>
  <Sidekick.NextMessage as="input" />
  <Session><Prompt as="code">{input}</Prompt></Session>
  <Sidekick.Evaluate code={code} as="result" />
</Loop>
`);
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    held.fake.script({ reply: "", manual: true });
    const one = valueOf(yield* dispatch.send("one"));
    yield* held.fake.startedTurns(1);
    yield* one.cancel("human");
    expect((yield* one.completion).ok).toBe(false);
    expect(dispatch.queue.pending).toEqual([]);
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one"]);
  });

  for (const side of ["before", "after"] as const) {
    it(`saves once a message another session was given, stopped ${side} its write`, function* () {
      const loop = yield* useLoop();
      yield* loop.write(`<Loop>
  <Sidekick.NextMessage as="input" />
  <Session><Prompt as="code">{input}</Prompt></Session>
  <Sidekick.Evaluate code={code} as="result" />
</Loop>
`);
      const reached = yield* useSuspendedAppend('"kind":"message"', side);
      const held = yield* useHarness(undefined, { loopPath: loop.path });
      const dispatch = yield* dispatchFor(held);
      held.fake.script({ reply: DONE });
      const one = valueOf(yield* dispatch.send("one"));
      yield* reached;
      yield* ends(() => one.cancel("human"));
      expect(dispatch.queue.pending).toEqual([]);
      expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one"]);
      yield* inStep(held);
    });
  }

  it("does not save a message again that both sessions were given", function* () {
    const loop = yield* useLoop();
    yield* loop.write(`<Loop>
  <Sidekick.NextMessage as="input" />
  <Session><Prompt as="other">{input}</Prompt></Session>
  <Prompt as="code">{input}</Prompt>
  <Sidekick.Evaluate code={code} as="result" />
</Loop>
`);
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    held.fake.script({ reply: DONE });
    held.fake.script({ reply: "", manual: true });
    const one = valueOf(yield* dispatch.send("one"));
    yield* held.fake.startedTurns(2);
    yield* one.cancel("human");
    expect((yield* kept(held, "message")).map((each) => each.text)).toEqual(["one"]);
  });

  it("ends an attachment's message, and one the REPL itself cancels", function* () {
    const loop = yield* useLoop();
    yield* loop.write(loop.waiting(join(dirname(loop.path), "ready")));
    const held = yield* useHarness(undefined, { loopPath: loop.path });
    const dispatch = yield* dispatchFor(held);
    const attached = valueOf(
      yield* SidekickOrigin.with({ kind: "acp", attachment: "editor" }, () =>
        dispatch.send("theirs"),
      ),
    );
    yield* loop.logs(["setup"]);
    yield* attached.cancel("human");
    expect((yield* attached.completion).ok).toBe(false);
    expect(dispatch.queue.pending).toEqual([]);

    const mine = valueOf(yield* dispatch.send("mine"));
    yield* loop.logs(["setup", "setup"]);
    yield* mine.cancel();
    expect((yield* mine.completion).ok).toBe(false);
    expect(dispatch.queue.pending).toEqual([]);
    expect(held.fake.prompts).toEqual([]);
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
    expect(held.owner.loopFailed).toMatchObject({ line: 8, reason: "Broken step." });
    held.fake.script({ reply: DONE });
    valueOf(yield* held.owner.message("two"));
    expect(held.owner.loopFailed).toBeUndefined();
    expect(yield* loop.logged()).toEqual(["setup"]);
    expect(held.fake.prompts.map(said)).toEqual(["one", "two"]);
  });

  const steps = {
    "a command": ["```bash exec", "exit 3", "```"],
    "a command in a component's content": [
      "<TempDir>",
      "",
      "```bash exec",
      "exit 3",
      "```",
      "",
      "</TempDir>",
    ],
    "an element in a component's content": [
      "<TempDir>",
      "",
      '<Fail message="Broken step." />',
      "",
      "</TempDir>",
    ],
    "an evaluation": ["```js eval", 'throw new Error("Broken step.");', "```"],
    "an element after a command that failed and was handled": [
      "<PrintErrors>",
      "",
      "```bash exec",
      "exit 3",
      "```",
      "",
      "</PrintErrors>",
      "",
      '<Fail message="Broken step." />',
    ],
  };
  for (const [what, step] of Object.entries(steps)) {
    it(`names the line of ${what} inside its loops`, function* () {
      const loop = yield* useLoop();
      const lines = [
        "<Loop>",
        '<Sidekick.NextMessage as="input" />',
        "<Loop>",
        '<Prompt as="code">{input}</Prompt>',
        "",
        ...step,
        "</Loop>",
        "</Loop>",
        "",
      ];
      yield* loop.write(lines.join("\n"));
      const held = yield* useHarness(undefined, { loopPath: loop.path });
      held.fake.script({ reply: DONE });
      const line = what.includes("content") ? 8 : what.startsWith("an element") ? 14 : 6;
      expect(yield* held.owner.message("one")).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining(`Sidekick's loop stopped: Line ${line}: `) },
      });
    });
  }

  const concurrent = {
    "while another finishes": ["true"],
    "after another failed and was handled": ["<PrintErrors>", "exit 4", "</PrintErrors>"],
  };
  for (const [what, sibling] of Object.entries(concurrent)) {
    it(`names the line of a command that fails ${what} beside it`, function* () {
      const loop = yield* useLoop();
      const finished = join(dirname(loop.path), "finished");
      const command = (text: string) => ["", "```bash exec", text, "```", ""];
      const [open, run, close] = sibling.length === 1 ? ["", sibling[0], ""] : sibling;
      const lines = [
        "<Loop>",
        '<Sidekick.NextMessage as="input" />',
        '<Prompt as="code">{input}</Prompt>',
        "<All>",
        "<Spawn>",
        ...command(`while ! test -e ${finished}; do sleep 0.02; done; sleep 0.2; exit 3`),
        "</Spawn>",
        "<Spawn>",
        open,
        ...command(run),
        close,
        "<TempDir>",
        ...command(`touch ${finished}`),
        "</TempDir>",
        "</Spawn>",
        "</All>",
        "</Loop>",
        "",
      ];
      yield* loop.write(lines.join("\n"));
      const held = yield* useHarness(undefined, { loopPath: loop.path });
      held.fake.script({ reply: DONE });
      expect(yield* held.owner.message("one")).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining("Line 7: Command failed (exit 3)") },
      });
    });
  }

  const wrapped = {
    "a command whose failure an element around it reports": [
      8,
      ['<File path="out.txt">', "", "```bash exec", "exit 3", "```", "", "</File>"],
    ],
    "a command that binds its result and is stopped by its timeout": [
      6,
      ['```bash timeout=50ms exec as="slow"', "sleep 5", "```"],
    ],
    "an element after a command that bound its failure": [
      10,
      ['```bash exec as="probe"', "exit 3", "```", "", '<Fail message="Broken step." />'],
    ],
  } as const;
  for (const [what, [line, step]] of Object.entries(wrapped)) {
    it(`names the line of ${what}`, function* () {
      const loop = yield* useLoop();
      yield* loop.write(
        [
          "<Loop>",
          '<Sidekick.NextMessage as="input" />',
          "<Loop>",
          '<Prompt as="code">{input}</Prompt>',
          "",
          ...step,
          "</Loop>",
          "</Loop>",
          "",
        ].join("\n"),
      );
      const held = yield* useHarness(undefined, { loopPath: loop.path });
      held.fake.script({ reply: DONE });
      expect(yield* held.owner.message("one")).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining(`Line ${line}: `) },
      });
    });
  }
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

  it("asks about a file another program creates during the first save", function* () {
    const directory = yield* until(realpath(yield* useTemporary("xmd-loop-save-race-")));
    const loop = valueOf(yield* useSidekickLoopFile({ environment, directory }));
    const path = join(directory, "loop.md");
    let arrived = false;
    yield* API.Fs.around({
      *rename([from, to], next) {
        yield* next(from, to);
        // The whole text is ready beside the file, and only the name is left to take.
        if (to.startsWith(`${path}.`) && !arrived) {
          arrived = true;
          yield* until(writeFile(path, "Theirs.\n"));
        }
      },
    });
    expect(valueOf(yield* loop.saveAs("loop.md", "Mine.\n", false))).toBe("exists");
    expect(arrived).toBe(true);
    expect(yield* readTextFile(path)).toBe("Theirs.\n");
    expect(loop.path).toBeUndefined();
    expect(yield* until(readdir(directory))).toEqual(["loop.md"]);

    expect(valueOf(yield* loop.saveAs("loop.md", "Mine.\n", true))).toBe("saved");
    expect(yield* readTextFile(path)).toBe("Mine.\n");
    expect(loop.path).toBe("loop.md");
  });

  it("follows a link to the file it is pointed at, and lets go of the one before", function* () {
    const directory = yield* until(realpath(yield* useTemporary("xmd-loop-link-")));
    const at = (name: string) => join(directory, name, "loop.md");
    for (const name of ["a", "b", "c"]) {
      yield* until(mkdir(join(directory, name)));
      yield* until(writeFile(at(name), `${name}.\n`));
    }
    const watched: string[] = [];
    yield* TodoDirectoryWatch.set(function* (events) {
      const key = join(events.base, events.name);
      watched.push(key);
      yield* ensure(() => {
        watched.splice(watched.indexOf(key), 1);
      });
      yield* useTodoDirectory(events);
    });
    const path = join(directory, "loop.md");
    const middle = join(directory, "middle.md");
    function* point(from: string, to: string): Operation<void> {
      yield* until(symlink(to, `${from}.new`));
      yield* until(rename(`${from}.new`, from));
    }
    const files = () => [...new Set(watched.filter((one) => one.endsWith(".md")))].sort();
    yield* scoped(function* () {
      yield* point(path, at("a"));
      const loop = valueOf(yield* useSidekickLoopFile({ environment, directory, path: "loop.md" }));
      function* holds(text: string, names: string[]): Operation<void> {
        yield* when(
          // deno-lint-ignore require-yield
          function* () {
            expect(loop.latest).toBe(text);
            expect(files()).toEqual(names.toSorted());
          },
          { timeout: 5000 },
        );
      }
      yield* holds("a.\n", [path, at("a")]);
      yield* point(path, at("b"));
      yield* holds("b.\n", [path, at("b")]);
      yield* until(writeFile(at("b"), "b again.\n"));
      yield* holds("b again.\n", [path, at("b")]);
      yield* until(writeFile(at("a"), "a again.\n"));
      yield* sleep(300);
      expect(loop.latest).toBe("b again.\n");

      yield* point(middle, at("b"));
      yield* point(path, middle);
      yield* holds("b again.\n", [path, middle, at("b")]);
      yield* point(middle, at("c"));
      yield* holds("c.\n", [path, middle, at("c")]);
      yield* until(writeFile(at("c"), "c again.\n"));
      yield* holds("c again.\n", [path, middle, at("c")]);
    });
    expect(watched).toEqual([]);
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
