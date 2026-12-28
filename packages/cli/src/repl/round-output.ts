/**
 * A Round's Output in document order, from what this process observed of it.
 *
 * The root emits its text one top-level segment at a time, so the text a step
 * contributes reaches the root only when that step returns. What a reader can
 * be shown earlier is what the step's finished parts rendered at their own
 * sites, and what its commands wrote. Both are placed where the step stands in
 * the root's text: a part's rendered text is found again in what its parent
 * emitted. A command written directly in a `<Spawn>` or at the root stands
 * where that region's text had reached when it began — an offset the execution
 * reports, never a search — and the text it followed, which the execution
 * hands over where it may be shown, is read ahead of it before the region
 * returns. Any other command is kept after the text that preceded it.
 *
 * Only a parent that appends its children's text in place shows that text
 * before it returns. A component's own call can reshape what its body
 * rendered, so a running component shows none of its children's text — only
 * what their commands wrote. Where a step's text goes is the execution's own
 * answer: one bound with `as`, written inside a capture such as `<Let>`, or
 * outside the `<Output>` its body selects renders elsewhere, and neither it nor
 * anything inside it shows its text here. A root that selects an `<Output>`
 * emits only when it returns, so until then its selected steps are read from
 * what they rendered.
 */

import type { ReplCommandChunk } from "./command-output.ts";
import type { ReplLifecycleReading } from "./lifecycle.ts";
import { RESERVED_STRUCTURAL } from "@executablemd/core";
import type { SourcePosition } from "@executablemd/core";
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
    }
  | {
      readonly kind: "band";
      readonly key: string;
      readonly band: ReplOutputBand;
    };

/** A step still running, where its Output stands. */
export interface ReplOutputBand {
  readonly step: string;
  /** The element's name, or `Shell` for a code block, whose command is not checked for disclosure. */
  readonly name: string;
  /** When this process saw the step begin. */
  readonly started?: number;
  /** What the step waits on the person for, if anything. */
  readonly waiting?: "permission" | "answer";
}

/** Elements whose children's text reaches their own output unchanged and in order. */
const IN_PLACE = new Set(["All", "Spawn", "Dir", "Loop", "Each", "If", "Else", "Switch", "Case"]);

/**
 * Whether an element only holds other steps: one of the language's structural
 * constructs, or a fixed folder. Between its steps it is doing nothing of its
 * own, so it is never a running step itself.
 */
function holdsSteps(name: string): boolean {
  return RESERVED_STRUCTURAL.has(name) || name === "Dir";
}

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
  /** Whether what this step renders goes somewhere other than where it is written. */
  readonly elsewhere: boolean;
  /**
   * Whether it is still undecided, while it runs, if what this step renders
   * stands where it is written. Only what the execution told its commands it
   * will keep is shown for it until then.
   */
  readonly selecting: boolean;
  /** For a block run: the region it was written in, and how far into it it began. */
  readonly anchor?: Anchor;
  /** For a block run: the text its region held when it began, where it may be shown. */
  readonly lead?: string;
  /** Present while this step is an innermost running one and bands are shown. */
  readonly band?: ReplOutputBand;
}

/**
 * Where a command began in the text of the region it was written in: a
 * `<Spawn>`'s, by its key, or the root's (`ROOT`), counted from the start of
 * the root's Output.
 */
interface Anchor {
  readonly scope: string;
  readonly at: number;
}

const ROOT = "";

type Piece =
  | (Exclude<ReplOutputPart, { kind: "text" }> & { readonly anchor?: Anchor })
  | {
      kind: "text";
      key: string;
      text: string;
    };

/** A piece without where it was anchored: placed, or handed to a reader. */
function unanchored<T extends Piece>(piece: T): T {
  if (piece.kind === "text" || piece.anchor === undefined) {
    return piece;
  }
  const { anchor: _, ...rest } = piece;
  return rest as T;
}

