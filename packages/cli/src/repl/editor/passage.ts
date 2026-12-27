import {
  collect,
  createSecretScanner,
  execute,
  inspectSourceDraft,
  parseMarkdownDefinition,
  retainedSource,
  secretPolicy,
} from "@executablemd/core";
import type {
  ComponentElement,
  Json,
  PropsSchema,
  SecretScanner,
  Segment,
  SourceElement,
} from "@executablemd/core";
import { retainsOptionalText } from "@executablemd/core/host";
import { InMemoryStream } from "@executablemd/durable-streams";
import { API } from "@executablemd/runtime";
import { createScope, ensure, Err, Ok, scoped } from "effection";
import type { Operation, Result, Subscription } from "effection";
import { PASSAGE_PROMPT_DOCUMENT, readPackagedDocument } from "../../packaged-document.ts";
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

/** Passive fence info token carrying literal replacement text outside `<Output>`. */
export const PASSAGE_REPLACEMENT_INFO = "xmd-passage-replacement";

const PASSAGE_PROMPT_ORIGIN = "@executablemd/cli/sidekick/PassagePrompt.md";
const PASSAGE_PROMPT_PROP_EXPRESSION = /^props\.([A-Za-z_][A-Za-z0-9_]*)$/;

/** Read-only context controls a passage exchange may invoke before its final replacement turn. */
const PASSAGE_CONTEXT_READS: ReadonlySet<string> = new Set([
  "Editor",
  "REPL.File.Read",
  "REPL.Search",
  "REPL.Chat",
  "REPL.Entry.Source",
  "REPL.Entry.Output",
  "REPL.Entry.Prompt",
  "REPL.Entry.Journal",
]);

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

/** Input handed to a passage program for one Ask Sidekick request. */
export interface PassageRequest {
  readonly path: string;
  readonly range: PassageRange;
  readonly text: string;
  readonly instruction: string;
}

/** Replacement returned by a passage program without mutating the document itself. */
export interface PassageResult {
  readonly replacement: string;
  /** Validated `<Output>` summary shown in chat without repeating `replacement`. */
  readonly summary: string;
  readonly turn: SidekickTurn;
}

/** Observable lifecycle of one Ask Sidekick passage run. */
export type PassageStatus =
  | { readonly state: "queued" }
  | {
      readonly state: "held";
      readonly kind: "paused" | "stopped" | "failure";
      readonly reason?: string;
    }
  | { readonly state: "working" }
  | { readonly state: "completed"; readonly result: PassageResult }
  | { readonly state: "cancelled"; readonly reason: string }
  | { readonly state: "failed"; readonly reason: string };

/** Handle for one in-flight or settled Ask Sidekick passage request. */
export interface PassageRun {
  readonly status: PassageStatus;
  readonly completion: Operation<Result<PassageResult>>;
  observe(): Operation<{
    readonly status: PassageStatus;
    readonly changes: Subscription<PassageStatus, never>;
  }>;
  cancel(reason?: "human"): Operation<void>;
}

/** Boundary a passage interaction program implements for Ask Sidekick. */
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

