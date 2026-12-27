/**
 * The things a REPL screen is made of.
 *
 * Each one renders exactly what its input says and handles exactly the input it
 * has a meaning for. A row that has no use for Escape lets Escape pass, so the
 * drawer above it still closes. That is the whole reason event handlers are per-node
 * rather than a table somewhere: the answer to "what does this keystroke mean"
 * depends on what is under the cursor.
 *
 * A row that has no use for text handles none, and text nothing handles reaches
 * nothing: propagation runs up the ancestors of whatever holds focus, and the
 * draft is a sibling of these rows rather than an ancestor of them. So typing at
 * a control leaves the draft exactly as it was — which is the behavior, not an
 * oversight, because a keystroke that silently edited a field nobody is looking
 * at would be worse than one that does nothing. What makes it usable is that the
 * screen says so: the guidance above the surface names the way back to the draft
 * for as long as a control holds focus.
 *
 * No component here holds a `DurableEvent`, a stream, a session, a repository,
 * the route or a host operation. They are given detached view data and they
 * answer with a semantic action.
 */

import { caretFor, eraseAt, insertAt, moveCaret, moveCaretFromRows } from "../caret.ts";
import type { ReplCaretRow } from "../caret.ts";

import { component, fields } from "../description.ts";
import type { ReplComponent, ReplInputEvent, ReplNode, ReplViewData } from "../description.ts";
import type { ReplAction, ReplCaretKey, ReplFieldPurpose } from "./actions.ts";

/** Read one string field, by parsing rather than by assertion. */
export function textOf(input: ReplViewData, name: string): string {
  const value = fields(input)?.[name];
  if (typeof value !== "string") {
    throw new Error(`this component is given a { ${name}: string } input`);
  }
  return value;
}

/** A control's label behind the cells its kind of row keeps in front of it. */
function indented(input: ReplViewData, label: string): string {
  return controlText(label, controlRoomOf(fields(input)));
}

/** Which cells a row's description asks to be kept around its label. */
export function controlRoomOf(
  named: Readonly<Record<string, ReplViewData>> | undefined,
): ReplControlRoom {
  if (named?.["inline"] === true) {
    return "both";
  }
  if (named?.["button"] === true || named?.["near"] === true) {
    return "one";
  }
  return "two";
}

/**
 * The cells a control keeps around its label.
 *
 * `both` keeps one on each side, for a control as wide as its label. `one` keeps
 * one in front, where something else supplies the cell after it. `two` keeps the
 * two that align a pane's rows.
 */
export type ReplControlRoom = "both" | "one" | "two";

/**
 * One selectable row's text, with the cells in front of its label.
 *
 * Pure, and exported, because the pass that measures a region has to ask how
 * wide this row is before any node renders it. A measurement taken without
 * these cells is narrower than the row drawn in its place, which is how a
 * control comes to be admitted to a row that cannot hold it.
 *
 * They align every label in a column, and they are the same whether or not the
 * control holds focus: focus fills them or draws its edge in the first, so
 * nothing moves when it arrives.
 */
export function controlText(label: string, room: ReplControlRoom = "two"): string {
  switch (room) {
    case "both":
      return ` ${label} `;
    case "one":
      return ` ${label}`;
    case "two":
      return `  ${label}`;
  }
}

/** The coloured edge an answer form's text field starts with, and the cell after it. */
export const FIELD_EDGE = "▎ ";

/**
 * One editable line, as the four stretches it is drawn in.
 *
 * Separate because they are four different things — the cell in front of it,
 * what the line is called, how much of the value is not on this row, and the
 * value itself — and the screen colours them separately. `fieldText` is their
 * concatenation, so there is one answer to what the row says and the parts
 * cannot drift from it.
 *
 * A value holding several lines shows its last one under a count of the rest: a
 * cell is a row, so a line that paid itself out over four of them would push the
 * controls below it off the screen.
 */
export function fieldParts(
  prompt: string,
  text: string,
): {
  readonly room: string;
  readonly prompt: string;
  readonly earlier: string;
  readonly value: string;
} {
  const lines = text.split("\n");
  const earlier = lines.length - 1;
  return Object.freeze({
    room: prompt === FIELD_EDGE ? "" : " ",
    prompt,
    earlier: earlier === 0 ? "" : `[${earlier} line${earlier === 1 ? "" : "s"}] `,
    value: lines[lines.length - 1],
  });
}

/**
 * One editable line's text, for the pass that measures it.
 *
 * Pure, and exported, because the pass that measures a region has to ask how
 * wide this row is before any node renders it.
 */
export function fieldText(prompt: string, text: string): string {
  const parts = fieldParts(prompt, text);
  return `${parts.room}${parts.prompt}${parts.earlier}${parts.value}`;
}

