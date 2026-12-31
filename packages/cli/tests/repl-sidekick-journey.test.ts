import { captureReplEntry } from "./fixtures/repl/failure-journal.ts";
import { Plugin } from "@executablemd/core/api";
import type { ReplPluginInstallation } from "../api.ts";
import { createDurableOperation } from "@executablemd/durable-streams";
import type { Contributions } from "./fixtures/repl/contributed-plugin.ts";
import { usePluginProgram } from "./support/plugin-program.ts";
import { contributedPlugin } from "./fixtures/repl/contributed-plugin.ts";
import { SidekickOwnerError } from "../src/repl/sidekick/owner.ts";
/**
 * Tier R5 — a message, a turn, and the reply that runs (#883, J1/J4/J10).
 *
 * Everything below the terminal is real: a temporary repository on disk, the
 * paired history this CLI publishes, the profile this command assembles, a real
 * `ReplSession` owning the entry task, the canonical conversation Core opens
 * over this history's own sequence, and the response ceiling `profile.ts`
 * builds. What is scripted is the provider — one `FakeAcp` standing where the
 * agent process would be — because the thing under test is the plumbing a reply
 * crosses, not what a model would say.
 *
 * Two kinds of row live here. Some drive the Sidekick owner directly, with the
 * loop's own state beside it, because what they are about is the plumbing one
 * reply crosses. The rest drive the real mounted command — its terminal, its
 * Sidekick pane and the draft a person types in — because what they are about
 * is what somebody actually does and reads.
 */

import { readFile, writeFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { scoped } from "effection";
import { z } from "zod";
import { ensureDir, writeTextFile, readTextFile, rm, exists } from "@effectionx/fs";
import { API, cwd, useHostFiles, Permissions } from "@executablemd/runtime";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { readGuideChapter } from "../src/repl/sidekick/guide.ts";
import { pairedLocation } from "../src/repl/sidekick/history.ts";
import { encodeLocation } from "../src/repl/route.ts";
import { initialState } from "../src/repl/application.ts";

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import {
  allSettled,
  ensure,
  Ok,
  sleep,
  spawn,
  suspend,
  until,
  useScope,
  withResolvers,
} from "effection";
import type { Operation, Result } from "effection";

import { InMemoryStream } from "@executablemd/durable-streams";
import {
  Component,
  DocumentOutput,
  Elicitation,
  Execution,
  INLINE_SOURCE_PATH,
  env,
  formatSource,
  useNormalizedOutput,
} from "@executablemd/core";
import { openReplSession } from "../src/repl/session.ts";
import { Markdown, sourceDigest, previewGeneratedXmdRoot } from "@executablemd/core/host";
import { projectSidekick } from "../src/repl/sidekick/model.ts";
import type { SidekickReading } from "../src/repl/sidekick/model.ts";
import { sidekickChatLines, type ReplSidekickChatRow } from "../src/repl/application.ts";
import {
  createSidekickRowProjection,
  sidekickChatRows,
  sidekickTurnRows,
} from "../src/repl/program.ts";
import { designatedResults } from "../src/repl/sidekick/feedback.ts";
import { rootReads } from "../src/repl/sidekick/requests.ts";
import { ReplClock } from "../src/repl/frame.ts";
import { ReplHost } from "../src/repl/host.ts";
import { useSidekickOwner } from "../src/repl/sidekick/owner.ts";
import type {
  SidekickLiveTurn,
  SidekickOwner,
  SidekickPreview,
  SidekickTurn,
} from "../src/repl/sidekick/owner.ts";
import type { PairedChatStorage } from "../src/repl/sidekick/repository.ts";
import type { SidekickRecord } from "../src/repl/sidekick/history.ts";
import type { SubmitReceipt } from "../src/repl/sidekick/controls.ts";
import { AGENT, records, useHarness } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import type { Harness } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import {
  BALLOT_REPLY,
  BALLOT_REQUEST,
  FAILED_ENTRY,
  PROMPT_REPLIES,
  SETTLED_ENTRY,
  STOP_REASON,
} from "./fixtures/repl/issue-932/history.ts";
import {
  appendGate,
  awaitedFact,
  awaited,
  MOUNTED_AGENT,
  useMountedHost,
  mountedExecution,
} from "./support/mounted-repl.ts";
import { settledReading } from "./support/mounted-history.ts";
import type { MountedRepl } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage, ScreenReading } from "./support/repl-page.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import {
  closeDrawer,
  COMPOSER_VALUE,
  composerAt,
  composerHolds,
  composerShown,
  DRAFT_VALUE,
  draftHolds,
  draftOpen,
  draftShows,
  draftText,
  ENQUEUE,
  entrySettles,
  intoComposer,
  intoDraft,
  LOOP,
  paneLines,
  pasteDraft,
  RAIL,
  railMark,
  ROUND_RUNNING,
  saidByPerson,
  saidBySidekick,
  SEND,
  sendMessage,
  SIDEKICK,
  SIDEKICK_PANE,
  sidekickIdle,
  sidekickShows,
  sidekickStopShown,
  STOP,
  TRAY_CONTROLS,
  trayFound,
  typed,
  unwrapped,
  newestNumber,
} from "./support/screen-journeys.ts";
import { openTab } from "./support/focused-control.ts";

const OWNER = "packages/cli/tests/repl-sidekick-journey.test.ts";

/**
 * The orientation an older build left on a conversation it completed a turn of.
 *
 * Text that turn's canonical input genuinely held — the bootstrap's own first
 * sentence, the index's own heading, the surface's own opening — so the record
 * is consistent with the turn it names and its delivery is established. Only
 * the index digest differs, which is what a newer build has to notice.
 */
function olderOrientation(
  conversation: string,
  versions: Readonly<Record<string, string>>,
): SidekickRecord {
  return {
    kind: "reference",
    conversation,
    turn: 1,
    bootstrap: "You are Sidekick for this shared REPL.",
    index: "Guides you can read (each returns its chapter to you as feedback):",
    surface: "Controls you may write in a reply",
    versions: { ...versions, index: "0".repeat(64) },
  };
}

/** The one response a history attributes to this canonical turn, by its own name. */
function responseFor(all: readonly SidekickRecord[], turn: number): string {
  const named = all.flatMap((one) =>
    one.kind === "response" && one.turn === turn ? [one.response] : [],
  );
  expect(named).toHaveLength(1);
  return named[0]!;
}

describe("Tier R5 — one message becomes one turn, and its reply runs", () => {
  it("R5: the first turn of a conversation carries the orientation it needs", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>Ready when you are.</Output>\n" });

    const answered = yield* held.owner.message("help me write an entry");
    if (!answered.ok) {
      throw answered.error;
    }

    // One turn, and exactly one: the orientation travels with the message
    // rather than as a turn of its own.
    expect(held.fake.prompts).toHaveLength(1);
    const sent = held.fake.prompts[0] ?? "";
    // The bootstrap, as shipped. Its own first sentence, so a row cannot pass
    // on a paraphrase.
    expect(sent).toContain("You are Sidekick for this shared REPL.");
    // The derived guide index, with the exact invocation to ask with.
    expect(sent).toContain("<Guide.Entries />");
    // The compact surface, derived from the ceiling this response is admitted
    // under — so a reply is told about the controls it actually has.
    expect(sent).toContain("<REPL.Submit /> — write.");
    // The draft as it stands, and the person's request last.
    expect(sent).toContain("The shared entry draft is empty.");
    expect(sent).toContain("help me write an entry");

    // Only the root's Output reaches the person.
    expect(answered.value.hasOutput).toBe(true);
    expect(answered.value.output).toContain("Ready when you are.");

    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    expect(reading.value.chat.map((item) => item.kind)).toEqual(["person", "reply"]);
    expect(reading.value.active).toBe(answered.value.conversation);
    // The reply asked for nothing and failed at nothing, so there is nothing to
    // send back and no turn spent sending it: the next move is the person's.
    expect(
      (yield* records(held.execution)).filter(
        (record) => (record as { kind: string }).kind === "feedback",
      ),
    ).toHaveLength(0);
    // What that turn was given is retained as a fact about the turn, with a
    // digest of exactly the bytes delivered.
    const reference = (yield* records(held.execution)).find(
      (record) => (record as { kind: string }).kind === "reference",
    ) as { turn: number; bootstrap: string; versions: Record<string, string> } | undefined;
    expect(reference?.turn).toBe(1);
    expect(reference?.bootstrap).toContain("You are Sidekick for this shared REPL.");
    expect(Object.keys(reference?.versions ?? {}).sort()).toEqual([
      "bootstrap",
      "index",
      "surface",
    ]);
  });

  it("R5: the next turn of the same conversation is not oriented again", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>First.</Output>\n" });
    held.fake.script({ reply: "<Output>Second.</Output>\n" });

    const first = yield* held.owner.message("one");
    if (!first.ok) {
      throw first.error;
    }
    const second = yield* held.owner.message("two");
    if (!second.ok) {
      throw second.error;
    }

    expect(held.fake.prompts).toHaveLength(2);
    const sent = held.fake.prompts[1] ?? "";
    // The agent has been told once. Repeating it would spend the context window
    // restating what is already in it.
    expect(sent).not.toContain("You are Sidekick for this shared REPL.");
    expect(sent).not.toContain("<Guide.Entries />");
    // The draft still travels, because it is the piece that changes.
    expect(sent).toContain("The shared entry draft is empty.");
    expect(sent).toContain("The person says:\n\ntwo");

    // One conversation, two turns, one orientation.
    expect(second.value.conversation).toBe(first.value.conversation);
    expect(second.value.turn).toBe(2);
    expect(
      (yield* records(held.execution)).filter(
        (record) => (record as { kind: string }).kind === "reference",
      ),
    ).toHaveLength(1);
  });

  /**
   * A conversation an older build oriented, reopened by this one.
   *
   * The shape the refresh exists for: a real completed turn, a reference record
   * consistent with it whose index digest has moved, and a fresh owner over the
   * file as the repository reads it back.
   */
  function* reopenedAfterOlderBuild(held: Harness): Operation<{
    readonly owner: SidekickOwner;
    readonly chat: PairedChatStorage;
    readonly conversation: string;
    readonly versions: Readonly<Record<string, string>>;
  }> {
    held.fake.script({ reply: "<Output>First.</Output>\n" });
    const first = yield* held.owner.message("one");
    if (!first.ok) {
      throw first.error;
    }
    const delivered = (yield* records(held.execution)).find(
      (record) => (record as { kind: string }).kind === "reference",
    ) as { versions: Record<string, string> } | undefined;
    if (delivered === undefined) {
      throw new Error("the first turn recorded no orientation");
    }
    const chat = held.execution.chat as PairedChatStorage;
    yield* chat.writer.append(olderOrientation(first.value.conversation, delivered.versions));

    const cold = yield* held.repository.open(held.execution.id);
    const reopenedChat = cold.chat as PairedChatStorage;
    const owner = yield* useSidekickOwner({
      // The same production assembly the first process used. A reopening built
      // with a different one would be a different configuration, which is a
      // refusal rather than a continuation.
      assembly: held.profile.sidekickAssembly,
      workspace: held.workspace,
      chat: reopenedChat,
      // deno-lint-ignore require-yield
      *establish(): Operation<Result<PairedChatStorage>> {
        return Ok(reopenedChat);
      },
      root: {
        ...rootReads(held.session, held.profile),
        // deno-lint-ignore require-yield
        *fill(): Operation<Result<void>> {
          throw new Error("these rows fill no draft");
        },
      },
      // deno-lint-ignore require-yield
      *submit(): Operation<Result<SubmitReceipt>> {
        throw new Error("these rows submit nothing");
      },
      revision: () => 0,
      // deno-lint-ignore require-yield
      *acknowledge(): Operation<void> {
        // These rows hold their own state directly rather than through the
        // screen's loop, so a saved message needs nothing applied for it.
      },
      draft: () => "",
    });
    return {
      owner,
      chat: reopenedChat,
      conversation: first.value.conversation,
      versions: delivered.versions,
    };
  }

  /** Whether one turn's text carried this build's orientation. */
  function oriented(sent: string): boolean {
    return sent.includes("You are Sidekick for this shared REPL.");
  }

  it("R5: a refresh whose turn failed is owed again by the next message", function* () {
    const held = yield* useHarness();
    const reopened = yield* reopenedAfterOlderBuild(held);

    // The refresh turn does not finish. Its reference record is written — the
    // intent precedes the work, as every other intent does — and it establishes
    // nothing, because nothing carried it.
    held.fake.script({ reply: "<Output>Second.</Output>\n", stopReason: "max_tokens" });
    const failed = yield* reopened.owner.message("two");
    if (!failed.ok) {
      throw failed.error;
    }
    expect(failed.value.failure).toContain("max_tokens");
    expect(oriented(held.fake.prompts[1] ?? "")).toBe(true);

    // So the next explicit message still owes it. A record of this host's own
    // is not evidence the agent was told anything.
    held.fake.script({ reply: "<Output>Third.</Output>\n" });
    const retried = yield* reopened.owner.message("three");
    if (!retried.ok) {
      throw retried.error;
    }
    expect(oriented(held.fake.prompts[2] ?? "")).toBe(true);
    expect(retried.value.output).toContain("Third.");

    // That one completed and carried it, so it is established — and the message
    // after it carries none.
    held.fake.script({ reply: "<Output>Fourth.</Output>\n" });
    const after = yield* reopened.owner.message("four");
    if (!after.ok) {
      throw after.error;
    }
    expect(oriented(held.fake.prompts[3] ?? "")).toBe(false);
    // Three proposals, one per turn that was offered it; two of them delivered
    // nothing, and the history says which without being asked twice.
    const reading = reopened.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    expect(reading.value.conversations[0]?.oriented).toEqual(reopened.versions);
  });

  it("R5: control — a refresh whose turn completed is not offered again", function* () {
    const held = yield* useHarness();
    const reopened = yield* reopenedAfterOlderBuild(held);

    held.fake.script({ reply: "<Output>Second.</Output>\n" });
    const second = yield* reopened.owner.message("two");
    if (!second.ok) {
      throw second.error;
    }
    expect(oriented(held.fake.prompts[1] ?? "")).toBe(true);

    held.fake.script({ reply: "<Output>Third.</Output>\n" });
    const third = yield* reopened.owner.message("three");
    if (!third.ok) {
      throw third.error;
    }
    expect(oriented(held.fake.prompts[2] ?? "")).toBe(false);
    expect(third.value.output).toContain("Third.");
  });

  it("R5: a reference naming a turn that carried something else establishes nothing", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>First.</Output>\n" });
    const first = yield* held.owner.message("one");
    if (!first.ok) {
      throw first.error;
    }
    const delivered = (yield* records(held.execution)).find(
      (record) => (record as { kind: string }).kind === "reference",
    ) as { versions: Record<string, string> } | undefined;
    if (delivered === undefined) {
      throw new Error("the first turn recorded no orientation");
    }
    const chat = held.execution.chat as PairedChatStorage;
    // An older build's orientation, consistent with the turn that carried it,
    // whose index digest has since moved.
    yield* chat.writer.append(olderOrientation(first.value.conversation, delivered.versions));
    // And a record naming that same completed turn with *today's* versions and
    // text that turn never carried. An ordinal plus a completion is not
    // delivery: this one describes a turn that was sent something else, and
    // crediting it would establish an orientation nobody was ever given.
    yield* chat.writer.append({
      kind: "reference",
      conversation: first.value.conversation,
      turn: 1,
      bootstrap: "text no turn of this conversation was sent",
      index: "nor this",
      surface: "nor this either",
      versions: delivered.versions,
    });

    const cold = yield* held.repository.open(held.execution.id);
    const reopenedChat = cold.chat as PairedChatStorage;
    const reopened = yield* useSidekickOwner({
      assembly: held.profile.sidekickAssembly,
      workspace: held.workspace,
      chat: reopenedChat,
      // deno-lint-ignore require-yield
      *establish(): Operation<Result<PairedChatStorage>> {
        return Ok(reopenedChat);
      },
      root: {
        ...rootReads(held.session, held.profile),
        // deno-lint-ignore require-yield
        *fill(): Operation<Result<void>> {
          throw new Error("this row fills no draft");
        },
      },
      // deno-lint-ignore require-yield
      *submit(): Operation<Result<SubmitReceipt>> {
        throw new Error("this row submits nothing");
      },
      revision: () => 0,
      // deno-lint-ignore require-yield
      *acknowledge(): Operation<void> {
        // These rows hold their own state directly rather than through the
        // screen's loop, so a saved message needs nothing applied for it.
      },
      draft: () => "",
    });

    // So what stands is the older build's, and the orientation is still owed.
    const reading = reopened.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    expect(reading.value.conversations[0]?.oriented).not.toEqual(delivered.versions);
    held.fake.script({ reply: "<Output>Second.</Output>\n" });
    const second = yield* reopened.message("two");
    if (!second.ok) {
      throw second.error;
    }
    expect(oriented(held.fake.prompts[1] ?? "")).toBe(true);
  });

  it("R5: an orientation a newer build would give differently is refreshed once", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>First.</Output>\n" });

    const first = yield* held.owner.message("one");
    if (!first.ok) {
      throw first.error;
    }
    const delivered = (yield* records(held.execution)).find(
      (record) => (record as { kind: string }).kind === "reference",
    ) as { versions: Record<string, string> } | undefined;
    if (delivered === undefined) {
      throw new Error("the first turn recorded no orientation");
    }

    // What an *older* build left behind: the same conversation, oriented with an
    // index digest that no longer matches. Written directly because that is the
    // only way this history comes about — the assets and the admitted ceiling
    // are fixed for the life of one run, so nothing inside a single process can
    // move them, and the case only exists across a reopen by a newer build.
    //
    // Consistent with the turn it names, which is what makes it a record an
    // older build would have written rather than a shape nothing produces: its
    // text is text that turn's canonical input actually carried, so delivery is
    // established for it, and only the index *digest* has moved.
    const chat = held.execution.chat as PairedChatStorage;
    yield* chat.writer.append(olderOrientation(first.value.conversation, delivered.versions));

    // Reopened, as that newer build does.
    const cold = yield* held.repository.open(held.execution.id);
    const reopenedChat = cold.chat as PairedChatStorage;
    const reopened = yield* useSidekickOwner({
      assembly: held.profile.sidekickAssembly,
      workspace: held.workspace,
      chat: reopenedChat,
      // deno-lint-ignore require-yield
      *establish(): Operation<Result<PairedChatStorage>> {
        return Ok(reopenedChat);
      },
      root: {
        ...rootReads(held.session, held.profile),
        // deno-lint-ignore require-yield
        *fill(): Operation<Result<void>> {
          throw new Error("this row filled no draft");
        },
      },
      // deno-lint-ignore require-yield
      *submit(): Operation<Result<SubmitReceipt>> {
        throw new Error("this row submitted nothing");
      },
      revision: () => 0,
      // deno-lint-ignore require-yield
      *acknowledge(): Operation<void> {
        // These rows hold their own state directly rather than through the
        // screen's loop, so a saved message needs nothing applied for it.
      },
      draft: () => "",
    });

    held.fake.script({ reply: "<Output>Second.</Output>\n" });
    const second = yield* reopened.message("two");
    if (!second.ok) {
      throw second.error;
    }

    const sent = held.fake.prompts[1] ?? "";
    // Re-oriented in that same conversation, before its next explicit turn:
    // the bootstrap, the derived index and the compact surface, as this build
    // gives them.
    expect(sent).toContain("You are Sidekick for this shared REPL.");
    expect(sent).toContain("<Guide.Entries />");
    expect(sent).toContain("<REPL.Submit /> — write.");
    // Chapter bodies stay on demand: a refresh re-orients, it does not deliver
    // the teaching.
    expect(sent).not.toContain("## Applies to");
    // And what it carried is retained as that turn's own orientation, with the
    // versions this build actually gave. Read through the reopened writer,
    // because that is the one this process appends with — the first owner's
    // copy knows only what it wrote itself.
    const references = (yield* reopenedChat.writer.readAll()).filter(
      (record) => record.kind === "reference",
    );
    expect(references).toHaveLength(3);
    expect(references[2]).toMatchObject({ versions: delivered.versions });

    // Once, not on every turn after. The orientation matches now, so a third
    // message carries none of it again.
    held.fake.script({ reply: "<Output>Third.</Output>\n" });
    const third = yield* reopened.message("three");
    if (!third.ok) {
      throw third.error;
    }
    expect(held.fake.prompts[2] ?? "").not.toContain("You are Sidekick for this shared REPL.");
    expect(
      (yield* reopenedChat.writer.readAll()).filter((record) => record.kind === "reference"),
    ).toHaveLength(3);
  });

  it("R5: a reply that prepares and submits an entry does both, for real", function* () {
    const held = yield* useHarness();
    // The accepted passive-capture pattern, through the real ceiling.
    held.fake.script({
      reply: [
        '<Let as="code" select="code">',
        "````xmd",
        "```js eval",
        'const greeting = "Hello from the reply.";',
        "```",
        "",
        "<Output>{greeting}</Output>",
        "````",
        "</Let>",
        "<REPL.EntryInput>{code}</REPL.EntryInput>",
        "<REPL.Submit />",
        "<Output>Submitted it.</Output>",
        "",
      ].join("\n"),
    });
    // Both writes are designated, so this message takes a second turn: the
    // reply is told what its fill and its submission did.
    held.fake.script({ reply: "<Output>Thanks for the receipt.</Output>\n" });

    const answered = yield* held.owner.message("run a greeting");
    if (!answered.ok) {
      throw answered.error;
    }
    expect(answered.value.failure).toBe(undefined);
    expect(answered.value.output).toContain("Thanks for the receipt.");

    // The entry really ran, from exactly the captured source — literally, with
    // the executable fence intact rather than evaluated by the reply.
    const [entry] = held.session.model.entries;
    expect(entry?.key).toBe("entry-1");
    expect(entry?.source).toContain("```js eval");
    expect(entry?.source).toContain("Hello from the reply.");
    expect(entry?.terminal?.output).toContain("Hello from the reply.");
    // And the draft that became it is finished, which is what an admission
    // does to the revision it admitted.
    expect(held.state().draft).toBe("");

    // The controls are recorded in the order the reply admitted them, each with
    // its intent before its outcome.
    const held_records = yield* records(held.execution);
    const controls = held_records
      .filter((record) => (record as { kind: string }).kind === "control")
      .map((record) => (record as { component: string }).component);
    expect(controls).toEqual(["REPL.EntryInput", "REPL.Submit"]);
    expect(
      held_records.filter((record) => (record as { kind: string }).kind === "control-outcome"),
    ).toHaveLength(2);
    // Submit feedback carries the receipt.
    expect(held.fake.prompts).toHaveLength(2);
    const delivered = held.fake.prompts[1] ?? "";
    expect(delivered).toContain("## REPL.EntryInput");
    expect(delivered).toContain("Entry input updated.");
    expect(delivered).toContain("## REPL.Submit");
    expect(delivered).toContain("Entry entry-1 completed.");
    expect(delivered).toContain("Read what it printed with <REPL.Entry.Output entry={1} />.");
    expect(delivered.indexOf("## REPL.EntryInput")).toBeLessThan(
      delivered.indexOf("## REPL.Submit"),
    );
    // The receipt names the entry and the read to follow, and carries no body:
    // a reply that wants the output asks for it, with its own bounds.
    expect(delivered).not.toContain("Hello from the reply.");
    expect(delivered).not.toContain("## Execution output");
    expect(delivered).toContain(
      `Output length: ${[...(entry?.terminal?.output ?? "")].length} Unicode code points.`,
    );
    expect(delivered).not.toContain("```js eval");
    // And one entry ran, not two: being told about a submission is not
    // submitting again.
    expect(held.session.model.entries).toHaveLength(1);
  });

  it("feeds back one requested window and consumes the receipt and window as JSON data", function* () {
    let time = 10;
    yield* ReplClock.around({
      *now() {
        return time;
      },
    });
    const held = yield* useHarness(undefined, {
      entryInstallation: {
        *install() {
          yield* Execution.around({
            *document([request], next) {
              const result = yield* next(request);
              time = 10.25;
              return result;
            },
          });
        },
      },
    });
    const beginning = "BEGIN🙂e\u0301";
    const text = beginning + "🙂".repeat(17000) + "TAIL-MARKER";
    const limit = 16384;
    const selected = [...text].slice(0, limit).join("");
    held.fake.script({
      reply: followSubmission(`<Output>${text}</Output>`).replace(
        "<REPL.Submit />",
        [
          '<REPL.Submit as="receipt" />',
          `<REPL.Entry.Output offset={0} limit={${limit}} as="window" />`,
          "<Output><Json value={{receipt, window}} /></Output>",
        ].join("\n"),
      ),
    });
    held.fake.script({ reply: "<Output>Done.</Output>" });
    const answer = yield* held.owner.message("run the entry and read its beginning");
    if (!answer.ok) {
      throw answer.error;
    }
    const saved = yield* records(held.execution);
    const response = saved.find((record) => record.kind === "response");
    expect(response?.kind).toBe("response");
    if (response?.kind !== "response") {
      throw new Error("Expected a saved response.");
    }
    const consumed = JSON.parse(response.output);
    expect(consumed.receipt).toEqual({
      entry: "entry-1",
      status: "completed",
      durationSeconds: 0.25,
      outputLength: [...text].length,
      read: "<REPL.Entry.Output entry={1} />",
    });
    expect(consumed.window).toMatchObject({
      entry: 1,
      status: "completed",
      offset: 0,
      length: consumed.receipt.outputLength,
      limit,
      text: selected,
    });
    const feedback = held.fake.prompts[1] ?? "";
    expect(feedback).toContain("Duration: 0.250 seconds.");
    expect(feedback).toContain(`Output length: ${consumed.window.length} Unicode code points.`);
    expect(feedback.split(beginning)).toHaveLength(2);
    expect(feedback).not.toContain("TAIL-MARKER");
    expect(feedback).not.toContain("## Execution output");
    expect(held.session.model.entries).toHaveLength(1);
  });

  it("reports zero length and reads an older status-only outcome without inventing metrics", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: followSubmission("<Output></Output>") });
    held.fake.script({ reply: "<Output>Done.</Output>" });
    const answer = yield* held.owner.message("run the empty output entry");
    if (!answer.ok) {
      throw answer.error;
    }
    expect(held.fake.prompts[1]).toContain("Output length: 0 Unicode code points.");

    const saved = yield* records(held.execution);
    const submit = saved.find((record) => record.kind === "control" && record.submit !== undefined);
    if (submit?.kind !== "control") {
      throw new Error("Expected a saved Submit intent.");
    }
    const old = saved.map((record) =>
      record.kind === "control-outcome" &&
      record.conversation === submit.conversation &&
      record.response === submit.response &&
      record.order === submit.order
        ? { ...record, observed: "completed" }
        : record,
    );
    expect((yield* projected(old)).submits[0]?.admitted).toBe(true);
    expect(
      designatedResults(old, submit).find((result) => result.component === "REPL.Submit"),
    ).toMatchObject({
      kind: "answered",
      text: "Entry entry-1 completed.\nRead what it printed with <REPL.Entry.Output entry={1} />.",
    });
  });

  it("R5: a turn the provider did not finish is an incomplete attempt, not a reply", function* () {
    const held = yield* useHarness();
    // A turn that streams a complete-looking response and then settles as
    // failed. Nothing in it may run: it is source nobody finished writing.
    held.fake.script({
      reply: "<REPL.EntryInput>never</REPL.EntryInput>\n",
      stopReason: "max_tokens",
    });
    held.fake.script({ reply: "<Output>Retried.</Output>\n" });

    const answered = yield* held.owner.message("do something");
    if (!answered.ok) {
      throw answered.error;
    }
    expect(answered.value.failure).not.toBe(undefined);
    expect(answered.value.hasOutput).toBe(false);
    // No control ran, so the draft is untouched.
    expect(held.state().draft).toBe("");
    const written = yield* records(held.execution);
    expect(
      written.filter((record) => (record as { kind: string }).kind === "control"),
    ).toHaveLength(0);
    // And nothing claims an admitted response. A `response` record is the
    // outcome of a completed turn, and this turn did not complete — one written
    // here would make the history unreadable, which is the strongest possible
    // reason not to write it.
    expect(
      written.filter((record) => (record as { kind: string }).kind === "response"),
    ).toHaveLength(0);

    // The history is still readable, and the attempt is in the chat as what it
    // is: the canonical record's own text and its own reason.
    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    expect(reading.value.chat.map((item) => item.kind)).toEqual(["person", "incomplete"]);
    expect(reading.value.chat[1]).toMatchObject({
      kind: "incomplete",
      turn: 1,
      text: "<REPL.EntryInput>never</REPL.EntryInput>\n",
    });
    expect((reading.value.chat[1] as { failure: string }).failure).toContain("max_tokens");

    // Reopened cold, the same history reads the same way — so a failed turn
    // blocks nothing a later process wants to do.
    const cold = yield* held.repository.open(held.execution.id);
    const projected = projectSidekick(yield* (cold.chat as PairedChatStorage).writer.readAll());
    if (!projected.ok) {
      throw projected.error;
    }
    expect(projected.value.chat.map((item) => item.kind)).toEqual(["person", "incomplete"]);

    // And the conversation continues at its next canonical ordinal: the failed
    // attempt took ordinal 1 and established no completed response.
    const retry = yield* held.owner.message("try again");
    if (!retry.ok) {
      throw retry.error;
    }
    expect(retry.value.turn).toBe(2);
    expect(retry.value.output).toContain("Retried.");
    expect(held.fake.prompts).toHaveLength(2);
  });

  it("R5: an ordinary root failure keeps what Core rendered and the fill before it", function* () {
    const held = yield* useHarness("fail-here");
    // One ordinary response whose second fill fails. Everything before the
    // failure happened; nothing after it runs.
    // Streamed in two pieces, the second held: what this response is saying is
    // on offer as a preview before anything of it has been evaluated, which is
    // what the retained reply below has to replace.
    held.fake.script({
      deltas: [
        "<Output>Before.</Output>\n",
        [
          "<REPL.EntryInput>kept</REPL.EntryInput>",
          "<REPL.EntryInput>fail-here</REPL.EntryInput>",
          "<Output>After.</Output>",
          "",
        ].join("\n"),
      ],
      holdAfter: 1,
    });

    held.fake.script({ reply: "failed follow-up", stopReason: "max_tokens" });

    const sent = withResolvers<Result<SidekickTurn>>();
    yield* spawn(function* (): Operation<void> {
      sent.resolve(yield* held.owner.message("prepare"));
    });
    yield* held.fake.streamingTurns(1);
    // The literal Output of the first piece, offered by the owner as a preview
    // of the response it is generating. Nothing has been evaluated: no fill has
    // happened, and there is no reply.
    yield* awaited(
      "the preview of the first piece",
      () => held.owner.previewing?.output === "Before.",
    );
    expect(held.owner.previewing?.output).toBe("Before.");
    expect(held.owner.previewing?.incomplete).toBe(false);
    expect(held.state().draft).toBe("");

    held.fake.releaseDeltas();
    const answered = yield* sent.operation;
    expect(answered.ok).toBe(false);
    if (answered.ok || !(answered.error instanceof SidekickOwnerError)) {
      throw new Error("Failed follow-up must retain its partial result");
    }
    const partial = answered.error.partial;
    if (partial === undefined) {
      throw new Error("Earlier evaluated response was lost");
    }
    expect(partial.failure).not.toBe(undefined);
    // The candidate is no longer what is being shown: the evaluated reply below
    // is, and two accounts of one response would be two items for one thing.
    expect(held.owner.previewing).toBe(undefined);
    // The fill that happened before the failure happened, and stays.
    expect(held.state().draft).toBe("kept");
    // What Core had rendered when the failure reached it — not a blank, and not
    // the text after it, which never evaluated.
    expect(partial.output).toContain("Before.");
    expect(partial.output).not.toContain("After.");
    expect(partial.hasOutput).toBe(true);

    // The same facts in the retained reply, so a reopened chat shows the
    // partial rendering beside its failure rather than an empty reply.
    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    expect(reading.value.chat[1]).toMatchObject({
      kind: "reply",
      hasOutput: true,
      text: "Before.",
    });
    expect((reading.value.chat[1] as { failure: string | undefined }).failure).not.toBe(undefined);
  });

  it("R5: an ordinary failure goes back as a correction, and the next reply answers", function* () {
    const held = yield* useHarness("fail-here");
    held.fake.script({
      reply: ["<Output>Before.</Output>", "<REPL.EntryInput>fail-here</REPL.EntryInput>", ""].join(
        "\n",
      ),
    });
    held.fake.script({ reply: "<Output>Fixed it.</Output>\n" });

    const answered = yield* held.owner.message("prepare");
    if (!answered.ok) {
      throw answered.error;
    }

    // Two turns for one message: the reply, then the correction it was given.
    expect(held.fake.prompts).toHaveLength(2);
    const correction = held.fake.prompts[1] ?? "";
    expect(correction).toContain("Last step did not finish");
    expect(correction).toContain("controlled ordinary fill failure");
    // The failing fill is the first step, so no step finished before it.
    expect(correction).toContain("nothing executed before it");
    expect(correction).not.toContain("Continue from there rather than repeating it.");

    // The answer is the corrected reply, and the partial one is still in the
    // chat beside it.
    expect(answered.value.turn).toBe(2);
    expect(answered.value.output).toContain("Fixed it.");
    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    expect(reading.value.chat.map((item) => item.kind)).toEqual(["person", "reply", "reply"]);
    expect(reading.value.chat[1]).toMatchObject({ text: "Before.", hasOutput: true });
  });

  it("R5: a chapter a reply read comes back to it, and it answers from it", function* () {
    const held = yield* useHarness();
    // A response that only reads. It renders nothing for the person, which is
    // not a failure — it is a reply waiting for what it asked for.
    held.fake.script({ reply: "<Guide.Entries />\n" });
    held.fake.script({ reply: "<Output>Now I know how to prepare one.</Output>\n" });

    const answered = yield* held.owner.message("how do I write an entry?");
    if (!answered.ok) {
      throw answered.error;
    }

    expect(held.fake.prompts).toHaveLength(2);
    const delivered = held.fake.prompts[1] ?? "";
    // The chapter itself, literally, as the shipped file holds it — and with one
    // result there is no heading, because the reply asked one question.
    expect(delivered).toContain("# Entries");
    expect(delivered).not.toContain("## Guide.Entries");
    expect(delivered).not.toContain("Last step did not finish");

    expect(answered.value.turn).toBe(2);
    expect(answered.value.output).toContain("Now I know how to prepare one.");

    // The delivery is claimed before it is sent, claiming nothing, and then
    // established against the turn that carried it.
    const feedback = (yield* records(held.execution)).filter(
      (record) => (record as { kind: string }).kind === "feedback",
    ) as { turn: number | null; text: string }[];
    expect(feedback.map((record) => record.turn)).toEqual([null, 2]);
    expect(feedback[0]?.text).toBe(feedback[1]?.text);
    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    // Established from the canonical turn, not from the marker alone.
    expect(reading.value.delivered).toEqual([
      { conversation: answered.value.conversation, turn: 2 },
    ]);
    expect(reading.value.unestablished).toEqual([]);
    // The first reply rendered nothing for the person and is still a reply.
    // It rendered the chapter into its own body, and that body is not chat: a
    // response without an explicit Output region shows the person nothing.
    expect(reading.value.chat[1]).toMatchObject({ kind: "reply", hasOutput: false, text: "" });
  });

  it("R5: Bindings comes back as the detached map itself", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<REPL.Bindings />\n" });
    held.fake.script({ reply: "<Output>Nothing published yet.</Output>\n" });

    const answered = yield* held.owner.message("what is published?");
    if (!answered.ok) {
      throw answered.error;
    }
    expect(held.fake.prompts).toHaveLength(2);
    // One result, so it is the value with nothing round it — and it is the map,
    // parseable as such, with no provenance or status injected into it as
    // though those were published names.
    expect(JSON.parse(held.fake.prompts[1] ?? "")).toEqual({});
    expect(answered.value.output).toContain("Nothing published yet.");
  });

  it("R5: an entry that ran and failed is a failed entry, not a refused submission", function* () {
    const held = yield* useHarness();
    // A real entry that throws. It is admitted, it runs, and it settles badly —
    // which is a different thing from a submission that never happened, and the
    // reply has to act on it differently.
    held.fake.script({
      reply: [
        '<Let as="code" select="code">',
        "````xmd",
        "FAILED-ENTRY-PREFIX",
        "",
        "```js eval",
        'throw new Error("entry failed on purpose");',
        "```",
        "````",
        "</Let>",
        "<REPL.EntryInput>{code}</REPL.EntryInput>",
        "<REPL.Submit />",
        "",
      ].join("\n"),
    });
    held.fake.script({ reply: "<Output>I will correct it.</Output>\n" });

    const answered = yield* held.owner.message("run this");
    if (!answered.ok) {
      throw answered.error;
    }

    // The entry was admitted and reached its own outcome, and the draft that
    // became it is finished.
    const [entry] = held.session.model.entries;
    expect(entry?.key).toBe("entry-1");
    expect(entry?.terminal?.status).toBe("err");
    expect(held.state().draft).toBe("");

    const delivered = held.fake.prompts[1] ?? "";
    // The entry's own receipt: the entry, its reason, and where its evidence
    // is. An entry that failed may well have printed nothing, so the read it
    // is pointed at is the one that explains what ran.
    expect(delivered).toContain("Entry entry-1 failed");
    expect(delivered).toContain("entry failed on purpose");
    expect(delivered).toContain(
      "Inspect its saved evidence with <REPL.Entry.Journal entry={1} />.",
    );
    // And emphatically not a refusal. The submission happened; the entry is
    // what failed, and a reply told otherwise would try to submit again.
    expect(delivered).not.toContain("REPL.Submit refused");
    expect(delivered).not.toContain("## Execution output");
    expect(delivered).not.toContain("FAILED-ENTRY-PREFIX");
    expect(answered.value.output).toContain("I will correct it.");
  });

  it("R5: a JSON value among other results is fenced long enough to hold it", function* () {
    const held = yield* useHarness();
    // A published value containing a fence of its own, which is the case the
    // fence length has to be measured for rather than assumed.
    const submitted = yield* held.session.submit(
      ["```js eval", 'const note = "a literal ``` run";', "```", ""].join("\n"),
    );
    if (!submitted.ok) {
      throw submitted.error;
    }
    const settled = yield* submitted.value.join();
    if (!settled.ok) {
      throw settled.error;
    }
    held.fake.script({ reply: "<REPL.Bindings />\n<REPL.Environment />\n" });
    held.fake.script({ reply: "<Output>Read both.</Output>\n" });

    const answered = yield* held.owner.message("read the map and the host");
    if (!answered.ok) {
      throw answered.error;
    }
    const delivered = held.fake.prompts[1] ?? "";
    const heading = "## REPL.Bindings\n\n";
    const start = delivered.indexOf(heading);
    const end = delivered.indexOf("## REPL.Environment", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    // The map is fenced, because it is sitting among other things now and a
    // reply has to know where the value ends — and the fence is longer than the
    // run inside it, so the value survives being quoted.
    const value = delivered.slice(start + heading.length, end).trim();
    const match = /^(`{4,})(?:json)?\n([\s\S]*)\n\1$/.exec(value);
    expect(match).not.toBe(null);
    expect(JSON.parse(match?.[2] ?? "")).toEqual({ note: "a literal ``` run" });
    // The environment text beside it keeps its own formatting: it was never
    // serialized, so it is not fenced.
    expect(delivered).toContain("- working directory:");
    expect(answered.value.output).toContain("Read both.");
  });

  it("R5: an output read comes back as its pinned window, not as a snapshot", function* () {
    const held = yield* useHarness();
    // A real entry, through the ordinary path, so the read has something of its
    // own to resolve against.
    const submitted = yield* held.session.submit("Printed by the entry.\n");
    if (!submitted.ok) {
      throw submitted.error;
    }
    const settled = yield* submitted.value.join();
    if (!settled.ok) {
      throw settled.error;
    }
    held.fake.script({ reply: "<REPL.Entry.Output entry={1} />\n" });
    held.fake.script({ reply: "<Output>I read it.</Output>\n" });

    const answered = yield* held.owner.message("what did it print?");
    if (!answered.ok) {
      throw answered.error;
    }
    const delivered = held.fake.prompts[1] ?? "";
    // The page the read resolved to, as the page it is: the entry it named,
    // what that entry printed, and the window it sat in.
    const page = JSON.parse(delivered);
    expect(page).toMatchObject({
      entry: 1,
      status: "completed",
      text: "Printed by the entry.\n",
      offset: 0,
      previous: null,
      next: null,
    });
    // One result is its own value, with no heading or fence around it: the
    // reply asked one question and this is the answer, parseable as it stands.
    expect(delivered).not.toContain("## REPL.Entry.Output");
    expect(delivered).not.toContain("```");
    expect(answered.value.output).toContain("I read it.");
  });

  it("R5: a Submit refused before it reserved anything still goes back", function* () {
    const held = yield* useHarness();
    // An empty draft, so the gate refuses before any slot is taken. Nothing is
    // written down for it — a reservation that was never taken has no outcome —
    // and the reply still has to be told.
    held.fake.script({ reply: "<REPL.Submit />\n" });
    held.fake.script({ reply: "<Output>I will prepare source first.</Output>\n" });

    const answered = yield* held.owner.message("submit it");
    if (!answered.ok) {
      throw answered.error;
    }
    expect(held.fake.prompts).toHaveLength(2);
    const delivered = held.fake.prompts[1] ?? "";
    expect(delivered).toContain("REPL.Submit refused");
    // The reason has to say what to do next, so it names the draft.
    expect(delivered).toContain("the shared entry draft is empty");
    // And it names no entry, because none was admitted.
    expect(delivered).not.toContain("entry-1");

    // No entry, no reservation, and a history that still reads.
    expect(held.session.model.entries).toHaveLength(0);
    const written = yield* records(held.execution);
    expect(
      written.filter((record) => (record as { kind: string }).kind === "control"),
    ).toHaveLength(0);
    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    expect(reading.value.submits.filter((one) => !one.settled)).toEqual([]);
    expect(answered.value.output).toContain("I will prepare source first.");
  });

  it("R5: reopening restores the chat and asks the provider for nothing", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>Noted.</Output>\n" });
    const answered = yield* held.owner.message("remember this");
    if (!answered.ok) {
      throw answered.error;
    }
    const before = held.fake.prompts.length;

    // Reopened the way a cold process does: the repository reads the file back
    // and hands over its own writer and records. Nothing is sent — restoring a
    // chat is not a turn.
    const cold = yield* held.repository.open(held.execution.id);
    const chat = cold.chat as PairedChatStorage;
    const reopened = yield* useSidekickOwner({
      assembly: held.profile.sidekickAssembly,
      workspace: held.workspace,
      chat,
      // deno-lint-ignore require-yield
      *establish(): Operation<Result<PairedChatStorage>> {
        return Ok(chat);
      },
      root: {
        ...rootReads(held.session, held.profile),
        // deno-lint-ignore require-yield
        *fill(): Operation<Result<void>> {
          throw new Error("reopening filled the draft");
        },
      },
      // deno-lint-ignore require-yield
      *submit(): Operation<Result<SubmitReceipt>> {
        throw new Error("reopening submitted an entry");
      },
      revision: () => 0,
      // deno-lint-ignore require-yield
      *acknowledge(): Operation<void> {
        // These rows hold their own state directly rather than through the
        // screen's loop, so a saved message needs nothing applied for it.
      },
      draft: () => "",
    });

    const reading = reopened.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    expect(reading.value.active).toBe(answered.value.conversation);
    expect(reading.value.chat).toHaveLength(2);
    expect(reading.value.chat[1]).toMatchObject({ kind: "reply", text: "Noted." });
    // No turn, and no agent process at all.
    expect(held.fake.prompts).toHaveLength(before);
    expect(held.fake.ensured).toHaveLength(1);
  });
});

