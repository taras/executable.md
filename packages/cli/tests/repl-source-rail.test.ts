import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { Stdio } from "@effectionx/process";
import { withResolvers } from "effection";
import { API } from "@executablemd/runtime";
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
});
