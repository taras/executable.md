import {
  SIDEKICK_TAB_HEADER,
  SIDEKICK_TAB_ITEM,
  SIDEKICK_TAB_PART,
  SIDEKICK_TAB_TRAILING,
} from "./tabs.ts";
/**
 * Which keyboard region and group each control of this screen belongs to.
 *
 * One classification by key, beside the one that says which layout slot a row
 * lands in, and for the same reason: where a control sits is a fact about the
 * composition rather than about the control. It is applied after the screen is
 * described, so the rows that build a reading do not each need to know which
 * Tab stop they are part of — and a control added to the screen is placed by
 * adding its key here.
 *
 * The normal screen is seven regions in a fixed cycle; narrow puts a surface bar
 * in front of the one routed outlet and recovers focus into that outlet; a
 * drawer is three regions of its own. See `focus-navigation.ts` for what the
 * keys do once these placements exist.
 */

import { describe as describeNode, readDescription, fields } from "./description.ts";
import type { ReplDescription, ReplViewData } from "./description.ts";
import type { ReplRoute } from "./route.ts";
import {
  DOCUMENT_ASK_INPUT,
  DOCUMENT_INPUT,
  DOCUMENT_QUESTION_TRIGGER,
  LOOP_BUTTON,
} from "./document-mount.ts";
import type { ReplFocusGroup, ReplFocusRegion, ReplPlacement } from "./focus-navigation.ts";

/** The facts a placement depends on besides the key. */
interface ReplRegionFacts {
  /** Whether the footer shows and holds the History launcher. */
  readonly history: boolean;
  /** Whether the frame routes one narrow outlet. */
  readonly narrow: boolean;
  /**
   * Whether a Round's Source and Output are drawn as two readings, and whether
   * the heading above them has a control of its own.
   */
  readonly sides?: { readonly heading: boolean } | undefined;
}

const TRANSCRIPT_REGION: ReplFocusRegion = Object.freeze({
  key: "transcript",
  rank: 1,
  axis: "vertical",
});
export const SELECTED_REGION: ReplFocusRegion = Object.freeze({
  key: "selected",
  rank: 2,
  axis: "vertical",
});
/** A Round's Source while it is drawn beside its Output. */
const SOURCE_REGION: ReplFocusRegion = Object.freeze({
  key: "source",
  rank: 2.25,
  axis: "vertical",
});
/** A Round's Output while it is drawn beside its Source. */
const OUTPUT_REGION: ReplFocusRegion = Object.freeze({
  key: "output",
  rank: 2.5,
  axis: "vertical",
});
/** The box an instruction about the selected passage is typed in, before its own buttons. */
const INSTRUCTION_REGION: ReplFocusRegion = Object.freeze({
  key: "document-instruction",
  rank: 2.55,
  axis: "horizontal",
});
/** What a selected passage offers or is answering, reached straight from the text it is about. */
const PASSAGE_REGION: ReplFocusRegion = Object.freeze({
  key: "document-passage",
  rank: 2.6,
  axis: "horizontal",
});
/** Ask about the selected passage, which Tab reaches after Change. */
const QUESTION_REGION: ReplFocusRegion = Object.freeze({
  key: "document-question",
  rank: 2.65,
  axis: "horizontal",
});
/** The open document's own controls, or the way back to it while the pane shows another view. */
const DOCUMENT_REGION: ReplFocusRegion = Object.freeze({
  key: "document",
  rank: 2.75,
  axis: "horizontal",
});
export const DRAFT_REGION: ReplFocusRegion = Object.freeze({
  key: "draft",
  rank: 3,
  axis: "horizontal",
});
const DRAFT_DISCARD_REGION: ReplFocusRegion = Object.freeze({
  key: "draft-discard",
  rank: 3.25,
  axis: "horizontal",
});
export const ROUND_ACTIONS_REGION: ReplFocusRegion = Object.freeze({
  key: "round-actions",
  rank: 3.5,
  axis: "horizontal",
});
export const TABS_REGION: ReplFocusRegion = Object.freeze({
  key: "tabs",
  rank: 4,
  axis: "horizontal",
});
export const READING_REGION: ReplFocusRegion = Object.freeze({
  key: "reading",
  rank: 5,
  axis: "vertical",
});
export const MESSAGE_REGION: ReplFocusRegion = Object.freeze({
  key: "message",
  rank: 6,
  axis: "vertical",
});
const HISTORY_REGION: ReplFocusRegion = Object.freeze({
  key: "history",
  rank: 7,
  axis: "horizontal",
});
/** The control at the timeline's right end that opens the waiting Round's question. */
const ANSWER_REGION: ReplFocusRegion = Object.freeze({
  key: "answer",
  rank: 7.5,
  axis: "horizontal",
});
/**
 * The XMD REPL button, then Back and Forward beside it. Last in the cycle, so
 * Tab reaches them after History and before the Transcript, and focus never
 * starts or recovers there.
 */
