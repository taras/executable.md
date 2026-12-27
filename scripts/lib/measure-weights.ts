/**
 * Produce a measurement: run every applicable test file of one runtime, or
 * every REPL Bench journey on one host, alone, through the command CI uses, and
 * record what each one took — then, once every runtime and every host has a
 * complete record from the same run, assemble them into the committed weights.
 *
 * Kept apart from `test-weights.ts` on purpose. Reading a weight is what every
 * shard job does, on every runner; measuring one spawns hundreds of processes
 * and belongs to a single dispatched workflow.
 */
import type { Operation } from "effection";
import { exists, readTextFile } from "@effectionx/fs";
import { basename } from "node:path";

import { replaceThroughStaging } from "./staged-write.ts";
import { listBenchJourneys, runJourneys } from "./bench-journeys.ts";
import { applicableTestFiles } from "./test-files.ts";
import { readTestWeights, runOneFile } from "./runtime-tests.ts";
import {
  BENCH_HOSTS,
  benchMeasurementFile,
  formatBenchMeasurement,
  formatRuntimeMeasurement,
  formatTestWeights,
  measurementFile,
  parseBenchMeasurement,
  parseRuntimeMeasurement,
  RUN_FIELDS,
  TestWeightsError,
  WEIGHTS_VERSION,
} from "./test-weights.ts";
import type {
  BenchHost,
  BenchMeasurement,
  BenchWeights,
  MeasuredFile,
  Measurement,
  RunAttempt,
  RunIdentity,
  RuntimeMeasurement,
  TestWeights,
  WeightSource,
} from "./test-weights.ts";
import { RUNTIMES } from "../runtime-test-exclusions.ts";
import type { Runtime } from "../runtime-test-exclusions.ts";

interface Corpus {
  /** What is measured, as the log names it. */
  name: string;
  applicable: string[];
  source: WeightSource;
  run(file: string): Operation<number>;
  write(measurement: Measurement): Operation<void>;
}

/**
 * Time every file of `corpus`, one file per process, and keep its record
 * current as it goes.
 *
 * The record is rewritten before the first file and after every one, so a job
 * that is cut off leaves a `partial` record holding every file that finished.
 * A failing file stops the measurement and is recorded as `failed`, because a
 * corpus that cannot pass is a corpus whose timings describe an error path
 * rather than a test run. Only `complete` is ever assembled into weights.
 */
function* measureCorpus(corpus: Corpus): Operation<Measurement> {
  const { name, applicable, source } = corpus;
  const measured: MeasuredFile[] = [];
  const recorded = (
    status: Measurement["status"],
    failure: Measurement["failure"] = null,
  ): Measurement => ({ status, source, applicable, measured: [...measured], failure });

  yield* corpus.write(recorded("partial"));
  console.error(`measuring ${applicable.length} test files under ${name}`);

  for (const file of applicable) {
    const started = performance.now();
    const code = yield* corpus.run(file);
    // The schema admits positive integers only, and a file that finishes in
    // under half a millisecond would otherwise round to a weight of zero.
    const ms = Math.max(1, Math.round(performance.now() - started));

    if (code !== 0) {
      yield* corpus.write(recorded("failed", { file, status: code }));
      throw new Error(
        `${name} exited ${code} on ${file}; measurement stopped after ${measured.length} of ${applicable.length} files and recorded it as failed`,
      );
    }

    measured.push({ file, ms });
    yield* corpus.write(recorded("partial"));
    console.error(`  ${file} ${ms}ms`);
  }

  const complete = recorded("complete");
  yield* corpus.write(complete);
  return complete;
}

