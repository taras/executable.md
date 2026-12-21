import { writeTextFile } from "@effectionx/fs";
import { Stdio } from "@effectionx/process";
import { ensure, run, scoped } from "effection";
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
import { prepareRun, root } from "../lib/run.ts";

// prepareRun adds the source flags to a bare `deno run --allow-all` command.
const fractionalRepl = [
  "deno",
  "run",
  "--allow-all",
  "--config",
  join(root, "deno.json"),
  join(root, "examples/repl-bench/tests/fixtures/fractional-repl.ts"),
];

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
          yield* dispatch({
            action: "wait",
            text: "Saved round 2 witness.",
            timeout: restoreTimeout,
          });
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
      command: fractionalRepl,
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

/** Hold one signal, or the rest of one read, back in the real driver for the rest of this scope. */
function* holding(signal: "eof" | "exit" | "output", ms: number, after?: string) {
  const names = ["BUN_OPTIONS", "REPL_BENCH_HOLD", "REPL_BENCH_HOLD_MS", "REPL_BENCH_HOLD_AFTER"];
  const saved: [string, string | undefined][] = names.map((name) => [name, Deno.env.get(name)]);
  yield* ensure(() => {
    for (const [name, value] of saved) {
      if (value === undefined) {
        Deno.env.delete(name);
      } else {
        Deno.env.set(name, value);
      }
    }
  });
  // Bun splits BUN_OPTIONS at spaces, so the preload is named relative to the
  // driver's working directory, the checkout root, whose path may have spaces.
  Deno.env.set("BUN_OPTIONS", "--preload=./examples/repl-bench/tests/fixtures/lifecycle-gate.ts");
  Deno.env.set("REPL_BENCH_HOLD", signal);
  Deno.env.set("REPL_BENCH_HOLD_MS", String(ms));
  if (after !== undefined) {
    Deno.env.set("REPL_BENCH_HOLD_AFTER", after);
  }
}

const HELD: readonly { readonly held: "eof" | "exit"; readonly headline: string }[] = [
  {
    held: "eof",
    headline: 'wait failed: REPL exited (1) while waiting for "never shown" in viewport',
  },
  {
    held: "exit",
    headline: 'wait failed: REPL exited while waiting for "never shown" in viewport',
  },
];

for (const { held, headline } of HELD) {
  Deno.test(`driver reports an exit seen before the held ${held} signal, not a timeout`, () =>
    run(function* () {
      const cwd = yield* useTempDirectory("xmd-bench-driver-project-");
      const { launch } = yield* prepareRun(cwd, { columns: 60, rows: 40 }, [], {
        command: fractionalRepl,
      });
      yield* Stdio.around(
        {
          // deno-lint-ignore require-yield
          *stdout() {},
        },
        { at: "min" },
      );
      // Held past the action's deadline, so a driver that needs both signals
      // to report an exit reports a timeout instead.
      yield* holding(held, 4_000);
      const { dispatch, close } = yield* connectDriver(launch);
      let failure: unknown;
      try {
        yield* dispatch({ action: "wait", text: "never shown", timeout: 2_000 });
      } catch (error) {
        failure = error;
      }
      assert.ok(failure instanceof Error, "the wait outlived the REPL");
      // The signal seen first is the failure, with the output already read;
      // an exit code is named only once the exit itself has been seen.
      const lines = failure.message.split("\n");
      assert.deepEqual(lines.slice(0, 2), [
        headline,
        "xmd repl: Layout error · a frame requires whole terminal cells",
      ]);
      assert.ok(lines.includes(`Evidence: ${launch.directory}`));
      assert.equal((yield* close()).code, 0);
    }));
}

Deno.test("driver reads the whole Round pane when one paint spans two PTY reads", () =>
  run(function* () {
    const cwd = yield* useTempDirectory("xmd-bench-driver-project-");
    const size = { columns: 66, rows: 10 };
    const divider = (left: string, middle: string, right: string) =>
      left.padEnd(24) + "│" + middle.padEnd(30) + "│" + right;
    const at = (row: number, text: string) => `\u001b[${row};1H${text}`;
    // One paint, drawn footer first, whose body ends after the requested text.
    const paint = [
      "\u001b[2J",
      at(1, " XMD REPL"),
      at(2, divider(" Sessions   Transcript", "Round 1 › Pickup", " SIDEKICK")),
      at(6, divider("", " + New Round", "")),
      at(7, " [History]"),
      at(3, divider("", "Pickup call returned", "")),
      at(4, divider("", "Final note arrived", "")),
    ].join("");
    const { launch } = yield* prepareRun(cwd, size, [], {
      command: ["sh", "-c", 'printf "%s" "$1"; exec sleep 600', "sh", paint],
    });
    yield* Stdio.around(
      {
        // deno-lint-ignore require-yield
        *stdout() {},
      },
      { at: "min" },
    );
    // The driver sees a readable pane holding the requested text before the
    // rest of the same paint reaches it.
    yield* holding("output", 0, "Pickup call returned");
    const { dispatch, close } = yield* connectDriver(launch);
    const pane = yield* dispatch({ action: "read-round-pane", text: "Pickup call returned" });
    assert.deepEqual(pane, {
      heading: "Round 1 › Pickup",
      body: "Pickup call returned\nFinal note arrived",
      bar: "",
      actions: "+ New Round",
      right: 54,
      actionsEnd: { row: 5, column: 36 },
      brackets: [],
    });
    assert.equal((yield* close()).code, 0);
  }));
