/**
 * Acceptance and unit coverage for #1684: drag-to-copy across readable REPL
 * panes, editor selection + explicit Copy, controlled clipboard modes and the
 * transient lower-right `Copied N characters` receipt.
 */

import { EventEmitter } from "node:events";
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { Err, Ok, action, race, sleep, spawn, until, withResolvers } from "effection";
import type { Operation, Result } from "effection";

import { createInput } from "../generated/tty/mod.js";
import {
  type ClipboardChild,
  type ClipboardHost,
  useNodeReplClipboard,
} from "../src/node-repl-clipboard.ts";
import { caretFor, eraseAt, insertAt, selectedText, selectionRange } from "../src/repl/caret.ts";
import {
  COPY_RECEIPT_SECONDS,
  ReplClipboard,
  copyReceiptLabel,
  countGraphemes,
  encodeOsc52,
  type ReplClipboardWrite,
} from "../src/repl/clipboard.ts";
import { ReplClock } from "../src/repl/frame.ts";
import { scanInput } from "../src/repl/input.ts";
import { REPL_PALETTE } from "../src/repl/presentation-style.ts";
import { ReplTerminal } from "../src/repl/terminal.ts";
import { MOUNTED_DEADLINE_MS } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import type {
  ReplPage,
  ScreenBounds,
  ScreenCell,
  ScreenReading,
  ScreenScope,
} from "./support/repl-page.ts";
import {
  BINDINGS,
  COMPOSER_VALUE,
  composerHolds,
  DRAFT,
  draftShows,
  numberFocused,
  pressNumber,
  intoComposer,
  intoDraft,
  RAIL,
  railMark,
  SEND,
  sendMessage,
  sidekickIdle,
  TRAY_CONTROLS,
  typed,
} from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-copy.test.ts";

const WIDE = { columns: 160, rows: 36 };
const NARROW = { columns: 72, rows: 20 };
const ROUND_BAR: ScreenScope = { onRow: "Discard" };
const ENCODER = new TextEncoder();

interface PendingWrite {
  readonly text: string;
  confirm(): void;
  refuse(reason?: string): void;
  requestOnly(): void;
}

interface ControlledClipboard {
  readonly writes: string[];
  readonly pending: PendingWrite[];
  mode: "confirm" | "held" | "refuse" | "request-only";
  refuseReason: string;
  install(): Operation<void>;
  waitForWrites(count: number): Operation<void>;
}

function createControlledClipboard(
  initialMode: ControlledClipboard["mode"] = "confirm",
): ControlledClipboard {
  const writes: string[] = [];
  const pending: PendingWrite[] = [];
  const waiters = new Set<() => void>();
  const notify = (): void => {
    for (const wake of [...waiters]) {
      wake();
    }
  };
  const controller: ControlledClipboard = {
    writes,
    pending,
    mode: initialMode,
    refuseReason: "Clipboard write refused by host.",
    install(): Operation<void> {
      return ReplClipboard.around(
        {
          *write([text]): Operation<Result<ReplClipboardWrite>> {
            writes.push(text);
            if (controller.mode === "confirm") {
              notify();
              return Ok({ kind: "confirmed" });
            }
            if (controller.mode === "refuse") {
              notify();
              return Err(new Error(controller.refuseReason));
            }
            if (controller.mode === "request-only") {
              notify();
              return Ok({ kind: "request-only" });
            }
            const gate = withResolvers<Result<ReplClipboardWrite>>();
            pending.push({
              text,
              confirm(): void {
                gate.resolve(Ok({ kind: "confirmed" }));
              },
              refuse(reason = controller.refuseReason): void {
                gate.resolve(Err(new Error(reason)));
              },
              requestOnly(): void {
                gate.resolve(Ok({ kind: "request-only" }));
              },
            });
            notify();
            return yield* gate.operation;
          },
        },
        { at: "min" },
      );
    },
    waitForWrites(count: number): Operation<void> {
      return race([
        action<void>((resolve) => {
          if (writes.length >= count) {
            resolve();
            return () => {};
          }
          const check = (): void => {
            if (writes.length >= count) {
              waiters.delete(check);
              resolve();
            }
          };
          waiters.add(check);
          return () => {
            waiters.delete(check);
          };
        }),
        (function* (): Operation<void> {
          yield* sleep(MOUNTED_DEADLINE_MS);
          throw new Error(
            `expected ${count} clipboard writes within ${MOUNTED_DEADLINE_MS}ms; saw ${writes.length}`,
          );
        })(),
      ]);
    },
  };
  return controller;
}

interface FixtureClock {
  now(): number;
  advance(seconds: number): void;
  install(): Operation<void>;
}

function createFixtureClock(start = 100): FixtureClock {
  let current = start;
  const timers = new Set<{ readonly target: number; readonly resolve: () => void }>();
  return {
    now(): number {
      return current;
    },
    advance(seconds: number): void {
      current += seconds;
      for (const timer of [...timers]) {
        if (current >= timer.target) {
          timers.delete(timer);
          timer.resolve();
        }
      }
    },
    install(): Operation<void> {
      return ReplClock.around(
        {
          // deno-lint-ignore require-yield
          *now(): Operation<number> {
            return current;
          },
          *wait([seconds]): Operation<void> {
            // Short ticks drive frame presentation and Escape latency; longer timers
            // (such as copy-receipt expiry) wait on virtual clock advancement.
            if (seconds < 0.5) {
              yield* sleep(Math.max(1, Math.round(seconds * 1000)));
              return;
            }
            const target = current + seconds;
            yield* action<void>((resolve) => {
              if (current >= target) {
                resolve();
                return () => {};
              }
              const entry = { target, resolve };
              timers.add(entry);
              return () => {
                timers.delete(entry);
              };
            });
          },
        },
        { at: "min" },
      );
    },
  };
}

function* submitRoundSource(page: ReplPage, source: string, order = 1): Operation<ScreenReading> {
  yield* intoDraft(page);
  // Use bracketed paste (#1046/#1063) so combining marks, ZWJ sequences,
  // leading spaces and hard line breaks enter the draft verbatim.
  yield* page.type(`\x1b[200~${source}\x1b[201~`);
  yield* page.until(
    "Round draft ready to submit",
    (one) => one.shows("Submit") && one.found("Executable Markdown", { after: DRAFT }) === 0,
  );
  yield* page.press("Submit", ROUND_BAR);
  return yield* page.until(`Round ${order} settled`, (one) => railMark(one, order) === RAIL.ok);
}

// Source and Output are both drawn below 121 cells: Source under the Round
// title and Output under its heading on the divider.
function* roundSourceShown(page: ReplPage): Operation<ScreenReading> {
  return yield* page.until("Round Source visible", (one) => outputHeadingRow(one) !== undefined);
}

