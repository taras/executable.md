/**
 * A question's form: what has been answered so far, what an edit or a choice
 * makes of it, and the rows it is drawn in.
 *
 * One form for each place that asks: a drawer of the REPL and `xmd run`. The
 * place draws the heading, the buttons and the window around these rows.
 */

import { Err, Ok, type Operation, type Result } from "effection";
import {
  caretFor,
  eraseAt,
  insertAt,
  maskedCaret,
  unmaskedCaret,
  type ReplCaret,
} from "./caret.ts";
import type { ReplAction } from "./components/actions.ts";
import { FIELD_EDGE } from "./components/rows.ts";
import { drawerLine, field, line, padded, row, type Described } from "./described-row.ts";
import { runText, tokenRuns, type ReplTokenRun } from "./description.ts";
import { CHECKED } from "./elicitation.ts";
import type { ReplFormField, ReplQuestionForm } from "./elicitation.ts";
import { fitPlain, type ReplEditor, type ReplFittedLine } from "./fitting.ts";
import { box, DRAWER_INSET, formRowProps, rowProps, type ReplBox } from "./layout.ts";
import { styleOf, type ReplRowStyle } from "./presentation-style.ts";
import { sourceRuns } from "./presentation-text.ts";
import type { ReplRenderer } from "./renderer.ts";
import type { ReplTerminalSize } from "./terminal.ts";

/** One thing the last submission said was wrong, as a reader sees it. */
export interface ReplFormMessage {
  /** The field it belongs to, or none for the object as a whole. */
  readonly field: string | undefined;
  readonly message: string;
}

/**
 * Form state is process-local and discarded when the question ends.
 * Values are keyed by field so editing one cannot overwrite another.
 */
export interface ReplFormState {
  readonly carets?: Readonly<Record<string, ReplCaret>>;
  /** What has been typed into each field so far, by field name. */
  readonly values: Readonly<Record<string, string>>;
  /** Which field text and Backspace act on, or none yet. */
  readonly field: string | undefined;
  /** What the last submission was told was wrong. */
  readonly messages: readonly ReplFormMessage[];
  /** How far the read-only message region has been scrolled, in lines. */
  readonly offset: number;
}

/**
 * Where a form is drawn, which starts the key of every row of it.
 *
 * A Round's question and the Sidekick's can be on the screen together, so each
 * has rows of its own to focus.
 */
export type ReplFormPlace = "drawer" | "asking";

/** The button that submits a form in a drawer. */
export const FORM_SUBMIT = "drawer:form:submit";

/** The control that submits the Sidekick's form. */
export const ASKING_SUBMIT = "asking:form:submit";

/** A form nobody has touched. */
export const EMPTY_FORM: ReplFormState = Object.freeze({
  values: Object.freeze({}),
  field: undefined,
  messages: Object.freeze([]),
  offset: 0,
});

/** One field's value replaced, leaving every other field alone. */
function written(form: ReplFormState, field: string, value: string): ReplFormState {
  const carets = { ...form.carets };
  delete carets[field];
  return Object.freeze({
    carets,
    ...form,
    values: Object.freeze({ ...form.values, [field]: value }),
    messages: Object.freeze(form.messages.filter((message) => message.field !== field)),
  });
}

/**
 * One option of a choice field activated: chosen, or let go again.
 *
 * It only fills the form in. Offering the whole object here would send a form
 * the moment its choices satisfied the schema, with its other optional fields
 * still to be reached. Letting go leaves the field absent rather than empty,
 * because an empty string is not one of the values it accepts.
 */
function choosing(
  question: ReplQuestionForm,
  held: ReplFormState,
  field: ReplFormField,
  option: string,
): ReplFormState {
  const chosen = written(held, field.name, option);
  if (held.values[field.name] !== option || requiredNow(question, held.values, field)) {
    return chosen;
  }
  const values = { ...chosen.values };
  delete values[field.name];
  return Object.freeze({ ...chosen, values: Object.freeze(values) });
}

/**
 * One row of a drawer's ordered content, and what it would take to focus it.
 *
 * A field's first stop, its editable line or one of its options, is built
 * unfocused and the request is placed afterwards, once the window is known:
 * focusing a row that scrolled out would put focus where nothing is drawn, and
 * which row is first inside the window is not something the loop that builds
 * them can see.
 */
export interface DrawerRow {
  readonly described: Described;
  readonly companions?: readonly Described[];
  readonly field?: { readonly name: string; readonly value: string };
}

