/** A declaration made by a second copy of core, read by the compiled binary's engine. */

import { exec } from "@effectionx/process";
import { main } from "effection";
import { fileURLToPath } from "node:url";

import { loadedCopyJourney } from "./tests/support/compiled-smoke-journeys.ts";
import { useDistXmd } from "./tests/support/compiled-xmd.ts";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));

await main(function* () {
  yield* loadedCopyJourney(yield* useDistXmd(), function* (input, output) {
    const bundle = yield* exec(Deno.execPath(), {
      arguments: [
        "--cached-only",
        "--frozen",
        "bundle",
        "--node-modules-dir=none",
        input,
        "--output",
        output,
      ],
      cwd: repoRoot,
    }).join();
    if (bundle.code !== 0) {
      throw new Error(
        `could not build the separately loaded core:\n${bundle.stdout}${bundle.stderr}`,
      );
    }
  });
  console.log("loaded-copy smoke: the failure was printed and the document continued");
});
