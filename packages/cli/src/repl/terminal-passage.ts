/**
 * One Round Output terminal passage, read the way a terminal shows it.
 *
 * The passage goes into a fresh `libghostty-vt` terminal of its own, freed once
 * it is read. The module imports nothing and no callback is registered, so
 * nothing a capture holds can reach the host terminal, the clipboard or another
 * passage. Ghostty's formatter
 * writes the terminal back as VT text without soft wraps, and that text is
 * decoded here as data into logical lines of styled runs; it is never forwarded.
 *
 * A passage over a limit, one the engine refuses and formatter output outside
 * the grammar below all come back as an error saying why, and the caller shows
 * the passage by the ordinary Output rules.
 */

import { Buffer } from "node:buffer";
import { Err, Ok } from "effection";
import type { Result } from "effection";
import { ghosttyVtBase64 } from "../../generated/ghostty-vt.ts";

/** A colour as the capture wrote it: a palette index, or 24 bits. */
export type TerminalColour = { readonly index: number } | { readonly rgb: number };

/** What a run of terminal text is drawn with. Concealed text stays readable. */
export interface TerminalStyle {
  readonly fg?: TerminalColour;
  readonly bg?: TerminalColour;
  readonly bold?: true;
  readonly faint?: true;
  readonly italic?: true;
  readonly underline?: true;
  readonly inverse?: true;
  readonly struck?: true;
}

export interface TerminalRun {
  readonly text: string;
  readonly style: TerminalStyle;
}

/** What the terminal holds between two line breaks. */
export type TerminalLine = readonly TerminalRun[];

/** Why a passage is shown by the ordinary Output rules instead. */
export class TerminalPassageError extends Error {
  override readonly name = "TerminalPassageError";
}

const UNSUPPORTED = "it uses an unsupported terminal feature";

const ROWS = 24;
/** The width a terminal opens at, and the most a longer line widens it to. */
const COLUMNS = 120;
const WIDEST = 1000;
const TAB_CELLS = 8;
const INPUT_BYTES = 1024 * 1024;
/** The most history a passage may leave at the opening width. */
const RETAINED_ROWS = 70_000;
/** Cells a passage may hold, on screen and in history. Each takes eight bytes. */
const CELLS = (RETAINED_ROWS + ROWS) * COLUMNS;
/**
 * More cells than one engine page holds. The engine discards history by the page
 * once it is this far over, so a passage that lost any still holds too much.
 */
const PAGE_CELLS = 50_000;
const OUTPUT_BYTES = 16 * 1024 * 1024;
/** The most memory an engine kept for the next passage may have grown to. */
const KEPT_BYTES = 16 * 1024 * 1024;

// Values from libghostty-vt 1.1.0's terminal.h and formatter.h.
const SCROLLBACK_MAX_BYTES = 28;
const SCROLLBACK_MAX_LINES = 29;
const MODE_DEFAULT = 34;
const WIDTH = 1;
const SCROLLBACK_ROWS = 15;
const LINEFEED_MODE = 0x8000 | 20;
const FORMATTER_EMIT = 1;
const FORMATTER_UNWRAP = 2;
const FORMATTER_EXTRAS = 5;
const EMIT_VT = 1;
const UNLIMITED = 0xffff_ffff;

/** Read one passage. Its own text is never changed. */
export function projectTerminalPassage(text: string): Result<readonly TerminalLine[]> {
  const bytes = new TextEncoder().encode(text);
  const breaks = text.split("\n").length - 1;
  if (bytes.length > INPUT_BYTES || breaks > RETAINED_ROWS) {
    return Err(new TerminalPassageError("it is too long"));
  }
  const columns = columnsFor(text, breaks);
  if (columns === undefined) {
    return Err(new TerminalPassageError("it is too long"));
  }
  let formatted: string;
  try {
    formatted = formattedByGhostty(bytes, columns);
  } catch (error) {
    return Err(
      error instanceof TerminalPassageError
        ? error
        : new TerminalPassageError("the terminal engine stopped", { cause: error }),
    );
  }
  const lines = decodeFormatted(formatted, columns);
  return lines === undefined ? Err(new TerminalPassageError(UNSUPPORTED)) : Ok(lines);
}

/**
 * Wide enough that a carriage return finds the start of a long line and its tabs
 * find their stops, which a soft wrap would hide from them, or nothing where that
 * many cells do not fit the engine. Other text may wrap, since the formatter
 * joins it again, and is given its whole width only where that fits.
 */
function columnsFor(text: string, breaks: number): number | undefined {
  let needed = COLUMNS;
  let wanted = COLUMNS;
  let cells = 0;
  for (const line of text.split("\n")) {
    const parts = line.split("\r");
    const last = parts.findLastIndex((part) => part !== "");
    for (const [at, part] of parts.entries()) {
      // Text written after a return needs all of the line before it; a tab needs
      // the cells up to the character it places.
      const held = at < last ? part : part.slice(0, part.lastIndexOf("\t") + 2);
      needed = Math.max(needed, mostCells(held));
      const whole = mostCells(part);
      wanted = Math.max(wanted, part.length * 2, whole);
      cells += whole;
    }
  }
  if (needed > WIDEST) {
    return undefined;
  }
  const widest = Math.min(WIDEST, wanted);
  // Lines longer than the widest terminal take more rows than they have breaks.
  if ((breaks + ROWS) * widest + cells <= CELLS) {
    return widest;
  }
  return (breaks + ROWS) * needed <= CELLS ? needed : undefined;
}

