/**
 * What the screen is made of, as constraints the terminal engine places.
 *
 * Presentation and nothing else. Layout states the product's geometry — which
 * profile a size gets, which regions a profile mounts, how wide a column is,
 * how far in the drawer sits, how many rows the footer keeps — and hands the
 * engine a tree of boxes expressing it. It computes no cell coordinate and no
 * capacity: where a box lands and how many rows a viewport holds are answers
 * the engine gives, which is why the same question cannot be asked twice and
 * answered differently.
 *
 * ## Four profiles, and a refusal
 *
 * `160x36` is wide, `120x30` is medium, `72x20` is narrow, and anything smaller
 * than narrow is a refusal rather than a squeezed layout. The refusal is
 * explicit and recovers on resize: nothing is torn down, and no control it hides
 * can be activated while it is showing.
 *
 * Wide and medium carry the sidebar, the transcript, the bindings/history
 * inspection column, the drawer layer and the fixed full-width footer. Narrow
 * keeps the drawer and the footer and gives the rest of the screen to one routed
 * content surface. The History band is five rows at every size.
 *
 * ## One box tree, two passes
 *
 * A box carries a stable structural id and, where a described node backs it, the
 * description key whose live node the committed frame draws it under. The
 * measurement pass draws the tree under structural ids with every scrolling
 * viewport empty, so it mounts nothing and publishes nothing; the committed pass
 * draws the admitted tree under live node ids. Both come from one builder, so a
 * measured region and the region drawn into it cannot disagree.
 *
 * Geometry is integer. `percent`, `alignX` and `alignY` place at half-cell
 * precision, and a bound naming a row that is not a row is a target a person
 * cannot hit — so every size and inset here is stated as whole cells.
 */

import { close, fixed, fit, grow, open, text } from "../../generated/tty/mod.js";
import type { Op, OpenElement, SizingAxis } from "../../generated/tty/mod.js";
import { runText, tokenRuns } from "./description.ts";
import { slicedRuns } from "./fitting.ts";
import type { ReplPreparedRail } from "./history-rail.ts";
import type { ReplTokenRun } from "./description.ts";
import {
  edgedOnFocus,
  INVERSE,
  REPL_PALETTE,
  runStyleOf,
  surfaceOf,
  terminalColour,
  terminalInk,
  textStyleOf,
} from "./presentation-style.ts";
import type { ReplRowStyle } from "./presentation-style.ts";
import type { ReplTerminalSize } from "./terminal.ts";

/** Which layout one size gets. */
export type ReplProfile = "wide" | "medium" | "narrow" | "too-small";

/** The named areas a frame can have. */
export type ReplRegion =
  | "sidebar"
  | "transcript"
  | "inspection"
  | "content"
  | "drawer"
  | "footer"
  | "refusal";

/** Integer cell geometry. */
export interface ReplBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The engine props one box is opened with. */
export type ReplBoxProps = Omit<OpenElement, "directive" | "id">;

/**
 * One box of the op tree, paired with whatever description mounts it.
 *
 * `id` is structural and exists before any node does, which is what the
 * measurement pass draws it under. `key` is the description key whose live node
 * the committed pass draws it under; a box with none is a container the engine
 * needs and the tree has never heard of, and it is drawn under its structural id
 * in both passes.
 *
 * `text` is the exact string measurement uses. A control's label is on the box as
 * well as in its description input, because how wide `fit()` makes it has to be
 * answerable before the node that renders it exists.
 */
export interface ReplBox {
  readonly id: string;
  readonly key: string | undefined;
  readonly region: ReplRegion | undefined;
  readonly props: ReplBoxProps;
  readonly text: string | undefined;
  /** Whether activating it means something. Decided by what it is. */
  readonly control: boolean;
  /**
   * What this row means, for the cells it is drawn in, or none for a container.
   *
   * Carried rather than derived: the facts that decide it are the application's
   * and exist before any node does, which is also why the measurement pass can
   * draw the same decoration the committed pass will. A box with none is
   * structure, and structure takes the surface of whatever it is inside.
   */
  readonly style: ReplRowStyle | undefined;
  /**
   * The stretches this row's text is made of, where its characters mean
   * different things, or none where the whole row reads as one thing.
   *
   * They apply only when they spell exactly the text being drawn. A row whose
   * mounted node contributed something else is drawn as one stretch under the
   * row's own role, because runs that said something about other characters
   * would be colouring text they were never built for.
   */
  readonly runs: readonly ReplTokenRun[] | undefined;
  readonly children: readonly ReplBox[];
}

/** One scrolling viewport, and the reading whose offset moves inside it. */
export interface ReplViewportSlot {
  /** The description key of the mounted viewport input owner. */
  readonly owner?: string;
  /** The clipped box the engine measures. */
  readonly id: string;
  readonly region: ReplRegion;
  /** The cells of that box in front of what its rows hold. */
  readonly gutter?: number;
  /**
   * Which window moves inside this viewport.
   *
   * Named, so the capacity the engine measured here and the offset the
   * application is holding are joined by something other than the order two
   * lists happen to be in.
   */
  readonly window: string;
}

/** One thing the action row was offered, and whether it can be activated. */
export interface ReplActionCandidate {
  readonly key: string;
  readonly id: string;
  /**
   * Whether this is a control.
   *
   * A control the row cannot hold whole is left out: half a control is
   * something a person can see and cannot reliably hit. An explanatory sentence
   * is not a control, so the row may shorten it instead — losing the end of a
   * reason is better than losing the reason.
   */
  readonly control: boolean;
}

/** The action row, and what was offered to it in priority order. */
export interface ReplActionSlot {
  readonly id: string;
  readonly controls: readonly ReplActionCandidate[];
}

/**
 * What one reading wants on screen, before anything measures it.
 *
 * Inert: identities, row order, control kind and the exact measurement text. No
 * focus store, no mounted node, no authority and no durable record — those
 * belong to the tree this is paired with, and a manifest that carried them would
 * be a second place to ask what is focused.
 */
export interface ReplLayoutManifest {
  readonly profile: ReplProfile;
  readonly size: ReplTerminalSize;
  readonly root: ReplBox;
  readonly viewports: readonly ReplViewportSlot[];
  readonly actions: ReplActionSlot | undefined;
  readonly regions: readonly { readonly region: ReplRegion; readonly id: string }[];
  /**
   * The border-free inside of each bordered pane, for the rows that go in it.
   *
   * A pane's own edges are part of the pane and not part of the room inside it,
   * so a row written to the outer bound would be two columns too wide — and a
   * row too wide for its column widens that column and publishes a hit box
   * reaching into the next one. Separate from `regions`, which keeps answering
   * for the pane itself: where a pane landed and how much room it has inside are
   * two different questions.
   */
  readonly contents: readonly {
    readonly region: ReplRegion;
    readonly id: string;
    /**
     * Which of a column's two widths this box answers for.
     *
     * `"pane"` is the border-free inside, which is what a heading band spans.
     * `"body"` is the inset inside that, which is what the rows under the
     * heading are built to. A column has both, they are four cells apart, and a
     * lookup that took whichever came first would build a header as narrow as
     * the reading under it.
     */
    readonly kind: "pane" | "body";
  }[];
  /** The History band, which comes from the model rather than from a node. */
  readonly history: ReplHistoryBand;
}

/** The narrow profile's size, which is also the minimum this REPL draws at. */
export const NARROW: ReplTerminalSize = { columns: 72, rows: 20 };
const MEDIUM: ReplTerminalSize = { columns: 120, rows: 30 };
const WIDE: ReplTerminalSize = { columns: 160, rows: 36 };

/**
 * The footer is one contextual status and action row, five History rows and the
 * draft.
 *
 * Fixed in that order at every size. The draft is last because it is the thing a
 * person is looking at while they type, and the action row is first because what
 * it offers changes while the two rows around it do not.
 */
export const FOOTER_ROWS = 7;
/** Five, at every size — imported for this module's own layout. */
import { HISTORY_ROWS } from "./history-rail.ts";

