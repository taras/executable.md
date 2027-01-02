/**
 * What a shard does with real child processes: the behaviors an injected runner
 * cannot make.
 *
 * The corpus here is a temporary workspace of its own — three tiny test files,
 * one of them deliberately failing — so a real `deno test` or `bun test` runs,
 * exits with a real status, and writes real output. The children belong to the
 * runtime running this suite. `runtime-tests.test.ts` covers ordering and
 * argument vectors without paying for that.
 *
 * The fixture files import only what their runtime builds in: they run in a
 * directory that has no `node_modules`, so Effection is not available to them.
 * That is the same fixture boundary `scripts/tests/fixtures` sits on.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { sleep, spawn } from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { cliRuntime, runtimeModuleBase, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { chmod } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { until } from "effection";

import { oneFileCommand, runShardFiles, spawnLaunch, TestRuns } from "../lib/runtime-tests.ts";
import type { ShardOutcome } from "../lib/runtime-tests.ts";

const REPOSITORY = new URL("../../", import.meta.url);
const decoder = new TextDecoder();

/** Node is excluded from this suite, so its children are Deno's or Bun's. */
const RUNTIME = cliRuntime() === "bun" ? "bun" : "deno";

interface Seen {
  stdout: string;
  stderr: string;
}

/**
 * Everything the children write, captured at the host's own writer.
 *
 * Suppressing rather than forwarding keeps the suite's log readable; what the
 * assertions need is that the complete text reached this point, which is the
 * last place before the terminal.
 */
function* watching(): Operation<Seen> {
  const seen: Seen = { stdout: "", stderr: "" };
  yield* Stdio.around(
    {
      *stdout([bytes]) {
        seen.stdout += decoder.decode(bytes);
      },
      *stderr([bytes]) {
        seen.stderr += decoder.decode(bytes);
      },
    },
    { at: "min" },
  );
  return seen;
}

function* workspace(files: Record<string, string>): Operation<URL> {
  const base = yield* useTempDirectory("shard-execution-");
  const root = pathToFileURL(`${base}/`);

  for (const [name, source] of Object.entries(FIXTURES.configuration)) {
    yield* writeTextFile(new URL(name, root), source);
  }
  yield* ensureDir(new URL("tests/", root));
  for (const [name, source] of Object.entries(files)) {
    yield* writeTextFile(new URL(`tests/${name}`, root), source);
  }
  return root;
}

/** The workspace's test files, in the source each runtime's own test runner reads. */
interface Fixtures {
  /** What the workspace root holds beside `tests/`. */
  configuration: Record<string, string>;
  passing(marker: string): string;
  /** Multiline on both channels, so truncation or a summary would be visible. */
  failing: string;
  /**
   * Marks that it started, leaves a grandchild that would mark the filesystem in
   * three seconds, then blocks. `Atomics.wait` blocks the thread rather than
   * suspending, so the child is genuinely occupied and the grandchild is
   * genuinely detached from this test's own scope.
   */
  slow: string;
  marksLater: string;
}

const DENO_FIXTURES: Fixtures = {
  configuration: { "deno.json": "{}\n" },
  passing: (marker) =>
    `Deno.test("${marker}", () => {\n  Deno.writeTextFileSync("${marker}.marker", "");\n  console.log("${marker}_RAN");\n});\n`,
  failing: `console.log("B_STDOUT_ONE");
console.log("B_STDOUT_TWO");
console.error("B_STDERR_ONE");
console.error("B_STDERR_TWO");
Deno.test("fails", () => {
  throw new Error("B_FAILED_DELIBERATELY");
});
`,
  slow: `Deno.test({ name: "slow", sanitizeOps: false, sanitizeResources: false }, () => {
  new Deno.Command("sh", { args: ["-c", "sleep 3; : > grandchild.marker"] }).spawn();
  Deno.writeTextFileSync("slow.marker", "");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
});
`,
  marksLater: `Deno.test("later", () => {
  Deno.writeTextFileSync("later.marker", "");
});
`,
};

