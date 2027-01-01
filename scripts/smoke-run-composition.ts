/**
 * Repository composition through the compiled binary (#643).
 *
 * The ordinary provider is assembled at a runtime-named entrypoint, holds its
 * managed checkouts with a kernel-released advisory lock, and discovers the
 * ambient repository from the directory the command was run in. Every one of
 * those is a fact about the program that is running, so only the binary shows
 * they survived `deno compile`.
 */

import { main } from "effection";

import { repositoryCompositionJourney } from "./tests/support/compiled-smoke-journeys.ts";
import { useDistXmd } from "./tests/support/compiled-xmd.ts";

await main(function* () {
  yield* repositoryCompositionJourney(yield* useDistXmd());
  console.log("run-composition smoke: ok");
});
