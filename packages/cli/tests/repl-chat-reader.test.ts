/**
 * Reading an earlier Sidekick chat of this REPL (#1814).
 *
 * The A rows evaluate generated source as a root on a live `HostExecution`,
 * under the ceiling `sidekick/profile.ts` builds, over records projected by
 * `projectSidekick`. The root behind them throws if a draft is filled, an entry
 * is admitted or a running entry is asked for anything, so a read that evaluated
 * saved XMD fails there.
 *
 * The J row crosses the real owner: two agents and one history on disk, read by
 * a second owner that starts after the first has been torn down.
 */

import { beforeAll, beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import process from "node:process";
import { join } from "node:path";
import { ensureDir, readTextFile, writeTextFile } from "@effectionx/fs";
import { ensure, Err, Ok, scoped, spawn, withResolvers } from "effection";
import type { Operation, Result } from "effection";
import { serializeDurableEvent } from "@executablemd/durable-streams";
import type { DurableEvent, Json } from "@executablemd/durable-streams";
import { retainedSource, useTempFileCompiler } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import type { GeneratedXmdRootResult } from "@executablemd/core/host";
import { z } from "zod";

import type { ControlJournal, SubmitReceipt } from "../src/repl/sidekick/controls.ts";
import {
  sidekickCeilingInstallation,
  sidekickResponseCeiling,
} from "../src/repl/sidekick/profile.ts";
import { sidekickRequests } from "../src/repl/sidekick/requests.ts";
import type { RootReading } from "../src/repl/sidekick/requests.ts";
import { projectSidekick } from "../src/repl/sidekick/model.ts";
import { pairedLocation } from "../src/repl/sidekick/history.ts";
import type { SidekickRecord } from "../src/repl/sidekick/history.ts";
import type { InspectedChat } from "../src/repl/sidekick/chat-inspection.ts";
import { readEntryJournal } from "../src/repl/sidekick/entry-inspection.ts";
import { entryVocabulary } from "../src/repl-profile.ts";
import { NO_PLUGINS } from "../src/plugin-host.ts";
import type { ReplModel } from "../src/repl/model.ts";
import { API } from "@executablemd/runtime";
import {
  AGENT,
  records as chatRecords,
  useHarness,
  useTemporary,
} from "./fixtures/repl/issue-883/sidekick-harness.ts";

const OWNER = "packages/cli/tests/repl-chat-reader.test.ts";

/** The two chats this REPL holds, and the agent each was opened with. */
const GPT = "chat-gpt";
const CLAUDE = "chat-claude";

/**
 * The decision the story is about, saved in the chat that made it.
 *
 * It names an entry on purpose: the point of reading an older chat is to get
 * from what was said to the evidence it was said about, and `REPL.Entry.Journal`
 * is where that evidence is.
 */
const DECISION =
  "We picked the 2026-03 release target because entry 1 proved the adapter " + "landed first.";

/**
 * A saved reply that holds source which originally caused an effect.
 *
 * This is the text the GPT conversation rendered, exactly as its record holds
 * it. Reading it back must not fill a draft, admit an entry or run a command —
 * it is an account of work that already happened, not a program.
 */
const SAVED_EFFECT_TEXT =
  "I ran this for you:\n" +
  "<REPL.EntryInput>```xmd\n<Exec>rm -rf /tmp/release-target</Exec>\n```</REPL.EntryInput>\n" +
  "<REPL.Submit />";

/** What the person asked in the GPT chat. */
const QUESTION = "Which release target should we commit to?";

/** The operation results the automatic follow-up turn was sent. */
const FEEDBACK = "Entry 1 completed. Output read separately.";

/** One canonically completed turn of one conversation. */
function completedTurn(turn: number, agent: string, input: string, text: string): DurableEvent {
  return {
    type: "yield",
    coroutineId: "root",
    description: { type: "agent_prompt", name: `turn:${turn}`, input },
    result: {
      status: "ok",
      value: {
        sequence: turn - 1,
        agent,
        sessionKey: `${agent}:default`,
        status: "completed",
        text,
      },
    },
  } as unknown as DurableEvent;
}

/**
 * The history a person leaves behind by switching agent mid-REPL.
 *
 * One conversation under GPT that answered a question, performed an operation
 * and was told what that operation did; then a second conversation under
 * Claude, which is where the person is now. The GPT conversation is never
 * reopened by the switch — a conversation never changes agent in place — so
 * everything it said stays exactly where it was written.
 */
function switchedHistory(): SidekickRecord[] {
  return [
    { kind: "conversation", conversation: GPT, agent: "gpt", phase: "prepared" },
    { kind: "conversation", conversation: GPT, agent: "gpt", phase: "activated" },
    {
      kind: "message",
      id: "m1",
      origin: { kind: "ui" },
      conversation: GPT,
      turn: 1,
      revision: 0,
      text: QUESTION,
    },
    {
      kind: "event",
      conversation: GPT,
      sequence: 0,
      event: serializeDurableEvent(completedTurn(1, "gpt", QUESTION, DECISION)),
    },
    {
      kind: "response",
      conversation: GPT,
      turn: 1,
      response: "r1",
      outcome: { status: "ok" },
      hasOutput: true,
      output: DECISION,
    },
    // The results of that response's own controls, and the turn that carried
    // them. Retained before the turn, acknowledged with the turn it reached.
    { kind: "feedback", conversation: GPT, response: "r1", turn: null, text: FEEDBACK },
    {
      kind: "event",
      conversation: GPT,
      sequence: 1,
      event: serializeDurableEvent(completedTurn(2, "gpt", FEEDBACK, SAVED_EFFECT_TEXT)),
    },
    { kind: "feedback", conversation: GPT, response: "r1", turn: 2, text: FEEDBACK },
    {
      kind: "response",
      conversation: GPT,
      turn: 2,
      response: "r2",
      outcome: { status: "ok" },
      hasOutput: true,
      output: SAVED_EFFECT_TEXT,
    },
    // The agent change. A new conversation, under the agent it was opened
    // with, replacing the association rather than rewriting it.
    {
      kind: "conversation",
      conversation: CLAUDE,
      agent: "claude",
      phase: "prepared",
      previous: GPT,
    },
    {
      kind: "conversation",
      conversation: CLAUDE,
      agent: "claude",
      phase: "activated",
      previous: GPT,
    },
  ];
}

/** The chats one projection of those records holds, as a read sees them. */
function chatsOf(records: readonly SidekickRecord[]): Result<InspectedChat> {
  const read = projectSidekick([...records]);
  return read.ok
    ? Ok({
        conversations: read.value.conversations,
        chat: read.value.chat,
        feedback: read.value.feedback,
        active: read.value.active,
        records,
      })
    : read;
}

/** What the root was asked, and what it answered. */
interface Asked {
  readonly began: { component: string; arguments: Json }[];
  readonly settled: { order: number; ok: boolean; observed?: Json }[];
}

function fresh(): Asked {
  return { began: [], settled: [] };
}

function journalOf(asked: Asked): ControlJournal {
  return {
    // deno-lint-ignore require-yield
    *began(occurrence): Operation<number> {
      asked.began.push({ component: occurrence.component, arguments: occurrence.arguments });
      return asked.began.length - 1;
    },
    // deno-lint-ignore require-yield
    *settled(order, outcome, observed): Operation<void> {
      asked.settled.push({
        order,
        ok: outcome.ok,
        ...(observed === undefined ? {} : { observed }),
      });
    },
    // deno-lint-ignore require-yield
    *failed(order): Operation<void> {
      asked.settled.push({ order, ok: false });
    },
  };
}

/** An entry history with nothing in it, which is what these rows never change. */
const EMPTY_MODEL: ReplModel = {
  entries: [],
  bindings: [],
  imports: [],
  selection: undefined,
} as unknown as ReplModel;

/**
 * A root that can only read, and fails the row where anything else is reached.
 *
 * Filling the draft, admitting an entry or asking a running entry for its root
 * each throw, so a transcript read that evaluated the XMD it holds would fail
 * here rather than somewhere downstream.
 */
function cold(): RootReading {
  return {
    acknowledged: () => Ok(EMPTY_MODEL),
    inspectJournal: (request) => readEntryJournal(request, { entries: [], printing: undefined }),
    printing: () => undefined,
    // deno-lint-ignore require-yield
    *bindings(): Operation<Result<Readonly<Record<string, Json>>>> {
      throw new Error("a chat read asked a running entry for its root");
    },
    *filePolicy() {
      throw new Error("a chat read requested live file policy");
    },
    vocabulary: entryVocabulary(["components", "."]),
    session: Object.freeze([]),
    // deno-lint-ignore require-yield
    *fill(): Operation<Result<void>> {
      throw new Error("a chat read filled the shared draft");
    },
  };
}

/** A submit nobody is supposed to reach, so a read that admits one is caught. */
// deno-lint-ignore require-yield
function* noSubmission(): Operation<Result<SubmitReceipt>> {
  throw new Error("a chat read admitted an entry");
}

/**
 * Evaluate one reply whose controls reach the real request layer.
 *
 * The execution is held open while the reply is evaluated, which is the
 * production shape: the method belongs to a live execution, and what a control
 * reaches is that execution's captured ceiling.
 */
function replyThrough(
  source: string,
  chat: () => Result<InspectedChat>,
  asked: Asked,
): Operation<Result<GeneratedXmdRootResult>> {
  return scoped(function* () {
    const journal = journalOf(asked);
    const ceiling = sidekickResponseCeiling(
      sidekickRequests(cold(), noSubmission, undefined, undefined, undefined, chat),
      journal,
    );
    const gate = withResolvers<void>();
    const entered = withResolvers<void>();
    const execution = yield* executeInstalled(
      {
        ...retainedSource("repl/sidekick.md", "<SidekickHost />\n"),
        stream: yield* useJournalStream("repl/sidekick.md"),
      },
      [
        sidekickCeilingInstallation(ceiling),
        {
          components: [
            {
              name: "SidekickHost",
              origin: "test://sidekick-host",
              props: { type: "object", properties: {}, additionalProperties: false },
              description: "Hold this execution open while its caller evaluates one reply.",
              factory: () =>
                function* (): Operation<string> {
                  entered.resolve();
                  yield* gate.operation;
                  return "";
                },
            },
          ],
        },
      ],
    );
    const watched = yield* spawn(() => execution);
    yield* entered.operation;
    const answer = yield* execution.evaluateGeneratedXmdRoot({
      id: "turn-1",
      source,
      allow: [...ceiling.allow],
    });
    gate.resolve();
    const ran = yield* watched;
    if (!ran.ok) {
      throw ran.error;
    }
    return answer;
  });
}

/** The value one control recorded as its observation, by the order it settled. */
function observed(asked: Asked, order: number): Json {
  const held = asked.settled.find((one) => one.order === order)?.observed;
  if (held === undefined) {
    throw new Error(`no control settled with an observation at ${order}`);
  }
  return held;
}

function answered(read: Result<GeneratedXmdRootResult>): GeneratedXmdRootResult {
  if (!read.ok) {
    throw read.error;
  }
  return read.value;
}

const listPage = z.object({
  chats: z.array(
    z.strictObject({ conversation: z.string(), agent: z.string(), current: z.boolean() }),
  ),
  offset: z.number(),
  limit: z.number(),
  length: z.number(),
  previous: z.json(),
  next: z.json(),
});

const transcriptPage = z.object({
  conversation: z.string(),
  agent: z.string(),
  current: z.boolean(),
  items: z.array(
    z.object({
      item: z.number(),
      kind: z.string(),
      author: z.object({ kind: z.string(), agent: z.string().optional() }),
      turn: z.number().nullable(),
      text: z.string().nullable(),
      failure: z.string().nullable(),
      withheld: z.boolean(),
      more: z.array(z.json()),
    }),
  ),
  offset: z.number(),
  limit: z.number(),
  length: z.number(),
  previous: z.json(),
  next: z.json(),
});

const chatWindow = z.object({
  source: z.object({ conversation: z.string(), item: z.number() }),
  field: z.string(),
  text: z.string(),
  offset: z.number(),
  length: z.number(),
  previous: z.json(),
  next: z.json(),
});

/** Shaped like a credential and assembled here, so this file does not hold one. */
const CREDENTIAL = ["ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"].join("");

/** One saved message from the person, for the rows about what a message holds. */
function said(conversation: string, id: string, turn: number, text: string): SidekickRecord {
  return {
    kind: "message",
    id,
    origin: { kind: "ui" },
    conversation,
    turn,
    revision: turn,
    text,
  };
}

/** What one control answers over these records, or undefined where it refused. */
function* asks(source: string, records: readonly SidekickRecord[]): Operation<Json | undefined> {
  const asked = fresh();
  answered(yield* replyThrough(source, () => chatsOf(records), asked));
  expect(asked.settled).toHaveLength(1);
  return asked.settled[0].observed;
}

describe("REPL.Chat — an earlier Sidekick chat of this REPL", () => {
  beforeEach(journalBeforeEach(OWNER));

  beforeAll(() => useTempFileCompiler());

  it("1814 A1: a switched provider lists both chats and reads the earlier one as its own agent", function* () {
    const records = switchedHistory();
    const chats = () => chatsOf(records);
    const held = chats();
    if (!held.ok) {
      throw held.error;
    }
    // The person is in the Claude conversation: that is the one an explicit
    // message would continue, and the one the agent change activated.
    expect(held.value.active).toBe(CLAUDE);

    const listed = fresh();
    answered(yield* replyThrough("<REPL.Chat />\n", chats, listed));
    const list = listPage.parse(observed(listed, 0));
    // Most recently active first: the Claude chat was activated after
    // everything the GPT chat said, so it leads.
    expect(list.chats.map((one) => [one.conversation, one.agent, one.current])).toEqual([
      [CLAUDE, "claude", true],
      [GPT, "gpt", false],
    ]);
    expect(list.length).toBe(2);

    // The order is recorded activity, not the order chats were opened in: one
    // more message in the older chat puts it first.
    const continued = fresh();
    answered(
      yield* replyThrough(
        "<REPL.Chat limit={1} />\n",
        () =>
          chatsOf([
            ...records,
            {
              kind: "message",
              id: "m2",
              origin: { kind: "ui" },
              conversation: GPT,
              turn: 3,
              revision: 1,
              text: "One more thing.",
            },
          ]),
        continued,
      ),
    );
    const first = listPage.parse(observed(continued, 0));
    expect(first.chats.map((one) => one.conversation)).toEqual([GPT]);
    expect(first.next).toEqual({ offset: 1, limit: 1 });

    const opened = fresh();
    answered(yield* replyThrough(`<REPL.Chat conversation="${GPT}" />\n`, chats, opened));
    const page = transcriptPage.parse(observed(opened, 0));
    expect(page.conversation).toBe(GPT);
    // The agent that answered in that chat, from that chat — not whoever is
    // answering now.
    expect(page.agent).toBe("gpt");
    expect(page.current).toBe(false);
    expect(page.items.map((one) => [one.kind, one.author.kind, one.author.agent ?? null])).toEqual([
      ["person", "person", null],
      ["reply", "agent", "gpt"],
      ["feedback", "control", null],
      ["reply", "agent", "gpt"],
    ]);
    // The exchange itself, in recorded order, with the operation results the
    // automatic follow-up was sent sitting in front of the turn that carried
    // them.
    expect(page.items.map((one) => one.text)).toEqual([
      QUESTION,
      DECISION,
      FEEDBACK,
      SAVED_EFFECT_TEXT,
    ]);
  });

  it("1814 A2: a transcript pages by item, and its navigation keeps the selected chat", function* () {
    const records = switchedHistory();
    const paged = fresh();
    answered(
      yield* replyThrough(
        `<REPL.Chat conversation="${GPT}" offset={1} limit={2} />\n`,
        () => chatsOf(records),
        paged,
      ),
    );
    const window = transcriptPage.parse(observed(paged, 0));
    expect(window.items.map((one) => one.text)).toEqual([DECISION, FEEDBACK]);
    expect(window.previous).toEqual({ conversation: GPT, offset: 0, limit: 2 });
    expect(window.next).toEqual({ conversation: GPT, offset: 3, limit: 2 });
    expect(window.length).toBe(4);

    // Counted back from the end, as the entry readers count.
    const tail = fresh();
    answered(
      yield* replyThrough(
        `<REPL.Chat conversation="${GPT}" offset={-1} />\n`,
        () => chatsOf(records),
        tail,
      ),
    );
    expect(transcriptPage.parse(observed(tail, 0))).toMatchObject({
      offset: 3,
      items: [{ text: SAVED_EFFECT_TEXT }],
      next: null,
    });
  });

  it("1814 A7: feedback a message carried follows it, and host status is not the agent's words", function* () {
    const composed = `${FEEDBACK}\n\nWhat next?`;
    const records: SidekickRecord[] = [
      ...switchedHistory().slice(0, 5),
      {
        kind: "message",
        id: "m2",
        origin: { kind: "ui" },
        conversation: GPT,
        turn: 2,
        revision: 1,
        text: "What next?",
      },
      { kind: "feedback", conversation: GPT, response: "r1", turn: null, text: composed },
      {
        kind: "event",
        conversation: GPT,
        sequence: 1,
        // Completed, and stopped before any reply was recorded.
        event: serializeDurableEvent(completedTurn(2, "gpt", composed, "unread")),
      },
      { kind: "conversation", conversation: "chat-broken", agent: "broken", phase: "prepared" },
      {
        kind: "conversation",
        conversation: "chat-broken",
        agent: "broken",
        phase: "failed",
        error: { name: "Error", message: "unreachable" },
      },
    ];
    const chats = () => chatsOf(records);
    const asked = fresh();
    answered(
      yield* replyThrough(
        `<REPL.Chat />\n<REPL.Chat conversation="${GPT}" offset={2} />\n`,
        chats,
        asked,
      ),
    );
    // The later setup never activated, so it is no chat and does not lead.
    expect(listPage.parse(observed(asked, 0)).chats).toEqual([
      { conversation: GPT, agent: "gpt", current: true },
    ]);
    const { items } = transcriptPage.parse(observed(asked, 1));
    expect(items.map((one) => [one.kind, one.author.kind])).toEqual([
      ["person", "person"],
      ["feedback", "control"],
      ["saved", "control"],
    ]);

    // Neither the feedback nor the status is something a chat search matches.
    const searched = fresh();
    answered(
      yield* replyThrough(
        `<REPL.Search query="${FEEDBACK}" scope="chat" />\n` +
          `<REPL.Search query={${JSON.stringify(items[2].text)}} scope="chat" />\n`,
        chats,
        searched,
      ),
    );
    expect(observed(searched, 0)).toEqual({ matches: [], next: null });
    expect(observed(searched, 1)).toEqual({ matches: [], next: null });
  });

  it("1814 A3: an unknown chat refuses, and the response goes on", function* () {
    const records = switchedHistory();
    const asked = fresh();
    const answer = answered(
      yield* replyThrough(
        '<REPL.Chat conversation="chat-from-another-repl" />\n<REPL.Chat />\n',
        () => chatsOf(records),
        asked,
      ),
    );
    // A refusal is that operation's outcome: the reply was not ended by it, and
    // the read written after it still answered.
    expect(asked.settled.map((one) => one.ok)).toEqual([false, true]);
    expect(answer.output).toContain("no saved chat");
    expect(answer.output).toContain("another REPL");
    expect(listPage.parse(observed(asked, 1)).length).toBe(2);
  });

  it("1814 A4: reading saved XMD evaluates none of it and admits no entry", function* () {
    const records = switchedHistory();
    const asked = fresh();
    // The transcript holds a saved EntryInput and Submit. The root behind this
    // read throws if a draft is filled or an entry is admitted, so reaching
    // either fails the row here.
    answered(
      yield* replyThrough(`<REPL.Chat conversation="${GPT}" />\n`, () => chatsOf(records), asked),
    );
    const page = transcriptPage.parse(observed(asked, 0));
    const saved = page.items.at(-1)!;
    // Returned as the text it is, character for character, fences and all.
    expect(saved.text).toBe(SAVED_EFFECT_TEXT);
    expect(saved.text).toContain("<REPL.Submit />");

    // Exactly one control ran, and it was the read. Nothing in the transcript
    // became an operation of its own.
    expect(asked.began).toEqual([{ component: "REPL.Chat", arguments: { conversation: GPT } }]);
    expect(asked.settled).toHaveLength(1);
  });

  it("1814 A5: chat scope searches both authors and opens the match, and omitting scope does not", function* () {
    const records = switchedHistory();
    const chats = () => chatsOf(records);

    const searched = fresh();
    answered(
      yield* replyThrough('<REPL.Search query="release target" scope="chat" />\n', chats, searched),
    );
    const found = z
      .object({
        matches: z.array(
          z.object({
            source: z.object({
              kind: z.string(),
              conversation: z.string(),
              author: z.object({ kind: z.string(), agent: z.string().optional() }),
              turn: z.number().nullable(),
            }),
            offset: z.number(),
            excerpt: z.string(),
            ref: z.object({ reader: z.string(), args: z.json() }),
          }),
        ),
        next: z.json(),
      })
      .parse(observed(searched, 0));
    // The person asked it and the agent answered it, and each hit says which.
    expect(found.matches.map((one) => [one.source.conversation, one.source.author.kind])).toEqual([
      [GPT, "person"],
      [GPT, "agent"],
    ]);
    for (const match of found.matches) {
      expect(match.excerpt).toContain("release target");
      expect(match.ref.reader).toBe("REPL.Chat");
    }

    // The reference opens the exact message, with the match at its offset.
    for (const [at, text] of [QUESTION, DECISION].entries()) {
      const match = found.matches[at];
      const reopened = fresh();
      answered(
        yield* replyThrough(
          `<REPL.Chat request={${JSON.stringify(match.ref)}} />\n`,
          chats,
          reopened,
        ),
      );
      const opened = chatWindow.parse(observed(reopened, 0));
      expect(opened.source.conversation).toBe(GPT);
      expect(opened.text).toBe(text);
      expect([...text].slice(match.offset).join("").startsWith("release target")).toBe(true);
    }

    // A reference names its reader, so another reader's is refused.
    const foreign = fresh();
    answered(
      yield* replyThrough(
        '<REPL.Chat request={{"reader":"REPL.File.Read","args":{"path":"note.txt"}}} />\n',
        chats,
        foreign,
      ),
    );
    expect(foreign.settled).toEqual([{ order: 0, ok: false }]);

    // The default is unchanged: an omitted scope never reaches a chat. This
    // host has no project access, so files refuse and no chat is searched.
    const ordinary = fresh();
    answered(yield* replyThrough('<REPL.Search query="release target" />\n', chats, ordinary));
    expect(ordinary.settled).toEqual([{ order: 0, ok: false }]);
  });

  it("1814 A8: a chat search continues across messages and chats without repeating", function* () {
    const records = [
      ...switchedHistory(),
      said(CLAUDE, "c1", 1, "needle ".repeat(15)),
      said(CLAUDE, "c2", 2, "needle ".repeat(10)),
    ];
    const page = z.object({
      matches: z.array(z.object({ offset: z.number(), ref: z.object({ args: z.json() }) })),
      next: z.object({ query: z.string(), scope: z.literal("chat"), after: z.json() }).nullable(),
    });
    const first = fresh();
    answered(
      yield* replyThrough(
        '<REPL.Search query="needle" scope="chat" />\n',
        () => chatsOf(records),
        first,
      ),
    );
    const one = page.parse(observed(first, 0));
    expect(one.matches).toHaveLength(20);
    // The older chat is spoken in between the two pages, which reorders the
    // list and must not reorder the continuation.
    const second = fresh();
    answered(
      yield* replyThrough(
        `<REPL.Search query="needle" scope="chat" after={${JSON.stringify(one.next?.after)}} />\n`,
        () => chatsOf([...records, said(GPT, "m9", 9, "Unrelated.")]),
        second,
      ),
    );
    const two = page.parse(observed(second, 0));
    expect(two.next).toBeNull();
    const seen = [...one.matches, ...two.matches].map((match) => JSON.stringify(match));
    expect(new Set(seen).size).toBe(25);
  });

  it("1814 A9: as binds the page itself, so Query selects from it", function* () {
    const asked = fresh();
    const answer = answered(
      yield* replyThrough(
        '<REPL.Chat as="page" />\n<Output><Query value={page} yq=".chats[1].agent" /></Output>\n',
        () => chatsOf(switchedHistory()),
        asked,
      ),
    );
    expect(answer.output.trim()).toBe('"gpt"');
    // The selections the specification and the entries guide show.
    const messages = fresh();
    const selected = answered(
      yield* replyThrough(
        `<REPL.Chat conversation="${GPT}" as="page" />\n<Output><Query value={page} ` +
          `yq={'[.items[] | select(.author.kind == "person") | .text]'} />` +
          '<Query value={page} yq=".items[-1].text" /></Output>\n',
        () => chatsOf(switchedHistory()),
        messages,
      ),
    );
    expect(selected.output).toContain(JSON.stringify(QUESTION));
    expect(selected.output).toContain(JSON.stringify(SAVED_EFFECT_TEXT));
    // Binding it does not withhold the feedback.
    expect(listPage.parse(observed(asked, 0)).length).toBe(2);
  });

  it("1814 A10: a project's own Query, Cwd and Elicit leave a reply core's", function* () {
    const project = yield* useTemporary("xmd-chat-query-");
    yield* ensureDir(join(project, "components"));
    for (const name of ["Query", "Cwd", "Elicit"]) {
      yield* writeTextFile(join(project, "components", `${name}.md`), "project component\n");
    }
    const before = process.cwd();
    // Default component lookup is relative to the process, not to a provider.
    process.chdir(project);
    // Bun's `chdir` returns the directory, and `ensure` runs a returned string as an operation.
    yield* ensure(() => {
      process.chdir(before);
    });
    const answer = answered(
      yield* replyThrough(
        '<REPL.Chat as="page" />\n<Output><Query value={page} yq=".length" /></Output>\n',
        () => chatsOf(switchedHistory()),
        fresh(),
      ),
    );
    expect(answer.output.trim()).toBe("2");
  });

  it("1814 A11: withheld text reaches no page, window, binding or record", function* () {
    const secret = `Use ${CREDENTIAL} for the needle deploy.`;
    const records = [
      ...switchedHistory().map((record): SidekickRecord => {
        if (record.kind === "feedback") {
          return { ...record, text: secret };
        }
        return record.kind === "event" && record.sequence === 1
          ? {
              ...record,
              event: serializeDurableEvent(completedTurn(2, "gpt", secret, SAVED_EFFECT_TEXT)),
            }
          : record;
      }),
      said(GPT, "m2", 3, secret),
      said(GPT, "m3", 4, "A plain needle."),
    ];
    const windows = [2, 4].map((item) => {
      const request = { conversation: GPT, item, field: "text", offset: 0, limit: 640 };
      return `<REPL.Chat request={${JSON.stringify(request)}} />\n`;
    });
    const asked = fresh();
    const answer = answered(
      yield* replyThrough(
        `<REPL.Chat conversation="${GPT}" as="page" />\n` +
          "<Output><Json value={page} /></Output>\n" +
          '<REPL.Search query="needle" scope="chat" />\n' +
          windows.join(""),
        () => chatsOf(records),
        asked,
      ),
    );
    const { items } = transcriptPage.parse(observed(asked, 0));
    // The feedback and the message say they are withheld; the rest still reads.
    expect(items.map((one) => [one.kind, one.withheld, one.text])).toEqual([
      ["person", false, QUESTION],
      ["reply", false, DECISION],
      ["feedback", true, null],
      ["reply", false, SAVED_EFFECT_TEXT],
      ["person", true, null],
      ["person", false, "A plain needle."],
    ]);
    expect(observed(asked, 1)).toMatchObject({ matches: [{ source: { item: 5 } }], next: null });
    expect(asked.settled.map((one) => one.ok)).toEqual([true, true, false, false]);
    expect(answer.output).toContain("A plain needle.");
    expect(JSON.stringify([asked, answer.output])).not.toContain(CREDENTIAL);
  });

  it("1814 A12: large messages stay bounded, and a reference opens the passage that matched", function* () {
    // Astral characters, so a window counted in anything but code points moves.
    const long = "𝒙".repeat(9000) + "needle" + "𝒙".repeat(9000);
    const records = [
      ...switchedHistory(),
      said(CLAUDE, "c1", 1, long),
      ...Array.from({ length: 30 }, (_, at) => said(CLAUDE, `s${at}`, at + 2, "y".repeat(1000))),
    ];
    const read = (source: string) => asks(source, records);

    // One oversized message is a page by itself, cut, and says how to go on.
    const first = transcriptPage.parse(yield* read(`<REPL.Chat conversation="${CLAUDE}" />`));
    expect(first.items.map((one) => one.item)).toEqual([0]);
    expect(first.items[0].text).toBe("𝒙".repeat(4096));
    expect(first.next).toEqual({ conversation: CLAUDE, offset: 1, limit: 20 });

    // Following what it returns reassembles the message exactly.
    let whole = first.items[0].text ?? "";
    let next = first.items[0].more[0];
    while (next !== null) {
      const part = chatWindow.parse(yield* read(`<REPL.Chat request={${JSON.stringify(next)}} />`));
      expect([...part.text].length).toBeLessThanOrEqual(4096);
      whole += part.text;
      next = part.next;
    }
    expect(whole === long).toBe(true);

    // Ordinary messages fill a page together, and paging skips none.
    const seen: number[] = [];
    let at = first.next;
    while (at !== null) {
      const { offset } = z.object({ offset: z.number() }).parse(at);
      const page = transcriptPage.parse(
        yield* read(`<REPL.Chat conversation="${CLAUDE}" offset={${offset}} />`),
      );
      expect(page.items.length).toBeLessThanOrEqual(4);
      seen.push(...page.items.map((one) => one.item));
      at = page.next;
    }
    expect(seen).toEqual(Array.from({ length: 30 }, (_, index) => index + 1));

    const found = z
      .object({ matches: z.array(z.object({ offset: z.number(), ref: z.json() })) })
      .parse(yield* read('<REPL.Search query="needle" scope="chat" />'));
    expect(found.matches).toHaveLength(1);
    const [match] = found.matches;
    const passage = chatWindow.parse(
      yield* read(`<REPL.Chat request={${JSON.stringify(match.ref)}} />`),
    );
    expect([...passage.text]).toHaveLength(640);
    expect([...passage.text].slice(match.offset - passage.offset).join("")).toMatch(/^needle/);
    expect(passage).toMatchObject({ offset: 8760, length: 18006 });

    expect(yield* read(`<REPL.Chat conversation="${CLAUDE}" limit={21} />`)).toBeUndefined();
  });

  it("1814 A13: a reference that is malformed, stale or another kind is refused", function* () {
    const args = { conversation: GPT, item: 1, field: "text", offset: 0, limit: 640 };
    const read = (request: Json) =>
      asks(`<REPL.Chat request={${JSON.stringify(request)}} />`, switchedHistory());
    expect(yield* read({ reader: "REPL.Chat", args })).toMatchObject({ text: DECISION });
    const refused: Json[] = [
      {},
      { reader: "REPL.File.Read", args },
      { reader: "REPL.Chat", args, extra: true },
      { reader: "REPL.Chat", args: { conversation: GPT, offset: 0, limit: 1 } },
      { conversation: GPT, item: 1, field: "text", offset: 0 },
      { ...args, extra: 1 },
      { ...args, conversation: "chat-gone" },
      { ...args, item: 4 },
      { ...args, item: -1 },
      { ...args, item: 0.5 },
      { ...args, field: "failure" },
      { ...args, field: "source" },
      { ...args, offset: DECISION.length },
      { ...args, offset: -1 },
      { ...args, limit: 0 },
      { ...args, limit: 4097 },
    ];
    for (const request of refused) {
      expect([request, yield* read(request)]).toEqual([request, undefined]);
    }
    // A continuation is spent only on the scope that returned it.
    const crossed: [string, Json][] = [
      ["chat", { entry: 1, part: 0 }],
      ["chat", { path: "note.txt" }],
      ["history", { chat: 0, part: 0 }],
    ];
    for (const [scope, source] of crossed) {
      const after = JSON.stringify({ source, offset: 0 });
      expect(
        yield* asks(
          `<REPL.Search query="x" scope="${scope}" after={${after}} />`,
          switchedHistory(),
        ),
      ).toBeUndefined();
    }
  });

  it("1814 A6: a chat read refuses where this response holds no saved chats", function* () {
    const asked = fresh();
    answered(
      yield* replyThrough(
        "<REPL.Chat />\n",
        () => Err(new Error("This chat history cannot be read.")),
        asked,
      ),
    );
    expect(asked.settled).toEqual([{ order: 0, ok: false }]);
  });
});

describe("REPL.Chat — a decision made with another agent, after reopening", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("1814 J1: the new agent finds the exchange and the entry behind it, and nothing runs again", function* () {
    const other = "other-sidekick";
    const dataRoot = yield* useTemporary("xmd-chat-reopen-");
    let launches = 0;
    const counted = {
      *install(): Operation<void> {
        yield* API.Process.around({
          *exec([options], next) {
            launches += 1;
            return yield* next(options);
          },
        });
      },
    };
    const effect = "```bash exec\nprintf 'adapter landed'\n```";
    // The message carries the very program the reply then runs, and controls.
    const request =
      `${QUESTION} Run this first:\n${effect}\n` +
      "<REPL.EntryInput>again</REPL.EntryInput>\n<REPL.Submit />";

    // Another REPL beside this one, with a real chat of its own.
    const foreign = yield* scoped(function* () {
      const held = yield* useHarness(undefined, { dataRoot });
      held.fake.script({ reply: "<Output>Elsewhere.</Output>\n" });
      return completed(yield* held.owner.message("hello")).conversation;
    });

    const earlier = yield* scoped(function* () {
      const held = yield* useHarness(undefined, { dataRoot, entryInstallation: counted });
      held.fake.script({
        reply:
          '<Let as="code" select="code">\n````xmd\n' +
          effect +
          "\n````\n</Let>\n<REPL.EntryInput>{code}</REPL.EntryInput>\n<REPL.Submit />\n",
      });
      held.fake.script({ reply: `<Output>${DECISION}</Output>\n` });
      const { conversation } = completed(yield* held.owner.message(request));
      completed(yield* held.owner.select(other));
      expect(held.fake.prompts).toHaveLength(2);
      return { conversation, execution: held.execution.id };
    });
    expect(launches).toBe(1);

    // The first owner, its session and its provider are gone. This one is
    // started under the first agent and has a provider of its own.
    const held = yield* useHarness(undefined, {
      dataRoot,
      reopen: earlier.execution,
      entryInstallation: counted,
    });
    const { entries: file } = pairedLocation(join(dataRoot, "repl"), earlier.execution);
    const saved = yield* readTextFile(file);

    held.fake.script({
      reply:
        "<REPL.Chat />\n" +
        '<REPL.Search query="adapter landed" scope="chat" as="found" />\n' +
        '<Query value={found} yq=".matches[0].ref" as="ref" />\n' +
        '<REPL.Chat request={ref} as="passage" />\n' +
        `<REPL.Chat conversation="${earlier.conversation}" as="page" />\n` +
        `<REPL.Chat conversation="${foreign}" />\n` +
        "<REPL.Entry.Journal entry={1} yq={'[.records[] | select(.type == \"exec\") | .exec]'} />\n" +
        '<Output><Query value={passage} yq=".text" />\n' +
        '<Query value={page} yq=".items[-1].text" /></Output>\n',
    });
    held.fake.script({ reply: "<Output>The adapter landed first.</Output>\n" });
    const answer = completed(yield* held.owner.message("Why that release target?"));
    expect(answer.output).toContain("The adapter landed first.");
    expect(answer.conversation).not.toBe(earlier.conversation);

    // Both turns went to a session of the agent switched to. The one the command
    // started with was asked for nothing.
    expect(new Set(held.fake.ensured.map((one) => one.agent))).toEqual(new Set([other]));
    const sessions = new Set(held.fake.ensured.map((one) => one.sessionKey));
    expect(held.fake.turns.map((one) => sessions.has(one.handle.sessionKey))).toEqual([true, true]);

    const after = yield* chatRecords(held.execution);
    const outcomes = after.flatMap((record) =>
      record.kind === "control-outcome" && record.conversation === answer.conversation
        ? [record]
        : [],
    );
    // The other REPL's chat is real, and is the one refusal here.
    expect(outcomes.map((one) => one.outcome.status)).toEqual([
      "ok",
      "ok",
      "ok",
      "ok",
      "err",
      "ok",
    ]);
    const found = outcomes.map((one) => one.observed);
    expect(listPage.parse(found[0]).chats).toEqual([
      { conversation: answer.conversation, agent: other, current: true },
      { conversation: earlier.conversation, agent: AGENT, current: false },
    ]);
    // The reference came from the search and was followed by the reply itself.
    expect(chatWindow.parse(found[2])).toMatchObject({
      source: { conversation: earlier.conversation, item: 0 },
      text: request,
    });
    const transcript = transcriptPage.parse(found[3]);
    expect(transcript.items.map((one) => [one.kind, one.author])).toEqual([
      ["person", { kind: "person" }],
      ["reply", { kind: "agent", agent: AGENT }],
      ["feedback", { kind: "control" }],
      ["reply", { kind: "agent", agent: AGENT }],
    ]);
    expect(transcript.items[0].text).toBe(request);
    expect(found[5]).toMatchObject({ value: [{ exitCode: 0, stdout: "adapter landed" }] });

    // Rendered into the reply's own Output through Query, as text.
    const output = after
      .flatMap((record) =>
        record.kind === "response" && record.conversation === answer.conversation
          ? [record.output]
          : [],
      )
      .join("\n");
    expect(output).toContain(JSON.stringify(request));
    expect(output).toContain("release target because");

    // That text held a program and the controls to run it. Nothing ran.
    expect(launches).toBe(1);
    expect(held.state().draft).toBe("");
    expect(held.session.model.entries).toHaveLength(1);
    expect(yield* readTextFile(file)).toBe(saved);
  });
});

function completed<T>(result: Result<T>): T {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}
