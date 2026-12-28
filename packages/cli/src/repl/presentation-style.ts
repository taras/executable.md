/**
 * Map typed row roles to colour, weight and surface in one pure, private module.
 * No model, host Api, Journal access or mutable state reaches this mapping.
 *
 * The reading supplies role, selection and history. Focus adds a surface and
 * emphasizes the label after reconciliation, leaving the measured width intact.
 *
 * Text remains sufficient without colour: outcomes spell `[ok]` or `[err]`, the
 * open tab has a line under it, and a screen that draws no colour makes the
 * focused control's label bold and underlined.
 */

import { rgba } from "../../generated/tty/mod.js";
import type { TerminalColour, TerminalStyle } from "./terminal-passage.ts";

/**
 * What one row is, out of the closed set this screen draws.
 *
 * Assigned from the typed reading that produced the row — a transcript record's
 * kind, an entry's terminal status, a form field's part — never from the text
 * that came out or from how the row's key is spelled. Arbitrary document and
 * provider text has no role of its own and reads as `source`, which is what
 * ordinary prose looks like.
 */
export type ReplPresentationRole =
  | "subdued-strikethrough"
  | "emphasis"
  /** A pane's own name. */
  | "pane-heading"
  /** Document text and ordinary prose, and whatever has no stronger reading. */
  | "source"
  /** A heading written in the source being shown. */
  | "source-heading"
  /** An HTML comment written in the source, its markers included. */
  | "source-comment"
  /**
   * Written Markdown emphasis and a link's label: the row's own colour, with
   * the weight, slant or underline the Markdown asked for.
   */
  | "markdown-strong"
  | "markdown-em"
  | "markdown-link"
  /** Written Markdown code, inline or fenced. */
  | "markdown-code"
  /** The characters that open and close a tag: `<`, `</`, `>`, `/>`. */
  | "xmd-delimiter"
  /** What a tag is called. */
  | "xmd-tag"
  /** What an attribute is called, and what a JSON key is. */
  | "xmd-attribute"
  /** A quoted attribute value, its quotes included. */
  | "xmd-value"
  /** The braces around a reference, and a JSON boolean. */
  | "reference-brace"
  /** What a reference names. */
  | "reference-content"
  | "json-number"
  | "json-string"
  | "json-null"
  /** Characters that join a reading rather than say anything themselves. */
  | "punctuation"
  /** The blank cells in front of a control's label, which focus never underlines. */
  | "control-room"
  /** The title over the draft while it holds focus. */
  | "focused-title"
  /** The line under the tab whose view is open. */
  | "tab-line"
  /** A line across a pane, between its parts. */
  | "divider"
  /** The edge a focused row starts with. */
  | "focus-edge"
  /** The button that opens a question nobody has answered yet. */
  | "answer-title"
  /** What a restore is doing now. */
  | "restore-active"
  | "caret"
  | "selection"
  /** What a run produced: the thing a reader came for. */
  | "output"
  /** Facts about an event rather than its result. */
  | "metadata"
  /** What the execution is doing, and what that means for submitting. */
  | "status"
  /** A root that closed `ok`. */
  | "successful-outcome"
  /** A root that closed `err`, and a refusal of something asked for. */
  | "failed-outcome"
  /** Output its command wrote in bold and one of the three colours it can keep. */
  | "successful-strong"
  | "failed-strong"
  | "metadata-strong"
  /**
   * A root that was stopped rather than one that failed.
   *
   * Its own reading, because an interruption is not the run going wrong: what
   * it completed stands and what it printed is partial. The word says so too,
   * so the colour is never the only thing that does.
   */
  | "interrupted-outcome"
  /** Something that has not settled, and the affordance that attends to it. */
  | "waiting"
  /** The heading over what the Sidekick asks. */
  | "waiting-strong"
  /** The Sidekick's loop toggle while it is on. */
  | "loop-on"
  /** The Sidekick's loop toggle while it is off, which focus does not brighten. */
  | "loop-off"
  /** A filled button's title while it has something to act on. */
  | "button-title"
  /** The title of a button that stops the Round or Sidekick. */
  | "stop-title"
  /** A control that has nothing to act on yet. */
  | "inactive"
  /** The mark before the option a choice field holds. */
  | "option-chosen"
  /** The button that submits an answer form or the Round draft. */
  | "submit-title"
  /** What a field of an answer form is called. */
  | "form-label"
  /** One option of a choice field, on the drawer's own surface. */
  | "form-option"
  /** The filled row a text field of an answer form is typed into. */
  | "form-value"
  | "outlined-value"
  /** The edge that row starts with, and the same edge on an answer that was refused. */
  | "form-edge"
  | "form-edge-invalid"
  /** Something activating does. */
  | "action"
  | "action-label"
  | "configure-agent"
  | "configure-agent-value"
  | "configure-model"
  | "configure-dim"
  /** A navigation control that keeps the surface of its pane. */
  | "navigate"
  /** The name of the reading a drawer is showing. */
  | "drawer-title"
  /** What a field is called. */
  | "field-label"
  /** What a field means, or where a record came from. */
  | "field-hint"
  /** A value being edited. */
  | "field-value"
  /** The line the next entry is typed on. */
  | "draft"
  /** A retained position, and the band that holds them. */
  | "history"
  /** The rail beside a reading, saying which region an element occupies. */
  | "rail-pending"
  | "rail-active"
  | "rail-waiting"
  | "rail-exit"
  | "rail-settled"
  /** What one call of one element is doing, as its glyph and its word. */
  | "lifecycle-enter"
  | "lifecycle-active"
  | "lifecycle-waiting"
  | "lifecycle-exit"
  | "lifecycle-settled"
  | "lifecycle-failed"
  /** The History band: its rule, its title, and what each mark on it is. */
  | "history-rail"
  | "history-title"
  | "history-entry-earlier"
  | "history-tick-earlier"
  | "history-minor-earlier"
  | "history-entry-later"
  | "history-minor-later"
  | "history-selected"
  | "history-head-live"
  | "history-head"
  /**
   * Who a message or a row of agent work came from, as its marker says.
   *
   * A person at this screen, the Sidekick, an entry's agent, an attached client
   * and the REPL's own entry work. The marker spells the origin as well, so the
   * colour is never the only thing saying it.
   */
  | "origin-person"
  | "origin-sidekick"
  | "origin-agent"
  | "origin-attachment"
  | "origin-repl"
  | "feedback-receipt"
  /** A message waiting behind the active exchange. */
  | "queued"
  /** A step still running, marked where its Output stands, on the top bar's surface. */
  | "running-band";

