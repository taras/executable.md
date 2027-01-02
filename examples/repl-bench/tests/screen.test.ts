import { describe, it } from "@executablemd/test-support/bdd";
import assert from "node:assert/strict";
import { createXtermBackend } from "@termless/xtermjs";
import { REPL_PALETTE } from "../../../packages/cli/src/repl/presentation-style.ts";
import { readyTimeoutMessage, viewport } from "../lib/screen.ts";

const size = { columns: 72, rows: 20 };
const encoder = new TextEncoder();

function paint(surface: number, text: string): string {
  return `\x1b[48;2;${surface >> 16};${(surface >> 8) & 255};${surface & 255}m${text}\x1b[0m`;
}

function ink(colour: number, text: string): string {
  return `\x1b[38;2;${colour >> 16};${(colour >> 8) & 255};${colour & 255}m${text}\x1b[39m`;
}

/** A label drawn the way the control holding focus is. */
function focusedLabel(text: string): string {
  return paint(REPL_PALETTE.focus, `\x1b[1m${ink(REPL_PALETTE.filledInk, text)}`);
}

/** Three rows of a box drawn with one edge colour, holding this text, at this indent. */
function boxed(edge: number, text: string, indent: number, width: number): string[] {
  const inner = width - 2;
  return [
    " ".repeat(indent) + ink(edge, `┌${"─".repeat(inner)}┐`),
    " ".repeat(indent) + ink(edge, "│") + ` ${text}`.padEnd(inner) + ink(edge, "│"),
    " ".repeat(indent) + ink(edge, `└${"─".repeat(inner)}┘`),
  ];
}

function screenOf(rows: readonly string[]) {
  const backend = createXtermBackend({ cols: size.columns, rows: size.rows });
  backend.feed(encoder.encode(rows.join("\r\n")));
  return { backend, screen: viewport(backend, size) };
}

