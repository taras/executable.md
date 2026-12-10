import { readTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { all, run } from "effection";
import assert from "node:assert/strict";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { root } from "../lib/run.ts";

const resultSchema = z.object({
  id: z.uuid(),
  revision: z.string(),
  dirty: z.boolean(),
  completion: z.object({
    outcome: z.string(),
    exitCode: z.number().nullable(),
    firstFailure: z.string().nullable(),
    artifacts: z.object({
      rawSamples: z.string().nullable(),
      stderr: z.string().nullable(),
    }),
  }),
});

function* launch(mode: string) {
  const result = yield* exec(Deno.execPath(), {
    cwd: root,
    arguments: [
      "run",
      "--allow-all",
      "--cached-only",
      "--frozen",
      "--node-modules-dir=none",
      "--no-check",
      fileURLToPath(new URL("./fixtures/benchmark-result-child.ts", import.meta.url)),
      mode,
    ],
  }).join();
  const path = /^ReplBench result: (.+)$/m.exec(result.stdout)?.[1];
  assert.ok(path, result.stdout + result.stderr);
  const record = resultSchema.parse(JSON.parse(yield* readTextFile(path)));
  assert.equal(basename(dirname(path)), record.id);
  assert.equal(record.revision, "a".repeat(40));
  assert.equal(record.dirty, true);
  return { result, record, directory: dirname(path) };
}

Deno.test("concurrent benchmark launches retain distinct failure and interrupted records", () =>
  run(function* () {
    yield* Stdio.around(
      {
        // deno-lint-ignore require-yield
        *stdout() {},
        // deno-lint-ignore require-yield
        *stderr() {},
      },
      { at: "min" },
    );
    const [failed, stopped] = yield* all([launch("failure"), launch("interrupt")]);
    assert.notEqual(failed.record.id, stopped.record.id);
    assert.notEqual(failed.result.code, 0);
    assert.equal(stopped.result.code, 0);
    const failure = failed.record.completion;
    assert.equal(failure.outcome, "failed");
    assert.equal(failure.exitCode, 7);
    assert.match(failure.firstFailure ?? "", /exited \(7\)/);
    assert.equal(failure.artifacts.rawSamples, "samples.jsonl");
    assert.equal(failure.artifacts.stderr, "stderr.log");
    assert.equal(
      yield* readTextFile(join(failed.directory, failure.artifacts.rawSamples)),
      '{"value":12}\n',
    );
    assert.match(
      yield* readTextFile(join(failed.directory, failure.artifacts.stderr)),
      /first child diagnostic/,
    );
    assert.equal(stopped.record.completion.outcome, "interrupted");
    assert.equal(stopped.record.completion.exitCode, null);
    assert.equal(stopped.record.completion.firstFailure, null);
    assert.equal(stopped.record.completion.artifacts.rawSamples, null);
  }));
