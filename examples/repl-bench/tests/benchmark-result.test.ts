import { readTextFile } from "@effectionx/fs";
import { Stdio } from "@effectionx/process";
import { describe, it } from "@executablemd/test-support/bdd";
import { runtimeModuleBase, shellQuote } from "@executablemd/test-support/launch";
import { all, race, scoped, sleep, spawn, until, withResolvers } from "effection";
import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { useTempDirectory } from "../../../scripts/lib/temp-directory.ts";
import { recordBenchmark } from "../lib/benchmark-result.ts";

const prefix = "SAMPLE ";
const launch = {
  checkout: "/measured",
  revision: "a".repeat(40),
  dirty: false,
  tooling: { checkout: "/tooling", revision: "b".repeat(40), dirty: true },
  fixture: { name: "controlled child" },
  viewport: { columns: 80, rows: 24 },
  inputCadence: { kind: "single" },
  releaseCadence: null,
  order: null,
};

const completionSchema = z.object({
  outcome: z.string(),
  exitCode: z.number().nullable(),
  firstFailure: z.string().nullable(),
  artifacts: z.object({
    rawSamples: z.string().nullable(),
    stdout: z.string().nullable(),
    stderr: z.string().nullable(),
  }),
});

const resultSchema = z.looseObject({ id: z.uuid(), completion: completionSchema.nullable() });

function* readRecord(path: string) {
  return resultSchema.parse(JSON.parse(yield* readTextFile(path)));
}

function* pending(path: string) {
  const record = yield* readRecord(path);
  assert.equal(record.completion, null);
  assert.equal(basename(dirname(path)), record.id);
  for (const [key, value] of Object.entries(launch)) {
    assert.deepEqual(record[key], value);
  }
  return record;
}

const stdoutLine = 'SAMPLE {"value":12}';
const stderrLine = "first child diagnostic";
const [runtime, ...childModule] = runtimeModuleBase(
  fileURLToPath(new URL("./fixtures/benchmark-child.ts", import.meta.url)),
  true,
);

function child(mode: "fail" | "hold") {
  return { arguments: [...childModule, mode, stdoutLine, stderrLine] };
}

function* failingRun() {
  let started: { path: string; record: z.infer<typeof resultSchema> } | undefined;
  try {
    yield* recordBenchmark(launch, prefix, function* (execute, path) {
      started = { path, record: yield* pending(path) };
      yield* execute(shellQuote(runtime), child("fail"));
    });
    assert.fail("Expected the child to exit nonzero");
  } catch (error) {
    assert.match(String(error), /exited \(7\)/);
  }
  assert.ok(started);
  return started;
}

function* interruptedRun() {
  return yield* scoped(function* () {
    const started = withResolvers<{ path: string; record: z.infer<typeof resultSchema> }>();
    const emitted = withResolvers<void>();
    let stdout = "";
    let stderr = "";
    const out = new TextDecoder();
    const err = new TextDecoder();
    function acknowledge() {
      if (stdout.includes(stdoutLine + "\n") && stderr.includes(stderrLine + "\n")) {
        emitted.resolve();
      }
    }
    yield* Stdio.around(
      {
        *stdout(args, next) {
          yield* next(...args);
          stdout += out.decode(args[0], { stream: true });
          acknowledge();
        },
        *stderr(args, next) {
          yield* next(...args);
          stderr += err.decode(args[0], { stream: true });
          acknowledge();
        },
      },
      { at: "max" },
    );
    const task = yield* spawn(() =>
      recordBenchmark(launch, prefix, function* (execute, path) {
        started.resolve({ path, record: yield* pending(path) });
        yield* execute(shellQuote(runtime), child("hold"));
      }),
    );
    const value = yield* started.operation;
    yield* race([
      emitted.operation,
      (function* () {
        yield* sleep(5000);
        throw new Error("The running child did not emit both evidence streams");
      })(),
    ]);
    yield* task.halt();
    return value;
  });
}

describe("benchmark result", () => {
  it("concurrent benchmark launches retain pending records and both streams through failure and halt", function* () {
    const [failed, stopped] = yield* all([failingRun(), interruptedRun()]);
    assert.notEqual(failed.record.id, stopped.record.id);
    const relocated = yield* useTempDirectory("xmd-bench-relocated-", {
      dir: dirname(dirname(failed.path)),
    });
    for (const started of [failed, stopped]) {
      const destination = join(relocated, started.record.id);
      yield* until(rename(dirname(started.path), destination));
      const { completion, ...metadata } = yield* readRecord(join(destination, "result.json"));
      assert.deepEqual({ ...metadata, completion: null }, started.record);
      assert.ok(completion);
      const interrupted = started === stopped;
      assert.equal(completion.outcome, interrupted ? "interrupted" : "failed");
      assert.equal(completion.exitCode, interrupted ? null : 7);
      if (interrupted) {
        assert.equal(completion.firstFailure, null);
      } else {
        assert.match(completion.firstFailure ?? "", /exited \(7\)/);
      }
      const { rawSamples, stderr, stdout } = completion.artifacts;
      assert.equal(rawSamples, "samples.jsonl");
      assert.equal(stderr, "stderr.log");
      assert.equal(stdout, "stdout.log");
      assert.equal(yield* readTextFile(join(destination, rawSamples)), '{"value":12}\n');
      assert.equal(yield* readTextFile(join(destination, stderr)), stderrLine + "\n");
      assert.equal(yield* readTextFile(join(destination, stdout)), stdoutLine + "\n");
    }
  });
});