const BUN_FIXTURES: Fixtures = {
  configuration: {},
  passing: (marker) => `import { test } from "bun:test";
import { writeFileSync } from "node:fs";
test("${marker}", () => {
  writeFileSync("${marker}.marker", "");
  console.log("${marker}_RAN");
});
`,
  failing: `import { test } from "bun:test";
console.log("B_STDOUT_ONE");
console.log("B_STDOUT_TWO");
console.error("B_STDERR_ONE");
console.error("B_STDERR_TWO");
test("fails", () => {
  throw new Error("B_FAILED_DELIBERATELY");
});
`,
  // The grandchild writes the start marker, so it is running before the halt.
  slow: `import { test } from "bun:test";
import { spawn } from "node:child_process";
test("slow", () => {
  spawn("sh", ["-c", ": > slow.marker; sleep 3; : > grandchild.marker"], { stdio: "ignore" });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
});
`,
  marksLater: `import { test } from "bun:test";
import { writeFileSync } from "node:fs";
test("later", () => writeFileSync("later.marker", ""));
`,
};

const FIXTURES = RUNTIME === "bun" ? BUN_FIXTURES : DENO_FIXTURES;

function* waitFor(file: URL): Operation<boolean> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (yield* exists(file)) {
      return true;
    }
    yield* sleep(100);
  }
  return false;
}

describe("a shard running real children", () => {
  it("runs later files and keeps the failure diagnostic its reporter emits", function* () {
    const root = yield* workspace({
      "a.test.ts": FIXTURES.passing("A"),
      "b.test.ts": FIXTURES.failing,
      "c.test.ts": FIXTURES.passing("C"),
    });
    const assigned = ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"];
    const seen = yield* watching();

    const outcome = yield* runShardFiles(RUNTIME, assigned, root);

    expect(outcome.ran).toEqual(assigned);
    expect(outcome.failure?.file).toEqual("tests/b.test.ts");
    expect(outcome.failure?.status).toBeGreaterThan(0);

    const displayed = `${seen.stdout}\n${seen.stderr}`;
    expect(yield* exists(new URL("A.marker", root))).toBe(true);
    expect(yield* exists(new URL("C.marker", root))).toBe(true);
    expect(displayed).toContain("B_FAILED_DELIBERATELY");
    // Deno's dot reporter omits test console logs; Bun's reporter includes them.
    const logs = ["A_RAN", "C_RAN", "B_STDOUT_ONE", "B_STDOUT_TWO", "B_STDERR_ONE", "B_STDERR_TWO"];
    expect(logs.filter((text) => displayed.includes(text))).toEqual(RUNTIME === "bun" ? logs : []);
  });

  it("succeeds and stays quiet about failures when every file passes", function* () {
    const root = yield* workspace({
      "a.test.ts": FIXTURES.passing("A"),
      "c.test.ts": FIXTURES.passing("C"),
    });
    yield* watching();

    const outcome = yield* runShardFiles(RUNTIME, ["tests/a.test.ts", "tests/c.test.ts"], root);

    expect(outcome.failure).toBeUndefined();
    expect(outcome.ran).toEqual(["tests/a.test.ts", "tests/c.test.ts"]);
  });

  it("halts the running child's process group and starts no later file", function* () {
    const root = yield* workspace({
      "a-slow.test.ts": FIXTURES.slow,
      "b-later.test.ts": FIXTURES.marksLater,
    });
    const seen = yield* watching();

    let outcome: ShardOutcome | undefined;
    const shard = yield* spawn(function* () {
      outcome = yield* runShardFiles(
        RUNTIME,
        ["tests/a-slow.test.ts", "tests/b-later.test.ts"],
        root,
      );
    });

    const marker = new URL("slow.marker", root);
    if (!(yield* waitFor(marker))) {
      const launch = oneFileCommand(RUNTIME, "tests/a-slow.test.ts", { compactReport: true });
      throw new Error(
        `child did not write expected startup marker ${fileURLToPath(marker)}\ncommand: ${launch.command} ${launch.arguments.join(" ")}\noutcome: ${JSON.stringify(outcome)}\nstdout:\n${seen.stdout}\nstderr:\n${seen.stderr}`,
      );
    }
    yield* shard.halt();

    // The next assigned file was never started.
    expect(yield* exists(new URL("later.marker", root))).toBe(false);

    // The grandchild would have marked the filesystem three seconds in. It
    // belongs to the child's process group, not to the child, so only a signal
    // sent to the group stops it.
    yield* sleep(4_000);
    expect(yield* exists(new URL("grandchild.marker", root))).toBe(false);
    expect(yield* exists(new URL("later.marker", root))).toBe(false);

    // Nothing of the shard's own is left behind: it stages nothing and writes
    // nothing, so the only entries are the fixture's and the child's.
    const left = (yield* readdir(new URL(".", root))).sort();
    expect(left).toEqual([...Object.keys(FIXTURES.configuration), "slow.marker", "tests"]);
  });
});