/**
 * A field drawn as a block: its name, with no value on the row.
 *
 * For the one field whose value is fitted into rows of its own beneath it. The
 * value is deliberately absent here rather than shortened: it is drawn in full
 * below, so putting the last line of it on the name as well would say the same
 * text twice, and the count of earlier lines would stand in for rows that are
 * really there.
 */
export function fieldLabel(prompt: string): string {
  const parts = fieldParts(prompt, "");
  return `${parts.room}${parts.prompt}`;
}

/** The keys a field keeps for its caret, so they never become navigation. */
const CARET_KEYS: ReadonlyMap<string, ReplCaretKey> = new Map<string, ReplCaretKey>([
  ["ArrowUp", "ArrowUp"],
  ["ArrowDown", "ArrowDown"],
  ["ArrowLeft", "ArrowLeft"],
  ["ArrowRight", "ArrowRight"],
  ["Home", "Home"],
  ["End", "End"],
]);

/** Read an optional string field. */
function optional(input: ReplViewData, name: string): string | undefined {
  const value = fields(input)?.[name];
  return typeof value === "string" ? value : undefined;
}

/** Text nobody can select: a transcript line, a binding summary, a heading. */
export const LINE: ReplComponent<ReplAction> = component<ReplAction>({
  name: "line",
  attach(node: ReplNode<ReplAction>): void {
    node.render(textOf(node.input, "label"));
    node.onInput((input: ReplViewData) => node.render(textOf(input, "label")));
  },
});

/**
 * A row that selects something when it is activated.
 *
 * `select` names what activating it asks for. The action is built from the
 * input's own fields rather than from the node's key, because a key is a
 * reconciliation identity and reading product meaning out of one would make
 * renaming a key a behavior change.
 */
export const SELECT_ROW: ReplComponent<ReplAction> = component<ReplAction>({
  name: "select-row",
  attach(node: ReplNode<ReplAction>): void {
    if (fields(node.input)?.["pointerOnly"] !== true) {
      node.focusable();
    }
    node.render(indented(node.input, textOf(node.input, "label")));
    node.onInput((input: ReplViewData) => node.render(indented(input, textOf(input, "label"))));
    node.claim((event: ReplInputEvent): ReplAction | undefined => {
      if (fields(node.input)?.["select"] === "sidekick-tab") {
        if (event.kind === "text" && event.text === " ") {
          return tabAction(node.input, "space");
        }
        if (event.kind === "key") {
          const neighbor = revealed(node.input, event.key);
          if (neighbor !== undefined) {
            return { kind: "reveal", key: neighbor };
          }
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            return tabAction(node.input, event.key);
          }
        }
        return event.kind === "pointer" || (event.kind === "key" && event.key === "Enter")
          ? tabAction(node.input, "activate")
          : undefined;
      }
      const next = optional(node.input, "next");
      if (next !== undefined) {
        const claimed = authoredOption(node, event, next);
        if (claimed !== undefined) {
          return claimed;
        }
      }
      if (event.kind === "text") {
        const input = fields(node.input);
        if (event.text === " " && input?.["select"] === "toggle-usage") {
          return { kind: "toggle-usage" };
        }
        if (event.text === " " && input?.["select"] === "toggle-follow") {
          return { kind: "toggle-follow" };
        }
        if (event.text === " " && input?.["select"] === "sidekick-tab-header") {
          return activation(node.input);
        }
        return undefined;
      }
      if (event.kind === "key") {
        const beyond = revealed(node.input, event.key);
        if (beyond !== undefined) {
          return { kind: "reveal", key: beyond };
        }
      }
      if (event.kind !== "pointer" && (event.kind !== "key" || event.key !== "Enter")) {
        return undefined;
      }
      return activation(node.input);
    });
  },
});

/**
 * What a click, Space and Enter do on an option or a checkbox of an authored form.
 *
 * A click and Space choose or check, and leave focus there. Enter goes on to the
 * next control, and takes the option with it, but never changes a checkbox.
 */
function authoredOption(
  { input, key }: ReplNode<ReplAction>,
  event: ReplInputEvent,
  next: string,
): ReplAction | undefined {
  const chosen = activation(input);
  if (event.kind === "pointer" || (event.kind === "text" && event.text === " ")) {
    return chosen?.kind === "choose" || chosen?.kind === "choose-sidekick"
      ? { ...chosen, next: key }
      : chosen;
  }
  if (event.kind !== "key" || event.key !== "Enter") {
    return undefined;
  }
  return fields(input)?.["checkbox"] === true ||
    (chosen?.kind !== "choose" && chosen?.kind !== "choose-sidekick")
    ? { kind: "reveal", key: next }
    : { ...chosen, next };
}

