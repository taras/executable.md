/**
 * What the characters of one line *are*, for the two readings this screen shows
 * verbatim: executable Markdown source, and a parsed JSON value.
 *
 * Presentation only. Nothing here validates, evaluates, rejects or rewrites
 * anything: every run it returns concatenates back to exactly the line it was
 * given, so a draft part-way through a tag keeps every character the person
 * typed and an escape inside a string survives being coloured. A stretch this
 * cannot classify reads as ordinary source, which is what unclassified text
 * looks like everywhere else on this screen.
 *
 * It is pure and private to the REPL. No operation, no host Api, no state — a
 * line in, runs out — so what it answers cannot depend on anything but the line.
 *
 * `sourceRuns` classifies one editor line. A complete reading carries open
 * tag and fence state across its logical lines before the pane wraps them.
 *
 * ## JSON is classified from JSON
 *
 * `jsonRuns` is for text this product produced by serializing a value it had
 * already parsed, or for a reading a caller knows is JSON. It is never a guess
 * about whether arbitrary provider or document output happens to look like
 * JSON: prose that begins with a brace is prose.
 */

import { tokenRuns } from "./description.ts";
import type { ReplTokenRun } from "./description.ts";
import type { ReplPresentationRole } from "./presentation-style.ts";

/** Remove blank lines before output while preserving indentation and later lines. */
export function trimLeadingBlankLines(text: string): string {
  return text.replace(/^(?:[^\S\r\n]*\r?\n)+/u, "");
}

/** The first line of actual text, after every leading blank line and space. */
export function firstTextLine(text: string): string {
  const [first = ""] = text.trimStart().split(/\r\n|\r|\n/u, 1);
  return first.trimEnd();
}

/** One stretch of a line, before the runs are joined. */
interface Part {
  readonly text: string;
  readonly token: ReplPresentationRole;
}

/** What a tag and an attribute may be called, anchored at a sticky offset. */
const NAME_AT = /[A-Za-z_][A-Za-z0-9_.:-]*/y;

/** A tag opener at a sticky offset. */
const TAG_OPEN_AT = /<\/?[A-Za-z_]/y;

/** A backtick delimiter run at a sticky offset. */
const BACKTICKS_AT = /`+/y;

/** A heading, as the source writes one. */
const HEADING = /^(\s*)(#{1,6}(?:\s.*)?)$/;

/**
 * One line of executable Markdown source, as the roles its characters carry.
 *
 * A heading is the whole line, because that is what a heading is. Everything
 * else is read as text with tags and references in it: a `<` that no name
 * follows is a less-than sign, which is why the opening delimiter is recognized
 * together with the name after it rather than on its own.
 */
export function sourceRuns(line: string): readonly ReplTokenRun[] {
  return classifySourceLine(line, { tag: false });
}

function classifySourceLine(
  line: string,
  context: { tag: boolean; comment?: boolean },
): readonly ReplTokenRun[] {
  const heading = context.tag || context.comment ? null : HEADING.exec(line);
  if (heading !== null) {
    return tokenRuns([
      { text: heading[1], token: "source" },
      { text: heading[2], token: "source-heading" },
    ]);
  }
  const parts: Part[] = [];
  let at = 0;
  const list = context.tag || context.comment ? null : /^(\s*)([-+*]|\d+[.)])(?=\s)/.exec(line);
  if (list) {
    parts.push({ text: list[1], token: "source" }, { text: list[2], token: "source-heading" });
    at = list[0].length;
  }
  while (at < line.length) {
    if (context.comment) {
      const close = line.indexOf("-->", at);
      const end = close < 0 ? line.length : close + 3;
      parts.push({ text: line.slice(at, end), token: "source-comment" });
      context.comment = close < 0;
      at = end;
      continue;
    }
    if (context.tag) {
      const stepped = withinTag(line, at, parts);
      at = stepped.at;
      context.tag = stepped.tag;
      continue;
    }
    const ch = line.charCodeAt(at);
    if (ch === 0x3c && line.startsWith("<!--", at)) {
      const close = line.indexOf("-->", at + 4);
      const end = close < 0 ? line.length : close + 3;
      parts.push({ text: line.slice(at, end), token: "source-comment" });
      context.comment = close < 0;
      at = end;
      continue;
    }
    if (ch === 0x3c) {
      TAG_OPEN_AT.lastIndex = at;
      if (TAG_OPEN_AT.test(line)) {
        const delimiter = line.charCodeAt(at + 1) === 0x2f ? "</" : "<";
        parts.push({ text: delimiter, token: "xmd-delimiter" });
        at += delimiter.length;
        NAME_AT.lastIndex = at;
        const name = NAME_AT.exec(line);
        if (name !== null) {
          parts.push({ text: name[0], token: "xmd-tag" });
          at += name[0].length;
        }
        context.tag = true;
        continue;
      }
    }
    if (ch === 0x7b) {
      at = reference(line, at, parts);
      continue;
    }
    if (ch === 0x60) {
      BACKTICKS_AT.lastIndex = at;
      const delimiter = BACKTICKS_AT.exec(line)![0];
      const close = line.indexOf(delimiter, at + delimiter.length);
      const end = close < 0 ? line.length : close + delimiter.length;
      parts.push({ text: line.slice(at, end), token: "markdown-code" });
      at = end;
      continue;
    }
    const next = nextOf(line, at + 1, ["<", "{", "`"]);
    parts.push({ text: line.slice(at, next), token: "source" });
    at = next;
  }
  return tokenRuns(parts);
}

