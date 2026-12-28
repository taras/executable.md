import type { ReplLifecycleReading } from "./lifecycle.ts";
import type { ReplPresentationRole } from "./presentation-style.ts";

export interface ReplCommandChunk {
  readonly channel: "stdout" | "stderr";
  readonly text: string;
  /** The block run that wrote it, when a block run did. */
  readonly command?: string;
}

export interface ReplCommandOutput {
  readonly entry: string;
  readonly chunks: readonly ReplCommandChunk[];
  /**
   * Where the entry's steps were when it closed, which places its command text
   * among its rendered text once its live observations are gone.
   */
  readonly lifecycle?: ReplLifecycleReading;
  /**
   * The same text command by command, in the order each command first wrote,
   * its channels merged where they follow one another within that command. A
   * command's chunks keep their identity until that command writes again.
   */
  readonly streams?: readonly ReplCommandChunk[];
}

/** The command text an entry's Output reads: each command's own stream. */
export function commandStreams(output: ReplCommandOutput | undefined): readonly ReplCommandChunk[] {
  return output?.streams ?? output?.chunks ?? [];
}

export function inertCommandText(text: string): string {
  return text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, spelledControl);
}

function spelledControl(control: string): string {
  return `\\x${control.charCodeAt(0).toString(16).padStart(2, "0")}`;
}

/**
 * Display text without its SGR sequences, and the style each character took
 * from them. Text no sequence styled carries no styles.
 */
export interface ReplStyledText {
  readonly text: string;
  readonly styles?: Uint8Array;
}

const SEQUENCE_OR_CONTROL = /\x1b\[([0-9;]*)m|[\x00-\x09\x0b-\x1f\x7f-\x9f]/g;
/** The same sequence spelled out. A second backslash says the text means the spelling. */
const SPELLED_SEQUENCE = /(?<!\\)\\x1b\[([0-9;]*)m/g;

const BOLD = 1;
const RED = 2;
const GREEN = 4;
const GRAY = 6;

/** Where one sequence stood in the display text, and its parameters. */
interface StyleChange {
  readonly at: number;
  readonly parameters: string;
}

/**
 * Captured text with its SGR sequences read as styles and every other control
 * inert.
 *
 * With `examples`, a sequence spelled out as `\x1b[…m` is read as well. It is
 * asked once, with the text the escape bytes were taken out of, and answers
 * which spellings start inside an example and stay as written. The two
 * spellings are one run of styles, in the order they were written.
 */
export function styledCommandText(
  source: string,
  examples?: (text: string) => (at: number) => boolean,
): ReplStyledText {
  let changes: StyleChange[] = [];
  let text = "";
  let from = 0;
  for (const one of source.matchAll(SEQUENCE_OR_CONTROL)) {
    text += source.slice(from, one.index);
    if (one[1] === undefined) {
      text += spelledControl(one[0]);
    } else {
      changes.push({ at: text.length, parameters: one[1] });
    }
    from = one.index + one[0].length;
  }
  text = from === 0 ? source : text + source.slice(from);
  if (examples !== undefined && text.includes("\\x1b[")) {
    const example = examples(text);
    const spelled = [...text.matchAll(SPELLED_SEQUENCE)].filter((one) => !example(one.index));
    if (spelled.length > 0) {
      const merged: StyleChange[] = [];
      let kept = "";
      let removed = 0;
      let next = 0;
      let cursor = 0;
      // A byte sequence written inside a spelling lands where the spelling did.
      const keep = (at: number, parameters: string) =>
        merged.push({ at: Math.max(at - removed, merged.at(-1)?.at ?? 0), parameters });
      for (const one of spelled) {
        for (; next < changes.length && changes[next].at <= one.index; next += 1) {
          keep(changes[next].at, changes[next].parameters);
        }
        kept += text.slice(cursor, one.index);
        keep(one.index, one[1]);
        removed += one[0].length;
        cursor = one.index + one[0].length;
      }
      for (; next < changes.length; next += 1) {
        keep(changes[next].at, changes[next].parameters);
      }
      text = kept + text.slice(cursor);
      changes = merged;
    }
  }
  if (changes.length === 0) {
    return { text };
  }
  const styles = new Uint8Array(text.length);
  let style = 0;
  let at = 0;
  for (const change of changes) {
    styles.fill(style, at, change.at);
    style = styleAfter(style, change.parameters);
    at = change.at;
  }
  styles.fill(style, at);
  return { text, styles };
}

function styleAfter(style: number, parameters: string): number {
  const codes = parameters.split(";").map(Number);
  let bold = style & BOLD;
  let colour = style & ~BOLD;
  for (let at = 0; at < codes.length; at += 1) {
    const code = codes[at];
    if (code === 0) {
      bold = 0;
      colour = 0;
    } else if (code === 1) {
      bold = BOLD;
    } else if (code === 22) {
      bold = 0;
    } else if (code === 38 || code === 48 || code === 58) {
      // An extended colour's own numbers follow it and are not codes.
      if (code === 38) {
        colour = codes[at + 1] === 5 ? paletteColour(codes[at + 2]) : 0;
      }
      at += codes[at + 1] === 5 ? 2 : codes[at + 1] === 2 ? 4 : 0;
    } else if (code === 39) {
      colour = 0;
    } else if (code >= 30 && code <= 37) {
      colour = paletteColour(code - 30);
    } else if (code >= 90 && code <= 97) {
      colour = paletteColour(code - 82);
    }
  }
  return colour | bold;
}

function paletteColour(index: number): number {
  if (index === 1 || index === 9) {
    return RED;
  }
  if (index === 2 || index === 10) {
    return GREEN;
  }
  return index === 8 || (index >= 232 && index <= 255) ? GRAY : 0;
}

/** The role a character of `role` is drawn in once its own style is applied. */
export function styledRole(role: ReplPresentationRole, style: number): ReplPresentationRole {
  const bold = (style & BOLD) !== 0 || role === "markdown-strong" || role === "source-heading";
  switch (style & ~BOLD) {
    case RED:
      return bold ? "failed-strong" : "failed-outcome";
    case GREEN:
      return bold ? "successful-strong" : "successful-outcome";
    case GRAY:
      return bold ? "metadata-strong" : "metadata";
    default:
      return bold && role !== "source-heading" ? "markdown-strong" : role;
  }
}

/** One stretch of the text as parts of one role each. An empty stretch is one empty part. */
export function styledParts(
  { text, styles }: ReplStyledText,
  from: number,
  to: number,
  role: ReplPresentationRole,
): { readonly text: string; readonly token: ReplPresentationRole }[] {
  if (styles === undefined || from === to) {
    return [{ text: text.slice(from, to), token: role }];
  }
  const parts: { readonly text: string; readonly token: ReplPresentationRole }[] = [];
  for (let start = from; start < to; ) {
    let end = start + 1;
    while (end < to && styles[end] === styles[start]) {
      end += 1;
    }
    parts.push({ text: text.slice(start, end), token: styledRole(role, styles[start]) });
    start = end;
  }
  return parts;
}