/**
 * The entry a reply prepares and submits in the mounted rows below.
 *
 * One evaluated block that publishes a binding and one `<Output>`, because both
 * halves are read back: the binding by the second message's own read, and the
 * output by the receipt the first message is answered with.
 */
function entrySource(name: string, value: string, rendered: string): string {
  return [
    '<Let as="code" select="code">',
    "````xmd",
    "```js eval",
    `const ${name} = ${JSON.stringify(value)};`,
    "```",
    "",
    `<Output>${rendered}</Output>`,
    "````",
    "</Let>",
    "<REPL.EntryInput>{code}</REPL.EntryInput>",
    "<REPL.Submit />",
    "<Output>Submitted it.</Output>",
    "",
  ].join("\n");
}

/**
 * Tier R5/MP — the same path, reached from the screen.
 *
 * The rows above drive the owner the way the loop does. These drive the loop:
 * `runReplProgram` opens the repository, the session and the Sidekick, and the
 * message goes in through the mounted box and the mounted control. What is
 * replaced is the transport under the provider and the terminal under the
 * renderer, and nothing else — so what these add to R5 is the production
 * connection between somebody typing and the entry that runs.
 */
/** One real history, projected the way the root projects it. */
function* projected(chat: readonly SidekickRecord[]): Operation<SidekickReading> {
  const read = projectSidekick(chat);
  if (!read.ok) {
    throw read.error;
  }
  return read.value;
}

/**
 * Real time for an assertion that something did not appear.
 *
 * A prefix that changes nothing on the screen, and a reply that has nothing to
 * preview, publish no frame and no event: there is nothing to wait for, so the
 * assertion is given a window in which to be wrong.
 */
function* lingering(): Operation<void> {
  yield* sleep(100);
}

/** How many of this pane's rows draw this text. */
function paneCount(page: ReplPage, text: string): number {
  return paneLines(page.screen()).filter((row) => row.includes(text)).length;
}

/** The first row of this pane that draws this text, for a question about order. */
function paneRow(page: ReplPage, text: string): number {
  const at = paneLines(page.screen()).findIndex((row) => row.includes(text));
  if (at === -1) {
    throw new Error(`the Sidekick's pane draws no ${JSON.stringify(text)}. ${page.describe()}`);
  }
  return at;
}

/** The output at the pane's right edge; the neighboring reading ends at its divider. */
function paneOutputRows(page: ReplPage, text: string): number[] {
  return paneLines(page.screen()).flatMap((row, index) =>
    row.trimEnd().endsWith(text) ? [index] : [],
  );
}

/** The entry rows this pane draws, by the words each one carries. */
const ENTRY_ROWS = ["Round 1 \u00b7", "Round 2 \u00b7"] as const;

/**
 * Wait until this command's own history holds this many evaluated replies.
 *
 * In the file, because a reply that says nothing to a person reaches no row: a
 * screen this one is waiting on would be waiting for text nothing is going to
 * draw.
 */
function* savedReplies(repl: MountedRepl, count: number): Operation<void> {
  yield* awaitedFact(`this chat saving ${count} replies`, function* () {
    const read = yield* settledReading(repl);
    return read.chat.filter((one) => one.kind === "response").length >= count;
  });
}

/**
 * Every line of readable text this command's own chat composes into.
 *
 * Read from the files the mounted command wrote, through the same projection
 * and the same composition the screen is built from. It answers the one
 * question a screen search cannot: a sentence about an absence, a bare agent
 * name and an empty row are all *rows*, and asking the screen whether a row is
 * missing is asking it about the gaps between what it drew.
 */
function* composedChat(repl: MountedRepl): Operation<readonly string[]> {
  const read = yield* settledReading(repl);
  const known = yield* projected(read.chat);
  return sidekickChatLines(
    Object.freeze({
      chat: sidekickChatRows(known, undefined),
      turns: Object.freeze([]),
      busy: false,
      agent: MOUNTED_AGENT,
      refusal: undefined,
      question: undefined,
      conversation: known.active,
      requested: undefined,
      verified: undefined,
      reading: known.active,
      setup: undefined,
      current: true,
      availability: Object.freeze({
        chats: Object.freeze([]),
        sessions: Object.freeze([]),
        refusal: undefined,
      }),
    }),
  ).map((line) => line.text);
}

/**
 * Tier PV — what a response is saying, while it is still saying it (#883, PV1).
 *
 * The literal Output of a reply arrives on the screen as it streams, labelled
 * as a preview, and nothing about it has happened yet: no control has run, no
 * turn is acknowledged, and nothing was pressed to make it appear. The same
 * item then becomes the evaluated reply.
 */
describe("Tier PV — a response in flight, shown as it arrives", () => {
  beforeEach(journalBeforeEach(OWNER));
  /**
   * A reply whose text arrives in pieces, with candidate controls in it.
   *
   * The Output region is split across two pieces, so the first prefix holds a
   * region nobody has closed — exactly what a transport delivers halfway
   * through — and the controls arrive only in the second.
   */
  const STREAMED = [
    "<Output>Half a thought",
    [
      ".</Output>\n",
      '<Let as="code" select="code">',
      "````xmd",
      "```js eval",
      'const said = "the entry ran";',
      "```",
      "",
      "<Output>{said}</Output>",
      "````",
      "</Let>",
      "<REPL.EntryInput>{code}</REPL.EntryInput>",
      "<REPL.Submit />",
      "",
    ].join("\n"),
  ];

  it("shows the originating Prompt's current activity at 72×20", function* () {
    let time = 10;
    const withheld = ["ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"].join("");
    const nextSecond = withResolvers<void>();
    yield* ReplClock.around({
      *now() {
        return time;
      },
      *wait([seconds], next) {
        if (seconds === 1 && time === 10) {
          yield* nextSecond.operation;
        } else {
          yield* next(seconds);
        }
      },
    });
    const page = yield* useReplPage({ size: { columns: 72, rows: 20 } });
    const { fake } = page.repl;
    fake.script({
      reply: [
        '<Let as="code" select="code">',
        "```xmd",
        '<Session><Prompt text="review request" /></Session>',
        "```",
        "</Let>",
        "<REPL.EntryInput>{code}</REPL.EntryInput>",
        "<REPL.Submit />",
      ].join("\n"),
    });
    fake.script({
      held: true,
      holdsEachPiece: true,
      activity: [
        { type: "tool_call", toolCallId: "first", title: "Checking the diff", text: "private" },
        { type: "tool_call", toolCallId: "first", title: "Running focused tests", text: "" },
        { type: "tool_call", toolCallId: "notice", title: "xmd: Permission response", text: "" },
        { type: "tool_call", toolCallId: "notice", title: "Do not display this pair", text: "" },
        {
          type: "tool_call",
          tag: "tool_call_update",
          toolCallId: "marked",
          title: "Renamed response notice",
          text: "",
          rawOutput: {
            "executablemd.xmd-response/v1": {
              kind: "question",
              event: "retired",
              reason: "request-ended",
              requestId: "request",
              presentationId: "marked",
            },
          },
        },
        { type: "tool_call", toolCallId: "marked", text: "" },
        { type: "tool_call", toolCallId: "x".repeat(513), title: "Invalid ID", text: "" },
        { type: "tool_call", toolCallId: "next", title: withheld, text: "" },
        { type: "tool_call", toolCallId: "next", title: "unsafe\nline", text: "" },
        { type: "tool_call", toolCallId: "next", title: "界".repeat(95), text: "" },
      ],
      reply: "Review result.",
    });
    fake.script({ reply: "<Output>Review noted.</Output>" });
    yield* page.until("the Sidekick composer", (screen) => composerShown(screen));
    yield* typed(page, "review");
    yield* page.press(SEND, TRAY_CONTROLS);
    const identity = `${MOUNTED_AGENT} · `;
    yield* page.until("the waiting status beside Entry 1", (screen) =>
      screen.shows(identity + "Waiting for agent update · 0s"),
    );

    yield* fake.holdingTurns(1);
    time = 11;
    nextSecond.resolve();
    yield* page.until("the waiting timer advances without input or provider updates", (screen) =>
      screen.shows(identity + "Waiting for agent update · 1s"),
    );
    time = 13;
    fake.releaseTurn();
    yield* page.until("the first tool", (screen) =>
      screen.shows(identity + "Checking the diff · 0s"),
    );

    yield* fake.streamingTurns(1);
    time = 16;
    fake.releaseDeltas();
    yield* page.until("the same tool's elapsed time", (screen) =>
      screen.shows(identity + "Running focused tests · 3s"),
    );
    for (const hidden of [
      "Permission response",
      "Do not display this pair",
      "Renamed response notice",
      "Working",
      "Invalid ID",
    ]) {
      yield* fake.streamingTurns(1);
      fake.releaseDeltas();
      yield* fake.streamingTurns(1);
      expect(page.screen().shows(identity + hidden)).toBe(false);
    }
    expect(page.screen().shows(identity + "Running focused tests · 3s")).toBe(true);

    time = 20;
    fake.releaseDeltas();
    yield* page.until("a valid single-line title withheld by policy", (screen) =>
      screen.shows(identity + "Working · 0s"),
    );
    expect(page.screen().shows(withheld)).toBe(false);
    yield* fake.streamingTurns(1);
    time = 21;
    fake.releaseDeltas();
    yield* page.until("a separate unusable newline title", (screen) =>
      screen.shows(identity + "Working · 1s"),
    );
    yield* fake.streamingTurns(1);
    time = 22;
    fake.releaseDeltas();
    yield* page.until(
      "the fitted wide-character title with its elapsed time",
      (screen) => screen.shows(identity + "界") && screen.shows("… · 2s"),
    );
    yield* fake.streamingTurns(1);
    time = 25;
    fake.releaseDeltas();
    yield* page.until("the frozen terminal status", (screen) =>
      screen.shows(identity + "Completed · 5s"),
    );
    const after = yield* settledReading(page.repl);
    expect(after.model.turns.map((turn) => turn.text)).toEqual(["Review result."]);
  });

  it("PV1: literal Output arrives as a preview, with nothing pressed and nothing run", function* () {
    const gate = appendGate();
    const page = yield* useReplPage({ gate });
    const repl = page.repl;
    // Held at the boundary between the pieces, so the second one arrives while
    // nothing else is happening: what reaches the screen then reached it
    // because the observation announced itself. And held again once both have
    // arrived and before the provider finishes, which is where the whole
    // candidate — its controls included — is on the screen and none of it has
    // run.
    repl.fake.script({
      deltas: STREAMED,
      holdsEachPiece: true,
      holdAfter: STREAMED.length,
    });
    repl.fake.script({ reply: "<Output>And the receipt.</Output>\n" });

    // Their own text in both composers first, which none of this may touch.
    yield* draftText(page, "mine");
    yield* sendMessage(page, "think");
    // The send leaves the keystrokes in the composer, so this needs no route.
    yield* typed(page, "later");

    // Generation is in flight with one piece delivered. Nothing is pressed from
    // here: what arrives has to arrive on its own.
    yield* repl.fake.streamingTurns(1);
    const fed = repl.terminal.fed;
    yield* page.until("the preview of what has been said", (one) =>
      one.shows(`${MOUNTED_AGENT} (preview): Half a thought`),
    );
    expect(repl.terminal.fed).toBe(fed);

    // And nothing of it has happened. The controls are in the *second* piece,
    // so this is before them — but nothing from the first has run either: no
    // control pair, no entry, no reply.
    const during = yield* settledReading(repl);
    expect(during.chat.filter((record) => record.kind === "control")).toEqual([]);
    expect(during.chat.filter((record) => record.kind === "response")).toEqual([]);
    expect(during.model.entries).toEqual([]);
    // The timeline numbers no Round while the editor still holds the draft.
    expect(newestNumber(page.screen())).toBeUndefined();
    // Both composers keep newer text while the active exchange owns Stop.
    expect(draftHolds(page.screen(), "mine")).toBe(true);
    expect(composerHolds(page.screen(), "later")).toBe(true);
    expect(sidekickStopShown(page.screen())).toBe(true);
    // Enqueue and Stop belong to Sidekick. Draft retains its own Send.
    expect(sidekickIdle(page.screen())).toBe(false);
    expect(trayFound(page.screen(), STOP)).toBe(1);
    expect(trayFound(page.screen(), ENQUEUE)).toBe(1);
    expect(page.screen().found("Submit", { onRow: "Discard" })).toBe(1);

    // The rest of the text arrives, and the entry the reply submits is held
    // open: generation is over and the response is running its controls.
    const closing = gate.holdNext(
      (path, record) => path.endsWith("entries.jsonl") && record.includes('"type":"close"'),
    );
    try {
      repl.fake.releaseDeltas();
      // The update, with nothing else going on and still nothing pressed: the
      // sentence is finished by the piece that just arrived.
      yield* page.until("the finished sentence", (one) =>
        one.shows(`${MOUNTED_AGENT} (preview): Half a thought.`),
      );
      expect(repl.terminal.fed).toBe(fed);

      // The whole candidate has now arrived — the EntryInput and the Submit came
      // with that second piece — and the provider has not finished. None of it
      // has run: no control pair, no fill, no entry. This is the boundary the
      // claim is about, because source nobody completed is not a program.
      yield* repl.fake.streamingTurns(1);
      const complete = yield* settledReading(repl);
      expect(complete.chat.filter((record) => record.kind === "control")).toEqual([]);
      expect(complete.chat.filter((record) => record.kind === "response")).toEqual([]);
      expect(complete.model.entries).toEqual([]);
      expect(draftHolds(page.screen(), "mine")).toBe(true);
      expect(newestNumber(page.screen())).toBeUndefined();
      expect(repl.terminal.fed).toBe(fed);

      repl.fake.releaseDeltas();
      yield* closing.started();
      // Still a preview while its controls run: nothing has been evaluated into
      // a reply.
      expect(page.screen().shows(`${MOUNTED_AGENT} (preview): Half a thought.`)).toBe(true);
      const running = yield* settledReading(repl);
      expect(running.chat.filter((record) => record.kind === "response")).toEqual([]);

      // Released: the entry settles, the response is evaluated, and the same item
      // becomes the reply — the preview is gone, not joined by an answer.
      closing.release();
      yield* page.until("the evaluated reply", (one) => saidBySidekick(one, "Half a thought."));
      yield* page.until("the Sidekick at rest", sidekickIdle);
      expect(page.screen().shows("(preview)")).toBe(false);
      const after = yield* settledReading(repl);
      // One response record for the turn that was being previewed, and exactly
      // one: the item a person watched arrive is the item they are reading.
      const answered = after.chat.filter(
        (record) => record.kind === "response" && record.turn === 1,
      );
      expect(answered).toHaveLength(1);
      expect(answered[0]).toMatchObject({ output: "Half a thought.", hasOutput: true });
      // The entry really ran, and its feedback went back as the next turn's
      // request rather than as chat.
      expect(after.model.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
      yield* page.until("the turn that was told what it did", (one) =>
        one.shows("And the receipt."),
      );
      expect(repl.fake.prompts[1] ?? "").toContain("## REPL.Submit");
      expect(page.screen().shows("REPL.Submit")).toBe(false);
    } finally {
      closing.release();
    }
  });
  it("PV2: what the screen shows a prefix saying is what the pure reader says", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    /**
     * One sequence of prefixes, each the whole of what has arrived.
     *
     * A delimiter split mid-tag, an interpolation whose value nothing has
     * computed, a passive fence that only looks like a region, and an attributed
     * nested region — which is refused rather than shown. What the
     * screen may say about each is the pure reader's answer, so the reader is
     * what each one is compared against rather than a string chosen here.
     */
    const pieces = [
      "<Out",
      "put>one</Output>\n",
      "<Output>then {computed}</Output>\n",
      "Here is an example:\n\n```md\n<Output>not a region</Output>\n```\n",
      "<Output>outer <Output invalid>inner</Output></Output>\n",
    ];
    // Held before every piece after the first, and once more when they have
    // all arrived: the last prefix is the invalid one, and what it does to the
    // screen has to be observable before the provider finishes — otherwise
    // evaluation's own refusal could be what took the body away.
    repl.fake.script({ deltas: pieces, holdsEachPiece: true, holdAfter: pieces.length });

    yield* sendMessage(page, "stream it");
    // One step per boundary in the transport: the pieces up to here have
    // arrived, and the next one waits until this prefix has been read.
    for (let at = 0; at < pieces.length - 1; at += 1) {
      yield* repl.fake.streamingTurns(1);
      const whole = pieces.slice(0, at + 1).join("");
      const projected = previewGeneratedXmdRoot(whole);
      // Compared after a window, because a prefix that changes nothing on the
      // screen publishes no frame to wait for: what is on the screen for this
      // prefix is what the reader projects from it, and a refusal shows no body
      // at all rather than source.
      yield* lingering();
      if (projected.ok && projected.value.output !== "") {
        yield* page.until(`the projection of prefix ${at + 1}`, (one) =>
          one.shows(`${MOUNTED_AGENT} (preview): ${projected.value.output.split("\n")[0]}`),
        );
      } else {
        expect(page.screen().shows("(preview)")).toBe(false);
      }
      // Nothing about a prefix is executed, however complete it reads: a
      // syntactically whole region is not permission to run anything.
      const during = yield* settledReading(repl);
      expect(during.chat.filter((record) => record.kind === "response")).toEqual([]);
      expect(during.model.entries).toEqual([]);
      // The interpolation waits rather than being guessed at, and a passive
      // example is not a region.
      expect(page.screen().shows("{computed}")).toBe(false);
      expect(page.screen().shows("not a region")).toBe(false);
      repl.fake.releaseDeltas();
    }

    // The whole candidate has arrived and the provider has not finished. Its
    // last piece gives a region a prop, which the reader refuses — so
    // the body is gone now, before anything was evaluated.
    yield* repl.fake.streamingTurns(1);
    expect(previewGeneratedXmdRoot(pieces.join("")).ok).toBe(false);
    yield* page.until("the body being withdrawn", (one) => !one.shows("(preview)"));
    const withdrawn = yield* settledReading(repl);
    expect(withdrawn.chat.filter((record) => record.kind === "response")).toEqual([]);
    // And no source is shown in its place.
    expect(page.screen().shows("<Output>")).toBe(false);
    repl.fake.releaseDeltas();
    // Settled on what the files say: the response record is what ends this
    // turn, and the screen follows it.
    yield* awaitedFact("the response record", function* () {
      return (yield* settledReading(repl)).chat.some((record) => record.kind === "response");
    });
    yield* page.until("the Sidekick at rest", sidekickIdle);
    expect(page.screen().shows("(preview)")).toBe(false);
  });

  it("PV1: the preview and the reply that replaces it are one item", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    repl.fake.script({ deltas: STREAMED, holdsEachPiece: true });

    yield* sendMessage(page, "think");
    yield* repl.fake.streamingTurns(1);
    yield* page.until("the preview", (one) =>
      one.shows(`${MOUNTED_AGENT} (preview): Half a thought`),
    );
    // The history as it stood while that preview was on the screen: the
    // person's message and no response at all.
    const during = (yield* settledReading(repl)).chat;
    expect(during.filter((record) => record.kind === "response")).toEqual([]);

    repl.fake.releaseDeltas();
    yield* page.until("the evaluated reply", (one) => saidBySidekick(one, "Half a thought."));
    // The screen says the Sidekick's words as soon as it has said them, and
    // this reply carries an entry: the response is published once that entry
    // has been evaluated, which is after the row is drawn. Caught on a loaded
    // runner as a published chat whose last record was still the control the
    // evaluation had just taken. So the fact this row goes on to read is the
    // one it waits for.
    yield* awaitedFact("the reply reaching the published chat", function* () {
      return (yield* settledReading(repl)).chat.some((record) => record.kind === "response");
    });
    const after = (yield* settledReading(repl)).chat;
    const answered = after.flatMap((record) =>
      record.kind === "response"
        ? [{ response: record.response, conversation: record.conversation }]
        : [],
    );
    expect(answered).toHaveLength(1);

    // One reply, under one response, composed through the production
    // composition out of the acknowledged history: nothing live is left beside
    // it. What the identity actually is across that transition is the pair of
    // rows below, from the owner's own live facts.
    const retained = sidekickChatRows(yield* projected(after), undefined);
    expect(retained.filter((row) => row.kind === "reply")).toHaveLength(1);
    expect(retained.filter((row) => row.kind === "preview")).toEqual([]);
    // The same is true of what is drawn: one agent row, not two.
    yield* page.until("the Sidekick at rest", sidekickIdle);
    expect(page.screen().shows("(preview)")).toBe(false);
  });

  /**
   * One generation is one item, from its first word to whatever ends it.
   *
   * Composed through the production composition from the owner's own facts at
   * two real moments: the preview that was actually on offer while generation
   * was held, and the reading after the cycle and its cleanup have both
   * finished. Nothing here is reconstructed from a record that landed later —
   * which matters, because the thing being asserted is that the row somebody
   * was watching is the row that remains, and a snapshot built after the fact
   * would be built out of the answer.
   *
   * Both ends of one transition: a generation that failed and one that
   * succeeded. The failed one is the case that needs it — its saved account is
   * a turn, addressed by a name the history holds, and a screen that let that
   * replace the item rather than fill it would mount two rows for one failure.
   */
  function* oneItem(failing: boolean): Operation<void> {
    const held = yield* useHarness();
    held.fake.script({
      deltas: ["<Output>Visible.</Output>", "\n"],
      holdAfter: 1,
      ...(failing ? { stopReason: "refusal" } : {}),
    });
    const task = yield* spawn(() => held.owner.message("say"));
    yield* held.fake.streamingTurns(1);
    yield* awaited("the preview", () => held.owner.previewing?.output === "Visible.");

    const during = held.owner.reading;
    if (!during.ok) {
      throw during.error;
    }
    const before = sidekickChatRows(during.value, held.owner.previewing).filter(
      (row) => row.kind !== "person",
    );
    expect(before).toHaveLength(1);
    expect(before[0]?.kind).toBe("preview");

    held.fake.releaseDeltas();
    const answer = yield* task;
    expect(answer.ok).toBe(true);
    const settled_ = held.owner.reading;
    if (!settled_.ok) {
      throw settled_.error;
    }
    // Read after the response's own cleanup has run, which is where a forgotten
    // association used to resurrect the live row beside the saved one.
    const after = sidekickChatRows(settled_.value, held.owner.previewing).filter(
      (row) => row.kind !== "person",
    );
    expect(after).toHaveLength(1);
    expect(after[0]?.key).toBe(before[0]?.key);
    expect(after[0]?.kind).toBe(failing ? "incomplete" : "reply");
    // What that row says is the saved account, not the live one: a failure it
    // can be retried from, and the Output the attempt had managed.
    if (failing) {
      expect(after[0]?.failure).not.toBe(undefined);
      expect(after[0]?.retry).not.toBe(undefined);
      expect(after[0]?.text).toBe("Visible.");
    }
  }

  it("1895: a control-bearing turn keeps live and reopened compaction notices separate", function* () {
    const held = yield* useHarness();
    held.fake.script({
      activity: ["a", "a", "b"].map((compactionId) => ({
        type: "status",
        text: "provider summary",
        tag: "compaction_update",
        compaction: { compactionId, status: "completed" },
      })),
      deltas: ["<Output>Visible.</Output>\n<REPL.Bindings />", "\n"],
      holdAfter: 4,
    });
    held.fake.script({ reply: "<Output>Done.</Output>\n" });
    const notices = (chat: readonly ReplSidekickChatRow[], conversation: string | undefined) =>
      sidekickChatLines({
        chat,
        turns: [],
        busy: false,
        agent: AGENT,
        refusal: undefined,
        question: undefined,
        conversation: conversation,
        requested: undefined,
        verified: undefined,
        reading: conversation,
        setup: undefined,
        current: true,
        availability: { chats: [], sessions: [], refusal: undefined },
      }).filter((line) => line.text.trim() === "Context compacted");
    const task = yield* spawn(() => held.owner.message("inspect"));
    yield* held.fake.streamingTurns(1);
    yield* awaited(
      "compactions in the live preview",
      () =>
        held.owner.previewing?.contextCompactions === 2 &&
        held.owner.previewing.output === "Visible.",
    );
    const during = held.owner.reading;
    if (!during.ok) {
      throw during.error;
    }
    const before = sidekickChatRows(during.value, held.owner.previewing).filter(
      (row) => row.kind !== "person",
    );
    expect(before).toHaveLength(1);
    expect(before[0]?.contextCompactions).toBe(2);
    expect(notices(before, during.value.active)).toHaveLength(2);
    expect(before[0]?.text).toBe("Visible.");
    held.fake.releaseDeltas();
    expect((yield* task).ok).toBe(true);
    const reopened = yield* projected(yield* records(held.execution));
    const rows = sidekickChatRows(reopened, undefined);
    expect(rows.reduce((count, row) => count + (row.contextCompactions ?? 0), 0)).toBe(2);
    expect(notices(rows, reopened.active)).toHaveLength(2);
    expect(reopened.operations.some((operation) => operation.component === "REPL.Bindings")).toBe(
      true,
    );
    expect(JSON.stringify(rows)).not.toContain("provider summary");
  });

  for (const cancelled of [false, true]) {
    it(`1895 correction: retained ${cancelled ? "cancelled" : "failed"} compactions survive reopening`, function* () {
      const held = yield* useHarness();
      held.fake.script({
        reply: "<Output>Partial.</Output>",
        cancelled,
        ...(cancelled ? {} : { stopReason: "max_tokens" }),
        activity: [
          {
            type: "status",
            text: "",
            tag: "compaction_update",
            compaction: { compactionId: "a", status: "completed" },
          },
        ],
      });
      yield* held.owner.message("inspect");
      const all = yield* records(held.execution);
      const known = yield* projected(all);
      expect(
        sidekickChatRows(known, undefined).filter((row) => row.kind === "incomplete")[0]
          ?.contextCompactions,
      ).toBe(1);
      const cold = yield* held.repository.open(held.execution.id);
      if (cold.chat.form !== "paired") {
        throw new Error("Expected paired history");
      }
      const read = projectSidekick(yield* cold.chat.writer.readAll());
      if (!read.ok) {
        throw read.error;
      }
      expect(
        sidekickChatRows(read.value, undefined).filter((row) => row.kind === "incomplete")[0]
          ?.contextCompactions,
      ).toBe(1);
    });
  }
  it("1895 correction: saved turns without evaluated replies retain notices", function* () {
    const held = yield* useHarness();
    held.fake.script({
      reply: "<Output>Done.</Output>",
      activity: [
        {
          type: "status",
          text: "",
          tag: "compaction_update",
          compaction: { compactionId: "a", status: "completed" },
        },
      ],
    });
    yield* held.owner.message("inspect");
    const all = (yield* records(held.execution)).filter((record) => record.kind !== "response");
    const known = yield* projected(all);
    expect(
      sidekickChatRows(known, undefined).filter((row) => row.kind === "saved")[0]
        ?.contextCompactions,
    ).toBe(1);
  });

  it("1895 correction: mounted chat repaints count-only notices without a blank preview", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    repl.fake.script({
      activity: ["a", "b"].map((compactionId) => ({
        type: "status",
        text: "",
        tag: "compaction_update",
        compaction: { compactionId, status: "completed" },
      })),
      deltas: ["<Output>Done.</Output>"],
      holdsEachPiece: true,
    });
    yield* sendMessage(page, "inspect");
    for (const count of [1, 2]) {
      yield* repl.fake.streamingTurns(1);
      yield* page.until(
        `the ${count} notices`,
        (screen) => screen.rows.filter((row) => row.includes("Context compacted")).length === count,
      );
      expect(page.screen().shows("(preview)")).toBe(false);
      repl.fake.releaseDeltas();
    }
    yield* savedReplies(repl, 1);
    yield* page.until("the saved notice group", (screen) => screen.shows("Done."));
    expect(page.screen().rows.filter((row) => row.includes("Context compacted"))).toHaveLength(2);
  });

  it("1895 correction: a notice-only follow-up preserves the open exploration group", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    repl.fake.script({ reply: "<REPL.Bindings />\n<REPL.Environment />" });
    repl.fake.script({
      activity: [
        {
          type: "status",
          text: "",
          tag: "compaction_update",
          compaction: { compactionId: "a", status: "completed" },
        },
      ],
      deltas: [""],
      holdsEachPiece: true,
    });
    yield* sendMessage(page, "look");
    yield* repl.fake.streamingTurns(1);
    yield* page.until("the notice-only follow-up", (screen) => screen.shows("Context compacted"));
    expect(page.screen().shows("(preview)")).toBe(false);
    expect(page.screen().found("[S] Exploring", SIDEKICK_PANE)).toBe(1);
    repl.fake.releaseDeltas();
    yield* savedReplies(repl, 2);
    yield* page.until("the settled exploration group", sidekickIdle);
    expect(page.screen().found("[S] Explored", SIDEKICK_PANE)).toBe(1);
  });

  it("PV1: a failed generation leaves one Incomplete in the item it was shown in", function* () {
    yield* oneItem(true);
  });

  it("PV1: control — a successful generation leaves one reply in that same item", function* () {
    yield* oneItem(false);
  });

  /**
   * The screen's projection keeps the saved rows of an unchanged reading while
   * a response streams, and composes what a fresh projection of the same facts
   * composes at every moment: before the message, through each preview, and
   * after the saved account, its answer and its status replace the preview.
   */
  function* retainedThroughOneResponse(failing: boolean): Operation<void> {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>Earlier.</Output>\n" });
    expect((yield* held.owner.message("earlier")).ok).toBe(true);
    held.fake.script({
      deltas: ["<Output>One", " two", " three.</Output>\n"],
      holdsEachPiece: true,
      ...(failing ? { stopReason: "refusal" } : {}),
    });

    const project = createSidekickRowProjection();
    function composed(
      known: SidekickReading,
      preview: SidekickPreview | undefined,
      live: SidekickLiveTurn | undefined,
    ) {
      const rows = project(known, preview, live);
      expect(rows).toEqual(createSidekickRowProjection()(known, preview, live));
      return rows;
    }
    function now() {
      const read = held.owner.reading;
      if (!read.ok) {
        throw read.error;
      }
      return {
        known: read.value,
        preview: held.owner.previewing,
        rows: composed(read.value, held.owner.previewing, held.owner.live),
      };
    }

    const before = now();
    expect(before.rows.immutableChat).toBe(true);
    const task = yield* spawn(() => held.owner.message("stream"));
    const during: ReturnType<typeof now>[] = [];
    for (const output of ["One", "One two"]) {
      yield* held.fake.streamingTurns(1);
      yield* awaited(`the preview ${output}`, () => held.owner.previewing?.output === output);
      during.push(now());
      held.fake.releaseDeltas();
    }
    const [first, second] = during;
    if (first === undefined || second === undefined) {
      throw new Error("The stream was not observed twice.");
    }
    expect(second.known).toBe(first.known);
    expect(second.rows.immutableChat).toBeUndefined();
    // The same saved row objects on both frames: the unchanged reading's history
    // was not composed again for a moved preview.
    const saved = first.rows.chat.filter((row) => row.kind !== "preview");
    expect(saved.map((row) => row.kind)).toEqual(["person", "reply", "person"]);
    saved.forEach((row, index) => expect(second.rows.chat[index]).toBe(row));
    const savedTurns = first.rows.turns.filter((row) => !row.running);
    expect(savedTurns).toHaveLength(1);
    savedTurns.forEach((row, index) => expect(second.rows.turns[index]).toBe(row));
    const streamed = (rows: ReturnType<typeof now>["rows"]) =>
      rows.chat.filter((row) => row.kind === "preview").map((row) => row.text);
    expect(streamed(first.rows)).toEqual(["One"]);
    expect(streamed(second.rows)).toEqual(["One two"]);

    expect((yield* task).ok).toBe(true);
    const after = now();
    expect(after.known).not.toBe(second.known);
    const answered = after.rows.chat.filter((row) => row.kind !== "person");
    expect(answered.map((row) => row.kind)).toEqual(
      failing ? ["reply", "incomplete"] : ["reply", "reply"],
    );
    // The preview became its saved account in the item it was shown in.
    const preview = first.rows.chat.find((row) => row.kind === "preview");
    expect(answered[1]?.key).toBe(preview?.key);
    expect(after.rows.turns.map((row) => row.state)).toEqual(
      failing ? ["completed", "failed"] : ["completed", "completed"],
    );
    if (failing) {
      expect(answered[1]?.retry).not.toBe(undefined);
    } else {
      expect(answered[1]?.request).toBe(
        after.rows.chat.findLast((row) => row.kind === "person")?.key,
      );
    }
    // The address is a live fact of its own: the same reading without the
    // preview that named the attempt shows that attempt under its own turn.
    const unaddressed = composed(after.known, undefined, undefined);
    if (failing) {
      expect(after.preview).not.toBe(undefined);
      expect(unaddressed.chat.at(-1)?.key).not.toBe(answered[1]?.key);
    }
    expect(composed(after.known, after.preview, undefined).chat).toEqual(after.rows.chat);
  }

  it("PV1: retained rows — a failed generation recomposes only what moved", function* () {
    yield* retainedThroughOneResponse(true);
  });

  it("PV1: retained rows — a successful generation recomposes only what moved", function* () {
    yield* retainedThroughOneResponse(false);
  });

  it("PV1: a reply that says nothing to the person leaves no preview behind", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    // Controls and no Output at all: a response's own working is not chat, and
    // a preview of it would be a body nobody wrote.
    repl.fake.script({
      deltas: ["<REPL.Bindings ", "/>\n"],
      holdAfter: 1,
    });
    repl.fake.script({ reply: "<Output>Read it.</Output>\n" });

    yield* sendMessage(page, "look");
    yield* repl.fake.streamingTurns(1);
    yield* lingering();
    // Nothing to preview, because nothing was said: a declared control is not
    // literal Output, and the half-written element is not source to show.
    expect(page.screen().shows("(preview)")).toBe(false);
    expect(page.screen().shows("REPL.Bindings")).toBe(false);

    repl.fake.releaseDeltas();
    yield* savedReplies(repl, 2);
    yield* page.until("the turn that was told what it read", sidekickIdle);
    // The follow-up that selected Output says it in its own row.
    expect(saidBySidekick(page.screen(), "Read it.")).toBe(true);
    expect(page.screen().shows("(preview)")).toBe(false);
    // The silent reply contributes its usage metadata without a fabricated utterance.
    expect(page.screen().shows("answered without saying")).toBe(false);
    const composed = yield* composedChat(repl);
    expect(composed).toEqual([
      "  you: look",
      "  Usage unavailable",
      `  ${MOUNTED_AGENT}: Read it.`,
      "  Usage unavailable",
    ]);
  });

  /**
   * ER1 — a successful control-only reply is work, and not an utterance.
   *
   * The real control path: a reply that reads Bindings and says nothing, and
   * the automatic follow-up carrying its result, which also says nothing. Both
   * turns really happened — the control ran, its literal result reached the
   * next prompt, and both turns are saved — and neither of them told the person
   * anything, so the chat shows only what they ran and their usage metadata.
   */
  it("ER1: a reply that only runs controls leaves the request and no reply text", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    // Two controls and no Output, then a follow-up that adds nothing: source is
    // not Output, so both turns succeeded and said nothing to anybody. Two
    // rather than one so that what came back is a result a reader can tell
    // apart from an empty answer.
    repl.fake.script({ reply: "<REPL.Bindings />\n<REPL.Environment />\n" });
    repl.fake.script({ reply: '<Let as="note">Nothing to add.</Let>\n' });

    yield* sendMessage(page, "look");
    // Waited for in the history rather than on the screen, because the chat is
    // exactly where these two replies have nothing to say. The retained turns
    // and the Sidekick offering Send again establish settlement.
    yield* savedReplies(repl, 2);
    yield* page.until("the Sidekick at rest", sidekickIdle);

    // What a person asked for is still there, with no text from either reply.
    expect(saidByPerson(page.screen(), "look")).toBe(true);
    expect(page.screen().shows("answered without saying")).toBe(false);
    expect(page.screen().shows("(preview)")).toBe(false);
    // The commands are named once, by the row that opens their receipt.
    expect(page.screen().shows("<REPL.Bindings")).toBe(false);
    expect(page.screen().found("REPL.Bindings", SIDEKICK_PANE)).toBe(1);
    expect(page.screen().found("[S] Explored", SIDEKICK_PANE)).toBe(1);
    expect(page.screen().shows("Nothing to add.")).toBe(false);
    expect(yield* composedChat(repl)).toEqual([
      "  you: look",
      "  Usage unavailable",
      "  Usage unavailable",
    ]);

    // The work happened. The control ran, and its literal result is what the
    // follow-up was asked with — so the turn that said nothing is the turn that
    // did something.
    expect(repl.fake.prompts).toHaveLength(2);
    const carried = repl.fake.prompts[1] ?? "";
    expect(carried).toContain("## REPL.Bindings");
    expect(carried).toContain("## REPL.Environment");
    expect(carried).toContain("a controlled mounted host");
    expect(carried.indexOf("## REPL.Bindings")).toBeLessThan(
      carried.indexOf("## REPL.Environment"),
    );
    // And every record is still there: both saved turns, the control's own
    // intent and outcome, and the feedback that carried it.
    const read = yield* settledReading(repl);
    const known = yield* projected(read.chat);
    expect(known.turns.map((turn) => turn.turn)).toEqual([1, 2]);
    expect(known.turns.map((turn) => turn.status)).toEqual(["completed", "completed"]);
    expect(known.turns.map((turn) => turn.asked)).toEqual(["person", "automatic"]);
    expect(known.turns.every((turn) => turn.reply?.hasOutput === false)).toBe(true);
    expect(known.operations.map((one) => one.component)).toEqual([
      "REPL.Bindings",
      "REPL.Environment",
    ]);
    expect(known.operations.map((one) => one.status)).toEqual(["ok", "ok"]);
    expect(known.delivered).toEqual([{ conversation: known.active, turn: 2 }]);
    // Sessions keeps both turns with their own titles and status: a silent
    // reply adds no utterance, but both saved turns remain inspectable.
    expect(
      sidekickTurnRows(known, undefined).map((row) => `${row.title} \u00b7 ${row.state}`),
    ).toEqual(["look \u00b7 completed", "Automatic feedback \u00b7 completed"]);
  });

  /**
   * ER3 — a reply that failed is not a reply that said nothing.
   *
   * The same shape as a silent success — an evaluated reply with no Output —
   * and the opposite answer: the reason it failed is the one thing a reader can
   * act on, so it stays whether or not the response that failed had rendered
   * anything.
   */
  it("ER3: an evaluated reply that failed keeps its reason, with no Output to show", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    // A name this ceiling does not admit, which refuses the whole reply before
    // any control runs. No Output was selected, so a rule filtering every
    // reply that rendered nothing would take this failure with it.
    repl.fake.script({ reply: "<REPL.Delete />\n" });
    repl.fake.script({ reply: "<Output>Fixed it.</Output>\n" });

    yield* sendMessage(page, "remove it");
    yield* page.until("the recorded reason", (one) =>
      one.shows(`${MOUNTED_AGENT} program refused:`),
    );
    // Its own recorded reason, and not a status this screen composed: what the
    // row says is what the history holds.
    const read = yield* settledReading(repl);
    const known = yield* projected(read.chat);
    const failed = known.chat.find((item) => item.kind === "reply");
    if (failed === undefined || failed.kind !== "reply") {
      throw new Error("this history recorded no evaluated reply");
    }
    expect(failed.hasOutput).toBe(false);
    expect(failed.failure).not.toBe(undefined);
    expect(page.screen().shows((failed.failure ?? "").slice(0, 24))).toBe(true);
    // The saved outcome says so too, so a fabricated sentence could not pass
    // this row: the turn is recorded as a reply that failed.
    expect(sidekickTurnRows(known, undefined)[0]?.state).toBe("reply failed");
    // And the correction it was given, which answered: the failure stands in
    // the chat beside the reply that followed it, in that order.
    yield* page.until("the corrected reply", (one) => saidBySidekick(one, "Fixed it."));
    expect(yield* composedChat(repl)).toEqual([
      "  you: remove it",
      `  ${MOUNTED_AGENT} program refused: ${failed.failure}`,
      "  Usage unavailable",
      `  ${MOUNTED_AGENT}: Fixed it.`,
      "  Usage unavailable",
    ]);
  });
});

