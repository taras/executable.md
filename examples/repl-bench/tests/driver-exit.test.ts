import { writeTextFile } from "@effectionx/fs";
import { Stdio } from "@effectionx/process";
import { run, scoped } from "effection";
import assert from "node:assert/strict";
import { join, sep } from "node:path";
import process from "node:process";
import { platformDataRoot } from "../../../packages/cli/src/repl-assembly.ts";
import { useMountedHost } from "../../../packages/cli/tests/support/mounted-repl.ts";
import {
  invalidRestoreEntries,
  savedRestoreFixture,
} from "../../../packages/cli/tests/support/restore-progress.ts";
import { useTempDirectory } from "../../../scripts/lib/temp-directory.ts";
import { connectDriver } from "../lib/driver-client.ts";
import { exitResult, point } from "../lib/protocol.ts";
import { denoCommand, prepareRun, root } from "../lib/run.ts";

Deno.test("driver reports the final CLI hint and ignores the cold restore command on refusal", () =>
  run(function* () {
    const cwd = yield* useTempDirectory("xmd-bench-driver-project-");
    const home = yield* useTempDirectory("xmd-bench-driver-home-");
    const dataRoot = platformDataRoot(
      process.platform,
      home,
      { XDG_DATA_HOME: join(home, ".local", "share") },
      sep,
    );
    const fixture = yield* savedRestoreFixture(yield* useMountedHost({ dataRoot }), 155);
    const location = `xmd://repl/${fixture.id}/entries/entry-2`;
    const viewport = { columns: 240, rows: 20 };
    const restoreTimeout = 60_000;
    for (const refused of [false, true]) {
      if (refused) {
        yield* writeTextFile(fixture.files.entries, invalidRestoreEntries(fixture));
      }
      yield* scoped(function* () {
        const { launch } = yield* prepareRun(cwd, viewport, [location], {
          build: { checkout: root },
          home,
        });
        yield* Stdio.around(
          {
            // deno-lint-ignore require-yield
            *stdout() {},
          },
          { at: "min" },
        );
        const { dispatch, close } = yield* connectDriver(launch);
        if (refused) {
          yield* dispatch({ action: "wait", text: location });
          yield* dispatch({
            action: "wait",
            text: "Restoring rounds · 118 / 155 · stopped",
            timeout: restoreTimeout,
          });
          yield* dispatch({ action: "key", key: "Escape" });
        } else {
          yield* dispatch({ action: "wait", text: "Saved round 2 witness.", timeout: restoreTimeout });
          const exit = point.parse(yield* dispatch({ action: "wait", text: "[exit]" }));
          yield* dispatch({ action: "click", at: exit });
        }
        const result = exitResult.parse(yield* dispatch({ action: "exit" }));
        assert.equal((yield* close()).code, 0);
        assert.deepEqual(
          result,
          refused ? { exitCode: 1, location: null } : { exitCode: 0, location },
        );
      });
    }
  }));

Deno.test("driver quotes the REPL's own failure when it exits during an action", () =>
  run(function* () {
    const cwd = yield* useTempDirectory("xmd-bench-driver-project-");
    const { launch } = yield* prepareRun(cwd, { columns: 60, rows: 40 }, [], {
      command: denoCommand([], root, "examples/repl-bench/tests/fixtures/fractional-repl.ts"),
    });
    yield* Stdio.around(
      {
        // deno-lint-ignore require-yield
        *stdout() {},
      },
      { at: "min" },
    );
    const { dispatch, close } = yield* connectDriver(launch);
    let failure: unknown;
    try {
      yield* dispatch({ action: "wait", text: "never shown", timeout: 60_000 });
    } catch (error) {
      failure = error;
    }
    assert.ok(failure instanceof Error, "the wait outlived the REPL");
    // The refusal is printed after the alternate buffer is released, so it is
    // on no screen the driver reads; the action's failure has to carry it.
    // The action, the child's exit code, the child's own diagnostic, then the
    // evidence the run kept.
    assert.deepEqual(failure.message.split("\n").slice(0, 11), [
      'wait failed: REPL exited (1) while waiting for "never shown" in viewport',
      "xmd repl: Layout error · a frame requires whole terminal cells",
      "  Element: target",
      "  Bounds: x=0, y=8.5, width=12, height=12",
      "  Fraction: y=8.5",
      "  Viewport: 60x40 (requested)",
      "  Enclosing layout, nearest first:",
      "    target (0, 8.5) 12x12 · width fixed(12) · height fixed(12)",
      "    parent (0, 0) 29x29 · width fixed(29) · height fixed(29) · ttb · alignY center",
      "    root (0, 0) 60x40 · width fixed(60) · height fixed(40) · ttb",
      `Evidence: ${launch.directory}`,
    ]);
    assert.equal((yield* close()).code, 0);
  }));