/**
 * What kind of control a row is, which decides how it shows focus.
 *
 * A `button`, a `tab` and a round `number` fill with the focus colour. A `row`
 * keeps the quieter surface a selected row has, because the focus colour across
 * a whole pane is too loud, and starts with an edge in the focus colour.
 */
export type ReplControlKind = "button" | "tab" | "number" | "row";

/**
 * One row's presentation facts, as the reading settles them.
 *
 * `selected` is what the resolved route is pointing at; `inspected` is whether
 * this reading is a retained position rather than the live head. Both are facts
 * about the model, so both survive focus moving away.
 */
export interface ReplRowStyle {
  readonly role: ReplPresentationRole;
  readonly selected: boolean;
  readonly inspected: boolean;
  /** Which kind of control this is, or none for a row nothing activates. */
  readonly control?: ReplControlKind;
}

/** The same facts, for a row that is a control of this kind. */
export function controlStyle(style: ReplRowStyle, control: ReplControlKind): ReplRowStyle {
  return Object.freeze({ ...style, control });
}

export function styleOf(
  role: ReplPresentationRole,
  facts: { readonly selected?: boolean; readonly inspected?: boolean } = {},
): ReplRowStyle {
  return Object.freeze({
    role,
    selected: facts.selected === true,
    inspected: facts.inspected === true,
  });
}