/**
 * A reply that prepares an entry whose preflight suspends, and submits it.
 *
 * Its one element is a component read from a file the row below gates, so the
 * preflight has somewhere to wait — between the slot being reserved and the
 * entry starting, which is the window the start check exists for.
 */
const GATED_ENTRY_REPLY = [
  '<Let as="entry" select="code">',
  "```md",
  "<GateThing />",
  "```",
  "</Let>",
  "<REPL.EntryInput>{entry}</REPL.EntryInput>",
  "<REPL.Submit />",
  "",
].join("\n");

describe("Tier R5 — a mounted message prepares and submits a real entry", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("M3: the message a person sends runs its entry, and is answered about it", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    const { fake } = repl;
    // The reply that prepares and submits, then the turn told what its writes did.
    fake.script({ reply: entrySource("greeting", "Hello from the reply.", "{greeting}") });
    fake.script({ reply: "<Output>Thanks for the receipt.</Output>\n" });
    yield* sendMessage(page, "greet");
    yield* page.until("the reply answering about its own entry", (one) =>
      saidBySidekick(one, "Thanks for the receipt."),
    );

    // One entry ran, from the source the reply captured with its fence intact.
    const first = yield* settledReading(repl);
    expect(first.model.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
    expect(first.model.entries[0]?.source).toContain("```js eval");
    expect(first.model.entries[0]?.source).toContain("Hello from the reply.");
    expect(first.model.entries[0]?.terminal?.output).toContain("Hello from the reply.");
    expect(page.screen().shows("Hello from the reply.")).toBe(true);
    // Consumed by the entry it became: the Draft shows none of what was in it.
    expect(draftOpen(page.screen())).toBe(false);

    // The receipt names this entry, carries no body, and keeps admission order.
    expect(fake.prompts).toHaveLength(2);
    const receipt = fake.prompts[1] ?? "";
    expect(receipt).toContain("## REPL.EntryInput");
    expect(receipt).toContain("## REPL.Submit");
    expect(receipt).toContain("Entry entry-1 completed.");
    expect(receipt).not.toContain("```js eval");
    expect(receipt.indexOf("## REPL.EntryInput")).toBeLessThan(receipt.indexOf("## REPL.Submit"));

    // The chat is the message and the replies' own Output, nothing else.
    expect(saidByPerson(page.screen(), "greet")).toBe(true);
    expect(saidBySidekick(page.screen(), "Submitted it.")).toBe(true);
    expect(saidBySidekick(page.screen(), "Thanks for the receipt.")).toBe(true);
    expect(page.screen().shows("REPL.EntryInput")).toBe(false);

    // A second message in the same conversation, which is not oriented again.
    fake.script({ reply: "<REPL.Bindings />\n" });
    fake.script({ reply: entrySource("greeting", "| a | b |", "{greeting}") });
    fake.script({ reply: "<Output>Revised it.</Output>\n" });
    yield* sendMessage(page, "table");
    yield* page.until("the revision being answered", (one) => saidBySidekick(one, "Revised it."));

    const second = yield* settledReading(repl);
    const conversations = new Set(
      second.chat.flatMap((record) => (record.kind === "message" ? [record.conversation] : [])),
    );
    expect(conversations.size).toBe(1);
    expect(second.execution).toBe(first.execution);
    // The read came back with what the first entry published, as the history stands.
    expect(fake.prompts).toHaveLength(5);
    expect(JSON.parse(fake.prompts[3] ?? "")).toEqual({ greeting: "Hello from the reply." });
    expect(second.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
    expect(second.model.entries[1]?.terminal?.output).toContain("| a | b |");
    expect(fake.prompts[4] ?? "").toContain("Entry entry-2 completed.");
  });

  /**
   * #971 B1: the Sidekick's own rows carry the entry each reply admitted.
   *
   * The association is read out of the Submit records this history already
   * holds — which chat and which response performed the control, the slot it
   * reserved, the entry key it named and the exact source it reserved — so a
   * reply that really admitted an entry is followed by that entry's own state
   * and output, and a reply that admitted nothing is followed by nothing.
   *
   * What the row *says* is read from the model where it is drawn and nowhere
   * else: a reply's wording is not an account of what its entry did, and the
   * two are deliberately different strings here so that one cannot pass for the
   * other.
   */
  it("M3: each reply's rows carry the entry it admitted, and nothing it did not", function* () {
    // Fit both submissions and their usage in the same frame.
    const size = { columns: 160, rows: 56 };
    // A component the entry below reads, so its preflight has somewhere to
    // wait: between the slot being reserved and the entry actually starting,
    // which is the window the start check exists for.
    const directory = yield* useTemporary("xmd-971-refused-reservation-");
    yield* until(writeFile(join(directory, "GateThing.md"), "The manual entry ran.\n"));
    const reached = withResolvers<void>();
    const allow = withResolvers<void>();
    // Released at the end whatever happened, so a failing row leaves no latch.
    yield* ensure(() => allow.resolve());
    let holding = false;
    yield* API.Fs.around({
      *readTextFile([path], next): Operation<string> {
        if (holding && path.endsWith("GateThing.md")) {
          holding = false;
          reached.resolve();
          yield* allow.operation;
        }
        return yield* next(path);
      },
    });
    const host = yield* useMountedHost({ includes: [directory] });
    let execution = "";
    /** A position holding the first entry and not the second. */
    let earlier = "";
    let entries = "";
    let chat = "";

    yield* scoped(function* (): Operation<void> {
      const page = yield* useReplPage({ host, size });
      const repl = page.repl;
      repl.fake.script({
        reply: entrySource("first", "the first entry ran", "{first}\n\nFirst round second line."),
      });
      repl.fake.script({ reply: "<Output>That is one.</Output>\n" });
      yield* sendMessage(page, "run one");
      yield* page.until("the first receipt", (one) => saidBySidekick(one, "That is one."));

      const after = yield* settledReading(repl);
      execution = after.execution;
      expect(after.model.entries.map((entry) => entry.key)).toEqual(["entry-1"]);
      // The position as it stands with one entry admitted, for the prefix arm
      // below. Taken now, because what makes it a prefix is what came after it.
      earlier = after.model.checkpoints[after.model.checkpoints.length - 1]?.marker ?? "";
      expect(earlier).not.toBe("");

      repl.fake.script({ reply: entrySource("second", "the second entry ran", "{second}") });
      repl.fake.script({ reply: "<Output>That is two.</Output>\n" });
      yield* sendMessage(page, "run two");
      yield* page.until("the second receipt", (one) => saidBySidekick(one, "That is two."));
      yield* page.until("the Sidekick pane holding the second receipt", (one) =>
        sidekickShows(one, "That is two."),
      );

      const live = yield* settledReading(repl);
      expect(live.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
      const at = (said: string): number => paneRow(page, said);
      const submissions = paneOutputRows(page, "Submitted it.");
      expect(submissions).toHaveLength(2);
      const first = at("Round 1 · ✓ completed ›");
      const second = at("Round 2 · ✓ completed ›");
      expect(first).toBeGreaterThan(submissions[0]);
      expect(first).toBeLessThan(at("That is one."));
      expect(at("That is one.")).toBeLessThan(submissions[1]);
      expect(second).toBeGreaterThan(submissions[1]);
      expect(second).toBeLessThan(at("That is two."));
      expect(at("the first entry ran…")).toBe(first + 1);
      expect(paneCount(page, "First round second line.")).toBe(0);
      expect(at("the second entry ran")).toBe(second + 1);
      // One row each: a reply is followed by the entry it submitted, not by
      // every entry this execution has admitted.
      for (const said of ENTRY_ROWS) {
        expect([said, paneCount(page, said)]).toEqual([said, 1]);
      }
      // The state is the model's own, not a word from the reply.
      expect(live.model.entries[0]?.terminal?.status).toBe("ok");
      expect(live.model.entries[0]?.terminal?.output).toContain("the first entry ran");

      // A reply that admits nothing is followed by nothing. The draft an
      // admission finished is empty, so this Submit is refused before any slot
      // is taken — no control record, and so no association to read.
      repl.fake.script({ reply: "<REPL.Submit />\n" });
      repl.fake.script({ reply: "<Output>I will prepare source first.</Output>\n" });
      yield* sendMessage(page, "submit it");
      yield* page.until("the refusal going back", (one) =>
        sidekickShows(one, "I will prepare source first."),
      );
      const refused = yield* settledReading(repl);
      expect(refused.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
      const said = paneRow(page, "I will prepare source first.");
      expect(said).toBeGreaterThan(0);
      // Nothing after that reply says an entry: both entry rows this pane
      // draws are above it, and the rows below are the composer and controls.
      for (const row of ENTRY_ROWS) {
        expect([row, paneRow(page, row) < said]).toEqual([row, true]);
      }

      // And a reply whose reservation *was* retained and then refused, whose
      // exact reserved source somebody then runs themselves at the same slot.
      // This is the one the record's slot, key and source cannot tell apart on
      // their own: all three match, and the entry is still not that reply's.
      holding = true;
      repl.fake.script({ reply: GATED_ENTRY_REPLY });
      repl.fake.script({ reply: "<Output>I did not admit an entry.</Output>\n" });
      yield* sendMessage(page, "run the gated one");
      yield* reached.operation;
      // The draft moves while the submission is being prepared, which is what
      // the start check refuses on: the prepared text is not the text anybody
      // is asking for any more.
      yield* draftText(page, "!");
      allow.resolve();
      yield* page.until("the refused submission going back", (one) =>
        sidekickShows(one, "I did not admit an entry."),
      );

      // Retained, and retained as refused: an intent with a reservation, and
      // an outcome saying it ended without one. Nothing was admitted.
      const held = yield* settledReading(repl);
      expect(held.model.entries.map((entry) => entry.key)).toEqual(["entry-1", "entry-2"]);
      // The reservation this message took, which is the last one written: the
      // two before it are the entries that really ran.
      const intent = held.chat
        .filter(
          (record) =>
            record.kind === "control" && record.component === "REPL.Submit" && record.submit,
        )
        .at(-1);
      if (intent?.kind !== "control" || intent.submit === undefined) {
        throw new Error("this history retained no Submit reservation to refuse");
      }
      const answered = held.chat.find(
        (record) =>
          record.kind === "control-outcome" &&
          record.conversation === intent.conversation &&
          record.response === intent.response &&
          record.order === intent.order,
      );
      if (answered?.kind !== "control-outcome" || answered.outcome.status !== "err") {
        throw new Error("that reservation was not retained as refused");
      }

      // Exactly the source it reserved, typed back in and run by hand. The
      // backspace takes off the character that moved the draft, which leaves
      // the reserved text itself.
      yield* intoDraft(page);
      yield* page.key("Backspace");
      const reserved =
        unwrapped(intent.submit?.source ?? "")
          .split(" ")
          .at(-1) ?? "";
      yield* page.until("the reserved source restored", (one) => draftShows(one, reserved));
      yield* page.key("Tab");
      yield* page.key("Tab");
      yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
      yield* page.key("Enter");
      yield* page.until("the manual entry running", (one) => one.shows("The manual entry ran."));
      yield* entrySettles(page, 3, "ok");
      const manual = yield* settledReading(repl);
      // The same slot, the same key and the same source — every coordinate the
      // reservation named.
      const took = manual.model.entries[intent.submit.ordinal];
      expect([took?.key, took?.source]).toEqual([intent.submit.entry, intent.submit.source]);
      // And the refused reply is credited with none of it: no work row, no
      // state and no output of that entry anywhere after it.
      const refusedAt = paneRow(page, "I did not admit an entry.");
      expect(refusedAt).toBeGreaterThan(0);
      for (const row of ENTRY_ROWS) {
        expect([row, paneRow(page, row) < refusedAt, paneCount(page, row)]).toEqual([row, true, 1]);
      }
      // Its output is on the screen once, in the Transcript's own reading of
      // the entry. The refused reply gets no associated work row.
      expect(page.screen().occurrences("The manual entry ran.")).toBe(1);

      entries = yield* until(readFile(pairedLocation(host.root, execution).entries, "utf8"));
      chat = yield* until(readFile(pairedLocation(host.root, execution).sidekick, "utf8"));
      repl.terminal.end();
      yield* awaited("the command leaving", () => repl.outcome() !== undefined);
    });

    // Cold, at a position that holds the first entry and not the second. The
    // association is read again from the same records, and the second reply's
    // work is not shown — an entry this prefix never admitted is not work this
    // reading can show.
    const calls = host.fake.prompts.length;
    yield* scoped(function* (): Operation<void> {
      const base = initialState(execution);
      const page = yield* useReplPage({
        host,
        size,
        location: encodeLocation({ ...base.route, at: earlier }),
      });
      const repl = page.repl;
      yield* page.until("the cold chat", (one) => sidekickShows(one, "That is one."));
      const counted = (said: string): number => paneCount(page, said);
      // Once, after the one reply that admitted it. Twice would be an entry
      // handed to a reply that did not submit it — which is what following the
      // latest entry rather than the record's own coordinates would do here,
      // because this prefix holds exactly one.
      expect(counted("Round 1 \u00b7 \u2713 completed")).toBe(1);
      expect(counted("the first entry ran…")).toBe(1);
      expect(counted("First round second line.")).toBe(0);
      expect(counted("the second entry ran")).toBe(0);
      expect(counted("Entry 2 \u00b7")).toBe(0);
      repl.terminal.end();
      yield* awaited("the cold command leaving", () => repl.outcome() !== undefined);
    });

    // And cold at the head, where every entry this execution admitted is in
    // the reading. The refusal is still a refusal: reopening reconciles what a
    // dead process left and retains what it finds, and what it finds here is
    // an answer already written — so nothing resurrects an association out of
    // a slot that was later filled by hand.
    yield* scoped(function* (): Operation<void> {
      const page = yield* useReplPage({
        host,
        size,
        location: encodeLocation(initialState(execution).route),
      });
      const repl = page.repl;
      yield* page.until("the cold chat at the head", (one) =>
        sidekickShows(one, "I did not admit an entry."),
      );
      const refusedAt = paneRow(page, "I did not admit an entry.");
      expect(refusedAt).toBeGreaterThan(0);
      // Its output is on the screen once, in the Transcript's own reading of
      // the entry. The refused reply gets no associated work row.
      expect(page.screen().occurrences("The manual entry ran.")).toBe(1);
      // The two replies that really did admit still carry theirs, above the
      // refusal, which is what makes its own absence an answer.
      for (const row of ENTRY_ROWS) {
        expect([row, paneRow(page, row) < refusedAt, paneCount(page, row)]).toEqual([row, true, 1]);
      }
      yield* page.press("Round 1 · ✓ completed ›");
      yield* page.until(
        "the exact retained Round in the Round pane",
        (one) =>
          one.rows[2].includes("Round 1") &&
          one.shows("the first entry ran") &&
          one.shows("First round second line."),
      );
      expect(paneCount(page, "First round second line.")).toBe(0);
      repl.terminal.end();
      yield* awaited("the second cold command leaving", () => repl.outcome() !== undefined);
    });
    // And reading it asked nobody anything and wrote nothing.
    expect(host.fake.prompts).toHaveLength(calls);
    expect(yield* until(readFile(pairedLocation(host.root, execution).entries, "utf8"))).toBe(
      entries,
    );
    expect(yield* until(readFile(pairedLocation(host.root, execution).sidekick, "utf8"))).toBe(
      chat,
    );
  });
});

/**
 * Tier TE — the names a person published, and what a reply really does with them.
 *
 * The seed is an ordinary entry a person runs, the binding it publishes is the
 * one the reply reads, and the program the reply writes iterates that binding
 * with `<Each>` rather than carrying the names itself. Two arms differ in one
 * name and in nothing else, which is what makes the greetings evidence rather
 * than a transcript: a reply that wrote its greetings out by hand would answer
 * both arms identically.
 */
describe("Tier TE — a published binding becomes real greetings, and then a real table", () => {
  beforeEach(journalBeforeEach(OWNER));
  /** What the first arm publishes. */
  const FIRST = ["Ada", "Grace", "Linus"];
  /** The same arm with one name replaced, and nothing else changed. */
  const SECOND = ["Ada", "Grace", "Margaret"];

  /**
   * An ordinary seed entry, as a person types it.
   *
   * An evaluated block because that is what publishes a *root* binding: a
   * `<Let>` introduces a value for the document it is in, and the map a reply
   * reads is the one each entry durably published.
   */
  function seed(names: readonly string[]): string {
    return [
      "```js eval",
      `const names = ${JSON.stringify(names)};`,
      "```",
      "",
      "<Output>Names published.</Output>",
      "",
    ].join("\n");
  }

  /**
   * The greetings program, on one line.
   *
   * One line because the row below compares the draft's literal bytes on the
   * real screen, and the draft field draws one row — several lines would show
   * the last of them under a count of the rest, which is a reading of the
   * field rather than of the draft.
   */
  const GREETINGS = '<Output><Each in={names} let="name">Hello, {name}! </Each></Output>';

  /** The table program, which is read back through the entry it became. */
  const TABLE = [
    "<Output>",
    "| name |",
    "| --- |",
    '<Each in={names} let="name">| {name} |',
    "</Each>",
    "</Output>",
  ].join("\n");

  /** A reply that captures one program and fills the shared draft with it. */
  function fills(program: string, said: string): string {
    return [
      '<Let as="code" select="code">',
      "```xmd",
      program,
      "```",
      "</Let>",
      "<REPL.EntryInput>{code}</REPL.EntryInput>",
      `<Output>${said}</Output>`,
      "",
    ].join("\n");
  }

  /** The same, and it submits what it filled. */
  function submits(program: string, said: string): string {
    return [
      '<Let as="code" select="code">',
      "```xmd",
      program,
      "```",
      "</Let>",
      "<REPL.EntryInput>{code}</REPL.EntryInput>",
      "<REPL.Submit />",
      `<Output>${said}</Output>`,
      "",
    ].join("\n");
  }

  /**
   * One arm of the journey, driven through the real mounted command.
   *
   * The same driver for both arms: a seed a person runs, a message whose reply
   * reads the published map and fills the draft, a held response released into
   * a submission, and a second message that revises the entry as a table.
   */
  function* arm(names: readonly string[]): Operation<{
    readonly published: unknown;
    readonly heldDraft: ScreenReading;
    readonly heldEntries: readonly string[];
    readonly greeting: { readonly source: string; readonly output: string };
    readonly table: { readonly source: string; readonly output: string };
    readonly greetingAfter: { readonly source: string; readonly output: string };
    readonly receipts: readonly string[];
    readonly conversations: number;
    readonly chatHas: (text: string) => boolean;
  }> {
    const page = yield* useReplPage();
    const repl = page.repl;

    // The seed, as a person's own entry: pasted into the draft and run. The
    // draft shows its own source, so the entry's outcome is what says it ran.
    yield* pasteDraft(page, seed(names));
    yield* page.key("Tab");
    yield* page.key("Tab");
    yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
    yield* page.key("Enter");
    yield* entrySettles(page, 1, "ok");
    yield* page.until("the seed entry publishing its names", (one) =>
      one.shows("Names published."),
    );

    // The reply reads what that entry published, then prepares the greetings
    // from it — and the response that would submit them is held at the
    // transport, so the draft can be read while nothing has run.
    repl.fake.script({ reply: "<REPL.Bindings />\n" });
    repl.fake.script({ reply: fills(GREETINGS, "Prepared the greetings.") });
    repl.fake.script({ held: true, reply: "<REPL.Submit />\n<Output>Submitted it.</Output>\n" });
    repl.fake.script({ reply: "<Output>Thanks for the receipt.</Output>\n" });

    yield* sendMessage(page, "greet");
    yield* repl.fake.holdingTurns(1);
    yield* intoDraft(page);
    yield* page.key("Home");
    yield* page.until(
      "the draft holding the prepared greetings",
      (one) => one.found("<Each in={names}", DRAFT_VALUE) > 0,
    );

    // What the draft is holding, and what has run: a fill alone starts nothing,
    // so the seed is still the only entry there is.
    const heldDraft = page.screen();
    const held = yield* settledReading(repl);

    repl.fake.releaseTurn();
    yield* page.until("the reply answering about its own entry", (one) =>
      saidBySidekick(one, "Thanks for the receipt."),
    );

    const after = yield* settledReading(repl);
    const feedback = yield* page.until(
      "the prepared greetings feedback",
      (one) => one.found("[X] REPL.EntryInput result sent to Sidekick", SIDEKICK_PANE) === 1,
    );
    expect(feedback.found("<REPL.EntryInput", SIDEKICK_PANE)).toBe(0);
    expect(feedback.found("## REPL.EntryInput", SIDEKICK_PANE)).toBe(0);

    // A second message in the same conversation, revising the same names as a
    // table. It prepares and submits in one response, so nothing is held.
    repl.fake.script({ reply: submits(TABLE, "Revised it as a table.") });
    repl.fake.script({ reply: "<Output>Table receipt.</Output>\n" });

    yield* sendMessage(page, "table");
    yield* page.until("the table being answered", (one) => saidBySidekick(one, "Table receipt."));

    const finished = yield* settledReading(repl);
    const conversations = new Set(
      finished.chat
        .filter((record) => record.kind === "message")
        .map((record) => (record.kind === "message" ? record.conversation : "")),
    );
    const screen = page.screen().rows.join("\n");

    const greetingEntry = finished.model.entries[1];
    const tableEntry = finished.model.entries[2];
    return {
      published: JSON.parse(repl.fake.prompts[1] ?? ""),
      heldDraft,
      heldEntries: held.model.entries.map((entry) => entry.key),
      greeting: {
        source: after.model.entries[1]?.source ?? "",
        output: after.model.entries[1]?.terminal?.output ?? "",
      },
      table: {
        source: tableEntry?.source ?? "",
        output: tableEntry?.terminal?.output ?? "",
      },
      greetingAfter: {
        source: greetingEntry?.source ?? "",
        output: greetingEntry?.terminal?.output ?? "",
      },
      receipts: [...repl.fake.prompts],
      conversations: conversations.size,
      chatHas: (text: string) => screen.includes(text),
    };
  }

  it("TE1: the names a seed published become the greetings a real entry prints", function* () {
    const ran = yield* arm(FIRST);

    // The map the provider was handed is the one that entry published, detached
    // and whole, with nothing of the host's own in it.
    expect(ran.published).toEqual({ names: FIRST });

    // Held at the transport with the draft filled: the program is there, byte
    // for byte, and the seed is still the only entry that has run.
    expect(ran.heldDraft.found("<Each in={names}", DRAFT_VALUE)).toBe(1);
    expect(ran.heldEntries).toEqual(["entry-1"]);

    // The entry that ran is the draft that was held, and its output is the
    // greetings those three names make — stated from the names rather than read
    // back off the program.
    expect(ran.greeting.source).toBe(GREETINGS);
    for (const name of FIRST) {
      expect(ran.greeting.output).toContain(`Hello, ${name}!`);
    }

    // The receipt names that exact entry and carries no body.
    expect(ran.receipts[3] ?? "").toContain("Entry entry-2 completed.");
    expect(ran.receipts[3] ?? "").not.toContain("<Each in={names}");

    // The table is a second real entry in the same conversation, and every name
    // is a row of it.
    expect(formatSource(TABLE)).toEqual(Ok(ran.table.source));
    expect(ran.table.source).not.toBe(TABLE);
    for (const name of FIRST) {
      expect(ran.table.output).toContain(`| ${name} |`);
    }
    expect(ran.receipts[5] ?? "").toContain("Entry entry-3 completed.");
    expect(ran.conversations).toBe(1);

    // And the greetings entry is untouched by the revision: the same source and
    // the same output it settled with.
    expect(ran.greetingAfter).toEqual(ran.greeting);

    expect(ran.chatHas("Prepared the greetings.")).toBe(true);
    expect(ran.chatHas("Revised it as a table.")).toBe(true);
    expect(ran.chatHas("<REPL.EntryInput")).toBe(false);
    expect(ran.chatHas("## REPL.EntryInput")).toBe(false);
  });

  it("TE1: changing one published name changes the greetings and the table", function* () {
    const ran = yield* arm(SECOND);

    expect(ran.published).toEqual({ names: SECOND });
    expect(ran.heldDraft.found("<Each in={names}", DRAFT_VALUE)).toBe(1);

    // The program is the same program. What changed is the binding it reads,
    // and that is what the output has to show.
    expect(ran.greeting.source).toBe(GREETINGS);
    for (const name of SECOND) {
      expect(ran.greeting.output).toContain(`Hello, ${name}!`);
      expect(ran.table.output).toContain(`| ${name} |`);
    }

    // No cell of the arm before this one survives anywhere in either output.
    expect(ran.greeting.output).not.toContain("Linus");
    expect(ran.table.output).not.toContain("Linus");
  });
});

/**
 * Tier TE — an entry that failed, and the entry that corrects it (#883, J11).
 *
 * The mounted connection between the two, which is what remained: the owner's
 * existing provider-failure, Incomplete and explicit-Retry rows are the
 * contrasting boundary and are not repeated here, and R6's startup and cleanup
 * rows own the teardown one. What this proves is that a real failed entry's own
 * receipt reaches the conversation that submitted it, and that the correction it
 * authors becomes a second real entry while the first stays exactly as it failed.
 */
describe("Tier TE — a failed entry is corrected as a new entry", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("TE2: the failure goes back to its owner, which submits a corrected entry", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;

    // The failing entry fixture these rows already use: a real entry that is
    // admitted, runs, and settles badly.
    const failing = [
      '<Let as="code" select="code">',
      "````xmd",
      "```js eval",
      'throw new Error("entry failed on purpose");',
      "```",
      "````",
      "</Let>",
      "<REPL.EntryInput>{code}</REPL.EntryInput>",
      "<REPL.Submit />",
      "<Output>Submitted the first one.</Output>",
      "",
    ].join("\n");

    repl.fake.script({ reply: failing });
    repl.fake.script({ reply: entrySource("fixed", "it runs now", "{fixed}") });
    repl.fake.script({ reply: "<Output>Corrected it.</Output>\n" });

    yield* sendMessage(page, "run this");
    yield* page.until("the correction being answered", (one) =>
      saidBySidekick(one, "Corrected it."),
    );

    const read = yield* settledReading(repl);
    const [failed, corrected] = read.model.entries;

    // The first entry really ran and really failed, with its own reason.
    expect(failed?.key).toBe("entry-1");
    expect(failed?.terminal?.status).toBe("err");
    expect(failed?.source).toContain("entry failed on purpose");

    // Its own receipt went back to the conversation that submitted it: the
    // entry, its actual reason, and the read instruction for its output — not a
    // refused submission, which would have it try to submit the same thing again.
    const receipt = repl.fake.prompts[1] ?? "";
    expect(receipt).toContain("Entry entry-1 failed");
    expect(receipt).toContain("entry failed on purpose");
    expect(receipt).toContain("Inspect its saved evidence with <REPL.Entry.Journal entry={1} />.");
    expect(receipt).not.toContain("REPL.Submit refused");

    // And the correction is a *different* entry, admitted through the same
    // ordinary path, which succeeded.
    expect(corrected?.key).toBe("entry-2");
    expect(corrected?.terminal?.status).toBe("ok");
    expect(corrected?.source).not.toContain("entry failed on purpose");
    expect(corrected?.terminal?.output).toContain("it runs now");
    expect(repl.fake.prompts[2] ?? "").toContain("Entry entry-2 completed.");

    // The failed entry is still the failed entry: nothing rewrote its source,
    // its outcome or its reason to make the correction look like a repair of it.
    expect(failed?.terminal?.status).toBe("err");
    expect(read.model.entries).toHaveLength(2);

    // One conversation owns both.
    const conversations = new Set(
      read.chat
        .filter((record) => record.kind === "message")
        .map((record) => (record.kind === "message" ? record.conversation : "")),
    );
    expect(conversations.size).toBe(1);
  });
});

