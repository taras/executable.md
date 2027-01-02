import { ensureDir, readTextFile, writeTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { until } from "effection";
import assert from "node:assert/strict";
import { symlink } from "node:fs/promises";
import { join, sep } from "node:path";
import { z } from "zod";
import { useTempDirectory } from "../../../scripts/lib/temp-directory.ts";
import { writePairedTypingReport } from "../lib/typing-latency-run.ts";
import {
  comparePairedTypingRuns,
  compareTypingRuns,
  EDITS,
  pairedTypingTables,
  VIEWPORT,
  WARMUP,
  WORKLOADS,
} from "../lib/typing-latency-report.ts";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);

function output(revision: string, count = EDITS) {
  return {
    revision,
    stdout: WORKLOADS.map(
      (workload) =>
        "XMD_TYPING_SAMPLE " +
        JSON.stringify({
          revision,
          runtime: { deno: "2.9.6", v8: "15.0.245.2-rusty", typescript: "6.0.3" },
          host: { os: "linux", arch: "x86_64" },
          viewport: VIEWPORT,
          workload,
          warmup: WARMUP,
          samples: Array.from({ length: count }, (_, index) => ({
            edit: index + 1,
            writes: 1,
            milliseconds: index < WARMUP ? 99 : index + (revision === HEAD ? 2 : 0),
          })),
        }),
    ).join("\n"),
  };
}

// Adds 5 ms to every sample, standing in for whichever run came second in an order.
function later(run: ReturnType<typeof output>) {
  return {
    ...run,
    stdout: run.stdout.replace(
      /"milliseconds":(\d+)/g,
      (_, value) => `"milliseconds":${Number(value) + 5}`,
    ),
  };
}

describe("typing latency report", () => {
  it("mounted typing report retains raw edits and summarizes only measured edits", function* () {
    const { workloads } = compareTypingRuns(output(BASE), output(HEAD));
    for (const pair of workloads) {
      assert.equal(pair.baseline.samples.length, EDITS);
      assert.equal(pair.baseline.count, EDITS - WARMUP);
      assert.equal(pair.baseline.medianMs, 24.5);
      assert.equal(pair.baseline.p95Ms, 38);
      assert.deepEqual(pair.deltaMs, { median: 2, p95: 2 });
    }
  });

  it("mounted typing report fails on missing samples and mismatched revisions", function* () {
    assert.throws(() => compareTypingRuns(output(BASE), output(HEAD, EDITS - 1)));
    assert.throws(() => compareTypingRuns(output(BASE), { ...output(HEAD), revision: BASE }));
  });

  it("paired typing report keeps each side's SHA and run position in the reversed order", function* () {
    const report = comparePairedTypingRuns([
      output(BASE),
      later(output(HEAD)),
      output(HEAD),
      later(output(BASE)),
    ]);
    assert.deepEqual(report.revisions, { baseline: BASE, candidate: HEAD });
    assert.deepEqual(
      report.sequence.map(({ run, side, revision }) => [run, side, revision]),
      [
        [1, "baseline", BASE],
        [2, "candidate", HEAD],
        [3, "candidate", HEAD],
        [4, "baseline", BASE],
      ],
    );
    const [first, second] = report.orders;
    assert.deepEqual(
      [first.order, first.positions, second.order, second.positions],
      [
        "baseline-first",
        { baseline: 1, candidate: 2 },
        "candidate-first",
        { baseline: 4, candidate: 3 },
      ],
    );
    assert.deepEqual(report.workloads, first.workloads);
    for (const pair of first.workloads) {
      assert.deepEqual(pair.deltaMs, { median: 7, p95: 7 });
    }
    for (const pair of second.workloads) {
      assert.equal(pair.baseline.revision, BASE);
      assert.equal(pair.candidate.revision, HEAD);
      assert.equal(pair.baseline.samples.length, EDITS);
      assert.equal(pair.baseline.medianMs, 29.5);
      assert.equal(pair.candidate.medianMs, 26.5);
      assert.deepEqual(pair.deltaMs, { median: -3, p95: -3 });
    }
    const tables = pairedTypingTables(report);
    assert.ok(
      tables.includes(
        `Order candidate-first: run 3 candidate \`${HEAD}\`, then run 4 baseline \`${BASE}\``,
      ),
    );
    assert.ok(
      tables.includes(
        "| Workload | Baseline (run 4) median / p95 | Candidate (run 3) median / p95 | Delta median / p95 |",
      ),
    );
    assert.ok(
      tables.includes(
        "| small · 2 rounds | 29.50 / 43.00 ms | 26.50 / 40.00 ms | -3.00 / -3.00 ms |",
      ),
    );
  });

  it("paired typing report refuses a side whose revision changes between orders", function* () {
    const other = "c".repeat(40);
    assert.throws(
      () => comparePairedTypingRuns([output(BASE), output(HEAD), output(other), output(BASE)]),
      /keep its revision/,
    );
    assert.throws(
      () => comparePairedTypingRuns([output(BASE), output(HEAD), output(HEAD), output(other)]),
      /keep its revision/,
    );
  });

  it("stored typing result links resolve through a symlinked report directory", function* () {
    const scratch = yield* useTempDirectory("xmd-typing-report-link-");
    const physical = join(scratch, "deep", "nested", "reports");
    const alias = join(scratch, "reports");
    const records = join(scratch, "runs");
    const decoys = join(scratch, "deep", "nested", "runs");
    yield* ensureDir(physical);
    yield* ensureDir(records);
    yield* ensureDir(decoys);
    yield* until(symlink(physical, alias, "junction"));
    const identity = z.object({ id: z.string() });
    const runs = [];
    for (const [index, revision] of [BASE, HEAD, HEAD, BASE].entries()) {
      const name = `run-${index + 1}.json`;
      const resultPath = join(records, name);
      yield* writeTextFile(resultPath, JSON.stringify({ id: name }));
      yield* writeTextFile(join(decoys, name), JSON.stringify({ id: "wrong-record" }));
      runs.push({ ...output(revision), resultPath });
    }
    const report = join(alias, "typing.json");
    yield* writePairedTypingReport(report, [runs[0], runs[1], runs[2], runs[3]]);
    const schema = z.object({
      sequence: z.array(z.object({ run: z.number(), result: z.string() })),
    });
    const stored = schema.parse(JSON.parse(yield* readTextFile(report)));
    assert.equal(stored.sequence.length, 4);
    for (const entry of stored.sequence) {
      // Let the filesystem traverse the symlink before interpreting the parent segments.
      const linked = yield* readTextFile(`${alias}${sep}${entry.result}`);
      assert.equal(identity.parse(JSON.parse(linked)).id, `run-${entry.run}.json`);
    }
  });
});