/**
 * The row this key reaches that its window is not showing, if there is one.
 *
 * A row of a windowed list is told, by key, which of its logical neighbours lie
 * outside the window. Every other arrow is left for navigation among the rows
 * that are mounted.
 */
function revealed(input: ReplViewData, key: string): string | undefined {
  const reveal = fields(fields(input)?.["reveal"] ?? null)?.[key];
  return typeof reveal === "string" ? reveal : undefined;
}

/** What activating one row asks for, read from its own input. */
function activation(input: ReplViewData): ReplAction | undefined {
  const named = fields(input);
  if (named === undefined) {
    return undefined;
  }
  const select = named["select"];
  if (select === "surface") {
    const surface = named["surface"];
    return surface === "entries" || surface === "sessions"
      ? { kind: "select-surface", surface }
      : undefined;
  }
  if (select === "scope") {
    const scopes = named["scopes"];
    if (!Array.isArray(scopes)) {
      return undefined;
    }
    const keys: string[] = [];
    for (const key of scopes) {
      if (typeof key !== "string") {
        return undefined;
      }
      keys.push(key);
    }
    if (typeof named["occurrence"] === "string") {
      return { kind: "select-scope", scopes: keys, occurrence: named["occurrence"] };
    }
    if (named["fromReceipt"] === true) {
      return { kind: "select-scope", scopes: keys, fromReceipt: true };
    }
    return named["revealEntries"] === true
      ? { kind: "select-scope", scopes: keys, revealEntries: true }
      : { kind: "select-scope", scopes: keys };
  }
  if (select === "marker") {
    const marker = named["marker"];
    return typeof marker === "string" ? { kind: "select-marker", marker } : undefined;
  }
  if (select === "binding") {
    const name = named["name"];
    return typeof name === "string"
      ? { kind: "open-drawer", drawer: { kind: "binding", name } }
      : undefined;
  }
  if (select === "entry-value") {
    const view = named["view"];
    const name = named["name"];
    return (view === "input" || view === "output") && typeof name === "string"
      ? { kind: "open-drawer", drawer: { kind: "entry-value", view, name } }
      : undefined;
  }
  if (select === "read-round") {
    const tab = named["tab"];
    const entry = named["entry"];
    return (tab === "source" || tab === "output") && typeof entry === "string"
      ? {
          kind: "read-round",
          tab,
          entry,
          ...(typeof named["origin"] === "string" ? { origin: named["origin"] } : {}),
        }
      : undefined;
  }
  if (select === "bindings-view") {
    const view = named["view"];
    return view === "input" || view === "output"
      ? { kind: "select-bindings-view", view }
      : undefined;
  }
  if (select === "recorded-elicit") {
    const marker = named["marker"];
    return typeof marker === "string"
      ? { kind: "open-drawer", drawer: { kind: "recorded-elicit", marker } }
      : undefined;
  }
  if (select === "live-elicit") {
    return { kind: "open-drawer", drawer: { kind: "live-elicit" } };
  }
  if (select === "live") {
    const { entry, order, settled } = named;
    return typeof entry === "string" && typeof order === "number" && typeof settled === "boolean"
      ? { kind: "go-live", round: { entry, order, settled } }
      : { kind: "go-live" };
  }
  if (select === "pause") {
    return { kind: "pause" };
  }
  if (select === "continue") {
    return { kind: "continue" };
  }
  if (select === "return-conversation") {
    return { kind: "return-conversation" };
  }
  if (select === "inspect-round-event") {
    const { marker, role, origin } = named;
    return typeof marker === "string" &&
      typeof origin === "string" &&
      (role === "prompt" || role === "reply")
      ? { kind: "inspect-round-event", marker, role, origin }
      : undefined;
  }
  if (select === "inspect-sidekick") {
    const target = named["target"];
    const key = named["key"];
    const tab = named["tab"];
    const entry = named["entry"];
    const origin = named["origin"];
    return (target === "feedback" || target === "exchange" || target === "person") &&
      typeof key === "string"
      ? {
          kind: "inspect-sidekick",
          target,
          key,
          ...(target === "feedback" && tab === "source" ? { tab } : {}),
          ...(target === "feedback" && typeof entry === "string" ? { entry } : {}),
          ...(target === "feedback" && typeof origin === "string" ? { origin } : {}),
        }
      : undefined;
  }
  if (select === "inspect-saved-turn") {
    const turn = named["turn"];
    return turn === null || (typeof turn === "number" && turn > 0)
      ? { kind: "inspect-saved-turn", turn }
      : undefined;
  }
  if (select === "read-receipt") {
    const tab = named["tab"];
    return tab === "source" || tab === "output" ? { kind: "read-receipt", tab } : undefined;
  }
  if (select === "next-receipt-link" && typeof named["entry"] === "string") {
    return { kind: "next-receipt-link", entry: named["entry"] };
  }
  if (select === "receipt-packet") {
    return { kind: "receipt-packet" };
  }
  if (select === "receipt-back") {
    return { kind: "receipt-back" };
  }
  if (select === "close") {
    return { kind: "close-drawer" };
  }
  if (select === "retry-restore" || select === "show-restore-error") {
    return { kind: select };
  }
  if (select === "exit") {
    return { kind: "exit" };
  }
  if (select === "open-details") {
    return { kind: "open-details" };
  }
  if (select === "sidekick-tab-header" && typeof named["tab"] === "string") {
    return { kind: "select-sidekick-tab", tab: named["tab"] };
  }
  if (select === "pane") {
    const pane = named["pane"];
    return pane === "bindings" || pane === "sidekick" ? { kind: "select-pane", pane } : undefined;
  }
  if (select === "send-message") {
    return { kind: "send-message" };
  }
  if (select === "remove-sidekick-message") {
    const message = named["message"];
    return typeof message === "string" ? { kind: "remove-sidekick-message", message } : undefined;
  }
  if (select === "resume-sidekick-queue") {
    return { kind: "resume-sidekick-queue" };
  }
  if (select === "toggle-usage") {
    return { kind: "toggle-usage" };
  }
  if (select === "reveal") {
    const key = named["key"];
    return typeof key === "string" ? { kind: "reveal", key } : undefined;
  }
  if (select === "toggle-follow") {
    return { kind: "toggle-follow" };
  }
  if (select === "stop-sidekick") {
    return { kind: "stop-sidekick" };
  }
  if (select === "form-field") {
    const field = named["field"];
    return typeof field === "string" ? { kind: "select-field", field } : undefined;
  }
  if (select === "form-choice") {
    const field = named["field"];
    const option = named["option"];
    return typeof field === "string" && typeof option === "string"
      ? { kind: "choose", field, option }
      : undefined;
  }
  if (select === "form-submit") {
    return { kind: "answer" };
  }
  // The Sidekick's own question, named on every one of its controls. Two
  // owners ask questions, and an action that said only "the form" would be
  // answered by whichever one the reducer looked at.
  if (select === "sidekick-question") {
    const question = named["question"];
    return typeof question === "string" ? { kind: "open-sidekick-question", question } : undefined;
  }
  if (select === "sidekick-question-close") {
    return { kind: "close-sidekick-question" };
  }
  if (select === "sidekick-form-field") {
    const question = named["question"];
    const field = named["field"];
    return typeof question === "string" && typeof field === "string"
      ? { kind: "select-sidekick-field", question, field }
      : undefined;
  }
  if (select === "sidekick-form-choice") {
    const question = named["question"];
    const field = named["field"];
    const option = named["option"];
    return typeof question === "string" && typeof field === "string" && typeof option === "string"
      ? { kind: "choose-sidekick", question, field, option }
      : undefined;
  }
  if (select === "sidekick-form-submit") {
    const question = named["question"];
    return typeof question === "string" ? { kind: "answer-sidekick", question } : undefined;
  }
  if (select === "start-new-chat" || select === "use-saved-recovery") {
    const conversation = named["conversation"];
    const decision = named["decision"];
    return typeof conversation === "string" && typeof decision === "string"
      ? { kind: select, conversation, decision }
      : undefined;
  }
  if (select === "recovery-reference") {
    const reference = named["reference"];
    const accept = named["accept"];
    return typeof reference === "string" && typeof accept === "boolean"
      ? { kind: "recovery-reference", reference, accept }
      : undefined;
  }
  if (select === "configure") {
    const conversation = named["conversation"];
    return {
      kind: "open-configure",
      ...(typeof conversation === "string" ? { conversation } : { conversation: undefined }),
    };
  }
  if (select === "configure-refresh") {
    return { kind: "refresh-configure" };
  }
  if (select === "configure-close") {
    return { kind: "close-configure" };
  }
  if (select === "configure-model") {
    const model = named["model"];
    return typeof model === "string" ? { kind: "choose-model", model } : undefined;
  }
  if (select === "configure-effort") {
    const effort = named["effort"];
    return typeof effort === "string" ? { kind: "choose-effort", effort } : undefined;
  }
  if (select === "configure-agent") {
    return { kind: "name-agent" };
  }
  if (select === "configure-apply") {
    return { kind: "apply-configure" };
  }
  if (select === "dismiss-sidekick-notice") {
    const conversation = named["conversation"];
    const turn = named["turn"];
    return typeof conversation === "string" && typeof turn === "number"
      ? { kind: "dismiss-sidekick-notice", conversation, turn }
      : undefined;
  }
  if (select === "retry-message") {
    const conversation = named["conversation"];
    const message = named["message"];
    const noticeTurn = named["noticeTurn"];
    return typeof conversation === "string" && typeof message === "number"
      ? {
          kind: "retry-message",
          conversation,
          message,
          noticeTurn: typeof noticeTurn === "number" ? noticeTurn : undefined,
        }
      : undefined;
  }

  if (select === "session") {
    const session = named["session"];
    const fromKey = named["fromKey"];
    return typeof session === "string" && session.length > 0
      ? {
          kind: "select-session",
          session,
          ...(typeof fromKey === "string" ? { fromKey } : {}),
        }
      : undefined;
  }
  if (select === "all-sessions") {
    return { kind: "all-sessions" };
  }
  if (select === "conversation-tab" || select === "open-sessions") {
    const tab = named["tab"];
    return tab === "sessions" || tab === "transcript"
      ? { kind: select === "open-sessions" ? select : "select-conversation-tab", tab }
      : undefined;
  }
  if (select === "fold-sessions") {
    return { kind: "fold-sessions" };
  }
  if (select === "round-output") {
    const entry = named["entry"];
    const fromKey = named["fromKey"];
    return typeof entry === "string" && entry.length > 0
      ? {
          kind: "open-round-output",
          entry,
          ...(typeof fromKey === "string" ? { fromKey } : {}),
        }
      : undefined;
  }
  if (select === "inspect-transcript-event") {
    const turnKey = named["turnKey"];
    const entry = named["entry"];
    const marker = named["marker"];
    const fromKey = named["fromKey"];
    return typeof turnKey === "string" && typeof entry === "string" && typeof fromKey === "string"
      ? {
          kind: "inspect-transcript-event",
          turnKey,
          entry,
          ...(typeof marker === "string" ? { marker } : {}),
          fromKey,
        }
      : undefined;
  }
  if (select === "return-from-conversation") {
    return { kind: "return-from-conversation" };
  }
  if (select === "jump-transcript-latest") {
    return { kind: "jump-transcript-latest" };
  }
  if (
    select === "open-round-draft" ||
    select === "open-document" ||
    select === "format-draft" ||
    select === "undo-format" ||
    select === "close-round-draft" ||
    select === "confirm-discard"
  ) {
    return { kind: select };
  }
  if (select === "document-control") {
    const { control, loaded } = named;
    return typeof control === "string" && typeof loaded === "number"
      ? { kind: "document-control", control, loaded }
      : undefined;
  }
  if (select === "copy-document-location") {
    const { target, loaded } = named;
    return (target === "document" || target === "line") && typeof loaded === "number"
      ? { kind: "copy-document-location", target, loaded }
      : undefined;
  }
  if (select === "submit-draft") {
    return { kind: "submit" };
  }
  if (select === "history-page") {
    const { anchor, focus } = named;
    return typeof anchor === "number" && typeof focus === "string"
      ? { kind: "history-page", anchor, focus }
      : undefined;
  }
  if (select === "history-round") {
    const { entry, order } = named;
    return typeof entry === "string" && typeof order === "number"
      ? { kind: "history-round", entry, order }
      : undefined;
  }
  if (select === "stop-entry") {
    // The entry this control was drawn against, and only a real one: a row
    // with no entry to name is a row that stops nothing.
    const entry = named["entry"];
    return typeof entry === "string" && entry.length > 0
      ? { kind: "stop-entry", entry }
      : undefined;
  }
  // One saved Sidekick turn, by its own chat and canonical ordinal. Both,
  // because a turn number means nothing outside the conversation that holds
  // it, and a row that carried only one of them would open a chat at a turn
  // somebody else's conversation had.
  if (select === "sidekick-turn") {
    const conversation = named["conversation"];
    const turn = named["turn"];
    if (typeof conversation !== "string" || conversation.length === 0) {
      return undefined;
    }
    if (turn === undefined) {
      return { kind: "read-sidekick-turn", conversation, turn: undefined };
    }
    return typeof turn === "number" && turn > 0
      ? { kind: "read-sidekick-turn", conversation, turn }
      : undefined;
  }
  if (select === "jump-to-latest") {
    return { kind: "jump-to-latest" };
  }
  if (select === "sidekick-back") {
    return { kind: "read-current-chat" };
  }

  if (select === "permission") {
    const request = named["request"];
    return typeof request === "string"
      ? {
          kind: "select-permission",
          request,
          ...(named["draft"] === true ? { draft: true } : {}),
        }
      : undefined;
  }
  if (select === "permission-choice") {
    const request = named["request"];
    const option = named["option"];
    return typeof request === "string" && typeof option === "string"
      ? { kind: "choose-permission", request, option }
      : undefined;
  }
  if (select === "permission-delegate") {
    const request = named["request"];
    const entry = named["entry"];
    const message = named["message"];
    return typeof request === "string" && typeof entry === "string" && typeof message === "string"
      ? { kind: "delegate-permission", request, entry, message }
      : undefined;
  }
  if (select === "permission-deny") {
    const request = named["request"];
    return typeof request === "string" ? { kind: "deny-permission", request } : undefined;
  }
  if (select === "permission-dismiss") {
    const request = named["request"];
    return typeof request === "string" ? { kind: "dismiss-permission", request } : undefined;
  }
  return undefined;
}