describe("Tier SS — the Sessions facts one real conversation establishes", () => {
  it("SS1: one turn keeps one row key from begin, through its saved Prompt, to its reply", function* () {
    const entered = withResolvers<void>();
    const release = withResolvers<void>();
    // A control the response's root suspends in, which is the only way to hold
    // a turn *between* its canonical record being saved and the reply that
    // record's program produces. Those are two facts and this row is about
    // telling them apart.
    const held = yield* useHarness(undefined, {
      *fill(): Operation<Result<void>> {
        entered.resolve();
        yield* release.operation;
        return Ok(undefined);
      },
    });
    held.fake.script({ reply: "<REPL.EntryInput>held while evaluating</REPL.EntryInput>\n" });
    // The fill owes the agent an account of what it did, so the exchange has an
    // automatic follow-up after it. Scripted so that follow-up answers rather
    // than failing for a reason this row is not about.
    held.fake.script({ reply: "<Output>Noted.</Output>\n" });

    const sending = yield* spawn(() => held.owner.message("one ask"));
    yield* held.fake.startedTurns(1);

    /** The Sessions rows this owner's own facts compose, by their actual keys. */
    const rowsNow = (): readonly { key: string; state: string; running: boolean }[] => {
      const read = held.owner.reading;
      if (!read.ok) {
        throw read.error;
      }
      return sidekickTurnRows(read.value, held.owner.live).map((one) => ({
        key: one.key,
        state: one.state,
        running: one.running,
      }));
    };

    // Generating: one row, the live one, keyed by the response this owner
    // registered before it handed the request over.
    const generating = rowsNow();
    expect(generating).toHaveLength(1);
    expect(generating[0]?.running).toBe(true);
    expect(generating[0]?.state).toBe("generating");
    const key = generating[0]?.key;
    expect(key).toBeDefined();
    // No saved turn yet: the row exists because the turn does, not because a
    // record does, and it names no canonical ordinal it has not been told.
    const before = held.owner.reading;
    if (!before.ok) {
      throw before.error;
    }
    expect(before.value.turns).toEqual([]);
    expect(held.owner.live?.turn).toBeNull();

    yield* entered.operation;
    // The provider's turn has been saved and its program is now running. The
    // row is the *same* row — the same key, not a second one with a matching
    // title — and the two facts it now carries are separate: it names the
    // canonical turn its record was saved as, and it says the reply that turn
    // produced is still being evaluated.
    const evaluating = rowsNow();
    expect(evaluating).toHaveLength(1);
    expect(evaluating[0]?.key).toBe(key);
    expect(evaluating[0]?.state).toBe("evaluating the reply");
    expect(held.owner.live?.phase).toBe("evaluating");
    // Before publication this row named no saved turn; now it names the one
    // the canonical record actually is.
    expect(held.owner.live?.turn).toBe(1);

    // And the files say the same thing, which is what makes it the turn's
    // record rather than this owner's recollection: the saved Prompt is on
    // disk and no reply has been published against it.
    const written = yield* records(held.execution);
    expect(
      written.filter(
        // Narrowed by the discriminant each record carries: an `event` record
        // holds its own serialized durable event, and what makes this one the
        // canonical Prompt is that event naming an agent prompt.
        (one) => one.kind === "event" && one.event.includes("agent_prompt"),
      ),
    ).toHaveLength(1);
    expect(written.some((one) => one.kind === "response")).toBe(false);

    release.resolve();
    const answered = yield* sending;
    if (!answered.ok) {
      throw answered.error;
    }
    // Settled, and still exactly one row under the same key: the outcome
    // replaced what the row says and never what the row is. The follow-up the
    // fill owed is its own turn beside it, under a key of its own.
    const settledRows = rowsNow();
    expect(settledRows.filter((one) => one.key === key)).toEqual([
      { key, state: "completed", running: false },
    ]);
    expect(new Set(settledRows.map((one) => one.key)).size).toBe(settledRows.length);
  });

  it("SS6: a failed successor is its own turn, and an automatic turn is labelled", function* () {
    const held = yield* useHarness();
    // A first turn that answers and reads something, so the exchange owes an
    // automatic follow-up: that follow-up is agent work carrying a response's
    // results rather than anything a person said.
    held.fake.script({
      reply: ["<Output>First answer.</Output>", "<REPL.Bindings />", ""].join("\n"),
    });
    held.fake.script({ reply: "<Output>Second answer.</Output>\n" });
    // And then a message whose turn the provider does not finish.
    held.fake.script({ reply: "<Output>Half said.</Output>\n", stopReason: "max_tokens" });

    const first = yield* held.owner.message("the first ask");
    if (!first.ok) {
      throw first.error;
    }
    const second = yield* held.owner.message("the second ask");
    if (!second.ok) {
      throw second.error;
    }

    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    const turns = reading.value.turns;
    // Three turns, each its own: the person's first, the automatic follow-up
    // its read owed, and the person's second which the provider failed.
    expect(turns.map((one) => [one.turn, one.status, one.asked, one.title])).toEqual([
      [1, "completed", "person", "the first ask"],
      [2, "completed", "automatic", undefined],
      [3, "failed", "person", "the second ask"],
    ]);
    // Each names the conversation its own record names, and every one of them
    // is nonempty here because every turn really started.
    expect(new Set(turns.map((one) => one.sessionKey === undefined))).toEqual(new Set([false]));
    expect(new Set(turns.map((one) => one.conversation)).size).toBe(1);
    expect(new Set(turns.map((one) => one.agent))).toEqual(new Set([AGENT]));

    // The failed turn's own account is the safe incomplete projection of what
    // it streamed, with its own reason — and it collides with neither reply
    // before it.
    expect(turns[2]?.reply).toBeUndefined();
    expect(turns[2]?.incomplete?.output).toBe("Half said.");
    expect(turns[2]?.incomplete?.failure).toContain("max_tokens");
    expect(turns[0]?.reply?.output).toBe("First answer.");
    expect(turns[1]?.reply?.output).toBe("Second answer.");

    // Reopened cold, the same files say the same thing: none of this is this
    // process having remembered it.
    const cold = yield* held.repository.open(held.execution.id);
    const projected = projectSidekick(yield* (cold.chat as PairedChatStorage).writer.readAll());
    if (!projected.ok) {
      throw projected.error;
    }
    expect(projected.value.turns.map((one) => [one.turn, one.status, one.asked])).toEqual([
      [1, "completed", "person"],
      [2, "completed", "automatic"],
      [3, "failed", "person"],
    ]);
  });

  it("SS6: Stop before acknowledgement leaves no saved turn and no cold row", function* () {
    const held = yield* useHarness();
    // A turn that says something and never settles, so Stop interrupts a
    // generation genuinely in flight.
    held.fake.script({ manual: true, reply: "<Output>Never saved.</Output>\n" });

    const sending = yield* spawn(() => held.owner.message("say it"));
    yield* held.fake.startedTurns(1);
    yield* held.owner.stop();
    yield* sending;

    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    // No saved turn at all: the provider never finished one, so nothing is
    // inferred from the text, the message id or the order anything happened in.
    expect(reading.value.turns).toEqual([]);
    expect(reading.value.chat.map((item) => item.kind)).toEqual(["person"]);
    // And the key this owner observed is the one it actually observed, which
    // for a turn that never reported one is none at all.
    expect(held.owner.observed).toEqual([]);
    expect(held.owner.live).toBeUndefined();

    // Cold, the files invent none of it.
    const cold = yield* held.repository.open(held.execution.id);
    const projected = projectSidekick(yield* (cold.chat as PairedChatStorage).writer.readAll());
    if (!projected.ok) {
      throw projected.error;
    }
    expect(projected.value.turns).toEqual([]);
    // The message really is on disk, which is what says this run got as far as
    // asking: no saved turn is an absence of a turn rather than of a cycle.
    expect(projected.value.chat.map((item) => item.kind)).toEqual(["person"]);
  });
});

/**
 * Tier R5 — IN6: one capture, many responses, each with its own records.
 *
 * The controls a reply writes are sealed once, when the conversation opens. So
 * the two things a later response needs are not the same thing any more, and
 * these rows separate them: the *control* is the one the capture sealed, and
 * what it answers with is read now rather than remembered from setup. A frozen
 * reading would be the obvious way to get this wrong — a reply asking what is
 * published would be told what was published when its conversation opened.
 *
 * Beside that, the association: two responses in one conversation file their own
 * ordered pairs and are told their own results, and an ordinary failure in the
 * middle does not move either.
 */
describe("Tier R5 — one capture, and each response's own records", () => {
  it("R5: a later response reads a fact that changed, through the captured control", function* () {
    const held = yield* useHarness();

    // Nothing is published yet, and the first response reads that.
    held.fake.script({ reply: "<REPL.Bindings />\n" });
    held.fake.script({ reply: "<Output>Nothing yet.</Output>\n" });
    const first = yield* held.owner.message("what is published?");
    if (!first.ok) {
      throw first.error;
    }
    expect(JSON.parse(held.fake.prompts[1] ?? "")).toEqual({});

    // A real entry runs and publishes a root binding. This is the REPL fact
    // changing between responses — not a value this row injected.
    const prepared = [
      '<Let as="code" select="code">',
      "````xmd",
      "```js eval",
      'const published = "after the entry";',
      "```",
      "",
      "<Output>{published}</Output>",
      "````",
      "</Let>",
      "<REPL.EntryInput>{code}</REPL.EntryInput>",
      "<REPL.Submit />",
      "<Output>Submitted it.</Output>",
      "",
    ].join("\n");
    held.fake.script({ reply: prepared });
    held.fake.script({ reply: "<Output>Thanks.</Output>\n" });
    const ran = yield* held.owner.message("run a greeting");
    if (!ran.ok) {
      throw ran.error;
    }
    // Two writes are designated, so this message takes a second turn and the
    // answer is the reply to the receipt. What matters here is that the entry
    // really ran: its draft was filled and its submission was accepted.
    expect(ran.value.output).toContain("Thanks.");

    // A third response reads the same control again — the one sealed when this
    // conversation opened — and is told the *new* value. A control closed over
    // a reading taken at setup would still answer the empty map here.
    held.fake.script({ reply: "<REPL.Bindings />\n" });
    held.fake.script({ reply: "<Output>Read it again.</Output>\n" });
    const again = yield* held.owner.message("what is published now?");
    if (!again.ok) {
      throw again.error;
    }
    // The feedback turn is the last one sent, and this response ran one
    // designated control — so what it carries is that control's value with
    // nothing round it, exactly as the single-result case always does.
    const latest = held.fake.prompts.at(-1) ?? "";
    expect(JSON.parse(latest)).toEqual({ published: "after the entry" });
  });

  it("R5: each response files its own ordered pairs, across an ordinary failure", function* () {
    const held = yield* useHarness("fail-here");

    // One response that runs a real control and then fails at its second fill.
    // The control before the failure happened; what comes after it does not.
    // A designated control that ran still owes its feedback, so the correction
    // turn the product sends is scripted here — that is this conversation's own
    // sequence rather than an arrangement around it.
    held.fake.script({
      reply: [
        "<REPL.Bindings />",
        "<REPL.EntryInput>fail-here</REPL.EntryInput>",
        "<Output>Before.</Output>",
        "",
      ].join("\n"),
    });
    held.fake.script({ reply: "<Output>Carrying on from there.</Output>\n" });
    const failed = yield* held.owner.message("read and then fail");
    if (!failed.ok) {
      throw failed.error;
    }
    expect(failed.value.output).toContain("Carrying on from there.");

    // A second response, with its own control.
    held.fake.script({ reply: "<REPL.Environment />\n" });
    held.fake.script({ reply: "<Output>Done.</Output>\n" });
    const next = yield* held.owner.message("and now the environment");
    if (!next.ok) {
      throw next.error;
    }
    expect(next.value.output).toContain("Done.");

    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    // The failing response ran as turn 1, and the next message's as turn 3.
    const retained = yield* records(held.execution);
    const failing = responseFor(retained, 1);
    const following = responseFor(retained, 3);
    expect(following).not.toBe(failing);
    // Each pair under the response that ran it, in the order that response
    // admitted it — read off the retained history rather than counted from the
    // prompts, because what is under test is which response a record belongs
    // to and a count cannot say that.
    expect(
      reading.value.operations.map((one) => ({
        response: one.response,
        order: one.order,
        component: one.component,
        status: one.status,
      })),
    ).toEqual([
      // Both of the failing response's own pairs, in the order it admitted
      // them: the read that happened, then the fill that failed. A failure is
      // recorded as the outcome it was rather than dropped.
      { response: failing, order: 0, component: "REPL.Bindings", status: "ok" },
      { response: failing, order: 1, component: "REPL.EntryInput", status: "failed" },
      // And the next response's control, independently associated and ordered
      // from zero again — its own response rather than a continuation of the
      // one that failed.
      { response: following, order: 0, component: "REPL.Environment", status: "ok" },
    ]);
    // One conversation throughout, so these are three responses of the same
    // chat rather than of two chats.
    expect(new Set(reading.value.operations.map((one) => one.conversation)).size).toBe(1);
    // Said as the failure it guards against: nothing the failing response ran
    // is filed under the response that came after it.
    expect(
      reading.value.operations.filter(
        (one) => one.response === following && one.component !== "REPL.Environment",
      ),
    ).toEqual([]);

    // And what was delivered was delivered to this conversation, established by
    // the canonical turn that carried it rather than by a record of ours.
    expect(reading.value.delivered.map((one) => one.conversation)).toEqual([reading.value.active]);
  });
});

/**
 * Tier R5 — IN6: two Sidekick owners alive at once, each with its own controls.
 *
 * Capture moved from per-response definitions to definitions installed and
 * sealed once per conversation, and that is what makes this row necessary. The
 * controls-suite rows evaluate two canonical host captures one after the other,
 * which cannot see the failure that matters here: a Sidekick assembly that
 * reused the most recently opened owner's controls while both conversations
 * were alive would satisfy a sequential helper and lose somebody's chat.
 *
 * So both owners here are whole ones, each with its own repository, its own
 * session, its own scripted provider and its own conversation, and neither is
 * closed before the other opens. Both conversations are open before the
 * observation, and the second owner's capture and evaluation happen while the
 * first owner's response is suspended inside a control it already ran.
 *
 * What tells the two apart is a real REPL fact rather than anything written
 * into the reply: each session has run one entry of its own, and the two owners
 * are sent the same control source byte for byte.
 */
describe("Tier R5 — two live owners, and the controls each conversation captured", () => {
  /** What each REPL's own entry prints, so the two readings cannot be confused. */
  const FIRST = "the first chat's own entry";
  const SECOND = "the second chat's own entry";

  /**
   * The one reply both owners are sent, byte for byte.
   *
   * A read and then a write, so both classes of control are observed rather
   * than only the one that answers. The read names `entry-1` — which both
   * sessions have, holding different text — so an answer from the wrong REPL is
   * a different string rather than a refusal.
   */
  const SHARED = [
    "<REPL.Entry.Output entry={1} />",
    "<REPL.EntryInput>a prepared body</REPL.EntryInput>",
    "<Output>Read it.</Output>",
    "",
  ].join("\n");

  /** One harness, and the way into the scope it is held open in. */
  interface Held extends Harness {
    /** Run one operation inside this harness's own scope. */
    run<T>(work: () => Operation<T>): Operation<T>;
  }

  /**
   * One whole harness, held open in a task of its own.
   *
   * Two cannot be acquired in one scope: each registers the agent components,
   * and the engine refuses two registrations of a name at one scope rather than
   * letting one of them silently win — it says to shadow in a nested scope
   * instead, and a task is one. The task then suspends, so both harnesses stay
   * live for the whole row, and the row's own scope is what finally halts them.
   *
   * Its work runs in that same scope rather than in the caller's, because the
   * REPL host each harness installs is installed there: a message sent from out
   * here would be a conversation looking for a host that is not above it. That
   * is also what a command does — one host per command — so the indirection is
   * the arrangement rather than a way around it.
   *
   * Handed back through a resolver rather than after a count of turns, because
   * a spawned task starts a turn late.
   */
  function* holding(extra: Parameters<typeof useHarness>[1] = {}): Operation<Held> {
    const ready = withResolvers<Held>();
    yield* spawn(function* (): Operation<void> {
      const harness = yield* useHarness(undefined, extra);
      const scope = yield* useScope();
      ready.resolve({ ...harness, run: (work) => scope.run(work) });
      yield* suspend();
    });
    return yield* ready.operation;
  }

  /** This chat's control intents, as the records it wrote hold them. */
  function controlsIn(
    held: readonly SidekickRecord[],
  ): { conversation: string; response: string; order: number; component: string }[] {
    return held.flatMap((record) =>
      record.kind === "control"
        ? [
            {
              conversation: record.conversation,
              response: record.response,
              order: record.order,
              component: record.component,
            },
          ]
        : [],
    );
  }

  /** One control intent, as this owner's own conversation records it. */
  function ownControl(
    owner: SidekickOwner,
    response: string,
    order: number,
    component: string,
  ): { conversation: string; response: string; order: number; component: string } {
    return { conversation: active(owner), response, order, component };
  }

  /** This owner's reading of its own history, refused loudly. */
  function read(owner: SidekickOwner): SidekickReading {
    const held = owner.reading;
    if (!held.ok) {
      throw held.error;
    }
    return held.value;
  }

  /** The conversation this owner is in. */
  function active(owner: SidekickOwner): string {
    const conversation = read(owner).active;
    if (conversation === undefined) {
      throw new Error("this owner is in no conversation yet");
    }
    return conversation;
  }

  /** Every reply this owner's chat holds, in order. */
  function replies(owner: SidekickOwner): string[] {
    return read(owner).chat.flatMap((item) => (item.kind === "reply" ? [item.text] : []));
  }

  /** One real entry of this REPL's own, run as a person runs one. */
  function* seeded(held: Held, text: string): Operation<void> {
    const admitted = yield* held.run(() => held.session.submit(`<Output>${text}</Output>\n`));
    if (!admitted.ok) {
      throw admitted.error;
    }
    yield* held.run(() => held.session.join());
    expect(held.session.model.entries).toHaveLength(1);
    expect(held.session.model.entries[0]?.terminal?.output).toContain(text);
  }

  /** One message, through this owner, in this owner's own scope. */
  function said(held: Held, text: string): Operation<Result<SidekickTurn>> {
    return held.run(() => held.owner.message(text));
  }

  it("R5: the same reply in two live conversations reads and records only its own", function* () {
    const entered = withResolvers<void>();
    const release = withResolvers<void>();

    // The first owner's fill suspends, which is what lets its response be left
    // live and mid-control while the second owner works. Only the fill differs
    // between the two harnesses; the reply they are sent does not.
    const one = yield* holding({
      *fill(): Operation<Result<void>> {
        entered.resolve();
        yield* release.operation;
        return Ok(undefined);
      },
    });
    const other = yield* holding();

    yield* seeded(one, FIRST);
    yield* seeded(other, SECOND);

    // Both conversations opened and activated, before any observation.
    one.fake.script({ reply: "<Output>Open.</Output>\n" });
    other.fake.script({ reply: "<Output>Open.</Output>\n" });
    const opened = yield* said(one, "open this one");
    if (!opened.ok) {
      throw opened.error;
    }
    const alsoOpened = yield* said(other, "open that one");
    if (!alsoOpened.ok) {
      throw alsoOpened.error;
    }
    expect(active(one.owner)).not.toBe(active(other.owner));

    one.fake.script({ reply: SHARED });
    one.fake.script({ reply: "<Output>Thanks.</Output>\n" });
    other.fake.script({ reply: SHARED });
    other.fake.script({ reply: "<Output>Thanks.</Output>\n" });
    other.fake.script({ reply: SHARED });
    other.fake.script({ reply: "<Output>Thanks.</Output>\n" });

    // The second owner's whole cycle, with both conversations live. Both writes
    // are designated, so the message takes a second turn: what it answers with
    // is that turn's reply, and the response that ran the controls is the one
    // before it in the chat.
    const answered = yield* said(other, "read and prepare");
    if (!answered.ok) {
      throw answered.error;
    }
    expect(answered.value.output).toContain("Thanks.");
    expect(replies(other.owner)).toContain("Read it.");

    // Its read answered from its own REPL. The source named `entry-1` and both
    // sessions have one, so this is the fact that distinguishes the handles: an
    // owner holding the other's captured controls would read the other's entry.
    const toOther = other.fake.prompts[2] ?? "";
    expect(toOther).toContain("## REPL.Entry.Output");
    expect(toOther).toContain(SECOND);
    expect(toOther).not.toContain(FIRST);
    // And its write reached its own session's draft, while the first owner's is
    // untouched — nothing of this cycle belonged to that conversation.
    expect(other.state().draft).toBe("a prepared body");
    expect(one.state().draft).toBe("");

    // Now the first owner's response, left suspended inside its own fill.
    const held = yield* spawn(() => said(one, "read and prepare"));
    yield* entered.operation;
    expect(one.owner.busy).toBe(true);
    // Both conversations are not merely open but working: one is mid-response
    // and the other is about to run a whole cycle of its own, which is the
    // state two sequential captures cannot reach.
    expect(active(one.owner)).not.toBe(active(other.owner));

    const again = yield* said(other, "read and prepare again");
    if (!again.ok) {
      throw again.error;
    }
    // Still its own REPL, with the other conversation's response in flight.
    const toOtherAgain = other.fake.prompts[4] ?? "";
    expect(toOtherAgain).toContain(SECOND);
    expect(toOtherAgain).not.toContain(FIRST);
    expect(one.owner.busy).toBe(true);

    // Released, and the first owner finishes the response it was holding.
    release.resolve();
    const finished = yield* held;
    if (!finished.ok) {
      throw finished.error;
    }
    expect(finished.value.output).toContain("Thanks.");
    expect(replies(one.owner)).toContain("Read it.");

    // The same source, the other REPL's answer.
    const toOne = one.fake.prompts[2] ?? "";
    expect(toOne).toContain("## REPL.Entry.Output");
    expect(toOne).toContain(FIRST);
    expect(toOne).not.toContain(SECOND);

    // Each owner asked its own provider, and only its own: a call that had
    // crossed would show as a turn on the wrong one.
    expect(one.fake.prompts).toHaveLength(3);
    expect(other.fake.prompts).toHaveLength(5);

    // And the records. Each chat holds its own controls, in admission order,
    // under its own conversation and its own response — and names the other
    // conversation nowhere at all.
    const oneRecords = yield* records(one.execution);
    const otherRecords = yield* records(other.execution);
    const oneReads = responseFor(oneRecords, 2);
    const otherReads = responseFor(otherRecords, 2);
    const otherAgain = responseFor(otherRecords, 4);
    expect(controlsIn(oneRecords)).toEqual([
      ownControl(one.owner, oneReads, 0, "REPL.Entry.Output"),
      ownControl(one.owner, oneReads, 1, "REPL.EntryInput"),
    ]);
    expect(controlsIn(otherRecords)).toEqual([
      ownControl(other.owner, otherReads, 0, "REPL.Entry.Output"),
      ownControl(other.owner, otherReads, 1, "REPL.EntryInput"),
      ownControl(other.owner, otherAgain, 0, "REPL.Entry.Output"),
      ownControl(other.owner, otherAgain, 1, "REPL.EntryInput"),
    ]);
    expect(JSON.stringify(oneRecords)).not.toContain(active(other.owner));
    expect(JSON.stringify(otherRecords)).not.toContain(active(one.owner));
    // Neither session ran the other's entry either: one apiece, each its own.
    expect(one.session.model.entries).toHaveLength(1);
    expect(other.session.model.entries).toHaveLength(1);
  });
});

/**
 * Tier EI — a saved failure explains itself (#932).
 *
 * The history these rows read is produced here, by really running an entry
 * whose nine agent turns are the ones `fixtures/repl/issue-932/history.ts`
 * states: eight that complete, and a ninth that streams a complete ballot and
 * ends failed. Every prompt captures its reply, so the entry prints nothing at
 * all — which is the situation a reader is in when an entry fails and its
 * output is empty.
 *
 * What the rows then drive is one real Sidekick exchange over that history:
 * the owner, the conversation, the response ceiling, the controls and the
 * designated feedback are all the production ones, and the provider is the
 * same scripted one every journey row uses.
 */
