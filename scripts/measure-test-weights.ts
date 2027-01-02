/**
 * Measure how long every applicable test file takes under one runtime, or how
 * long every REPL Bench journey takes on one host, or assemble those
 * measurements into `test-weights.json`.
 *
 * Usage:
 *   deno task weights:measure <deno|node|bun> <directory>
 *   deno task weights:measure journeys <macos-latest|ubuntu-latest> <directory>
 *   deno task weights:measure assemble <directory>
 *   deno task weights:measure assemble-journeys <directory>
 *
 * Bun takes the same arguments in a prepared checkout:
 *   bun --no-install --no-env-file scripts/measure-test-weights.ts ...
 * Without `--no-env-file`, Bun reads `.env` files into the environment, and a
 * provenance value nobody passed could come from one.
 *
 * The first form writes `<directory>/test-weights-<runtime>.json` and keeps it
 * current file by file, so a job that is cut off still leaves the files it
 * finished. The second does the same for the journeys in
 * `<directory>/test-weights-journeys-<host>.json`, and refuses provenance from
 * any other host. The third reads all five records from `<directory>` and writes
 * `test-weights.json` only when every job completed in the same run under the
 * same toolchain and covered exactly the corpus this checkout applies. The
 * fourth reads only the two journey records, under the same rules, and replaces
 * the journey section of the committed file. It leaves the runtime weights and
 * their provenance alone.
 * This is the only command that writes those weights. It is meant to run on the
 * hosted runner the CI suites run on, through
 * `.github/workflows/measure-test-weights.yml`, because a weight measured
 * anywhere else describes a machine no CI job will ever use.
 *
 * Provenance is supplied, never inferred. A local run could read its own commit
 * from Git and its own versions from the executables on `PATH`, and would then
 * produce a file reporting provenance for the runner while describing a laptop. So
 * every provenance value arrives in the environment, and a missing one is a
 * refusal.
 */

import { exit, main } from "effection";
import type { Operation } from "effection";
import { ensureDir } from "@effectionx/fs";
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import {
  assembleJourneyMeasurements,
  assembleMeasurements,
  measureJourneys,
  measureRuntime,
  writeTestWeights,
} from "./lib/measure-weights.ts";
import {
  BENCH_HOSTS,
  benchMeasurementFile,
  measurementFile,
  parseBenchHost,
  parseBenchSource,
  runAttemptFrom,
  runIdentityFrom,
  TestWeightsError,
  weightsFile,
  weightSourceFrom,
} from "./lib/test-weights.ts";
import type { RunAttempt, TestWeights, WeightSource } from "./lib/test-weights.ts";
import { parseRuntime, RUNTIMES } from "./runtime-test-exclusions.ts";

const repoRoot = new URL("../", import.meta.url);

const USAGE = [
  `usage: measure-test-weights.ts <${RUNTIMES.join("|")}> <directory>`,
  `       measure-test-weights.ts journeys <${BENCH_HOSTS.join("|")}> <directory>`,
  "       measure-test-weights.ts assemble <directory>",
  "       measure-test-weights.ts assemble-journeys <directory>",
].join("\n");

function* refuse(message: unknown): Operation<void> {
  console.error(`${message instanceof Error ? message.message : message}`);
  yield* exit(1);
}

function directoryUrl(path: string): URL {
  return pathToFileURL(`${resolve(path)}/`);
}

/** Writes what `assembled` returns, for the run the environment names, or refuses. */
function* assemble<Run extends RunAttempt>(
  runFrom: (read: (variable: string) => string | undefined) => Run,
  assembled: (root: URL, directory: URL, run: Run) => Operation<TestWeights>,
  directory: string | undefined,
): Operation<void> {
  let run: Run;
  try {
    run = runFrom((variable) => process.env[variable]);
  } catch (error) {
    yield* refuse(error);
    return;
  }
  if (directory === undefined) {
    yield* refuse(USAGE);
    return;
  }

  const target = weightsFile(repoRoot);
  try {
    yield* writeTestWeights(target, yield* assembled(repoRoot, directoryUrl(directory), run));
  } catch (error) {
    if (error instanceof TestWeightsError) {
      yield* refuse(error);
      return;
    }
    throw error;
  }

  console.log(`wrote ${target.pathname} from ${run.runUrl} attempt ${run.attempt}`);
}

/** Time every journey, once the provenance is known to describe `host`. */
function* journeys(source: WeightSource, name = "", directory?: string): Operation<void> {
  const host = parseBenchHost(name);
  if (host === undefined || directory === undefined) {
    yield* refuse(USAGE);
    return;
  }
  try {
    parseBenchSource(host, source);
  } catch (error) {
    yield* refuse(error);
    return;
  }

  const output = directoryUrl(directory);
  yield* ensureDir(output);
  const target = benchMeasurementFile(output, host);
  yield* measureJourneys(host, repoRoot, source, target);

  console.log(`wrote ${target.pathname} from ${source.runUrl} attempt ${source.attempt}`);
}

main(function* ([command, directory, ...extra]) {
  if (command === "assemble" && extra.length === 0) {
    yield* assemble(runIdentityFrom, assembleMeasurements, directory);
    return;
  }
  if (command === "assemble-journeys" && extra.length === 0) {
    yield* assemble(runAttemptFrom, assembleJourneyMeasurements, directory);
    return;
  }

  // Resolved before anything is spawned, so an incomplete environment costs a
  // message rather than an hour of measurement nothing can be written from.
  let source: WeightSource;
  try {
    source = weightSourceFrom((variable) => process.env[variable]);
  } catch (error) {
    yield* refuse(error);
    return;
  }

  if (command === "journeys" && extra.length <= 1) {
    yield* journeys(source, directory, extra[0]);
    return;
  }

  const runtime = parseRuntime(command ?? "");
  if (runtime === undefined || directory === undefined || extra.length > 0) {
    yield* refuse(USAGE);
    return;
  }

  const output = directoryUrl(directory);
  yield* ensureDir(output);
  const target = measurementFile(output, runtime);
  yield* measureRuntime(runtime, repoRoot, source, target);

  console.log(`wrote ${target.pathname} from ${source.runUrl} attempt ${source.attempt}`);
});
