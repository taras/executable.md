/**
 * Read the saved Sidekick chats of this REPL, and what was said in one of them.
 *
 * A conversation keeps the agent it was opened with, so changing agent starts
 * an empty one while every earlier one stays in the same history. These reads
 * are how the new agent answers a question about a chat it never had.
 *
 * They select within the {@link SidekickReading} the pane draws, so a reply and
 * a person are told the same thing about a chat. A saved reply is the text its
 * response rendered: returning it evaluates none of the XMD it may quote.
 */

import { Err, Ok } from "effection";
import type { Operation, Result } from "effection";
import type { Json } from "@executablemd/core";
import { readerArguments, retainsOptionalText } from "@executablemd/core/host";
import { z } from "zod";

import {
  DEFAULT_TEXT_LIMIT,
  EntryInspectionError,
  resolveLimit,
  windowBounds,
  windowOf,
} from "./entry-inspection.ts";
import type { SidekickRecord } from "./history.ts";
import type { SidekickChatItem, SidekickReading } from "./model.ts";

/** The most chats or transcript items one page holds, and the default. */
const CHAT_LIMIT = 20;

/** The retained facts a chat read selects within. */
export interface InspectedChat extends Pick<
  SidekickReading,
  "conversations" | "chat" | "feedback" | "active"
> {
  /** The records that reading projects, whose order is the chats' recency. */
  readonly records: readonly SidekickRecord[];
}

/** Who said one transcript item. `control` is this host, reporting. */
export type ChatAuthor =
  | { readonly kind: "person" }
  | { readonly kind: "agent"; readonly agent: string }
  | { readonly kind: "control" };

type ChatRow = {
  readonly conversation: string;
  readonly agent: string;
  /** Whether this is the chat an explicit message would continue. */
  readonly current: boolean;
};

type ListContinuation = { readonly offset: number; readonly limit: number };
type TranscriptContinuation = ListContinuation & { readonly conversation: string };

/** One page of this REPL's saved chats, most recently active first. */
type ChatListPage = {
  readonly chats: ChatRow[];
  readonly offset: number;
  readonly limit: number;
  readonly length: number;
  readonly previous: ListContinuation | null;
  readonly next: ListContinuation | null;
};

type ChatTranscriptItem = {
  readonly kind: SidekickChatItem["kind"] | "feedback";
  readonly author: ChatAuthor;
  /** The saved turn this belongs to, or null where the history holds none. */
  readonly turn: number | null;
  readonly text: string;
  readonly failure: string | null;
};

const chatWindow = z.strictObject({
  conversation: z.string().min(1),
  item: z.int().nonnegative(),
  field: z.enum(["text", "failure"]),
  offset: z.int().nonnegative(),
  limit: z.int().min(1).max(DEFAULT_TEXT_LIMIT),
});

type ChatWindowRequest = z.infer<typeof chatWindow>;

type ChatPageItem = {
  /** Its position in the transcript, counted as a page's offset counts. */
  readonly item: number;
  readonly kind: ChatTranscriptItem["kind"];
  readonly author: ChatAuthor;
  readonly turn: number | null;
  /** Null where disclosure withholds the message, as `withheld` then states. */
  readonly text: string | null;
  readonly failure: string | null;
  readonly withheld: boolean;
  /** What reads the rest of each text this page cut. */
  readonly more: ChatWindowRequest[];
};

/** One page of one saved chat, in recorded order. */
type ChatTranscriptPage = ChatRow & {
  readonly items: ChatPageItem[];
  readonly offset: number;
  readonly limit: number;
  readonly length: number;
  readonly previous: TranscriptContinuation | null;
  readonly next: TranscriptContinuation | null;
};

/** One window of one message, as a Search reference or a cut item reads it. */
type ChatWindow = {
  readonly source: {
    readonly kind: "chat";
    readonly conversation: string;
    readonly item: number;
    readonly author: ChatAuthor;
    readonly turn: number | null;
  };
  readonly field: ChatWindowRequest["field"];
  readonly text: string;
  readonly offset: number;
  readonly length: number;
  readonly limit: number;
  readonly previous: ChatWindowRequest | null;
  readonly next: ChatWindowRequest | null;
};