describe("Tier EI — four reads make a saved failure diagnosable", () => {
  /** The entry history every row here starts from, really run. */
  function* savedFailure(held: Harness): Operation<void> {
    for (const reply of PROMPT_REPLIES) {
      held.fake.script({ reply });
    }
    held.fake.script({ reply: BALLOT_REPLY, stopReason: STOP_REASON });
    const failing = yield* held.session.submit(FAILED_ENTRY);
    if (!failing.ok) {
      throw failing.error;
    }
    // Joined and not checked: this entry is supposed to fail, and its outcome
    // is what the rows below read.
    yield* failing.value.join();
    const settling = yield* held.session.submit(SETTLED_ENTRY);
    if (!settling.ok) {
      throw settling.error;
    }
    const settled = yield* settling.value.join();
    if (!settled.ok) {
      throw settled.error;
    }
  }

  /** This execution's entry file, which no read may change. */
  function entryFile(held: Harness): string {
    const chat = held.execution.chat;
    if (chat.form !== "paired") {
      throw new Error("this execution has no published pair");
    }
    return chat.location.entries;
  }

  /**
   * How many turns the provider has already answered.
   *
   * The entry's own nine turns reach the same scripted provider, so a row that
   * counted from zero would be reading a watch request where it meant to read
   * the feedback its own exchange produced.
   */
  function answeredSoFar(held: Harness): number {
    return held.fake.prompts.length;
  }

  /** One JSON page a turn was sent, parsed as the value it is. */
  function page(text: string): Record<string, unknown> {
    const parsed = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error(`that feedback is not one page: ${text.slice(0, 120)}`);
    }
    return parsed as Record<string, unknown>;
  }

  it("1006 E1/E7: the failed receipt leads to saved command diagnostics and a targeted unsubmitted correction", function* () {
    let launches = 0;
    const held = yield* useHarness(undefined, {
      entryInstallation: {
        *install() {
          yield* useNormalizedOutput();
          yield* API.Process.around({
            *exec([options], next) {
              launches += 1;
              return yield* next(options);
            },
          });
        },
      },
    });
    const source =
      "```bash silent exec\nprintf '%s\\n' 'startup refused: pass --profile local' >&2\nsleep 0.05\nexit 1\n```";
    const correction = "```bash exec\nstartup --profile local\n```";
    const fill = (program: string) =>
      '<Let as="code" select="code">\n````xmd\n' +
      program +
      "\n````\n</Let>\n<REPL.EntryInput>{code}</REPL.EntryInput>\n";
    held.fake.script({ reply: fill(source) + "<REPL.Submit />" });
    held.fake.script({ reply: "<Guide.Recovery />" });
    held.fake.script({
      reply: `<REPL.Entry.Journal entry={1} yq={'[.records[] | select(.type == "exec")]'} />`,
    });
    held.fake.script({ reply: fill(correction) });
    held.fake.script({ reply: "<Output>Prepared a correction using --profile local.</Output>" });
    const result = yield* held.owner.message(
      "Try the startup command, then inspect any failure before preparing a correction.",
    );
    if (!result.ok) {
      throw result.error;
    }
    expect(held.fake.prompts[1]).toContain(
      "Inspect its saved evidence with <REPL.Entry.Journal entry={1} />.",
    );
    expect(held.fake.prompts[2]).toContain(".exec.exitCode");
    const evidence = z
      .object({
        value: z.array(
          z
            .object({
              type: z.literal("exec"),
              status: z.literal("ok"),
              exec: z.object({ exitCode: z.literal(1), stdout: z.literal(""), stderr: z.string() }),
              position: z.unknown(),
            })
            .passthrough(),
        ),
      })
      .parse(JSON.parse(held.fake.prompts[3] ?? "null"));
    expect(evidence.value).toHaveLength(1);
    expect(evidence.value[0].exec.stderr).toBe("startup refused: pass --profile local\n");
    expect(evidence.value[0].position).toMatchObject({ line: 1, column: 1 });
    expect(held.state().draft).toBe(correction);
    expect(held.session.model.entries).toHaveLength(1);
    expect(held.session.model.entries[0].terminal).toMatchObject({ status: "err", output: "" });
    expect(launches).toBe(1);
    const beforeEntries = yield* readTextFile(entryFile(held));
    const beforeTurns = held.fake.prompts.length;
    let writes = 0;
    yield* ReplHost.around({
      *appendRecord() {
        writes += 1;
        throw new Error("passive inspection wrote history");
      },
    });
    const reopened = yield* held.repository.open(held.execution.id);
    const opened = yield* openReplSession({
      execution: reopened,
      includes: held.profile.includes,
      installations: held.profile.installations,
    });
    if (!opened.ok) {
      throw opened.error;
    }
    const reads = rootReads(opened.value, held.profile);
    const cold = yield* reads.inspectJournal({
      entry: 1,
      yq: '[.records[] | select(.type == "exec")]',
    });
    if (!cold.ok) {
      throw cold.error;
    }
    expect(cold.value.value).toEqual(evidence.value);
    expect(yield* readTextFile(entryFile(held))).toBe(beforeEntries);
    expect(held.fake.prompts).toHaveLength(beforeTurns);
    expect(launches).toBe(1);
    expect(writes).toBe(0);
    expect(opened.value.model.entries[0].terminal?.status).toBe("err");
  });

  it("E1: Journal locates the failed turn, and Prompt reads what it said", function* () {
    const held = yield* useHarness();
    yield* savedFailure(held);

    const [failed, later] = held.session.model.entries;
    expect(failed?.key).toBe("entry-1");
    expect(failed?.terminal?.status).toBe("err");
    expect(failed?.terminal?.output).toBe("");
    expect(failed?.turns).toHaveLength(9);
    expect(later?.terminal?.status).toBe("ok");
    const before = yield* until(readFile(entryFile(held), "utf8"));
    const base = answeredSoFar(held);

    // One exchange: find the failure, then read the turn it names, then check
    // what ran and what it printed.
    held.fake.script({ reply: "<REPL.Entry.Journal entry={1} />\n" });
    held.fake.script({
      reply: [
        '<REPL.Entry.Prompt entry={1} prompt={9} field="reply" />',
        '<REPL.Entry.Prompt entry={1} prompt={9} field="request" />',
        '<REPL.Entry.Prompt entry={1} prompt={9} field="error" />',
        "",
      ].join("\n"),
    });
    held.fake.script({
      reply: "<REPL.Entry.Source entry={1} />\n<REPL.Entry.Output entry={1} />\n",
    });
    held.fake.script({ reply: "<Output>The ninth ballot failed.</Output>\n" });

    const answered = yield* held.owner.message("the entry failed — what happened?");
    if (!answered.ok) {
      throw answered.error;
    }
    expect(answered.value.output).toContain("The ninth ballot failed.");
    expect(held.fake.prompts).toHaveLength(base + 4);

    // The Journal page: the complete saved failure, how the entry's turns
    // ended, and the record that says which prompt to read.
    const located = z
      .object({
        value: z.object({
          entry: z.number(),
          status: z.string(),
          failure: z.string(),
          prompts: z.unknown(),
          records: z.array(z.unknown()),
        }),
      })
      .parse(page(held.fake.prompts[base + 1] ?? "")).value;
    expect(located).toMatchObject({
      entry: 1,
      status: "failed",
      failure: 'agent prompt failed with stop reason "refusal"',
      prompts: { completed: 8, failed: 1, cancelled: 0 },
    });
    const records = located.records;
    if (!Array.isArray(records)) {
      throw new Error("a Journal page carries its records");
    }
    expect(records.filter((record) => (record as { prompt: unknown }).prompt === 9)).toHaveLength(
      1,
    );
    // A locator, not a transcript: no reply, request or source travels on it.
    expect(JSON.stringify(records)).not.toContain("open_watch");
    expect(JSON.stringify(records)).not.toContain("harbour ballot");

    // The turn it named: the valid JSON it returned, the complete request it
    // was sent, the complete failure it ended with, and where it was written.
    const turn = held.fake.prompts[base + 2] ?? "";
    expect(turn).toContain("## REPL.Entry.Prompt");
    expect(turn).toContain(JSON.stringify(BALLOT_REPLY).slice(1, 60));
    expect(turn).toContain(JSON.stringify(BALLOT_REQUEST).slice(1, 60));
    expect(turn).toContain('agent prompt failed with stop reason \\"refusal\\"');
    // The entry failed and so did this turn, and they are stated separately.
    expect(turn).toContain('"status": "failed"');
    expect(turn).toContain('"promptStatus": "failed"');
    expect(turn).toContain('"line": 9');
    // Returning parseable JSON is not succeeding: nothing calls this accepted.
    expect(turn).not.toContain('"promptStatus": "completed"');

    // What ran, and what it printed — which is nothing.
    const ran = held.fake.prompts[base + 3] ?? "";
    expect(ran).toContain("## REPL.Entry.Source");
    expect(ran).toContain("Set watch 1 of the harbour ballot");
    expect(ran).toContain("## REPL.Entry.Output");
    expect(ran).toContain('"text": ""');

    // Reading changed nothing: the entry file is the file, and the entry still
    // holds the nine turns it held.
    expect(yield* until(readFile(entryFile(held), "utf8"))).toBe(before);
    expect(held.session.model.entries[0]?.turns).toHaveLength(9);
    expect(held.session.model.entries).toHaveLength(2);
  });

  it("E5: a page is the object when captured, and the same feedback either way", function* () {
    const held = yield* useHarness();
    yield* savedFailure(held);

    const base = answeredSoFar(held);

    // Read once with nothing capturing it. The reply says nothing, so the
    // conversation gets work and no utterance.
    held.fake.script({ reply: "<REPL.Entry.Journal entry={1} />\n" });
    held.fake.script({ reply: "<Output>Read it.</Output>\n" });
    const uncaptured = yield* held.owner.message("what failed?");
    if (!uncaptured.ok) {
      throw uncaptured.error;
    }

    // Read again, captured, and composed into the reply's own Output. The
    // binding is the page object: `<Json>` serializes a value rather than
    // parsing rendered text.
    held.fake.script({
      reply:
        '<REPL.Entry.Journal entry={1} as="page" />\n<Output>\n<Json value={page} />\n</Output>\n',
    });
    held.fake.script({ reply: "<Output>And again.</Output>\n" });
    const captured = yield* held.owner.message("show me");
    if (!captured.ok) {
      throw captured.error;
    }

    // Read a third time, captured and with no Output at all. Capturing is not
    // publishing: the binding exists inside the response and the person is
    // told nothing, which is the case a reply that reads before deciding is in.
    held.fake.script({ reply: '<REPL.Entry.Journal entry={1} as="page" />\n' });
    held.fake.script({ reply: "<Output>Nothing to add.</Output>\n" });
    const quietly = yield* held.owner.message("look again");
    if (!quietly.ok) {
      throw quietly.error;
    }

    // Capturing a designated control does not switch its feedback off, and
    // what comes back is the same page every time — uncaptured, captured and
    // published, and captured and silent.
    expect(held.fake.prompts).toHaveLength(base + 6);
    expect(held.fake.prompts[base + 1]).toBe(held.fake.prompts[base + 3]);
    expect(held.fake.prompts[base + 1]).toBe(held.fake.prompts[base + 5]);
    expect(page(held.fake.prompts[base + 5] ?? "")).toMatchObject({
      value: { entry: 1, status: "failed" },
      next: null,
      prev: null,
      last: null,
    });

    // The captured page reached the chat because the reply wrote an Output for
    // it, and only then.
    const chat = yield* records(held.execution);
    const replies = chat.filter((record) => (record as { kind: string }).kind === "response");
    expect(replies.map((record) => (record as { hasOutput: boolean }).hasOutput)).toEqual([
      // The control-only read published nothing.
      false,
      true,
      true,
      true,
      // Captured, and still control-only: a binding is not an utterance.
      false,
      true,
    ]);

    // And neither control-only response said anything. Each is in the chat as
    // the reply it was — the work happened and the history holds it — with no
    // output region and nothing to show, which is what keeps a reply that only
    // read from being padded with a fallback utterance.
    const reading = held.owner.reading;
    if (!reading.ok) {
      throw reading.error;
    }
    // Trimmed, because what is being compared is what each reply said rather
    // than the blank lines its own Output region was written across.
    const said = reading.value.chat.flatMap((item) =>
      item.kind === "reply" ? [{ hasOutput: item.hasOutput, text: item.text.trim() }] : [],
    );
    expect(said).toEqual([
      { hasOutput: false, text: "" },
      { hasOutput: true, text: "Read it." },
      { hasOutput: true, text: JSON.stringify(page(held.fake.prompts[base + 3] ?? ""), null, 2) },
      { hasOutput: true, text: "And again." },
      // The captured control-only read: a binding is not an utterance.
      { hasOutput: false, text: "" },
      { hasOutput: true, text: "Nothing to add." },
    ]);
  });

  it("E5: a read that cannot answer comes back as the refusal it is", function* () {
    const held = yield* useHarness();
    yield* savedFailure(held);

    const base = answeredSoFar(held);
    held.fake.script({ reply: "<REPL.Entry.Prompt entry={2} prompt={1} />\n" });
    held.fake.script({ reply: "<Output>No turns there.</Output>\n" });
    const answered = yield* held.owner.message("read the second entry's prompt");
    if (!answered.ok) {
      throw answered.error;
    }

    const delivered = held.fake.prompts[base + 1] ?? "";
    expect(delivered).toContain("REPL.Entry.Prompt failed");
    expect(delivered).toContain("saved no agent turns");
    expect(answered.value.output).toContain("No turns there.");
  });

  it("E6: an unfamiliar first turn is told the four reads and where to learn them", function* () {
    const held = yield* useHarness();
    held.fake.script({ reply: "<Output>Ready.</Output>\n" });

    const answered = yield* held.owner.message("help me");
    if (!answered.ok) {
      throw answered.error;
    }
    const first = held.fake.prompts[0] ?? "";
    // The derived surface, which is read off the ceiling this response is
    // admitted under rather than kept beside it.
    expect(first).toContain("<REPL.Entry.Source /> — read. props: entry, offset, limit, request");
    expect(first).toContain(
      "<REPL.Entry.Prompt /> — read. props: request, entry, offset, limit, prompt, field",
    );
    expect(first).toContain("<REPL.Entry.Output /> — read. props: entry, offset, limit, request");
    expect(first).toContain("<REPL.Entry.Journal /> — read. props: request, entry, yq, maxBytes");
    // And the chapter that teaches what to do with them, by its own exact
    // invocation.
    expect(first).toContain("<Guide.Recovery />");
  });

  it("E6: the shipped chapter is enough to read a failure without a path", function* () {
    const held = yield* useHarness();
    yield* savedFailure(held);

    const base = answeredSoFar(held);

    // An agent that has not seen this feature: it reads the chapter, then does
    // what the chapter says, and nothing tells it where anything is on disk.
    held.fake.script({ reply: "<Guide.Recovery />\n" });
    held.fake.script({ reply: "<REPL.Entry.Journal entry={1} />\n" });
    held.fake.script({ reply: '<REPL.Entry.Prompt entry={1} prompt={9} field="error" />\n' });
    held.fake.script({ reply: "<Output>The ninth turn was refused.</Output>\n" });

    const answered = yield* held.owner.message("something went wrong");
    if (!answered.ok) {
      throw answered.error;
    }
    expect(answered.value.output).toContain("The ninth turn was refused.");

    // The chapter it actually read, as it ships: the four calls, and no
    // filesystem hint of any kind.
    const chapter = held.fake.prompts[base + 1] ?? "";
    expect(chapter).toContain("<REPL.Entry.Journal");
    expect(chapter).toContain("<REPL.Entry.Prompt");
    expect(chapter).toContain("<REPL.Entry.Source");
    expect(chapter).toContain("<REPL.Entry.Output");
    expect(chapter).not.toContain("entries.jsonl");
    expect(chapter).not.toContain("/repl/v1");

    // And the calls it made from it answered.
    expect(page(held.fake.prompts[base + 2] ?? "")).toMatchObject({
      value: { entry: 1, status: "failed" },
    });
    expect(held.fake.prompts[base + 3] ?? "").toContain('stop reason \\"refusal\\"');
  });
});

describe("975 — the shipped session component journey", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("creates, discovers and invokes a component, then reopens without work", function* () {
    yield* Permissions.around(
      { files: ([operation], next) => (operation === "absolute" ? true : next(operation)) },
      { at: "min" },
    );
    const project = yield* useTemporary("xmd-workspace-project-");
    const host = yield* useMountedHost({
      projectCwd: project,
      hostFiles: true,
    });
    let execution = "";
    let workspace = "";
    let beforeEntries = "";
    let beforeChat = "";
    yield* until(writeFile(join(project, "request.md"), "project input"));
    yield* scoped(function* () {
      const page = yield* useReplPage({ host });
      const repl = page.repl;
      execution = yield* mountedExecution(repl);
      const location = pairedLocation(host.root, execution);
      workspace = location.directory;
      expect((yield* until(stat(join(workspace, "components")))).isDirectory()).toBe(true);
      const chapter = yield* readGuideChapter("Entries");
      if (!chapter.ok) {
        throw chapter.error;
      }
      const journey =
        chapter.value
          .split("### Create and use a session component across responses")[1]
          ?.split("### Read the repository")[0] ?? "";
      const examples = [...journey.matchAll(/````xmd\n([\s\S]*?)\n````/g)].map((match) => match[1]);
      expect(examples).toHaveLength(2);
      const create = examples[0]!;
      const invoke = examples[1]!;
      expect(create).not.toContain("/known/project");
      repl.fake.script({
        reply:
          '<Guide.Environment />\n<Guide.Entries />\n<REPL.Environment />\n<REPL.Syntax names={["File"]} />',
      });
      repl.fake.script({ reply: create });
      repl.fake.script({ reply: "<REPL.Entry.Output entry={1} />" });
      repl.fake.script({ reply: '<REPL.Syntax names={["Greeting"]} />' });
      repl.fake.script({ reply: invoke });
      repl.fake.script({ reply: "<REPL.Entry.Output entry={2} />" });
      repl.fake.script({ reply: "<Output>Read the session greeting.</Output>" });
      yield* sendMessage(page, "create and use the session greeting");
      yield* page.until("the taught journey to finish", (one) =>
        saidBySidekick(one, "Read the session greeting."),
      );
      const read = yield* settledReading(repl);
      expect(read.model.entries.map((entry) => entry.source)).toEqual([
        '<REPL.ComponentDir><File path="Greeting.md">Hello from this session.</File></REPL.ComponentDir>',
        "<Greeting />",
      ]);
      expect(read.model.entries[0]?.terminal?.output).toBe("");
      expect(read.model.entries[1]?.terminal?.output).toBe("Hello from this session.");
      expect(yield* until(readFile(join(workspace, "components", "Greeting.md"), "utf8"))).toBe(
        "Hello from this session.",
      );
      expect(repl.fake.prompts[1]).toContain(`- working directory: ${project}`);
      expect(repl.fake.prompts[1]).toContain("# Environment");
      expect(repl.fake.prompts[1]).toContain(chapter.value);
      expect(repl.fake.prompts[2]).toContain("Entry entry-1 completed.");
      expect(repl.fake.prompts[4]).toContain(join(workspace, "components", "Greeting.md"));
      expect(repl.fake.prompts[6]).toContain("Hello from this session.");
      expect(repl.fake.ensured[0]?.cwd).toBe(project);
      const copy = `<Dir path=${JSON.stringify(project)}><File path="request.md" as="request" /></Dir>\n<File path="inputs/request.md">{request}</File>\n<Dir path="nested"><File path="inside.md">nested</File></Dir>\n<File path="notes.md">workspace sibling</File>`;
      const source =
        '<Let as="code" select="code">\n```xmd\n' +
        copy +
        "\n```\n</Let>\n<REPL.EntryInput>{code}</REPL.EntryInput>\n<REPL.Submit />";
      repl.fake.script({ reply: source });
      repl.fake.script({ reply: "<Output>Copied and wrote.</Output>" });
      yield* sendMessage(page, "copy the known project input and write notes");
      yield* page.until("the workspace copy", (one) => saidBySidekick(one, "Copied and wrote."));
      expect(yield* until(readFile(join(project, "inputs", "request.md"), "utf8"))).toBe(
        "project input",
      );
      expect(yield* until(readFile(join(project, "nested", "inside.md"), "utf8"))).toBe("nested");
      expect(yield* until(readFile(join(project, "notes.md"), "utf8"))).toBe("workspace sibling");
      expect(yield* cwd()).toBe(project);
      const sibling = yield* spawn(() => cwd());
      expect(yield* sibling).toBe(project);
      yield* draftText(page, '<File path="manual.md">project manual</File>');
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until(
        "the manual successor",
        (one) => one.rows[2]?.includes("Round 4") === true && railMark(one, 4) === RAIL.ok,
      );
      expect(yield* until(readFile(join(project, "manual.md"), "utf8"))).toBe("project manual");
      beforeEntries = yield* until(readFile(location.entries, "utf8"));
      beforeChat = yield* until(readFile(location.sidekick, "utf8"));
      repl.terminal.end();
      yield* awaited("the first command to exit", () => repl.outcome() !== undefined);
    });
    const calls = host.fake.prompts.length;
    yield* until(writeFile(join(project, "notes.md"), "external edit"));
    yield* rm(join(workspace, "components", "Greeting.md"));
    yield* scoped(function* () {
      let sources = 0;
      let compiles = 0;
      yield* API.Fs.around({
        *readTextFile([path], next) {
          if (path.endsWith("Greeting.md")) {
            sources += 1;
          }
          return yield* next(path);
        },
      });
      yield* API.Env.around({
        *compile(args, next) {
          compiles += 1;
          return yield* next(...args);
        },
      });
      const page = yield* useReplPage({
        host,
        location: encodeLocation(initialState(execution).route),
      });
      const repl = page.repl;
      expect(host.fake.prompts).toHaveLength(calls);
      expect(yield* until(readFile(pairedLocation(host.root, execution).entries, "utf8"))).toBe(
        beforeEntries,
      );
      expect(yield* until(readFile(pairedLocation(host.root, execution).sidekick, "utf8"))).toBe(
        beforeChat,
      );
      expect(yield* until(readFile(join(project, "notes.md"), "utf8"))).toBe("external edit");
      expect(yield* exists(join(workspace, "components", "Greeting.md"))).toBe(false);
      expect(sources).toBe(0);
      expect(compiles).toBe(0);
      repl.terminal.end();
      yield* awaited("the cold command to exit", () => repl.outcome() !== undefined);
    });
    yield* scoped(function* () {
      const page = yield* useReplPage({ host });
      const repl = page.repl;
      const ids = yield* until(readdir(join(host.root, "v1")));
      const other = ids.find((id) => id !== execution);
      expect(other).toBeDefined();
      const location = pairedLocation(host.root, other!);
      expect(location.directory).not.toBe(workspace);
      expect(yield* until(readdir(join(location.directory, "components")))).toEqual([]);
      repl.terminal.end();
      yield* awaited("the second session to exit", () => repl.outcome() !== undefined);
    });
  });
});

describe("975 — entry cwd ends with its actual owner", () => {
  const entryLifetime =
    "restores after body failure and cancellation, then admits a manual successor";
  it(entryLifetime, function* () {
    const project = yield* useTemporary("xmd-cwd-project-");
    const workspace = yield* useTemporary("xmd-cwd-workspace-");
    yield* useHostFiles();
    const useProjectCwd = () =>
      API.Env.around(
        {
          *cwd() {
            return project;
          },
        },
        { at: "min" },
      );
    const seen: string[] = [];
    let mode = "fail";
    yield* Elicitation.around({
      *elicit([request], next) {
        seen.push(yield* cwd());
        if (mode === "fail") {
          throw new Error("deliberate body failure");
        }
        if (mode === "cancel") {
          return yield* next(request);
        }
        return { go: "yes" };
      },
    });
    const source =
      '<Dir path="inner"><Elicit as="answer"><Form.Input name="go" label="go" required />wait</Elicit></Dir>\n<File path="settled.md">settled</File>';
    yield* captureReplEntry(
      { owner: "packages/cli/tests/repl-sidekick-journey.test.ts", name: entryLifetime },
      "failed",
      INLINE_SOURCE_PATH,
      function* (entry) {
        yield* useProjectCwd();
        const failed = yield* openReplSession({
          execution: entry,
          projectCwd: project,
          workspace,
        });
        if (!failed.ok) {
          throw failed.error;
        }
        const submission = yield* failed.value.submit(source, undefined, undefined, true);
        if (!submission.ok) {
          throw submission.error;
        }
        expect((yield* submission.value.join()).ok).toBe(false);
        expect(seen[0]).toBe(join(workspace, "inner"));
        expect(yield* cwd()).toBe(project);
        expect(yield* yield* spawn(() => cwd())).toBe(project);
      },
    );
    yield* useProjectCwd();
    mode = "cancel";
    const stream = new InMemoryStream();
    yield* scoped(function* () {
      const opened = yield* openReplSession({
        execution: { id: "cancelled", stream },
        projectCwd: project,
        workspace,
      });
      if (!opened.ok) {
        throw opened.error;
      }
      const submitted = yield* opened.value.submit(source, undefined, undefined, true);
      if (!submitted.ok) {
        throw submitted.error;
      }
      yield* awaited("the cancellable body", () => seen.length === 2);
      expect((yield* opened.value.submit("manual too early")).ok).toBe(false);
      expect(yield* cwd()).toBe(project);
    });
    expect(seen[1]).toBe(join(workspace, "inner"));
    expect(yield* cwd()).toBe(project);
    expect(yield* yield* spawn(() => cwd())).toBe(project);
    mode = "answer";
    const reopened = yield* openReplSession({
      execution: { id: "cancelled", stream },
      projectCwd: project,
      workspace,
      resumedWorkspaceEntry: "entry-1",
    });
    if (!reopened.ok) {
      throw reopened.error;
    }
    expect((yield* reopened.value.join()).ok).toBe(true);
    const manual = yield* reopened.value.submit(
      '<File path="manual.md">manual after resume</File>',
    );
    if (!manual.ok) {
      throw manual.error;
    }
    expect((yield* manual.value.join()).ok).toBe(true);
    expect(yield* until(readFile(join(project, "manual.md"), "utf8"))).toBe("manual after resume");
    expect(yield* until(readFile(join(workspace, "settled.md"), "utf8"))).toBe("settled");
    expect(yield* cwd()).toBe(project);
  });
});

describe("975 — configured-first lookup and unchanged permissions", () => {
  beforeEach(journalBeforeEach(OWNER));
  function submitSource(source: string): string {
    return (
      '<Let as="code" select="code">\n```xmd\n' +
      source +
      "\n```\n</Let>\n<REPL.EntryInput>{code}</REPL.EntryInput>\n<REPL.Submit />"
    );
  }

  it("one invocation-relative include wins in execution, validation and both Syntax forms", function* () {
    const project = yield* useTemporary("xmd-configured-project-");
    const configured = join(project, "configured");
    yield* ensureDir(configured);
    yield* ensureDir(join(project, "components"));
    yield* until(writeFile(join(project, "components", "ProjectDefault.md"), "excluded default"));
    yield* until(
      writeFile(
        join(configured, "Greeting.md"),
        "---\ndescription: Configured greeting contract.\nprops:\n  type: object\n  properties:\n    selected: { type: string }\n  required: [selected]\n  additionalProperties: false\n---\nConfigured greeting.",
      ),
    );
    const page = yield* useReplPage({
      projectCwd: project,
      includes: ["configured"],
      hostFiles: true,
    });
    const repl = page.repl;
    const workspace = pairedLocation(repl.root, yield* mountedExecution(repl)).directory;
    yield* until(writeFile(join(workspace, "components", "Greeting.md"), "Session collision."));
    repl.fake.script({ reply: '<REPL.Syntax />\n<REPL.Syntax names={["Greeting"]} />' });
    repl.fake.script({ reply: submitSource('<Greeting selected="configured" />') });
    repl.fake.script({ reply: "<Output>Configured greeting completed.</Output>" });
    yield* sendMessage(page, "inspect and invoke the selected greeting");
    yield* page.until("the selected greeting", (one) =>
      saidBySidekick(one, "Configured greeting completed."),
    );
    const selected = yield* settledReading(repl);
    expect(selected.model.entries[0]?.terminal?.output).toBe("Configured greeting.");
    expect(repl.fake.prompts[1]).toContain(join(configured, "Greeting.md"));
    expect(repl.fake.prompts[1]).not.toContain("Session collision.");
    expect(repl.fake.prompts[1]).not.toContain("ProjectDefault");
    expect(repl.fake.prompts[1]?.match(/Configured greeting contract\./g)?.length).toBe(2);
    yield* until(
      writeFile(join(workspace, "components", "Broken.md"), "Later fallback must not execute."),
    );
    yield* until(writeFile(join(configured, "Broken.md"), "---\nprops: [\n---\nbroken"));
    repl.fake.script({ reply: submitSource("<Broken />") });
    repl.fake.script({ reply: "<Output>Inspected the malformed definition.</Output>" });
    yield* sendMessage(page, "inspect the broken selection");
    yield* page.until("the selected-definition refusal", (one) =>
      saidBySidekick(one, "Inspected the malformed definition."),
    );
    const refused = yield* settledReading(repl);
    expect(refused.model.entries).toHaveLength(1);
    expect(repl.fake.prompts[4]).toContain("REPL.Submit");
    expect(repl.fake.prompts[4]).not.toContain("Later fallback must not execute.");
  });

  it("a terminal Files denial leaves the component untouched and preserves explicit native cwd", function* () {
    const project = yield* useTemporary("xmd-denied-project-");
    const native = yield* useTemporary("xmd-native-project-");
    yield* Permissions.around({ files: ([operation]) => operation !== "write" });
    const page = yield* useReplPage({
      projectCwd: project,
      hostFiles: true,
      agentCwd: function* () {
        return native;
      },
    });
    const repl = page.repl;
    const workspace = pairedLocation(repl.root, yield* mountedExecution(repl)).directory;
    repl.fake.script({
      reply: submitSource('<File path="components/Greeting.md">must not write</File>'),
    });
    repl.fake.script({ reply: "<REPL.Entry.Output entry={1} />" });
    repl.fake.script({ reply: "<Output>Inspected the denied write.</Output>" });
    yield* sendMessage(page, "write a component");
    yield* page.until("the denied-write feedback", (one) =>
      saidBySidekick(one, "Inspected the denied write."),
    );
    expect(yield* until(readdir(join(workspace, "components")))).toEqual([]);
    const read = yield* settledReading(repl);
    expect(read.model.entries).toHaveLength(1);
    expect(read.model.entries[0]?.terminal?.output).toContain("permission");
    expect(repl.fake.prompts[2]).toContain("permission");
    expect(repl.fake.ensured[0]?.cwd).toBe(native);
  });
});

