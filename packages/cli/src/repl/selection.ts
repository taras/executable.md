/**
 * Pane-local readable text selection, editor drag mapping and copy receipt overlay.
 *
 * Readable panes (Round Source, Round Output, Sidekick chat, Transcript and
 * inspection/receipt details) expose only their logical readable text —
 * excluding chrome, origin chips, gutters, guide lines and trailing padding —
 * preserving source indentation, spaces and hard line breaks while joining
 * visual soft wraps.
 */

import { Ok, type Operation, type Result } from "effection";
import { close, fixed, open, text, type Op } from "../../generated/tty/mod.js";

import {
  DRAWER_WINDOW,
  READING_WINDOW,
  SESSIONS_WINDOW,
  SIDEKICK_WINDOW,
  modalOpen,
  type ReplPresentationContext,
  type ReplView,
} from "./application.ts";
import { boundaries } from "./caret.ts";
import { measureCellWidths, type ReplEditor, type ReplFittedLine } from "./fitting.ts";
import type { ReplPointerAt } from "./input.ts";
import { flatten, type ReplBounds, type ReplBox, type ReplLayoutManifest } from "./layout.ts";
import { BOLD, REPL_PALETTE, terminalColour } from "./presentation-style.ts";
import type { ReplRendered, ReplRenderer } from "./renderer.ts";
import type { ReplTerminalSize } from "./terminal.ts";

/** One committed frame snapshot used for pointer drag hit testing. */
export interface ReplCommittedFrame {
  readonly view: ReplView;
  readonly context: ReplPresentationContext;
  readonly manifest: ReplLayoutManifest;
  readonly rendered: ReplRendered;
  readonly nodeByKey: ReadonlyMap<string, string>;
}

/** A readable pane that supports drag-to-copy. */
export type ReplReadablePane = "reading" | "chat" | "transcript" | "inspection";

/** One visible selectable row inside a readable pane. */
export interface ReplSelectableRow {
  readonly pane: ReplReadablePane;
  readonly key: string;
  readonly row: number;
  readonly startColumn: number;
  readonly endColumn: number;
  readonly prefixChars: number;
  readonly text: string;
  readonly continuation: boolean;
  readonly stops: readonly { readonly offset: number; readonly column: number }[];
}

/** One grapheme-aligned endpoint within a pane's selectable rows. */
export interface ReplSelectionPoint {
  readonly rowIndex: number;
  readonly start: number;
  readonly end: number;
}

/** Result of starting a drag inside a readable pane. */
export interface ReplReadableHit {
  readonly pane: ReplReadablePane;
  readonly rows: readonly ReplSelectableRow[];
  readonly anchor: ReplSelectionPoint;
}

/** Result of pressing inside a multiline editable field (Draft or Sidekick Message). */
export interface ReplEditorHit {
  readonly purpose: "draft" | "message";
  readonly key: "footer:input" | "sidekick:message";
  readonly editor: ReplEditor;
  readonly firstRow: number;
  readonly left: number;
  readonly bounds: ReplBounds;
  readonly cell: { readonly start: number; readonly end: number };
}

interface RawSelectableRow {
  readonly pane: ReplReadablePane;
  readonly key: string;
  readonly row: number;
  readonly startColumn: number;
  readonly prefixChars: number;
  readonly text: string;
  readonly continuation: boolean;
}

const ASCII_PRINTABLE = /^[ -~]*$/;
const CHAT_STAGED_PREFIX = 6;
const CHAT_PLAIN_PREFIX = 2;
const TRANSCRIPT_PREFIX = 6;

function containsPoint(bounds: ReplBounds, at: ReplPointerAt): boolean {
  return (
    at.column >= bounds.x &&
    at.column < bounds.x + bounds.width &&
    at.row >= bounds.y &&
    at.row < bounds.y + bounds.height
  );
}

function findBoxById(root: ReplBox, id: string): ReplBox | undefined {
  return flatten(root).find((candidate) => candidate.id === id);
}

function viewportBox(frame: ReplCommittedFrame, windowName: string): ReplBox | undefined {
  const slot = frame.manifest.viewports.find((one) => one.window === windowName);
  return slot === undefined ? undefined : findBoxById(frame.manifest.root, slot.id);
}

