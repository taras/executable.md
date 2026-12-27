/**
 * The running REPL as a page a test drives through the terminal and reads from
 * what the terminal shows.
 *
 * Every act is terminal input: keystrokes, and pointer presses at the first
 * cell of a label a person can read. Every reading is the emulator's screen
 * after one write the command completed — captured by middleware this scope
 * installs around the existing `ReplTerminal.write`, which delegates to the
 * real write first and copies the cells only once it returns. A held write
 * suspends inside that delegation and a failed one throws out of it, so
 * neither publishes a reading: holding and failing stay observable exactly as
 * the terminal double already made them.
 *
 * A reading is **not** a frame. The first one is the mode-apply sequence on an
 * empty screen, and a completed write is not a committed frame, so
 * `index` counts writes and proves nothing about frame counts. Keys, focus,
 * region rectangles and window offsets are not here at all: they are not in the
 * bytes, and the tests that own those invariants hold them with explicit
 * renderer and tree handles instead.
 *
 * A control is found by its visible label inside a scope stated from other
 * visible text, or from the Sidekick composer's drawn edge, which is the one
 * place this product marks with colour alone and is read at capture. A locator refuses zero matches and refuses more than one, so a
 * reply that echoes `[send]`, or two panes that both draw it, fails loudly with
 * the rows it saw rather than pressing whichever came first.
 */

import { action, race, sleep } from "effection";
import type { Operation } from "effection";

import { ReplTerminal } from "../../src/repl/terminal.ts";
import type { ReplTerminalSize } from "../../src/repl/terminal.ts";
import { composerInput, loopState } from "./composer-input.ts";
import type { ComposerInput, LoopState } from "./composer-input.ts";
import type { FocusedLabel } from "./focused-control.ts";
import {
  DETACH,
  DETAILS_BUTTON,
  EXIT,
  frameOpened,
  identityQuiet,
  readyForRound,
  roundStatusRow,
} from "./repl-frame.ts";
import { MOUNTED_DEADLINE_MS, useMountedRepl } from "./mounted-repl.ts";
import type { MountedRepl } from "./mounted-repl.ts";

/** One cell of the screen, counted from zero. */
export interface ScreenCell {
  readonly column: number;
  readonly row: number;
}

/**
 * Where a label may be looked for, stated from other visible text.
 *
 * `onRow` is the row some heading or prompt is drawn on, which is where a
 * control beside that heading lives. `after` is the rows below it. `rightOf`
 * is the columns at or right of that text's own first cell — the one bounded
 * layout statement this file makes, and it says only what it says: a label
 * left of that column is not in the scope. It does not state where a pane
 * begins.
 */
export interface ScreenScope {
  readonly onRow?: string;
  readonly after?: string;
  readonly rightOf?: string;
  readonly rightOffset?: number;
  readonly within?: ScreenBounds | DrawnBounds;
}