describe("Joined output API", () => {
  it("keeps independent Prompt timers through failure and explicit Entry Stop", function* () {
    let time = 10;
    yield* ReplClock.around({
      *now() {
        return time;
      },
    });
    const held = yield* useHarness();
    const { fake, session } = held;
    fake.script({
      held: true,
      holdsEachPiece: true,
      activity: [{ type: "tool_call", toolCallId: "shared", title: "Inspecting", text: "" }],
      failure: "review failed",
    });
    fake.script({ manual: true });
    const submitted = yield* session.submit(
      [
        "<All>",
        '<Spawn><Session name="first"><Prompt text="first" /></Session></Spawn>',
        '<Spawn><Session name="second"><Prompt text="second" /></Session></Spawn>',
        "</All>",
      ].join("\n"),
    );
    if (!submitted.ok) {
      throw submitted.error;
    }
    yield* fake.consumedTurns(2);
    const [first, second] = session.agent.turns.map((turn) => turn.prompt);
    expect(session.agent.slots.map((slot) => slot.activity?.label)).toEqual([
      "Waiting for agent update",
      "Waiting for agent update",
    ]);
    time = 14;
    fake.releaseTurn();
    yield* fake.streamingTurns(1);
    expect(session.agent.slots.map((slot) => slot.activity)).toEqual([
      {
        agent: AGENT,
        sessionName: first,
        toolCallId: "shared",
        label: "Inspecting",
        started: 14,
      },
      { agent: AGENT, sessionName: second, label: "Waiting for agent update", started: 10 },
    ]);
    time = 17;
    fake.releaseDeltas();
    const changes = yield* session.agentChanges;
    while (!session.agent.slots.some((slot) => slot.durable !== undefined)) {
      yield* changes.next();
    }
    const cleanup = fake.holdCancellation();
    yield* ensure(() => cleanup.release());
    time = 20;
    const stopping = yield* spawn(() => session.stopEntry(submitted.value.entry));
    yield* cleanup.reached;
    expect(session.agent.slots.map((slot) => slot.activity)).toEqual([
      { agent: AGENT, sessionName: first, label: "Failed", started: 14, finished: 17 },
      { agent: AGENT, sessionName: second, label: "Stopped", started: 10, finished: 20 },
    ]);
    time = 30;
    cleanup.release();
    expect((yield* stopping).ok).toBe(true);
    expect(session.agent.turns).toEqual([]);
    expect(session.agent.slots.map((slot) => [slot.entry, slot.activity?.finished])).toEqual([
      ["entry-1", 17],
      ["entry-1", 20],
    ]);
    const head = session.reading(undefined);
    if (!head.ok) {
      throw head.error;
    }
    expect(head.value.model.entries[0]?.terminal?.status).toBe("cancelled");
    expect(head.value.model.turns.map((turn) => turn.status)).toEqual(["failed"]);
  });

  it("drains cleanup output and joins before exposing an interrupted observation", function* () {
    const entered = withResolvers<void>();
    const cleaning = withResolvers<void>();
    const release = withResolvers<void>();
    yield* ensure(() => release.resolve());
    const held = yield* useHarness(undefined, {
      entryInstallation: {
        *install() {
          yield* Component.around({
            *expand([request], next) {
              if (request.expansion.name === "Elicit") {
                yield* ensure(function* () {
                  cleaning.resolve();
                  yield* release.operation;
                  yield* DocumentOutput.operations.output("CLEANUP-TAIL");
                });
                entered.resolve();
              }
              yield* next(request);
            },
          });
        },
      },
    });
    const changes = yield* held.session.outputs;
    const submitted = yield* held.session.submit(
      'INTERRUPTED-API-PREFIX\n\n<Elicit as="answer"><Form.Input name="ok" label="ok" required />Wait for Entry Stop.</Elicit>',
    );
    if (!submitted.ok) {
      throw submitted.error;
    }
    while (!(held.session.printing?.output.includes("INTERRUPTED-API-PREFIX") ?? false)) {
      yield* changes.next();
    }
    yield* entered.operation;
    const stopping = yield* spawn(() => held.session.stopEntry(submitted.value.entry));
    yield* cleaning.operation;
    let published = false;
    const reading = yield* spawn(function* () {
      const output = yield* submitted.value.output();
      published = true;
      return output;
    });
    expect(published).toBe(false);
    release.resolve();
    expect((yield* stopping).ok).toBe(true);
    const output = yield* reading;
    if (!output.ok) {
      throw output.error;
    }
    expect(output.value).toEqual({
      entry: submitted.value.entry,
      output: "INTERRUPTED-API-PREFIX\n\nCLEANUP-TAIL",
    });
    const head = held.session.reading(undefined);
    if (!head.ok) {
      throw head.error;
    }
    expect(head.value.model.entries[0]?.terminal).toMatchObject({
      status: "cancelled",
      output: "",
    });
    expect(held.session.printing).toBe(undefined);
  });

  it("supplies a cancellation receipt and allows pinned reads only to the owning Send", function* () {
    const held = yield* useHarness();
    const text = "🟢".repeat(4100) + "INTERRUPTED-API-PREFIX";
    const source =
      text + '\n\n<Elicit as="answer"><Form.Input name="ok" label="ok" required />Wait.</Elicit>';
    held.fake.script({
      reply: [
        '<Let as="code" select="code">',
        "```xmd",
        source,
        "```",
        "</Let>",
        "<REPL.EntryInput>{code}</REPL.EntryInput>",
        "<REPL.Submit />",
      ].join("\n"),
    });
    held.fake.script({
      reply:
        "<REPL.Entry.Output entry={1} offset={0} limit={5} />\n<REPL.Entry.Output entry={1} offset={5} limit={5} />",
      held: true,
    });
    held.fake.script({ reply: "<Output>Observed interrupted work.</Output>" });
    const sending = yield* spawn(() => held.owner.message("Run and inspect the interrupted entry"));
    yield* awaitedFact("entry admission", function* () {
      return held.session.model.entries.length === 1;
    });
    const changes = yield* held.session.outputs;
    while (!(held.session.printing?.output.includes("INTERRUPTED-API-PREFIX") ?? false)) {
      yield* changes.next();
    }
    expect((yield* held.session.stopEntry("entry-1")).ok).toBe(true);
    yield* held.fake.startedTurns(2);
    expect(held.fake.prompts[1]).toContain("Entry entry-1 cancelled.");
    expect(held.fake.prompts[1]).toContain(
      `Output length: ${[...text, "\n", "\n"].length} Unicode code points.`,
    );
    expect(held.fake.prompts[1]).not.toContain("INTERRUPTED-API-PREFIX");
    const successor = yield* held.session.submit("A newer entry.");
    if (!successor.ok) {
      throw successor.error;
    }
    expect((yield* successor.value.join()).ok).toBe(true);
    held.fake.releaseTurn();
    expect((yield* sending).ok).toBe(true);
    const saved = yield* records(held.execution);
    const pages = saved.flatMap((record) =>
      record.kind === "control-outcome" &&
      typeof record.observed === "object" &&
      record.observed !== null &&
      "text" in record.observed
        ? [record.observed]
        : [],
    );
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatchObject({
      entry: 1,
      offset: 0,
      length: Array.from(text + "\n\n").length,
      text: "🟢".repeat(5),
      status: "cancelled",
    });
    expect(pages[1]).toMatchObject({
      entry: 1,
      offset: 5,
      length: Array.from(text + "\n\n").length,
      text: "🟢".repeat(5),
    });
    expect(held.fake.prompts[2]).toContain("🟢");
    held.fake.script({ reply: "<REPL.Entry.Output entry={1} />" });
    held.fake.script({ reply: "<Output>No live access remains.</Output>" });
    expect((yield* held.owner.message("Inspect after the first Send ended")).ok).toBe(true);
    expect(held.fake.prompts[4]).not.toContain("INTERRUPTED-API-PREFIX");
    expect(held.fake.prompts[4]).toContain('"length": 0');
  });

  it("withdraws a stopped Send's output access before late entry settlement", function* () {
    const held = yield* useHarness();
    const source =
      'LATE-INTERRUPTED-PREFIX\n\n<Elicit as="answer"><Form.Input name="ok" label="ok" required />Wait.</Elicit>';
    held.fake.script({
      reply: [
        '<Let as="code" select="code">',
        "```xmd",
        source,
        "```",
        "</Let>",
        "<REPL.EntryInput>{code}</REPL.EntryInput>",
        "<REPL.Submit />",
      ].join("\n"),
    });
    const sending = yield* spawn(() => held.owner.message("Admit an independent entry"));
    yield* awaitedFact("live output before Stop", function* () {
      return held.session.printing?.output.includes("LATE-INTERRUPTED-PREFIX") ?? false;
    });
    yield* held.owner.stop();
    expect((yield* sending).ok).toBe(false);
    expect(held.session.live).toBe(true);
    expect((yield* held.session.stopEntry("entry-1")).ok).toBe(true);
    expect(held.fake.prompts).toHaveLength(1);
    held.fake.script({ reply: "<REPL.Entry.Output entry={1} />" });
    held.fake.script({ reply: "<Output>Stopped access is gone.</Output>" });
    expect((yield* held.owner.message("Read the cancelled entry")).ok).toBe(true);
    expect(held.fake.prompts[2]).not.toContain("LATE-INTERRUPTED-PREFIX");
    expect(held.fake.prompts[2]).toContain('"length": 0');
  });

  it("keeps a final empty stream value distinct from an unavailable observation", function* () {
    const held = yield* useHarness();
    const admitted = yield* held.session.submit("<Output />");
    if (!admitted.ok) {
      throw admitted.error;
    }
    const output = yield* admitted.value.output();
    expect(output).toEqual(Ok({ entry: admitted.value.entry, output: "" }));
  });

  it("keeps an entry cleanup failure authoritative through real generated Submit", function* () {
    const failure = new Error("REVIEW-OWNING-CLEANUP-FAILED");
    const held = yield* useHarness(undefined, {
      entryInstallation: {
        *install() {
          yield* ensure(function* () {
            throw failure;
          });
        },
      },
    });
    held.fake.script({
      reply: "<REPL.EntryInput>Entry emitted before cleanup.</REPL.EntryInput>\n<REPL.Submit />",
    });
    held.fake.script({ reply: "<Output>REVIEW-SECOND-TURN-AFTER-CLEANUP</Output>" });
    const [answer] = yield* allSettled([
      scoped(function* () {
        const sent = yield* held.owner.message(
          "Submit one entry; cleanup must retain its failure.",
        );
        if (!sent.ok) {
          throw sent.error;
        }
        return sent.value;
      }),
    ]);
    expect(held.fake.prompts).toHaveLength(1);
    expect(answer?.ok).toBe(false);
    if (answer !== undefined && !answer.ok) {
      expect(answer.error).toBe(failure);
    }
    const saved = yield* records(held.execution);
    expect(saved.filter((record) => record.kind === "feedback")).toEqual([]);
    expect(saved.filter((record) => record.kind === "response")).toEqual([]);
  });

  it("does not publish stream text around a canonical cleanup failure", function* () {
    const failure = new Error("controlled entry cleanup failure");
    const held = yield* useHarness(undefined, {
      entryInstallation: {
        *install() {
          yield* ensure(function* () {
            throw failure;
          });
        },
      },
    });
    const admitted = yield* held.session.submit("Emitted before cleanup.");
    if (!admitted.ok) {
      throw admitted.error;
    }
    const output = yield* admitted.value.output();
    expect(output.ok).toBe(false);
    if (!output.ok) {
      expect(output.error).toBe(failure);
    }
  });
});

function followSubmission(source: string): string {
  return [
    '<Let as="code" select="code">',
    "````xmd",
    source,
    "````",
    "</Let>",
    "<REPL.EntryInput>{code}</REPL.EntryInput>",
    "<REPL.Submit />",
  ].join("\n");
}

describe("Follow: submitted rounds in the running command", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("Follow: one mounted Send carries receipts and explicitly reads failed and interrupted output", function* () {
    const asking = withResolvers<void>();
    yield* Elicitation.around({
      *elicit([request], next) {
        asking.resolve();
        return yield* next(request);
      },
    });
    const page = yield* useReplPage();
    const partial = "FAILED-PREFIX-" + "🙂".repeat(4200) + "-FAILED-TAIL";
    page.repl.fake.script({
      reply: followSubmission("Private documentation.\n<Output>SELECTED-COMPLETE</Output>"),
    });
    page.repl.fake.script({
      reply: followSubmission(partial + '\n\n<Fail message="distinct failure" />'),
    });
    page.repl.fake.script({
      reply:
        followSubmission(
          'INTERRUPTED-PREFIX\n\n<Elicit as="said"><Form.Input name="ok" label="ok" required />Hold this entry.</Elicit>',
        ) + "\n<REPL.Entry.Output entry={3} offset={0} />",
    });
    page.repl.fake.script({ reply: "<REPL.Entry.Output entry={2} offset={0} limit={4096} />" });
    page.repl.fake.script({
      reply: "<Output>Finished after reading the original failed entry.</Output>",
    });
    yield* sendMessage(page, "run the sequence");
    yield* awaitedFact("the third exact entry admitted", function* () {
      const read = yield* settledReading(page.repl);
      return read.model.entries.length === 3 && read.model.entries[2]?.terminal === undefined;
    });
    yield* asking.operation;
    // Output stands under its own heading below the Round's Source.
    yield* page.until("the interrupted prefix below live Output while Elicit is active", (one) => {
      const headings = one.rows.flatMap((text, row) => (/│ {2}Output ─/.test(text) ? [row] : []));
      if (!one.shows("<Elicit") || headings.length !== 1) {
        return false;
      }
      const row = headings[0];
      const column = one.rows[row].indexOf("Output");
      return one.rows[row + 1]?.startsWith("INTERRUPTED-PREFIX", column) === true;
    });
    yield* page.until("Entry Stop", (one) => one.found("Stop", ROUND_RUNNING) === 1);
    yield* page.press("Stop", ROUND_RUNNING);
    yield* savedReplies(page.repl, 5);
    yield* page.until("the joined Send", sidekickIdle);
    const prompts = page.repl.fake.prompts;
    expect(prompts).toHaveLength(5);
    expect(prompts[1]).toContain("Entry entry-1 completed.");
    expect(prompts[1]).not.toContain("SELECTED-COMPLETE");
    expect(prompts[1]).not.toContain("Private documentation.");
    expect(prompts[2]).toContain("Entry entry-2 failed.");
    expect(prompts[2]).toContain("distinct failure");
    expect(prompts[2]).not.toContain("FAILED-TAIL");
    const interrupted = prompts[3] ?? "";
    expect(interrupted).toContain("Entry entry-3 cancelled.");
    expect(interrupted).toContain("<REPL.Entry.Journal entry={3} />");
    expect(interrupted.split("INTERRUPTED-PREFIX")).toHaveLength(2);
    const interruptedPage = JSON.parse(interrupted.split("```json\n")[1]?.split("\n```")[0] ?? "");
    expect(interruptedPage).toMatchObject({ entry: 3, status: "cancelled", offset: 0 });
    expect(interrupted).toContain(`Output length: ${interruptedPage.length} Unicode code points.`);
    for (const prompt of prompts.slice(1, 4)) {
      expect(prompt).not.toContain("## Execution output");
    }
    const laterRead = JSON.parse(prompts[4] ?? "");
    expect(laterRead.entry).toBe(2);
    expect(laterRead.status).toBe("failed");
    expect(laterRead.text).toContain("FAILED-PREFIX-");
    expect(laterRead.next).toMatchObject({ entry: 2, offset: 4096, limit: 4096 });
    const read = yield* settledReading(page.repl);
    expect(read.model.entries.map((entry) => entry.terminal?.status)).toEqual([
      "ok",
      "err",
      "cancelled",
    ]);
    expect(read.model.entries[2]?.terminal?.output).toBe("");
    expect(read.chat.filter((record) => record.kind === "message")).toHaveLength(1);
    const replies = read.chat.filter((record) => record.kind === "response");
    expect(replies.filter((record) => record.hasOutput)).toHaveLength(1);
    const known = yield* projected(read.chat);
    expect(known.submits.map((one) => [one.entry, one.ordinal, one.admitted])).toEqual([
      ["entry-1", 0, true],
      ["entry-2", 1, true],
      ["entry-3", 2, true],
    ]);
    expect(known.submits.map((one) => one.source)).toEqual(
      read.model.entries.map((entry) => entry.source),
    );
    const associated = sidekickChatRows(known, undefined);
    expect(associated.filter((row) => row.kind === "person")).toHaveLength(1);
  });

  it("Follow: mounted off waits for the admitted round, preserves unsent results, and keeps ordinary reads and manual Draft Send", function* () {
    const cleaning = withResolvers<void>();
    const release = withResolvers<void>();
    yield* ensure(() => release.resolve());
    let first = true;
    const page = yield* useReplPage({
      *entryInstallation(owner) {
        return {
          *install() {
            yield* Execution.around({
              *document([request], next) {
                // Sidekick's loop has this installation too, and no Round of its own.
                if (first && !owner.startsWith("sidekick:")) {
                  first = false;
                  yield* ensure(function* () {
                    cleaning.resolve();
                    yield* release.operation;
                  });
                }
                yield* next(request);
              },
            });
          },
        };
      },
    });
    page.repl.fake.script({ reply: followSubmission("<Output>OFF-ROUND</Output>") });
    yield* sendMessage(page, "one round only");
    yield* cleaning.operation;
    yield* page.press(LOOP, TRAY_CONTROLS);
    yield* page.until("unchecked live Follow", (one) => one.loop === "released");
    expect(page.repl.fake.prompts).toHaveLength(1);
    release.resolve();
    yield* savedReplies(page.repl, 1);
    yield* page.until("the round and Send joined", sidekickIdle);
    const stopped = yield* settledReading(page.repl);
    expect(stopped.model.entries[0]?.terminal?.status).toBe("ok");
    expect(stopped.chat.filter((record) => record.kind === "feedback")).toHaveLength(0);
    expect(stopped.chat.filter((record) => record.kind === "control-outcome")).toHaveLength(2);
    page.repl.fake.script({ reply: "<REPL.Bindings />" });
    page.repl.fake.script({ reply: "<Output>Ordinary read answered with Follow off.</Output>" });
    yield* sendMessage(page, "read bindings");
    yield* savedReplies(page.repl, 3);
    yield* page.until("ordinary read joined", sidekickIdle);
    expect(page.repl.fake.prompts).toHaveLength(3);
    yield* draftText(page, "<Output>MANUAL-ONLY</Output>");
    yield* page.press("Submit", { onRow: "Discard" });
    yield* awaitedFact("manual entry settles", function* () {
      return (yield* settledReading(page.repl)).model.entries[1]?.terminal?.status === "ok";
    });
    expect(page.repl.fake.prompts).toHaveLength(3);
    expect(page.screen().loop).toBe("released");
  });
});

describe("REPL syntax matches ordinary entry execution (#1053)", () => {
  function submission(source: string): string {
    return `<Let as="code" value={${JSON.stringify(source)}} />
<REPL.EntryInput>{code}</REPL.EntryInput>
<REPL.Submit />`;
  }

  function* exchange(held: Harness, reply: string) {
    const before = (yield* records(held.execution)).length;
    held.fake.script({ reply });
    held.fake.script({ reply: "<Output>Checked.</Output>" });
    const answer = yield* held.owner.message("Run the controlled syntax check.");
    if (!answer.ok) {
      throw answer.error;
    }
    expect(answer.value.failure).toBeUndefined();
    return (yield* records(held.execution))
      .slice(before)
      .filter((record) => record.kind === "control-outcome");
  }

  function documented(outcomes: readonly SidekickRecord[], index = 0): string {
    const outcome = outcomes[index];
    if (
      outcome?.kind !== "control-outcome" ||
      outcome.outcome.status !== "ok" ||
      typeof outcome.observed !== "string"
    ) {
      throw new Error(`No syntax text at ${index}: ${JSON.stringify(outcome)}`);
    }
    return outcome.observed;
  }

  function refused(outcomes: readonly SidekickRecord[], name: string): void {
    const last = outcomes[outcomes.length - 1];
    expect(
      last?.kind === "control-outcome" && last.outcome.status === "err"
        ? last.outcome.error.message
        : "",
    ).toContain(name);
  }

  it("ordinary assertions execute the advertised source (#1066)", function* () {
    const directory = yield* useTemporary("xmd-1066-success-");
    yield* API.Env.around({
      *cwd() {
        return directory;
      },
    });
    const held = yield* useHarness();
    const outcomes = yield* exchange(
      held,
      submission(`<Let as="actual" value={2 + 2} />
<AssertEquals actual={actual} expected={4} />
<Output>Check passed.</Output>`),
    );
    const outcome = outcomes.at(-1);
    if (outcome?.outcome.status === "err") {
      throw new Error(outcome.outcome.error.message);
    }
    expect(outcome?.outcome.status).toBe("ok");
    expect(held.session.model.entries.at(-1)?.terminal).toMatchObject({
      status: "ok",
      output: "Check passed.",
    });
  });

  it("ordinary assertion failure joins cleanup before the next entry (#1066)", function* () {
    const directory = yield* useTemporary("xmd-1066-failure-");
    yield* API.Env.around({
      *cwd() {
        return directory;
      },
    });
    yield* useHostFiles();
    let writes = 0;
    yield* API.Files.around({
      *writeTextFile(args, next) {
        writes += 1;
        return yield* next(...args);
      },
    });
    const cleaning = withResolvers<void>();
    const release = withResolvers<void>();
    let installations = 0;
    let cleanups = 0;
    const held = yield* useHarness(undefined, {
      entryInstallation: {
        *install() {
          installations += 1;
          if (installations === 1) {
            yield* ensure(function* () {
              cleaning.resolve();
              yield* release.operation;
              cleanups += 1;
            });
          }
        },
      },
    });
    yield* ensure(() => release.resolve());
    const submitted = yield* held.session.submit(
      '<AssertEquals actual="actual-1066" expected="expected-1066" />\n<File path="sentinel.txt">unwritten</File>',
    );
    if (!submitted.ok) {
      throw submitted.error;
    }
    let joined = false;
    const joining = yield* spawn(function* () {
      const result = yield* submitted.value.join();
      joined = true;
      return result;
    });
    yield* cleaning.operation;
    expect(held.session.admits().ok).toBe(false);
    const successor = yield* spawn(() => held.session.submit("Too early."));
    expect((yield* successor).ok).toBe(false);
    expect(joined).toBe(false);
    expect(cleanups).toBe(0);
    expect(writes).toBe(0);
    expect(yield* exists(join(directory, "sentinel.txt"))).toBe(false);
    release.resolve();
    const failed = yield* joining;
    expect(failed.ok).toBe(false);
    expect(cleanups).toBe(1);
    const terminal = held.session.model.entries[0]?.terminal;
    expect(terminal?.status).toBe("err");
    expect(terminal?.message).toContain("actual-1066");
    expect(terminal?.message).toContain("expected-1066");
    const next = yield* held.session.submit(
      "<Assert expr={true} /><Output>Next entry passed.</Output>",
    );
    if (!next.ok) {
      throw next.error;
    }
    expect(next.value.entry).not.toBe(submitted.value.entry);
    expect((yield* next.value.join()).ok).toBe(true);
    expect(held.session.model.entries[1]?.terminal).toMatchObject({
      status: "ok",
      output: "Next entry passed.",
    });
    expect(yield* submitted.value.join()).toEqual(failed);
    expect(held.session.model.entries[0]?.terminal).toEqual(terminal);
    expect(cleanups).toBe(1);
    expect(installations).toBe(2);
    expect(held.fake.prompts).toHaveLength(0);
    const journal = yield* readTextFile(held.execution.stream.path);
    expect(journal).not.toContain("test_result");
    expect(journal).not.toContain("testing_boundary");
  });

  it("ordinary assertions retain forms, validation and explicit test boundaries (#1066)", function* () {
    const directory = yield* useTemporary("xmd-1066-forms-");
    yield* API.Env.around({
      *cwd() {
        return directory;
      },
    });
    yield* useHostFiles();
    let writes = 0;
    yield* API.Files.around({
      *writeTextFile(args, next) {
        writes += 1;
        return yield* next(...args);
      },
    });
    const held = yield* useHarness();
    const forms = yield* held.session
      .submit(`<AssertThrows message={/cannot read/} as="caught"><File path="missing-1066.txt" /></AssertThrows>
<AssertEquals actual={caught.source} expected="File" />
<AssertStringIncludes actual={caught.message} expected="cannot read" />
<AssertEquals actual="paired">paired</AssertEquals>
<Output>Forms passed.</Output>`);
    if (!forms.ok) {
      throw forms.error;
    }
    const formResult = yield* forms.value.join();
    if (!formResult.ok) {
      throw formResult.error;
    }
    expect(held.session.model.entries.at(-1)?.terminal?.output).toBe("Forms passed.");
    const invalid = yield* held.session.submit(
      '<Assert expr={true} bogus="invalid" /><File path="invalid.txt">unwritten</File>',
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error.message).toContain("bogus");
    }
    expect(held.session.model.entries).toHaveLength(1);
    const missing = yield* held.session.submit(
      '<AssertThrows><File path="missing-1066.txt" /></AssertThrows>',
    );
    if (!missing.ok) {
      throw missing.error;
    }
    const missingResult = yield* missing.value.join();
    expect(missingResult.ok).toBe(false);
    if (!missingResult.ok) {
      expect(missingResult.error.message).toContain('requires a "message"');
    }
    const bare = yield* held.session.submit(
      '<Test name="inactive"><File path="test-body.txt">unwritten</File></Test>',
    );
    if (!bare.ok) {
      throw bare.error;
    }
    expect((yield* bare.value.join()).ok).toBe(false);
    expect(held.session.model.entries.at(-1)?.terminal?.message).toContain(
      "requires a testing package",
    );
    const agent = yield* held.session.submit(
      '<TestAgent><File path="agent-body.txt">unwritten</File></TestAgent>',
    );
    expect(agent.ok).toBe(false);
    if (!agent.ok) {
      expect(agent.error.message).toContain("Cannot resolve component: TestAgent");
    }
    expect(writes).toBe(0);
    for (const path of ["invalid.txt", "test-body.txt", "agent-body.txt"]) {
      expect(yield* exists(join(directory, path))).toBe(false);
    }
    expect(held.fake.prompts).toHaveLength(0);
    const journal = yield* readTextFile(held.execution.stream.path);
    expect(journal).not.toContain("test_result");
    expect(journal).not.toContain("testing_boundary");
  });

  it("A1-A4/A7: discovery, admission, permissions and Markdown tests agree", function* () {
    const directory = yield* useTemporary("xmd-1066-discovery-");
    yield* API.Env.around({
      *cwd() {
        return directory;
      },
    });
    yield* useHostFiles();
    let writesRequested = 0;
    yield* API.Files.around({
      *checkFilePath(args, next) {
        writesRequested += 1;
        return yield* next(...args);
      },
    });
    yield* Permissions.around({
      files: ([operation], next) => {
        if (operation === "write") {
          return false;
        }
        return next(operation);
      },
    });
    const held = yield* useHarness();
    const discovery = yield* exchange(
      held,
      `<REPL.Syntax />
<REPL.Syntax names={["Json"]} />
<REPL.Syntax names={["Assert"]} />
<REPL.Syntax names={["AssertEquals"]} />
<REPL.Syntax names={["File"]} />
<REPL.Syntax names={["Testing"]} />`,
    );
    const listing = documented(discovery);
    expect(listing).toContain("- `<Json>` —");
    expect(listing).toContain("- `<File>` —");
    for (const name of ["Assert", "AssertEquals"]) {
      expect(listing).toContain(`- \`<${name}>\` —`);
    }
    for (const name of ["Testing", "Verbose"]) {
      expect(listing).not.toContain(`- \`<${name}>\` —`);
    }
    expect(documented(discovery, 1)).toContain("**Available in this evaluation:** yes");
    expect(documented(discovery, 4)).toContain("**Available in this evaluation:** yes");
    for (const index of [2, 3]) {
      expect(documented(discovery, index)).toContain("**Available in this evaluation:** yes");
    }
    const reference = documented(discovery, 5);
    expect(reference).toContain("**Available in this evaluation:** no");
    expect(reference).toContain("Markdown test");
    expect(reference).toContain('<REPL.Test path="components/assertions.test.md" />');
    expect(held.session.model.entries).toHaveLength(0);
    expect(yield* exists(join(held.workspace, "sentinel.txt"))).toBe(false);
    const outcomes = yield* exchange(
      held,
      submission('<NotAComponent1053 /><File path="sentinel.txt">unwritten</File>'),
    );
    refused(outcomes, "Cannot resolve component");
    expect(held.session.model.entries).toHaveLength(0);
    expect(yield* exists(join(held.workspace, "sentinel.txt"))).toBe(false);
    expect(writesRequested).toBe(0);
    const unknown = yield* exchange(
      held,
      `<REPL.Syntax names={["NotAComponent1053"]} />
<REPL.Syntax names={["Json", "NotAComponent1053"]} />`,
    );
    for (const outcome of unknown) {
      expect(outcome.outcome.status).toBe("err");
      expect(outcome.observed).toBeUndefined();
    }
    refused(unknown, "NotAComponent1053");
    yield* exchange(held, submission('<Json value="yes" />'));
    expect(held.session.model.entries).toHaveLength(1);
    expect(held.session.model.entries[0]?.terminal?.output.trim()).toBe('"yes"');
    yield* exchange(held, submission('<File path="refused.txt">unwritten</File>'));
    expect(held.session.model.entries).toHaveLength(2);
    expect(held.session.model.entries[1]?.terminal?.status).toBe("ok");
    expect(held.session.model.entries[1]?.terminal?.output).toContain(
      'cannot resolve "refused.txt": permission denied',
    );
    expect(yield* exists(join(held.workspace, "refused.txt"))).toBe(false);
    expect(writesRequested).toBeGreaterThan(0);
    yield* ensureDir(join(held.workspace, "components"));
    const examples = reference.split("```xmd\n");
    const testSource = examples[1]?.split("\n```")[0];
    const testRequest = examples[2]?.split("\n```")[0];
    if (testSource === undefined || testRequest === undefined) {
      throw new Error("The assertion reference has no complete test and response examples");
    }
    yield* writeTextFile(join(held.workspace, "components/assertions.test.md"), testSource);
    const tested = yield* exchange(held, testRequest);
    expect(tested[0]?.observed).toMatchObject({
      status: "passed",
      documents: [{ status: "passed", tests: [{ name: "assertions", status: "pass" }] }],
    });
    expect(held.session.model.entries).toHaveLength(2);
  });

  it("A5: fresh asks follow session component creation, edits and removal", function* () {
    const held = yield* useHarness();
    const before = yield* exchange(held, '<REPL.Syntax names={["Assert"]} />');
    expect(documented(before)).toContain("**Available in this evaluation:** yes");
    yield* ensureDir(join(held.workspace, "components"));
    const path = join(held.workspace, "components/Assert.md");
    for (const version of ["first", "second"]) {
      yield* writeTextFile(
        path,
        `---
description: Session assertion ${version}.
---
Session body ${version}.`,
      );
      const changed = yield* exchange(
        held,
        `<REPL.Syntax />
<REPL.Syntax names={["Assert"]} />`,
      );
      expect(documented(changed)).toContain("- `<Assert>` —");
      const named = documented(changed, 1);
      expect(named).toContain(path);
      expect(named).toContain(`Session assertion ${version}.`);
      expect(named).toContain("**Available in this evaluation:** yes");
      yield* exchange(held, submission("<Assert />"));
      expect(held.session.model.entries.at(-1)?.terminal?.output).toContain(
        `Session body ${version}.`,
      );
    }
    yield* rm(path);
    const removed = yield* exchange(
      held,
      `<REPL.Syntax />
<REPL.Syntax names={["Assert"]} />`,
    );
    expect(documented(removed)).toContain("- `<Assert>` —");
    expect(documented(removed, 1)).toContain("**Available in this evaluation:** yes");
    expect(documented(removed, 1)).not.toContain("Session assertion");
    yield* exchange(held, submission("<Assert expr={true} />"));
    expect(held.session.model.entries.at(-1)?.terminal?.status).toBe("ok");
    expect(held.session.model.entries).toHaveLength(3);
    expect(documented(before)).toContain("**Available in this evaluation:** yes");
    const retained = yield* records(held.execution);
    expect(retained).toContainEqual(before[0]);
  });

  it("A6: each command describes and executes its selected Plugin", function* () {
    for (const selected of [true, false]) {
      yield* scoped(function* () {
        const held = yield* useHarness(undefined, {
          plugins: selected
            ? [
                {
                  name: "syntax-1053",
                  *install() {
                    return {
                      components: [
                        Markdown({
                          name: "Selected1053",
                          origin: "syntax-1053",
                          source: "Selected plugin body.",
                          digest: sourceDigest("Selected plugin body."),
                        }),
                      ],
                    };
                  },
                },
              ]
            : [],
        });
        const discovery = yield* exchange(
          held,
          `<REPL.Syntax />
<REPL.Syntax names={["Selected1053"]} />`,
        );
        if (selected) {
          expect(documented(discovery)).toContain("- `<Selected1053>` —");
          expect(documented(discovery, 1)).toContain("syntax-1053");
          yield* exchange(held, submission("<Selected1053 />"));
          expect(held.session.model.entries).toHaveLength(1);
          expect(held.session.model.entries[0]?.terminal?.output).toContain(
            "Selected plugin body.",
          );
        } else {
          expect(documented(discovery)).not.toContain("- `<Selected1053>` —");
          refused(discovery, "Selected1053");
          refused(
            yield* exchange(held, submission("<Selected1053 />")),
            "Cannot resolve component: Selected1053",
          );
          expect(held.session.model.entries).toHaveLength(0);
        }
      });
    }
  });
});