/**
 * How wide the sidebar is, at every profile that has one.
 *
 * Thirty-six at both, rather than a share of the terminal. The two readings in
 * this column are rows of text that must be legible whole: the longest state a
 * turn carries is `completed, not recorded yet`, and `All conversations
 * (filtered)` is the widest control. Thirty-six leaves thirty-two inside the
 * body's gutter and thirty past a control's leading cells, which is exactly the room the
 * old full-width wide sidebar had — so a row that fitted before fits now, at the
 * medium profile too, where it did not.
 *
 * This is the Product Owner's answer to a real conflict: an inset sidebar at the
 * old widths cut a turn's state in half, and `fitLabel` says a state cut in half
 * is a row saying something untrue. Width was chosen over shorter vocabulary.
 */
const SIDEBAR_COLUMNS = 36;

/**
 * How far the drawer sits in from the body it covers, as a share of it.
 *
 * An eighth on each axis, which is what makes the rectangle integer at every
 * supported size: wide `(20,3,120,23)`, medium `(15,2,90,19)` and narrow
 * `(9,1,54,11)`. Stated as one formula rather than three rectangles so a size
 * between them cannot fall through, and read back through `drawerRect()` so
 * nothing recomputes it.
 */
const DRAWER_SHARE = 8;

/**
 * The colour a drawer paints its whole rectangle with.
 *
 * Required for coverage rather than offered as style: a floating element without
 * a background lets what it covers show through from wherever its own text
 * stops, so the blank half of a short modal line would still be the transcript
 * underneath it.
 */
const DRAWER_BACKGROUND = terminalColour(REPL_PALETTE.drawerSurface);

/**
 * How far in from each side of its rectangle a drawer's rows start.
 *
 * One cell. The reference this screen follows separates a drawer's content from
 * its own edge with pixels, and a cell is the terminal's smallest version of
 * that — enough to tell a title from the text it is in front of, and not enough
 * to cost the content a column it needed.
 */
export const DRAWER_INSET = 1;

/** Which profile a size gets. */
export function profileFor(size: ReplTerminalSize): ReplProfile {
  if (size.columns < NARROW.columns || size.rows < NARROW.rows) {
    return "too-small";
  }
  if (size.columns >= WIDE.columns && size.rows >= WIDE.rows) {
    return "wide";
  }
  if (size.columns >= MEDIUM.columns && size.rows >= MEDIUM.rows) {
    return "medium";
  }
  return "narrow";
}

/** How many rows the body has: everything above the footer. */
export function bodyRows(size: ReplTerminalSize): number {
  return Math.max(0, size.rows - FOOTER_ROWS);
}

/** How wide the sidebar is, or none at a profile that has no columns. */
export function sidebarWidth(size: ReplTerminalSize): number | undefined {
  const profile = profileFor(size);
  return profile === "wide" || profile === "medium" ? SIDEBAR_COLUMNS : undefined;
}

/**
 * How wide the inspection column is, or none at a profile that has none.
 *
 * Half of whatever the sidebar leaves, in whole cells. A share rather than a
 * number, so the column grows with the terminal instead of staying the width
 * one terminal happened to be — and the right pane holds a conversation, which
 * is the reading that wants the room.
 *
 * The spare cell of an odd remainder goes to the Transcript, which takes what
 * is left of the row: one of them has to have it, and fractional geometry is
 * not an option. So 160 gives 62 and 62, and 161 gives 63 and 62.
 */
export function inspectionWidth(size: ReplTerminalSize): number | undefined {
  const profile = profileFor(size);
  const sidebar = sidebarWidth(size);
  if (sidebar === undefined || (profile !== "wide" && profile !== "medium")) {
    return undefined;
  }
  return Math.floor((size.columns - sidebar) / 2);
}

/**
 * The drawer's rectangle, in whole cells, or none where there is no frame.
 *
 * Over the body and above the footer rather than across it: a modal that covered
 * the draft would hide the thing the question is about.
 */
export function drawerRect(
  size: ReplTerminalSize,
  /**
   * Whether the staged composition's body is the one being covered.
   *
   * It keeps three rows around its body where the ordinary one keeps seven, and
   * its body starts below an identity row rather than at the top of the frame —
   * so a rectangle derived from the ordinary budget would hang off the bottom of
   * this screen and cover a row of chrome this one does not have there.
   */
  staged = false,
): ReplBounds | undefined {
  if (profileFor(size) === "too-small") {
    return undefined;
  }
  const body = staged ? workspaceBodyRows(size) : bodyRows(size);
  const top = staged ? workspaceTopRows(size) : 0;
  const x = Math.floor(size.columns / DRAWER_SHARE);
  const inset = Math.floor(body / DRAWER_SHARE);
  return Object.freeze({
    x,
    y: top + inset,
    width: size.columns - 2 * x,
    height: body - 2 * (staged ? inset + 1 : inset),
  });
}

/**
 * A route drawer's rectangle, moved clear of the guidance it must not cover.
 *
 * The body gained a row above each column's heading, and this layer floats at a
 * rectangle the terminal's size alone decides — so the row the gap pushed down
 * is a row the drawer would cover. The contextual guidance is in that position,
 * and a screen that stopped saying how to close the drawer in front of it is a
 * screen with no way out that it admits to.
 *
 * `guidanceBottom` is the row below the whole fitted block, measured by the
 * engine rather than counted here: the block is as many rows as its words need
 * at this width, so protecting a fixed number of them would protect the first
 * row of a wrapped block and hide the rest. The new top is the later of the old
 * top plus the gap and that bottom, which keeps the gap's own translation where
 * the guidance is shorter than it.
 *
 * The horizontal bounds and the bottom edge are the ones this drawer has always
 * had, so moving down spends the drawer's own window rather than reaching into
 * the footer. Half-open: a drawer beginning exactly at the block's bottom covers
 * none of it.
 *
 * None of this applies to the narrow outlet, which has no shared column and
 * takes no gap, or to the Sidekick's pane-local rectangles, which are its own.
 */
export function routeDrawerRect(
  size: ReplTerminalSize,
  guidanceBottom: number | undefined,
  staged = false,
  /**
   * Keep the staged right-hand column uncovered.
   *
   * A permission drawer stays over the Transcript and selected work, so the chat
   * that submitted the Round remains readable beside the request.
   */
  besideConversation = false,
  /** Whether the Sessions and Transcript column is folded away. */
  folded = false,
): ReplBounds | undefined {
  const conversation =
    staged && besideConversation ? workspaceConversationWidth(size, folded) : undefined;
  if (conversation !== undefined) {
    const body = drawerRect(size, staged);
    if (body !== undefined) {
      return Object.freeze({
        x: 0,
        y: workspaceTopRows(size),
        width: Math.max(0, size.columns - conversation),
        height: workspaceBodyRows(size),
      });
    }
  }
  const base = drawerRect(size, staged);
  // The staged composition draws its guidance below the body rather than above
  // its reading, so there is no block in this layer's way to move clear of.
  if (
    base === undefined ||
    staged ||
    profileFor(size) === "narrow" ||
    guidanceBottom === undefined
  ) {
    return base;
  }
  const bottom = base.y + base.height;
  const top = Math.min(bottom, Math.max(base.y + COLUMN_TOP_GAP, guidanceBottom));
  return Object.freeze({ x: base.x, y: top, width: base.width, height: bottom - top });
}

/**
 * The Sidekick question form's rectangle, inside the pane that owns it.
 *
 * Pane-local rather than whole-body, because the question belongs to the
 * Sidekick reading: a modal over the entire screen would cover the transcript
 * and the catalog a person is reading *about*, and would read as the entry's
 * drawer rather than this conversation's. In a wide or medium frame that pane is
 * the inspection column, so the rectangle starts where that column starts and
 * is exactly as wide. A narrow frame routes one outlet, so the pane is the body.
 *
 * Above the footer in every case, like every other drawer: the seven rows that
 * hold the way out, the band and the draft are never covered.
 *
 * One calculation, read back by measurement, admission, description, committed
 * drawing and hit testing alike — a second opinion about where this rectangle
 * is would be a drawer whose cells and whose targets disagreed.
 */
