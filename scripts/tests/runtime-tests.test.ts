/**
 * What a shard runs, in what order, and what it does when one file fails.
 *
 * These drive the shard through an injected runner rather than a real one, so
 * they can assert command routing and exact ordering without launching the
 * corpus. Independent literal vectors and signal handling live in the
 * "the one-file runner commands" and "launcher exit status" groups in
 * `runtime-exclusions.test.ts`. That a real child's output survives, and
 * that halting a shard halts its child, are behaviors an injected runner cannot
 * establish — `shard-execution.test.ts` verifies those against real Deno
 * processes, and "a shard running real Bun children" below against Bun's.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { ensure, sleep, spawn, suspend, until } from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, rm, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { cliBase, cliRuntime, launchEnvironment } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { readlink, symlink } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  describeShard,
  localDenoTests,
  namedTestFiles,
  oneFileCommand,
  parseShardSelection,
  PREPARED_LINK,
  RUNNERS,
  runNamedFiles,
  runOneFile,
  runShardFiles,
  runSuite,
  spawnLaunch,
  TestRuns,
  withDeadline,
} from "../lib/runtime-tests.ts";
import type { RunLaunch } from "../lib/runtime-tests.ts";
import { applicableTestFiles, listTestFiles } from "../lib/test-files.ts";
import { partitionTests } from "../lib/test-shards.ts";
import { exclusions, RUNTIMES } from "../runtime-test-exclusions.ts";

const ROOT = new URL("../../", import.meta.url);

const ONE = "packages/alpha/tests/one.test.ts";
const TWO = "packages/alpha/tests/two.test.ts";
const THREE = "packages/beta/tests/three.test.ts";
const SUITE = "packages/cli/tests/document-suites/targets/Targets.test.md";

function line(launch: { command: string; arguments: string[] }): string {
  return `${launch.command} ${launch.arguments.join(" ")}`;
}

interface Recorder {
  launches: string[];
  files: string[];
  /** The most children that were ever inside the runner at the same time. */
  peak: number;
  run: RunLaunch;
}

/** Records every launch and how many overlapped; fails the file named by `failing`. */
function recorder(failing?: string): Recorder {
  let active = 0;
  const state: Recorder = {
    launches: [],
    files: [],
    peak: 0,
    *run(launch) {
      const file =
        launch.arguments.find(
          (arg) =>
            (arg.endsWith(".test.ts") || arg.endsWith(".test.md")) && !arg.startsWith("--ignore="),
        ) ?? "";
      state.launches.push(line(launch));
      state.files.push(file);
      active += 1;
      state.peak = Math.max(state.peak, active);
      // Suspends, so an implementation that started the next file without
      // waiting for this one would be caught by `peak` rather than hidden by a
      // runner that never yields.
      yield* sleep(1);
      active -= 1;
      return file === failing ? 7 : 0;
    },
  };
  return state;
}

function* shard(files: string[], failing?: string): Operation<Recorder> {
  const runs = recorder(failing);
  yield* TestRuns.with(runs.run, () => runShardFiles("deno", files, ROOT));
  return runs;
}

describe("a shard selection", () => {
  it("reads an index out of a count", function* () {
    expect(parseShardSelection("1/6")).toEqual({ index: 1, count: 6 });
    expect(parseShardSelection("3/6")).toEqual({ index: 3, count: 6 });
    expect(parseShardSelection("10/10")).toEqual({ index: 10, count: 10 });
  });

  it("refuses anything that is not exactly that shape", function* () {
    for (const value of [
      "",
      "3",
      "3/",
      "/6",
      "0/6",
      "3/0",
      "03/6",
      "3/06",
      "3/6/9",
      "a/b",
      "-1/6",
      "1.5/6",
      " 1/6",
      "1 / 6",
      "1\\6",
      "١/٦",
    ]) {
      expect({ value, parsed: parseShardSelection(value) }).toEqual({ value, parsed: undefined });
    }
  });
});

