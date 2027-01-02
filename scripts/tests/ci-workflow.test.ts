import matter from "gray-matter";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { glob } from "@executablemd/runtime";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { resolveTestTarget } from "../../packages/cli/src/test-target.ts";
import { journeyShard, journeysCommand, listBenchJourneys } from "../lib/bench-journeys.ts";
import { DENO_BUILT_ASSETS } from "../lib/deno-built-release.ts";
import { INSTALL_STEP } from "../lib/main-health.ts";
import { applicableTestFiles } from "../lib/test-files.ts";
import { partitionTests } from "../lib/test-shards.ts";
import { parseBenchHost, parseTestWeights, weightsFile } from "../lib/test-weights.ts";
import { RELEASE_TARGETS } from "../lib/release-targets.ts";
import { COMPILED_BINARY, RUNTIMES } from "../runtime-test-exclusions.ts";
import type { Runtime } from "../runtime-test-exclusions.ts";

const ROOT = new URL("../../", import.meta.url);
const CI_WORKFLOW = new URL("../../.github/workflows/ci.yml", import.meta.url);
const RELEASE_BUILD_WORKFLOW = new URL(
  "../../.github/workflows/bun-release-rehearsal.yml",
  import.meta.url,
);

/** The probe as the smoke job invokes it: no argument, so `dist/xmd` is the subject. */
const SMOKE_DOCUMENTATION = "deno run --allow-all --frozen scripts/smoke-documentation.ts";

interface Step {
  continueOnError?: unknown;
  id?: string;
  if?: string;
  env?: Record<string, string>;
  name?: string;
  run?: string;
  shell?: string;
  timeoutMinutes?: unknown;
  uses?: string;
  with?: Record<string, string>;
  workingDirectory?: string;
}

interface Strategy {
  failFast: unknown;
  shards: unknown;
  hosts: unknown;
  lanes: unknown;
  exclude: unknown;
  include: unknown;
}

interface Job {
  env?: Record<string, string>;
  if?: string;
  name?: string;
  needs?: string[];
  runsOn?: string;
  steps: Step[];
  strategy?: Strategy;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is not an object`);
  }
  return Object.fromEntries(Object.entries(value));
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`${label} is not a string`);
  }
  return value;
}

function strings(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} is not an array`);
  }
  return value.map((entry, index) => string(entry, `${label}[${index}]`));
}

function stringRecord(value: unknown, label: string): Record<string, string> {
  const record = object(value, label);
  return Object.fromEntries(
    Object.entries(record).map(([key, entry]) => [key, string(entry, `${label}.${key}`)]),
  );
}

function actionInputs(value: unknown, label: string): Record<string, string> {
  return stringRecord(
    Object.fromEntries(
      Object.entries(object(value, label)).map(([key, entry]) => [
        key,
        typeof entry === "boolean" || typeof entry === "number" ? String(entry) : entry,
      ]),
    ),
    label,
  );
}

function steps(value: unknown, label: string): Step[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} is not an array`);
  }
  return value.map((entry, index) => {
    const step = object(entry, `${label}[${index}]`);
    return {
      continueOnError: step["continue-on-error"],
      id: "id" in step ? string(step.id, `${label}[${index}].id`) : undefined,
      if: "if" in step ? string(step.if, `${label}[${index}].if`) : undefined,
      env: "env" in step ? stringRecord(step.env, `${label}[${index}].env`) : undefined,
      name: "name" in step ? string(step.name, `${label}[${index}].name`) : undefined,
      run: "run" in step ? string(step.run, `${label}[${index}].run`) : undefined,
      shell: "shell" in step ? string(step.shell, `${label}[${index}].shell`) : undefined,
      timeoutMinutes: step["timeout-minutes"],
      uses: "uses" in step ? string(step.uses, `${label}[${index}].uses`) : undefined,
      with: "with" in step ? actionInputs(step.with, `${label}[${index}].with`) : undefined,
      workingDirectory:
        "working-directory" in step
          ? string(step["working-directory"], `${label}[${index}].working-directory`)
          : undefined,
    };
  });
}

function strategy(value: unknown, label: string): Strategy {
  const record = object(value, label);
  const matrix = object(record.matrix, `${label}.matrix`);
  return {
    failFast: record["fail-fast"],
    shards: matrix.shard,
    hosts: matrix.host,
    lanes: matrix.lane,
    exclude: matrix.exclude,
    include: matrix.include,
  };
}

function job(value: unknown, label: string): Job {
  const record = object(value, label);
  return {
    env: "env" in record ? stringRecord(record.env, `${label}.env`) : undefined,
    if: "if" in record ? string(record.if, `${label}.if`) : undefined,
    name: "name" in record ? string(record.name, `${label}.name`) : undefined,
    needs:
      "needs" in record
        ? strings(
            typeof record.needs === "string" ? [record.needs] : record.needs,
            `${label}.needs`,
          )
        : undefined,
    runsOn: "runs-on" in record ? string(record["runs-on"], `${label}.runs-on`) : undefined,
    steps: steps(record.steps, `${label}.steps`),
    strategy: "strategy" in record ? strategy(record.strategy, `${label}.strategy`) : undefined,
  };
}

/** The one command that installs dependencies in a `standalone-bun` row. */
const STANDALONE_BUN_INSTALL = "bun --no-install scripts/setup-bun-deps.ts";

/** Each native row compares its own Claude rebuild with the supplied module. */
const STANDALONE_BUN_CLAUDE = "bun --no-install scripts/prepare-claude-bun.ts --compare";

/** Each `standalone-bun` row rebuilds the Markdown module or verifies the one it was given. */
const STANDALONE_BUN_MARKDOWN =
  "bun --no-install scripts/prepare-markdown-bun.ts ${{ " +
  "(matrix.target == 'x86_64-unknown-linux-gnu' || matrix.target == 'aarch64-apple-darwin') " +
  "&& '--compare' || '--verify' }}";

/** Each `standalone-bun` row rebuilds the terminal runtime, but Windows verifies the one it was given. */
const STANDALONE_BUN_TTY =
  "bun --no-install scripts/prepare-tty-bun.ts ${{ " +
  "matrix.target == 'x86_64-pc-windows-msvc' && '--verify' || '--compare' }}";

/** Each `standalone-bun` row verifies the Ghostty module it was given. */
const STANDALONE_BUN_GHOSTTY = "bun --no-install scripts/verify-ghostty-bun.ts";

/** The isolated native setup and offline executable proof step in every `standalone-bun` row. */
const STANDALONE_BUN_SETUP_PROOF_NAME = "Separate Bun setup and offline executable proof";
const WINDOWS_BUN_SETUP_PROOF = [
  "$packet = Join-Path $env:RUNNER_TEMP 'bun-transfer'",
  "bun --no-install --no-env-file scripts/test-bun-setup.ts --revision $env:GITHUB_SHA --target $env:TARGET --from $packet",
  "exit $LASTEXITCODE",
].join("\n");

/** The step that packs the npm tarballs and verifies them installed, on Linux x64 alone. */
const STANDALONE_BUN_NPM_NAME = "Pack the npm packages with Bun and verify them installed";

/** The verified transfer packet download step for receiving rows of `standalone-bun`. */
const STANDALONE_BUN_TRANSFER_DOWNLOAD_NAME = "Download verified Bun transfer packet";

/** Exact sender commands in `standalone-bun-inputs`, one per receiving packet shape. */
const STANDALONE_BUN_SENDER_MARKDOWN =
  'bash scripts/bun-transfer.sh "$GITHUB_SHA" x86_64-unknown-linux-gnu deno-2.9.6 markdown "$RUNNER_TEMP/bun-markdown"';
const STANDALONE_BUN_SENDER_MARKDOWN_TTY =
  'bash scripts/bun-transfer.sh "$GITHUB_SHA" x86_64-unknown-linux-gnu deno-2.9.6 markdown+tty "$RUNNER_TEMP/bun-markdown-tty"';

/** Exact pinned upload and download actions used by `standalone-bun-inputs` and `standalone-bun`. */
const UPLOAD_ARTIFACT_ACTION = "actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a";
const DOWNLOAD_ARTIFACT_ACTION =
  "actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093";

/** What the `standalone-bun` job runs on each target, and no other Bun job runs. */
const STANDALONE_BUN_SUITES = [
  "scripts/tests/bun-standalone.test.ts",
  "scripts/tests/advisory-lock.test.ts",
  "scripts/tests/bun-session-ownership.test.ts",
  "scripts/tests/bun-sidekick-sessions.test.ts",
];

/** The three sharded runtime jobs, by job ID. */
const RUNTIME_JOBS: Record<string, Runtime> = {
  "test-deno": "deno",
  "test-node": "node",
  "test-bun": "bun",
};

function matrixJob(workflow: Record<string, Job>, id: string): Job {
  const found = workflow[id];
  if (found === undefined) {
    throw new Error(`workflow.jobs.${id} is missing`);
  }
  return found;
}

/** Every index a matrix declares, as declared. */
function shardIndices(job: Job, id: string): number[] {
  const shards = job.strategy?.shards;
  if (!Array.isArray(shards)) {
    throw new Error(`workflow.jobs.${id}.strategy.matrix.shard is not an array`);
  }
  return shards.map((entry, index) => {
    if (typeof entry !== "number") {
      throw new Error(`workflow.jobs.${id}.strategy.matrix.shard[${index}] is not a number`);
    }
    return entry;
  });
}

/** The step that runs the tests, which is the only one a shard argument reaches. */
function testStep(job: Job, id: string): Step {
  const found = job.steps.find((step) => step.name === "Test");
  if (found?.run === undefined) {
    throw new Error(`workflow.jobs.${id} has no Test step`);
  }
  return found;
}

function* rawJobs(file = CI_WORKFLOW): Operation<Record<string, unknown>> {
  const source = yield* readTextFile(file);
  const document = object(matter(`---\n${source}\n---`).data, "workflow");
  return object(document.jobs, "workflow.jobs");
}

function* workflow(file = CI_WORKFLOW): Operation<Record<string, Job>> {
  const jobs = yield* rawJobs(file);
  return Object.fromEntries(
    Object.entries(jobs).map(([id, value]) => [id, job(value, `workflow.jobs.${id}`)]),
  );
}

function green(workflow: Record<string, Job>): Job {
  const job = workflow.green;
  if (job === undefined) {
    throw new Error("workflow.jobs.green is missing");
  }
  return job;
}

function command(job: Job): string {
  if (job.steps.length !== 1) {
    throw new Error("green must have exactly one step");
  }
  const step = job.steps[0];
  if (step === undefined || step.run === undefined) {
    throw new Error("green must have a run step");
  }
  return step.run;
}

function allDependencies(workflow: Record<string, Job>): string[] {
  return Object.keys(workflow)
    .filter((id) => id !== "green")
    .sort();
}

function needsOf(job: Job): string[] {
  if (job.needs === undefined) {
    throw new Error("green.needs is missing");
  }
  return [...job.needs].sort();
}

function results(workflow: Record<string, Job>, result: string): Record<string, string> {
  return Object.fromEntries(allDependencies(workflow).map((dependency) => [dependency, result]));
}

/** The three shapes GitHub delivers this workflow in. */
type Occasion = "push" | "pull-request" | "repair";

/** Every occasion, named once, drawn from the union rather than asserted into it. */
const OCCASIONS: Occasion[] = ["push", "pull-request", "repair"];

const EVENTS: Record<Occasion, { EVENT: string; REPAIR: string }> = {
  push: { EVENT: "push", REPAIR: "false" },
  "pull-request": { EVENT: "pull_request", REPAIR: "false" },
  repair: { EVENT: "pull_request", REPAIR: "true" },
};

function runGreen(
  commandText: string,
  values: Record<string, string | undefined>,
  occasion: Occasion,
  retainedPlan?: string,
): Operation<ProcessResult> {
  return scoped(function* () {
    // A rejected aggregate prints `::error::`, which a CI runner reading this
    // test's own output would raise as an annotation. join() still captures it.
    yield* Stdio.around({ *stdout() {}, *stderr() {} });
    return yield* exec("/bin/bash", {
      arguments: ["-c", commandText],
      env: {
        PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
        ...EVENTS[occasion],
        RESULTS: JSON.stringify(
          Object.fromEntries(
            Object.entries(values).map(([key, result]) => [
              key,
              key === "runtime-plan" && retainedPlan
                ? { result, outputs: { plan: retainedPlan } }
                : { result },
            ]),
          ),
        ),
      },
    }).join();
  });
}

/**
 * Asserts the aggregate's exit and, on a mismatch, reports its captured output
 * escaped, so a printed `::error::` stays data instead of becoming a command.
 */
function expectExit(
  result: ProcessResult,
  exit: "zero" | "nonzero",
  context: Record<string, string> = {},
): void {
  try {
    if (exit === "zero") {
      expect(result.code).toEqual(0);
    } else {
      expect(result.code).not.toEqual(0);
    }
  } catch (error) {
    const received = JSON.stringify({ code: result.code ?? null, signal: result.signal ?? null });
    throw new Error(
      [
        `exit: expected ${exit}, received ${received}`,
        `context: ${JSON.stringify(context)}`,
        `stdout: ${JSON.stringify(result.stdout)}`,
        `stderr: ${JSON.stringify(result.stderr)}`,
      ].join("\n"),
      { cause: error },
    );
  }
}

const STATIC = Object.keys(RUNTIME_JOBS);
const PLANNED = ["runtime-plan", "runtime-results", ...STATIC.map((id) => `${id}-planned`)];
const SHARDS = { deno: 22, node: 14, bun: 14 };

function required(
  workflow: Record<string, Job>,
  occasion: Occasion,
  route: "static" | "planned" = "static",
): Record<string, string> {
  const values = results(workflow, "success");
  for (const id of route === "static" ? PLANNED : STATIC) {
    values[id] = "skipped";
  }
  if (occasion === "push") {
    values["main-green"] = "skipped";
  }
  if (occasion === "pull-request") {
    values.composability = "skipped";
  }
  return values;
}

describe("the CI smoke job", () => {
  /**
   * The smoke job builds its binary by running the README's own Build target,
   * which is the point: a documented build that stopped working stops a
   * required check.
   *
   * Preparing the checkout is the installation owner's job. Under the root
   * `nodeModulesDir: "auto"`, the *first* `deno task xmd` to run initializes
   * `node_modules` itself — before any README block executes — so a job that
   * reached a source-CLI invocation first would install as a side effect of
   * running documentation, and would credit the README with work already done
   * for it. Hence the ordering, and hence "the first one": a later `xmd` step
   * added above the build would reintroduce exactly that.
   */
  it("prepares lint before pnpm and runs Claude's real compiled smoke", function* () {
    const parsed = yield* workflow();
    const lint = parsed.lint;
    if (!lint) {
      throw new Error("lint job missing");
    }
    const runs = lint.steps.map((step) => step.run ?? "");
    expect(runs.indexOf("deno task deps")).toBeLessThan(runs.indexOf("pnpm install"));
    expect(lint.steps.some((step) => step.uses?.startsWith("denoland/setup-deno@"))).toBe(true);
    const smoke = parsed.smoke;
    if (!smoke) {
      throw new Error("smoke job missing");
    }
    expect(
      smoke.steps.some(
        (step) =>
          step.run === "deno run --allow-all --frozen scripts/smoke-claude-adapter.ts dist/xmd",
      ),
    ).toBe(true);
  });

  it("prepares the checkout before its first source-CLI invocation", function* () {
    const smoke = (yield* workflow()).smoke;
    if (smoke === undefined) {
      throw new Error("workflow.jobs.smoke is missing");
    }

    const commands = smoke.steps.map((step) => step.run ?? "");
    const prepares = commands.findIndex((run) => run.includes("deno task setup"));
    const sourceCli = commands.findIndex((run) => run.includes("deno task xmd"));

    expect(prepares).toBeGreaterThanOrEqual(0);
    expect(sourceCli).toBeGreaterThanOrEqual(0);
    expect(prepares).toBeLessThan(sourceCli);
    // And that first source-CLI invocation is the documented build.
    expect(commands[sourceCli]).toContain("README.md#Build");
  });

  /**
   * Each of these proves something about the compiled binary that no source
   * run can: a requirement satisfied only if `deno compile` kept what the requirement is
   * about. A script removed from the job is a proof silently withdrawn, so the
   * job is held to naming them.
   */
  it("runs every compiled-binary smoke script", function* () {
    const smoke = (yield* workflow()).smoke;
    if (smoke === undefined) {
      throw new Error("workflow.jobs.smoke is missing");
    }

    const commands = smoke.steps.map((step) => step.run ?? "").join("\n");
    for (const script of [
      "scripts/smoke-foreground.ts",
      "scripts/smoke-loaded-copy.ts",
      "scripts/smoke-fetch.ts",
      "scripts/smoke-run-composition.ts",
      "scripts/smoke-documentation.ts",
    ]) {
      expect(commands).toContain(script);
    }
  });

  it("runs each compiled-only suite after building dist/xmd", function* () {
    const smoke = (yield* workflow()).smoke;
    if (smoke === undefined) {
      throw new Error("workflow.jobs.smoke is missing");
    }

    expect(smoke.if).toBeUndefined();
    const build = smoke.steps.findIndex((step) => step.run === "deno task xmd run README.md#Build");
    expect(build).toBeGreaterThanOrEqual(0);
    // The release rehearsal supplies the previous executable and the Bun candidate.
    const retained = "scripts/tests/bun-retained-release.test.ts";
    const source = yield* readTextFile(
      new URL(".github/workflows/bun-release-rehearsal.yml", ROOT),
    );
    const rehearsal = object(matter(`---\n${source}\n---`).data, "rehearsal");
    const candidate = object(object(rehearsal.jobs, "jobs").candidate, "candidate");
    if (!Array.isArray(candidate.steps)) {
      throw new Error("Missing release rehearsal steps");
    }
    const runs = candidate.steps.map((entry) => object(entry, "candidate step").run);
    expect(
      runs.filter(
        (run) =>
          typeof run === "string" &&
          run.split("\n").some((line) => line.trim() === `bun test --timeout=300000 ${retained}`),
      ),
    ).toHaveLength(1);
    expect(COMPILED_BINARY).toHaveLength(7);
    for (const { path } of COMPILED_BINARY) {
      const command = `deno test --reporter=dot --allow-all --frozen ${path}`;
      const matches = smoke.steps
        .map((step, index) => ({ step, index }))
        .filter(({ step }) => step.run === command);
      expect(matches).toHaveLength(1);
      expect(matches[0]?.index).toBeGreaterThan(build);
      expect(matches[0]?.step.if).toBeUndefined();
    }
  });

  /**
   * The documentation probe is the one smoke script a release runs too, against
   * each candidate it builds and before that candidate is kept. Here it runs on
   * every pull request, so a dropped `--include` fails a branch rather than a
   * tag — and the two cannot become different probes, because there is one
   * script.
   */
  it("runs the same documentation probe the release gate runs", function* () {
    const smoke = (yield* workflow()).smoke;
    if (smoke === undefined) {
      throw new Error("workflow.jobs.smoke is missing");
    }

    const release = (yield* readTextFile(RELEASE_BUILD_WORKFLOW))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");

    expect(release).toContain("scripts/smoke-documentation.ts");
    // Against the binary the README's Build target produced, which is the one
    // this job has: no argument, so the script's own default names it.
    expect(smoke.steps.some((step) => step.run?.trim() === SMOKE_DOCUMENTATION)).toBe(true);
  });
});

describe("failed test journals", () => {
  const JOURNAL_JOBS: Record<string, string> = {
    "test-deno": "test-journals-deno-${{ matrix.shard }}-attempt-${{ github.run_attempt }}",
    "test-node": "test-journals-node-${{ matrix.shard }}-attempt-${{ github.run_attempt }}",
    "test-bun": "test-journals-bun-${{ matrix.shard }}-attempt-${{ github.run_attempt }}",
    smoke: "test-journals-smoke-attempt-${{ github.run_attempt }}",
  };

  /**
   * `xmd test` saves a failed execution's journal beneath XMD_TEST_ARTIFACTS,
   * and a test that launches the CLI does so from directories of its own. A
   * job-wide absolute root is what every one of those processes inherits, and
   * the upload is the last step so a failed command before it still has its
   * journals collected.
   */
  it("uploads the journals each runtime shard and compiled smoke saves after failure", function* () {
    const jobs = yield* workflow();
    const names = new Set<string>();
    for (const [id, name] of Object.entries(JOURNAL_JOBS)) {
      const selected = matrixJob(jobs, id);
      const root = selected.env?.XMD_TEST_ARTIFACTS;
      expect(root).toBe("${{ github.workspace }}/.xmd/test-artifacts");
      const upload = selected.steps.at(-1);
      expect(upload?.uses).toBe("actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a");
      expect(upload?.if).toBe("${{ failure() || cancelled() }}");
      expect(upload?.with?.path).toBe("${{ env.XMD_TEST_ARTIFACTS }}");
      expect(upload?.with?.["if-no-files-found"]).toBe("ignore");
      expect(upload?.with?.name).toBe(name);
      names.add(upload?.with?.name ?? "");
      const tests = selected.steps.findIndex((step) => step.name === "Test");
      if (id !== "smoke") {
        expect(tests).toBeGreaterThan(-1);
        expect(tests).toBeLessThan(selected.steps.length - 1);
      }
    }
    expect(names.size).toBe(Object.keys(JOURNAL_JOBS).length);
  });

  it("runs the compiled test-diagnostics regression after the binary is built", function* () {
    const smoke = matrixJob(yield* workflow(), "smoke");
    const runs = smoke.steps.map((step) => step.run ?? "");
    const build = runs.findIndex((run) => run.includes("README.md#Build"));
    const diagnostics = runs.findIndex((run) =>
      run.includes("scripts/tests/test-diagnostics-compiled.test.ts"),
    );
    expect(build).toBeGreaterThan(-1);
    expect(diagnostics).toBeGreaterThan(build);
  });
});

describe("the sharded runtime jobs", () => {
  it("requires each hosted name exactly once across pages when the verifier reruns", function* () {
    const verifier = matrixJob(yield* workflow(), "runtime-results");
    const step = verifier.steps[1];
    expect(step?.if).toBe("github.run_attempt != '1'");
    const directory = yield* useTempDirectory("ci-replacements-");
    const rows = Object.entries(SHARDS).flatMap(([runtime, n]) =>
      Array.from({ length: n }, (_, i) => ({
        name: `test-${runtime} (${i + 1}/${n})`,
        status: "completed",
        conclusion: "success",
      })),
    );
    const [first, ...rest] = rows;
    const skipped = { ...first, conclusion: "skipped" };
    const live = { ...first, status: "in_progress", conclusion: null };
    const run = (jobs: unknown[], readable = true) =>
      runStep(
        string(step?.run, "hosted replacements"),
        directory,
        {
          GITHUB_REPOSITORY: "taras/executable.md",
          GITHUB_RUN_ID: "42",
          GITHUB_RUN_ATTEMPT: "2",
          PAGES: !readable
            ? "unreadable"
            : JSON.stringify({ jobs: jobs.slice(0, 25) }) +
              "\n" +
              JSON.stringify({ jobs: jobs.slice(25) }),
        },
        {
          gh: `test "$*" = "api --paginate repos/taras/executable.md/actions/runs/42/attempts/2/jobs?per_page=100" || exit 1