export function sidekickDrawerRect(
  size: ReplTerminalSize,
  staged = false,
  /** Whether the Sessions and Transcript column is folded away. */
  folded = false,
): ReplBounds | undefined {
  const profile = profileFor(size);
  if (profile === "too-small") {
    return undefined;
  }
  const inspection = staged ? workspaceConversationWidth(size, folded) : inspectionWidth(size);
  const width = inspection ?? size.columns;
  return Object.freeze({
    x: size.columns - width,
    y: staged ? workspaceTopRows(size) : 0,
    width,
    height: staged ? workspaceBodyRows(size) : bodyRows(size),
  });
}

/**
 * The History band as the frame holds it: five rows of inert runs, and the
 * columns its positions landed on.
 *
 * Prepared in `history-rail.ts` from engine measurements and handed here as
 * text and roles. Layout places it; it receives no Journal, no session, no
 * capability, no mounted focus and no authoritative outcome, and it decides
 * nothing about what the band says.
 */
export type ReplHistoryBand = ReplPreparedRail;

/** The one region a refusal has: the whole terminal, holding one sentence. */
export function refusalProps(): ReplBoxProps {
  return { layout: { width: grow(), height: grow() } };
}

/** The sentence a terminal too small to draw in shows, and nothing else. */
export function refusalText(size: ReplTerminalSize): string {
  return (
    `This REPL needs at least ${NARROW.columns}x${NARROW.rows}; this terminal is ` +
    `${size.columns}x${size.rows}. Make the window larger to carry on, or press ` +
    `Escape to leave the REPL.`
  );
}

/**
 * One row of a stacked region: as wide as the region, exactly one row tall.
 *
 * `width` states that, and stating it is what makes it true. A growing element
 * takes its minimum from its own **content**, so a row holding text longer than
 * its column measures as wide as that text: measured, one unwrapped canonical
 * location made a 92-column transcript report 128 and pushed the inspection
 * column off the frame, and every target inside such a row has a hit box
 * reaching columns it was never drawn in. Clipping the row fixes the width, but
 * makes each row a scroll container, and a screen's worth of them overruns the
 * engine's own array (`INTERNAL_ERROR: Clay attempted to make an out of bounds
 * array access`). Stating the width costs nothing and fixes both.
 *
 * `undefined` leaves it growing, for the one pass that has not measured a width
 * yet — which is also the pass that describes no text long enough to matter.
 */
export function rowProps(width: number | undefined): ReplBoxProps {
  return {
    layout: {
      width: width === undefined || width < 1 ? grow() : fixed(width),
      height: fixed(1),
    },
  };
}

/** A control of the action row: as wide as its own label. */
export const CONTROL_PROPS: ReplBoxProps = Object.freeze({
  layout: Object.freeze({ width: fit(), height: fixed(1) }),
});

/**
 * The whole terminal, stacked top to bottom, on the application's own surface.
 *
 * Painted here rather than left to the terminal's default, because the parts of
 * the screen no pane covers — the footer, the band, whatever a profile leaves
 * over — are still this application's. A frame that painted only its panes would
 * read as three lit columns on somebody's wallpaper.
 */
export function rootProps(size: ReplTerminalSize): ReplBoxProps {
  return {
    layout: { width: fixed(size.columns), height: fixed(size.rows), direction: "ttb" },
    bg: terminalColour(REPL_PALETTE.applicationSurface),
  };
}

/**
 * The body: whatever the footer does not take, in one left-to-right flow.
 *
 * `edged` closes the reading along the bottom, which is what separates it from
 * the footer below. The edge is a real row the engine takes out of the body, so
 * what a region has left to hold rows is measured with it rather than guessed
 * around it. A profile with no pane edges takes none here either, so the one
 * screen that gives everything to a single outlet keeps every row it had.
 */
export function bodyProps(edged: boolean): ReplBoxProps {
  const layout = { width: grow(), height: grow(), direction: "ltr" as const };
  if (!edged) {
    return { layout };
  }
  return { layout, border: { color: terminalColour(REPL_PALETTE.chromeEdge), bottom: 1 } };
}

/** How far a column's body sits in from the pane that holds it, on each side. */
export const BODY_GUTTER = 2;

/**
 * One column's body, inset from the pane that holds it.
 *
 * Two cells of gutter on each side, through the engine's own padding, so the
 * width every row inside is built to is the width the engine reports for this
 * box rather than a number subtracted somewhere else. The gutter is geometry:
 * it carries the pane's surface, holds no text and is no part of any row.
 *
 * The same inset for the Sidekick's chat, the Transcript's reading and the
 * sidebar's two lists, because they are the same thing — the part of a column a
 * person reads — and the Product Owner asked for them to match.
 *
 * The heading rows above are deliberately not in here. A column says what it is
 * across its whole width, and a heading indented to match the reading under it
 * would read as one more line of that reading.
 */
export function insetBodyProps(): ReplBoxProps {
  return {
    layout: {
      width: grow(),
      height: grow(),
      direction: "ttb",
      padding: { left: BODY_GUTTER, right: BODY_GUTTER },
    },
  };
}

/**
 * One row of a pane's header, on the surface that names the column.
 *
 * The same single row {@link rowProps} measures, with a background: what makes
 * it read as a header is the fill across the measured width, including the
 * cells the title's own text does not reach.
 */
export function headerRowProps(width: number | undefined, surface: number): ReplBoxProps {
  return { ...rowProps(width), bg: terminalColour(surface) };
}

/**
 * The gutter a header's own title sits in, inside a band that stays full width.
 *
 * A column's name lines up with what is under it, so the title is inset by the
 * same two cells the body is. The band keeps the whole inner width — it is what
 * draws the header surface and the rule that closes it — and only the row
 * holding the text moves, through the engine's padding rather than through
 * spaces put in front of the name.
 */
export function headerTitleProps(surface: number): ReplBoxProps {
  return {
    layout: {
      width: grow(),
      height: fit(),
      direction: "ttb",
      padding: { left: BODY_GUTTER, right: BODY_GUTTER },
    },
    bg: terminalColour(surface),
  };
}

/**
 * The band a pane's header rows sit in, closed by the accepted edge.
 *
 * `rows` is how many title rows it holds; the edge is one more, because a
 * border here is a real row the engine takes out of this box exactly as the
 * body's own rule is taken out of the body. That is what keeps the two passes
 * honest: the rows below are built to what the engine leaves after the edge,
 * so a measured region and the region drawn into it account for the same
 * decoration rather than one of them guessing it.
 *
 * The band carries the header surface too, so the edge row is drawn on the
 * header's own ground rather than on the reading beneath it.
 */
export function headerBandProps(rows: number, surface: number, topGap = 0): ReplBoxProps {
  return {
    layout: {
      width: grow(),
      height: fixed(rows + topGap + 1),
      direction: "ttb",
      padding: { top: topGap },
    },
    bg: terminalColour(surface),
    border: { color: terminalColour(REPL_PALETTE.chromeEdge), bottom: 1 },
  };
}

/** How far apart the two tabs of the right pane's header sit. */
export const TAB_GAP = 2;

/**
 * Where a row of tabs starts: its first tab's cell of fill, so that tab's label
 * stands in the column every label under it does. The XMD REPL button above them
 * starts there too.
 */
export const TAB_INSET = 2;

/** How far apart the Sidekick tray's filled buttons sit. */
export const BUTTON_GAP = 1;

/**
 * One filled button of the Sidekick tray: its marker room and title on the
 * button surface, with one cell of fill after the title. Focus still replaces
 * the fill with the focus surface, as it does for every control.
 */
export const BUTTON_PROPS: ReplBoxProps = Object.freeze({
  layout: Object.freeze({
    width: fit(),
    height: fixed(1),
    padding: Object.freeze({ right: 1 }),
  }),
  bg: terminalColour(REPL_PALETTE.buttonSurface),
});

/**
 * The tray's loop toggle: its marker cell, its glyph and one cell after, on the
 * pane's own surface. Focus fills all three with the focus surface.
 */
export const LOOP_PROPS: ReplBoxProps = Object.freeze({
  layout: Object.freeze({
    width: fit(),
    height: fixed(1),
    padding: Object.freeze({ right: 1 }),
  }),
});

