import { ensureDir, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { ensure, run, scoped, until } from "effection";
import type { Operation } from "effection";
import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { platformDataRoot } from "../../../packages/cli/src/repl-assembly.ts";
import { useMountedHost } from "../../../packages/cli/tests/support/mounted-repl.ts";
import {
  invalidRestoreEntries,
  savedRestoreFixture,
} from "../../../packages/cli/tests/support/restore-progress.ts";
import { useTempDirectory } from "../../../scripts/lib/temp-directory.ts";
import { connectDriver } from "../lib/driver-client.ts";
import { type Command, exitResult, type Launch, point } from "../lib/protocol.ts";
import { denoCache, denoCommand, prepareRun, root } from "../lib/run.ts";

type Dispatch = (command: Command) => Operation<unknown>;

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
          build: { checkout: root, runtime: "deno" },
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
          yield* dispatch({
            action: "wait",
            text: "×  Rounds    118 of 155",
            timeout: restoreTimeout,
          });
          const details = point.parse(yield* dispatch({ action: "wait", text: "Show details" }));
          yield* dispatch({ action: "click", at: details });
          yield* dispatch({ action: "wait", text: location });
          yield* dispatch({ action: "key", key: "Escape" });
          yield* dispatch({ action: "wait", text: "Show details" });
          yield* dispatch({ action: "key", key: "Escape" });
        } else {
          yield* dispatch({
            action: "wait",
            text: "Saved round 2 witness.",
            timeout: restoreTimeout,
          });
          const details = point.parse(
            yield* dispatch({ action: "wait", text: "XMD REPL", row: 0 }),
          );
          yield* dispatch({ action: "click", at: details });
          const exit = point.parse(yield* dispatch({ action: "wait", text: "Exit REPL" }));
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

const reopenSizes = [
  { columns: 160, rows: 36 },
  { columns: 120, rows: 30 },
  { columns: 72, rows: 20 },
];

for (const viewport of reopenSizes) {
  const at = `${viewport.columns}x${viewport.rows}`;
  Deno.test(`the printed command reopens at ${at} with the loop a first save chose, from another folder`, () =>
    run(function* () {
      // The child names its working directory without links, as macOS has in its temporary one.
      const base = yield* until(realpath(yield* useTempDirectory("xmd-bench-reopen-")));
      const project = join(base, "Ada's  project");
      yield* ensureDir(project);
      const elsewhere = yield* useTempDirectory("xmd-bench-reopen-elsewhere-");
      const home = yield* useTempDirectory("xmd-bench-driver-home-");
      yield* Stdio.around(
        {
          // deno-lint-ignore require-yield
          *stdout() {},
        },
        { at: "min" },
      );

      // Neither command starts with `deno`, so the private home needs the cache named.
      const denoDir = yield* denoCache("deno", root);

      /** Run one command on a terminal until `body` is done and Control-C ends it. */
      function* session(
        cwd: string,
        command: string[],
        body: (dispatch: Dispatch, press: (text: string) => Operation<void>) => Operation<void>,
      ): Operation<string> {
        return yield* scoped(function* () {
          const { launch } = yield* prepareRun(cwd, viewport, [], { command, home });
          const { dispatch, close } = yield* connectDriver({ ...launch, denoDir });
          yield* dispatch({ action: "ready" });
          yield* body(dispatch, function* (text) {
            const found = point.parse(yield* dispatch({ action: "wait", text }));
            yield* dispatch({ action: "click", at: found });
          });
          yield* dispatch({ action: "key", key: "Ctrl+C" });
          const left = exitResult.parse(yield* dispatch({ action: "exit" }));
          assert.equal((yield* close()).code, 0);
          assert.equal(left.exitCode, 0);
          assert.ok(left.location, "the driver reads the location beside the loop");
          assert.ok(!left.location.includes("loop.md"));
          const output = yield* readTextFile(join(launch.directory, "terminal.ansi"));
          const printed = output.split("Reopen this view with:")[1]?.trim();
          assert.ok(printed, `no reopen command. Evidence: ${launch.directory}`);
          return printed;
        });
      }

      // The profile `deno task xmd` declares, which is the one that states a launch.
      const launched = [
        "env",
        "XMD_REPL_DENO_PROFILE=repository-task",
        ...denoCommand(["repl", "--deny-all"]),
      ];
      const unselected = yield* session(project, launched, function* (dispatch, press) {
        yield* dispatch({ action: "focus-shortcut", digit: "1", tab: "Sidekick" });
        yield* dispatch({ action: "wait", text: "↻" });
        yield* dispatch({ action: "screenshot", name: "default", format: "svg" });
        yield* press("↻");
        yield* dispatch({ action: "wait", text: "Sidekick loop  Default" });
      });
      assert.ok(!unselected.includes("--sidekick-loop"));

      const printed = yield* session(project, launched, function* (dispatch, press) {
        yield* dispatch({ action: "focus-shortcut", digit: "1", tab: "Sidekick" });
        yield* press("↻");
        yield* dispatch({ action: "wait", text: "Sidekick loop  Default" });
        yield* dispatch({ action: "type", text: "Checked by the loop. " });
        yield* dispatch({ action: "wait", text: "Sidekick loop  Default  Edited" });
        yield* press("Save");
        yield* dispatch({ action: "wait", text: "Save the loop as" });
        yield* dispatch({ action: "key", key: "Enter" });
        yield* dispatch({ action: "wait", text: "Sidekick loop  Customized" });
        yield* dispatch({ action: "wait", text: "Edited", present: false });
      });
      const file = join(project, "sidekick-loop.md");
      assert.ok(printed.endsWith(` --sidekick-loop '${file.replaceAll("'", "'\\''")}'`));

      const again = yield* session(
        elsewhere,
        ["/bin/sh", "-c", printed],
        function* (dispatch, press) {
          yield* dispatch({ action: "focus-shortcut", digit: "1", tab: "Sidekick" });
          yield* dispatch({ action: "wait", text: "✎" });
          yield* dispatch({ action: "screenshot", name: "reopened", format: "svg" });
          yield* press("✎");
          yield* dispatch({ action: "wait", text: "Checked by the loop." });
          yield* dispatch({ action: "screenshot", name: "reopened-loop", format: "svg" });
        },
      );
      assert.equal(again.split(" --sidekick-loop ")[1], printed.split(" --sidekick-loop ")[1]);
    }));
}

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

/** Hold one end signal back in the real driver for the rest of this scope. */
function* holding(signal: "eof" | "exit", ms: number) {
  const names = ["BUN_OPTIONS", "REPL_BENCH_HOLD", "REPL_BENCH_HOLD_MS"];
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

const attachedStartupFixture = fileURLToPath(
  new URL("./fixtures/attached-startup.ts", import.meta.url),
);

Deno.test("driver bounds each phase of an attached startup and names how one stopped", () =>
  run(function* () {
    const directory = yield* useTempDirectory("xmd-bench-driver-run-");
    const launch: Launch = {
      columns: 60,
      rows: 10,
      directory,
      cwd: root,
      home: join(directory, "home"),
      command: ["controlled-pty"],
      args: [],
    };
    yield* Stdio.around(
      {
        // deno-lint-ignore require-yield
        *stdout() {},
      },
      { at: "min" },
    );
    const result = yield* exec("bun", {
      cwd: root,
      arguments: ["--no-install", attachedStartupFixture, JSON.stringify(launch)],
    }).expect();
    const opening = "ready failed: Timed out waiting for the REPL to open its terminal: ";
    const attaching = "ready failed: Timed out waiting for the Sidekick attachment: ";
    const refusal = "xmd repl: the Sidekick is unavailable.";
    assert.deepEqual(JSON.parse(result.stdout), {
      slow: { answer: "ready", deadlines: [15, 30, 5] },
      silent: { answer: `${opening}no PTY output received`, deadlines: [15] },
      noTerminalMode: {
        answer: `${opening}PTY output received without the alternate screen\nLoading`,
        deadlines: [15],
      },
      pendingInitialization: {
        answer: `${attaching}the Sidekick has not finished its initialization message`,
        deadlines: [15, 30],
      },
      refusalScreen: {
        answer: `${attaching}the REPL stopped at a screen of its own\nThis history cannot be read.`,
        deadlines: [15, 30],
      },
      unpainted: {
        answer:
          "ready failed: Timed out waiting for the REPL screen: " +
          "PTY output received (alternate screen active), current screen is blank",
        deadlines: [15, 30, 5],
      },
      eofBeforeStatus: {
        answer: `ready failed: REPL exited while waiting for the Sidekick attachment\n${refusal}`,
        deadlines: [15, 30],
      },
      statusBeforeEof: {
        answer: `ready failed: REPL exited (1) while waiting for the Sidekick attachment\n${refusal}`,
        deadlines: [15, 30],
      },
    });
  }));

const partialPaneFixture = fileURLToPath(new URL("./fixtures/partial-pane.ts", import.meta.url));

function divider(left: string, middle: string, right: string): string {
  return left.padEnd(24) + "│" + middle.padEnd(30) + "│" + right;
}

function at(row: number, text: string): string {
  return `\u001b[${row};1H${text}`;
}

function* runPartialPane(scenario: {
  readonly text: string;
  readonly head: readonly string[];
  readonly tail?: readonly string[];
  readonly delayMs?: number;
  readonly timeout?: number;
  readonly cancelAfterMs?: number;
  readonly endAfterHead?: boolean;
}) {
  const cwd = yield* useTempDirectory("xmd-bench-driver-project-");
  const directory = yield* useTempDirectory("xmd-bench-driver-run-");
  const size = { columns: 66, rows: 10 };
  const launch: Launch = {
    ...size,
    directory,
    cwd,
    home: join(directory, "home"),
    command: ["controlled-pty"],
    args: [],
  };
  yield* Stdio.around(
    {
      // deno-lint-ignore require-yield
      *stdout() {},
    },
    { at: "min" },
  );
  const result = yield* exec("bun", {
    cwd: root,
    arguments: [
      "--no-install",
      partialPaneFixture,
      JSON.stringify(launch),
      JSON.stringify(scenario),
    ],
  }).expect();
  const closed = JSON.parse(yield* readTextFile(join(directory, "closed.json")));
  return {
    outcome: JSON.parse(result.stdout),
    ansi: yield* readTextFile(join(directory, "terminal.ansi")),
    screen: yield* readTextFile(join(directory, "screen.txt")),
    closed,
  };
}

function roundPaneFrame(tailText: string) {
  // One DEC mode 2026 synchronized paint, drawn footer first, whose body ends
  // after the requested text.
  const prefix = [
    "\u001b[?2026h",
    "\u001b[2J",
    at(1, " XMD REPL"),
    at(2, divider(" Sessions   Transcript", "Round 1 › Pickup", " SIDEKICK")),
    at(6, divider("", " + New Round", "")),
    at(7, " 1 ✓"),
  ].join("");
  const row3 = at(3, divider("", "Pickup call returned", ""));
  const row4 = `${at(4, divider("", tailText, ""))}\u001b[?2026l`;
  const markerMid = row3.indexOf("returned");
  const markerEnd = markerMid + "returned".length;
  const syncEndMid = row4.length - 4;
  return {
    // Split both the opening synchronized marker and the requested text so the
    // waiting reader would match mid-paint without mode 2026 buffering.
    head: [
      prefix.slice(0, 5),
      prefix.slice(5) + row3.slice(0, markerMid),
      row3.slice(markerMid, markerEnd),
    ],
    // Split the closing `\x1b[?2026l` across two chunks as well.
    tail: [row3.slice(markerEnd) + row4.slice(0, syncEndMid), row4.slice(syncEndMid)],
    paint: prefix + row3 + row4,
  };
}

Deno.test("driver reads the whole Round pane when a synchronized paint spans delayed PTY reads", () =>
  run(function* () {
    const { head, tail, paint } = roundPaneFrame("Final note arrived");
    const { outcome, ansi, closed } = yield* runPartialPane({
      text: "Pickup call returned",
      head,
      tail,
      delayMs: 100,
    });
    assert.deepEqual(outcome, {
      status: "pane",
      pane: {
        heading: "Round 1 › Pickup",
        body: "Pickup call returned\nFinal note arrived",
        bar: "",
        actions: "+ New Round",
        right: 54,
        actionsEnd: { row: 5, column: 36 },
        brackets: [],
      },
    });
    assert.equal(ansi, paint);
    assert.equal(closed.step, "read-round-pane");
    assert.equal(closed.joined, true);
    assert.equal(closed.providerQuiescent, true);
  }));

Deno.test("driver ends a synchronized update at the first end marker after repeated begin", () =>
  run(function* () {
    const frame = roundPaneFrame("Final note arrived");
    const nested = ["\u001b[?2026h", "\u001b[?2026l"];
    const { outcome, ansi } = yield* runPartialPane({
      text: "Pickup call returned",
      head: [...frame.head, ...nested],
      tail: frame.tail,
      delayMs: 100,
    });
    assert.equal(outcome.status, "pane");
    assert.equal(outcome.pane.body, "Pickup call returned");
    assert.equal(ansi, frame.head.join("") + nested.join("") + frame.tail.join(""));
  }));

Deno.test("driver times out when a synchronized Round pane never closes, and reports a wrong tail", () =>
  run(function* () {
    const missing = roundPaneFrame("Final note arrived");
    const timedOut = yield* runPartialPane({
      text: "Pickup call returned",
      head: missing.head,
      tail: [],
      timeout: 150,
    });
    assert.equal(timedOut.outcome.status, "error");
    assert.ok(
      timedOut.outcome.message.includes(
        'read-round-pane failed: Timed out waiting for Round pane containing "Pickup call returned"',
      ),
      timedOut.outcome.message,
    );
    assert.equal(timedOut.closed.joined, true);
    assert.equal(timedOut.closed.providerQuiescent, true);

    const wrong = roundPaneFrame("Wrong note arrived");
    const wrongResult = yield* runPartialPane({
      text: "Pickup call returned",
      head: wrong.head,
      tail: wrong.tail,
      delayMs: 100,
    });
    assert.equal(wrongResult.outcome.status, "pane");
    assert.equal(wrongResult.outcome.pane.body, "Pickup call returned\nWrong note arrived");
    assert.notEqual(wrongResult.outcome.pane.body, "Pickup call returned\nFinal note arrived");
    assert.equal(wrongResult.closed.joined, true);
  }));

Deno.test("driver cancels read-round-pane cleanly while waiting for a synchronized paint to finish", () =>
  run(function* () {
    const { head } = roundPaneFrame("Final note arrived");
    const started = performance.now();
    const { outcome, closed } = yield* runPartialPane({
      text: "Pickup call returned",
      head,
      tail: [],
      timeout: 60_000,
      cancelAfterMs: 50,
    });
    assert.deepEqual(outcome, { status: "cancelled" });
    assert.ok(performance.now() - started < 5_000);
    assert.equal(closed.step, "read-round-pane");
    assert.equal(closed.joined, true);
    assert.equal(closed.providerQuiescent, true);
  }));

Deno.test("driver flushes an unfinished synchronized frame when the PTY ends", () =>
  run(function* () {
    const frame = roundPaneFrame("Final note arrived");
    const { outcome, screen, closed } = yield* runPartialPane({
      text: "Pickup call returned",
      head: frame.head,
      endAfterHead: true,
    });
    assert.equal(outcome.status, "error");
    assert.ok(screen.includes("Pickup call returned"));
    assert.equal(closed.joined, true);
  }));