/**
 * A field text goes into: the entry draft, and the live Elicit answer.
 *
 * The same component for both, because typing is typing. Which field the text
 * reaches is decided by focus, and which field has focus is decided by the
 * description — so opening the live Elicit drawer moves the answer into the
 * focus root and the draft stops receiving anything, without either component
 * knowing the other exists.
 */
export const FIELD: ReplComponent<ReplAction> = component<ReplAction>({
  name: "field",
  attach(node: ReplNode<ReplAction>): void {
    node.focusable();
    node.render(rendered(node.input));
    node.onInput((input: ReplViewData) => node.render(rendered(input)));
    node.claim((event: ReplInputEvent): ReplAction | undefined => {
      // The field this line edits, read off its own description. Text reaches
      // the field the person is actually on rather than whichever one the
      // application last recorded as selected.
      if (event.kind === "key" && (event.key === "Alt+ArrowUp" || event.key === "Alt+ArrowDown")) {
        const beyond = revealed(node.input, event.key);
        if (beyond !== undefined) {
          return { kind: "reveal", key: beyond };
        }
      }
      if (optional(node.input, "purpose") === "sidekick-tab") {
        return event.kind === "pointer"
          ? { kind: "reveal", key: node.key }
          : tabField(node.input, event);
      }
      const named = optional(node.input, "field");
      const purpose = optional(node.input, "purpose");
      const question = optional(node.input, "question");
      if (
        event.kind === "pointer" &&
        (purpose === "configure-agent" ||
          purpose === "document-ask" ||
          purpose === "answer" ||
          purpose === "sidekick-answer")
      ) {
        return { kind: "reveal", key: node.key };
      }
      if (
        event.kind === "pointer" &&
        (purpose === "draft" || purpose === "message" || purpose === "document") &&
        fields(node.input)?.["block"] === true &&
        textOf(node.input, "prompt") === ""
      ) {
        return { kind: "reveal", key: node.key };
      }
      if (
        purpose !== "draft" &&
        purpose !== "document" &&
        purpose !== "document-ask" &&
        purpose !== "message" &&
        purpose !== "answer" &&
        purpose !== "sidekick-answer" &&
        purpose !== "configure-agent"
      ) {
        return undefined;
      }
      const owns: {
        readonly purpose: ReplFieldPurpose;
        readonly field?: string;
        readonly question?: string;
      } = {
        purpose,
        ...(named === undefined ? {} : { field: named }),
        ...(question === undefined ? {} : { question }),
      };
      if (event.kind === "text") {
        return { kind: "type", text: event.text, ...owns };
      }
      if (event.kind !== "key") {
        return undefined;
      }
      if (event.key === "Backspace") {
        return { kind: "erase", ...owns };
      }
      if (event.key === "Copy") {
        return { kind: "copy-selection", ...owns };
      }
      if (event.key === "Interrupt") {
        // Only the message box. Control-C anywhere else, including in the draft
        // or an answer, goes on up and leaves.
        return purpose === "message" ? { kind: "interrupt-message" } : undefined;
      }
      const caret = CARET_KEYS.get(event.key);
      if (caret !== undefined) {
        if (purpose === "document") {
          return { kind: "move-caret", key: caret, ...owns };
        }
        const input = fields(node.input);
        const value = textOf(node.input, "text");
        const offset = input?.["caret"];
        const column = input?.["column"];
        const position = caretFor(
          value,
          typeof offset === "number"
            ? {
                value,
                offset,
                ...(typeof column === "number" ? { column } : {}),
                ...(input?.["backward"] === true ? { backward: true } : {}),
              }
            : undefined,
        );
        const rows = editorRows(node.input);
        const fitted =
          (caret === "ArrowLeft" || caret === "ArrowRight") &&
          purpose === "draft" &&
          input?.["roundCaretRows"] === true &&
          position.offset === offset
            ? moveCaretFromRows(position, caret, rows)
            : undefined;
        return {
          kind: "move-caret",
          key: caret,
          caret: fitted ?? moveCaret(position, caret, rows),
          ...owns,
        };
      }
      if (event.key === "Escape" && purpose === "document-ask") {
        const loaded = Number(named);
        return Number.isSafeInteger(loaded)
          ? { kind: "document-control", control: "ask-cancel", loaded }
          : undefined;
      }
      if (event.key === "Enter") {
        if (
          purpose === "document" ||
          (purpose === "draft" && fields(node.input)?.["block"] === true)
        ) {
          return { kind: "type", text: "\n", ...owns };
        }
        return submission(node.input);
      }
      return undefined;
    });
  },
});