export type ChatPage = ChatListPage | ChatTranscriptPage | ChatWindow;

const chatRequest = z.strictObject({
  conversation: z.string().min(1).optional(),
  offset: z.number().optional(),
  limit: z.number().optional(),
});

/** Everything said in one chat, in the order its records were written. */
export function chatTranscript(
  history: InspectedChat,
  conversation: string,
): readonly ChatTranscriptItem[] {
  const agent = history.conversations.find((one) => one.id === conversation)?.agent ?? "";
  return history.chat
    .filter((item) => item.conversation === conversation)
    .flatMap((item): ChatTranscriptItem[] => {
      if (item.kind === "person") {
        return [
          {
            kind: item.kind,
            author: { kind: "person" },
            turn: item.turn,
            text: item.text,
            failure: null,
          },
        ];
      }
      // What a turn was sent is recorded after the message that began it and
      // before the turn's own outcome.
      const sent = history.feedback
        .filter((one) => one.conversation === conversation && one.turn === item.turn)
        .map(
          (one): ChatTranscriptItem => ({
            kind: "feedback",
            author: { kind: "control" },
            turn: one.turn,
            text: one.text,
            failure: null,
          }),
        );
      // A turn that saved no reply says so in this host's words, not the agent's.
      const said: ChatTranscriptItem =
        item.kind === "saved"
          ? {
              kind: item.kind,
              author: { kind: "control" },
              turn: item.turn,
              text: item.status,
              failure: null,
            }
          : {
              kind: item.kind,
              author: { kind: "agent", agent },
              turn: item.turn,
              text: item.text,
              failure: item.failure ?? null,
            };
      return [...sent, said];
    });
}

/**
 * List the saved chats, read one of them, or read one window a reference names.
 *
 * Every message is cleared whole, by the policy the entry readers and Search
 * use, before any part of it reaches the page.
 */
export function* readChat(
  request: Json,
  reference: Json | undefined,
  history: InspectedChat,
): Operation<Result<ChatPage>> {
  // A setup that never activated is an attempt to open a chat. It was never
  // prompted, so it holds nothing anybody said.
  const chats = history.conversations
    .filter((one) => one.phase === "activated")
    .map(
      (one): ChatRow => ({
        conversation: one.id,
        agent: one.agent,
        current: one.id === history.active,
      }),
    );
  if (reference !== undefined) {
    return yield* readChatWindow(reference, chats, history);
  }
  const parsed = chatRequest.safeParse(request);
  if (!parsed.success) {
    return Err(new EntryInspectionError("a chat read takes conversation, offset and limit."));
  }
  const { conversation, offset: stated } = parsed.data;
  const limited = resolveLimit(parsed.data.limit, CHAT_LIMIT);
  if (!limited.ok) {
    return limited;
  }
  const limit = limited.value;
  if (limit > CHAT_LIMIT) {
    return Err(new EntryInspectionError(`a chat page holds at most ${CHAT_LIMIT}.`));
  }
  if (conversation === undefined) {
    const last = lastRecords(history.records);
    const at = (row: ChatRow) => last.get(row.conversation) ?? -1;
    chats.sort((left, right) => at(right) - at(left));
    const { offset, previous, next } = windowBounds(chats.length, stated, limit, { tail: false });
    return Ok({
      chats: chats.slice(offset, offset + limit),
      offset,
      limit,
      length: chats.length,
      previous: previous === undefined ? null : { offset: previous, limit },
      next: next === undefined ? null : { offset: next, limit },
    });
  }
  const row = chats.find((one) => one.conversation === conversation);
  if (row === undefined) {
    return Err(
      new EntryInspectionError(
        `this REPL has no saved chat ${JSON.stringify(conversation)}. List its chats with ` +
          "<REPL.Chat />; a chat saved by another REPL cannot be read from this one.",
      ),
    );
  }
  const transcript = chatTranscript(history, conversation);
  const { offset, previous } = windowBounds(transcript.length, stated, limit, { tail: false });
  const items: ChatPageItem[] = [];
  let room = DEFAULT_TEXT_LIMIT;
  for (const [at, one] of transcript.slice(offset, offset + limit).entries()) {
    const shown = yield* pageItem(conversation, offset + at, one);
    room -= points(shown.text) + points(shown.failure);
    // The first is kept whatever its size, already cut, so every page advances.
    if (room < 0 && items.length > 0) {
      break;
    }
    items.push(shown);
  }
  const end = offset + items.length;
  return Ok({
    ...row,
    items,
    offset,
    limit,
    length: transcript.length,
    previous: previous === undefined ? null : { conversation, offset: previous, limit },
    next: end < transcript.length ? { conversation, offset: end, limit } : null,
  });
}