function boxBounds(frame: ReplCommittedFrame, box: ReplBox): ReplBounds | undefined {
  if (box.key === undefined) {
    return frame.rendered.map.regionOf(box.id);
  }
  const node = frame.nodeByKey.get(box.key);
  return node === undefined ? undefined : frame.rendered.map.regionOf(node);
}

/** Map a terminal cell inside an editor's bounds to a grapheme span in its value. */
export function editorCellAt(
  editor: ReplEditor,
  firstRow: number,
  left: number,
  bounds: ReplBounds,
  at: ReplPointerAt,
): { readonly start: number; readonly end: number } {
  const height = Math.max(1, Math.floor(bounds.height));
  const visRow = Math.max(0, Math.min(height - 1, at.row - Math.floor(bounds.y)));
  const rowIndex = Math.max(0, Math.min(editor.rows.length - 1, firstRow + visRow));
  const stops = editor.rows[rowIndex]?.stops ?? [];
  if (stops.length <= 1) {
    const offset = stops[0]?.offset ?? 0;
    return { start: offset, end: offset };
  }
  const column = at.column - Math.floor(bounds.x) + left;
  const firstColumn = stops[0].column;
  const lastColumn = stops[stops.length - 1].column;
  if (column < firstColumn) {
    return { start: stops[0].offset, end: stops[0].offset };
  }
  if (column >= lastColumn) {
    const end = stops[stops.length - 1].offset;
    return { start: end, end };
  }
  for (let index = 0; index < stops.length - 1; index += 1) {
    if (stops[index].column <= column && column < stops[index + 1].column) {
      return { start: stops[index].offset, end: stops[index + 1].offset };
    }
  }
  const last = stops.length - 2;
  return { start: stops[last].offset, end: stops[last + 1].offset };
}

/** Check whether a pointer press lands inside Draft or Sidekick Message. */
export function hitEditor(
  frame: ReplCommittedFrame,
  at: ReplPointerAt,
): ReplEditorHit | undefined {
  if (modalOpen(frame.view)) {
    return undefined;
  }
  const drawerLayer = frame.rendered.map.regionOf("box:drawer:layer");
  if (drawerLayer !== undefined && containsPoint(drawerLayer, at)) {
    return undefined;
  }
  const draftEditor = frame.context.editors?.get("footer:input");
  const draftNode = frame.nodeByKey.get("footer:input");
  const draftBounds =
    draftNode === undefined ? undefined : frame.rendered.map.regionOf(draftNode);
  if (draftEditor !== undefined && draftBounds !== undefined && containsPoint(draftBounds, at)) {
    const firstRow = frame.context.draftFrom ?? 0;
    const left = draftEditor.left ?? 0;
    return {
      purpose: "draft",
      key: "footer:input",
      editor: draftEditor,
      firstRow,
      left,
      bounds: draftBounds,
      cell: editorCellAt(draftEditor, firstRow, left, draftBounds, at),
    };
  }
  const messageEditor = frame.context.editors?.get("sidekick:message");
  const messageNode = frame.nodeByKey.get("sidekick:message");
  const messageBounds =
    messageNode === undefined ? undefined : frame.rendered.map.regionOf(messageNode);
  if (
    messageEditor !== undefined &&
    messageBounds !== undefined &&
    containsPoint(messageBounds, at)
  ) {
    const count = frame.context.message?.length ?? 1;
    const firstRow = Math.max(
      0,
      Math.min(messageEditor.active, messageEditor.display.length - count),
    );
    return {
      purpose: "message",
      key: "sidekick:message",
      editor: messageEditor,
      firstRow,
      left: 0,
      bounds: messageBounds,
      cell: editorCellAt(messageEditor, firstRow, 0, messageBounds, at),
    };
  }
  return undefined;
}

function isReadableChatKey(key: string): boolean {
  return (
    key.startsWith("sidekick:chat:") &&
    !key.endsWith(":gap") &&
    !key.includes(":usage") &&
    !key.endsWith(":uncertain-feedback") &&
    !key.endsWith(":component-activity")
  );
}