/**
 * The rows a question's message is read in.
 *
 * The frame's fitted rows where it prepared them, and the logical lines where
 * it has not — the pass that measures the drawer's width cannot already have
 * fitted text to it. An unfitted pass describes no window content anyway, so
 * the fallback is what a measurement sees and never what a reader does.
 */
export function messageRows(
  question: { readonly message: string },
  preview: readonly ReplFittedLine[] | undefined,
): readonly { readonly text: string; readonly runs: readonly ReplTokenRun[] }[] {
  if (preview !== undefined) {
    return preview.map((one) => ({
      text: " ".repeat(one.indent) + one.text,
      runs:
        one.indent === 0
          ? one.runs
          : tokenRuns([{ text: " ".repeat(one.indent), token: "punctuation" }, ...one.runs]),
    }));
  }
  return question.message.split("\n").map((text) => ({ text, runs: sourceRuns(text) }));
}

/**
 * A question's form as ordered rows, for whichever owner asked it.
 *
 * One builder for every owner, because a form is a form: the complete message,
 * the description, every field with its annotation and its options or its
 * editable line, and every validation message are the same rows in the same
 * order. What differs is only which question an activation names: a Round's or
 * a run's actions mean "the question this process is asking", and the
 * Sidekick's carry the key of the exact question they were drawn for.
 *
 * The keys start with where the form is drawn, because rows are placed by the
 * slot their key names. A run draws a drawer's rows and places them itself.
 */
export function formRows(
  question: { readonly message: string; readonly form: ReplQuestionForm },
  held: ReplFormState,
  width: number,
  preview: readonly ReplFittedLine[] | undefined,
  focused: string | undefined,
  /** The Sidekick's question this form answers, or none for any other. */
  asking: string | undefined,
  /** The form's sentences, fitted, where this frame fitted them. */
  notices?: ReplPreparedNotices,
): readonly DrawerRow[] {
  const form = question.form;
  const place: ReplFormPlace = asking === undefined ? "drawer" : "asking";
  const content: DrawerRow[] = [];
  if (form.title !== undefined && form.title !== question.message) {
    content.push({
      described: drawerLine(`${place}:form:title`, form.title, width, styleOf("form-label")),
    });
  }
  for (const [offset, part] of messageRows(question, preview).entries()) {
    content.push({
      described: drawerLine(
        `${place}:message:${offset}`,
        part.text,
        width,
        styleOf("source"),
        part.runs,
      ),
    });
  }
  if (form.description !== undefined) {
    content.push(
      ...flushRows(aboutKey(place), form.description, width, styleOf("field-hint"), notices),
    );
  }
  const errors = held.messages.map((message, offset) => ({ message, offset }));
  for (const [at, one] of form.fields.entries()) {
    const entered = held.values[one.name] ?? "";
    const next = form.authored === true ? nextControl(form, held.values, at, place) : undefined;
    // A schema's protected value says only that there is one. An authored
    // password shows a dot for each character, so its caret has a place to be.
    const hidden =
      one.secret === true && form.authored === true
        ? maskedCaret(caretFor(entered, held.carets?.[one.name]))
        : undefined;
    const value = hidden?.value ?? (one.secret && entered.length > 0 ? "********" : entered);
    const required = requiredNow(form, held.values, one);
    // A protected choice marks no option, so its own row says it is answered.
    const masked = one.choices !== undefined && one.secret === true ? value : "";
    const own = errors.filter(({ message }) => message.field === one.name);
    if (content.length > 0) {
      content.push(blankRow(`${fieldKey(one.name, place)}:above`, width));
    }
    if (one.checkbox === true) {
      content.push(checkboxRow(one, held, width, asking, next));
      if (one.description !== undefined) {
        const help = fieldAboutKey(one.name, place);
        content.push(
          ...flushRows(help, one.description, width, styleOf("field-hint"), notices, NOTICE_INDENT),
        );
      }
      for (const { message, offset } of own) {
        content.push(...errorRows(place, offset, message.message, width, notices));
      }
      continue;
    }
    const named = fieldNameRuns(one, required, masked, width);
    const naming = fieldKey(one.name, place);
    content.push({
      described:
        one.choices === undefined && form.authored !== true
          ? row(
              naming,
              runText(named),
              asking === undefined
                ? { select: "form-field", field: one.name }
                : { select: "sidekick-form-field", field: one.name, question: asking },
              styleOf("form-label"),
              { runs: named, near: true },
            )
          : line(naming, runText(named), styleOf("form-label"), named),
    });
    if (one.description !== undefined) {
      content.push(
        ...flushRows(
          fieldAboutKey(one.name, place),
          one.description,
          width,
          styleOf("field-hint"),
          notices,
        ),
      );
    }
    if (one.choices !== undefined) {
      content.push(...choiceRows(one, one.choices, held, width, asking, next));
    } else {
      // The one editable line for this field, which is where text and Backspace
      // land while it has focus.
      content.push({
        described: field(
          formLineKey(one.name, place),
          FIELD_EDGE,
          value,
          asking === undefined ? "answer" : "sidekick-answer",
          styleOf("form-value"),
          {
            here: focused,
            field: one.name,
            caret: hidden ?? held.carets?.[one.name],
            ...(own.length === 0 ? {} : { invalid: true }),
            ...(next === undefined ? {} : { next }),
            ...(asking === undefined ? {} : { question: asking }),
          },
        ),
        field: { name: one.name, value },
      });
    }
    for (const { message, offset } of own) {
      content.push(...errorRows(place, offset, message.message, width, notices));
    }
  }
  // What no field of this form holds is about the answer as a whole.
  const rest = errors.filter(({ message }) => !namesField(form, message));
  if (rest.length > 0) {
    content.push(blankRow(`${place}:form:rest`, width));
  }
  for (const { message, offset } of rest) {
    content.push(...errorRows(place, offset, invalidText(message), width, notices));
  }
  return content;
}

