import type { ReplPresentationRole } from "./presentation-style.ts";

export interface ReplCommandChunk {
  readonly channel: "stdout" | "stderr";
  readonly text: string;
}

export interface ReplCommandOutput {
  readonly entry: string;
  readonly chunks: readonly ReplCommandChunk[];
}

export function inertCommandText(text: string): string {
  return text.replace(
    /[\x00-\x09\x0b-\x1f\x7f-\x9f]/g,
    (control) => `\\x${control.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

/**
 * Display text without its SGR sequences, and the style each character took
 * from them. Text no sequence styled carries no styles.
 */
export interface ReplStyledText {
  readonly text: string;
  readonly styles?: Uint8Array;
}

const SEQUENCE = /\x1b\[([0-9;]*)m/g;
/** The same sequence spelled out. A second backslash says the text means the spelling. */
const SPELLED_SEQUENCE = /(?<!\\)\\x1b\[([0-9;]*)m/g;

const BOLD = 1;
const RED = 2;
const GREEN = 4;
const GRAY = 6;

/** Captured text with its SGR sequences read as styles and every other control inert. */
export function styledCommandText(source: string): ReplStyledText {
  const read = takeStyles({ text: source }, SEQUENCE);
  const text = inertCommandText(read.text);
  if (read.styles === undefined || text.length === read.text.length) {
    return { text, styles: read.styles };
  }
  const styles = new Uint8Array(text.length);
  let to = 0;
  for (let at = 0; at < read.text.length; at += 1) {
    const from = to;
    to += inertCommandText(read.text[at]).length;
    styles.fill(read.styles[at], from, to);
  }
  return { text, styles };
}

/** Read the spelled-out sequences too, except those starting where `literal` says. */
export function withSpelledStyles(
  read: ReplStyledText,
  literal: (at: number) => boolean,
): ReplStyledText {
  return takeStyles(read, SPELLED_SEQUENCE, literal);
}

function takeStyles(
  read: ReplStyledText,
  sequence: RegExp,
  literal?: (at: number) => boolean,
): ReplStyledText {
  const found = [...read.text.matchAll(sequence)].filter((one) => !literal?.(one.index));
  if (found.length === 0) {
    return read;
  }
  const styles = new Uint8Array(read.text.length);
  let text = "";
  let from = 0;
  let style = 0;
  const take = (to: number) => {
    for (let at = from; at < to; at += 1) {
      styles[text.length + at - from] = style || (read.styles?.[at] ?? 0);
    }
    text += read.text.slice(from, to);
  };
  for (const one of found) {
    take(one.index);
    style = styleAfter(style, one[1]);
    from = one.index + one[0].length;
  }
  take(read.text.length);
  return { text, styles: styles.subarray(0, text.length) };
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
  const parts = [];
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