/** A piece as a reader receives it. */
function part(piece: Piece): ReplOutputPart {
  return unanchored(piece);
}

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
  /** Whether each innermost running step has a band where it stands. */
  readonly bands?: boolean;
}): readonly ReplOutputPart[] {
  const { text, base } = request;
  const steps = stepsOf(request.steps, request.bands === true);
  const known = new Set(steps.map((one) => one.key));
  const regions = regionsOf(steps);
  const commands = commandParts(request.chunks, known);
  const children = new Map<string | undefined, Step[]>();
  for (const one of steps) {
    const siblings = children.get(one.parent) ?? [];
    siblings.push(one);
    children.set(one.parent, siblings);
  }
  const parts: ReplOutputPart[] = [];
  // Until the Round settles, the root's text a command written at the root
  // followed, beyond what the root has emitted, is read where it will stand.
  const whole = request.settled ? text : text + rootLead(steps, text);
  const slice = (from: number, to: number, key = from === 0 ? base : `${base}@${from}`) => {
    if (to > from) {
      parts.push({
        kind: "text",
        key,
        text: whole.slice(from, to),
        passages: within(request.passages, from, to),
      });
    }
  };
  const top = children.get(undefined) ?? [];
  let cursor = 0;
  top.forEach((step, index) => {
    const at = Math.max(cursor, Math.min(step.at, text.length));
    slice(cursor, at);
    cursor = at;
    let pieces = compose(step, children, commands, regions, true, false);
    // A root that selects an `<Output>` emits nothing before it returns, so
    // every step after this one begins where this one did: this step reaches
    // at least as far into the root's text as its own commands stand.
    const reach = Math.max(
      top[index + 1]?.at ?? whole.length,
      ...pieces.flatMap((piece) =>
        piece.kind !== "text" && piece.anchor?.scope === ROOT ? [piece.anchor.at] : [],
      ),
    );
    let end = Math.max(cursor, Math.min(reach, whole.length));
    if (end === cursor && !request.settled) {
      // Nothing the root emitted stands for this step yet: it is still running,
      // or its root selects an `<Output>` and emits only when it returns. What
      // the step has rendered where it stands is read in its place — unless a
      // later command at the root was told the root's text reaches past it,
      // where it is read once, at the next place it stands.
      const preview = compose(step, children, commands, regions, false, false);
      const through = foundThrough(preview, whole, cursor);
      if (through === undefined) {
        parts.push(...preview.map(part));
        return;
      }
      pieces = preview;
      end = through;
    }
    const partial = !request.settled && end > text.length;
    for (const piece of placed(pieces, whole, ROOT, {
      from: cursor,
      to: end,
    })) {
      if (piece.kind === "own") {
        slice(piece.from, piece.to);
      } else if (piece.kind === "found") {
        slice(piece.from, piece.to, piece.piece.key);
      } else if (piece.kind === "lost") {
        if (partial) {
          parts.push(part(piece.piece));
        } else if (step.failed) {
          parts.push({ ...piece.piece, withheld: true } as ReplOutputPart);
        }
      } else {
        parts.push(part(piece.piece));
      }
    }
    cursor = end;
  });
  slice(cursor, whole.length);
  parts.push(...(commands.get(undefined) ?? []).map(part));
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
  regions: ReadonlyMap<string, Region>,
  top: boolean,
  kept: boolean,
): readonly Piece[] {
  const hidden = kept || step.elsewhere || step.selecting;
  const anchor = step.anchor;
  const own = (commands.get(step.key) ?? []).map((piece) =>
    anchor === undefined || piece.kind === "text" ? piece : { ...piece, anchor },
  );
  const inner = (children.get(step.key) ?? []).flatMap((child) =>
    compose(child, children, commands, regions, false, hidden),
  );
  // A running step's band stands below everything it has written so far.
  const band: readonly Piece[] =
    step.band === undefined
      ? []
      : [
          {
            kind: "band",
            key: `band:${step.key}`,
            band: step.band,
            ...(anchor === undefined ? {} : { anchor }),
          },
        ];
  const region = regions.get(step.key);
  if (hidden) {
    const shown = [...own, ...inner, ...band].filter((piece) => piece.kind !== "text");
    // An undecided region that renders in place shows what its commands were
    // told it will keep, and nothing else of it.
    const lead = region?.longest;
    return !kept && !step.elsewhere && !step.settled && inPlace(step) && lead !== undefined
      ? fitted(shown, lead, step.key, true)
      : shown;
  }
  if (step.settled && step.rendered !== undefined) {
    // A call's content is its region only where what it rendered begins with
    // the text each of its commands followed; otherwise its commands are
    // placed as any others are.
    const rendered = step.rendered;
    const holds =
      region !== undefined &&
      (step.name === "Spawn" ||
        (region.complete && region.texts.every((text) => rendered.startsWith(text))));
    const pieces = [...own, ...inner, ...band].map((piece) =>
      holds || piece.kind === "text" || piece.anchor?.scope !== step.key
        ? piece
        : unanchored(piece),
    );
    // At the top, the root's own text is what the pieces are found in. A part
    // that appends its children's text in place leaves a command written in an
    // enclosing region to be placed there.
    if (!holds && (top || (inPlace(step) && pieces.some(anchored)))) {
      return pieces;
    }
    return fitted(pieces, rendered, step.key, false);
  }
  const pieces = [...own, ...inner, ...band];
  if (inPlace(step)) {
    // A running region that renders in place has rendered at least the text
    // its latest command followed, which is read ahead of that command.
    const lead = region?.longest;
    return lead === undefined ? pieces : fitted(pieces, lead, step.key, true);
  }
  return pieces.filter((piece) => piece.kind !== "text");
}