/** The key of the row that names one field, which starts the keys of the rows about it. */
function fieldKey(name: string, place: ReplFormPlace): string {
  return `${place}:field:${name}`;
}

/** The key of the line one field's text goes into. */
function formLineKey(name: string, place: ReplFormPlace): string {
  return `${place}:value:${name}`;
}

export function formOptionKey(
  name: string,
  option: string,
  place: ReplFormPlace = "drawer",
): string {
  return `${place}:choice:${name}:${option}`;
}

/** The option of a field that focus enters on: the chosen one, or the first. */
function enteringOption(choices: readonly string[], chosen: string | undefined): string {
  return chosen !== undefined && choices.includes(chosen) ? chosen : choices[0];
}

/** The control of one field that focus enters on. */
export function controlKey(
  field: ReplFormField,
  values: Readonly<Record<string, string>>,
  place: ReplFormPlace = "drawer",
): string {
  return field.choices === undefined
    ? formLineKey(field.name, place)
    : formOptionKey(field.name, enteringOption(field.choices, values[field.name]), place);
}

/** Where Enter goes from one authored field: the next one, and Submit after the last. */
function nextControl(
  form: ReplQuestionForm,
  values: Readonly<Record<string, string>>,
  at: number,
  place: ReplFormPlace,
): string {
  const next = form.fields[at + 1];
  return next === undefined
    ? place === "asking"
      ? ASKING_SUBMIT
      : FORM_SUBMIT
    : controlKey(next, values, place);
}

/** Whether a message is about a field this form shows. */
function namesField(form: ReplQuestionForm, message: ReplFormMessage): boolean {
  return form.fields.some((one) => one.name === message.field);
}

/**
 * How many things the last submission left to fix.
 *
 * One for each field that was refused and one for each message about the answer
 * as a whole. It stands beside the buttons, because the errors move with the
 * fields and can be outside the window.
 */
export function formProblems(form: ReplQuestionForm, held: ReplFormState): number {
  const fields = new Set(
    held.messages.filter((one) => namesField(form, one)).map((one) => one.field),
  );
  return fields.size + held.messages.filter((one) => !namesField(form, one)).length;
}

export function blankRow(key: string, width: number): DrawerRow {
  return { described: drawerLine(key, " ", width, styleOf("metadata")) };
}

/** A field's name, whether it has to be answered and any masked answer, padded to the whole row. */
function fieldNameRuns(
  one: ReplFormField,
  required: boolean,
  masked: string,
  width: number,
): readonly ReplTokenRun[] {
  return padded(
    tokenRuns([
      { text: one.title ?? one.name, token: "form-label" },
      { text: required ? "  " : "", token: "control-room" },
      { text: required ? "Required" : "", token: "field-hint" },
      { text: masked === "" ? "" : "  ", token: "control-room" },
      { text: masked, token: "field-value" },
    ]),
    width,
    "control-room",
  );
}

