import { copyFile, ensureDir, rm, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { all, ensure, scoped, until, type Operation } from "effection";
import { realpath } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { assertPinnedWorktree, checkoutState, root } from "./run.ts";
import {
  comparePairedTypingRuns,
  EDITS,
  readTypingRuns,
  TYPING_SAMPLE_PREFIX,
  VIEWPORT,
  WARMUP,
  WORKLOADS,
} from "./typing-latency-report.ts";
import { recordBenchmark } from "./benchmark-result.ts";

const STAGED = [
  ["../tests/mounted-typing.test.ts", "tests/mounted-typing.ts"],
  ["./typing-latency-report.ts", "lib/typing-latency-report.ts"],
] as const;

function* quietly<T>(body: () => Operation<T>) {
  return yield* scoped(function* () {
    yield* Stdio.around(
      {
        // deno-lint-ignore require-yield
        *stdout() {
          return;
        },
      },
      { at: "min" },
    );
    return yield* body();
  });
}

function* pin(checkout: string, expected: string | undefined) {
  const revision =
    expected ??
    (yield* quietly(function* () {
      return (yield* exec("git", {
        cwd: checkout,
        arguments: ["rev-parse", "--verify", "HEAD"],
      }).expect()).stdout.trim();
    }));
  yield* assertPinnedWorktree(checkout, revision);
  return { checkout, revision };
}

function* measure(
  { checkout, revision }: { checkout: string; revision: string },
  order: { comparisonId: string; position: number; side: string },
  announce?: (resultPath: string) => void,
) {
  const measured = yield* checkoutState(checkout, revision);
  const toolingRoot = yield* until(realpath(root));
  const tooling = yield* checkoutState(toolingRoot);
  return yield* recordBenchmark(
    {
      checkout,
      revision: measured.revision,
      dirty: measured.dirty,
      tooling: { checkout: toolingRoot, revision: tooling.revision, dirty: tooling.dirty },
      fixture: { kind: "mounted-typing", workloads: WORKLOADS, edits: EDITS, warmup: WARMUP },
      viewport: VIEWPORT,
      inputCadence: { kind: "after-visible-edit" },
      releaseCadence: null,
      order,
    },
    TYPING_SAMPLE_PREFIX,
    function* (execute, resultPath) {
      announce?.(resultPath);
      // Keep the same import depth as examples/repl-bench in both worktrees.
      const scratch = join(checkout, ".bench", `typing-${crypto.randomUUID()}`);
      yield* ensure(() => rm(scratch, { recursive: true, force: true }));
      for (const [file, local] of STAGED) {
        const staged = join(scratch, local);
        yield* ensureDir(dirname(staged));
        yield* copyFile(fileURLToPath(new URL(file, import.meta.url)), staged);
      }
      const stdout = yield* execute(Deno.execPath(), {
        cwd: checkout,
        env: { ...Deno.env.toObject(), XMD_TYPING_BENCH_REVISION: revision },
        arguments: [
          "test",
          "--allow-all",
          "--cached-only",
          "--frozen",
          "--node-modules-dir=none",
          "--no-check",
          join(scratch, STAGED[0][1]),
        ],
      });
      yield* assertPinnedWorktree(checkout, revision);
      readTypingRuns(stdout, revision);
      return { revision, stdout, resultPath };
    },
  );
}

interface RecordedTypingRun {
  revision: string;
  stdout: string;
  resultPath: string;
}

export interface TypingSide {
  readonly checkout: string;
  /** When omitted, the worktree's HEAD at the start is pinned for all four runs. */
  readonly revision?: string;
}

/** Measures base, candidate, candidate, base sequentially and writes the paired report. */
export function* measurePairedTyping(
  baseline: TypingSide,
  candidate: TypingSide,
  report: string,
  announce?: (resultPath: string) => void,
) {
  const base = yield* pin(yield* until(realpath(baseline.checkout)), baseline.revision);
  const head = yield* pin(yield* until(realpath(candidate.checkout)), candidate.revision);
  if (base.checkout === head.checkout) {
    throw new Error("Supply two separate prepared worktrees.");
  }
  const runs: RecordedTypingRun[] = [];
  const comparisonId = crypto.randomUUID();
  for (const [index, side] of [base, head, head, base].entries()) {
    runs.push(
      yield* measure(
        side,
        {
          comparisonId,
          position: index + 1,
          side: side === base ? "baseline" : "candidate",
        },
        announce,
      ),
    );
  }
  return yield* writePairedTypingReport(report, [runs[0], runs[1], runs[2], runs[3]]);
}

export function* writePairedTypingReport(
  report: string,
  runs: readonly [RecordedTypingRun, RecordedTypingRun, RecordedTypingRun, RecordedTypingRun],
) {
  const compared = comparePairedTypingRuns(runs);
  const directory = dirname(report);
  yield* ensureDir(directory);
  const physicalDirectory = yield* until(realpath(directory));
  const physicalRecords = yield* all(runs.map(({ resultPath }) => until(realpath(resultPath))));
  const paired = {
    ...compared,
    sequence: compared.sequence.map((entry, index) => ({
      ...entry,
      result: relative(physicalDirectory, physicalRecords[index]),
    })),
  };
  yield* writeTextFile(report, JSON.stringify(paired, null, 2) + "\n");
  return paired;
}
