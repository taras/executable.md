import { z } from "zod";

export const EDITS = 40;
export const WARMUP = 10;
export const VIEWPORT = { columns: 200, rows: 52 };
export const WORKLOADS = [
  { name: "small", rounds: 2, linesPerRound: 32 },
  { name: "wrapping", rounds: 52, linesPerRound: 368 },
];

const TypingSampleSchema = z.object({
  edit: z.number().int().positive(),
  milliseconds: z.number().finite().positive(),
  writes: z.number().int().positive(),
});
export type TypingSample = z.infer<typeof TypingSampleSchema>;

const Run = z.object({
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  runtime: z.object({ deno: z.string(), v8: z.string(), typescript: z.string() }),
  host: z.object({ os: z.string(), arch: z.string() }),
  viewport: z.object({ columns: z.literal(VIEWPORT.columns), rows: z.literal(VIEWPORT.rows) }),
  workload: z.object({
    name: z.string(),
    rounds: z.number().int().positive(),
    linesPerRound: z.number().int().positive(),
  }),
  warmup: z.literal(WARMUP),
  samples: z.array(TypingSampleSchema).length(EDITS),
});
type Run = z.infer<typeof Run>;
export const TYPING_SAMPLE_PREFIX = "XMD_TYPING_SAMPLE ";

export function readTypingRuns(stdout: string, revision: string): Map<string, Run> {
  const runs = new Map<string, Run>();
  for (const line of stdout.split("\n")) {
    if (line.startsWith(TYPING_SAMPLE_PREFIX)) {
      const run = Run.parse(JSON.parse(line.slice(TYPING_SAMPLE_PREFIX.length)));
      if (run.revision !== revision || runs.has(run.workload.name)) {
        throw new Error(
          `Unexpected or repeated result for ${run.workload.name} at ${run.revision}.`,
        );
      }
      if (run.samples.some((sample, at) => sample.edit !== at + 1)) {
        throw new Error(`Unexpected edit order for ${run.workload.name}.`);
      }
      runs.set(run.workload.name, run);
    }
  }
  if (runs.size !== WORKLOADS.length) {
    throw new Error(`Expected ${WORKLOADS.length} timing workloads, received ${runs.size}.`);
  }
  return runs;
}

function stats(run: Run) {
  const times = run.samples
    .slice(WARMUP)
    .map((sample) => sample.milliseconds)
    .toSorted((a, b) => a - b);
  const middle = times.length / 2;
  return {
    count: times.length,
    medianMs: (times[middle - 1] + times[middle]) / 2,
    p95Ms: times[Math.ceil(times.length * 0.95) - 1],
  };
}

export function compareTypingRuns(
  baseline: { readonly revision: string; readonly stdout: string },
  candidate: { readonly revision: string; readonly stdout: string },
) {
  const beforeRuns = readTypingRuns(baseline.stdout, baseline.revision);
  const afterRuns = readTypingRuns(candidate.stdout, candidate.revision);
  const workloads = WORKLOADS.map((workload) => {
    const before = beforeRuns.get(workload.name);
    const after = afterRuns.get(workload.name);
    if (
      before === undefined ||
      after === undefined ||
      [before, after].some(
        (run) =>
          run.workload.rounds !== workload.rounds ||
          run.workload.linesPerRound !== workload.linesPerRound,
      )
    ) {
      throw new Error(`Both runs must use the ${workload.name} fixture.`);
    }
    if (
      JSON.stringify(before.runtime) !== JSON.stringify(after.runtime) ||
      JSON.stringify(before.host) !== JSON.stringify(after.host)
    ) {
      throw new Error(`The ${workload.name} runs used different runtimes or hosts.`);
    }
    const baseline = stats(before);
    const candidate = stats(after);
    return {
      workload,
      baseline: { ...before, ...baseline },
      candidate: { ...after, ...candidate },
      deltaMs: {
        median: candidate.medianMs - baseline.medianMs,
        p95: candidate.p95Ms - baseline.p95Ms,
      },
    };
  });
  return {
    measurement:
      "character dispatch through the completed mounted emulator write containing the changed Message value",
    viewport: VIEWPORT,
    warmup: WARMUP,
    workloads,
  };
}

type Measured = { readonly revision: string; readonly stdout: string };

/**
 * Compares four sequential measurements taken as base, candidate, candidate,
 * base. Each order keeps base as `baseline` and candidate as `candidate`, so
 * every delta is candidate minus base; `positions` records which run came first.
 * `workloads` repeats the base-first order for consumers of the single-pair report.
 */
export function comparePairedTypingRuns(runs: readonly [Measured, Measured, Measured, Measured]) {
  const [base, candidate, candidateAgain, baseAgain] = runs;
  if (base.revision !== baseAgain.revision || candidate.revision !== candidateAgain.revision) {
    throw new Error("Each side must keep its revision across both orders.");
  }
  const first = compareTypingRuns(base, candidate);
  const second = compareTypingRuns(baseAgain, candidateAgain);
  for (const [index, pair] of first.workloads.entries()) {
    const other = second.workloads[index].baseline;
    if (
      JSON.stringify(pair.baseline.runtime) !== JSON.stringify(other.runtime) ||
      JSON.stringify(pair.baseline.host) !== JSON.stringify(other.host)
    ) {
      throw new Error(`The two orders used different runtimes or hosts.`);
    }
  }
  return {
    ...first,
    revisions: { baseline: base.revision, candidate: candidate.revision },
    sequence: runs.map(({ revision }, index) => ({
      run: index + 1,
      side: index === 0 || index === 3 ? "baseline" : "candidate",
      revision,
    })),
    orders: [
      {
        order: "baseline-first",
        positions: { baseline: 1, candidate: 2 },
        workloads: first.workloads,
      },
      {
        order: "candidate-first",
        positions: { baseline: 4, candidate: 3 },
        workloads: second.workloads,
      },
    ],
  };
}

export type PairedTypingReport = ReturnType<typeof comparePairedTypingRuns>;

const ms = (value: number) => value.toFixed(2);

/** Markdown tables for a paired report, one per order, labeled with run positions and SHAs. */
export function pairedTypingTables(report: PairedTypingReport): string[] {
  const { baseline, candidate } = report.revisions;
  const lines = [
    `Mounted REPL typing at ${report.viewport.columns}×${report.viewport.rows}`,
    `Baseline \`${baseline}\` and candidate \`${candidate}\``,
  ];
  for (const { order, positions, workloads } of report.orders) {
    const runs = (["baseline", "candidate"] as const)
      .toSorted((a, b) => positions[a] - positions[b])
      .map((side) => `run ${positions[side]} ${side} \`${report.revisions[side]}\``);
    lines.push(
      "",
      `Order ${order}: ${runs.join(", then ")}`,
      "",
      `| Workload | Baseline (run ${positions.baseline}) median / p95 | Candidate (run ${positions.candidate}) median / p95 | Delta median / p95 |`,
      "| --- | ---: | ---: | ---: |",
      ...workloads.map(
        ({ workload, baseline, candidate, deltaMs }) =>
          `| ${workload.name} · ${workload.rounds} rounds | ${ms(baseline.medianMs)} / ${ms(baseline.p95Ms)} ms | ` +
          `${ms(candidate.medianMs)} / ${ms(candidate.p95Ms)} ms | ${ms(deltaMs.median)} / ${ms(deltaMs.p95)} ms |`,
      ),
    );
  }
  return lines;
}