/** One error, marked once, with every later row under the first one's text. */
function errorRows(
  place: ReplFormPlace,
  offset: number,
  text: string,
  width: number,
  notices: ReplPreparedNotices | undefined,
): readonly DrawerRow[] {
  const key = `${place}:invalid:${offset}`;
  const prepared = notices?.get(key)?.lines ?? [`${NOTICE_INDENT}${text}`];
  return prepared.map((one, at) => ({
    described: drawerLine(
      at === 0 ? key : `${key}:${at}`,
      at === 0 ? `× ${one.slice(NOTICE_INDENT.length)}` : one,
      width,
      styleOf("failed-outcome"),
    ),
  }));
}

/** What stands before an option, chosen and not. */
const CHOSEN = "◉";

const OFFERED = "○";

/**
 * Every option of one choice field, each as its own control.
 *
 * The options are the whole of it. They say what the field accepts and which of
 * them is chosen, so nothing beside them repeats either, and there is no line to
 * type an option's name into. The chosen one is a mark rather than a surface,
 * because the surface is what says where focus is.
 */
function choiceRows(
  one: ReplFormField,
  choices: readonly string[],
  held: ReplFormState,
  width: number,
  asking: string | undefined,
  /** The control Enter goes on to, for an authored field. */
  next: string | undefined,
): readonly DrawerRow[] {
  const value = held.values[one.name];
  // A protected answer is not said on the screen, and a mark beside the option
  // would say it.
  const chosen = one.secret === true ? undefined : value;
  const enters = enteringOption(choices, chosen);
  return choices.map((option, at) => {
    const mark = option === chosen ? CHOSEN : OFFERED;
    const runs = padded(
      tokenRuns([
        { text: mark, token: option === chosen ? "option-chosen" : "field-hint" },
        { text: ` ${one.labels?.[at] ?? option}`, token: "form-option" },
      ]),
      width,
      "control-room",
    );
    return {
      described: row(
        formOptionKey(one.name, option, asking === undefined ? "drawer" : "asking"),
        runText(runs),
        {
          ...(next === undefined ? {} : { next }),
          ...(asking === undefined
            ? { select: "form-choice", field: one.name, option }
            : { select: "sidekick-form-choice", field: one.name, option, question: asking }),
          ...(option === enters ? { enters: true } : {}),
        },
        styleOf("form-option"),
        { runs, near: true },
      ),
      ...(option === enters ? { field: { name: one.name, value: value ?? "" } } : {}),
    };
  });
}

/** A checkbox: its label beside its box, on the one row that is its control. */
function checkboxRow(
  one: ReplFormField,
  held: ReplFormState,
  width: number,
  asking: string | undefined,
  next: string | undefined,
): DrawerRow {
  const checked = held.values[one.name] === CHECKED;
  const runs = padded(
    tokenRuns([
      { text: checked ? "☑" : "☐", token: checked ? "option-chosen" : "field-hint" },
      { text: ` ${one.title ?? one.name}`, token: "form-label" },
    ]),
    width,
    "control-room",
  );
  return {
    described: row(
      formOptionKey(one.name, CHECKED, asking === undefined ? "drawer" : "asking"),
      runText(runs),
      {
        ...(asking === undefined
          ? { select: "form-choice" }
          : { select: "sidekick-form-choice", question: asking }),
        field: one.name,
        option: CHECKED,
        checkbox: true,
        enters: true,
        ...(next === undefined ? {} : { next }),
      },
      styleOf("form-option"),
      { runs, near: true },
    ),
    field: { name: one.name, value: checked ? CHECKED : "" },
  };
}

/**
 * One notice this Configure drawer says: the row key it is drawn under and the
 * whole text it says, before anything has decided how many rows that takes.
 */
export interface ReplDrawerNotice {
  readonly key: string;
  readonly text: string;
}

/** The indent a drawer notice is set in from the drawer's own edge. */
export const NOTICE_INDENT = "  ";

/** The key of a field's own description in the form. */
function fieldAboutKey(name: string, place: ReplFormPlace): string {
  return `${fieldKey(name, place)}:about`;
}

/** The key of what the form says about itself. */
function aboutKey(place: ReplFormPlace): string {
  return `${place}:form:about`;
}

/** What an invalid answer was told, naming the field it is about. */
function invalidText(message: ReplFormState["messages"][number]): string {
  return message.field === undefined ? message.message : `${message.field}: ${message.message}`;
}