printf '%s\\n' "$PAGES"`,
          sleep: "exit 0",
        },
      );
    expectExit(
      (yield* run([
        ...rest,
        live,
        skipped,
        { ...first, name: "runtime-plan" },
        { ...skipped, name: "test-bun-planned (matrix.shard/14)" },
      ])).result,
      "zero",
    );
    expectExit((yield* run(rows)).result, "zero");
    expectExit((yield* run(rows, false)).result, "nonzero");
    for (const jobs of [
      rest,
      [...rest, skipped],
      [...rest, { ...first, conclusion: "failure" }],
      [...rows, live],
      [...rows, { ...first, name: "test-bun (15/14)" }],
    ]) {
      expectExit((yield* run(jobs)).result, "nonzero");
    }
  });

  it("waits only for this SHA, owner, run and attempt and bounds unanswered polls", function* () {
    const step = matrixJob(yield* workflow(), "runtime-results").steps[2];
    expect(step?.if).toBe("matrix.private_ci");
    expect(step?.timeoutMinutes).toBe(300);
    const directory = yield* useTempDirectory("ci-private-");
    const polls = join(directory, "polls");
    const success = { context: "xmd-runtime/42/1", creator: { id: 74687 }, state: "success" };
    function* check(
      status: unknown,
      expected: "zero" | "nonzero",
      count: number,
      pending = false,
    ): Operation<void> {
      yield* writeTextFile(polls, "");
      const { result } = yield* runStep(
        string(step?.run, "private results"),
        directory,
        {
          GITHUB_REPOSITORY: "taras/executable.md",
          GITHUB_RUN_ID: "42",
          GITHUB_RUN_ATTEMPT: "1",
          GITHUB_SHA: "abc",
          STATUS: JSON.stringify([status]),
          PENDING: pending ? JSON.stringify([{ ...success, state: "pending" }]) : "",
        },
        {
          gh: `test "$*" = "api repos/taras/executable.md/commits/abc/statuses?per_page=100" || exit 1
echo poll >> polls
if [ -n "$PENDING" ] && [ "$(wc -l < polls)" -le 10 ]; then echo "$PENDING"; else echo "$STATUS"; fi`,
          sleep: "exit 0",
        },
      );
      expectExit(result, expected);
      expect((yield* readTextFile(polls)).trim().split("\n")).toHaveLength(count);
    }
    yield* check(success, "zero", 1);
    yield* check(success, "zero", 11, true);
    for (const state of ["failure", "error"]) {
      yield* check({ ...success, state }, "nonzero", 1);
    }
    yield* check({ ...success, creator: { id: 1 } }, "nonzero", 10);
    yield* check({ ...success, context: "xmd-runtime/42/2" }, "nonzero", 10);
  });

  it("schedules full static matrices exactly when planning is ineligible", function* () {
    const jobs = yield* rawJobs();
    const planner = object(jobs["runtime-plan"], "runtime-plan");
    const verifier = object(jobs["runtime-results"], "runtime-results");
    const normalize = (value: unknown) => string(value, "condition").replace(/\s+/g, " ").trim();
    const predicate = normalize(planner.if);
    expect(predicate).toEqual(
      "${{ github.run_attempt == '1' && vars.XMD_LOCAL_CI == 'true' && " +
        "vars.XMD_LOCAL_SHARDS != '' && github.repository_id == '1175970750' && " +
        "github.actor_id == '74687' && " +
        "((github.event_name == 'push' && github.ref == 'refs/heads/main') || " +
        "(github.event_name == 'pull_request' && github.base_ref == 'main' && " +
        "github.event.pull_request.head.repo.id == 1175970750 && " +
        "github.event.pull_request.user.id == 74687)) }}",
    );
    expect(planner.needs).toBeUndefined();
    expect(planner["runs-on"]).toBe("ubuntu-latest");
    expect(planner.permissions).toEqual({ "pull-requests": "read" });
    expect(planner.outputs).toEqual({ plan: "${{ steps.plan.outputs.plan }}" });
    const plan = steps(planner.steps, "planner");
    expect(plan).toHaveLength(1);
    expect(plan[0]?.id).toBe("plan");
    expect(plan[0]?.env).toEqual({
      SELECTION: "${{ vars.XMD_LOCAL_SHARDS }}",
      PR_NUMBER: "${{ github.event.pull_request.number }}",
      GH_TOKEN: "${{ github.token }}",
    });
    const privateAxis =
      "${{ fromJSON(github.run_attempt == '1' && fromJSON(needs.runtime-plan.outputs.plan).local_jobs != '' && '[true]' || '[false]') }}";
    expect(verifier.needs).toEqual(["runtime-plan"]);
    expect(verifier.if).toBeUndefined();
    expect(verifier["runs-on"]).toBe("ubuntu-latest");
    expect(verifier.permissions).toEqual({ actions: "read", statuses: "read" });
    expect(verifier.name).toEqual(
      "${{ matrix.private_ci && format('Verify private runtime shards for {0} {1}', github.sha, fromJSON(needs.runtime-plan.outputs.plan).local_jobs) || 'Hosted runtime shards' }}",
    );
    const matrix = object(object(verifier.strategy, "verifier strategy").matrix, "verifier matrix");
    expect(Object.keys(matrix)).toEqual(["private_ci"]);
    expect(normalize(matrix.private_ci)).toBe(privateAxis);

    for (const [id, runtime] of Object.entries(RUNTIME_JOBS)) {
      const direct = object(jobs[id], id);
      const planned = object(jobs[`${id}-planned`], `${id}-planned`);
      expect(normalize(direct.if)).toBe("${{ !(" + predicate.slice(4, -3) + ") }}");
      expect(direct.needs).toBeUndefined();
      expect(direct["runs-on"]).toBe("ubuntu-latest");
      expect(JSON.stringify(direct)).not.toContain("runtime-plan");
      expect(planned.if).toBeUndefined();
      expect(planned.needs).toEqual(["runtime-plan"]);
      const directStrategy = object(direct.strategy, id);
      const shard = Array.from({ length: SHARDS[runtime] }, (_, i) => i + 1);
      expect(directStrategy.matrix).toEqual({ shard });
      const paired = object(planned.strategy, id);
      const axes = object(paired.matrix, id);
      expect(normalize(axes.private_ci)).toBe(privateAxis);
      expect(axes.exclude).toBe(
        "${{ github.run_attempt == '1' && fromJSON(needs.runtime-plan.outputs.plan)." +
          runtime +
          " || fromJSON('[]') }}",
      );
      delete direct.if;
      delete planned.needs;
      delete axes.private_ci;
      delete axes.exclude;
      expect({ ...planned, strategy: { ...paired, matrix: axes } }).toEqual(direct);
    }
  });

  it("partitions all 50 keys once and falls back to full hosting on invalid input or an unsafe base", function* () {
    const planner = matrixJob(yield* workflow(), "runtime-plan").steps[0];
    const directory = yield* useTempDirectory("ci-runtime-plan-");
    const output = join(directory, "output");
    const keys = Object.entries(SHARDS).flatMap(([runtime, n]) =>
      Array.from({ length: n }, (_, i) => `${runtime}-${i + 1}`),
    );
    function* check(
      selection: string,
      expected: string[],
      base = "main",
      event = "pull_request",
    ): Operation<void> {
      yield* writeTextFile(output, "");
      const { result } = yield* runStep(
        string(planner?.run, "plan"),
        directory,
        {
          SELECTION: selection,
          GITHUB_EVENT_NAME: event,
          GITHUB_REPOSITORY: "taras/executable.md",
          PR_NUMBER: "42",
          BASE: base,
          GITHUB_OUTPUT: output,
        },
        {
          gh: `test "$*" = "api repos/taras/executable.md/pulls/42 --jq .base.ref" || exit 1