/** Rows from `top` up to `bottom` and columns from `left` up to `right`, each end exclusive. */
export interface ScreenBounds {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/** Bounds read from what one reading drew, named for a refusal to quote. */
export interface DrawnBounds {
  readonly name: string;
  readonly of: (reading: ScreenReading) => ScreenBounds | undefined;
}

/** The screen after one write the command completed. */
export interface ScreenReading {
  /** How many writes had completed when this was captured, from one. */
  readonly index: number;
  /** The size the terminal had while this was captured. */
  readonly size: ReplTerminalSize;
  readonly rows: readonly string[];
  /** The Sidekick composer's input box, found from its drawn edge, where one is drawn. */
  readonly composer: ComposerInput | undefined;
  /** Whether the Sidekick's loop toggle is drawn on, off, or not at all. */
  readonly loop: LoopState | undefined;
  /** Every label drawn as the control holding focus. */
  readonly focused: readonly FocusedLabel[];
  /** Whether focus is on a control whose label starts with this text. */
  focuses(label: string): boolean;
  /** The label holding focus on this row, counted from the end when negative. */
  focusedAt(row: number): string | undefined;
  /** Whether the header and History show no impediment to submission. */
  readonly admitting: boolean;
  /** Whether a submission would be admitted now, as this Round. */
  readyFor(round: number): boolean;
  shows(text: string): boolean;
  /** How many times the text appears, over every row, counting repeats in one row. */
  occurrences(text: string): number;
  /** The same count inside a scope. */
  found(text: string, scope?: ScreenScope): number;
  /**
   * The first cell of the one match in this scope.
   *
   * Refuses zero matches and refuses more than one, naming the label, the
   * scope and the rows it read.
   */
  locate(text: string, scope?: ScreenScope): ScreenCell;
}

/**
 * Whether the Round pane says a frozen position is being read rather than the head.
 */
export function readsHistoryPosition(one: ScreenReading): boolean {
  return one.rows.some((row) => /(?:^|│) ?Reading history\b/.test(row));
}

/** The row History is drawn on, which is the last one the application draws. */
export const HISTORY_ROW: ScreenScope = {
  within: {
    name: "the History row",
    of: (one) => ({
      top: one.rows.length - 1,
      bottom: one.rows.length,
      left: 0,
      right: one.size.columns,
    }),
  },
};

export type PageKey =
  | "Enter"
  | "Ctrl+G"
  | "1"
  | "4"
  | "7"
  | "Escape"
  | "Tab"
  | "Backtab"
  | "Backspace"
  | "Copy"
  | "Ctrl+Insert"
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Shift+ArrowUp"
  | "Shift+ArrowDown"
  | "Shift+ArrowRight"
  | "Shift+End"
  | "Home"
  | "End"
  | "PageUp"
  | "PageDown"
  | "Alt+ArrowUp"
  | "Alt+ArrowDown"
  | "Alt+ArrowLeft"
  | "Alt+ArrowRight";

const KEYS: Readonly<Record<PageKey, string>> = Object.freeze({
  Enter: "\r",
  "Ctrl+G": "\x07",
  "1": "1",
  "4": "4",
  "7": "7",
  Escape: "\x1b",
  Tab: "\t",
  Backtab: "\x1b[Z",
  Backspace: "\x7f",
  Copy: "\x1b[99;6u",
  "Ctrl+Insert": "\x1b[2;5~",
  ArrowUp: "\x1b[A",
  ArrowDown: "\x1b[B",
  ArrowLeft: "\x1b[D",
  ArrowRight: "\x1b[C",
  "Shift+ArrowUp": "\x1b[1;2A",
  "Shift+ArrowDown": "\x1b[1;2B",
  "Shift+ArrowRight": "\x1b[1;2C",
  "Shift+End": "\x1b[1;2F",
  Home: "\x1b[H",
  End: "\x1b[F",
  PageUp: "\x1b[5~",
  PageDown: "\x1b[6~",
  "Alt+ArrowUp": "\x1b[1;3A",
  "Alt+ArrowDown": "\x1b[1;3B",
  "Alt+ArrowLeft": "\x1b[1;3D",
  "Alt+ArrowRight": "\x1b[1;3C",
});

export interface ReplPage {
  /** The mounted command: its terminal, scripted agent, gates and outcome. */
  readonly repl: MountedRepl;
  /** The latest reading. */
  screen(): ScreenReading;
  /**
   * Wait for a reading this holds of, asking the latest one first.
   *
   * Fails with what the last reading showed when the command ends or the
   * deadline passes first.
   */
  until(what: string, holds: (reading: ScreenReading) => boolean): Operation<ScreenReading>;
  /** Wait for the next captured reading after this index, or fail if the command ends. */
  after(index: number): Operation<void>;
  /** Press and release the pointer at the first cell of this label. Waits for nothing. */
  press(label: string, scope?: ScreenScope): Operation<void>;
  /** Open the details and press their way out. Sends nothing after that press. */
  leave(): Operation<void>;
  /** Press the left mouse button at one cell without releasing. Waits for nothing. */
  pointerDown(at: ScreenCell): Operation<void>;
  /** Move the pointer while holding the left mouse button. Waits for nothing. */
  pointerMove(at: ScreenCell): Operation<void>;
  /** Release the left mouse button at one cell. Waits for nothing. */
  pointerUp(at: ScreenCell): Operation<void>;
  /** Press and release the left mouse button at one cell. Waits for nothing. */
  click(at: ScreenCell): Operation<void>;
  /** Drag the left mouse button from `from` to `to` and release. Waits for nothing. */
  drag(from: ScreenCell, to: ScreenCell, steps?: readonly ScreenCell[]): Operation<void>;
  /** Send one named key. Waits for nothing. */
  key(name: PageKey): Operation<void>;
  /**
   * Send wheel notches at one cell as one input chunk, as a terminal delivers a
   * burst. Waits for nothing.
   */
  wheel(direction: "up" | "down", at: ScreenCell, notches?: number): Operation<void>;
  /** Send text to whatever holds focus. Waits for nothing. */
  type(text: string): Operation<void>;
  /** Resize the terminal and wait for a reading the new size produced. */
  resize(size: ReplTerminalSize): Operation<ScreenReading>;
  /** The latest reading as a refusal reports it. */
  describe(): string;
}

/** Every offset into this row's text where it holds this text, including repeats. */
function offsetsIn(row: string, text: string): number[] {
  const found: number[] = [];
  let at = row.indexOf(text);
  while (at !== -1) {
    found.push(at);
    at = row.indexOf(text, at + 1);
  }
  return found;
}

/**
 * The terminal column each character of this row's text was drawn in.
 *
 * A cell is a column and a character is not: a double-width glyph occupies two
 * columns and the emulator reports the second of them as nothing at all, so a
 * row holding one is shorter as text than it is wide on the screen. Pressing
 * needs the column, and every offset this file resolves goes through here
 * before it becomes one. A grapheme the emulator reports as several characters
 * in one cell maps all of them to that cell.
 */
function columnsOf(cells: readonly string[]): number[] {
  const columns: number[] = [];
  for (const [column, cell] of cells.entries()) {
    for (let index = 0; index < cell.length; index += 1) {
      columns.push(column);
    }
  }
  return columns;
}

/** The one row this text is drawn on, or a refusal naming how many there were. */
function rowOf(rows: readonly string[], text: string, what: string): number {
  const matched = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.includes(text));
  if (matched.length !== 1) {
    throw new Error(
      `${what} needs exactly one row showing ${JSON.stringify(text)} and ${matched.length} ` +
        `were shown. rows=${JSON.stringify(visible(rows))}`,
    );
  }
  return matched[0].index;
}

