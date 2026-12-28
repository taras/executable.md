import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { Stdio } from "@effectionx/process";
import { Ok, sleep, withResolvers } from "effection";
import type { Operation, Result, WithResolvers } from "effection";
import { API } from "@executablemd/runtime";
import { writeTextFile } from "@effectionx/fs";
import { join } from "node:path";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ReplClipboard } from "../src/repl/clipboard.ts";
import { ReplClock } from "../src/repl/frame.ts";
import type { ReplLifecycleReading } from "../src/repl/lifecycle.ts";
import { runningBands, runningSteps } from "../src/repl/round-output.ts";
import type { ReplClipboardWrite } from "../src/repl/clipboard.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import {
  pasteDraft,
  permissionOpen,
  pressClose,
  RAIL,
  railMark,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-round-output.test.ts";

const TALL: ReplTerminalSize = { columns: 160, rows: 60 };

/** One controlled command: what it writes, and when it may exit. */
interface Held {
  readonly lines: readonly string[];
  readonly exit?: number;
  readonly stderr?: readonly string[];
  readonly release: WithResolvers<void>;
  readonly started: WithResolvers<void>;
}

function held(lines: readonly string[], more: Partial<Pick<Held, "exit" | "stderr">> = {}): Held {
  return {
    lines,
    ...more,
    release: withResolvers<void>(),
    started: withResolvers<void>(),
  };
}

/** Commands answered by name: each writes its lines, then waits to be released. */
function* commands(table: Readonly<Record<string, Held>>): Operation<void> {
  const encoder = new TextEncoder();
  yield* API.Process.around({
    *exec([options]) {
      const name = options.command.at(-1)?.trim() ?? "";
      const one = table[name];
      if (one === undefined) {
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      }
      for (const line of one.lines) {
        yield* Stdio.operations.stdout(encoder.encode(`${line}\n`));
      }
      for (const line of one.stderr ?? []) {
        yield* Stdio.operations.stderr(encoder.encode(`${line}\n`));
      }
      one.started.resolve();
      yield* one.release.operation;
      return { exitCode: one.exit ?? 0, stdout: undefined, stderr: undefined };
    },
  });
}

function* submit(page: ReplPage, source: string): Operation<void> {
  yield* pasteDraft(page, source);
  yield* page.press("Submit", { onRow: "Discard" });
  yield* page.until("Round 1 admitted", (one) => railMark(one, 1) !== undefined);
}

/** The row Output's heading stands on when it is drawn on the rule. */
function outputHeading(one: ScreenReading): number {
  return one.rows.findIndex((row) => /Output ─{8,}/.test(row));
}

/** Output's rows, from below its heading to the rule above the Round's status or controls. */
function outputRows(one: ScreenReading): readonly string[] {
  const heading = outputHeading(one);
  if (heading < 0) {
    return [];
  }
  const column = one.rows[heading].indexOf("Output");
  const cells = one.rows.slice(heading + 1).map((row) => row.slice(column).split("│")[0]);
  const end = cells.findIndex((cell) => /^─{20,}/.test(cell) || cell.includes("+ New Round"));
  return (end < 0 ? cells : cells.slice(0, end)).map((cell) => cell.trim());
}

/** Where each text first appears among Output's rows, in the order given. */
function order(rows: readonly string[], texts: readonly string[]): readonly number[] {
  return texts.map((text) => rows.findIndex((row) => row.includes(text)));
}

function ascending(positions: readonly number[]): boolean {
  return positions.every((at, index) => at >= 0 && (index === 0 || at > positions[index - 1]));
}

const PARALLEL = [
  "Before the parcels.",
  "",
  "<All>",
  "<Spawn>",
  "```sh exec",
  "upper-command",
  "```",
  "",
  "Upper parcel packed.",
  "</Spawn>",
  "<Spawn>",
  "```sh exec",
  "lower-command",
  "```",
  "",
  "Lower parcel packed.",
  "</Spawn>",
  "</All>",
  "",
  "After the parcels.",
].join("\n");