/** What the commands written in one region followed. */
interface Region {
  /** The longest text one of them followed, where any was told. */
  readonly longest?: string;
  readonly texts: readonly string[];
  /** Whether every one of them was told the text it followed. */
  readonly complete: boolean;
}

/** Each region's commands, by the call whose region it is. */
function regionsOf(steps: readonly Step[]): ReadonlyMap<string, Region> {
  const regions = new Map<string, Region>();
  for (const step of steps) {
    const scope = step.anchor?.scope;
    if (scope === undefined || scope === ROOT) {
      continue;
    }
    const held = regions.get(scope) ?? { texts: [], complete: true };
    const text = step.lead;
    regions.set(scope, {
      ...(text !== undefined && text.length >= (held.longest?.length ?? 0)
        ? { longest: text }
        : held.longest === undefined
          ? {}
          : { longest: held.longest }),
      texts: text === undefined ? held.texts : [...held.texts, text],
      complete: held.complete && text !== undefined,
    });
  }
  return regions;
}

function anchored(piece: Piece): boolean {
  return piece.kind !== "text" && piece.anchor !== undefined;
}

/**
 * The root's text a command written at the root followed, past what the root
 * has emitted: the latest such command's, where what was emitted since it
 * began is exactly the start of it.
 */
function rootLead(steps: readonly Step[], text: string): string {
  let lead = "";
  for (const step of steps) {
    if (step.anchor?.scope !== ROOT || step.lead === undefined) {
      continue;
    }
    const start = step.anchor.at - step.lead.length;
    const emitted = text.length - start;
    if (
      emitted >= 0 &&
      emitted <= step.lead.length &&
      text.endsWith(step.lead.slice(0, emitted)) &&
      step.lead.length - emitted >= lead.length
    ) {
      lead = step.lead.slice(emitted);
    }
  }
  return lead;
}

/**
 * Where the last of `pieces`' text ends, each found in order in `text` from
 * `from` on; none when any is not there, or there is none to find.
 */
