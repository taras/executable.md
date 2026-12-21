import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { readsHistoryPosition, useReplPage } from "./support/repl-page.ts";
import {
  closeDrawer,
  composerHolds,
  intoComposer,
  openHistoryPositions,
  sidekickIdle,
} from "./support/screen-journeys.ts";
import { generateTypingHistory } from "./support/typing-history.ts";

describe("Sidekick work links while editing Message", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/repl-workspace-projection.test.ts"));

  it("follows new work and the selected history without losing unsent text", function* () {
    const page = yield* useReplPage({
      size: { columns: 200, rows: 52 },
      todoRefresh: "startup-only",
      pagedHistory: true,
    });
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

    yield* openHistoryPositions(page);
    yield* page.press("2 · Entry outcome recorded");
    yield* page.until("the first outcome selected", (row) => row.shows("[live]"));
    yield* closeDrawer(page);
    yield* page.until(
      "the newer link removed, with the draft intact",
      (row) =>
        !row.shows("Round 4 result sent to Sidekick") &&
        !row.shows("Round 4 · ✓ completed") &&
        composerHolds(row, "retained unsent text"),
    );

    yield* page.press("[live]");
    yield* page.until(
      "the live links restored, with the draft intact",
      (row) =>
        !readsHistoryPosition(row) &&
        row.shows("Round 4 · ✓ completed") &&
        row.shows("Round 4 result sent to Sidekick") &&
        composerHolds(row, "retained unsent text"),
    );
  });
});
