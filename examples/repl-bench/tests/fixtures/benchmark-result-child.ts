import { main, spawn, suspend, withResolvers } from "effection";
import assert from "node:assert/strict";
import { recordBenchmark } from "../../lib/benchmark-result.ts";

const samplePrefix = "SAMPLE ";
const launch = {
  revision: "a".repeat(40),
  dirty: true,
  fixture: { name: "controlled child" },
  viewport: { columns: 80, rows: 24 },
  inputCadence: { kind: "single" },
  releaseCadence: null,
  order: null,
};

main(function* ([mode]) {
  if (mode === "interrupt") {
    const entered = withResolvers<void>();
    const task = yield* spawn(() =>
      recordBenchmark(launch, samplePrefix, function* () {
        entered.resolve();
        yield* suspend();
      }),
    );
    yield* entered.operation;
    yield* task.halt();
    return;
  }

  yield* recordBenchmark(launch, samplePrefix, function* (execute) {
    const stdout = yield* execute(Deno.execPath(), {
      arguments: [
        "eval",
        `console.log('SAMPLE {"value":12}'); console.error('first child diagnostic'); Deno.exit(7);`,
      ],
    });
    assert.fail(stdout);
  });
});
