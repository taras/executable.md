import { REPL_PALETTE } from "../../src/repl/presentation-style.ts";
import type { TerminalScreen } from "./terminal-screen.ts";

/** One stretch of a row the screen draws as the control holding focus. */
export interface FocusedLabel {
  readonly row: number;
  /** The first column of the label. */
  readonly column: number;
  readonly text: string;
}

/**
 * Every label drawn as the control holding focus.
 *
 * Read from the drawn cells, the way a person reads it: the highlight surface
 * under a label that is bold and underlined. A selected label shares the surface
 * without the underline, and a written link shares the underline without the
 * surface, so neither is mistaken for focus.
 */
export function focusedLabels(
  cells: readonly (readonly string[])[],
  drawn: (
    row: number,
    column: number,
  ) => { readonly surface: number | undefined; readonly underlined: boolean },
): readonly FocusedLabel[] {
  const found: FocusedLabel[] = [];
  for (const [row, line] of cells.entries()) {
    let label: { column: number; text: string } | undefined;
    const close = (): void => {
      if (label !== undefined && label.text.trim() !== "") {
        found.push({ row, column: label.column, text: label.text.trimEnd() });
      }
      label = undefined;
    };
    for (const [column, cell] of line.entries()) {
      // The cell behind a wide glyph holds nothing and belongs to that glyph.
      if (cell === "" && label !== undefined) {
        continue;
      }
      const { surface, underlined } = drawn(row, column);
      if (!underlined || surface !== REPL_PALETTE.highlightSurface) {
        close();
      } else if (label === undefined) {
        label = { column, text: cell };
      } else {
        label.text += cell;
      }
    }
    close();
  }
  return found;
}

/** Whether this screen draws focus on a control whose label starts with this text. */
export function focusedOn(screen: TerminalScreen | undefined, label: string): boolean {
  return screen?.focused().some((one) => one.text.trimStart().startsWith(label)) === true;
}