describe("993 mounted nested Output journeys", () => {
  beforeEach(journalBeforeEach(OWNER));
  for (const ready of [true, false]) {
    it(`W1: an actual Draft entry selects branch ${ready} and only that marker`, function* () {
      const workspace = yield* useTemporary("nested-repl-");
      const writes: string[] = [];
      yield* API.Files.around({
        *writeTextFile([input], next) {
          writes.push(input.path);
          return yield* next(input);
        },
      });
      const page = yield* useReplPage({ projectCwd: workspace, hostFiles: true });
      const source = `<Let as="ready" value={${ready}} />\n<If condition={ready}>\n<File path="complete">done</File>\n<Output>Review complete.</Output>\n<Else>\n<File path="pending">waiting</File>\n<Output>Review pending.</Output>\n</Else>\n</If>`;
      yield* pasteDraft(page, source);
      yield* page.key("Tab");
      yield* page.key("Tab");
      yield* page.until("Round Submit focused", (one) => one.focuses("Submit"));
      yield* page.key("Enter");
      yield* entrySettles(page, 1, "ok");
      const expected = ready ? "Review complete." : "Review pending.";
      yield* page.until("the selected entry output", (reading) => reading.shows(expected));
      const saved = yield* settledReading(page.repl);
      expect(saved.model.entries[0]?.source).toBe(source);
      expect(saved.model.entries[0]?.terminal?.output).toBe(expected);
      expect(writes).toEqual([ready ? "complete" : "pending"]);
      expect(
        page.screen().rows.some((row) => row.includes(expected) && !row.includes("<Output>")),
      ).toBe(true);
      expect(
        (yield* until(readdir(workspace))).filter(
          (name) => name === "complete" || name === "pending",
        ),
      ).toEqual([ready ? "complete" : "pending"]);
      expect(yield* until(readFile(join(workspace, ready ? "complete" : "pending"), "utf8"))).toBe(
        ready ? "done" : "waiting",
      );
      expect(page.repl.fake.prompts).toEqual([]);
    });
  }

  it("W9: streamed conditional source waits for completion and publishes one acknowledged selected reply", function* () {
    const page = yield* useReplPage();
    const repl = page.repl;
    const pieces = [
      "Documentation.<If condition={true}><Output>Review ",
      "complete.</Output><Else><Output>Review pending.</Output></Else></If><REPL.EntryInput>prepared</REPL.EntryInput>",
    ];
    repl.fake.script({ deltas: pieces, holdsEachPiece: true, holdAfter: pieces.length });
    repl.fake.script({ reply: '<Let as="note">No further documentation.</Let>' });
    yield* sendMessage(page, "review it");
    for (let index = 0; index < pieces.length; index += 1) {
      yield* repl.fake.streamingTurns(1);
      const during = yield* settledReading(repl);
      expect(
        during.chat.filter((record) => record.kind === "response" || record.kind === "control"),
      ).toEqual([]);
      expect(during.model.entries).toEqual([]);
      expect(page.screen().shows("Review complete.")).toBe(false);
      expect(page.screen().shows("Review pending.")).toBe(false);
      expect(page.screen().shows("Documentation.")).toBe(false);
      repl.fake.releaseDeltas();
    }
    yield* savedReplies(repl, 2);
    yield* page.until("the evaluated nested reply", (reading) =>
      saidBySidekick(reading, "Review complete."),
    );
    yield* page.until("the settled Sidekick", sidekickIdle);
    const saved = yield* settledReading(repl);
    expect(saved.chat.filter((record) => record.kind === "response" && record.turn === 1)).toEqual([
      expect.objectContaining({ output: "Review complete.", hasOutput: true }),
    ]);
    const known = yield* projected(saved.chat);
    const rows = sidekickChatRows(known, undefined).filter(
      (row) => row.kind === "reply" && row.turn === 1,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.text).toBe("Review complete.");
    expect(paneCount(page, "Review complete.")).toBe(1);
    yield* intoDraft(page);
    expect(draftHolds(page.screen(), "prepared")).toBe(true);
    const prompts = [...repl.fake.prompts];
    const reopened = yield* repl.repository.open(saved.execution);
    if (reopened.chat === undefined || reopened.chat.form !== "paired") {
      throw new Error("missing acknowledged chat");
    }
    const cold = yield* projected(reopened.chat.records);
    expect(sidekickChatRows(cold, undefined)).toEqual(sidekickChatRows(known, undefined));
    expect(repl.fake.prompts).toEqual(prompts);
    expect((yield* settledReading(repl)).chat).toEqual(saved.chat);
  });

  for (const { source, hasOutput } of [
    { source: "Documentation.<If condition={false}><Output>hidden</Output></If>", hasOutput: true },
    { source: 'Documentation.<Let as="note">kept</Let>', hasOutput: false },
  ]) {
    it(`W9: silent generated control retains hasOutput=${hasOutput} without fallback chat`, function* () {
      const page = yield* useReplPage();
      page.repl.fake.script({ reply: source });
      yield* sendMessage(page, "silent");
      yield* savedReplies(page.repl, 1);
      yield* page.until("silent reply settlement", sidekickIdle);
      const saved = yield* settledReading(page.repl);
      expect(saved.chat.find((record) => record.kind === "response")).toMatchObject({ hasOutput });
      if (hasOutput) {
        expect(saved.chat.find((record) => record.kind === "response")).toMatchObject({
          output: "",
        });
      }
      expect(page.screen().shows("Documentation.")).toBe(false);
      expect(page.screen().shows("hidden")).toBe(false);
      if (!hasOutput) {
        expect(yield* composedChat(page.repl)).toEqual(["  you: silent", "  Usage unavailable"]);
      }
    });
  }

  it("W9: an ordinary nested failure publishes its selected partial with the failure", function* () {
    const page = yield* useReplPage();
    page.repl.fake.script({
      reply:
        '<If condition={true}><Output>Before.</Output></If><Syntax names={["DefinitelyMissing"]} /><Output>After.</Output>',
    });
    page.repl.fake.script({ reply: "<Output />" });
    yield* sendMessage(page, "fail after the prefix");
    yield* savedReplies(page.repl, 1);
    yield* page.until(
      "the failed selected response",
      (reading) => reading.shows("DefinitelyMissing") && reading.shows("Before."),
    );
    const saved = yield* settledReading(page.repl);
    expect(saved.chat.filter((record) => record.kind === "response" && record.turn === 1)).toEqual([
      expect.objectContaining({
        hasOutput: true,
        output: "Before.",
        outcome: expect.objectContaining({ status: "err" }),
      }),
    ]);
    expect(page.screen().shows("After.")).toBe(false);
  });

  for (const stop of [false, true]) {
    it(`W10: ${stop ? "Stop" : "provider refusal"} retains the same incomplete item without evaluation`, function* () {
      const page = yield* useReplPage();
      const repl = page.repl;
      repl.fake.script({
        deltas: [
          "<Output>A<Output>B</Output>C</Output>",
          "<REPL.EntryInput>never</REPL.EntryInput>",
        ],
        holdAfter: 1,
        ...(stop ? {} : { stopReason: "refusal" }),
      });
      yield* sendMessage(page, "stream a reply");
      yield* repl.fake.streamingTurns(1);
      yield* page.until("direct nested literal preview", (reading) =>
        reading.shows(`${MOUNTED_AGENT} (preview): ABC`),
      );
      if (stop) {
        yield* page.press(STOP, TRAY_CONTROLS);
      } else {
        repl.fake.releaseDeltas();
      }
      const settled = yield* page.until("the provider attempt settling", sidekickIdle);
      const notice = "Sidekick reply failed";
      if (stop) {
        expect(settled.shows(notice)).toBe(false);
        yield* page.until("the stopped preview remaining in its item", (reading) =>
          reading.shows(`${MOUNTED_AGENT} (unfinished): ABC`),
        );
      } else {
        // The refusal is said where it happened: its title, the full reason,
        // the preview it had reached, then its own Retry after a blank row.
        const failed = yield* page.until(
          "the refusal remaining inline in its item",
          (reading) =>
            reading.shows("[S] × Reply failed") &&
            reading.shows('agent prompt failed with stop reason "refusal"'),
        );
        const title = failed.locate("[S] × Reply failed");
        const reason = failed.locate('agent prompt failed with stop reason "refusal"');
        const said = failed.locate("ABC");
        const retry = failed.locate("Retry");
        expect([reason.row, said.row, retry.row]).toEqual([
          title.row + 1,
          title.row + 2,
          title.row + 4,
        ]);
        expect(failed.rows[title.row + 3]?.slice(title.column).trim()).toBe("");
        expect([reason.column, said.column, retry.column]).toEqual([
          title.column + 4,
          title.column + 4,
          title.column + 4,
        ]);
        expect(failed.occurrences("Retry")).toBe(1);
        expect(failed.shows(notice)).toBe(false);
        expect(failed.shows("(unfinished)")).toBe(false);
      }
      const saved = yield* settledReading(repl);
      expect(
        saved.chat.filter((record) => record.kind === "response" || record.kind === "control"),
      ).toEqual([]);
      if (stop) {
        expect(paneCount(page, "ABC")).toBe(1);
      }
      if (!stop) {
        const known = yield* projected(saved.chat);
        const rows = sidekickChatRows(known, undefined).filter((row) => row.kind !== "person");
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ kind: "incomplete", text: "ABC" });
        expect(known.turns[0]?.status).toBe("failed");
      }
      expect(draftOpen(page.screen())).toBe(false);
      yield* intoDraft(page);
      expect(draftShows(page.screen(), "never")).toBe(false);
      expect(draftShows(page.screen(), "Executable Markdown")).toBe(true);
      expect(saved.model.entries).toEqual([]);
    });
  }
});

describe("Contributed Sidekick controls", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("keeps contributed entry-only Cwd authored while omitting generated selection and vocabulary", function* () {
    let calls = 0;
    const plugin = Plugin({
      name: "entry-cwd",
      *install(): Operation<ReplPluginInstallation> {
        yield* sleep(0);
        return {
          repl: {
            components: [
              {
                name: "Cwd",
                origin: "test://entry-cwd",
                props: { type: "object", properties: {}, additionalProperties: false },
                factory: () =>
                  function* () {
                    calls++;
                    yield* sleep(0);
                    return "authored-cwd";
                  },
              },
            ],
          },
        };
      },
    });
    const held = yield* usePluginProgram({ plugins: [plugin] });
    const submitted = yield* held.root.session.submit(
      '<Cwd as="custom" /><Syntax as="symbols" /><Output>{custom}\n{symbols}</Output>',
    );
    if (!submitted.ok) {
      throw submitted.error;
    }
    const joined = yield* submitted.value.join();
    if (!joined.ok) {
      throw joined.error;
    }
    const output = yield* submitted.value.output();
    if (!output.ok) {
      throw output.error;
    }
    expect(output.value.output).toContain("authored-cwd");
    expect(output.value.output).toContain("<Cwd>");
    expect(calls).toBe(1);
    held.host.fake.script({ reply: "<Output>Hello</Output>" });
    expect((yield* held.root.owner.message("Hello")).ok).toBe(true);
    expect(
      held.host.fake.prompts[0]?.split("\n").filter((line) => line.startsWith("- <Cwd")),
    ).toEqual([]);
    held.host.fake.script({
      reply: '<Syntax as="response" /><REPL.Syntax as="entry" /><Output>{response}</Output>',
    });
    held.host.fake.script({ reply: "<Output>Described.</Output>" });
    expect((yield* held.root.owner.message("Describe both vocabularies")).ok).toBe(true);
    let saved = yield* records(yield* held.host.repository.open(held.root.execution));
    const descriptions = saved.filter(
      (record) => record.kind === "response" && record.output?.includes("Built-in components"),
    );
    expect(descriptions).toHaveLength(1);
    expect(descriptions[0]).not.toMatchObject({ outcome: { status: "err" } });
    if (descriptions[0]?.kind !== "response") {
      throw new Error("Missing response Syntax output");
    }
    expect(descriptions[0].output).not.toContain("<Cwd>");
    expect(held.host.fake.prompts[2]).toContain("<Cwd>");
    held.host.fake.script({ reply: "<Cwd />" });
    held.host.fake.script({ reply: "<Output>Entry-only Cwd was refused.</Output>" });
    expect((yield* held.root.owner.message("Try generated Cwd")).ok).toBe(true);
    expect(calls).toBe(1);
    saved = yield* records(yield* held.host.repository.open(held.root.execution));
    expect(
      saved.filter((record) => record.kind === "control" && record.component === "Cwd"),
    ).toHaveLength(0);
    expect(saved.filter((record) => record.kind === "response")).toContainEqual(
      expect.objectContaining({ outcome: expect.objectContaining({ status: "err" }) }),
    );
  });

  it("offers only a contributed paired Cwd with its actual props, effect and feedback", function* () {
    let calls = 0;
    const plugin = Plugin({
      name: "paired-cwd",
      *install(): Operation<ReplPluginInstallation> {
        yield* sleep(0);
        return {
          repl: {
            components: [
              {
                name: "Cwd",
                origin: "test://paired-cwd",
                props: {
                  type: "object",
                  properties: { label: { type: "string" } },
                  additionalProperties: false,
                },
                returns: { type: "string" },
                generated: {
                  paired: { identity: "https://executable.md/test/paired-cwd", effect: "write" },
                },
                factory: (claim) =>
                  function* (_props, invocation) {
                    yield* claim(invocation);
                    calls++;
                    return "paired-cwd";
                  },
              },
            ],
          },
        };
      },
    });
    const held = yield* usePluginProgram({ plugins: [plugin] });
    held.host.fake.script({
      reply:
        '<Cwd label="selected" as="value">body</Cwd><Syntax as="symbols" /><Output>{value}\n{symbols}</Output>',
    });
    held.host.fake.script({ reply: "<Output>Paired Cwd completed.</Output>" });
    expect((yield* held.root.owner.message("Use paired Cwd")).ok).toBe(true);
    expect(calls).toBe(1);
    expect(
      held.host.fake.prompts[0]?.split("\n").filter((line) => line.startsWith("- <Cwd")),
    ).toEqual(['- <Cwd as="result">…</Cwd> — write. props: label']);
    expect(held.host.fake.prompts[1]).toContain("paired-cwd");
    held.host.fake.script({ reply: '<Cwd as="refused" />' });
    held.host.fake.script({ reply: "<Output>Self-closing Cwd was refused.</Output>" });
    expect((yield* held.root.owner.message("Try the unoffered self-closing form")).ok).toBe(true);
    expect(calls).toBe(1);
    const saved = yield* records(yield* held.host.repository.open(held.root.execution));
    const intents = saved.filter(
      (record) => record.kind === "control" && record.component === "Cwd",
    );
    expect(intents).toHaveLength(1);
    const outcomes = saved.filter((record) => record.kind === "control-outcome");
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ outcome: { status: "ok" }, observed: "paired-cwd" });
    expect(saved.filter((record) => record.kind === "response")).toContainEqual(
      expect.objectContaining({ outcome: expect.objectContaining({ status: "err" }) }),
    );
  });

  it("records an elicited protected return as safe typed feedback while retaining its live schema", function* () {
    let calls = 0;
    const plugin = Plugin({
      name: "protected-return-contribution",
      *install(): Operation<ReplPluginInstallation> {
        yield* sleep(0);
        return {
          repl: {
            components: [
              {
                name: "ProtectedReturn",
                origin: "test://protected-return",
                props: { type: "object", properties: {}, additionalProperties: false },
                returns: {
                  type: "object",
                  properties: {
                    code: { type: "string", pattern: "^[0-9]{6}$" },
                    public: { type: "string" },
                  },
                  required: ["code", "public"],
                  additionalProperties: false,
                },
                generated: {
                  "self-closing": {
                    identity: "https://executable.md/test/protected-return",
                    effect: "read",
                  },
                },
                factory: () =>
                  function* () {
                    calls++;
                    const bindings = yield* env;
                    if (bindings === undefined) {
                      throw new Error("Missing live response bindings.");
                    }
                    return bindings.values.answer;
                  },
              },
            ],
          },
        };
      },
    });
    const held = yield* useHarness(undefined, { plugins: [plugin] });
    held.fake.script({
      reply:
        '<Elicit as="answer"><Form.Secret name="code" label="code" required /><Form.Input name="public" label="public" required />Enter a code.</Elicit><ProtectedReturn as="returned" />',
    });
    held.fake.script({ reply: "<Output>Protected return received.</Output>" });
    const running = yield* spawn(() => held.owner.message("Use a protected contributed return"));
    yield* awaitedFact("the protected contributed question", function* () {
      return held.owner.questions.pending !== undefined;
    });
    const question = held.owner.questions.pending;
    if (question === undefined) {
      throw new Error("No pending protected question.");
    }
    const secret = String(Math.floor(100000 + Math.random() * 900000));
    expect(question.submit({ code: secret, public: "useful" })).toMatchObject({ kind: "answered" });
    const answer = yield* running;
    if (!answer.ok) {
      throw answer.error;
    }
    expect(calls).toBe(1);
    const saved = yield* records(held.execution);
    const intents = saved.filter(
      (record) => record.kind === "control" && record.component === "ProtectedReturn",
    );
    expect(intents).toHaveLength(1);
    const intent = intents[0];
    if (intent === undefined || intent.kind !== "control") {
      throw new Error("Contributed intent was not acknowledged.");
    }
    const outcomes = saved.filter(
      (record) =>
        record.kind === "control-outcome" &&
        record.conversation === intent.conversation &&
        record.response === intent.response &&
        record.order === intent.order,
    );
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toEqual(
      expect.objectContaining({
        outcome: { status: "ok" },
        observed: { code: "[redacted]", public: "useful" },
      }),
    );
    expect(held.fake.prompts).toHaveLength(2);
    expect(held.fake.prompts[1]).toContain('"code": "[redacted]"');
    expect(held.fake.prompts[1]).toContain('"public": "useful"');
    expect(saved.filter((record) => record.kind === "response")).toEqual([
      expect.objectContaining({ outcome: { status: "ok" } }),
      expect.objectContaining({ outcome: { status: "ok" }, output: "Protected return received." }),
    ]);
    expect(JSON.stringify(saved).includes(secret)).toBe(false);
    expect(held.fake.prompts.some((prompt) => prompt.includes(secret))).toBe(false);
  });

  it("records effect-only success without JSON observation and continues feedback", function* () {
    let calls = 0;
    const plugin = Plugin({
      name: "effect-only-contribution",
      *install(): Operation<ReplPluginInstallation> {
        yield* sleep(0);
        return {
          repl: {
            components: [
              {
                name: "EffectOnly",
                origin: "test://effect-only",
                props: { type: "object", properties: {}, additionalProperties: false },
                generated: {
                  "self-closing": {
                    identity: "https://executable.md/test/effect-only",
                    effect: "write",
                  },
                },
                factory: (claim) =>
                  function* (_props, invocation) {
                    const name = yield* claim(invocation);
                    yield createDurableOperation({ type: "effect_only", name }, function* () {
                      calls++;
                      yield* sleep(0);
                      return null;
                    });
                  },
              },
            ],
          },
        };
      },
    });
    const held = yield* usePluginProgram({ plugins: [plugin] });
    held.host.fake.script({ reply: "<EffectOnly />" });
    held.host.fake.script({ reply: "<Output>Effect completed.</Output>" });
    const answer = yield* held.root.owner.message("Perform the contributed effect");
    if (!answer.ok) {
      throw answer.error;
    }
    expect(calls).toBe(1);
    const saved = yield* records(yield* held.host.repository.open(held.root.execution));
    const intents = saved
      .filter((record) => record.kind === "control")
      .filter((record) => record.component === "EffectOnly");
    expect(intents).toHaveLength(1);
    const outcomes = saved.filter((record) => record.kind === "control-outcome");
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      conversation: intents[0]?.conversation,
      response: intents[0]?.response,
      order: intents[0]?.order,
      outcome: { status: "ok" },
    });
    expect(outcomes[0]).not.toHaveProperty("observed");
    expect(held.host.fake.prompts).toHaveLength(2);
    expect(held.host.fake.prompts[1]).toBe("null");
    expect(held.host.fake.prompts[1]).not.toContain("Last step did not finish");
    expect(saved.filter((record) => record.kind === "response")).toEqual([
      expect.objectContaining({ outcome: { status: "ok" }, hasOutput: false }),
      expect.objectContaining({ outcome: { status: "ok" }, output: "Effect completed." }),
    ]);
  });

  it("R4f/R5: one declaration supplies both forms, documentation and real typed feedback", function* () {
    const counts: Contributions = { initialized: 0, conversations: 0, closed: 0, calls: [] };
    yield* scoped(function* () {
      const held = yield* usePluginProgram({ plugins: [contributedPlugin(counts)] });
      held.host.fake.script({
        reply:
          '<Contributed as="read" /><Contributed as="write">edit</Contributed><Output><Json value={[read,write]} /></Output>',
      });
      held.host.fake.script({ reply: "<Output>done</Output>" });
      const answered = yield* held.root.owner.message("Use both contributed forms");
      if (!answered.ok) {
        throw answered.error;
      }
      expect(counts.initialized).toBe(1);
      expect(counts.conversations).toBe(1);
      expect(counts.calls).toEqual(["read", "write"]);
      expect(held.host.fake.prompts[0]).toContain('<Contributed as="result" /> — read');
      expect(held.host.fake.prompts[0]).toContain(
        '<Contributed as="result">…</Contributed> — write',
      );
      expect(held.host.fake.prompts[1]).toContain('"count": 1');
      expect(held.host.fake.prompts[1]).toContain('"count": 2');
      expect(held.host.fake.prompts[0]).toContain("contribution-conversation");
      const execution = yield* held.host.repository.open(held.root.execution);
      const saved = yield* records(execution);
      const intents = saved.filter(
        (one) => one.kind === "control" && one.component === "Contributed",
      );
      expect(intents).toHaveLength(2);
      expect(saved.filter((one) => one.kind === "control-outcome")).toHaveLength(2);
      held.host.fake.script({
        reply:
          '<Syntax names={["Contributed","Authored"]} as="response" /><REPL.Syntax names={["Contributed","Authored"]} as="entry" /><Output><Json value={[response,entry]} /></Output>',
      });
      held.host.fake.script({ reply: "<Output>described</Output>" });
      expect((yield* held.root.owner.message("Describe both vocabularies")).ok).toBe(true);
      expect(counts.calls).toHaveLength(2);
      const described = yield* records(yield* held.host.repository.open(held.root.execution));
      expect(JSON.stringify(described)).toContain("Authored");
      expect(JSON.stringify(described)).toContain("Contributed");
      held.host.fake.script({ reply: '<Authored as="refused" />' });
      held.host.fake.script({ reply: "<Output>Authored is entry-only.</Output>" });
      expect((yield* held.root.owner.message("Try the authored-only form")).ok).toBe(true);
      expect(counts.calls).toHaveLength(2);
      held.host.fake.script({ reply: "entry reply" });
      const submitted = yield* held.root.session.submit(
        '<Session><Prompt text="entry request" /></Session><Authored as="only" />',
      );
      if (!submitted.ok) {
        throw submitted.error;
      }
      expect((yield* submitted.value.join()).ok).toBe(true);
      expect(held.host.fake.prompts.at(-1)).not.toContain("contribution-conversation");
      expect(counts.conversations).toBe(1);
    });
    expect(counts.closed).toBe(1);
  });
});

describe("protected Sidekick question feedback", () => {
  it("records the safe provider result and carries only its safe view into the next Prompt", function* () {
    const held = yield* useHarness();
    held.fake.script({
      reply:
        '<Elicit as="answer"><Form.Secret name="code" label="code" required /><Form.Input name="public" label="public" required />Enter a code.</Elicit>',
    });
    held.fake.script({ reply: "<Output>Safe answer received.</Output>" });
    const running = yield* spawn(() => held.owner.message("Ask for the controlled input."));
    yield* awaitedFact("the Sidekick question", function* () {
      return held.owner.questions.pending !== undefined;
    });
    const question = held.owner.questions.pending;
    if (question === undefined) {
      throw new Error("No pending Sidekick question.");
    }
    const value = String(Math.floor(100000 + Math.random() * 900000));
    const submitted = question.submit({ code: value, public: "useful" });
    expect(
      JSON.stringify(submitted) ===
        JSON.stringify({ kind: "answered", answer: { code: "[redacted]", public: "useful" } }),
    ).toBe(true);
    const result = yield* running;
    expect(result.ok).toBe(true);
    const saved = yield* records(held.execution);
    expect(JSON.stringify(saved).includes(value)).toBe(false);
    expect(held.fake.prompts.some((prompt) => prompt.includes(value))).toBe(false);
    expect(held.fake.prompts.some((prompt) => prompt.includes("useful"))).toBe(true);
  });

  it("asks with the fields a reply wrote, and keeps the password out of its records", function* () {
    const held = yield* useHarness();
    held.fake.script({
      reply: [
        '<Elicit as="answer">',
        "Who opens the depot?",
        "",
        '<Form.Input name="vans" label="Vans" type="number" required />',
        '<Form.Input name="announce" label="Announce it" type="boolean" />',
        '<Form.Input name="note" label="Note" />',
        '<Form.Secret name="code" label="Door code" required />',
        "</Elicit>",
      ].join("\n"),
    });
    held.fake.script({ reply: "<Output>Depot noted.</Output>" });
    const running = yield* spawn(() => held.owner.message("Open the depot."));
    yield* awaitedFact("the Sidekick question", function* () {
      return held.owner.questions.pending !== undefined;
    });
    const question = held.owner.questions.pending;
    if (question === undefined) {
      throw new Error("No pending Sidekick question.");
    }
    expect(question.form.fields.map(({ title }) => title)).toEqual([
      "Vans",
      "Announce it",
      "Note",
      "Door code",
    ]);
    const value = String(Math.floor(100000 + Math.random() * 900000));
    expect(question.submit({ vans: "three", code: value })).toEqual({
      kind: "invalid",
      issues: [],
      fields: [{ name: "vans", message: "Enter a number, such as 42 or 3.5." }],
    });
    expect(held.owner.questions.pending).toBe(question);
    expect(question.submit({ vans: "3", code: value })).toEqual({
      kind: "answered",
      answer: { vans: 3, announce: false, code: "[redacted]" },
    });
    expect((yield* running).ok).toBe(true);
    const saved = yield* records(held.execution);
    expect(JSON.stringify(saved).includes(value)).toBe(false);
    expect(saved.flatMap((one) => ("observed" in one ? [one.observed] : []))).toEqual([
      { vans: 3, announce: false, code: "[redacted]" },
    ]);
    expect(held.fake.prompts.some((prompt) => prompt.includes(value))).toBe(false);
  });
});

describe("1183 — a follow-up sent during live automatic feedback", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("A1/A2: queues visibly behind the held feedback and starts once on the same conversation", function* () {
    const page = yield* useReplPage();
    const FOLLOW_UP = "When that finishes, explain the changes.";
    page.repl.fake.script({ reply: followSubmission("<Output>COUNTED-ENTRY</Output>") });
    page.repl.fake.script({ reply: "<Output>Feedback answer.</Output>", held: true });
    page.repl.fake.script({ reply: "<Output>Follow-up answer.</Output>" });
    yield* sendMessage(page, "run the counted entry");
    yield* page.repl.fake.holdingTurns(1);
    expect(page.repl.fake.prompts).toHaveLength(2);
    expect(page.repl.fake.prompts[1]).toContain("Entry entry-1 completed.");
    const held = yield* settledReading(page.repl);
    expect(held.model.entries.map((entry) => entry.terminal?.status)).toEqual(["ok"]);
    expect(held.chat.filter((record) => record.kind === "feedback")).toHaveLength(1);

    yield* sendMessage(page, FOLLOW_UP);
    yield* page.until(
      "the queued follow-up row and the cleared composer",
      (one) =>
        one.shows(FOLLOW_UP) &&
        one.found(FOLLOW_UP, COMPOSER_VALUE) === 0 &&
        one.rows.some((row) => row.includes(FOLLOW_UP) && /\sX\s*$/.test(row)),
    );
    yield* intoComposer(page);
    yield* typed(page, "newer unsent text");
    const queued = page.screen();
    expect(queued.shows("Feedback receipt unknown")).toBe(false);
    expect(queued.shows("cannot be established")).toBe(false);
    expect(page.repl.fake.prompts).toHaveLength(2);
    const before = yield* settledReading(page.repl);
    expect(before.chat.filter((record) => record.kind === "message")).toHaveLength(1);

    page.repl.fake.releaseTurn();
    yield* page.until("the follow-up's answer", (one) => one.shows("Follow-up answer."));
    yield* savedReplies(page.repl, 3);
    yield* page.until("the follow-up joined", sidekickIdle);
    expect(page.repl.fake.prompts).toHaveLength(3);
    expect(page.repl.fake.prompts[2]).toContain(FOLLOW_UP);
    expect(page.screen().found("newer unsent text", COMPOSER_VALUE)).toBe(1);
    expect(page.screen().shows("Feedback receipt unknown")).toBe(false);
    const after = yield* settledReading(page.repl);
    const messages = after.chat.flatMap((record) => (record.kind === "message" ? [record] : []));
    expect(messages.map((record) => record.text)).toEqual(["run the counted entry", FOLLOW_UP]);
    expect(new Set(messages.map((record) => record.conversation)).size).toBe(1);
    expect(
      after.chat.filter((record) => record.kind === "feedback" && record.turn === null),
    ).toHaveLength(1);
    expect(after.model.entries.map((entry) => entry.terminal?.status)).toEqual(["ok"]);
    expect(after.model.entries[0]?.terminal?.output).toContain("COUNTED-ENTRY");
    const known = yield* projected(after.chat);
    expect(known.unestablished).toEqual([]);
    expect(known.recoveryPending).toBe(false);
  });
});

/**
 * #1342 — written Markdown in the chat and in an entry's Output.
 *
 * One real exchange: the scripted reply streams its Output in three held
 * pieces and then submits a real entry whose document is Markdown. Both bodies
 * are read off the mounted terminal's own cells at the wide and narrow sizes,
 * after a cold reopen, and against the strings their existing readers retain.
 * Each formatted word is followed by `plain`, so its style is compared with the
 * ordinary cell beside it, and each is spelled so that only the formatted
 * reading contains it: Source, the raw inspection and the chat's copy of the
 * entry's Output all keep the punctuation around it.
 */