/** Time every file `runtime` applies, keeping `target` current. */
export function* measureRuntime(
  runtime: Runtime,
  root: URL,
  source: WeightSource,
  target: URL,
): Operation<RuntimeMeasurement> {
  const measurement = yield* measureCorpus({
    name: runtime,
    applicable: yield* applicableTestFiles(runtime, root),
    source,
    run: (file) => runOneFile(runtime, file, root, { compactReport: true }),
    write: (current) =>
      replaceThroughStaging(target, formatRuntimeMeasurement({ runtime, ...current })),
  });
  return { runtime, ...measurement };
}

/** Time every Bench journey on `host`, the machine this runs on, keeping `target` current. */
export function* measureJourneys(
  host: BenchHost,
  root: URL,
  source: WeightSource,
  target: URL,
): Operation<BenchMeasurement> {
  const measurement = yield* measureCorpus({
    name: `${host} journeys`,
    applicable: yield* listBenchJourneys(root),
    source,
    run: (file) => runJourneys([file], root),
    write: (current) => replaceThroughStaging(target, formatBenchMeasurement({ host, ...current })),
  });
  return { host, ...measurement };
}

function described(paths: string[]): string {
  return paths.length <= 5
    ? paths.join(", ")
    : `${paths.slice(0, 5).join(", ")} and ${paths.length - 5} more`;
}

/** What the other records are held to: the first record present, and what it is called. */
interface Reference {
  name: string;
  source: WeightSource;
}

/** `deno 2.9.5` without the target after it, which differs between hosts by design. */
function denoRelease(version: string): string {
  return version.split(" ").slice(0, 2).join(" ");
}

function provenanceProblems(
  name: string,
  source: WeightSource,
  identity: RunIdentity,
  reference: Reference,
  comparable: (field: Runtime, version: string) => string = (_field, version) => version,
): string[] {
  const problems: string[] = [];
  for (const field of RUN_FIELDS) {
    if (source[field] !== identity[field]) {
      problems.push(`${name} was measured with ${field} ${source[field]}, not ${identity[field]}`);
    }
  }
  for (const field of RUNTIMES) {
    if (comparable(field, source[field]) !== comparable(field, reference.source[field])) {
      problems.push(
        `${name} was measured with ${field} ${source[field]}, but ${reference.name} with ${reference.source[field]}`,
      );
    }
  }
  return problems;
}

/** Why a record that did not finish cannot be used, or nothing when it did. */
function completionProblems(name: string, measurement: Measurement): string[] {
  if (measurement.status === "complete") {
    return [];
  }
  const stopped =
    measurement.failure === null
      ? ""
      : `; ${measurement.failure.file} exited ${measurement.failure.status}`;
  return [
    `${name} is ${measurement.status}: ${measurement.measured.length} of ${measurement.applicable.length} files passed${stopped}`,
  ];
}

function measuredWeights(measurement: Measurement): Record<string, number> {
  return Object.fromEntries(measurement.measured.map((entry) => [entry.file, entry.ms]));
}

function coverageProblems(name: string, measurement: Measurement, applicable: string[]): string[] {
  const problems: string[] = [];
  const expected = new Set(applicable);

  if (measurement.applicable.join("\n") !== applicable.join("\n")) {
    problems.push(
      `${name} was measured against a corpus of ${measurement.applicable.length} files, but this checkout applies ${applicable.length}`,
    );
  }

  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const { file } of measurement.measured) {
    if (seen.has(file)) {
      duplicated.add(file);
    }
    seen.add(file);
  }
  const missing = applicable.filter((file) => !seen.has(file));
  const unexpected = [...seen].filter((file) => !expected.has(file));

  if (duplicated.size > 0) {
    problems.push(`${name} measured more than once: ${described([...duplicated])}`);
  }
  if (missing.length > 0) {
    problems.push(
      `${name} has no measurement for ${missing.length} applicable files: ${described(missing)}`,
    );
  }
  if (unexpected.length > 0) {
    problems.push(`${name} measured files this checkout does not apply: ${described(unexpected)}`);
  }
  return problems;
}

/** Every corpus this checkout applies, which a measurement must cover exactly. */
export interface AppliedCorpora {
  runtimes: Record<Runtime, string[]>;
  journeys: string[];
}

