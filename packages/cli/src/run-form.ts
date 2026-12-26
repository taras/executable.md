/**
 * The questions of an ordinary `xmd run`, asked in the terminal it runs in.
 *
 * A question written with fields is drawn under the output so far. The document
 * waits, the form is drawn again in place for every key, and once it is over a
 * short summary stays where it was. The fields, their keys and their errors are
 * the ones the REPL's drawer has; what is this host's own is the heading, the
 * row with Submit, the line of keys and the two ways out: Submit, and Ctrl+C,
 * which stops the run without an answer.
 *
 * The screen is the person's own, with the output still on it. So this takes no
 * alternate buffer, writes only below the output, and leaves the mouse to the
 * terminal's scrolling and selecting. It does not know which row of the screen
 * it starts on: it writes its rows and moves back up over them, with the hidden
 * cursor waiting on its first cell.
 */

import { Elicitation, type ElicitationForm, ElicitationProviderError } from "@executablemd/core";
import type { Json } from "@executablemd/durable-streams";
import { ensure, exit, type Operation, type Result, scoped, suspend } from "effection";
import { FIELD } from "./repl/components/rows.ts";
import type { ReplAction } from "./repl/components/actions.ts";
import {
  type Described,
  fittedField,
  fittedFieldRuns,
  isControl,
  requesting,
  row,
} from "./repl/described-row.ts";
import {
  describe as describeNode,
  fields,
  readDescription,
  type ReplInputEvent,
  type ReplTokenRun,
  tokenRuns,
} from "./repl/description.ts";
import { authoredQuestion, CHECKED, type Presented } from "./repl/elicitation.ts";
import type { ReplFormField } from "./repl/elicitation.ts";
import { fitField, fitPlain, type ReplEditor } from "./repl/fitting.ts";
import {
  box,
  BUTTON_PROPS,
  committedOps,
  CONTROL_PROPS,
  DRAWER_INSET,
  formRowProps,
  rowProps,
  type ReplBox,
  SPACER_PROPS,
} from "./repl/layout.ts";
import { REPL_PALETTE, styleOf, terminalColour } from "./repl/presentation-style.ts";
import type { ReplPresentationRole } from "./repl/presentation-style.ts";
import { sourceRuns } from "./repl/presentation-text.ts";
import {
  fieldRowsAt,
  chosenForm,
  controlKey,
  editedForm,
  EMPTY_FORM,
  fieldWidth,
  fitNotices,
  FORM_SUBMIT,
  formNotices,
  formProblems,
  formRowBox,
  formRows,
  NOTICE_INDENT,
  refusedForm,
  type ReplFormState,
} from "./repl/question-form.ts";
import { useReplTree } from "./repl/reconcile.ts";
import { useReplRenderer } from "./repl/renderer.ts";
import { placeScreen } from "./repl/screen-regions.ts";
import { promptModes, useReplScreen } from "./repl/screen.ts";
import { ReplTerminal, type ReplTerminalSize } from "./repl/terminal.ts";
import type { RunDisplay } from "./run-display.ts";

/** What a run stopped with Ctrl+C exits with, as every interrupted command does. */
const INTERRUPTED = 130;

const NO_TERMINAL =
  "This question needs a terminal as both the run's input and its output, so nobody was " +
  "asked. Run the document in a terminal, or supply the answer with an <Answers> region " +
  "around the question.";

const NO_REVIEW_TERMINAL =
  "xmd plan asks for your review in the terminal, and needs one as both its standard input and " +
  "its standard error, so no Plan was written. Run it in a terminal without redirecting either. " +
  "Standard output can still go to a file or a pipe.";

/** What the form is headed with when a Plan's whole review is printed above it. */
const REVIEW_HEADING = "Review the draft Plan";

/**
 * Ask for the review of a Plan in this terminal, or refuse before one is written.
 *
 * Installed by the Plan writer frame, inside whatever encloses the Plan, so it
 * is the nearest provider and an outer `<Answers>` is never asked. Whether there
 * is a terminal is settled here, before an Agent starts, and not after minutes
 * of drafting nobody could approve.
 */
