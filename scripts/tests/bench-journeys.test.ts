/**
 * Which REPL Bench journeys each CI job runs.
 *
 * Every job works out its own share, so a journey runs exactly once per host
 * only when discovery, the partition and the literal selection all agree with
 * the CLI's own directory search.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resolveTestTarget } from "../../packages/cli/src/test-target.ts";
import {
  benchJourneys,
  describeJourneys,
  journeyShard,
  journeysCommand,
  listBenchJourneys,
} from "../lib/bench-journeys.ts";
import { TestRuns } from "../lib/runtime-tests.ts";
import type { Launch } from "../lib/runtime-tests.ts";
import { applicableTestFiles, BENCH_JOURNEYS } from "../lib/test-files.ts";
import { partitionTests } from "../lib/test-shards.ts";
import { BENCH_HOSTS, formatTestWeights, weightsFile } from "../lib/test-weights.ts";
import type { BenchHost, TestWeights } from "../lib/test-weights.ts";
import { RUNTIMES } from "../runtime-test-exclusions.ts";

const ROOT = new URL("../../", import.meta.url);

const TARGETS: Record<BenchHost, string> = {
  "macos-latest": "aarch64-apple-darwin",
  "ubuntu-latest": "x86_64-unknown-linux-gnu",
};

function source(runner: BenchHost) {
  return {
    commit: "0123456789abcdef0123456789abcdef01234567",
    runUrl: "https://github.com/taras/executable.md/actions/runs/1",
    attempt: 1,
    runner,
    deno: `deno 2.9.5 (stable, release, ${TARGETS[runner]})`,
    node: "v22.23.4",
    bun: "1.5.0",
  };
}

/** Weights from before the journeys were measured. */
const OLDER: TestWeights = {
  version: 1,
  source: source("ubuntu-latest"),
  runtimes: { deno: {}, node: {}, bun: {} },
};

function measured(files: Record<BenchHost, Record<string, number>>): TestWeights {
  return {
    ...OLDER,
    benchJourneys: {
      "macos-latest": { source: source("macos-latest"), files: files["macos-latest"] },
      "ubuntu-latest": { source: source("ubuntu-latest"), files: files["ubuntu-latest"] },
    },
  };
}

function journey(name: string): string {
  return `${BENCH_JOURNEYS}${name}`;
}

const NAMES = ["a.test.md", "b.test.md", "c.test.md", "d.test.md", "e.test.md"].map(journey);

function lanes(host: BenchHost, journeys: string[], weights: TestWeights, count: number) {
  return Array.from({ length: count }, (_, offset) =>
    journeyShard(host, journeys, weights, { index: offset + 1, count }),
  );
}

function* checkout(names: string[], weights?: TestWeights): Operation<URL> {
  const root = pathToFileURL(`${yield* useTempDirectory("bench-journeys-")}/`);
  for (const name of names) {
    const path = `${fileURLToPath(new URL(BENCH_JOURNEYS, root))}${name}`;
    yield* ensureDir(dirname(path));
    yield* writeTextFile(path, "# Journey\n");
  }
  if (weights !== undefined) {
    yield* writeTextFile(weightsFile(root), formatTestWeights(weights));
  }
  return root;
}

/** The documents the CLI's own search finds for a launch, one entry per pattern. */
function* selected(launch: Launch, root: URL): Operation<string[]> {
  const patterns = launch.arguments.filter(
    (_, index) => launch.arguments[index - 1] === "--pattern",
  );
  const documents: string[] = [];
  for (const pattern of patterns) {
    const target = yield* resolveTestTarget(fileURLToPath(new URL(BENCH_JOURNEYS, root)), [
      pattern,
    ]);
    if (target.kind !== "directory") {
      throw new Error("the journeys are no longer a directory target");
    }
    expect({ pattern, matches: target.documents.length }).toEqual({ pattern, matches: 1 });
    documents.push(...target.documents.map((document) => journey(document.relativePath)));
  }
  return documents;
}

describe("the Bench journey corpus", () => {
  it("is exactly what the CLI runs from the journeys directory, and no runtime's", function* () {
    const journeys = yield* listBenchJourneys(ROOT);

    expect(journeys.length).toBeGreaterThan(4);
    expect(new Set(journeys).size).toBe(journeys.length);
    expect(journeys).not.toContain(journey("timeout-controls.md"));
    for (const runtime of RUNTIMES) {
      const applicable = new Set(yield* applicableTestFiles(runtime, ROOT));
      expect(journeys.filter((file) => applicable.has(file))).toEqual([]);
    }
  });

  it("includes nested documents and refuses a directory with none", function* () {
    const root = yield* checkout(["later.test.md", "nested/deep.test.md", "helper.md"]);
    expect(yield* listBenchJourneys(root)).toEqual([
      journey("later.test.md"),
      journey("nested/deep.test.md"),
    ]);

    let refused: unknown;
    try {
      yield* listBenchJourneys(yield* checkout(["helper.md"]));
    } catch (error) {
      refused = error;
    }
    expect(`${refused}`).toContain("holds no Bench journeys");
  });

  it("selects each document by a literal pattern on the directory target", function* () {
    // `we[i]rd` unescaped would match `weird` instead of itself.
    const names = ["weird.test.md", "we[i]rd.test.md", "a*b{c,d}?.test.md", "nested/weird.test.md"];
    const root = yield* checkout(names);
    const journeys = yield* listBenchJourneys(root);
    const launch = journeysCommand(journeys);

    expect(launch.command).toBe("deno");
    expect(launch.arguments.slice(0, 8)).toEqual([
      "run",
      "--allow-all",
      "--cached-only",
      "--frozen",
      "--node-modules-dir=none",
      "packages/cli/src/deno.ts",
      "test",
      "examples/repl-bench/journeys",
    ]);
    expect(launch.arguments.at(-1)).toBe("--reporter=failures");
    // The launch inherits the job's environment, as the hosted step's own did.
    expect(launch.env).toBeUndefined();
    expect(yield* selected(launch, root)).toEqual(journeys);
  });
});