export interface Measurements {
  runtimes: Partial<Record<Runtime, RuntimeMeasurement>>;
  journeys: Partial<Record<BenchHost, BenchMeasurement>>;
}

function journeysName(host: BenchHost): string {
  return `${host} journeys`;
}

function absentJourneys(measurements: Measurements["journeys"]): string[] {
  return BENCH_HOSTS.filter((host) => measurements[host] === undefined).map(journeysName);
}

function refusedAssembly(problems: string[]): TestWeightsError {
  return new TestWeightsError(
    `the measurement cannot be assembled:\n${problems.map((problem) => `  ${problem}`).join("\n")}`,
  );
}

/**
 * Both hosts' journey weights, and every reason a recorded host cannot supply
 * them. A host with no record leaves the weights out, for the caller to name
 * beside whatever else is absent.
 */
function checkJourneys(
  run: RunAttempt,
  journeys: string[],
  measurements: Measurements["journeys"],
  reference: Reference | undefined,
): { problems: string[]; weights: Record<BenchHost, BenchWeights> | undefined } {
  const problems: string[] = [];
  const weights: Partial<Record<BenchHost, BenchWeights>> = {};
  for (const host of BENCH_HOSTS) {
    const measurement = measurements[host];
    if (measurement === undefined || reference === undefined) {
      continue;
    }
    const name = journeysName(host);
    if (measurement.host !== host) {
      problems.push(`the ${name} record describes ${measurement.host}`);
      continue;
    }
    problems.push(
      ...provenanceProblems(
        name,
        measurement.source,
        { ...run, runner: host },
        reference,
        (field, version) => (field === "deno" ? denoRelease(version) : version),
      ),
      ...completionProblems(name, measurement),
      ...(measurement.status === "complete" ? coverageProblems(name, measurement, journeys) : []),
    );
    weights[host] = { source: measurement.source, files: measuredWeights(measurement) };
  }
  const { "macos-latest": macos, "ubuntu-latest": ubuntu } = weights;
  return {
    problems,
    weights:
      macos === undefined || ubuntu === undefined
        ? undefined
        : { "macos-latest": macos, "ubuntu-latest": ubuntu },
  };
}

/**
 * `weights` with its journey section replaced by both hosts' records of `run`.
 *
 * The runtime weights and their provenance are `weights`'s own: a run whose
 * runtime measurement did not finish can still supply its journeys, and
 * nothing here attributes a runtime weight to that run.
 */
function installJourneys(
  weights: TestWeights,
  run: RunAttempt,
  journeys: string[],
  measurements: Measurements["journeys"],
): TestWeights {
  const absent = absentJourneys(measurements);
  const [first] = BENCH_HOSTS.flatMap((host) => {
    const measurement = measurements[host];
    return measurement ? [{ name: journeysName(host), source: measurement.source }] : [];
  });
  const bench = checkJourneys(run, journeys, measurements, first);
  const problems = [
    ...(absent.length > 0 ? [`no measurement was recorded for ${absent.join(", ")}`] : []),
    ...bench.problems,
  ];
  if (problems.length > 0 || bench.weights === undefined) {
    throw refusedAssembly(problems);
  }
  return { ...weights, benchJourneys: bench.weights };
}

/**
 * The committed weights, from one complete record per runtime and one complete
 * journey record per host.
 *
 * Every job must have finished, in the run `identity` names, under the same
 * toolchain versions as the others, and covering exactly the corpus this
 * checkout applies — each file once. A journey record names its own host as
 * its runner. Anything else is refused with every problem named, because
 * weights stitched from different runs, or missing a file, would carry a
 * provenance no single measurement supports.
 */
