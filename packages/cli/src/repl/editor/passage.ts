import {
  collect,
  content,
  createSecretScanner,
  inspectSourceDraft,
  parseMarkdownDefinition,
  retainedSource,
  secretPolicy,
  validateBindingName,
} from "@executablemd/core";
import type { ComponentElement, SecretScanner, Segment } from "@executablemd/core";
import {
  executeInstalled,
  Markdown,
  retainsOptionalText,
  sourceDigest,
  validateDataExpression,
} from "@executablemd/core/host";
import type { IdentityComponent } from "@executablemd/core/host";
import { InMemoryStream } from "@executablemd/durable-streams";
import { API } from "@executablemd/runtime";
import { createScope, ensure, Err, Ok, race, scoped, useScope, withResolvers } from "effection";
import type { Operation, Result, Subscription } from "effection";
import {
  ASK_SIDEKICK_DOCUMENT,
  CHANGE_WITH_SIDEKICK_DOCUMENT,
  readPackagedDocument,
} from "../../packaged-document.ts";
import type { ReplCaretRange } from "../caret.ts";
import type {
  SidekickDispatch,
  SidekickDispatchSnapshot,
  SidekickExchange,
} from "../sidekick/dispatch.ts";
import {
  SidekickOwnerError,
  SidekickStopped,
  WaitingAttachmentCancelled,
} from "../sidekick/owner.ts";
import type {
  SidekickReplyDecision,
  SidekickReplyPolicy,
  SidekickTurn,
} from "../sidekick/owner.ts";

/** The packaged component that rewrites the selected passage. */
export const CHANGE_WITH_SIDEKICK_COMPONENT = "Editor.ChangeWithSidekick";
const ASK_SIDEKICK_COMPONENT = "Editor.AskSidekick";
const ASK_SIDEKICK_ORIGIN = "@executablemd/cli/sidekick/Editor.AskSidekick.md";
const ASK_SIDEKICK_ROOT = `---
props: { type: object }
---
<${ASK_SIDEKICK_COMPONENT}
  path={props.path}
  lines={props.lines}
  selection={props.selection}
  question={props.question}
/>
`;

const CHANGE_WITH_SIDEKICK_ORIGIN = "@executablemd/cli/sidekick/Editor.ChangeWithSidekick.md";

/** What chat says once the replacement is in the editor's hands. */
const EDIT_RETURNED = "Edit returned to the editor.";

const REPLY_UNAVAILABLE = "Sidekick's reply was withheld, so there is no replacement to apply.";

/** Every component the packaged Ask template may write, with the props each one takes. */
const QUESTION_COMPONENTS: ReadonlyMap<string, readonly string[]> = new Map([
  ["Output", []],
  ["Sidekick.Text", ["value", "line"]],
]);

/** Every component the packaged Change template may write, with the props each one takes. */
const TEMPLATE_COMPONENTS: ReadonlyMap<string, readonly string[]> = new Map([
  ["Let", ["as", "value"]],
  ["Loop", ["max"]],
  ["If", ["condition"]],
  ["Else", []],
  ["Sidekick.Prompt", ["as"]],
  ["Sidekick.Text", ["value", "line"]],
  ["SafeParse", ["as", "schema"]],
  ["Break", []],
  ["Fail", ["message"]],
  ["Return", ["value"]],
]);

/** Invokes the component by name, so its expansion is one Component middleware can surround. */
const CHANGE_WITH_SIDEKICK_ROOT = `---
props: { type: object }
returns: { type: string }
---
<${CHANGE_WITH_SIDEKICK_COMPONENT}
  path={props.path}
  lines={props.lines}
  selection={props.selection}
  instruction={props.instruction}
  as="replacement"
/>
<Return value={replacement} />
`;

/** Selected source span in the open document's live `\n`-normalized buffer. */
export interface PassageRange {
  readonly from: number;
  readonly to: number;
  readonly startLine: number;
  readonly endLine: number;
}

/** Mutable-buffer span anchored to one selection and tracked across edits. */
export interface PassageAnchor {
  readonly from: number;
  readonly to: number;
  readonly originalText: string;
  readonly overlapped: boolean;
}

/** One contiguous buffer edit span in pre-edit coordinates. */
export interface PassageEditSpan {
  readonly at: number;
  readonly removed: string;
  readonly inserted: string;
}

