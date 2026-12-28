/**
 * What a Round's Source shows beside each row about how far its steps ran.
 *
 * Read only from outcomes actually observed by this process or retained in
 * the entry's own result, keyed by where each step's opening delimiter was
 * written. Nothing here reads output text: a step is red because a call of it
 * failed, never because its prose says so.
 *
 * Nesting comes from where the delimiters are. A failure skips what follows it
 * in the body it was written in, except a `Try`'s own `Catch` and `Finally`,
 * which run because of it; a step that ran is never skipped.
 */

import type { SourceElement } from "@executablemd/core";
import type { ReplLifecycleReading } from "./lifecycle.ts";
import type { ReplInstructionOutcome } from "./model.ts";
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
  /** The colour of a delimiter character at this offset, when its step has one. */
  delimiter(offset: number): ReplPresentationRole | undefined;
}

const NO_STATES: ReplStepStates = Object.freeze({ states: new Map() });

/** The live calls written in this source, by opening offset. */
export function observedStates(
  reading: ReplLifecycleReading,
  entry: string,
  path: string,
): ReplStepStates {
  if (reading.entry !== entry) {
    return NO_STATES;
  }
  const states = new Map<number, ReplStepState>();
  for (const call of reading.occurrences) {
    const position = call.position;
    if (
      position === undefined ||
      position.generatedSource !== undefined ||
      (position.path !== undefined && position.path !== path) ||
      call.phase === "cancelled"
    ) {
      continue;
    }
    const state: ReplStepState =
      call.phase === "settled" ? "ok" : call.phase === "failed" ? "err" : "running";
    const held = states.get(position.offset);
    states.set(
      position.offset,
      held === undefined || held === state || state === "running"
        ? state
        : held === "running"
          ? held
          : "mixed",
    );
  }
  return { states };
}

/** A settled entry's retained outcomes. An entry without a record has none. */
export function retainedStates(
  instructions: readonly ReplInstructionOutcome[] | undefined,
  status: "ok" | "err" | "cancelled" | undefined,
): ReplStepStates {
  if (instructions === undefined) {
    return NO_STATES;
  }
  return {
    states: new Map(instructions.map((one) => [one.offset, one.outcome])),
    returned: status === "ok",
  };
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

export function executionRail(
  source: string,
  written: readonly SourceElement[],
  { states, returned }: ReplStepStates,
): ReplExecutionRail {
  // oxlint-disable-next-line unicorn/no-array-sort -- sorts a fresh array; the Node typecheck targets ES2022.
  const elements = [...written].sort((a, b) => a.opening.start - b.opening.start);
  const parents = new Map<SourceElement, SourceElement | undefined>();
  const open: SourceElement[] = [];
  for (const element of elements) {
    while (open.length > 0 && endOf(open[open.length - 1]) <= element.opening.start) {
      open.pop();
    }
    parents.set(element, open.at(-1));
    open.push(element);
  }
  const stateOf = (element: SourceElement) => states.get(element.opening.start);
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
  for (const element of elements) {
    const state = stateOf(element);
    const role = state === undefined ? undefined : ROLES[state];
    if (role === undefined) {
      continue;
    }
    for (const span of element.closing ? [element.opening, element.closing] : [element.opening]) {
      for (let at = span.start; at < span.end; at += 1) {
        delimiters.set(at, role);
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
    delimiter: (offset) => delimiters.get(offset),
  };
}
