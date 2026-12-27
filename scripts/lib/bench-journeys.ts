/**
 * The REPL Bench journeys: which documents there are, which of them one CI job
 * runs, and the command that runs them.
 *
 * A journey drives the REPL through a real terminal, so its duration belongs to
 * the host it ran on. Each host partitions the same documents with its own
 * weights. Discovery and the launch are shared with measurement, so a recorded
 * millisecond describes the documents and the command a job really runs.
 *
 * Discovery is the CLI's own directory search. A document `xmd test` would run
 * from the journeys directory is therefore always in the corpus.
 */
import type { Operation } from "effection";
import { fileURLToPath } from "node:url";

import { resolveTestTarget } from "../../packages/cli/src/test-target.ts";
import { describeShard, parseShardSelection, readTestWeights, TestRuns } from "./runtime-tests.ts";
import type { Launch, ShardSelection } from "./runtime-tests.ts";
import { BENCH_JOURNEYS } from "./test-files.ts";
import { testShard } from "./test-shards.ts";
import type { Shard } from "./test-shards.ts";
import { BENCH_HOSTS, parseBenchHost } from "./test-weights.ts";
import type { BenchHost, TestWeights } from "./test-weights.ts";

/** Every journey, as sorted repository-relative POSIX paths. */
export function* listBenchJourneys(root: URL): Operation<string[]> {
  const directory = fileURLToPath(new URL(BENCH_JOURNEYS, root));
  const target = yield* resolveTestTarget(directory, ["**/*.test.md"]);
  if (target.kind !== "directory" || target.documents.length === 0) {
    throw new Error(`${directory} holds no Bench journeys`);
  }
  return target.documents.map((document) => `${BENCH_JOURNEYS}${document.relativePath}`);
}

/** The `--pattern` that matches `journey` and no other document. */
function literalPattern(journey: string): string {
  return journey.slice(BENCH_JOURNEYS.length).replace(/[\][?*{},\\]/g, "\\$&");
}

/**
 * `xmd test` over the journeys directory, narrowed to `journeys`. Keeping the
 * directory target keeps its component search path and its plugin
 * configuration, whichever documents are selected.
 */
export function journeysCommand(journeys: string[]): Launch {
  return {
    command: "deno",
    arguments: [
      "run",
      "--allow-all",
      "--cached-only",
      "--frozen",
      "--node-modules-dir=none",
      "packages/cli/src/deno.ts",
      "test",
      BENCH_JOURNEYS.replace(/\/$/, ""),
      ...journeys.flatMap((journey) => ["--pattern", literalPattern(journey)]),
      "--reporter=failures",
    ],
  };
}

export function* runJourneys(journeys: string[], root: URL): Operation<number> {
  const run = yield* TestRuns.expect();
  return yield* run({ ...journeysCommand(journeys), cwd: fileURLToPath(root) });
}

export interface JourneyShard extends Shard {
  /** Whether no journey had a weight for this host, so each counts the same. */
  bootstrap: boolean;
}

/**
 * The journeys one job runs on `host`.
 *
 * A host with recorded weights partitions like a runtime does, charging a new
 * journey the heaviest recorded weight. Weights assembled before the journeys
 * were measured hold none for the host, and the partition then counts every
 * journey equally. Only the journeys do that: a runtime corpus without weights
 * is still refused.
 */
export function journeyShard(
  host: BenchHost,
  journeys: string[],
  weights: TestWeights,
  { index, count }: ShardSelection,
): JourneyShard {
  const recorded = weights.benchJourneys?.[host].files ?? {};
  const bootstrap = !journeys.some((journey) => Object.hasOwn(recorded, journey));
  const effective = bootstrap
    ? Object.fromEntries(journeys.map((journey) => [journey, 1]))
    : recorded;
  return { ...testShard(journeys, effective, index, count), bootstrap };
}

/** What a job prints before it runs its first journey. */
export function describeJourneys(host: BenchHost, shard: JourneyShard): string {
  if (!shard.bootstrap) {
    return describeShard(`${host} journeys`, shard);
  }
  return [
    `${host} journeys shard ${shard.index}/${shard.count}: ${shard.files.length} files`,
    `  test-weights.json has no ${host} journey weights, so every journey counts equally`,
    ...shard.files.map((file) => `  ${file}`),
  ].join("\n");
}

const USAGE = `usage: bench-journeys.ts <${BENCH_HOSTS.join("|")}> <index>/<count>`;

/**
 * Run one job's journeys in one `xmd test` and settle with its exit status.
 *
 * The selection is resolved before anything is spawned, so an unknown host or
 * an index nobody assigned fails instead of running a different set.
 */
export function* benchJourneys(args: string[], root: URL): Operation<number> {
  const host = parseBenchHost(args[0] ?? "");
  const selection = parseShardSelection(args[1] ?? "");
  if (host === undefined || selection === undefined || args.length !== 2) {
    console.error(USAGE);
    return 1;
  }

  let shard: JourneyShard;
  try {
    const journeys = yield* listBenchJourneys(root);
    shard = journeyShard(host, journeys, yield* readTestWeights(root), selection);
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : error}`);
    return 1;
  }

  console.error(describeJourneys(host, shard));
  return yield* runJourneys(shard.files, root);
}