if [ "$BASE" = denied ]; then echo main; exit 1; fi
echo "$BASE"`,
        },
      );
      expectExit(result, "zero", { selection, base });
      const line = yield* readTextFile(output);
      expect(line.startsWith("plan=")).toBe(true);
      const plan = object(JSON.parse(line.slice(5)), "plan");
      expect(plan.local_jobs).toBe(expected.toSorted().join(","));
      const hosted: string[] = [];
      for (const [runtime, count] of Object.entries(SHARDS)) {
        const omissions: { shard: number }[] = [];
        for (let shard = 1; shard <= count; shard++) {
          const key = `${runtime}-${shard}`;
          if (expected.includes(key)) {
            omissions.push({ shard });
          } else {
            hosted.push(key);
          }
        }
        expect(plan[runtime]).toEqual(omissions);
      }
      const selected = string(plan.local_jobs, "local_jobs").split(",").filter(Boolean);
      expect([...hosted, ...selected].toSorted()).toEqual(keys.toSorted());
      expect([...hosted, ...selected].filter((key) => key === "bun-1")).toHaveLength(1);
    }
    for (const key of keys) {
      yield* check(key, [key]);
    }
    yield* check("bun-2,node-1,bun-1,deno-1", ["bun-1", "bun-2", "deno-1", "node-1"]);
    const mixed = ["bun-2", "node-1", "bun-1", "deno-22"];
    yield* check(mixed.join(","), mixed);
    yield* check("node-1", ["node-1"], "denied", "push");
    for (const base of ["prerequisite", "", "denied"]) {
      yield* check("node-1", [], base);
    }
    for (const bad of [
      "all",
      "node-1,node-1",
      "node-1,bun-0",
      "bun-15",
      "node-15",
      "deno-23",
      "deno-01",
      "bun-1, node-1",
      "bun-1,",
      "node-1,node-2,node-3,node-4,node-5",
    ]) {
      yield* check(bad, []);
    }
  });

  it("keeps the three job IDs and makes each a fail-fast: false matrix", function* () {
    const parsed = yield* workflow();

    for (const id of Object.keys(RUNTIME_JOBS)) {
      const job = matrixJob(parsed, id);
      expect({ id, failFast: job.strategy?.failFast }).toEqual({ id, failFast: false });
      expect({ id, indices: shardIndices(job, id).length }).not.toEqual({ id, indices: 0 });
    }
  });

  it("declares each index once, and every index in one through the count", function* () {
    const parsed = yield* workflow();

    for (const id of Object.keys(RUNTIME_JOBS)) {
      const indices = shardIndices(matrixJob(parsed, id), id);

      expect({ id, indices }).toEqual({
        id,
        indices: Array.from({ length: indices.length }, (_, offset) => offset + 1),
      });
      expect({ id, distinct: new Set(indices).size }).toEqual({ id, distinct: indices.length });
    }
  });

  it("shows and invokes the same index out of the same count", function* () {
    const parsed = yield* workflow();

    for (const [id, runtime] of Object.entries(RUNTIME_JOBS)) {
      const job = matrixJob(parsed, id);
      const count = shardIndices(job, id).length;
      const selection = "${{ matrix.shard }}/" + count;

      expect({ id, name: job.name }).toEqual({ id, name: `${id} (${selection})` });
      const run = testStep(job, id).run ?? "";
      expect({ id, invokes: run.includes(selection) }).toEqual({ id, invokes: true });
      expect({ id, names: run.includes(runtime) }).toEqual({ id, names: true });
    }
  });

  /** A shard argument anywhere else would make a preparation step shard-specific. */
  it("gives the shard to the Test step and to nothing else", function* () {
    const parsed = yield* workflow();

    for (const id of Object.keys(RUNTIME_JOBS)) {
      const job = matrixJob(parsed, id);
      for (const step of job.steps) {
        expect({ id, step: step.name, sharded: (step.run ?? "").includes("matrix.shard") }).toEqual(
          { id, step: step.name, sharded: step.name === "Test" },
        );
      }
    }
  });

  /**
   * Every step above `Test` is what makes the runtime able to run at all. A
   * matrix that dropped one would still report six green shards.
   */
  it("keeps each runtime's own preparation, in order", function* () {
    const parsed = yield* workflow();
    const required: Record<string, string[]> = {
      "test-deno": ["deno task deps", "deno task check"],
      "test-node": ["deno task deps", "pnpm install"],
      "test-bun": ["deno task deps", "bun install"],
    };

    for (const [id, commands] of Object.entries(required)) {
      const job = matrixJob(parsed, id);
      const runs = job.steps.map((step) => step.run ?? "");
      const test = runs.findIndex((run) => run.includes("matrix.shard"));

      let previous = -1;
      for (const command of commands) {
        const at = runs.findIndex((run) => run.includes(command));
        expect({ id, command, found: at >= 0 }).toEqual({ id, command, found: true });
        expect({ id, command, afterPrevious: at > previous }).toEqual({
          id,
          command,
          afterPrevious: true,
        });
        expect({ id, command, beforeTest: at < test }).toEqual({ id, command, beforeTest: true });
        previous = at;
      }
    }
  });

  it("provides the real Deno lock host before Bun tests", function* () {
    const parsed = yield* workflow();
    const bun = matrixJob(parsed, "test-bun");
    const node = matrixJob(parsed, "test-node");
    const deno = bun.steps.findIndex((step) => step.uses?.startsWith("denoland/setup-deno@"));
    const install = bun.steps.findIndex((step) => step.run === "bun install");
    const nodeDeno = node.steps.find((step) => step.uses?.startsWith("denoland/setup-deno@"));
    expect(deno).toBeGreaterThanOrEqual(0);
    expect(deno).toBeLessThan(install);
    expect(bun.steps[deno]?.uses).toBe(
      "denoland/setup-deno@e95548e56dfa95d4e1a28d6f422fafe75c4c26fb",
    );
    expect(bun.steps[deno]?.uses).toBe(nodeDeno?.uses);
    expect(bun.steps[deno]?.with?.["deno-version"]).toBe("v2.9.6");
    expect(bun.steps[deno]?.with).toEqual(nodeDeno?.with);
  });

  it("runs the Bun worker smoke on exactly one required shard on both events", function* () {
    const parsed = yield* workflow();
    const bun = matrixJob(parsed, "test-bun");
    const command = "bun run packages/cli/src/bun.ts test smoke-test/test-agent/README.md --raw";
    const matches = Object.entries(parsed).flatMap(([id, job]) =>
      job.steps.filter((step) => step.run === command).map((step) => ({ id, if: step.if })),
    );

    expect(matches).toEqual([
      { id: "test-bun", if: "matrix.shard == 1" },
      { id: "test-bun-planned", if: "matrix.shard == 1" },
    ]);
    expect(bun.strategy?.shards).toContain(1);
    expect(green(parsed).needs).toContain("test-bun-planned");
    expect(green(parsed).needs).toContain("runtime-results");
    expect(green(parsed).needs).toContain("test-bun");
  });

  /** No escape hatch: a red shard has to be able to redden the job. */
  it("gives no shard a way to continue on error", function* () {
    const source = yield* readTextFile(CI_WORKFLOW);

    expect(source).not.toContain("continue-on-error");
  });

  /**
   * Exactly one required job runs the `tsconfig.node.json` typecheck, outside
   * the runtime matrices.
   */
  it("typechecks the tsconfig.node.json graph once, in the required lint job", function* () {
    const parsed = yield* workflow();
    const checks = Object.entries(parsed).flatMap(([id, { steps }]) =>
      steps
        .filter(({ run }) => /\btsc\b.*tsconfig\.node\.json/.test(run ?? ""))
        .map(({ name, run }) => ({ id, name, run })),
    );

    expect(checks).toEqual([{ id: "lint", name: "Typecheck", run: TYPECHECK_NODE_GRAPH }]);
    expect(parsed.lint?.if).toBeUndefined();
    expect(green(parsed).needs).toContain("lint");
  });

  it("checks the publish workflow's freshness once, under Bun, in the lint job", function* () {
    const parsed = yield* workflow();
    const checks = Object.entries(parsed).flatMap(([id, { steps }]) =>
      steps
        .filter(({ run }) => /gen[:-]publish-workflow/.test(run ?? ""))
        .map(({ name, run }) => ({ id, name, run })),
    );

    expect(checks).toEqual([
      {
        id: "lint",
        name: "Publish workflow is generated from manifests",
        run: PUBLISH_FRESHNESS,
      },
    ]);
    const steps = parsed.lint?.steps ?? [];
    expect(steps.findIndex(({ run }) => run === CONFIRM_BUN)).toBeLessThan(
      steps.findIndex(({ run }) => run === PUBLISH_FRESHNESS),
    );
    expect(parsed.lint?.if).toBeUndefined();
    expect(green(parsed).needs).toContain("lint");
  });

  /**
   * That typecheck's scope, which is the only place `lib: ES2022` is enforced.
   *
   * Deno's lib is newer than the one `tsconfig.node.json` pins, so a call like
   * `toSorted` compiles under Deno and fails under Node. That typecheck is
   * what catches it — but only for the files its `include` reaches, and a
   * package missing from that list is checked by nothing at all.
   *
   * Nothing else notices the omission: shard discovery walks the workspace
   * rather than the tsconfig, so an unchecked package still *executes* under
   * Node and its shards stay green. That is how `packages/git` stayed
   * unchecked until an ES2023 call happened to be written in it.
   *
   * So the list is asserted against the filesystem rather than against itself:
   * adding a package is what must fail here, not remembering to add it.
   */
  it("typechecks every workspace package under Node", function* () {
    const text = yield* readTextFile(new URL("tsconfig.node.json", ROOT));
    // Through TypeScript's own reader: the file carries `//` comments, so
    // `JSON.parse` would refuse it and a hand-rolled stripper would be one
    // more thing that can quietly be wrong.
    const parsed = ts.parseConfigFileTextToJson("tsconfig.node.json", text);
    expect(parsed.error).toBeUndefined();
    const config = object(parsed.config, "tsconfig.node.json");
    const globs = strings(config.include, "tsconfig.node.json include");

    // Every workspace package on disk, which is the thing that grows.
    //
    // Both manifests, because a member declares whichever it needs:
    // `test-support` is internal and ships only `package.json`, while the
    // published packages carry `deno.json` too. Looking for one of them would
    // leave the other kind of member permanently unexamined — the same shape
    // of blind spot this case exists to close.
    const manifests = yield* glob({
      root: fileURLToPath(ROOT),
      patterns: ["packages/*/deno.json", "packages/*/package.json"],
    });
    const members = [
      ...new Set(
        manifests
          .map((entry) => /packages[/\\]([^/\\]+)[/\\][^/\\]+$/.exec(entry.path)?.[1])
          .filter((name): name is string => name !== undefined),
      ),
    ].sort();

    // The scan has to be looking at something. An empty members list, or an
    // empty include, would satisfy the comparison below every time.
    expect(globs.length).toBeGreaterThan(5);
    expect(members.length).toBeGreaterThan(5);
    // And it has to be looking at the right things: a published
    // package, and the member that only `package.json` finds.
    expect(members).toContain("git");
    expect(members).toContain("test-support");

    const missing = members.filter((name) => !globs.includes(`packages/${name}/**/*.ts`));
    expect(missing).toEqual([]);
  });
});

/** The step that refuses a Bun other than the pinned one. */
const CONFIRM_BUN = 'test "$(bun --version)" = "1.5.0"';

/** The one check of the `tsconfig.node.json` source and test graph. */
const TYPECHECK_NODE_GRAPH =
  "bun --no-install --no-env-file node_modules/typescript/bin/tsc --project tsconfig.node.json --noEmit";

/** Regenerates the publish workflow and fails on any difference from the committed file. */
const PUBLISH_FRESHNESS = `bun --no-install --no-env-file packages/cli/src/bun.ts run scripts/gen-publish-workflow.md
git diff --exit-code .github/workflows/publish-packages.yml \\
  || { echo "::error::publish-packages.yml is out of date — run 'deno task gen:publish-workflow' and commit the result"; exit 1; }
`;

/**
 * Bun 1.5.0 is the first version that lets the entrypoint answer an eval
 * block's imports. A pin says what a job asked for, so each job also confirms
 * what it runs. `standalone-bun` confirms its host in the same command, which
 * its own suite below holds it to.
 */
