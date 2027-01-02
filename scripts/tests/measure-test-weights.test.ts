/**
 * The measurement command and the dispatch hook that runs it.
 *
 * Weights are only worth what their provenance says, and provenance is the one
 * thing a measurement cannot discover for itself — so the command refuses an
 * incomplete environment, and refuses it before it has spent an hour running
 * tests it could never write the result of. The hook is held to supplying every
 * value, to preparing the checkout the way the suites are prepared, and to
 * being read-only: it hands a human an artifact to commit rather than
 * committing one.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import matter from "gray-matter";
import type { Operation } from "effection";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { cliRuntime, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { delimiter, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { applicableTestFiles } from "../lib/test-files.ts";
import {
  BENCH_HOSTS,
  measurementFile,
  parseRuntimeMeasurement,
  PROVENANCE_VARIABLES,
  weightsFile,
} from "../lib/test-weights.ts";
import { RUNTIMES } from "../runtime-test-exclusions.ts";

const ROOT = new URL("../../", import.meta.url);
const WORKFLOW = new URL(".github/workflows/measure-test-weights.yml", ROOT);
const CI_WORKFLOW = new URL(".github/workflows/ci.yml", ROOT);

interface Step {
  continueOnError?: unknown;
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  timeout?: number;
  env: Record<string, string>;
  with: Record<string, string>;
}

interface Job {
  continueOnError?: unknown;
  steps: Step[];
  permissions?: Record<string, string>;
  timeout?: number;
  needs?: unknown;
  if?: unknown;
  strategy: Record<string, unknown>;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is not an object`);
  }
  return Object.fromEntries(Object.entries(value));
}

function strings(value: unknown, label: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(object(value, label)).map(([key, entry]) => [key, `${entry}`]),
  );
}

function optionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function optionalNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" ? value : undefined;
}

function steps(value: unknown, label: string): Step[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} is not an array`);
  }
  return value.map((entry, index) => {
    const step = object(entry, `${label}[${index}]`);
    return {
      continueOnError: step["continue-on-error"],
      name: optionalString(step, "name"),
      uses: optionalString(step, "uses"),
      run: optionalString(step, "run"),
      if: optionalString(step, "if"),
      timeout: optionalNumber(step, "timeout-minutes"),
      env: "env" in step ? strings(step.env, `${label}[${index}].env`) : {},
      with: "with" in step ? strings(step.with, `${label}[${index}].with`) : {},
    };
  });
}

function* document(path: URL): Operation<Record<string, unknown>> {
  return object(matter(`---\n${yield* readTextFile(path)}\n---`).data, "workflow");
}

function parseJob(id: string, value: unknown): Job {
  const job = object(value, `workflow.jobs.${id}`);
  return {
    continueOnError: job["continue-on-error"],
    steps: steps(job.steps, `workflow.jobs.${id}.steps`),
    permissions:
      "permissions" in job
        ? strings(job.permissions, `workflow.jobs.${id}.permissions`)
        : undefined,
    timeout: optionalNumber(job, "timeout-minutes"),
    needs: job.needs,
    if: job.if,
    strategy: "strategy" in job ? object(job.strategy, `workflow.jobs.${id}.strategy`) : {},
  };
}

function commonNodeVersion(workflows: Record<string, Record<string, unknown>>): string {
  const versions: string[] = [];
  for (const [label, workflow] of Object.entries(workflows)) {
    const selected = Object.entries(object(workflow.jobs, `${label}.jobs`)).flatMap(([id, job]) =>
      parseJob(id, job).steps.filter((step) => step.uses?.startsWith("actions/setup-node@")),
    );
    if (selected.length === 0) {
      throw new Error(`${label} has no actions/setup-node step`);
    }
    for (const step of selected) {
      const version = step.with["node-version"];
      if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
        throw new Error(`${label} node-version must be numeric major.minor.patch; got ${version}`);
      }
      versions.push(version);
    }
  }
  const unique = [...new Set(versions)];
  const [version] = unique;
  if (version === undefined || unique.length !== 1) {
    throw new Error(`setup-node versions must agree across workflows: ${unique.join(", ")}`);
  }
  return version;
}

/** The workflow, and its first job: the one that measures. */
function* measurement(): Operation<{ workflow: Record<string, unknown>; job: Job }> {
  const workflow = yield* document(WORKFLOW);
  const jobs = object(workflow.jobs, "workflow.jobs");
  const entry = Object.entries(jobs)[0];
  if (entry === undefined) {
    throw new Error("the measurement workflow defines no job");
  }
  return { workflow, job: parseJob(entry[0], entry[1]) };
}