/**
 * How many blank rows each shared column keeps above its first heading.
 *
 * Space asked for at the top of the three columns, taken as real layout padding
 * so the engine's own remainder is what the rows below are measured against. A
 * gap spent as a described blank row would be a mounted node with a hit box and
 * a Tab stop, and a reader would find a row there that selects nothing.
 *
 * Where a column has a header band, the band owns this space and paints it with
 * the header's own surface: the gap reads as the top of that band rather than as
 * a strip of the reading pushed down. The sidebar has no band and keeps it on
 * the pane, which is its own surface either way. Which box owns it changes no
 * vertical coordinate — the heading, the rule and the first body row are where
 * they were.
 */
export const COLUMN_TOP_GAP = 1;

/**
 * The right pane's header: both of its readings named once, side by side.
 *
 * One row and a gap, like the action row, because these two tabs are the same
 * kind of thing — controls that take exactly their own label and sit beside each
 * other. It is the pane's heading as well as the way between its readings, so it
 * carries the header surface across the whole measured width rather than only
 * the cells the two names reach.
 *
 * Clipped horizontally for the reason the action row is: a tab the column has no
 * room for must stop at the trailing edge instead of painting into the reading
 * beside it.
 */
export function tabRowProps(surface: number): ReplBoxProps {
  return {
    layout: { width: grow(), height: fixed(1), direction: "ltr", gap: TAB_GAP },
    bg: terminalColour(surface),
    clip: { horizontal: true },
  };
}

/**
 * One tab: as wide as its own name, on the header's surface.
 *
 * Self-sized rather than given a share of the row, so each tab's hit box is the
 * label a person is aiming at. Two children holding the old full-column width
 * would overlap, and the second would publish a box reaching out of the column.
 */
export function tabProps(surface: number): ReplBoxProps {
  return { layout: { width: fit(), height: fixed(1) }, bg: terminalColour(surface) };
}

/**
 * A pane with its own surface and the edge that starts it.
 *
 * The column keeps the width the product gives it, so the outer constraints are
 * unchanged and the edge comes out of the inside. What is left is the content
 * box below, which is the only honest answer to how wide a row in this pane may
 * be.
 *
 * One edge, on the side the pane begins at, so two panes side by side are parted
 * by a single rule rather than by each one's own: a reader sees where a column
 * starts, and the column beside it does not pay a second cell to say the same
 * thing twice.
 */
export function paneColumnProps(width: number | undefined, surface: number): ReplBoxProps {
  return {
    ...columnProps(width),
    bg: terminalColour(surface),
    border: { color: terminalColour(REPL_PALETTE.columnDivider), left: 1 },
  };
}

/** A pane with a surface and no edge of its own, like the one at the margin. */
export function paneProps(width: number | undefined, surface: number, topGap = 0): ReplBoxProps {
  return {
    ...columnProps(width),
    layout: {
      width: columnAxis(width),
      height: grow(),
      direction: "ttb",
      padding: { top: topGap },
    },
    bg: terminalColour(surface),
  };
}

/**
 * The inside of a bordered pane, which is what its rows are measured in.
 *
 * Border-free and stated as a box of its own, because a measured bound is the
 * only thing that can say how much room an edge left — and subtracting a border
 * count in the caller would be a second answer to a question the engine has
 * already answered.
 */
export function paneContentProps(topGap = 0): ReplBoxProps {
  return {
    layout: { width: grow(), height: grow(), direction: "ttb", padding: { top: topGap } },
  };
}

/** The Round editor's box, whose edge shows focus as the Sidekick composer's does. */
export function roundEditorOutlineProps(focused: boolean): ReplBoxProps {
  return {
    layout: {
      ...paneContentProps().layout,
      padding: { left: 1, right: 1 },
    },
    bg: terminalColour(REPL_PALETTE.draftSurface),
    border: {
      color: terminalColour(focused ? REPL_PALETTE.focus : REPL_PALETTE.chromeEdge),
      top: 1,
      bottom: 1,
      left: 1,
      right: 1,
    },
  };
}

/**
 * The Sidekick composer's input box: one thin edge around its value rows.
 *
 * The edge is the field's only focus mark, so it takes the focus colour while
 * the field holds focus and the muted one otherwise. As tall as its rows, which
 * the measured composer height already chose.
 */
export function composerOutlineProps(focused: boolean): ReplBoxProps {
  return {
    layout: { width: grow(), height: fit(), direction: "ttb", padding: { left: 1, right: 1 } },
    bg: terminalColour(REPL_PALETTE.draftSurface),
    border: {
      color: terminalColour(focused ? REPL_PALETTE.focus : REPL_PALETTE.muted),
      top: 1,
      bottom: 1,
      left: 1,
      right: 1,
    },
  };
}

/** One section of the Sidekick tray, inset by the tray's gutter, on its own surface where it has one. */
export function trayPartProps(gutter: number, surface?: number): ReplBoxProps {
  return {
    layout: {
      width: grow(),
      height: fit(),
      direction: "ttb",
      padding: { left: gutter, right: gutter },
    },
    ...(surface === undefined ? {} : { bg: terminalColour(surface) }),
  };
}

/** The rows {@link dividerRowProps} takes. */
export const TRAY_DIVIDER_ROWS = 1;

/** A line on a row of its own: across its whole pane, or `width` cells of it. */
export function dividerRowProps(width?: number): ReplBoxProps {
  return {
    layout: {
      width: width === undefined ? grow() : fixed(width),
      height: fixed(TRAY_DIVIDER_ROWS),
      direction: "ltr",
    },
    border: { color: terminalColour(REPL_PALETTE.chromeEdge), top: 1 },
  };
}

/** The cells of divider after a control set into its right end. */
export const DIVIDER_TAIL_CELLS = 2;

/** The rows the composer's edge takes: one above its value rows and one below. */
export const COMPOSER_EDGES = 2;

/** The composer field inside its edge, including space below its value. */
export function composerInputProps(rows: number): ReplBoxProps {
  return { layout: { width: grow(), height: fixed(rows), direction: "ttb" } };
}

/** The rows the box an instruction is typed in takes: one of text between its edges. */
export const INSTRUCTION_BOX_ROWS = 1 + COMPOSER_EDGES;

/** The cells of the instruction box its text cannot use: its edges and the cell before the right one. */
export const INSTRUCTION_BOX_CELLS = 3;

/** The box an instruction about a passage is typed in, whose field brings its own left padding. */
export function instructionBoxProps(focused: boolean, width: number): ReplBoxProps {
  const props = composerOutlineProps(focused);
  return {
    ...props,
    layout: { ...props.layout, width: fixed(width), direction: "ltr", padding: { right: 1 } },
  };
}

/**
 * One column of the body, stacked. `undefined` grows into what is left.
 *
 * Not clipped horizontally, and that is load-bearing. The engine resolves a
 * growing child against its **content** rather than its parent as soon as the
 * parent clips on that axis: measured, a row holding 200 columns of text inside
 * a horizontally clipped 92-column column came back 200 wide. Every row clips
 * itself instead, which fixes both halves at once — a row is exactly as wide as
 * its column, and a column takes no minimum from the text inside it.
 */
export function columnProps(width: number | undefined): ReplBoxProps {
  return { layout: { width: columnAxis(width), height: grow(), direction: "ttb" } };
}

/** A column is the width the product gave it, or whatever is left over. */
function columnAxis(width: number | undefined): SizingAxis {
  return width === undefined ? grow() : fixed(width);
}

/**
 * One group of rows inside a column: a heading, its controls and its viewport.
 *
 * Grouped so that each shared column has **one** growing child. Two growing
 * siblings split what is left between them in the engine's own arithmetic, and
 * that arithmetic is not whole: measured, two `grow()` viewports in a 29-row
 * sidebar came back `11.994140625` and `12`, which puts every row inside the
 * first one at a fractional position. A target there names a row that is not a
 * row, so the layout states the size and lets one child grow into the remainder.
 *
 * `"grow"` takes whatever the column has left, `"fit"` takes exactly what its
 * own rows need, and a number states a share.
 */
export function stackProps(height: "grow" | "fit" | number): ReplBoxProps {
  const axis: SizingAxis =
    height === "grow" ? grow() : height === "fit" ? fit() : fixed(Math.max(0, height));
  return { layout: { width: grow(), height: axis, direction: "ttb" } };
}

