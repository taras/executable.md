/**
 * How long each test file takes under each runtime, as versioned repository
 * data.
 *
 * A weight is only worth what its provenance says: a millisecond measured on
 * another machine, another runner image, or another commit describes a corpus
 * that no longer exists. So the file carries the commit, the run, the attempt,
 * the runner label, and all three runtime versions, and the parser refuses a
 * file missing any of them rather than partitioning against data nobody can
 * place.
 *
 * The REPL Bench journeys are weighed per host instead, because they drive a
 * real terminal and only under Deno. Each host's weights carry their own
 * provenance, so a macOS duration never stands in for an Ubuntu one.
 *
 * This module reads, both the committed file and the record one measuring job
 * leaves behind. Producing and assembling a measurement is
 * `measure-weights.ts`, and the separation is deliberate: a shard job parses
 * this file on every runner, and it should not have to load a runner table and
 * a process seam to do it.
 */
import { parseRuntime, RUNTIMES } from "../runtime-test-exclusions.ts";
import type { Runtime } from "../runtime-test-exclusions.ts";
import { DOCUMENT_SUITES } from "./markdown-suites.ts";
import { BENCH_JOURNEYS, isMarkdownSuite, MARKDOWN_SUITES } from "./test-files.ts";

/** Where the measurement came from, so a stale weight is visible rather than plausible. */
export interface WeightSource {
  commit: string;
  runUrl: string;
  attempt: number;
  runner: string;
  deno: string;
  node: string;
  bun: string;
}

/** The hosted runner labels the Bench journeys run on. */
export type BenchHost = "macos-latest" | "ubuntu-latest";

export const BENCH_HOSTS: BenchHost[] = ["macos-latest", "ubuntu-latest"];

/** The target `deno --version` names on each host, which a copied runner label cannot. */
const HOST_TARGETS: Record<BenchHost, string> = {
  "macos-latest": "apple-darwin",
  "ubuntu-latest": "unknown-linux",
};

export function parseBenchHost(value: string): BenchHost | undefined {
  return BENCH_HOSTS.find((host) => host === value);
}

/** One host's journey durations, under the provenance of the job that measured them. */
export interface BenchWeights {
  source: WeightSource;
  files: Record<string, number>;
}

export interface TestWeights {
  version: 1;
  source: WeightSource;
  runtimes: Record<Runtime, Record<string, number>>;
  /** Absent from a file assembled before the journeys were measured. */
  benchJourneys?: Record<BenchHost, BenchWeights>;
}

export class TestWeightsError extends Error {}

/** The one version this repository writes and reads. */
export const WEIGHTS_VERSION = 1;

const COMMIT = /^[0-9a-f]{40}$/;
const RUN_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/;

/**
 * The shapes discovery produces: a repository-relative POSIX path under some
 * member's `tests/`, or an immediate Markdown suite of the adversarial example.
 * Anything else in a weights file is a path this repository
 * never measured, and treating it as one would silently widen what a partition
 * can name.
 */
const TYPESCRIPT_PATH = /^[\w.-]+(?:\/[\w.-]+)*\/tests\/(?:[\w.-]+\/)*[\w.-]+\.test\.ts$/;

function isDiscoveredMarkdownPath(path: string): boolean {
  if (!path.startsWith(MARKDOWN_SUITES)) {
    return false;
  }
  const name = path.slice(MARKDOWN_SUITES.length);
  return !name.includes("/") && !name.includes("\0") && isMarkdownSuite(name);
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TestWeightsError(`${label} is not an object`);
  }
  return Object.fromEntries(Object.entries(value));
}

function text(value: unknown, label: string, pattern?: RegExp): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TestWeightsError(`${label} is not a non-empty string`);
  }
  if (pattern !== undefined && !pattern.test(value)) {
    throw new TestWeightsError(`${label} does not match ${pattern.source}`);
  }
  return value;
}

function positiveInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new TestWeightsError(`${label} is not a positive integer`);
  }
  return value;
}

