import { admissionPlacement, PLACEMENT } from "./entry-placement.ts";
import type { EntryPlacement } from "./entry-placement.ts";
/**
 * Where one entry's history stops and the next one begins.
 *
 * One REPL execution keeps one physical append-only stream, and a person may
 * submit into it more than once. Nothing in the file says which entry a record
 * belongs to, and nothing needs to: the protocol already writes the boundary.
 * The root document is imported under one durable name on one coroutine, and
 * that coroutine closes once — so an entry is exactly the range from a root
 * `import_component("__root__")` yield on `root` to that range's `close:root`.
 * Reading the boundary out of the records already there is what keeps a second
 * entry from needing a second storage, a record family, a manifest or an index.
 *
 * This module owns that grammar and nothing else. It says which ranges a file
 * holds and refuses a file whose ranges are not ranges; what a range *means* —
 * scopes, bindings, transcripts, outcomes — belongs to the projector, which
 * reads each range exactly as it has always read a one-entry history. Keeping
 * the two apart is what lets the whole file be validated before any part of it
 * is projected, so a reader is never shown a catalog assembled from the half of
 * a history that happened to parse.
 *
 * ## Why an execution is handed a view and not the file
 *
 * Replay correlates a record by coroutine id and durable name, and both restart
 * for every entry: two entries both import `__root__` on `root`, and their
 * nested work carries the same coroutine ids. An execution given the whole file
 * would replay somebody else's entry as its own. So each execution is handed
 * `EntrySegmentStream`, which reads exactly its own range and appends to the one
 * physical stream behind it. There is one writer and one copy of the truth; what
 * differs is how much of it an execution is allowed to see.
 */

import { Err, Ok } from "effection";
import type { Operation, Result } from "effection";
import type { DurableEvent, DurableStream, Json, Yield } from "@executablemd/durable-streams";

import type { TerminalPassage } from "@executablemd/core/host";

import type { RetainedStream } from "./journal.ts";
import { passageRows } from "./passage-rows.ts";
import { sealEvent } from "./retained-event.ts";

/** The durable name of the root document import, on the root coroutine. */
export const ROOT_IMPORT = "__root__";

/** The coroutine an entry's root document runs on. */
const ROOT_COROUTINE = "root";

/**
 * The REPL's own member of a root document result: what each call of the
 * entry's own authored instructions completed with, as this session observed it.
 *
 * Optional and versioned. A result without it is an older one, or one whose
 * session did not observe it, and is read exactly as before.
 */
export const REPL_INSTRUCTION_OUTCOMES = "replInstructionOutcomes";
export const REPL_INSTRUCTION_OUTCOMES_VERSION = 1;

/** The member as one root result records it. */
export interface ReplInstructionOutcomesRecord {
  readonly version: typeof REPL_INSTRUCTION_OUTCOMES_VERSION;
  /** Every call observed to complete, in the order it was first observed. */
  readonly occurrences: readonly {
    /** The entry-local lifecycle key of this call, `<entry>#<n>`. */
    readonly id: string;
    /** The source this call was written in: the path the entry's admission named. */
    readonly source: string;
    /** Where its opening delimiter starts in that source. */
    readonly offset: number;
    readonly outcome: "ok" | "err";
  }[];
}

/**
 * What an entry's root result records of its own instructions.
 *
 * Asked once, at the terminal close, with the path the entry's admission named,
 * and before that close is written: what it returns travels in the close or
 * nowhere. None leaves the close as it was.
 */
export type ReplInstructionEvidence = (
  source: string,
) => Operation<ReplInstructionOutcomesRecord | undefined>;

/**
 * The REPL's own member of a root document result: which ranges of its `output`
 * are command text, as `[start, end)` UTF-16 offsets into that string.
 *
 * Optional and versioned. It says how to draw text the result already holds, so
 * a result without it, or with one that does not fit, reads as it always has.
 */
export const REPL_TERMINAL_PASSAGES = "replTerminalPassages";
export const REPL_TERMINAL_PASSAGES_VERSION = 1;

/** The passages observed in exactly this output, or none. */
export type ReplPassageEvidence = (output: string) => readonly TerminalPassage[];