describe("1342 — written Markdown in the chat and in entry Output", () => {
  beforeEach(journalBeforeEach(OWNER));
  // Output stands below the Round's Source with about half the pane, so the
  // wide frame is tall enough for the entry's whole formatted Output.
  const WIDE_SIZE = { columns: 160, rows: 72 };
  const NARROW_SIZE = { columns: 72, rows: 20 };
  const longPath = `${"0123456789".repeat(13)}-end`;
  const longUrls = {
    entry: `https://example.test/entry-long/${longPath}`,
    chat: `https://example.test/chat-long/${longPath}`,
  };
  const ENTRY_MARKDOWN = [
    "# Entrymark heading",
    "",
    "**entrybold** plain",
    "*entryslant* plain",
    "`entrycode` plain",
    "[entrylabel](https://e.test/e) plain",
    `[entrylong](${longUrls.entry}) tail`,
    "Entry prose keeps going past the edge of the reading so that the measured fit wraps it, with **entrytail** plain after the wrap and 界 é at the end.",
    "",
    "1. entry first",
    "2. entry second",
    "3. [ ] entrytask item",
    "",
    "```text",
    "  entryfence indent",
    "",
    "# entryfence *literal*",
    "```",
    "<span>entry raw html</span>",
    "Entryend marker.",
  ].join("\n");
  const CHAT_MARKDOWN = [
    "# Chatmark heading",
    "",
    "**chatbold** plain",
    "*chatslant* plain",
    "`chatcode` plain",
    "[chatlabel](https://e.test/c) plain",
    `[chatlong](${longUrls.chat}) tail`,
    "chatctl \x1b\x07 done",
    "",
    "- chat first",
    "- chat second",
    "- [x] chattask item",
    "",
    "```text",
    "  chatfence indent",
    "",
    "# chatfence *literal*",
    "```",
    "Chatend marker.",
  ].join("\n");
  // Generated XMD indents each block's body, so the fence keeps its bytes.
  const indent = (text: string) =>
    text
      .split("\n")
      .map((line) => (line === "" ? line : `  ${line}`))
      .join("\n");
  const SUBMISSION = [
    '<Let as="code" select="code">',
    indent(["````xmd", ENTRY_MARKDOWN, "````"].join("\n")),
    "</Let>",
    "<REPL.EntryInput>{code}</REPL.EntryInput>",
    "<REPL.Submit />",
    "",
  ].join("\n");
  const REPLY = `<Output>\n${indent(CHAT_MARKDOWN)}\n</Output>\n${SUBMISSION}`;
  // Held after an unclosed strong delimiter, and again inside an open fence.
  const BOLD_OPEN = REPLY.indexOf("plain");
  const FENCE_OPEN = REPLY.indexOf("\n  # chatfence");
  const PIECES = [
    REPLY.slice(0, BOLD_OPEN - 3),
    REPLY.slice(BOLD_OPEN - 3, FENCE_OPEN),
    REPLY.slice(FENCE_OPEN),
  ];

  /** The cells of the mounted emulator, which a substring search cannot see. */
  function inkAt(page: ReplPage, at: { readonly column: number; readonly row: number }) {
    const screen = page.repl.terminal.screen;
    if (screen === undefined) {
      throw new Error("the mounted terminal has no screen");
    }
    return screen.styleAt(at.column, at.row);
  }

  /** One match: the cell it starts in, and the offset into its row's text. */
  interface Spot {
    readonly column: number;
    readonly row: number;
    readonly offset: number;
  }

  /**
   * The cell an offset into a row's text was drawn in.
   *
   * A wide glyph is one code unit over two cells and a combining sequence
   * several units in one, so the two differ on a row holding either.
   */
  function columnOf(page: ReplPage, row: number, offset: number): number {
    const cells = page.repl.terminal.screen?.cells()[row] ?? [];
    let at = 0;
    for (const [column, cell] of cells.entries()) {
      if (cell === "") {
        continue;
      }
      if (at >= offset) {
        return column;
      }
      at += cell.length;
    }
    return cells.length;
  }

  /** The text from one cell onward on a row, as the emulator holds it. */
  function fromColumn(page: ReplPage, row: number, column: number): string {
    return (page.repl.terminal.screen?.cells()[row] ?? []).slice(column).join("");
  }

  /** Where this text starts on the screen, wherever its first cell holds. */
  function cellsOf(
    page: ReplPage,
    reading: ScreenReading,
    text: string,
    holds: (style: ReturnType<typeof inkAt>, row: string, column: number) => boolean = () => true,
  ): Spot[] {
    const found: Spot[] = [];
    for (const [row, line] of reading.rows.entries()) {
      for (let at = line.indexOf(text); at !== -1; at = line.indexOf(text, at + 1)) {
        const column = columnOf(page, row, at);
        if (holds(inkAt(page, { column, row }), line, at)) {
          found.push({ column, row, offset: at });
        }
      }
    }
    return found;
  }

  /** The one place this text is drawn without the Markdown written around it. */
  function formatted(page: ReplPage, reading: ScreenReading, text: string): Spot {
    const found = cellsOf(page, reading, text, (_style, line, at) => {
      const before = line.slice(Math.max(0, at - 2), at);
      const after = line[at + text.length] ?? "";
      return !/[*`[_]$/.test(before) && before !== "# " && !/^[*`\]_]/.test(after);
    });
    if (found.length !== 1) {
      throw new Error(`${found.length} formatted ${text}:\n${reading.rows.join("\n")}`);
    }
    return found[0];
  }

  /** The style of the `plain` cell that follows a formatted word on its row. */
  function plainAfter(page: ReplPage, reading: ScreenReading, at: Spot) {
    const offset = reading.rows[at.row].indexOf(" plain", at.offset) + 1;
    expect(offset).toBeGreaterThan(at.offset);
    return inkAt(page, { column: columnOf(page, at.row, offset), row: at.row });
  }

  /** Wheel one reading until this holds, through the reading's own scroll. */
  function* reveal(
    page: ReplPage,
    what: string,
    holds: (reading: ScreenReading) => boolean,
    at: (reading: ScreenReading) => { readonly column: number; readonly row: number },
    direction: "up" | "down",
  ): Operation<ScreenReading> {
    for (let step = 0; step < 40 && !holds(page.screen()); step += 1) {
      const index = page.screen().index;
      yield* page.wheel(direction, at(page.screen()));
      yield* page.until(what, (one) => one.index > index || holds(one));
    }
    return yield* page.until(what, holds);
  }

  /** Where the chat scrolls: above the composer, which stays put. */
  function inChat(reading: ScreenReading): { readonly column: number; readonly row: number } {
    const composer = composerAt(reading);
    return { column: composer.column, row: composer.row - 3 };
  }

  function readsWrappedDestination(page: ReplPage, word: "chat" | "entry") {
    const reading = page.screen();
    const start = formatted(page, reading, `${word}long`);
    const continuation = reading.rows.slice(start.row, start.row + 9);
    const fragments: string[] = [];
    for (const row of continuation) {
      const match =
        fragments.length === 0
          ? row.match(/https:\/\/example\.test\/(?:chat|entry)-long\/[0-9]+/)
          : row.match(/^[ │]*([0-9]+(?:-end)?)/);
      if (match !== null) {
        fragments.push(match[1] ?? match[0]);
        if (match[0].endsWith("-end")) {
          break;
        }
      }
    }
    if (fragments.length < 2 || fragments.join("") !== longUrls[word]) {
      throw new Error(`Incomplete ${word} destination:\n${continuation.join("\n")}`);
    }
  }

  /** One formatted body, read off the cells: `word` is `chat` or `entry`. */
  function* readsFormatted(page: ReplPage, word: "chat" | "entry"): Operation<void> {
    const reading = page.screen();
    const heading = formatted(page, reading, `${word === "chat" ? "Chat" : "Entry"}mark heading`);
    expect(inkAt(page, heading).attrs).toContain(1);
    expect(inkAt(page, heading).foreground).toBe(REPL_PALETTE.sourceHeading);

    const bold = formatted(page, reading, `${word}bold`);
    expect(inkAt(page, bold).attrs).toContain(1);
    expect(plainAfter(page, reading, bold).attrs).not.toContain(1);
    expect(inkAt(page, bold).foreground).toBe(plainAfter(page, reading, bold).foreground);

    const slant = formatted(page, reading, `${word}slant`);
    expect(inkAt(page, slant).attrs).toContain(3);
    expect(plainAfter(page, reading, slant).attrs).not.toContain(3);

    const code = formatted(page, reading, `${word}code`);
    expect(inkAt(page, code).foreground).toBe(REPL_PALETTE.quoted);
    expect(plainAfter(page, reading, code).foreground).not.toBe(REPL_PALETTE.quoted);

    // The label keeps its underline while the destination is ordinary text.
    const label = formatted(page, reading, `${word}label`);
    expect(inkAt(page, label).attrs).toContain(4);
    const url = `https://e.test/${word[0]}`;
    const destination = cellsOf(page, reading, url, (_style, row, at) => row[at - 1] === "(");
    expect(
      destination.some(
        (spot) =>
          spot.row >= label.row &&
          spot.row <= label.row + 1 &&
          !inkAt(page, spot).attrs.includes(4),
      ),
    ).toBe(true);
    // Within the label's own pane: the staged chat's entry work rows beside it
    // show that entry's Output raw, as they always have.
    const pane = fromColumn(page, label.row, label.column).split("│")[0];
    expect(pane).not.toContain("](");

    // A task's marker, checkbox and text are one row.
    expect(
      reading.rows.some((row) =>
        row.includes(word === "chat" ? "• [x] chattask item" : "3. [ ] entrytask item"),
      ),
    ).toBe(true);

    // The fence: its payload literal and in code, its indentation in place,
    // its blank line a row and the Markdown inside it unformatted.
    // An entry's Source above its Output quotes the same fence as written.
    const below = word === "entry" ? reading.rows.findIndex((row) => /Output ─{4,}/.test(row)) : -1;
    const indent = cellsOf(
      page,
      reading,
      `${word}fence indent`,
      (style) => style.foreground === REPL_PALETTE.quoted,
    ).filter((spot) => spot.row > below);
    expect(indent).toHaveLength(1);
    const payload = indent[0];
    expect(fromColumn(page, payload.row, payload.column - 2).startsWith("  ")).toBe(true);
    expect(fromColumn(page, payload.row - 1, payload.column - 2)).toMatch(/^```text\s*(│|$)/);
    expect(inkAt(page, { column: payload.column - 2, row: payload.row - 1 }).foreground).toBe(
      REPL_PALETTE.punctuation,
    );
    expect(
      fromColumn(page, payload.row + 1, payload.column - 2)
        .slice(0, 20)
        .trim(),
    ).toBe("");
    expect(
      fromColumn(page, payload.row + 2, payload.column - 2).startsWith(`# ${word}fence *literal*`),
    ).toBe(true);
    expect(inkAt(page, { column: payload.column - 2, row: payload.row + 2 }).foreground).toBe(
      REPL_PALETTE.quoted,
    );
  }

  it("1342 MD1: both bodies format at wide and narrow sizes, stream, reopen and keep their text", function* () {
    const host = yield* useMountedHost();
    let location = "";
    let execution = "";
    yield* scoped(function* (): Operation<void> {
      const page = yield* useReplPage({ host, size: WIDE_SIZE });
      const repl = page.repl;
      repl.fake.script({ deltas: PIECES, holdsEachPiece: true });
      repl.fake.script({ reply: "<Output>Receipt read.</Output>\n" });
      yield* sendMessage(page, "Show the Markdown fixture.");

      // A prefix ending inside a strong delimiter reads as what it literally
      // is, beside a heading already formatted on the first body row.
      yield* repl.fake.streamingTurns(1);
      const first = yield* page.until("the first preview", (one) =>
        one.shows(`${MOUNTED_AGENT} (preview): Chatmark heading`),
      );
      const previewHeading = formatted(page, first, "Chatmark heading");
      expect(inkAt(page, previewHeading).attrs).toContain(1);
      expect(first.shows("**chatbold")).toBe(true);

      // The delimiter closes in the next piece and the same item converges on
      // the formatted run. The fence it ends inside is not Output yet, so the
      // preview withholds it rather than showing a partial block.
      repl.fake.releaseDeltas();
      yield* repl.fake.streamingTurns(1);
      const closing = yield* page.until("the closed delimiter in the preview", (one) =>
        one.shows("chatbold plain"),
      );
      expect(inkAt(page, formatted(page, closing, "chatbold")).attrs).toContain(1);
      expect(closing.shows("**chatbold")).toBe(false);
      expect(closing.shows(`${MOUNTED_AGENT} (preview)`)).toBe(true);
      expect(closing.shows("chatfence")).toBe(false);
      expect(closing.shows("chatlabel plain")).toBe(true);

      repl.fake.releaseDeltas();
      yield* page.until("the receipt", (one) => saidBySidekick(one, "Receipt read."));
      yield* page.until("the pane at rest", sidekickIdle);
      expect(page.screen().shows("(preview)")).toBe(false);

      // The retained strings keep every byte of the Markdown, targets included.
      const read = yield* settledReading(repl);
      execution = read.execution;
      expect(read.model.entries.map((entry) => entry.terminal?.output)).toEqual([ENTRY_MARKDOWN]);
      const responses = read.chat.flatMap((record) =>
        record.kind === "response" && record.output !== undefined ? [record.output] : [],
      );
      expect(responses[0]).toContain(CHAT_MARKDOWN);

      // Wide: the entry's Output in the centre, the chat on the right.
      yield* readsFormatted(page, "entry");
      // The long line starts on the row after the label, so a bold run past
      // its first fitted row was carried onto a continuation.
      expect(formatted(page, page.screen(), "entrytail").row).toBeGreaterThan(
        formatted(page, page.screen(), "entrylong").row + 1,
      );
      expect(inkAt(page, formatted(page, page.screen(), "entrytail")).attrs).toContain(1);
      expect(page.screen().shows("1. entry first")).toBe(true);
      yield* reveal(
        page,
        "the end of the Round pane’s Output",
        (one) =>
          one.shows("<span>entry raw") && one.shows("html</span>") && one.shows("Entryend marker."),
        (one) => ({ column: 65, row: Math.floor(one.size.rows / 2) }),
        "down",
      );
      yield* reveal(
        page,
        "the chat's own heading",
        (one) => one.shows("[S] Chatmark heading") && one.shows("Chatend marker."),
        inChat,
        "up",
      );
      yield* readsFormatted(page, "chat");
      expect(page.screen().shows("• chat first")).toBe(true);
      expect(page.screen().shows("chatctl \\x1b\\x07 done")).toBe(true);

      // The raw inspection of that exchange is still the Markdown as written.
      yield* page.press("[S] Chatmark heading");
      const drawer = yield* page.until("the exchange inspection", (one) =>
        one.shows("**chatbold** plain"),
      );
      expect(drawer.shows("[chatlabel](https://e.test/c) plain")).toBe(true);
      expect(drawer.shows("Sidekick · 2 saved turns")).toBe(true);
      yield* closeDrawer(page);

      // Narrow: the routed chat, then the Entries reading in the same outlet.
      yield* page.resize(NARROW_SIZE);
      yield* reveal(
        page,
        "the narrow chat's heading",
        (one) => one.shows("[S] Chatmark heading"),
        inChat,
        "up",
      );
      const narrowHeading = formatted(page, page.screen(), "Chatmark heading");
      expect(inkAt(page, narrowHeading).attrs).toContain(1);
      const narrowBold = formatted(page, page.screen(), "chatbold");
      expect(inkAt(page, narrowBold).attrs).toContain(1);
      yield* reveal(
        page,
        "the end of the narrow chat destination",
        (one) => one.shows("-end)"),
        inChat,
        "down",
      );
      readsWrappedDestination(page, "chat");
      yield* reveal(
        page,
        "the narrow chat's fence",
        (one) => one.shows("# chatfence *literal*") && one.shows("chatfence indent"),
        inChat,
        "down",
      );
      expect(
        cellsOf(
          page,
          page.screen(),
          "chatfence indent",
          (style) => style.foreground === REPL_PALETTE.quoted,
        ),
      ).toHaveLength(1);

      yield* reveal(
        page,
        "the narrow chat's round link",
        (one) => one.shows("Round 1 · ✓ completed ›") && one.shows("Entrymark heading…"),
        inChat,
        "down",
      );
      expect(page.screen().shows("Entryend marker.")).toBe(false);
      yield* page.press("Round 1 · ✓ completed ›");
      yield* page.until("the narrow Round pane", (one) => openTab(one.rows, "Rounds"));
      // Output scrolls below its own heading, under the Round's Source, and
      // still holds the end it followed while the Round ran.
      const headingOf = (one: ScreenReading) =>
        one.rows.findIndex((row) => /^[│ ]*Output ─{4,}/.test(row));
      const inOutput = (one: ScreenReading, text: string) =>
        one.rows.slice(headingOf(one) + 1).some((row) => row.includes(text));
      const readOutput = function* (
        what: string,
        holds: (one: ScreenReading) => boolean,
      ): Operation<void> {
        for (let step = 0; step < 40 && !holds(page.screen()); step += 1) {
          const index = page.screen().index;
          yield* page.key("ArrowDown");
          yield* page.until(what, (one) => one.index > index || holds(one));
        }
        yield* page.until(what, holds);
      };
      // Read a row at a time so a wheel step cannot skip the frame where all
      // fragments of the wrapped destination fit in the five Output rows.
      let index = page.screen().index;
      yield* page.click({ column: 6, row: headingOf(page.screen()) - 4 });
      yield* page.until("the Source reading accepts the pointer", (one) => one.index > index);
      index = page.screen().index;
      yield* page.key("Tab");
      yield* page.until("the Output reading accepts focus", (one) => one.index > index);
      yield* page.key("Home");
      yield* page.until("the narrow entry heading", (one) => inOutput(one, "Entrymark heading"));
      yield* readOutput("the narrow entry label", (one) => inOutput(one, "entrylabel"));
      const entryLabel = formatted(page, page.screen(), "entrylabel");
      expect(inkAt(page, entryLabel).attrs).toContain(4);
      yield* readOutput(
        "the wrapped narrow Output destination",
        (one) => inOutput(one, "entry-long/") && inOutput(one, "-end)"),
      );
      readsWrappedDestination(page, "entry");
      yield* readOutput(
        "the narrow entry fence",
        (one) => inOutput(one, "# entryfence *literal*") && inOutput(one, "entryfence indent"),
      );
      const narrowFence = cellsOf(
        page,
        page.screen(),
        "entryfence indent",
        (style) => style.foreground === REPL_PALETTE.quoted,
      );
      expect(narrowFence).toHaveLength(1);
      expect(
        page
          .screen()
          .rows[narrowFence[0].row].slice(narrowFence[0].column - 2, narrowFence[0].column),
      ).toBe("  ");

      yield* page.resize(WIDE_SIZE);
      const decoder = new TextDecoder();
      const frames = page.repl.terminal.presented.slice(0, page.repl.terminal.drawn);
      const ansi = frames.map((frame) => decoder.decode(frame)).join("");
      expect(ansi).not.toContain("\x1b]8;");
      expect(ansi).not.toContain("\x9d8;");
      page.repl.terminal.end();
      yield* awaited("the first command joined", () => page.repl.outcome() !== undefined);
      const result = page.repl.outcome();
      if (result === undefined || !result.ok) {
        throw new Error("the first command failed");
      }
      location = result.value.location;
    });

    // Cold: the same bodies from what was retained, with no provider turn.
    const before = host.fake.prompts.length;
    const cold = yield* useReplPage({ host, size: WIDE_SIZE, location });
    yield* cold.until("the reopened entry", (one) => one.shows("Entrymark heading"));
    yield* readsFormatted(cold, "entry");
    yield* reveal(
      cold,
      "the reopened chat's heading",
      (one) => one.shows("[S] Chatmark heading") && one.shows("Chatend marker."),
      inChat,
      "up",
    );
    yield* readsFormatted(cold, "chat");
    expect(cold.screen().shows("(preview)")).toBe(false);
    expect(host.fake.prompts).toHaveLength(before);
    const reopened = yield* settledReading(cold.repl);
    expect(reopened.execution).toBe(execution);
    expect(reopened.model.entries.map((entry) => entry.terminal?.output)).toEqual([ENTRY_MARKDOWN]);
  });
});

/**
 * #1861 — a test report the Sidekick quotes, and the Round it submits.
 *
 * The scripted reply quotes a failed run with its escapes spelled out, streams
 * it in held pieces, and submits an entry whose command prints the same kind
 * of summary in escape bytes. The preview, the settled reply, the Round's
 * Output line in the chat and their cold reopen draw the colours; the
 * person's message, a code span and every retained string keep the spelling.
 */
describe("1861 — a test report in the Sidekick chat", () => {
  beforeEach(journalBeforeEach(OWNER));
  const WIDE_SIZE = { columns: 160, rows: 44 };
  const NARROW_SIZE = { columns: 72, rows: 20 };
  const SUMMARY = "\\x1b[31mFAILED\\x1b[0m | 52 passed | 1 failed \\x1b[90m(3s)\\x1b[0m";
  const CHAT = [`Testmark ${SUMMARY}`, "", "Spelled `\\x1b[31m` stays."].join("\n");
  const ENTRY = [
    '```sh exec as="log"',
    "printf '\\033[31mFAILED\\033[0m | 1 failed (1 step)\\n'",
    "```",
    "{log.stdout}",
  ].join("\n");
  const indent = (text: string) =>
    text
      .split("\n")
      .map((line) => (line === "" ? line : `  ${line}`))
      .join("\n");
  const REPLY = [
    `<Output>\n${indent(CHAT)}\n</Output>`,
    '<Let as="code" select="code">',
    indent(["````xmd", ENTRY, "````"].join("\n")),
    "</Let>",
    "<REPL.EntryInput>{code}</REPL.EntryInput>",
    "<REPL.Submit />",
    "",
  ].join("\n");
  const HELD = REPLY.indexOf(" | 1 failed");
  const SUBMITS = REPLY.indexOf("<Let");
  const PIECES = [REPLY.slice(0, HELD), REPLY.slice(HELD, SUBMITS), REPLY.slice(SUBMITS)];
  const ASKED = "Why is \\x1b[31mred\\x1b[0m drawn?";
  const RED = { foreground: REPL_PALETTE.failure, bold: false };

  /** The colour and weight of the first cell of every place this text is drawn. */
  function inks(page: ReplPage, reading: ScreenReading, text: string) {
    const screen = page.repl.terminal.screen;
    if (screen === undefined) {
      throw new Error("the mounted terminal has no screen");
    }
    const cells = screen.cells();
    const found: { foreground: number | undefined; bold: boolean }[] = [];
    for (const [row, line] of reading.rows.entries()) {
      for (let at = line.indexOf(text); at !== -1; at = line.indexOf(text, at + 1)) {
        let column = 0;
        for (let units = 0; column < cells[row].length && units < at; column += 1) {
          units += cells[row][column].length;
        }
        const { foreground, attrs } = screen.styleAt(column, row);
        found.push({ foreground, bold: attrs.includes(1) });
      }
    }
    return found;
  }

  it("1861 S1: draws the quoted run's colours live, settled, in the Round line and reopened", function* () {
    const host = yield* useMountedHost();
    let location = "";
    yield* scoped(function* (): Operation<void> {
      const page = yield* useReplPage({ host, size: WIDE_SIZE });
      const repl = page.repl;
      repl.fake.script({ deltas: PIECES, holdsEachPiece: true });
      repl.fake.script({ reply: "<Output>Receipt read.</Output>\n" });
      yield* sendMessage(page, ASKED);

      yield* repl.fake.streamingTurns(1);
      const preview = yield* page.until("the styled preview", (one) =>
        one.shows(`${MOUNTED_AGENT} (preview): Testmark FAILED | 52 passed`),
      );
      expect(inks(page, preview, "FAILED | 52 passed")).toEqual([RED]);
      expect(preview.shows("x1b[31mFAILED")).toBe(false);
      repl.fake.releaseDeltas();
      yield* repl.fake.streamingTurns(1);
      const grown = yield* page.until("the grown preview", (one) =>
        one.shows("Testmark FAILED | 52 passed | 1 failed (3s)"),
      );
      expect(inks(page, grown, "FAILED | 52 passed")).toEqual([RED]);
      expect(inks(page, grown, "(3s)")).toEqual([{ foreground: REPL_PALETTE.muted, bold: false }]);
      repl.fake.releaseDeltas();
      yield* page.until("the receipt", (one) => saidBySidekick(one, "Receipt read."));
      const settled = yield* page.until("the pane at rest", sidekickIdle);

      expect(inks(page, settled, "FAILED | 52 passed")).toEqual([RED]);
      expect(inks(page, settled, " | 52 passed")[0]?.foreground).toBe(REPL_PALETTE.output);
      expect(inks(page, settled, "(3s)")).toEqual([
        { foreground: REPL_PALETTE.muted, bold: false },
      ]);
      // A code span is an example and the person's message is what they typed.
      expect(inks(page, settled, "\\x1b[31m stays")[0]?.foreground).toBe(REPL_PALETTE.quoted);
      expect(settled.shows(ASKED)).toBe(true);
      // The Round's Output, in the centre and as its line in the chat.
      const round = inks(page, settled, "FAILED | 1 failed (1 step)");
      expect(round.length).toBeGreaterThanOrEqual(1);
      expect(round.every((one) => one.foreground === RED.foreground)).toBe(true);
      expect(settled.shows("x1b[0m | 1 failed")).toBe(false);
      expect(settled.shows("incomplete-link")).toBe(false);

      // Narrow: the chat alone, so the Round's line is the only one.
      yield* page.resize(NARROW_SIZE);
      const narrow = yield* page.until("the narrow Round line", (one) =>
        one.shows("FAILED | 1 failed (1 step)"),
      );
      expect(inks(page, narrow, "FAILED | 1 failed (1 step)")).toEqual([RED]);

      const read = yield* settledReading(repl);
      expect(read.model.entries.map((entry) => entry.terminal?.output)).toEqual([
        "\x1b[31mFAILED\x1b[0m | 1 failed (1 step)\n",
      ]);
      const responses = read.chat.flatMap((record) =>
        record.kind === "response" && record.output !== undefined ? [record.output] : [],
      );
      // Healing took an escape's bracket for an unfinished link: that is recorded, not drawn.
      expect(responses[0]).toContain(SUMMARY);
      expect(responses[0]).toContain("](streamdown:incomplete-link)");
      page.repl.terminal.end();
      yield* awaited("the first command joined", () => page.repl.outcome() !== undefined);
      const result = page.repl.outcome();
      if (result === undefined || !result.ok) {
        throw new Error("the first command failed");
      }
      location = result.value.location;
    });

    const cold = yield* useReplPage({ host, size: NARROW_SIZE, location });
    const reopened = yield* cold.until("the reopened chat", (one) =>
      one.shows("FAILED | 1 failed (1 step)"),
    );
    expect(inks(cold, reopened, "FAILED | 1 failed (1 step)")).toEqual([RED]);
    // The person's message keeps its spelling; the Round's line does not.
    expect(reopened.shows("x1b[31mFAILED")).toBe(false);
    expect(reopened.shows("x1b[0m | 1 failed")).toBe(false);
    yield* cold.resize(WIDE_SIZE);
    const saved = yield* cold.until("the reopened reply", (one) =>
      one.shows("Testmark FAILED | 52 passed | 1 failed (3s)"),
    );
    expect(inks(cold, saved, "FAILED | 52 passed")).toEqual([RED]);
    expect(saved.shows("incomplete-link")).toBe(false);
  });

  it("1861 S2: a Round line ends where its written Output does, not at a healed link end", function* () {
    const page = yield* useReplPage({ size: WIDE_SIZE });
    page.repl.fake.script({
      reply: [
        '<Let as="code" select="code">',
        "````xmd",
        "Exit \\x1b[31m1\\x1b[0m at step 4",
        "````",
        "</Let>",
        "<REPL.EntryInput>{code}</REPL.EntryInput>",
        "<REPL.Submit />",
        "",
      ].join("\n"),
    });
    page.repl.fake.script({ reply: "<Output>Receipt read.</Output>\n" });
    yield* sendMessage(page, "Run it");
    yield* page.until("the receipt", (one) => saidBySidekick(one, "Receipt read."));
    const settled = yield* page.until("the pane at rest", sidekickIdle);

    expect(inks(page, settled, "1 at step 4").length).toBeGreaterThanOrEqual(1);
    expect(
      inks(page, settled, "1 at step 4").every((one) => one.foreground === RED.foreground),
    ).toBe(true);
    expect(settled.shows("at step 4…")).toBe(false);
    expect(settled.shows("incomplete-link")).toBe(false);
    const read = yield* settledReading(page.repl);
    expect(read.model.entries[0]?.terminal?.output).toContain("](streamdown:incomplete-link)");
  });
});

describe("1535 — a Markdown table in a Sidekick reply", () => {
  beforeEach(journalBeforeEach(OWNER));
  const WIDE_SIZE = { columns: 160, rows: 36 };
  const MEDIUM_SIZE = { columns: 120, rows: 30 };
  const NARROW_SIZE = { columns: 72, rows: 20 };
  const TABLE = [
    "| Section | Acceptance criteria |",
    "| --- | --- |",
    "| **Compose a message** | Shift+Enter inserts a newline and keeps the draft unsent. |",
    "| **Follow a response** | The pending reply shows `working` and elapsed time. |",
  ];
  const CHAT_MARKDOWN = [
    "Tablestart marker.",
    "",
    ...TABLE,
    "",
    "```text",
    "| Fenced | literal |",
    "| --- | --- |",
    "```",
    "Tableend marker.",
  ].join("\n");
  const REPLY = `<Output>\n${CHAT_MARKDOWN.split("\n")
    .map((line) => (line === "" ? line : `  ${line}`))
    .join("\n")}\n</Output>\n`;
  const ACCEPTANCE = [
    "Shift+Enter inserts a newline and keeps the draft unsent.",
    "The pending reply shows working and elapsed time.",
  ];

  function screenOf(page: ReplPage) {
    const screen = page.repl.terminal.screen;
    if (screen === undefined) {
      throw new Error("the mounted terminal has no screen");
    }
    return screen;
  }

  /** Where this text starts, as a cell, on the one row that draws it. */
  function cellOf(page: ReplPage, text: string): { readonly column: number; readonly row: number } {
    const cells = screenOf(page).cells();
    const found: { column: number; row: number }[] = [];
    for (const [row, line] of cells.entries()) {
      const joined = line.join("");
      for (let at = joined.indexOf(text); at !== -1; at = joined.indexOf(text, at + 1)) {
        let offset = 0;
        for (const [column, cell] of line.entries()) {
          if (cell === "") {
            continue;
          }
          if (offset === at) {
            found.push({ column, row });
            break;
          }
          offset += cell.length;
        }
      }
    }
    if (found.length !== 1) {
      throw new Error(`${found.length} ${JSON.stringify(text)}:\n${page.screen().rows.join("\n")}`);
    }
    return found[0];
  }

  /** The cells from one column to the next separator or pane edge, on one row. */
  function cellText(page: ReplPage, row: number, from: number): string {
    const line = screenOf(page).cells()[row] ?? [];
    let text = "";
    for (let column = from; column < line.length && line[column] !== "│"; column += 1) {
      text += line[column];
    }
    return text.trim();
  }

  /** Wheel the chat until this holds. */
  function* reveal(
    page: ReplPage,
    what: string,
    holds: (reading: ScreenReading) => boolean,
    direction: "up" | "down",
  ): Operation<void> {
    for (let step = 0; step < 40 && !holds(page.screen()); step += 1) {
      const index = page.screen().index;
      const composer = composerAt(page.screen());
      yield* page.wheel(direction, { column: composer.column, row: composer.row - 3 });
      yield* page.until(what, (one) => one.index > index || holds(one));
    }
    yield* page.until(what, holds);
  }

  /** No row on screen holds the table's Markdown source. */
  function noSource(page: ReplPage): void {
    for (const marker of ["**Compose", "**Follow", "`working`", "| Section", "| **", "|---"]) {
      expect(page.screen().rows.some((row) => row.includes(marker))).toBe(false);
    }
  }

  /** The header row in strong text, a rule under it crossing the column separator. */
  function* readsHeader(page: ReplPage): Operation<{ readonly column: number }> {
    yield* reveal(
      page,
      "the table's header",
      (one) => one.shows("Acceptance criteria") && one.shows("Compose a message"),
      "up",
    );
    noSource(page);
    const section = cellOf(page, "Section");
    const heading = cellOf(page, "Acceptance criteria");
    expect(heading.row).toBe(section.row);
    expect(screenOf(page).styleAt(section.column, section.row).attrs).toContain(1);
    expect(screenOf(page).styleAt(heading.column, heading.row).attrs).toContain(1);
    expect(screenOf(page).cells()[section.row][heading.column - 2]).toBe("│");
    expect(screenOf(page).cells()[section.row + 1][heading.column - 2]).toBe("┼");
    return { column: section.column };
  }

  /**
   * One body row reads as two columns: its bold value under the first heading,
   * and the acceptance cell, read down its own column to the end of the row,
   * exactly the sentence written in it. Answers how many rows it took.
   */
  function* readsRow(
    page: ReplPage,
    header: { readonly column: number },
    value: string,
    sentence: string,
    last: string,
  ): Operation<number> {
    yield* reveal(
      page,
      `the row for ${value}`,
      (one) => one.shows(value) && one.shows(last),
      "down",
    );
    noSource(page);
    const at = cellOf(page, value);
    expect(at.column).toBe(header.column);
    expect(screenOf(page).styleAt(at.column, at.row).attrs).toContain(1);
    const cells = screenOf(page).cells();
    const separator = cells[at.row].indexOf("│", at.column);
    expect(separator).toBeGreaterThan(at.column);
    const down: string[] = [];
    for (let row = at.row; cells[row]?.[separator] === "│"; row += 1) {
      down.push(cellText(page, row, separator + 2));
    }
    expect(down.join(" ")).toBe(sentence);
    return down.length;
  }

  /**
   * The whole table, then the same Markdown inside a fence as the text it is.
   * Answers how many rows the first body row took.
   */
  function* readsAsTable(page: ReplPage): Operation<number> {
    const header = yield* readsHeader(page);
    const height = yield* readsRow(
      page,
      header,
      "Compose a message",
      ACCEPTANCE[0],
      "draft unsent.",
    );
    yield* readsRow(page, header, "Follow a response", ACCEPTANCE[1], "time.");
    const code = cellOf(page, "working");
    expect(screenOf(page).styleAt(code.column, code.row).foreground).toBe(REPL_PALETTE.quoted);
    yield* reveal(
      page,
      "the fenced table",
      (one) => one.shows("| Fenced | literal |") && one.shows("| --- | --- |"),
      "down",
    );
    expect(page.screen().rows.filter((row) => row.includes("| --- | --- |"))).toHaveLength(1);
    return height;
  }

  it("1535 T1: draws headed columns at wide and narrow sizes and after reopening, saving the Markdown", function* () {
    const host = yield* useMountedHost();
    let location = "";
    yield* scoped(function* (): Operation<void> {
      const page = yield* useReplPage({ host, size: WIDE_SIZE });
      page.repl.fake.script({ reply: REPLY });
      yield* sendMessage(page, "Show the table fixture.");
      yield* page.until("the reply", (one) => one.shows("Tableend marker."));
      yield* page.until("the pane at rest", sidekickIdle);

      const read = yield* settledReading(page.repl);
      const responses = read.chat.flatMap((record) =>
        record.kind === "response" && record.output !== undefined ? [record.output] : [],
      );
      expect(responses).toHaveLength(1);
      expect(responses[0]).toContain(CHAT_MARKDOWN);

      const wide = yield* readsAsTable(page);

      // Beside the reading at this width the chat is narrower than at 160
      // columns, so the long cell takes more rows inside its column.
      yield* page.resize(MEDIUM_SIZE);
      expect(yield* readsAsTable(page)).toBeGreaterThan(wide);

      yield* page.resize(NARROW_SIZE);
      yield* readsAsTable(page);

      yield* page.resize(WIDE_SIZE);
      page.repl.terminal.end();
      yield* awaited("the first command joined", () => page.repl.outcome() !== undefined);
      const result = page.repl.outcome();
      if (result === undefined || !result.ok) {
        throw new Error("the first command failed");
      }
      location = result.value.location;
    });

    const before = host.fake.prompts.length;
    const cold = yield* useReplPage({ host, size: WIDE_SIZE, location });
    yield* cold.until("the reopened reply", (one) => one.shows("Tableend marker."));
    yield* readsAsTable(cold);
    expect(host.fake.prompts).toHaveLength(before);
  });

  it("lays out live, settled and reopened Round Output at the reading's width", function* () {
    const wide = { columns: 264, rows: 36 };
    const markdown = [
      "| Work item | Assignee | Progress | Evidence | Decision | Priority | Category |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| **Ship it** | reviewer | complete | [docs](https://e.test) | approved | standard | delivery |",
      "",
      "```text",
      "| Fenced | example |",
      "| --- | --- |",
      "```",
    ].join("\n");
    const release = withResolvers<void>();
    yield* Elicitation.around({
      *elicit() {
        yield* release.operation;
        return { ready: true };
      },
    });
    const host = yield* useMountedHost();
    const output = markdown + "\n\n";
    const source =
      output +
      '<Elicit as="answer"><Form.Input name="ready" label="ready" type="boolean" />Hold the round.</Elicit>';

    function* columns(page: ReplPage) {
      yield* page.until("Round Output table grid", (one) =>
        one.rows.some((row) => /Work item +│ Assignee/.test(row)),
      );
      const cells = screenOf(page).cells();
      const headingRow = cells.findIndex((row) => /Work item +│ Assignee/.test(row.join("")));
      const itemRow = headingRow + 2;
      const column = cells[headingRow].join("").indexOf("Work item");
      expect(cells[headingRow].slice(column).join("")).toMatch(
        /^Work item +│ Assignee .*│ Category/,
      );
      expect(cells[itemRow].slice(column).join("")).toMatch(/^Ship it +│ reviewer .*│ delivery/);
      const linkColumn = cells[itemRow].join("").indexOf("docs (https://e.test)", column);
      expect(linkColumn).toBeGreaterThan(column);
      expect(screenOf(page).styleAt(column, headingRow).attrs).toContain(1);
      expect(screenOf(page).styleAt(column, itemRow).attrs).toContain(1);
      expect(screenOf(page).styleAt(linkColumn, itemRow).attrs).toContain(4);
      expect(page.screen().rows[headingRow + 5]).toContain("| Fenced | example |");
    }

    function* stackedRows(page: ReplPage) {
      yield* page.resize(NARROW_SIZE);
      yield* page.until("the Rounds tab", (one) =>
        one.rows.some((row) => row.includes("Sessions") && row.includes("Rounds")),
      );
      yield* page.press("Rounds", { onRow: "Sessions" });
      yield* page.until("the selected Round reading", (one) => one.rows[2].includes("Round 1"));
      const stacked = (one: ScreenReading) =>
        one.rows.some(
          (row, at) =>
            /^  Work item\s*$/.test(row) && /^    Ship it\s*$/.test(one.rows[at + 1] ?? ""),
        );
      for (let step = 0; step < 10 && !stacked(page.screen()); step += 1) {
        const index = page.screen().index;
        // Output scrolls below its own heading, under the Round's Source.
        const heading = page.screen().rows.findIndex((row) => /^ {2}Output ─/.test(row));
        yield* page.wheel("up", { column: 4, row: heading + 1 });
        yield* page.until("the scrolled Round reading", (one) => one.index > index);
      }
      yield* page.until("Round Output table stacked by heading", stacked);
    }

    const location = yield* scoped(function* () {
      const page = yield* useReplPage({ host, size: wide });
      yield* ensure(() => release.resolve());
      yield* intoDraft(page);
      yield* page.type(source);
      yield* page.until("the draft", (one) => one.shows("Hold the round.</Elicit>"));
      yield* page.press("Submit", { onRow: "Discard" });
      yield* page.until("live Round Output", (one) =>
        one.rows.some((row) => /│ {2}Output ─/.test(row)),
      );
      yield* columns(page);

      release.resolve();
      yield* page.until("the round settles", (one) => railMark(one, 1) === RAIL.ok);
      expect((yield* settledReading(page.repl)).model.entries[0]?.terminal?.output).toBe(output);
      yield* columns(page);
      yield* stackedRows(page);

      page.repl.terminal.end();
      yield* awaited("the first command joined", () => page.repl.outcome() !== undefined);
      const result = page.repl.outcome();
      if (result === undefined || !result.ok) {
        throw new Error("the first command failed");
      }
      return result.value.location;
    });

    const cold = yield* useReplPage({ host, size: wide, location });
    yield* columns(cold);
    expect((yield* settledReading(cold.repl)).model.entries[0]?.terminal?.output).toBe(output);
    yield* stackedRows(cold);
  });

  it("1535 T2: a table-first preview keeps its label on the header row and every table row in one column", function* () {
    const page = yield* useReplPage({ size: WIDE_SIZE });
    const repl = page.repl;
    const reply = `<Output>\n${[...TABLE, "Previewend marker."].map((line) => `  ${line}`).join("\n")}\n</Output>\n`;
    const held = reply.indexOf("Previewend");
    repl.fake.script({ deltas: [reply.slice(0, held), reply.slice(held)], holdsEachPiece: true });
    yield* sendMessage(page, "Show the table fixture.");
    yield* repl.fake.streamingTurns(1);

    // The preview's label is wider than the empty gutter of its later rows.
    const label = `${MOUNTED_AGENT} (preview): `;
    yield* page.until("the table-first preview", (one) => one.shows(`${label}Section`));
    const labelled = cellOf(page, `${label}Section`);
    // The Transcript's headline holds the written source; the chat's label is
    // one cell per character, so the header cell follows it directly.
    const section = { row: labelled.row, column: labelled.column + label.length };
    expect(screenOf(page).styleAt(section.column, section.row).attrs).toContain(1);
    const heading = cellOf(page, "Acceptance criteria");
    expect(heading.row).toBe(section.row);
    const separator = heading.column - 2;
    const cells = screenOf(page).cells();
    expect(cells[section.row][separator]).toBe("│");
    // The rule starts in the header's column and crosses the same separator.
    expect(cells[section.row + 1][section.column]).toBe("─");
    expect(cells[section.row + 1][section.column - 1]).toBe(" ");
    expect(cells[section.row + 1][separator]).toBe("┼");
    for (const value of ["Compose a message", "Follow a response"]) {
      const at = cellOf(page, value);
      expect(at.column).toBe(section.column);
      expect(cells[at.row][separator]).toBe("│");
    }

    repl.fake.releaseDeltas();
    yield* page.until(
      "the reply",
      (one) => one.shows("Previewend marker.") && !one.shows("(preview)"),
    );
    yield* page.until("the pane at rest", sidekickIdle);
  });
});