/** What submitting this field asks for. */
function submission(input: ReplViewData): ReplAction | undefined {
  const purpose = optional(input, "purpose");
  if (purpose === "draft") {
    return { kind: "submit" };
  }
  if (purpose === "answer") {
    // An authored form is offered by its button alone, so Enter goes on to the
    // control after this line.
    const next = optional(input, "next");
    return next === undefined ? { kind: "answer" } : { kind: "reveal", key: next };
  }

  if (purpose === "document-ask") {
    const loaded = Number(optional(input, "field"));
    return Number.isSafeInteger(loaded)
      ? { kind: "document-control", control: "ask-send", loaded }
      : undefined;
  }
  if (purpose === "configure-agent") {
    // Enter in the agent field asks for what Configure holds, exactly as Enter
    // in the draft runs the draft: one destination, one meaning.
    return { kind: "apply-configure" };
  }
  if (purpose === "sidekick-answer") {
    // The question's key is on the line itself, for the same reason it is on
    // every other control of this form: Enter here answers the question this
    // row was drawn for and no later one.
    const question = optional(input, "question");
    const next = optional(input, "next");
    if (next !== undefined) {
      return { kind: "reveal", key: next };
    }
    return question === undefined ? undefined : { kind: "answer-sidekick", question };
  }
  if (purpose === "message") {
    // Enter in the Sidekick's box asks the Sidekick, exactly as Enter in the
    // draft runs the draft. Two destinations, two meanings, and the field's own
    // description is what says which one this line is.
    return { kind: "send-message" };
  }
  return undefined;
}