/** The sentences in a question's form that may need more rows than one. */
export function formNotices(
  form: ReplQuestionForm,
  held: ReplFormState,
  place: ReplFormPlace = "drawer",
): readonly ReplDrawerNotice[] {
  return [
    ...(form.description === undefined ? [] : [{ key: aboutKey(place), text: form.description }]),
    ...form.fields.flatMap((one) =>
      one.description === undefined
        ? []
        : [{ key: fieldAboutKey(one.name, place), text: one.description }],
    ),
    ...held.messages.map((message, offset) => ({
      key: `${place}:invalid:${offset}`,
      text: namesField(form, message) ? message.message : invalidText(message),
    })),
  ];
}

/**
 * Whether this field is required as the form currently stands.
 *
 * The root's own `required`, plus whatever the one conditional adds while its
 * field holds the value it tests for. Presentation only — what actually decides
 * is the compiled schema, which judges the assembled object.
 */
export function requiredNow(
  form: ReplQuestionForm,
  values: Readonly<Record<string, string>>,
  field: ReplFormField,
): boolean {
  if (field.required) {
    return true;
  }
  const condition = form.condition;
  if (condition === undefined || values[condition.field] !== condition.equals) {
    return false;
  }
  return condition.requires.some((one) => one.name === field.name);
}

/**
 * The rows one notice was fitted onto, keyed by the row it is drawn under.
 *
 * Prepared by the pass that has the drawer's measured interior and the engine
 * to ask about graphemes; consumed here, so row counting, the window's
 * admission, its scroll offsets and the final descriptions are all the same
 * answer rather than four.
 */
export type ReplPreparedNotices = ReadonlyMap<
  string,
  { readonly lines: readonly string[]; readonly cells?: number }
>;

/** The same rows for a sentence that starts at the drawer's own edge. */
export function flushRows(
  key: string,
  text: string,
  width: number,
  style: ReplRowStyle,
  notices?: ReplPreparedNotices,
  indent = "",
): readonly DrawerRow[] {
  const prepared = notices?.get(key)?.lines ?? [`${NOTICE_INDENT}${text}`];
  return prepared.map((row, offset) => ({
    described: drawerLine(
      offset === 0 ? key : `${key}:${offset}`,
      `${indent}${row.slice(NOTICE_INDENT.length)}`,
      width,
      style,
    ),
  }));
}

/** The least cells a text field of an answer form is wide, its edge included. */
const FIELD_CELLS = 29;

/**
 * How wide a form's text field is drawn.
 *
 * Compact, and wider for an answer that needs it, so no part of an answer is
 * hidden while the pane has cells left.
 */
export function fieldWidth(
  key: string,
  width: number | undefined,
  editors: ReadonlyMap<string, ReplEditor> | undefined,
): number | undefined {
  if (width === undefined || width < 1) {
    return width;
  }
  const editor = editors?.get(key);
  const cells = Math.max(0, ...(editor?.rows ?? []).map((one) => one.stops.at(-1)?.column ?? 0));
  // The edge, the cell after it, and the caret after the last character.
  return Math.min(width, Math.max(FIELD_CELLS, FIELD_EDGE.length + cells + 1));
}

/** One row of an answer form in its place, which keeps a cell in front of it. */
export function formRowBox(one: ReplBox, width: number | undefined): ReplBox {
  if (one.style?.role === "form-value") {
    // Its fill starts at the field's own edge, not in the cell before it.
    return box({
      id: `${one.id}:row`,
      region: one.region,
      props: formRowProps(width),
      children: [one],
    });
  }
  return box({
    ...one,
    props:
      one.style?.control === "row" ? rowProps(width && width + DRAWER_INSET) : formRowProps(width),
  });
}

/**
 * The sentences of a form or a drawer on the rows they need at this width.
 *
 * Through the engine and the original graphemes, which is what the width of a
 * row actually is. The indent is taken out of the room and put back on every
 * row, so a wrapped sentence still reads as one thing.
 */
export function* fitNotices(
  renderer: ReplRenderer,
  size: ReplTerminalSize,
  notices: readonly ReplDrawerNotice[],
  indent: string,
  room: number,
): Operation<Result<ReplPreparedNotices>> {
  const fitted = yield* fitPlain(renderer, size, notices, room);
  if (!fitted.ok) {
    return fitted;
  }
  const prepared = new Map<string, { readonly lines: string[] }>();
  for (const one of fitted.value) {
    const held = prepared.get(one.line) ?? { lines: [] };
    prepared.set(one.line, held);
    held.lines.push(`${indent}${" ".repeat(one.indent)}${one.text}`);
  }
  return Ok(prepared);
}