/**
 * A scrolling viewport: it grows into what its region has left, and clips.
 *
 * Clipped because the engine draws an overflowing child half off its parent
 * rather than dropping it, and reports its whole bounds either way. Clipping
 * keeps a row admission left out from painting over the region below; admission
 * is what keeps it from being mounted at all.
 *
 * Growing, it is the one growing child of its group, so what it is given is the
 * whole integer remainder of that group rather than a share split with a
 * sibling. `rows` states the height instead, for a reading short enough to show
 * whole: a measured viewport has to answer the same way whether or not the pass
 * asking put any rows in it, so a natural footprint is stated rather than fitted.
 */
export function viewportProps(rows?: number): ReplBoxProps {
  const height: SizingAxis = rows === undefined ? grow() : fixed(Math.max(0, rows));
  return {
    layout: { width: grow(), height, direction: "ttb" },
    clip: { vertical: true },
  };
}

/**
 * The most of a shared column one of its two readings may take.
 *
 * A share rather than whatever a list happens to need: both readings are in one
 * column, and a catalog that sized itself by its own length would push the
 * Sessions reading — and then its own heading — off the bottom as entries
 * accumulated. Halving it is what makes the two independent.
 */
export function sharedColumnRows(size: ReplTerminalSize): number {
  return Math.floor(bodyRows(size) / 2);
}

/** The footer: seven rows, stacked, at the bottom of every frame that has one. */
export function footerProps(): ReplBoxProps {
  return { layout: { width: grow(), height: fixed(FOOTER_ROWS), direction: "ttb" } };
}

/**
 * The action row: one row, controls side by side with a space between them.
 *
 * Clipped horizontally so a control admission left out cannot paint past the
 * row's edge. Which controls the row holds whole is measured rather than
 * counted — the engine self-sizes each to its own label, and the first one that
 * crosses the trailing edge ends the row.
 */
export function actionRowProps(): ReplBoxProps {
  return {
    layout: { width: grow(), height: fixed(1), direction: "ltr", gap: 1 },
    clip: { horizontal: true },
  };
}

/** The History band: its own five rows, stacked. */
export function bandProps(): ReplBoxProps {
  return { layout: { width: grow(), height: fixed(HISTORY_ROWS), direction: "ttb" } };
}

/**
 * The drawer layer: one floating, opaque, clipped rectangle over the body.
 *
 * Floated as a layer rather than per cell, at the integer rectangle
 * `drawerRect()` states, and painted with its own background so the blank
 * interior of a short modal line obscures the text beneath it.
 *
 * It is bounded by a rule along its top and inset one cell on each side. Both
 * are part of the rectangle rather than additions to it, and both are measured:
 * the rule is a row the engine takes out of the layer and the inset is two
 * columns, so the content window below is measured at what is left and admits
 * only what fits there. A drawer in front of a reading has to say where the
 * reading stops, and a title flush against the text it covers reads as one more
 * line of that text.
 *
 * The vertical rows beyond the rule are the drawer's to use. There is no second
 * margin: the rectangle is already inset from the body, and another one inside
 * it would cost the content more of the rows the product gives it.
 *
 * `capture` narrows the engine's own hit test over the rectangle, blank cells
 * included. It is not modal containment and nothing here treats it as such: a
 * pointer is resolved against this frame's own detached bounds, and whether a
 * dispatch reaches a node behind the modal is the reconciler's to refuse.
 */
export function drawerLayerProps(
  rect: ReplBounds,
  capture: "capture" | "passthrough" = "capture",
  kind: "drawer" | "configure" | "form" = "drawer",
  sharedTop = false,
): ReplBoxProps {
  return {
    layout: {
      width: fixed(rect.width),
      height: fixed(rect.height),
      direction: "ttb",
      ...(kind === "form" ? {} : { padding: { left: DRAWER_INSET, right: DRAWER_INSET } }),
    },
    bg: kind === "configure" ? terminalColour(REPL_PALETTE.conversationSurface) : DRAWER_BACKGROUND,
    ...(kind === "configure" && !sharedTop
      ? { border: { color: terminalColour(REPL_PALETTE.chromeEdge), top: 1 } }
      : kind === "drawer"
        ? { border: { color: terminalColour(REPL_PALETTE.waiting), top: 1 } }
        : {}),
    // Vertically only: every row inside clips itself to the layer's width, so
    // nothing paints past the rectangle. Clipping horizontally here would make
    // each of those rows resolve its width against its own text instead.
    clip: { vertical: true },
    floating: {
      x: rect.x,
      y: rect.y,
      attachTo: "root",
      zIndex: 10,
      pointerCaptureMode: capture,
    },
  };
}

/**
 * The heading row of an answer form, and the rest of the form below its rule.
 *
 * The inset is on these two rather than on the layer, because the rule between
 * them runs the whole width of the pane. Below the rule it is only at the right:
 * the cell in front of each row belongs to the row, which is where a focused
 * option's fill and edge start.
 */
export function formHeadingProps(): ReplBoxProps {
  return {
    layout: {
      width: grow(),
      height: fixed(1),
      direction: "ltr",
      padding: { left: DRAWER_INSET, right: DRAWER_INSET },
    },
  };
}

export function formBodyProps(): ReplBoxProps {
  return {
    layout: {
      width: grow(),
      height: grow(),
      direction: "ttb",
      padding: { right: DRAWER_INSET },
    },
  };
}

/** One row of an answer form, `width` cells wide behind the cell in front of it. */
export function formRowProps(width: number | undefined): ReplBoxProps {
  return {
    layout: {
      width: width === undefined ? grow() : fixed(DRAWER_INSET + Math.max(0, width)),
      height: fixed(1),
      direction: "ltr",
      padding: { left: DRAWER_INSET },
    },
  };
}

export function sidekickNoticeWidth(size: ReplTerminalSize): number {
  return profileFor(size) === "narrow" ? size.columns - 2 : 52;
}

export function sidekickNoticeProps(
  size: ReplTerminalSize,
  top: number,
  height: number,
): ReplBoxProps {
  const width = sidekickNoticeWidth(size);
  return {
    ...drawerLayerProps({ x: size.columns - width - 1, y: top, width, height }),
    bg: terminalColour(REPL_PALETTE.restoreFailureSurface),
    border: {
      color: terminalColour(REPL_PALETTE.restoreFailureEdge),
      top: 1,
      bottom: 1,
      left: 1,
      right: 1,
    },
  };
}

/**
 * The details under the XMD REPL button: a bordered panel whose left edge is the
 * button's, on the row beneath it, over whatever else is open.
 */
export function detailsProps(width: number, height: number): ReplBoxProps {
  const layer = drawerLayerProps({ x: TAB_INSET, y: 1, width, height });
  const edge = terminalColour(REPL_PALETTE.columnDivider);
  return {
    ...layer,
    layout: { ...layer.layout, padding: { left: 0, right: 0 } },
    border: { color: edge, top: 1, bottom: 1, left: 1, right: 1 },
    ...(layer.floating === undefined ? {} : { floating: { ...layer.floating, zIndex: 13 } }),
  };
}

/**
 * The ops for the measurement pass, under structural ids and nothing else.
 *
 * Decorated by the same builder as the committed frame. Nothing holds focus
 * here because there is no mounted node to hold it. Focus leaves widths intact.
 */
export function skeletonOps(root: ReplBox): Op[] {
  return opsOf(
    [root],
    (box) => box.id,
    () => undefined,
    undefined,
    undefined,
    true,
  );
}

/**
 * The committed frame's ops, drawn under live node ids wherever a node backs a
 * box.
 *
 * What an element says is the cell its own mounted node contributed, so a box
 * whose node drew nothing is drawn empty rather than drawn with the text a
 * description guessed. A box whose key names no mounted node is not drawn at
 * all — which is how an admitted row that failed to mount contributes no cell
 * and no target — while a structural container the tree has never heard of keeps
 * its own id.
 */
