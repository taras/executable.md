import { exists, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { run } from "effection";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { useTempDirectory } from "../../../scripts/lib/temp-directory.ts";
import { denoCommand, root } from "../lib/run.ts";

const plugin = fileURLToPath(new URL("../plugin.ts", import.meta.url));
const unpinned = "0".repeat(40);

Deno.test("ReplBench.TypingLatency refuses a worktree away from its pinned SHA before measuring", () =>
  run(function* () {
    const directory = yield* useTempDirectory("xmd-typing-plugin-");
    yield* writeTextFile(
      join(directory, "typing.test.md"),
      `<Test name="paired typing">
  <ReplBench.TypingLatency baseline=${JSON.stringify(root)} candidate=${JSON.stringify(root)} baselineRevision="${unpinned}" candidateRevision="${unpinned}" report="typing.json" />
</Test>
`,
    );
    yield* Stdio.around(
      {
        // deno-lint-ignore require-yield
        *stdout() {},
        // deno-lint-ignore require-yield
        *stderr() {},
      },
      { at: "min" },
    );
    const [command, ...args] = denoCommand(["test", "typing.test.md", "--plugin", plugin]);
    const result = yield* exec(command, { cwd: directory, arguments: args }).join();
    const output = result.stdout + result.stderr;
    assert.notEqual(result.code, 0, output);
    assert.ok(output.includes(`needs a clean worktree at ${unpinned}`), output);
    assert.equal(yield* exists(join(directory, "typing.json")), false);
  }));