function backgroundAt(page: ReplPage, cell: ScreenCell): number | undefined {
  return page.repl.terminal.screen?.styleAt(cell.column, cell.row).background;
}

function cellEnd(reading: ScreenReading, text: string, scope?: ScreenScope): ScreenCell {
  const start = reading.locate(text, scope);
  return { row: start.row, column: start.column + Math.max(0, text.length - 1) };
}

function paneDividerColumns(reading: ScreenReading): number[] {
  const row = reading.rows[1] ?? "";
  const found: number[] = [];
  for (let column = 0; column < row.length; column += 1) {
    if (row[column] === "│") {
      found.push(column);
    }
  }
  if (found.length === 1) {
    // An inline centre inspection drawer draws its top rule (`─`) over the
    // left divider on row 1 while leaving the right divider (`│`) intact.
    const ruleStart = row.indexOf("─");
    if (ruleStart >= 0 && ruleStart < found[0]) {
      return [ruleStart, found[0]];
    }
  }
  return found;
}

function roundPaneScope(reading: ScreenReading): ScreenScope {
  return { within: roundPaneBounds(reading) };
}

function roundPaneBounds(reading: ScreenReading): ScreenBounds {
  const dividers = paneDividerColumns(reading);
  if (dividers.length >= 2) {
    return {
      top: 1,
      bottom: reading.size.rows - 1,
      left: dividers[0] + 1,
      right: dividers[1],
    };
  }
  return {
    top: 1,
    bottom: reading.size.rows - 1,
    left: 0,
    right: reading.size.columns,
  };
}

/** The row of the Round pane's Output heading, where Source and Output are stacked. */
function outputHeadingRow(reading: ScreenReading): number | undefined {
  const within = roundPaneBounds(reading);
  for (let row = within.top; row < within.bottom; row += 1) {
    const drawn = (reading.rows[row] ?? "").slice(within.left, within.right);
    if (/^[\s│]*Output ─/.test(drawn)) {
      return row;
    }
  }
  return undefined;
}

function roundPanelScope(reading: ScreenReading, panel: "source" | "output"): ScreenScope {
  const within = roundPaneBounds(reading);
  const heading = outputHeadingRow(reading);
  if (heading === undefined) {
    throw new Error(`Round Source and Output are not both drawn: ${reading.rows.join("\n")}`);
  }
  return {
    within: panel === "source" ? { ...within, bottom: heading } : { ...within, top: heading + 1 },
  };
}

function roundSourceScope(reading: ScreenReading): ScreenScope {
  return roundPanelScope(reading, "source");
}

function roundOutputScope(reading: ScreenReading): ScreenScope {
  return roundPanelScope(reading, "output");
}

function transcriptPaneScope(reading: ScreenReading): ScreenScope {
  const dividers = paneDividerColumns(reading);
  const right = dividers.length >= 1 ? dividers[0] : reading.size.columns;
  return {
    within: {
      top: 1,
      bottom: reading.size.rows - 1,
      left: 0,
      right,
    },
  };
}

function chatPaneScope(reading: ScreenReading): ScreenScope {
  const dividers = paneDividerColumns(reading);
  const left = dividers.length >= 2 ? dividers[1] + 1 : 0;
  const bottom = reading.composer?.top ?? reading.size.rows - 1;
  return {
    within: {
      top: 1,
      bottom,
      left,
      right: reading.size.columns,
    },
  };
}

/**
 * The receipt is at the right edge: on the message box's bottom edge while the
 * box is open, with its controls readable above, and above the footer otherwise.
 */
function assertLowerRightReceipt(reading: ScreenReading, expected: string): void {
  expect(reading.occurrences(expected)).toBe(1);
  const pill = ` ${expected} `;
  const located = reading.locate(expected);
  // The timeline's divider, then the timeline.
  const footerRow = reading.size.rows - 2;
  const composer = reading.composer;
  expect(located.row).toBe(composer === undefined ? footerRow - 1 : composer.bottom);
  if (composer !== undefined) {
    const controls = {
      within: {
        top: composer.top - 2,
        bottom: composer.top - 1,
        left: composer.left - 1,
        right: reading.size.columns,
      },
    };
    expect(reading.found(SEND, controls) + reading.found("Enqueue", controls)).toBe(1);
  }
  const pillStart = located.column - 1;
  expect(pillStart + pill.length).toBe(reading.size.columns);
}

describe("REPL copy — input, grapheme count and caret selection", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("normalizes pointer motion, pointer release and Copy chords while keeping plain Ctrl+C as Interrupt", function* () {
    const input = yield* until(createInput());
    const dragScan = scanInput(input, ENCODER.encode("\x1b[<0;12;6M\x1b[<32;18;6M\x1b[<0;18;6m"));
    expect(dragScan.ordered).toEqual([
      { kind: "pointer", at: { column: 11, row: 5 } },
      { kind: "pointer-move", at: { column: 17, row: 5 } },
      { kind: "pointer-up", at: { column: 17, row: 5 } },
    ]);

    const copyScan = scanInput(input, ENCODER.encode("\x1b[99;6u\x1b[2;5~\x03"));
    expect(copyScan.events).toEqual([
      { kind: "key", key: "Copy" },
      { kind: "key", key: "Copy" },
      { kind: "key", key: "Interrupt" },
    ]);
  });

  it("counts extended grapheme clusters including LF and builds exact OSC 52 bytes", function* () {
    const witness = "e\u0301\u754c\uD83D\uDC69\u200D\uD83D\uDCBB\nB";
    expect(countGraphemes(witness)).toBe(5);
    expect(copyReceiptLabel(witness)).toBe("Copied 5 characters");
    expect(copyReceiptLabel("A")).toBe("Copied 1 character");

    const encoded = new TextDecoder().decode(encodeOsc52("hello"));
    expect(encoded).toBe("\x1b]52;c;aGVsbG8=\x07");
  });

  it("retains editable selection in caret helpers until typed over or erased", function* () {
    const held = caretFor("alpha beta gamma", { value: "alpha beta gamma", anchor: 6, offset: 10 });
    expect(selectionRange(held)).toEqual({ from: 6, to: 10 });
    expect(selectedText(held)).toBe("beta");
    expect(insertAt(held, "BETA")).toEqual({ value: "alpha BETA gamma", offset: 10 });
    expect(eraseAt(held)).toEqual({ value: "alpha  gamma", offset: 6 });
  });
});