export function committedOps(
  root: ReplBox,
  nodeByKey: ReadonlyMap<string, string>,
  mounted: ReadonlySet<string>,
  cells: ReadonlyMap<string, string>,
  /**
   * The mounted node holding focus after this frame reconciled, for this frame
   * alone.
   *
   * Passed in rather than looked up, and not kept: focus belongs to the tree, and
   * a manifest or a box that remembered it would be a second place to ask where
   * it is. It is matched by exact mounted identity, so a box whose node is not
   * the focused one is drawn unfocused however its key is spelled, and it is
   * discarded with the ops it decorated.
   */
  focused: string | undefined,
  highlights?: ReadonlyMap<string, { readonly from: number; readonly to: number }>,
  /** Whether the screen is drawn in colour. */
  colour = true,
): Op[] {
  return opsOf(
    [root],
    (box) => {
      if (box.key === undefined) {
        return box.id;
      }
      const node = nodeByKey.get(box.key);
      return node !== undefined && mounted.has(node) ? node : undefined;
    },
    (id) => cells.get(id),
    focused,
    highlights,
    colour,
  );
}

function opsOf(
  boxes: readonly ReplBox[],
  idOf: (box: ReplBox) => string | undefined,
  textOf: (id: string) => string | undefined,
  focused: string | undefined,
  highlights: ReadonlyMap<string, { readonly from: number; readonly to: number }> | undefined,
  colour: boolean,
): Op[] {
  const ops: Op[] = [];
  for (const box of boxes) {
    const id = idOf(box);
    if (id === undefined) {
      continue;
    }
    const here = id === focused;
    ops.push(open(id, decorated(box, here)));
    const content = textOf(id) ?? box.text;
    if (content !== undefined && content !== "") {
      const highlight = box.key === undefined ? undefined : highlights?.get(box.key);
      appendWritten(ops, content, box, here, colour, highlight);
    }
    ops.push(...opsOf(box.children, idOf, textOf, focused, highlights, colour));
    ops.push(close());
  }
  return ops;
}

/**
 * One box's props with its surface on them.
 *
 * On the element rather than on the text, because a surface is the row's whole
 * measured width: the engine paints an element's background across every cell it
 * was given, and text only covers the cells it filled — so a selected row whose
 * label got shorter would otherwise be half selected.
 *
 * A focused tab is filled behind its own text instead: a tab can be given more
 * room than its name, and the fill marks the name.
 */
function decorated(box: ReplBox, focused: boolean): ReplBoxProps {
  if (box.style === undefined || box.style.control === "tab") {
    return box.props;
  }
  const surface = surfaceOf(box.style, focused);
  if (surface === undefined) {
    return box.props;
  }
  return { ...box.props, bg: terminalColour(surface) };
}

/**
 * One row's text, as the operations that draw it.
 *
 * Several operations inside the one element the row was measured as, never one
 * element per stretch: the engine lays adjacent text out along the element's own
 * flow, so what a reader sees is still one row of exactly the measured width —
 * while a child per token would be a box, a bound and a pointer target for every
 * delimiter on the screen.
 *
 * Bounded to the room the element has, because the engine wraps each operation
 * it is given **on its own** and a row is one cell tall: several operations
 * totalling more than the element each show their own first line and leave the
 * cells their remainder went to blank — measured, a 400-column generated tag in
 * a 118-column drawer came out with its quoted values missing. Cutting the
 * stretches at the room keeps every character the row can show, in order, in
 * the role it has; what is past the edge was never on the screen either way.
 */
function appendWritten(
  ops: Op[],
  content: string,
  box: ReplBox,
  focused: boolean,
  coloured: boolean,
  highlight?: { readonly from: number; readonly to: number },
): void {
  const style = box.style;
  if (style === undefined) {
    ops.push(text(content));
    return;
  }
  // Split trailing History padding so the engine can reuse its measurement.
  const padded = box.control && style.role === "history";
  const { runs } = box;
  const room = roomOf(box.props);
  const highlighted =
    highlight !== undefined &&
    highlight.to > highlight.from &&
    highlight.from < content.length &&
    highlight.to > 0;
  const written =
    runs !== undefined && runs.length > 0 && runText(runs) === content ? runs : undefined;
  // The first cell of a row is always kept free, so the edge moves nothing.
  const baseRuns =
    focused && edgedOnFocus(style) && content.startsWith(" ")
      ? tokenRuns([
          { text: FOCUS_EDGE, token: "focus-edge" },
          ...slicedRuns(
            written ?? [{ text: content, token: style.role }],
            FOCUS_EDGE.length,
            content.length,
          ),
        ])
      : written;
  const fill = focused && style.control === "tab" ? terminalColour(REPL_PALETTE.focus) : undefined;
  if (!highlighted && (baseRuns === undefined || room === "unknown")) {
    const { colour, attrs } = textStyleOf(style, focused, coloured);
    appendDrawn(ops, content, colour, attrs, padded, fill);
    return;
  }
  const effectiveRuns = highlighted
    ? (() => {
        const base = baseRuns ?? [{ text: content, token: style.role }];
        const from = Math.max(0, highlight.from);
        const to = Math.min(content.length, highlight.to);
        return tokenRuns([
          ...slicedRuns(base, 0, from),
          { text: content.slice(from, to), token: "selection" },
          ...slicedRuns(base, to, content.length),
        ]);
      })()
    : (baseRuns ?? []);
  const drawnRuns = room === "unknown" ? effectiveRuns : bounded(effectiveRuns, room);
  for (const run of drawnRuns) {
    if (run.token === "caret") {
      ops.push(
        text(run.text, {
          color: terminalColour(REPL_PALETTE.composerSurface),
          bg: terminalColour(REPL_PALETTE.focus),
          ...(coloured ? {} : { attrs: INVERSE }),
        }),
      );
      continue;
    }
    if (run.token === "selection") {
      ops.push(
        text(run.text, {
          color: terminalColour(REPL_PALETTE.output),
          bg: terminalColour(REPL_PALETTE.selectionSurface),
          ...(coloured ? {} : { attrs: INVERSE }),
        }),
      );
      continue;
    }
    const { colour, attrs } = runStyleOf(run.token, style, focused, coloured);
    if (style.role === "configure-agent" && run.token !== "configure-agent-value") {
      ops.push(
        text(run.text, {
          color: terminalColour(colour),
          bg: terminalColour(REPL_PALETTE.conversationSurface),
          attrs,
        }),
      );
      continue;
    }
    if (run.terminal !== undefined) {
      ops.push(text(run.text, terminalInk(run.terminal, colour, attrs, fill)));
      continue;
    }
    appendDrawn(ops, run.text, colour, attrs, padded, fill);
  }
}

/** The edge a focused row starts with, on its first cell. */
const FOCUS_EDGE = "▎";

function appendDrawn(
  ops: Op[],
  piece: string,
  colour: number,
  attrs: number,
  padded: boolean,
  bg?: number,
): void {
  if (padded) {
    const label = piece.replace(/ +$/, "");
    if (label.length > 0 && label.length < piece.length) {
      ops.push(
        drawn(label, colour, attrs, bg),
        drawn(piece.slice(label.length), colour, attrs, bg),
      );
      return;
    }
  }
  ops.push(drawn(piece, colour, attrs, bg));
}

/**
 * How many columns this element gives its text.
 *
 * Read off the constraint the element was opened with rather than worked out
 * again: a box stated at a measured width says how much room its text has, and
 * a box that sizes itself to its own content never has too little. A box that
 * grows takes its width from the flow around it, which is not an answer this
 * builder has — and only the pass that is *asking* what the widths are draws
 * one, so that row is drawn the way it always was and the measurement it
 * contributes is unchanged.
 */
function roomOf(props: ReplBoxProps): number | "whole" | "unknown" {
  const width = props.layout?.width;
  if (width === undefined) {
    return "unknown";
  }
  if (width.type === "fit") {
    return "whole";
  }
  return width.type === "fixed" ? width.value : "unknown";
}

/** The stretches of a row that fall inside the room it has, in order. */
function bounded(runs: readonly ReplTokenRun[], room: number | "whole"): readonly ReplTokenRun[] {
  if (room === "whole" || runText(runs).length <= room) {
    return runs;
  }
  return slicedRuns(runs, 0, room);
}

function drawn(content: string, colour: number, attrs: number, bg?: number): Op {
  return text(content, {
    color: terminalColour(colour),
    ...(attrs === 0 ? {} : { attrs }),
    ...(bg === undefined ? {} : { bg }),
  });
}

/** Every box of one tree, outermost first, for a caller that wants the list. */
export function flatten(root: ReplBox): readonly ReplBox[] {
  return [root, ...root.children.flatMap((child) => flatten(child))];
}