/** Refuses a path the corpus it belongs to could not have discovered. */
type ParsePath = (value: string, label: string) => string;

function hasDotSegment(path: string): boolean {
  return path.split("/").some((part) => part === "." || part === "..");
}

function discoveredPath(value: string, label: string): string {
  if (
    !(
      TYPESCRIPT_PATH.test(value) ||
      isDiscoveredMarkdownPath(value) ||
      DOCUMENT_SUITES.has(value)
    ) ||
    hasDotSegment(value)
  ) {
    throw new TestWeightsError(`${label} is not a repository-relative test path`);
  }
  return value;
}

function journeyPath(value: string, label: string): string {
  if (
    !value.startsWith(BENCH_JOURNEYS) ||
    !isMarkdownSuite(value) ||
    value.includes("\0") ||
    hasDotSegment(value)
  ) {
    throw new TestWeightsError(`${label} is not a Bench journey path`);
  }
  return value;
}

/** `values` as provenance, whatever supplied it — a committed file or a workflow's environment. */
export function parseWeightSource(values: unknown, label = "source"): WeightSource {
  const source = record(values, label);
  return {
    commit: text(source.commit, `${label}.commit`, COMMIT),
    runUrl: text(source.runUrl, `${label}.runUrl`, RUN_URL),
    attempt: positiveInteger(source.attempt, `${label}.attempt`),
    runner: text(source.runner, `${label}.runner`),
    deno: text(source.deno, `${label}.deno`),
    node: text(source.node, `${label}.node`),
    bun: text(source.bun, `${label}.bun`),
  };
}

/** Journey provenance, which must come from the host it is recorded for. */
export function parseBenchSource(host: BenchHost, values: unknown, label = "source"): WeightSource {
  const source = parseWeightSource(values, label);
  if (source.runner !== host) {
    throw new TestWeightsError(`${label}.runner is ${source.runner}, not ${host}`);
  }
  if (!source.deno.includes(HOST_TARGETS[host])) {
    throw new TestWeightsError(`${label}.deno does not name a ${host} target: ${source.deno}`);
  }
  return source;
}

/**
 * The environment a hosted measurement supplies its provenance through.
 *
 * Naming the variables here rather than in the entrypoint is what lets the
 * workflow regression prove the dispatch hook sets every one of them.
 */
export const PROVENANCE_VARIABLES: Record<keyof WeightSource, string> = {
  commit: "WEIGHTS_COMMIT",
  runUrl: "WEIGHTS_RUN_URL",
  attempt: "WEIGHTS_ATTEMPT",
  runner: "WEIGHTS_RUNNER",
  deno: "WEIGHTS_DENO",
  node: "WEIGHTS_NODE",
  bun: "WEIGHTS_BUN",
};

/** The provenance fields that name a run, whichever hosts it ran on. */
export type RunAttempt = Pick<WeightSource, "commit" | "runUrl" | "attempt">;

/** The provenance fields that name a run, as opposed to the toolchain that ran in it. */
export type RunIdentity = RunAttempt & Pick<WeightSource, "runner">;

/**
 * Every field of a run's identity, in one place.
 *
 * Assembly compares each runtime's provenance against the run it is assembling
 * for, and reading provenance from the environment demands the same fields. A
 * second list would let a field added here go uncompared there.
 */
export const RUN_FIELDS: Array<keyof RunIdentity> = ["commit", "runUrl", "attempt", "runner"];

/** The named variables' values, or a refusal naming every one that is missing. */
function supplied(
  fields: Array<keyof WeightSource>,
  read: (variable: string) => string | undefined,
): Record<string, unknown> {
  const entries = fields.map((field) => ({
    field,
    variable: PROVENANCE_VARIABLES[field],
    value: read(PROVENANCE_VARIABLES[field]) ?? "",
  }));

  const missing = entries.filter((entry) => entry.value.trim().length === 0);
  if (missing.length > 0) {
    throw new TestWeightsError(
      `provenance is missing from the environment: ${missing
        .map((entry) => entry.variable)
        .join(", ")}; expected ${entries.map((entry) => entry.variable).join(", ")}`,
    );
  }

  return {
    ...Object.fromEntries(entries.map((entry) => [entry.field, entry.value])),
    attempt: Number(read(PROVENANCE_VARIABLES.attempt)),
  };
}