/**
 * Registered Markdown suite paths, which is what the launcher admits. The
 * scratch corpus writes its own documents at them, so what runs here is this
 * file's source rather than the repository's.
 */
const HELD_SUITE = "packages/cli/tests/document-suites/inline/Inline.test.md";
const LATER_SUITE = "packages/cli/tests/document-suites/props/Props.test.md";
const SLOW_SUITE = "packages/cli/tests/document-suites/targets/Targets.test.md";

/**
 * A corpus of Markdown suites, run through the real `xmd test` entrypoint with
 * its failure journals collected in a directory of the test's own rather than
 * wherever this process's environment points.
 */
function* suites(files: Record<string, string>): Operation<{ root: URL; journals: URL }> {
  const root = yield* workspace({});
  for (const [path, source] of Object.entries(files)) {
    yield* ensureDir(new URL(".", new URL(path, root)));
    yield* writeTextFile(new URL(path, root), source);
  }
  const journals = new URL("journals/", pathToFileURL(`${yield* useTempDirectory("journals-")}/`));
  yield* TestRuns.set((launch) =>
    spawnLaunch({
      ...launch,
      env:
        launch.env === undefined
          ? undefined
          : { ...launch.env, XMD_TEST_ARTIFACTS: fileURLToPath(journals) },
    }),
  );
  return { root, journals };
}

/** Waits for `release` before failing, so its start can be seen while it still runs. */
const HELD_FAILURE = `<Test name="fails deliberately">
\`\`\`bash exec
for attempt in $(seq 1 300); do test -e release && break; sleep 0.1; done
echo MD_FAILED_DELIBERATELY >&2
exit 3
\`\`\`
</Test>
`;

const MD_LATER = `<Test name="later">
\`\`\`bash exec
: > later.marker
\`\`\`
</Test>
`;

const MD_SLOW = `<Test name="slow" timeout="60s">
\`\`\`bash exec
: > slow.marker
sleep 3
: > outlived.marker
\`\`\`
</Test>
`;

function* collected(directory: URL): Operation<string[]> {
  const found: string[] = [];
  if (!(yield* exists(directory))) {
    return found;
  }
  for (const run of yield* readdir(directory)) {
    for (const name of yield* readdir(new URL(`${run}/`, directory))) {
      found.push(`${run}/${name}`);
    }
  }
  return found;
}

