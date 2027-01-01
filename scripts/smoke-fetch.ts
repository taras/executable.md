/**
 * `<Fetch>` through the compiled binary (#456).
 *
 * The component resolves from core's registry rather than from a search path,
 * performs its request through the contextual Fetch adapter, and detaches the
 * response before binding it — three things that live in the module graph, and
 * only the binary shows that `deno compile` kept them.
 */

import { main } from "effection";

import { fetchJourney } from "./tests/support/compiled-smoke-journeys.ts";
import { useDistXmd } from "./tests/support/compiled-xmd.ts";

await main(function* () {
  yield* fetchJourney(yield* useDistXmd());
  console.log("fetch smoke: one request, one detached response, bound and rendered");
});