describe("REPL copy — pane-local drag-to-copy acceptance scenarios (#1684)", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("Scenario 1 & 2: Source drag highlights before release and releasing a wrapped indented selection requests one exact verbatim write", function* () {
    const clipboard = createControlledClipboard("held");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    const source =
      "  const ledgerSummary = alphaBetaGammaDeltaEpsilonZetaEtaThetaIotaKappaLambdaMuNu;\n" +
      "  return ledgerSummary;";
    yield* submitRoundSource(page, source, 1);
    // Switch right pane to Bindings so Sidekick is closed while inspecting Round Source.
    yield* page.press(BINDINGS);
    yield* page.until("Sidekick closed on Bindings", (one) => one.composer === undefined);
    yield* roundSourceShown(page);
    const reading = yield* page.until("indented Source fixture visible", (one) =>
      one.shows("const ledgerSummary"),
    );

    const scope = roundSourceScope(reading);
    const firstWord = reading.locate("const ledgerSummary", scope);
    // Two leading spaces sit directly before `const` on the same logical line.
    const dragStart: ScreenCell = { row: firstWord.row, column: firstWord.column - 2 };
    const endCell = cellEnd(reading, "return ledgerSummary;", scope);

    // Scenario 1: drag across the selection without releasing.
    yield* page.pointerDown(dragStart);
    yield* page.pointerMove(endCell);
    const highlighted = yield* page.until("Source text highlighted mid-drag", () => {
      return (
        backgroundAt(page, dragStart) === REPL_PALETTE.selectionSurface &&
        backgroundAt(page, endCell) === REPL_PALETTE.selectionSurface
      );
    });

    // Rail gutter to the left of the two leading spaces is NOT highlighted.
    expect(backgroundAt(page, { row: dragStart.row, column: dragStart.column - 3 })).not.toBe(
      REPL_PALETTE.selectionSurface,
    );
    expect(clipboard.writes).toHaveLength(0);
    expect(highlighted.shows("Copied ")).toBe(false);

    // Scenario 2: release pointer with clipboard acknowledgement held.
    yield* page.pointerUp(endCell);
    yield* clipboard.waitForWrites(1);
    expect(clipboard.writes).toEqual([source]);
    expect(clipboard.pending).toHaveLength(1);
    // Wait one paint cycle and confirm no receipt is shown while held.
    yield* sleep(30);
    expect(page.screen().shows("Copied ")).toBe(false);
  });

  it("copies the space between words when a full Output row ends at a word", function* () {
    const clipboard = createControlledClipboard("confirm");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });
    const line = "1234567890 ".repeat(4) + "ABCDE";
    yield* submitRoundSource(page, line + " F");
    const screen = yield* page.until(
      "full-width Output",
      (one) => outputHeadingRow(one) !== undefined && one.found(line, roundOutputScope(one)) === 1,
    );
    const start = screen.locate("ABCDE", roundOutputScope(screen));
    const end = {
      column: screen.locate(line, roundOutputScope(screen)).column,
      row: start.row + 1,
    };
    yield* page.drag(start, end);
    yield* clipboard.waitForWrites(1);
    expect(clipboard.writes).toEqual(["ABCDE F"]);
  });

  it("copies whole and partial formatted Source in admitted coordinates", function* () {
    const clipboard = createControlledClipboard("confirm");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });
    const source = "<Output>\n<If condition={true}>\nParcel A17\n    \nLabel\tB\n</If>\n</Output>";
    yield* submitRoundSource(page, source);
    const screen = yield* roundSourceShown(page);
    const scope = roundSourceScope(screen);
    const first = screen.locate("<Output>", scope);
    const last = cellEnd(screen, "</Output>", scope);
    yield* page.pointerDown(first);
    yield* page.pointerMove(last);
    yield* page.pointerUp(last);
    yield* clipboard.waitForWrites(1);
    const indent = screen.locate("  <If", scope);
    const parcel = cellEnd(screen, "Parcel", scope);
    yield* page.pointerDown(indent);
    yield* page.pointerMove(parcel);
    yield* page.pointerUp(parcel);
    yield* clipboard.waitForWrites(2);
    expect(clipboard.writes).toEqual([source, "<If condition={true}>\nParcel"]);
  });

  it("Scenario 3: Person and Sidekick messages copy without chat decoration and leave the unsent composer draft unchanged", function* () {
    const clipboard = createControlledClipboard("confirm");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    const personBody =
      "Check reconcile ledger entry alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo";
    const sidekickBody =
      "Verified reconcile ledger summary oscar papa quebec romeo sierra tango uniform victor whiskey xray";
    page.repl.fake.script({ reply: `<Output>${sidekickBody}</Output>\n` });
    yield* intoComposer(page);
    yield* page.type(personBody);
    yield* page.until(
      "wrapped person message visible in composer",
      (one) =>
        one.shows("Check reconcile ledger") && one.shows("foxtrot golf hotel india juliet kilo"),
    );
    yield* page.press(SEND, TRAY_CONTROLS);
    yield* page.until(
      "Sidekick reply visible in chat",
      (one) => sidekickIdle(one) && one.shows("Verified reconcile ledger"),
    );

    // Seed an unsent draft in Sidekick Message composer.
    yield* intoComposer(page);
    const unsentDraft = "unsent composer note";
    yield* typed(page, unsentDraft);

    const screen = page.screen();
    const chatScope = chatPaneScope(screen);

    // Drag across the person message body (wrapping across lines, excluding [U] and │ guide).
    const personStart = screen.locate("Check reconcile", chatScope);
    const personEnd = cellEnd(screen, "kilo", chatScope);
    yield* page.drag(personStart, personEnd);
    yield* clipboard.waitForWrites(1);
    expect(clipboard.writes[0]).toBe(personBody);
    expect(clipboard.writes[0]).not.toContain("[U]");
    expect(clipboard.writes[0]).not.toContain("│");
    expect(composerHolds(page.screen(), unsentDraft)).toBe(true);

    // Independently drag across the Sidekick reply body (excluding [S] marker).
    const afterPerson = page.screen();
    const replyStart = afterPerson.locate("Verified reconcile", chatPaneScope(afterPerson));
    const replyEnd = cellEnd(afterPerson, "xray", chatPaneScope(afterPerson));
    yield* page.drag(replyStart, replyEnd);
    yield* clipboard.waitForWrites(2);
    expect(clipboard.writes[1]).toBe(sidekickBody);
    expect(clipboard.writes[1]).not.toContain("[S]");
    expect(composerHolds(page.screen(), unsentDraft)).toBe(true);
  });

  it("Scenario 4 & 5: Clicking a cut Transcript message opens full event details with zero writes, while dragging copies only its visible text and stays on Transcript", function* () {
    const clipboard = createControlledClipboard("confirm");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    const firstLine = "Receipt A17 reconciled against every ledger column.";
    page.repl.fake.script({ reply: `\n  ${firstLine}\nThree items matched.` });
    yield* submitRoundSource(
      page,
      '<Session name="reconcile"><Prompt text="reconcile status" /></Session>\n',
      1,
    );
    const beforeDrag = yield* page.until(
      "one-row reply in Transcript",
      (one) => one.found("Receipt A17 reconciled", transcriptPaneScope(one)) === 1,
    );

    const tScope = transcriptPaneScope(beforeDrag);
    expect(beforeDrag.found("Three items matched.", tScope)).toBe(0);
    const rowStart = beforeDrag.locate("Receipt A17 reconciled", tScope);
    const drawn = beforeDrag.rows[rowStart.row];
    const shown = drawn.slice(drawn.indexOf("Receipt A17"), drawn.indexOf("\u2026"));
    expect(shown.length).toBeGreaterThan("Receipt A17".length);
    expect(firstLine.startsWith(shown)).toBe(true);
    const visible = shown.trimEnd();
    // Drag across the visible row right through the Transcript pane edge.
    const rowRightEdge: ScreenCell = {
      row: rowStart.row,
      column: paneDividerColumns(beforeDrag)[0] + 6,
    };

    // Scenario 5: drag over visible message text on the Transcript link and release.
    yield* page.drag(rowStart, rowRightEdge);
    yield* clipboard.waitForWrites(1);
    expect(clipboard.writes).toHaveLength(1);
    expect(clipboard.writes[0]).toBe(visible);
    expect(clipboard.writes[0]).not.toContain("\u2026");
    expect(clipboard.writes[0]).not.toContain("Three items matched.");
    expect(clipboard.writes[0]).not.toContain("[A]");
    const receipt = `Copied ${visible.length} characters`;
    const transcriptReceipt = yield* page.until(
      "Transcript copy receipt matching exact visible character count",
      (one) => one.shows(receipt),
    );
    assertLowerRightReceipt(transcriptReceipt, receipt);
    // Inspection drawer did NOT open; Transcript route stays selected.
    expect(transcriptReceipt.shows("Originating Round  Round 1")).toBe(false);

    // Scenario 4: press and release on that same Transcript row without dragging.
    const writesBeforeClick = clipboard.writes.length;
    const clickTarget = page
      .screen()
      .locate("Receipt A17 reconciled", transcriptPaneScope(page.screen()));
    yield* page.click(clickTarget);
    const opened = yield* page.until(
      "event details opened with full reply text",
      (one) =>
        one.shows("Originating Round  Round 1") &&
        one.found("Three items matched.", roundPaneScope(one)) === 1,
    );
    expect(opened.shows("Originating Round  Round 1")).toBe(true);
    expect(clipboard.writes).toHaveLength(writesBeforeClick);
  });

  it("Clicking an in-flight Transcript turn inspects its observed live state, never a completed outcome", function* () {
    const clipboard = createControlledClipboard("confirm");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    page.repl.fake.script({ held: true, reply: "Ledger checked." });
    yield* intoDraft(page);
    yield* page.type('<Session name="review"><Prompt text="Check ledger" /></Session>');
    yield* page.until("draft holds prompt", (one) => one.shows("Check ledger"));
    yield* page.press("Submit", { onRow: "Discard" });
    const running = yield* page.until("in-flight turn row in Transcript", (one) => {
      const scope = transcriptPaneScope(one);
      return (
        one.found("Check ledger", scope) === 1 &&
        (one.found("queued", scope) === 1 || one.found("streaming", scope) === 1)
      );
    });
    const live =
      running.found("streaming", transcriptPaneScope(running)) === 1 ? "streaming" : "queued";

    yield* page.click(running.locate("Check ledger", transcriptPaneScope(running)));
    const opened = yield* page.until("live turn inspection", (one) =>
      one.shows("Originating Round  Round 1"),
    );
    expect(opened.shows("Round 1 · ✓ completed")).toBe(false);
    expect(opened.shows(`Round 1 · ● ${live}`)).toBe(true);
    expect(clipboard.writes).toHaveLength(0);
    page.repl.fake.releaseTurn();
  });

  it("Transcript drag on a failed turn copies only the prompt text and excludes the failure row", function* () {
    const clipboard = createControlledClipboard("confirm");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    page.repl.fake.script({ failure: "provider timeout" });
    yield* intoDraft(page);
    yield* page.type('<Session name="ledger"><Prompt text="Check ledger" /></Session>');
    yield* page.until("ledger source", (one) => one.shows("</Session>"));
    yield* page.press("Submit", { onRow: "Discard" });
    const ready = yield* page.until("failed turn row in Transcript", (one) => {
      const scope = transcriptPaneScope(one);
      return one.found("Check ledger", scope) === 1 && one.found("provider timeout", scope) === 1;
    });

    const tScope = transcriptPaneScope(ready);
    const start = ready.locate("Check ledger", tScope);
    const pastRowEdge: ScreenCell = {
      row: start.row,
      column: paneDividerColumns(ready)[0] + 6,
    };
    yield* page.drag(start, pastRowEdge);
    yield* clipboard.waitForWrites(1);
    expect(clipboard.writes).toEqual(["Check ledger"]);
    expect(clipboard.writes[0]).not.toContain("provider timeout");
    expect(clipboard.writes[0]).not.toContain("\u2026");
    const receipt = yield* page.until("failed turn copy receipt excluding status suffix", (one) =>
      one.shows("Copied 12 characters"),
    );
    assertLowerRightReceipt(receipt, "Copied 12 characters");
  });

  it("Scenario 6: Round Output and receipt details use pane-local selection without cross-pane leakage", function* () {
    const clipboard = createControlledClipboard("confirm");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    // Produce distinctive Round Output text.
    const outputLine = "DISTINCT_ROUND_OUTPUT_ALPHA_99";
    yield* submitRoundSource(page, `${outputLine}\n`, 1);
    const outputScreen = yield* page.until(
      "Round Output visible",
      (one) =>
        outputHeadingRow(one) !== undefined && one.found(outputLine, roundOutputScope(one)) === 1,
    );

    // Drag Round Output right through the pane edge into Sidekick.
    const outStart = outputScreen.locate(outputLine, roundOutputScope(outputScreen));
    const pastEdge: ScreenCell = { row: outStart.row, column: WIDE.columns - 2 };
    yield* page.drag(outStart, pastEdge);
    yield* clipboard.waitForWrites(1);
    expect(clipboard.writes[0]).toBe(outputLine);
    expect(page.screen().found(outputLine, roundOutputScope(page.screen()))).toBe(1);

    // Produce a feedback receipt and open its receipt reader.
    page.repl.fake.script({
      reply: "<Output>Inspecting bindings.</Output>\n<REPL.Bindings />\n",
    });
    page.repl.fake.script({ reply: "<Output>Receipt review complete.</Output>\n" });
    const receiptLabel = "↳ Ran REPL.Bindings";
    yield* sendMessage(page, "inspect bindings receipt");
    yield* page.until(
      "feedback receipt visible in chat",
      (one) =>
        sidekickIdle(one) &&
        one.shows("Receipt review complete.") &&
        one.found(receiptLabel, chatPaneScope(one)) === 1,
    );
    const receiptRow = page.screen().locate(receiptLabel, chatPaneScope(page.screen()));
    yield* page.click(receiptRow);
    const detailsScreen = yield* page.until(
      "recorded bindings visible",
      (one) => one.shows("Receipt · turn 2") && one.found("{}", roundPaneScope(one)) === 1,
    );

    // Drag readable receipt detail text rightward past the reader's right edge into Sidekick chat.
    const detailStart = detailsScreen.locate("{}", roundPaneScope(detailsScreen));
    yield* page.drag(detailStart, { row: detailStart.row, column: WIDE.columns - 2 });
    yield* clipboard.waitForWrites(2);
    expect(clipboard.writes[1]).toBe("{}");
    expect(clipboard.writes[1]).not.toContain(outputLine);
    expect(clipboard.writes[1]).not.toContain("Receipt review complete.");
    expect(page.screen().shows("Receipt · turn 2")).toBe(true);
  });

  it("Scenario 7 & 8: Round Draft and Sidekick Message retain editable drag selections with zero drag writes and copy on explicit Copy", function* () {
    const clipboard = createControlledClipboard("confirm");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    // 1) Sidekick Message multiline editor.
    yield* intoComposer(page);
    yield* page.type("first line message\nsecond beta line");
    const msgScreen = yield* page.until("multiline message visible", (one) =>
      one.shows("second beta line"),
    );
    const msgBetaStart = msgScreen.locate("beta", COMPOSER_VALUE);
    const msgBetaEnd = cellEnd(msgScreen, "beta", COMPOSER_VALUE);
    yield* page.drag(msgBetaStart, msgBetaEnd);
    yield* page.until(
      "message selection highlighted",
      () => backgroundAt(page, msgBetaStart) === REPL_PALETTE.selectionSurface,
    );
    // Zero drag-to-copy write!
    expect(clipboard.writes).toHaveLength(0);

    // Explicit Copy action copies the exact selected substring.
    yield* page.key("Copy");
    yield* clipboard.waitForWrites(1);
    expect(clipboard.writes[0]).toBe("beta");

    // Selection remains editable: typing replaces only "beta".
    yield* page.type("GAMMA");
    yield* page.until("message selection replaced", (one) => one.shows("second GAMMA line"));

    // 2) Round Draft multiline editor.
    yield* intoDraft(page);
    yield* page.type("line one draft");
    yield* page.key("Enter");
    yield* page.type("line two target text");
    const draftScreen = yield* page.until("multiline draft visible", (one) =>
      draftShows(one, "line two target text"),
    );
    const targetStart = draftScreen.locate("target", { after: DRAFT });
    const targetEnd = cellEnd(draftScreen, "target", { after: DRAFT });
    yield* page.drag(targetStart, targetEnd);
    yield* page.until(
      "draft selection highlighted",
      () => backgroundAt(page, targetStart) === REPL_PALETTE.selectionSurface,
    );
    // Zero drag-to-copy write!
    expect(clipboard.writes).toHaveLength(1);

    // Explicit Copy via Ctrl+Insert copies the exact selected substring.
    yield* page.key("Ctrl+Insert");
    yield* clipboard.waitForWrites(2);
    expect(clipboard.writes[1]).toBe("target");

    // Selection remains editable: Backspace deletes only "target".
    yield* page.key("Backspace");
    yield* page.until("draft selection erased", (one) => draftShows(one, "line two  text"));
  });

  it("Scenario 9: Clicking a button, tab, and History chip performs existing actions with zero copy writes", function* () {
    const clipboard = createControlledClipboard("confirm");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    yield* submitRoundSource(page, "round one body\n", 1);

    // 1) Tab: BINDINGS
    yield* page.press(BINDINGS);
    yield* page.until("Bindings tab selected", (one) => one.composer === undefined);

    // 2) Button: + New Round
    yield* page.press("+ New Round");
    yield* page.until("New Round draft opened", (one) => one.shows("New round draft"));
    yield* page.press("Discard", ROUND_BAR);
    yield* page.until("New Round draft closed", (one) => !one.shows("New round draft"));

    // 3) The timeline: another Round's number
    yield* submitRoundSource(page, "round two body\n", 2);
    yield* pressNumber(page, 1);
    yield* page.until("Round 1's number pressed", (one) => numberFocused(one, 1));

    expect(clipboard.writes).toHaveLength(0);
    expect(page.screen().shows("Copied ")).toBe(false);
  });

  it("Scenario 10: Confirmed copy shows one terminal-wide Copied 5 characters receipt at lower-right above footer in wide and narrow layouts, with Sidekick open and closed", function* () {
    const clipboard = createControlledClipboard("held");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    // Determine exact Source content columns dynamically so `e\u0301界` lands at
    // row 0 end and `👩‍💻` wraps visually onto row 1 before `\nB`.
    yield* submitRoundSource(page, `${"w".repeat(90)}\n`, 1);
    yield* roundSourceShown(page);
    const probeScreen = yield* page.until("probe Source row drawn", (one) =>
      one.shows("wwwwwwwwww"),
    );
    const probeRow = probeScreen.rows.find((row) => row.includes("wwwwwwwwww")) ?? "";
    const wideContentCols = (probeRow.match(/w+/g)?.[0] ?? "").length;
    const witnessPrefix = "p".repeat(Math.max(1, wideContentCols - 3));
    const witnessText = "e\u0301\u754c\uD83D\uDC69\u200D\uD83D\uDCBB\nB";
    yield* submitRoundSource(page, `${witnessPrefix}${witnessText}`, 2);
    yield* roundSourceShown(page);

    // 1) Wide layout with Sidekick open.
    const wideOpen = yield* page.until("Unicode witness rendered wide", (one) => {
      if (outputHeadingRow(one) === undefined) {
        return false;
      }
      const scope = roundSourceScope(one);
      return one.found("\u754c", scope) === 1 && one.found("B", scope) === 1;
    });
    const wideScope = roundSourceScope(wideOpen);
    const wideDividers = paneDividerColumns(wideOpen);
    const kaiWide = wideOpen.locate("\u754c", wideScope);
    // `e + U+0301` occupies the 1-cell column immediately left of `界`.
    const startWide: ScreenCell = { row: kaiWide.row, column: kaiWide.column - 1 };
    const endWide = wideOpen.locate("B", {
      within: {
        top: startWide.row + 2,
        bottom: startWide.row + 3,
        left: wideDividers[0] + 1,
        right: wideDividers[1],
      },
    });
    yield* page.drag(startWide, endWide);
    yield* clipboard.waitForWrites(1);
    expect(clipboard.writes[0]).toBe(witnessText);
    expect(page.screen().shows("Copied 5 characters")).toBe(false);

    clipboard.pending[0]?.confirm();
    const receiptWideOpen = yield* page.until(
      "Copied 5 characters wide with Sidekick open",
      (one) => one.shows("Copied 5 characters"),
    );
    assertLowerRightReceipt(receiptWideOpen, "Copied 5 characters");

    // 2) Wide layout with Sidekick closed (Bindings tab).
    yield* page.press(BINDINGS);
    yield* page.until("Sidekick closed on wide", (one) => one.composer === undefined);
    yield* page.drag(startWide, endWide);
    yield* clipboard.waitForWrites(2);
    yield* page.until(
      "previous receipt cleared while wide-closed write is held",
      (one) => !one.shows("Copied 5 characters"),
    );
    clipboard.pending[1]?.confirm();
    const receiptWideClosed = yield* page.until(
      "Copied 5 characters wide with Sidekick closed",
      (one) => one.shows("Copied 5 characters"),
    );
    assertLowerRightReceipt(receiptWideClosed, "Copied 5 characters");

    // 3) Narrow layout (72x20) with Sidekick closed (Entries/Round outlet).
    yield* page.resize(NARROW);
    const narrowProbe = yield* submitRoundSource(page, `${"w".repeat(90)}\n`, 3);
    expect(narrowProbe.size).toEqual(NARROW);
    yield* roundSourceShown(page);
    const narrowProbeScreen = yield* page.until("probe Source row drawn narrow", (one) =>
      one.shows("wwwwwwwwww"),
    );
    const narrowProbeRow = narrowProbeScreen.rows.find((row) => row.includes("wwwwwwwwww")) ?? "";
    const narrowContentCols = (narrowProbeRow.match(/w+/g)?.[0] ?? "").length;
    const narrowPrefix = "q".repeat(Math.max(1, narrowContentCols - 3));
    yield* submitRoundSource(page, `${narrowPrefix}${witnessText}`, 4);
    yield* roundSourceShown(page);

    const narrowSource = yield* page.until("Unicode witness rendered narrow", (one) => {
      if (outputHeadingRow(one) === undefined) {
        return false;
      }
      const scope = roundSourceScope(one);
      return one.found("\u754c", scope) === 1 && one.found("B", scope) === 1;
    });
    const kaiNarrow = narrowSource.locate("\u754c", roundSourceScope(narrowSource));
    const startNarrow: ScreenCell = { row: kaiNarrow.row, column: kaiNarrow.column - 1 };
    const endNarrow = narrowSource.locate("B", {
      within: {
        top: startNarrow.row + 2,
        bottom: startNarrow.row + 3,
        left: 0,
        right: NARROW.columns,
      },
    });
    yield* page.drag(startNarrow, endNarrow);
    yield* clipboard.waitForWrites(3);
    expect(clipboard.writes[2]).toBe(witnessText);
    yield* page.until(
      "previous receipt cleared while narrow-closed write is held",
      (one) => !one.shows("Copied 5 characters"),
    );
    clipboard.pending[2]?.confirm();
    const receiptNarrowClosed = yield* page.until(
      "Copied 5 characters narrow with Sidekick closed",
      (one) => one.shows("Copied 5 characters"),
    );
    assertLowerRightReceipt(receiptNarrowClosed, "Copied 5 characters");

    // 4) Narrow layout (72x20) with Sidekick open.
    yield* page.press("Sidekick", { onRow: "Rounds" });
    const narrowSidekick = yield* page.until(
      "Sidekick open in narrow",
      (one) => one.composer !== undefined,
    );
    expect(narrowSidekick.size).toEqual(NARROW);
    const narrowComposer = narrowSidekick.composer;
    if (narrowComposer === undefined) {
      throw new Error("narrow Sidekick composer not drawn");
    }
    yield* page.click({ row: narrowComposer.top, column: narrowComposer.left });
    yield* page.until("narrow Sidekick composer focused", (one) => one.composer?.focused === true);
    page.repl.fake.script({ reply: `<Output>${witnessText}</Output>\n` });
    yield* typed(page, "echo unicode");
    yield* page.press(SEND, TRAY_CONTROLS);
    const narrowChat = yield* page.until(
      "Unicode witness in narrow Sidekick",
      (one) => sidekickIdle(one) && one.shows("\u754c") && one.shows("B"),
    );
    const kaiChat = narrowChat.locate("\u754c");
    const chatStart: ScreenCell = { row: kaiChat.row, column: kaiChat.column - 1 };
    const chatEnd = narrowChat.locate("B", {
      within: {
        top: chatStart.row + 1,
        bottom: chatStart.row + 2,
        left: 0,
        right: NARROW.columns,
      },
    });
    yield* page.drag(chatStart, chatEnd);
    yield* clipboard.waitForWrites(4);
    expect(clipboard.writes[3]).toBe(witnessText);
    yield* page.until(
      "previous receipt cleared while narrow-open write is held",
      (one) => !one.shows("Copied 5 characters"),
    );
    clipboard.pending[3]?.confirm();
    const receiptNarrowOpen = yield* page.until(
      "Copied 5 characters narrow with Sidekick open",
      (one) => one.shows("Copied 5 characters"),
    );
    assertLowerRightReceipt(receiptNarrowOpen, "Copied 5 characters");
  });

  it("Scenario 11: Expiry preserves content bounds, scrolled row position, focus, unsent draft and footer controls", function* () {
    const clock = createFixtureClock(200);
    const clipboard = createControlledClipboard("confirm");
    yield* clock.install();
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    // Create a tall scrollable Round Output.
    const lines = Array.from(
      { length: 45 },
      (_, index) => `SCROLL_ROW_${String(index + 1).padStart(2, "0")}`,
    );
    yield* submitRoundSource(page, `${lines.join("\n")}\n`, 1);
    const initial = yield* page.until("scrollable Round Output shown", (one) =>
      one.shows("SCROLL_ROW_01"),
    );

    // Put an unsent draft in Sidekick Message and leave focus on Message.
    yield* intoComposer(page);
    const unsent = "keep draft across expiry";
    yield* typed(page, unsent);

    // Scroll Round Output down so SCROLL_ROW_04 moves up into view.
    const anchorCell = initial.locate("SCROLL_ROW_01", roundPaneScope(initial));
    yield* page.wheel("down", anchorCell, 2);
    const scrolled = yield* page.until(
      "Round Output scrolled",
      (one) => !one.shows("SCROLL_ROW_01") && one.shows("SCROLL_ROW_10"),
    );

    // Trigger a confirmed copy from Round Output.
    const row10Before = scrolled.locate("SCROLL_ROW_10", roundPaneScope(scrolled));
    const row10End = cellEnd(scrolled, "SCROLL_ROW_10", roundPaneScope(scrolled));
    yield* page.drag(row10Before, row10End);
    yield* clipboard.waitForWrites(1);
    const withReceipt = yield* page.until("copy receipt visible", (one) =>
      one.shows("Copied 13 characters"),
    );

    // Record content bounds, scrolled row position, focus and unsent draft.
    const dividersBefore = paneDividerColumns(withReceipt);
    const composerBefore = withReceipt.composer;
    const row10WithReceipt = withReceipt.locate("SCROLL_ROW_10", roundPaneScope(withReceipt));
    expect(row10WithReceipt).toEqual(row10Before);
    expect(composerBefore?.focused).toBe(true);
    expect(composerHolds(withReceipt, unsent)).toBe(true);

    // Advance fixture clock past expiry.
    clock.advance(COPY_RECEIPT_SECONDS + 0.5);
    const afterExpiry = yield* page.until(
      "copy receipt disappeared",
      (one) => !one.shows("Copied 13 characters"),
    );

    // Content bounds, scrolled row position, focus and unsent draft are preserved.
    expect(paneDividerColumns(afterExpiry)).toEqual(dividersBefore);
    expect(afterExpiry.composer).toEqual(composerBefore);
    expect(afterExpiry.locate("SCROLL_ROW_10", roundPaneScope(afterExpiry))).toEqual(row10Before);
    expect(composerHolds(afterExpiry, unsent)).toBe(true);

    // Footer controls remain usable.
    yield* page.press("+ New Round");
    yield* page.until("footer control remained usable", (one) => one.shows("New round draft"));
  });

  it("Scenario 12: Refused clipboard write produces no Copied character-count receipt", function* () {
    const clipboard = createControlledClipboard("held");
    yield* clipboard.install();
    const page = yield* useReplPage({ size: WIDE });

    yield* submitRoundSource(page, "REFUSED_COPY_TARGET\n", 1);
    const screen = yield* page.until(
      "target text drawn",
      (one) =>
        outputHeadingRow(one) !== undefined &&
        one.found("REFUSED_COPY_TARGET", roundOutputScope(one)) === 1,
    );
    const start = screen.locate("REFUSED_COPY_TARGET", roundOutputScope(screen));
    const end = cellEnd(screen, "REFUSED_COPY_TARGET", roundOutputScope(screen));
    yield* page.drag(start, end);
    yield* clipboard.waitForWrites(1);
    expect(clipboard.writes).toEqual(["REFUSED_COPY_TARGET"]);

    clipboard.pending[0]?.refuse("Host denied clipboard write.");
    yield* sleep(40);
    expect(page.screen().shows("Copied ")).toBe(false);
  });

  it("Scenario 13: Request-only terminal copy (OSC 52) produces no Copied character-count receipt", function* () {
    // Do NOT install a confirming clipboard adapter: the default ReplClipboard
    // writes OSC 52 to the terminal and returns `{ kind: "request-only" }`.
    const page = yield* useReplPage({ size: WIDE });

    yield* submitRoundSource(page, "REQUEST_ONLY_TARGET\n", 1);
    const screen = yield* page.until(
      "target text drawn",
      (one) =>
        outputHeadingRow(one) !== undefined &&
        one.found("REQUEST_ONLY_TARGET", roundOutputScope(one)) === 1,
    );
    const beforeWrites = page.repl.terminal.presented.length;
    const start = screen.locate("REQUEST_ONLY_TARGET", roundOutputScope(screen));
    const end = cellEnd(screen, "REQUEST_ONLY_TARGET", roundOutputScope(screen));
    yield* page.drag(start, end);

    const expectedOsc52 = new TextDecoder().decode(encodeOsc52("REQUEST_ONLY_TARGET"));
    yield* page.until("OSC 52 written to terminal", () =>
      page.repl.terminal.presented
        .slice(beforeWrites)
        .some((chunk) => new TextDecoder().decode(chunk).includes(expectedOsc52)),
    );
    yield* sleep(40);
    expect(page.screen().shows("Copied ")).toBe(false);
  });
});

