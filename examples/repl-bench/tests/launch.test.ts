import { run } from "effection";
import assert from "node:assert/strict";
import { join } from "node:path";
import { prepareRun, root } from "../lib/run.ts";

Deno.test("ambient and pinned Deno REPL launches keep runtime progress off the PTY", () =>
  run(function* () {
    const entry = join(root, "packages", "cli", "src", "deno.ts");
    const size = { columns: 160, rows: 36 };
    const args = ["--deny-all"];
    for (const options of [
      { command: [Deno.execPath(), "run", "--allow-all", entry, "repl", ...args] },
      { build: { checkout: root } },
    ]) {
      const { launch } = yield* prepareRun(root, size, args, options);
      const entryIndex = launch.command.indexOf(entry);
      assert.ok(entryIndex > 0);
      assert.ok(launch.command.slice(2, entryIndex).includes("--quiet"));
      assert.ok(launch.denoDir);
      assert.deepEqual(launch.command.slice(entryIndex + 1), ["repl", ...args]);
    }
  }));