/** Ordinary prose at the live head, which is what unclassified text reads as. */
export const ORDINARY: ReplRowStyle = styleOf("source");

/**
 * The colours this screen is drawn in, as 24-bit values.
 *
 * Stated the way the accepted palette states them and the way a terminal reports
 * them back, so what a test reads out of the cells it inspected is comparable to
 * what was asked for without re-deriving either. `terminalColour` is what turns
 * one into the value the engine takes.
 */
export const REPL_PALETTE = Object.freeze({
  /** Document text and ordinary prose. */
  source: 0xc8d2d9,
  /** A result, which outranks the metadata around it. */
  output: 0xe6ecf1,
  /** A heading, a drawer's title, something you activate. */
  heading: 0xcfe0ea,
  /** Subordinate facts: metadata, a hint, where a record came from. */
  muted: 0x7b858d,
  feedbackReceipt: 0x939da5,
  /** What a field is called, and the one JSON value that is an absence. */
  label: 0x8b959c,
  /** A heading written in the source being shown. */
  sourceHeading: 0xc7c4e6,
  /** What opens and closes a tag. */
  delimiter: 0x4e8b9c,
  /** What an attribute is called, and what a JSON key is. */
  attribute: 0x8fa7b8,
  /** A quoted attribute value. */
  quoted: 0xd6b477,
  /** The braces around a reference, and a JSON boolean. */
  brace: 0x9b8ed0,
  /** What a reference names. */
  reference: 0xb7aee0,
  number: 0xd69a6a,
  string: 0x9ec49a,
  /** Characters that join a reading rather than say anything themselves. */
  punctuation: 0x7c868d,
  success: 0x5aa87c,
  failure: 0xc2766e,
  restoreFailureSurface: 0x201517,
  restoreFailureEdge: 0x65403c,
  waiting: 0xc99a3f,
  /** Where the next keystroke lands. */
  focus: 0x7fd3e8,
  focusHint: 0xffd35a,
  /** The text of a control filled with the focus colour or the answer colour. */
  filledInk: 0x0b0d0f,
  /** The fill of the buttons that open a waiting question, until they hold focus. */
  answerSurface: 0xd3a347,
  /** The fill of a text field of an answer form. */
  formFieldSurface: 0x1c262d,
  /**
   * Behind a selected row, a focused row and the current round number, for the
   * whole width the frame measured it at. A focused row also starts with an edge
   * in the focus colour, which is what tells it from a selected one.
   */
  highlightSurface: 0x30505e,
  /** Highlight surface for selected text inside a readable pane or editor. */
  selectionSurface: 0x2a4f66,
  /** Surface and ink for the transient confirmed-copy receipt overlay. */
  copyReceiptSurface: 0x1a303d,
  copyReceiptInk: 0xe6ecf1,
  /** A retained reading, and the band that holds the positions. */
  historical: 0xc9a86a,
  historySurface: 0x08090b,
  draftSurface: 0x0a0d0f,
  fieldSurface: 0x090c0e,
  /** Whatever no pane, drawer or footer row of its own covers. */
  applicationSurface: 0x0b0d0f,
  /** The rectangle a drawer covers the body with. */
  drawerSurface: 0x0e1316,
  /** The transcript's own surface. */
  centreSurface: 0x0c0e11,
  /** The sidebar's. */
  sideSurface: 0x101820,
  /** The right column's, under whichever of its two tabs is selected. */
  rightSurface: 0x131d26,
  /**
   * What a pane's own title row is drawn on.
   *
   * A surface of its own rather than the pane's, because a title that shared
   * the surface under it is a line of the reading rather than the band naming
   * it — and this screen's two titles name two different columns, so they are
   * two values.
   */
  transcriptHeaderSurface: 0x17212a,
  inspectionHeaderSurface: 0x1b2935,
  /**
   * What parts one reading from the next, in the two roles that need it.
   *
   * One constant served both until #883, and that is exactly what it could not
   * do: a column divider runs the height of the body and separates two columns
   * a reader navigates between, while a chrome edge is the single rule that
   * closes a header or opens the footer. The accepted separation gives the
   * divider the stronger value, so neither can be derived from the other.
   */
  columnDivider: 0x60788a,
  chromeEdge: 0x3f5363,
  /** An element one call of which has been entered. */
  lifecycleEnter: 0x5aa87c,
  /** One that is expanding. */
  lifecycleActive: 0x7fd3e8,
  /** One that is waiting on somebody. */
  lifecycleWaiting: 0xc99a3f,
  /** One whose body returned and whose resources are being released. */
  lifecycleExit: 0xc2766e,
  /** One that finished. */
  lifecycleSettled: 0x4f8468,
  /** One that failed. */
  lifecycleFailed: 0xd24b3f,
  /**
   * The rails beside a reading, one per phase the occupied region is in.
   *
   * Dimmer than the badge of the same phase on purpose: a rail runs the whole
   * height of an element and says only *where* it is, so it must not compete
   * with the text it encloses or with the badge that says what the phase is.
   */
  railActive: 0x2f6272,
  railWaiting: 0x4a3a1c,
  railExit: 0x5d3c39,
  railSettled: 0x2e3c35,
  /** Source nothing has been observed in. Not a phase: an absence of one. */
  railPending: 0x252b30,

  /** The horizontal rule the History rail's marks stand on. */
  historyRail: 0x141a1f,
  /** What the band calls itself. */
  historyTitle: 0x8b959c,
  /**
   * A position at or before what is being read, and one after it.
   *
   * Two categories, each with its own pair: an entry is the coarse mark a
   * reader navigates by and a minor position is everything else. "Later"
   * means later in the recorded order than the selection — dimmer because it
   * is where a reader could go, not where they are.
   */
  historyEntryEarlier: 0xb8c4cc,
  historyTickEarlier: 0xe6ecf1,
  historyMinorEarlier: 0x7fd3e8,
  historyEntryLater: 0x5d666e,
  historyMinorLater: 0x4e565d,
  /** The retained position being read: its diamond, junction and caption. */
  historySelected: 0xc9a86a,
  /** The head, when this process is running something. */
  historyHeadLive: 0x7fd3e8,
  /** Every other head state, `SELECTED · HEAD`, and the empty message. */
  historyHead: 0x7b858d,

  /**
   * The staged workspace composition's own grounds, from the #971 reference.
   *
   * Separate members rather than new values for the ones above, because the
   * ordinary composition keeps its accepted surfaces while this one is under
   * image review.
   */
  /** The identity row and the guidance row. */
  chromeSurface: 0x11171b,
  /** The Transcript column. */
  transcriptPaneSurface: 0x0c1014,
  /** The Bindings/Sidekick column. */
  conversationSurface: 0x0a0c0e,
  /** A column's own header row. */
  paneHeaderSurface: 0x0e1215,
  /** The tray and the Sidekick's composer. */
  composerSurface: 0x0d1215,
  /** The fill of a button that does not hold focus. */
  buttonSurface: 0x26343e,
  /** A button's title while it has something to act on. */
  buttonTitle: 0xe6ecf0,
  /** A button's title while it has nothing to act on. */
  inactiveAction: 0x495259,
  /** The title of a button that stops the Round or Sidekick. */
  stopTitle: 0xc3756e,
  /** The Sidekick's loop toggle while it is on; off is muted. */
  loopOn: 0x7ed3e8,
  /** The one-cell rule between two columns. */
  paneDivider: 0x1c252b,
  /** The rule between a Round's Source and Output, fainter than a column's. */
  sideDivider: 0x1f2a31,
  /** A message waiting behind the active exchange. */
  queued: 0xa4aeb6,
  /** The origin markers, converted from the reference's OKLCH to sRGB. */
  originPerson: 0xe1e9ed,
  originSidekick: 0x8dceee,
  originAgent: 0xebb890,
  originAttachment: 0xd4b6eb,
  originRepl: 0x9fd3a9,
  /** The Round marker’s green at 14% over the Sidekick reading surface. */
  roundChipSurface: 0x1f2824,
  /** The person marker's pale grey at 14% over the Sidekick reading surface. */
  personChipSurface: 0x282b2d,
  personRule: 0x606467,
  /** The sixteen base colours a command names, readable on this theme's surfaces. */
  ansiBlack: 0x5f6a73,
  ansiRed: 0xd07c73,
  ansiGreen: 0x69b389,
  ansiYellow: 0xcfa24e,
  ansiBlue: 0x7aa7d9,
  ansiMagenta: 0xc49ad8,
  ansiCyan: 0x74c7d6,
  ansiWhite: 0xd5dde3,
  ansiBrightBlack: 0x7f8991,
  ansiBrightRed: 0xec9a92,
  ansiBrightGreen: 0x8ed0a8,
  ansiBrightYellow: 0xe8c67a,
  ansiBrightBlue: 0xa3c6ee,
  ansiBrightMagenta: 0xdcb9ec,
  ansiBrightCyan: 0x9fe0ec,
  ansiBrightWhite: 0xf4f8fa,
});

