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
 * whole edge uses focus ink, muted ink or no colour in monochrome. The
 * Round editor's box has its name above it, over a divider.
 * The lowest such box ending above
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
      if (colour !== undefined && colour !== REPL_PALETTE.focus && colour !== REPL_PALETTE.muted) {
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
  colour: number | undefined,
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

/** Which loop the Sidekick's Loop button says runs, read from its glyph. */
export type LoopState = "default" | "customized";

/** The Loop button's icon for the packaged loop, and for any other. */
export const LOOP = "↻";
export const CUSTOMIZED_LOOP = "✎";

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
 * The Loop button's state in the controls directly above the composer's edge, or
 * none where they draw neither of its icons.
 */
export function loopState(
  cells: readonly (readonly string[])[],
  composer: ComposerInput | undefined,
): LoopState | undefined {
  if (composer === undefined) {
    return undefined;
  }
  let row = controlsTop(cells, composer);
  const iconAt = (at: number) =>
    (cells[at] ?? []).findLastIndex((cell) => cell === LOOP || cell === CUSTOMIZED_LOOP);
  let column = iconAt(row);
  // Controls too wide for one row put the button on the next.
  if (column < composer.left - 1) {
    row += 1;
    column = iconAt(row);
  }
  if (column < composer.left - 1) {
    return undefined;
  }
  return cells[row]?.[column] === LOOP ? "default" : "customized";
}