export function assembleTestWeights(
  identity: RunIdentity,
  applied: AppliedCorpora,
  measurements: Measurements,
): TestWeights {
  const problems: string[] = [];
  const absent = [
    ...RUNTIMES.filter((runtime) => measurements.runtimes[runtime] === undefined),
    ...absentJourneys(measurements.journeys),
  ];
  if (absent.length > 0) {
    problems.push(`no measurement was recorded for ${absent.join(", ")}`);
  }

  const first = RUNTIMES.map((runtime) => measurements.runtimes[runtime]).find(
    (measurement) => measurement !== undefined,
  );
  const reference = first && { name: first.runtime, source: first.source };
  const runtimes: Record<Runtime, Record<string, number>> = { deno: {}, node: {}, bun: {} };

  for (const runtime of RUNTIMES) {
    const measurement = measurements.runtimes[runtime];
    if (measurement === undefined || reference === undefined) {
      continue;
    }
    if (measurement.runtime !== runtime) {
      problems.push(`the ${runtime} record describes ${measurement.runtime}`);
      continue;
    }
    problems.push(
      ...provenanceProblems(runtime, measurement.source, identity, reference),
      ...completionProblems(runtime, measurement),
      ...(measurement.status === "complete"
        ? coverageProblems(runtime, measurement, applied.runtimes[runtime])
        : []),
    );
    runtimes[runtime] = measuredWeights(measurement);
  }

  const bench = checkJourneys(identity, applied.journeys, measurements.journeys, reference);
  problems.push(...bench.problems);
  if (problems.length > 0 || reference === undefined || bench.weights === undefined) {
    throw refusedAssembly(problems);
  }

  return {
    version: WEIGHTS_VERSION,
    source: {
      ...identity,
      deno: reference.source.deno,
      node: reference.source.node,
      bun: reference.source.bun,
    },
    runtimes,
    benchJourneys: bench.weights,
  };
}

/**
 * Read every job's record from `directory` and assemble them against the
 * corpora the checkout at `root` applies. A record that is absent is reported
 * with the others rather than on its own.
 */
export function* assembleMeasurements(
  root: URL,
  directory: URL,
  identity: RunIdentity,
): Operation<TestWeights> {
  const applied: AppliedCorpora = {
    runtimes: { deno: [], node: [], bun: [] },
    journeys: yield* listBenchJourneys(root),
  };
  const measurements: Measurements = {
    runtimes: {},
    journeys: yield* readJourneyRecords(directory),
  };

  for (const runtime of RUNTIMES) {
    applied.runtimes[runtime] = yield* applicableTestFiles(runtime, root);
    measurements.runtimes[runtime] = yield* readRecord(
      measurementFile(directory, runtime),
      parseRuntimeMeasurement,
    );
  }
  return assembleTestWeights(identity, applied, measurements);
}

/**
 * Read only the two journey records from `directory` and install them in the
 * weights the checkout at `root` commits, against the journeys it holds.
 */
export function* assembleJourneyMeasurements(
  root: URL,
  directory: URL,
  run: RunAttempt,
): Operation<TestWeights> {
  return installJourneys(
    yield* readTestWeights(root),
    run,
    yield* listBenchJourneys(root),
    yield* readJourneyRecords(directory),
  );
}

function* readJourneyRecords(directory: URL): Operation<Measurements["journeys"]> {
  const measurements: Measurements["journeys"] = {};
  for (const host of BENCH_HOSTS) {
    measurements[host] = yield* readRecord(
      benchMeasurementFile(directory, host),
      parseBenchMeasurement,
    );
  }
  return measurements;
}

function* readRecord<T>(
  path: URL,
  parse: (source: string, label: string) => T,
): Operation<T | undefined> {
  return (yield* exists(path))
    ? parse(yield* readTextFile(path), basename(path.pathname))
    : undefined;
}

/** Replace the committed weights atomically, staging beside them first. */
export function writeTestWeights(path: URL, weights: TestWeights): Operation<void> {
  return replaceThroughStaging(path, formatTestWeights(weights));
}