describe("the Bun each CI job provisions", () => {
  it("is the pinned version, set up once and unconditionally, in exactly nine jobs", function* () {
    const provisioned = Object.entries(yield* workflow()).flatMap(([id, { steps }]) =>
      steps.filter((step) => step.uses?.includes("setup-bun")).map((step) => ({ id, setup: step })),
    );

    expect(provisioned.map(({ id }) => id).sort()).toEqual([
      "composability",
      "filesystem-contract",
      "lint",
      "repl-bench",
      "standalone-bun",
      "test-bun",
      "test-bun-planned",
      "test-deno",
      "test-deno-planned",
    ]);
    for (const { id, setup } of provisioned) {
      expect({ id, setup }).toEqual({
        id,
        setup: {
          uses: "oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6",
          with: { "bun-version": "1.5.0" },
        },
      });
    }
  });

  it("is confirmed between a job's last preparation and its first Bun consumer", function* () {
    const parsed = yield* workflow();
    const around: Record<string, { prepares: string; consumes: string }> = {
      "test-deno": {
        prepares: "deno task check",
        consumes: "scripts/runtime-tests.ts deno",
      },
      "filesystem-contract": { prepares: "bun install", consumes: "bun test " },
      composability: { prepares: "deno task deps", consumes: "deno task verify:clean" },
      "test-bun": { prepares: "bun install", consumes: "bun run test:bun" },
      lint: { prepares: "pnpm install", consumes: TYPECHECK_NODE_GRAPH },
    };

    for (const [id, { prepares, consumes }] of Object.entries(around)) {
      const { steps } = matrixJob(parsed, id);
      const at = (text: string) => steps.findIndex((step) => step.run?.includes(text));
      const confirmed = steps.findIndex((step) => step.run === CONFIRM_BUN);

      expect({ id, prepared: at(prepares), confirmed, consumed: at(consumes) }).toEqual({
        id,
        prepared: confirmed - 1,
        confirmed,
        consumed: confirmed + 1,
      });
      expect(steps.findIndex((step) => step.uses?.includes("setup-bun"))).toBeLessThan(
        at(prepares),
      );
      expect({ id, confirm: steps[confirmed] }).toEqual({
        id,
        confirm: { name: "Confirm the pinned Bun", run: CONFIRM_BUN },
      });
      // A status function would run a command after the confirmation failed.
      for (const step of steps.slice(confirmed + 1).filter(({ run }) => run !== undefined)) {
        expect(step.if ?? "").not.toMatch(/\b(always|cancelled|failure)\(/);
      }
    }
  });
});

/**
 * The standalone Bun executable, on the machine each release target runs on.
 *
 * `filesystem-contract-workflow.test.ts` holds each runner of that job to its
 * target's platform, so this job is held to those pairs rather than to a second
 * list of what each runner is.
 */
describe("the standalone Bun job", () => {
  const JOB = "standalone-bun";

  function rows(job: Job, id: string): Record<string, string>[] {
    const include = job.strategy?.include;
    if (!Array.isArray(include)) {
      throw new Error(`workflow.jobs.${id}.strategy.matrix.include is not an array`);
    }
    return include.map((row, index) => stringRecord(row, `${id} include[${index}]`));
  }

  it("covers every release target, each on its own native runner", function* () {
    const parsed = yield* workflow();
    const standalone = matrixJob(parsed, JOB);
    const covered = rows(standalone, JOB);

    expect(covered.map((row) => row.target).sort()).toEqual(Object.keys(RELEASE_TARGETS).sort());
    expect(covered).toHaveLength(5);
    expect(covered).toEqual(rows(matrixJob(parsed, "filesystem-contract"), "filesystem-contract"));
    expect(standalone.runsOn).toBe("${{ matrix.runner }}");
    expect(standalone.strategy?.failFast).toBe(false);
    expect(standalone.if).toBeUndefined();
  });

  it("refuses another host or Bun before it runs anything, and hides no failure", function* () {
    const { steps } = matrixJob(yield* workflow(), JOB);
    expect(
      steps
        .filter((step) => step.uses?.startsWith("oven-sh/setup-bun@"))
        .map((step) => step.with?.["bun-version"]),
    ).toEqual(["1.5.0"]);

    const runs = steps.flatMap((step) => (step.run === undefined ? [] : [step]));
    const separateCheckouts = runs.slice(-3);
    expect(runs.map((step) => step.run)).toEqual([
      "git config --global core.autocrlf false",
      STANDALONE_BUN_INSTALL,
      "bun scripts/record-bun-host.ts ${{ matrix.target }} 1.5.0",
      STANDALONE_BUN_CLAUDE,
      STANDALONE_BUN_MARKDOWN,
      STANDALONE_BUN_TTY,
      STANDALONE_BUN_GHOSTTY,
      ...STANDALONE_BUN_SUITES.map((path) => `bun test --timeout=300000 ./${path}`),
      ...separateCheckouts.map((step) => step.run),
    ]);
    expect(separateCheckouts.map((step) => step.name)).toEqual([
      STANDALONE_BUN_SETUP_PROOF_NAME,
      `${STANDALONE_BUN_SETUP_PROOF_NAME} on Windows`,
      STANDALONE_BUN_NPM_NAME,
    ]);
    // Neither a preparation check's failure nor one suite's hides the results after
    // it. Only the suite that needs a POSIX terminal and the npm tarballs, which
    // are the same everywhere, are left out of any row.
    const reached = "!cancelled() && steps.host.outcome == 'success'";
    expect(runs.map((step) => step.if)).toEqual([
      ...Array.from({ length: 4 }, () => undefined),
      ...Array.from({ length: 6 }, () => `\${{ ${reached} }}`),
      `\${{ ${reached} && runner.os != 'Windows' }}`,
      `\${{ ${reached} && runner.os != 'Windows' }}`,
      `\${{ ${reached} && runner.os == 'Windows' }}`,
      `\${{ ${reached} && matrix.target == 'x86_64-unknown-linux-gnu' }}`,
    ]);
    // The Windows image would otherwise rewrite the Markdown the build embeds.
    expect(steps[0]?.run).toBe("git config --global core.autocrlf false");
  });

  /**
   * The Deno-built executable people already have is met during release
   * rehearsal, on every native target, without downloading it on each PR.
   */
  it("requires session ownership against the published Deno build on every target", function* () {
    const parsed = yield* workflow();
    const rehearsal = yield* workflow(RELEASE_BUILD_WORKFLOW);
    const candidate = matrixJob(rehearsal, "candidate");
    const suite = "scripts/tests/bun-previous-release-ownership.test.ts";
    const running = Object.entries(parsed).flatMap(([id, { steps }]) =>
      steps.filter((step) => step.run?.includes(suite)).map((step) => ({ id, step })),
    );
    expect(running).toEqual([]);
    const rehearsalSteps = candidate.steps.filter((step) => step.run?.includes(suite));
    expect(rehearsalSteps).toHaveLength(1);
    const [step] = rehearsalSteps;

    expect(step?.run).toBe(`bun test --timeout=300000 ./${suite}`);
    expect(step?.env).toEqual({
      XMD_REHEARSAL_CANDIDATE: "${{ runner.temp }}/rehearsal-native/${{ matrix.artifact }}",
    });
    expect(step?.if).toBeUndefined();
    expect(step?.continueOnError).toBeUndefined();
    expect(candidate.if).toBeUndefined();
    expect(
      candidate.steps.findIndex((one) => one.name === "Prepare and build the candidate"),
    ).toBeLessThan(candidate.steps.indexOf(step!));

    const targets = rows(candidate, "candidate").map((row) => row.target);
    expect(Object.keys(DENO_BUILT_ASSETS).sort()).toEqual([...targets].sort());
    const digests = Object.values(DENO_BUILT_ASSETS).map((asset) => asset.sha256);
    expect(digests.every((digest) => /^[0-9a-f]{64}$/.test(digest))).toBe(true);
    expect(new Set(digests).size).toBe(targets.length);
    const sizes = Object.values(DENO_BUILT_ASSETS).map((asset) => asset.bytes);
    expect(sizes.every((bytes) => Number.isSafeInteger(bytes) && bytes > 0)).toBe(true);
  });

  /**
   * Runs the npm step's own shell text over a real repository whose `HEAD` has
   * moved past the revision under test, with a `bun` that records where it ran
   * and what it was given, and exits 17 on the script named by `failing`.
   */
  function* runNpmStep(
    step: Step,
    failing = "none",
  ): Operation<{ code: number | undefined; calls: string[] }> {
    const temp = yield* useTempDirectory("ci-bun-npm-");
    const source = join(temp, "source");
    const bin = join(temp, "bin");
    const record = join(temp, "calls");
    const manifest = join(source, "packages/cli/package.json");
    const env = {
      PATH: `${bin}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`,
      HOME: temp,
      GIT_CONFIG_NOSYSTEM: "1",
    };
    function* git(...args: string[]): Operation<string> {
      const identity = ["-c", "user.name=ci", "-c", "user.email=ci@example.invalid"];
      return yield* scoped(function* () {
        yield* Stdio.around({ *stdout() {}, *stderr() {} });
        const { stdout } = yield* exec("git", {
          cwd: source,
          arguments: [...identity, ...args],
          env,
        }).expect();
        return stdout.trim();
      });
    }

    yield* ensureDir(bin);
    yield* ensureDir(join(source, "packages/cli"));
    yield* writeTextFile(
      join(bin, "bun"),
      [
        "#!/bin/sh",
        'echo "${PWD##*/}: $*" >> "$CALLS"',
        'case "$*" in *"$FAILING"*) exit 17 ;; esac',
        "",
      ].join("\n"),
    );
    yield* exec("chmod", { arguments: ["+x", join(bin, "bun")] }).expect();
    yield* git("init", "--quiet");
    yield* writeTextFile(manifest, JSON.stringify({ version: "1.2.3" }));
    yield* git("add", ".");
    yield* git("commit", "--quiet", "-m", "under test");
    const revision = yield* git("rev-parse", "HEAD");
    yield* writeTextFile(manifest, JSON.stringify({ version: "9.9.9" }));
    yield* git("commit", "--quiet", "-am", "later");

    const { code } = yield* scoped(function* () {
      yield* Stdio.around({ *stdout() {}, *stderr() {} });
      return yield* exec("/bin/bash", {
        cwd: source,
        arguments: ["--noprofile", "--norc", "-c", step.run ?? ""],
        env: {
          ...env,
          CALLS: record,
          FAILING: failing,
          GITHUB_SHA: revision,
          GITHUB_WORKSPACE: source,
          RUNNER_TEMP: temp,
        },
      }).join();
    });
    const recorded = (yield* exists(record)) ? yield* readTextFile(record) : "";
    return { code, calls: recorded.replaceAll(temp, "$RUNNER_TEMP").split("\n").slice(0, -1) };
  }

  /** The rehearsal's verifier, which a pull request reaches nowhere else. */
  it("packs the revision's npm tarballs on Linux x64 and verifies those same tarballs", function* () {
    const parsed = yield* workflow();
    const standalone = matrixJob(parsed, JOB);
    const verifying = Object.entries(parsed).flatMap(([id, { steps }]) =>
      steps
        .filter((step) => step.run?.includes("scripts/verify-npm-bun.ts"))
        .map((step) => ({ id, step })),
    );
    expect(verifying.map(({ id, step }) => [id, step.name])).toEqual([
      [JOB, STANDALONE_BUN_NPM_NAME],
    ]);
    const { step } = verifying[0]!;

    expect(standalone.if).toBeUndefined();
    expect(matrixJob(parsed, "green").needs).toContain(JOB);
    expect(
      rows(standalone, JOB).filter((row) => row.target === "x86_64-unknown-linux-gnu"),
    ).toHaveLength(1);
    expect(step.if).toBe(
      "${{ !cancelled() && steps.host.outcome == 'success' && matrix.target == 'x86_64-unknown-linux-gnu' }}",
    );
    expect(step.continueOnError).toBeUndefined();
    expect(step.timeoutMinutes).toBe(20);
    expect(step.shell).toBe("bash");

    const bun = "npm-checkout: --no-install --no-env-file scripts/";
    const calls = [
      `${bun}setup-bun.ts`,
      `${bun}build-npm-bun.ts 1.2.3 $RUNNER_TEMP/npm-packages`,
      `${bun}verify-npm-bun.ts 1.2.3 $RUNNER_TEMP/npm-packages/tarballs`,
    ];
    expect(yield* runNpmStep(step)).toEqual({ code: 0, calls });
    for (const [index, script] of ["setup-bun", "build-npm-bun", "verify-npm-bun"].entries()) {
      expect(yield* runNpmStep(step, `${script}.ts`)).toEqual({
        code: 17,
        calls: calls.slice(0, index + 1),
      });
    }
  });

  function uploadByName(job: Job, artifactName: string): { step: Step; index: number } {
    const matches = job.steps
      .map((step, index) => ({ step, index }))
      .filter(
        ({ step }) =>
          step.uses?.startsWith("actions/upload-artifact@") && step.with?.name === artifactName,
      );
    if (matches.length !== 1) {
      throw new Error(`expected 1 upload named ${artifactName}, found ${matches.length}`);
    }
    return matches[0]!;
  }

  /**
   * Validates `standalone-bun-inputs` as the pinned x86_64 glibc Linux sender
   * and returns the exact artifacts it uploads.
   */
  function validateSenderJob(parsed: Record<string, Job>): {
    denoVersion: string;
    uploads: Record<string, { step: Step; index: number }>;
  } {
    const inputs = matrixJob(parsed, `${JOB}-inputs`);
    const linuxRow = rows(matrixJob(parsed, JOB), JOB).find(
      (row) => row.target === "x86_64-unknown-linux-gnu",
    );
    if (!linuxRow) {
      throw new Error("x86_64-unknown-linux-gnu row missing in standalone-bun");
    }
    expect(inputs.if).toBeUndefined();
    expect(inputs.runsOn).toBe("ubuntu-24.04");
    expect(inputs.runsOn).toBe(linuxRow.runner);

    const denoPinSteps = inputs.steps.filter((step) =>
      step.uses?.startsWith("denoland/setup-deno@"),
    );
    expect(denoPinSteps).toHaveLength(1);
    const pinnedDenoWithV = denoPinSteps[0]?.with?.["deno-version"];
    const denoMatch = /^v(\d+\.\d+\.\d+)$/.exec(pinnedDenoWithV ?? "");
    if (!denoMatch) {
      throw new Error(`unrecognized setup-deno version pin: ${String(pinnedDenoWithV)}`);
    }
    const denoVersion = denoMatch[1]!;

    const runSteps = inputs.steps.flatMap((step) => (step.run === undefined ? [] : [step]));
    expect(runSteps).toHaveLength(4);
    const [confirmDeno, depsStep, mdSender, mdTtySender] = runSteps;
    expect(confirmDeno?.shell).toBe("bash");
    expect(confirmDeno?.run).toContain('test "$(uname -s)-$(uname -m)" = "Linux-x86_64"');
    expect(confirmDeno?.run).toContain("ldd --version");
    expect(confirmDeno?.run).toContain(
      `test "$(deno --version | awk 'NR == 1 { print $2 }')" = "${denoVersion}"`,
    );
    expect(depsStep?.run).toBe("bash scripts/ci-prefetch.sh\ndeno task deps\n");
    expect(mdSender?.shell).toBe("bash");
    expect(mdSender?.run).toBe(
      `bash scripts/bun-transfer.sh "$GITHUB_SHA" x86_64-unknown-linux-gnu deno-${denoVersion} markdown "$RUNNER_TEMP/bun-markdown"`,
    );
    expect(mdTtySender?.shell).toBe("bash");
    expect(mdTtySender?.run).toBe(
      `bash scripts/bun-transfer.sh "$GITHUB_SHA" x86_64-unknown-linux-gnu deno-${denoVersion} markdown+tty "$RUNNER_TEMP/bun-markdown-tty"`,
    );

    const depsIndex = inputs.steps.indexOf(depsStep!);
    const mdSenderIndex = inputs.steps.indexOf(mdSender!);
    const mdTtySenderIndex = inputs.steps.indexOf(mdTtySender!);
    const refUpload = uploadByName(inputs, "standalone-bun-inputs");
    const mdUpload = uploadByName(inputs, "bun-markdown");
    const mdTtyUpload = uploadByName(inputs, "bun-markdown-tty");

    expect(refUpload.index).toBeGreaterThan(depsIndex);
    expect(mdSenderIndex).toBeGreaterThan(depsIndex);
    expect(mdTtySenderIndex).toBeGreaterThan(depsIndex);
    expect(mdUpload.index).toBeGreaterThan(mdSenderIndex);
    expect(mdTtyUpload.index).toBeGreaterThan(mdTtySenderIndex);

    for (const [artifact, path] of [
      ["standalone-bun-inputs", "packages/*/generated"],
      ["bun-markdown", "${{ runner.temp }}/bun-markdown"],
      ["bun-markdown-tty", "${{ runner.temp }}/bun-markdown-tty"],
    ] as const) {
      const { step } = uploadByName(inputs, artifact);
      expect(step.uses).toBe(UPLOAD_ARTIFACT_ACTION);
      expect(step.with).toEqual({
        name: artifact,
        path,
        "if-no-files-found": "error",
        overwrite: "true",
        "retention-days": "7",
      });
    }
    return {
      denoVersion,
      uploads: {
        "standalone-bun-inputs": refUpload,
        "bun-markdown": mdUpload,
        "bun-markdown-tty": mdTtyUpload,
      },
    };
  }

  /**
   * `deno task deps` refuses on an Intel Mac, so the rows take what it generates
   * from a host where it does not. What crosses is every package's generated
   * directory plus verified receipt-bearing transfer packets for receiving hosts.
   */
  it("prepares the generated modules once and hands every row the same ones", function* () {
    const parsed = yield* workflow();
    const { denoVersion, uploads } = validateSenderJob(parsed);
    expect(denoVersion).toBe("2.9.6");
    expect(STANDALONE_BUN_SENDER_MARKDOWN).toContain(`deno-${denoVersion}`);
    expect(STANDALONE_BUN_SENDER_MARKDOWN_TTY).toContain(`deno-${denoVersion}`);

    const standalone = matrixJob(parsed, JOB);
    expect(standalone.needs).toEqual([`${JOB}-inputs`]);
    const downloads = standalone.steps
      .map((step, index) => ({ step, index }))
      .filter(({ step }) => step.uses?.startsWith("actions/download-artifact@"));
    expect(downloads).toHaveLength(2);

    const refDownload = downloads.find(
      ({ step }) => step.with?.name === uploads["standalone-bun-inputs"]!.step.with?.name,
    );
    expect(refDownload).toBeDefined();
    expect(refDownload?.step.uses).toBe(DOWNLOAD_ARTIFACT_ACTION);
    expect(refDownload?.step.with).toEqual({
      name: "standalone-bun-inputs",
      path: "packages",
    });

    const install = standalone.steps.findIndex((step) => step.run === STANDALONE_BUN_INSTALL);
    const host = standalone.steps.findIndex((step) => step.id === "host");
    expect(refDownload!.index).toBeGreaterThan(-1);
    expect(install).toBeGreaterThan(refDownload!.index);
    expect(host).toBeGreaterThan(install);
    // Both runtimes are pinned before the install either of them could change.
    for (const [action, version] of [
      ["oven-sh/setup-bun@", { "bun-version": "1.5.0" }],
      ["denoland/setup-deno@", { "deno-version": "v2.9.6" }],
    ] as const) {
      const pin = standalone.steps.findIndex((step) => step.uses?.startsWith(action));
      expect(pin).toBeGreaterThan(-1);
      expect(pin).toBeLessThan(install);
      expect(standalone.steps[pin]?.with).toEqual(version);
    }
  });

  /**
   * Evaluates the transfer download step and separate Bun setup proof step
   * across every matrix target, returning each target's downloaded artifact
   * (or `none`) and executing the proof step's shell text with a stub `bun`.
   */
  function* evaluateNativeSetupProof(parsed: Record<string, Job>): Operation<
    Record<
      string,
      {
        downloadArtifact: string | "none";
        bunArgs?: string[];
      }
    >
  > {
    const standalone = matrixJob(parsed, JOB);
    const targets = rows(standalone, JOB).map((row) => row.target);

    const downloadMatches = standalone.steps
      .map((step, index) => ({ step, index }))
      .filter(
        ({ step }) =>
          step.uses?.startsWith("actions/download-artifact@") &&
          step.with?.name !== "standalone-bun-inputs",
      );
    if (downloadMatches.length !== 1) {
      throw new Error(`expected 1 transfer download step, found ${downloadMatches.length}`);
    }
    const transferDownload = downloadMatches[0]!;
    expect(transferDownload.step.name).toBe(STANDALONE_BUN_TRANSFER_DOWNLOAD_NAME);
    expect(transferDownload.step.uses).toBe(DOWNLOAD_ARTIFACT_ACTION);
    expect(transferDownload.step.continueOnError).toBeUndefined();
    expect(transferDownload.step.with?.path).toBe("${{ runner.temp }}/bun-transfer");

    const downloadIfMatch =
      /^\$\{\{ !cancelled\(\) && steps\.host\.outcome == 'success' && \((.+)\) \}\}$/.exec(
        transferDownload.step.if ?? "",
      );
    if (!downloadIfMatch) {
      throw new Error(`unrecognized transfer download condition: ${transferDownload.step.if}`);
    }
    const downloadTargets = downloadIfMatch[1]!.split(" || ").map((term) => {
      const m = /^matrix\.target == '([^']+)'$/.exec(term);
      if (!m) {
        throw new Error(`unrecognized transfer download target term: ${term}`);
      }
      return m[1]!;
    });

    const artifactExprMatch =
      /^\$\{\{ matrix\.target == '([^']+)' && '([^']+)' \|\| '([^']+)' \}\}$/.exec(
        transferDownload.step.with?.name ?? "",
      );
    if (!artifactExprMatch) {
      throw new Error(
        `unrecognized transfer download artifact expression: ${transferDownload.step.with?.name}`,
      );
    }
    const [, specialTarget, specialArtifact, defaultArtifact] = artifactExprMatch;

    const proofMatches = standalone.steps
      .map((step, index) => ({ step, index }))
      .filter(({ step }) => step.run?.includes("scripts/test-bun-setup.ts"));
    if (proofMatches.length !== 2) {
      throw new Error(
        `expected separate POSIX and Windows proof steps, found ${proofMatches.length}`,
      );
    }
    const proof = proofMatches[0]!;
    const windowsProof = proofMatches[1]!;
    for (const { step } of [proof, windowsProof]) {
      expect(step.timeoutMinutes).toBe(35);
      expect(step.continueOnError).toBeUndefined();
      expect(step.env).toEqual({ TARGET: "${{ matrix.target }}" });
    }
    expect(proof.step.name).toBe(STANDALONE_BUN_SETUP_PROOF_NAME);
    expect(proof.step.if).toBe(
      "${{ !cancelled() && steps.host.outcome == 'success' && runner.os != 'Windows' }}",
    );
    expect(proof.step.shell).toBe("bash");
    expect(windowsProof.step.name).toBe(`${STANDALONE_BUN_SETUP_PROOF_NAME} on Windows`);
    expect(windowsProof.step.if).toBe(
      "${{ !cancelled() && steps.host.outcome == 'success' && runner.os == 'Windows' }}",
    );
    expect(windowsProof.step.shell).toBe("pwsh");
    expect(windowsProof.step.run?.trim()).toBe(WINDOWS_BUN_SETUP_PROOF);

    const lastSuiteIndex = Math.max(
      ...STANDALONE_BUN_SUITES.map((suite) =>
        standalone.steps.findIndex((step) => step.run?.includes(suite)),
      ),
    );
    expect(lastSuiteIndex).toBeGreaterThan(-1);
    expect(transferDownload.index).toBeGreaterThan(lastSuiteIndex);
    expect(proof.index).toBe(transferDownload.index + 1);
    expect(windowsProof.index).toBe(proof.index + 1);

    const rev = "4df6b6fb7ad7e9a670b293cce78d729d54156f27";
    const tempRoot = "/runner-temp-probe";
    const perTarget: Record<string, { downloadArtifact: string; bunArgs?: string[] }> = {};

    for (const target of targets) {
      const downloadArtifact = downloadTargets.includes(target)
        ? target === specialTarget
          ? specialArtifact!
          : defaultArtifact!
        : "none";
      if (target === "x86_64-pc-windows-msvc") {
        perTarget[target] = { downloadArtifact };
        continue;
      }
      const directory = yield* useTempDirectory("ci-bun-setup-proof-");
      const record = join(directory, ".bun-args");
      const bin = join(directory, ".stub-bin");
      yield* ensureDir(bin);
      yield* writeTextFile(join(bin, "bun"), `#!/bin/sh\nprintf '%s\\0' "$@" >> "$BUN_ARGS"\n`);
      yield* exec("chmod", { arguments: ["+x", join(bin, "bun")] }).expect();

      const result = yield* scoped(function* () {
        yield* Stdio.around({ *stdout() {}, *stderr() {} });
        return yield* exec("/bin/bash", {
          cwd: directory,
          arguments: ["--noprofile", "--norc", "-c", proof.step.run ?? ""],
          env: {
            PATH: `${bin}:/usr/bin:/bin`,
            BUN_ARGS: record,
            GITHUB_SHA: rev,
            RUNNER_TEMP: tempRoot,
            TARGET: target,
          },
        }).join();
      });
      if (result.code !== 0) {
        throw new Error(`setup proof step exited ${String(result.code)}: ${result.stderr}`);
      }
      const bunArgs = (yield* exists(record))
        ? (yield* readTextFile(record)).split("\0").slice(0, -1)
        : [];

      // Also verify that a nonzero exit from `bun` fails the step (not masked by `|| true` etc.).
      yield* writeTextFile(join(bin, "bun"), "#!/bin/sh\nexit 17\n");
      yield* exec("chmod", { arguments: ["+x", join(bin, "bun")] }).expect();
      const failing = yield* scoped(function* () {
        yield* Stdio.around({ *stdout() {}, *stderr() {} });
        return yield* exec("/bin/bash", {
          cwd: directory,
          arguments: ["--noprofile", "--norc", "-c", proof.step.run ?? ""],
          env: {
            PATH: `${bin}:/usr/bin:/bin`,
            BUN_ARGS: record,
            GITHUB_SHA: rev,
            RUNNER_TEMP: tempRoot,
            TARGET: target,
          },
        }).join();
      });
      if (failing.code === 0) {
        throw new Error(`setup proof step masked nonzero exit for ${target}`);
      }

      perTarget[target] = { downloadArtifact, bunArgs };
    }
    return perTarget;
  }

  const EXPECTED_SETUP_PROOF = {
    "aarch64-apple-darwin": {
      downloadArtifact: "none",
      bunArgs: [
        "--no-install",
        "--no-env-file",
        "scripts/test-bun-setup.ts",
        "--revision",
        "4df6b6fb7ad7e9a670b293cce78d729d54156f27",
        "--target",
        "aarch64-apple-darwin",
      ],
    },
    "x86_64-apple-darwin": {
      downloadArtifact: "bun-markdown",
      bunArgs: [
        "--no-install",
        "--no-env-file",
        "scripts/test-bun-setup.ts",
        "--revision",
        "4df6b6fb7ad7e9a670b293cce78d729d54156f27",
        "--target",
        "x86_64-apple-darwin",
        "--from",
        "/runner-temp-probe/bun-transfer",
      ],
    },
    "x86_64-unknown-linux-gnu": {
      downloadArtifact: "none",
      bunArgs: [
        "--no-install",
        "--no-env-file",
        "scripts/test-bun-setup.ts",
        "--revision",
        "4df6b6fb7ad7e9a670b293cce78d729d54156f27",
        "--target",
        "x86_64-unknown-linux-gnu",
      ],
    },
    "aarch64-unknown-linux-gnu": {
      downloadArtifact: "bun-markdown",
      bunArgs: [
        "--no-install",
        "--no-env-file",
        "scripts/test-bun-setup.ts",
        "--revision",
        "4df6b6fb7ad7e9a670b293cce78d729d54156f27",
        "--target",
        "aarch64-unknown-linux-gnu",
        "--from",
        "/runner-temp-probe/bun-transfer",
      ],
    },
    "x86_64-pc-windows-msvc": { downloadArtifact: "bun-markdown-tty" },
  };

  it("wires verified transfer packets and runs the isolated setup proof on every native row", function* () {
    const parsed = yield* workflow();
    expect(yield* evaluateNativeSetupProof(parsed)).toEqual(EXPECTED_SETUP_PROOF);
    expect(matrixJob(parsed, "green").needs).toContain(JOB);
    expect(matrixJob(parsed, "green").needs).toContain(`${JOB}-inputs`);
  });

  it("notices swapped transfer targets, missing/unconditional proof, wrong revision, masked failure or sender drift", function* () {
    const parsed = yield* workflow();
    const standalone = matrixJob(parsed, JOB);
    const inputs = matrixJob(parsed, `${JOB}-inputs`);
    const dlIndex = standalone.steps.findIndex(
      (step) => step.name === STANDALONE_BUN_TRANSFER_DOWNLOAD_NAME,
    );
    const proofIndex = standalone.steps.findIndex(
      (step) => step.name === STANDALONE_BUN_SETUP_PROOF_NAME,
    );
    const dlStep = standalone.steps[dlIndex]!;
    const proofStep = standalone.steps[proofIndex]!;

    const withStandaloneSteps = (steps: Step[]): Record<string, Job> => ({
      ...parsed,
      [JOB]: { ...standalone, steps },
    });
    const withProof = (step: Step): Record<string, Job> =>
      withStandaloneSteps(standalone.steps.toSpliced(proofIndex, 1, step));
    const withDownload = (step: Step): Record<string, Job> =>
      withStandaloneSteps(standalone.steps.toSpliced(dlIndex, 1, step));

    // Negative controls that must throw during validation:
    const rejectedWorkflows: Record<string, Job>[] = [
      // Missing setup proof
      withStandaloneSteps(standalone.steps.toSpliced(proofIndex, 1)),
      // Repeated setup proof
      withStandaloneSteps([...standalone.steps, proofStep]),
      // Setup proof moved before suites
      withStandaloneSteps([proofStep, ...standalone.steps.toSpliced(proofIndex, 1)]),
      // Unconditional setup proof (would mask earlier host failure or skip condition)
      withProof({ ...proofStep, if: undefined }),
      // Missing Windows proof or the wrong launcher
      withStandaloneSteps(standalone.steps.toSpliced(proofIndex + 1, 1)),
      withStandaloneSteps(
        standalone.steps.toSpliced(proofIndex + 1, 1, {
          ...standalone.steps[proofIndex + 1]!,
          shell: "bash",
        }),
      ),
      // Unbounded timeout
      withProof({ ...proofStep, timeoutMinutes: undefined }),
      // Masked failure via continue-on-error
      withProof({ ...proofStep, continueOnError: true }),
      // Masked failure via `|| true`
      withProof({ ...proofStep, run: `${proofStep.run ?? ""}\n|| true` }),
      // Masked failure inline on bun invocation
      withProof({
        ...proofStep,
        run: (proofStep.run ?? "").replace(
          'bun --no-install --no-env-file scripts/test-bun-setup.ts "${args[@]}"',
          'bun --no-install --no-env-file scripts/test-bun-setup.ts "${args[@]}" || true',
        ),
      }),
      // Unconditional transfer download
      withDownload({ ...dlStep, if: undefined }),
    ];
    for (const damaged of rejectedWorkflows) {
      let failed = false;
      try {
        yield* evaluateNativeSetupProof(damaged);
      } catch {
        failed = true;
      }
      expect(failed).toBe(true);
    }

    // Negative controls that change per-target behavior away from EXPECTED_SETUP_PROOF:
    const swappedDownload = withDownload({
      ...dlStep,
      with: {
        ...dlStep.with,
        name: "${{ matrix.target == 'x86_64-pc-windows-msvc' && 'bun-markdown' || 'bun-markdown-tty' }}",
      },
    });
    expect(yield* evaluateNativeSetupProof(swappedDownload)).not.toEqual(EXPECTED_SETUP_PROOF);

    const swappedFromCase = withProof({
      ...proofStep,
      run: (proofStep.run ?? "").replace("x86_64-apple-darwin", "aarch64-apple-darwin"),
    });
    expect(yield* evaluateNativeSetupProof(swappedFromCase)).not.toEqual(EXPECTED_SETUP_PROOF);

    const wrongRevision = withProof({
      ...proofStep,
      run: (proofStep.run ?? "").replace('"$GITHUB_SHA"', '"HEAD"'),
    });
    expect(yield* evaluateNativeSetupProof(wrongRevision)).not.toEqual(EXPECTED_SETUP_PROOF);

    // Sender host/Deno pin/revision drift negative controls:
    const senderDrifts: Record<string, Job>[] = [
      { ...parsed, [`${JOB}-inputs`]: { ...inputs, runsOn: "ubuntu-latest" } },
      {
        ...parsed,
        [`${JOB}-inputs`]: {
          ...inputs,
          steps: inputs.steps.map((step) =>
            step.uses?.startsWith("denoland/setup-deno@")
              ? { ...step, with: { "deno-version": "v2.9.7" } }
              : step,
          ),
        },
      },
      {
        ...parsed,
        [`${JOB}-inputs`]: {
          ...inputs,
          steps: inputs.steps.map((step) =>
            step.run === STANDALONE_BUN_SENDER_MARKDOWN
              ? { ...step, run: step.run.replace('"$GITHUB_SHA"', '"HEAD"') }
              : step,
          ),
        },
      },
    ];
    for (const damaged of senderDrifts) {
      expect(() => validateSenderJob(damaged)).toThrow();
    }
  });

  /**
   * The rows install the workspace, and separately rebuild the Claude module in
   * scratch. The rebuild is held to the module the Deno job handed over, which
   * stays the input of every suite after it.
   */
  it("rebuilds the Claude module once on every target and compares it", function* () {
    const parsed = yield* workflow();
    const { steps } = matrixJob(parsed, JOB);
    const at = steps.findIndex((step) => step.run === STANDALONE_BUN_CLAUDE);
    const host = steps.findIndex((step) => step.id === "host");
    expect(host).toBeGreaterThan(-1);
    expect(at).toBe(host + 1);
    expect(steps[at + 1]?.run).toBe(STANDALONE_BUN_MARKDOWN);
    // No condition leaves a target out, and a failure is the row's failure.
    expect(steps[at]).toEqual({
      name: "Claude adapter rebuilt with Bun, against the module Deno prepared",
      run: STANDALONE_BUN_CLAUDE,
      timeoutMinutes: 5,
    });
    expect(
      Object.entries(parsed).flatMap(([id, { steps }]) =>
        steps.flatMap((step) => (step.run?.includes("prepare-claude-bun") ? [id] : [])),
      ),
    ).toEqual([JOB]);
  });

  /** The one Markdown step, and the mode it gives each target the matrix names. */
  function markdownCheck(parsed: Record<string, Job>): {
    step: Step;
    modes: Record<string, string>;
  } {
    const found = Object.entries(parsed).flatMap(([id, { steps }]) =>
      steps.flatMap((step) => (step.run?.includes("prepare-markdown-bun") ? [{ id, step }] : [])),
    );
    const [only, ...others] = found;
    if (only?.id !== JOB || others.length > 0) {
      throw new Error(`${found.length} Markdown steps, expected one in ${JOB}`);
    }
    const [, targets, chosen, otherwise] =
      /^bun --no-install \S+ \$\{\{ \((.+)\) && '(--\w+)' \|\| '(--\w+)' \}\}$/.exec(
        only.step.run ?? "",
      ) ?? [];
    const producers = targets
      ?.split(" || ")
      .map((term) => /^matrix\.target == '(.+)'$/.exec(term)?.[1]);
    if (!producers || !chosen || !otherwise) {
      throw new Error(`Unrecognized Markdown command: ${only.step.run}`);
    }
    return {
      step: only.step,
      modes: Object.fromEntries(
        rows(matrixJob(parsed, JOB), JOB).map(({ target }) => [
          target,
          producers.includes(target) ? chosen : otherwise,
        ]),
      ),
    };
  }

  const MARKDOWN_MODES = {
    "aarch64-apple-darwin": "--compare",
    "x86_64-apple-darwin": "--verify",
    "x86_64-unknown-linux-gnu": "--compare",
    "aarch64-unknown-linux-gnu": "--verify",
    "x86_64-pc-windows-msvc": "--verify",
  };

  it("rebuilds the Markdown module on two targets and verifies it on the other three", function* () {
    const parsed = yield* workflow();
    const { step, modes } = markdownCheck(parsed);
    expect(modes).toEqual(MARKDOWN_MODES);
    expect(step).toEqual({
      name: "Check the prepared Markdown module with Bun",
      if: "${{ !cancelled() && steps.host.outcome == 'success' }}",
      timeoutMinutes: 5,
      env: {
        CARGO_HOME: "${{ runner.temp }}/markdown-cargo",
        RUSTUP_HOME: "${{ runner.temp }}/markdown-rustup",
      },
      run: STANDALONE_BUN_MARKDOWN,
    });

    const { steps } = matrixJob(parsed, JOB);
    const at = steps.indexOf(step);
    expect(steps[at - 1]?.run).toBe(STANDALONE_BUN_CLAUDE);
    expect(steps[at + 1]?.run).toBe(STANDALONE_BUN_TTY);
    expect(matrixJob(parsed, "green").needs).toContain(JOB);
  });

  it("notices a missing, repeated or reassigned Markdown check", function* () {
    const parsed = yield* workflow();
    const standalone = matrixJob(parsed, JOB);
    const withSteps = (steps: Step[]): Record<string, Job> => ({
      ...parsed,
      [JOB]: { ...standalone, steps },
    });
    const withRun = (run: string): Record<string, Job> =>
      withSteps(
        standalone.steps.map((step) =>
          step.run === STANDALONE_BUN_MARKDOWN ? { ...step, run } : step,
        ),
      );

    expect(() =>
      markdownCheck(
        withSteps(standalone.steps.filter(({ run }) => run !== STANDALONE_BUN_MARKDOWN)),
      ),
    ).toThrow("0 Markdown steps");
    expect(() =>
      markdownCheck(withSteps([...standalone.steps, { run: STANDALONE_BUN_MARKDOWN }])),
    ).toThrow("2 Markdown steps");
    expect(() =>
      markdownCheck(withRun("bun --no-install scripts/prepare-markdown-bun.ts --verify")),
    ).toThrow("Unrecognized Markdown command");
    for (const [from, to] of [
      ["x86_64-unknown-linux-gnu", "aarch64-unknown-linux-gnu"],
      ["aarch64-apple-darwin", "x86_64-apple-darwin"],
      ["'--compare'", "'--verify'"],
    ] as const) {
      const { modes } = markdownCheck(withRun(STANDALONE_BUN_MARKDOWN.replace(from, to)));
      expect(modes).not.toEqual(MARKDOWN_MODES);
    }
  });

  /** The mode the one terminal step gives each target, once it is exactly the step it must be. */
  function terminalModes(parsed: Record<string, Job>): Record<string, string> {
    const found = Object.entries(parsed).flatMap(([id, { steps }]) =>
      steps.flatMap((step, at) =>
        step.run?.includes("prepare-tty-bun") ? [{ id, step, at }] : [],
      ),
    );
    const [only, ...others] = found;
    if (only?.id !== JOB || others.length > 0) {
      throw new Error(`${found.length} terminal steps, expected one in ${JOB}`);
    }
    const { run, ...rest } = only.step;
    expect(rest).toEqual({
      name: "Check the prepared terminal runtime with Bun",
      if: "${{ !cancelled() && steps.host.outcome == 'success' }}",
      timeoutMinutes: 10,
    });
    const { steps } = matrixJob(parsed, JOB);
    expect(steps[only.at - 1]?.run).toBe(STANDALONE_BUN_MARKDOWN);
    expect(steps[only.at + 1]?.run).toBe(STANDALONE_BUN_GHOSTTY);

    const [, target, chosen, otherwise] =
      /^bun --no-install scripts\/prepare-tty-bun\.ts \$\{\{ matrix\.target == '(\S+)' && '(--\w+)' \|\| '(--\w+)' \}\}$/.exec(
        run ?? "",
      ) ?? [];
    if (!target || !chosen || !otherwise) {
      throw new Error(`Unrecognized terminal command: ${run}`);
    }
    return Object.fromEntries(
      rows(matrixJob(parsed, JOB), JOB).map((row) => [
        row.target,
        row.target === target ? chosen : otherwise,
      ]),
    );
  }

  const TERMINAL_MODES = {
    "aarch64-apple-darwin": "--compare",
    "x86_64-apple-darwin": "--compare",
    "x86_64-unknown-linux-gnu": "--compare",
    "aarch64-unknown-linux-gnu": "--compare",
    "x86_64-pc-windows-msvc": "--verify",
  };

  it("rebuilds the terminal runtime on every POSIX target and verifies it on Windows", function* () {
    const parsed = yield* workflow();
    expect(terminalModes(parsed)).toEqual(TERMINAL_MODES);
    expect(matrixJob(parsed, "green").needs).toContain(JOB);
  });

  it("notices a terminal check that is missing, repeated, moved, optional, unbounded or reassigned", function* () {
    const parsed = yield* workflow();
    const standalone = matrixJob(parsed, JOB);
    const at = standalone.steps.findIndex(({ run }) => run === STANDALONE_BUN_TTY);
    const check = standalone.steps[at]!;
    const withSteps = (...steps: Step[]): Record<string, Job> => ({
      ...parsed,
      [JOB]: { ...standalone, steps },
    });
    const withCheck = (...checks: Step[]): Record<string, Job> =>
      withSteps(...standalone.steps.toSpliced(at, 1, ...checks));

    expect(terminalModes(withCheck(check))).toEqual(TERMINAL_MODES);
    const next = standalone.steps[at + 1]!;
    for (const damaged of [
      withCheck(),
      withCheck(check, check),
      withSteps(...standalone.steps.toSpliced(at, 2, next, check)),
      withSteps(check, ...standalone.steps.toSpliced(at, 1)),
      withCheck({ ...check, continueOnError: true }),
      withCheck({ ...check, if: "${{ runner.os != 'Windows' }}" }),
      withCheck({ ...check, if: undefined }),
      withCheck({ ...check, timeoutMinutes: undefined }),
      withCheck({ ...check, run: "bun --no-install scripts/prepare-tty-bun.ts" }),
      withCheck({ ...check, run: `${STANDALONE_BUN_TTY} || true` }),
    ]) {
      expect(() => terminalModes(damaged)).toThrow();
    }
    for (const [from, to] of [
      ["x86_64-pc-windows-msvc", "x86_64-apple-darwin"],
      ["'--compare'", "'--verify'"],
      ["'--verify'", "'--compare'"],
    ] as const) {
      const run = STANDALONE_BUN_TTY.replace(from, to);
      expect(terminalModes(withCheck({ ...check, run }))).not.toEqual(TERMINAL_MODES);
    }
  });

  it("verifies the delivered Ghostty module on every row, after the terminal runtime", function* () {
    const parsed = yield* workflow();
    const found = Object.entries(parsed).flatMap(([id, { steps }]) =>
      steps.flatMap((step, at) =>
        step.run?.includes("verify-ghostty-bun") ? [{ id, step, at }] : [],
      ),
    );
    expect(found.map(({ id }) => id)).toEqual([JOB]);
    const { step, at } = found[0]!;
    expect(step).toEqual({
      name: "Check the prepared Ghostty module with Bun",
      if: "${{ !cancelled() && steps.host.outcome == 'success' }}",
      timeoutMinutes: 2,
      run: STANDALONE_BUN_GHOSTTY,
    });
    const { steps } = matrixJob(parsed, JOB);
    expect(steps[at - 1]?.run).toBe(STANDALONE_BUN_TTY);
    expect(steps[at + 1]?.run).toContain(STANDALONE_BUN_SUITES[0]);
  });

  it("is the only Bun job that runs these suites", function* () {
    const applicable = yield* applicableTestFiles("bun", ROOT);
    const parsed = yield* workflow();
    for (const suite of STANDALONE_BUN_SUITES) {
      expect(yield* exists(new URL(suite, ROOT))).toBe(true);
      expect(applicable).not.toContain(suite);
      expect(
        Object.entries(parsed).flatMap(([id, { steps }]) =>
          steps.some((step) => step.run?.includes(suite)) ? [id] : [],
        ),
      ).toEqual([JOB]);
    }
  });
});

