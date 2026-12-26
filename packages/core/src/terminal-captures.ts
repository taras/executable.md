/**
 * Which stretches of a Round's Output are command text, and where they are.
 *
 * A line of an authored `<Output>` body that holds nothing but direct
 * `{name.stdout}` and `{name.stderr}` references to shell results this
 * execution bound is one passage. The references are recognized in the authored
 * line, before anything is substituted, and against the result objects canonical
 * execution bound itself: a string that merely equals a capture, a value a
 * document computed and a binding inherited from an earlier execution are none
 * of them.
 *
 * Such a line is only a candidate. What surrounds it can still make it part of a
 * list, a code block or an open emphasis, so the rendered Output is read as
 * Markdown, with a stand-in for each candidate, before any becomes a passage.
 *
 * The record is kept beside the segments and never on them, for the reason
 * `exact-source.ts` gives. It opens only for the execution's own exact-source
 * record, which only core holds, and it ends with the scope that made it. An
 * execution nobody observes keeps none, and expands exactly as it always has.
 */

import { createContext } from "effection";
import type { Context, Operation } from "effection";
import { Lexer } from "marked";
import type { ExactSource } from "./output/exact-source.ts";
import { renderSegment } from "./render.ts";
import { INPUT_REPLACEMENT } from "./secrets/input-schema.ts";
import type { Segment } from "./types.ts";

/** One passage, as a half-open range of UTF-16 offsets into the text beside it. */
export interface TerminalPassage {
  readonly start: number;
  readonly end: number;
}

/** Rendered text and the passages in it, in order and never overlapping. */
export interface TerminalPassages {
  readonly text: string;
  readonly passages: readonly TerminalPassage[];
}

/**
 * Observe where command text lies in what an execution renders.
 *
 * Observation only: neither callback changes the text, its delivery or the
 * recorded result, one that throws is ignored, and each is handed frozen data of
 * its own.
 */
export interface TerminalPassageObserver {
  /**
   * One chunk exactly as `DocumentExecution.output` is about to carry it. Every
   * chunk is reported, in order, whether or not it holds a passage.
   */
  live?(chunk: TerminalPassages): void;
  /**
   * The rendered text the root result is about to record.
   *
   * Told before the record is written, so a host can store it beside the result.
   * Chunks may still follow: a failed document's output is delivered once its
   * result is recorded, and protected-input display can hold back a last piece.
   */
  settled?(output: TerminalPassages): void;
}

const NONE: readonly TerminalPassage[] = Object.freeze([]);