/**
 * Provenance read from the environment, refusing rather than defaulting.
 *
 * A default here would be a measurement that describes a run it did not come
 * from, which is worse than no weights at all: the file would look plausible
 * and be wrong.
 */
export function weightSourceFrom(read: (variable: string) => string | undefined): WeightSource {
  return parseWeightSource(supplied([...RUN_FIELDS, "deno", "node", "bun"], read));
}

/**
 * The run an assembly belongs to, read from the environment the same way.
 *
 * Assembly takes no toolchain versions of its own: the versions it publishes
 * are the ones the measuring jobs recorded, and it refuses when they disagree.
 */
export function runIdentityFrom(read: (variable: string) => string | undefined): RunIdentity {
  const source = supplied(RUN_FIELDS, read);
  return { ...parseRunAttempt(source), runner: text(source.runner, "source.runner") };
}

/** The run a journeys assembly belongs to, whose records each name their own runner. */
export function runAttemptFrom(read: (variable: string) => string | undefined): RunAttempt {
  return parseRunAttempt(supplied(["commit", "runUrl", "attempt"], read));
}

function parseRunAttempt(source: Record<string, unknown>): RunAttempt {
  return {
    commit: text(source.commit, "source.commit", COMMIT),
    runUrl: text(source.runUrl, "source.runUrl", RUN_URL),
    attempt: positiveInteger(source.attempt, "source.attempt"),
  };
}

function parseFileWeights(
  values: unknown,
  label: string,
  parsePath: ParsePath,
): Record<string, number> {
  const entries = record(values, label);
  return Object.fromEntries(
    Object.entries(entries).map(([path, weight]) => [
      parsePath(path, `${label}["${path}"]`),
      positiveInteger(weight, `${label}["${path}"]`),
    ]),
  );
}

/** Every host's weights, because assembly never writes one host without the other. */
function parseBenchJourneys(values: unknown, label: string): Record<BenchHost, BenchWeights> {
  const hosts = record(values, label);
  exactly(hosts, BENCH_HOSTS, label);
  const weights = (host: BenchHost): BenchWeights => {
    const at = `${label}.${host}`;
    const fields = record(hosts[host], at);
    exactly(fields, ["source", "files"], at);
    return {
      source: parseBenchSource(host, fields.source, `${at}.source`),
      files: parseFileWeights(fields.files, `${at}.files`, journeyPath),
    };
  };
  return { "macos-latest": weights("macos-latest"), "ubuntu-latest": weights("ubuntu-latest") };
}

/** The committed weights file, validated rather than asserted. */
export function parseTestWeights(source: string): TestWeights {
  let document: unknown;
  try {
    document = JSON.parse(source);
  } catch (error) {
    throw new TestWeightsError(
      `weights are not JSON: ${error instanceof Error ? error.message : error}`,
    );
  }

  const parsed = record(document, "weights");
  if (parsed.version !== WEIGHTS_VERSION) {
    throw new TestWeightsError(`weights.version must be ${WEIGHTS_VERSION}`);
  }

  const runtimes = record(parsed.runtimes, "weights.runtimes");
  for (const name of Object.keys(runtimes)) {
    if (parseRuntime(name) === undefined) {
      throw new TestWeightsError(`weights.runtimes.${name} is not a supported runtime`);
    }
  }

  const measured: Record<Runtime, Record<string, number>> = { deno: {}, node: {}, bun: {} };
  for (const runtime of RUNTIMES) {
    if (!(runtime in runtimes)) {
      throw new TestWeightsError(`weights.runtimes.${runtime} is missing`);
    }
    measured[runtime] = parseFileWeights(
      runtimes[runtime],
      `weights.runtimes.${runtime}`,
      discoveredPath,
    );
  }

  return {
    version: WEIGHTS_VERSION,
    source: parseWeightSource(parsed.source, "weights.source"),
    runtimes: measured,
    ...("benchJourneys" in parsed
      ? { benchJourneys: parseBenchJourneys(parsed.benchJourneys, "weights.benchJourneys") }
      : {}),
  };
}