/**
 * A field shows its prompt and the line being edited.
 *
 * One line, because a field is one line. A pasted document is many, and the
 * earlier ones are said to be there rather than drawn into a footer that is a
 * row tall — what the whole draft is remains exactly readable in the canonical
 * location, which is where a caller reopens it from.
 *
 * A **block** field is the exception, and it is one field still: its name is
 * this row, and its value is fitted into rows of its own
 * beneath it. The node here is the same node — one focus owner, one editing
 * value, one hold on the keyboard — so the rows below add no Tab stop and
 * nothing else can answer for them.
 */
function rendered(input: ReplViewData): string {
  const shown = optional(input, "shown");
  if (shown !== undefined) {
    return shown;
  }
  const prompt = textOf(input, "prompt");
  if (fields(input)?.["block"] === true) {
    return prompt === "" ? "" : fieldLabel(prompt);
  }
  return fieldText(prompt, textOf(input, "text"));
}

/**
 * A drawer: a modal branch, closed by Escape.
 *
 * It handles Escape and nothing else. Escape closes the drawer and never answers
 * the question inside it, because a person dismissing a prompt has not chosen
 * one of its options.
 */
export const DRAWER: ReplComponent<ReplAction> = component<ReplAction>({
  name: "drawer",
  attach(node: ReplNode<ReplAction>): void {
    node.render(textOf(node.input, "label"));
    node.onInput((input: ReplViewData) => node.render(textOf(input, "label")));
    node.claim((event: ReplInputEvent): ReplAction | undefined =>
      event.kind === "key" && event.key === "Escape" ? { kind: "close-drawer" } : undefined,
    );
  },
});

