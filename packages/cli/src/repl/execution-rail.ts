/**
 * What a Round's Source shows beside each row about how far its steps ran.
 *
 * Read only from outcomes actually observed by this process or retained in
 * the entry's own result, keyed by where each step's opening delimiter was
 * written. Nothing here reads output text: a step is red because a call of it
 * failed, never because its prose says so.
 *
 * An executable code block is a step too. It is no element and has no call, so
 * it is known by where it was written: its run as this process observes it,
 * and its retained exec record once it finished. Its opening and closing
 * fences stand where an element's angle brackets would.
 *
 * Nesting comes from where the delimiters are. A failure skips what follows it
 * in the body it was written in, except a `Try`'s own `Catch` and `Finally`,
 * which run because of it; a step that ran is never skipped.
 */

import type { SourceElement, SourceFence } from "@executablemd/core";
import type { ReplLifecycleReading } from "./lifecycle.ts";
import type { ReplInstructionOutcome, ReplRecord } from "./model.ts";
import type { ReplPresentationRole } from "./presentation-style.ts";

/** What every call of one authored step agrees on. Absent is "not known". */
export type ReplStepState = "running" | "ok" | "err" | "mixed";

/** The outcomes one source's steps reached, and whether the Round itself returned. */
export interface ReplStepStates {
  readonly states: ReadonlyMap<number, ReplStepState>;
  /** Set once a settled Round's record says every reached row ran to `ok`. */
  readonly returned?: boolean;
}

/** One row of Source as its rail reads it. */
export interface ReplRailRow {
  readonly rail: ReplPresentationRole;
  /** The innermost running step's `▶`, or the innermost failed step's `×`. */
  readonly mark?: "running" | "failed";
  /** Skipped after a failure: grey rail, dim text. */
  readonly skipped: boolean;
}

export interface ReplExecutionRail {
  /** The row whose text starts at `start` in the source. */
  row(start: number, text: string): ReplRailRow;
  /**
   * The colour of the character at this offset, read as `token`, when it is
   * part of a delimiter whose step has one: an element's angle brackets, or a
   * fence's backticks or tildes.
   */
  delimiter(offset: number, token: ReplPresentationRole): ReplPresentationRole | undefined;
}

const NO_STATES: ReplStepStates = Object.freeze({ states: new Map() });

/** One more call's state: a running call is what the step is doing now. */
function combined(held: ReplStepState | undefined, state: ReplStepState): ReplStepState {
  return held === undefined || held === state || state === "running"
    ? state
    : held === "running"
      ? held
      : "mixed";
}

function writtenHere(
  position: { readonly path?: string; readonly generatedSource?: string } | undefined,
  path: string,
): position is { readonly path?: string; readonly offset: number } {
  return (
    position !== undefined &&
    position.generatedSource === undefined &&
    (position.path === undefined || position.path === path)
  );
}

/** The live calls and code blocks written in this source, by written offset. */
export function observedStates(
  reading: ReplLifecycleReading,
  entry: string,
  path: string,
): ReplStepStates {
  if (reading.entry !== entry) {
    return NO_STATES;
  }
  const states = new Map<number, ReplStepState>();
  for (const call of [...reading.occurrences, ...(reading.blocks ?? [])]) {
    const position = call.position;
    if (!writtenHere(position, path) || call.phase === "cancelled") {
      continue;
    }
    const state: ReplStepState =
      call.phase === "settled" ? "ok" : call.phase === "failed" ? "err" : "running";
    states.set(position.offset, combined(states.get(position.offset), state));
  }
  return { states };
}

/** What an entry retained about the commands its own source wrote. */
export interface ReplRetainedCommands {
  readonly records: readonly ReplRecord[];
  readonly path: string;
  readonly source: string;
}

/**
 * A settled entry's retained outcomes: its instruction record, and the exec
 * record of each command it ran. An entry without an instruction record has
 * no outcome for its elements.
 */
export function retainedStates(
  instructions: readonly ReplInstructionOutcome[] | undefined,
  status: "ok" | "err" | "cancelled" | undefined,
  commands?: ReplRetainedCommands,
): ReplStepStates {
  const states = new Map<number, ReplStepState>(
    (instructions ?? []).map((one) => [one.offset, one.outcome]),
  );
  for (const record of commands?.records ?? []) {
    if (record.type !== "exec" || !writtenHere(record.position, commands?.path ?? "")) {
      continue;
    }
    const at = record.position.offset;
    const exit = record.exec?.exitCode;
    const state: ReplStepState =
      record.status !== "ok" || exit === undefined
        ? "err"
        : exit === 0 || bound(commands?.source ?? "", at)
          ? "ok"
          : "err";
    states.set(at, combined(states.get(at), state));
  }
  return instructions === undefined ? { states } : { states, returned: status === "ok" };
}