/** What the REPL could not read or write about an entry boundary. */
export class ReplSegmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplSegmentError";
  }
}

/**
 * The stable key of the entry admitted in this position.
 *
 * Derived from admission order and from nothing else. It is not a Journal
 * marker, not a completion rank and not a name anybody typed, so an entry that
 * fails, is cancelled or runs for an hour keeps the key it was admitted under.
 */
export function entryKey(order: number): string {
  return `entry-${order}`;
}

/**
 * One segment-local marker, spelled the way the whole history spells it.
 *
 * The first entry keeps every marker exactly as a one-entry history wrote it,
 * because those spellings are already in people's locations and there is no
 * reading of `yield:root:0` that could mean anything else there. Every later
 * entry namespaces its own, so a second `close:root` names the second entry's
 * close instead of resolving to the first one's — which is what a repeated
 * coroutine name would otherwise do to a selection.
 */
export function entryMarker(order: number, local: string): string {
  return order === 1 ? local : `${entryKey(order)}:${local}`;
}

/** One entry's range of the physical stream. */
export interface EntrySegment {
  readonly placement?: EntryPlacement;
  /** The admission-order key of the entry this range belongs to. */
  readonly key: string;
  /** Its admission order, counting from one. */
  readonly order: number;
  /** Where the range starts in the physical stream, inclusive. */
  readonly start: number;
  /** Where it ends, exclusive. */
  readonly end: number;
  /** Whether the range holds this entry's terminal `close:root`. */
  readonly settled: boolean;
  /** The events in the range, in append order. */
  readonly events: readonly DurableEvent[];
  /**
   * The root admission the range begins with, which is also `events[0]`.
   *
   * Carried as the yield it is, because the partition is what established that
   * it is one: a reader that took `events[0]` and asserted its type would be
   * restating the grammar instead of being handed its result.
   */
  readonly admission: Yield;
}

/** This event as a root admission, or none because it is not one. */
function rootAdmission(event: DurableEvent): Yield | undefined {
  if (
    event.type === "yield" &&
    event.description.type === "import_component" &&
    event.description.name === ROOT_IMPORT
  ) {
    return event;
  }
  return undefined;
}

/** Whether this event settles a root coroutine. */
export function settlesRoot(event: DurableEvent): boolean {
  return event.type === "close" && event.coroutineId === ROOT_COROUTINE;
}

/** Recognize one record against the shared entry-boundary grammar. */
export function entryBoundary(
  event: DurableEvent,
  open: boolean,
  previouslySettled: boolean,
): Result<Yield | "close" | undefined> {
  const admission = rootAdmission(event);
  if (admission !== undefined) {
    if (admission.coroutineId !== ROOT_COROUTINE) {
      return Err(
        new ReplSegmentError(
          "this journal admits an entry from inside work another entry had already started. " +
            "An entry's source is the first thing its own history decides.",
        ),
      );
    }
    if (open) {
      return Err(
        new ReplSegmentError(
          "this journal admits a second entry before the first one settled. One entry runs at " +
            "a time, and the entry before it ends with its own outcome.",
        ),
      );
    }
    const placement = admissionPlacement(admission);
    return placement.ok ? Ok(admission) : placement;
  }
  if (settlesRoot(event)) {
    return open
      ? Ok("close")
      : Err(
          new ReplSegmentError(
            "this journal records an entry settling that it never admitted. An entry's source is " +
              "admitted before anything it does.",
          ),
        );
  }
  return open
    ? Ok(undefined)
    : Err(
        new ReplSegmentError(
          previouslySettled
            ? "this journal records work after the entry settled and before another was " +
                "admitted. A settled entry is the end of its own history."
            : "this journal records work before it admitted its entry. The entry's source is the " +
                "first thing an execution decides.",
        ),
      );
}

/**
 * Partition one complete physical prefix into the entries it holds.
 *
 * The whole prefix, atomically: a file whose boundaries are not boundaries
 * comes back as `Err` with no segments at all, because a partial partition is a
 * catalog that omits whichever entry stopped parsing, and a reader cannot tell
 * that from a history that never held it.
 */
