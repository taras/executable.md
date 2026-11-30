import { copyFile, ensureDir, rm, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { ensure, scoped, until, type Operation } from "effection";
import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertPinnedWorktree } from "./run.ts";
import { comparePairedTypingRuns } from "./typing-latency-report.ts";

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

// The executable and arguments are fixed; only a pinned, clean, prepared worktree root varies.
function* measure({ checkout, revision }: { checkout: string; revision: string }) {
  return yield* quietly(function* () {
    yield* assertPinnedWorktree(checkout, revision);
    // Keep the same import depth as examples/repl-bench in both worktrees.
    const scratch = join(checkout, ".bench", `typing-${crypto.randomUUID()}`);
    yield* ensure(() => rm(scratch, { recursive: true, force: true }));
    for (const [file, local] of STAGED) {
      const staged = join(scratch, local);
      yield* ensureDir(dirname(staged));
      yield* copyFile(fileURLToPath(new URL(file, import.meta.url)), staged);
    }
    const result = yield* exec(Deno.execPath(), {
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
    }).expect();
    yield* assertPinnedWorktree(checkout, revision);
    return { revision, stdout: result.stdout };
  });
}

export interface TypingSide {
  readonly checkout: string;
  /** When omitted, the worktree's HEAD at the start is pinned for all four runs. */
  readonly revision?: string;
}

/** Measures base, candidate, candidate, base sequentially and writes the paired report. */
export function* measurePairedTyping(baseline: TypingSide, candidate: TypingSide, report: string) {
  const base = yield* pin(yield* until(realpath(baseline.checkout)), baseline.revision);
  const head = yield* pin(yield* until(realpath(candidate.checkout)), candidate.revision);
  if (base.checkout === head.checkout) {
    throw new Error("Supply two separate prepared worktrees.");
  }
  const runs = [];
  for (const side of [base, head, head, base]) {
    runs.push(yield* measure(side));
  }
  const paired = comparePairedTypingRuns([runs[0], runs[1], runs[2], runs[3]]);
  yield* ensureDir(dirname(report));
  yield* writeTextFile(report, JSON.stringify(paired, null, 2) + "\n");
  return paired;
}
