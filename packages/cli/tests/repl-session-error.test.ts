import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import {
  initialState,
  reduceRepl,
  refusedView,
  unreadableAt,
  withView,
} from "../src/repl/application.ts";
import type { ReplSessionError, ReplState } from "../src/repl/application.ts";
import type { ReplTerminalSize } from "../src/repl/terminal.ts";
import { usePresenter } from "./fixtures/repl/presentation.ts";

const OWNER = "packages/cli/tests/repl-session-error.test.ts";
const MEDIUM = { columns: 120, rows: 30 };
const NARROW = { columns: 72, rows: 20 };
const UNFINISHED = "This execution’s history ends in a record that was never finished writing.";
const ABSENT = "The selected history position is not in this journal.";

function* drawn(
  state: ReplState,
  reason: string,
  size: ReplTerminalSize,
  error: ReplSessionError,
  frameAt?: number,
): Operation<readonly string[]> {
  const presenter = yield* usePresenter(size);
  const view = refusedView(state, reason, size, undefined, error);
  yield* presenter.commit(frameAt === undefined ? view : withView(view, { frameAt }));
  const rows = presenter.grid.rows();
  return Array.from({ length: size.rows }, (_, row) => rows[row] ?? "");
}

describe("the session error page", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("replaces the workspace with the latest-point page, its running Round and held message", function* () {
    const rows = yield* drawn(
      initialState("9bcb62f0b98dfca5c945cfdff0595b48"),
      UNFINISHED,
      MEDIUM,
      { opening: false, retry: true, running: { round: 500, started: 10 }, unsent: true },
      262,
    );
    expect(rows[0].trim()).toBe("XMD REPL");
    expect(rows[9].indexOf("Session history could not be read")).toBe(32);
    expect(rows[11].slice(32).trimEnd()).toBe(
      "× This execution’s history ends in a record that was",
    );
    expect(rows[12].slice(32).trimEnd()).toBe("  never finished writing.");
    expect(rows[14].slice(32).trimEnd()).toMatch(/^● Round 500 is still running +4m 12s$/u);
    expect(rows[14].trimEnd().length).toBe(88);
    expect(rows[15].slice(32).trimEnd()).toBe("✓ Your unsent message is kept");
    expect(rows[17].indexOf("Retry")).toBe(33);
    expect(rows[17].indexOf("Show details")).toBe(42);
    expect(rows[17].trimEnd().endsWith("Exit REPL")).toBe(true);
    expect(rows[17].trimEnd().length).toBe(87);
    const screen = rows.join("\n");
    for (const absent of ["Sessions", "Transcript", "Send sidekick", "[exit]", "Quit"]) {
      expect(screen).not.toContain(absent);
    }
  });

  it("offers Jump to latest at an earlier point, and says only what is true", function* () {
    const state = initialState("9bcb62f0b98dfca5c945cfdff0595b48");
    const rows = yield* drawn(
      { ...state, route: { ...state.route, at: "position-1" } },
      ABSENT,
      NARROW,
      { opening: false, retry: true, unsent: false },
    );
    expect(rows[4].indexOf("This point in history could not be read")).toBe(8);
    expect(rows[6].slice(8).trimEnd()).toBe(`× ${ABSENT}`);
    const actions = rows[8];
    expect(actions.indexOf("Jump to latest")).toBe(9);
    expect(actions).toContain("Show details");
    expect(actions.trimEnd().endsWith("Exit REPL")).toBe(true);
    const screen = rows.join("\n");
    for (const absent of ["Retry", "still running", "unsent message"]) {
      expect(screen).not.toContain(absent);
    }
  });

  it("before the workspace opens, says Quit and nothing about live work", function* () {
    const rows = yield* drawn(
      initialState("9bcb62f0b98dfca5c945cfdff0595b48"),
      UNFINISHED,
      NARROW,
      { opening: true, retry: true, running: { round: 3, started: 0 }, unsent: true },
      5,
    );
    expect(rows[4].indexOf("Session could not be opened")).toBe(8);
    const screen = rows.join("\n");
    expect(screen).not.toContain("still running");
    expect(screen).not.toContain("unsent message");
    expect(screen).not.toContain("Exit REPL");
    expect(
      rows
        .find((row) => row.includes("Show details"))
        ?.trimEnd()
        .endsWith("Quit"),
    ).toBe(true);
  });

  it("ends a reason too long for the screen in an ellipsis, keeping the actions on it", function* () {
    const reason = Array.from({ length: 40 }, (_, at) => `clause-${at}`).join(" and ");
    const rows = yield* drawn(
      initialState("9bcb62f0b98dfca5c945cfdff0595b48"),
      reason,
      NARROW,
      { opening: false, retry: true, running: { round: 2, started: 0 }, unsent: true },
      1,
    );
    const actions = rows.findIndex((row) => row.includes("Show details"));
    expect(actions).toBe(NARROW.rows - 1);
    expect(rows[actions - 5].trimEnd().endsWith("…")).toBe(true);
    expect(rows[actions - 4].trim()).toBe("");
    expect(rows[actions - 3]).toContain("Round 2 is still running");
    expect(rows[actions - 2]).toContain("Your unsent message is kept");
    expect(rows.join("\n")).not.toContain("clause-39");
  });

  it("stands at a failed earlier point, and Jump to latest leaves it when the latest fails too", function* () {
    const opened = initialState("9bcb62f0b98dfca5c945cfdff0595b48");
    const { model, live } = refusedView(opened, "");
    const page = { opening: false, retry: true, unsent: false };
    // The earlier point is what was asked for, so the failed reading stands there.
    const attempted = reduceRepl(
      opened,
      { kind: "select-marker", marker: "position-1" },
      model,
      live,
    ).state;
    const earlier = unreadableAt(attempted, new Error(ABSENT));
    expect(earlier.route.at).toBe("position-1");
    const presenter = yield* usePresenter(NARROW);
    yield* presenter.commit(refusedView(earlier, ABSENT, NARROW, undefined, page));
    expect(presenter.grid.rows().join("\n")).toContain("This point in history could not be read");
    const focusedKey = () => {
      const node = presenter.tree.focused();
      return node === undefined ? undefined : presenter.tree.keyOf(node);
    };
    expect(focusedKey()).toBe("refusal:actions:latest");

    const chosen = yield* presenter.tree.dispatch({ kind: "key", key: "Enter" });
    if (!chosen.ok || chosen.value.outcome !== "action") {
      throw new Error("Jump to latest dispatched no action");
    }
    const latest = unreadableAt(
      reduceRepl(earlier, chosen.value.action, model, live).state,
      new Error(UNFINISHED),
    );
    expect(latest.route.at).toBeUndefined();
    yield* presenter.commit(refusedView(latest, UNFINISHED, NARROW, undefined, page));
    const screen = presenter.grid.rows().join("\n");
    expect(screen).toContain("Session history could not be read");
    expect(screen).not.toContain("Jump to latest");
    expect(focusedKey()).toBe("refusal:actions:retry");
  });

  it("says Detach REPL on an attached screen", function* () {
    const presenter = yield* usePresenter(NARROW);
    const view = refusedView(
      initialState("9bcb62f0b98dfca5c945cfdff0595b48"),
      UNFINISHED,
      NARROW,
      undefined,
      {
        opening: false,
        retry: true,
        unsent: false,
      },
    );
    yield* presenter.commit(withView(view, { detachable: true }));
    const screen = presenter.grid.rows().join("\n");
    expect(screen).toContain("Detach REPL");
    expect(screen).not.toContain("Exit REPL");
  });
});