function isReadableTranscriptKey(key: string): boolean {
  if (
    key === "sessions:all" ||
    key === "sessions:none" ||
    key === "sessions:empty" ||
    key === "sessions:entries:none" ||
    key === "sessions:sidekick:none" ||
    key === "sessions:sidekick:refusal" ||
    key.startsWith("sessions:conversation:") ||
    key.startsWith("sessions:round:") ||
    key.startsWith("sessions:section:") ||
    key.startsWith("sessions:request:") ||
    key.startsWith("sessions:audit:") ||
    key.startsWith("sessions:decision:") ||
    key.startsWith("sessions:sidekick:usage-total")
  ) {
    return false;
  }
  return (
    !key.endsWith(":whose") &&
    !key.endsWith(":stop") &&
    !key.endsWith(":failed") &&
    !key.includes(":usage") &&
    !key.includes(":input:")
  );
}

function isReadableDrawer(view: ReplView): boolean {
  if (view.state.inspection !== undefined) {
    return true;
  }
  const open = view.selection.drawers.at(-1);
  if (open === undefined) {
    return false;
  }
  return (
    open.kind === "binding" ||
    open.kind === "entry-value" ||
    open.kind === "recorded-elicit" ||
    open.kind === "live-permission" ||
    open.kind === "live-elicit"
  );
}

function rawReadingRows(frame: ReplCommittedFrame): readonly RawSelectableRow[] {
  const reading = frame.context.reading;
  const win = frame.context.admission.windows.get(READING_WINDOW);
  const viewport = viewportBox(frame, READING_WINDOW);
  if (reading === undefined || win === undefined || viewport === undefined) {
    return [];
  }
  const visible = reading.rows.slice(win.from, win.from + win.count);
  const { reservation } = reading;
  const found: RawSelectableRow[] = [];
  for (let index = 0; index < visible.length; index += 1) {
    const prepared = visible[index];
    const child = viewport.children[index];
    if (prepared === undefined || child === undefined || child.key === undefined) {
      continue;
    }
    if (prepared.line.startsWith("caption:")) {
      continue;
    }
    const bounds = boxBounds(frame, child);
    if (bounds === undefined) {
      continue;
    }
    const indent = Math.min(
      prepared.depth * 2 + prepared.indent,
      Math.max(0, reservation.content - 1),
    );
    const prefixCells = reservation.rail + reservation.separator + indent;
    const prefixChars = 3 + indent;
    found.push({
      pane: "reading",
      key: child.key,
      row: Math.floor(bounds.y),
      startColumn: Math.floor(bounds.x) + prefixCells,
      prefixChars,
      text: prepared.text,
      continuation: prepared.continuation,
    });
  }
  return found;
}

function rawChatRows(frame: ReplCommittedFrame): readonly RawSelectableRow[] {
  const sequence = frame.context.chatSequence;
  const win = frame.context.admission.windows.get(SIDEKICK_WINDOW);
  const viewport = viewportBox(frame, SIDEKICK_WINDOW);
  if (sequence === undefined || win === undefined || viewport === undefined) {
    return [];
  }
  const visible = sequence.rows.slice(win.from, win.from + win.count);
  const found: RawSelectableRow[] = [];
  for (let index = 0; index < visible.length; index += 1) {
    const prepared = visible[index];
    const child = viewport.children[index];
    if (
      prepared === undefined ||
      prepared.kind !== "text" ||
      child === undefined ||
      child.key === undefined
    ) {
      continue;
    }
    if (
      prepared.item.style.role === "feedback-receipt" ||
      !isReadableChatKey(prepared.item.key)
    ) {
      continue;
    }
    const bounds = boxBounds(frame, child);
    if (bounds === undefined) {
      continue;
    }
    const continuation = prepared.continuation === true;
    const gutter =
      prepared.item.mark !== undefined || prepared.label.startsWith("      ")
        ? CHAT_STAGED_PREFIX
        : CHAT_PLAIN_PREFIX;
    const prefix = continuation ? (prepared.indent ?? gutter) : gutter;
    const content = child.text ?? "";
    const textSlice = content.length >= prefix ? content.slice(prefix) : "";
    found.push({
      pane: "chat",
      key: child.key,
      row: Math.floor(bounds.y),
      startColumn: Math.floor(bounds.x) + prefix,
      prefixChars: prefix,
      text: textSlice,
      continuation,
    });
  }
  return found;
}