describe("Round Output in document order", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("shows a lower parallel step's result at its place before the upper one finishes", function* () {
    const upper = held(["upper-line"]);
    const lower = held(["lower-line"]);
    yield* commands({ "upper-command": upper, "lower-command": lower });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, PARALLEL);
    yield* upper.started.operation;
    yield* lower.started.operation;

    // Both commands write at once; each keeps its own label at its own place.
    const both = yield* page.until("both commands' lines", (one) => {
      const rows = outputRows(one);
      return rows.some((row) => row === "upper-line") && rows.some((row) => row === "lower-line");
    });
    const writing = outputRows(both);
    expect(ascending(order(writing, ["Before the parcels.", "upper-line", "lower-line"]))).toBe(
      true,
    );
    expect(writing.filter((row) => row === "Command stdout").length).toBe(2);
    expect(writing.indexOf("Command stdout")).toBeLessThan(writing.indexOf("upper-line"));
    expect(writing.lastIndexOf("Command stdout")).toBeGreaterThan(writing.indexOf("upper-line"));
    expect(writing.lastIndexOf("Command stdout")).toBeLessThan(writing.indexOf("lower-line"));

    // The lower step finishes first: its text appears below its own command.
    lower.release.resolve();
    const lowerDone = yield* page.until("the lower parcel's text", (one) =>
      outputRows(one).some((row) => row.includes("Lower parcel packed.")),
    );
    const partial = outputRows(lowerDone);
    expect(
      ascending(
        order(partial, ["Before the parcels.", "upper-line", "lower-line", "Lower parcel packed."]),
      ),
    ).toBe(true);
    expect(partial.some((row) => row.includes("Upper parcel packed."))).toBe(false);
    expect(partial.some((row) => row.includes("After the parcels."))).toBe(false);

    // The upper step fills its own place above the lower one.
    upper.release.resolve();
    const settled = yield* page.until(
      "the settled Round",
      (one) => railMark(one, 1) === RAIL.ok && outputRows(one).some((row) => row.includes("After")),
    );
    const final = outputRows(settled);
    expect(
      ascending(
        order(final, [
          "Before the parcels.",
          "upper-line",
          "Upper parcel packed.",
          "lower-line",
          "Lower parcel packed.",
          "After the parcels.",
        ]),
      ),
    ).toBe(true);
    expect(final.filter((row) => row === "Command stdout").length).toBe(2);
  });

  it("keeps a failed All's finished text dimmed, apart from its commands and out of a copy", function* () {
    const writes: string[] = [];
    yield* ReplClipboard.around(
      {
        *write([text]): Operation<Result<ReplClipboardWrite>> {
          writes.push(text);
          return Ok({ kind: "confirmed" });
        },
      },
      { at: "min" },
    );
    const upper = held(["upper-line"]);
    const lower = held(["lower-line"], { exit: 1, stderr: ["lower-broke"] });
    yield* commands({ "upper-command": upper, "lower-command": lower });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, PARALLEL);
    yield* upper.started.operation;
    yield* lower.started.operation;
    upper.release.resolve();
    yield* page.until("the upper parcel's text", (one) =>
      outputRows(one).some((row) => row.includes("Upper parcel packed.")),
    );
    lower.release.resolve();
    const failed = yield* page.until("the failed Round", (one) => railMark(one, 1) === RAIL.err);
    const rows = outputRows(failed);
    expect(
      ascending(
        order(rows, [
          "Before the parcels.",
          "upper-line",
          "Not in the final output",
          "Upper parcel packed.",
          "lower-line",
          "lower-broke",
          "failed:",
        ]),
      ),
    ).toBe(true);
    expect(rows.some((row) => row.includes("Lower parcel packed."))).toBe(false);
    expect(rows.some((row) => row.includes("After the parcels."))).toBe(false);

    const screen = page.repl.terminal.screen;
    if (screen === undefined) {
      throw new Error("this terminal drew no screen");
    }
    const inkOf = (text: string) => {
      const row = failed.rows.findIndex(
        (one, at) => at > outputHeading(failed) && one.includes(text),
      );
      return screen.styleAt(failed.rows[row].indexOf(text), row).foreground;
    };
    expect(inkOf("Upper parcel packed.")).toBe(REPL_PALETTE.inactiveAction);
    expect(inkOf("upper-line")).toBe(REPL_PALETTE.output);
    expect(inkOf("lower-line")).toBe(REPL_PALETTE.output);

    // A copy over the whole Output leaves the dimmed text out.
    const firstRow = outputHeading(failed) + 1;
    const from = {
      row: firstRow,
      column: failed.rows[firstRow].indexOf("Before the parcels."),
    };
    const lastRow = failed.rows.findIndex(
      (one, at) => at > outputHeading(failed) && one.includes("lower-broke"),
    );
    const to = {
      row: lastRow,
      column: failed.rows[lastRow].indexOf("lower-broke") + "lower-broke".length - 1,
    };
    yield* page.drag(from, to);
    yield* page.until("the copy receipt", (one) => one.shows("Copied "));
    expect(writes.length).toBe(1);
    expect(writes[0]).toContain("Before the parcels.");
    expect(writes[0]).toContain("upper-line");
    expect(writes[0]).toContain("lower-broke");
    expect(writes[0]).not.toContain("Upper parcel packed.");
    expect(writes[0]).not.toContain("Not in the final output");
  });

  it("reads each run of a repeated step in run order at its place", function* () {
    const source = [
      "Three checks.",
      "",
      "<Loop max={3}>",
      "```sh exec",
      "check-command",
      "```",
      "</Loop>",
      "",
      "Checks done.",
    ].join("\n");
    let run = 0;
    const encoder = new TextEncoder();
    yield* API.Process.around({
      *exec() {
        run += 1;
        yield* Stdio.operations.stdout(encoder.encode(`check-run-${run}\n`));
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, source);
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    const rows = outputRows(settled);
    expect(
      ascending(
        order(rows, ["Three checks.", "check-run-1", "check-run-2", "check-run-3", "Checks done."]),
      ),
    ).toBe(true);
    expect(rows.filter((row) => row === "Command stdout").length).toBe(3);
  });

  it("keeps bound, captured and silent command text out of Output", function* () {
    const source = [
      "Visible start.",
      "",
      '```sh exec as="bound"',
      "bound-command",
      "```",
      "",
      '<Let as="captured">',
      "```sh exec",
      "captured-command",
      "```",
      "</Let>",
      "",
      "```sh silent exec",
      "silent-command",
      "```",
      "",
      "```sh exec",
      "shown-command",
      "```",
      "",
      "Visible end.",
    ].join("\n");
    const encoder = new TextEncoder();
    yield* API.Process.around({
      *exec([options]) {
        const name = options.command.at(-1)?.trim() ?? "";
        yield* Stdio.operations.stdout(encoder.encode(`${name}-wrote\n`));
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, source);
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    const rows = outputRows(settled);
    expect(
      ascending(
        order(rows, ["Visible start.", "Command stdout", "shown-command-wrote", "Visible end."]),
      ),
    ).toBe(true);
    for (const hidden of [
      "bound-command-wrote",
      "captured-command-wrote",
      "silent-command-wrote",
    ]) {
      expect(rows.some((row) => row.includes(hidden))).toBe(false);
    }
  });

  it("shows a finished Dir child in place, and nothing a Let captures while the Round runs", function* () {
    const source = [
      "Before the capture.",
      "",
      '<Let as="outer">',
      "<All>",
      "<Spawn>",
      "Outer captured note.",
      "</Spawn>",
      "<Spawn>",
      "```sh exec",
      "outer-command",
      "```",
      "</Spawn>",
      "</All>",
      "</Let>",
      "",
      "<All>",
      "<Spawn>",
      '<Dir path="parcels">',
      "Dir parcel listed.",
      "</Dir>",
      '<Let as="inner">',
      '<Dir path="hidden">',
      "Inner captured note.",
      "</Dir>",
      "</Let>",
      "```sh exec",
      "upper-command",
      "```",
      "</Spawn>",
      "<Spawn>",
      "```sh exec",
      "lower-command",
      "```",
      "</Spawn>",
      "</All>",
    ].join("\n");
    const outer = held(["outer-line"], { stderr: ["outer-progress"] });
    const upper = held(["upper-line"]);
    const lower = held(["lower-line"]);
    yield* commands({ "outer-command": outer, "upper-command": upper, "lower-command": lower });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, source);

    // The captured All has finished its first child while its command holds.
    // A capture keeps the command's stdout and still forwards its stderr.
    yield* outer.started.operation;
    const capturing = yield* page.until("the captured command's stderr", (one) =>
      outputRows(one).some((row) => row === "outer-progress"),
    );
    expect(outputRows(capturing).some((row) => row === "outer-line")).toBe(false);
    expect(outputRows(capturing).some((row) => row.includes("Outer captured note."))).toBe(false);
    outer.release.resolve();

    // The Dir's child finished in place; the Dir a Let captures stays out.
    yield* upper.started.operation;
    yield* lower.started.operation;
    const running = yield* page.until("the Dir child's text", (one) =>
      outputRows(one).some((row) => row.includes("Dir parcel listed.")),
    );
    const rows = outputRows(running);
    expect(
      ascending(order(rows, ["Before the capture.", "Dir parcel listed.", "lower-line"])),
    ).toBe(true);
    expect(rows.some((row) => row.includes("Inner captured note."))).toBe(false);
    expect(rows.some((row) => row.includes("Outer captured note."))).toBe(false);

    upper.release.resolve();
    lower.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    const final = outputRows(settled);
    expect(
      ascending(order(final, ["Before the capture.", "Dir parcel listed.", "upper-line"])),
    ).toBe(true);
    expect(final.some((row) => row.includes("captured note."))).toBe(false);
  });

  it("follows one running step's latest line, holds for several, and keeps the top row", function* () {
    const source = [
      "Before the parcels.",
      "",
      "```sh exec",
      "solo-command",
      "```",
      "",
      "<All>",
      "<Spawn>",
      "```sh exec",
      "upper-command",
      "```",
      "</Spawn>",
      "<Spawn>",
      "```sh exec",
      "lower-command",
      "```",
      "</Spawn>",
      "</All>",
    ].join("\n");
    // Each command writes its batches in turn, waiting at a gate before each one.
    const encoder = new TextEncoder();
    const batches = (name: string, counts: readonly number[]) => {
      let written = 0;
      return counts.map((count) => {
        const lines = Array.from(
          { length: count },
          () => `${name}-${String(++written).padStart(2, "0")}`,
        );
        return { lines, gate: withResolvers<void>(), wrote: withResolvers<void>() };
      });
    };
    const scripts: Record<string, ReturnType<typeof batches>> = {
      "solo-command": batches("s", [8, 0]),
      "upper-command": batches("u", [4, 4, 1, 0]),
      "lower-command": batches("l", [6, 0]),
    };
    const started = { upper: withResolvers<void>(), lower: withResolvers<void>() };
    yield* API.Process.around({
      *exec([options]) {
        const name = options.command.at(-1)?.trim() ?? "";
        if (name === "upper-command") {
          started.upper.resolve();
        } else if (name === "lower-command") {
          started.lower.resolve();
        }
        for (const batch of scripts[name] ?? []) {
          yield* batch.gate.operation;
          for (const line of batch.lines) {
            yield* Stdio.operations.stdout(encoder.encode(`${line}\n`));
          }
          batch.wrote.resolve();
        }
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const { "solo-command": solo, "upper-command": upper, "lower-command": lower } = scripts;
    const page = yield* useReplPage({ size: { columns: 72, rows: 24 } });
    yield* submit(page, source);
    const top = (one: ScreenReading) => outputRows(one)[0];
    const shows = (one: ScreenReading, line: string) => outputRows(one).includes(line);
    /** Release a batch and wait for the frame drawn after it was written. */
    function* write(batch: (typeof solo)[number]): Operation<ScreenReading> {
      const before = page.screen().index;
      batch.gate.resolve();
      yield* batch.wrote.operation;
      return yield* page.until("the frame after the batch", (one) => one.index > before);
    }

    // One step running: Output follows its latest line.
    yield* write(solo[0]);
    const alone = yield* page.until("s-08 in Output", (one) => shows(one, "s-08"));
    expect(shows(alone, "s-01")).toBe(false);

    // Two running: Output stays where it is while both write.
    solo[1].gate.resolve();
    yield* started.upper.operation;
    yield* started.lower.operation;
    const index = page.screen().index;
    const parallel = yield* page.until("the reading with both running", (one) => one.index > index);
    yield* write(upper[0]);
    const both = yield* write(lower[0]);
    expect(top(both)).toBe(top(parallel));
    expect(shows(both, "l-06")).toBe(false);

    // At the end the lower step's lines are read; the upper step's new lines
    // arrive above them and the rows being read keep their place.
    const heading = outputHeading(both);
    yield* page.wheel("down", { row: heading + 2, column: 6 }, 20);
    const end = yield* page.until("Output at its end", (one) => shows(one, "l-06"));
    const grown = yield* write(upper[1]);
    expect(outputRows(grown).slice(0, 4)).toEqual(outputRows(end).slice(0, 4));
    expect(shows(grown, "u-08")).toBe(false);

    // With only the upper step running, its latest line is followed even though
    // the lower step's lines end the Output.
    lower[1].gate.resolve();
    yield* page.until("the upper step's latest line", (one) => shows(one, "u-08"));
    yield* write(upper[2]);
    const followed = yield* page.until("u-09 followed", (one) => shows(one, "u-09"));
    expect(shows(followed, "l-06")).toBe(false);

    // Settling keeps the reading where it is.
    upper[3].gate.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    expect(outputRows(settled).slice(0, 4)).toEqual(outputRows(followed).slice(0, 4));
  });
});

/** A running step's band, as Output's trimmed rows read it. */
const RUNNING_BAND = /^[⠋⠙⠹⠸] Shell {2}running +\d+s$/;

function bands(rows: readonly string[]): readonly number[] {
  return rows.flatMap((row, at) => (RUNNING_BAND.test(row) ? [at] : []));
}

describe("Round Output running bands", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("marks each running parallel step below its lines, counts them, and leaves them out of a copy", function* () {
    const writes: string[] = [];
    yield* ReplClipboard.around(
      {
        *write([text]): Operation<Result<ReplClipboardWrite>> {
          writes.push(text);
          return Ok({ kind: "confirmed" });
        },
      },
      { at: "min" },
    );
    const upper = held(["upper-line"]);
    const lower = held(["lower-line"]);
    yield* commands({ "upper-command": upper, "lower-command": lower });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, PARALLEL);
    yield* upper.started.operation;
    yield* lower.started.operation;

    const both = yield* page.until("two bands", (one) => {
      const rows = outputRows(one);
      return bands(rows).length === 2 && rows.includes("lower-line");
    });
    const rows = outputRows(both);
    const [first, second] = bands(rows);
    // Each band stands below its own command's last line, a blank row each way.
    expect(rows.indexOf("upper-line")).toBe(first - 2);
    expect(rows[first - 1]).toBe("");
    expect(rows[first + 1]).toBe("");
    expect(rows.indexOf("lower-line")).toBe(second - 2);
    expect(rows.indexOf("Before the parcels.")).toBeLessThan(first);
    expect(both.shows("2 steps")).toBe(true);
    // On the top bar's surface, the spinner in the running colour.
    const screen = page.repl.terminal.screen;
    if (screen === undefined) {
      throw new Error("this terminal drew no screen");
    }
    const bandRow = both.rows.findIndex(
      (one, at) => at > outputHeading(both) && one.includes("Shell  running"),
    );
    const shell = both.rows[bandRow].indexOf("Shell");
    expect(screen.styleAt(shell, bandRow).background).toBe(REPL_PALETTE.chromeSurface);
    expect(screen.styleAt(shell, bandRow).foreground).toBe(REPL_PALETTE.lifecycleActive);

    // A copy across both bands holds only what the Round wrote.
    const firstRow = outputHeading(both) + 1;
    const lastRow = both.rows.findIndex((one, at) => at > bandRow && one.includes("lower-line"));
    yield* page.drag(
      { row: firstRow, column: both.rows[firstRow].indexOf("Before the parcels.") },
      { row: lastRow, column: both.rows[lastRow].indexOf("lower-line") + "lower-line".length - 1 },
    );
    yield* page.until("the copy receipt", (one) => one.shows("Copied "));
    expect(writes.length).toBe(1);
    expect(writes[0]).toContain("upper-line");
    expect(writes[0]).toContain("lower-line");
    expect(writes[0]).not.toContain("Shell");
    expect(writes[0]).not.toContain("running");

    // A finished step's band goes; the count goes with the second step.
    upper.release.resolve();
    const one = yield* page.until("one band", (screen) => bands(outputRows(screen)).length === 1);
    expect(outputRows(one).indexOf("lower-line")).toBe(bands(outputRows(one))[0] - 2);
    expect(one.shows("2 steps")).toBe(false);
    lower.release.resolve();
    const settled = yield* page.until(
      "the settled Round",
      (screen) => railMark(screen, 1) === RAIL.ok,
    );
    expect(bands(outputRows(settled))).toEqual([]);
    expect(outputRows(settled).some((row) => row.includes("running"))).toBe(false);
  });

  it("marks a silent step that writes nothing, then a step waiting for an answer", function* () {
    const silent = held([]);
    yield* commands({ "quiet-command": silent });
    const source = [
      "Before the quiet step.",
      "",
      "```sh silent exec",
      "quiet-command",
      "```",
      "",
      '<Elicit as="response"><Form.Input name="response" label="response" required />Tell me.</Elicit>',
    ].join("\n");
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, source);
    yield* silent.started.operation;
    const quiet = yield* page.until(
      "the silent step's band",
      (one) => bands(outputRows(one)).length === 1,
    );
    expect(outputRows(quiet).some((row) => row.includes("quiet-command"))).toBe(false);

    silent.release.resolve();
    const waiting = yield* page.until("the waiting band", (one) =>
      outputRows(one).some((row) => /^\? Elicit {2}waiting for your answer +\d+s$/.test(row)),
    );
    expect(bands(outputRows(waiting))).toEqual([]);
    const screen = page.repl.terminal.screen;
    if (screen === undefined) {
      throw new Error("this terminal drew no screen");
    }
    const row = waiting.rows.findIndex(
      (one, at) => at > outputHeading(waiting) && one.includes("waiting for your answer"),
    );
    const words = waiting.rows[row].indexOf("waiting for your answer");
    expect(screen.styleAt(words, row).foreground).toBe(REPL_PALETTE.waiting);
    expect(screen.styleAt(words, row).background).toBe(REPL_PALETTE.chromeSurface);
  });

  it("drops the blank rows beside a followed band in a short panel at 72x20", function* () {
    const solo = held(["solo-line"]);
    yield* commands({ "solo-command": solo });
    const source = [
      "Before the step.",
      "",
      "```sh exec",
      "solo-command",
      "```",
      "",
      "After the step.",
    ].join("\n");
    const page = yield* useReplPage({ size: { columns: 72, rows: 20 } });
    yield* submit(page, source);
    yield* solo.started.operation;
    const narrow = yield* page.until("the band below the command", (one) => {
      const rows = outputRows(one);
      return bands(rows).length === 1 && rows.includes("solo-line");
    });
    const rows = outputRows(narrow);
    const [band] = bands(rows);
    expect(rows[band - 1]).toBe("solo-line");
    expect(rows[band + 1] ?? "the panel's end").not.toBe("");
    solo.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    expect(bands(outputRows(settled))).toEqual([]);
  });

  it("keeps a command's own blank rows above a band in a short panel at 72x20", function* () {
    const writes: string[] = [];
    yield* ReplClipboard.around(
      {
        *write([text]): Operation<Result<ReplClipboardWrite>> {
          writes.push(text);
          return Ok({ kind: "confirmed" });
        },
      },
      { at: "min" },
    );
    // Written as "first\n\n\nlast\n\n": two blank lines between, one after.
    const spaced = held(["first", "", "", "last", ""]);
    yield* commands({ "spaced-command": spaced });
    const source = ["```sh exec", "spaced-command", "```"].join("\n");
    const page = yield* useReplPage({ size: { columns: 72, rows: 20 } });
    yield* submit(page, source);
    yield* spaced.started.operation;
    const narrow = yield* page.until("the band below the command", (one) => {
      const rows = outputRows(one);
      return bands(rows).length === 1 && rows.includes("last");
    });
    const rows = outputRows(narrow);
    const [band] = bands(rows);
    // Only the row the final newline opens is given up for the band.
    expect(rows.slice(band - 4, band)).toEqual(["", "", "last", ""]);

    // From the top, a copy over the command's lines keeps its blank lines.
    const heading = outputHeading(narrow);
    const column = narrow.rows[heading].indexOf("Output");
    let before = page.screen().index;
    yield* page.click({ row: heading + 2, column });
    yield* page.until("the click", (one) => one.index > before);
    before = page.screen().index;
    yield* page.key("Home");
    const top = yield* page.until(
      "Output's first line",
      (one) => one.index > before && outputRows(one).includes("first"),
    );
    const first = heading + 1 + outputRows(top).indexOf("first");
    yield* page.drag(
      { row: first, column },
      { row: first + 3, column: column + "last".length - 1 },
    );
    yield* page.until("the copy receipt", (one) => one.shows("Copied "));
    expect(writes.length).toBe(1);
    expect(writes[0]).toContain("first\n\n\nlast");

    spaced.release.resolve();
    yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
  });

  // At 160x26 the running Round's Output has eight rows: a terminal taller than
  // 24 rows, and still too short a panel to spend rows on blanks.
  for (const [size, spaced] of [
    [{ columns: 160, rows: 26 }, false],
    [{ columns: 160, rows: 36 }, true],
  ] as const) {
    it(`sets a band apart by Output's measured height at ${size.columns}x${size.rows}`, function* () {
      const solo = held(["solo-line"]);
      yield* commands({ "solo-command": solo });
      const source = [
        "Before the step.",
        "",
        "```sh exec",
        "solo-command",
        "```",
        "",
        "After the step.",
      ].join("\n");
      const page = yield* useReplPage({ size });
      yield* submit(page, source);
      yield* solo.started.operation;
      const shown = yield* page.until("the band", (one) => {
        const rows = outputRows(one);
        return bands(rows).length === 1 && rows.includes("solo-line");
      });
      const rows = outputRows(shown);
      const [band] = bands(rows);
      // The blank row the command's newline opened stands between its line and
      // the band only where the panel has room for it.
      expect(rows[band - 1]).toBe(spaced ? "" : "solo-line");
      // The authored blank line after the opening text stays either way.
      expect(rows[rows.indexOf("Before the step.") + 1]).toBe("");
      solo.release.resolve();
      yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    });
  }
});

describe("Round Output keeps text that renders elsewhere private", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("shows nothing a bound Each renders while it runs", function* () {
    const source = [
      "Before the list.",
      "",
      '<Each in={[1, 2]} let="n" as="captured">',
      '<Dir path="items">',
      "Hidden item.",
      "</Dir>",
      "",
      "```sh exec",
      "each-command",
      "```",
      "</Each>",
      "",
      "After the list.",
    ].join("\n");
    const each = held([]);
    yield* commands({ "each-command": each });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, source);
    yield* each.started.operation;
    // The first item's Dir has finished while its command holds the Each.
    const running = yield* page.until(
      "the band of the held command",
      (one) => bands(outputRows(one)).length === 1,
    );
    expect(outputRows(running).some((row) => row.includes("Hidden item."))).toBe(false);
    each.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    expect(ascending(order(outputRows(settled), ["Before the list.", "After the list."]))).toBe(
      true,
    );
    expect(outputRows(settled).some((row) => row.includes("Hidden item."))).toBe(false);
  });

  it("shows nothing a bound Dir renders while it runs", function* () {
    const source = [
      "Before the folder.",
      "",
      '<Dir path="bound" as="listing">',
      "<All>",
      "<Spawn>",
      "Hidden folder note.",
      "</Spawn>",
      "<Spawn>",
      "",
      "```sh exec",
      "dir-command",
      "```",
      "</Spawn>",
      "</All>",
      "</Dir>",
      "",
      "After the folder.",
    ].join("\n");
    const dir = held([]);
    yield* commands({ "dir-command": dir });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, source);
    yield* dir.started.operation;
    const running = yield* page.until(
      "the band of the held command",
      (one) => bands(outputRows(one)).length === 1,
    );
    expect(outputRows(running).some((row) => row.includes("Hidden folder note."))).toBe(false);
    dir.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    expect(outputRows(settled).some((row) => row.includes("Hidden folder note."))).toBe(false);
    expect(outputRows(settled).some((row) => row.includes("After the folder."))).toBe(true);
  });

  it("previews only what a root's Output selects", function* () {
    const source = [
      "Outside note.",
      "",
      "<All>",
      "<Spawn>",
      "Outside parcel.",
      "</Spawn>",
      "<Spawn>",
      "",
      "```sh exec",
      "outside-command",
      "```",
      "</Spawn>",
      "</All>",
      "",
      "<Output>",
      "<All>",
      "<Spawn>",
      "Selected parcel.",
      "</Spawn>",
      "<Spawn>",
      "",
      "```sh exec",
      "selected-command",
      "```",
      "</Spawn>",
      "</All>",
      "</Output>",
    ].join("\n");
    const outside = held([]);
    const selected = held([]);
    yield* commands({ "outside-command": outside, "selected-command": selected });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, source);
    yield* outside.started.operation;
    const unselected = yield* page.until(
      "the outside command's band",
      (one) => bands(outputRows(one)).length === 1,
    );
    expect(outputRows(unselected).some((row) => row.includes("Outside parcel."))).toBe(false);
    outside.release.resolve();
    yield* selected.started.operation;
    // What the Output selects is previewed before the root emits it.
    const previewed = yield* page.until("the selected parcel", (one) =>
      outputRows(one).some((row) => row.includes("Selected parcel.")),
    );
    expect(outputRows(previewed).some((row) => row.includes("Outside"))).toBe(false);
    expect(bands(outputRows(previewed)).length).toBe(1);
    selected.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    expect(outputRows(settled).some((row) => row.includes("Selected parcel."))).toBe(true);
    expect(outputRows(settled).some((row) => row.includes("Outside"))).toBe(false);
  });
});

