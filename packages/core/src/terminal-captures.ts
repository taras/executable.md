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
 * The record is kept beside the segments and never on them, for the reason
 * `exact-source.ts` gives. It opens only for the execution's own exact-source
 * record, which only core holds, and it ends with the scope that made it. An
 * execution nobody observes keeps none, and expands exactly as it always has.
 */

import { createContext } from "effection";
import type { Context, Operation } from "effection";
import type { ExactSource } from "./output/exact-source.ts";
import type { Emission } from "./render.ts";
import { renderSegment } from "./render.ts";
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
 * recorded result, and each is handed frozen data of its own.
 */
export interface TerminalPassageObserver {
  /**
   * One chunk exactly as `DocumentExecution.output` is about to carry it. Every
   * chunk is reported, in order, whether or not it holds a passage.
   */
  live?(chunk: TerminalPassages): void;
  /** The rendered text the root result is about to record. */
  settled?(output: TerminalPassages): void;
}

const NONE: readonly TerminalPassage[] = Object.freeze([]);

/** A whole line of direct references and the whitespace around them. */
const CAPTURE_LINE = /^\s*(?:\{[a-zA-Z_$][\w$]*\.(?:stdout|stderr)\}\s*)+$/;
const REFERENCE = /\{([a-zA-Z_$][\w$]*)\.(stdout|stderr)\}/g;
/** A code span, which CommonMark lets run across the lines of one paragraph. */
const CODE_SPAN = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;

interface ShellResult {
  readonly stdout: string;
  readonly stderr: string;
}

/** One stretch of authored text, before and after Markdown healing. */
export interface AuthoredText {
  readonly authored: string;
  readonly healed: string;
  /** Whether the stretch starts and ends at the edge of an authored line. */
  readonly starts: boolean;
  readonly ends: boolean;
}

export class TerminalCaptures {
  readonly #observers: readonly TerminalPassageObserver[];
  readonly #results = new WeakMap<object, ShellResult>();
  readonly #passages = new WeakMap<Segment, readonly TerminalPassage[]>();
  /** Text whose first line starts a line of its own, and whose last one ends one. */
  readonly #starting = new WeakSet<Segment>();
  readonly #ending = new WeakSet<Segment>();
  #announced: TerminalPassages | undefined;

  constructor(observers: readonly TerminalPassageObserver[]) {
    this.#observers = observers;
  }

  /** Remember the exact object a bound shell result was published as. */
  bound(result: ShellResult): void {
    this.#results.set(result, { stdout: result.stdout, stderr: result.stderr });
  }

  /**
   * Record where lines start and end in the body of one `<Output>`.
   *
   * The body's own edges do. So do those of an element written with its tags on
   * lines of their own, which a scan leaves as a body ending in a line break.
   */
  body(segments: readonly Segment[]): void {
    const [first] = segments;
    const last = segments.at(-1);
    if (first !== undefined && last !== undefined) {
      this.#starting.add(first);
      this.#ending.add(last);
    }
    this.#nested(segments);
  }