describe("a shard running real Markdown suites", () => {
  it("shows the active suite live, saves its journal and keeps its failure first", function* () {
    const { root, journals } = yield* suites({
      [HELD_SUITE]: HELD_FAILURE,
      [LATER_SUITE]: MD_LATER,
    });
    yield* writeTextFile(new URL("tests/z.test.ts", root), FIXTURES.failing);
    const seen = yield* watching();
    const held = HELD_SUITE;
    const assigned = [held, LATER_SUITE, "tests/z.test.ts"];

    let outcome: ShardOutcome | undefined;
    const shard = yield* spawn(function* () {
      outcome = yield* runShardFiles(RUNTIME, assigned, root);
    });

    const start = `Running ${held}\n`;
    let visible = false;
    for (let attempt = 0; attempt < 300 && !visible; attempt += 1) {
      visible = seen.stderr.includes(start);
      if (!visible) {
        yield* sleep(100);
      }
    }
    // Seen while the suite is still waiting to be released, so before it settled.
    expect({ visible, settled: outcome !== undefined }).toEqual({ visible: true, settled: false });
    yield* writeTextFile(new URL("release", root), "");
    yield* shard;

    expect(outcome?.ran).toEqual(assigned);
    expect(outcome?.failure).toEqual({ file: held, status: 1 });
    expect(yield* exists(new URL("later.marker", root))).toBe(true);
    expect(seen.stderr).toContain("MD_FAILED_DELIBERATELY");
    expect(seen.stderr).toContain("0 passed | 1 failed");
    expect(seen.stderr).not.toContain('[xmd test] start test "fails deliberately"');
    expect(`${seen.stdout}\n${seen.stderr}`).toContain("B_FAILED_DELIBERATELY");

    const saved = yield* collected(journals);
    expect(saved.map((path) => path.replace(/^[^/]+\//, ""))).toEqual(["root-1.jsonl"]);
    expect(seen.stderr).toContain(`journal saved: ${fileURLToPath(new URL(saved[0], journals))}`);
    const lines = (yield* readTextFile(new URL(saved[0], journals))).trim().split("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(typeof JSON.parse(line)).toEqual("object");
    }
  });

  it("halts the running suite's process group and starts no later file", function* () {
    const { root } = yield* suites({ [SLOW_SUITE]: MD_SLOW, [LATER_SUITE]: MD_LATER });
    yield* watching();

    const shard = yield* spawn(() => runShardFiles(RUNTIME, [SLOW_SUITE, LATER_SUITE], root));
    if (!(yield* waitFor(new URL("slow.marker", root)))) {
      throw new Error("the slow suite never started its command");
    }
    yield* shard.halt();

    // The command is the suite's grandchild, so only a signal to the group stops it.
    yield* sleep(4_000);
    expect(yield* exists(new URL("outlived.marker", root))).toBe(false);
    expect(yield* exists(new URL("later.marker", root))).toBe(false);
  });
});

/**
 * A stand-in for the real runner, on `PATH` under its own name.
 *
 * The driver spawns its runner by bare command name, so a shim with that name
 * ahead of the real one on `PATH` is what any launched runner actually
 * executes. It marks the filesystem and exits successfully — so the marker's
 * presence is a runner start, and its absence is proof that none happened.
 * Nothing about the driver's own logging is involved in that answer.
 */
interface Sentinel {
  /** Prepend to `PATH` so a launched runner resolves to the shim. */
  bin: string;
  /** Written the instant any runner starts. */
  marker: URL;
}

function* runnerSentinel(): Operation<Sentinel> {
  const base = yield* useTempDirectory("shard-sentinel-");
  const root = pathToFileURL(`${base}/`);
  const bin = new URL("bin/", root);
  yield* ensureDir(bin);

  const marker = new URL("runner-started", root);
  const shim = new URL(RUNTIME, bin);
  yield* writeTextFile(shim, `#!/bin/sh\n: > "${fileURLToPath(marker)}"\nexit 0\n`);
  yield* until(chmod(shim, 0o755));

  return { bin: fileURLToPath(bin), marker };
}

/** The real entrypoint, with a shimmed runner ahead of the real one on `PATH`. */
function* driver(
  sentinel: Sentinel,
  selection: string,
): Operation<{ code?: number; stderr: string }> {
  const entry = fileURLToPath(new URL("scripts/runtime-tests.ts", REPOSITORY));
  const [command, ...prefix] = runtimeModuleBase(entry, true);
  const result = yield* exec(shellQuote(command), {
    arguments: [...prefix, RUNTIME, selection],
    cwd: fileURLToPath(REPOSITORY),
    env: {
      PATH: `${sentinel.bin}:${process.env.PATH ?? ""}`,
      HOME: process.env.HOME ?? "",
    },
  }).join();
  return { code: result.code, stderr: result.stderr };
}

describe("a shard selection nobody assigned", () => {
  /**
   * A fixture count within the applicable corpus, independent of CI's shard
   * count. An index beyond it and a count beyond the corpus both parse as
   * `<index>/<count>`, so only the partition can reject them.
   */
  const FIXTURE_COUNT = 8;

  it("refuses an in-range-looking index before any runner starts", function* () {
    const sentinel = yield* runnerSentinel();

    const { code, stderr } = yield* driver(sentinel, `${FIXTURE_COUNT + 1}/${FIXTURE_COUNT}`);

    expect(code).toEqual(1);
    expect(stderr).toContain(`shard index ${FIXTURE_COUNT + 1} is outside 1..${FIXTURE_COUNT}`);
    expect(yield* exists(sentinel.marker)).toBe(false);
  });

  it("refuses a count larger than the corpus before any runner starts", function* () {
    const sentinel = yield* runnerSentinel();

    const { code, stderr } = yield* driver(sentinel, "1/99999");

    expect(code).toEqual(1);
    expect(stderr).toContain("exceeds");
    expect(yield* exists(sentinel.marker)).toBe(false);
  });

  it("refuses a malformed selection before any runner starts", function* () {
    const sentinel = yield* runnerSentinel();

    const { code, stderr } = yield* driver(sentinel, "3/");

    expect(code).toEqual(1);
    expect(stderr).toContain("usage: runtime-tests.ts");
    expect(yield* exists(sentinel.marker)).toBe(false);
  });

  /**
   * The sentinel has to be capable of firing, or the three refusals above prove
   * nothing. A selection the partition accepts reaches the runner, and the shim
   * records it.
   */
  it("starts the runner for a selection the partition accepts", function* () {
    const sentinel = yield* runnerSentinel();

    const { code } = yield* driver(sentinel, `1/${FIXTURE_COUNT}`);

    expect(code).toEqual(0);
    expect(yield* exists(sentinel.marker)).toBe(true);
  });
});