/** Every row index holding `text`, in order. */
function everyRow(rows: readonly string[], text: string): readonly number[] {
  return rows.flatMap((row, at) => (row.includes(text) ? [at] : []));
}

describe("Round Output keeps authored text around a command", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("reads a Spawn's text on both sides of its command, running and finished", function* () {
    const source = [
      "Before the parcels.",
      "",
      "<All>",
      "<Spawn>",
      "Upper intro.",
      "",
      "```sh exec",
      "upper-command",
      "```",
      "",
      "Upper outro.",
      "</Spawn>",
      "<Spawn>",
      "Lower intro.",
      "",
      "```sh exec",
      "lower-command",
      "```",
      "",
      "Lower outro.",
      "</Spawn>",
      "</All>",
    ].join("\n");
    const upper = held(["upper-line"]);
    const lower = held(["lower-line"]);
    yield* commands({ "upper-command": upper, "lower-command": lower });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, source);
    yield* upper.started.operation;
    yield* lower.started.operation;
    lower.release.resolve();
    // The lower Spawn has finished; the upper one still runs its command.
    const running = yield* page.until("the lower Spawn's outro", (one) =>
      outputRows(one).some((row) => row.includes("Lower outro.")),
    );
    const rows = outputRows(running);
    expect(
      ascending(
        order(rows, [
          "Before the parcels.",
          "Upper intro.",
          "upper-line",
          "Lower intro.",
          "lower-line",
          "Lower outro.",
        ]),
      ),
    ).toBe(true);
    expect(rows.some((row) => row.includes("Upper outro."))).toBe(false);
    upper.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    expect(
      ascending(
        order(outputRows(settled), [
          "Before the parcels.",
          "Upper intro.",
          "upper-line",
          "Upper outro.",
          "Lower intro.",
          "lower-line",
          "Lower outro.",
        ]),
      ),
    ).toBe(true); // Settling reads the Round's own text once, with each command in its place.
    for (const line of [
      "Before the parcels.",
      "Upper intro.",
      "upper-line",
      "Upper outro.",
      "Lower intro.",
      "lower-line",
      "Lower outro.",
    ]) {
      expect(everyRow(outputRows(settled), line).length).toBe(1);
    }
  });

  it("reads each run of a Loop between the prose it repeats", function* () {
    const source = [
      "Three checks.",
      "",
      "<Loop max={3}>",
      "Checking now.",
      "",
      "```sh exec",
      "check-command",
      "```",
      "",
      "</Loop>",
      "",
      "Checks done.",
    ].join("\n");
    let run = 0;
    const second = withResolvers<void>();
    const holding = withResolvers<void>();
    const encoder = new TextEncoder();
    yield* API.Process.around({
      *exec() {
        run += 1;
        yield* Stdio.operations.stdout(encoder.encode(`check-run-${run}\n`));
        if (run === 2) {
          holding.resolve();
          yield* second.operation;
        }
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(page, source);
    yield* holding.operation;
    const live = yield* page.until("the second run's line", (one) =>
      outputRows(one).includes("check-run-2"),
    );
    const rows = outputRows(live);
    const prose = everyRow(rows, "Checking now.");
    expect(prose.length).toBe(2);
    expect(
      ascending([
        rows.indexOf("Three checks."),
        prose[0],
        rows.indexOf("check-run-1"),
        prose[1],
        rows.indexOf("check-run-2"),
      ]),
    ).toBe(true);
    second.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    const final = outputRows(settled);
    const repeated = everyRow(final, "Checking now.");
    expect(repeated.length).toBe(3);
    expect(
      ascending([
        final.indexOf("Three checks."),
        repeated[0],
        final.indexOf("check-run-1"),
        repeated[1],
        final.indexOf("check-run-2"),
        repeated[2],
        final.indexOf("check-run-3"),
        final.findIndex((row) => row.includes("Checks done.")),
      ]),
    ).toBe(true);
    for (const line of [
      "Three checks.",
      "check-run-1",
      "check-run-2",
      "check-run-3",
      "Checks done.",
    ]) {
      expect(everyRow(final, line).length).toBe(1);
    }
  });
});

describe("Round Output keeps its place as a band leaves", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("keeps the rows beneath a band read at the top where they were when its step ends", function* () {
    const source = [
      "Before the parcels.",
      "",
      "<All>",
      "<Spawn>",
      "```sh exec",
      "upper-command",
      "```",
      "</Spawn>",
      "<Spawn>",
      "```sh silent exec",
      "quiet-command",
      "```",
      "</Spawn>",
      "<Spawn>",
      "```sh exec",
      "lower-command",
      "```",
      "</Spawn>",
      "</All>",
    ].join("\n");
    const numbered = (name: string) =>
      Array.from({ length: 12 }, (_, i) => `${name}-${String(i + 1).padStart(2, "0")}`);
    const upper = held(numbered("u"));
    const quiet = held([]);
    const lower = held(numbered("l"));
    yield* commands({ "upper-command": upper, "quiet-command": quiet, "lower-command": lower });
    const page = yield* useReplPage({ size: { columns: 72, rows: 24 } });
    yield* submit(page, source);
    yield* upper.started.operation;
    yield* quiet.started.operation;
    yield* lower.started.operation;
    const running = yield* page.until("three steps running", (one) => one.shows("3 steps"));
    const heading = outputHeading(running);
    /** Wait for the frame drawn after something this test did. */
    function* after(action: () => Operation<void>): Operation<ScreenReading> {
      const before = page.screen().index;
      yield* action();
      return yield* page.until("the next frame", (one) => one.index > before);
    }
    yield* after(() => page.click({ row: heading + 2, column: 6 }));
    let frame = yield* after(() => page.key("Home"));
    // Down, one row at a time, until the quiet step's band — the second band
    // the reader passes — is the first row read.
    let passed = 0;
    for (let step = 0; step < 60 && passed < 2; step++) {
      frame = yield* after(() => page.key("ArrowDown"));
      if (RUNNING_BAND.test(outputRows(frame)[0] ?? "")) {
        passed += 1;
      }
    }
    expect(passed).toBe(2);
    const rows = outputRows(frame);
    const beneath = rows.findIndex((row, at) => at > 0 && row !== "" && !RUNNING_BAND.test(row));
    expect(beneath).toBeGreaterThan(0);
    const line = rows[beneath];

    quiet.release.resolve();
    const ended = yield* page.until("two steps running", (one) => one.shows("2 steps"));
    // The band has gone; the rows that were beneath it are read where they were.
    expect(outputRows(ended).indexOf(line)).toBe(beneath);

    upper.release.resolve();
    lower.release.resolve();
    yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
  });
});