export function box(input: {
  readonly id: string;
  readonly key?: string;
  readonly region?: ReplRegion;
  readonly props: ReplBoxProps;
  readonly text?: string;
  readonly control?: boolean;
  readonly style?: ReplRowStyle;
  readonly runs?: readonly ReplTokenRun[];
  readonly children?: readonly ReplBox[];
}): ReplBox {
  return Object.freeze({
    id: input.id,
    key: input.key,
    region: input.region,
    props: input.props,
    text: input.text,
    control: input.control === true,
    style: input.style,
    runs: input.runs,
    children: Object.freeze(input.children === undefined ? [] : [...input.children]),
  });
}

const WORKSPACE_CONVERSATION_MIN = 56;
/** Wide enough for a chat line of 90 cells, which is as long as one stays easy to read. */
const WORKSPACE_CONVERSATION_MAX = 99;

/**
 * The cells between the Draft's field and the control beside it.
 *
 * Declared once, because two readers need the same answer: the row that places
 * them, and the preparation that derives what the field has left once the
 * engine has measured that control.
 */
export const WORKSPACE_DRAFT_GAP = 1;

/** How many cells the running status and the controls share between the footer's gutters. */
export function roundFooterWidth(pane: number | undefined): number | undefined {
  return pane === undefined ? undefined : Math.max(0, pane - 2 * WORKSPACE_LIST_GUTTER);
}

export function roundFooterRowProps(width: number | undefined): ReplBoxProps {
  const props = partsRowProps(
    1,
    WORKSPACE_DRAFT_GAP,
    width === undefined ? undefined : width + WORKSPACE_LIST_GUTTER,
  );
  return { ...props, layout: { ...props.layout, padding: { left: WORKSPACE_LIST_GUTTER } } };
}

/** Bound the queue's viewport in terminal rows. */
export function workspaceQueueRows(size: ReplTerminalSize): number {
  const profile = profileFor(size);
  return profile === "wide" ? 5 : profile === "medium" ? 4 : 3;
}

/** The most waiting messages the queue has rows of at once, or none where only its rows bound it. */
export function workspaceQueueMessages(size: ReplTerminalSize): number | undefined {
  const profile = profileFor(size);
  return profile === "wide" ? undefined : profile === "medium" ? 2 : 1;
}

/** The blank rows under the queue. */
export const WORKSPACE_QUEUE_GAP = 1;

/**
 * The narrowest row of Sidekick controls that has room for **Answer Sidekick**.
 *
 * It is measured on the row itself, so it holds however wide the column is made.
 */
export const ANSWER_SIDEKICK_ROW_CELLS = 68;

/** The fewest rows the message box holds for text, where the screen has room for them. */
export function workspaceMessageRows(size: ReplTerminalSize): number {
  return profileFor(size) === "narrow" ? 1 : 3;
}

/**
 * The rows the staged top bar takes.
 *
 * The narrow top bar holds the tabs that switch views, so a row under it holds
 * their divider and the open one's line.
 */
export function workspaceBarRows(size: ReplTerminalSize): number {
  return profileFor(size) === "narrow" ? 2 : 1;
}

/** The blank rows between the top bar and the headings of the staged columns. */
export function workspaceHeadingGap(size: ReplTerminalSize): number {
  return profileFor(size) === "narrow" ? 0 : 1;
}

/** The rows above the staged headings. */
export function workspaceTopRows(size: ReplTerminalSize): number {
  return workspaceBarRows(size) + workspaceHeadingGap(size);
}

/** The rows the staged History takes below the body: its divider, then its numbers. */
export const WORKSPACE_HISTORY_ROWS = 2;

/**
 * The rows around the running Round's own row: a divider above it and a blank
 * row below it, where the frame has rows for them.
 */
export function workspaceActivitySpacing(size: ReplTerminalSize): number {
  return profileFor(size) === "narrow" ? 0 : 2;
}

/**
 * The rows a running Round's status takes below its Output: the rule, the
 * status row, and the gap a spaced frame leaves under it.
 */
export function roundActivityRows(size: ReplTerminalSize): number {
  return 2 + (workspaceActivitySpacing(size) > 0 ? 1 : 0);
}

/** How many blank rows an open document has above its text, and how many below. */
export function documentTextSpacing(size: ReplTerminalSize): number {
  return profileFor(size) === "narrow" ? 0 : 1;
}

/** How many rows the staged body has between what is above it and History. */
export function workspaceBodyRows(size: ReplTerminalSize): number {
  return Math.max(0, size.rows - workspaceTopRows(size) - WORKSPACE_HISTORY_ROWS);
}

/**
 * How wide the staged Sessions and Transcript column is, or none where there is
 * one outlet.
 *
 * It takes a small share of a wider terminal and stops at 48 cells, because its
 * rows name conversations and Rounds rather than hold their text. Folded it
 * takes no cell at all.
 */
export function workspaceTranscriptWidth(
  size: ReplTerminalSize,
  folded: boolean,
): number | undefined {
  const profile = profileFor(size);
  if (profile !== "wide" && profile !== "medium") {
    return undefined;
  }
  if (folded) {
    return 0;
  }
  const { columns } = size;
  // In whole tenths of a cell: `0.3` is not exact, and the half it can miss by
  // is the one that decides a column.
  return columns <= 160
    ? 24 + Math.round(((columns - 120) * 3) / 10)
    : Math.min(48, 36 + Math.floor((columns - 160) / 8));
}

/** How wide the staged conversation column is, or none at one outlet. */
export function workspaceConversationWidth(
  size: ReplTerminalSize,
  folded: boolean,
): number | undefined {
  const sessions = workspaceTranscriptWidth(size, folded);
  if (sessions === undefined) {
    return undefined;
  }
  const share = Math.floor(((size.columns - sessions) * 4) / 7);
  return Math.min(WORKSPACE_CONVERSATION_MAX, Math.max(WORKSPACE_CONVERSATION_MIN, share));
}

/**
 * How wide the staged selected work is: whatever the other two columns leave.
 *
 * Stated rather than grown, and that is load-bearing. A growing column takes
 * its minimum from its own content, and this column's heading is a breadcrumb
 * as long as the scopes somebody selected — measured, a crumb trail made a
 * 34-column column report 40 and pushed the conversation column off the frame.
 * The product already decides the other two widths, so the remainder is a
 * product fact rather than a second measurement.
 *
 * It is the remainder because this is the column whose room is spent before a
 * reader sees any of it: a reading that shows lifecycle status reserves a rail,
 * two separators and the widest badge it could hold, and what survives that is
 * the source.
 */
export function workspaceWorkWidth(size: ReplTerminalSize, folded: boolean): number | undefined {
  const left = workspaceTranscriptWidth(size, folded);
  const right = workspaceConversationWidth(size, folded);
  if (left === undefined || right === undefined) {
    return undefined;
  }
  return Math.max(0, size.columns - left - right);
}

/** The narrowest Round column that shows Source and Output beside each other. */
const SIDES_WIDTH = 121;

/** Whether a frame's Round column has room for Source and Output beside each other. */
export function sidesFit(size: ReplTerminalSize, folded: boolean): boolean {
  return (workspaceWorkWidth(size, folded) ?? 0) >= SIDES_WIDTH;
}

/**
 * How a Round column `inside` cells wide is shared between its two sides.
 *
 * Output's width includes the one-cell rule that starts it.
 */
export function sideWidths(inside: number): { readonly source: number; readonly output: number } {
  const source = Math.floor(Math.max(0, inside - 1) / 2);
  return { source, output: Math.max(0, inside - source) };
}

/** Source and Output in one row that takes the rest of the Round column. */
export function sidesRowProps(inside: number): ReplBoxProps {
  return { layout: { width: fixed(Math.max(0, inside)), height: grow(), direction: "ltr" } };
}

/** Source or Output, or both, stacked at `width` cells; `rows` tall where stated. */
export function stackedProps(width: number, rows: number | undefined): ReplBoxProps {
  return {
    layout: {
      width: fixed(Math.max(0, width)),
      height: rows === undefined ? grow() : fixed(Math.max(0, rows)),
      direction: "ttb",
    },
  };
}