/** The rows anything is drawn on, trimmed, for a refusal to quote. */
function visible(rows: readonly string[]): string[] {
  return rows.map((row) => row.trim()).filter((row) => row.length > 0);
}

function reading(
  index: number,
  size: ReplTerminalSize,
  cells: string[][],
  composer: ComposerInput | undefined,
  loop: LoopState | undefined,
  focused: readonly FocusedLabel[],
): ScreenReading {
  const rows = cells.map((line) => line.join("").trimEnd());
  const columns = cells.map((line) => columnsOf(line));
  /** The column one offset into a row's text was drawn in. */
  const columnAt = (row: number, offset: number): number => columns[row]?.[offset] ?? offset;
  /** The cells this scope admits: a row range, and a column floor. */
  const bounded = (scope: ScreenScope | undefined, what: string) => {
    const within = scope?.within;
    const box = within !== undefined && "of" in within ? within.of(self) : within;
    if (within !== undefined && box === undefined) {
      throw new Error(
        `${what} needs ${scopeOf(scope)} and none was drawn. rows=${JSON.stringify(visible(rows))}`,
      );
    }
    let from = box?.top ?? 0;
    let to = box?.bottom ?? rows.length;
    let floor = box?.left ?? 0;
    const ceiling = box?.right ?? size.columns;
    if (scope?.onRow !== undefined) {
      const at = rowOf(rows, scope.onRow, what);
      from = Math.max(from, at);
      to = Math.min(to, at + 1);
    }
    if (scope?.after !== undefined) {
      from = Math.max(from, rowOf(rows, scope.after, what) + 1);
    }
    if (scope?.rightOf !== undefined) {
      const at = rowOf(rows, scope.rightOf, what);
      floor = Math.max(
        floor,
        columnAt(at, rows[at].indexOf(scope.rightOf)) + (scope.rightOffset ?? 0),
      );
    }
    return { from, to, floor, ceiling };
  };
  const matches = (text: string, scope: ScreenScope | undefined, what: string): ScreenCell[] => {
    const { from, to, floor, ceiling } = bounded(scope, what);
    const found: ScreenCell[] = [];
    for (let row = from; row < to; row += 1) {
      for (const offset of offsetsIn(rows[row] ?? "", text)) {
        const column = columnAt(row, offset);
        if (column >= floor && columnAt(row, offset + text.length - 1) < ceiling) {
          found.push({ column, row });
        }
      }
    }
    return found;
  };
  const self: ScreenReading = {
    index,
    size,
    rows,
    composer,
    loop,
    focused,
    focuses: (label) => focused.some((one) => one.text.trimStart().startsWith(label)),
    focusedAt: (row) =>
      focused.find((one) => one.row === (row < 0 ? rows.length + row : row))?.text.trim(),
    admitting:
      identityQuiet(rows) && !rows.some(roundStatusRow) && !/\d [●⠋‖]/.test(rows.at(-1) ?? ""),
    readyFor: (round) => readyForRound(rows, round),
    shows: (text) => rows.some((row) => row.includes(text)),
    occurrences: (text) => rows.reduce((count, row) => count + offsetsIn(row, text).length, 0),
    found: (text, scope) => matches(text, scope, `looking for ${JSON.stringify(text)}`).length,
    locate(text, scope) {
      const what = `pressing ${JSON.stringify(text)}`;
      const found = matches(text, scope, what);
      if (found.length !== 1) {
        throw new Error(
          `${JSON.stringify(text)} is shown ${found.length} times in ${scopeOf(scope)} and one ` +
            `was needed${
              found.length === 0
                ? ""
                : ` (at ${found.map((one) => `${one.column},${one.row}`).join("; ")})`
            }. rows=${JSON.stringify(visible(rows))}`,
        );
      }
      return found[0];
    },
  };
  return self;
}