/** The most cells a line reaches with each tab at its stop. */
function mostCells(line: string): number {
  let cells = 0;
  for (let at = 0; at < line.length; at += 1) {
    const unit = line.charCodeAt(at);
    if (unit === 0x09) {
      cells += TAB_CELLS - (cells % TAB_CELLS);
    } else {
      // Only a character outside ASCII can be wide.
      cells += unit < 0x80 ? 1 : 2;
    }
  }
  return cells;
}

interface Engine {
  readonly memory: WebAssembly.Memory;
  readonly call: (name: string, ...args: number[]) => number;
}

let compiled: WebAssembly.Module | undefined;
/** An engine that freed everything the passage before allocated in it. */
let idle: Engine | undefined;

function ghostty(): Engine {
  compiled ??= new WebAssembly.Module(Buffer.from(ghosttyVtBase64, "base64"));
  const { exports } = new WebAssembly.Instance(compiled);
  const { memory } = exports;
  if (!(memory instanceof WebAssembly.Memory)) {
    throw new Error("the Ghostty module exports no memory");
  }
  return {
    memory,
    call(name, ...args) {
      const operation = exports[name];
      if (typeof operation !== "function") {
        throw new Error(`the Ghostty module exports no ${name}`);
      }
      const answer: unknown = operation(...args);
      return typeof answer === "number" ? answer >>> 0 : 0;
    },
  };
}

function formattedByGhostty(bytes: Uint8Array, columns: number): string {
  const engine = idle ?? ghostty();
  // Taken until it has freed everything: one that stopped part way is in no
  // known state, and is left to the collector whole.
  idle = undefined;
  const frees: (() => void)[] = [];
  const formatted = formattedIn(engine, bytes, columns, frees);
  for (const free of frees.reverse()) {
    free();
  }
  // Memory never shrinks, so one large passage would hold its size for good.
  if (engine.memory.buffer.byteLength <= KEPT_BYTES) {
    idle = engine;
  }
  if (formatted === undefined) {
    throw new TerminalPassageError("it is too long");
  }
  return formatted;
}

/** The formatter's text, or nothing for a passage over a limit. */
function formattedIn(
  { memory, call }: Engine,
  bytes: Uint8Array,
  columns: number,
  frees: (() => void)[],
): string | undefined {
  const allocated = (length: number): number => {
    const at = call("ghostty_wasm_alloc", length);
    if (at === 0) {
      throw new Error("the Ghostty module has no memory left");
    }
    frees.push(() => call("ghostty_wasm_free", at, length));
    return at;
  };
  const checked = (name: string, ...args: number[]): void => {
    const status = call(name, ...args);
    if (status !== 0) {
      throw new Error(`${name} answered ${status}`);
    }
  };
  // Two result slots, then one value slot. Memory moves as it grows, so every
  // access looks it up again.
  const slot = allocated(16);
  const value = slot + 8;
  const read = (at: number): number => new DataView(memory.buffer).getUint32(at, true);
  const set = (operation: string, handle: number, option: number, to: number): void => {
    new DataView(memory.buffer).setUint32(value, to, true);
    checked(operation, handle, option, value);
  };

  checked("ghostty_terminal_new", 0, slot, columns, ROWS);
  const terminal = read(slot);
  frees.push(() => call("ghostty_terminal_free", terminal));
  set("ghostty_terminal_set", terminal, SCROLLBACK_MAX_BYTES, UNLIMITED);
  const retained = Math.floor(CELLS / columns) - ROWS;
  const page = Math.floor(PAGE_CELLS / columns);
  set("ghostty_terminal_set", terminal, SCROLLBACK_MAX_LINES, retained + page);
  // A bare line feed starts a line, as a terminal's own output processing has it.
  set("ghostty_terminal_set", terminal, MODE_DEFAULT, LINEFEED_MODE | (1 << 16));
  if (bytes.length > 0) {
    const input = allocated(bytes.length);
    new Uint8Array(memory.buffer, input, bytes.length).set(bytes);
    call("ghostty_terminal_vt_write", terminal, input, bytes.length);
  }
  // A passage can ask for 80 or 132 columns, where these rows are another budget
  // and joining wrapped rows again would hide that some were discarded.
  checked("ghostty_terminal_get", terminal, WIDTH, value);
  if (new DataView(memory.buffer).getUint16(value, true) !== columns) {
    throw new TerminalPassageError(UNSUPPORTED);
  }
  checked("ghostty_terminal_get", terminal, SCROLLBACK_ROWS, value);
  if (read(value) > retained) {
    return undefined;
  }

  checked("ghostty_formatter_terminal_new", 0, slot, terminal);
  const formatter = read(slot);
  frees.push(() => call("ghostty_formatter_free", formatter));
  set("ghostty_formatter_set", formatter, FORMATTER_UNWRAP, 1);
  set("ghostty_formatter_set", formatter, FORMATTER_EXTRAS, 0);
  set("ghostty_formatter_set", formatter, FORMATTER_EMIT, EMIT_VT);
  checked("ghostty_formatter_format_alloc", formatter, 0, slot, slot + 4);
  const written = read(slot);
  const length = read(slot + 4);
  frees.push(() => call("ghostty_free", 0, written, length));
  return length > OUTPUT_BYTES
    ? undefined
    : new TextDecoder("utf-8", { fatal: true }).decode(
        new Uint8Array(memory.buffer, written, length),
      );
}

