/**
 * A Round's Output in document order, from what this process observed of it.
 *
 * The root emits its text one top-level segment at a time, so the text a step
 * contributes reaches the root only when that step returns. What a reader can
 * be shown earlier is what the step's finished parts rendered at their own
 * sites, and what its commands wrote. Both are placed where the step stands in
 * the root's text: a part's rendered text is found again in what its parent
 * emitted, and a command is kept after the text that preceded it.
 *
 * Only a parent that appends its children's text in place shows that text
 * before it returns. A component's own call can bind or reshape what its body
 * rendered, so a running component shows none of its children's text — only
 * what their commands wrote. Some elements that keep their content are not
 * observed at all, `<Let>` among them, so the root's source says where they
 * stand: nothing written inside one shows its text before the root emits it.
 */

import type { ReplCommandChunk } from "./command-output.ts";
import type { ReplLifecycleReading } from "./lifecycle.ts";
import type { SourceElement, SourcePosition } from "@executablemd/core";
import type { TerminalPassage } from "@executablemd/core/host";

/** One stretch of a Round's Output. */
export type ReplOutputPart =
  | {
      readonly kind: "text";
      /** Stable for as long as this stretch is the same text at the same place. */
      readonly key: string;
      readonly text: string;
      readonly passages?: readonly TerminalPassage[];
      /** Seen while the Round ran, and absent from what it settled with. */
      readonly withheld?: boolean;
    }
  | {
      readonly kind: "command";
      readonly key: string;
      readonly chunk: ReplCommandChunk;
    };

/** Elements whose children's text reaches their own output unchanged and in order. */
const IN_PLACE = new Set(["All", "Spawn", "Dir", "Loop", "Each", "If", "Else", "Switch", "Case"]);

/** Unobserved elements whose content is rendered where they stand. */
const UNOBSERVED_IN_PLACE = new Set(["PrintErrors"]);

interface Step {
  readonly key: string;
  readonly parent: string | undefined;
  readonly at: number;
  readonly order: number;
  readonly name: string | undefined;
  readonly settled: boolean;
  readonly failed: boolean;
  readonly rendered: string | undefined;
  readonly position: Readonly<SourcePosition> | undefined;
}

type Piece =
  | Exclude<ReplOutputPart, { kind: "text" }>
  | {
      kind: "text";
      key: string;
      text: string;
    };

/**
 * The parts of a Round's Output, in the order a reader reads them.
 *
 * `text` is what the root has emitted, and `passages` where command text lies
 * in it. With no observed steps and no command text, the whole text is one
 * part under `base`, as it always reads.
 */
export function outputParts(request: {
  readonly text: string;
  readonly passages?: readonly TerminalPassage[];
  readonly base: string;
  readonly steps: ReplLifecycleReading | undefined;
  readonly chunks: readonly ReplCommandChunk[];
  /** Whether the Round has settled, so nothing more will be emitted. */
  readonly settled: boolean;
  /** The elements written in the root's source, or none where it could not be read. */
  readonly elements: readonly SourceElement[] | undefined;
}): readonly ReplOutputPart[] {
  const { text, base } = request;
  const steps = stepsOf(request.steps);
  const withholds = keeping(request.elements, steps);
  const known = new Set(steps.map((one) => one.key));
  const commands = commandParts(request.chunks, known);
  const children = new Map<string | undefined, Step[]>();
  for (const one of steps) {
    const siblings = children.get(one.parent) ?? [];
    siblings.push(one);
    children.set(one.parent, siblings);
  }
  const parts: ReplOutputPart[] = [];
  const slice = (from: number, to: number, key = from === 0 ? base : `${base}@${from}`) => {
    if (to > from) {
      parts.push({
        kind: "text",
        key,
        text: text.slice(from, to),
        passages: within(request.passages, from, to),
      });
    }
  };
  const top = children.get(undefined) ?? [];
  let cursor = 0;
  top.forEach((step, index) => {
    const at = Math.min(Math.max(step.at, cursor), text.length);
    slice(cursor, at);
    cursor = at;
    const end = Math.max(cursor, Math.min(top[index + 1]?.at ?? text.length, text.length));
    // Text the root has not emitted yet is shown only for the step it is still
    // waiting on, and only where that step appends its parts in place.
    const pending = end === cursor && !request.settled && index === top.length - 1 && inPlace(step);
    for (const piece of compose(step, children, commands, withholds, true, false)) {
      if (piece.kind === "command") {
        parts.push(piece);
        continue;
      }
      const found = text.indexOf(piece.text, cursor);
      if (found >= 0 && found + piece.text.length <= end) {
        slice(cursor, found);
        slice(found, found + piece.text.length, piece.key);
        cursor = found + piece.text.length;
      } else if (step.failed) {
        parts.push({ ...piece, withheld: true });
      } else if (pending) {
        parts.push(piece);
      }
    }
  });
  slice(cursor, text.length);
  parts.push(...(commands.get(undefined) ?? []));
  return parts;
}

/**
 * What one step contributes, before its parent's text is known.
 *
 * A settled part's text is its own rendered text, with its children's pieces
 * found in it; at the top that text is the root's.
 */
function compose(
  step: Step,
  children: ReadonlyMap<string | undefined, readonly Step[]>,
  commands: ReadonlyMap<string | undefined, readonly Piece[]>,
  withholds: (step: Step) => boolean,
  top: boolean,
  kept: boolean,
): readonly Piece[] {
  const hidden = kept || withholds(step);
  const own = commands.get(step.key) ?? [];
  const inner = (children.get(step.key) ?? []).flatMap((child) =>
    compose(child, children, commands, withholds, false, hidden),
  );
  const pieces = [...own, ...inner];
  if (hidden) {
    return pieces.filter((piece) => piece.kind === "command");
  }
  if (step.settled && step.rendered !== undefined) {
    // At the top, the root's own text is what the pieces are found in.
    return top ? pieces : fitted(pieces, step.rendered, step.key);
  }
  if (inPlace(step)) {
    return pieces;
  }
  return pieces.filter((piece) => piece.kind === "command");
}