function foundThrough(pieces: readonly Piece[], text: string, from: number): number | undefined {
  let cursor = from;
  let found = false;
  for (const piece of pieces) {
    if (piece.kind !== "text") {
      continue;
    }
    const at = text.indexOf(piece.text, cursor);
    if (at < 0) {
      return undefined;
    }
    cursor = at + piece.text.length;
    found = true;
  }
  return found ? cursor : undefined;
}

function inPlace(step: Step): boolean {
  return step.name !== undefined && IN_PLACE.has(step.name);
}

/**
 * Pieces placed in the text their parent rendered.
 *
 * Each piece of text is found in order; what lies between is the parent's own.
 * A command written directly in this region stands where its text had reached
 * when it began, and is placed there; any other stays after what was placed
 * before it. A piece the parent did not render is not there to show — unless
 * `partial`, when the text is only what the parent has rendered so far, and
 * the piece follows it.
 */
function fitted(
  pieces: readonly Piece[],
  text: string,
  key: string,
  partial: boolean,
): readonly Piece[] {
  const result: Piece[] = [];
  for (const one of placed(pieces, text, key, { from: 0, to: text.length })) {
    if (one.kind === "own") {
      result.push({
        kind: "text",
        key: `output:step:${key}@${one.from}`,
        text: text.slice(one.from, one.to),
      });
    } else if (one.kind === "found" || one.kind === "kept") {
      result.push(one.piece);
    } else if (partial) {
      result.push(one.piece);
    }
  }
  return result;
}

type Placement =
  /** The region's own text between pieces. */
  | { readonly kind: "own"; readonly from: number; readonly to: number }
  /** A piece of text found in the region's text. */
  | {
      readonly kind: "found";
      readonly piece: Piece & { kind: "text" };
      readonly from: number;
      readonly to: number;
    }
  /** A piece of text the region's text does not hold, after what was placed before it. */
  | { readonly kind: "lost"; readonly piece: Piece & { kind: "text" } }
  /** A command or band, placed. An anchor in this region is spent. */
  | { readonly kind: "kept"; readonly piece: Piece };

/**
 * Where each piece stands in `text[from, to)`, the region `scope`'s.
 *
 * Text is found in order, never before a command that began ahead of it in
 * this region, so the same words written twice are each read where they were
 * written. A command anchored in this region stands at its offset, past any
 * text found around it; any other piece stays after the one before it.
 */