/**
 * Bold, as the installed engine spells a text attribute.
 *
 * The engine takes one byte of flags and emits the matching SGR, so weight is
 * stated as that flag rather than as an escape this product writes itself.
 */
export const BOLD = 1;
const FAINT = 2;
const ITALIC = 4;
const UNDERLINE = 8;
/** Swaps the terminal's own two colours, for a caret drawn without any other. */
export const INVERSE = 32;
const STRUCK = 64;

/** What one row's text is drawn with. */
export interface ReplTextStyle {
  /** 24-bit, as the palette states it. */
  readonly colour: number;
  readonly attrs: number;
}

/** Whether focus fills this control with the focus colour. */
export function fillsOnFocus(style: ReplRowStyle): boolean {
  return style.control === "button" || style.control === "tab" || style.control === "number";
}

/** Whether focus draws an edge in the first cell of this row. */
export function edgedOnFocus(style: ReplRowStyle): boolean {
  return style.control === "row";
}

/** The foreground one row's text takes, focus included. */
export function textStyleOf(
  style: ReplRowStyle,
  focused: boolean,
  colour?: boolean,
): ReplTextStyle {
  return runStyleOf(style.role, style, focused, colour);
}

/**
 * The foreground one run of a row's text takes.
 *
 * The run's own role decides the colour and the weight; the row it belongs to
 * decides whether a retained reading is being marked, which is a fact about the
 * row rather than about any of its characters.
 *
 * Focus makes the label bold. Where the screen draws no colour, nothing else
 * tells the focused label from the others, so it is underlined as well.
 */