function* pageItem(
  conversation: string,
  item: number,
  { text, failure, ...said }: ChatTranscriptItem,
): Operation<ChatPageItem> {
  if (!(yield* retainsOptionalText(text)) || !(yield* retainsOptionalText(failure ?? ""))) {
    return { item, ...said, text: null, failure: null, withheld: true, more: [] };
  }
  const more: ChatWindowRequest[] = [];
  const cut = (field: ChatWindowRequest["field"], whole: string) => {
    const window = windowOf(whole, 0, DEFAULT_TEXT_LIMIT, { tail: false });
    if (window.next !== undefined) {
      more.push({ conversation, item, field, offset: window.next, limit: DEFAULT_TEXT_LIMIT });
    }
    return window.text;
  };
  return {
    item,
    ...said,
    text: cut("text", text),
    failure: failure === null ? null : cut("failure", failure),
    withheld: false,
    more,
  };
}

function* readChatWindow(
  reference: Json,
  chats: readonly ChatRow[],
  history: InspectedChat,
): Operation<Result<ChatWindow>> {
  let args: Json;
  try {
    args = readerArguments(reference, "REPL.Chat");
  } catch (error) {
    return Err(error instanceof Error ? error : new Error("Invalid saved chat reference."));
  }
  const parsed = chatWindow.safeParse(args);
  if (!parsed.success) {
    return Err(new EntryInspectionError("Use the arguments supplied with this chat reference."));
  }
  const { conversation, item, field, offset, limit } = parsed.data;
  const said = chats.some((one) => one.conversation === conversation)
    ? chatTranscript(history, conversation)[item]
    : undefined;
  const whole = said?.[field];
  if (said === undefined || typeof whole !== "string" || !(yield* retainsOptionalText(whole))) {
    return Err(new EntryInspectionError("This saved chat window is unavailable."));
  }
  const window = windowOf(whole, offset, limit, { tail: false });
  if (offset >= window.length) {
    return Err(new EntryInspectionError("This saved chat window is unavailable."));
  }
  const beside = (at: number | undefined): ChatWindowRequest | null =>
    at === undefined ? null : { conversation, item, field, offset: at, limit };
  return Ok({
    source: { kind: "chat", conversation, item, author: said.author, turn: said.turn },
    field,
    text: window.text,
    offset,
    length: window.length,
    limit,
    previous: beside(window.previous),
    next: beside(window.next),
  });
}

/**
 * Where each chat's last record sits, which is the order chats are listed in.
 *
 * Read from every record rather than from the messages: a chat the person has
 * just switched to has said nothing and is still the most recent activity.
 */
function lastRecords(records: readonly SidekickRecord[]): ReadonlyMap<string, number> {
  const last = new Map<string, number>();
  for (const [at, record] of records.entries()) {
    if ("conversation" in record && typeof record.conversation === "string") {
      last.set(record.conversation, at);
    }
  }
  return last;
}

function points(text: string | null): number {
  return text === null ? 0 : [...text].length;
}