function orderedSource(source: WeightSource): WeightSource {
  return {
    commit: source.commit,
    runUrl: source.runUrl,
    attempt: source.attempt,
    runner: source.runner,
    deno: source.deno,
    node: source.node,
    bun: source.bun,
  };
}

function orderedWeights(weights: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.keys(weights)
      .sort()
      .map((path) => [path, weights[path]]),
  );
}

/** The committed weights, in the stable key order the file is written in. */
export function formatTestWeights(weights: TestWeights): string {
  const runtimes: Record<Runtime, Record<string, number>> = { deno: {}, node: {}, bun: {} };
  for (const runtime of RUNTIMES) {
    runtimes[runtime] = orderedWeights(weights.runtimes[runtime]);
  }
  const bench = weights.benchJourneys;

  return `${JSON.stringify(
    {
      version: weights.version,
      source: orderedSource(weights.source),
      runtimes,
      ...(bench === undefined
        ? {}
        : {
            benchJourneys: Object.fromEntries(
              BENCH_HOSTS.map((host) => [
                host,
                {
                  source: orderedSource(bench[host].source),
                  files: orderedWeights(bench[host].files),
                },
              ]),
            ),
          }),
    },
    null,
    2,
  )}\n`;
}

/**
 * Where one measuring job stands. `partial` is what a job writes before its
 * first file and after every file that passes, so a job that is cut off —
 * timed out, cancelled, killed — still leaves a record that says it did not
 * finish. `failed` names the file that stopped it, and `complete` means every
 * applicable file passed.
 */
export type MeasurementStatus = "partial" | "failed" | "complete";

const STATUSES: MeasurementStatus[] = ["partial", "failed", "complete"];

/** One file that passed, and how long its process took. */
export interface MeasuredFile {
  file: string;
  ms: number;
}

/** What one measuring job recorded, under the provenance it ran with. */
export interface Measurement {
  status: MeasurementStatus;
  source: WeightSource;
  /** The corpus the job derived for itself, sorted. */
  applicable: string[];
  /** Every file that passed, in the order it ran. */
  measured: MeasuredFile[];
  failure: { file: string; status: number } | null;
}

export interface RuntimeMeasurement extends Measurement {
  runtime: Runtime;
}

export interface BenchMeasurement extends Measurement {
  host: BenchHost;
}

function exactly(value: Record<string, unknown>, fields: string[], label: string): void {
  const extra = Object.keys(value).filter((field) => !fields.includes(field));
  if (extra.length > 0) {
    throw new TestWeightsError(
      `${label} has fields this format does not declare: ${extra.join(", ")}`,
    );
  }
  const missing = fields.filter((field) => !(field in value));
  if (missing.length > 0) {
    throw new TestWeightsError(`${label} is missing ${missing.join(", ")}`);
  }
}

function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new TestWeightsError(`${label} is not an array`);
  }
  return value;
}