/** Highlight a document without parsing or formatting an unfinished draft. */
export function sourceDocumentRuns(lines: readonly string[]): readonly (readonly ReplTokenRun[])[] {
  let state = SOURCE_START;
  return lines.map((line) => {
    const read = sourceLineRuns(line, state);
    state = read.next;
    return read.runs;
  });
}

/** What a line's highlighting takes from the lines above it. */
export interface ReplSourceState {
  readonly tag: boolean;
  /** Inside an HTML comment that a later line closes. */
  readonly comment?: true;
  readonly fence?: { readonly marker: string; readonly length: number };
}

export const SOURCE_START: ReplSourceState = Object.freeze({ tag: false });

/** Highlight one line, and say what the line after it starts from. */
export function sourceLineRuns(
  line: string,
  { tag, comment, fence }: ReplSourceState,
): { readonly runs: readonly ReplTokenRun[]; readonly next: ReplSourceState } {
  const marker = tag || comment ? null : /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
  if (fence === undefined && marker === null) {
    const context: { tag: boolean; comment?: boolean } = { tag, comment };
    const runs = classifySourceLine(line, context);
    return {
      runs,
      next: context.comment ? { tag: context.tag, comment: true } : { tag: context.tag },
    };
  }
  const runs = tokenRuns([{ text: line, token: "markdown-code" }]);
  if (marker === null) {
    return { runs, next: { tag, fence } };
  }
  if (fence === undefined) {
    return { runs, next: { tag, fence: { marker: marker[1][0], length: marker[1].length } } };
  }
  const closes =
    marker[1][0] === fence.marker && marker[1].length >= fence.length && !marker[2].trim();
  return { runs, next: closes ? { tag } : { tag, fence } };
}

/** One step inside a tag: where the next one starts, and whether the tag is still open. */
function withinTag(line: string, at: number, parts: Part[]): { at: number; tag: boolean } {
  const ch = line.charCodeAt(at);
  if (ch === 0x2f && line.charCodeAt(at + 1) === 0x3e) {
    parts.push({ text: "/>", token: "xmd-delimiter" });
    return { at: at + 2, tag: false };
  }
  if (ch === 0x3e) {
    parts.push({ text: ">", token: "xmd-delimiter" });
    return { at: at + 1, tag: false };
  }
  if (ch === 0x22 || ch === 0x27) {
    const quote = line[at];
    let end = at + 1;
    while (end < line.length && line[end] !== quote) {
      end += 1;
    }
    // An unterminated quote ends with the line. A draft is edited one keystroke
    // at a time, and `as="ans` is a thing a person is in the middle of typing.
    const closed = end < line.length ? end + 1 : line.length;
    parts.push({ text: line.slice(at, closed), token: "xmd-value" });
    return { at: closed, tag: true };
  }
  if (ch === 0x7b) {
    return { at: reference(line, at, parts), tag: true };
  }
  if (ch === 0x3d) {
    parts.push({ text: "=", token: "punctuation" });
    return { at: at + 1, tag: true };
  }
  NAME_AT.lastIndex = at;
  const name = NAME_AT.exec(line);
  if (name !== null) {
    parts.push({ text: name[0], token: "xmd-attribute" });
    return { at: at + name[0].length, tag: true };
  }
  parts.push({ text: line[at], token: "source" });
  return { at: at + 1, tag: true };
}

