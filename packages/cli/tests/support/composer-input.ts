import { REPL_PALETTE } from "../../src/repl/presentation-style.ts";
import { ROUND_EDITOR } from "./focused-control.ts";

/**
 * The inside of the Sidekick composer's box, and how its edge is drawn.
 *
 * Rows from `top` up to `bottom` and columns from `left` up to `right`, each
 * end exclusive: the cells the value and its placeholder are drawn in.
 */
export interface ComposerInput {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  /** Whether the edge is drawn in the focus colour rather than the muted one. */
  readonly focused: boolean;
}

/**
 * Find the Sidekick composer from the edge the screen draws around it.
 *
 * Layout evidence rather than any text inside the box, so an empty draft, its
 * placeholder and a typed draft are found the same way: a closed box whose
 * whole edge is drawn in the focus colour or the muted one. A drawer's frame uses
 * neither, and the Round editor's box, in the focus colour while it is typed in,
 * has its name above it, over a divider. The lowest such box ending above
 * `bottom` is the composer, which the layout keeps above the footer.
 */
export function composerInput(
  cells: readonly (readonly string[])[],
  edge: (row: number, column: number) => number | undefined,
  bottom = cells.length,
  surface?: (row: number, column: number) => number | undefined,
): ComposerInput | undefined {
  for (let last = bottom - 1; last > 0; last -= 1) {
    const line = cells[last] ?? [];
    // The glyph is read first: asking a cell its colour costs far more than
    // asking what it holds, and only a corner's colour can decide anything.
    for (let left = line.indexOf("└"); left >= 0; left = line.indexOf("└", left + 1)) {
      const colour = edge(last, left);
      if (colour !== REPL_PALETTE.focus && colour !== REPL_PALETTE.muted) {
        continue;
      }
      const found = closedBox(cells, edge, colour, last, left, surface);
      if (found !== undefined) {
        return { ...found, focused: colour === REPL_PALETTE.focus };
      }
    }
  }
  return undefined;
}

function closedBox(
  cells: readonly (readonly string[])[],
  edge: (row: number, column: number) => number | undefined,
  colour: number,
  last: number,
  left: number,
  surface?: (row: number, column: number) => number | undefined,
): Omit<ComposerInput, "focused"> | undefined {
  const drawn = (row: number, column: number, glyph: string): boolean =>
    cells[row]?.[column] === glyph && edge(row, column) === colour;
  let first = last - 1;
  while (first > 0 && drawn(first, left, "│")) {
    first -= 1;
  }
  if (first === last - 1 || !drawn(first, left, "┌")) {
    return undefined;
  }
  let right = left + 1;
  while (drawn(first, right, "─")) {
    right += 1;
  }
  if (right === left + 1 || !drawn(first, right, "┐")) {
    return undefined;
  }
  if ((cells[first - 2] ?? []).slice(left, right).join("").includes(ROUND_EDITOR)) {
    return undefined;
  }
  for (let row = first + 1; row < last; row += 1) {
    if (!drawn(row, right, "│")) {
      return undefined;
    }
  }
  const receiptCovered = (column: number): boolean =>
    surface?.(last, column) === REPL_PALETTE.copyReceiptSurface;
  for (let column = left + 1; column < right; column += 1) {
    if (!drawn(last, column, "─") && !receiptCovered(column)) {
      return undefined;
    }
  }
  if (!drawn(last, right, "┘") && !receiptCovered(right)) {
    return undefined;
  }
  return { top: first + 1, bottom: last, left: left + 1, right };
}

/** An emulated screen that can say what each cell holds and what colour drew it. */
interface ColouredScreen {
  cells(): readonly (readonly string[])[];
  styleAt(
    column: number,
    row: number,
  ): { readonly foreground: number | undefined; readonly background?: number | undefined };
}

/** The composer on a screen, or none where no screen or no composer is drawn. */
export function composerOnScreen(screen: ColouredScreen | undefined): ComposerInput | undefined {
  return screen === undefined
    ? undefined
    : composerInput(
        screen.cells(),
        (row, column) => screen.styleAt(column, row).foreground,
        undefined,
        (row, column) => screen.styleAt(column, row).background,
      );
}

/** Whether the Sidekick's loop toggle is on, read from the ink of its glyph. */
export type LoopState = "pressed" | "released";

/**
 * The first row of the Sidekick's controls, which end directly above the
 * composer's edge.
 *
 * The settings button starts them at the left. Controls too wide for one row put
 * the others on rows of their own below it, with nothing at the left.
 */
export function controlsTop(
  cells: readonly (readonly string[])[],
  composer: ComposerInput,
): number {
  let row = composer.top - 2;
  const starts = (at: number) =>
    (cells[at] ?? [])
      .slice(composer.left - 1, composer.left + 2)
      .some((cell) => cell.trim() !== "");
  while (row > 0 && !starts(row)) {
    row -= 1;
  }
  return row;
}

/**
 * The loop toggle's state in the controls directly above the composer's edge,
 * or none where they draw no `∞` in either of the toggle's inks.
 */
export function loopState(
  cells: readonly (readonly string[])[],
  edge: (row: number, column: number) => number | undefined,
  composer: ComposerInput | undefined,
): LoopState | undefined {
  if (composer === undefined) {
    return undefined;
  }
  let row = controlsTop(cells, composer);
  let column = (cells[row] ?? []).lastIndexOf("∞");
  // Controls too wide for one row put the toggle on the next.
  if (column < composer.left - 1) {
    row += 1;
    column = (cells[row] ?? []).lastIndexOf("∞");
  }
  if (column < composer.left - 1) {
    return undefined;
  }
  const ink = edge(row, column);
  // Focus fills the toggle, and its ink on that fill still tells the two apart.
  return ink === REPL_PALETTE.loopOn || ink === REPL_PALETTE.filledInk
    ? "pressed"
    : ink === REPL_PALETTE.muted || ink === REPL_PALETTE.inactiveAction
      ? "released"
      : undefined;
}
