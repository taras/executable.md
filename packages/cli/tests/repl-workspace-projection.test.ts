import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { scoped } from "effection";
import type { ReplWorkspace } from "../src/repl/application.ts";
import { createWorkspaceProjection, ReplWorkspaceObservation } from "../src/repl/program.ts";
import { projectSidekick } from "../src/repl/sidekick/model.ts";
import { awaited } from "./support/mounted-repl.ts";
import { settledReading } from "./support/mounted-history.ts";
import { useReplPage } from "./support/repl-page.ts";
import {
  closeDrawer,
  composerHolds,
  intoComposer,
  openHistoryPositions,
  sidekickIdle,
} from "./support/screen-journeys.ts";
import { generateTypingHistory, typingReading } from "./support/typing-history.ts";

describe("command workspace projection", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/repl-workspace-projection.test.ts"));

  it("reuses committed workspace across Message edits and relinks the same draft across history", function* () {
    let frame: { message: string; workspace: ReplWorkspace | undefined } | undefined;
    yield* ReplWorkspaceObservation.set((message, workspace) => {
      frame = { message, workspace };
    });
    const latest = () => frame;
    const size = { columns: 200, rows: 52 };
    yield* scoped(function* () {
      const page = yield* useReplPage({ size, todoRefresh: "startup-only" });
      yield* generateTypingHistory(page, 3, 32, true);
      yield* intoComposer(page);
      for (const text of ["g", "gu", "gua"]) {
        const before = page.screen().index;
        const known = latest()?.workspace;
        expect(known?.work).toHaveLength(3);
        expect(known?.feedback).toHaveLength(3);
        yield* page.type(text.at(-1) ?? "");
        yield* page.until(
          "the next Message prefix",
          (row) => row.index > before && composerHolds(row, text),
        );
        yield* awaited("the committed Message frame", () => latest()?.message === text);
        expect(latest()?.workspace?.work).toBe(known?.work);
        expect(latest()?.workspace?.feedback).toBe(known?.feedback);
      }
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
      yield* page.key("Enter");
      yield* page.repl.fake.holdingTurns(1);
      yield* intoComposer(page);
      yield* page.type("retained unsent");
      yield* page.until("unsent text before admission", (row) =>
        composerHolds(row, "retained unsent"),
      );
      page.repl.fake.releaseTurn();
      yield* page.repl.fake.holdingTurns(1);
      yield* awaited(
        "the running Round linked without settling the draft",
        () =>
          latest()?.message === "retained unsent" &&
          latest()?.workspace?.work.some((work) => work.entry === "entry-4" && !work.settled) ===
            true,
      );
      page.repl.fake.releaseTurn();
      yield* page.until(
        "Round output beside the unchanged draft",
        (row) => row.shows("Workspace witness output.") && composerHolds(row, "retained unsent"),
      );
      yield* awaited(
        "the new work link",
        () =>
          latest()?.workspace?.work.some((work) => work.entry === "entry-4" && work.settled) ===
          true,
      );
      yield* page.repl.fake.holdingTurns(1);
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
      yield* awaited(
        "the new feedback link",
        () => latest()?.workspace?.feedback?.at(-1)?.entries[0]?.key === "entry-4",
      );

      yield* openHistoryPositions(page);
      yield* page.press("2 · Entry outcome recorded");
      yield* page.until("the first outcome selected", (row) => row.shows("[live]"));
      yield* closeDrawer(page);
      yield* page.until(
        "the newer link removed, with the draft intact",
        (row) =>
          !row.shows("Round 4 result sent to Sidekick") &&
          composerHolds(row, "retained unsent text"),
      );
      yield* awaited("the historical workspace", () => latest()?.workspace?.work.length === 1);
      expect(latest()?.workspace?.feedback?.at(-1)?.entries).toEqual([]);

      yield* page.press("[live]");
      yield* page.until(
        "the live link restored, with the draft intact",
        (row) =>
          !row.shows("[live]") &&
          row.shows("Round 4 result sent to Sidekick") &&
          composerHolds(row, "retained unsent text"),
      );
      yield* awaited(
        "the live workspace",
        () => latest()?.workspace?.feedback?.at(-1)?.entries[0]?.key === "entry-4",
      );
    });
    const fresh = yield* useReplPage({ size, todoRefresh: "startup-only" });
    yield* fresh.until("the new command has no messages", (row) => row.shows("No messages yet."));
    yield* awaited(
      "an empty workspace in the new command",
      () => latest()?.workspace?.work.length === 0,
    );
    expect(latest()?.workspace?.feedback).toEqual([]);
  });

  it("does not preserve the prior slot through live or held projections", function* () {
    const page = yield* useReplPage();
    yield* generateTypingHistory(page, 1, 32, true);
    const read = yield* settledReading(page.repl);
    const sidekick = projectSidekick(read.chat);
    if (!sidekick.ok) {
      throw sidekick.error;
    }
    const stable: ReturnType<typeof typingReading> = {
      ...typingReading(read),
      immutableChat: true,
      feedback: sidekick.value.feedback,
    };
    const project = createWorkspaceProjection();
    const first = project(read.model, stable, undefined, true);
    expect(first.work).toHaveLength(1);
    expect(first.feedback).toHaveLength(1);
    expect(project(read.model, stable, undefined, true)).toBe(first);

    const live = project(read.model, { ...stable, immutableChat: undefined }, undefined, true);
    expect(live).toEqual(first);
    const afterLive = project(read.model, stable, undefined, true);
    expect(afterLive).not.toBe(first);

    const held: NonNullable<ReplWorkspace["queueHeld"]> = {
      kind: "stopped",
      reason: "Held · Sidekick stopped",
    };
    expect(project(read.model, stable, { pending: [], held }, true).queueHeld).toEqual(held);
    const afterHold = project(read.model, stable, undefined, true);
    expect(afterHold).not.toBe(afterLive);
    expect(afterHold).toEqual(first);
    expect(createWorkspaceProjection()(read.model, stable, undefined, true)).not.toBe(afterHold);
  });
});