function rawTranscriptRows(frame: ReplCommittedFrame): readonly RawSelectableRow[] {
  const sequence = frame.context.sessions;
  const win = frame.context.admission.windows.get(SESSIONS_WINDOW);
  const viewport = viewportBox(frame, SESSIONS_WINDOW);
  if (sequence === undefined || win === undefined || viewport === undefined) {
    return [];
  }
  const visible = sequence.rows.slice(win.from, win.from + win.count);
  const found: RawSelectableRow[] = [];
  for (let index = 0; index < visible.length; index += 1) {
    const prepared = visible[index];
    const child = viewport.children[index];
    if (prepared === undefined || child === undefined || child.key === undefined) {
      continue;
    }
    if (!isReadableTranscriptKey(prepared.key)) {
      continue;
    }
    const bounds = boxBounds(frame, child);
    if (bounds === undefined) {
      continue;
    }
    const content = child.text ?? "";
    if (content.length <= TRANSCRIPT_PREFIX) {
      continue;
    }
    found.push({
      pane: "transcript",
      key: child.key,
      row: Math.floor(bounds.y),
      startColumn: Math.floor(bounds.x) + TRANSCRIPT_PREFIX,
      prefixChars: TRANSCRIPT_PREFIX,
      text: content.slice(TRANSCRIPT_PREFIX),
      continuation: false,
    });
  }
  return found;
}

function rawInspectionRows(frame: ReplCommittedFrame): readonly RawSelectableRow[] {
  if (!isReadableDrawer(frame.view)) {
    return [];
  }
  const viewport = viewportBox(frame, DRAWER_WINDOW);
  if (viewport === undefined) {
    return [];
  }
  const detailByKey = new Map<string, ReplFittedLine>();
  for (const piece of frame.context.details ?? []) {
    detailByKey.set(piece.key, piece);
  }
  const found: RawSelectableRow[] = [];
  for (const child of viewport.children) {
    if (child.control || child.key === undefined) {
      continue;
    }
    if (
      child.key === "drawer:empty" ||
      child.key === "drawer:permission:anchor" ||
      child.key === "drawer:permission:dismissal"
    ) {
      continue;
    }
    const bounds = boxBounds(frame, child);
    if (bounds === undefined) {
      continue;
    }
    const raw = (child.text ?? "").trimEnd();
    if (raw.length === 0) {
      continue;
    }
    let piece = detailByKey.get(child.key);
    if (piece === undefined && child.key === "drawer:reading:anchor") {
      piece = (frame.context.details ?? []).find(
        (candidate) => `${" ".repeat(candidate.indent)}${candidate.text}` === raw,
      );
    }
    const prefix = piece === undefined ? 0 : piece.indent;
    const textSlice = piece === undefined ? raw : piece.text;
    found.push({
      pane: "inspection",
      key: child.key,
      row: Math.floor(bounds.y),
      startColumn: Math.floor(bounds.x) + prefix,
      prefixChars: prefix,
      text: textSlice,
      continuation: piece?.continuation === true,
    });
  }
  return found;
}

function* measureRows(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  rawRows: readonly RawSelectableRow[],
): Operation<Result<readonly ReplSelectableRow[]>> {
  const nonAsciiIndices: number[] = [];
  const rowBoundaries = new Map<number, readonly number[]>();
  const prefixes: string[] = [];
  for (let index = 0; index < rawRows.length; index += 1) {
    const raw = rawRows[index];
    if (ASCII_PRINTABLE.test(raw.text)) {
      continue;
    }
    const stops = boundaries(raw.text);
    nonAsciiIndices.push(index);
    rowBoundaries.set(index, stops);
    for (const offset of stops) {
      prefixes.push(raw.text.slice(0, offset));
    }
  }
  let measuredWidths: readonly number[] = [];
  if (prefixes.length > 0) {
    const measured = yield* measureCellWidths(renderer, size, prefixes);
    if (!measured.ok) {
      return measured;
    }
    measuredWidths = measured.value;
  }
  const nonAsciiSet = new Set(nonAsciiIndices);
  let cursor = 0;
  const rows: ReplSelectableRow[] = [];
  for (let index = 0; index < rawRows.length; index += 1) {
    const raw = rawRows[index];
    if (!nonAsciiSet.has(index)) {
      const stops = Array.from({ length: raw.text.length + 1 }, (_, at) => ({
        offset: at,
        column: raw.startColumn + at,
      }));
      rows.push({
        ...raw,
        endColumn: raw.startColumn + raw.text.length,
        stops,
      });
      continue;
    }
    const offsets = rowBoundaries.get(index) ?? [0];
    const stops = offsets.map((offset) => ({
      offset,
      column: raw.startColumn + (measuredWidths[cursor++] ?? 0),
    }));
    const endColumn = stops.at(-1)?.column ?? raw.startColumn;
    rows.push({
      ...raw,
      endColumn,
      stops,
    });
  }
  return Ok(rows);
}