describe("bench screen", () => {
  it("finds the composer's bordered input whatever it holds, and reads focus from its edge", function* () {
    for (const [edge, held, focused] of [
      [REPL_PALETTE.focus, "Send sidekick a message", true],
      [REPL_PALETTE.focus, "Hello World!", true],
      [REPL_PALETTE.muted, "Hello World!", false],
    ] satisfies readonly (readonly [number, string, boolean])[]) {
      const { backend, screen } = screenOf(["   ↻   Send ", ...boxed(edge, held, 1, 40), "  1 ✓"]);
      try {
        assert.deepEqual(screen.box("sidekick-composer"), {
          top: 2,
          bottom: 3,
          left: 2,
          right: 40,
        });
        assert.equal(screen.composerFocused, focused);
        assert.deepEqual(screen.composerCell, { row: 2, column: 2 });
        assert.deepEqual(
          [...screen.matches(held, screen.box("sidekick-composer"))],
          [{ row: 2, column: 3 }],
        );
      } finally {
        backend.destroy();
      }
    }
  });

  it("does not take another outline or an open frame for the composer", function* () {
    const { backend, screen } = screenOf([
      ...boxed(REPL_PALETTE.chromeEdge, "Executable Markdown", 0, 30),
      ink(REPL_PALETTE.focus, "┌──────┐"),
      ink(REPL_PALETTE.focus, "│") + " open ",
      ink(REPL_PALETTE.focus, "└──────┘"),
      ink(REPL_PALETTE.muted, "└──────┘ a closing edge with nothing above it"),
    ]);
    try {
      assert.equal(screen.box("sidekick-composer"), undefined);
      assert.equal(screen.composerCell, undefined);
      assert.equal(screen.composerFocused, false);
    } finally {
      backend.destroy();
    }
  });

  it("reads the complete focus legend without treating document text as shortcuts", function* () {
    const backend = createXtermBackend({ cols: size.columns, rows: size.rows });
    try {
      backend.feed(encoder.encode("XMD REPL\r\n[1] 1 5 move focus · Esc closes\r\n"));
      assert.equal(viewport(backend, size).focusHints(), undefined);

      const badges = ["1", "2", "3"].map((digit) => paint(REPL_PALETTE.focusHint, ` ${digit} `));
      backend.feed(encoder.encode(badges.join("─") + "\r\n"));
      assert.deepEqual(viewport(backend, size).focusHints(), ["1", "2", "3"]);
    } finally {
      backend.destroy();
    }
  });

  it("is ready on a settled refused opening, not on progress or a partial paint", function* () {
    const page = [
      "  XMD REPL",
      "",
      "        Session could not be opened",
      "",
      "        × The saved Sidekick draft is unreadable.",
      "",
    ];
    const actions = "        Retry    Show details                             Quit";
    for (const [rows, ready] of [
      [[...page, actions], true],
      [page, false],
      [["  XMD REPL", "", "        Opening session                                 1s"], false],
    ] satisfies readonly (readonly [readonly string[], boolean])[]) {
      const { backend, screen } = screenOf(rows);
      try {
        assert.equal(screen.ready, ready, rows.join("\n"));
      } finally {
        backend.destroy();
      }
    }
  });

  it("reads a screen drawn without colour from its text and its underline", function* () {
    const backend = createXtermBackend({ cols: size.columns, rows: size.rows });
    try {
      backend.feed(
        encoder.encode(
          "  XMD REPL   1–6 move focus · Esc closes\r\n [1] \x1b[1;4mRounds\x1b[0m\r\n─ 1 ─ 4 ─\r\n",
        ),
      );
      const screen = viewport(backend, size, true);
      assert.equal(screen.ready, true);
      assert.deepEqual(screen.focusHints(), ["1", "4"]);
      assert.equal(screen.holdsFocus({ row: 1, column: 5 }), true);
      assert.equal(screen.holdsFocus({ row: 1, column: 2 }), false);
      assert.equal(viewport(backend, size).ready, false);
    } finally {
      backend.destroy();
    }
  });

  it("does not take the Round editor's box for the composer", function* () {
    const { backend, screen } = screenOf([
      "   New round draft",
      "─".repeat(42),
      ...boxed(REPL_PALETTE.focus, "<Greeting />", 1, 40),
    ]);
    try {
      assert.equal(screen.box("sidekick-composer"), undefined);
    } finally {
      backend.destroy();
    }
  });

  it("finds the Sidekick tab below a notice that names the Sidekick", function* () {
    const backend = createXtermBackend({ cols: size.columns, rows: size.rows });
    try {
      const identity = paint(REPL_PALETTE.chromeSurface, " XMD REPL".padEnd(size.columns));
      const notice = paint(
        REPL_PALETTE.chromeSurface,
        "! the Sidekick was stopped. Nothing it had already done was undone".padEnd(size.columns),
      );
      backend.feed(encoder.encode(`${identity}\r\n${notice}\r\n`));
      assert.equal(viewport(backend, size).sidekickControl(), undefined);

      const surfaces = paint(REPL_PALETTE.chromeSurface, "     Sessions      Rounds      Sidekick");
      backend.feed(encoder.encode(surfaces));
      assert.deepEqual(viewport(backend, size).sidekickControl(), { row: 2, column: 31 });
    } finally {
      backend.destroy();
    }
  });

  it("finds the Transcript pane beside its fold button, and none once it is folded", function* () {
    const { backend, screen } = screenOf([
      " XMD REPL",
      "",
      " Sessions  Transcript  ‹│  Round 1",
      "───────────━━━━━━━━━━───│─────────",
      "   [A] Parcels           │ Counted",
    ]);
    try {
      assert.deepEqual(screen.box("transcript"), {
        left: 0,
        right: 24,
        top: 3,
        bottom: size.rows,
      });
    } finally {
      backend.destroy();
    }
    const folded = screenOf(["   XMD REPL    ←  →    Transcript", "", "   Round 1  │   SIDEKICK"]);
    try {
      assert.equal(folded.screen.box("transcript"), undefined);
    } finally {
      folded.backend.destroy();
    }
  });

  it("reads the Round pane breadcrumb and body from one frame", function* () {
    const divider = (left: string, middle: string, right: string) =>
      left.padEnd(24) + "│" + middle.padEnd(35) + "│" + right;
    const { backend, screen } = screenOf([
      " XMD REPL",
      divider(" Sessions   Transcript", "Round 1 › Totals", " SIDEKICK"),
      divider("Sales tax", "Merchandise subtotal: $20.00", "unrelated"),
      divider("", "Sales tax: $1.60", ""),
      divider("", "● Round 1  Read cart.md        12s", ""),
      divider("", " + New Round           Pause  Stop", ""),
      " 1 ⠋",
    ]);
    try {
      assert.deepEqual(screen.readRoundPane(), {
        heading: "Round 1 › Totals",
        body: "Merchandise subtotal: $20.00\nSales tax: $1.60",
        bar: "● Round 1  Read cart.md",
        actions: "+ New Round           Pause  Stop",
        // The running time directly above Stop, both one cell inside the pane's last column.
        right: 59,
        barEnd: { row: 4, column: 58 },
        actionsEnd: { row: 5, column: 58 },
        brackets: [],
      });
    } finally {
      backend.destroy();
    }
  });

  it("reads a narrow pinned definition beneath a wrapped heading and above the settled toolbar", function* () {
    const { backend, screen } = screenOf([
      " XMD REPL",
      "    Sessions      Rounds      Sidekick",
      "                  ━━━━━━",
      "   › DemoTotals   " + focusedLabel("› DemoSalesTax"),
      "                                                   " + ink(REPL_PALETTE.focus, "Completed"),
      "",
      "  │  Sales tax: $1.60",
      "  + New Round",
      "   1 ✓",
    ]);
    try {
      const pane = screen.readRoundPane();
      assert.equal(
        pane?.heading,
        "› DemoTotals › DemoSalesTax                                                    Completed",
      );
      assert.equal(pane.body, "\n  │  Sales tax: $1.60");
      assert.deepEqual(pane.focus, { row: 3, column: 18 });
      assert.deepEqual(pane.control, { row: 4, column: 51 });
      assert.equal(pane.controlForeground, REPL_PALETTE.focus);
    } finally {
      backend.destroy();
    }
  });

  it("reads stacked Round Source and Output from the same frame", function* () {
    const rule = "─".repeat(72);
    const { backend, screen } = screenOf([
      " XMD REPL",
      "    Sessions      Rounds      Sidekick",
      "                  ━━━━━━",
      "  Round 1",
      rule,
      "  │  <Output>Parcel counted.</Output>",
      "  Output " + rule.slice(9),
      "  Parcel counted.",
      "  <literal output>",
      rule,
      "",
      "  + New Round",
      rule,
      " 1 ✓",
    ]);
    try {
      const pane = screen.readRoundPane();
      assert.equal(pane?.source, "  │  <Output>Parcel counted.</Output>");
      assert.equal(pane.output, "  Parcel counted.\n  <literal output>");
      assert.deepEqual(
        pane.brackets.map((row) => row.line),
        ["│  <Output>Parcel counted.</Output>"],
      );
    } finally {
      backend.destroy();
    }
  });

  it("classifies startup timeout between silence, blank current screen, and a missing button", function* () {
    const cases: readonly {
      readonly bytes?: string;
      readonly expected: string | undefined;
    }[] = [
      {
        expected: "Timed out waiting for the REPL screen: no PTY output received",
      },
      {
        bytes: "",
        expected: "Timed out waiting for the REPL screen: no PTY output received",
      },
      {
        bytes: "\u001b[?25l",
        expected:
          "Timed out waiting for the REPL screen: PTY output received, current screen is blank",
      },
      {
        bytes: "\u001b[?1049h\u001b[?25l",
        expected:
          "Timed out waiting for the REPL screen: PTY output received (alternate screen active), current screen is blank",
      },
      {
        bytes: "booting\u001b[?1049h",
        expected:
          "Timed out waiting for the REPL screen: PTY output received (alternate screen active), current screen is blank",
      },
      {
        bytes: "\u001b[?1049h XMD REPL\u001b[?1049l",
        expected:
          "Timed out waiting for the REPL screen: PTY output received, current screen is blank",
      },
      {
        bytes: "\u001b[?1049h XMD REPL",
        expected:
          'Timed out waiting for the REPL screen: visible screen missing the "XMD REPL" button',
      },
      {
        bytes: "\u001b[?1049h [exit]",
        expected:
          'Timed out waiting for the REPL screen: visible screen missing the "XMD REPL" button',
      },
      {
        bytes: "\u001b[?1049h Loading workspace...",
        expected:
          'Timed out waiting for the REPL screen: visible screen missing the "XMD REPL" button',
      },
      {
        bytes: `\u001b[?1049h${paint(REPL_PALETTE.buttonSurface, " XMD REPL ")}`,
        expected: undefined,
      },
      {
        bytes: `\u001b[?1049h${paint(REPL_PALETTE.highlightSurface, " XMD REPL ")}`,
        expected: undefined,
      },
      // A build from before the button, held beside this one for comparison.
      {
        bytes: "\u001b[?1049h XMD REPL\r\n[exit]",
        expected: undefined,
      },
    ];

    for (const one of cases) {
      const backend = createXtermBackend({ cols: size.columns, rows: size.rows });
      try {
        const encoded = one.bytes === undefined ? undefined : encoder.encode(one.bytes);
        if (encoded !== undefined) {
          backend.feed(encoded);
        }
        const message = readyTimeoutMessage(viewport(backend, size), {
          receivedOutput: encoded !== undefined && encoded.byteLength > 0,
          altScreen: backend.getMode("altScreen"),
        });
        assert.equal(message, one.expected);
      } finally {
        backend.destroy();
      }
    }
  });
});