export function runStyleOf(
  role: ReplPresentationRole,
  row: ReplRowStyle,
  focused: boolean,
  /** Whether the screen is drawn in colour. */
  colour = true,
): ReplTextStyle {
  const struck = row.role === "subdued-strikethrough";
  const labelled =
    focused &&
    role !== "control-room" &&
    role !== "focus-edge" &&
    row.role !== "form-value" &&
    row.role !== "outlined-value";
  if (focused && fillsOnFocus(row)) {
    return Object.freeze({
      // The loop toggle has no text that says it is off, so its ink still does.
      colour: row.role === "loop-off" ? REPL_PALETTE.inactiveAction : REPL_PALETTE.filledInk,
      attrs: (attrsOf(role) & ~UNDERLINE) | (labelled ? BOLD | (colour ? 0 : UNDERLINE) : 0),
    });
  }
  const current =
    row.selected && (row.control === "number" || row.control === "tab") && role !== "control-room";
  return Object.freeze({
    colour:
      (focused || row.selected) &&
      (role === "field-label" ||
        role === "metadata" ||
        role === "field-hint" ||
        role === "feedback-receipt")
        ? REPL_PALETTE.heading
        : focused && role === "form-edge"
          ? REPL_PALETTE.focus
          : row.control === "tab" && row.selected && role === "pane-heading"
            ? REPL_PALETTE.output
            : struck && !focused
              ? REPL_PALETTE.historical
              : colourOf(INHERITS_ROW_COLOUR.has(role) ? row.role : role, row.inspected),
    attrs:
      attrsOf(role) |
      (role === "focused-title" && !colour ? UNDERLINE : 0) |
      (struck ? 64 | (focused ? 0 : 2) : 0) |
      (current ? BOLD : 0) |
      (labelled ? BOLD | (colour ? 0 : UNDERLINE) : 0),
  });
}

