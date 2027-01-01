/**
 * A failing Markdown test run by a compiled `xmd`, and everything it must leave.
 *
 * `test-diagnostics-compiled.test.ts` runs it with the Deno `dist/xmd` and
 * `bun-standalone.test.ts` with the Bun executable it builds, so neither can
 * assert less than the other.
 */

import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import type { ProcessResult } from "@effectionx/process";
import { parseDurableEvent } from "@executablemd/durable-streams";
import type { Operation } from "effection";
import path from "node:path";

/** Run the compiled `xmd` in `cwd`, with `env` on top of what its suite gives it. */
export type RunCompiled = (
  args: readonly string[],
  options: { readonly cwd: string; readonly env: Record<string, string> },
) => Operation<ProcessResult>;

export function* failingTestDiagnostics(run: RunCompiled): Operation<void> {
  const directory = yield* useTempDirectory("xmd-compiled-diagnostics-");
  const artifacts = path.join(directory, "artifacts");
  yield* writeTextFile(
    path.join(directory, "child.md"),
    '<Fail message="compiled-child-failure" />\n',
  );
  yield* writeTextFile(
    path.join(directory, "suite.test.md"),
    ['<Test name="nested">', '<Execution host="run" target="./child.md" />', "</Test>", ""].join(
      "\n",
    ),
  );

  const result = yield* run(["test", "suite.test.md"], {
    cwd: directory,
    env: { XMD_TEST_ARTIFACTS: artifacts },
  });
  expect(result.code).toBe(1);
  expect(result.stderr).toContain('[xmd test] start test "nested" at suite.test.md:1:1');
  expect(result.stderr).toContain('[xmd test] fail test "nested" at suite.test.md:1:1 (error)');
  expect(result.stdout).not.toContain("[xmd test]");

  const [invocation, ...others] = yield* readdir(artifacts);
  expect(others).toEqual([]);
  const retained = path.join(artifacts, invocation ?? "");
  const files = (yield* readdir(retained)).sort();
  expect(files).toEqual(["child-1.jsonl", "root-1.jsonl"]);
  for (const file of files) {
    const saved = path.join(retained, file);
    expect(result.stderr).toContain(`[xmd test] journal saved: ${saved}`);
    const lines = (yield* readTextFile(saved)).split("\n").filter((line) => line.length > 0);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(parseDurableEvent(line).ok).toBe(true);
    }
  }
  expect(yield* readTextFile(path.join(retained, "child-1.jsonl"))).toContain(
    "compiled-child-failure",
  );
}
