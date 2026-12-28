import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { Stdio } from "@effectionx/process";
import { Ok, withResolvers } from "effection";
import type { Operation, Result } from "effection";
import { API } from "@executablemd/runtime";
import { ReplClipboard } from "../src/repl/clipboard.ts";
import type { ReplClipboardWrite } from "../src/repl/clipboard.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage } from "./support/repl-page.ts";
import { pasteDraft, RAIL, railMark } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-source-rail.test.ts";

/**
 * A real failure inside `Try`, recovered by a `Catch` whose command holds:
 * the failed step, the step it skipped and the recovery each read differently.
 */
const ROUND = [
  "<!-- Review. -->",
  "<Try>",
  '  <Fail message="first review failed" />',
  "  <Json value={2} />",
  '  <Catch as="error">',
  "    ```sh exec",
  "    recover",
  "    ```",
  "  </Catch>",
  "  <Finally>",
  "    Review finished.",
  "  </Finally>",
  "</Try>",
  "<Json value={3} />",
].join("\n");

interface Row {
  /** The rail glyph and its colour. */
  readonly mark: string;
  readonly rail: number | undefined;
  /** The colour of the row's first and second written characters. */
  readonly first: number | undefined;
  readonly second: number | undefined;
}

/**
 * The Source row whose text starts with `text`, or the row `below` it, as its
 * rail and first written cells draw it.
 */
function sourceRow(page: ReplPage, text: string, below = 0): Row {
  const screen = page.repl.terminal.screen;
  if (screen === undefined) {
    throw new Error("no screen is installed");
  }
  const rows = page.screen().rows;
  const anchor = rows.findIndex((row) => row.includes("<!-- Review. -->"));
  const railAt = rows[anchor].indexOf("<!-- Review. -->") - 3;
  const found = rows.findIndex((row, index) => index >= anchor && row.includes(text));
  if (anchor < 0 || found < 0) {
    throw new Error(`${text} is not in Source: ${JSON.stringify(rows)}`);
  }
  const at = found + below;
  const column = railAt + 1 + rows[at].slice(railAt + 1).search(/\S/);
  return {
    mark: screen.at(railAt, at),
    rail: screen.styleAt(railAt, at).foreground,
    first: screen.styleAt(column, at).foreground,
    second: screen.styleAt(column + 1, at).foreground,
  };
}

/** The first cell of the topmost row showing `text`. */
function topmost(reading: { readonly rows: readonly string[] }, text: string) {
  const row = reading.rows.findIndex((one) => one.includes(text));
  if (row < 0) {
    throw new Error(`${text} is not shown: ${JSON.stringify(reading.rows)}`);
  }
  return { row, column: reading.rows[row].indexOf(text) };
}