export function partitionEntrySegments(
  events: readonly DurableEvent[],
): Result<readonly EntrySegment[]> {
  const segments: EntrySegment[] = [];
  let open: { readonly start: number; readonly admission: Yield } | undefined;

  for (const [index, event] of events.entries()) {
    const boundary = entryBoundary(event, open !== undefined, segments.length > 0);
    if (!boundary.ok) {
      return boundary;
    }
    if (boundary.value === "close" && open !== undefined) {
      segments.push(segment(events, segments.length + 1, open, index + 1, true));
      open = undefined;
    } else if (boundary.value !== undefined && boundary.value !== "close") {
      open = { start: index, admission: boundary.value };
    }
  }

  if (open !== undefined) {
    segments.push(segment(events, segments.length + 1, open, events.length, false));
  }
  return Ok(Object.freeze(segments));
}

function segment(
  events: readonly DurableEvent[],
  order: number,
  open: { readonly start: number; readonly admission: Yield },
  end: number,
  settled: boolean,
): EntrySegment {
  return Object.freeze({
    ...retainedPlacement(open.admission),
    key: entryKey(order),
    order,
    start: open.start,
    end,
    settled,
    events: Object.freeze(events.slice(open.start, end)),
    admission: open.admission,
  });
}

/** What range of the physical stream one execution may read and write. */
export interface EntrySegmentView {
  readonly placement?: EntryPlacement;
  /** The events this entry's range already holds, in append order. */
  readonly retained?: readonly DurableEvent[];
  /** Whether nothing follows this range in the physical stream. */
  readonly final?: boolean;
}

/**
 * The one entry segment an execution is given, over the one physical stream.
 *
 * `readAll()` answers with this range and never with the file, so replay
 * correlates this entry's records against this entry's work and cannot reach a
 * repeated coroutine id from somebody else's. `append()` goes to the physical
 * stream first and is remembered only once that stream has acknowledged it —
 * the same order the physical stream itself keeps, and for the same reason: a
 * local record of a write that was never retained is a view describing a history
 * the file does not hold. After a failed append there is nothing to roll back,
 * because nothing moved.
 *
 * Events are kept and handed out as the same frozen graphs the physical stream
 * keeps (see `retained-event.ts`), so a segment adds no copy of the history it
 * reads, and `readAll()` is a fresh array of them.
 *
 * No physical position crosses this boundary. The execution learns how much of
 * its own range it has, which is all replay needs; where that range sits in the
 * file is the command's business, and its observer already knows the whole
 * acknowledged prefix.
 *
 * Writing is refused rather than ordered. A settled range is over — its entry
 * produced an outcome — and a range something already follows is not where the
 * next record goes. Either append would interleave two entries in one file, so
 * neither is answered with a position.
 */
export class EntrySegmentStream implements DurableStream {
  private readonly physical: Pick<RetainedStream, "append">;
  private readonly snapshot: DurableEvent[];
  private readonly last: boolean;
  private closed: boolean;
  private readonly placement: EntryPlacement | undefined;
  private evidence: ReplInstructionEvidence | undefined;
  private passages: ReplPassageEvidence | undefined;

  constructor(physical: Pick<RetainedStream, "append">, view: EntrySegmentView = {}) {
    this.physical = physical;
    this.placement = view.placement;
    this.snapshot = (view.retained ?? []).map((event) => sealEvent(event));
    this.last = view.final ?? true;
    // Read off the range rather than taken as a claim: what settles an entry is
    // its own terminal close, and the records say whether it holds one.
    const end = this.snapshot[this.snapshot.length - 1];
    this.closed = end !== undefined && settlesRoot(end);
  }

  /** Whether this range holds its entry's terminal close. */
  get settled(): boolean {
    return this.closed;
  }

  /**
   * Who answers for this entry's instructions when its root closes.
   *
   * Given by the session that runs the entry, which is the only thing that saw
   * them complete. A range nobody attests closes exactly as it always did.
   */
  attest(evidence: ReplInstructionEvidence): void {
    this.evidence = evidence;
  }

  /** Who says where command text lies in this entry's output when its root closes. */
  attestPassages(passages: ReplPassageEvidence): void {
    this.passages = passages;
  }