describe("running a shard", () => {
  it("invokes each assigned file alone, in order, one at a time", function* () {
    const runs = yield* shard([ONE, TWO, THREE]);

    expect(runs.files).toEqual([ONE, TWO, THREE]);
    expect(runs.peak).toEqual(1);
    expect(runs.launches).toEqual(
      [ONE, TWO, THREE].map((file) => {
        const launch = oneFileCommand("deno", file, { compactReport: true });
        return `${launch.command} ${launch.arguments.join(" ")}`;
      }),
    );
  });

  it("routes each runtime through its one-file command", function* () {
    for (const runtime of RUNTIMES) {
      const runs = recorder();
      yield* TestRuns.with(runs.run, () => runShardFiles(runtime, [ONE], ROOT));

      const launch = oneFileCommand(runtime, ONE, { compactReport: true });
      expect(launch.arguments.includes("--reporter=dot")).toBe(runtime === "deno");
      expect(runs.launches).toEqual([`${launch.command} ${launch.arguments.join(" ")}`]);
    }
  });

  it("uses the failures reporter for Markdown in each runtime shard", function* () {
    for (const runtime of RUNTIMES) {
      const seen: Array<{ line: string; cwd: string; env?: Record<string, string> }> = [];
      yield* TestRuns.with(
        function* (launch) {
          seen.push({ line: line(launch), cwd: launch.cwd, env: launch.env });
          return 0;
        },
        () => runShardFiles(runtime, [ONE, SUITE], ROOT),
      );

      expect(seen.map((entry) => entry.line)).toEqual([
        line(oneFileCommand(runtime, ONE, { compactReport: true })),
        line(oneFileCommand(runtime, SUITE, { compactReport: true })),
      ]);
      expect(seen[1].line).toContain(`test ${SUITE} --reporter=failures`);
      expect(seen.map((entry) => entry.cwd)).toEqual([fileURLToPath(ROOT), fileURLToPath(ROOT)]);
      expect(seen[1].env).toEqual(oneFileCommand(runtime, SUITE).env);
    }
  });

  it("keeps running after a failed Markdown suite and keeps its status first", function* () {
    const runs = recorder(SUITE);
    const outcome = yield* TestRuns.with(runs.run, () =>
      runShardFiles("bun", [SUITE, ONE, TWO], ROOT),
    );

    expect(runs.files).toEqual([SUITE, ONE, TWO]);
    expect(outcome.failure).toEqual({ file: SUITE, status: 7 });
  });

  it("runs the files after a failure and keeps the first one", function* () {
    const runs = recorder(TWO);
    const outcome = yield* TestRuns.with(runs.run, () =>
      runShardFiles("deno", [ONE, TWO, THREE], ROOT),
    );

    expect(runs.files).toEqual([ONE, TWO, THREE]);
    expect(outcome.ran).toEqual([ONE, TWO, THREE]);
    expect(outcome.failure).toEqual({ file: TWO, status: 7 });
  });

  it("keeps the first failure when more than one file fails", function* () {
    const runs = recorder();
    const failing: RunLaunch = function* (launch) {
      yield* runs.run(launch);
      return runs.files.length + 2;
    };
    const outcome = yield* TestRuns.with(failing, () =>
      runShardFiles("deno", [ONE, TWO, THREE], ROOT),
    );

    expect(runs.files).toEqual([ONE, TWO, THREE]);
    expect(outcome.ran).toEqual([ONE, TWO, THREE]);
    expect(outcome.failure).toEqual({ file: ONE, status: 3 });
  });

  it("reports success only when every file succeeded", function* () {
    const outcome = yield* TestRuns.with(recorder().run, () =>
      runShardFiles("deno", [ONE, TWO], ROOT),
    );

    expect(outcome.failure).toBeUndefined();
    expect(outcome.ran).toEqual([ONE, TWO]);
  });

  it("runs nothing for an empty assignment", function* () {
    const runs = yield* shard([]);

    expect(runs.files).toEqual([]);
    expect(runs.peak).toEqual(0);
  });
});

