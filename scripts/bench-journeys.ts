/**
 * Run one CI job's share of the REPL Bench journeys.
 *
 * Usage:
 *   deno run --allow-all --cached-only --frozen --node-modules-dir=none \
 *     scripts/bench-journeys.ts <macos-latest|ubuntu-latest> <index>/<count>
 *
 * The host selects which recorded durations balance the jobs. To run every
 * journey locally, pass the journeys directory to `xmd test` instead.
 */

import { exit, main } from "effection";
import { benchJourneys } from "./lib/bench-journeys.ts";

await main(function* (args) {
  yield* exit(yield* benchJourneys(args, new URL("../", import.meta.url)));
});
