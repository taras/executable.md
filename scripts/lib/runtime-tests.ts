/**
 * Running this repository's test corpus under one runtime — whole, or one
 * shard of it.
 *
 * A shard job is told a runtime and an index out of a count, and nothing else.
 * Everything it runs follows from those, the committed weights, and discovery,
 * so two jobs on two runners compute the same split or a file runs twice.
 *
 * Inside a shard the files run one at a time, in sorted order, each in its own
 * process. A failure does not stop the ones after it: a shard that abandoned
 * its remaining files would report one defect and hide the rest, and the point
 * of running the corpus is to learn what is broken. The first failure is what
 * the shard exits with.
 *
 * A Markdown suite runs through the `xmd test` entrypoint of the same runtime,
 * so a shard, a measurement and a local run all launch it the same way.
 */
import { exit, until } from "effection";
import type { Context, Operation } from "effection";
import { createContext } from "effection";
import { exec, Stdio } from "@effectionx/process";
import { exists, readTextFile } from "@effectionx/fs";
import { timebox } from "@effectionx/timebox";
import { launchEnvironment, shellQuote } from "@executablemd/test-support/launch";
import { readlink } from "node:fs/promises";
import { posix } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { DOCUMENT_SUITES } from "./markdown-suites.ts";
import type { Selector } from "./affected-tests.ts";
import {
  applicableTestFiles,
  isManualOnlyTestFile,
  isMarkdownSuite,
  listTestFiles,
  MANUAL_ONLY_TEST_ARTIFACT,
  MANUAL_ONLY_TEST_PREFIX,
} from "./test-files.ts";
import { testShard } from "./test-shards.ts";
import type { Shard } from "./test-shards.ts";
import { parseTestWeights, weightsFile } from "./test-weights.ts";
import type { TestWeights } from "./test-weights.ts";
import { exclusions, parseRuntime, RUNTIMES } from "../runtime-test-exclusions.ts";
import type { Runtime } from "../runtime-test-exclusions.ts";

interface Runner {
  command: string;
  prefix: string[];
  /**
   * Flags that only mean anything when the runner could otherwise run more than
   * one file at a time. They belong to the one-file command, not to the corpus
   * one, so adding them here does not slow the whole-corpus invocation down.
   */
  serial: string[];
}

/** A program, its exact argument vector, and the environment it replaces this process's with. */
export interface Launch {
  command: string;
  arguments: string[];
  /** Absent for a TypeScript runner, which inherits this process's environment. */
  env?: Record<string, string>;
}

/** The checkout this runner belongs to, which supplies every CLI entrypoint it launches. */
const CHECKOUT = new URL("../../", import.meta.url);

function checkoutPath(path: string): string {
  return fileURLToPath(new URL(path, CHECKOUT));
}

/**
 * The prepared Deno CLI. Fixture documents run their real workflow under it
 * whichever runtime runs the suite, because the run profile they exercise is
 * the Deno host's.
 */
function denoCli(): string[] {
  return [
    "deno",
    "run",
    "--quiet",
    "--allow-all",
    "--node-modules-dir=manual",
    "--cached-only",
    "--frozen",
    checkoutPath("packages/cli/src/deno.ts"),
  ];
}

function cliEntry(runtime: Runtime): string[] {
  if (runtime === "deno") {
    return denoCli();
  }
  if (runtime === "node") {
    return [
      "tsx",
      "--tsconfig",
      checkoutPath("tsconfig.node.json"),
      checkoutPath("packages/cli/src/node.ts"),
    ];
  }
  return ["bun", checkoutPath("packages/cli/src/bun.ts")];
}

/** The suites whose roles are the production ones rather than the general fixture components. */
const PRODUCTION_SUITES = new Set([
  "Preparation",
  "ProductionRole",
  "ProductionRoleInstructions",
  "ProductionRoleResponse",
  "ProductionRoleSonnet",
  "Submission",
]);

/**
 * Each suite's whole-launch deadline, in milliseconds. Implementation and the
 * grouped ProductionRole and Workflow suites have none.
 */
export const MARKDOWN_DEADLINES: Record<string, number> = {
  ArtifactReturn: 120_000,
  ArtifactReturnRecovery: 120_000,
  DecisionResolution: 300_000,
  Delivery: 300_000,
  DeliveryProgressCompletion: 120_000,
  DeliverySummaryRepair: 120_000,
  Friction: 180_000,
  LaunchPolicy: 120_000,
  LaunchPolicyHold: 120_000,
  Preparation: 420_000,
  Submission: 120_000,
};