if (cliRuntime() === "bun") {
  describe("a shard running real Bun children", () => {
    function* workspace(files: Record<string, string>): Operation<URL> {
      const root = pathToFileURL(`${yield* useTempDirectory("bun-shard-")}/`);
      yield* ensureDir(new URL("tests/", root));
      for (const [name, source] of Object.entries(files)) {
        yield* writeTextFile(new URL(`tests/${name}`, root), source);
      }
      return root;
    }

    function* watching(): Operation<{ text: string }> {
      const seen = { text: "" };
      const decoder = new TextDecoder();
      yield* Stdio.around(
        {
          *stdout([bytes]) {
            seen.text += decoder.decode(bytes);
          },
          *stderr([bytes]) {
            seen.text += decoder.decode(bytes);
          },
        },
        { at: "min" },
      );
      return seen;
    }

    function marks(marker: string): string {
      return `import { test } from "bun:test";
import { writeFileSync } from "node:fs";
test("marks", () => writeFileSync("${marker}", ""));
`;
    }

    it("runs later files after a failure and keeps its diagnostic", function* () {
      const root = yield* workspace({
        "a.test.ts": marks("a.marker"),
        "b.test.ts": `import { test } from "bun:test";
test("fails", () => {
  throw new Error("B_FAILED_DELIBERATELY");
});
`,
        "c.test.ts": marks("c.marker"),
      });
      const assigned = ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"];
      const seen = yield* watching();

      const outcome = yield* runShardFiles("bun", assigned, root);

      expect(outcome).toEqual({ ran: assigned, failure: { file: "tests/b.test.ts", status: 1 } });
      expect(yield* exists(new URL("a.marker", root))).toBe(true);
      expect(yield* exists(new URL("c.marker", root))).toBe(true);
      expect(seen.text).toContain("B_FAILED_DELIBERATELY");
    });

    it("halts the running child's process group and starts no later file", function* () {
      const root = yield* workspace({
        // The grandchild marks its own start, and would mark again after the halt.
        "a-slow.test.ts": `import { test } from "bun:test";
import { spawn } from "node:child_process";
test("slow", () => {
  spawn("sh", ["-c", ": > started.marker; sleep 3; : > outlived.marker"], { stdio: "ignore" });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
});
`,
        "b-later.test.ts": marks("later.marker"),
      });
      const seen = yield* watching();
      const shard = yield* spawn(() =>
        runShardFiles("bun", ["tests/a-slow.test.ts", "tests/b-later.test.ts"], root),
      );

      const started = new URL("started.marker", root);
      for (let attempt = 0; attempt < 200 && !(yield* exists(started)); attempt += 1) {
        yield* sleep(100);
      }
      if (!(yield* exists(started))) {
        throw new Error(`the slow child never started its grandchild\n${seen.text}`);
      }
      yield* shard.halt();

      // Only a signal to the group reaches the grandchild.
      yield* sleep(4_000);
      expect(yield* exists(new URL("outlived.marker", root))).toBe(false);
      expect(yield* exists(new URL("later.marker", root))).toBe(false);
    });
  });
}

describe("what a shard announces before it starts", () => {
  const CORPUS = [ONE, TWO, THREE];
  /** THREE is deliberately unrecorded, so exactly one shard carries a fallback. */
  const RECORDED: Record<string, number> = { [ONE]: 500, [TWO]: 300 };

  it("names the runtime, the selection, the prediction and every file", function* () {
    const [first] = partitionTests(CORPUS, RECORDED, 2);
    const announced = describeShard("node", first);

    expect(announced).toContain("node shard 1/2");
    expect(announced).toContain(`${first.weight}ms predicted`);
    expect(announced).toContain(`${first.files.length} files`);
    for (const file of first.files) {
      expect(announced).toContain(file);
    }
  });

  it("names every file charged the fallback weight, and only those", function* () {
    const shards = partitionTests(CORPUS, RECORDED, 2);
    const charged = "unmeasured, charged the heaviest recorded weight";

    expect(shards.flatMap((shard) => shard.unmeasured)).toEqual([THREE]);

    for (const shard of shards) {
      const announced = describeShard("bun", shard);
      for (const file of shard.files) {
        expect({ file, named: announced.includes(`${charged}: ${file}`) }).toEqual({
          file,
          named: shard.unmeasured.includes(file),
        });
      }
    }
  });
});

describe("the whole suite", () => {
  it("runs the TypeScript corpus in one native invocation, then each Markdown suite alone", function* () {
    for (const runtime of RUNTIMES) {
      const runs = recorder();
      const status = yield* TestRuns.with(runs.run, () => runSuite(runtime, ROOT));
      const applicable = yield* applicableTestFiles(runtime, ROOT);
      const runner = RUNNERS[runtime];

      expect(status).toEqual(0);
      expect(runs.launches).toEqual([
        line({
          command: runner.command,
          arguments: [...runner.prefix, ...applicable.filter((file) => file.endsWith(".ts"))],
        }),
        ...applicable
          .filter((file) => file.endsWith(".md"))
          .map((file) => line(oneFileCommand(runtime, file))),
      ]);
      expect(runs.peak).toEqual(1);
    }
  });

  it("keeps the first failure across the two portions", function* () {
    const statuses = (native: number, suite: number): RunLaunch =>
      function* (launch) {
        yield* sleep(1);
        return launch.arguments.includes(SUITE) ? suite : native;
      };

    expect(yield* TestRuns.with(statuses(5, 3), () => runSuite("node", ROOT))).toEqual(5);
    expect(yield* TestRuns.with(statuses(0, 3), () => runSuite("node", ROOT))).toEqual(3);
    expect(yield* TestRuns.with(statuses(0, 0), () => runSuite("node", ROOT))).toEqual(0);
  });
});