/** Every job the workflow defines, by ID. */
function* workflowJobs(): Operation<Record<string, Job>> {
  const workflow = yield* document(WORKFLOW);
  return Object.fromEntries(
    Object.entries(object(workflow.jobs, "workflow.jobs")).map(([id, job]) => [
      id,
      parseJob(id, job),
    ]),
  );
}

/** The jobs that measure: one matrix of runtimes and one of hosts. */
function* measuringJobs(): Operation<Job[]> {
  const jobs = yield* workflowJobs();
  return [jobs.measure, jobs["measure-journeys"]];
}

function stepRunning(job: Job, command: string): Step {
  const step = job.steps.find((candidate) => (candidate.run ?? "").includes(command));
  if (step === undefined) {
    throw new Error(`no step runs ${command}`);
  }
  return step;
}

function uploads(job: Job): Step[] {
  return job.steps.filter((step) => step.uses?.startsWith("actions/upload-artifact"));
}

/**
 * The slowest complete runtime run 40829223380 observed, in minutes: Deno's
 * whole corpus. A runtime's allowance that does not clear it with room to grow
 * would time out on the corpus as it already is.
 */
const LONGEST_OBSERVED_RUNTIME_MINUTES = 105.2;

/** Every journey on the slower host, in minutes, as run 52034372457 observed it. */
const LONGEST_OBSERVED_JOURNEYS_MINUTES = 39.1;

/** How the runtime running this suite launches the measurement command. */
const LAUNCH =
  cliRuntime() === "bun"
    ? ["--no-install", "--no-env-file", "scripts/measure-test-weights.ts"]
    : ["task", "weights:measure"];

/** The measurement command with an environment and arguments of the test's choosing. */
function* measure(
  provenance: Record<string, string>,
  args: string[] = [],
  path = process.env.PATH ?? "",
): Operation<{ code?: number; stderr: string }> {
  const result = yield* exec(shellQuote(process.execPath), {
    arguments: [...LAUNCH, ...args],
    cwd: fileURLToPath(ROOT),
    env: {
      PATH: path,
      HOME: process.env.HOME ?? "",
      ...provenance,
    },
  }).join();
  return { code: result.code, stderr: result.stderr };
}

/**
 * A `PATH` whose `bun` records each launch and exits with `status`, standing in
 * for the test processes a Bun measurement starts. The command itself is
 * launched by absolute path, so it is always the real runtime.
 */
function* useTestRunner(status: number): Operation<{ path: string; launches: string }> {
  const directory = yield* useTempDirectory("measure-weights-runner-");
  const launches = join(directory, "launches");
  const runner = join(directory, "bun");
  yield* writeTextFile(runner, `#!/bin/sh\necho "$*" >> '${launches}'\nexit ${status}\n`);
  yield* exec("chmod", { arguments: ["+x", runner] }).expect();
  return { path: `${directory}${delimiter}${process.env.PATH ?? ""}`, launches };
}

const COMPLETE: Record<string, string> = {
  WEIGHTS_COMMIT: "0123456789abcdef0123456789abcdef01234567",
  WEIGHTS_RUN_URL: "https://github.com/taras/executable.md/actions/runs/1",
  WEIGHTS_ATTEMPT: "1",
  WEIGHTS_RUNNER: "ubuntu-latest",
  WEIGHTS_DENO: "deno 2.9.5",
  WEIGHTS_NODE: "v22.23.2",
  WEIGHTS_BUN: "1.3.14",
};

/** What measurement prints before it launches its first test process. */
const FIRST_LAUNCH = "measuring ";

/**
 * The committed weights exactly as they are, or `undefined` when there are
 * none.
 *
 * A refusal must leave them alone, and until the repository committed a
 * measurement that was provable by the file's absence. It is not any more: the
 * file exists now, so what is asserted is that the bytes did not move.
 */