/** Whether the block whose fence opens at this offset binds its outcome with `as=`. */
function bound(source: string, offset: number): boolean {
  const end = source.indexOf("\n", offset);
  const info = /^[ \t]*(?:`{3,}|~{3,})(.*)$/.exec(source.slice(offset, end < 0 ? undefined : end));
  return info !== null && /(?:^|\s)as=/.test(info[1]);
}

/** The part of a key two different readings of one source never share. */
export function statesKey({ states, returned }: ReplStepStates): string {
  return `${returned === true}:${[...states].map(([at, state]) => `${at}=${state}`).join(",")}`;
}

function endOf(element: SourceElement): number {
  return (element.closing ?? element.opening).end;
}

const ROLES: Readonly<Record<ReplStepState, ReplPresentationRole | undefined>> = Object.freeze({
  running: "lifecycle-active",
  ok: "successful-outcome",
  err: "failed-outcome",
  mixed: undefined,
});

const RECOVERY = new Set(["Catch", "Finally"]);

/**
 * An executable fence as the step it is: its opening fence line, and its
 * closing one where the block was closed by a marker of its own.
 */
function fenceStep(source: string, fence: SourceFence): SourceElement {
  const opened = source.indexOf("\n", fence.range.start);
  const opening = {
    start: fence.range.start,
    end: opened < 0 || opened > fence.range.end ? fence.range.end : opened,
  };
  let end = fence.range.end;
  end -= Number(source[end - 1] === "\n");
  end -= Number(source[end - 1] === "\r");
  const start = source.lastIndexOf("\n", end - 1) + 1;
  return fence.end === "marker" && start > opening.end
    ? { name: "```", opening, closing: { start, end } }
    : { name: "```", opening };
}

/** The backticks or tildes of one fence line, without its indentation or info string. */
function fenceMarker(source: string, line: { readonly start: number; readonly end: number }) {
  const found = /`{3,}|~{3,}/.exec(source.slice(line.start, line.end));
  return found === null
    ? line
    : { start: line.start + found.index, end: line.start + found.index + found[0].length };
}

export function executionRail(
  source: string,
  written: readonly SourceElement[],
  fences: readonly SourceFence[],
  { states, returned }: ReplStepStates,
): ReplExecutionRail {
  const blocks = new Map(
    fences
      .filter((fence) => fence.executable)
      .map((fence) => {
        // A block is recorded where its fence starts after any container
        // prefix, which is no earlier than its line and no later than its marker.
        const at = [...states.keys()].find(
          (offset) => offset >= fence.range.start && offset <= fence.marker,
        );
        return [fenceStep(source, fence), at === undefined ? undefined : states.get(at)] as const;
      }),
  );
  // oxlint-disable-next-line unicorn/no-array-sort -- sorts a fresh array; the Node typecheck targets ES2022.
  const elements = [...written, ...blocks.keys()].sort((a, b) => a.opening.start - b.opening.start);
  const parents = new Map<SourceElement, SourceElement | undefined>();
  const open: SourceElement[] = [];
  for (const element of elements) {
    while (open.length > 0 && endOf(open[open.length - 1]) <= element.opening.start) {
      open.pop();
    }
    parents.set(element, open.at(-1));
    open.push(element);
  }
  const stateOf = (element: SourceElement) =>
    blocks.has(element) ? blocks.get(element) : states.get(element.opening.start);
  const within = (inner: SourceElement, outer: SourceElement) =>
    inner !== outer && inner.opening.start >= outer.opening.start && endOf(inner) <= endOf(outer);
  const innermost = (element: SourceElement, state: ReplStepState) =>
    !elements.some((other) => stateOf(other) === state && within(other, element));

  // What each failure skipped: the rest of the body it was written in.
  const skips = elements.flatMap((failed) => {
    if (stateOf(failed) !== "err") {
      return [];
    }
    const body = parents.get(failed);
    const end = body?.closing?.start ?? source.length;
    const ran = elements.filter(
      (other) =>
        other.opening.start >= endOf(failed) &&
        endOf(other) <= end &&
        (stateOf(other) !== undefined ||
          (body?.name === "Try" && parents.get(other) === body && RECOVERY.has(other.name))),
    );
    return [{ from: endOf(failed), to: end, ran }];
  });
  const skipped = (at: number) =>
    skips.some(
      (skip) =>
        at >= skip.from &&
        at < skip.to &&
        !skip.ran.some((one) => at >= one.opening.start && at < endOf(one)),
    );

  const delimiters = new Map<number, ReplPresentationRole>();
  const fenceMarkers = new Map<number, ReplPresentationRole>();
  for (const element of elements) {
    const state = stateOf(element);
    const role = state === undefined ? undefined : ROLES[state];
    if (role === undefined) {
      continue;
    }
    const fenced = blocks.has(element);
    const painted = fenced ? fenceMarkers : delimiters;
    for (const span of element.closing ? [element.opening, element.closing] : [element.opening]) {
      const { start, end } = fenced ? fenceMarker(source, span) : span;
      for (let at = start; at < end; at += 1) {
        painted.set(at, role);
      }
    }
  }

  return {
    row(start, text) {
      const at = start + (text.length - text.trimStart().length);
      if (skipped(at)) {
        return { rail: "rail-pending", skipped: true };
      }
      const owner = elements.findLast(
        (element) => element.opening.start <= at && at < endOf(element),
      );
      if (owner === undefined) {
        const reached =
          returned === true ||
          elements.some((element) => element.opening.start >= at && stateOf(element) !== undefined);
        return { rail: reached ? "successful-outcome" : "rail-pending", skipped: false };
      }
      const state = stateOf(owner);
      const first = owner.opening.start >= start && owner.opening.start <= start + text.length;
      const mark =
        !first || state === undefined
          ? undefined
          : state === "running" && innermost(owner, "running")
            ? "running"
            : state === "err" && innermost(owner, "err")
              ? "failed"
              : undefined;
      return {
        rail: (state && ROLES[state]) ?? "rail-pending",
        ...(mark && { mark }),
        skipped: false,
      };
    },
    delimiter: (offset, token) =>
      fenceMarkers.get(offset) ?? (token === "xmd-delimiter" ? delimiters.get(offset) : undefined),
  };
}