/** A whole line of direct references and the whitespace around them. */
const CAPTURE_LINE = /^\s*(?:\{[a-zA-Z_$][\w$]*\.(?:stdout|stderr)\}\s*)+$/;
const REFERENCE = /\{([a-zA-Z_$][\w$]*)\.(stdout|stderr)\}/g;
/** A document or property reference whose name runs on into the next line. */
const SPANNING_REFERENCE = /\{(?:meta|props)\.[^}\n]*\n/;
/** A character Unicode reserves from text, around the number of a passage. */
const STAND_IN = "\uFDD0";
/** The most text around the passages that is read to place them. */
const SURROUNDING = 256 * 1024;
/** The longest paragraph read for inline Markdown, which can cost its square. */
const PARAGRAPH = 4096;
const INLINE_MARKDOWN = /[*_[\]`<~&\\]/;

interface ShellResult {
  readonly name: string;
  readonly stdout: string;
  readonly stderr: string;
}

/** One stretch of authored text, before and after Markdown healing. */
export interface AuthoredText {
  readonly authored: string;
  readonly healed: string;
  /** Whether its first line starts one, and its last is whole without a line break. */
  readonly starts: boolean;
  readonly ends: boolean;
}

export class TerminalCaptures {
  readonly #observers: readonly TerminalPassageObserver[];
  readonly #results = new WeakMap<object, ShellResult>();
  readonly #passages = new WeakMap<Segment, readonly TerminalPassage[]>();
  /** The last text of an `<Output>` body, whose closing tag may share its line. */
  readonly #last = new WeakSet<Segment>();
  #announced: TerminalPassages | undefined;
  #settled: TerminalPassages | undefined;

  constructor(observers: readonly TerminalPassageObserver[]) {
    this.#observers = observers;
  }

  /** Remember the exact object a shell result was bound as, and its name. */
  bound(name: string, result: Omit<ShellResult, "name">): void {
    this.#results.set(result, { name, stdout: result.stdout, stderr: result.stderr });
  }

  /** Record where the body of one `<Output>` ends. */
  body(segments: readonly Segment[]): void {
    const last = segments.at(-1);
    if (last !== undefined) {
      this.#last.add(last);
    }
  }

  /**
   * Whether the text at `index` starts an authored line, and whether its last
   * line is whole without a line break of its own.
   *
   * The first text of a list counts as starting one. Where its opening tag shares
   * a line with other text, the rendered line shows it.
   */
  edges(segments: readonly Segment[], index: number): { starts: boolean; ends: boolean } {
    const before = segments[index - 1];
    return {
      starts:
        before === undefined ||
        before.type === "codeBlock" ||
        (before.type === "component" && before.lineEnd !== undefined),
      ends: this.#last.has(segments[index]!),
    };
  }

  /**
   * Substitute one stretch of text and say where its capture lines went.
   *
   * Every piece is substituted once, because reading a binding can run what a
   * document put there. Pieces join to what the whole would give, since only a
   * {@link SPANNING_REFERENCE} reaches past the end of a line.
   */
  substituted(
    text: AuthoredText,
    bindings: Record<string, unknown>,
    substitute: (text: string) => string,
  ): TerminalPassages {
    const lines = this.#captureLines(text, bindings);
    const passages: TerminalPassage[] = [];
    let content = "";
    let at = 0;
    for (const { start, end } of lines) {
      content += substitute(text.healed.slice(at, start));
      const line = text.healed.slice(start, end);
      const shown = substitute(line);
      const from = content.length + (line.length - line.trimStart().length);
      const to = content.length + shown.length - (line.length - line.trimEnd().length);
      if (to > from) {
        passages.push({ start: from, end: to });
      }
      content += shown;
      at = end;
    }
    return { text: content + substitute(text.healed.slice(at)), passages };
  }

  /** The candidate lines of one stretch, without their line breaks. */
  #captureLines(
    { authored, healed, starts, ends }: AuthoredText,
    bindings: Record<string, unknown>,
  ): TerminalPassage[] {
    const found: TerminalPassage[] = [];
    if (!/\.std(?:out|err)\}/.test(healed) || SPANNING_REFERENCE.test(healed)) {
      return found;
    }
    const unhealed = healed === authored ? healed.length : healedFrom(authored, healed);
    let start = 0;
    while (start < unhealed) {
      const newline = healed.indexOf("\n", start);
      const end = newline === -1 ? healed.length : newline;
      if (
        end <= unhealed &&
        (start > 0 || starts) &&
        (newline !== -1 || ends) &&
        this.#captured(healed.slice(start, end), bindings)
      ) {
        found.push({ start, end });
      }
      start = end + 1;
    }
    return found;
  }

  #captured(line: string, bindings: Record<string, unknown>): boolean {
    if (!CAPTURE_LINE.test(line)) {
      return false;
    }
    return [...line.matchAll(REFERENCE)].every(([, name = "", channel]) => {
      // `{meta.…}` and `{props.…}` are read from the document, never from a binding.
      const value = name === "meta" || name === "props" ? undefined : dataOf(bindings, name);
      if (value === null || typeof value !== "object") {
        return false;
      }
      const held = this.#results.get(value);
      const text = channel === "stdout" ? held?.stdout : held?.stderr;
      return (
        text !== undefined &&
        held?.name === name &&
        // A document that assigned over the field put its own string there.
        dataOf(value, channel ?? "") === text &&
        // Protected-input display rewrote this one, and a replayed run has only
        // the replacement to tell by.
        !text.includes(INPUT_REPLACEMENT)
      );
    });
  }

  /** Attach passages to the segment expansion produced from them. */
  mark(segment: Segment, passages: readonly TerminalPassage[]): void {
    if (passages.length > 0) {
      this.#passages.set(segment, Object.freeze([...passages]));
    }
  }

  /** The passages of segments rendered one after another, where Markdown leaves them. */
  rendered(segments: readonly Segment[]): readonly TerminalPassage[] {
    const candidates: TerminalPassage[] = [];
    let at = 0;
    for (const segment of segments) {
      candidates.push(...shifted(this.#passages.get(segment) ?? NONE, at));
      at += renderSegment(segment).length;
    }
    return candidates.length === 0
      ? NONE
      : standingAlone(segments.map(renderSegment).join(""), candidates);
  }

  /** Run one output call that carries this text. */
  *announced(
    text: string,
    passages: readonly TerminalPassage[],
    output: () => Operation<void>,
  ): Operation<void> {
    this.#announced = { text, passages };
    try {
      yield* output();
    } finally {
      this.#announced = undefined;
    }
  }

  /**
   * Report one chunk as it leaves, following its passages through the filters.
   *
   * `kept` is what protected-input display sent of `received` as it was.
   */
  live(received: string, sent: string, kept: readonly KeptText[]): void {
    const announced = this.#announced;
    const passages =
      announced === undefined
        ? NONE
        : announced.text === received
          ? announced.passages
          : respaced(announced.text, received, announced.passages);
    if (announced !== undefined && passages.length > 0) {
      this.#announced = undefined;
    }
    this.#report(
      "live",
      sent,
      passages.flatMap(({ start, end }) => {
        const within = kept.find((one) => one.start <= start && end <= one.end);
        return within === undefined
          ? []
          : [{ start: start - within.start + within.at, end: end - within.start + within.at }];
      }),
    );
  }

  /** Report the text a root result records, as its display will show it. */
  settled(
    text: string,
    passages: readonly TerminalPassage[],
    display: ((text: string) => string | undefined) | undefined,
  ): void {
    const shown = display?.(text) ?? text;
    this.#settled = { text: shown, passages: followed(text, shown, passages, display) };
    this.#report("settled", shown, this.#settled.passages);
  }

  /** The passages of a recorded output, when this is the one that was reported. */
  recorded(text: string): readonly TerminalPassage[] {
    return this.#settled?.text === text ? this.#settled.passages : NONE;
  }

  #report(kind: "live" | "settled", text: string, passages: readonly TerminalPassage[]): void {
    for (const observer of this.#observers) {
      const observed = passages.map(({ start, end }) => Object.freeze({ start, end }));
      try {
        observer[kind]?.(Object.freeze({ text, passages: Object.freeze(observed) }));
      } catch {
        // An observer decides nothing about the run it watches.
      }
    }
  }
}

/** The passages that lie inside one stretch of the text, in its own offsets. */
export function passagesWithin(
  passages: readonly TerminalPassage[],
  from: number,
  to: number,
): readonly TerminalPassage[] {
  return shifted(
    passages.filter((one) => one.start >= from && one.end <= to),
    -from,
  );
}

function shifted(passages: readonly TerminalPassage[], by: number): readonly TerminalPassage[] {
  return passages.map(({ start, end }) => ({ start: start + by, end: end + by }));
}

/** A property's own value, read without running anything a document put there. */
function dataOf(holder: object, name: string): unknown {
  return Object.getOwnPropertyDescriptor(holder, name)?.value;
}

/**
 * Where healing's effect may begin: the paragraph whose open construct it closed.
 *
 * What it closed there was never finished, so where that construct ends is not
 * something the text says.
 */
function healedFrom(authored: string, healed: string): number {
  let same = 0;
  while (same < authored.length && authored[same] === healed[same]) {
    same += 1;
  }
  let from = 0;
  for (const blank of authored.slice(0, same).matchAll(/\n[ \t\r]*(?=\n)/g)) {
    from = blank.index + blank[0].length;
  }
  return from;
}

/**
 * The candidates Markdown reads as plain lines of a paragraph of their own.
 *
 * Anywhere else — a list, a quote, a table, code, a heading, or between the ends
 * of an emphasis or a link — the line belongs to what surrounds it.
 */
function standingAlone(
  text: string,
  candidates: readonly TerminalPassage[],
): readonly TerminalPassage[] {
  const captured = candidates.reduce((length, { start, end }) => length + end - start, 0);
  if (text.length - captured > SURROUNDING) {
    return NONE;
  }
  let shown = "";
  let at = 0;
  for (const [index, { start, end }] of candidates.entries()) {
    const before = text.slice(at, start);
    if (before.includes(STAND_IN)) {
      return NONE;
    }
    shown += `${before}${STAND_IN}${index}${STAND_IN}`;
    at = end;
  }
  if (text.includes(STAND_IN, at)) {
    return NONE;
  }
  shown += text.slice(at);

  const placed = new Set<string>();
  const lexer = new Lexer();
  for (const block of lexer.blockTokens(shown.replace(/\r\n?/g, "\n"), lexer.tokens)) {
    if (block.type !== "paragraph" || !block.raw.includes(STAND_IN)) {
      continue;
    }
    const plain = !INLINE_MARKDOWN.test(block.raw)
      ? [block.raw]
      : block.raw.length > PARAGRAPH
        ? []
        : lexer
            .inlineTokens(block.raw)
            .flatMap((inline) => (inline.type === "text" ? [inline.raw] : []));
    const lines = new Set(block.raw.split("\n").map((line) => line.trim()));
    for (const [mark] of plain.join("\n").matchAll(/\uFDD0\d+\uFDD0/g)) {
      if (lines.has(mark)) {
        placed.add(mark);
      }
    }
  }
  return candidates.filter(
    ({ start, end }, index) =>
      placed.has(`${STAND_IN}${index}${STAND_IN}`) && /\S/.test(text.slice(start, end)),
  );
}

/** A stretch of received text that was sent as it was, and where it went. */
export interface KeptText {
  readonly start: number;
  readonly end: number;
  readonly at: number;
}

/**
 * The passages of `before` in `after`, where only the space between them moved.
 *
 * Both texts have to hold the same characters in the same order once their
 * whitespace is left out. That places each passage, and it stays one only if its
 * own text, whitespace included, is still there.
 */
function respaced(
  before: string,
  after: string,
  passages: readonly TerminalPassage[],
): readonly TerminalPassage[] {
  if (passages.length === 0) {
    return NONE;
  }
  const kept: TerminalPassage[] = [];
  const texts = passages.values();
  let next = texts.next();
  let from = 0;
  let to = 0;
  while (true) {
    from = inkFrom(before, from);
    to = inkFrom(after, to);
    if (from === before.length || to === after.length) {
      return from === before.length && to === after.length ? kept : NONE;
    }
    if (before[from] !== after[to]) {
      return NONE;
    }
    while (!next.done && next.value.start <= from) {
      const { start, end } = next.value;
      const moved = to - (from - start);
      if (from < end && moved >= 0 && after.startsWith(before.slice(start, end), moved)) {
        kept.push({ start: moved, end: moved + end - start });
      }
      next = texts.next();
    }
    from += 1;
    to += 1;
  }
}

/** The next character that is not whitespace, or the end. */
function inkFrom(text: string, from: number): number {
  let at = from;
  while (at < text.length) {
    const code = text.charCodeAt(at);
    // Printable ASCII is most of any output, and never whitespace.
    if ((code > 32 && code < 127) || !/\s/.test(text[at]!)) {
      break;
    }
    at += 1;
  }
  return at;
}

/**
 * The passages of `before` as they lie in `after`, which `rewrite` made of it.
 *
 * Rewritten piece by piece: the pieces have to join to exactly `after`, or
 * nothing is known about where anything went. A passage whose own text changed
 * is dropped.
 */
function followed(
  before: string,
  after: string,
  passages: readonly TerminalPassage[],
  rewrite: ((text: string) => string | undefined) | undefined,
): readonly TerminalPassage[] {
  if (passages.length === 0 || before === after) {
    return passages;
  }
  const kept: TerminalPassage[] = [];
  let joined = "";
  let at = 0;
  for (const { start, end } of passages) {
    joined += rewrite?.(before.slice(at, start)) ?? "";
    const text = before.slice(start, end);
    const shown = rewrite?.(text) ?? "";
    if (shown === text) {
      kept.push({ start: joined.length, end: joined.length + shown.length });
    }
    joined += shown;
    at = end;
  }
  joined += rewrite?.(before.slice(at)) ?? "";
  return joined === after ? kept : NONE;
}

/**
 * One execution's captures, closed to everything but core.
 *
 * A context resolves by name, so a document can reach this value or put another
 * in its place. It opens only for the exact-source record of the execution it
 * was made for, which core passes by value and a document never holds.
 */
class HeldCaptures {
  readonly #execution: ExactSource;
  readonly #captures: TerminalCaptures;

  constructor(execution: ExactSource, captures: TerminalCaptures) {
    this.#execution = execution;
    this.#captures = captures;
  }

  static open(held: unknown, execution: ExactSource): TerminalCaptures | undefined {
    return held instanceof HeldCaptures && held.#execution === execution
      ? held.#captures
      : undefined;
  }
}

const CurrentCaptures: Context<unknown> = createContext<unknown>("executablemd.terminal-captures");

/** Keep one execution's captures for as long as the calling scope lives. */
export function* provideTerminalCaptures(
  execution: ExactSource,
  captures: TerminalCaptures,
): Operation<void> {
  yield* CurrentCaptures.set(new HeldCaptures(execution, captures));
}

/** The captures of the execution holding this record, where a host observes them. */
export function* terminalCaptures(
  execution: ExactSource | undefined,
): Operation<TerminalCaptures | undefined> {
  return execution === undefined
    ? undefined
    : HeldCaptures.open(yield* CurrentCaptures.get(), execution);
}