function* committedWeights(): Operation<string | undefined> {
  const path = weightsFile(ROOT);
  return (yield* exists(path)) ? yield* readTextFile(path) : undefined;
}

describe("the measurement command", () => {
  it("refuses an empty environment before running a single test", function* () {
    const before = yield* committedWeights();

    const { code, stderr } = yield* measure({});

    expect(code).toEqual(1);
    for (const variable of Object.values(PROVENANCE_VARIABLES)) {
      expect(stderr).toContain(variable);
    }
    expect(stderr).not.toContain(FIRST_LAUNCH);
    expect(yield* committedWeights()).toEqual(before);
  });

  it("names the one value it is missing", function* () {
    const before = yield* committedWeights();

    const { code, stderr } = yield* measure({ ...COMPLETE, WEIGHTS_BUN: "" });

    expect(code).toEqual(1);
    expect(stderr).toContain("WEIGHTS_BUN");
    expect(stderr).not.toContain(FIRST_LAUNCH);
    expect(yield* committedWeights()).toEqual(before);
  });

  it("refuses a runtime it does not know before running a single test", function* () {
    const output = yield* useTempDirectory("measure-weights-");

    const { code, stderr } = yield* measure(COMPLETE, ["python", output]);

    expect(code).toEqual(1);
    expect(stderr).toContain("usage:");
    expect(stderr).not.toContain(FIRST_LAUNCH);
  });

  it("refuses to measure journeys as a host this is not before running one", function* () {
    const output = yield* useTempDirectory("measure-weights-");
    const macos = {
      WEIGHTS_RUNNER: "macos-latest",
      WEIGHTS_DENO: "deno 2.9.5 (stable, release, aarch64-apple-darwin)",
    };
    const refused: Array<[string[], Record<string, string>, string]> = [
      [["journeys"], {}, "usage:"],
      [["journeys", "windows-latest", output], {}, "usage:"],
      [["journeys", "ubuntu-latest", output], macos, "source.runner is macos-latest"],
      [
        ["journeys", "macos-latest", output],
        { WEIGHTS_RUNNER: "macos-latest" },
        "source.deno does not name a macos-latest target",
      ],
    ];

    for (const [args, provenance, reason] of refused) {
      const { code, stderr } = yield* measure({ ...COMPLETE, ...provenance }, args);
      expect({ args, code, named: stderr.includes(reason) }).toEqual({
        args,
        code: 1,
        named: true,
      });
      expect(stderr).not.toContain(FIRST_LAUNCH);
    }
  });

  it("refuses to assemble without the run's identity", function* () {
    const before = yield* committedWeights();
    const output = yield* useTempDirectory("measure-weights-");

    const { code, stderr } = yield* measure({}, ["assemble", output]);

    expect(code).toEqual(1);
    for (const variable of [
      "WEIGHTS_COMMIT",
      "WEIGHTS_RUN_URL",
      "WEIGHTS_ATTEMPT",
      "WEIGHTS_RUNNER",
    ]) {
      expect(stderr).toContain(variable);
    }
    expect(yield* committedWeights()).toEqual(before);
  });

  it("assembles nothing from a run that left no records, and leaves the weights alone", function* () {
    const before = yield* committedWeights();
    const output = yield* useTempDirectory("measure-weights-");

    const { code, stderr } = yield* measure(COMPLETE, ["assemble", output]);

    expect(code).toEqual(1);
    expect(stderr).toContain(
      `no measurement was recorded for ${[
        ...RUNTIMES,
        ...BENCH_HOSTS.map((host) => `${host} journeys`),
      ].join(", ")}`,
    );
    expect(yield* committedWeights()).toEqual(before);
  });

  it("installs no journeys without their run's identity or records", function* () {
    const before = yield* committedWeights();
    const output = yield* useTempDirectory("measure-weights-");
    const { WEIGHTS_COMMIT, WEIGHTS_RUN_URL, WEIGHTS_ATTEMPT } = COMPLETE;
    const run = { WEIGHTS_COMMIT, WEIGHTS_RUN_URL, WEIGHTS_ATTEMPT };
    const refused: Array<[Record<string, string>, string[], string]> = [
      [{}, ["assemble-journeys", output], "WEIGHTS_COMMIT, WEIGHTS_RUN_URL, WEIGHTS_ATTEMPT;"],
      [run, ["assemble-journeys"], "usage:"],
      [
        run,
        ["assemble-journeys", output],
        `no measurement was recorded for ${BENCH_HOSTS.map((host) => `${host} journeys`).join(", ")}`,
      ],
    ];

    for (const [provenance, args, reason] of refused) {
      const { code, stderr } = yield* measure(provenance, args);
      expect({ args, code, named: stderr.includes(reason) }).toEqual({
        args,
        code: 1,
        named: true,
      });
    }
    expect(yield* committedWeights()).toEqual(before);
  });

  it("measures every applicable file once its provenance is complete, and starts none before", function* () {
    const before = yield* committedWeights();
    const output = yield* useTempDirectory("measure-weights-");
    const record = measurementFile(pathToFileURL(`${output}/`), "bun");
    const { path, launches } = yield* useTestRunner(0);

    const refused = yield* measure({ ...COMPLETE, WEIGHTS_BUN: "" }, ["bun", output], path);

    expect(refused.code).toEqual(1);
    expect(refused.stderr).toContain("WEIGHTS_BUN");
    expect(yield* exists(launches)).toBe(false);
    expect(yield* exists(record)).toBe(false);

    const { code, stderr } = yield* measure(COMPLETE, ["bun", output], path);

    expect({ code, started: stderr.includes(FIRST_LAUNCH) }).toEqual({ code: 0, started: true });
    const applicable = yield* applicableTestFiles("bun", ROOT);
    const measurement = parseRuntimeMeasurement(yield* readTextFile(record), record.pathname);
    expect(measurement.status).toEqual("complete");
    expect(measurement.source).toEqual({
      commit: COMPLETE.WEIGHTS_COMMIT,
      runUrl: COMPLETE.WEIGHTS_RUN_URL,
      attempt: 1,
      runner: COMPLETE.WEIGHTS_RUNNER,
      deno: COMPLETE.WEIGHTS_DENO,
      node: COMPLETE.WEIGHTS_NODE,
      bun: COMPLETE.WEIGHTS_BUN,
    });
    expect(measurement.measured.map(({ file }) => file)).toEqual(applicable);
    const launched = (yield* readTextFile(launches)).trimEnd().split("\n");
    expect(
      launched.map((line, index) => line.split(" ").includes(applicable[index] ?? "")),
    ).toEqual(applicable.map(() => true));
    expect(yield* committedWeights()).toEqual(before);
  });

  it("stops at the first test process that fails and records it", function* () {
    const output = yield* useTempDirectory("measure-weights-");
    const record = measurementFile(pathToFileURL(`${output}/`), "bun");
    const { path, launches } = yield* useTestRunner(3);

    const { code } = yield* measure(COMPLETE, ["bun", output], path);

    const [first] = yield* applicableTestFiles("bun", ROOT);
    const measurement = parseRuntimeMeasurement(yield* readTextFile(record), record.pathname);
    expect(code).toEqual(1);
    expect(measurement.status).toEqual("failed");
    expect(measurement.measured).toEqual([]);
    expect(measurement.failure).toEqual({ file: first, status: 3 });
    expect((yield* readTextFile(launches)).trimEnd().split("\n").length).toEqual(1);
  });

  it("is the only task that writes the weights", function* () {
    const manifest = object(
      JSON.parse(yield* readTextFile(new URL("deno.json", ROOT))),
      "deno.json",
    );
    const tasks = strings(manifest.tasks, "deno.json.tasks");

    const writers = Object.entries(tasks).filter(([, command]) =>
      command.includes("measure-test-weights.ts"),
    );
    expect(writers.map(([name]) => name)).toEqual(["weights:measure"]);

    // And no ordinary check reaches it: a weights refresh inside
    // `deno task verify` would rewrite tracked data on every verification.
    // #546 replaced that battery with a fixed topology whose commands are
    // built in the adapter, so the whole adapter is what gets read — a
    // narrower assertion could miss a command added beside the ones it knew.
    expect(yield* readTextFile(new URL("scripts/verify.ts", ROOT))).not.toContain("weights");
    expect(yield* readTextFile(new URL("scripts/lib/verify.ts", ROOT))).not.toContain("weights");
  });
});