/** Input handed to a passage program for one change request. */
export interface PassageRequest {
  readonly path: string;
  /** What a person calls the document, where that is not its path. */
  readonly title?: string;
  readonly range: PassageRange;
  readonly text: string;
  readonly instruction: string;
}

/** Replacement returned by a passage program without mutating the document itself. */
export interface PassageResult {
  readonly replacement: string;
  readonly turn: SidekickTurn;
}

/** Observable lifecycle of one passage change run. */
export type PassageStatus =
  | {
      readonly state: "queued";
      /** How many messages Sidekick finishes first, where the program knows. */
      readonly ahead?: number;
    }
  | {
      readonly state: "held";
      readonly kind: "paused" | "stopped" | "failure";
      readonly reason?: string;
    }
  | { readonly state: "working" }
  | { readonly state: "completed"; readonly result: PassageResult }
  | { readonly state: "cancelled"; readonly reason: string }
  | { readonly state: "failed"; readonly reason: string };

/** Handle for one in-flight or settled passage change. */
export interface PassageRun {
  readonly status: PassageStatus;
  readonly completion: Operation<Result<PassageResult>>;
  observe(): Operation<{
    readonly status: PassageStatus;
    readonly changes: Subscription<PassageStatus, never>;
  }>;
  cancel(reason?: "human"): Operation<void>;
}

/** Boundary a passage interaction program implements for Change. */
export interface PassageProgram {
  start(request: PassageRequest): Operation<Result<PassageRun>>;
}

export class PassageRequestError extends Error {
  override name = "PassageRequestError";
}

export class PassageReplyError extends Error {
  override name = "PassageReplyError";
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1;
  const limit = Math.max(0, Math.min(offset, source.length));
  for (let at = 0; at < limit; at += 1) {
    if (source.charCodeAt(at) === 0x0a) {
      line += 1;
    }
  }
  return line;
}

/** Derive 1-based inclusive line bounds for a selected UTF-16 character range. */
export function passageRangeOf(source: string, range: ReplCaretRange): PassageRange {
  const from = Math.max(0, Math.min(range.from, source.length));
  const to = Math.max(from, Math.min(range.to, source.length));
  const startLine = lineNumberAt(source, from);
  // A selection ending immediately after a newline covers the line that newline terminates.
  const endOffset = to > from && source.charCodeAt(to - 1) === 0x0a ? to - 1 : to;
  const endLine = Math.max(startLine, lineNumberAt(source, endOffset));
  return Object.freeze({ from, to, startLine, endLine });
}

export function formatPassageLines(range: PassageRange): string {
  return range.startLine === range.endLine
    ? `line ${range.startLine}`
    : `lines ${range.startLine}-${range.endLine}`;
}

/**
 * Shift an anchored passage across a sorted batch of buffer edit spans and report whether any
 * edit overlapped or altered the anchored text.
 */
export function shiftPassageAnchor(
  anchor: PassageAnchor,
  spans: readonly PassageEditSpan[],
  afterText: string,
): PassageAnchor {
  if (spans.length === 0) {
    return anchor;
  }
  let { from, to, overlapped } = anchor;
  let offsetDelta = 0;
  for (const span of spans) {
    const editFrom = span.at + offsetDelta;
    const editTo = editFrom + span.removed.length;
    const delta = span.inserted.length - span.removed.length;
    offsetDelta += delta;

    // Strictly before the anchor (including insertions right at its leading boundary).
    if (editTo < from || (editTo === from && editFrom <= from)) {
      from += delta;
      to += delta;
      continue;
    }
    // Strictly after the anchor (including insertions right at its trailing boundary).
    if (editFrom > to || (editFrom === to && editTo >= to)) {
      continue;
    }

    overlapped = true;
    const nextFrom =
      editFrom < from ? editFrom + Math.min(from - editFrom, span.inserted.length) : from;
    const nextTo =
      editTo <= to
        ? Math.max(nextFrom, to + delta)
        : Math.max(nextFrom, editFrom + span.inserted.length);
    from = nextFrom;
    to = nextTo;
  }
  const clampedFrom = Math.max(0, Math.min(from, afterText.length));
  const clampedTo = Math.max(clampedFrom, Math.min(to, afterText.length));
  if (!overlapped && afterText.slice(clampedFrom, clampedTo) !== anchor.originalText) {
    overlapped = true;
  }
  return Object.freeze({
    from: clampedFrom,
    to: clampedTo,
    originalText: anchor.originalText,
    overlapped,
  });
}

/**
 * What a template binding holds: any data, a whole number a `<Let>` counts with, or a
 * `<SafeParse>` result.
 */