describe("REPL pointer presses on a Round number", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("reads another Round, and asks for nothing from the one being read, once or twice", function* () {
    const page = yield* useReplPage({ size: WIDE });
    yield* submitRoundSource(page, "round one body\n", 1);
    yield* submitRoundSource(page, "round two body\n", 2);

    yield* pressNumber(page, 1);
    yield* page.until("Round 1 selected", (one) => one.rows[2].includes("Round 1"));
    yield* page.press("Send sidekick a message");
    const elsewhere = yield* page.until("the composer pressed", (one) => !numberFocused(one));
    for (const presses of [1, 2]) {
      for (let press = 0; press < presses; press += 1) {
        yield* pressNumber(page, 1);
      }
      yield* sleep(100);
      expect(page.screen().rows).toEqual(elsewhere.rows);
      expect(numberFocused(page.screen())).toBe(false);
    }

    // Two quick presses on another number read that Round and nothing more.
    yield* pressNumber(page, 2);
    yield* pressNumber(page, 2);
    const newest = yield* page.until("Round 2 selected", (one) => one.rows[2].includes("Round 2"));
    yield* sleep(100);
    expect(page.screen().rows).toEqual(newest.rows);
  });
});

interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>> | undefined;
  readonly child: FakeClipboardChild;
}

