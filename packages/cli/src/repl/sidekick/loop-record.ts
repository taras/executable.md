/**
 * What Sidekick's history keeps of the document that runs its conversation.
 *
 * A run is one execution of one exact source. Its events carry their place in
 * that execution, so a run continued from an earlier point writes over what it
 * left behind: the events a reader keeps are the latest ones for each place.
 */

import { z } from "zod";
import { parseDurableEvent } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";

const run = z.string().min(1);

/** One execution of the document, written before its first step. */
export const loopRun = z.object({ kind: z.literal("loop-run"), run, source: z.string() }).strict();
export type LoopRunRecord = z.infer<typeof loopRun>;

/** One canonical Core event of a run, unchanged. */
export const loopEvent = z
  .object({
    kind: z.literal("loop-event"),
    run,
    sequence: z.number().int().nonnegative(),
    event: z.string().refine((event) => parseDurableEvent(event).ok),
  })
  .strict();
export type LoopEventRecord = z.infer<typeof loopEvent>;

/** The document asked for a message, after this many of its events. */
export const loopWaiting = z
  .object({ kind: z.literal("loop-waiting"), run, events: z.number().int().nonnegative() })
  .strict();
export type LoopWaitingRecord = z.infer<typeof loopWaiting>;

export type LoopRecord = LoopRunRecord | LoopEventRecord | LoopWaitingRecord;

/** The latest run, up to where it last waited for a message. */
export interface RetainedRun {
  readonly run: string;
  readonly source: string;
  readonly events: readonly DurableEvent[];
}

/**
 * The run a next message can continue, or none.
 *
 * None when there is no run, when the latest one never asked for a message, and
 * when its document has finished. Events after the last wait belong to an
 * exchange that did not finish, and are left out.
 */
export function continuableRun(
  records: readonly { readonly kind: string }[],
): RetainedRun | undefined {
  let latest: LoopRunRecord | undefined;
  let events: DurableEvent[] = [];
  let kept: number | undefined;
  for (const record of records) {
    if (!isLoopRecord(record)) {
      continue;
    }
    if (record.kind === "loop-run") {
      latest = record;
      events = [];
      kept = undefined;
    } else if (record.kind === "loop-waiting") {
      kept = record.events;
    } else {
      const event = parseDurableEvent(record.event);
      if (!event.ok) {
        return undefined;
      }
      events.length = record.sequence;
      events.push(event.value);
    }
  }
  const last = events.at(-1);
  const finished =
    last?.type === "close" && last.coroutineId === "root" && last.result.status === "ok";
  return latest === undefined || kept === undefined || finished
    ? undefined
    : { run: latest.run, source: latest.source, events: events.slice(0, kept) };
}

export function isLoopRecord(record: { readonly kind: string }): record is LoopRecord {
  return (
    record.kind === "loop-run" || record.kind === "loop-event" || record.kind === "loop-waiting"
  );
}

export function parseLoopRecord(value: unknown): LoopRecord | undefined {
  const parsed = z.discriminatedUnion("kind", [loopRun, loopEvent, loopWaiting]).safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