describe("one journey job's share", () => {
  it("uses its own host's weights", function* () {
    const [a, b, c, d, e] = NAMES;
    const weights = measured({
      "macos-latest": { [a]: 100, [b]: 10, [c]: 10, [d]: 10, [e]: 10 },
      "ubuntu-latest": { [a]: 10, [b]: 10, [c]: 10, [d]: 10, [e]: 100 },
    });

    expect(lanes("macos-latest", NAMES, weights, 2).map((lane) => lane.files)).toEqual([
      [a],
      [b, c, d, e],
    ]);
    expect(lanes("ubuntu-latest", NAMES, weights, 2).map((lane) => lane.files)).toEqual([
      [e],
      [a, b, c, d],
    ]);
  });

  it("charges a journey newer than the measurement the heaviest recorded weight", function* () {
    const [a, b, c, d, e] = NAMES;
    const files = { [a]: 90, [b]: 30, [c]: 30, [d]: 30 };
    const weights = measured({ "macos-latest": files, "ubuntu-latest": files });
    const shards = lanes("ubuntu-latest", NAMES, weights, 2);

    expect(shards.map((lane) => lane.bootstrap)).toEqual([false, false]);
    expect(shards.flatMap((lane) => lane.unmeasured)).toEqual([e]);
    expect(shards.reduce((total, lane) => total + lane.weight, 0)).toBe(90 * 2 + 30 * 3);
    const holder = shards.find((lane) => lane.unmeasured.length > 0);
    expect(holder && describeJourneys("ubuntu-latest", holder)).toContain(
      `unmeasured, charged the heaviest recorded weight: ${e}`,
    );
  });

  it("counts every journey equally, and says so, when the host has no weight for any", function* () {
    const departed = { [journey("departed.test.md")]: 900_000 };
    const cases = [OLDER, measured({ "macos-latest": departed, "ubuntu-latest": departed })];

    for (const weights of cases) {
      const before = formatTestWeights(weights);
      for (const host of BENCH_HOSTS) {
        const shards = lanes(host, NAMES, weights, 4);
        expect(shards.map((lane) => lane.files.length)).toEqual([2, 1, 1, 1]);
        expect(shards.flatMap((lane) => lane.files).sort()).toEqual(NAMES);
        expect(lanes(host, [...NAMES].reverse(), weights, 4)).toEqual(shards);

        const description = describeJourneys(host, shards[0]);
        expect(description).toContain(`no ${host} journey weights`);
        // An equal count is not a duration, so none is reported.
        expect(description).not.toContain("ms");
      }
      expect(formatTestWeights(weights)).toEqual(before);
    }
  });

  it("leaves a runtime corpus without weights refused", function* () {
    expect(() => partitionTests(NAMES, OLDER.runtimes.deno, 4)).toThrow("recorded weight");
  });
});

describe("the journey job's command", () => {
  function* run(args: string[], root: URL, status = 0) {
    const launches: Array<Launch & { cwd: string }> = [];
    const code = yield* TestRuns.with(
      function* (launch) {
        launches.push(launch);
        return status;
      },
      () => benchJourneys(args, root),
    );
    return { code, launches };
  }

  it("runs each journey in exactly one job of each host, from the checkout", function* () {
    const names = [
      "a.test.md",
      "b.test.md",
      "nested/a.test.md",
      "we[i]rd.test.md",
      "weird.test.md",
    ];
    const root = yield* checkout(names, OLDER);
    const journeys = yield* listBenchJourneys(root);

    for (const host of BENCH_HOSTS) {
      const ran: string[] = [];
      for (const index of [1, 2, 3, 4]) {
        const { code, launches } = yield* run([host, `${index}/4`], root);
        expect(code).toBe(0);
        expect(launches.map((launch) => launch.cwd)).toEqual([fileURLToPath(root)]);
        for (const launch of launches) {
          ran.push(...(yield* selected(launch, root)));
        }
      }
      expect(ran.sort()).toEqual(journeys);
    }
  });

  it("exits with what the journeys exited with", function* () {
    const root = yield* checkout(["a.test.md"], OLDER);
    expect((yield* run(["ubuntu-latest", "1/1"], root, 3)).code).toBe(3);
  });

  it("starts nothing for a job nobody assigned or without the weights file", function* () {
    const root = yield* checkout(["a.test.md", "b.test.md"], OLDER);
    const unweighed = yield* checkout(["a.test.md"]);
    const refused: Array<[string[], URL]> = [
      [[], root],
      [["windows-latest", "1/2"], root],
      [["ubuntu-latest"], root],
      [["ubuntu-latest", "0/2"], root],
      [["ubuntu-latest", "3/2"], root],
      [["ubuntu-latest", "1/3"], root],
      [["ubuntu-latest", "1/2", "extra"], root],
      [["ubuntu-latest", "1/1"], unweighed],
    ];
    for (const [args, at] of refused) {
      expect({ args, ...(yield* run(args, at)) }).toEqual({ args, code: 1, launches: [] });
    }
  });
});