/** A measurement record whose `subject` field names what it measured. */
function parseMeasurement(
  source: string,
  label: string,
  subject: "runtime" | "host",
  parsePath: ParsePath,
): { subject: string; measurement: Measurement } {
  let document: unknown;
  try {
    document = JSON.parse(source);
  } catch (error) {
    throw new TestWeightsError(
      `${label} is not JSON: ${error instanceof Error ? error.message : error}`,
    );
  }

  const parsed = record(document, label);
  exactly(parsed, [subject, "status", "source", "applicable", "measured", "failure"], label);

  const status = STATUSES.find((candidate) => candidate === parsed.status);
  if (status === undefined) {
    throw new TestWeightsError(`${label}.status is not one of ${STATUSES.join(", ")}`);
  }

  const provenance = record(parsed.source, `${label}.source`);
  exactly(provenance, Object.keys(PROVENANCE_VARIABLES), `${label}.source`);

  const applicable = list(parsed.applicable, `${label}.applicable`).map((path, index) =>
    parsePath(text(path, `${label}.applicable[${index}]`), `${label}.applicable[${index}]`),
  );

  const measured = list(parsed.measured, `${label}.measured`).map((entry, index) => {
    const at = `${label}.measured[${index}]`;
    const fields = record(entry, at);
    exactly(fields, ["file", "ms"], at);
    return {
      file: parsePath(text(fields.file, `${at}.file`), `${at}.file`),
      ms: positiveInteger(fields.ms, `${at}.ms`),
    };
  });

  let failure: Measurement["failure"] = null;
  if (parsed.failure !== null) {
    const fields = record(parsed.failure, `${label}.failure`);
    exactly(fields, ["file", "status"], `${label}.failure`);
    failure = {
      file: parsePath(text(fields.file, `${label}.failure.file`), `${label}.failure.file`),
      status: positiveInteger(fields.status, `${label}.failure.status`),
    };
  }
  if ((status === "failed") !== (failure !== null)) {
    throw new TestWeightsError(`${label}.failure must name a file exactly when status is failed`);
  }

  return {
    subject: text(parsed[subject], `${label}.${subject}`),
    measurement: {
      status,
      source: parseWeightSource(provenance, `${label}.source`),
      applicable,
      measured,
      failure,
    },
  };
}

/** One runtime's measurement record, validated against its one current shape. */
export function parseRuntimeMeasurement(source: string, label = "measurement"): RuntimeMeasurement {
  const { subject, measurement } = parseMeasurement(source, label, "runtime", discoveredPath);
  const runtime = parseRuntime(subject);
  if (runtime === undefined) {
    throw new TestWeightsError(`${label}.runtime is not a supported runtime`);
  }
  return { runtime, ...measurement };
}

/** One host's journey measurement record, held to the host its provenance names. */
export function parseBenchMeasurement(source: string, label = "measurement"): BenchMeasurement {
  const { subject, measurement } = parseMeasurement(source, label, "host", journeyPath);
  const host = parseBenchHost(subject);
  if (host === undefined) {
    throw new TestWeightsError(`${label}.host is not a Bench host`);
  }
  parseBenchSource(host, measurement.source, `${label}.source`);
  return { host, ...measurement };
}

/** One measurement record, in the key order it is written in. */
function formatMeasurement(subject: Record<string, string>, measurement: Measurement): string {
  return `${JSON.stringify(
    {
      ...subject,
      status: measurement.status,
      source: orderedSource(measurement.source),
      applicable: measurement.applicable,
      measured: measurement.measured.map((entry) => ({ file: entry.file, ms: entry.ms })),
      failure:
        measurement.failure === null
          ? null
          : { file: measurement.failure.file, status: measurement.failure.status },
    },
    null,
    2,
  )}\n`;
}

export function formatRuntimeMeasurement(measurement: RuntimeMeasurement): string {
  return formatMeasurement({ runtime: measurement.runtime }, measurement);
}

export function formatBenchMeasurement(measurement: BenchMeasurement): string {
  return formatMeasurement({ host: measurement.host }, measurement);
}

/** Where one runtime's measuring job writes its record, inside `directory`. */
export function measurementFile(directory: URL, runtime: Runtime): URL {
  return new URL(`test-weights-${runtime}.json`, directory);
}

/** Where one host's journey measuring job writes its record, inside `directory`. */
export function benchMeasurementFile(directory: URL, host: BenchHost): URL {
  return new URL(`test-weights-journeys-${host}.json`, directory);
}

/** Where the committed weights live, relative to the repository root. */
export function weightsFile(root: URL): URL {
  return new URL("test-weights.json", root);
}