  #nested(segments: readonly Segment[]): void {
    for (const one of segments) {
      if (one.type !== "component") {
        continue;
      }
      const last = one.children.at(-1);
      if (one.lineEnd !== undefined && last?.type === "text" && last.content.endsWith("\n")) {
        this.body(one.children);
      } else {
        this.#nested(one.children);
      }
    }
  }

  /** Whether the text at `index` starts and ends at the edge of an authored line. */
  edges(segments: readonly Segment[], index: number): { starts: boolean; ends: boolean } {
    const text = segments[index]!;
    const before = segments[index - 1];
    const after = segments[index + 1];
    return {
      starts:
        this.#starting.has(text) ||
        before?.type === "codeBlock" ||
        (before?.type === "component" && before.lineEnd !== undefined),
      ends: this.#ending.has(text) || after?.type === "codeBlock",
    };
  }

  /**
   * Substitute one stretch of text and say where its capture lines went.
   *
   * `substitute` stays the one authority on the text: when working line by line
   * would give anything else, its own answer stands and there is no passage.
   */
  substituted(
    text: AuthoredText,
    bindings: Record<string, unknown>,
    substitute: (text: string) => string,
  ): TerminalPassages {
    const whole = substitute(text.healed);
    const passages: TerminalPassage[] = [];
    const written = text.authored.split("\n");
    const lines = text.healed.split("\n");
    let content = "";
    let prose: string[] = [];
    let at = 0;
    const flush = () => {
      if (prose.length > 0) {
        content += substitute(prose.join(""));
        prose = [];
      }
    };
    const spans = text.healed.includes("`") ? [...text.healed.matchAll(CODE_SPAN)] : [];
    for (const [index, line] of lines.entries()) {
      const last = index === lines.length - 1;
      const from = at;
      at += line.length + 1;
      const eligible =
        line === written[index] &&
        (index > 0 || text.starts) &&
        (!last || text.ends) &&
        this.#captured(line, bindings) &&
        !spans.some(
          (span) => span.index < from + line.length && from < span.index + span[0].length,
        );
      if (!eligible) {
        prose.push(last ? line : `${line}\n`);
        continue;
      }
      flush();
      const shown = substitute(line);
      const start = content.length + (line.length - line.trimStart().length);
      const end = content.length + shown.length - (line.length - line.trimEnd().length);
      if (end > start) {
        passages.push(Object.freeze({ start, end }));
      }
      content += shown;
      if (!last) {
        prose.push("\n");
      }
    }
    flush();
    return passages.length === 0 || content !== whole
      ? { text: whole, passages: NONE }
      : { text: whole, passages };
  }

  #captured(line: string, bindings: Record<string, unknown>): boolean {
    if (!CAPTURE_LINE.test(line)) {
      return false;
    }
    return [...line.matchAll(REFERENCE)].every(([, name = "", channel]) => {
      // `{meta.…}` and `{props.…}` are read from the document, never from a binding.
      if (name === "meta" || name === "props" || !Object.hasOwn(bindings, name)) {
        return false;
      }
      const value = bindings[name];
      if (value === null || typeof value !== "object") {
        return false;
      }
      const held = this.#results.get(value);
      const field = channel === "stdout" ? "stdout" : "stderr";
      // A document that assigned over the field put its own string there.
      return held !== undefined && Reflect.get(value, field) === held[field];
    });
  }

  /** Attach passages to the segment expansion produced from them. */
  mark(segment: Segment, passages: readonly TerminalPassage[]): void {
    if (passages.length > 0) {
      this.#passages.set(segment, Object.freeze([...passages]));
    }
  }

  /** The passages of segments rendered one after another. */
  rendered(segments: readonly Segment[]): readonly TerminalPassage[] {
    const passages: TerminalPassage[] = [];
    let at = 0;
    for (const segment of segments) {
      passages.push(...shifted(this.#passages.get(segment) ?? NONE, at));
      at += renderSegment(segment).length;
    }
    return passages;
  }

  /** Say what the next output call carries, or that it is over. */
  announce(emission: Emission | undefined, passages: readonly TerminalPassage[] = NONE): void {
    this.#announced = emission === undefined ? undefined : { text: emission.text, passages };
  }

  /**
   * Report one chunk as it leaves, following its passages through the filters.
   *
   * What middleware changed keeps no coordinates. What protected-input display
   * changed keeps those of every passage it left alone.
   */
  live(
    received: string,
    sent: string,
    display: ((text: string) => string | undefined) | undefined,
  ) {
    const announced = this.#announced;
    const passages =
      announced === undefined || announced.text !== received
        ? NONE
        : followed(received, sent, announced.passages, display);
    this.#announced = undefined;
    this.#report("live", sent, passages);
  }

  /** Report the text a root result records, as its display will show it. */
  settled(
    text: string,
    passages: readonly TerminalPassage[],
    display: ((text: string) => string | undefined) | undefined,
  ): void {
    const shown = display?.(text) ?? text;
    this.#report("settled", shown, followed(text, shown, passages, display));
  }

  #report(kind: "live" | "settled", text: string, passages: readonly TerminalPassage[]): void {
    for (const observer of this.#observers) {
      observer[kind]?.(Object.freeze({ text, passages: Object.freeze([...passages]) }));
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
  return passages.map(({ start, end }) => Object.freeze({ start: start + by, end: end + by }));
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
      kept.push(Object.freeze({ start: joined.length, end: joined.length + shown.length }));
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
