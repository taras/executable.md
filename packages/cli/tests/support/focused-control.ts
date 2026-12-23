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
 * surface, so neither is mistaken for focus. An author marker keeps its own
 * surface inside a focused row, so the label runs through it.
 *
 * A form's text field keeps its fill and says it holds focus with its caret
 * instead, so it is read from its edge once a caret is drawn after one.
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
    let label: { column: number; text: string; highlighted: boolean } | undefined;
    const close = (): void => {
      if (label?.highlighted === true && label.text.trim() !== "") {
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
      if (!underlined) {
        close();
        continue;
      }
      label ??= { column, text: "", highlighted: false };
      label.text += cell;
      label.highlighted ||= surface === REPL_PALETTE.highlightSurface;
    }
    close();
    const edge = line.indexOf("▎");
    if (
      edge >= 0 &&
      line.some((_, at) => at > edge && drawn(row, at).surface === REPL_PALETTE.focus)
    ) {
      found.push({ row, column: edge, text: line.slice(edge).join("").trimEnd() });
    }
  }
  return found;
}

/** Whether this screen draws focus on a control whose label starts with this text. */
export function focusedOn(screen: TerminalScreen | undefined, label: string): boolean {
  return screen?.focused().some((one) => one.text.trimStart().startsWith(label)) === true;
}