interface FakeClipboardChild extends ClipboardChild {
  readonly written: string[];
  killed: boolean;
  listenerCountTotal(): number;
  emitClose(code: number | null): void;
  emitError(error: NodeJS.ErrnoException): void;
}

function createFakeClipboardChild(onEnd?: (child: FakeClipboardChild) => void): FakeClipboardChild {
  const processEvents = new EventEmitter();
  const stdinEvents = new EventEmitter();
  const written: string[] = [];

  const child: FakeClipboardChild = Object.assign(processEvents, {
    written,
    killed: false,
    stdin: Object.assign(stdinEvents, {
      end(data: string) {
        written.push(data);
        if (onEnd !== undefined) {
          queueMicrotask(() => {
            onEnd(child);
          });
        }
      },
    }),
    kill() {
      child.killed = true;
    },
    listenerCountTotal() {
      return (
        processEvents.listenerCount("error") +
        processEvents.listenerCount("close") +
        stdinEvents.listenerCount("error")
      );
    },
    emitClose(code: number | null) {
      processEvents.emit("close", code);
    },
    emitError(error: NodeJS.ErrnoException) {
      processEvents.emit("error", error);
    },
  });
  return child;
}

function createEnoentError(command: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(`spawn ${command} ENOENT`);
  error.code = "ENOENT";
  return error;
}