/** Roles that say how text is written rather than what it is. */
const INHERITS_ROW_COLOUR: ReadonlySet<ReplPresentationRole> = new Set([
  "markdown-strong",
  "markdown-em",
  "markdown-link",
]);

/**
 * What one row's whole measured width is painted with, or none where the pane it
 * sits in supplies it.
 *
 * The row a reader chose and the control their next keystroke reaches are two
 * different facts. The focus colour as a fill means focus and nothing else, so a
 * selected row or number has a quieter surface and an open tab has none.
 */
export function surfaceOf(style: ReplRowStyle, focused: boolean): number | undefined {
  // The edge and the caret say this row holds focus. Its fill says it is a
  // place to type, and stays.
  if (style.role === "form-value") {
    return REPL_PALETTE.formFieldSurface;
  }
  // The outline around it shows focus and paints what is inside.
  if (style.role === "outlined-value") {
    return undefined;
  }
  if (focused && fillsOnFocus(style)) {
    return REPL_PALETTE.focus;
  }
  if (style.role === "answer-title") {
    return REPL_PALETTE.answerSurface;
  }
  if (style.role === "configure-agent") {
    return REPL_PALETTE.formFieldSurface;
  }
  if (style.role === "configure-model" && !focused) {
    return undefined;
  }
  if (focused || (style.selected && style.control !== "tab")) {
    return REPL_PALETTE.highlightSurface;
  }
  if (style.role === "draft") {
    return REPL_PALETTE.draftSurface;
  }
  if (style.role === "field-value") {
    return REPL_PALETTE.fieldSurface;
  }
  // Something you activate, wherever it is. A drawer's choices sit among the
  // lines explaining what they decide, and a reader has to be able to tell the
  // two apart before reading either — so a control carries the same surface the
  // draft does, which is this screen's other place a keystroke does something.
  if (style.role === "action") {
    return REPL_PALETTE.draftSurface;
  }
  if (style.role === "navigate") {
    return undefined;
  }
  if (style.role === "history") {
    return REPL_PALETTE.historySurface;
  }
  if (style.role === "running-band") {
    return REPL_PALETTE.chromeSurface;
  }
  return undefined;
}

/** The base sixteen terminal colours, in the order their indexes name them. */
const ANSI_COLOURS = [
  "ansiBlack",
  "ansiRed",
  "ansiGreen",
  "ansiYellow",
  "ansiBlue",
  "ansiMagenta",
  "ansiCyan",
  "ansiWhite",
  "ansiBrightBlack",
  "ansiBrightRed",
  "ansiBrightGreen",
  "ansiBrightYellow",
  "ansiBrightBlue",
  "ansiBrightMagenta",
  "ansiBrightCyan",
  "ansiBrightWhite",
] as const;

/**
 * A colour a command wrote, as the value the installed engine takes.
 *
 * The base sixteen are this theme's. Any other is the exact colour asked for,
 * marked by an alpha the engine does not draw: the light theme finds palette
 * colours by value, and one that happens to equal a palette colour is not one.
 */