function graphemeAt(
  row: ReplSelectableRow,
  column: number,
): { readonly start: number; readonly end: number } {
  if (row.stops.length <= 1) {
    return { start: 0, end: 0 };
  }
  if (column < row.startColumn) {
    return { start: 0, end: 0 };
  }
  if (column >= row.endColumn) {
    return { start: row.text.length, end: row.text.length };
  }
  for (let index = 0; index < row.stops.length - 1; index += 1) {
    if (row.stops[index].column <= column && column < row.stops[index + 1].column) {
      return { start: row.stops[index].offset, end: row.stops[index + 1].offset };
    }
  }
  const last = row.stops.length - 2;
  return { start: row.stops[last].offset, end: row.stops[last + 1].offset };
}

function paneContaining(
  frame: ReplCommittedFrame,
  at: ReplPointerAt,
): ReplReadablePane | undefined {
  const drawerViewport = viewportBox(frame, DRAWER_WINDOW);
  if (drawerViewport !== undefined && isReadableDrawer(frame.view)) {
    const bounds = boxBounds(frame, drawerViewport);
    if (bounds !== undefined && containsPoint(bounds, at)) {
      return "inspection";
    }
  }
  if (modalOpen(frame.view)) {
    return undefined;
  }
  const drawerLayer = frame.rendered.map.regionOf("box:drawer:layer");
  if (drawerLayer !== undefined && containsPoint(drawerLayer, at)) {
    return undefined;
  }
  for (const [windowName, pane] of [
    [READING_WINDOW, "reading"],
    [SIDEKICK_WINDOW, "chat"],
    [SESSIONS_WINDOW, "transcript"],
  ] satisfies readonly (readonly [string, ReplReadablePane])[]) {
    const viewport = viewportBox(frame, windowName);
    if (viewport === undefined) {
      continue;
    }
    const bounds = boxBounds(frame, viewport);
    if (bounds !== undefined && containsPoint(bounds, at)) {
      return pane;
    }
  }
  return undefined;
}

/** Hit-test a pointer press against readable text in a single pane. */
export function* hitReadablePane(
  renderer: ReplRenderer,
  frame: ReplCommittedFrame,
  at: ReplPointerAt,
): Operation<Result<ReplReadableHit | undefined>> {
  const pane = paneContaining(frame, at);
  if (pane === undefined) {
    return Ok(undefined);
  }
  const rawRows =
    pane === "reading"
      ? rawReadingRows(frame)
      : pane === "chat"
        ? rawChatRows(frame)
        : pane === "transcript"
          ? rawTranscriptRows(frame)
          : rawInspectionRows(frame);
  if (rawRows.length === 0) {
    return Ok(undefined);
  }
  const measured = yield* measureRows(renderer, frame.view.size, rawRows);
  if (!measured.ok) {
    return measured;
  }
  const rows = measured.value;
  const rowIndex = rows.findIndex(
    (one) => one.row === at.row && at.column >= one.startColumn && at.column < one.endColumn,
  );
  if (rowIndex < 0) {
    return Ok(undefined);
  }
  return Ok({
    pane,
    rows,
    anchor: { rowIndex, ...graphemeAt(rows[rowIndex], at.column) },
  });
}