/**
 * One reference, from its opening brace to the brace that closes it.
 *
 * Every brace is a brace and everything between them is what the reference
 * names, at whatever depth: an expression's own braces are part of the
 * expression, and a classifier that tried to tell a reference's outermost pair
 * from the ones inside it would be parsing the expression language.
 */
function reference(line: string, at: number, parts: Part[]): number {
  let depth = 0;
  let end = at;
  while (end < line.length) {
    const character = line[end];
    if (character === "{") {
      depth += 1;
      parts.push({ text: "{", token: "reference-brace" });
      end += 1;
      continue;
    }
    if (character === "}") {
      depth -= 1;
      parts.push({ text: "}", token: "reference-brace" });
      end += 1;
      if (depth <= 0) {
        return end;
      }
      continue;
    }
    const next = Math.max(nextOf(line, end, ["{", "}"]), end + 1);
    parts.push({ text: line.slice(end, next), token: "reference-content" });
    end = next;
  }
  return end;
}

/** Where the first of these characters is from `from`, or the end of the line. */
function nextOf(line: string, from: number, characters: readonly string[]): number {
  let found = line.length;
  for (const character of characters) {
    const at = line.indexOf(character, from);
    if (at >= 0 && at < found) {
      found = at;
    }
  }
  return found;
}

const NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/;
const SPACING = /^[ \t]+/;

/**
 * One line of a JSON value, as the roles its characters carry.
 *
 * A key is a string with a colon after it, which is the only thing that tells
 * the two apart in a serialized object. Escapes are stepped over rather than
 * decoded: what this screen shows is the serialized text, and a backslash is
 * one of its characters.
 */
export function jsonRuns(line: string): readonly ReplTokenRun[] {
  const parts: Part[] = [];
  let at = 0;
  while (at < line.length) {
    const rest = line.slice(at);
    const spacing = SPACING.exec(rest);
    if (spacing !== null) {
      parts.push({ text: spacing[0], token: "source" });
      at += spacing[0].length;
      continue;
    }
    if (rest.startsWith('"')) {
      const end = endOfString(line, at);
      const quoted = line.slice(at, end);
      parts.push({
        text: quoted,
        token: /^\s*:/.test(line.slice(end)) ? "xmd-attribute" : "json-string",
      });
      at = end;
      continue;
    }
    if ("{}[],:".includes(rest[0])) {
      parts.push({ text: rest[0], token: "punctuation" });
      at += 1;
      continue;
    }
    if (rest.startsWith("true") || rest.startsWith("false")) {
      const literal = rest.startsWith("true") ? "true" : "false";
      parts.push({ text: literal, token: "reference-brace" });
      at += literal.length;
      continue;
    }
    if (rest.startsWith("null")) {
      parts.push({ text: "null", token: "json-null" });
      at += 4;
      continue;
    }
    const number = NUMBER.exec(rest);
    if (number !== null) {
      parts.push({ text: number[0], token: "json-number" });
      at += number[0].length;
      continue;
    }
    parts.push({ text: rest[0], token: "source" });
    at += 1;
  }
  return tokenRuns(parts);
}

/** Where one serialized string ends, its closing quote included. */
function endOfString(line: string, at: number): number {
  let end = at + 1;
  while (end < line.length) {
    if (line[end] === "\\") {
      end += 2;
      continue;
    }
    if (line[end] === '"') {
      return end + 1;
    }
    end += 1;
  }
  return line.length;
}
