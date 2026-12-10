import { main, until } from "effection";
import { realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { recordBenchmark } from "./lib/benchmark-result.ts";
import { checkoutState, root } from "./lib/run.ts";
import { FIXTURE, INPUT, SCROLL_SAMPLE_PREFIX, VIEWPORT } from "./lib/scroll-latency-sample.ts";

if (import.meta.main) {
  main(function* () {
    const checkout = yield* until(realpath(root));
    const { revision, dirty } = yield* checkoutState(checkout);
    yield* recordBenchmark(
      {
        checkout,
        revision,
        dirty,
        tooling: null,
        fixture: FIXTURE,
        viewport: VIEWPORT,
        inputCadence: INPUT,
        releaseCadence: null,
        order: null,
      },
      SCROLL_SAMPLE_PREFIX,
      function* (execute, resultPath) {
        console.log(`ReplBench result: ${resultPath}`);
        yield* execute(Deno.execPath(), {
          cwd: checkout,
          arguments: [
            "run",
            "--allow-all",
            "--cached-only",
            "--frozen",
            "--node-modules-dir=none",
            "--no-check",
            fileURLToPath(new URL("./lib/scroll-latency-sample.ts", import.meta.url)),
          ],
        });
      },
    );
  });
}
