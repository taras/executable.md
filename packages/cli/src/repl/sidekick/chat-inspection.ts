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
import type { Result } from "effection";
import type { Json } from "@executablemd/core";
import { readerArguments } from "@executablemd/core/host";
import { z } from "zod";

import { EntryInspectionError, resolveLimit, windowBounds } from "./entry-inspection.ts";
import type { SidekickRecord } from "./history.ts";
import type { SidekickChatItem, SidekickReading } from "./model.ts";

/** The default page, in chats or transcript items, when a read states no limit. */
const DEFAULT_CHAT_LIMIT = 20;

/** The retained facts a chat read selects within. */
export interface InspectedChat extends Pick<
  SidekickReading,
  "conversations" | "chat" | "feedback" | "active"
> {
  /** Where each chat's last record sits, from {@link chatActivity}. */
  readonly activity: ReadonlyMap<string, number>;
}

/**
 * Where each chat's last record sits, which is the order chats are listed in.
 *
 * Read from every record rather than from the messages: a chat the person has
 * just switched to has said nothing and is still the most recent activity.
 */
export function chatActivity(records: readonly SidekickRecord[]): ReadonlyMap<string, number> {
  const last = new Map<string, number>();
  for (const [at, record] of records.entries()) {
    if ("conversation" in record && typeof record.conversation === "string") {
      last.set(record.conversation, at);
    }
  }
  return last;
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
export type ChatListPage = {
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

/** One page of one saved chat, in recorded order. */
export type ChatTranscriptPage = ChatRow & {
  readonly items: ChatTranscriptItem[];
  readonly offset: number;
  readonly limit: number;
  readonly length: number;
  readonly previous: TranscriptContinuation | null;
  readonly next: TranscriptContinuation | null;
};

const chatRequest = z.strictObject({
  conversation: z.string().min(1).optional(),
  offset: z.number().optional(),
  limit: z.number().optional(),
});

type ChatReadRequest = z.infer<typeof chatRequest>;

/** The selection one `REPL.Chat` states, directly or as a Search reference. */
export function chatSelection(props: Json, reference: Json | undefined): Result<ChatReadRequest> {
  let value = props;
  if (reference !== undefined) {
    try {
      value = readerArguments(reference, "REPL.Chat");
    } catch (error) {
      return Err(error instanceof Error ? error : new Error("Invalid saved chat reference."));
    }
  }
  const parsed = chatRequest.safeParse(value);
  return parsed.success
    ? Ok(parsed.data)
    : Err(new EntryInspectionError("a chat read takes conversation, offset and limit."));
}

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

/** Read one page of the saved chats, or of the chat the request names. */
export function readChat(
  request: ChatReadRequest,
  history: InspectedChat,
): Result<ChatListPage | ChatTranscriptPage> {
  const limit = resolveLimit(request.limit, DEFAULT_CHAT_LIMIT);
  if (!limit.ok) {
    return limit;
  }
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
  const { conversation } = request;
  if (conversation === undefined) {
    const at = (row: ChatRow) => history.activity.get(row.conversation) ?? -1;
    chats.sort((left, right) => at(right) - at(left));
    const { items, previous, next, ...page } = pageOf(chats, request.offset, limit.value);
    return Ok({
      chats: items,
      ...page,
      previous: previous === undefined ? null : { offset: previous, limit: limit.value },
      next: next === undefined ? null : { offset: next, limit: limit.value },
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
  const { previous, next, ...page } = pageOf(transcript, request.offset, limit.value);
  return Ok({
    ...row,
    ...page,
    previous:
      previous === undefined ? null : { conversation, offset: previous, limit: limit.value },
    next: next === undefined ? null : { conversation, offset: next, limit: limit.value },
  });
}

function pageOf<T>(all: readonly T[], stated: number | undefined, limit: number) {
  const { offset, previous, next } = windowBounds(all.length, stated, limit, { tail: false });
  return {
    items: all.slice(offset, offset + limit),
    offset,
    limit,
    length: all.length,
    previous,
    next,
  };
}