type BindingKind = "value" | "count" | "parsed";

/** What an expression may name at one point in the template. */
interface TemplateScope {
  readonly props: ReadonlySet<string>;
  readonly bindings: Map<string, BindingKind>;
}

const MEMBER = /^!?([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)$/;
const COUNTED = /^([A-Za-z_$][\w$]*)\s*(\+|===)\s*(?:0|[1-9]\d{0,8})$/;
const WHOLE_NUMBER = /^(?:0|[1-9]\d{0,8})$/;

/** The members of a `<SafeParse>` result the template may read. */
const PARSED_MEMBERS: ReadonlySet<string> = new Set(["ok", "value.replacement"]);

/** Read `count + 1` or `count === 1`, or answer `undefined` for every other form. */
function countedOperator(expression: string, scope: TemplateScope): string | undefined {
  const counted = COUNTED.exec(expression);
  return counted !== null && scope.bindings.get(counted[1]) === "count" ? counted[2] : undefined;
}

/**
 * Whether an expression is one of the pure forms the template needs.
 *
 * Core's data grammar decides literals, arrays, objects and bare bindings. The template also reads
 * declared props and parse results, negates one, and counts attempts. Every other form is refused.
 */
function admitsExpression(expression: string, scope: TemplateScope): boolean {
  const text = expression.trim();
  const member = MEMBER.exec(text);
  if (member !== null) {
    const [, root, path] = member;
    return root === "props"
      ? scope.props.has(path)
      : scope.bindings.get(root) === "parsed" && PARSED_MEMBERS.has(path);
  }
  if (countedOperator(text, scope) !== undefined) {
    return true;
  }
  try {
    validateDataExpression(text, new Set(scope.bindings.keys()));
    return true;
  } catch {
    return false;
  }
}

function refuseTemplate(reason: string): Result<void> {
  return Err(new PassageRequestError(`Change template ${reason}`));
}

function admitProps(
  segment: ComponentElement,
  scope: TemplateScope,
  components: ReadonlyMap<string, readonly string[]>,
): Result<void> {
  const allowed = components.get(segment.name);
  if (allowed === undefined) {
    return refuseTemplate(`may not use <${segment.name}>.`);
  }
  const written = new Set([...Object.keys(segment.props), ...Object.keys(segment.expressions)]);
  for (const name of written) {
    if (!allowed.includes(name)) {
      return refuseTemplate(`may not write \`${name}\` on <${segment.name}>.`);
    }
  }
  for (const name of allowed) {
    if (segment.name === "Sidekick.Text" && name === "line") {
      continue;
    }
    if (!written.has(name)) {
      return refuseTemplate(`must write \`${name}\` on <${segment.name}>.`);
    }
  }
  // The scanner resolves an expression it can read as JSON and keeps the authored text beside it.
  // Expansion can evaluate that text, so both readings are held to the grammar.
  const authored = segment.authoredExpressions ?? {};
  for (const [name, expression] of [
    ...Object.entries(segment.expressions),
    ...Object.entries(authored),
  ]) {
    if (name === "as") {
      return refuseTemplate(`must name the <${segment.name}> binding with a quoted string.`);
    }
    if (!admitsExpression(expression, scope)) {
      return refuseTemplate(
        `\`${name}\` on <${segment.name}> must be plain data, a known binding or a supported comparison.`,
      );
    }
  }
  if (segment.name === "Loop") {
    const { max } = segment.props;
    if (typeof max !== "number" || !Number.isSafeInteger(max) || max < 1) {
      return refuseTemplate("must give <Loop> a whole number of attempts.");
    }
  }
  return Ok(undefined);
}

function bindingKindOf(segment: ComponentElement, scope: TemplateScope): BindingKind {
  if (segment.name === "SafeParse") {
    return "parsed";
  }
  if (segment.name !== "Let") {
    return "value";
  }
  const value = (segment.expressions.value ?? "").trim();
  const counts = WHOLE_NUMBER.test(value) || countedOperator(value, scope) === "+";
  return counts ? "count" : "value";
}

function admitBinding(segment: ComponentElement, scope: TemplateScope): Result<void> {
  if (!Object.hasOwn(segment.props, "as")) {
    return Ok(undefined);
  }
  const named = validateBindingName(segment.props.as);
  if (!named.ok || named.value === undefined || named.value === "props" || named.value === "meta") {
    return refuseTemplate(`must give the <${segment.name}> binding a usable name.`);
  }
  // A loop returns to its first element holding what its last one bound, so a name keeps one kind.
  const kind = bindingKindOf(segment, scope);
  const held = scope.bindings.get(named.value);
  if (held !== undefined && held !== kind) {
    return refuseTemplate(`may not reuse \`${named.value}\` for a different kind of value.`);
  }
  scope.bindings.set(named.value, kind);
  return Ok(undefined);
}

function admitTemplateSegments(
  segments: readonly Segment[],
  scope: TemplateScope,
  components: ReadonlyMap<string, readonly string[]>,
): Result<void> {
  for (const segment of segments) {
    if (segment.type === "text") {
      continue;
    }
    if (segment.type !== "component") {
      return refuseTemplate(`may not use ${segment.type}.`);
    }
    const props = admitProps(segment, scope, components);
    if (!props.ok) {
      return props;
    }
    // A loop's bindings outlive it. Names bound in any other body are not offered after it.
    const inner = segment.name === "Loop" ? scope : { ...scope, bindings: new Map(scope.bindings) };
    const children = admitTemplateSegments(segment.children, inner, components);
    if (!children.ok) {
      return children;
    }
    const binding = admitBinding(segment, scope);
    if (!binding.ok) {
      return binding;
    }
  }
  return Ok(undefined);
}

/**
 * Admit only prompt text, control flow, parsing and the reply capability before Core runs it.
 *
 * It expands and evaluates nothing, and a definition Core cannot parse is refused as well.
 */
export function admitTemplate(source: string): Operation<Result<void>> {
  return admitPassageTemplate(source, false);
}

function* admitPassageTemplate(source: string, question: boolean): Operation<Result<void>> {
  try {
    const inspection = inspectSourceDraft(source, "document");
    if (inspection.diagnostics.length > 0) {
      return Err(new PassageRequestError(inspection.diagnostics[0].message));
    }
    if (inspection.unfinished.length > 0) {
      return refuseTemplate("ended with an unfinished construct or fence.");
    }
    if (inspection.fences.some((fence) => fence.executable)) {
      return refuseTemplate("must not contain executable code blocks.");
    }
    const definition = yield* parseMarkdownDefinition(
      question ? ASK_SIDEKICK_COMPONENT : CHANGE_WITH_SIDEKICK_COMPONENT,
      question ? ASK_SIDEKICK_ORIGIN : CHANGE_WITH_SIDEKICK_ORIGIN,
      source,
    );
    if (!question && definition.returns === undefined) {
      return refuseTemplate("must declare what it returns.");
    }
    const declared = definition.props.properties;
    const props = new Set(
      typeof declared === "object" && declared !== null ? Object.keys(declared) : [],
    );
    if (question && definition.returns !== undefined) {
      return Err(new PassageRequestError("The Ask template renders prompt text."));
    }
    return admitTemplateSegments(
      definition.bodySegments,
      { props, bindings: new Map() },
      question ? QUESTION_COMPONENTS : TEMPLATE_COMPONENTS,
    );
  } catch (error) {
    return Err(
      new PassageRequestError(
        error instanceof Error ? error.message : "Could not read the Change template.",
        { cause: error },
      ),
    );
  }
}

function refuseTemplateEffect(capability: string): never {
  throw new PassageRequestError(`Change template does not allow ${capability}.`);
}

function* installNoEffectsBoundary(): Operation<void> {
  // Defense in depth: deny default host process, HTTP, filesystem and env APIs inside the transient scope.
  yield* API.Process.around({
    // deno-lint-ignore require-yield
    *exec() {
      refuseTemplateEffect("subprocess execution");
    },
  });
  yield* API.Fetch.around({
    // deno-lint-ignore require-yield
    *fetch() {
      refuseTemplateEffect("HTTP requests");
    },
  });
  yield* API.Fs.around({
    // deno-lint-ignore require-yield
    *readTextFile() {
      refuseTemplateEffect("filesystem reads");
    },
    // deno-lint-ignore require-yield
    *writeTextFile() {
      refuseTemplateEffect("filesystem writes");
    },
    // deno-lint-ignore require-yield
    *stat() {
      refuseTemplateEffect("filesystem stat");
    },
    // deno-lint-ignore require-yield
    *lstat() {
      refuseTemplateEffect("filesystem stat");
    },
    // deno-lint-ignore require-yield
    *readDirectory() {
      refuseTemplateEffect("directory reads");
    },
    // deno-lint-ignore require-yield
    *glob() {
      refuseTemplateEffect("filesystem glob");
    },
    // deno-lint-ignore require-yield
    *realpath() {
      refuseTemplateEffect("filesystem realpath");
    },
    // deno-lint-ignore require-yield
    *ensureDir() {
      refuseTemplateEffect("directory creation");
    },
    // deno-lint-ignore require-yield
    *rename() {
      refuseTemplateEffect("filesystem rename");
    },
    // deno-lint-ignore require-yield
    *remove() {
      refuseTemplateEffect("filesystem removal");
    },
  });
  yield* API.Env.around({
    // Core asks for the working directory whenever a component projects its content, so this
    // answers with a fixed value that names no host directory instead of refusing.
    // deno-lint-ignore require-yield
    *cwd() {
      return "/";
    },
    // deno-lint-ignore require-yield
    *env() {
      refuseTemplateEffect("environment variable access");
    },
    // deno-lint-ignore require-yield
    *platform() {
      refuseTemplateEffect("platform inspection");
    },
    // deno-lint-ignore require-yield
    *command() {
      refuseTemplateEffect("command inspection");
    },
    // deno-lint-ignore require-yield
    *compile() {
      refuseTemplateEffect("eval compilation");
    },
  });
}

/** `<Sidekick.Prompt>`: send the rendered body and answer with one raw reply. */
function sidekickPrompt(ask: (prompt: string) => Operation<string>): IdentityComponent {
  return {
    name: "Sidekick.Prompt",
    origin: `${CHANGE_WITH_SIDEKICK_ORIGIN}#Sidekick.Prompt`,
    forms: ["paired"],
    props: { type: "object", properties: {}, additionalProperties: false },
    returns: { type: "string" },
    factory: (claim) =>
      function* SidekickPrompt(_props, invocation) {
        yield* claim(invocation);
        return yield* ask(yield* content());
      },
  };
}

const passageText: IdentityComponent = {
  name: "Sidekick.Text",
  origin: `${CHANGE_WITH_SIDEKICK_ORIGIN}#Sidekick.Text`,
  forms: ["self-closing"],
  props: {
    type: "object",
    properties: { value: { type: "string" }, line: { type: "boolean" } },
    required: ["value"],
    additionalProperties: false,
  },
  factory: (claim) =>
    function* SidekickText(props, invocation) {
      yield* claim(invocation);
      // A standalone tag consumes its source newline when the rendered value ends in one.
      return props.line === true ? `${props.value}\n` : props.value;
    },
};

/**
 * Render and enqueue a document question as one ordinary chat exchange.
 *
 * `sent` receives the exchange, whose outcome belongs to the chat rather than the document.
 */
export function createPassageQuestion(
  dispatch: SidekickDispatch,
  sent: (exchange: SidekickExchange) => void = () => {},
) {
  let scanner: SecretScanner | undefined;
  return function* (request: PassageRequest, current: () => boolean): Operation<Result<void>> {
    const valid = validateRequest(request);
    if (!valid.ok) {
      return valid;
    }
    const screened = yield* screenSelectedText(
      request.path,
      request.text,
      () => (scanner ??= createSecretScanner("/passage-question.txt")),
    );
    if (!screened.ok) {
      return screened;
    }
    try {
      const source = yield* readPackagedDocument(ASK_SIDEKICK_DOCUMENT);
      const lines = formatPassageLines(request.range);
      const prompt = yield* scoped(function* (): Operation<Result<string>> {
        const [scope, destroy] = createScope();
        yield* ensure(() => destroy());
        return yield* scope.run(function* (): Operation<Result<string>> {
          const admitted = yield* admitPassageTemplate(source, true);
          if (!admitted.ok) {
            return admitted;
          }
          yield* installNoEffectsBoundary();
          const execution = yield* executeInstalled(
            {
              ...retainedSource("<ask-sidekick>", ASK_SIDEKICK_ROOT),
              stream: new InMemoryStream(),
              includes: [],
              props: {
                path: request.path,
                lines,
                selection: request.text,
                question: request.instruction,
              },
              secretDetection: false,
              retainProcessOutput: false,
            },
            [
              {
                declarations: [
                  Markdown({
                    name: ASK_SIDEKICK_COMPONENT,
                    origin: ASK_SIDEKICK_ORIGIN,
                    source,
                    digest: sourceDigest(source),
                    forms: ["self-closing"],
                    privates: [{ ...passageText, origin: `${ASK_SIDEKICK_ORIGIN}#Sidekick.Text` }],
                  }),
                ],
              },
            ],
          );
          const text = yield* collect(execution);
          return typeof text === "string" && text.trim().length > 0
            ? Ok(text)
            : Err(new PassageRequestError("The Ask template did not render a prompt."));
        });
      });
      if (!prompt.ok) {
        return prompt;
      }
      if (!current()) {
        return Err(new PassageRequestError("The selected passage is no longer open."));
      }
      const admitted = yield* dispatch.send(prompt.value, undefined, {
        display: `${request.instruction}\n\n${request.title === undefined ? `${request.path} · ` : `${request.title}, `}${lines}`,
        answerOnly: true,
      });
      if (!admitted.ok) {
        return admitted;
      }
      sent(admitted.value);
      return Ok(undefined);
    } catch (error) {
      return Err(
        new PassageRequestError(error instanceof Error ? error.message : "Ask could not finish.", {
          cause: error,
        }),
      );
    }
  };
}

/**
 * Run the change template to its replacement text.
 *
 * `ask` is the only effect the template has. Nothing is retained: the execution keeps its records
 * in memory and ends with this operation. Failing before the template asks anything is a
 * {@link PassageRequestError}, because nothing was sent.
 */
export function* runChangeWithSidekick(
  source: string,
  request: PassageRequest,
  ask: (prompt: string) => Operation<string>,
): Operation<Result<string>> {
  const admitted = yield* admitTemplate(source);
  if (!admitted.ok) {
    return admitted;
  }
  let asked = false;
  function* asking(prompt: string): Operation<string> {
    asked = true;
    return yield* ask(prompt);
  }
  try {
    return yield* scoped(function* (): Operation<Result<string>> {
      yield* installNoEffectsBoundary();
      const execution = yield* executeInstalled(
        {
          ...retainedSource("<change-with-sidekick>", CHANGE_WITH_SIDEKICK_ROOT),
          stream: new InMemoryStream(),
          includes: [],
          props: {
            path: request.path,
            lines: formatPassageLines(request.range),
            selection: request.text,
            instruction: request.instruction,
          },
          secretDetection: false,
          retainProcessOutput: false,
        },
        [
          {
            declarations: [
              Markdown({
                name: CHANGE_WITH_SIDEKICK_COMPONENT,
                origin: CHANGE_WITH_SIDEKICK_ORIGIN,
                source,
                digest: sourceDigest(source),
                forms: ["self-closing"],
                privates: [sidekickPrompt(asking), passageText],
              }),
            ],
          },
        ],
      );
      const replacement = yield* collect(execution);
      if (!asked) {
        return Err(new PassageRequestError("Change template returned without asking."));
      }
      return typeof replacement === "string"
        ? Ok(replacement)
        : Err(new PassageRequestError("Change template did not return text."));
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Change could not finish.";
    return Err(
      asked
        ? new PassageReplyError(message, { cause: error })
        : new PassageRequestError(message, { cause: error }),
    );
  }
}

/** Run a template where REPL middleware, plugins, bindings and host services cannot enter. */
function runDetached(
  source: string,
  request: PassageRequest,
  ask: (prompt: string) => Operation<string>,
): Operation<Result<string>> {
  return scoped(function* () {
    const [scope, destroy] = createScope();
    yield* ensure(() => destroy());
    return yield* scope.run(() => runChangeWithSidekick(source, request, ask));
  });
}

function validateRequest(request: PassageRequest): Result<void> {
  if (request.path.trim().length === 0) {
    return Err(new PassageRequestError("A passage request requires a document path."));
  }
  const { from, to, startLine, endLine } = request.range;
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to < from ||
    !Number.isSafeInteger(startLine) ||
    !Number.isSafeInteger(endLine) ||
    startLine < 1 ||
    endLine < startLine ||
    request.text.length !== to - from
  ) {
    return Err(new PassageRequestError("A passage request requires a valid source range."));
  }
  if (request.instruction.trim().length === 0) {
    return Err(new PassageRequestError("A passage request requires a non-empty instruction."));
  }
  if (request.text.includes("\0") || request.text.includes("\uFFFD")) {
    return Err(
      new PassageRequestError(
        `${request.path} selection is not valid UTF-8 text, so it was not sent to Sidekick.`,
      ),
    );
  }
  return Ok(undefined);
}

type Screening = "clear" | "secret" | "unscreened";

/**
 * Screen passage text under the execution's secret disclosure policy when running inside an
 * execution, or with Core's offline secret scanner at the REPL dispatch boundary.
 */
function* screenText(text: string, scanner: () => SecretScanner): Operation<Screening> {
  try {
    yield* secretPolicy();
    return (yield* retainsOptionalText(text)) ? "clear" : "secret";
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "SecretPolicyUnavailableError") {
      return "unscreened";
    }
  }
  try {
    return (yield* scanner().scan(text)).length === 0 ? "clear" : "secret";
  } catch {
    return "unscreened";
  }
}

/** Refuse a selection that is not clear to send, without echoing it. */
function* screenSelectedText(
  path: string,
  text: string,
  scanner: () => SecretScanner,
): Operation<Result<void>> {
  const screening = yield* screenText(text, scanner);
  if (screening === "clear") {
    return Ok(undefined);
  }
  return Err(
    new PassageRequestError(
      screening === "secret"
        ? `Selected passage in ${path} holds text that looks like a secret, so it was not sent to Sidekick.`
        : `Selected passage in ${path} could not be screened for secrets, so it was not sent to Sidekick.`,
    ),
  );
}

/**
 * Refuse a decoded replacement that is not clear to apply.
 *
 * Retention screens the reply as JSON inside a JSON record, where a multi-line key's doubled escapes
 * hide it from the scanner, so the decoded text is screened again here.
 */
function* screenReplacement(
  outcome: Result<string>,
  scanner: () => SecretScanner,
): Operation<Result<string>> {
  if (!outcome.ok || (yield* screenText(outcome.value, scanner)) === "clear") {
    return outcome;
  }
  return Err(
    new PassageReplyError(
      "Sidekick's replacement could not be cleared of secrets, so it was not applied.",
    ),
  );
}

function isCancelledError(error: Error, cancelledByRun: boolean): boolean {
  return (
    cancelledByRun ||
    error instanceof SidekickStopped ||
    error instanceof WaitingAttachmentCancelled ||
    (error instanceof SidekickOwnerError &&
      error.message === "The Sidekick exchange was cancelled before sending.")
  );
}

/**
 * Built-in passage change program backed by the live `SidekickDispatch` queue.
 *
 * One request is one Sidekick exchange. The packaged template decides what each raw reply is worth,
 * and a correction it asks for is the exchange's next turn. The runs belong to the calling scope.
 */
export function* createBuiltinPassageProgram(
  dispatch: SidekickDispatch,
  readTemplate: () => Operation<string> = () => readPackagedDocument(CHANGE_WITH_SIDEKICK_DOCUMENT),
): Operation<PassageProgram> {
  const owner = yield* useScope();
  let fallbackScanner: SecretScanner | undefined;
  function scanner(): SecretScanner {
    if (fallbackScanner === undefined) {
      fallbackScanner = createSecretScanner("/passage-request.txt");
    }
    return fallbackScanner;
  }

  return {
    *start(request: PassageRequest): Operation<Result<PassageRun>> {
      const valid = validateRequest(request);
      if (!valid.ok) {
        return valid;
      }
      const screened = yield* screenSelectedText(request.path, request.text, scanner);
      if (!screened.ok) {
        return screened;
      }

      let source: string;
      try {
        source = yield* readTemplate();
      } catch (error) {
        return Err(
          new PassageRequestError(
            error instanceof Error ? error.message : "Could not read the Change template.",
            { cause: error },
          ),
        );
      }

      const admitted = withResolvers<Result<SidekickExchange>>();
      let sent: SidekickExchange | undefined;
      let receive: (reply: string) => void = () => {};
      let settleReply: ((decision: SidekickReplyDecision) => void) | undefined;
      let replacement: string | undefined;
      let rejected: Error | undefined;

      const replyPolicy: SidekickReplyPolicy = {
        *decide(reply) {
          const decision = withResolvers<SidekickReplyDecision>();
          settleReply = decision.resolve;
          try {
            receive(reply);
            return yield* decision.operation;
          } finally {
            settleReply = undefined;
          }
        },
      };

      function* ask(prompt: string): Operation<string> {
        const reply = withResolvers<string>();
        receive = reply.resolve;
        if (sent === undefined) {
          const sending = yield* dispatch.send(prompt, undefined, {
            replyPolicy,
            display: `${request.instruction}\n\n${
              request.title === undefined
                ? `${request.path} (${formatPassageLines(request.range)})`
                : `${request.title}, ${formatPassageLines(request.range)}`
            }`,
          });
          admitted.resolve(sending);
          if (!sending.ok) {
            throw sending.error;
          }
          sent = sending.value;
        } else {
          settleReply?.({ kind: "correct", text: prompt });
        }
        return yield* race([reply.operation, endedWithoutReply(sent)]);
      }

      const templateClosed = withResolvers<void>();
      const template = owner.run(function* (): Operation<void> {
        // Shutdown can halt the task while an exchange observer is still settling.
        yield* ensure(() => templateClosed.resolve());
        const outcome = yield* screenReplacement(yield* runDetached(source, request, ask), scanner);
        if (outcome.ok) {
          replacement = outcome.value;
          settleReply?.({ kind: "accept", output: EDIT_RETURNED });
          return;
        }
        admitted.resolve(outcome);
        if (settleReply !== undefined) {
          rejected = outcome.error;
          settleReply({ kind: "reject", error: outcome.error });
        }
      });

      const started = yield* scoped(function* (): Operation<Result<SidekickExchange>> {
        let settled = false;
        yield* ensure(function* () {
          if (!settled) {
            yield* template.halt();
            if (sent !== undefined) {
              yield* sent.cancel();
            }
          }
        });
        const outcome = yield* admitted.operation;
        settled = true;
        return outcome;
      });
      if (!started.ok) {
        yield* templateClosed.operation;
        return started;
      }
      const exchange = started.value;
      let cancelledByRun = false;

      function resultOf(terminal: Result<SidekickTurn>): Result<PassageResult> {
        if (!terminal.ok) {
          return rejected !== undefined && terminal.error.message === rejected.message
            ? Err(rejected)
            : terminal;
        }
        if (replacement === undefined) {
          return Err(new PassageReplyError(REPLY_UNAVAILABLE));
        }
        return Ok(Object.freeze({ replacement, turn: terminal.value }));
      }

      function statusOf(snapshot: SidekickDispatchSnapshot): PassageStatus {
        if (snapshot.state === "queued") {
          const held = snapshot.held;
          if (held !== undefined) {
            return Object.freeze({
              state: "held" as const,
              kind: held.kind,
              ...(held.reason === undefined ? {} : { reason: held.reason }),
            });
          }
          return Object.freeze({
            state: "queued" as const,
            ...(snapshot.ahead === undefined ? {} : { ahead: snapshot.ahead }),
          });
        }
        if (snapshot.terminal === undefined) {
          return Object.freeze({ state: "working" as const });
        }
        const resolved = resultOf(snapshot.terminal);
        if (resolved.ok) {
          return Object.freeze({ state: "completed" as const, result: resolved.value });
        }
        if (isCancelledError(resolved.error, cancelledByRun)) {
          return Object.freeze({ state: "cancelled" as const, reason: resolved.error.message });
        }
        return Object.freeze({ state: "failed" as const, reason: resolved.error.message });
      }

      /** Report a finished exchange only once its template has been torn down. */
      function* reported(snapshot: SidekickDispatchSnapshot): Operation<PassageStatus> {
        if (snapshot.terminal !== undefined) {
          yield* templateClosed.operation;
        }
        return statusOf(snapshot);
      }

      const completion: Operation<Result<PassageResult>> = {
        *[Symbol.iterator]() {
          const terminal = yield* exchange.completion;
          yield* templateClosed.operation;
          return resultOf(terminal);
        },
      };

      const run: PassageRun = {
        get status(): PassageStatus {
          return statusOf(exchange.snapshot);
        },
        completion,
        *observe() {
          const { snapshot, changes } = yield* exchange.observe();
          const mapped: Subscription<PassageStatus, never> = {
            *next() {
              const item = yield* changes.next();
              if (item.done) {
                return item;
              }
              return { done: false, value: yield* reported(item.value) };
            },
          };
          return { status: yield* reported(snapshot), changes: mapped };
        },
        *cancel(reason?: "human"): Operation<void> {
          if (exchange.snapshot.terminal === undefined) {
            cancelledByRun = true;
          }
          yield* exchange.cancel(reason);
          yield* templateClosed.operation;
        },
      };

      return Ok(run);
    },
  };
}

/** Fail the prompt an exchange ended without answering. */
function* endedWithoutReply(exchange: SidekickExchange): Operation<never> {
  const terminal = yield* exchange.completion;
  throw terminal.ok ? new PassageReplyError(REPLY_UNAVAILABLE) : terminal.error;
}