const IDENTITY_REGION: ReplFocusRegion = Object.freeze({
  key: "identity",
  rank: 8,
  axis: "horizontal",
});
/** Narrow's way between outlets, ahead of the outlet it routes. */
const SURFACE_REGION: ReplFocusRegion = Object.freeze({
  key: "surface",
  rank: 0,
  axis: "horizontal",
});
export const SIDEKICK_TAB_REGION: ReplFocusRegion = Object.freeze({
  key: "sidekick-tab",
  rank: 5.5,
  axis: "vertical",
});

/** The fields of the Sidekick's form, between the chat it is in and the message box. */
const ASKING_REGION: ReplFocusRegion = Object.freeze({
  key: "asking",
  rank: 5.25,
  axis: "vertical",
});
const ASKING_ACTIONS_REGION: ReplFocusRegion = Object.freeze({
  key: "asking-actions",
  rank: 5.3,
  axis: "horizontal",
});

export const FOCUS_SHORTCUTS: ReadonlyMap<string, string> = new Map([
  ["1", MESSAGE_REGION.key],
  ["2", ROUND_ACTIONS_REGION.key],
  ["3", HISTORY_REGION.key],
  ["4", TRANSCRIPT_REGION.key],
  ["5", SELECTED_REGION.key],
  ["6", SIDEKICK_TAB_REGION.key],
]);

export function shortcutRegion(digit: string): string | undefined {
  return FOCUS_SHORTCUTS.get(digit);
}

export function shortcutRoute(route: ReplRoute, region: string, narrow: boolean): ReplRoute {
  if (
    region === MESSAGE_REGION.key ||
    region === SIDEKICK_TAB_REGION.key ||
    (narrow && region === READING_REGION.key)
  ) {
    if (narrow) {
      return route.view === "sidekick" ? route : { ...route, view: "sidekick" };
    }
    return route.right === "bindings" ? { ...route, right: "sidekick" } : route;
  }
  if (
    narrow &&
    region === TRANSCRIPT_REGION.key &&
    (route.surface !== "sessions" || route.view !== undefined)
  ) {
    return { ...route, surface: "sessions", view: undefined };
  }
  if (
    narrow &&
    region === SELECTED_REGION.key &&
    (route.surface !== "entries" || route.view !== undefined)
  ) {
    return { ...route, surface: "entries", view: undefined };
  }
  return route;
}

const DRAWER_CONTENT_REGION: ReplFocusRegion = Object.freeze({
  key: "drawer-content",
  rank: 1,
  axis: "vertical",
});
const DRAWER_ACTIONS_REGION: ReplFocusRegion = Object.freeze({
  key: "drawer-actions",
  rank: 2,
  axis: "vertical",
});
const CONFIGURE_CLOSE_REGION: ReplFocusRegion = Object.freeze({
  key: "configure-close",
  rank: 2.5,
  axis: "horizontal",
});
const DETAILS_REGION: ReplFocusRegion = Object.freeze({
  key: "details",
  rank: 0,
  axis: "vertical",
});
/** The timeline's Answer, reparented into the drawer: before the way out, as on the screen. */
const DRAWER_ANSWER_REGION: ReplFocusRegion = Object.freeze({
  key: "drawer-answer",
  rank: 2.75,
  axis: "horizontal",
});
const DRAWER_EXIT_REGION: ReplFocusRegion = Object.freeze({
  key: "drawer-exit",
  rank: 3,
  axis: "horizontal",
});