  // deno-lint-ignore require-yield
  *readAll(): Operation<DurableEvent[]> {
    return this.snapshot.slice();
  }

  *append(event: DurableEvent): Operation<void> {
    if (!this.last) {
      throw new ReplSegmentError(
        "this entry is not the last one in its history, so nothing can be added to it. A later " +
          "entry already follows it.",
      );
    }
    if (this.closed) {
      throw new ReplSegmentError(
        "this entry has already settled, so nothing can be added to it. A settled entry is the " +
          "end of its own history.",
      );
    }
    const attested = yield* this.attested(event);
    // Sealed before the write suspends, so what the caller does with its own
    // object afterwards reaches neither this range nor the physical stream.
    // Both keep this one graph: it is frozen, so neither side can edit it.
    const recorded = sealEvent(
      this.snapshot.length === 0 &&
        rootAdmission(attested) !== undefined &&
        this.placement !== undefined &&
        attested.type === "yield"
        ? {
            ...attested,
            description: { ...attested.description, [PLACEMENT]: { ...this.placement } },
          }
        : attested,
    );

    let retained = recorded;
    yield* this.physical.append(recorded, (acknowledged) => {
      retained = acknowledged;
    });

    this.snapshot.push(retained);
    if (settlesRoot(retained)) {
      this.closed = true;
    }
  }

  /**
   * The root's own document result with what this session observed in it: its
   * instruction outcomes, and where command text lies in its output.
   *
   * Only a close that returned a document result: an authored failure is one,
   * with `status: "err"` inside a durable `ok`. A protocol failure or a
   * cancellation has no result to carry anything, and stays as it is. Asked
   * before the physical append, so the evidence is part of the one record the
   * file acknowledges and is published with it or not at all.
   */
  private *attested(event: DurableEvent): Operation<DurableEvent> {
    if (
      event.type !== "close" ||
      event.coroutineId !== ROOT_COROUTINE ||
      event.result.status !== "ok"
    ) {
      return event;
    }
    const value = event.result.value;
    if (!isRecord(value) || typeof value["output"] !== "string") {
      return event;
    }
    // A reader takes the ranges whole or not at all, so one that is ordinary
    // Output anyway is not recorded beside those that are not.
    const passages =
      REPL_TERMINAL_PASSAGES in value
        ? []
        : passageRows(value["output"], this.passages?.(value["output"]) ?? []);
    const observed: Record<string, Json> = {
      ...(yield* this.outcomes(value)),
      ...(passages.length > 0 && {
        [REPL_TERMINAL_PASSAGES]: {
          version: REPL_TERMINAL_PASSAGES_VERSION,
          passages: passages.map(({ start, end }) => [start, end]),
        },
      }),
    };
    return Object.keys(observed).length === 0
      ? event
      : { ...event, result: { ...event.result, value: { ...value, ...observed } } };
  }

  private *outcomes(value: Record<string, unknown>): Operation<Record<string, Json>> {
    const admission = this.snapshot[0] && rootAdmission(this.snapshot[0]);
    const admitted =
      admission?.result.status === "ok" && isRecord(admission.result.value)
        ? admission.result.value["path"]
        : undefined;
    if (
      this.evidence === undefined ||
      REPL_INSTRUCTION_OUTCOMES in value ||
      typeof admitted !== "string"
    ) {
      return {};
    }
    const outcomes = yield* this.evidence(admitted);
    if (outcomes === undefined) {
      return {};
    }
    // Copied member by member, so the record holds exactly the format and
    // nothing else the evidence object happened to carry.
    const recorded: Json = {
      version: outcomes.version,
      occurrences: outcomes.occurrences.map((one) => ({
        id: one.id,
        source: one.source,
        offset: one.offset,
        outcome: one.outcome,
      })),
    };
    return { [REPL_INSTRUCTION_OUTCOMES]: recorded };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function retainedPlacement(admission: Yield): { placement?: EntryPlacement } {
  const parsed = admissionPlacement(admission);
  return parsed.ok && parsed.value !== undefined ? { placement: parsed.value } : {};
}