/** How every job launches the measurement command. */
const WORKFLOW_LAUNCH = "bun --no-install --no-env-file scripts/measure-test-weights.ts";

describe("the measurement workflow", () => {
  it("runs only when someone dispatches it", function* () {
    const { workflow } = yield* measurement();

    expect(Object.keys(object(workflow.on, "workflow.on"))).toEqual(["workflow_dispatch"]);
  });

  it("holds read-only permission and neither commits nor pushes", function* () {
    const { workflow, job } = yield* measurement();

    expect(job.permissions ?? strings(workflow.permissions, "workflow.permissions")).toEqual({
      contents: "read",
    });
    for (const step of job.steps) {
      expect(step.run ?? "").not.toContain("git commit");
      expect(step.run ?? "").not.toContain("git push");
    }
  });

  it("prepares the checkout before it measures anything", function* () {
    for (const job of yield* measuringJobs()) {
      const commands = job.steps.map((step) => step.run ?? "");

      const prepares = commands.findIndex((run) => run.includes("deno task setup"));
      const measures = commands.findIndex((run) => run.includes(WORKFLOW_LAUNCH));

      expect(prepares).toBeGreaterThanOrEqual(0);
      expect(measures).toBeGreaterThan(prepares);
    }
  });

  it("supplies every provenance value the command demands", function* () {
    for (const job of yield* measuringJobs()) {
      const measures = stepRunning(job, WORKFLOW_LAUNCH);
      for (const variable of Object.values(PROVENANCE_VARIABLES)) {
        expect({
          variable,
          supplied: variable in measures.env || (measures.run ?? "").includes(variable),
        }).toEqual({ variable, supplied: true });
      }
      // The commit and the run are the workflow's own, not a value someone typed.
      expect(measures.env.WEIGHTS_COMMIT).toContain("github.sha");
      expect(measures.env.WEIGHTS_RUN_URL).toContain("github.run_id");
      expect(measures.env.WEIGHTS_ATTEMPT).toContain("github.run_attempt");
    }
  });

  it("installs the same toolchain the suites are measured under", function* () {
    const ci = yield* readTextFile(CI_WORKFLOW);
    const actions = (yield* measuringJobs()).flatMap((job) =>
      job.steps.filter((step) => step.uses !== undefined),
    );
    expect(actions.length).toBeGreaterThan(0);

    for (const step of actions) {
      if (step.uses?.startsWith("actions/upload-artifact")) {
        continue;
      }
      expect({ uses: step.uses, pinned: ci.includes(step.uses ?? "") }).toEqual({
        uses: step.uses,
        pinned: true,
      });
      for (const [key, value] of Object.entries(step.with)) {
        if (step.uses?.startsWith("actions/setup-node@") && key === "node-version") {
          continue;
        }
        expect({
          key,
          value,
          agrees: ci.includes(`${key}: ${value}`) || ci.includes(`${key}: "${value}"`),
        }).toEqual({ key, value, agrees: true });
      }
    }
  });

  it("pins every setup-node step to one common numeric patch", function* () {
    expect(
      commonNodeVersion({
        ci: yield* document(CI_WORKFLOW),
        measurement: yield* document(WORKFLOW),
      }),
    ).toEqual("22.23.4");
  });

  /**
   * Assembly requires every record to agree on its toolchain, which jobs on
   * the same wrong Bun would. So every job sets up the pinned one, whichever
   * runtime it measures, and assembly runs on it too.
   */
  it("sets up the pinned Bun once in every job", function* () {
    const jobs = yield* workflowJobs();
    const setups = Object.entries(jobs).flatMap(([id, job]) =>
      job.steps.filter((step) => step.uses?.includes("setup-bun")).map((setup) => ({ id, setup })),
    );

    expect(setups).toEqual(
      ["measure", "measure-journeys", "assemble"].map((id) => ({
        id,
        setup: {
          uses: "oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6",
          env: {},
          with: { "bun-version": "1.5.0" },
        },
      })),
    );
    expect(jobs.measure.strategy.matrix).toEqual({ runtime: [...RUNTIMES] });
  });

  it("runs nothing on another Bun, and records the version it checked", function* () {
    const { measure: measuring, "measure-journeys": journeys, assemble } = yield* workflowJobs();
    for (const job of [measuring, journeys, assemble]) {
      const { run = "", ...step } = stepRunning(job, WORKFLOW_LAUNCH);
      for (const { if: condition, continueOnError } of [job, step]) {
        expect({ condition, continueOnError }).toEqual({});
      }
      // The pinned version typed in as provenance would look the same below.
      expect("WEIGHTS_BUN" in step.env).toBe(false);
      expect(run.match(/WEIGHTS_BUN=.*/g)).toEqual(['WEIGHTS_BUN="$(bun --version)"']);
    }
    const { run = "" } = stepRunning(measuring, WORKFLOW_LAUNCH);
    const { run: journeysRun = "" } = stepRunning(journeys, WORKFLOW_LAUNCH);
    const { run: assembleRun = "" } = stepRunning(assemble, WORKFLOW_LAUNCH);
    // What the command and its test processes see: the three recorded versions,
    // and the `tsx` the Node corpus is launched through, which only the
    // checkout's own `node_modules/.bin` supplies.
    const measured = "deno 2.9.5|v22.23.4|1.5.0|prepared tsx";
    const rows = [
      ...RUNTIMES.map((runtime) => ({
        args: `${runtime}`,
        script: run.replace("${{ matrix.runtime }}", runtime),
        sees: measured,
      })),
      ...BENCH_HOSTS.map((host) => ({
        args: `journeys ${host}`,
        script: journeysRun.replace("${{ matrix.host }}", host),
        sees: measured,
      })),
      { args: "assemble", script: assembleRun, sees: "|||" },
    ];

    const outcomes: [string, string, boolean][] = [
      ["pinned", "echo 1.5.0", true],
      ["older", "echo 1.4.0", false],
      ["unavailable", "exit 127", false],
      ["failed lookup", "echo 1.5.0; exit 1", false],
    ];
    for (const { args, script, sees } of rows) {
      for (const [label, bun, measures] of outcomes) {
        const directory = yield* useTempDirectory("measure-workflow-");
        const launched = join(directory, "launched");
        const commands = {
          bun: [
            `if [ "$1" = --version ]; then ${bun}; exit; fi`,
            `echo "$*|$WEIGHTS_DENO|$WEIGHTS_NODE|$WEIGHTS_BUN|$(tsx 2>/dev/null)" >> '${launched}'`,
          ].join("\n"),
          node: "echo v22.23.4",
          deno: 'echo "deno 2.9.5"',
          "node_modules/.bin/tsx": 'echo "prepared tsx"',
        };
        yield* ensureDir(join(directory, "node_modules", ".bin"));
        for (const [name, body] of Object.entries(commands)) {
          yield* writeTextFile(join(directory, name), `#!/bin/sh\n${body}\n`);
          yield* exec("chmod", { arguments: ["+x", join(directory, name)] }).expect();
        }

        // Bash sources `~/.bashrc` when its stdin is a socket, as it is under
        // Bun, and a developer's own could put the real tools back on `PATH`.
        const { code } = yield* exec("/bin/bash", {
          arguments: ["-e", "-c", script],
          cwd: directory,
          env: { PATH: `${directory}:/usr/bin:/bin`, HOME: directory, RUNNER_TEMP: directory },
        }).join();

        expect({
          args,
          label,
          succeeds: code === 0,
          launched: (yield* exists(launched)) ? yield* readTextFile(launched) : undefined,
        }).toEqual({
          args,
          label,
          succeeds: measures,
          launched: measures
            ? `${WORKFLOW_LAUNCH.slice("bun ".length)} ${args} ${directory}/measurements|${sees}\n`
            : undefined,
        });
      }
    }
  });

  it("uploads the file it produced", function* () {
    const { assemble } = yield* workflowJobs();
    const [upload] = uploads(assemble);
    if (upload === undefined) {
      throw new Error("no step uploads the measurement");
    }

    expect(upload.with.name).toEqual("test-weights");
    expect(upload.with.path).toEqual("test-weights.json");
    expect(upload.with["if-no-files-found"]).toEqual("error");
  });

  it("measures each runtime in a job of its own", function* () {
    const { measure: measuring } = yield* workflowJobs();
    const matrix = object(measuring.strategy.matrix, "measuring.strategy.matrix");

    expect(matrix.runtime).toEqual([...RUNTIMES]);
    expect(measuring.strategy["fail-fast"]).toBe(false);
    expect(stepRunning(measuring, WORKFLOW_LAUNCH).run).toContain(
      `${WORKFLOW_LAUNCH} \${{ matrix.runtime }} "$RUNNER_TEMP/measurements"`,
    );
  });

  it("measures the journeys on both real hosts, each in a job of its own beside the runtimes", function* () {
    const { "measure-journeys": journeys } = yield* workflowJobs();
    const raw = object(
      object((yield* document(WORKFLOW)).jobs, "workflow.jobs")["measure-journeys"],
      "workflow.jobs.measure-journeys",
    );
    const measures = stepRunning(journeys, WORKFLOW_LAUNCH);

    expect(journeys.needs).toBeUndefined();
    expect(journeys.strategy).toEqual({
      "fail-fast": false,
      matrix: { host: [...BENCH_HOSTS] },
    });
    // The label recorded as provenance is the runner GitHub was asked for.
    expect(raw["runs-on"]).toEqual("${{ matrix.host }}");
    expect(measures.env.WEIGHTS_RUNNER).toEqual("${{ matrix.host }}");
    expect(measures.run).toContain(
      `${WORKFLOW_LAUNCH} journeys \${{ matrix.host }} "$RUNNER_TEMP/measurements"`,
    );
  });

  it("prepares the journeys' checkout and environment the way the REPL bench job does", function* () {
    const { "measure-journeys": journeys } = yield* workflowJobs();
    const raw = (jobs: unknown, id: string) => object(object(jobs, "jobs")[id], id);
    const measuring = raw((yield* document(WORKFLOW)).jobs, "measure-journeys");
    const ci = raw((yield* document(CI_WORKFLOW)).jobs, "repl-bench");
    const bench = parseJob("repl-bench", ci);
    const provisions = (job: Job) =>
      job.steps.filter(
        (step) => step.uses !== undefined && !step.uses.startsWith("actions/upload-artifact"),
      );

    expect(provisions(journeys)).toEqual(provisions(bench));
    expect(measuring.env).toEqual(ci.env);
  });

  it("keeps each host's record however its job ended, and its evidence apart", function* () {
    const { "measure-journeys": journeys } = yield* workflowJobs();
    const [record, evidence] = uploads(journeys);

    expect(record?.if).toEqual("always()");
    expect(record?.with.name).toEqual(
      "test-weights-journeys-${{ matrix.host }}-attempt-${{ github.run_attempt }}",
    );
    expect(record?.with.path).toEqual(
      "${{ runner.temp }}/measurements/test-weights-journeys-${{ matrix.host }}.json",
    );
    expect(evidence?.if).toEqual("${{ failure() || cancelled() }}");
    // Outside the pattern assembly downloads.
    expect(evidence?.with.name?.startsWith("test-weights-")).toBe(false);
    expect(evidence?.with["include-hidden-files"]).toEqual("true");
  });

  it("finishes inside its execution budget", function* () {
    const { measure: measuring, "measure-journeys": journeys, assemble } = yield* workflowJobs();
    const step = stepRunning(measuring, WORKFLOW_LAUNCH);
    if (measuring.timeout === undefined || assemble.timeout === undefined) {
      throw new Error("every job carries its own timeout");
    }
    if (step.timeout === undefined) {
      throw new Error("the measuring step carries its own timeout");
    }

    // Measuring jobs run side by side, so the run's wall clock is the slowest
    // one plus assembly, and both must fit under the three hours the job had.
    expect(measuring.timeout + assemble.timeout).toBeLessThan(180);
    // Inside the job's, so an overrun still reaches the upload after it.
    expect(step.timeout).toBeLessThan(measuring.timeout);
    expect(step.timeout).toBeGreaterThanOrEqual(LONGEST_OBSERVED_RUNTIME_MINUTES * 1.25);

    // The journeys run beside the runtimes and never extend the run.
    const bench = stepRunning(journeys, WORKFLOW_LAUNCH).timeout ?? 0;
    expect(bench).toBeGreaterThanOrEqual(LONGEST_OBSERVED_JOURNEYS_MINUTES * 1.25);
    expect(journeys.timeout).toBeGreaterThan(bench);
    expect(journeys.timeout).toBeLessThanOrEqual(measuring.timeout);
  });

  it("keeps each runtime's record however its job ended", function* () {
    const { measure: measuring } = yield* workflowJobs();
    const [upload] = uploads(measuring);
    if (upload === undefined) {
      throw new Error("no step uploads a runtime's measurement");
    }

    expect(upload.if).toEqual("always()");
    expect(upload.with.name).toEqual(
      "test-weights-${{ matrix.runtime }}-attempt-${{ github.run_attempt }}",
    );
    expect(upload.with.path).toEqual(
      "${{ runner.temp }}/measurements/test-weights-${{ matrix.runtime }}.json",
    );
  });

  it("retains failure journals separately from measurement records", function* () {
    const workflow = yield* document(WORKFLOW);
    const jobs = object(workflow.jobs, "workflow.jobs");
    const raw = object(jobs.measure, "workflow.jobs.measure");
    expect(strings(raw.env, "workflow.jobs.measure.env").XMD_TEST_ARTIFACTS).toEqual(
      "${{ github.workspace }}/.xmd/test-artifacts",
    );
    const { measure: measuring, assemble } = yield* workflowJobs();
    const [measurement, journals] = uploads(measuring);
    if (measurement === undefined || journals === undefined) {
      throw new Error("measurement and journal uploads are required");
    }
    const measure = stepRunning(measuring, WORKFLOW_LAUNCH);
    expect(measuring.steps.indexOf(measurement)).toBeGreaterThan(measuring.steps.indexOf(measure));
    expect(measuring.steps.indexOf(journals)).toBeGreaterThan(measuring.steps.indexOf(measurement));
    expect(measurement.with.path).toEqual(
      "${{ runner.temp }}/measurements/test-weights-${{ matrix.runtime }}.json",
    );
    expect(journals.uses).toEqual(
      "actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a",
    );
    expect(journals.if).toEqual("${{ failure() || cancelled() }}");
    expect(journals.with).toEqual({
      name: "measure-test-journals-${{ matrix.runtime }}-attempt-${{ github.run_attempt }}",
      path: "${{ env.XMD_TEST_ARTIFACTS }}",
      "if-no-files-found": "ignore",
      "include-hidden-files": "true",
    });
    const download = assemble.steps.find((step) =>
      step.uses?.startsWith("actions/download-artifact"),
    );
    expect(download?.with.pattern).toEqual("test-weights-*-attempt-${{ github.run_attempt }}");
    expect(journals.with.name?.startsWith("test-weights-")).toBe(false);
  });

  it("assembles only after every measuring job succeeded", function* () {
    const { measure: measuring, assemble } = yield* workflowJobs();

    // No `if` anywhere: GitHub then skips the job when any measuring job
    // failed, was cancelled or timed out, and no step can opt back in.
    expect(assemble.needs).toEqual(["measure", "measure-journeys"]);
    expect(assemble.if).toBeUndefined();
    for (const step of assemble.steps) {
      expect({ step: step.name ?? step.uses, if: step.if }).toEqual({
        step: step.name ?? step.uses,
        if: undefined,
      });
    }

    const download = assemble.steps.find((step) =>
      step.uses?.startsWith("actions/download-artifact"),
    );
    expect(download?.with.pattern).toEqual("test-weights-*-attempt-${{ github.run_attempt }}");
    expect(download?.with.path).toEqual("${{ runner.temp }}/measurements");

    const assembles = stepRunning(assemble, `${WORKFLOW_LAUNCH} assemble`);
    expect(assembles.run).toContain(`${WORKFLOW_LAUNCH} assemble "$RUNNER_TEMP/measurements"`);
    expect(assembles.env.WEIGHTS_COMMIT).toContain("github.sha");
    expect(assembles.env.WEIGHTS_RUN_URL).toContain("github.run_id");
    expect(assembles.env.WEIGHTS_ATTEMPT).toContain("github.run_attempt");
    expect(assembles.env.WEIGHTS_RUNNER).toEqual(
      stepRunning(measuring, WORKFLOW_LAUNCH).env.WEIGHTS_RUNNER,
    );
  });
});