describe("the actual partition the workflow installs", () => {
  /**
   * Not synthetic data: the committed corpus, the committed exclusions, the
   * committed weights, and the counts `ci.yml` declares. This is the only place
   * that proves the numbers in the workflow describe a real, complete,
   * non-overlapping split of what CI is meant to run.
   */
  it("covers each runtime's applicable corpus exactly once", function* () {
    const parsed = yield* workflow();
    const weights = parseTestWeights(yield* readTextFile(weightsFile(ROOT)));

    for (const [id, runtime] of Object.entries(RUNTIME_JOBS)) {
      const count = shardIndices(matrixJob(parsed, id), id).length;
      const applicable = yield* applicableTestFiles(runtime, ROOT);
      const shards = partitionTests(applicable, weights.runtimes[runtime], count);
      const assigned = shards.flatMap((shard) => shard.files);

      expect({ id, shards: shards.length }).toEqual({ id, shards: count });
      expect({ id, assigned: [...assigned].sort() }).toEqual({
        id,
        assigned: [...applicable].sort(),
      });
      expect({ id, distinct: new Set(assigned).size }).toEqual({ id, distinct: applicable.length });
      for (const shard of shards) {
        expect({ id, index: shard.index, empty: shard.files.length === 0 }).toEqual({
          id,
          index: shard.index,
          empty: false,
        });
      }
    }
  });

  it("assigns the same files every time it is asked", function* () {
    const parsed = yield* workflow();
    const weights = parseTestWeights(yield* readTextFile(weightsFile(ROOT)));

    for (const [id, runtime] of Object.entries(RUNTIME_JOBS)) {
      const count = shardIndices(matrixJob(parsed, id), id).length;
      const applicable = yield* applicableTestFiles(runtime, ROOT);
      const recorded = weights.runtimes[runtime];

      expect(partitionTests(applicable, recorded, count)).toEqual(
        partitionTests(applicable, recorded, count),
      );
    }
  });

  it("weighs the corpus it is about to run", function* () {
    const weights = parseTestWeights(yield* readTextFile(weightsFile(ROOT)));

    for (const runtime of RUNTIMES) {
      const applicable = new Set(yield* applicableTestFiles(runtime, ROOT));
      const unmeasured = [...applicable].filter((file) => !(file in weights.runtimes[runtime]));

      // A file may be newer than the measurement — it runs at the fallback. The
      // measurement is stale in a way worth seeing when most of it is.
      expect({ runtime, share: unmeasured.length < applicable.size / 2 }).toEqual({
        runtime,
        share: true,
      });
    }
  });
});