describe("named test files", () => {
  const TRACKED = "scripts/tests/tracked.test.ts";
  const WORKSPACE = "scripts/tests/workspace.test.ts";
  const DOCUMENT = "packages/cli/tests/document-suites/props/Props.test.md";

  function* refusal(paths: string[]): Operation<string> {
    try {
      yield* namedTestFiles("bun", paths, ROOT);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    throw new Error(`accepted ${paths.join(" ")}`);
  }

  it("resolves each name once, in order, with or without a leading ./", function* () {
    for (const runtime of RUNTIMES) {
      expect(
        yield* namedTestFiles(
          runtime,
          [WORKSPACE, `./${DOCUMENT}`, `./${TRACKED}`, `./${WORKSPACE}`],
          ROOT,
        ),
      ).toEqual([WORKSPACE, DOCUMENT, TRACKED]);
    }
  });

  it("refuses anything that does not name one discovered file", function* () {
    for (const path of [
      "",
      "scripts/tests/absent.test.ts",
      "scripts/tests/tracked",
      "scripts/tests",
      "tracked.test.ts",
      "../scripts/tests/tracked.test.ts",
      "scripts/lib/tracked.ts",
      "packages/cli/tests/document-suites/inline/invocation-notes.md",
      "--changed",
      "1/14",
    ]) {
      expect(yield* refusal([TRACKED, path])).toEqual(`not a repository test file: ${path}`);
    }
  });

  it("refuses a file the runtime excludes with the recorded reason", function* () {
    const [excluded] = exclusions.bun;
    const message = yield* refusal([TRACKED, excluded.path]);
    expect(message).toContain(`excluded from bun: ${excluded.path}`);
    expect(message).toContain(excluded.reason);
    expect(message).toContain(excluded.issue);
  });

  it("runs the TypeScript files in one native invocation, then each Markdown suite alone", function* () {
    for (const runtime of RUNTIMES) {
      const runs = recorder(DOCUMENT);
      const status = yield* TestRuns.with(runs.run, () =>
        runNamedFiles(runtime, [ONE, DOCUMENT, TWO, SUITE], ROOT),
      );
      const runner = RUNNERS[runtime];
      expect(runs.launches).toEqual([
        line({
          command: runner.command,
          arguments: [...runner.prefix, `./${ONE}`, `./${TWO}`],
        }),
        line(oneFileCommand(runtime, DOCUMENT)),
        line(oneFileCommand(runtime, SUITE)),
      ]);
      expect(status).toEqual(7);
      expect(runs.peak).toEqual(1);
    }
  });

  it("starts no native runner when only Markdown is named", function* () {
    const runs = recorder();
    yield* TestRuns.with(runs.run, () => runNamedFiles("bun", [DOCUMENT], ROOT));
    expect(runs.launches).toEqual([line(oneFileCommand("bun", DOCUMENT))]);
  });

  it("runs the named file and not a nested copy of it", function* () {
    const root = pathToFileURL(`${yield* useTempDirectory("named-tests-")}/`);
    yield* writeTextFile(new URL("tsconfig.node.json", root), "{}\n");
    for (const directory of ["tests/", "nested/tests/"]) {
      yield* ensureDir(new URL(directory, root));
      yield* writeTextFile(
        new URL(`${directory}one.test.ts`, root),
        `import { writeFileSync } from "node:fs";
import { test } from "node:test";
test("marks", () => writeFileSync(new URL("ran", import.meta.url), ""));
`,
      );
    }
    yield* Stdio.around({ *stdout() {}, *stderr() {} }, { at: "min" });

    // Node skips every test, and passes, in a runner that inherits its own test context.
    const status = yield* TestRuns.with(
      (launch) => spawnLaunch({ ...launch, env: launchEnvironment() }),
      () => runNamedFiles(cliRuntime(), ["tests/one.test.ts"], root),
    );
    expect(status).toEqual(0);
    expect(yield* exists(new URL("tests/ran", root))).toBe(true);
    expect(yield* exists(new URL("nested/tests/ran", root))).toBe(false);
  });

  it("exits 1 from the entrypoint when one of several names is missing", function* () {
    const [command, ...prefix] = cliBase(true).slice(0, -1);
    const missing = "scripts/tests/absent.test.ts";
    yield* Stdio.around({ *stdout() {}, *stderr() {} }, { at: "min" });
    const run = (paths: string[]) =>
      exec(command, {
        arguments: [...prefix, "scripts/runtime-tests.ts", cliRuntime(), ...paths],
        cwd: fileURLToPath(ROOT),
        env: launchEnvironment(),
      }).join();

    const refused = yield* run([WORKSPACE, missing]);
    expect(refused.code).toEqual(1);
    expect(refused.stderr).toContain(`not a repository test file: ${missing}\nusage:`);
    expect(refused.stderr).not.toContain("named for");

    const accepted = yield* run([`./${WORKSPACE}`]);
    expect(accepted.code).toEqual(0);
    expect(accepted.stderr).toContain(`named for ${cliRuntime()}:\n  ${WORKSPACE}\n`);
  });
});

describe("registered CLI document suites", () => {
  it("launches Syntax and Verbose with only the standard document suite environment", function* () {
    for (const file of [
      "packages/cli/tests/document-suites/syntax/Syntax.test.md",
      "packages/cli/tests/document-suites/verbose/Verbose.test.md",
    ]) {
      for (const runtime of RUNTIMES) {
        const expected = oneFileCommand(runtime, file);
        const run: RunLaunch = function* (launch) {
          expect(launch).toEqual({ ...expected, cwd: fileURLToPath(ROOT) });
          yield* sleep(0);
          return 0;
        };
        expect(yield* TestRuns.with(run, () => runOneFile(runtime, file, ROOT))).toBe(0);
      }
    }
  });
});

describe("the local Deno suite", () => {
  const NATIVE = RUNNERS.deno.prefix;

  function* local(
    args: string[],
    failing?: string,
  ): Operation<{ status: number; launches: string[] }> {
    const runs = recorder(failing);
    const status = yield* TestRuns.with(runs.run, () => localDenoTests(args, ROOT));
    return { status, launches: runs.launches };
  }

  it("runs every discovered native test by default, then each Markdown suite", function* () {
    const suites = (yield* applicableTestFiles("deno", ROOT)).filter((file) =>
      file.endsWith(".md"),
    );
    expect(suites).toContain(SUITE);
    expect((yield* local([])).launches).toEqual([
      line({ command: "deno", arguments: [...NATIVE] }),
      ...suites.map((file) => line(oneFileCommand("deno", file))),
    ]);
  });

  it("forwards Deno's own affected selectors unchanged", function* () {
    for (const selector of [
      ["--changed"],
      ["--changed=origin/main"],
      ["--related=packages/core/src/expand.ts"],
      ["--related", "packages/core/src/expand.ts"],
    ]) {
      expect((yield* local(selector)).launches).toEqual([
        line({ command: "deno", arguments: [...NATIVE, ...selector] }),
      ]);
    }
  });

  it("forwards direct native selections and other options to deno test verbatim", function* () {
    for (const args of [
      [ONE],
      ["--filter", "a name", ONE],
      ["--filter=README.md", ONE],
      ["--doc", "README.md"],
      ["--doc", "packages/cli/tests/document-suites/inline/stray-else.md"],
      ["--filter", "README.md", ONE],
      [ONE, "--filter", SUITE],
      ["--related", "README.md", ONE],
      ["--lock", "README.md", ONE],
      ["-Ac", "README.md", ONE],
      [ONE, "--", SUITE],
      ["--", "--changed"],
      ["packages/cli/tests/"],
      ["packages/cli/tests/*.test.ts"],
    ]) {
      expect((yield* local(args)).launches).toEqual([
        line({ command: "deno", arguments: [...NATIVE, ...args] }),
      ]);
    }
  });

  it("leaves an unregistered Markdown path to deno test rather than launching it", function* () {
    const helper = "packages/cli/tests/document-suites/inline/invocation-notes.md";
    expect((yield* local([helper])).launches).toEqual([
      line({ command: "deno", arguments: [...NATIVE, helper] }),
    ]);
  });

  it("runs a named Markdown suite through its one-file command beside named TypeScript paths", function* () {
    expect((yield* local([SUITE])).launches).toEqual([line(oneFileCommand("deno", SUITE))]);
    expect((yield* local([`./${SUITE}`])).launches).toEqual([line(oneFileCommand("deno", SUITE))]);
    const mixed = yield* local([ONE, SUITE, TWO], ONE);
    expect(mixed.launches).toEqual([
      line({ command: "deno", arguments: [...NATIVE, ONE, TWO] }),
      line(oneFileCommand("deno", SUITE)),
    ]);
    expect(mixed.status).toEqual(7);
    expect((yield* local([ONE, SUITE], SUITE)).status).toEqual(7);
  });

  it("refuses an admitted Markdown suite beside a flag before running anything", function* () {
    for (const args of [
      ["--doc", SUITE],
      ["--filter", "x", SUITE],
      ["--filter", "README.md", SUITE],
      ["--filter", "--", SUITE],
      [SUITE, "--", "README.md"],
      [SUITE, "--changed"],
    ]) {
      const { status, launches } = yield* local(args);
      expect({ args, status, launches }).toEqual({ args, status: 1, launches: [] });
    }
  });
});

describe("the prepared dependency link around a Markdown suite", () => {
  function* prepared(): Operation<URL> {
    const base = yield* useTempDirectory("prepared-link-");
    const root = pathToFileURL(`${base}/`);
    yield* ensureDir(new URL("node_modules/.pnpm/one/", root));
    yield* ensureDir(new URL("node_modules/.pnpm/two/", root));
    yield* until(symlink(".pnpm/one", fileURLToPath(new URL(PREPARED_LINK, root))));
    return root;
  }

  function* relink(root: URL, target: string | undefined): Operation<void> {
    const link = new URL(PREPARED_LINK, root);
    yield* rm(link, { force: true });
    if (target !== undefined) {
      yield* until(symlink(target, fileURLToPath(link)));
    }
  }

  /** A child that changes the link to `target` and then exits with `status`. */
  function changing(
    root: URL,
    target: string | undefined,
    status: number,
    launches: string[],
  ): RunLaunch {
    return function* (launch) {
      launches.push(line(launch));
      yield* relink(root, target);
      return status;
    };
  }

  it("fails a passing suite that changed or removed the link, after one launch", function* () {
    for (const target of [".pnpm/two", undefined]) {
      const root = yield* prepared();
      const launches: string[] = [];
      const status = yield* TestRuns.with(changing(root, target, 0, launches), () =>
        runOneFile("deno", SUITE, root),
      );

      expect({ target, status }).toEqual({ target, status: 1 });
      expect(launches).toEqual([line(oneFileCommand("deno", SUITE))]);
    }
  });

  it("keeps a failed suite's own status when it also changed the link", function* () {
    const root = yield* prepared();
    const status = yield* TestRuns.with(changing(root, ".pnpm/two", 6, []), () =>
      runOneFile("node", SUITE, root),
    );

    expect(status).toEqual(6);
  });

  it("passes a suite that left the link as it found it", function* () {
    const root = yield* prepared();
    const status = yield* TestRuns.with(changing(root, ".pnpm/one", 0, []), () =>
      runOneFile("bun", SUITE, root),
    );

    expect(status).toEqual(0);
    expect(yield* until(readlink(fileURLToPath(new URL(PREPARED_LINK, root))))).toEqual(
      ".pnpm/one",
    );
  });

  it("is a Markdown suite's obligation and not a TypeScript file's", function* () {
    const root = yield* prepared();
    const status = yield* TestRuns.with(changing(root, ".pnpm/two", 0, []), () =>
      runOneFile("deno", ONE, root),
    );

    expect(status).toEqual(0);
  });
});

describe("a Markdown suite's whole-launch deadline", () => {
  it("stops only that launch, joins its cleanup, and reports failure", function* () {
    let cleaned = false;
    const status = yield* withDeadline(SUITE, 20, function* () {
      yield* ensure(function* () {
        yield* sleep(5);
        cleaned = true;
      });
      yield* suspend();
      return 0;
    });

    expect({ status, cleaned }).toEqual({ status: 1, cleaned: true });
  });

  it("returns the launch's own status when it settles in time", function* () {
    const status = yield* withDeadline(SUITE, 1_000, function* () {
      yield* sleep(1);
      return 4;
    });

    expect(status).toEqual(4);
  });
});