/** A clock that stands still until the test moves it, and records each wait asked of it. */
function* recordingClock(): Operation<{ now: number; waits: number[] }> {
  const clock = { now: 1000, waits: [] as number[] };
  yield* ReplClock.around(
    {
      // deno-lint-ignore require-yield
      *now(): Operation<number> {
        return clock.now;
      },
      *wait([seconds]): Operation<void> {
        clock.waits.push(seconds);
        yield* sleep(Math.min(20, seconds * 1000));
      },
    },
    { at: "min" },
  );
  return clock;
}

/** Whether a wait of `seconds` was asked for, to the nearest millisecond. */
function waited(clock: { waits: readonly number[] }, seconds: number): boolean {
  return clock.waits.some((one) => Math.abs(one - seconds) < 0.001);
}

describe("Round Output keeps a waiting band's time", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("wakes for a visible waiting band's next second, and not once it is out of view", function* () {
    const clock = yield* recordingClock();
    const gate = held(Array.from({ length: 80 }, (_, i) => `gate-${i + 1}`));
    yield* commands({ "gate-command": gate });
    const page = yield* useReplPage({ size: TALL });
    page.repl.fake.script({ requestsTool: "git push", reply: "Pushed." });
    yield* submit(
      page,
      [
        "Before the push.",
        "",
        "```sh exec",
        "gate-command",
        "```",
        "",
        '<Session><Prompt text="publish" /></Session>',
      ].join("\n"),
    );
    yield* gate.started.operation;
    // The step that will wait starts half a second after the Round's own second.
    clock.now = 1000.5;
    gate.release.resolve();
    // The request opens over the Round by itself; Close gives the Round back.
    yield* page.until("the permission request", permissionOpen);
    yield* pressClose(page);
    const waiting = yield* page.until("the waiting band", (one) =>
      outputRows(one).some((row) => row.includes("waiting for permission")),
    );
    expect(waiting.shows("waiting for permission")).toBe(true);
    clock.waits.length = 0;
    clock.now = 1001.2;
    yield* page.until("a frame at the new time", (one) => one.index > waiting.index);
    yield* page.until("the next wake", () => clock.waits.length > 3);
    // The band shows its seconds, which next change at 1001.5.
    expect(waited(clock, 0.3)).toBe(true);

    // Read from Output's first line, the band is below the window: only the
    // Round's own clock wakes the frame.
    const heading = outputHeading(page.screen());
    const column = page.screen().rows[heading].indexOf("Output");
    let before = page.screen().index;
    yield* page.click({ row: heading + 2, column });
    yield* page.until("the click", (one) => one.index > before);
    before = page.screen().index;
    yield* page.key("Home");
    const top = yield* page.until(
      "Output's first line",
      (one) => one.index > before && outputRows(one)[0] === "Before the push.",
    );
    expect(top.shows("waiting for permission")).toBe(false);
    clock.waits.length = 0;
    clock.now = 1002.2;
    yield* page.until("a frame at the later time", (one) => one.index > top.index);
    yield* page.until("the next wakes", () => clock.waits.length > 3);
    expect(waited(clock, 0.3)).toBe(false);
    expect(waited(clock, 0.8)).toBe(true);
  });
});