function inPlace(step: Step): boolean {
  return step.name !== undefined && IN_PLACE.has(step.name);
}

/**
 * Whether a step is written inside an element of the root's source that keeps
 * its content, such as a `<Let>` capture.
 *
 * The root's steps are the ones observed with no parent, so their file is the
 * root's; a step written in any other file is a component's, and only its own
 * observed calls stand between it and the root.
 */
function keeping(
  elements: readonly SourceElement[] | undefined,
  steps: readonly Step[],
): (step: Step) => boolean {
  if (elements === undefined) {
    // Where a capture stands is unknown, so any step could be inside one.
    return () => true;
  }
  const root = steps.find((one) => one.parent === undefined)?.position?.path;
  const ranges = elements.flatMap((one) =>
    one.closing === undefined || IN_PLACE.has(one.name) || UNOBSERVED_IN_PLACE.has(one.name)
      ? []
      : [{ from: one.opening.end, to: one.closing.start }],
  );
  return (step) => {
    const position = step.position;
    return (
      position !== undefined &&
      position.path === root &&
      ranges.some(({ from, to }) => from <= position.offset && position.offset < to)
    );
  };
}

/**
 * Pieces placed in the text their parent rendered.
 *
 * Each piece of text is found in order; what lies between is the parent's own,
 * and a command stays after the text found before it. A piece the parent did
 * not render is not there to show.
 */
function fitted(pieces: readonly Piece[], text: string, key: string): readonly Piece[] {
  const placed: Piece[] = [];
  let cursor = 0;
  const own = (from: number, to: number) => {
    if (to > from) {
      placed.push({
        kind: "text",
        key: `output:step:${key}@${from}`,
        text: text.slice(from, to),
      });
    }
  };
  for (const piece of pieces) {
    if (piece.kind === "command") {
      placed.push(piece);
      continue;
    }
    const found = text.indexOf(piece.text, cursor);
    if (found >= 0) {
      own(cursor, found);
      placed.push(piece);
      cursor = found + piece.text.length;
    }
  }
  own(cursor, text.length);
  return placed;
}

/** Each command's text, its channels merged where they follow one another. */
function commandParts(
  chunks: readonly ReplCommandChunk[],
  known: ReadonlySet<string>,
): ReadonlyMap<string | undefined, readonly Piece[]> {
  const merged = new Map<string | undefined, ReplCommandChunk[]>();
  for (const chunk of chunks) {
    const owner =
      chunk.command !== undefined && known.has(chunk.command) ? chunk.command : undefined;
    const held = merged.get(owner) ?? [];
    const last = held[held.length - 1];
    if (last !== undefined && last.channel === chunk.channel) {
      held[held.length - 1] = { ...last, text: last.text + chunk.text };
    } else {
      held.push(chunk);
    }
    merged.set(owner, held);
  }
  return new Map(
    [...merged].map(([owner, held]) => [
      owner,
      held.map((chunk, index) => ({
        kind: "command" as const,
        key: `${commandLinesOf(owner ?? "entry")}${index}`,
        chunk,
      })),
    ]),
  );
}

function stepsOf(reading: ReplLifecycleReading | undefined): readonly Step[] {
  if (reading === undefined) {
    return [];
  }
  const calls = reading.occurrences.map((one) => ({
    key: one.key,
    parent: one.parent,
    at: one.at ?? 0,
    order: orderOf(one.key),
    name: one.name,
    settled: one.phase === "settled",
    failed: one.phase === "failed",
    rendered: one.rendered,
    position: one.position,
  }));
  const runs = (reading.blocks ?? []).flatMap((one) =>
    one.key === undefined
      ? []
      : [
          {
            key: one.key,
            parent: one.parent,
            at: one.at ?? 0,
            order: orderOf(one.key),
            name: undefined,
            settled: one.phase === "settled",
            failed: one.phase === "failed",
            rendered: undefined,
            position: one.position,
          },
        ],
  );
  return [...calls, ...runs].sort((a, b) => a.order - b.order);
}

/** Where a key stands among this entry's calls and runs: the count it was issued with. */
function orderOf(key: string): number {
  return Number(key.slice(key.lastIndexOf("#") + 1));
}

function within(
  passages: readonly TerminalPassage[] | undefined,
  from: number,
  to: number,
): readonly TerminalPassage[] {
  return (passages ?? []).flatMap(({ start, end }) =>
    end <= from || start >= to
      ? []
      : [{ start: Math.max(start, from) - from, end: Math.min(end, to) - from }],
  );
}

/**
 * The innermost steps still running: each a call or block run with no running
 * step beneath it, so a container counts only while nothing inside it runs.
 */
export function runningSteps(reading: ReplLifecycleReading): readonly string[] {
  const running = [
    ...reading.occurrences.flatMap((one) =>
      one.phase === "enter" || one.phase === "active" || one.phase === "exit"
        ? [{ key: one.key, parent: one.parent }]
        : [],
    ),
    ...(reading.blocks ?? []).flatMap((one) =>
      one.phase === "active" && one.key !== undefined ? [{ key: one.key, parent: one.parent }] : [],
    ),
  ];
  const parents = new Set(running.map((one) => one.parent));
  return running.filter((one) => !parents.has(one.key)).map((one) => one.key);
}

/** The row-key prefix of the lines a step's commands wrote. */
export function commandLinesOf(step: string): string {
  return `command:${step}:`;
}