/** One side of a Round, with the rule that starts it when it is not the first. */
export function sideProps(width: number, divided: boolean): ReplBoxProps {
  return {
    ...columnProps(width),
    ...(divided ? { border: { color: terminalColour(REPL_PALETTE.sideDivider), left: 1 } } : {}),
  };
}

/** The cells of the button that folds the Sessions and Transcript column. */
const FOLD_CELLS = 3;

/**
 * Where the parts of the Sessions and Transcript row stand in a column `inside`
 * cells wide, when its two tabs take `tabs` cells.
 *
 * A column with room keeps the tabs under XMD REPL and one cell free after the
 * fold button. A narrower one gives up that cell, then the tabs' inset, and
 * last the fill after the button's glyph, so every label stays whole.
 */
export function conversationTabsPlacement(
  inside: number,
  tabs: number,
): { readonly inset: number; readonly fold: number; readonly end: number } {
  const room = Math.max(0, inside - tabs);
  const fold = Math.min(FOLD_CELLS, room);
  const inset = Math.min(TAB_INSET, room - fold);
  return { inset, fold, end: Math.min(WORKSPACE_LIST_GUTTER, room - fold - inset) };
}

/**
 * How far a staged list sits in from its column's edges.
 *
 * The reference insets the Transcript and the conversation by one cell and the
 * selected work and its Draft by two, which is {@link BODY_GUTTER}.
 */
export const WORKSPACE_LIST_GUTTER = 1;

/**
 * One full-width row above or below the body, on its own ground.
 *
 * Not clipped, here or in the rows below: a clipping parent resolves a growing
 * child against its content rather than against the row, so each part states
 * its own width instead.
 */
export function bandRowProps(surface: number): ReplBoxProps {
  return {
    layout: { width: grow(), height: fixed(1), direction: "ltr" },
    bg: terminalColour(surface),
  };
}

/**
 * A staged column: its width, its ground and the rule that starts it.
 *
 * `width` undefined grows into what the other two columns leave. The rule is
 * the reference's own column edge, drawn as one cell rather than a pixel line.
 */
export function workspaceColumnProps(
  width: number | undefined,
  surface: number,
  divided: boolean,
  /** Blank rows above its heading, which the pane's edge runs beside. */
  top = 0,
  /** Blank cells in place of a divider, for a column with nothing to its left. */
  left = 0,
): ReplBoxProps {
  return {
    layout: { ...columnProps(width).layout, padding: { left, top } },
    bg: terminalColour(surface),
    ...(divided ? { border: { color: terminalColour(REPL_PALETTE.paneDivider), left: 1 } } : {}),
  };
}

/** One header row of a staged column: parts left and right with room between. */
export function workspaceHeaderProps(
  surface: number,
  gap = 2,
  left = WORKSPACE_LIST_GUTTER,
  right = WORKSPACE_LIST_GUTTER,
): ReplBoxProps {
  return {
    layout: {
      width: grow(),
      height: fixed(1),
      direction: "ltr",
      gap,
      padding: { left, right },
    },
    bg: terminalColour(surface),
  };
}

/** Narrow's view switcher: as wide as its labels, one cell short of the top bar's right edge. */
export function viewSwitcherProps(surface: number): ReplBoxProps {
  return {
    layout: {
      width: fit(),
      height: fixed(1),
      direction: "ltr",
      gap: TAB_GAP,
      padding: { right: WORKSPACE_LIST_GUTTER },
    },
    bg: terminalColour(surface),
  };
}

/** What takes the room between the left and right parts of one row. */
export const SPACER_PROPS: ReplBoxProps = Object.freeze({
  layout: Object.freeze({ width: grow(), height: fixed(1) }),
});

/**
 * One part of a row at a width something else measured, one row tall.
 *
 * For the part that takes what a row has left: the engine divides a growing
 * remainder itself, and that division is not always whole.
 */
export function statedPartProps(width: number): ReplBoxProps {
  return { layout: { width: fixed(Math.max(0, width)), height: fixed(1) } };
}

/** One part of a row that is exactly as wide as its own text. */
export function fittedPartProps(surface?: number): ReplBoxProps {
  return {
    layout: { width: fit(), height: fixed(1) },
    ...(surface === undefined ? {} : { bg: terminalColour(surface) }),
  };
}

/**
 * A staged column's body, inset by `gutter` cells on each side.
 *
 * `top` blank rows above it stand for the reference's twenty-pixel padding.
 */
export function workspaceBodyProps(
  gutter: number,
  top = 0,
  /**
   * How wide this body's column leaves it, where the product knows.
   *
   * Stated for the reason its column's width is: a growing box takes its
   * minimum from its content, and a toolbar wider than the column it is in
   * would push that column's rows past the frame. The gutter is still the
   * engine's padding, so the room inside is still the engine's answer.
   */
  width?: number,
  bottom = 0,
): ReplBoxProps {
  return {
    layout: {
      width: width === undefined ? grow() : fixed(Math.max(0, width)),
      height: grow(),
      direction: "ttb",
      padding: { left: gutter, right: gutter, top, bottom },
    },
  };
}

/** How wide one staged column's inside is, once its divider is taken. */
export function workspaceInsideWidth(
  column: number | undefined,
  divided: boolean,
): number | undefined {
  return column === undefined ? undefined : Math.max(0, column - (divided ? 1 : 0));
}

/** A block of `rows` rows on its own ground, inset by `gutter`. */
export function workspaceBlockProps(
  rows: number | "fit",
  surface: number,
  gutter: number,
  width?: number,
): ReplBoxProps {
  return {
    layout: {
      width: width === undefined ? grow() : fixed(Math.max(0, width)),
      height: rows === "fit" ? fit() : fixed(rows),
      direction: "ttb",
      padding: { left: gutter, right: gutter },
    },
    bg: terminalColour(surface),
  };
}

/**
 * Parts side by side, `height` rows tall and as wide as `width` states.
 *
 * A stated width is what leaves exactly one remainder for the row's growing
 * part to take. Grown instead, the row resolves against the flow around it and
 * that resolution is not always whole — measured, a Draft heading row left its
 * field 52.00732421875 wide and its Stop at x=92.00732421875.
 */
export function partsRowProps(height: number | "fit" = 1, gap = 1, width?: number): ReplBoxProps {
  return {
    layout: {
      width: width === undefined ? grow() : fixed(Math.max(0, width)),
      height: height === "fit" ? fit() : fixed(height),
      direction: "ltr",
      gap,
    },
  };
}

/**
 * The staged contextual actions: the rest of the History row, controls at its
 * trailing edge.
 *
 * Growing, and the only growing child of that row, because two growing
 * siblings split the remainder in the engine's own arithmetic and that
 * arithmetic is not whole — measured, a 72-column History row came back with a
 * child at x=41.9921875. Its own leading spacer is likewise the only growing
 * child inside it, which is what puts the controls at the edge without an
 * alignment that places at half a cell.
 *
 * Not clipped, for the same reason: a clipping parent resolves a growing child
 * against its content, and that spacer would collapse. A control the row cannot
 * hold whole is left out by admission before it is ever described.
 */
export function inlineActionRowProps(): ReplBoxProps {
  return { layout: { width: grow(), height: fixed(1), direction: "ltr", gap: 1 } };
}

/**
 * A row exactly as wide as the parts in it, side by side.
 *
 * For a group placed at the trailing edge of a row whose other child grows: the
 * growing child takes the whole integral remainder, so neither this group nor
 * the row it is in can land on half a cell.
 */
export function fittedRowProps(gap = 1): ReplBoxProps {
  return { layout: { width: fit(), height: fixed(1), direction: "ltr", gap } };
}

/**
 * A selected passage's button, over the document's rows at one of their cells.
 *
 * Attached to the text it covers and out of its flow, so no row makes room for it.
 */
export function passageTriggerProps(x: number, y: number, width: number): ReplBoxProps {
  return {
    layout: { width: fixed(width), height: fixed(1), direction: "ltr" },
    floating: { attachTo: "parent", x, y, zIndex: 5, pointerCaptureMode: "capture" },
  };
}

/** A part that grows into a row's remaining width and stacks its own rows. */
export const GROWING_STACK_PROPS: ReplBoxProps = Object.freeze({
  layout: Object.freeze({ width: grow(), height: fit(), direction: "ttb" as const }),
});