export function* installPlanReview(
  display: RunDisplay,
  useTerminal: (() => Operation<void>) | undefined,
): Operation<void> {
  const interactive = yield* scoped(function* () {
    if (useTerminal === undefined) {
      return false;
    }
    yield* useTerminal();
    return yield* ReplTerminal.operations.interactive();
  });
  if (!interactive) {
    throw new ElicitationProviderError(NO_REVIEW_TERMINAL);
  }
  yield* installRunForms(display, useTerminal, REVIEW_HEADING);
}

/**
 * Answer questions written with fields in this terminal, or refuse them where
 * the run has none.
 *
 * A schema-only request delegates to any provider installed beneath this one,
 * and reaches core's missing-provider refusal when none is installed.
 */
export function installRunForms(
  display: RunDisplay,
  /** Install this host's terminal, or none where the host has none to offer. */
  useTerminal: (() => Operation<void>) | undefined,
  /**
   * Heads the form of a message longer than a line, which is printed whole
   * above it on standard error. The terminal scrolls that text, and the form
   * only scrolls between its fields. Absent keeps the message in the form.
   */
  heading?: string,
): Operation<void> {
  return Elicitation.around(
    {
      *elicit([request], next) {
        const { form } = request;
        if (form === undefined) {
          // A provider installed beneath this one may write to the terminal
          // while it runs, so serialize its turn on the keyboard.
          return yield* scoped(function* () {
            yield* display.turn();
            return yield* next(request);
          });
        }
        const answer = yield* scoped(function* () {
          if (useTerminal === undefined) {
            throw new ElicitationProviderError(NO_TERMINAL);
          }
          // Wait for the keyboard before installing the terminal so a queued
          // question never acquires terminal middleware until its turn arrives.
          yield* display.turn();
          // Taken here and not when the run starts, so a run that asks nothing
          // never touches the terminal's modes.
          yield* useTerminal();
          if (!(yield* ReplTerminal.operations.interactive())) {
            throw new ElicitationProviderError(NO_TERMINAL);
          }
          return yield* asked(request.message, form, display, heading);
        });
        if (answer !== undefined) {
          return answer.value;
        }
        yield* exit(INTERRUPTED);
        return yield* suspend();
      },
    },
    { at: "min" },
  );
}