function longestBacktickRun(text: string): number {
  let longest = 0;
  let current = 0;
  for (let at = 0; at < text.length; at += 1) {
    if (text.charCodeAt(at) === 0x60) {
      current += 1;
      if (current > longest) {
        longest = current;
      }
    } else {
      current = 0;
    }
  }
  return longest;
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

function declaredPropNames(schema: PropsSchema): ReadonlySet<string> {
  const properties = schema.properties;
  if (typeof properties !== "object" || properties === null || Array.isArray(properties)) {
    return new Set();
  }
  return new Set(Object.keys(properties));
}

function admitPropExpression(
  elementName: string,
  propName: string,
  expression: string,
  allowedProps: ReadonlySet<string>,
): Result<void> {
  const matched = PASSAGE_PROMPT_PROP_EXPRESSION.exec(expression.trim());
  if (matched === null || !allowedProps.has(matched[1]!)) {
    return Err(
      new PassageRequestError(
        `Passage prompt template expression on <${elementName}> (${propName}) must reference a declared prop directly.`,
      ),
    );
  }
  return Ok(undefined);
}

function admitRenderingElement(
  segment: ComponentElement,
  allowedProps: ReadonlySet<string>,
): Result<void> {
  const propKeys = Object.keys(segment.props);
  const exprKeys = Object.keys(segment.expressions);
  const authoredKeys = Object.keys(segment.authoredExpressions ?? {});
  const allKeys = new Set([...propKeys, ...exprKeys, ...authoredKeys]);

  for (const key of exprKeys) {
    const check = admitPropExpression(segment.name, key, segment.expressions[key]!, allowedProps);
    if (!check.ok) {
      return check;
    }
  }
  if (segment.authoredExpressions !== undefined) {
    for (const key of authoredKeys) {
      const check = admitPropExpression(
        segment.name,
        key,
        segment.authoredExpressions[key]!,
        allowedProps,
      );
      if (!check.ok) {
        return check;
      }
    }
  }

  switch (segment.name) {
    case "Output": {
      if (segment.selfClosing || allKeys.size > 0) {
        return Err(
          new PassageRequestError("Passage prompt template <Output> must be a bare paired region."),
        );
      }
      return admitRenderingSegments(segment.children, allowedProps);
    }
    case "Let": {
      if (!segment.selfClosing || segment.children.length > 0) {
        return Err(
          new PassageRequestError(
            "Passage prompt template <Let> must be self-closing with no body.",
          ),
        );
      }
      for (const key of allKeys) {
        if (key !== "as" && key !== "value") {
          return Err(
            new PassageRequestError(
              `Passage prompt template <Let> does not permit prop ${JSON.stringify(key)}.`,
            ),
          );
        }
      }
      if (typeof segment.props.as !== "string" || "as" in segment.expressions) {
        return Err(
          new PassageRequestError(
            "Passage prompt template <Let> requires a string literal `as` binding name.",
          ),
        );
      }
      if (!("value" in segment.expressions) && typeof segment.props.value !== "string") {
        return Err(
          new PassageRequestError(
            "Passage prompt template <Let> requires a string literal or declared prop reference for `value`.",
          ),
        );
      }
      return Ok(undefined);
    }
    case "CodeBlock": {
      if (!segment.selfClosing || segment.children.length > 0) {
        return Err(
          new PassageRequestError("Passage prompt template <CodeBlock> must be self-closing."),
        );
      }
      for (const key of allKeys) {
        if (key !== "value" && key !== "language") {
          return Err(
            new PassageRequestError(
              `Passage prompt template <CodeBlock> does not permit prop ${JSON.stringify(key)}.`,
            ),
          );
        }
      }
      if (!("value" in segment.expressions) && typeof segment.props.value !== "string") {
        return Err(
          new PassageRequestError(
            "Passage prompt template <CodeBlock> requires a string literal or declared prop reference for `value`.",
          ),
        );
      }
      if (
        "language" in segment.expressions ||
        ("language" in segment.props && typeof segment.props.language !== "string")
      ) {
        return Err(
          new PassageRequestError(
            "Passage prompt template <CodeBlock> requires a string literal `language`.",
          ),
        );
      }
      return Ok(undefined);
    }
    case "Json": {
      if (!segment.selfClosing || segment.children.length > 0) {
        return Err(new PassageRequestError("Passage prompt template <Json> must be self-closing."));
      }
      if (allKeys.size !== 1 || !allKeys.has("value")) {
        return Err(
          new PassageRequestError("Passage prompt template <Json> accepts only the `value` prop."),
        );
      }
      if (!("value" in segment.expressions) && typeof segment.props.value !== "string") {
        return Err(
          new PassageRequestError(
            "Passage prompt template <Json> requires a string literal or declared prop reference for `value`.",
          ),
        );
      }
      return Ok(undefined);
    }
    default:
      return Err(
        new PassageRequestError(
          `Passage prompt template attempted disallowed component <${segment.name}>.`,
        ),
      );
  }
}

function admitRenderingSegments(
  segments: readonly Segment[],
  allowedProps: ReadonlySet<string>,
): Result<void> {
  for (const segment of segments) {
    if (segment.type === "text") {
      continue;
    }
    if (segment.type === "codeBlock") {
      return Err(
        new PassageRequestError("Passage prompt template must not contain executable code blocks."),
      );
    }
    if (segment.type === "component") {
      const admitted = admitRenderingElement(segment, allowedProps);
      if (!admitted.ok) {
        return admitted;
      }
      continue;
    }
    return Err(
      new PassageRequestError(
        `Passage prompt template contains unsupported segment type ${JSON.stringify(segment.type)}.`,
      ),
    );
  }
  return Ok(undefined);
}

/**
 * Admit only text-rendering template forms before entering Core `execute()`.
 *
 * Uses Core's scanner (`inspectSourceDraft`) and definition parser (`parseMarkdownDefinition`) to
 * refuse executable blocks, non-rendering components, disallowed forms, `returns` declarations,
 * and arbitrary expression props across top-level and nested bodies.
 */
function* admitPassagePromptTemplate(source: string): Operation<Result<void>> {
  const inspection = inspectSourceDraft(source, "document");
  if (inspection.diagnostics.length > 0) {
    return Err(new PassageRequestError(inspection.diagnostics[0].message));
  }
  if (inspection.unfinished.length > 0) {
    return Err(
      new PassageRequestError(
        "Passage prompt template ended with an unfinished construct or fence.",
      ),
    );
  }
  if (inspection.fences.some((fence) => fence.executable)) {
    return Err(
      new PassageRequestError("Passage prompt template must not contain executable code blocks."),
    );
  }

  let definition;
  try {
    definition = yield* parseMarkdownDefinition("PassagePrompt", PASSAGE_PROMPT_ORIGIN, source);
  } catch (error) {
    return Err(
      new PassageRequestError(
        error instanceof Error ? error.message : "Passage prompt template could not be parsed.",
        { cause: error },
      ),
    );
  }
  if (definition.returns !== undefined) {
    return Err(
      new PassageRequestError(
        "Passage prompt template must render text and must not declare `returns`.",
      ),
    );
  }
  return admitRenderingSegments(definition.bodySegments, declaredPropNames(definition.props));
}

function refuseTemplateEffect(capability: string): never {
  throw new PassageRequestError(`Passage prompt template expansion does not allow ${capability}.`);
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
    // deno-lint-ignore require-yield
    *cwd() {
      refuseTemplateEffect("working directory access");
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

/** Expand an admitted text-only passage prompt template in a transient, isolated Core scope. */
export function* expandPassagePromptSource(
  source: string,
  request: PassageRequest,
): Operation<Result<string>> {
  const admitted = yield* admitPassagePromptTemplate(source);
  if (!admitted.ok) {
    return admitted;
  }

  const props: Record<string, Json> = {
    path: request.path,
    lines: formatPassageLines(request.range),
    selection: request.text,
    instruction: request.instruction,
    replacementInfo: PASSAGE_REPLACEMENT_INFO,
    replyFence: "`".repeat(Math.max(4, longestBacktickRun(request.text) + 1)),
  };

  return yield* scoped(function* (): Operation<Result<string>> {
    // Detached scope prevents REPL middleware, plugins, host services and bindings from entering.
    const [scope, destroy] = createScope();
    yield* ensure(() => destroy());
    try {
      const rendered = yield* scope.run(function* (): Operation<Json> {
        yield* installNoEffectsBoundary();
        const execution = yield* execute({
          ...retainedSource(PASSAGE_PROMPT_ORIGIN, source),
          stream: new InMemoryStream(),
          includes: [],
          props,
          secretDetection: false,
          retainProcessOutput: false,
        });
        return yield* collect(execution);
      });
      if (typeof rendered !== "string") {
        return Err(new PassageRequestError("Packaged passage prompt did not render text output."));
      }
      return Ok(rendered);
    } catch (error) {
      return Err(
        new PassageRequestError(
          error instanceof Error ? error.message : "Could not expand packaged passage prompt.",
          { cause: error },
        ),
      );
    }
  });
}

/** Expand the packaged passage-prompt component in a transient, isolated Core scope. */
export function* formatPassagePrompt(request: PassageRequest): Operation<Result<string>> {
  let source: string;
  try {
    source = yield* readPackagedDocument(PASSAGE_PROMPT_DOCUMENT);
  } catch (error) {
    return Err(
      new PassageRequestError(
        error instanceof Error ? error.message : "Could not read packaged passage prompt.",
        { cause: error },
      ),
    );
  }
  return yield* expandPassagePromptSource(source, request);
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

/**
 * Screen selected passage text under the execution's secret disclosure policy when running inside
 * an execution, or with Core's offline secret scanner at the REPL dispatch boundary. Fails closed
 * without echoing the selected text.
 */
function* screenSelectedText(
  path: string,
  text: string,
  scanner: () => SecretScanner,
): Operation<Result<void>> {
  let hasExecutionPolicy = false;
  try {
    yield* secretPolicy();
    hasExecutionPolicy = true;
  } catch (error) {
    if (error instanceof Error && error.name !== "SecretPolicyUnavailableError") {
      return Err(
        new PassageRequestError(
          `Selected passage in ${path} could not be screened for secrets, so it was not sent to Sidekick.`,
        ),
      );
    }
    hasExecutionPolicy = false;
  }
  if (hasExecutionPolicy) {
    if (!(yield* retainsOptionalText(text))) {
      return Err(
        new PassageRequestError(
          `Selected passage in ${path} holds text that looks like a secret, so it was not sent to Sidekick.`,
        ),
      );
    }
    return Ok(undefined);
  }
  try {
    const findings = yield* scanner().scan(text);
    if (findings.length > 0) {
      return Err(
        new PassageRequestError(
          `Selected passage in ${path} holds text that looks like a secret, so it was not sent to Sidekick.`,
        ),
      );
    }
  } catch {
    return Err(
      new PassageRequestError(
        `Selected passage in ${path} could not be screened for secrets, so it was not sent to Sidekick.`,
      ),
    );
  }
  return Ok(undefined);
}

function enclosedByElement(offset: number, elements: readonly SourceElement[]): boolean {
  return elements.some((element) => {
    const end = (element.closing ?? element.opening).end;
    return offset >= element.opening.start && offset < end;
  });
}

function fenceInfo(
  source: string,
  fence: { readonly marker: number; readonly range: { readonly start: number } },
): { readonly afterMarker: string; readonly firstToken: string } {
  const openLineEnd = source.indexOf("\n", fence.range.start);
  const lineEnd = openLineEnd === -1 ? source.length : openLineEnd;
  const afterMarker = source
    .slice(fence.marker, lineEnd)
    .replace(/\r$/, "")
    .replace(/^(?:`+|~+)/, "")
    .trim();
  const firstToken = afterMarker.split(/\s+/, 1)[0] ?? "";
  return { afterMarker, firstToken };
}

interface ParsedFinalPassageReply {
  readonly summary: string;
  readonly replacement: string;
}

function parseFinalPassageReply(source: string): Result<ParsedFinalPassageReply> {
  const inspection = inspectSourceDraft(source, "fragment");
  if (inspection.diagnostics.length > 0) {
    return Err(new PassageReplyError(inspection.diagnostics[0].message));
  }
  if (inspection.unfinished.length > 0) {
    return Err(
      new PassageReplyError("Sidekick reply ended with an unfinished construct or fence."),
    );
  }
  if (inspection.fences.some((fence) => fence.executable)) {
    return Err(new PassageReplyError("Passage reply must not contain executable code blocks."));
  }

  const unexpected = inspection.elements.find((element) => element.name !== "Output");
  if (unexpected !== undefined) {
    return Err(
      new PassageReplyError(
        `Passage reply must not include unexpected component <${unexpected.name}> alongside its final replacement.`,
      ),
    );
  }
  if (inspection.elements.length !== 1) {
    return Err(
      new PassageReplyError("Passage reply must include exactly one <Output> summary block."),
    );
  }
  const outputElement = inspection.elements[0];
  if (
    outputElement.closing === undefined ||
    source.slice(outputElement.opening.start, outputElement.opening.end) !== "<Output>"
  ) {
    return Err(new PassageReplyError("Passage reply must include a bare closed <Output> block."));
  }

  const matches: string[] = [];
  for (const fence of inspection.fences) {
    const { afterMarker, firstToken } = fenceInfo(source, fence);
    if (firstToken !== PASSAGE_REPLACEMENT_INFO) {
      continue;
    }
    if (afterMarker !== PASSAGE_REPLACEMENT_INFO) {
      return Err(
        new PassageReplyError("Passage replacement block must not include extra info modifiers."),
      );
    }
    if (fence.end !== "marker") {
      return Err(new PassageReplyError("Passage replacement block was not explicitly closed."));
    }
    if (fence.marker !== fence.range.start) {
      return Err(new PassageReplyError("Passage replacement block must start at column 0."));
    }
    if (enclosedByElement(fence.range.start, inspection.elements)) {
      return Err(
        new PassageReplyError(
          "Passage replacement block must appear outside <Output> and other XMD elements.",
        ),
      );
    }
    const rawBlock = source.slice(fence.range.start, fence.range.end).replace(/\r?\n$/, "");
    const rows = rawBlock.split(/\r?\n/);
    if (rows.length < 2) {
      return Err(new PassageReplyError("Passage replacement block is malformed."));
    }
    matches.push(rows.slice(1, -1).join("\n"));
  }

  if (matches.length === 0) {
    return Err(
      new PassageReplyError(
        `Sidekick reply did not include a passive ${PASSAGE_REPLACEMENT_INFO} block outside <Output>.`,
      ),
    );
  }
  if (matches.length > 1) {
    return Err(
      new PassageReplyError(`Sidekick reply included multiple ${PASSAGE_REPLACEMENT_INFO} blocks.`),
    );
  }

  const summary = source.slice(outputElement.opening.end, outputElement.closing.start).trim();
  return Ok({ summary, replacement: matches[0] });
}

/**
 * Extract the single literal replacement block outside `<Output>` from a raw Sidekick reply.
 *
 * Uses Core's own scanner facts so passive fences, nested fences, and XMD elements follow the
 * exact boundary grammar that Sidekick replies use.
 */
export function extractPassageReplacement(source: string): Result<string> {
  const parsed = parseFinalPassageReply(source);
  return parsed.ok ? Ok(parsed.value.replacement) : parsed;
}

/**
 * Validate a raw passage turn before any general Sidekick evaluation or chat rendering occurs.
 *
 * - A final reply with `<Output>` and one column-0 passive `xmd-passage-replacement` block is
 *   accepted directly without invoking generated-XMD evaluation at all.
 * - An intermediate turn containing only safe self-closing context reads (with no `<Output>` and
 *   no replacement fence) is admitted under read-only evaluation (`allow: ["read"]`).
 * - Any other reply — missing/malformed replacement, unexpected or mutating components, or
 *   executable code blocks — is rejected before evaluation with zero actions and zero chat output.
 */
export function decidePassageReply(source: string): SidekickReplyDecision {
  const inspection = inspectSourceDraft(source, "fragment");
  if (inspection.diagnostics.length > 0) {
    return { kind: "reject", error: new PassageReplyError(inspection.diagnostics[0].message) };
  }
  if (inspection.unfinished.length > 0) {
    return {
      kind: "reject",
      error: new PassageReplyError("Sidekick reply ended with an unfinished construct or fence."),
    };
  }
  if (inspection.fences.some((fence) => fence.executable)) {
    return {
      kind: "reject",
      error: new PassageReplyError("Passage reply must not contain executable code blocks."),
    };
  }

  const hasOutput = inspection.elements.some((element) => element.name === "Output");
  const hasReplacementFence = inspection.fences.some(
    (fence) => fenceInfo(source, fence).firstToken === PASSAGE_REPLACEMENT_INFO,
  );

  if (hasOutput || hasReplacementFence) {
    const parsed = parseFinalPassageReply(source);
    return parsed.ok
      ? { kind: "accept", output: parsed.value.summary, hasOutput: true }
      : { kind: "reject", error: parsed.error };
  }

  if (inspection.elements.length === 0) {
    return {
      kind: "reject",
      error: new PassageReplyError(
        `Sidekick reply did not include an <Output> summary and passive ${PASSAGE_REPLACEMENT_INFO} block.`,
      ),
    };
  }

  for (const element of inspection.elements) {
    if (!PASSAGE_CONTEXT_READS.has(element.name)) {
      return {
        kind: "reject",
        error: new PassageReplyError(
          `Passage reply attempted disallowed component <${element.name}>.`,
        ),
      };
    }
    if (element.name === "Editor" && element.closing !== undefined) {
      return {
        kind: "reject",
        error: new PassageReplyError(
          "Passage reply must not patch the document directly with paired <Editor>.",
        ),
      };
    }
  }

  return { kind: "evaluate", allow: ["read"] };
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

function resolveSettledResult(
  snapshot: SidekickDispatchSnapshot,
  settled: Result<SidekickTurn>,
  rejectedByPolicy: Error | undefined,
): Result<PassageResult> {
  if (!settled.ok) {
    if (rejectedByPolicy !== undefined && settled.error.message === rejectedByPolicy.message) {
      return Err(rejectedByPolicy);
    }
    return settled;
  }
  const turn = settled.value;
  if (!turn.hasOutput) {
    return Err(new PassageReplyError("Sidekick reply did not include an <Output> summary."));
  }
  if (!snapshot.reading.ok) {
    return snapshot.reading;
  }
  const saved = snapshot.reading.value.turns.find(
    (one) =>
      one.conversation === turn.conversation &&
      one.turn === turn.turn &&
      one.reply?.response === turn.response,
  );
  const rawSource = saved?.reply?.source;
  if (rawSource === undefined) {
    return Err(new PassageReplyError("Sidekick reply did not retain a raw response source."));
  }
  const extracted = extractPassageReplacement(rawSource);
  if (!extracted.ok) {
    return extracted;
  }
  return Ok(
    Object.freeze({
      replacement: extracted.value,
      summary: turn.output,
      turn,
    }),
  );
}

/**
 * Built-in Ask Sidekick passage program backed by the live `SidekickDispatch` queue.
 *
 * Screens selected text against Core's secret disclosure policy before enqueueing, installs a
 * message-scoped pre-evaluation reply policy on `dispatch.send`, observes `SidekickExchange`
 * lifecycle transitions (including queue holds and resumes), and returns literal replacement text
 * without evaluating it or repeating it in chat.
 */
export function createBuiltinPassageProgram(dispatch: SidekickDispatch): PassageProgram {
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

      const prompt = yield* formatPassagePrompt(request);
      if (!prompt.ok) {
        return prompt;
      }

      let rejectedByPolicy: Error | undefined;
      const replyPolicy: SidekickReplyPolicy = {
        suppressPreview: true,
        decide(source: string): SidekickReplyDecision {
          const decision = decidePassageReply(source);
          if (decision.kind === "reject") {
            rejectedByPolicy = decision.error;
          }
          return decision;
        },
      };

      const admitted = yield* dispatch.send(prompt.value, undefined, {
        replyPolicy,
      });
      if (!admitted.ok) {
        return admitted;
      }
      const exchange: SidekickExchange = admitted.value;
      let cancelledByRun = false;
      let settledResult: Result<PassageResult> | undefined;

      function settle(snapshot: SidekickDispatchSnapshot): Result<PassageResult> {
        if (settledResult === undefined) {
          const terminal = snapshot.terminal;
          settledResult =
            terminal === undefined
              ? Err(new PassageReplyError("Sidekick exchange did not settle."))
              : resolveSettledResult(snapshot, terminal, rejectedByPolicy);
        }
        return settledResult;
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
          return Object.freeze({ state: "queued" as const });
        }
        if (snapshot.state === "active") {
          return Object.freeze({ state: "working" as const });
        }
        const resolved = settle(snapshot);
        if (resolved.ok) {
          return Object.freeze({ state: "completed" as const, result: resolved.value });
        }
        if (isCancelledError(resolved.error, cancelledByRun)) {
          return Object.freeze({ state: "cancelled" as const, reason: resolved.error.message });
        }
        return Object.freeze({ state: "failed" as const, reason: resolved.error.message });
      }

      const completion: Operation<Result<PassageResult>> = {
        *[Symbol.iterator]() {
          const finished = yield* exchange.completion;
          if (settledResult === undefined) {
            settledResult = resolveSettledResult(exchange.snapshot, finished, rejectedByPolicy);
          }
          return settledResult;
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
              return { done: false, value: statusOf(item.value) };
            },
          };
          return { status: statusOf(snapshot), changes: mapped };
        },
        *cancel(reason?: "human"): Operation<void> {
          if (exchange.snapshot.terminal === undefined) {
            cancelledByRun = true;
          }
          yield* exchange.cancel(reason);
        },
      };

      return Ok(run);
    },
  };
}