/**
 * Everything the formatter writes: line breaks, SGR, cells it erased in the
 * current background, cells it skipped, the ends of a hyperlink, and text.
 */
const FORMATTED =
  // oxlint-disable-next-line no-control-regex -- the formatter's own grammar
  /\r?\n|\x1b\[([0-9:;]*)m|\x1b\[([0-9]+)X\x1b\[([0-9]+)C|\x1b\[([0-9]+)C|\x1b\]8;[^\x00-\x1f\x7f-\x9f]*\x1b\\|[^\x00-\x1f\x7f-\x9f]+/uy;

const PLAIN: TerminalStyle = Object.freeze({});

/** Read the formatter's text as data, or nothing where it holds anything else. */
export function decodeFormatted(
  output: string,
  columns: number,
): readonly TerminalLine[] | undefined {
  const lines: TerminalLine[] = [];
  let line: TerminalRun[] = [];
  let style = PLAIN;
  // Erased cells at the end of a line hold no text, and are left out.
  let erased: TerminalRun[] = [];
  const append = (run: TerminalRun): void => {
    for (const one of erased) {
      line.push(one);
    }
    erased = [];
    line.push(run);
  };
  const cells = (count: string): string | undefined =>
    Number(count) <= columns ? " ".repeat(Number(count)) : undefined;
  FORMATTED.lastIndex = 0;
  while (FORMATTED.lastIndex < output.length) {
    const token = FORMATTED.exec(output);
    if (token === null) {
      return undefined;
    }
    const [text, attributes, erasing, passing, skipping] = token;
    if (text.endsWith("\n")) {
      lines.push(Object.freeze(line));
      line = [];
      erased = [];
    } else if (attributes !== undefined) {
      const next = styledBy(style, attributes);
      if (next === undefined) {
        return undefined;
      }
      style = next;
    } else if (erasing !== undefined) {
      const blank = erasing === passing ? cells(erasing) : undefined;
      if (blank === undefined) {
        return undefined;
      }
      erased.push({ text: blank, style: style.bg === undefined ? PLAIN : { bg: style.bg } });
    } else if (skipping !== undefined) {
      const blank = cells(skipping);
      if (blank === undefined) {
        return undefined;
      }
      append({ text: blank, style: PLAIN });
    } else if (!text.startsWith("\x1b")) {
      append({ text, style });
    }
  }
  lines.push(Object.freeze(line));
  return Object.freeze(lines);
}

/** A style after one SGR sequence, or nothing for one the formatter never writes. */
function styledBy(current: TerminalStyle, attributes: string): TerminalStyle | undefined {
  const codes = attributes.split(";");
  let style = current;
  for (let at = 0; at < codes.length; at += 1) {
    switch (codes[at]) {
      case "":
      case "0":
        style = PLAIN;
        break;
      case "1":
        style = { ...style, bold: true };
        break;
      case "2":
        style = { ...style, faint: true };
        break;
      case "3":
        style = { ...style, italic: true };
        break;
      case "4":
      case "4:2":
      case "4:3":
      case "4:4":
      case "4:5":
        style = { ...style, underline: true };
        break;
      case "7":
        style = { ...style, inverse: true };
        break;
      case "9":
        style = { ...style, struck: true };
        break;
      case "5":
      case "8":
      case "53":
        // Blinking, concealing and overlining are not drawn.
        break;
      case "38":
      case "48":
      case "58": {
        const colour = colourOf(codes.slice(at + 1));
        if (colour === undefined) {
          return undefined;
        }
        if (codes[at] === "38") {
          style = { ...style, fg: colour };
        } else if (codes[at] === "48") {
          style = { ...style, bg: colour };
        }
        at += "index" in colour ? 2 : 4;
        break;
      }
      default:
        return undefined;
    }
  }
  return style;
}

function colourOf([kind, ...rest]: readonly string[]): TerminalColour | undefined {
  const count = kind === "5" ? 1 : kind === "2" ? 3 : 0;
  const written = rest.slice(0, count);
  const values = written.map(Number);
  if (
    count === 0 ||
    values.length !== count ||
    // `Number` reads an empty parameter as zero.
    !written.every((one) => /^[0-9]+$/.test(one)) ||
    !values.every((one) => one <= 255)
  ) {
    return undefined;
  }
  return count === 1
    ? { index: values[0] ?? 0 }
    : { rgb: values.reduce((colour, one) => colour * 256 + one, 0) };
}