/**
 * The Sidekick's form in its chat: a branch the rest of the screen stays open beside.
 *
 * It takes what its fields have no use for. Escape closes the form and never
 * answers it.
 */
export const ASKING: ReplComponent<ReplAction> = component<ReplAction>({
  name: "asking",
  attach(node: ReplNode<ReplAction>): void {
    node.claim((event: ReplInputEvent): ReplAction | undefined => {
      if (event.kind === "wheel") {
        return { kind: "viewport-wheel", window: "asking", direction: event.direction };
      }
      if (event.kind !== "key") {
        return undefined;
      }
      if (event.key === "PageUp" || event.key === "PageDown") {
        return { kind: "reading-key", reading: "asking", key: event.key };
      }
      return event.key === "Escape" ? { kind: "close-sidekick-question" } : undefined;
    });
  },
});

/** The details under the XMD REPL button: a modal branch, closed by Escape. */
export const DETAILS: ReplComponent<ReplAction> = component<ReplAction>({
  name: "details",
  attach(node: ReplNode<ReplAction>): void {
    node.claim((event: ReplInputEvent): ReplAction | undefined =>
      event.kind === "key" && event.key === "Escape" ? { kind: "close-details" } : undefined,
    );
  },
});

/**
 * A refusal, and the route back when there is one.
 *
 * Focusable only when it offers somewhere to go: a refusal with no remedy is
 * something to read, and making it focusable would put the focus chain on a
 * control that does nothing.
 */