describe("Round Output reads one set of active steps", () => {
  const at = (offset: number) =>
    Object.freeze({
      path: "repl://entry-1",
      generatedSource: undefined,
      offset,
      line: 1,
      column: 1,
    });
  const call = (
    key: string,
    name: string,
    parent: string | undefined,
    phase: "active" | "settled",
  ) =>
    Object.freeze({
      key,
      expansion: key,
      name,
      parent,
      position: undefined,
      phase,
      waiting: Object.freeze([]),
    });
  const run = (key: string, parent: string, phase: "active" | "settled", offset: number) =>
    Object.freeze({ key, parent, position: at(offset), phase });

  it("counts one command beside a Spawn between its steps as the one step running", function* () {
    const reading: ReplLifecycleReading = {
      entry: "entry-1",
      occurrences: [
        call("entry-1#1", "All", undefined, "active"),
        call("entry-1#2", "Spawn", "entry-1#1", "active"),
        call("entry-1#3", "Spawn", "entry-1#1", "active"),
      ],
      // The upper Spawn runs its command; the lower one has finished its first
      // and not begun its next.
      blocks: [
        run("entry-1#4", "entry-1#2", "active", 10),
        run("entry-1#5", "entry-1#3", "settled", 20),
      ],
    };
    expect(runningSteps(reading)).toEqual(["entry-1#4"]);
    expect([...runningBands(reading).keys()]).toEqual(["entry-1#4"]);
  });

  it("gives Try, Catch and Finally no band between their steps", function* () {
    for (const name of ["Try", "Catch", "Finally"]) {
      const reading: ReplLifecycleReading = {
        entry: "entry-1",
        occurrences: [call("entry-1#1", name, undefined, "active")],
        blocks: [run("entry-1#2", "entry-1#1", "settled", 10)],
      };
      expect(runningSteps(reading)).toEqual([]);
      expect(runningBands(reading).size).toBe(0);
    }
  });

  it("keeps a band for a component between its steps", function* () {
    const reading: ReplLifecycleReading = {
      entry: "entry-1",
      occurrences: [call("entry-1#1", "Checkout", undefined, "active")],
      blocks: [run("entry-1#2", "entry-1#1", "settled", 10)],
    };
    expect(runningSteps(reading)).toEqual(["entry-1#1"]);
    expect([...runningBands(reading).keys()]).toEqual(["entry-1#1"]);
  });
});

