import { writeTextFile } from "@effectionx/fs";
import { exec, Stdio, type ExecOptions } from "@effectionx/process";
import { ensure, scoped, type Operation } from "effection";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { replaceThroughStaging } from "../../../scripts/lib/staged-write.ts";
import { createRunDirectory } from "./run.ts";
import type { Size } from "./protocol.ts";

interface CheckoutProvenance {
  checkout: string;
  revision: string;
  dirty: boolean;
}

interface BenchmarkLaunch extends CheckoutProvenance {
  tooling: CheckoutProvenance | null;
  fixture: object;
  viewport: Size;
  inputCadence: object;
  releaseCadence: object | null;
  order: { comparisonId: string; position: number; side: string } | null;
}

export const SCROLL_CHECK_PREFIX = "XMD_SCROLL_CHECK ";
const observation = z.object({
  expected: z.number(),
  observed: z.number().nullable(),
  passed: z.boolean(),
});
const scrollCheck = z.object({
  movement: z.array(observation),
  endpoint: observation.nullable(),
  finalPane: z.object({ passed: z.boolean() }).nullable(),
});

export function* recordBenchmark<T>(
  launch: BenchmarkLaunch,
  samplePrefix: string,
  work: (
    execute: (executable: string, options: ExecOptions) => Operation<string>,
    resultPath: string,
  ) => Operation<T>,
): Operation<T> {
  return yield* scoped(function* () {
    const { id, directory } = yield* createRunDirectory();
    const resultPath = join(directory, "result.json");
    const record = pathToFileURL(resultPath);
    const startedAt = new Date().toISOString();
    const base = { schemaVersion: 1, id, startedAt, ...launch };
    const persist = (completion: object | null) =>
      scoped(() =>
        replaceThroughStaging(record, JSON.stringify({ ...base, completion }, null, 2) + "\n"),
      );
    yield* persist(null);
    let outcome: "interrupted" | "passed" | "failed" = "interrupted";
    let firstFailure: string | null = null;
    let exitCode: number | null = null;
    let signal: string | null = null;
    let stdout = "";
    let stderr = "";
    yield* ensure(function* () {
      try {
        const finishedAt = new Date().toISOString();
        const lines = stdout.split("\n");
        const samples = lines
          .filter((line) => line.startsWith(samplePrefix))
          .map((line) => line.slice(samplePrefix.length))
          .filter((line) => z.json().safeParse(parseLine(line)).success);
        const checks = lines.find((line) => line.startsWith(SCROLL_CHECK_PREFIX));
        const correctness =
          checks === undefined
            ? null
            : (scrollCheck.safeParse(parseLine(checks.slice(SCROLL_CHECK_PREFIX.length))).data ??
              null);
        const rawSamples = samples.length > 0 ? "samples.jsonl" : null;
        const output = stdout ? "stdout.log" : null;
        const errors = stderr ? "stderr.log" : null;
        if (rawSamples !== null) {
          yield* writeTextFile(join(directory, rawSamples), samples.join("\n") + "\n");
        }
        if (output !== null) {
          yield* writeTextFile(join(directory, output), stdout);
        }
        if (errors !== null) {
          yield* writeTextFile(join(directory, errors), stderr);
        }
        yield* persist({
          outcome,
          finishedAt,
          exitCode,
          signal,
          firstFailure,
          correctness,
          artifacts: { rawSamples, stdout: output, stderr: errors },
        });
      } catch (error) {
        if (firstFailure === null) {
          throw error;
        }
        // A finalization failure must not replace the failure that ended the run.
      }
    });

    try {
      const value = yield* work(function* (executable, options) {
        return yield* scoped(function* () {
          const out = new TextDecoder();
          const err = new TextDecoder();
          yield* Stdio.around(
            {
              // deno-lint-ignore require-yield
              *stdout([bytes]) {
                stdout += out.decode(bytes, { stream: true });
              },
              // deno-lint-ignore require-yield
              *stderr([bytes]) {
                stderr += err.decode(bytes, { stream: true });
              },
            },
            { at: "min" },
          );
          yield* ensure(() => {
            stdout += out.decode();
            stderr += err.decode();
          });
          const child = yield* exec(executable, options);
          const status = yield* child.join();
          exitCode = status.code ?? null;
          signal = status.signal ?? null;
          if (exitCode !== 0) {
            throw new Error(
              `Benchmark process exited (${exitCode ?? signal ?? "unknown"}). Evidence: ${directory}`,
            );
          }
          return stdout;
        });
      }, resultPath);
      outcome = "passed";
      return value;
    } catch (error) {
      firstFailure = String(error);
      outcome = "failed";
      throw error;
    }
  });
}

function parseLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