function* captureOsc52Writes(): Operation<Uint8Array[]> {
  const writes: Uint8Array[] = [];
  yield* ReplTerminal.around({
    write([bytes]): Operation<void> {
      return action((resolve) => {
        writes.push(bytes);
        resolve();
        return () => undefined;
      });
    },
  });
  return writes;
}

describe("REPL platform clipboard adapter (useNodeReplClipboard)", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("confirms zero-exit helper writes on macOS with UTF-8 locale and stdin payload", function* () {
    const terminalWrites = yield* captureOsc52Writes();
    const calls: SpawnCall[] = [];
    const host: ClipboardHost = {
      platform: "darwin",
      env: { LANG: "C" },
      spawn(command, args, options) {
        const child = createFakeClipboardChild((instance) => {
          instance.emitClose(0);
        });
        calls.push({ command, args, env: options.env, child });
        return child;
      },
    };
    yield* useNodeReplClipboard(host);

    const witness = "e\u0301\u754c\uD83D\uDC69\u200D\uD83D\uDCBB\nB";
    const result = yield* ReplClipboard.operations.write(witness);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ kind: "confirmed" });
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe("pbcopy");
    expect(calls[0]?.args).toEqual([]);
    expect(calls[0]?.env?.["LC_CTYPE"]).toBe("UTF-8");
    expect(calls[0]?.child.written).toEqual([witness]);
    expect(calls[0]?.child.killed).toBe(false);
    expect(calls[0]?.child.listenerCountTotal()).toBe(0);
    expect(terminalWrites).toHaveLength(0);
  });

  it("falls through ENOENT to the next installed Linux helper before falling back to OSC 52", function* () {
    const terminalWrites = yield* captureOsc52Writes();
    const calls: SpawnCall[] = [];
    const host: ClipboardHost = {
      platform: "linux",
      env: { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" },
      spawn(command, args, options) {
        const child = createFakeClipboardChild((instance) => {
          if (command === "wl-copy") {
            instance.emitError(createEnoentError(command));
          } else {
            instance.emitClose(0);
          }
        });
        calls.push({ command, args, env: options.env, child });
        return child;
      },
    };
    yield* useNodeReplClipboard(host);

    const result = yield* ReplClipboard.operations.write("fallback payload");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ kind: "confirmed" });
    }
    expect(calls.map((call) => call.command)).toEqual(["wl-copy", "xclip"]);
    expect(calls[1]?.args).toEqual(["-selection", "clipboard"]);
    expect(calls[1]?.child.written).toEqual(["fallback payload"]);
    expect(calls.every((call) => call.child.listenerCountTotal() === 0)).toBe(true);
    expect(terminalWrites).toHaveLength(0);
  });

  it("falls back to request-only OSC 52 when every candidate helper is missing (ENOENT)", function* () {
    const terminalWrites = yield* captureOsc52Writes();
    const calls: SpawnCall[] = [];
    const host: ClipboardHost = {
      platform: "linux",
      env: { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" },
      spawn(command, args, options) {
        const child = createFakeClipboardChild((instance) => {
          instance.emitError(createEnoentError(command));
        });
        calls.push({ command, args, env: options.env, child });
        return child;
      },
    };
    yield* useNodeReplClipboard(host);

    const payload = "osc52 fallback";
    const result = yield* ReplClipboard.operations.write(payload);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ kind: "request-only" });
    }
    expect(calls.map((call) => call.command)).toEqual(["wl-copy", "xclip", "xsel"]);
    expect(terminalWrites).toEqual([encodeOsc52(payload)]);
  });

  it("treats a non-zero helper exit status as refusal without falling back to OSC 52", function* () {
    const terminalWrites = yield* captureOsc52Writes();
    const calls: SpawnCall[] = [];
    const host: ClipboardHost = {
      platform: "linux",
      env: { DISPLAY: ":0" },
      spawn(command, args, options) {
        const child = createFakeClipboardChild((instance) => {
          instance.emitClose(1);
        });
        calls.push({ command, args, env: options.env, child });
        return child;
      },
    };
    yield* useNodeReplClipboard(host);

    const result = yield* ReplClipboard.operations.write("refused payload");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain("xclip");
      expect(result.error.message).toContain("1");
    }
    expect(calls.map((call) => call.command)).toEqual(["xclip"]);
    expect(calls[0]?.child.listenerCountTotal()).toBe(0);
    expect(terminalWrites).toHaveLength(0);
  });

  it("kills an in-flight helper child and removes listeners when the write task is halted", function* () {
    const terminalWrites = yield* captureOsc52Writes();
    const calls: SpawnCall[] = [];
    const host: ClipboardHost = {
      platform: "darwin",
      env: {},
      spawn(command, args, options) {
        const child = createFakeClipboardChild();
        calls.push({ command, args, env: options.env, child });
        return child;
      },
    };
    yield* useNodeReplClipboard(host);

    const task = yield* spawn(function* () {
      return yield* ReplClipboard.operations.write("halted payload");
    });
    yield* sleep(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.child.killed).toBe(false);
    expect(calls[0]?.child.listenerCountTotal()).toBe(3);

    yield* task.halt();
    expect(calls[0]?.child.killed).toBe(true);
    expect(calls[0]?.child.listenerCountTotal()).toBe(0);
    expect(terminalWrites).toHaveLength(0);
  });

  it("uses request-only OSC 52 on win32 without spawning clip.exe", function* () {
    const terminalWrites = yield* captureOsc52Writes();
    const calls: SpawnCall[] = [];
    const host: ClipboardHost = {
      platform: "win32",
      env: {},
      spawn(command, args, options) {
        const child = createFakeClipboardChild((instance) => {
          instance.emitClose(0);
        });
        calls.push({ command, args, env: options.env, child });
        return child;
      },
    };
    yield* useNodeReplClipboard(host);

    const witness = "e\u0301\u754c\uD83D\uDC69\u200D\uD83D\uDCBB\nB";
    const result = yield* ReplClipboard.operations.write(witness);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ kind: "request-only" });
    }
    expect(calls).toHaveLength(0);
    expect(terminalWrites).toEqual([encodeOsc52(witness)]);
  });
});
