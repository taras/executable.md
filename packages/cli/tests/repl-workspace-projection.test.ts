import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
import { decodeLocation, encodeLocation } from "../src/repl/route.ts";
import { awaited, mountedReading, useMountedHost } from "./support/mounted-repl.ts";
import { readsHistoryPosition, useReplPage } from "./support/repl-page.ts";
import type { ScreenReading } from "./support/repl-page.ts";
import {
  chooseInlineRound,
  composerHolds,
  intoComposer,
  liveLabel,
  pressLive,
  sidekickIdle,
} from "./support/screen-journeys.ts";
import { generateTypingHistory } from "./support/typing-history.ts";

const SIZE = { columns: 200, rows: 52 };

/** Round 4's work link and its feedback, which only a reading holding Round 4 shows. */
function newerLinks(row: ScreenReading): boolean {
  return row.shows("Round 4 · ✓ completed") && row.shows("Round 4 result sent to Sidekick");
}

function newerLinksGone(row: ScreenReading): boolean {
  return !row.shows("Round 4 result sent to Sidekick") && !row.shows("Round 4 · ✓ completed");
}

describe("Sidekick work links while editing Message", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/repl-workspace-projection.test.ts"));

  it("follows new work and the selected history without losing unsent text", function* () {
    const host = yield* useMountedHost({ todoRefresh: "startup-only" });
    const saved = yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: SIZE, pagedHistory: true });
      yield* generateTypingHistory(page, 3, 32, true);
      page.repl.fake.script({
        held: true,
        reply: [
          '<Let as="code" select="code">',
          "````xmd",
          '<Session name="planner"><Prompt text="workspace witness" /></Session>',
          "<Output>Workspace witness output.</Output>",
          "````",
          "</Let>",
          "<REPL.EntryInput>{code}</REPL.EntryInput><REPL.Submit /><Output>Workspace submitted.</Output>",
        ].join("\n"),
      });
      page.repl.fake.script({ held: true, reply: "Entry prompt completed." });
      page.repl.fake.script({ held: true, reply: "<Output>Workspace witness settled.</Output>" });
      yield* intoComposer(page);
      yield* page.type("Run another Round");
      yield* page.until("the request in Message", (row) => composerHolds(row, "Run another Round"));
      yield* page.key("Enter");
      yield* page.repl.fake.holdingTurns(1);
      yield* intoComposer(page);
      yield* page.type("retained unsent");
      yield* page.until("unsent text before admission", (row) =>
        composerHolds(row, "retained unsent"),
      );

      page.repl.fake.releaseTurn();
      yield* page.repl.fake.holdingTurns(1);
      yield* page.until(
        "the new running Round beside the unchanged draft",
        (row) => row.shows("Round 4 · ● running") && composerHolds(row, "retained unsent"),
      );
      page.repl.fake.releaseTurn();
      yield* page.repl.fake.holdingTurns(1);
      yield* page.until(
        "the completed work link beside the unchanged draft",
        (row) =>
          row.shows("Round 4 · ✓ completed") &&
          row.shows("Workspace witness output.") &&
          composerHolds(row, "retained unsent"),
      );

      yield* intoComposer(page);
      yield* page.type(" text");
      yield* page.until("draft extended during feedback", (row) =>
        composerHolds(row, "retained unsent text"),
      );
      page.repl.fake.releaseTurn();
      yield* page.until(
        "Round feedback beside the unchanged draft",
        (row) =>
          row.shows("Workspace witness settled.") &&
          row.shows("Round 4 result sent to Sidekick") &&
          composerHolds(row, "retained unsent text") &&
          sidekickIdle(row),
      );

      // An older Round read from History stays a live reading: the unsent text
      // stays, and Live returns to the newest Round with it.
      const asked = host.fake.prompts.length;
      yield* chooseInlineRound(page, 1);
      expect(readsHistoryPosition(page.screen())).toBe(false);
      expect(composerHolds(page.screen(), "retained unsent text")).toBe(true);
      yield* pressLive(page);
      yield* page.until(
        "the newest Round again, with the draft intact",
        (row) =>
          !readsHistoryPosition(row) &&
          newerLinks(row) &&
          composerHolds(row, "retained unsent text"),
      );

      const { model } = yield* mountedReading(page.repl);
      const first = model.entries[0];
      const outcome = first?.checkpoints.findLast((one) => one.kind === "terminal");
      if (first === undefined || outcome === undefined) {
        throw new Error("the first Round retained no outcome position");
      }
      page.repl.terminal.end();
      yield* awaited("the command never returned", () => page.repl.outcome() !== undefined);
      const ended = page.repl.outcome();
      if (ended === undefined || !ended.ok) {
        throw ended?.error ?? new Error("the command returned no outcome");
      }
      expect(host.fake.prompts).toHaveLength(asked);
      return { asked, location: ended.value.location, entry: first.key, marker: outcome.marker };
    });

    // The first Round's outcome, reopened from its saved exact position: a
    // prefix that holds no later Round shows no later work link.
    const route = decodeLocation(saved.location);
    if (!route.ok) {
      throw route.error;
    }
    const page = yield* useReplPage({
      host,
      size: SIZE,
      pagedHistory: true,
      location: encodeLocation({
        ...route.value,
        scopes: [saved.entry],
        at: saved.marker,
        inspect: true,
      }),
    });
    yield* page.until(
      "the first outcome read without the newer links",
      (row) =>
        readsHistoryPosition(row) &&
        liveLabel(row) !== undefined &&
        newerLinksGone(row) &&
        composerHolds(row, "retained unsent text"),
    );

    yield* pressLive(page);
    yield* page.until(
      "the live links restored",
      (row) => !readsHistoryPosition(row) && newerLinks(row),
    );
    expect(host.fake.prompts).toHaveLength(saved.asked);
  });
});
