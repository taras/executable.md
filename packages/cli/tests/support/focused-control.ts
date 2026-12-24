import { REPL_PALETTE } from "../../src/repl/presentation-style.ts";
import type { TerminalScreen } from "./terminal-screen.ts";

/** One stretch of a row the screen draws as the control holding focus. */
export interface FocusedLabel {
  readonly row: number;
  /** The first column of the label. */
  readonly column: number;
  readonly text: string;
}

/** How one cell is drawn, as far as focus is concerned. */
export interface FocusCell {
  readonly surface: number | undefined;
  readonly ink: number | undefined;
  readonly underlined: boolean;
}

const EDGE = "▎";
/** The name above the Round editor's box, with a divider between them. */
export const ROUND_EDITOR = "New round draft";

/** The surfaces a focused row can hold: its own, and those of what is set into it. */
const ROW_SURFACES: ReadonlySet<number | undefined> = new Set([
  REPL_PALETTE.highlightSurface,
  REPL_PALETTE.personChipSurface,
  REPL_PALETTE.roundChipSurface,
  REPL_PALETTE.buttonSurface,
]);

/**
 * Every label drawn as the control holding focus.
 *
 * Read from the drawn cells, the way a person reads it. A button, a tab and a
 * round number are filled with the focus colour. A row starts with an edge in
 * that colour, on the surface a selected row shares. A form's text field has the
 * edge and a caret, and the Round editor has a box in that colour under its name.
 * On a screen with no colour the label is underlined instead.
 */
export function focusedLabels(
  cells: readonly (readonly string[])[],
  drawn: (row: number, column: number) => FocusCell,
): readonly FocusedLabel[] {
  const colourless = cells.every((line, row) =>
    line.every((_, column) => {
      const { surface, ink } = drawn(row, column);
      return surface === undefined && ink === undefined;
    }),
  );
  const found: FocusedLabel[] = [];
  for (const [row, line] of cells.entries()) {
    const labels = colourless
      ? stretches(line, (at) => drawn(row, at).underlined)
      : [
          ...stretches(line, (at) => {
            const { surface, ink } = drawn(row, at);
            return (
              surface === REPL_PALETTE.focus &&
              // The grey one is the loop toggle while it is off.
              (ink === REPL_PALETTE.filledInk || ink === REPL_PALETTE.inactiveAction)
            );
          }),
          ...edged(line, (at) => drawn(row, at)),
          ...editor(line, cells[row + 2] ?? [], (at) => drawn(row + 2, at)),
        ];
    found.push(...labels.map((label) => ({ row, ...label })));
  }
  return found;
}

type Label = Omit<FocusedLabel, "row">;

/** Every run of neighbouring cells drawn one way, without the blanks around it. */
function stretches(line: readonly string[], on: (column: number) => boolean): readonly Label[] {
  const found: Label[] = [];
  for (let at = 0; at < line.length; at++) {
    if (!on(at)) {
      continue;
    }
    const from = at;
    // The cell behind a wide glyph holds nothing and belongs to that glyph.
    while (at < line.length && (on(at) || line[at] === "")) {
      at++;
    }
    found.push(...labelOf(line, from, at));
  }
  return found;
}

function labelOf(line: readonly string[], from: number, to: number): readonly Label[] {
  const first = line.slice(from, to).findIndex((cell) => cell.trim() !== "");
  return first < 0
    ? []
    : [
        {
          column: from + first,
          text: line
            .slice(from + first, to)
            .join("")
            .trimEnd(),
        },
      ];
}

function edged(line: readonly string[], drawn: (column: number) => FocusCell): readonly Label[] {
  return line.flatMap((cell, edge): readonly Label[] => {
    const { ink, surface } = drawn(edge);
    if (cell !== EDGE) {
      return [];
    }
    // The edge of a refused answer stays red while its field holds focus.
    if (surface === REPL_PALETTE.formFieldSurface) {
      return line.some((_, at) => at > edge && drawn(at).surface === REPL_PALETTE.focus)
        ? [{ column: edge, text: line.slice(edge).join("").trimEnd() }]
        : [];
    }
    if (ink !== REPL_PALETTE.focus) {
      return [];
    }
    // The Agent label sits on the conversation surface, before the filled input.
    if (
      surface === REPL_PALETTE.conversationSurface &&
      line.slice(edge + 1, edge + 7).join("") === "Agent "
    ) {
      return labelOf(line, edge + 1, edge + 6);
    }
    let end = edge + 1;
    while (end < line.length && (line[end] === "" || ROW_SURFACES.has(drawn(end).surface))) {
      end++;
    }
    return labelOf(line, edge + 1, end);
  });
}

function editor(
  line: readonly string[],
  below: readonly string[],
  drawn: (column: number) => FocusCell,
): readonly Label[] {
  const column = line.findIndex(
    (_, at) => ROUND_EDITOR === line.slice(at, at + ROUND_EDITOR.length).join(""),
  );
  return column >= 0 &&
    below.some((cell, at) => cell === "┌" && at < column && drawn(at).ink === REPL_PALETTE.focus)
    ? [{ column, text: ROUND_EDITOR }]
    : [];
}

/** Whether this screen draws focus on a control whose label starts with this text. */
export function focusedOn(screen: TerminalScreen | undefined, label: string): boolean {
  return screen?.focused().some((one) => one.text.trimStart().startsWith(label)) === true;
}

/** Whether a tab with this label is open: its line lies directly below the whole label. */
export function openTab(rows: readonly string[], label: string): boolean {
  return rows.some((row, index) => {
    const column = row.indexOf(label);
    return (
      column >= 0 &&
      (rows[index + 1] ?? "").slice(column, column + label.length) === "━".repeat(label.length)
    );
  });
}