export const REFUSAL: ReplComponent<ReplAction> = component<ReplAction>({
  name: "refusal",
  attach(node: ReplNode<ReplAction>): void {
    const back = optional(node.input, "back");
    if (back !== undefined) {
      node.focusable();
    }
    node.render(textOf(node.input, "label"));
    node.onInput((input: ReplViewData) => node.render(textOf(input, "label")));
    if (back === undefined) {
      return;
    }
    node.claim((event: ReplInputEvent): ReplAction | undefined => {
      if (event.kind === "text") {
        return undefined;
      }
      if (event.kind !== "pointer" && (event.kind !== "key" || event.key !== "Enter")) {
        return undefined;
      }
      return back === "live" ? { kind: "go-live" } : { kind: "select-surface", surface: "entries" };
    });
  },
});

function editorRows(input: ReplViewData): readonly ReplCaretRow[] {
  const rows = fields(input)?.["caretRows"];
  if (!Array.isArray(rows)) {
    return [];
  }
  const result: ReplCaretRow[] = [];
  for (const row of rows) {
    const stops = fields(row)?.["stops"];
    if (!Array.isArray(stops)) {
      return [];
    }
    const parsed: { offset: number; column: number }[] = [];
    for (const stop of stops) {
      const offset = fields(stop)?.["offset"];
      const column = fields(stop)?.["column"];
      if (typeof offset !== "number" || typeof column !== "number") {
        return [];
      }
      parsed.push({ offset, column });
    }
    if (parsed.length > 0) {
      result.push({ stops: parsed });
    }
  }
  return result;
}

export const READING: ReplComponent<ReplAction> = component<ReplAction>({
  name: "reading-anchor",
  attach(node) {
    node.focusable();
    node.render(textOf(node.input, "label"));
    node.onInput((input) => node.render(textOf(input, "label")));
    node.claim((event) => {
      if (event.kind === "pointer") {
        const pressed = fields(node.input)?.["pressed"];
        return typeof pressed === "string" ? { kind: "reveal", key: pressed } : undefined;
      }
      if (event.kind !== "key") {
        return undefined;
      }
      if (event.key === "Enter") {
        return { kind: "noop" };
      }
      const target = revealed(node.input, event.key);
      if (target !== undefined) {
        return { kind: "reveal", key: target };
      }
      const reading = fields(node.input)?.["reading"];
      if (
        reading !== "selected" &&
        reading !== "source" &&
        reading !== "chat" &&
        reading !== "asking" &&
        reading !== "drawer" &&
        reading !== "empty"
      ) {
        return undefined;
      }
      if (
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "PageUp" ||
        event.key === "PageDown" ||
        event.key === "Home" ||
        event.key === "End"
      ) {
        return { kind: "reading-key", reading, key: event.key };
      }
      return undefined;
    });
  },
});

function tabAction(input: ReplViewData, binding: string): ReplAction | undefined {
  const named = fields(input);
  const tab = named?.["tab"];
  const revision = named?.["revision"];
  const item = named?.["item"];
  const data = named?.[binding];
  if (typeof tab === "string" && typeof revision === "number" && data !== undefined) {
    return {
      kind: "sidekick-tab-input",
      tab,
      input: { kind: "action", revision, data, ...(typeof item === "string" ? { item } : {}) },
    };
  }
}

function tabField(input: ReplViewData, event: ReplInputEvent): ReplAction | undefined {
  if (event.kind === "key" && (event.key === "Enter" || event.key === "Escape")) {
    return tabAction(input, event.key === "Enter" ? "submit" : "cancel");
  }
  const named = fields(input);
  const tab = named?.["tab"];
  const revision = named?.["revision"];
  const key = named?.["field"];
  if (typeof tab !== "string" || typeof revision !== "number" || typeof key !== "string") {
    return undefined;
  }
  const value = textOf(input, "text");
  const offset = named?.["caret"];
  const column = named?.["column"];
  const before = caretFor(
    value,
    typeof offset === "number"
      ? {
          value,
          offset,
          ...(typeof column === "number" ? { column } : {}),
          ...(named?.["backward"] === true ? { backward: true } : {}),
        }
      : undefined,
  );
  const movement = event.kind === "key" ? CARET_KEYS.get(event.key) : undefined;
  const caret =
    event.kind === "text"
      ? insertAt(before, event.text)
      : event.kind === "key" && event.key === "Backspace"
        ? eraseAt(before)
        : movement === undefined
          ? undefined
          : moveCaret(before, movement, editorRows(input));
  return caret === undefined
    ? undefined
    : {
        kind: "sidekick-tab-input",
        tab,
        input: { kind: "field", revision, key, caret },
      };
}