/** What a layout or a fit came to. One that failed ends the question. */
function required<T>(result: Result<T>): T {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

/** Ask one question, and answer with what was submitted or with nothing once stopped. */
function* asked(
  message: string,
  form: ElicitationForm,
  display: RunDisplay,
  heading: string | undefined,
): Operation<{ readonly value: Json } | undefined> {
  let asks = plain(message);
  if (heading !== undefined && asks.trim().includes("\n")) {
    yield* display.err(`${asks.trim()}\n`);
    asks = heading;
  }
  const gap = yield* display.hold();
  const question = authoredQuestion(asks, form);
  const view = yield* useRunForm(question, gap);
  while (true) {
    const event = yield* view.next();
    if (event === "stopped") {
      return undefined;
    }
    if (event === "ended") {
      throw new ElicitationProviderError(
        "The terminal closed before this question was answered, so there is no answer.",
      );
    }
    const judged = question.judge(event.values);
    if (judged.kind === "valid") {
      yield* view.answered();
      return { value: judged.value };
    }
    yield* view.refused(
      (judged.fields ?? []).map(({ name, message: said }) => ({ field: name, message: said })),
    );
  }
}

/** One question on the screen, until its scope ends and its summary replaces it. */
interface RunForm {
  /** Take keys until the form is submitted, stopped, or its terminal is gone. */
  next(): Operation<ReplFormState | "stopped" | "ended">;
  /** Show what a submission has to correct. */
  refused(messages: ReplFormState["messages"]): Operation<void>;
  /** Leave a summary of what was submitted instead of that the run was stopped. */
  answered(): Operation<void>;
}

function* useRunForm(question: Presented, gap: string): Operation<RunForm> {
  const encoder = new TextEncoder();
  const asks = question.form;
  let size: ReplTerminalSize = yield* ReplTerminal.operations.size();
  const renderer = yield* useReplRenderer(size);
  const tree = yield* useReplTree<ReplAction>();
  const screen = yield* useReplScreen({ modes: promptModes() });
  const events = yield* screen.events();

  let form = EMPTY_FORM;
  const [first] = asks.fields;
  let claim: string | undefined = first === undefined ? FORM_SUBMIT : controlKey(first, {});
  // How far the fields are scrolled, and how many rows are drawn now.
  let offset = 0;
  let drawn = 0;
  // Whether the window has changed since. The rows drawn then may take more now.
  let reflowed = false;
  const [title, body] = headed(question.message);
  let summary = [title, "Stopped. No answer was submitted."];
  let mark = "×";

  yield* ensure(function* () {
    const [heading, ...details] = summary;
    const [lines, ink] = [heading.split("\n"), mark === "✓" ? "32" : "31"];
    const text = [
      ...lines.map((one, at) => `${at === 0 ? marked(mark, ink) : "  "}\x1b[1m${one}\x1b[0m`),
      ...details.map((one) => `  \x1b[2m${one}\x1b[0m`),
      "",
      "",
    ].join("\r\n");
    yield* ReplTerminal.operations.writeNow(
      encoder.encode(`${drawn === 0 ? gap : "\r"}\x1b[J${text}`),
    );
  });

  function marked(sign: string, ink: string): string {
    return renderer.colour ? `\x1b[${ink}m${sign}\x1b[0m ` : `${sign} `;
  }

  function* wrapped(text: string, room: number): Operation<string[]> {
    const lines = yield* fitPlain(renderer, size, [{ key: "text", text }], Math.max(1, room));
    return required(lines).map((one) => " ".repeat(one.indent) + one.text);
  }

  function focusedKey(): string | undefined {
    const node = tree.focused();
    return node === undefined ? undefined : tree.mountedKeys().get(node);
  }

  /** Every row of the form as it stands, mounted, with focus where it was asked for. */
  function* mounted(
    width: number,
    under: readonly string[],
  ): Operation<{
    readonly rows: readonly Described[];
    readonly submit: Described;
    readonly editors: ReadonlyMap<string, ReplEditor>;
    readonly focused: string | undefined;
  }> {
    const notices = required(
      yield* fitNotices(
        renderer,
        size,
        formNotices(asks, form),
        NOTICE_INDENT,
        Math.max(1, width - NOTICE_INDENT.length),
      ),
    );
    const lines = under.map((text, at) => ({ key: `body:${at}`, text, runs: sourceRuns(text) }));
    const preview = required(yield* fitPlain(renderer, size, lines, width));
    while (true) {
      const focused = focusedKey();
      const editors = new Map<string, ReplEditor>();
      const rows: Described[] = [];
      const content = formRows(question, form, width, preview, focused, undefined, notices);
      for (const { described } of content) {
        const read = readDescription(described.description);
        if (read.component !== FIELD) {
          rows.push(described);
          continue;
        }
        const editor = required(yield* fitField(renderer, size, read.input, width));
        editors.set(described.key, editor);
        rows.push({
          ...described,
          runs: fittedFieldRuns(read.input, editor),
          description: describeNode<ReplAction>({
            key: read.key,
            component: read.component,
            input: fittedField(read.input, editor),
          }),
        });
      }
      const submit = row(
        FORM_SUBMIT,
        "Submit",
        { select: "form-submit" },
        styleOf("submit-title"),
        { button: true },
      );
      const wanted = claim;
      claim = undefined;
      const described = placeScreen(
        [...rows, submit].map((one) => requesting(one.description, wanted)),
        { history: false, narrow: false },
        (one) => {
          const { component, input } = readDescription(one);
          return isControl(component, input);
        },
      );
      required(yield* tree.apply(described));
      // A field shows its caret only where it was described with focus.
      if (focusedKey() === focused) {
        return { rows, submit, editors, focused };
      }
    }
  }

  function* draw(): Operation<void> {
    const { columns } = size;
    const width = Math.max(1, columns - 1 - 2 * DRAWER_INSET);
    renderer.resize(size);
    const wrappedTitle = yield* wrapped(title, columns - 3);
    const heading = wrappedTitle.slice(0, HEADING_ROWS);
    const { rows, submit, editors, focused } = yield* mounted(width, [
      ...wrappedTitle.slice(HEADING_ROWS),
      ...body,
    ]);
    // The heading and the buttons stay while the fields scroll between them. A
    // terminal too short for that gives up the space around them first.
    const spaced = size.rows >= heading.length + 9;
    const most = Math.max(1, size.rows - (spaced ? 5 : 1) - heading.length);
    const shown = Math.min(rows.length, most);
    const keys = rows.map((one) => one.key);
    offset = scrolledTo(rows, focused, offset, shown);
    const seen = new Set(keys.slice(offset, offset + shown));

    const problems = formProblems(asks, form);
    const hidden = hiddenFields(asks.fields, keys, seen, offset);
    const facts = [
      { text: problems === 0 ? "" : `× ${problems} to fix`, role: "failed-outcome" as const },
      { text: more("↑", hidden.above), role: "field-hint" as const },
      { text: more("↓", hidden.below), role: "field-hint" as const },
    ].filter((one) => one.text !== "");
    const beside = facts.map((one) => one.text).join("   ");
    const apart = beside.length + SUBMIT_CELLS + 5 > columns;

    const part = (id: string, runs: readonly ReplTokenRun[], role: ReplPresentationRole): ReplBox =>
      box({
        id,
        props: CONTROL_PROPS,
        text: runs.map((one) => one.text).join(""),
        style: styleOf(role),
        runs,
      });
    const placed = (id: string, left: number, children: readonly ReplBox[]): ReplBox =>
      box({
        id,
        props: {
          layout: { ...rowProps(columns).layout, direction: "ltr", padding: { left, right: 1 } },
        },
        children,
      });
    const blank = (id: string): ReplBox => placed(id, 0, []);
    const counted = facts.flatMap(({ text, role }, at) => [
      ...(at === 0 ? [] : [part(`form:apart:${at}`, [{ text: "   ", token: "metadata" }], role)]),
      part(`form:fact:${at}`, [{ text, token: role }], role),
    ]);
    const boxes: ReplBox[] = [
      ...heading.map((text, at) =>
        placed(`form:heading:${at}`, 0, [
          part(
            `form:heading:${at}:text`,
            tokenRuns([
              { text: at === 0 ? "? " : "  ", token: "waiting" },
              { text: text === "" ? " " : text, token: "form-label" },
            ]),
            "form-label",
          ),
        ]),
      ),
      ...(spaced ? [blank("form:under-heading")] : []),
      ...rows.slice(offset, offset + shown).map((one) => {
        const read = readDescription(one.description);
        const cells = one.style.role === "form-value" ? fieldWidth(one.key, width, editors) : width;
        return placed(`form:row:${one.key}`, 1, [
          formRowBox(
            box({
              id: `box:${one.key}`,
              key: one.key,
              props: rowProps(cells),
              control: isControl(read.component, read.input),
              style: one.style,
              runs: one.runs,
            }),
            width,
          ),
        ]);
      }),
      ...(spaced ? [apart ? placed("form:counts", 2, counted) : blank("form:over-buttons")] : []),
      placed("form:buttons", 2, [
        ...(apart ? [] : counted),
        box({ id: "form:spacer", props: SPACER_PROPS }),
        box({
          id: "box:submit",
          key: submit.key,
          props: BUTTON_PROPS,
          control: true,
          style: submit.style,
          runs: submit.runs,
        }),
      ]),
      ...(spaced
        ? [
            blank("form:over-keys"),
            placed("form:keys", 2, [
              part(
                "form:keys:text",
                [{ text: keysFor(focused, asks.fields, form, columns - 3), token: "field-hint" }],
                "field-hint",
              ),
            ]),
          ]
        : []),
    ].slice(-size.rows);

    const nodes = tree.mountedKeys();
    const ops = committedOps(
      box({
        id: "form",
        props: {
          ...formRowProps(undefined),
          layout: {
            width: rowProps(columns).layout?.width,
            height: rowProps(boxes.length).layout?.width,
            direction: "ttb",
          },
          bg: terminalColour(REPL_PALETTE.applicationSurface),
        },
        children: boxes,
      }),
      new Map([...nodes].map(([node, key]) => [key, node])),
      new Set(nodes.keys()),
      new Map(tree.frame().cells.map((one) => [one.node, one.cell])),
      tree.focused(),
      undefined,
      renderer.colour,
    );
    const area = { columns, rows: boxes.length };
    renderer.resize(area);
    const frame = required(
      yield* renderer.draw({
        ops,
        boxes: [],
        scrolls: [],
        regions: [],
        tree: tree.frame().id,
        size: area,
        deltaTime: 0,
        pointer: undefined,
        lines: true,
      }),
    );
    // The room after each row is cleared rather than written: a terminal made
    // narrower wraps what was written, and pushes rows this could no longer take
    // back off the top of the screen.
    const text = new TextDecoder()
      .decode(frame.output)
      .split("\n")
      .map((one) => unpadded(one, renderer.colour ? SURFACE : ""))
      .join("\r\n");
    const up = boxes.length === 1 ? "" : `\x1b[${boxes.length - 1}A`;
    const before = drawn === 0 ? gap : reflowed || boxes.length < drawn ? "\r\x1b[J" : "\r";
    drawn = boxes.length;
    reflowed = false;
    yield* screen.present(encoder.encode(`${before}${text}\x1b[0m\r${up}`));
  }

  /** What one key did: the form to offer, or nothing while it is still being filled in. */
  function* handled(event: ReplInputEvent): Operation<ReplFormState | undefined> {
    const dispatched = yield* tree.dispatch(event);
    if (!dispatched.ok || dispatched.value.outcome !== "action") {
      return undefined;
    }
    const { action } = dispatched.value;
    switch (action.kind) {
      case "answer":
        return form;
      case "reveal":
        claim = action.key;
        return undefined;
      case "choose": {
        const chosen = chosenForm(asks, form, action);
        form = chosen.ok ? chosen.value : form;
        claim = action.next;
        return undefined;
      }
      case "type":
      case "erase":
      case "move-caret": {
        const edited = editedForm(asks, form, action);
        form = edited.ok ? edited.value : form;
        return undefined;
      }
      default:
        return undefined;
    }
  }

  yield* draw();

  return {
    *next() {
      while (true) {
        const next = yield* events.next();
        if (next.done === true || next.value.kind === "eof") {
          return "ended";
        }
        if (next.value.kind === "resize") {
          const { size: now } = next.value;
          if (now.columns !== size.columns || now.rows !== size.rows) {
            size = now;
            reflowed = true;
          }
        } else if (next.value.kind === "input") {
          const { event } = next.value;
          if (event.kind === "key" && event.key === "Interrupt") {
            return "stopped";
          }
          const offered = yield* handled(event);
          if (offered !== undefined) {
            return offered;
          }
        } else {
          continue;
        }
        yield* draw();
      }
    },
    *refused(messages) {
      const refusal = refusedForm(asks, form, messages);
      form = refusal.form;
      claim = refusal.reveal;
      yield* draw();
    },
    *answered() {
      mark = "✓";
      const [heading, ...details] = answeredLines(title, asks.fields, form.values);
      renderer.resize(size);
      summary = [(yield* wrapped(heading, size.columns - 3)).join("\n")];
      for (const line of details) {
        summary.push(...(yield* wrapped(line, size.columns - 3)));
      }
    },
  };
}

const SUBMIT_CELLS = " Submit ".length;

/** What fills the form where nothing is drawn, as the engine writes it. */
const SURFACE = `\x1b[48;2;${[16, 8, 0]
  .map((shift) => (REPL_PALETTE.applicationSurface >> shift) & 0xff)
  .join(";")}m`;

/** One drawn row without the blanks that end it, and with the rest of its line cleared. */
function unpadded(drawn: string, surface: string): string {
  let kept = drawn;
  while (true) {
    const last = /((?:\x1b\[[\d;]*m)+)([^\x1b]*)$/.exec(kept);
    const plainly =
      surface === "" ? last?.[1].replaceAll("\x1b[0m", "") === "" : last?.[1].includes(surface);
    if (last === null || !plainly) {
      break;
    }
    const [style, text] = [last[1], last[2].trimEnd()];
    kept = kept.slice(0, last.index) + (text === "" ? "" : style + text);
    if (text !== "") {
      break;
    }
  }
  // Blanks still here with a style of their own are a field's fill, a button's
  // or the caret.
  return `${kept.includes("\x1b") ? kept : kept.trimEnd()}\x1b[0m${surface}\x1b[K`;
}

/** The most rows a question's first line keeps while its fields scroll. */
const HEADING_ROWS = 3;

/** A question's first line, and what it says under it. */
function headed(message: string): readonly [string, readonly string[]] {
  const [title, ...rest] = message.split("\n");
  if (title.trim() === "") {
    return ["This run asks", []];
  }
  const start = rest.findIndex((one) => one.trim() !== "");
  return [title, start < 0 ? [] : rest.slice(start)];
}

/** Text as one stretch a terminal can be sent: what was typed or written, and no control. */
function plain(text: string): string {
  // deno-lint-ignore no-control-regex
  return text.replaceAll(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ");
}

/** How far to scroll so the focused field is shown whole, or its control and errors are. */
function scrolledTo(
  rows: readonly Described[],
  focused: string | undefined,
  offset: number,
  shown: number,
): number {
  const held = Math.min(offset, rows.length - shown);
  const at = rows.findIndex((one) => one.key === focused);
  if (at < 0) {
    return held;
  }
  const name = fields(readDescription(rows[at].description).input)?.["field"];
  const whole = fieldRowsAt(
    rows.map((one) => one.key),
    at,
    typeof name === "string" ? name : undefined,
  );
  const { from, to } = whole.to - whole.from < shown ? whole : { from: at, to: whole.to };
  return Math.min(Math.max(held, to - shown + 1), from);
}

/** How many fields have no control in the window, above it and below it. */
function hiddenFields(
  asks: readonly ReplFormField[],
  keys: readonly string[],
  seen: ReadonlySet<string>,
  offset: number,
): { readonly above: number; readonly below: number } {
  const hidden = asks
    .map((one) => (one.choices ?? [""]).map((option) => controlKey(one, { [one.name]: option })))
    .filter((controls) => !controls.some((key) => seen.has(key)));
  const above = hidden.filter(([key]) => keys.indexOf(key) < offset).length;
  return { above, below: hidden.length - above };
}

function more(arrow: string, count: number): string {
  return count === 0 ? "" : `${arrow} ${count} more ${count === 1 ? "field" : "fields"}`;
}

/** What the keys do where focus is, in as much room as there is. */
function keysFor(
  focused: string | undefined,
  asks: readonly ReplFormField[],
  form: ReplFormState,
  room: number,
): string {
  const field = asks.find((one) =>
    (one.choices ?? [""]).some((option) => controlKey(one, { [one.name]: option }) === focused),
  );
  const own =
    field === undefined
      ? ["Enter submit", "Tab fields"]
      : field.checkbox === true
        ? [
            form.values[field.name] === CHECKED ? "Space uncheck" : "Space check",
            "Enter next",
            "↑↓ move",
            "Tab Submit",
          ]
        : field.choices !== undefined
          ? ["↑↓ move", "Space choose", "Enter choose and go on", "Tab Submit"]
          : ["Enter next", "Alt+↑↓ move", "Tab Submit"];
  while (own.length > 0 && [...own, STOP].join(" · ").length > room) {
    own.pop();
  }
  return [...own, STOP].join(" · ");
}

const STOP = "Ctrl+C stop";

/** What was answered, as the lines that stay on the screen. No password is among them. */
function answeredLines(
  title: string,
  asks: readonly ReplFormField[],
  values: ReplFormState["values"],
): readonly [string, ...string[]] {
  const said: string[] = [];
  const secrets: string[] = [];
  for (const one of asks) {
    const name = one.title ?? one.name;
    const value = values[one.name];
    if (one.checkbox === true) {
      said.push(`${name}: ${value === CHECKED ? "yes" : "no"}`);
    } else if (value === undefined || value === "") {
      continue;
    } else if (one.secret === true) {
      secrets.push(`${name}: provided, hidden`);
    } else {
      said.push(`${name} ${plain(one.labels?.[one.choices?.indexOf(value) ?? -1] ?? value)}`);
    }
  }
  return [title, ...(said.length === 0 ? [] : [said.join(" · ")]), ...secrets];
}
