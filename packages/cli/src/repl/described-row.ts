/**
 * One row of a screen, described: its text, what its characters mean, and the
 * control it is.
 */

import {
  FIELD,
  FIELD_EDGE,
  fieldLabel,
  fieldParts,
  LINE,
  REFUSAL,
  SELECT_ROW,
} from "./components/rows.ts";
import type { ReplAction, ReplFieldPurpose } from "./components/actions.ts";
import { caretFor, type ReplCaret } from "./caret.ts";
import {
  describe as describeNode,
  fields,
  readDescription,
  runText,
  tokenRuns,
} from "./description.ts";
import type { ReplComponent, ReplDescription, ReplTokenRun, ReplViewData } from "./description.ts";
import type { ReplEditor } from "./fitting.ts";
import { controlStyle } from "./presentation-style.ts";
import type { ReplControlKind, ReplPresentationRole, ReplRowStyle } from "./presentation-style.ts";

/**
 * A cell the layout can place, with the key its description was given and what
 * the row means.
 *
 * `style` travels with the row because this is where the facts that decide it
 * are: the record's kind, the entry's terminal status, whether the route is
 * pointing at this row. A later pass reading the finished string could only
 * guess, and guessing from text is how arbitrary document output comes to be
 * drawn as a failure because it happens to contain a word.
 */
export interface Described {
  readonly key: string;
  readonly description: ReplDescription<ReplAction>;
  readonly style: ReplRowStyle;
  /**
   * The stretches this row's text is made of, where its characters mean
   * different things.
   *
   * Built here, with the text, from the same pieces — so the runs spell exactly
   * what the row draws. A row whose characters all mean one thing carries none.
   */
  readonly runs?: readonly ReplTokenRun[];
}

/**
 * One row's label as runs, padded to the room it has, the padding reading as the
 * row does.
 *
 * The same arithmetic `pad` does, in runs: a row is padded so that what it draws
 * is exactly as wide as the box it was measured in, and the cells it pads with
 * belong to the row rather than to whatever its last stretch happened to be.
 */
export function padded(
  parts: readonly ReplTokenRun[],
  room: number,
  token: ReplPresentationRole,
): readonly ReplTokenRun[] {
  const text = runText(parts);
  if (room < 1 || text.length >= room) {
    return parts;
  }
  return tokenRuns([...parts, { text: "".padEnd(room - text.length, " "), token }]);
}

export function row(
  key: string,
  label: string,
  select: { readonly [name: string]: ReplViewData },
  style: ReplRowStyle,
  options: {
    readonly focus?: true;
    /** The key this frame restores focus to, for the row that turns out to be it. */
    readonly claim?: string | undefined;
    /** What this row's label is made of, where it is made of more than one thing. */
    readonly runs?: readonly ReplTokenRun[];
    /** Whether this control is drawn as a filled button, with one cell in front of its label. */
    readonly button?: true;
    /** Whether this control is as wide as its label and the cell on each side of it. */
    readonly inline?: true;
    /** What kind of control this is, where being a button or a row does not say. */
    readonly kind?: ReplControlKind;
    /** Whether its label starts one cell in, on a row as wide as its pane. */
    readonly near?: true;
    readonly personRule?: boolean;
  } = {},
): Described {
  const claims = options.focus === true || options.claim === key;
  // The cells around the label are their own stretches, so focus emphasizes the
  // label alone.
  const inline = options.inline === true;
  const prefix =
    inline || options.button === true || options.near === true || options.personRule === true
      ? " "
      : "  ";
  const runs = tokenRuns([
    { text: prefix, token: "control-room" },
    ...(options.personRule === true ? [{ text: "│", token: "person-rule" as const }] : []),
    ...(options.runs ?? [{ text: label, token: style.role }]),
    ...(inline ? [{ text: " ", token: "control-room" as const }] : []),
  ]);
  return {
    key,
    style: controlStyle(
      style,
      options.kind ?? (inline || options.button === true ? "button" : "row"),
    ),
    runs,
    description: describeNode<ReplAction>({
      key,
      component: SELECT_ROW,
      input: {
        label,
        ...select,
        ...(options.button === true ? { button: true } : {}),
        ...(inline ? { inline: true } : {}),
        ...(options.near === true ? { near: true } : {}),
        ...(options.personRule === true ? { personRule: true } : {}),
      },
      ...(claims ? { focus: true } : {}),
    }),
  };
}

export function line(
  key: string,
  label: string,
  style: ReplRowStyle,
  runs?: readonly ReplTokenRun[],
): Described {
  return {
    key,
    style,
    ...(runs === undefined ? {} : { runs }),
    description: describeNode<ReplAction>({ key, component: LINE, input: { label } }),
  };
}

/**
 * A row of a drawer, padded so the drawer covers what it is in front of.
 *
 * A renderer writes what changed, so a row that only writes its own text leaves
 * whatever was underneath it visible from where its text ends — and a modal you
 * can read the transcript through is not a modal.
 */
export function drawerLine(
  key: string,
  label: string,
  width: number,
  style: ReplRowStyle,
  /** What the label is made of, where it is made of more than one thing. */
  runs?: readonly ReplTokenRun[],
): Described {
  const text = width < 1 ? label : label.padEnd(width, " ");
  if (runs === undefined) {
    return line(key, text, style);
  }
  return line(key, text, style, padded(runs, text.length, style.role));
}

function edgeToken(invalid: boolean | undefined): ReplPresentationRole {
  return invalid === true ? "form-edge-invalid" : "form-edge";
}