/** Clamp any pointer coordinate strictly to the rows of the originating pane. */
export function clampReadablePoint(
  rows: readonly ReplSelectableRow[],
  at: ReplPointerAt,
): ReplSelectionPoint {
  if (rows.length === 0) {
    return { rowIndex: 0, start: 0, end: 0 };
  }
  if (at.row < rows[0].row) {
    return { rowIndex: 0, start: 0, end: 0 };
  }
  const lastIndex = rows.length - 1;
  if (at.row > rows[lastIndex].row) {
    const end = rows[lastIndex].text.length;
    return { rowIndex: lastIndex, start: end, end };
  }
  let best = 0;
  let bestDistance = Math.abs(rows[0].row - at.row);
  for (let index = 1; index < rows.length; index += 1) {
    const distance = Math.abs(rows[index].row - at.row);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return { rowIndex: best, ...graphemeAt(rows[best], at.column) };
}

function orderedBounds(
  anchor: ReplSelectionPoint,
  current: ReplSelectionPoint,
): {
  readonly startRow: number;
  readonly startOffset: number;
  readonly endRow: number;
  readonly endOffset: number;
} {
  const forward =
    anchor.rowIndex < current.rowIndex ||
    (anchor.rowIndex === current.rowIndex && anchor.start <= current.start);
  return forward
    ? {
        startRow: anchor.rowIndex,
        startOffset: anchor.start,
        endRow: current.rowIndex,
        endOffset: current.end,
      }
    : {
        startRow: current.rowIndex,
        startOffset: current.start,
        endRow: anchor.rowIndex,
        endOffset: anchor.end,
      };
}

/** Extract the logical selected text across rows, joining visual wraps and preserving LF. */
export function extractSelectedText(
  rows: readonly ReplSelectableRow[],
  anchor: ReplSelectionPoint,
  current: ReplSelectionPoint,
): string {
  if (rows.length === 0) {
    return "";
  }
  const { startRow, startOffset, endRow, endOffset } = orderedBounds(anchor, current);
  let output = "";
  for (let index = startRow; index <= endRow; index += 1) {
    const row = rows[index];
    if (row === undefined) {
      continue;
    }
    const from = index === startRow ? startOffset : 0;
    const to = index === endRow ? endOffset : row.text.length;
    if (index > startRow && !row.continuation) {
      output += "\n";
    }
    output += row.text.slice(from, to);
  }
  return output;
}

/** Compute per-box highlight slices (in rendered string UTF-16 offsets) for active selection. */
export function readableHighlights(
  rows: readonly ReplSelectableRow[],
  anchor: ReplSelectionPoint,
  current: ReplSelectionPoint,
): ReadonlyMap<string, { readonly from: number; readonly to: number }> {
  const map = new Map<string, { readonly from: number; readonly to: number }>();
  if (rows.length === 0) {
    return map;
  }
  const { startRow, startOffset, endRow, endOffset } = orderedBounds(anchor, current);
  for (let index = startRow; index <= endRow; index += 1) {
    const row = rows[index];
    if (row === undefined) {
      continue;
    }
    const from = index === startRow ? startOffset : 0;
    const to = index === endRow ? endOffset : row.text.length;
    if (to > from) {
      map.set(row.key, { from: row.prefixChars + from, to: row.prefixChars + to });
    }
  }
  return map;
}

/**
 * Draw one transient confirmed-copy receipt at the lower-right edge of the
 * terminal, immediately above the footer, without altering layout or targets.
 */
export function copyReceiptOps(
  size: ReplTerminalSize,
  footerTop: number | undefined,
  label: string,
): Op[] {
  const pill = ` ${label} `;
  const width = Math.min(size.columns, pill.length);
  const shown = pill.slice(0, width);
  const x = Math.max(0, size.columns - width);
  const y = Math.max(1, (footerTop ?? size.rows - 1) - 1);
  return [
    open("copy-receipt", {
      layout: { width: fixed(width), height: fixed(1) },
      bg: terminalColour(REPL_PALETTE.copyReceiptSurface),
      floating: {
        attachTo: "root",
        x,
        y,
        zIndex: 12,
        pointerCaptureMode: "passthrough",
      },
    }),
    text(shown, {
      color: terminalColour(REPL_PALETTE.copyReceiptInk),
      bg: terminalColour(REPL_PALETTE.copyReceiptSurface),
      attrs: BOLD,
    }),
    close(),
  ];
}
