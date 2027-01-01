/**
 * Foreground execution through the compiled binary (#441).
 *
 * The contract is about what a caller sees and what status they get, and only
 * the binary proves both survived `deno compile`: a command's output arrives
 * while the run is still going, and a command that exits non-zero stops the
 * document and the process.
 */

import { main } from "effection";

import {
  failFastJourney,
  progressiveOutputJourney,
} from "./tests/support/compiled-smoke-journeys.ts";
import { useDistXmd } from "./tests/support/compiled-xmd.ts";

await main(function* () {
  const xmd = yield* useDistXmd();
  yield* progressiveOutputJourney(xmd);
  console.log("foreground smoke: output arrived while the command was still running");
  yield* failFastJourney(xmd);
  console.log("foreground smoke: a failed command stopped the document and the process");
});