const vertical = (key: string): ReplFocusGroup => Object.freeze({ key, axis: "vertical" });
const horizontal = (key: string): ReplFocusGroup => Object.freeze({ key, axis: "horizontal" });

const CHOICES = vertical("choices");
const TURNS = vertical("turns");
const CRUMBS = horizontal("crumbs");
const FIXED_ACTIONS = horizontal("fixed");

/**
 * Narrow routes one outlet, and that outlet is where focus recovers when the
 * region it was in is not drawn at this size — then the surface bar, when the
 * outlet holds no control.
 */
function outlet(region: ReplFocusRegion, facts: ReplRegionFacts): ReplFocusRegion {
  return facts.narrow ? Object.freeze({ ...region, home: 0 }) : region;
}

/** Narrow's way between outlets, which focus recovers into after the outlet. */
const SURFACE_HOME: ReplFocusRegion = Object.freeze({ ...SURFACE_REGION, home: 1 });

/** The groups a catalog row sits under: its entry, then each scope down to its own. */
function catalogGroups(path: readonly string[]): readonly ReplFocusGroup[] {
  return path.map((_, at) =>
    vertical(at === 0 ? `entry:${path[0]}` : `scope:${path.slice(0, at + 1).join("/")}`),
  );
}

/**
 * Where one stop of the Sidekick's form sits, which is as in the Round's.
 *
 * Down reaches the buttons from the last field only by Tab, so a value finished
 * with an arrow is never one press from being sent.
 */
function askingPlacement(key: string, input: ReplViewData): ReplPlacement {
  if (key === "asking:form:submit" || key === "asking:form:close") {
    return { region: ASKING_ACTIONS_REGION, entry: key === "asking:form:submit" ? 0 : 1 };
  }
  const field = fields(input)?.["field"];
  if (typeof field !== "string") {
    return { region: ASKING_REGION, entry: 1 };
  }
  return {
    region: ASKING_REGION,
    groups: [vertical(`field:${field}`)],
    ...(key.startsWith("asking:field:") ? { anchor: true } : {}),
    ...(key.startsWith("asking:value:") || fields(input)?.["enters"] === true ? { entry: 0 } : {}),
  };
}