function suiteName(file: string): string {
  return file.replace(/^.*\//, "").replace(/\.test\.md$/, "");
}

/** Where the artifact-return suites keep their storage evidence, when the caller asks. */
function retainedEvidence(suite: string): Record<string, string> {
  const evidence = process.env.XMD_ARTIFACT_RETURN_EVIDENCE;
  return suite.startsWith("ArtifactReturn") && evidence !== undefined
    ? { XMD_ARTIFACT_RETURN_EVIDENCE: evidence }
    : {};
}

/**
 * `xmd test <file>` under `runtime`. The adversarial suites also receive
 * their fixture plugin and absolute component directories.
 */
function markdownCommand(
  runtime: Runtime,
  file: string,
  root: URL,
  options: TestLaunchOptions,
): Launch {
  const [command, ...entry] = cliEntry(runtime);
  const args = [...entry, "test", file];
  if (options.compactReport) {
    args.push("--reporter=failures");
  }
  const document = DOCUMENT_SUITES.get(file);
  if (document !== undefined) {
    return {
      command,
      arguments: [
        ...args,
        ...(runtime === "deno" && document.worker
          ? ["--plugin", checkoutPath("packages/cli/tests/fixtures/prepared-test-worker.mjs")]
          : []),
      ],
      env: launchEnvironment(),
    };
  }
  const suite = suiteName(file);
  const example = (path: string) =>
    fileURLToPath(new URL(`examples/adversarial-implementation/${path}`, root));
  const fixture = (subcommand: string[]) => [...denoCli(), ...subcommand].map(shellQuote).join(" ");
  return {
    command,
    arguments: [
      ...args,
      "--plugin",
      checkoutPath("packages/cli/tests/fixtures/workflow-test-permissions.mjs"),
      "--include",
      example(PRODUCTION_SUITES.has(suite) ? "tests/production-components" : "tests/components"),
      "--include",
      example("components"),
    ],
    env: launchEnvironment({
      XMD_EXAMPLE_COMMAND: fixture(["run", "--allow-absolute"]),
      XMD_EXAMPLE_TEST_COMMAND: fixture(["test"]),
      ...retainedEvidence(suite),
    }),
  };
}

/**
 * Bun caps each test at 5s by default, which Deno and Node do not. Suites that
 * spawn a CLI or a worker need a larger base cap.
 */
const BUN_TEST_TIMEOUT_MS = 300_000;

export const RUNNERS: Record<Runtime, Runner> = {
  deno: { command: "deno", prefix: ["test", "--allow-all", "--frozen"], serial: [] },
  node: {
    command: "tsx",
    prefix: ["--tsconfig", "tsconfig.node.json", "--test"],
    // Node's test runner spreads files across a worker per core by default, so
    // one file at a time is a property of the command rather than of how many
    // paths it was handed.
    serial: ["--test-concurrency=1"],
  },
  bun: { command: "bun", prefix: ["test", `--timeout=${BUN_TEST_TIMEOUT_MS}`], serial: [] },
};

interface TestLaunchOptions {
  compactReport?: boolean;
}

/**
 * Build the command that runs one test file alone under `runtime`.
 *
 * Weight measurement times this command, and a shard invokes it once per
 * assigned file — so the millisecond a weight records is the millisecond that
 * shard will spend, rather than a fraction of some larger invocation.
 */
export function oneFileCommand(
  runtime: Runtime,
  file: string,
  root: URL = CHECKOUT,
  options: TestLaunchOptions = {},
): Launch {
  if (isMarkdownSuite(file)) {
    return markdownCommand(runtime, file, root, options);
  }
  const runner = RUNNERS[runtime];
  return {
    command: runner.command,
    arguments: [
      ...runner.prefix,
      ...runner.serial,
      ...(runtime === "deno" && options.compactReport ? ["--reporter=dot"] : []),
      file,
    ],
  };
}

/**
 * A child killed by a signal reports no numeric code, and reporting success
 * for it would let a crashed runner pass CI.
 */
export function exitCode(status: { code?: number | null }): number {
  return status.code ?? 1;
}

/** Runs one launch — a test file, or a native batch of them — and settles with its exit status. */
export type RunLaunch = (launch: Launch & { cwd: string }) => Operation<number>;

/**
 * The seam a measurement and a shard both run through. The default spawns the
 * real runner and streams its output to this process's own; a test substitutes
 * one that records what it was asked to run.
 *
 * `exec` puts each child in its own process group and owns it for the lifetime
 * of the operation, so halting a shard halts the file it is running rather than
 * orphaning it.
 */
export const TestRuns: Context<RunLaunch> = createContext<RunLaunch>(
  "runtime-tests.runs",
  spawnLaunch,
);

/** The real runner `TestRuns` defaults to, for a test that adjusts a launch before running it. */
export function* spawnLaunch(launch: Launch & { cwd: string }): Operation<number> {
  return exitCode(
    yield* exec(launch.command, {
      arguments: launch.arguments,
      cwd: launch.cwd,
      env: launch.env,
    }).join(),
  );
}

/**
 * The prepared dependency link a Markdown suite must leave as it found it. Its
 * fixtures run nested Deno commands against the same checkout, and one that
 * relinked `node_modules` would change what every later file imports.
 */
export const PREPARED_LINK = "node_modules/effection";

function* preparedLink(root: URL): Operation<string | undefined> {
  try {
    return yield* until(readlink(fileURLToPath(new URL(PREPARED_LINK, root))));
  } catch {
    return undefined;
  }
}

/**
 * Run `file` alone under `runtime`, from `root`.
 *
 * A Markdown suite observes any applicable whole-launch deadline and leaves
 * the prepared dependency link as it found it. A changed or missing link
 * fails the file. An earlier failure retains its own status.
 */
export function* runOneFile(
  runtime: Runtime,
  file: string,
  root: URL,
  options: TestLaunchOptions = {},
): Operation<number> {
  const run = yield* TestRuns.expect();
  const launch = { ...oneFileCommand(runtime, file, root, options), cwd: fileURLToPath(root) };
  if (!isMarkdownSuite(file)) {
    return yield* run(launch);
  }
  const before = yield* preparedLink(root);
  const document = DOCUMENT_SUITES.get(file);
  const deadline =
    document === undefined
      ? MARKDOWN_DEADLINES[suiteName(file)]
      : (document.deadline ?? (runtime === "bun" ? BUN_TEST_TIMEOUT_MS : undefined));
  const launchSuite = () => run(launch);
  const status =
    deadline === undefined
      ? yield* launchSuite()
      : yield* withDeadline(file, deadline, launchSuite);
  const after = yield* preparedLink(root);
  if (after === before) {
    return status;
  }
  console.error(
    `${file} changed the prepared dependency link ${PREPARED_LINK}: ${before ?? "absent"} -> ${after ?? "absent"}`,
  );
  return status === 0 ? 1 : status;
}

/** `launch`'s status, or 1 once its child is gone when it outlived `deadline` milliseconds. */
export function* withDeadline(
  file: string,
  deadline: number,
  launch: () => Operation<number>,
): Operation<number> {
  const settled = yield* timebox(deadline, launch);
  if (!settled.timeout) {
    return settled.value;
  }
  console.error(`${file} exceeded its ${deadline}ms deadline and was stopped`);
  return 1;
}

/** `current` unless it succeeded, so the earliest failure is the one kept. */
function firstFailure(current: number, next: number): number {
  return current === 0 ? next : current;
}

/**
 * `typescript` in one native invocation, then each Markdown suite alone. The
 * first failure is the status; a failure in one portion does not skip the other.
 */
function* runBatch(
  runtime: Runtime,
  typescript: string[],
  markdown: string[],
  root: URL,
): Operation<number> {
  const run = yield* TestRuns.expect();
  const runner = RUNNERS[runtime];
  let status =
    typescript.length === 0
      ? 0
      : yield* run({
          command: runner.command,
          arguments: [...runner.prefix, ...typescript],
          cwd: fileURLToPath(root),
        });
  for (const file of markdown) {
    status = firstFailure(status, yield* runOneFile(runtime, file, root));
  }
  return status;
}

/** The whole applicable corpus under `runtime`. */
export function* runSuite(runtime: Runtime, root: URL): Operation<number> {
  const files = yield* applicableTestFiles(runtime, root);
  return yield* runBatch(
    runtime,
    files.filter((file) => !isMarkdownSuite(file)),
    files.filter(isMarkdownSuite),
    root,
  );
}

/**
 * Exactly the test files `paths` name, as discovery spells them and once each.
 *
 * Every name is checked before anything starts, because a runner does not: Bun
 * passes when one of several named files is missing, and a file this runtime
 * excludes would report failures its manifest entry already explains.
 */
export function* namedTestFiles(runtime: Runtime, paths: string[], root: URL): Operation<string[]> {
  const discovered = new Set(yield* listTestFiles(root));
  const excluded = new Map(exclusions[runtime].map((entry) => [entry.path, entry]));
  const files = new Set<string>();
  const refusals: string[] = [];
  for (const path of paths) {
    const file = path.replace(/^\.\//, "");
    const exclusion = excluded.get(file);
    if (!discovered.has(file)) {
      refusals.push(`not a repository test file: ${path}`);
    } else if (exclusion !== undefined) {
      refusals.push(
        `excluded from ${runtime}: ${file}\n  ${exclusion.reason}\n  ${exclusion.issue}`,
      );
    } else {
      files.add(file);
    }
  }
  if (refusals.length > 0) {
    throw new Error(refusals.join("\n"));
  }
  return [...files];
}

/**
 * Run `files`, which `namedTestFiles` resolved, under `runtime`.
 *
 * The leading `./` makes each TypeScript path a file to Bun. A bare path is a
 * substring filter there and also selects any nested copy that ends with it.
 */
export function runNamedFiles(runtime: Runtime, files: string[], root: URL): Operation<number> {
  return runBatch(
    runtime,
    files.filter((file) => !isMarkdownSuite(file)).map((file) => `./${file}`),
    files.filter(isMarkdownSuite),
    root,
  );
}

// These Deno test options consume the next token when written without "=".
const DENO_TEST_SEPARATE_VALUE_FLAGS = new Set([
  "--cert",
  "--conditions",
  "--config",
  "--coverage-threshold",
  "--ext",
  "--filter",
  "--import",
  "--import-map",
  "--importmap",
  "--inspect-publish-uid",
  "--junit-path",
  "--linker",
  "--location",
  "--log-level",
  "--min-dep-age",
  "--minimum-dependency-age",
  "--node-modules-linker",
  "--preload",
  "--related",
  "--repeats",
  "--reporter",
  "--require",
  "--retry",
  "--seed",
  "--shard",
]);

// In a short option group, -c and -L take a separate value only at the end.
const DENO_TEST_SHORT_SEPARATE_VALUE = /^-[AEhINPqRrSuVvW]*[cL]$/;

function denoManualOnlyIgnore(paths: string[] = []): string {
  return `--ignore=**/${MANUAL_ONLY_TEST_PREFIX}**,!**/${MANUAL_ONLY_TEST_ARTIFACT}${paths.map((path) => `,!**/${path}`).join("")}`;
}

function normalizedRepositoryPath(path: string): string {
  const normalized = posix.normalize(path.replaceAll("\\", "/"));
  return normalized.startsWith("./") ? normalized.slice(2) : normalized;
}

/**
 * `deno task test`. With no arguments it runs discovered native tests except
 * manual-only Workflow files, followed by every applicable Markdown suite.
 * Deno's affected selectors keep their native meaning within that selection.
 * An applicable Markdown suite is selected by naming its path, beside any
 * native test paths, with no Deno options or test arguments.
 */
export function* localDenoTests(args: string[], root: URL): Operation<number> {
  const run = yield* TestRuns.expect();
  const native = (selected: string[], manualOnlyPaths: string[] = []) =>
    run({
      command: RUNNERS.deno.command,
      arguments: [...RUNNERS.deno.prefix, denoManualOnlyIgnore(manualOnlyPaths), ...selected],
      cwd: fileURLToPath(root),
    });

  if (args.length === 0) {
    let status = yield* native([]);
    for (const file of (yield* applicableTestFiles("deno", root)).filter(isMarkdownSuite)) {
      status = firstFailure(status, yield* runOneFile("deno", file, root));
    }
    return status;
  }
  const explicitManualOnlyNativePaths = new Set<string>();
  const candidates: string[] = [];
  const flags: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg.startsWith("-") && arg !== "-") {
      flags.push(arg);
      // Deno passes arguments after this separator to the tests.
      if (arg === "--") {
        break;
      }
      if (
        DENO_TEST_SEPARATE_VALUE_FLAGS.has(arg) ||
        DENO_TEST_SHORT_SEPARATE_VALUE.test(arg) ||
        (arg === "--lock" && !args[index + 1]?.startsWith("-"))
      ) {
        index++;
      }
    } else if (arg.endsWith(".test.ts")) {
      const path = normalizedRepositoryPath(arg);
      if (isManualOnlyTestFile(path)) {
        explicitManualOnlyNativePaths.add(path);
      }
    } else if (isMarkdownSuite(arg)) {
      candidates.push(arg);
    }
  }
  const manualOnlyPaths =
    explicitManualOnlyNativePaths.size === 0
      ? []
      : (yield* listTestFiles(root)).filter((path) => explicitManualOnlyNativePaths.has(path));
  if (candidates.length === 0) {
    return yield* native(args, manualOnlyPaths);
  }

  const suites = new Set((yield* applicableTestFiles("deno", root)).filter(isMarkdownSuite));
  const markdown = candidates.filter((path) => suites.has(path.replace(/^\.\//, "")));
  if (markdown.length === 0) {
    return yield* native(args, manualOnlyPaths);
  }

  if (flags.length > 0) {
    console.error(
      `a Markdown suite is selected by its path alone; remove ${flags.join(" ")} or run the Markdown paths separately`,
    );
    return 1;
  }
  const selected = new Set(markdown);
  const nativePaths = args.filter((arg) => !selected.has(arg));
  let status = nativePaths.length === 0 ? 0 : yield* native(nativePaths, manualOnlyPaths);
  for (const path of markdown) {
    status = firstFailure(status, yield* runOneFile("deno", path.replace(/^\.\//, ""), root));
  }
  return status;
}

/** Which shard of how many, as a matrix job spells it. */
export interface ShardSelection {
  index: number;
  count: number;
}

/**
 * `<index>/<count>`, or `undefined` when it is not that.
 *
 * Deliberately strict: only digits, and only in that shape. A selection that
 * parsed loosely would let `3/` or `03/6` name a shard nobody assigned.
 */
export function parseShardSelection(value: string): ShardSelection | undefined {
  const matched = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value);
  if (matched === null) {
    return undefined;
  }
  const index = Number(matched[1]);
  const count = Number(matched[2]);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count)) {
    return undefined;
  }
  return { index, count };
}

export interface ShardOutcome {
  /** Every file this shard actually invoked, in the order it invoked them. */
  ran: string[];
  /** The first file that did not succeed, and what it exited with. */
  failure?: { file: string; status: number };
}

/**
 * Invoke each of `files` alone, in order, and report what happened.
 *
 * Native output is not captured, transformed, or summarized here — the child
 * writes to this process's own streams, so a failure's complete text reaches
 * the log exactly as the runner produced it.
 */
export function* runShardFiles(
  runtime: Runtime,
  files: string[],
  root: URL,
): Operation<ShardOutcome> {
  const ran: string[] = [];
  let failure: { file: string; status: number } | undefined;
  const encoder = new TextEncoder();

  for (const file of files) {
    ran.push(file);
    if (isMarkdownSuite(file)) {
      yield* Stdio.operations.stderr(encoder.encode(`Running ${file}\n`));
    }
    const status = yield* runOneFile(runtime, file, root, { compactReport: true });
    if (status !== 0 && failure === undefined) {
      failure = { file, status };
    }
  }

  return { ran, failure };
}

/** What a shard prints before it invokes its first file. */
export function describeShard(corpus: string, shard: Shard): string {
  return [
    `${corpus} shard ${shard.index}/${shard.count}: ${shard.files.length} files, ${shard.weight}ms predicted`,
    ...shard.files.map((file) => `  ${file}`),
    ...shard.unmeasured.map(
      (file) => `  unmeasured, charged the heaviest recorded weight: ${file}`,
    ),
  ].join("\n");
}

const USAGE = `usage: runtime-tests.ts <${RUNTIMES.join("|")}> [<index>/<count> | <test file>...]
       runtime-tests.ts bun --changed[=<ref>] | --related=<path>`;

/**
 * The selector `selection` asks for, or `undefined` when it names files.
 *
 * A selector stands alone: beside a path or another selector it could mean
 * their union or their overlap, so the combination is refused.
 */
export function parseSelector(selection: string[]): Selector | undefined {
  if (!selection.some((arg) => /^--(changed|related)(=|$)/.test(arg))) {
    return undefined;
  }
  if (selection.length > 1) {
    throw new Error(
      "--changed and --related select tests on their own; remove the other arguments",
    );
  }
  const [flag, value] = selection[0].split(/=(.*)/s);
  if (flag === "--changed" && value === undefined) {
    return { by: "changed" };
  }
  if (value === undefined || value === "") {
    throw new Error(
      `${flag} needs a value: ${flag === "--changed" ? "a ref" : "a path"} after "="`,
    );
  }
  return flag === "--changed" ? { by: "changed", since: value } : { by: "related", path: value };
}

/**
 * The Bun test files a change reaches, after reporting how they were chosen.
 *
 * Only Bun selects here. Deno has its own `--changed` and `--related`, which
 * `deno task test` forwards to.
 */
export function* affectedBunFiles(selector: Selector, root: URL): Operation<string[]> {
  // Loaded here because it brings the TypeScript compiler, which no shard needs.
  const { affectedTests } = yield* until(import("./affected-tests.ts"));
  const { files, notes } = yield* affectedTests(selector, root);
  const runnable = new Set(yield* applicableTestFiles("bun", root));
  for (const note of notes) {
    console.error(note);
  }
  for (const file of files.filter((candidate) => !runnable.has(candidate))) {
    console.error(`affected, but excluded from bun: ${file}`);
  }
  return files.filter((file) => runnable.has(file));
}

/** The committed weights, which every partition reads. */
export function* readTestWeights(root: URL): Operation<TestWeights> {
  const path = weightsFile(root);

  // Named before it is read: a shard cannot be assigned without weights, and
  // "ENOENT" does not tell an operator that the answer is a dispatched
  // measurement rather than a missing checkout.
  if (!(yield* exists(path))) {
    throw new Error(
      `${fileURLToPath(path)} is missing; dispatch the "Measure test weights" workflow against this ref and commit the artifact it uploads`,
    );
  }

  return parseTestWeights(yield* readTextFile(path));
}

/** The applicable corpus and the recorded weights, resolved into one shard. */
function* selectShard(runtime: Runtime, root: URL, selection: ShardSelection): Operation<Shard> {
  const files = yield* applicableTestFiles(runtime, root);
  const weights = yield* readTestWeights(root);
  return testShard(files, weights.runtimes[runtime], selection.index, selection.count);
}

/**
 * Run `runtime`'s tests and exit with what they reported.
 *
 * With no selection this is the whole applicable corpus — its TypeScript in one
 * native invocation, which is what a human debugging the suite wants and what
 * `test:node` and `test:bun` have always done, then each Markdown suite. One
 * `<index>/<count>` is that shard, file by file. Anything else names test files,
 * which run as the whole corpus does. Under Bun, `--changed` and `--related`
 * choose those files.
 */
export function* runtimeTests(runtime: string, selection: string[], root: URL): Operation<void> {
  const selected = parseRuntime(runtime);
  if (selected === undefined) {
    console.error(USAGE);
    yield* exit(1);
    return;
  }

  if (selection.length === 0) {
    const files = yield* applicableTestFiles(selected, root);

    // The gap belongs in the log: a silent exclusion reads as full coverage.
    for (const entry of exclusions[selected]) {
      console.error(
        `excluded from ${selected}: ${entry.path}\n  ${entry.reason}\n  ${entry.issue}`,
      );
    }
    console.error(`running ${files.length} test files under ${selected}`);

    yield* exit(yield* runSuite(selected, root));
    return;
  }

  const parsed = selection.length === 1 ? parseShardSelection(selection[0]) : undefined;
  if (parsed === undefined) {
    let files: string[];
    let heading = `named for ${selected}:`;
    try {
      const selector = selected === "bun" ? parseSelector(selection) : undefined;
      if (selector === undefined) {
        files = yield* namedTestFiles(selected, selection, root);
      } else {
        files = yield* affectedBunFiles(selector, root);
        heading =
          files.length === 0 ? "no bun test file is affected" : `affected for bun: ${files.length}`;
      }
    } catch (error) {
      console.error(`${error instanceof Error ? error.message : error}\n${USAGE}`);
      yield* exit(1);
      return;
    }
    console.error([heading, ...files.map((file) => `  ${file}`)].join("\n"));
    yield* exit(yield* runNamedFiles(selected, files, root));
    return;
  }

  // Resolved before a single process is spawned, so an index nobody assigned,
  // a count out of range, or unreadable weights cost a message rather than a
  // partial run that looks like a pass.
  let shard: Shard;
  try {
    shard = yield* selectShard(selected, root, parsed);
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : error}`);
    yield* exit(1);
    return;
  }

  console.error(describeShard(selected, shard));

  const outcome = yield* runShardFiles(selected, shard.files, root);
  const ran = `${selected} shard ${shard.index}/${shard.count}: ${outcome.ran.length} of ${shard.files.length} files ran`;

  if (outcome.failure === undefined) {
    console.error(`${ran}, all passed`);
    yield* exit(0);
    return;
  }

  console.error(`${ran}; first failure ${outcome.failure.file} exited ${outcome.failure.status}`);
  yield* exit(outcome.failure.status);
}