describe("Source execution indicators", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeEach(function* () {
    yield* API.Env.around({
      *env([name], next) {
        return name === "NO_COLOR" ? "" : yield* next(name);
      },
    });
  });

  it("marks a failure inside Try while Catch runs, and keeps the rail once the Round settles", function* () {
    const gate = withResolvers<void>();
    const started = withResolvers<void>();
    yield* API.Process.around({
      *exec() {
        yield* Stdio.operations.stdout(new TextEncoder().encode("recovering\n"));
        started.resolve();
        yield* gate.operation;
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const page = yield* useReplPage({ size: { columns: 160, rows: 40 } });
    yield* pasteDraft(page, ROUND);
    yield* page.press("Submit", { onRow: "Discard" });
    yield* started.operation;
    yield* page.until("Catch's command writing", (one) => one.shows("recovering"));

    const { success, failure, lifecycleActive, railPending, inactiveAction, source } = REPL_PALETTE;
    // Reached text is green; the failed step is red and marked; the step it
    // skipped is dim; Catch runs in cyan; Finally and later steps have not started.
    expect(sourceRow(page, "<!-- Review. -->").rail).toBe(success);
    expect(sourceRow(page, "<Try>")).toMatchObject({
      rail: lifecycleActive,
      first: lifecycleActive,
    });
    expect(sourceRow(page, "<Fail")).toMatchObject({ mark: "×", rail: failure, first: failure });
    expect(sourceRow(page, "<Json value={2}")).toMatchObject({
      mark: "│",
      rail: railPending,
      first: inactiveAction,
      second: inactiveAction,
    });
    // The running command is the innermost running step: its fences take the
    // marker and the colour, and Catch around it runs without one.
    expect(sourceRow(page, "<Catch")).toMatchObject({
      mark: "│",
      rail: lifecycleActive,
      first: lifecycleActive,
    });
    expect(sourceRow(page, "```sh exec")).toMatchObject({
      mark: "▶",
      rail: lifecycleActive,
      first: lifecycleActive,
    });
    expect(sourceRow(page, "recover")).toMatchObject({ mark: "│", rail: lifecycleActive });
    expect(sourceRow(page, "recover").first).not.toBe(lifecycleActive);
    expect(sourceRow(page, "recover", 1)).toMatchObject({
      mark: "│",
      rail: lifecycleActive,
      first: lifecycleActive,
    });
    expect(sourceRow(page, "<Finally>")).toMatchObject({ mark: "│", rail: railPending });
    expect(sourceRow(page, "<Finally>").first).not.toBe(inactiveAction);
    expect(sourceRow(page, "<Json value={3}")).toMatchObject({ rail: railPending });
    expect(sourceRow(page, "<Json value={3}").second).not.toBe(inactiveAction);

    gate.resolve();
    yield* page.until("Round 1 settled", (one) => railMark(one, 1) === RAIL.ok);
    // Recovered: Try and Catch are green, the failure stays red inside them.
    expect(sourceRow(page, "<!-- Review. -->").rail).toBe(success);
    expect(sourceRow(page, "<Try>")).toMatchObject({ rail: success, first: success });
    expect(sourceRow(page, "<Fail")).toMatchObject({ mark: "×", rail: failure, first: failure });
    expect(sourceRow(page, "<Json value={2}")).toMatchObject({
      rail: railPending,
      first: inactiveAction,
    });
    expect(sourceRow(page, "<Catch")).toMatchObject({ mark: "│", rail: success, first: success });
    expect(sourceRow(page, "```sh exec")).toMatchObject({
      mark: "│",
      rail: success,
      first: success,
    });
    expect(sourceRow(page, "recover", 1)).toMatchObject({ rail: success, first: success });
    expect(sourceRow(page, "<Finally>")).toMatchObject({ rail: success, first: success });
    expect(sourceRow(page, "Review finished.")).toMatchObject({ rail: success, first: source });
    expect(sourceRow(page, "<Json value={3}")).toMatchObject({ rail: success, first: success });
  });

  it("marks a command that failed inside Try once the Round settles", function* () {
    yield* API.Process.around({
      *exec() {
        return { exitCode: 3, stdout: undefined, stderr: undefined };
      },
    });
    const page = yield* useReplPage({ size: { columns: 160, rows: 40 } });
    yield* pasteDraft(
      page,
      [
        "<!-- Review. -->",
        "<Try>",
        "  ```sh exec",
        "  check",
        "  ```",
        "  <Json value={2} />",
        "  <Catch>",
        "    Recovered.",
        "  </Catch>",
        "</Try>",
      ].join("\n"),
    );
    yield* page.press("Submit", { onRow: "Discard" });
    yield* page.until("Round 1 settled", (one) => railMark(one, 1) === RAIL.ok);
    const { success, failure, railPending, inactiveAction } = REPL_PALETTE;
    expect(sourceRow(page, "<Try>")).toMatchObject({ rail: success, first: success });
    expect(sourceRow(page, "```sh exec")).toMatchObject({
      mark: "×",
      rail: failure,
      first: failure,
    });
    expect(sourceRow(page, "check")).toMatchObject({ mark: "│", rail: failure });
    expect(sourceRow(page, "check", 1)).toMatchObject({ rail: failure, first: failure });
    expect(sourceRow(page, "<Json value={2}")).toMatchObject({
      rail: railPending,
      first: inactiveAction,
    });
    expect(sourceRow(page, "<Catch>")).toMatchObject({ mark: "│", rail: success, first: success });
  });

  it("reads a step opened from its breadcrumb in Source colours, set back and full width, with a grey rail", function* () {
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
    const gate = withResolvers<void>();
    const started = withResolvers<void>();
    yield* API.Process.around({
      *exec() {
        yield* Stdio.operations.stdout(new TextEncoder().encode("recovering\n"));
        started.resolve();
        yield* gate.operation;
        return { exitCode: 0, stdout: undefined, stderr: undefined };
      },
    });
    const prose =
      "Recovering parcel `A17` from {error.message} before the evening shift at the north depot.";
    const invocation = [
      '  <Catch as="error">',
      `    ${prose}`,
      "    ```sh exec",
      "    recover",
      "    ```",
      "  </Catch>",
    ].join("\n");
    const page = yield* useReplPage({ size: { columns: 160, rows: 40 } });
    yield* pasteDraft(
      page,
      [
        "<!-- Review. -->",
        "<Try>",
        '  <Fail message="first review failed" />',
        invocation,
        "</Try>",
      ].join("\n"),
    );
    yield* page.press("Submit", { onRow: "Discard" });
    yield* started.operation;
    yield* page.until("Catch's command writing", (one) => one.shows("recovering"));
    const screen = page.repl.terminal.screen;
    if (screen === undefined) {
      throw new Error("no screen is installed");
    }
    const { railPending, delimiter, focus, attribute, quoted, brace, reference, muted } =
      REPL_PALETTE;
    // Running Source: comments are grey, and only a fence's backticks take its outcome.
    const comment = topmost(page.screen(), "<!-- Review. -->");
    expect(screen.styleAt(comment.column, comment.row).foreground).toBe(muted);
    const runningFence = topmost(page.screen(), "```sh exec");
    expect(screen.styleAt(runningFence.column, runningFence.row).foreground).toBe(
      REPL_PALETTE.lifecycleActive,
    );
    expect(screen.styleAt(runningFence.column + 3, runningFence.row).foreground).toBe(quoted);

    function* opened() {
      yield* page.press("Catch", { onRow: "› Catch" });
      return yield* page.until("the invocation", (one) => one.shows("Invocation"));
    }
    function inspection(reading: ReturnType<typeof page.screen>) {
      const opening = topmost(reading, '<Catch as="error">');
      const closing = topmost(reading, "</Catch>");
      const rail = opening.column - 3;
      const rows = reading.rows.slice(opening.row - 1, closing.row + 1);
      return { opening, closing, rail, rows };
    }
    function* assertInspection(reading: ReturnType<typeof page.screen>) {
      const { opening, closing, rail } = inspection(reading);
      // The opening line's indentation is subtracted from every line.
      expect(closing.column).toBe(opening.column);
      expect(topmost(reading, "Recovering").column).toBe(opening.column + 2);
      expect(topmost(reading, "```sh exec").column).toBe(opening.column + 2);
      // Every row keeps a grey rail, and no step's outcome reaches the brackets.
      for (let row = opening.row - 1; row <= closing.row; row++) {
        expect(screen!.at(rail, row)).toBe("│");
        expect(screen!.styleAt(rail, row).foreground).toBe(railPending);
      }
      const colour = (column: number, row: number) => screen!.styleAt(column, row).foreground;
      expect(colour(opening.column, opening.row)).toBe(delimiter);
      expect(colour(opening.column + 1, opening.row)).toBe(focus);
      expect(colour(opening.column + 7, opening.row)).toBe(attribute);
      expect(colour(opening.column + 10, opening.row)).toBe(quoted);
      expect(colour(opening.column + 17, opening.row)).toBe(delimiter);
      expect(colour(closing.column, closing.row)).toBe(delimiter);
      const code = topmost(reading, "`A17`");
      expect(colour(code.column, code.row)).toBe(quoted);
      const named = topmost(reading, "{error.message}");
      expect(colour(named.column, named.row)).toBe(brace);
      expect(colour(named.column + 1, named.row)).toBe(reference);
      const fence = topmost(reading, "```sh exec");
      expect(colour(fence.column, fence.row)).toBe(quoted);
      // No status column: the prose wraps within a word of the pane's right
      // inner edge, past where a reserved status column would have begun.
      const first = topmost(reading, "Recovering");
      const prosed = reading.rows[first.row];
      const edge = prosed.indexOf("│", rail + 1);
      expect(prosed.slice(0, edge).trimEnd().length).toBeGreaterThan(edge - 20);
    }

    const running = yield* opened();
    yield* assertInspection(running);

    // Copying gives back the authored text and its indentation.
    const { opening, closing } = inspection(running);
    yield* page.drag(opening, { row: closing.row, column: closing.column + "</Catch>".length - 1 });
    yield* page.until("one copy", () => writes.length === 1);
    expect(writes).toEqual([invocation]);

    // `● running` returns to the active reading.
    yield* page.press("● running");
    yield* page.until(
      "the running Round's Source",
      (one) => one.shows("<!-- Review. -->") && !one.shows("Invocation"),
    );

    yield* assertInspection(yield* opened());
    gate.resolve();
    const settled = yield* page.until("the Round settled", (one) => one.shows("Completed"));
    expect(settled.shows("Invocation")).toBe(true);
    yield* assertInspection(settled);
  });
});