describe("the conditional CI jobs", () => {
  function conditional(workflow: Record<string, Job>, id: string): string {
    const found = workflow[id];
    if (found === undefined) {
      throw new Error(`workflow.jobs.${id} is missing`);
    }
    if (found.if === undefined) {
      throw new Error(`workflow.jobs.${id}.if is missing`);
    }
    return found.if;
  }

  it("runs main-green on a pull request and on nothing else", function* () {
    expect(conditional(yield* workflow(), "main-green")).toEqual(
      "github.event_name == 'pull_request'",
    );
  });

  /**
   * The repair path is two halves: the gate excuses itself, and this job runs in
   * its place. `green` requires this job to succeed on a labelled pull request,
   * so a condition that stopped matching the label would not make the repair
   * path lax — it would make it unsatisfiable.
   */
  it("runs composability for a main push and for a repair pull request", function* () {
    const condition = conditional(yield* workflow(), "composability");

    expect(condition).toContain("github.event_name == 'push'");
    expect(condition).toContain(
      "contains(github.event.pull_request.labels.*.name, 'ci-main-red-fix')",
    );
  });

  /** An ordinary pull request keeps paying for neither of them. */
  it("gives an ordinary pull request no path to composability", function* () {
    const condition = conditional(yield* workflow(), "composability");

    expect(condition).not.toContain("github.event_name == 'pull_request'");
    expect(condition).not.toContain("always()");
  });
});

const ACCEPTANCE_STEP = "Run product acceptance through a host terminal";
const JOURNEYS_STEP = "Exercise the REPL through a host terminal";
const TEARDOWN_STEP = "Check driver exit and teardown";
const JOURNEY_LANES = ["journeys-1", "journeys-2", "journeys-3", "journeys-4"];

/** The cells the matrix excludes, as the event-dependent expression the workflow declares. */
function excluded(expression: unknown, event: "push" | "pull_request"): string[] {
  const match =
    /^\$\{\{ fromJSON\(github\.event_name == 'push' && '(\[[^']*\])' \|\| '(\[[^']*\])'\) \}\}$/.exec(
      string(expression, "matrix exclude"),
    );
  if (!match) {
    throw new Error(`unrecognized matrix exclude: ${String(expression)}`);
  }
  const cells: unknown = JSON.parse(event === "push" ? match[1] : match[2]);
  if (!Array.isArray(cells)) {
    throw new Error("matrix exclude is not an array");
  }
  return cells.map((cell, index) => {
    const { host, lane, ...rest } = stringRecord(cell, `matrix exclude[${index}]`);
    expect(rest).toEqual({});
    return `${host}/${lane}`;
  });
}

/** The cells GitHub creates: every host and lane pairing the event does not exclude. */
function combinations(bench: Job, event: "push" | "pull_request") {
  const omitted = excluded(bench.strategy?.exclude, event);
  return strings(bench.strategy?.hosts, "matrix host")
    .flatMap((host) =>
      strings(bench.strategy?.lanes, "matrix lane").map((lane) => ({ host, lane })),
    )
    .filter(({ host, lane }) => !omitted.includes(`${host}/${lane}`));
}

/**
 * Whether a step runs in a lane, when every earlier step succeeded or when
 * preparation failed. Each term the bench job's conditions use is decided
 * here; any other term is refused, so a condition this cannot read fails the
 * test instead of passing it.
 */
function appliesTo(
  step: Step,
  event: "push" | "pull_request",
  lane: string,
  prepared: "success" | "failure" = "success",
): boolean {
  const condition = (step.if ?? "").replace(/^\$\{\{\s*/, "").replace(/\s*\}\}$/, "");
  // GitHub skips a step after a failure unless its condition reads the status.
  if (prepared === "failure" && !/\b(always|cancelled)\(\)/.test(condition)) {
    return false;
  }
  return condition === ""
    ? true
    : condition.split(" && ").every((term) => {
        const compared = /^(github\.event_name|matrix\.lane) (==|!=) '([a-z0-9_-]+)'$/.exec(term);
        if (compared) {
          const actual = compared[1] === "matrix.lane" ? lane : event;
          return compared[2] === "==" ? actual === compared[3] : actual !== compared[3];
        }
        const prefixed = /^(!?)startsWith\(matrix\.lane, '([a-z0-9_-]+)'\)$/.exec(term);
        if (prefixed) {
          return lane.startsWith(prefixed[2]) === (prefixed[1] === "");
        }
        if (term === "steps.prepare.outcome == 'success'") {
          return prepared === "success";
        }
        if (["!cancelled()", "always()"].includes(term)) {
          return true;
        }
        throw new Error(`unrecognized condition term: ${term}`);
      });
}

function benchStep(bench: Job, name: string): Step & { run: string } {
  const step = bench.steps.find((candidate) => candidate.name === name);
  if (step?.run === undefined) {
    throw new Error(`the bench job has no ${name} step`);
  }
  return { ...step, run: step.run };
}

function acceptanceStep(bench: Job): Step & { run: string } {
  return benchStep(bench, ACCEPTANCE_STEP);
}

/** The environment a hosted journeys step resolves for one cell of the matrix. */
function journeysEnv(step: Step, host: string, lane: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(step.env ?? {}).map(([name, value]) => [
      name,
      value.replace("${{ matrix.host }}", host).replace("${{ matrix.lane }}", lane),
    ]),
  );
}

/**
 * Runs a bench step's own shell text in `directory`, the way a hosted
 * `shell: bash` step does, with a `deno` that only records its arguments
 * (NUL-separated, so no argument can split) and any further stub commands.
 */
function runStep(
  run: string,
  directory: string,
  env: Record<string, string>,
  stubs: Record<string, string> = {},
): Operation<{ result: ProcessResult; args?: string[] }> {
  return scoped(function* () {
    const bin = join(directory, ".stub-bin");
    const record = join(directory, ".deno-args");
    yield* ensureDir(bin);
    const commands = { deno: `printf '%s\\0' "$@" >> "$DENO_ARGS"`, ...stubs };
    for (const [name, body] of Object.entries(commands)) {
      yield* writeTextFile(join(bin, name), `#!/bin/sh\n${body}\n`);
      yield* exec("chmod", { arguments: ["+x", join(bin, name)] }).expect();
    }
    yield* Stdio.around({ *stdout() {}, *stderr() {} });
    const result = yield* exec("/bin/bash", {
      cwd: directory,
      arguments: ["--noprofile", "--norc", "-eo", "pipefail", "-c", run],
      env: { PATH: `${bin}:/usr/bin:/bin`, DENO_ARGS: record, ...env },
    }).join();
    const args = (yield* exists(record))
      ? (yield* readTextFile(record)).split("\0").slice(0, -1)
      : undefined;
    return { result, args };
  });
}

/**
 * The documents a recorded `xmd test` invocation runs, one entry per pattern
 * through the CLI's own discovery. Each pattern must name exactly one
 * document, so a pattern that matches another document or none cannot hide
 * behind the de-duplicated union the CLI runs.
 */
function* documents(args: string[], directory: string): Operation<string[]> {
  const entry = args.indexOf("packages/cli/src/deno.ts");
  expect(args.slice(entry, entry + 3)).toEqual(["packages/cli/src/deno.ts", "test", "specs"]);
  expect(args.at(-1)).toBe("--reporter=failures");
  const patterns = args.flatMap((arg, index) => (args[index - 1] === "--pattern" ? [arg] : []));
  expect(args.filter((arg) => arg === "--pattern")).toHaveLength(patterns.length);
  const selected: string[] = [];
  for (const pattern of patterns) {
    const target = yield* resolveTestTarget(join(directory, "specs"), [pattern]);
    if (target.kind !== "directory") {
      throw new Error("the acceptance step no longer runs a directory target");
    }
    expect({ pattern, matches: target.documents.length }).toEqual({ pattern, matches: 1 });
    selected.push(...target.documents.map((document) => document.relativePath));
  }
  return [...selected].sort();
}

function* laneSelections(directory: string): Operation<Record<string, string[]>> {
  const { run } = acceptanceStep(matrixJob(yield* workflow(), "repl-bench"));
  const selected: Record<string, string[]> = {};
  for (const lane of ["sidekick", "product"]) {
    const { result, args } = yield* runStep(run, directory, { LANE: lane });
    expect(result.code).toBe(0);
    expect(yield* exists(join(directory, ".bench/product-specs.log"))).toBe(true);
    yield* exec("rm", { arguments: ["-f", join(directory, ".deno-args")] }).expect();
    selected[lane] = yield* documents(args ?? [], directory);
  }
  return selected;
}

/** What `xmd test specs` runs with its default pattern, in its own order. */
function* discovered(directory: string): Operation<string[]> {
  const target = yield* resolveTestTarget(join(directory, "specs"), ["**/*.test.md"]);
  if (target.kind !== "directory") {
    throw new Error(`${directory}/specs is not a directory`);
  }
  return target.documents.map((document) => document.relativePath);
}

/** Each lane must partition default discovery: Sidekick alone, everything else once. */
function* expectPartition(directory: string): Operation<string[]> {
  const all = yield* discovered(directory);
  const selected = yield* laneSelections(directory);
  expect(all).toContain("sidekick.test.md");
  expect(selected.sidekick).toEqual(["sidekick.test.md"]);
  expect(selected.product).toEqual(all.filter((file) => file !== "sidekick.test.md").sort());
  return selected.product;
}

function* copyOfSpecs(): Operation<string> {
  const directory = yield* useTempDirectory("repl-bench-lanes-");
  yield* exec("cp", {
    arguments: ["-R", fileURLToPath(new URL("specs", ROOT)), join(directory, "specs")],
  }).expect();
  return directory;
}