function drawerPlacement(key: string, input: ReplViewData): ReplPlacement {
  const field = fields(input)?.["field"];
  if (key === "drawer:configure:agent" || key.startsWith("drawer:permission:choice:")) {
    return { region: DRAWER_CONTENT_REGION, entry: 0 };
  }
  if (key === "drawer:reading:anchor") {
    return { region: DRAWER_CONTENT_REGION, entry: 1 };
  }
  if (key === "drawer:form:submit" || key === "drawer:configure:apply") {
    return { region: DRAWER_ACTIONS_REGION, groups: [FIXED_ACTIONS], entry: 0 };
  }
  if (key.startsWith("drawer:value:") && typeof field === "string") {
    return { region: DRAWER_CONTENT_REGION, groups: [vertical(`field:${field}`)], entry: 0 };
  }
  if (
    (key.startsWith("drawer:field:") || key.startsWith("drawer:choice:")) &&
    typeof field === "string"
  ) {
    return {
      region: DRAWER_CONTENT_REGION,
      groups: [vertical(`field:${field}`)],
      ...(key.startsWith("drawer:field:") ? { anchor: true } : {}),
      ...(fields(input)?.["enters"] === true ? { entry: 0 } : {}),
    };
  }
  if (key === "details:exit") {
    return { region: DETAILS_REGION, entry: 0 };
  }
  if (key === "footer:asked") {
    return { region: DRAWER_ANSWER_REGION };
  }
  if (key === "footer:exit" || key === "identity:repl") {
    return { region: DRAWER_EXIT_REGION };
  }
  if (key === "drawer:configure:close") {
    return { region: CONFIGURE_CLOSE_REGION };
  }
  if (key === "drawer:close") {
    return { region: DRAWER_ACTIONS_REGION, groups: [FIXED_ACTIONS], entry: 1 };
  }
  if (key === "drawer:configure:refresh") {
    return { region: DRAWER_ACTIONS_REGION, groups: [FIXED_ACTIONS] };
  }
  if (key === "sidekick:stop" || key === "drawer:permission:requested") {
    return { region: DRAWER_ACTIONS_REGION, groups: [FIXED_ACTIONS] };
  }
  if (key.startsWith("entry:")) {
    return {
      region: DRAWER_CONTENT_REGION,
      groups: catalogGroups([key.slice("entry:".length)]),
      anchor: true,
    };
  }
  if (key.startsWith("scope:")) {
    return {
      region: DRAWER_CONTENT_REGION,
      groups: catalogGroups(key.slice("scope:".length).split("/")),
      anchor: true,
    };
  }
  return { region: DRAWER_CONTENT_REGION };
}

/**
 * Where one control of the normal screen sits, by its key.
 *
 * `turn` is the turn row described most recently, which is the turn a request
 * row beneath it belongs to: a request is drawn under the turn that is waiting
 * on it, and its own key names the request rather than the turn.
 */