function placed(
  pieces: readonly Piece[],
  text: string,
  scope: string,
  region: { readonly from: number; readonly to: number },
): readonly Placement[] {
  const ranges: { at: number; order: number; placement: Placement }[] = [];
  let cursor = region.from;
  let last = region.from;
  pieces.forEach((piece, order) => {
    if (piece.kind === "text") {
      const found = text.indexOf(piece.text, cursor);
      if (found >= 0 && found + piece.text.length <= region.to) {
        const to = found + piece.text.length;
        ranges.push({ at: found, order, placement: { kind: "found", piece, from: found, to } });
        cursor = to;
        last = to;
      } else {
        ranges.push({ at: last, order, placement: { kind: "lost", piece } });
      }
      return;
    }
    const own = piece.anchor?.scope === scope ? piece.anchor.at : undefined;
    let at = own === undefined ? last : Math.min(Math.max(own, region.from), region.to);
    // A command cannot stand inside text a step rendered whole.
    for (const range of ranges) {
      if (range.placement.kind === "found" && range.at < at && at < range.placement.to) {
        at = range.placement.to;
      }
    }
    if (own !== undefined) {
      cursor = Math.max(cursor, at);
    }
    last = at;
    ranges.push({
      at,
      order,
      placement: { kind: "kept", piece: own === undefined ? piece : unanchored(piece) },
    });
  });
  ranges.sort((a, b) => a.at - b.at || a.order - b.order);
  const out: Placement[] = [];
  let through = region.from;
  for (const { at, placement } of ranges) {
    if (at > through) {
      out.push({ kind: "own", from: through, to: at });
      through = at;
    }
    out.push(placement);
    if (placement.kind === "found") {
      through = Math.max(through, placement.to);
    }
  }
  if (region.to > through) {
    out.push({ kind: "own", from: through, to: region.to });
  }
  return out;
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

function stepsOf(reading: ReplLifecycleReading | undefined, bands: boolean): readonly Step[] {
  if (reading === undefined) {
    return [];
  }
  const running = bands ? runningBands(reading) : new Map<string, ReplOutputBand>();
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
    elsewhere: one.elsewhere === true,
    selecting: one.selecting === true,
    ...(running.has(one.key) ? { band: running.get(one.key) } : {}),
  }));
  const runs = (reading.blocks ?? []).flatMap((one) =>
    one.key === undefined
      ? []
      : [
          {
            ...(one.lead === undefined
              ? {}
              : {
                  // The root's offsets count from the start of its Output; any
                  // other region's from the start of what it renders.
                  anchor: {
                    scope: one.region ?? ROOT,
                    at:
                      one.region === undefined ? (one.at ?? 0) + one.lead.length : one.lead.length,
                  },
                  ...(one.lead.text === undefined ? {} : { lead: one.lead.text }),
                }),
            key: one.key,
            parent: one.parent,
            at: one.at ?? 0,
            order: orderOf(one.key),
            name: undefined,
            settled: one.phase === "settled",
            failed: one.phase === "failed",
            rendered: undefined,
            position: one.position,
            elsewhere: false,
            selecting: false,
            ...(running.has(one.key) ? { band: running.get(one.key) } : {}),
          },
        ],
  );
  return [...calls, ...runs].sort((a, b) => a.order - b.order);
}

/** What a step waits on the person for, the older reason first. */
function waitingOf(reasons: readonly string[]): { readonly waiting?: "permission" | "answer" } {
  for (const reason of reasons) {
    if (reason === "question") {
      return { waiting: "answer" };
    }
    if (reason === "permission") {
      return { waiting: "permission" };
    }
  }
  return {};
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
 * step beneath it. A construct that only holds steps is never one, even
 * between its steps, so the bands, the Round's count and what Output follows
 * all read this one set.
 */
export function runningSteps(reading: ReplLifecycleReading): readonly string[] {
  const running = [
    ...reading.occurrences.flatMap((one) =>
      one.phase === "enter" || one.phase === "active" || one.phase === "exit"
        ? [{ key: one.key, parent: one.parent, holds: holdsSteps(one.name) }]
        : [],
    ),
    ...(reading.blocks ?? []).flatMap((one) =>
      one.phase === "active" && one.key !== undefined
        ? [{ key: one.key, parent: one.parent, holds: false }]
        : [],
    ),
  ];
  const parents = new Set(running.map((one) => one.parent));
  return running.filter((one) => !one.holds && !parents.has(one.key)).map((one) => one.key);
}

/** The bands of a Round's innermost running steps, by step, in the order they started. */
export function runningBands(reading: ReplLifecycleReading): ReadonlyMap<string, ReplOutputBand> {
  const running = new Set(runningSteps(reading));
  const bands = new Map<string, ReplOutputBand>();
  for (const one of reading.occurrences) {
    if (running.has(one.key)) {
      bands.set(one.key, {
        step: one.key,
        name: one.name,
        ...(one.started === undefined ? {} : { started: one.started }),
        ...waitingOf(one.waiting),
      });
    }
  }
  for (const one of reading.blocks ?? []) {
    if (one.key !== undefined && running.has(one.key)) {
      bands.set(one.key, {
        step: one.key,
        name: "Shell",
        ...(one.started === undefined ? {} : { started: one.started }),
      });
    }
  }
  return new Map([...bands].sort(([a], [b]) => orderOf(a) - orderOf(b)));
}

/** The row-key prefix of the lines a step's commands wrote. */
export function commandLinesOf(step: string): string {
  return `command:${step}:`;
}