function commandColour(colour: TerminalColour): number {
  const base = "index" in colour ? ANSI_COLOURS[colour.index] : undefined;
  if (base !== undefined) {
    return terminalColour(REPL_PALETTE[base]);
  }
  const value = "index" in colour ? indexedColour(colour.index) : colour.rgb;
  return rgba((value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff, 0xfe);
}

/** The fixed 6×6×6 cube and the gray ramp above the base sixteen. */
function indexedColour(index: number): number {
  if (index >= 232) {
    return (8 + (index - 232) * 10) * 0x010101;
  }
  const level = (step: number): number => (step === 0 ? 0 : 55 + step * 40);
  const at = index - 16;
  return (
    level(Math.floor(at / 36)) * 0x10000 + level(Math.floor(at / 6) % 6) * 0x100 + level(at % 6)
  );
}

/** What the engine draws text a command styled with, over its row's own colour. */
export function terminalInk(
  style: TerminalStyle,
  colour: number,
  attrs: number,
  fill: number | undefined,
): { readonly color: number; readonly bg?: number; readonly attrs?: number } {
  const bg = style.bg === undefined ? fill : commandColour(style.bg);
  const drawn =
    attrs |
    (style.bold ? BOLD : 0) |
    (style.faint ? FAINT : 0) |
    (style.italic ? ITALIC : 0) |
    (style.underline ? UNDERLINE : 0) |
    (style.inverse ? INVERSE : 0) |
    (style.struck ? STRUCK : 0);
  return {
    color: style.fg === undefined ? terminalColour(colour) : commandColour(style.fg),
    ...(bg === undefined ? {} : { bg }),
    ...(drawn === 0 ? {} : { attrs: drawn }),
  };
}

/** One palette colour, as the value the installed engine takes. */
export function terminalColour(colour: number): number {
  return rgba((colour >> 16) & 0xff, (colour >> 8) & 0xff, colour & 0xff);
}

function colourOf(role: ReplPresentationRole, inspected: boolean): number {
  // A retained reading is marked on the two rows that say which reading it is,
  // and nowhere else: accenting every source line of a historical prefix would
  // say the document had changed rather than that the position had.
  if (inspected && (role === "status" || role === "history")) {
    return REPL_PALETTE.historical;
  }
  switch (role) {
    case "subdued-strikethrough":
      return REPL_PALETTE.historical;
    case "emphasis":
    case "markdown-strong":
    case "markdown-em":
    case "focused-title":
    case "output":
    case "selection":
    case "field-value":
    case "form-label":
    case "form-value":
    case "outlined-value":
    case "configure-agent-value":
      return REPL_PALETTE.output;
    case "pane-heading":
    case "drawer-title":
    case "action":
    case "action-label":
    case "configure-model":
    case "configure-agent":
    case "navigate":
    case "markdown-link":
      return REPL_PALETTE.heading;
    case "field-label":
    case "json-null":
      return REPL_PALETTE.label;
    case "source-heading":
      return REPL_PALETTE.sourceHeading;
    case "xmd-delimiter":
      return REPL_PALETTE.delimiter;
    case "xmd-tag":
    case "tab-line":
    case "focus-edge":
    case "caret":
    case "option-chosen":
    case "submit-title":
    case "restore-active":
      return REPL_PALETTE.focus;
    case "answer-title":
      return REPL_PALETTE.filledInk;
    case "xmd-attribute":
      return REPL_PALETTE.attribute;
    case "xmd-value":
    case "markdown-code":
      return REPL_PALETTE.quoted;
    case "reference-brace":
      return REPL_PALETTE.brace;
    case "reference-content":
      return REPL_PALETTE.reference;
    case "json-number":
      return REPL_PALETTE.number;
    case "json-string":
      return REPL_PALETTE.string;
    case "punctuation":
      return REPL_PALETTE.punctuation;
    case "divider":
      return REPL_PALETTE.chromeEdge;
    case "metadata":
    case "metadata-strong":
    case "source-comment":
    case "field-hint":
    case "form-edge":
      return REPL_PALETTE.muted;
    case "loop-on":
      return REPL_PALETTE.loopOn;
    case "loop-off":
      return REPL_PALETTE.muted;
    case "button-title":
      return REPL_PALETTE.buttonTitle;
    case "stop-title":
      return REPL_PALETTE.stopTitle;
    case "configure-dim":
    case "inactive":
      return REPL_PALETTE.inactiveAction;
    case "successful-outcome":
    case "successful-strong":
      return REPL_PALETTE.success;
    case "failed-outcome":
    case "failed-strong":
    case "form-edge-invalid":
      return REPL_PALETTE.failure;
    case "interrupted-outcome":
      return REPL_PALETTE.muted;
    case "waiting":
    case "waiting-strong":
      return REPL_PALETTE.waiting;
    case "history":
      return REPL_PALETTE.historical;
    case "rail-pending":
      return REPL_PALETTE.railPending;
    case "rail-active":
      return REPL_PALETTE.railActive;
    case "rail-waiting":
      return REPL_PALETTE.railWaiting;
    case "rail-exit":
      return REPL_PALETTE.railExit;
    case "rail-settled":
      return REPL_PALETTE.railSettled;
    case "lifecycle-enter":
      return REPL_PALETTE.lifecycleEnter;
    case "lifecycle-active":
      return REPL_PALETTE.lifecycleActive;
    case "lifecycle-waiting":
      return REPL_PALETTE.lifecycleWaiting;
    case "lifecycle-exit":
      return REPL_PALETTE.lifecycleExit;
    case "lifecycle-settled":
      return REPL_PALETTE.lifecycleSettled;
    case "lifecycle-failed":
      return REPL_PALETTE.lifecycleFailed;
    case "history-rail":
      return REPL_PALETTE.historyRail;
    case "history-title":
      return REPL_PALETTE.historyTitle;
    case "history-entry-earlier":
      return REPL_PALETTE.historyEntryEarlier;
    case "history-tick-earlier":
      return REPL_PALETTE.historyTickEarlier;
    case "history-minor-earlier":
      return REPL_PALETTE.historyMinorEarlier;
    case "history-entry-later":
      return REPL_PALETTE.historyEntryLater;
    case "history-minor-later":
      return REPL_PALETTE.historyMinorLater;
    case "history-selected":
      return REPL_PALETTE.historySelected;
    case "history-head-live":
      return REPL_PALETTE.historyHeadLive;
    case "history-head":
      return REPL_PALETTE.historyHead;
    case "feedback-receipt":
      return REPL_PALETTE.feedbackReceipt;
    case "origin-person":
      return REPL_PALETTE.originPerson;
    case "origin-sidekick":
      return REPL_PALETTE.originSidekick;
    case "origin-agent":
      return REPL_PALETTE.originAgent;
    case "origin-attachment":
      return REPL_PALETTE.originAttachment;
    case "origin-repl":
      return REPL_PALETTE.originRepl;
    case "queued":
      return REPL_PALETTE.queued;
    case "running-band":
      return REPL_PALETTE.muted;
    case "control-room":
    case "source":
    case "status":
    case "draft":
    case "form-option":
      return REPL_PALETTE.source;
  }
}

function attrsOf(role: ReplPresentationRole): number {
  switch (role) {
    case "emphasis":
    case "markdown-em":
      return ITALIC;
    case "markdown-link":
      return UNDERLINE;
    case "configure-dim":
    case "configure-agent":
      return BOLD;
    case "subdued-strikethrough":
      return 64 | 2;
    case "focused-title":
    case "answer-title":
    case "pane-heading":
    case "drawer-title":
    case "field-label":
    case "form-label":
    case "source-heading":
    case "markdown-strong":
    case "successful-strong":
    case "failed-strong":
    case "metadata-strong":
    case "waiting-strong":
      return BOLD;
    default:
      return 0;
  }
}