function screenPlacement(
  key: string,
  facts: ReplRegionFacts,
  turn: string | undefined,
  input: ReplViewData,
): ReplPlacement | undefined {
  if (
    facts.narrow &&
    (key === "sessions:heading" || key === "entries:heading" || key === "surface:sidekick")
  ) {
    return { region: SURFACE_HOME, ...(key === "sessions:heading" ? { entry: 0 } : {}) };
  }
  const transcript = outlet(TRANSCRIPT_REGION, facts);
  if (
    key === "transcript:sessions" ||
    key === "transcript:transcript" ||
    key === "conversation:tab:sessions" ||
    key === "conversation:tab:transcript" ||
    key === "conversation:fold"
  ) {
    return {
      region: transcript,
      groups: [horizontal("conversation-tabs")],
      ...(key === "transcript:sessions" || key === "conversation:tab:sessions" ? { entry: 0 } : {}),
    };
  }
  if (key === "transcript:usage") {
    return { region: transcript, groups: [TURNS] };
  }
  if (key === "transcript:filter:clear") {
    return { region: transcript, groups: [CHOICES], anchor: true };
  }
  if (key === "transcript:jump") {
    return { region: transcript, groups: [TURNS], anchor: true };
  }
  if (key === "transcript:selector") {
    return { region: transcript, groups: [CHOICES], anchor: true, entry: 0 };
  }
  if (key === "sessions:all" || key.startsWith("sessions:conversation:")) {
    return { region: transcript, groups: [CHOICES] };
  }
  if (
    key.startsWith("sessions:request:") ||
    (turn !== undefined && (key === `${turn}:text` || key.startsWith(`${turn}:text:`)))
  ) {
    return turn === undefined
      ? { region: transcript, groups: [TURNS] }
      : { region: transcript, groups: [TURNS, vertical(`turn:${turn}`)] };
  }
  if (key.startsWith("sessions:")) {
    return { region: transcript, groups: [TURNS, vertical(`turn:${key}`)], anchor: true };
  }
  const selected = outlet(SELECTED_REGION, facts);
  if (key === "work:back") {
    return { region: selected, groups: [CRUMBS], entry: 0 };
  }
  if (key === "entries:heading") {
    return { region: selected, groups: [CRUMBS], entry: 0 };
  }
  if (key === "work:crumbs") {
    return { region: selected, groups: [CRUMBS], ...(facts.narrow ? {} : { entry: -1 }) };
  }
  if (key === "work:follow" || key === "work:back" || key.startsWith("work:receipt:")) {
    return { region: selected, groups: [CRUMBS] };
  }
  if (key.startsWith("work:crumb:")) {
    return { region: selected, groups: [CRUMBS], entry: 0 };
  }
  if (key.startsWith("round-tab:")) {
    return { region: selected, groups: [horizontal("round-reading")] };
  }
  if (key === "source:anchor") {
    // The way to the Round goes to Source when nothing above it takes focus,
    // which includes a narrow title, since it takes no entry of its own.
    return {
      region: facts.sides?.heading === false || facts.narrow ? selected : SOURCE_REGION,
      entry: 0,
    };
  }
  if (key === "reading:anchor") {
    return facts.sides === undefined
      ? { region: selected, entry: 1 }
      : { region: OUTPUT_REGION, entry: 0 };
  }
  if (key === DOCUMENT_INPUT) {
    return { region: selected, entry: 0 };
  }
  if (key === DOCUMENT_ASK_INPUT) {
    return { region: outlet(INSTRUCTION_REGION, facts), entry: 0 };
  }
  if (key === DOCUMENT_QUESTION_TRIGGER) {
    return { region: outlet(QUESTION_REGION, facts), entry: 0 };
  }
  if (key.startsWith("document:passage:control:")) {
    return { region: outlet(PASSAGE_REGION, facts), entry: 0 };
  }
  if (key === "document:open" || key.startsWith("document:control:")) {
    return { region: outlet(DOCUMENT_REGION, facts), entry: 0 };
  }
  if (key === "footer:input") {
    return { region: outlet(DRAFT_REGION, facts), entry: 0 };
  }
  if (key === "draft:new") {
    return { region: outlet(DRAFT_REGION, facts), entry: 1 };
  }
  if (key === "draft:format" || key === "draft:close") {
    return { region: DRAFT_DISCARD_REGION, ...(key === "draft:close" ? { entry: 0 } : {}) };
  }
  if (key === "draft:discard:cancel" || key === "draft:discard:confirm") {
    return {
      region: DRAFT_DISCARD_REGION,
      ...(key === "draft:discard:cancel" ? { entry: 0 } : {}),
    };
  }
  if (key === "draft:send" || key === "draft:pause" || key === "draft:stop") {
    return { region: ROUND_ACTIONS_REGION, ...(key === "draft:send" ? { entry: 0 } : {}) };
  }
  if (key.startsWith("tab:")) {
    return { region: TABS_REGION, ...(key === "tab:bindings" ? { entry: 0 } : {}) };
  }
  if (key.startsWith("asking:")) {
    return askingPlacement(key, input);
  }
  // Recovery's buttons share a row for layout, but stay with Message's controls.
  if (key.startsWith("sidekick:recovery:")) {
    return { region: MESSAGE_REGION };
  }
  const reading = outlet(READING_REGION, facts);
  const buttonGroup = fields(input)?.["buttonGroup"];
  if (typeof buttonGroup === "string") {
    return { region: reading, groups: [horizontal(buttonGroup)] };
  }
  if (key === "sidekick:anchor" || key === "binding:anchor") {
    return { region: reading, entry: 0 };
  }
  if (
    key === "sidekick:back" ||
    key.startsWith("sidekick:chat:") ||
    key.startsWith("sidekick:work:") ||
    key.startsWith("sidekick:feedback:") ||
    key.startsWith("sidekick:retry:") ||
    key.startsWith("binding:") ||
    key.startsWith("bindings-view:") ||
    key.startsWith("input:") ||
    key.startsWith("output:") ||
    key.startsWith("elicit:")
  ) {
    return { region: reading };
  }
  if (key.startsWith(SIDEKICK_TAB_HEADER)) {
    return fields(input)?.["entry"] === true
      ? { region: SIDEKICK_TAB_REGION, entry: 0 }
      : { region: TABS_REGION };
  }
  if (
    key.startsWith(SIDEKICK_TAB_ITEM) ||
    key.startsWith(SIDEKICK_TAB_TRAILING) ||
    key.startsWith(SIDEKICK_TAB_PART)
  ) {
    const group = fields(input)?.["group"];
    return {
      region: SIDEKICK_TAB_REGION,
      ...(typeof group === "string" ? { groups: [{ key: group, axis: "horizontal" }] } : {}),
    };
  }
  if (key === "sidekick:message") {
    return { region: MESSAGE_REGION, entry: 0 };
  }
  if (key.startsWith("queue:") && key.endsWith(":remove")) {
    return { region: MESSAGE_REGION, groups: [vertical("queue")] };
  }
  if (
    key === LOOP_BUTTON ||
    key === "sidekick:configure" ||
    key.startsWith("sidekick:recovery:") ||
    key === "sidekick:answer" ||
    key === "sidekick:latest" ||
    key === "sidekick:send" ||
    key === "sidekick:stop" ||
    key === "sidekick:resume"
  ) {
    return { region: MESSAGE_REGION };
  }
  if (key.startsWith("rail:")) {
    return {
      region: HISTORY_REGION,
      ...(fields(input)?.["home"] === true ? { entry: 0 } : {}),
    };
  }
  if (key === "identity:repl") {
    return { region: IDENTITY_REGION, entry: 0 };
  }
  if (key === "identity:back" || key === "identity:forward") {
    return { region: IDENTITY_REGION };
  }
  if (facts.history && key === "footer:asked") {
    return { region: ANSWER_REGION, entry: 0 };
  }
  if (key.startsWith("footer:")) {
    return { region: { key: "footer", rank: HISTORY_REGION.rank, axis: "horizontal" } };
  }
  return undefined;
}