describe("Round Output keeps a component's and an Each item's text around their commands", () => {
  beforeEach(journalBeforeEach(OWNER));

  /** A component file whose body writes text, runs `command`, and writes more. */
  function* parcelComponent(command: string): Operation<string> {
    const components = yield* useTempDirectory("repl-round-parcel-");
    yield* writeTextFile(
      join(components, "Parcel.md"),
      ["Parcel intro.", "", "```sh exec", command, "```", "", "Parcel outro.", ""].join("\n"),
    );
    return components;
  }

  for (const inside of [false, true]) {
    const where = inside ? "inside a Spawn" : "at the root";
    it(`reads a component's intro before its command and its outro after, ${where}`, function* () {
      const parcel = held(["parcel-line"]);
      const other = held(["other-line"]);
      yield* commands({ "parcel-command": parcel, "other-command": other });
      const components = yield* parcelComponent("parcel-command");
      const page = yield* useReplPage({ size: TALL, includes: [components] });
      const body = inside
        ? [
            "<All>",
            "<Spawn>",
            "<Parcel />",
            "</Spawn>",
            "<Spawn>",
            "```sh exec",
            "other-command",
            "```",
            "</Spawn>",
            "</All>",
          ]
        : ["<Parcel />", "", "```sh exec", "other-command", "```"];
      yield* submit(page, ["Before the parcel.", "", ...body].join("\n"));
      yield* parcel.started.operation;
      if (inside) {
        yield* other.started.operation;
      }
      // While its command runs, the component's intro reads above its line.
      const running = yield* page.until("the component's command line", (one) =>
        outputRows(one).includes("parcel-line"),
      );
      expect(
        ascending(
          order(outputRows(running), ["Before the parcel.", "Parcel intro.", "parcel-line"]),
        ),
      ).toBe(true);
      expect(outputRows(running).some((row) => row.includes("Parcel outro."))).toBe(false);
      // The component finishes; the other command is running, or about to.
      parcel.release.resolve();
      const finished = yield* page.until("the component's outro", (one) =>
        outputRows(one).some((row) => row.includes("Parcel outro.")),
      );
      const expected = ["Before the parcel.", "Parcel intro.", "parcel-line", "Parcel outro."];
      expect(ascending(order(outputRows(finished), expected))).toBe(true);
      other.release.resolve();
      const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
      const rows = outputRows(settled);
      expect(ascending(order(rows, expected))).toBe(true);
      for (const line of expected) {
        expect(everyRow(rows, line).length).toBe(1);
      }
    });
  }

  for (const inside of [false, true]) {
    const where = inside ? "inside a Spawn" : "at the root";
    it(`reads a Dir's text around its command, running and finished, ${where}`, function* () {
      const folder = held(["folder-line"]);
      const other = held(["other-line"]);
      yield* commands({ "folder-command": folder, "other-command": other });
      const page = yield* useReplPage({ size: TALL });
      const dir = [
        '<Dir path="parcels">',
        "Folder intro.",
        "",
        "```sh exec",
        "folder-command",
        "```",
        "",
        "Folder outro.",
        "</Dir>",
      ];
      const body = inside
        ? [
            "<All>",
            "<Spawn>",
            ...dir,
            "</Spawn>",
            "<Spawn>",
            "```sh exec",
            "other-command",
            "```",
            "</Spawn>",
            "</All>",
          ]
        : [...dir, "", "```sh exec", "other-command", "```"];
      yield* submit(page, ["Before the folder.", "", ...body].join("\n"));
      yield* folder.started.operation;
      if (inside) {
        yield* other.started.operation;
      }
      const running = yield* page.until("the folder's command line", (one) =>
        outputRows(one).includes("folder-line"),
      );
      expect(
        ascending(
          order(outputRows(running), ["Before the folder.", "Folder intro.", "folder-line"]),
        ),
      ).toBe(true);
      expect(outputRows(running).some((row) => row.includes("Folder outro."))).toBe(false);
      folder.release.resolve();
      const expected = ["Before the folder.", "Folder intro.", "folder-line", "Folder outro."];
      const finished = yield* page.until("the folder's outro", (one) =>
        outputRows(one).some((row) => row.includes("Folder outro.")),
      );
      expect(ascending(order(outputRows(finished), expected))).toBe(true);
      other.release.resolve();
      const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
      const rows = outputRows(settled);
      expect(ascending(order(rows, expected))).toBe(true);
      for (const line of expected) {
        expect(everyRow(rows, line).length).toBe(1);
      }
    });
  }

  it("reads each Each item's text before its command, inside a Spawn", function* () {
    const encoder = new TextEncoder();
    const second = withResolvers<void>();
    const holding = withResolvers<void>();
    const other = held(["other-line"]);
    let run = 0;
    yield* API.Process.around({
      *exec([options], next) {
        const name = options.command.at(-1)?.trim() ?? "";
        if (name !== "item-command") {
          return yield* next(options);
        }
        run += 1;
        yield* Stdio.operations.stdout(encoder.encode(`item-run-${run}\n`));
        if (run === 2) {
          holding.resolve();
          yield* second.operation;
        }
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    yield* commands({ "other-command": other });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(
      page,
      [
        "Before the items.",
        "",
        "<All>",
        "<Spawn>",
        '<Each in={["a", "b"]} let="item">',
        "Item {item} first.",
        "",
        "```sh exec",
        "item-command",
        "```",
        "",
        "</Each>",
        "</Spawn>",
        "<Spawn>",
        "```sh exec",
        "other-command",
        "```",
        "</Spawn>",
        "</All>",
      ].join("\n"),
    );
    yield* holding.operation;
    const live = yield* page.until("the second item's line", (one) =>
      outputRows(one).includes("item-run-2"),
    );
    const expected = [
      "Before the items.",
      "Item a first.",
      "item-run-1",
      "Item b first.",
      "item-run-2",
    ];
    expect(ascending(order(outputRows(live), expected))).toBe(true);
    second.resolve();
    other.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    const rows = outputRows(settled);
    expect(ascending(order(rows, expected))).toBe(true);
    for (const line of expected) {
      expect(everyRow(rows, line).length).toBe(1);
    }
  });

  it("previews nothing a component's body leaves out of its own Output", function* () {
    const shown = held(["shown-line"]);
    yield* commands({ "shown-command": shown });
    const components = yield* useTempDirectory("repl-round-selected-");
    yield* writeTextFile(
      join(components, "Selected.md"),
      [
        "Left out note.",
        "",
        "<Output>",
        "Selected intro.",
        "",
        "```sh exec",
        "shown-command",
        "```",
        "</Output>",
        "",
      ].join("\n"),
    );
    const page = yield* useReplPage({ size: TALL, includes: [components] });
    yield* submit(page, ["Before the component.", "", "<Selected />"].join("\n"));
    yield* shown.started.operation;
    const running = yield* page.until("the command's line", (one) =>
      outputRows(one).includes("shown-line"),
    );
    expect(outputRows(running).some((row) => row.includes("Left out note."))).toBe(false);
    shown.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    const rows = outputRows(settled);
    expect(rows.some((row) => row.includes("Left out note."))).toBe(false);
    expect(rows.some((row) => row.includes("Selected intro."))).toBe(true);
    expect(rows).toContain("shown-line");
  });

  it("reads two calls written on one root line once each, in order", function* () {
    const beta = held(["beta-line"]);
    yield* commands({ "beta-command": beta });
    const components = yield* useTempDirectory("repl-round-boundary-");
    yield* writeTextFile(join(components, "Alpha.md"), "Alpha text.\n");
    yield* writeTextFile(
      join(components, "Beta.md"),
      ["Beta intro.", "", "```sh exec", "beta-command", "```", "", "Beta outro.", ""].join("\n"),
    );
    const page = yield* useReplPage({ size: TALL, includes: [components] });
    yield* submit(page, ["Before the pair.", "", "<Alpha /><Beta />"].join("\n"));
    yield* beta.started.operation;
    const running = yield* page.until("the second call's line", (one) =>
      outputRows(one).includes("beta-line"),
    );
    const live = outputRows(running);
    expect(
      ascending(order(live, ["Before the pair.", "Alpha text.", "Beta intro.", "beta-line"])),
    ).toBe(true);
    expect(everyRow(live, "Alpha text.").length).toBe(1);
    expect(everyRow(live, "Beta intro.").length).toBe(1);
    beta.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    const rows = outputRows(settled);
    const expected = ["Before the pair.", "Alpha text.", "Beta intro.", "beta-line", "Beta outro."];
    expect(ascending(order(rows, expected))).toBe(true);
    for (const line of expected) {
      expect(everyRow(rows, line).length).toBe(1);
    }
  });

  it("reads a root Output's selected text around its command, and nothing it leaves out", function* () {
    const selected = held(["selected-line"]);
    yield* commands({ "selected-command": selected });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(
      page,
      [
        "Outside note.",
        "",
        "<Output>",
        "Selected intro.",
        "",
        "```sh exec",
        "selected-command",
        "```",
        "",
        "Selected outro.",
        "</Output>",
        "",
        "Outside end.",
      ].join("\n"),
    );
    yield* selected.started.operation;
    const running = yield* page.until("the selected command's line", (one) =>
      outputRows(one).includes("selected-line"),
    );
    const live = outputRows(running);
    expect(ascending(order(live, ["Selected intro.", "selected-line"]))).toBe(true);
    expect(live.some((row) => row.includes("Outside"))).toBe(false);
    expect(live.some((row) => row.includes("Selected outro."))).toBe(false);
    selected.release.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    const rows = outputRows(settled);
    const expected = ["Selected intro.", "selected-line", "Selected outro."];
    expect(ascending(order(rows, expected))).toBe(true);
    for (const line of expected) {
      expect(everyRow(rows, line).length).toBe(1);
    }
    expect(rows.some((row) => row.includes("Outside"))).toBe(false);
  });
});

describe("Round Output places commands a component selects or projects", () => {
  beforeEach(journalBeforeEach(OWNER));

  /** `body` wrapped in a parallel Spawn beside a held command, or at the root after `lead`. */
  function written(inside: boolean, body: readonly string[]): string {
    return [
      "Before the call.",
      "",
      ...(inside
        ? [
            "<All>",
            "<Spawn>",
            ...body,
            "</Spawn>",
            "<Spawn>",
            "```sh exec",
            "other-command",
            "```",
            "</Spawn>",
            "</All>",
          ]
        : [...body, "", "```sh exec", "other-command", "```"]),
    ].join("\n");
  }

  for (const inside of [false, true]) {
    const where = inside ? "inside a Spawn" : "at the root";

    it(`reads a component's own selected text around its command, ${where}`, function* () {
      const shown = held(["shown-line"]);
      const other = held(["other-line"]);
      yield* commands({ "shown-command": shown, "other-command": other });
      const components = yield* useTempDirectory("repl-round-own-output-");
      yield* writeTextFile(
        join(components, "Selected.md"),
        [
          "Left out note.",
          "",
          "<Output>",
          "Selected intro.",
          "",
          "```sh exec",
          "shown-command",
          "```",
          "",
          "Selected outro.",
          "</Output>",
          "",
          "Left out end.",
          "",
        ].join("\n"),
      );
      const page = yield* useReplPage({ size: TALL, includes: [components] });
      yield* submit(page, written(inside, ["<Selected />"]));
      yield* shown.started.operation;
      if (inside) {
        yield* other.started.operation;
      }
      const running = yield* page.until("the selected command's line", (one) =>
        outputRows(one).includes("shown-line"),
      );
      const live = outputRows(running);
      expect(ascending(order(live, ["Before the call.", "Selected intro.", "shown-line"]))).toBe(
        true,
      );
      expect(live.some((row) => row.includes("Left out"))).toBe(false);
      shown.release.resolve();
      yield* page.until("the selected outro", (one) =>
        outputRows(one).some((row) => row.includes("Selected outro.")),
      );
      other.release.resolve();
      const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
      const rows = outputRows(settled);
      const expected = ["Before the call.", "Selected intro.", "shown-line", "Selected outro."];
      expect(ascending(order(rows, expected))).toBe(true);
      for (const line of expected) {
        expect(everyRow(rows, line).length).toBe(1);
      }
      expect(rows.some((row) => row.includes("Left out"))).toBe(false);
    });

    it(`reads projected content's text around its command, ${where}`, function* () {
      const inner = held(["inner-line"]);
      const other = held(["other-line"]);
      yield* commands({ "inner-command": inner, "other-command": other });
      const components = yield* useTempDirectory("repl-round-content-");
      yield* writeTextFile(
        join(components, "Wrapper.md"),
        ["Wrapper intro.", "", "<Content />", "", "Wrapper outro.", ""].join("\n"),
      );
      const page = yield* useReplPage({ size: TALL, includes: [components] });
      yield* submit(
        page,
        written(inside, [
          "<Wrapper>",
          "Inner intro.",
          "",
          "```sh exec",
          "inner-command",
          "```",
          "",
          "Inner outro.",
          "</Wrapper>",
        ]),
      );
      yield* inner.started.operation;
      if (inside) {
        yield* other.started.operation;
      }
      const running = yield* page.until("the projected command's line", (one) =>
        outputRows(one).includes("inner-line"),
      );
      const live = outputRows(running);
      expect(
        ascending(
          order(live, ["Before the call.", "Wrapper intro.", "Inner intro.", "inner-line"]),
        ),
      ).toBe(true);
      expect(live.some((row) => row.includes("Inner outro."))).toBe(false);
      inner.release.resolve();
      yield* page.until("the wrapper's outro", (one) =>
        outputRows(one).some((row) => row.includes("Wrapper outro.")),
      );
      other.release.resolve();
      const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
      const rows = outputRows(settled);
      const expected = [
        "Before the call.",
        "Wrapper intro.",
        "Inner intro.",
        "inner-line",
        "Inner outro.",
        "Wrapper outro.",
      ];
      expect(ascending(order(rows, expected))).toBe(true);
      for (const line of expected) {
        expect(everyRow(rows, line).length).toBe(1);
      }
    });

    it(`reads content projected into a component's selected text around its command, ${where}`, function* () {
      const inner = held(["inner-line"]);
      const other = held(["other-line"]);
      yield* commands({ "inner-command": inner, "other-command": other });
      const components = yield* useTempDirectory("repl-round-selected-content-");
      yield* writeTextFile(
        join(components, "Wrapper.md"),
        [
          "Left out note.",
          "",
          "<Output>",
          "Selected intro.",
          "",
          "<Content />",
          "",
          "Selected outro.",
          "</Output>",
          "",
          "Left out end.",
          "",
        ].join("\n"),
      );
      const page = yield* useReplPage({ size: TALL, includes: [components] });
      yield* submit(
        page,
        written(inside, [
          "<Wrapper>",
          "Inner intro.",
          "",
          "```sh exec",
          "inner-command",
          "```",
          "</Wrapper>",
        ]),
      );
      yield* inner.started.operation;
      if (inside) {
        yield* other.started.operation;
      }
      const running = yield* page.until("the projected command's line", (one) =>
        outputRows(one).includes("inner-line"),
      );
      const live = outputRows(running);
      expect(
        ascending(
          order(live, ["Before the call.", "Selected intro.", "Inner intro.", "inner-line"]),
        ),
      ).toBe(true);
      expect(live.some((row) => row.includes("Left out"))).toBe(false);
      inner.release.resolve();
      yield* page.until("the selected outro", (one) =>
        outputRows(one).some((row) => row.includes("Selected outro.")),
      );
      other.release.resolve();
      const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
      const rows = outputRows(settled);
      const expected = [
        "Before the call.",
        "Selected intro.",
        "Inner intro.",
        "inner-line",
        "Selected outro.",
      ];
      expect(ascending(order(rows, expected))).toBe(true);
      for (const line of expected) {
        expect(everyRow(rows, line).length).toBe(1);
      }
      expect(rows.some((row) => row.includes("Left out"))).toBe(false);
    });

    it(`reads projected content's own selected text around its command, ${where}`, function* () {
      const inner = held(["inner-line"]);
      const other = held(["other-line"]);
      yield* commands({ "inner-command": inner, "other-command": other });
      const components = yield* useTempDirectory("repl-round-content-output-");
      yield* writeTextFile(
        join(components, "Wrapper.md"),
        ["Wrapper intro.", "", "<Content />", "", "Wrapper outro.", ""].join("\n"),
      );
      const page = yield* useReplPage({ size: TALL, includes: [components] });
      // The content's <Output> selects for the document that wrote it, which
      // keeps the call that reached it whole and leaves the rest out.
      yield* submit(
        page,
        written(inside, [
          "<Wrapper>",
          "Left out child.",
          "",
          "<Output>",
          "Child intro.",
          "",
          "```sh exec",
          "inner-command",
          "```",
          "</Output>",
          "</Wrapper>",
        ]),
      );
      yield* inner.started.operation;
      if (inside) {
        yield* other.started.operation;
      }
      const running = yield* page.until("the projected command's line", (one) =>
        outputRows(one).includes("inner-line"),
      );
      const live = outputRows(running);
      expect(ascending(order(live, ["Wrapper intro.", "Child intro.", "inner-line"]))).toBe(true);
      expect(live.some((row) => row.includes("Left out") || row.includes("Before the call."))).toBe(
        false,
      );
      inner.release.resolve();
      other.release.resolve();
      const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
      const rows = outputRows(settled);
      const expected = ["Wrapper intro.", "Child intro.", "inner-line", "Wrapper outro."];
      expect(ascending(order(rows, expected))).toBe(true);
      for (const line of expected) {
        expect(everyRow(rows, line).length).toBe(1);
      }
      expect(rows.some((row) => row.includes("Left out") || row.includes("Before the call."))).toBe(
        false,
      );
    });

    it(`previews nothing of content a component leaves out of its Output, ${where}`, function* () {
      const dropped = held(["dropped-line"]);
      const other = held(["other-line"]);
      yield* commands({ "dropped-command": dropped, "other-command": other });
      const components = yield* useTempDirectory("repl-round-dropped-content-");
      yield* writeTextFile(
        join(components, "Wrapper.md"),
        ["<Output>", "Kept text.", "</Output>", "", "<Content />", ""].join("\n"),
      );
      const page = yield* useReplPage({ size: TALL, includes: [components] });
      yield* submit(
        page,
        written(inside, [
          "<Wrapper>",
          "Dropped intro.",
          "",
          "```sh exec",
          "dropped-command",
          "```",
          "</Wrapper>",
        ]),
      );
      yield* dropped.started.operation;
      if (inside) {
        yield* other.started.operation;
      }
      const running = yield* page.until("the dropped command's line", (one) =>
        outputRows(one).includes("dropped-line"),
      );
      const live = outputRows(running);
      expect(live.some((row) => row.includes("Dropped intro."))).toBe(false);
      dropped.release.resolve();
      other.release.resolve();
      const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
      const rows = outputRows(settled);
      expect(rows.some((row) => row.includes("Dropped intro."))).toBe(false);
      expect(rows.some((row) => row.includes("Kept text."))).toBe(true);
    });
  }

  it("reads content projected twice, each time around its own command", function* () {
    const encoder = new TextEncoder();
    const second = withResolvers<void>();
    const holding = withResolvers<void>();
    let run = 0;
    yield* API.Process.around({
      *exec([options], next) {
        if ((options.command.at(-1)?.trim() ?? "") !== "twice-command") {
          return yield* next(options);
        }
        run += 1;
        yield* Stdio.operations.stdout(encoder.encode(`twice-run-${run}\n`));
        if (run === 2) {
          holding.resolve();
          yield* second.operation;
        }
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const components = yield* useTempDirectory("repl-round-twice-");
    yield* writeTextFile(
      join(components, "Twice.md"),
      ['<Each in={[1, 2]} let="n">', "Pass {n}.", "", "<Content />", "", "</Each>", ""].join("\n"),
    );
    const page = yield* useReplPage({ size: TALL, includes: [components] });
    yield* submit(
      page,
      [
        "Before the passes.",
        "",
        "<Twice>",
        "Projected.",
        "",
        "```sh exec",
        "twice-command",
        "```",
        "</Twice>",
      ].join("\n"),
    );
    yield* holding.operation;
    const live = outputRows(
      yield* page.until("the second run's line", (one) => outputRows(one).includes("twice-run-2")),
    );
    const projected = everyRow(live, "Projected.");
    expect(projected.length).toBe(2);
    expect(
      ascending([
        live.indexOf("Before the passes."),
        live.indexOf("Pass 1."),
        projected[0],
        live.indexOf("twice-run-1"),
        live.indexOf("Pass 2."),
        projected[1],
        live.indexOf("twice-run-2"),
      ]),
    ).toBe(true);
    second.resolve();
    const settled = yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok);
    const rows = outputRows(settled);
    const done = everyRow(rows, "Projected.");
    expect(done.length).toBe(2);
    expect(
      ascending([
        rows.indexOf("Pass 1."),
        done[0],
        rows.indexOf("twice-run-1"),
        rows.indexOf("Pass 2."),
        done[1],
        rows.indexOf("twice-run-2"),
      ]),
    ).toBe(true);
  });
});

describe("Round Output keeps the order a selecting root renders", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("reads each settled step once ahead of a held command, even when they read alike", function* () {
    const shown = held(["held-line"]);
    yield* commands({ "held-command": shown });
    const components = yield* useTempDirectory("repl-round-settled-once-");
    yield* writeTextFile(join(components, "Note.md"), "Note text.\n");
    const page = yield* useReplPage({ size: TALL, includes: [components] });
    yield* submit(
      page,
      [
        "Left out intro.",
        "",
        "<Output>",
        "<Note />",
        "",
        "<Note />",
        "",
        "Intro.",
        "",
        "```sh exec",
        "held-command",
        "```",
        "</Output>",
      ].join("\n"),
    );
    yield* shown.started.operation;
    const live = outputRows(
      yield* page.until("the held command's line", (one) => outputRows(one).includes("held-line")),
    );
    expect(everyRow(live, "Note text.").length).toBe(2);
    expect(everyRow(live, "Intro.").length).toBe(1);
    expect(ascending(order(live, ["Note text.", "Intro.", "held-line"]))).toBe(true);
    expect(live.some((row) => row.includes("Left out"))).toBe(false);
    shown.release.resolve();
    const rows = outputRows(
      yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok),
    );
    expect(everyRow(rows, "Note text.").length).toBe(2);
    expect(everyRow(rows, "Intro.").length).toBe(1);
    expect(ascending(order(rows, ["Note text.", "Intro.", "held-line"]))).toBe(true);
    expect(rows.some((row) => row.includes("Left out"))).toBe(false);
  });

  it("reads a Dir's selected text around its command, and nothing it leaves out", function* () {
    const shown = held(["dir-line"]);
    yield* commands({ "dir-command": shown });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(
      page,
      [
        "Left out before.",
        "",
        '<Dir path="selected-dir">',
        "Left out in the Dir.",
        "",
        "<Output>",
        "Dir selected.",
        "",
        "```sh exec",
        "dir-command",
        "```",
        "",
        "Dir trailing.",
        "</Output>",
        "",
        "Left out after.",
        "</Dir>",
      ].join("\n"),
    );
    yield* shown.started.operation;
    const live = outputRows(
      yield* page.until("the Dir command's line", (one) => outputRows(one).includes("dir-line")),
    );
    expect(ascending(order(live, ["Dir selected.", "dir-line"]))).toBe(true);
    expect(live.some((row) => row.includes("Left out") || row.includes("Dir trailing."))).toBe(
      false,
    );
    shown.release.resolve();
    const rows = outputRows(
      yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok),
    );
    const expected = ["Dir selected.", "dir-line", "Dir trailing."];
    expect(ascending(order(rows, expected))).toBe(true);
    for (const line of expected) {
      expect(everyRow(rows, line).length).toBe(1);
    }
    expect(rows.some((row) => row.includes("Left out"))).toBe(false);
  });

  for (const [name, open, close] of [
    ["If", "<If condition={true}>", "</If>"],
    ["Each", '<Each in={["one"]} let="item">', "</Each>"],
  ] as const) {
    it(`reads what an ${name} selects ahead of a later command, and nothing it leaves out`, function* () {
      const after = held(["after-line"]);
      yield* commands({ "after-command": after });
      const components = yield* useTempDirectory("repl-round-structural-");
      yield* writeTextFile(join(components, "Note.md"), "Note text.\n");
      const page = yield* useReplPage({ size: TALL, includes: [components] });
      yield* submit(
        page,
        [
          open,
          "Left out inside.",
          "",
          "<Output>",
          "<Note />",
          "</Output>",
          close,
          "",
          "```sh exec",
          "after-command",
          "```",
          "",
          "Left out after.",
        ].join("\n"),
      );
      yield* after.started.operation;
      const live = outputRows(
        yield* page.until("the later command's line", (one) =>
          outputRows(one).includes("after-line"),
        ),
      );
      expect(everyRow(live, "Note text.").length).toBe(1);
      expect(ascending(order(live, ["Note text.", "after-line"]))).toBe(true);
      expect(live.some((row) => row.includes("Left out"))).toBe(false);
      after.release.resolve();
      const rows = outputRows(
        yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok),
      );
      expect(everyRow(rows, "Note text.").length).toBe(1);
      expect(ascending(order(rows, ["Note text.", "after-line"]))).toBe(true);
      expect(rows.some((row) => row.includes("Left out"))).toBe(false);
    });
  }

  it("reads what an If selects while a Spawn after it still runs", function* () {
    const spawned = held(["spawned-line"]);
    yield* commands({ "spawned-command": spawned });
    const components = yield* useTempDirectory("repl-round-if-spawn-");
    yield* writeTextFile(join(components, "Note.md"), "Note text.\n");
    const page = yield* useReplPage({ size: TALL, includes: [components] });
    yield* submit(
      page,
      [
        "<If condition={true}>",
        "Left out inside.",
        "",
        "<Output>",
        "<Note />",
        "</Output>",
        "</If>",
        "",
        "<All>",
        "<Spawn>",
        "Left out in the Spawn.",
        "",
        "```sh exec",
        "spawned-command",
        "```",
        "</Spawn>",
        "<Spawn>",
        "Left out in the other Spawn.",
        "</Spawn>",
        "</All>",
      ].join("\n"),
    );
    yield* spawned.started.operation;
    const live = outputRows(
      yield* page.until("the spawned command's line", (one) =>
        outputRows(one).includes("spawned-line"),
      ),
    );
    expect(everyRow(live, "Note text.").length).toBe(1);
    expect(ascending(order(live, ["Note text.", "spawned-line"]))).toBe(true);
    expect(live.some((row) => row.includes("Left out"))).toBe(false);
    spawned.release.resolve();
    const rows = outputRows(
      yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok),
    );
    expect(everyRow(rows, "Note text.").length).toBe(1);
    expect(rows).toContain("spawned-line");
    expect(rows.some((row) => row.includes("Left out"))).toBe(false);
  });

  it("keeps commands outside the selected regions where they stand among its text", function* () {
    const before = held(["before-line"]);
    const after = held(["after-line"]);
    yield* commands({ "before-command": before, "after-command": after });
    const page = yield* useReplPage({ size: TALL });
    yield* submit(
      page,
      [
        "Left out intro.",
        "",
        "```sh exec",
        "before-command",
        "```",
        "",
        "<Output>",
        "Selected text.",
        "</Output>",
        "",
        "Left out middle.",
        "",
        "```sh exec",
        "after-command",
        "```",
        "",
        "<Output>",
        "Trailing selected.",
        "</Output>",
        "",
        "Left out outro.",
      ].join("\n"),
    );
    yield* before.started.operation;
    before.release.resolve();
    yield* after.started.operation;
    const live = outputRows(
      yield* page.until("the later command's line", (one) =>
        outputRows(one).includes("after-line"),
      ),
    );
    expect(ascending(order(live, ["before-line", "Selected text.", "after-line"]))).toBe(true);
    expect(live.some((row) => row.includes("Left out") || row.includes("Trailing"))).toBe(false);
    after.release.resolve();
    const rows = outputRows(
      yield* page.until("the settled Round", (one) => railMark(one, 1) === RAIL.ok),
    );
    const expected = ["before-line", "Selected text.", "after-line", "Trailing selected."];
    expect(ascending(order(rows, expected))).toBe(true);
    for (const line of expected) {
      expect(everyRow(rows, line).length).toBe(1);
    }
    expect(rows.some((row) => row.includes("Left out"))).toBe(false);
  });
});