export function field(
  key: string,
  prompt: string,
  text: string,
  purpose: ReplFieldPurpose,
  style: ReplRowStyle,
  options: {
    readonly focus?: true;
    readonly here?: string | undefined;
    readonly caret?: ReplCaret;
    /** The form field this line edits, for a line that edits one. */
    readonly field?: string;
    /** The Sidekick question this line answers, for a line that answers one. */
    readonly question?: string;
    /** What the value on this line is, for a line showing something classified. */
    readonly classify?: (value: string) => readonly ReplTokenRun[];
    /**
     * Whether this field's value is drawn in rows of its own beneath it.
     *
     * The row is then its name alone. One field still:
     * the value, the focus and the hold on the keyboard are all this node's,
     * and the rows below it are read rather than reached.
     */
    readonly block?: true;
    /** Whether the last submission refused what this field holds. */
    readonly invalid?: boolean;
    /** The control Enter goes on to, for a line Enter does not submit. */
    readonly next?: string;
    readonly tab?: Readonly<Record<string, ReplViewData>>;
  } = {},
): Described {
  const parts = fieldParts(prompt, options.block === true ? "" : text);
  const runs = tokenRuns([
    { text: parts.room, token: "control-room" },
    {
      text: parts.prompt,
      token: prompt === FIELD_EDGE ? edgeToken(options.invalid) : style.role,
    },
    ...(options.block === true
      ? []
      : [
          { text: parts.earlier, token: style.role },
          ...(options.classify === undefined
            ? [{ text: parts.value, token: style.role }]
            : options.classify(parts.value)),
        ]),
  ]);
  return {
    key,
    style: controlStyle(style, "row"),
    runs,
    description: describeNode<ReplAction>({
      key,
      component: FIELD,
      input: {
        prompt,
        text,
        purpose,
        ...options.tab,
        caret: caretFor(text, options.caret).offset,
        ...(options.caret?.backward === true ? { backward: true } : {}),
        ...(options.caret?.column === undefined ? {} : { column: options.caret.column }),
        ...(options.invalid === true ? { invalid: true } : {}),
        ...(options.block === undefined ? {} : { block: options.block }),
        ...(options.field === undefined ? {} : { field: options.field }),
        ...(options.question === undefined ? {} : { question: options.question }),
        ...(options.next === undefined ? {} : { next: options.next }),
        ...(options.here === key ? { focused: true } : {}),
      },
      ...(options.focus === undefined ? {} : { focus: options.focus }),
    }),
  };
}

/**
 * Whether one row is a control.
 *
 * Read from what the row *is* — the component it was described with — rather
 * than from how its key happens to be spelled. A turn's own facts, a retained
 * audit, the location somebody copies and the reason the last action changed
 * nothing are lines, and a line has nothing to activate; every control answers
 * Enter, so a pointer on one asks for exactly what Enter there asks for.
 *
 * Spelling could never have decided this. A conversation key carries a provider
 * session key and a field key carries a field name, so a conversation called
 * `text` or a field called `stop` would have lost its pointer to a rule about
 * suffixes — and a row that draws a control and refuses the pointer is a control
 * that is not one.
 */
export function isControl(component: ReplComponent<ReplAction>, input: ReplViewData): boolean {
  if (component === SELECT_ROW || component === FIELD) {
    return true;
  }
  // A refusal is a control only when it offers somewhere to go back to.
  return component === REFUSAL && fields(input)?.["back"] !== undefined;
}

/** The same descriptions, where the control named asks for focus and no other does. */
export function requesting(
  one: ReplDescription<ReplAction>,
  key: string | undefined,
): ReplDescription<ReplAction> {
  const read = readDescription(one);
  return describeNode<ReplAction>({
    key: read.key,
    component: read.component,
    input: read.input,
    layout: read.layout,
    children: read.children.map((child) => requesting(child, key)),
    ...(read.modal ? { modal: true } : {}),
    ...(read.key === key ? { focus: true } : {}),
    ...(read.navigation === undefined ? {} : { navigation: read.navigation }),
  });
}

/** One field's input with what its fitted value shows, and where its caret can go. */
export function fittedField(input: ReplViewData, editor: ReplEditor): ReplViewData {
  const given = fields(input);
  const prompt = given?.["prompt"];
  const shown =
    typeof prompt !== "string" || given?.["block"] === true
      ? undefined
      : fieldLabel(prompt) + editor.display[editor.active].text;
  return {
    ...given,
    caret: editor.caret.offset,
    caretRows: editor.rows
      .slice(Math.max(0, editor.active - 1), editor.active + 2)
      .map((one) => ({ stops: one.stops.map((stop) => ({ ...stop })) })),
    ...(shown === undefined ? {} : { shown }),
  };
}

/** What the characters of a one-line field mean, or none for any other. */
export function fittedFieldRuns(
  input: ReplViewData,
  editor: ReplEditor,
): readonly ReplTokenRun[] | undefined {
  const given = fields(input);
  const prompt = given?.["prompt"];
  if (typeof prompt !== "string" || given?.["block"] === true) {
    return undefined;
  }
  const own = editor.display[editor.active];
  const agent = given?.["purpose"] === "configure-agent";
  const role = given?.["purpose"] === "draft" ? "draft" : "field-value";
  const lead: readonly ReplTokenRun[] = agent
    ? [
        { text: " ", token: "control-room" },
        { text: prompt.slice(0, -1), token: "configure-agent" },
        { text: " ", token: "configure-agent-value" },
      ]
    : prompt === FIELD_EDGE
      ? [{ text: prompt, token: edgeToken(given?.["invalid"] === true) }]
      : [
          { text: fieldLabel(prompt).slice(0, 1), token: "control-room" },
          { text: fieldLabel(prompt).slice(1), token: role },
        ];
  return tokenRuns([
    ...lead,
    ...own.runs.map<ReplTokenRun>((run) =>
      agent && run.token !== "caret" ? { ...run, token: "configure-agent-value" } : run,
    ),
  ]);
}