function scopeOf(scope: ScreenScope | undefined): string {
  if (scope === undefined) {
    return "the whole screen";
  }
  const parts = [
    scope.onRow === undefined ? undefined : `the row showing ${JSON.stringify(scope.onRow)}`,
    scope.after === undefined ? undefined : `below ${JSON.stringify(scope.after)}`,
    scope.rightOf === undefined ? undefined : `at or right of ${JSON.stringify(scope.rightOf)}`,
    scope.within === undefined
      ? undefined
      : "of" in scope.within
        ? `inside ${scope.within.name}`
        : `inside ${JSON.stringify(scope.within)}`,
  ].filter((part) => part !== undefined);
  return parts.join(", ");
}

/**
 * Mount the real command and wait for a screen a person could act on.
 *
 * Takes the same options as `useMountedRepl`. The middleware is installed in
 * this scope before the command is spawned, so every write it completes is
 * read; the terminal double feeds the emulator inside that write, so the cells
 * copied here are the ones that write left and nothing later.
 */
export function* useReplPage(
  options: Parameters<typeof useMountedRepl>[0] = {},
): Operation<ReplPage> {
  let latest: ScreenReading | undefined;
  let count = 0;
  const wakers = new Set<() => void>();
  let mounted: MountedRepl | undefined;

  yield* ReplTerminal.around({
    *write([bytes], next) {
      yield* next(bytes);
      const screen = mounted?.terminal.screen;
      if (screen !== undefined) {
        count += 1;
        const cells = screen.cells();
        const ink = (row: number, column: number) => screen.styleAt(column, row).foreground;
        const surface = (row: number, column: number) => screen.styleAt(column, row).background;
        const composer = composerInput(cells, ink, cells.length, surface);
        latest = reading(
          count,
          screen.size,
          cells,
          composer,
          loopState(cells, ink, composer),
          screen.focused(),
        );
        for (const wake of Array.from(wakers)) {
          wake();
        }
      }
    },
  });

  const repl = yield* useMountedRepl(options);
  mounted = repl;

  const captured = (seen: number): Operation<void> =>
    action<void>((resolve) => {
      if (count > seen) {
        resolve();
        return () => {};
      }
      const one = (): void => resolve();
      wakers.add(one);
      return () => {
        wakers.delete(one);
      };
    });
  function* ended(): Operation<void> {
    while (repl.terminal.ending === undefined) {
      yield* repl.terminal.after(repl.terminal.drawn);
    }
  }
  const next = (seen: number): Operation<void> => race([captured(seen), ended()]);

  const describe = (): string => {
    if (latest === undefined) {
      return "no write has completed yet";
    }
    const { columns, rows } = latest.size;
    return `reading ${latest.index} at ${columns}x${rows}, rows ${JSON.stringify(
      visible(latest.rows),
    )}`;
  };

  const screen = (): ScreenReading => {
    if (latest === undefined) {
      throw new Error("the command has completed no write yet");
    }
    return latest;
  };

  function* after(index: number): Operation<void> {
    yield* next(index);
    if (count <= index && repl.terminal.ending !== undefined) {
      throw (
        repl.terminal.ending.failure ??
        new Error(`the command ended before the next reading. ${describe()}`)
      );
    }
  }

  function* until(what: string, holds: (one: ScreenReading) => boolean): Operation<ScreenReading> {
    return yield* race([
      (function* (): Operation<ScreenReading> {
        while (true) {
          const seen = count;
          if (latest !== undefined && holds(latest)) {
            return latest;
          }
          const ending = repl.terminal.ending;
          if (ending !== undefined) {
            throw ending.failure ?? new Error(`the command ended before ${what}. ${describe()}`);
          }
          yield* next(seen);
        }
      })(),
      (function* (): Operation<ScreenReading> {
        yield* sleep(MOUNTED_DEADLINE_MS);
        throw new Error(`${what} was never shown within ${MOUNTED_DEADLINE_MS}ms. ${describe()}`);
      })(),
    ]);
  }

  function* press(label: string, scope?: ScreenScope): Operation<void> {
    const at = screen().locate(label, scope);
    repl.terminal.feed(
      `\x1b[<0;${at.column + 1};${at.row + 1}M\x1b[<0;${at.column + 1};${at.row + 1}m`,
    );
  }

  function* leave(): Operation<void> {
    yield* press(DETAILS_BUTTON);
    const opened = yield* until("the REPL details", (one) => one.shows(EXIT) || one.shows(DETACH));
    yield* press(opened.shows(EXIT) ? EXIT : DETACH);
  }

  function* pointerDown(at: ScreenCell): Operation<void> {
    repl.terminal.feed(`\x1b[<0;${at.column + 1};${at.row + 1}M`);
  }

  function* pointerMove(at: ScreenCell): Operation<void> {
    repl.terminal.feed(`\x1b[<32;${at.column + 1};${at.row + 1}M`);
  }

  function* pointerUp(at: ScreenCell): Operation<void> {
    repl.terminal.feed(`\x1b[<0;${at.column + 1};${at.row + 1}m`);
  }

  function* click(at: ScreenCell): Operation<void> {
    repl.terminal.feed(
      `\x1b[<0;${at.column + 1};${at.row + 1}M\x1b[<0;${at.column + 1};${at.row + 1}m`,
    );
  }

  function* drag(
    from: ScreenCell,
    to: ScreenCell,
    steps: readonly ScreenCell[] = [to],
  ): Operation<void> {
    let bytes = `\x1b[<0;${from.column + 1};${from.row + 1}M`;
    for (const step of steps) {
      bytes += `\x1b[<32;${step.column + 1};${step.row + 1}M`;
    }
    bytes += `\x1b[<0;${to.column + 1};${to.row + 1}m`;
    repl.terminal.feed(bytes);
  }

  function* sendKey(name: PageKey): Operation<void> {
    repl.terminal.feed(KEYS[name]);
  }

  function* wheel(direction: "up" | "down", at: ScreenCell, notches = 1): Operation<void> {
    repl.terminal.feed(
      `\x1b[<${direction === "up" ? 64 : 65};${at.column + 1};${at.row + 1}M`.repeat(notches),
    );
  }

  function* type(text: string): Operation<void> {
    repl.terminal.feed(text);
  }

  function* resize(size: ReplTerminalSize): Operation<ScreenReading> {
    const from = count;
    repl.terminal.resized(size);
    return yield* until(
      `a screen at ${size.columns}x${size.rows}`,
      (one) => one.index > from && one.size.columns === size.columns && one.size.rows === size.rows,
    );
  }

  // A screen a person can act on. Usually that is the workspace; a history
  // that cannot be shown draws the session error page with its own way out; at
  // a terminal below the minimum it is the refusal naming the size, which draws
  // no control at all and is still a screen to act on — grow the window, or
  // press Escape.
  yield* until(
    "a screen a person can act on",
    (one) =>
      frameOpened(one.rows) ||
      one.shows("Session could not be opened") ||
      one.shows("could not be read") ||
      one.shows("needs at least"),
  );

  return {
    repl,
    screen,
    until,
    after,
    press,
    leave,
    pointerDown,
    pointerMove,
    pointerUp,
    click,
    drag,
    key: sendKey,
    wheel,
    type,
    resize,
    describe,
  };
}