/** Whether a key names a turn row, which heads the requests drawn beneath it. */
function turnRow(key: string): boolean {
  return (
    key.startsWith("sessions:") &&
    !key.startsWith("sessions:request:") &&
    !key.startsWith("sessions:conversation:") &&
    key !== "sessions:all" &&
    key !== "sessions:heading"
  );
}

/**
 * The same descriptions, each control placed in keyboard navigation.
 *
 * Everything under a modal branch is placed in that drawer's three regions,
 * including the footer's History and Exit it holds while it is open. A control
 * this screen does not place is left unplaced, which makes it a region of its
 * own; a description that is not a control is left exactly as it was.
 */
export function placeScreen<Action>(
  descriptions: readonly ReplDescription<Action>[],
  facts: ReplRegionFacts,
  control: (description: ReplDescription<Action>) => boolean,
): readonly ReplDescription<Action>[] {
  let turn: string | undefined;
  const place = (description: ReplDescription<Action>, modal: boolean): ReplDescription<Action> => {
    const read = readDescription(description);
    const children = read.children.map((child) => place(child, modal || read.modal));
    let navigation: ReplPlacement | undefined;
    if (control(description)) {
      if (!modal && turnRow(read.key) && read.key !== `${turn}:text`) {
        turn = read.key;
      }
      navigation =
        modal || read.key.startsWith("drawer:")
          ? drawerPlacement(read.key, read.input)
          : screenPlacement(read.key, facts, turn, read.input);
    }
    if (navigation === undefined && children.every((child, at) => child === read.children[at])) {
      return description;
    }
    return describeNode<Action>({
      key: read.key,
      component: read.component,
      input: read.input,
      layout: read.layout,
      children,
      ...(read.modal ? { modal: true as const } : {}),
      ...(read.focus ? { focus: true as const } : {}),
      ...(navigation === undefined ? {} : { navigation }),
    });
  };
  return descriptions.map((description) => place(description, false));
}
