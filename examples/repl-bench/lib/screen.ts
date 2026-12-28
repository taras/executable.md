import type { TerminalBackend } from "@termless/core";
import { REPL_PALETTE } from "../../../packages/cli/src/repl/presentation-style.ts";
import { composerInput } from "../../../packages/cli/tests/support/composer-input.ts";
import { focusedLabels } from "../../../packages/cli/tests/support/focused-control.ts";
import type { Point, Region, Size } from "./protocol.ts";

/** A divider across a pane, with or without an open tab's line on it. */
const RULE = /^[─━]+$/;

type Box = { left: number; right: number; top: number; bottom: number };

/** One screen as it is drawn now. With `noColor` the program under test was told to use none. */
export function viewport(backend: TerminalBackend, size: Size, noColor = false) {
  const { totalRows, screenRows } = backend.getScrollback();
  const bufferStart = totalRows - screenRows;
  const styled = Array.from({ length: size.rows }, (_, row) => backend.getRow(bufferStart + row));
  const cells = styled.map((line) =>
    line.map((cell, column) => cell.char || (column > 0 && line[column - 1]?.wide ? "" : " ")),
  );
  function background(row: number, column: number): number | undefined {
    const colour = styled[row]?.[column]?.bg;
    return colour == null ? undefined : (colour.r << 16) | (colour.g << 8) | colour.b;
  }
  function foreground({ row, column }: Point): number | undefined {
    const colour = styled[row]?.[column]?.fg;
    return colour == null ? undefined : (colour.r << 16) | (colour.g << 8) | colour.b;
  }
  const focused = focusedLabels(cells, (row, column) => {
    const underline = styled[row]?.[column]?.underline;
    return {
      surface: background(row, column),
      ink: foreground({ row, column }),
      underlined: underline !== undefined && underline !== false && underline !== "none",
    };
  });
  const full: Box = { left: 0, right: size.columns, top: 0, bottom: size.rows };
  const rows = cells.map((row) => row.join(""));

  function* matches(text: string, box: Box = full): Generator<Point, undefined> {
    for (let row = box.top; row < box.bottom; row++) {
      const line = cells[row] ?? [];
      const visible = line.slice(box.left, box.right);
      const joined = visible.join("");
      let offset = 0;
      for (const [index, cell] of visible.entries()) {
        if (cell !== "" && joined.startsWith(text, offset)) {
          yield { row, column: box.left + index };
        }
        offset += cell.length;
      }
    }
    return undefined;
  }

  /**
   * Whether a session that could not be opened is fully drawn: its heading and
   * the row of actions that is painted last. Progress is not, and neither is a
   * paint that has not reached those actions yet.
   */
  function settledRefusal(): boolean {
    const top = { ...full, bottom: 1 };
    const actions = matches("Show details").next().value;
    return (
      matches("XMD REPL", top).next().value !== undefined &&
      rows.some((row) => row.trim() === "Session could not be opened") &&
      actions !== undefined &&
      (rows[actions.row] ?? "").trimEnd().endsWith("Quit")
    );
  }

  function detailsButton(): boolean {
    const at = matches("XMD REPL", { ...full, bottom: 1 }).next().value;
    const surface = at === undefined ? undefined : background(at.row, at.column);
    return (
      surface === REPL_PALETTE.buttonSurface ||
      surface === REPL_PALETTE.highlightSurface ||
      surface === REPL_PALETTE.focus ||
      (noColor && at !== undefined)
    );
  }

  const history = rows.findIndex((row) => /^ HISTORY\s/.test(row));
  const bodyBottom = history < 0 ? size.rows : history;
  // The bordered input, found from its edge rather than from what it holds.
  const input = composerInput(cells, (row, column) => foreground({ row, column }), bodyBottom);
  const sidebar = rows.slice(0, 4).map(
    (row) =>
      row
        .split("│", 1)[0]
        ?.replace(/‹\s*$/, "")
        .trim() ?? "",
  );
  const transcriptTitle = sidebar.findIndex(
    (heading, index) =>
      /^TRANSCRIPT\b/.test(heading) ||
      /^Sessions\s+Transcript$/.test(heading) ||
      (/^Sessions$/.test(heading) && /^Transcript$/.test(sidebar[index + 1] ?? "")),
  );
  const tabsBottom =
    transcriptTitle +
    (sidebar[transcriptTitle]?.endsWith("Transcript") ||
    /^TRANSCRIPT\b/.test(sidebar[transcriptTitle] ?? "")
      ? 1
      : 2);
  const composer = input && {
    left: input.left,
    right: input.right,
    top: input.top,
    bottom: input.bottom,
  };
  function drawer(title: string): Box | undefined {
    const heading = [...matches(title)].find(
      ({ row, column }) =>
        background(row, column) === REPL_PALETTE.drawerSurface &&
        cells[row - 1]?.[column] === "─" &&
        cells[row - 1]?.[column + 1] === "─",
    );
    if (heading === undefined) {
      return undefined;
    }
    const topBorder = cells[heading.row - 1] ?? [];
    let right = heading.column;
    while (topBorder[right] === "─") {
      right++;
    }
    return { left: heading.column, right, top: heading.row + 1, bottom: bodyBottom };
  }
  const transcriptDivider = cells[transcriptTitle]?.indexOf("│") ?? -1;
  const transcript =
    transcriptTitle < 0
      ? undefined
      : {
          left: 0,
          right: transcriptDivider < 0 ? size.columns : transcriptDivider,
          top: tabsBottom,
          bottom: bodyBottom,
        };

  return {
    text: rows.map((row) => row.trimEnd()).join("\n"),
    matches,
    textAfter: ({ row, column }: Point) => cells[row]?.slice(column).join("").trimEnd(),
    /** Whether the whole screen is drawn, by the control its identity row starts with. */
    get ready(): boolean {
      return (
        detailsButton() ||
        settledRefusal() ||
        // A build from before the button, under comparison with this one.
        (matches("XMD REPL").next().value !== undefined &&
          matches("[exit]").next().value !== undefined)
      );
    },
    /** Whether this cell is inside the label of the control holding focus. */
    holdsFocus: ({ row, column }: Point) =>
      focused.some(
        (label) =>
          label.row === row && column >= label.column && column < label.column + label.text.length,
      ),
    bold: ({ row, column }: Point) => styled[row]?.[column]?.bold === true,
    /** A cell inside the composer's input, for a pointer that wants to reach it. */
    composerCell: input && { row: input.top, column: input.left },
    composerFocused: input?.focused === true,
    readRoundPane() {
      // One pane at a time: the open view is the tab with the line on the row below it.
      const surfaces = rows.findIndex(
        (line, index) =>
          index < 4 &&
          /Sessions\s+Rounds\s+Sidekick/.test(line) &&
          rows[index + 1]?.[line.indexOf("Rounds")] === "━",
      );
      const title = transcriptDivider < 0 ? (surfaces < 0 ? -1 : surfaces + 2) : transcriptTitle;
      const right =
        transcriptDivider < 0 ? size.columns : cells[title]?.indexOf("│", transcriptDivider + 1);
      if (title < 0 || right === undefined || right < 0) {
        return undefined;
      }
      const lines = cells.slice(title, bodyBottom).map((row) =>
        row
          .slice(transcriptDivider + 1, right)
          .join("")
          .trimEnd(),
      );
      // A running Round's activity row, then its actions row.
      const actions = lines.findLastIndex((line) =>
        /^\s*\+ New Round(?:\s+(?:Pause|Resume))?(?:\s+Stop)?\s*$/.test(line),
      );
      const bar = lines.findLastIndex(
        (line, index) => /^\s*[●‖] Round \d+  /.test(line) && (actions < 0 || index < actions),
      );
      // The timeline, and the divider above it.
      const end = size.rows - 1 - (RULE.test(rows[size.rows - 2] ?? "") ? 1 : 0);
      const below = bar >= 0 ? bar : actions >= 0 ? actions : end - title;
      const closingRule = lines.findLastIndex((line, row) => row < below && RULE.test(line));
      const bodyEnd = closingRule >= below - 2 ? closingRule : below;
      let headingHeight = 1;
      while (/^\s*(?:› |● running\s*$|[Cc]ompleted\s*$)/.test(lines[headingHeight] ?? "")) {
        headingHeight++;
      }
      const bodyStart = headingHeight + (RULE.test(lines[headingHeight] ?? "") ? 1 : 0);
      const stacked = lines.findIndex(
        (line, row) => row >= bodyStart && row < bodyEnd && /^\s*Output ─{3,}$/.test(line),
      );
      const splitHeading = lines[bodyStart] ?? "";
      const split = /^\s*Source\s+│\s+Output\s*$/.test(splitHeading)
        ? splitHeading.indexOf("│")
        : -1;
      const readingStart = split < 0 ? bodyStart : bodyStart + 1;
      const body = lines.slice(readingStart, bodyEnd);
      const source =
        stacked >= 0
          ? lines.slice(bodyStart, stacked)
          : split < 0
            ? body
            : body.map((line) => line.slice(0, split).trimEnd());
      const output =
        stacked >= 0
          ? lines.slice(stacked + 1, bodyEnd)
          : split < 0
            ? undefined
            : body.map((line) => line.slice(split + 1).trimEnd());
      const headerBox = {
        left: transcriptDivider + 1,
        right,
        top: title,
        bottom: title + headingHeight,
      };
      const focus = focused.find(
        ({ row, column }) =>
          row >= headerBox.top &&
          row < headerBox.bottom &&
          column >= headerBox.left &&
          column < headerBox.right,
      );
      const control =
        matches("● running", headerBox).next().value ??
        matches("Completed", headerBox).next().value;
      return {
        heading: lines
          .slice(0, headingHeight)
          .join(" ")
          .trim()
          .replace(/\s+Source\s+Output$/, "")
          .replace(/\s+›\s+/g, " › "),
        body: body.join("\n").trimEnd(),
        ...(output !== undefined && {
          source: source.join("\n").trimEnd(),
          output: output.join("\n").trimEnd(),
        }),
        // Without the running time, which no two frames need to agree on.
        bar: bar < 0 ? "" : lines[bar].replace(/\s+\d+[hms][\d hms]*$/, "").trim(),
        actions: actions < 0 ? "" : lines[actions].trim(),
        // Where the pane and its footer rows end, in screen cells: the pane's
        // last column, and the last drawn cell of the activity and action rows.
        right: right - 1,
        ...(bar >= 0 && {
          barEnd: { row: title + bar, column: transcriptDivider + lines[bar].length },
        }),
        ...(actions >= 0 && {
          actionsEnd: { row: title + actions, column: transcriptDivider + lines[actions].length },
        }),
        // The colour of each body row's first angle bracket, which shows its call's state.
        brackets: source.flatMap((line, index) => {
          const column = line.indexOf("<");
          return column < 0
            ? []
            : [
                {
                  line: line.trim(),
                  foreground: foreground({
                    row: title + readingStart + index,
                    column: transcriptDivider + 1 + column,
                  }),
                },
              ];
        }),
        ...(focus && { focus: { row: focus.row, column: focus.column } }),
        ...(control && { control, controlForeground: foreground(control) }),
      };
    },
    readComposer() {
      if (input === undefined) {
        return undefined;
      }
      const { left, right, top, bottom } = input;
      const rows: string[] = [];
      let caret: Point | null = null;
      for (let row = top; row < bottom; row++) {
        rows.push(cells[row].slice(left, right).join("").trimEnd());
        if (caret === null) {
          for (let column = left; column < right; column++) {
            if (background(row, column) === REPL_PALETTE.focus) {
              caret = { row, column };
              break;
            }
          }
        }
      }
      return { top, bottom, rows, caret };
    },
    focusHints(): string[] | undefined {
      const offered = new Set<string>();
      for (const [row, line] of cells.entries()) {
        for (const [column, value] of line.entries()) {
          if (
            /^[1-6]$/.test(value) &&
            (background(row, column) === REPL_PALETTE.focusHint ||
              (noColor &&
                (line.includes("─") ||
                  (value === "2" &&
                    row === size.rows - 3 &&
                    /(?:Pause|Resume) +Stop +$/.test(rows[row]))) &&
                line[column - 1] === " " &&
                line[column + 1] === " "))
          ) {
            offered.add(value);
          }
        }
      }
      if (offered.size > 0) {
        return [...offered].sort();
      }
      return undefined;
    },
    get sidekickAnswerFocused(): boolean {
      const submit = matches("Submit to Sidekick").next().value;
      if (submit === undefined) {
        return false;
      }
      // A Round's form can hold focus beside it, left of the edge this one is drawn along.
      const edge = (cells[submit.row] ?? []).lastIndexOf("┃", submit.column);
      return focused.some((label) => label.column > edge && /^\s*[▎◉○]/.test(label.text));
    },
    box(region?: Region): Box | undefined {
      switch (region) {
        case "sidekick-composer":
          return composer;
        case "transcript":
          return transcript;
        case "history":
          return drawer(" History ");
        default:
          return full;
      }
    },
    sidekickControl(): Point | undefined {
      const header = { ...full, bottom: Math.min(size.rows, 4) };
      // A notice can name the Sidekick in prose, so the narrow tab is read with its neighbours.
      const views = /Sessions\s+Rounds\s+Sidekick/;
      return [...matches("Sidekick", header)].find(
        ({ row }) => row === 2 || views.test(rows[row] ?? ""),
      );
    },
  };
}

export function readyTimeoutMessage(
  frame: ReturnType<typeof viewport>,
  state: { readonly receivedOutput: boolean; readonly altScreen: boolean },
): string | undefined {
  if (!state.receivedOutput) {
    return "Timed out waiting for the REPL screen: no PTY output received";
  }
  if (frame.text.trim() === "") {
    return state.altScreen
      ? "Timed out waiting for the REPL screen: PTY output received (alternate screen active), current screen is blank"
      : "Timed out waiting for the REPL screen: PTY output received, current screen is blank";
  }
  return frame.ready
    ? undefined
    : 'Timed out waiting for the REPL screen: visible screen missing the "XMD REPL" button';
}