describe("the dedicated ReplBench job", () => {
  it("runs every lane on both hosts for main and the journeys on both hosts for a pull request", function* () {
    const bench = matrixJob(yield* workflow(), "repl-bench");

    expect(bench?.if).toBeUndefined();
    expect(bench?.strategy?.failFast).toBe(false);
    expect(bench?.name).toBe("REPL bench (${{ matrix.host }}, ${{ matrix.lane }})");
    const cells = (host: string, lanes: string[]) => lanes.map((lane) => ({ host, lane }));
    const every = ["sidekick", "product", ...JOURNEY_LANES];
    expect(combinations(bench, "pull_request")).toEqual([
      ...cells("macos-latest", JOURNEY_LANES),
      ...cells("ubuntu-latest", every),
    ]);
    expect(combinations(bench, "push")).toEqual([
      ...cells("macos-latest", every),
      ...cells("ubuntu-latest", every),
    ]);
  });

  it("gives each lane its own steps on each event", function* () {
    const bench = matrixJob(yield* workflow(), "repl-bench");
    const named = (event: "push" | "pull_request", lane: string) =>
      bench.steps
        .filter((step) => step.name !== undefined && appliesTo(step, event, lane))
        .map((step) => step.name);
    const prepare = "Prepare the worktree";
    const tools = ["Check REPL bench tools", "Check XMD Profile tools"];

    for (const event of ["push", "pull_request"] as const) {
      expect(named(event, "sidekick")).toEqual([prepare, ACCEPTANCE_STEP]);
      expect(named(event, "product")).toEqual([prepare, ...tools, ACCEPTANCE_STEP]);
      expect(named(event, "journeys-1")).toEqual([prepare, TEARDOWN_STEP, JOURNEYS_STEP]);
      for (const lane of JOURNEY_LANES.slice(1)) {
        expect(named(event, lane)).toEqual([prepare, JOURNEYS_STEP]);
      }

      for (const step of bench.steps.filter((candidate) => candidate.uses !== undefined)) {
        for (const { lane } of combinations(bench, event)) {
          expect(appliesTo(step, event, lane)).toBe(true);
        }
      }
    }
  });

  it("keeps each lane's acceptance, tool and journey commands", function* () {
    const bench = matrixJob(yield* workflow(), "repl-bench");
    const step = (name: string) => bench.steps.find((candidate) => candidate.name === name);
    const tools = step("Check REPL bench tools");
    const profile = step("Check XMD Profile tools");
    const product = acceptanceStep(bench);
    const teardown = benchStep(bench, TEARDOWN_STEP);
    const terminal = benchStep(bench, JOURNEYS_STEP);
    const nativeTests = [
      "examples/repl-bench/tests/driver-exit.test.ts",
      "examples/repl-bench/tests/teardown.test.ts",
    ];

    expect(tools?.run).toContain("deno test ");
    expect(tools?.run?.trim().endsWith("examples/repl-bench/tests")).toBe(true);
    expect(tools?.run).toContain(`--ignore=${nativeTests.join(",")}`);
    expect(profile?.run).toContain("deno test ");
    expect(profile?.run?.trim().endsWith("examples/xmd-profile/tests")).toBe(true);
    expect(product.shell).toBe("bash");
    expect(product.env?.LANE).toBe("${{ matrix.lane }}");
    expect(product.run).toContain("| tee .bench/product-specs.log");
    expect(teardown.run).toContain("deno test ");
    for (const file of nativeTests) {
      expect(teardown.run).toContain(file);
      expect(terminal.run).not.toContain(file);
    }
    expect(terminal.shell).toBe("bash");
    expect(terminal.env).toEqual({
      BENCH_HOST: "${{ matrix.host }}",
      LANE: "${{ matrix.lane }}",
    });
    expect(terminal.run).toContain("| tee .bench/example-journeys.log");
  });

  /**
   * The acceptance and journey steps run whenever preparation succeeded, so
   * that one lane failure does not hide another. The wrong Bun must therefore
   * fail preparation itself: a separate step after it would not stop them.
   */
  it("fails preparation on the wrong Bun, and then runs nothing but the upload", function* () {
    const bench = matrixJob(yield* workflow(), "repl-bench");
    const at = bench.steps.findIndex((step) => step.id === "prepare");
    const prepare = bench.steps[at];
    if (prepare?.run === undefined) {
      throw new Error("the bench job has no preparation step");
    }
    expect(bench.steps.findIndex((step) => step.uses?.includes("setup-bun"))).toBeLessThan(at);
    expect(bench.steps.findIndex((step) => step.run !== undefined)).toBe(at);
    expect(prepare).toEqual({
      id: "prepare",
      name: "Prepare the worktree",
      run: `bash scripts/ci-prefetch.sh\ndeno task setup\n${CONFIRM_BUN}\n`,
      shell: "bash",
      workingDirectory: "repl bench checkout",
    });

    const setup = `printf '%s\\0' "$@" >> "$DENO_ARGS"`;
    const outcomes: [string, Record<string, string>, boolean][] = [
      ["pinned", { bun: "echo 1.5.0" }, true],
      ["older", { bun: "echo 1.4.0" }, false],
      ["unavailable", { bun: "exit 127" }, false],
      [
        "setup failed",
        { bun: "echo 1.5.0", deno: `${setup}\nif [ "$2" = "--frozen" ]; then exit 0; fi\nexit 1` },
        false,
      ],
    ];
    for (const [label, stubs, succeeds] of outcomes) {
      const directory = yield* useTempDirectory("repl-bench-prepare-");
      yield* ensureDir(join(directory, "scripts"));
      yield* writeTextFile(
        join(directory, "scripts", "ci-prefetch.sh"),
        yield* readTextFile(new URL("../ci-prefetch.sh", import.meta.url)),
      );
      const { result, args } = yield* runStep(prepare.run, directory, {}, stubs);
      expect({ label, succeeds: result.code === 0, args }).toEqual({
        label,
        succeeds,
        args: ["task", "--frozen", "--eval", "true", "task", "setup"],
      });
    }

    for (const event of ["push", "pull_request"] as const) {
      for (const { lane } of combinations(bench, event)) {
        const reached = bench.steps
          .slice(at + 1)
          .filter((step) => appliesTo(step, event, lane, "failure"));
        expect(reached.map((step) => step.uses?.split("@")[0])).toEqual([
          "actions/upload-artifact",
        ]);
      }
    }
  });

  it("runs every acceptance document the checkout discovers once across its two lanes", function* () {
    const directory = yield* copyOfSpecs();
    const actual = yield* discovered(fileURLToPath(ROOT));
    expect(actual.length).toBeGreaterThan(1);
    expect(yield* discovered(directory)).toEqual(actual);

    yield* expectPartition(directory);
  });

  it("gives future acceptance documents, including glob-character names, to the product lane once", function* () {
    const directory = yield* copyOfSpecs();
    // `we[i]rd` unescaped would match `weird` instead of itself.
    const added = [
      "weird.test.md",
      "we[i]rd.test.md",
      "a*b{c,d}?.test.md",
      "back\\slash.test.md",
      "nested/later.test.md",
      "nested/sidekick.test.md",
    ];
    yield* ensureDir(join(directory, "specs/nested"));
    for (const file of added) {
      yield* writeTextFile(join(directory, "specs", file), "# Future\n");
    }

    const product = yield* expectPartition(directory);

    for (const file of added) {
      expect(product).toContain(file);
    }
  });

  it("refuses an empty product lane rather than running the default discovery", function* () {
    const directory = yield* useTempDirectory("repl-bench-empty-lane-");
    yield* ensureDir(join(directory, "specs"));
    yield* writeTextFile(join(directory, "specs/sidekick.test.md"), "# Sidekick\n");
    const { run } = acceptanceStep(matrixJob(yield* workflow(), "repl-bench"));

    const { result, args } = yield* runStep(run, directory, { LANE: "product" });

    expect(result.code).not.toBe(0);
    expect(args).toBeUndefined();
    expect(result.stdout).toContain("No acceptance document selected for the product lane");
  });

  it("stops the product lane when discovery fails after a partial listing", function* () {
    const directory = yield* copyOfSpecs();
    const { run } = acceptanceStep(matrixJob(yield* workflow(), "repl-bench"));

    const { result, args } = yield* runStep(
      run,
      directory,
      { LANE: "product" },
      { find: "printf 'specs/round-editor.test.md\\0'\nexit 1" },
    );

    expect(result.code).not.toBe(0);
    expect(args).toBeUndefined();
  });

  it("runs every journey the checkout discovers once on each host across its lanes", function* () {
    const bench = matrixJob(yield* workflow(), "repl-bench");
    const step = benchStep(bench, JOURNEYS_STEP);
    const weights = parseTestWeights(yield* readTextFile(weightsFile(ROOT)));
    const journeys = yield* listBenchJourneys(ROOT);

    for (const event of ["push", "pull_request"] as const) {
      const cells = combinations(bench, event).filter(({ lane }) => appliesTo(step, event, lane));
      const ran: Record<string, string[]> = {};
      for (const { host, lane } of cells) {
        const directory = yield* useTempDirectory("repl-bench-journeys-");
        const { result, args = [] } = yield* runStep(
          step.run,
          directory,
          journeysEnv(step, host, lane),
        );
        expect(result.code).toBe(0);
        expect(yield* exists(join(directory, ".bench/example-journeys.log"))).toBe(true);

        const [script, named, selection] = args.slice(-3);
        const bound = parseBenchHost(named);
        const [index, count] = selection.split("/").map(Number);
        expect(script).toBe("scripts/bench-journeys.ts");
        expect({ bound, selection }).toEqual({
          bound: host,
          selection: `${lane.replace("journeys-", "")}/${JOURNEY_LANES.length}`,
        });
        if (bound === undefined) {
          throw new Error(`${host} is not a Bench host`);
        }
        const shard = journeyShard(bound, journeys, weights, { index, count });
        expect(shard.files.length).toBeGreaterThan(0);
        (ran[host] ??= []).push(...shard.files);
      }

      expect(Object.keys(ran).sort()).toEqual(["macos-latest", "ubuntu-latest"]);
      for (const files of Object.values(ran)) {
        expect([...files].sort()).toEqual(journeys);
      }
    }
  });

  it("runs the journeys script with the prepared configuration the journeys themselves use", function* () {
    const { run } = benchStep(matrixJob(yield* workflow(), "repl-bench"), JOURNEYS_STEP);
    const prepared = journeysCommand([]).arguments.slice(0, 5).join(" ");
    expect(prepared).toContain("--cached-only --frozen");
    expect(run).toContain(`deno ${prepared}`);
  });

  /**
   * GitHub collapses the matrix into one `repl-bench` result, so a failed
   * journey in any lane on either pull request host must fail its own step
   * and then `green`.
   */
  it("fails a pull request when any journeys lane fails on either host", function* () {
    const parsed = yield* workflow();
    const bench = matrixJob(parsed, "repl-bench");
    const step = benchStep(bench, JOURNEYS_STEP);
    const cells = combinations(bench, "pull_request").filter(({ lane }) =>
      appliesTo(step, "pull_request", lane),
    );
    expect(cells).toHaveLength(2 * JOURNEY_LANES.length);

    for (const { host, lane } of cells) {
      const directory = yield* useTempDirectory("repl-bench-journeys-failure-");
      const { result } = yield* runStep(step.run, directory, journeysEnv(step, host, lane), {
        deno: "exit 1",
      });
      expect({ host, lane, failed: result.code !== 0 }).toEqual({ host, lane, failed: true });
    }
    const values = required(parsed, "pull-request");
    values["repl-bench"] = "failure";
    expectExit(yield* runGreen(command(green(parsed)), values, "pull-request"), "nonzero");
  });

  it("uploads each lane's captures and diagnostics under its own name on success and failure", function* () {
    const bench = matrixJob(yield* workflow(), "repl-bench");
    const upload = bench.steps.find((candidate) =>
      candidate.uses?.startsWith("actions/upload-artifact@"),
    );

    expect(bench.env?.XMD_TEST_ARTIFACTS).toBe(
      "${{ github.workspace }}/repl bench checkout/.xmd/test-artifacts",
    );
    expect(upload?.if).toBe("always()");
    expect(upload?.with?.name).toBe(
      "repl-bench-${{ matrix.host }}-${{ matrix.lane }}-attempt-${{ github.run_attempt }}",
    );
    for (const event of ["push", "pull_request"] as const) {
      const names = combinations(bench, event).map(({ host, lane }) =>
        (upload?.with?.name ?? "")
          .replace("${{ matrix.host }}", host)
          .replace("${{ matrix.lane }}", lane)
          .replace("${{ github.run_attempt }}", "1"),
      );
      expect(names.every((name) => !name.includes("${{"))).toBe(true);
      expect(new Set(names).size).toBe(names.length);
    }
    expect(upload?.with?.["include-hidden-files"]).toBe("true");
    expect(upload?.with?.path?.trim().split("\n")).toEqual([
      "repl bench checkout/.bench/product-specs.log",
      "repl bench checkout/.bench/example-journeys.log",
      "repl bench checkout/.bench/*/run.json",
      "repl bench checkout/.bench/*/screen.txt",
      "repl bench checkout/.bench/*/*.svg",
      "repl bench checkout/.bench/*/terminal.ansi",
      "repl bench checkout/.bench/*/closed.json",
      "repl bench checkout/.xmd/test-artifacts",
    ]);
  });
});