/** What one edit makes of the caret of a line holding `value`. */
export function editedCaret(
  action: Extract<ReplAction, { readonly kind: "type" | "erase" | "move-caret" }>,
  value: string,
  saved: ReplCaret | undefined,
): ReplCaret {
  const caret = caretFor(value, saved);
  if (action.kind === "type") {
    return insertAt(caret, action.text);
  }
  if (action.kind === "erase") {
    return eraseAt(caret);
  }
  return action.caret?.value === value ? caretFor(value, action.caret) : caret;
}

/** The form after one edit of one of its lines, or why there is no such line. */
export function editedForm(
  question: ReplQuestionForm,
  form: ReplFormState,
  action: Extract<ReplAction, { readonly kind: "type" | "erase" | "move-caret" }>,
): Result<ReplFormState> {
  const field =
    action.field === undefined
      ? (question.fields.find((one) => one.name === form.field) ?? question.fields[0])
      : question.fields.find((one) => one.name === action.field);
  if (field === undefined) {
    return Err(new Error("this question has no such field."));
  }
  if (field.choices !== undefined) {
    return Err(new Error("this field is answered by choosing one of its options."));
  }
  const value = form.values[field.name] ?? "";
  const moved =
    action.kind === "move-caret" && question.authored === true && field.secret === true
      ? action.caret
      : undefined;
  const caret =
    moved === undefined
      ? editedCaret(action, value, form.carets?.[field.name])
      : unmaskedCaret(value, moved);
  // Erasing in an authored line that is already empty edits nothing: writing it
  // would turn a field nobody touched into one somebody cleared.
  const untouched = question.authored === true && caret.value === value;
  const next =
    action.kind === "move-caret" || untouched ? form : written(form, field.name, caret.value);
  return Ok({ ...next, field: field.name, carets: { ...next.carets, [field.name]: caret } });
}

/** The form after one of its options was activated, or why it offers no such option. */
export function chosenForm(
  question: ReplQuestionForm,
  form: ReplFormState,
  action: { readonly field: string; readonly option: string; readonly next?: string },
): Result<ReplFormState> {
  const field = question.fields.find((one) => one.name === action.field);
  if (field === undefined) {
    return Err(new Error("this question has no such field."));
  }
  // Never a value the question did not offer: a stray identifier puts
  // nothing into the form rather than something the schema will reject.
  if (field.choices === undefined || !field.choices.includes(action.option)) {
    return Err(new Error("this field does not offer that value."));
  }
  // Going on from the option already chosen takes it along rather than
  // letting it go.
  const keeps =
    action.next !== undefined &&
    action.next !== formOptionKey(field.name, action.option) &&
    form.values[field.name] === action.option;
  return Ok(keeps ? form : choosing(question, form, field, action.option));
}

/**
 * The form after it was refused, and the control of the first field there is to
 * correct, where the form goes to it: an authored one, and the Sidekick's. Every
 * value is where it was typed.
 */
export function refusedForm(
  question: ReplQuestionForm | undefined,
  form: ReplFormState,
  messages: readonly ReplFormMessage[],
  place: ReplFormPlace = "drawer",
): { readonly form: ReplFormState; readonly reveal: string | undefined } {
  const first =
    question !== undefined && (question.authored === true || place === "asking")
      ? question.fields.find((one) => messages.some((message) => message.field === one.name))
      : undefined;
  return {
    form: Object.freeze({ ...form, messages: Object.freeze([...messages]) }),
    reveal: first === undefined ? undefined : controlKey(first, form.values, place),
  };
}

/**
 * The rows of the field whose control is at `at`, from its name to its last
 * error, given the key of every row of its form.
 */
export function fieldRowsAt(
  keys: readonly string[],
  at: number,
  name: string | undefined,
  place: ReplFormPlace = "drawer",
): { readonly from: number; readonly to: number } {
  const from = name === undefined ? -1 : keys.indexOf(fieldKey(name, place));
  const after = keys.findIndex(
    (key, index) =>
      index > at &&
      ((key.startsWith(`${place}:field:`) && key.endsWith(":above")) ||
        key === `${place}:form:rest`),
  );
  return { from: from < 0 ? at : from, to: after < 0 ? keys.length - 1 : after - 1 };
}