describe("the CI workflow aggregate", () => {
  it("defines green", function* () {
    expect(green(yield* workflow())).toBeDefined();
  });

  it("requires every other job and no future job can be omitted", function* () {
    const parsed = yield* workflow();
    expect(needsOf(green(parsed))).toEqual(allDependencies(parsed));
    expect(needsOf(green(parsed))).toHaveLength(18);
    expect(green(parsed).runsOn).toBe("ubuntu-latest");
  });

  /**
   * Derived coverage cannot notice a job that left the workflow entirely — the
   * expectation shrinks with it. So the set is also named. A job added later
   * belongs in `green.needs` too, and the derived check above is what enforces
   * that half.
   */
  it("still requires every job that existed before the gate", function* () {
    const needs = needsOf(green(yield* workflow()));

    for (const job of [
      "lint",
      ...PLANNED,
      "test-deno",
      "repl-bench",
      "jsr",
      "smoke",
      "filesystem-contract",
      "composability",
      "site",
      "test-node",
      "test-bun",
      "main-green",
      "standalone-bun-inputs",
      "standalone-bun",
    ]) {
      expect(needs).toContain(job);
    }
  });

  it("does not depend on itself", function* () {
    const parsed = yield* workflow();
    expect(needsOf(green(parsed))).not.toContain("green");
  });

  it("runs after failed dependencies", function* () {
    expect(green(yield* workflow()).if).toEqual("always()");
  });

  it("uses green as its check-run name", function* () {
    const aggregate = green(yield* workflow());
    expect(aggregate.name ?? "green").toEqual("green");
  });

  it("consumes the complete needs result object", function* () {
    const parsed = yield* workflow();
    const aggregate = green(parsed);
    const step = aggregate.steps[0];
    const commandText = command(aggregate);

    expect(step?.env?.RESULTS).toEqual("${{ toJSON(needs) }}");
    expect(commandText).toContain("to_entries[]");
    expect(commandText).not.toContain("${{ needs.");
  });

  it("prints every result before deciding", function* () {
    const commandText = command(green(yield* workflow()));
    const printed = commandText.indexOf('"\\(.value.result)\\t\\(.key)"');
    const decision = commandText.indexOf("unproven=");

    expect(printed).toBeGreaterThan(-1);
    expect(decision).toBeGreaterThan(printed);
  });

  it("keeps an aggregate's output captured and escapes it in a failed assertion", function* () {
    const stdout =
      "::error::stdout marker\nsecond line\r::error::after carriage\nordinary stdout\n";
    const stderr = "::error::stderr marker\r\nordinary stderr\n";
    const child = [
      "printf '::error::stdout marker\\nsecond line\\r::error::after carriage\\nordinary stdout\\n'",
      "printf '::error::stderr marker\\r\\nordinary stderr\\n' >&2",
      "exit 7",
    ].join("\n");
    const forwarded: string[] = [];
    const decoder = new TextDecoder();

    const result = yield* scoped(function* () {
      // At `min` the observer sits beside the host writer, so it sees only the
      // bytes that would reach this process's own streams.
      yield* Stdio.around(
        {
          *stdout([bytes]) {
            forwarded.push(JSON.stringify(["stdout", decoder.decode(bytes)]));
          },
          *stderr([bytes]) {
            forwarded.push(JSON.stringify(["stderr", decoder.decode(bytes)]));
          },
        },
        { at: "min" },
      );
      const captured = yield* runGreen(child, {}, "push");
      yield* Stdio.operations.stdout(new TextEncoder().encode("host marker"));
      return captured;
    });

    // Bash reads the host's ~/.bashrc when its stdin is a socket, as Node and
    // Bun provide, so the host's own startup errors can precede the child's.
    const ownStderr = result.stderr.slice(result.stderr.length - stderr.length);
    // Compared escaped, so a failure here cannot print a workflow command either.
    expect(JSON.stringify({ code: result.code, stdout: result.stdout, stderr: ownStderr })).toEqual(
      JSON.stringify({ code: 7, stdout, stderr }),
    );
    expect(forwarded).toEqual([JSON.stringify(["stdout", "host marker"])]);

    let diagnostic = "";
    try {
      expectExit(result, "zero", { occasion: "push" });
    } catch (error) {
      diagnostic = error instanceof Error ? error.message : String(error);
    }
    const lines = diagnostic.split("\n");
    expect(lines).toEqual([
      'exit: expected zero, received {"code":7,"signal":null}',
      'context: {"occasion":"push"}',
      `stdout: ${JSON.stringify(stdout)}`,
      `stderr: ${JSON.stringify(result.stderr)}`,
    ]);
    expect(diagnostic).toContain("\\r::error::after carriage\\n");
    expect(diagnostic).toContain("::error::stderr marker\\r\\nordinary stderr\\n");
    expect(diagnostic.includes("\r")).toEqual(false);
    expect(lines.filter((line) => line.startsWith("::"))).toEqual([]);
  });

  it("accepts only complete static or planned results on each occasion", function* () {
    const parsed = yield* workflow();
    const shell = command(green(parsed));
    for (const occasion of OCCASIONS) {
      for (const route of ["static", "planned"] as const) {
        const valid = required(parsed, occasion, route);
        expectExit(yield* runGreen(shell, valid, occasion), "zero", { occasion, route });
        for (const [dependency, current] of Object.entries(valid)) {
          const missing = { ...valid };
          delete missing[dependency];
          expectExit(yield* runGreen(shell, missing, occasion), "nonzero", {
            occasion,
            route,
            dependency,
          });
          const optional =
            (dependency === "main-green" && occasion === "push") ||
            (dependency === "composability" && occasion === "pull-request");
          for (const result of [
            "failure",
            "cancelled",
            "timed_out",
            "action_required",
            undefined,
            current === "success" ? "skipped" : "success",
          ]) {
            const accepted = optional && result === "success";
            expectExit(
              yield* runGreen(shell, { ...valid, [dependency]: result }, occasion),
              accepted ? "zero" : "nonzero",
              { occasion, route, dependency, result: String(result) },
            );
          }
        }
      }
      for (const result of [
        "failure",
        "cancelled",
        "timed_out",
        "neutral",
        "action_required",
        "success",
      ]) {
        expectExit(yield* runGreen(shell, results(parsed, result), occasion), "nonzero", {
          occasion,
          result,
        });
      }
    }
  });

  it("accepts full hosted recovery even when the skipped planner retains an exclusion", function* () {
    const parsed = yield* workflow();
    const shell = command(green(parsed));
    const stale = JSON.stringify({ local_jobs: "bun-1", bun: [{ shard: 1 }], node: [], deno: [] });
    const recovered = required(parsed, "pull-request");
    expectExit(yield* runGreen(shell, recovered, "pull-request", stale), "zero");
    const mixed = { ...recovered, "test-bun": "skipped", "test-bun-planned": "success" };
    expectExit(yield* runGreen(shell, mixed, "pull-request", stale), "nonzero");
    const neither = { ...recovered };
    for (const id of STATIC) {
      neither[id] = "skipped";
    }
    expectExit(yield* runGreen(shell, neither, "pull-request", stale), "nonzero");
  });

  /** MG9: the gate is what an ordinary pull request offers in composability's place. */
  it("requires main-green to succeed on an ordinary pull request", function* () {
    const parsed = yield* workflow();
    const commandText = command(green(parsed));

    for (const result of ["skipped", "failure", "cancelled"]) {
      const values = required(parsed, "pull-request");
      values["main-green"] = result;
      expectExit(yield* runGreen(commandText, values, "pull-request"), "nonzero", { result });
    }
  });

  /** MG10 and MG11: the repair path buys the lookup, never composability. */
  it("requires both main-green and composability on a repair pull request", function* () {
    const parsed = yield* workflow();
    const commandText = command(green(parsed));

    for (const job of ["main-green", "composability"]) {
      for (const result of ["skipped", "failure", "cancelled"]) {
        const values = required(parsed, "repair");
        values[job] = result;
        expectExit(yield* runGreen(commandText, values, "repair"), "nonzero", { job, result });
      }
    }
  });

  /**
   * MG12: removing the label recomputes this check as an ordinary pull request,
   * where the same results no longer satisfy it — the repair path cannot survive
   * its own label.
   */
  it("stops accepting the repair shape once the label is gone", function* () {
    const parsed = yield* workflow();
    const commandText = command(green(parsed));

    // A repair run that passed: composability ran, main-green was excused.
    const repaired = required(parsed, "repair");
    expectExit(yield* runGreen(commandText, repaired, "repair"), "zero");

    // The same jobs, re-decided without the label, where composability being
    // skipped is now permitted and the gate's own result is not.
    const ordinary = required(parsed, "pull-request");
    ordinary["main-green"] = "skipped";
    expectExit(yield* runGreen(commandText, ordinary, "pull-request"), "nonzero");
  });

  /** MG13: a push proves the base itself, so composability is not optional there. */
  it("requires composability on a main push and excuses main-green", function* () {
    const parsed = yield* workflow();
    const commandText = command(green(parsed));

    for (const result of ["skipped", "failure", "cancelled"]) {
      const values = required(parsed, "push");
      values.composability = result;
      expectExit(yield* runGreen(commandText, values, "push"), "nonzero", { result });
    }

    const excused = required(parsed, "push");
    expectExit(yield* runGreen(commandText, excused, "push"), "zero");
    // "May be skipped" is permission, not a requirement.
    excused["main-green"] = "success";
    expectExit(yield* runGreen(commandText, excused, "push"), "zero");
  });

  it("decides from the event and the labels rather than from a job name alone", function* () {
    const step = green(yield* workflow()).steps[0];

    expect(step?.env?.EVENT).toEqual("${{ github.event_name }}");
    expect(step?.env?.REPAIR).toEqual(
      "${{ contains(github.event.pull_request.labels.*.name, 'ci-main-red-fix') }}",
    );
  });

  it("does not install dependencies", function* () {
    const aggregate = green(yield* workflow());
    const commandText = command(aggregate);

    expect(aggregate.steps.every((step) => step.uses === undefined)).toBe(true);
    expect(commandText).not.toContain("install");
  });
});

/**
 * CP12 — where correctness lives, now that composability no longer duplicates
 * it.
 *
 * The narrowed probe is only safe because every suite it stopped running still
 * runs somewhere that `green` requires. These read the workflow rather than
 * trusting the change that moved them.
 */
describe("the correctness jobs composability no longer duplicates", () => {
  /**
   * How each runtime's exhaustive corpus is invoked, as of #558's sharding.
   *
   * These are matched literally against the workflow and against
   * composability's own commands, so they have to be the real invocations: a
   * stale string here would make the negative assertions below pass by never
   * matching anything.
   */
  const RUNTIME_SUITES: Record<string, string> = {
    "test-deno": "scripts/runtime-tests.ts deno ${{ matrix.shard }}",
    "test-node": "pnpm test:node ${{ matrix.shard }}",
    "test-bun": "bun run test:bun ${{ matrix.shard }}",
  };

  function runs(job: Job): string {
    return job.steps.map((step) => step.run ?? "").join("\n");
  }

  it("still runs each complete runtime corpus once, in a job of its own", function* () {
    const jobs = yield* workflow();

    for (const [id, invocation] of Object.entries(RUNTIME_SUITES)) {
      const found = jobs[id];
      expect({ id, present: found !== undefined }).toEqual({ id, present: true });
      expect(runs(found!)).toContain(invocation);
      const planned = matrixJob(jobs, `${id}-planned`);
      expect(planned.if).toBeUndefined();
      expect(runs(planned)).toContain(invocation);
    }
  });

  it("still requires every one of them, and composability, through green", function* () {
    const jobs = yield* workflow();
    const needs = green(jobs).needs ?? [];

    for (const id of [...Object.keys(RUNTIME_SUITES), "composability", "lint", "site"]) {
      expect(needs).toContain(id);
    }
  });

  it("keeps the site check and build in the site job and nowhere else", function* () {
    const jobs = yield* workflow();
    const site = jobs.site;

    expect(site).toBeDefined();
    expect(runs(site!)).toContain(
      "deno install --entrypoint --frozen site/main.ts site/client.ts site/vite.config.ts",
    );
    expect(runs(site!)).toContain("deno task check");
    expect(runs(site!)).toContain("deno task build");
  });

  /**
   * The whole point of #546: composability runs one command, and that command
   * is not a battery. A runtime suite reappearing here is the regression.
   */
  it("runs one command in composability, and no suite among it", function* () {
    const jobs = yield* workflow();
    const composability = jobs.composability;

    expect(composability).toBeDefined();
    expect(runs(composability!)).toContain("deno task verify:clean");
    // Sharded or not, no runtime corpus may be invoked here by any spelling.
    for (const forbidden of Object.values(RUNTIME_SUITES)) {
      expect(runs(composability!)).not.toContain(forbidden);
    }
    for (const forbidden of [
      "runtime-tests.ts",
      "deno task test",
      "pnpm test:node",
      "bun run test:bun",
      "check:jsr",
      "xmd test",
      "working-directory: site",
    ]) {
      expect(runs(composability!)).not.toContain(forbidden);
    }
  });

  /** All three runtimes are installed because the probe consumes all three. */
  it("installs Deno, Node, pnpm and Bun for the probe", function* () {
    const jobs = yield* workflow();
    const uses = (jobs.composability?.steps ?? []).map((step) => step.uses ?? "").join("\n");

    for (const tool of ["setup-deno", "setup-node", "pnpm/action-setup", "setup-bun"]) {
      expect(uses).toContain(tool);
    }
  });
});

/**
 * CP1/CP13 — what `deno task verify` is, read from the task that defines it.
 *
 * The battery's site applicability and its per-suite deadlines were the two
 * things a caller could still reach for after the coordinator stopped having
 * them, so their absence is asserted where a caller would look.
 */
describe("the verify tasks", () => {
  function* tasks(): Operation<Record<string, string>> {
    const config = JSON.parse(yield* readTextFile(new URL("../../deno.json", import.meta.url)));
    return stringRecord(config.tasks, "deno.json tasks");
  }

  it("runs the probe through the preflight, offline and frozen", function* () {
    const verify = (yield* tasks()).verify ?? "";

    expect(verify).toContain("scripts/preflight.ts scripts/verify.ts");
    expect(verify).toContain("--cached-only");
    expect(verify).toContain("--frozen");
  });

  it("has no --no-site flag left to pass", function* () {
    const config = yield* readTextFile(new URL("../../deno.json", import.meta.url));
    const coordinator = yield* readTextFile(new URL("../lib/verify.ts", import.meta.url));
    const adapter = yield* readTextFile(new URL("../verify.ts", import.meta.url));

    for (const source of [config, coordinator, adapter]) {
      expect(source).not.toContain("--no-site");
    }
  });

  it("carries no per-suite deadline", function* () {
    const coordinator = yield* readTextFile(new URL("../lib/verify.ts", import.meta.url));

    for (const gone of ["TEST_TIMEOUT_MILLISECONDS", "RUNTIME_SUITE_TIMEOUT_MILLISECONDS"]) {
      expect(coordinator).not.toContain(gone);
    }
    expect(coordinator).toContain("PROBE_TIMEOUT_MILLISECONDS");
  });
});

describe("Main Health install-step coverage", () => {
  const DEPS_COMMAND = "bash scripts/ci-prefetch.sh\ndeno task deps";
  const FILESYSTEM_INSTALL_COMMAND =
    "bash scripts/ci-prefetch.sh\ndeno install --entrypoint --frozen packages/runtime/tests/host-files.test.ts";

  it("keeps the prefetch and dependency install in Main Health's install step", function* () {
    const parsed = yield* workflow();
    const allSteps = Object.entries(parsed).flatMap(([id, entry]) =>
      entry.steps.map((step) => ({
        id,
        name: step.name,
        run: step.run?.trim(),
      })),
    );

    const depsSteps = allSteps.filter((step) => step.run === DEPS_COMMAND);
    expect(depsSteps.length).toBeGreaterThan(0);
    for (const step of depsSteps) {
      expect({ id: step.id, name: step.name }).toEqual({ id: step.id, name: INSTALL_STEP });
    }

    const installSteps = allSteps.filter((step) => step.name === INSTALL_STEP);
    expect(installSteps.length).toBeGreaterThan(0);
    for (const step of installSteps) {
      const allowed =
        step.run === DEPS_COMMAND ||
        (step.id === "filesystem-contract" && step.run === FILESYSTEM_INSTALL_COMMAND);
      expect({ id: step.id, run: step.run, allowed }).toEqual({
        id: step.id,
        run: step.run,
        allowed: true,
      });
    }
    expect(
      installSteps.some(
        (step) => step.id === "filesystem-contract" && step.run === FILESYSTEM_INSTALL_COMMAND,
      ),
    ).toBe(true);
  });
});

describe("Deno CI preparation prefetch", () => {
  it("keeps retry markers with failure output and stops on repeated or signal failure", function* () {
    const script = yield* readTextFile(new URL("../ci-prefetch.sh", import.meta.url));
    const step = "bash scripts/ci-prefetch.sh\ndeno task deps";
    for (const [name, first, second, expected] of [
      [
        "recovered",
        1,
        0,
        [
          "task",
          "--frozen",
          "--eval",
          "true",
          "task",
          "--frozen",
          "--eval",
          "true",
          "task",
          "deps",
        ],
      ],
      [
        "repeated",
        1,
        1,
        ["task", "--frozen", "--eval", "true", "task", "--frozen", "--eval", "true"],
      ],
      ["signal", 130, 0, ["task", "--frozen", "--eval", "true"]],
    ] as const) {
      const directory = yield* useTempDirectory("ci-prefetch-");
      yield* ensureDir(join(directory, "scripts"));
      yield* writeTextFile(join(directory, "scripts", "ci-prefetch.sh"), script);
      const count = join(directory, "count");
      const deno = [
        'printf \'%s\\0\' "$@" >> "$DENO_ARGS"',
        'printf x >> "$COUNT_FILE"',
        'case $(wc -c < "$COUNT_FILE" | tr -d "[:space:]") in',
        `  1) echo 'first failure' >&2; exit ${first} ;;`,
        `  2) exit ${second} ;;`,
        "esac",
      ].join("\n");
      const { result, args } = yield* runStep(step, directory, { COUNT_FILE: count }, { deno });
      expect({ name, args }).toEqual({ name, args: [...expected] });
      expect(result.code === 0).toBe(name === "recovered");
      expect(result.stderr).toContain("first failure\n");
      expect(result.stderr.includes("Deno npm prefetch retry")).toBe(name !== "signal");
      expect(result.stderr.includes("Deno npm prefetch complete")).toBe(name === "recovered");
      if (name === "recovered") {
        expect(result.stderr.indexOf("first failure")).toBeLessThan(
          result.stderr.indexOf("Deno npm prefetch retry"),
        );
        expect(result.stderr.indexOf("Deno npm prefetch retry")).toBeLessThan(
          result.stderr.indexOf("Deno npm prefetch complete"),
        );
      }
      expect(result.stdout).not.toContain("Deno npm prefetch");
    }
  });

  it("runs in the owning preparation step before every setup or dependency task", function* () {
    for (const path of [
      ".github/workflows/ci.yml",
      ".github/workflows/main-health.yml",
      ".github/workflows/measure-test-weights.yml",
      ".github/workflows/publish-one.yml",
      ".github/workflows/publish-packages.yml",
      ".github/workflows/release.yml",
    ]) {
      const source = yield* readTextFile(new URL(`../../${path}`, import.meta.url));
      const document = object(matter(`---\n${source}\n---`).data, path);
      const jobs = object(document.jobs, `${path}.jobs`);
      for (const [id, entry] of Object.entries(jobs)) {
        const record = object(entry, `${path}.${id}`);
        if (!("steps" in record)) {
          continue;
        }
        if (!Array.isArray(record.steps)) {
          throw new Error(`${path}.${id}.steps is not an array`);
        }
        for (const entry of record.steps) {
          const step = object(entry, `${path}.${id}.step`);
          const run = typeof step.run === "string" ? step.run : "";
          if (!/(?:^|\n)deno task (?:deps|setup)(?:\n|$)/.test(run)) {
            continue;
          }
          expect({ path, id, name: step.name, run }).toEqual({
            path,
            id,
            name: step.name,
            run: `bash scripts/ci-prefetch.sh\n${run.slice(run.indexOf("deno task "))}`,
          });
        }
      }
    }
  });
});
