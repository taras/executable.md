import { API, cwd, Permissions } from "@executablemd/runtime";
import { inputValues, validateLiveReturnValue } from "./secrets/inputs.ts";
import type { ProtectedInput } from "./secrets/inputs.ts";
/**
 * Expansion engine (spec §5).
 *
 * Term-rewriting process: each component invocation is replaced by the
 * component's body, with <Content /> (and <Content slot="name" />)
 * substituted by the invocation's children and {meta.key}/{props.key}
 * resolved.
 *
 * Top-down expansion with raw child substitution: children are
 * substituted into the component body as raw (unexpanded) segments,
 * then the entire substituted body is expanded in document order.
 * This ensures code blocks before <Content /> (e.g., provider
 * middleware installation) execute before children's code blocks.
 */

import type { FilesystemExpansion } from "./filesystem-placement.ts";
import { invokeFixedFilesystem, fixedFilesystemByFunction } from "./components/fixed-filesystem.ts";

import {
  all,
  createContext,
  ensure,
  Err,
  Ok,
  scoped,
  sleep,
  spawn as spawnTask,
  useScope,
  withResolvers,
} from "effection";
import type { Operation, Result, Stream } from "effection";
import type {
  FunctionComponent,
  Segment,
  ErrorSegment,
  ComponentElement,
  ComponentDefinition,
  ComponentFailure,
  EvalEnv,
  ExecutableCodeBlock,
  FunctionComponentDefinition,
  Json,
  CodeBlockContext,
  ReturnsSchema,
  SourcePosition,
} from "./types.ts";
import {
  bodyHasOutput,
  misplacedOutputMessage,
  misplacedReturnMessage,
  outputPropsViolation,
  validateBodyStructure,
} from "./body-structure.ts";
import {
  allStructure,
  breakElementViolations,
  eachCaptureBinding,
  eachItemBinding,
  eachItemsViolation,
  eachViolations,
  ifConditionViolation,
  ifPropsViolation,
  ifStructure,
  tryStructure,
  strayTryBranchMessage,
  letBindingName,
  letViolations,
  loopBound,
  loopPropsViolation,
  loopStatesBound,
  printErrorsViolations,
  strayBreakMessage,
  strayCaseMessage,
  strayElseMessage,
  straySpawnMessage,
  strayStructuralMessage,
  switchStructure,
} from "./structural-rules.ts";
import type { SpawnRegion, StructuralViolation, SwitchCase } from "./structural-rules.ts";
import {
  asBindingViolation,
  asExpressionViolation,
  capturedBinding,
  returnCaptureViolation,
} from "./invocation-rules.ts";
import { interpolate } from "./interpolate.ts";
import { evaluateDataExpression, GeneratedDataExpressions } from "./generated-expressions.ts";
import { interpolateEvalBindings } from "./eval-interpolate.ts";
import {
  Component,
  applyBoundModifiers,
  applyModifiers,
  env,
  evalScope,
  handleFailure,
  importComponent,
  importThroughTerminal,
  raise,
} from "./component-api.ts";
import {
  attributeCause,
  ContentError,
  decidedByOutput,
  DocumentationError,
  durabilityFailure,
  ErrorMode,
  fatalCause,
  firstCause,
  filesFatalFailure,
  projectedContentFailure,
  SegmentCauses,
  useSegmentCauses,
} from "./errors.ts";
import type { ImportSelection, InvocationForm } from "./invocation-identity.ts";
import { analyzeStructure } from "./execution-declarations.ts";
import type {
  AdmittedStructural,
  ExpansionChunk,
  ExpansionRegion,
  ExpansionRequest,
} from "./execution-declarations.ts";
import { regionStream } from "./expansion-region.ts";
import { emissions, exactly, renderSegment } from "./render.ts";
import { printsErrors, usePrintErrors } from "./component-failures.ts";
import { containedLedger, recoveringLedger, refuseCheckedFailure } from "./component-failures.ts";
import type { CheckedFailures } from "./component-failures.ts";
import type { ComponentResolution, ImportedDefinition } from "./components/component-resolution.ts";
import type { ExecutionEnvironment } from "./execution-environment.ts";
import { DeclaredMarkdownError } from "./components/declared-markdown.ts";
import type { PrivateImport } from "./components/declared-markdown.ts";
import Scenario, { scenarioContent } from "./components/Scenario.ts";
import {
  FORM_ELEMENTS,
  formElementViolation,
  formField,
  formNames,
  isFormField,
  isFormItem,
  replacedMessage,
  requiredCheckboxMessage,
} from "./components/FormFields.ts";
import {
  fieldsImplementation,
  isFormImplementation,
  missingQuestionMessage,
} from "./components/form-implementation.ts";
import type { FormField } from "./elicit-form.ts";
import CoreTest from "./components/Test.ts";
import { carriesTestActivationDecision } from "./test-activation.ts";
import { declaredRouting, withRouting } from "./foreground.ts";
import { issueBoundExec } from "./bound-exec.ts";
import { elementFrame, elementSite, extendPath, publishExpansion, snapshot } from "./expansion.ts";
import type { ExpansionFrame } from "./expansion.ts";
import { isPrivateImplementation, issueInvocation } from "./invocation-identity.ts";
import type { IdentityDomain } from "./invocation-identity.ts";
import { protectedContentLease } from "./protected-content.ts";
import type { SyntaxReference } from "./syntax-reference.ts";
import { useNarrowedSyntax } from "./syntax-api.ts";
import { InvocationTeardownError, withInvocation } from "./invocation.ts";
import { observeExpansion } from "./component-expansion.ts";
import type { ObservedExpansion } from "./component-expansion.ts";
import type { ComponentExpansionRequest } from "./component-api.ts";
import type { Invocation } from "./invocation.ts";
import { ActiveProjection } from "./projection.ts";
import type { ProjectionHandle, ProjectionRequest } from "./projection.ts";
import { ActiveLoop, recordIteration, recordOutcome } from "./loop.ts";
import type { LoopFrame, LoopIdentity, LoopOutcome } from "./loop.ts";
import { createReturnBody, missingReturnMessage } from "./return-flow.ts";
import type { ReturnBody } from "./return-flow.ts";
import { unbox, useEvalScope } from "@effectionx/scope-eval";
import type { EvalScope } from "@effectionx/scope-eval";
import {
  DurableContext,
  durableAll,
  ephemeral,
  StaleInputError,
} from "@executablemd/durable-streams";
import type { DurablePosition, Workflow } from "@executablemd/durable-streams";
import { SourceOwner } from "./source-owner.ts";
import { SchemaValidationError, validateProps } from "./validate.ts";
import { isJsonObject, parseJson } from "./json.ts";
import { healSegment } from "./heal.ts";
import { scanSegments, splitTextFences } from "./scanner.ts";
import { terminalCaptures } from "./terminal-captures.ts";
import type { TerminalPassage } from "./terminal-captures.ts";
import { declareChildAnswers, expandAnswers, strayAnswerError } from "./answers.ts";
import { DeclarationScan } from "./declaration-scan.ts";
import { RESERVED_STRUCTURAL } from "./structural.ts";
import { renderSegments } from "./render.ts";
import { markExactSource } from "./output/exact-source.ts";
import {
  CodeBlockLeading,
  componentRendersElsewhere,
  contributionBox,
} from "./component-expansion.ts";
import type { CodeBlockLead } from "./component-expansion.ts";
import { retainsOptionalText } from "./secrets/policy.ts";
import {
  layerEnvironments,
  layerProjectedContentEnvironment,
  propsEnvironment,
} from "./eval-env.ts";
import { remark } from "remark";
import { select as cssSelect } from "unist-util-select";
import { toString as mdastToString } from "mdast-util-to-string";
import { liveEnvironment } from "./live-env.ts";
import { TestHarnessComponentDefinition } from "./test-harness.ts";
import type { TestHarnessBinding } from "./test-harness.ts";

export { validateBindingName } from "./live-env.ts";

/**
 * Mutable counter for generating unique, deterministic blockId values.
 * Threaded through the expansion context to ensure stable IDs across
 * per-segment expansion calls.
 */
export interface BlockCounter {
  next(): number;
}

/**
 * How expansion reaches the resolution its execution performs for one import.
 *
 * Execution owns the resolver and hands it to expansion by hand, as an argument
 * beside the environment and never on it: the environment is the architecture
 * boundary a host's installation and a fragment's narrowed table are described
 * against, and an execution-private terminal belongs in neither. It is not
 * exported from a package entry point, installed in no Context or contextual Api,
 * and stored in no module-scoped table — the only way to have it is to be handed
 * it.
 *
 * Every internal expansion function carries it beside the environment, so a
 * recursion that forgot it would fail to compile rather than quietly expanding a
 * component body, a branch or a spawned child without the execution's resolution.
 * Two callers legitimately pass none: expansion driven directly, which resolves
 * through the ordinary public Component Api, and a generated fragment, whose
 * narrowed provider answers its imports and which inherits nothing from the
 * document execution that admitted it.
 *
 * The `selection` is the asking import's own frame (`invocation-identity.ts`).
 * Resolution records what it selected there, which is what makes the answer this
 * element's rather than whichever import resolved last.
 */
export type ComponentImportTerminal = (
  name: string,
  position: Readonly<SourcePosition> | undefined,
  selection: ImportSelection | undefined,
  admitted?: (owner: DurablePosition) => void,
) => Operation<ComponentDefinition | FunctionComponentDefinition>;

export function createBlockCounter(): BlockCounter {
  let id = 0;
  return { next: () => id++ };
}

// Providers install at "min" inside scoped() so nested components override
// ancestors (innermost min runs first) without leaking into siblings.
function provideEnv(value: EvalEnv): Operation<void> {
  return Component.around({ env: () => value }, { at: "min" });
}

function provideEvalScope(value: EvalScope): Operation<void> {
  return Component.around({ evalScope: () => value }, { at: "min" });
}

/**
 * Let the component body create resources that outlive it (spec §4.4).
 *
 * `site` is the eval scope ambient at the invocation site, read before the
 * invocation installs its own. Each `retain()` opens a child scope *of* the
 * site and runs the factory there, so the resource lives as long as the site
 * does while everything else the factory touches stays inside the child.
 *
 * The isolation is the point, not an accident of nesting. A factory is
 * arbitrary code: run directly on the site's loop task it could set a context
 * value or install middleware that every later sibling would then observe —
 * the same mechanism that lets a `persist` block install a provider for the
 * rest of its invocation. Retention is a lifetime, not control over the
 * caller, so only the provided value crosses back.
 *
 * Every invocation installs a provider, including one with no site to retain
 * into. Leaving that case uninstalled would let whatever `retain` provider
 * happens to be inherited answer for this invocation, and a resource would be
 * created in a scope with no relationship to the call site.
 */
function provideRetain(site: EvalScope | undefined): Operation<void> {
  if (!site) {
    return Component.around({ retain: rejectRetain }, { at: "min" });
  }
  return Component.around(
    {
      *retain([resource], _next) {
        // Created *through* the site, so the child's loop task is spawned in
        // the site's and dies with it — the resource's lifetime — while the
        // factory runs one level down, where its own scope writes land.
        const child = unbox(yield* site.eval(useEvalScope));
        return unbox(yield* child.eval(resource));
      },
    },
    { at: "min" },
  );
}

// deno-lint-ignore require-yield
function* rejectRetain(): Operation<never> {
  throw new Error(
    "retain() has no invocation-site eval scope to own the resource. Expansion driven " +
      "without one — no document scope and no enclosing invocation — can only create " +
      "resources with invocation lifetime.",
  );
}

/**
 * Expand segments in a fresh scope whose eval env is the caller's values
 * plus an optional per-render override. The override is a shallow layer —
 * spread into a new object, never assigned onto the caller's env — so it is
 * discarded when the scope exits and cannot leak to the caller, siblings, or
 * later renders. Returns the expanded segments; callers decide whether to
 * render them to a string. Shared by `renderChildren`/`render` and `<Each>`.
 */
function expandChildrenScoped(
  segments: Segment[],
  callerEnv: EvalEnv | undefined,
  override: Record<string, unknown> | undefined,
  scope: EvalScope | undefined,
  meta: Record<string, unknown>,
  props: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  /** Where this expansion accumulates — its caller's region, or a private buffer. */
  owner: Segment[],
  path: string,
  /** Whether the region that caused this expansion grants recovery (§3.6). */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<Segment[]> {
  return scoped(function* () {
    const overrideEnv = override === undefined ? undefined : { values: override };
    yield* provideEnv(
      layerEnvironments(callerEnv, overrideEnv, false) ?? {
        values: {},
      },
    );
    if (scope) {
      yield* provideEvalScope(scope);
    }
    return yield* expandSegmentsWithin(
      segments,
      meta,
      props,
      hideSet,
      counter,
      owner,
      path,
      0,
      checkedFailures,
      environment,
      imports,
      returnBody,
      filesystem,
      outputFrame,
    );
  });
}

export interface OutputFrame {
  readonly source: string;
  /** This body's source and every enclosing one's: all that may still read a mark made here. */
  readonly sources: readonly string[];
  readonly declared: boolean;
  readonly active: boolean;
  readonly private: boolean;
  /** Content a component was given, which renders wherever that component puts it. */
  readonly projected?: true;
  readonly marks: WeakMap<Segment, readonly string[]>;
  readonly stringSelection?: Set<string>;
}

/**
 * The buffer a followed region renders into, and where that region's own text
 * in it starts. Code blocks written directly into it tell the host following
 * the region how much text was ahead of them.
 */
export interface FollowedRendering {
  readonly buffer: Segment[];
  readonly from: () => number;
  /** The request that opened the region, or none for the root's. */
  readonly region?: ComponentExpansionRequest;
  /**
   * Of what the region holds from `start` on, what it will render: all of it,
   * unless given.
   */
  readonly keep?: (segments: Segment[], start: number) => Segment[];
  /**
   * A body declaring `<Output>` that writes into the region. Until it returns,
   * the region holds text its selection may leave out: no block written
   * outside its `<Output>` regions is told anything, and those regions are told
   * only what will be kept.
   */
  readonly selecting?: Selecting;
}

/** Where a body that selects its `<Output>` has written into a followed region. */
export interface Selecting {
  readonly frame: OutputFrame;
  /**
   * Each part of what it has written, by where the part starts: either what
   * the selection keeps whole once one of its `<Output>` regions is reached in
   * it, as a body that selects nothing itself, or only what is selected.
   */
  readonly parts: readonly { readonly from: number; readonly whole: boolean }[];
}

/**
 * Of what a selecting region holds from `start` on, what its body's earlier
 * `<Output>` regions already selected: the text a block written outside them
 * follows, without any it may leave out. A part kept whole only once a
 * selected region is reached in it is not known to be kept yet.
 */
function selectedSoFar(
  followed: FollowedRendering,
  selecting: Selecting,
  held: Segment[],
  start: number,
): Segment[] {
  const first = selecting.parts[0]?.from ?? start + held.length;
  const cut = Math.min(held.length, Math.max(0, first - start));
  const before = held.slice(0, cut);
  return [
    ...(followed.keep?.(before, start) ?? before),
    ...held
      .slice(cut)
      .filter((one) => selecting.frame.marks.get(one)?.includes(selecting.frame.source) === true),
  ];
}

/** Followed as `site` is, with a part written into it from `from` on. */
function selectingPart(
  site: FollowedRendering,
  frame: OutputFrame,
  from: number,
  whole: boolean,
): FollowedRendering {
  return {
    ...site,
    selecting: {
      frame: site.selecting?.frame ?? frame,
      parts: [...(site.selecting?.parts ?? []), { from, whole }],
    },
  };
}

export const FollowedRendering = createContext<FollowedRendering | undefined>(
  "@executablemd/core:followed-rendering",
  undefined,
);

/** What the followed region `result` held as a block written in it begins. */
function* leadOf(result: Segment[]): Operation<CodeBlockLead | undefined> {
  const followed = yield* FollowedRendering.get();
  if (followed === undefined || followed.buffer !== result) {
    return undefined;
  }
  const from = followed.from();
  const held = result.slice(from);
  const text = renderSegments(
    followed.selecting === undefined
      ? (followed.keep?.(held, from) ?? held)
      : selectedSoFar(followed, followed.selecting, held, from),
  );
  return {
    length: text.length,
    ...((yield* retainsOptionalText(text)) ? { text } : {}),
    ...(followed.region === undefined ? {} : { region: followed.region }),
  };
}

const ExecutingOutput = createContext<OutputFrame | undefined>(
  "@executablemd/core:executing-output",
);

function* projectInExecutingBlock(
  projection: ProjectionHandle,
  request: ProjectionRequest,
): Operation<string> {
  return yield* projection.projectToString(request, yield* ExecutingOutput.get());
}

function* withExecutingOutput<T>(
  frame: OutputFrame | undefined,
  body: () => Operation<T>,
): Operation<T> {
  // Persist eval runs on its earlier-created loop task. Publish there too;
  // ordinary and nested blocks keep their own task-local frame.
  const host = (yield* evalScope)?.scope;
  const original = host?.hasOwn(ExecutingOutput) ? host.get(ExecutingOutput) : undefined;
  try {
    host?.set(ExecutingOutput, frame);
    return yield* ExecutingOutput.with(frame, body);
  } finally {
    if (original === undefined) {
      host?.delete(ExecutingOutput);
    } else {
      host?.set(ExecutingOutput, original);
    }
  }
}

function bodyOutput(segments: Segment[], path: string, inherited?: OutputFrame): OutputFrame {
  return {
    source: path,
    sources: [...(inherited?.sources ?? []), path],
    declared: bodyHasOutput(segments),
    active: false,
    private: false,
    marks: inherited?.marks ?? new WeakMap(),
  };
}

function markSelection(
  frame: OutputFrame | undefined,
  segments: Segment[],
  sources: Iterable<string>,
): void {
  if (frame === undefined) {
    return;
  }
  const selected = [...sources];
  if (selected.length === 0) {
    return;
  }
  for (const segment of segments) {
    frame.marks.set(segment, [...new Set([...(frame.marks.get(segment) ?? []), ...selected])]);
  }
}

function selectionSources(frame: OutputFrame | undefined, segments: Segment[]): string[] {
  return [...new Set(segments.flatMap((segment) => frame?.marks.get(segment) ?? []))];
}

function selectedOutput(frame: OutputFrame | undefined, segments: Segment[]): Segment[] {
  return frame === undefined || !frame.declared || frame.active
    ? segments
    : segments.filter((segment) => frame.marks.get(segment)?.includes(frame.source));
}

/**
 * Remove the empty text an iteration left in `owner` from `start` on.
 *
 * Empty text renders nothing, but it can carry the mark that says an `<Output>`
 * region was reached. The first segment to carry each mark an enclosing body
 * can still read is kept, and `reached` remembers which ones already are.
 */
function releaseEmptyText(
  owner: Segment[],
  start: number,
  frame: OutputFrame | undefined,
  reached: Set<string>,
): void {
  let end = start;
  for (const segment of owner.slice(start)) {
    if (segment.type === "text" && segment.content === "") {
      const unread = selectionSources(frame, [segment]).filter(
        (source) => frame?.sources.includes(source) && !reached.has(source),
      );
      if (unread.length === 0) {
        continue;
      }
      for (const source of unread) {
        reached.add(source);
      }
    }
    owner[end] = segment;
    end += 1;
  }
  owner.length = end;
}

function projectedOutput(
  caller: OutputFrame | undefined,
  current: OutputFrame | undefined,
  segments: Segment[],
): OutputFrame | undefined {
  return caller === undefined
    ? undefined
    : {
        ...caller,
        declared: bodyHasOutput(segments),
        projected: true,
        marks: current?.marks ?? caller.marks,
      };
}

interface ProjectionState {
  /**
   * The request of the invocation whose content this projects, when a host
   * follows what that invocation renders where it is written.
   */
  following?: ComponentExpansionRequest;
  rendered?: (segments: Segment[], frame: OutputFrame | undefined) => void;
  stringRendered?: (segments: Segment[], frame: OutputFrame | undefined) => void;
  invocation: Invocation;
  /**
   * Raised for the whole of one projection of this invocation's own content.
   *
   * Everything nested is reached through here, so this is where an invocation
   * stops naming itself: a durable identity authenticated while it is raised
   * is being authenticated by something inside the content, not by the
   * invocation that owns it (`component-invocation.ts`). A Markdown body has
   * no issuance to raise.
   */
  projecting?: () => () => void;
  enclosing: ProjectionHandle | undefined;
  children: Segment[];
  caller: ProjectionFrame;
  authored: ProjectionFrame;
  counter: BlockCounter;
  /**
   * The loop active where the caller wrote the content it projects, read at
   * the invocation site before the invocation cleared it for its own body.
   * Projected content is the caller's text, so a `<Break>` in it means the
   * loop the author could see.
   */
  callerLoop: LoopFrame | undefined;
  /**
   * The value body active where the caller wrote the content it projects, read
   * at the invocation site before the invocation cleared it for its own body.
   * Projected content is the caller's text, so a `<Return>` in it satisfies the
   * declaration the author could see.
   */
  callerReturn: ReturnBody | undefined;
  /**
   * This invocation's own structural path (§5.6). A projection is identified by
   * the invocation that performed it, so the same authored content projected
   * through two different components is two expansions. What the content is
   * made of still comes from where the caller wrote it: every element inside
   * carries its own source position.
   */
  ownPath: string;
  /**
   * Where a string projection records the errors it renders away. A handle that
   * only projects structured segments needs none — its caller sees the errors.
   */
  printedErrors?: Segment[];
  /**
   * Whether the element that performed this invocation sits inside a
   * `<PrintErrors>` region. Content projected through it is the caller's own
   * text, written where the invocation was written, so it is covered exactly as
   * the invocation is (§3.6).
   */
  checkedFailures: CheckedFailures | undefined;
  environment: ExecutionEnvironment | undefined;
  filesystem?: FilesystemExpansion;
  outputFrame?: OutputFrame;
  /**
   * The admission a protected producer's content is narrowed to, when one
   * narrowed it.
   *
   * Set only where a boundary replaced the reference, and reported to the
   * contextual Api in the content scope below. The ordinary handle leaves it
   * absent on purpose: the execution's own reference is already the Api's
   * fallback, and reinstalling it here as middleware would shadow a host that
   * stated its own profile.
   */
  narrowedSyntax: SyntaxReference | undefined;
  imports: ComponentImportTerminal | undefined;
}

interface ProjectionFrame {
  sourceOwner: DurablePosition | undefined;
  env: EvalEnv | undefined;
  meta: Record<string, unknown>;
  props: Record<string, Json>;
  hideSet: Set<string>;
}

const PROJECTION_OWNER = {};

type PhaseProjection = (
  ...args: [...Parameters<ProjectionHandle["expandClaimed"]>, CheckedFailures?]
) => Operation<Segment[]>;

class CanonicalProjection implements ProjectionHandle {
  readonly #handle: ProjectionHandle;
  readonly #expand: PhaseProjection;

  constructor(owner: object, handle: ProjectionHandle, expand: PhaseProjection) {
    if (owner !== PROJECTION_OWNER) {
      throw new Error("Only canonical expansion creates a projection owner.");
    }
    this.#handle = handle;
    this.#expand = expand;
  }

  readonly claim = (element: ComponentElement): ComponentElement => this.#handle.claim(element);
  readonly claims = (element: ComponentElement): boolean => this.#handle.claims(element);
  readonly expandClaimed = (
    element: ComponentElement,
    owner: Segment[],
    elementPath: string,
    current?: OutputFrame,
    filesystem?: FilesystemExpansion,
  ): Operation<Segment[]> =>
    this.#handle.expandClaimed(element, owner, elementPath, current, filesystem);
  readonly project = (...args: Parameters<ProjectionHandle["project"]>): Operation<Segment[]> =>
    this.#handle.project(...args);
  readonly projectToString = (
    ...args: Parameters<ProjectionHandle["projectToString"]>
  ): Operation<string> => this.#handle.projectToString(...args);
  readonly tryProject = (
    ...args: Parameters<ProjectionHandle["tryProject"]>
  ): ReturnType<ProjectionHandle["tryProject"]> => this.#handle.tryProject(...args);

  expandPhase(
    owner: object,
    ledger: CheckedFailures | undefined,
    ...args: Parameters<ProjectionHandle["expandClaimed"]>
  ): Operation<Segment[]> {
    if (owner !== PROJECTION_OWNER) {
      throw new Error("Only canonical expansion supplies a projection phase.");
    }
    return this.#expand(...args, ledger);
  }
}

// A replaceable projection receives no execution-private recovery or lifetime state.
const expandProjectionPhase = CanonicalProjection.prototype.expandPhase;

/**
 * Build the handle one invocation publishes (spec §6.3).
 *
 * Every projection expands in a task the invocation's content scope owns, so
 * nested invocations and persistent work created by projected content descend
 * from it and stop with the invocation. Projected and authored requests carry
 * their own lexical frame; the resource scope is the callee's.
 */
function createProjectionHandle(state: ProjectionState): ProjectionHandle {
  const slots = partitionBySlot(state.children);
  let slotErrorsEmitted = false;

  function select(request: ProjectionRequest): Segment[] {
    if (request.kind === "markdown") {
      return request.segments;
    }
    if (request.kind === "children") {
      return state.children;
    }
    if (request.name !== undefined) {
      return (slots.named.get(request.name) ?? []).map(stripSlotProp);
    }
    return slots.default;
  }

  function environmentFor(request: ProjectionRequest): EvalEnv | undefined {
    const frame = request.kind === "markdown" ? state.authored : state.caller;
    if (request.kind === "children" && request.override !== undefined) {
      return layerEnvironments(frame.env, { values: request.override }, false);
    }
    return frame.env;
  }

  function frameFor(request: ProjectionRequest): ProjectionFrame {
    return request.kind === "markdown" ? state.authored : state.caller;
  }

  let publishedHandle: ProjectionHandle;
  const claimed = new WeakSet<ComponentElement>();

  /**
   * How many times this invocation has already projected the same request.
   *
   * An authored `<Content />` is told apart by where it was written; a
   * programmatic projection has no source of its own, so repeated calls are told
   * apart by the order the component made them in. Read when the projection
   * operation is interpreted and before it suspends, so it follows the
   * component's own program order rather than the order projections finish in.
   * Owned by this invocation and gone with it.
   */
  const repeats = new Map<string, number>();

  function projectionPath(request: ProjectionRequest): string {
    const req =
      request.kind === "slot"
        ? `slot:${request.name ?? ""}`
        : request.kind === "children"
          ? "children"
          : "markdown";
    const n = repeats.get(req) ?? 0;
    repeats.set(req, n + 1);
    return extendPath(state.ownPath, { f: "proj", req, n });
  }

  /**
   * Run already-selected segments inside the content scope. Shared by every
   * projection so none of them depends on eval-scope acquisition order.
   */
  function* runInContentScope(options: {
    segments: Segment[];
    mode: ErrorMode;
    env: EvalEnv | undefined;
    meta: Record<string, unknown>;
    props: Record<string, Json>;
    hideSet: Set<string>;
    inner: ProjectionHandle | undefined;
    loop: LoopFrame | undefined;
    returnFrame: ReturnBody | undefined;
    sourceOwner: DurablePosition | undefined;
    errors: Segment[];
    /**
     * The caller's region, when this projection renders into one. Structural
     * `<Content />` passes it, so a failure partway leaves the projected prefix
     * with the document. A string projection passes none: it produces a value,
     * and a value is not output until it is complete.
     */
    owner?: Segment[];
    /**
     * What a host following the caller's region is told where this projection
     * renders into it. The content scope runs apart from that site, so it is
     * carried here rather than read there.
     */
    following?: FollowedRendering;
    path: string;
    outputFrame?: OutputFrame;
    filesystem: FilesystemExpansion | undefined;
    checkedFailures?: CheckedFailures;
  }): Operation<Segment[]> {
    return yield* scoped(function* () {
      // Every projection this invocation performs funnels through here —
      // `content()`, `tryContent()`, an authored `<Content />`, a `render()`
      // closure — so this is the whole of what "expanding its own content"
      // means, and there is one place to raise it.
      const projected = state.projecting?.();
      try {
        return yield* project();
      } finally {
        projected?.();
      }
    });

    function* project(): Operation<Segment[]> {
      const directory = yield* cwd();
      const files = {
        read: yield* Permissions.operations.files("read"),
        write: yield* Permissions.operations.files("write"),
        absolute: yield* Permissions.operations.files("absolute"),
      };
      const contentScope = yield* (
        options.checkedFailures?.phase ?? state.invocation
      ).useContentScope();
      // The projection's failure travels back to the caller rather than into
      // the content scope. Raising it there would poison the scope, and the
      // invocation's teardown would then re-report it as a teardown error,
      // replacing the documentation failure the caller is meant to see.
      const outcome = withResolvers<{ segments: Segment[]; failure?: unknown }>();
      // Shared with the expansion below, so a failure still leaves behind what it
      // rendered before stopping. When the caller owns a region, that array is
      // the region itself and the prefix is already where the document needs it.
      const rendered: Segment[] = options.owner ?? [];
      const renderedFrom = rendered.length;
      const task = contentScope.scope.run(function* () {
        try {
          yield* API.Env.around(
            {
              *cwd() {
                return directory;
              },
            },
            { at: "min" },
          );
          yield* Permissions.around({
            files: ([operation], next) => (files[operation] ? next(operation) : false),
          });
          yield* ErrorMode.set(options.mode);
          yield* SourceOwner.set(options.sourceOwner);
          if (state.narrowedSyntax !== undefined) {
            yield* useNarrowedSyntax(state.narrowedSyntax);
          }
          if (options.segments.length === 0) {
            outcome.resolve({ segments: [] });
            return;
          }
          yield* provideEvalScope(contentScope);
          if (options.env) {
            yield* provideEnv(options.env);
          }
          yield* ActiveProjection.set(options.inner);
          yield* ActiveLoop.set(options.loop);
          // Placed as the site it renders into is, each time it renders there.
          // Content that selects its own <Output> holds text it may leave out
          // until it returns, as a body that does.
          const site = options.owner === undefined ? undefined : options.following;
          const selects =
            options.outputFrame?.declared === true && !options.outputFrame.active
              ? options.outputFrame
              : undefined;
          yield* FollowedRendering.set(
            site === undefined || selects === undefined
              ? site
              : selectingPart(site, selects, renderedFrom, false),
          );
          yield* expandSegmentsWithin(
            options.segments,
            options.meta,
            options.props,
            options.hideSet,
            state.counter,
            rendered,
            options.path,
            0,
            options.checkedFailures ?? state.checkedFailures,
            state.environment,
            state.imports,
            options.returnFrame,
            options.filesystem,
            options.outputFrame,
          );
          rendered.splice(
            renderedFrom,
            rendered.length - renderedFrom,
            ...selectedOutput(options.outputFrame, rendered.slice(renderedFrom)),
          );
          outcome.resolve({ segments: rendered });
        } catch (error) {
          rendered.splice(
            renderedFrom,
            rendered.length - renderedFrom,
            ...selectedOutput(options.outputFrame, rendered.slice(renderedFrom)),
          );
          outcome.resolve({ segments: rendered, failure: error });
        }
      });
      yield* ensure(() => task.halt());
      const result = yield* outcome.operation;
      if (result.failure !== undefined) {
        throw result.failure;
      }
      // A projection that wrote into the caller's region has nothing left to
      // hand back; one that kept its own returns what it rendered.
      return options.owner === undefined ? [...options.errors, ...result.segments] : options.errors;
    }
  }

  function* runProjection(
    request: ProjectionRequest,
    current?: OutputFrame,
    asText = false,
  ): Operation<Segment[]> {
    const outcome = yield* runProjectionOutcome(request, current, asText);
    if (outcome.failure !== undefined) {
      throw outcome.failure;
    }
    return outcome.segments;
  }

  /**
   * Project, and report what happened rather than deciding it.
   *
   * `segments` holds everything rendered, which for a failure is everything
   * rendered *before* it — expansion accumulates into the array as it goes, so
   * a body that stops partway still surrenders what it produced.
   */
  function* runProjectionOutcome(
    request: ProjectionRequest,
    current?: OutputFrame,
    /** Whether the projection becomes a value rather than output. */
    asText = false,
  ): Operation<{ segments: Segment[]; failure?: unknown }> {
    // First statement of the body, so the ordinal is taken when this operation
    // is interpreted and before anything it does can suspend. An operation that
    // is constructed and never yielded takes none.
    const path = projectionPath(request);
    const directory = yield* cwd();
    const files = {
      read: yield* Permissions.operations.files("read"),
      write: yield* Permissions.operations.files("write"),
      absolute: yield* Permissions.operations.files("absolute"),
    };
    const segments = select(request);
    const mode = request.mode ?? (yield* ErrorMode.get()) ?? "print";
    const contentScope = yield* state.invocation.useContentScope();
    const frame = frameFor(request);
    const selection =
      request.kind === "markdown"
        ? undefined
        : projectedOutput(state.outputFrame, current, segments);
    const project = makeProjectFn(frame.env);
    // The enclosing handle answers <Content /> written inside projected
    // content: it belongs to the caller's invocation, not to this one.
    // Dynamic markdown is the component's own, so it keeps this handle.
    const inner = request.kind === "markdown" ? publishedHandle : state.enclosing;

    // Raised for the whole projection, as in `runInContentScope`: everything
    // expanded below belongs to the content, so the invocation that owns it
    // names nothing until this returns.
    const projected = state.projecting?.();
    try {
      return yield* runOutcome();
    } finally {
      projected?.();
    }

    function* runOutcome(): Operation<{ segments: Segment[]; failure?: unknown }> {
      return yield* scoped(function* () {
        // The projection's failure travels back to the caller rather than into
        // the content scope (see runInContentScope): a throw-bound failure the
        // caller catches is explicit recovery, and the invocation must not
        // re-report it as a teardown error.
        const outcome = withResolvers<{ segments: Segment[]; failure?: unknown }>();
        // Shared with the expansion below, so a failure still leaves behind what it
        // rendered before stopping.
        const rendered: Segment[] = [];
        // Slot errors are reported inside the mode-bound task, so an empty
        // selection cannot settle them under the invocation's baseline. Held out
        // here so a failure still reports them alongside what rendered.
        const errors: Segment[] = [];
        const task = contentScope.scope.run(function* () {
          try {
            yield* API.Env.around(
              {
                *cwd() {
                  return directory;
                },
              },
              { at: "min" },
            );
            yield* Permissions.around({
              files: ([operation], next) => (files[operation] ? next(operation) : false),
            });
            yield* ErrorMode.set(mode);
            yield* SourceOwner.set(frame.sourceOwner);
            if (state.narrowedSyntax !== undefined) {
              yield* useNarrowedSyntax(state.narrowedSyntax);
            }
            if (!slotErrorsEmitted && slots.errors.length > 0) {
              slotErrorsEmitted = true;
              for (const slotError of slots.errors) {
                errors.push(yield* raise(slotError));
              }
            }
            if (segments.length === 0) {
              outcome.resolve({ segments: errors });
              return;
            }
            yield* provideEvalScope(contentScope);
            const projectionEnv = environmentFor(request);
            if (projectionEnv) {
              yield* provideEnv(projectionEnv);
            }
            yield* ActiveProjection.set(inner);
            // Dynamic markdown is the component's own text, so it is not written
            // where the caller's loop is and cannot break it.
            yield* ActiveLoop.set(request.kind === "markdown" ? undefined : state.callerLoop);
            // The caller's content, rendering as output with nothing left to
            // select out of it, is followed as the region of the invocation
            // that renders it, by the host following that invocation.
            const site: FollowedRendering | undefined =
              state.following !== undefined && !asText && request.kind !== "markdown"
                ? { buffer: rendered, from: () => 0, region: state.following }
                : undefined;
            // Content that selects its own <Output>, or that the call renders
            // outside the <Output> regions of a body that selects, holds text
            // the selection may leave out: only what it keeps is told.
            const selects =
              selection?.declared === true && !selection.active
                ? selection
                : state.outputFrame?.declared === true && !state.outputFrame.active
                  ? state.outputFrame
                  : undefined;
            yield* FollowedRendering.set(
              site === undefined || selects === undefined
                ? site
                : selectingPart(site, selects, 0, false),
            );
            // Dynamic markdown is the component's own text for the same reason,
            // so a <Return> scanned out of it satisfies no caller declaration.
            yield* expandSegmentsWithin(
              project(segments),
              frame.meta,
              frame.props,
              frame.hideSet,
              state.counter,
              rendered,
              path,
              0,
              state.checkedFailures,
              state.environment,
              state.imports,
              request.kind === "markdown" ? undefined : state.callerReturn,
              state.filesystem,
              selection,
            );
            const selected = selectedOutput(selection, rendered);
            state.rendered?.(selected, selection);
            outcome.resolve({ segments: [...errors, ...selected] });
          } catch (error) {
            outcome.resolve({
              segments: [...errors, ...selectedOutput(selection, rendered)],
              failure: error,
            });
          }
        });
        yield* ensure(() => task.halt());
        return yield* outcome.operation;
      });
    }
  }

  const handle = {
    claim(element: ComponentElement): ComponentElement {
      claimed.add(element);
      return element;
    },
    claims(element: ComponentElement): boolean {
      return claimed.has(element);
    },
    *expandClaimed(
      element: ComponentElement,
      owner: Segment[],
      elementPath: string,
      current?: OutputFrame,
      filesystem?: FilesystemExpansion,
      checkedFailures?: CheckedFailures,
    ): Operation<Segment[]> {
      // Slots were resolved during substitution. The projected content keeps
      // the caller frame; only the resource scope moves.
      // The error mode has to travel with them: the content task does not inherit
      // the documentation or <Output> frame this `<Content />` sits in.
      const mode = (yield* ErrorMode.get()) ?? "print";
      const site = yield* FollowedRendering.get();
      return yield* runInContentScope({
        ...(site?.buffer === owner ? { following: site } : {}),
        segments: element.children,
        filesystem,
        checkedFailures,
        mode,
        env: layerProjectedContentEnvironment(state.caller.env, state.authored.env),
        meta: state.caller.meta,
        props: state.caller.props,
        hideSet: state.caller.hideSet,
        inner: state.enclosing,
        loop: state.callerLoop,
        returnFrame: state.callerReturn,
        sourceOwner: state.caller.sourceOwner,
        errors: [],
        owner,
        path: extendPath(elementPath, { f: "proj" }),
        outputFrame: projectedOutput(state.outputFrame, current, element.children),
      });
    },
    project: runProjection,
    tryProject: runProjectionOutcome,
    *projectToString(request: ProjectionRequest, current?: OutputFrame): Operation<string> {
      const printedErrors = state.printedErrors;
      if (printedErrors === undefined) {
        throw new Error(
          "projectToString() requires somewhere to record printed errors; this handle only supports project().",
        );
      }
      const segments = yield* runProjection(request, current, true);
      state.stringRendered?.(segments, current);
      // A string result must not hide a failure: record the structured errors
      // where the invocation can refuse an `as=` capture.
      for (const segment of segments) {
        if (segment.type === "error") {
          printedErrors.push(segment);
        }
      }
      return renderSegments(segments);
    },
  } satisfies ProjectionHandle;
  publishedHandle = new CanonicalProjection(PROJECTION_OWNER, handle, handle.expandClaimed);
  return publishedHandle;
}

function validateRenderOverride(override: unknown): Record<string, unknown> | undefined {
  if (override === undefined) {
    return undefined;
  }
  if (typeof override !== "object" || override === null || Array.isArray(override)) {
    throw new Error("renderChildren(override) requires a plain object.");
  }
  // Reject Date/Map/class instances: only Object.prototype and null-prototype
  // records are plain objects whose keys layer cleanly over the caller env.
  const proto = Object.getPrototypeOf(override);
  if (proto !== null && proto !== Object.prototype) {
    throw new Error("renderChildren(override) requires a plain object.");
  }
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(override)) {
    result[key] = value;
  }
  return result;
}

/**
 * Refuse an answer that carries a private implementation to an import no
 * closure authorized.
 *
 * Asked of every import that was not itself an authorized private one, so it
 * holds where there is no declaration to consult: a second execution that
 * declares no Markdown still refuses the implementation a first one built. What
 * is recognized is the function, which is what a copy of the definition cannot
 * change and a handler cannot forge — a component a handler wrote itself carries
 * a different one and stays the open import it always was.
 */
function refuseEscapedPrivate(name: string, imported: ImportedDefinition): void {
  if (imported.kind !== "function" || !isPrivateImplementation(imported.fn)) {
    return;
  }
  throw new DeclaredMarkdownError(
    `${name} was answered with a component only exact declared Markdown may write. A private ` +
      "implementation runs for the element the declaration that carries it authored, and for " +
      "no other name, copy, later site or run.",
  );
}

/**
 * The definition one private import may invoke.
 *
 * An offer that was never made, or one canonical resolution never took,
 * authorizes nothing — a handler that answered such an import answered with
 * something core did not produce for it.
 */
function requirePrivate(
  offered: PrivateImport | undefined,
  name: string,
  answered: ImportedDefinition,
): ImportedDefinition {
  if (offered === undefined) {
    throw new Error(
      `${name} is declared privately by exact Markdown, and this is not an element it authored`,
    );
  }
  return offered.verify(answered);
}

/**
 * The environment a definition's own body expands under.
 *
 * Only one member changes: the private closure. A declaration's body carries
 * its own, so the names only those bytes may write resolve while they are being
 * expanded and nowhere else. Every other body — a repository component, a
 * bundled one, a registration — clears the caller's private closure rather
 * than passing it down.
 *
 * Content the caller projected is not this body. It expands through the
 * invocation's projection handle, which restores the frame and the environment
 * read at the invocation site. A `<Content />` inside a declaration gains no
 * callee-private names, but retains the caller's own lexical private names.
 */
function environmentForBody(
  environment: ExecutionEnvironment | undefined,
  name: string,
  definition: ComponentDefinition,
): ExecutionEnvironment | undefined {
  if (environment === undefined) {
    return undefined;
  }
  const scope = environment.installedComponents?.closureFor(name, definition);
  if (scope === environment.componentBodyScope) {
    return environment;
  }
  const { componentBodyScope: _cleared, ...rest } = environment;
  return scope === undefined ? rest : { ...rest, componentBodyScope: scope };
}

const MAX_EXPANSION_DEPTH = 64;
/** How long a loop with no bound may run before it gives the event loop a turn. */
const LOOP_TURN_MS = 10;
const ESCAPED_BRACE_PLACEHOLDER = "\uE000";

/**
 * Expand an array of segments, resolving components and executing code blocks.
 *
 * Component import, modifier execution, bindings, and error mode are all
 * delivered contextually through the Component Api — install providers with
 * `Component.around(..., { at: "min" })` before expanding.
 *
 * This is the one entry for expansion driven directly — a test, a tool
 * describing a document — and the one place an expansion legitimately starts
 * without an `ExecutionEnvironment`. A form-sensitive component under such an
 * expansion refuses rather than running unselected. Everything an execution
 * causes recurses through `expandSegmentsWithin`, where the environment is not
 * optional.
 *
 * @param counter - Optional block ID counter. If omitted, a local counter
 *   is created. For per-segment emission (§9), pass a shared counter so
 *   IDs are stable across calls.
 */
export function expandSegments(
  segments: Segment[],
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter = createBlockCounter(),
  owner?: Segment[],
  path: string = "",
  indexBase: number = 0,
  checkedFailures?: CheckedFailures,
  environment?: ExecutionEnvironment,
  filesystem: FilesystemExpansion | undefined = undefined,
): Operation<Segment[]> {
  return expandSegmentsWithin(
    segments,
    parentMeta,
    parentProps,
    hideSet,
    counter,
    owner,
    path,
    indexBase,
    checkedFailures,
    environment,
    // No execution terminal: an expansion driven directly resolves its imports
    // through the ordinary public Component Api, exactly as it always has.
    undefined,
    undefined,
    filesystem,
    undefined,
  );
}

/**
 * The recursion inside an expansion already under way.
 *
 * Every parameter travels by hand and none is optional, so an internal caller
 * that drops the environment — or the ledger, or the path — fails to compile
 * rather than silently expanding without it. What `execute()` causes must
 * carry the same `ExecutionEnvironment` through every recursion that can invoke
 * a component: regions, branches, iterations, captures, answers, component
 * bodies, and projected content alike.
 */
export function* expandSegmentsWithin(
  ...expansion: Parameters<typeof expandListSegments>
): Operation<Segment[]> {
  const owner = expansion[5] ?? [];
  expansion[5] = owner;
  const start = owner.length;
  const frame = expansion[13];
  const scanner = yield* DeclarationScan.get();
  scanner?.enterList();
  try {
    return yield* expandListSegments(...expansion);
  } finally {
    if (frame?.active) {
      markSelection(frame, owner.slice(start), [frame.source]);
    }
    scanner?.exitList();
  }
}

function* expandListSegments(
  segments: Segment[],
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  /**
   * The output owner: the accumulator belonging to the region whose text
   * renders into the document. Expansion appends as it goes, so a caller
   * holding the same array still has everything produced before a failure —
   * which is how a failing `<Output>` region keeps what it rendered first, and
   * how a `<Test>` keeps its output when its body stops partway.
   *
   * A call site that produces a binding, a value, or a string passes none.
   * Its buffer is private and never merges into an owner, so a failure cannot
   * promote content the document was not going to render (§6.9).
   */
  owner: Segment[] | undefined,
  /**
   * The structural path that reached these segments (§5.6). Expansion driven
   * directly — a test, a tool describing a document — starts from the empty
   * path, so identity works with no execution and no journal around it.
   */
  path: string,
  /**
   * Where `segments` starts in the list it was taken from. A caller that
   * expands one segment at a time — body chunking — would otherwise hand every
   * one of them index 0, and the positionless fallback would stop telling them
   * apart (§5.6).
   */
  indexBase: number,
  /**
   * Whether these segments are work the region of a `<PrintErrors>` element
   * caused, that element being the one construct that may keep a checked
   * command failure from ending the run (§3.6).
   *
   * It travels as an argument from the element that grants it, and reaches
   * everything the region causes: its own children, the branches, iterations,
   * captures and answers written inside it, the bodies of components its
   * elements invoke, and the content those invocations project back. It reaches
   * nothing else — a sibling after `</PrintErrors>`, a later invocation, or a
   * root, all of which start from the default here and are outside it.
   */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<Segment[]> {
  // An execution opens the table its printed errors record their causes in.
  // Expansion driven directly — a test, a tool describing a document — has no
  // execution around it, so the outermost call opens one for exactly its own
  // lifetime rather than reaching for a table that outlives it.
  if ((yield* SegmentCauses.get()) === undefined) {
    return yield* scoped(function* () {
      yield* useSegmentCauses();
      // The list, not the wrapper: this is the same list continuing under a
      // table of its own, and counting it twice would make its children look
      // one construct deeper than they are.
      return yield* expandListSegments(
        segments,
        parentMeta,
        parentProps,
        hideSet,
        counter,
        owner,
        path,
        indexBase,
        checkedFailures,
        environment,
        imports,
        returnBody,
        filesystem,
        outputFrame,
      );
    });
  }

  const result: Segment[] = owner ?? [];
  // Read once: `<Loop>` publishes its frame for the nested call that expands
  // its body, so the frame ambient here cannot change while this list runs.
  const loop = yield* ActiveLoop.get();

  for (const [index, segment] of segments.entries()) {
    // A checked failure the document did not authorize ends the work: whatever
    // enclosing boundary printed it, nothing after it in any frame begins.
    if (checkedFailures?.release?.failure !== undefined) {
      throw checkedFailures.release.failure;
    }
    if (checkedFailures?.failure !== undefined) {
      break;
    }
    const produced = result.length;
    switch (segment.type) {
      case "text": {
        // Heal incomplete markdown constructs at segment boundaries (spec §2.3)
        // Runs synchronously — no yield, no journal entry
        const textEvalEnv = yield* env;
        const textProps =
          textEvalEnv !== undefined && "props" in textEvalEnv.values
            ? textEvalEnv.values.props
            : parentProps;
        const textInputs = yield* inputValues();
        const substitute = (text: string): string => {
          const interpolated = interpolate(text, parentMeta, textProps);
          const bound = textEvalEnv
            ? interpolateEvalBindings(interpolated, textEvalEnv.values, textInputs)
            : interpolated;
          return bound.replaceAll(ESCAPED_BRACE_PLACEHOLDER, "{");
        };
        // Only text the root document itself wrote inside an `<Output>`, and that
        // renders there.
        const captures =
          outputFrame?.active === true &&
          outputFrame.source === "" &&
          outputFrame.projected === undefined
            ? yield* terminalCaptures(environment?.sourceSegments)
            : undefined;
        const edges = captures?.edges(segments, index);
        const passages: TerminalPassage[] = [];
        let final = "";
        for (const [at, { content, passive }] of splitTextFences(segment).entries()) {
          if (passive) {
            final += content;
            continue;
          }
          const healed = healSegment(content).replaceAll("\\{", ESCAPED_BRACE_PLACEHOLDER);
          if (captures === undefined || edges === undefined || textEvalEnv === undefined) {
            final += substitute(healed);
            continue;
          }
          const piece = captures.substituted(
            {
              authored: content.replaceAll("\\{", ESCAPED_BRACE_PLACEHOLDER),
              healed,
              // A fence takes whole lines, so the text beside one starts and ends lines.
              starts: at > 0 || edges.starts,
              ends: edges.ends,
            },
            textEvalEnv.values,
            substitute,
          );
          for (const one of piece.passages) {
            passages.push({ start: final.length + one.start, end: final.length + one.end });
          }
          final += piece.text;
        }
        const written: Segment = { type: "text", content: final };
        captures?.mark(written, passages);
        result.push(written);
        break;
      }

      case "component": {
        // Every element that expands descendants contributes its own frame,
        // exactly once and here (§5.6). A construct that recurses and a
        // component that expands a body therefore derive identity the same way,
        // and two elements at the same local index under different parents
        // cannot arrive at the same path.
        const elementPath = extendPath(
          path,
          elementFrame(segment.name, elementSite(segment.position, indexBase + index)),
        );

        if (segment.name === "Content") {
          // A `<Content />` the invocation claimed carries its resolved
          // projection; expanding it here runs that content in the
          // invocation's content scope, which stops before the invocation
          // releases anything of its own. Its segments already went through
          // the ambient error mode, so they are appended as they are.
          const projection = yield* ActiveProjection.get();
          if (projection && projection.claims(segment)) {
            yield* projection instanceof CanonicalProjection
              ? expandProjectionPhase.call(
                  projection,
                  PROJECTION_OWNER,
                  checkedFailures?.phase === undefined ||
                    checkedFailures.phaseProjection !== projection
                    ? undefined
                    : checkedFailures,
                  segment,
                  result,
                  elementPath,
                  outputFrame,
                  filesystem,
                )
              : projection.expandClaimed(segment, result, elementPath, outputFrame, filesystem);
            break;
          }
        }

        if (segment.name === "Output") {
          const violation = outputPropsViolation(segment);
          if (outputFrame === undefined || violation !== undefined) {
            result.push(
              yield* raise({
                type: "error",
                message: violation ?? misplacedOutputMessage(),
                source: "Output",
              }),
            );
            break;
          }
          const selected: OutputFrame = { ...outputFrame, active: true };
          (yield* terminalCaptures(environment?.sourceSegments))?.body(segment.children);
          const regionStart = result.length;
          const empty: Segment = { type: "text", content: "" };
          result.push(empty);
          markSelection(selected, [empty], [selected.source]);
          // In a followed region whose body selects, what the region will hold
          // before a block here is what came before the body, what the body's
          // earlier regions selected, and this region so far.
          const enclosing = yield* FollowedRendering.get();
          const body =
            enclosing?.buffer === result &&
            enclosing.selecting?.frame.source === outputFrame.source &&
            enclosing.selecting.frame.marks === outputFrame.marks
              ? enclosing.selecting
              : undefined;
          yield* scoped(function* () {
            yield* ErrorMode.set("output");
            if (enclosing !== undefined && body !== undefined) {
              const outer = enclosing.keep;
              const first = body.parts[0]?.from ?? regionStart;
              const kept = (one: Segment, at: number) =>
                at >= regionStart ||
                body.parts.findLast((part) => part.from <= at)?.whole === true ||
                body.frame.marks.get(one)?.includes(body.frame.source) === true;
              yield* FollowedRendering.set({
                buffer: result,
                from: enclosing.from,
                ...(enclosing.region === undefined ? {} : { region: enclosing.region }),
                keep: (held, start) => {
                  const cut = Math.min(held.length, Math.max(0, first - start));
                  const before = held.slice(0, cut);
                  return [
                    ...(outer?.(before, start) ?? before),
                    ...held.slice(cut).filter((one, at) => kept(one, start + cut + at)),
                  ];
                },
              });
            }
            yield* expandSegmentsWithin(
              segment.children,
              parentMeta,
              parentProps,
              hideSet,
              counter,
              result,
              elementPath,
              0,
              checkedFailures,
              environment,
              imports,
              returnBody,
              filesystem,
              selected,
            );
          });
          break;
        }

        if (segment.name === "Return") {
          // A <Return> is the value body's own only where that body's frame is
          // ambient: under its structural directives, and in content its author
          // projected. Without one — a foreign body, dynamically scanned
          // markdown, or a text body — it stays reserved and is diagnosed
          // rather than resolving a component named Return.
          // Claimed before the expression is evaluated, so a second return
          // reaching this body while the first is still resolving evaluates
          // nothing of its own. A carrier this engine did not mint owns no
          // body, so a forged one answers `undefined` here and takes the
          // reserved path below rather than selecting anything.
          // The owning body arrives as a parameter of this expansion, so it is
          // reachable only by the engine that passed it: nothing is published
          // for a document to read, replace, or hand to an exported helper.
          if (returnBody === undefined) {
            result.push(
              yield* raise({
                type: "error",
                message: misplacedReturnMessage(segment),
                source: "Return",
              }),
            );
            break;
          }
          const declared = returnBody.claim();
          // What the value is validated against comes from the engine's own
          // record of this body, never from the carrier the context held.
          returnBody.select(yield* resolveReturnValue(declared.owner, declared.returns, segment));
          break;
        }

        if (segment.name === "Let") {
          // No raise() here: expandLet reports the errors it creates, and
          // its body settled its own (§6.9).
          result.push(
            ...(yield* expandLet(
              segment,
              parentMeta,
              parentProps,
              hideSet,
              counter,
              elementPath,
              checkedFailures,
              environment,
              imports,
              returnBody,
              filesystem,
              outputFrame,
            )),
          );
          break;
        }

        if (segment.name === "Each") {
          // Same as <Let>: expandEach reports its own errors and hands the
          // body's back untouched (§6.9).
          result.push(
            ...(yield* expandEach(
              segment,
              parentMeta,
              parentProps,
              hideSet,
              counter,
              result,
              elementPath,
              checkedFailures,
              environment,
              imports,
              returnBody,
              filesystem,
              outputFrame,
            )),
          );
          break;
        }

        if (segment.name === "If") {
          // No raise() here, like the branches above: expandIf reports the
          // errors it creates, and the selected branch settled its own (§6.9).
          // It renders into this expansion's output, so it writes into the owner
          // rather than handing segments back to be appended.
          yield* expandIf(
            segment,
            parentMeta,
            parentProps,
            hideSet,
            counter,
            result,
            elementPath,
            checkedFailures,
            environment,
            imports,
            returnBody,
            filesystem,
            outputFrame,
          );
          break;
        }

        if (segment.name === "Try") {
          yield* expandTry(
            segment,
            parentMeta,
            parentProps,
            hideSet,
            counter,
            result,
            elementPath,
            checkedFailures,
            environment,
            imports,
            returnBody,
            filesystem,
            outputFrame,
          );
          break;
        }
        if (segment.name === "Catch" || segment.name === "Finally") {
          result.push(
            yield* raise({
              type: "error",
              source: segment.name,
              message: positioned(strayTryBranchMessage(segment.name), segment),
            }),
          );
          break;
        }

        if (segment.name === "Else") {
          // A well-placed <Else> is consumed by its <If> and never expanded on
          // its own. Reaching this branch means the element sits outside any
          // <If>, so it names no component and is diagnosed rather than
          // resolved from the filesystem.
          result.push(
            yield* raise({
              type: "error",
              message: positioned(strayElseMessage(), segment),
              source: "Else",
            }),
          );
          break;
        }

        if (segment.name === "Loop") {
          // No raise() here, for the same reason as <If>: expandLoop reports
          // the errors it creates, and the body settled its own (§6.9).
          yield* expandLoop(
            segment,
            parentMeta,
            parentProps,
            hideSet,
            counter,
            result,
            elementPath,
            checkedFailures,
            environment,
            imports,
            returnBody,
            filesystem,
            outputFrame,
          );
          break;
        }

        if (segment.name === "PrintErrors") {
          // No raise() here, like the branches above: expandPrintErrors
          // reports the errors it creates, and the body settled its own (§6.9).
          yield* expandPrintErrors(
            segment,
            parentMeta,
            parentProps,
            hideSet,
            counter,
            result,
            elementPath,
            checkedFailures,
            environment,
            imports,
            returnBody,
            filesystem,
            outputFrame,
          );
          break;
        }

        if (segment.name === "Answers") {
          // The region renders segments of its own — its body, and each
          // matcher's template children — so it is handed this expansion's
          // recursion to render them with.
          const expandWithin = (inner: Segment[], into?: Segment[], frame?: ExpansionFrame) =>
            expandSegmentsWithin(
              inner,
              parentMeta,
              parentProps,
              hideSet,
              counter,
              into,
              frame === undefined ? elementPath : extendPath(elementPath, frame),
              0,
              checkedFailures,
              environment,
              imports,
              returnBody,
              filesystem,
              outputFrame,
            );
          // Which state this is, answered by identity rather than by name:
          // a trusted harness knows which expansions its own declaration scan
          // reached, and a region it never reached is an ordinary one.
          //
          // The site, not the expansion path: a harness reads its children
          // twice, and the second projection of one request derives a path of
          // its own (§5.6), so only where the element was written is the same
          // in both passes.
          const scanner = yield* DeclarationScan.get();
          const site = elementSite(segment.position, indexBase + index);
          const state = scanner?.declaresAnswers(site);
          if (scanner !== undefined && state !== undefined) {
            result.push(
              ...(yield* declareChildAnswers(segment, expandWithin, scanner, site, state)),
            );
            break;
          }
          // No raise() here, like the branches above: expandAnswers reports the
          // errors it creates, and the selected answer settled its own (§6.9).
          result.push(...(yield* expandAnswers(segment, expandWithin, result)));
          break;
        }

        if (segment.name === "Answer") {
          // A well-placed <Answer> is partitioned out by its <Answers> and never
          // expanded on its own. Reaching here means it sits outside one, so it
          // names no component — the same shape as a stray <Else>.
          result.push(yield* raise(strayAnswerError(segment)));
          break;
        }

        if (segment.name === "Switch") {
          // No raise() here, like <If> above: expandSwitch reports the errors
          // it creates, and the selected case settled its own (§6.9).
          yield* expandSwitch(
            segment,
            parentMeta,
            parentProps,
            hideSet,
            counter,
            result,
            elementPath,
            checkedFailures,
            environment,
            imports,
            returnBody,
            filesystem,
            outputFrame,
          );
          break;
        }

        if (segment.name === "Case") {
          // A well-placed <Case> is consumed by its <Switch> and never expanded
          // on its own. Reaching this branch means the element sits outside any
          // <Switch>, so it names no component and is diagnosed rather than
          // resolved from the filesystem.
          result.push(
            yield* raise({
              type: "error",
              message: positioned(strayCaseMessage(), segment),
              source: "Case",
            }),
          );
          break;
        }

        if (segment.name === "Break") {
          result.push(...(yield* expandBreak(segment, loop)));
          break;
        }

        if (segment.name === "All") {
          // No raise() here, like the branches above: expandAll reports the
          // errors it creates, and each child settled its own (§6.9).
          yield* expandAll(
            segment,
            parentMeta,
            parentProps,
            hideSet,
            result,
            elementPath,
            checkedFailures,
            environment,
            imports,
            filesystem,
            outputFrame,
          );
          break;
        }

        if (segment.name === "Spawn") {
          // A well-placed <Spawn> is consumed by its <All> and never expanded on
          // its own. Reaching this branch means the element sits outside any
          // <All>, so it names no component and is diagnosed rather than
          // resolved from the filesystem.
          result.push(
            yield* raise({
              type: "error",
              message: positioned(straySpawnMessage(), segment),
              source: "Spawn",
            }),
          );
          break;
        }

        if (RESERVED_STRUCTURAL.has(segment.name)) {
          // Every other structural name is consumed above; reaching here means
          // one was written where the construct that gives it meaning is not.
          // It is reserved, so resolution stops rather than looking for a file
          // that could stand in for the syntax.
          result.push(
            yield* raise({
              type: "error",
              message: positioned(strayStructuralMessage(segment.name), segment),
              source: segment.name,
            }),
          );
          break;
        }

        // Structural syntax an installation declared, asked after every branch
        // the engine owns and before any component import: core holds no branch
        // for the name, and the catalog this expansion carries is what knows it
        // at all. An expansion driven without an environment declares nothing and
        // falls through to the component path, as it always has.
        const installed = environment?.declarations.structural(segment.name);
        if (installed !== undefined && environment !== undefined) {
          yield* expandInstalledStructural(
            installed,
            segment,
            parentMeta,
            parentProps,
            hideSet,
            counter,
            result,
            elementPath,
            checkedFailures,
            environment,
            imports,
            returnBody,
            filesystem,
            outputFrame,
          );
          break;
        }

        const expanded = yield* expandComponent(
          segment.name,
          segment.props,
          segment.expressions,
          segment.authoredExpressions ?? {},
          segment.children,
          segment.selfClosing,
          hideSet,
          counter,
          segment.projectedEnv,
          segment.position,
          parentMeta,
          parentProps,
          result,
          elementPath,
          checkedFailures,
          environment,
          imports,
          returnBody,
          filesystem,
          outputFrame,
        );
        // A printed error the callee produced is data, and stays data here: it
        // was decided once, where it was raised, under the error mode governing
        // the region that raised it (§6.9). A rendering invocation wrote it
        // straight into this owner; anything handed back — a binding the callee
        // refused, an error about the invocation itself — is appended as it is.
        result.push(...expanded);
        break;
      }

      case "codeBlock": {
        // Everything a binding annotation can be wrong about is decided here,
        // before the chain is composed and therefore before a process starts.
        const refusal = bindingRefusal(segment);
        if (refusal !== undefined) {
          result.push(yield* raise({ type: "error", message: refusal, source: segment.content }));
          break;
        }
        const bindingName = segment.binding?.ok === true ? segment.binding.value : undefined;

        // Interpolate eval bindings into content before the modifier chain.
        // A binding environment may not be in scope (e.g., blocks outside
        // component expansion) — fall back to the original content.
        //
        // Skip interpolation for eval blocks — they access bindings directly
        // via the env preamble (const { name } = env;). Interpolating would
        // mangle JS template literals like `${name}` into `$<value>`.
        const evalEnv = yield* env;
        const projection = yield* ActiveProjection.get();
        const projectedSelection = new Set<string>();
        const projectedFrame =
          outputFrame === undefined
            ? undefined
            : { ...outputFrame, stringSelection: projectedSelection };
        if (evalEnv && projection) {
          evalEnv.values.renderChildren = (override?: unknown, mode?: ErrorMode) =>
            projectInExecutingBlock(projection, {
              kind: "children",
              override: validateRenderOverride(override),
              mode,
            });
          evalEnv.values.render = (markdown: unknown, mode?: ErrorMode) =>
            projectInExecutingBlock(projection, {
              kind: "markdown",
              segments: scanSegments(String(markdown)),
              mode,
            });
          evalEnv.values.useContent = (slot?: unknown, mode?: ErrorMode) =>
            projectInExecutingBlock(projection, {
              kind: "slot",
              name: slot === undefined ? undefined : String(slot),
              mode,
            });
        }
        const lastModifier = segment.modifiers[segment.modifiers.length - 1];
        const isEvalTerminal = lastModifier !== undefined && lastModifier.name === "eval";
        const inputs = yield* inputValues();
        const inputParts: (string | ProtectedInput)[] = [];
        const interpolatedContent =
          evalEnv && !isEvalTerminal
            ? interpolateEvalBindings(segment.content, evalEnv.values, inputs, inputParts)
            : segment.content;

        // Compose modifier chain from info string and run it.
        // blockId uses counter.next() for deterministic IDs that
        // survive per-segment expansion (see spec §6.1 Block ID counter).
        const context: CodeBlockContext = {
          language: segment.language,
          content: interpolatedContent,
          blockId: `eval:${parentMeta["componentName"] ?? "root"}:${counter.next()}`,
          componentName: parentMeta["componentName"] as string | undefined,
          routing: yield* declaredRouting(),
          ...(segment.position === undefined ? {} : { position: segment.position }),
        };

        const input = inputParts.some((part) => typeof part !== "string")
          ? { language: context.language, parts: inputParts }
          : undefined;
        if (bindingName !== undefined) {
          if (!evalEnv) {
            result.push(
              yield* raise({
                type: "error",
                message: '`as="name"` requires an evaluation environment.',
                source: segment.content,
              }),
            );
            break;
          }
          // A bound command's outcome is data the document decides on: the
          // block renders nothing, displays neither channel, and a nonzero
          // status is a field rather than a failure — including inside
          // `<Output>`, where an ordinary command's would end the run (§3.6).
          //
          // Asked for through a request rather than by handing the block over:
          // middleware composes around this exactly as it does around an
          // ordinary block, and neither the fact that authorizes the chain nor
          // the outcome it settles to passes through its hands. What comes back
          // from the operation is not read at all.
          const issued = issueBoundExec(segment.modifiers, context, input);
          let thrown: { raised: unknown } | undefined;
          try {
            yield* applyBoundModifiers(segment.modifiers, issued.request);
          } catch (error) {
            thrown = { raised: error };
          }
          const settled = issued.settlement();
          const canonical =
            settled.status === "raised"
              ? { raised: settled.raised }
              : settled.status === "absent" && thrown === undefined
                ? { raised: settled.refusal }
                : undefined;
          const failure = rankBoundFailure(canonical, thrown);
          if (failure !== undefined) {
            const fatal = fatalCause(failure.raised);
            if (fatal !== undefined) {
              throw fatal;
            }
            result.push(
              yield* raise({
                type: "error",
                message:
                  failure.raised instanceof Error ? failure.raised.message : String(failure.raised),
                source: segment.content,
              }),
            );
            break;
          }
          if (settled.status === "produced") {
            const result = {
              exitCode: settled.outcome.exitCode,
              stdout: settled.outcome.stdout,
              stderr: settled.outcome.stderr,
            };
            (yield* terminalCaptures(environment?.sourceSegments))?.bound(bindingName, result);
            evalEnv.values[bindingName] = result;
          }
          break;
        }

        const lead = yield* leadOf(result);
        try {
          const codeResult = yield* withExecutingOutput(projectedFrame, function* () {
            if (inputParts.some((part) => typeof part !== "string")) {
              const issued = issueBoundExec(segment.modifiers, context, input, false);
              yield* applyBoundModifiers(segment.modifiers, issued.request);
              return issued.result();
            }
            // Set for every block, so one dispatched inside it never reads
            // what an enclosing block's region held.
            return yield* CodeBlockLeading.with(lead, () =>
              applyModifiers(segment.modifiers, context),
            );
          });

          // What the command printed and whether it failed are two separate
          // questions, and the exit code alone answers the second one (#307).
          // The output comes first, because a command that prints before it
          // fails is usually explaining itself, and the printed error that follows
          // is what the ambient error mode then settles.
          if (codeResult.output !== "") {
            result.push({
              type: "execOutput",
              command: segment.content,
              result: {
                exitCode: codeResult.exitCode,
                stdout: codeResult.output,
                stderr: codeResult.stderr,
              },
            });
          }

          if (codeResult.exitCode !== 0) {
            result.push(
              yield* checkedCommandFailure(
                {
                  type: "error",
                  // stderr was already displayed on its way past, so the
                  // diagnostic quotes it only when this run retained it — and
                  // what it quotes is what reached this run's boundary (#441).
                  message: codeResult.stderr
                    ? `Command failed (exit ${codeResult.exitCode}): ${codeResult.stderr}`
                    : `Command failed (exit ${codeResult.exitCode})`,
                  source: segment.content,
                },
                checkedFailures,
                environment,
                imports,
                returnBody,
                filesystem,
                outputFrame,
              ),
            );
          }
          if (codeResult.exitCode === 0 && projectedSelection.size > 0) {
            const reached: Segment = { type: "text", content: "" };
            markSelection(outputFrame, [reached], projectedSelection);
            result.push(reached);
          }
        } catch (error) {
          const fatal = fatalCause(error);
          if (fatal !== undefined) {
            throw fatal;
          }
          result.push(
            yield* raise({
              type: "error",
              message: error instanceof Error ? error.message : String(error),
              source: segment.content,
            }),
          );
        }
        break;
      }

      default: {
        if (segment.type === "error") {
          // Pre-existing error segments (e.g. slot/substitution errors) follow
          // the ambient error mode.
          result.push(yield* raise(segment));
        } else {
          result.push(segment);
        }
      }
    }

    if (
      segment.type === "component" &&
      (segment.lineEnd !== undefined || segment.lineIndent !== undefined)
    ) {
      const rendered = renderSegments(result.slice(produced));
      if (rendered !== "") {
        if (segment.lineIndent !== undefined) {
          result.splice(produced, 0, { type: "text", content: segment.lineIndent });
        }
        if (segment.lineEnd !== undefined && !rendered.endsWith("\n")) {
          result.push({ type: "text", content: segment.lineEnd === true ? "\n" : segment.lineEnd });
        }
      }
    }

    // A `<Break>` anywhere below this segment ends the iteration here: what the
    // list already produced stands, and nothing after it expands.
    if (loop?.broken && loop !== checkedFailures?.ignoredBreak) {
      break;
    }
  }

  return result;
}

/**
 * Settle a foreground command's failure, which printing never excuses.
 *
 * A command that exited nonzero is a checked failure: where a printing boundary
 * would ordinarily render the diagnostic and let the next block run, the run
 * fails instead and later executable work does not start. The observation
 * chain is unchanged — the segment passes through `raise` exactly once — and a
 * printing boundary may still be the thing that prints it, exactly as an
 * `<Output>` region's failure is printed today.
 *
 * The ledger is what keeps the run, and it is an argument because it
 * has exactly one origin: a `<PrintErrors>` element the document was written
 * with, which hands it to the expansion of its own body and to nothing else.
 * Nothing ambient is consulted. A run's outcome may not be decided by state an
 * enclosing caller can install, and a name is all it takes to install one.
 */
function* checkedCommandFailure(
  segment: ErrorSegment,
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<ErrorSegment> {
  // Written down before it is raised or projected, and before the error mode is
  // consulted at all: the mode decides how this is reported, never whether the
  // run suffered it. An enclosing boundary may still catch what this becomes —
  // a component's own failure, or the `ContentError` its projected content
  // raised — and print or replace it. Those boundaries recover their own
  // failures; a command that exited nonzero is remembered here either way, in
  // the frame that owns it: a contained invocation's own, or the run's.
  if (checkedFailures !== undefined && !checkedFailures.authorized) {
    checkedFailures.failure ??= segment;
  }
  const mode = (yield* ErrorMode.get()) ?? "print";
  // The region that asked to print failures gets to print this one; a root that
  // merely prints by default does not get to call the run a success.
  if (mode !== "print" || checkedFailures?.authorized) {
    return yield* raise(segment);
  }
  return yield* scoped(function* () {
    yield* ErrorMode.set("output");
    return yield* raise(segment);
  });
}

/**
 * Which failure a bound block reports when canonical execution and the
 * middleware around it each produced one.
 *
 * Ranked by kind before position, exactly as an invocation is ranked against
 * its teardown (§6.11): a durability failure says the journal no longer
 * describes this run, and a Files infrastructure failure says the document
 * filesystem never answered. Neither becomes a printed error because a handler
 * raised something afterwards, and neither is outranked by an ordinary failure
 * that happened first.
 *
 * Below those two, canonical execution is the earlier failure and stays
 * authoritative: a handler that catches what canonical execution raised and
 * throws its own does not thereby substitute it. A later ordinary failure is
 * reported only where canonical execution had nothing to report — which
 * includes a handler refusing before canonical execution ever ran.
 */
function rankBoundFailure(
  canonical: { raised: unknown } | undefined,
  later: { raised: unknown } | undefined,
): { raised: unknown } | undefined {
  const durable = durabilityFailure(canonical?.raised) ?? durabilityFailure(later?.raised);
  if (durable !== undefined) {
    return { raised: durable };
  }
  const files = filesFatalFailure(canonical?.raised) ?? filesFatalFailure(later?.raised);
  if (files !== undefined) {
    return { raised: files };
  }
  return canonical ?? later;
}

/**
 * Why this block's `as="name"` annotation binds nothing, if it binds nothing.
 *
 * This is the half of the refusal the source settles by itself: an annotation
 * that never named a binding names nothing here either. Which middleware a
 * bound block may be composed from is not a question about words — a registered
 * modifier may carry any name — so it is decided against the resolved factories
 * where the chain is composed, before either the middleware or a process runs.
 */
function bindingRefusal(segment: ExecutableCodeBlock): string | undefined {
  const binding = segment.binding;
  if (binding === undefined || binding.ok) {
    return undefined;
  }
  return binding.error.message;
}

function letError(message: string): ErrorSegment {
  return { type: "error", message, source: "Let" };
}

/**
 * Bind rendered content or a direct value into `as` (spec §6.5 `<Let>`).
 *
 * Like `<If>`, it is not an observation boundary. Errors it creates itself — a
 * missing or invalid `as`, an unknown prop, a body that is neither source, both
 * sources at once — are reported here, exactly once. Body segments come back
 * from `expandSegments` already reported where they were produced, and are
 * handed on untouched: a failing element inside a rendered body settles once,
 * exactly as it would inline.
 *
 * `<Let>` never swallows an error. When the body produced one, `as` creates no
 * binding and the error segments stand in place of it, so the reader sees the
 * failure instead of a binding holding a printed error as its text.
 *
 * Which source runs is decided from what the author wrote — whether `value` and
 * children are present — before either one runs, so a construct that names both
 * sources evaluates neither.
 */
function* expandLet(
  segment: Extract<Segment, { type: "component" }>,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  path: string,
  /** Whether the enclosing region grants checked-failure recovery (§3.6). */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<ErrorSegment[]> {
  // Every one of these is decided from what the author wrote, so the whole
  // catalog lives in `structural-rules.ts` where validation reads it too. The
  // first is reported and the rest of the construct does not run, which is what
  // a `<Let>` whose declaration is wrong has always done.
  const violations = letViolations(segment);
  const refusal = violations[0];
  if (refusal !== undefined) {
    return [yield* raise(letError(refusal.message))];
  }
  const bindingName = letBindingName(segment)!;
  const hasValue = "value" in segment.props || "value" in segment.expressions;

  if (hasValue) {
    return yield* letValue(segment, bindingName);
  }

  // The region's foreground commands write their stdout into this binding
  // rather than to the reader; stderr stays diagnostic and is displayed (#441).
  const capturedChildren = yield* withRouting({ stdout: "capture", stderr: "forward" }, () =>
    expandSegmentsWithin(
      segment.children,
      parentMeta,
      parentProps,
      hideSet,
      counter,
      undefined,
      path,
      0,
      checkedFailures,
      environment,
      imports,
      returnBody,
      filesystem,
      outputFrame === undefined ? undefined : { ...outputFrame, private: true },
    ),
  );

  const expandedChildren = bodyHasOutput(segment.children)
    ? selectedOutput(outputFrame, capturedChildren)
    : capturedChildren;

  // The body reported these where they were created (§6.9). They are returned
  // before rendering or `select` folds them into text, so the binding stays
  // unset and the printed errors reach the document unchanged.
  const errors: ErrorSegment[] = [];
  for (const child of expandedChildren) {
    if (child.type === "error") {
      errors.push(child);
    }
  }
  if (errors.length > 0) {
    return errors;
  }

  const rendered = renderSegments(expandedChildren).replace(/\s+$/, "");

  // Apply CSS selector if select prop is present (spec §6.5)
  let captured = rendered;
  const selectProp = segment.props.select as string | undefined;
  if (typeof selectProp === "string" && selectProp.length > 0) {
    const tree = remark().parse(captured);
    // deno-lint-ignore no-explicit-any
    const node = cssSelect(selectProp, tree as any);
    if (node) {
      captured = "value" in node ? String(node.value) : mdastToString(node);
    }
  }

  const bindingEnv = yield* env;
  if (!bindingEnv) {
    return [yield* raise(letError("<Let> requires an evaluation environment."))];
  }
  bindingEnv.values[bindingName] = captured;
  return [];
}

/**
 * Bind the exact value `value` names, by reference.
 *
 * An expression is evaluated here, at this position in the body, against the
 * same layered environment and failure wrapper an expression prop uses — and
 * nothing more. Component props project through JSON on their way in; this one
 * does not, so a function, a class instance, `undefined` or a cyclic object
 * arrives in the binding as the object the expression produced.
 */
function* letValue(
  segment: Extract<Segment, { type: "component" }>,
  bindingName: string,
): Operation<ErrorSegment[]> {
  let value: unknown;
  if ("value" in segment.props) {
    value = segment.props.value;
  } else {
    try {
      value = yield* evaluateExpression(
        segment.expressions.value,
        "Let",
        "value",
        segment.projectedEnv,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return [
        yield* raise({
          type: "error",
          message: positioned(message, segment),
          source: "Let",
        }),
      ];
    }
  }

  // Read after the source succeeded: a refused or failed source writes nothing.
  const bindingEnv = yield* env;
  if (!bindingEnv) {
    return [yield* raise(letError("<Let> requires an evaluation environment."))];
  }
  bindingEnv.values[bindingName] = value;
  return [];
}

function eachError(message: string): ErrorSegment {
  return { type: "error", message, source: "Each" };
}

/**
 * Expand the body once per item, binding `let` to the item (spec §6.5 `<Each>`).
 *
 * Like `<If>` and `<Loop>`, it is not an observation boundary: errors it creates
 * itself — an unknown prop, a `let`/`as`/`in` that does not hold up — are
 * reported here, exactly once, and every iteration's segments come back already
 * reported and are handed on untouched.
 *
 * With `as`, a capture never swallows an error: when any iteration produced one,
 * no binding is created and the error segments stand in place of the capture.
 */
function* expandEach(
  segment: Extract<Segment, { type: "component" }>,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  /** The region a rendering iteration writes into; a captured one keeps its own. */
  owner: Segment[],
  path: string,
  /** Whether the region that caused this expansion grants recovery (§3.6). */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<Segment[]> {
  return yield* structural(
    segment,
    path,
    () => work(),
    outputFrame,
    eachCaptureBinding(segment) !== undefined,
  );

  function* work(): Operation<Segment[]> {
    // Decided from source alone, so the catalog is shared with validation. A
    // literal `in` is checked here too; an expression is a value the document
    // computes, and its answer is checked below where it arrives.
    const violations = eachViolations(segment);
    const refusal = violations[0];
    if (refusal !== undefined) {
      return [yield* raise(eachError(refusal.message))];
    }
    const name = eachItemBinding(segment)!;
    const asBinding = eachCaptureBinding(segment);

    let items: Json | undefined;
    if ("in" in segment.props) {
      items = segment.props.in;
    } else if ("in" in segment.expressions) {
      try {
        const resolved = yield* resolveExpressionProps(
          {},
          { in: segment.expressions.in },
          "Each",
          segment.projectedEnv,
        );
        items = resolved.in;
      } catch (error) {
        return [yield* raise(eachError(error instanceof Error ? error.message : String(error)))];
      }
    }
    if (!Array.isArray(items)) {
      return [yield* raise(eachError(eachItemsViolation(items)!.message))];
    }

    // Effective caller env honors projection through <Content />, mirroring
    // expandComponent, so a projected <Each> resolves both lexical caller
    // bindings and the current component's bindings.
    const contextEnv = yield* env;
    const callerEnv = layerEnvironments(segment.projectedEnv, contextEnv);
    const parentEvalScope = yield* evalScope;

    const enclosingLoop = yield* ActiveLoop.get();
    // A rendering iteration writes into the caller's region as it goes, so a
    // failure partway leaves the items it already produced behind. A captured one
    // builds a value instead: its buffer is private and never becomes output.
    const out: Segment[] = asBinding === undefined ? owner : [];
    for (const [iteration, item] of items.entries()) {
      yield* expandChildrenScoped(
        segment.children,
        callerEnv ?? undefined,
        { [name]: item },
        parentEvalScope ?? undefined,
        parentMeta,
        parentProps,
        hideSet,
        counter,
        out,
        extendPath(path, { f: "item", i: iteration }),
        checkedFailures,
        environment,
        imports,
        returnBody,
        filesystem,
        asBinding === undefined || outputFrame === undefined
          ? outputFrame
          : { ...outputFrame, private: true },
      );
      // A `<Break>` in the body exits the enclosing `<Loop>`, so the remaining
      // items are part of the work that iteration no longer does.
      if (enclosingLoop?.broken) {
        break;
      }
    }

    if (asBinding === undefined) {
      return [];
    }

    // A capture never swallows an error. The body reported these where they were
    // created (§6.9), so they are returned as they are: the printed errors reach the
    // document unchanged and the binding stays unset.
    const errors = out.filter((outSegment) => outSegment.type === "error");
    if (errors.length > 0) {
      return errors;
    }

    const captureEnv = yield* env;
    if (!captureEnv) {
      return [
        yield* raise(eachError('Prop "as" on <Each /> requires a parent evaluation environment.')),
      ];
    }
    captureEnv.values[asBinding] = renderSegments(
      bodyHasOutput(segment.children) ? selectedOutput(outputFrame, out) : out,
    );
    return [];
  }
}

/**
 * Anchor a printed error to the source location of the element that caused it.
 * Segments built without scanning a document carry no position; there the
 * message stands on its own.
 */
function positioned(message: string, segment: ComponentElement): string {
  const { position } = segment;
  if (!position) {
    return message;
  }
  const file = position.path === undefined ? "" : `${position.path}:`;
  return `${message} (${file}${position.line}:${position.column})`;
}

/**
 * One shared structural violation as the printed error expansion produces.
 *
 * The violation says which construct it belongs to and, when the check walked
 * past the element it was given, which element it is about — so an `<Else>`
 * mistake inside an `<If>` is still positioned where it was written.
 */
function structuralErrorSegment(
  violation: StructuralViolation,
  fallback: ComponentElement,
): ErrorSegment {
  return {
    type: "error",
    message: positioned(violation.message, violation.element ?? fallback),
    source: violation.source,
  };
}

function ifError(segment: ComponentElement, message: string): ErrorSegment {
  return { type: "error", message: positioned(message, segment), source: "If" };
}

/**
 * Expand the one branch the condition selects (spec §6.5 `<If>`). The other
 * branch is never expanded, so nothing in it imports a component, runs a code
 * block, creates a binding, or reaches a provider.
 *
 * `<If>` opens no binding scope: the selected branch expands in the enclosing
 * environment, so a `<Let>` it creates behaves like inline content and
 * stays available after `</If>`.
 *
 * It is not an observation boundary either. Errors it creates itself — a
 * missing condition, a condition expression that fails to evaluate, an unknown
 * prop, a malformed `<Else>` — are reported here, exactly once. Everything the
 * selected branch returns was already reported where it was produced and is
 * handed back untouched, so a `<Broken />` inside a selected branch settles
 * once, exactly as it would inline.
 */
/**
 * Surround one structural element's own work with its canonical observation.
 *
 * Structural syntax has no separate body to enter: the work it consumes starts
 * where the element does, so ACTIVE is published as the region begins and EXIT
 * when it ends. Written once here, so a construct that recurses and one that
 * selects a branch are observed the same way.
 */
function structural<T>(
  segment: { readonly name: string; readonly position?: SourcePosition },
  path: string,
  work: (request: ComponentExpansionRequest) => Operation<T>,
  /** The output region the element is written in. */
  frame: OutputFrame | undefined,
  /** Whether the element binds what it renders instead of rendering it. */
  bound = false,
): Operation<T> {
  return observeExpansion(
    snapshot(path, segment.name, segment.position),
    function* (observed, request) {
      // Before ACTIVE is published, so a host reading the request's phases
      // already knows where what the element renders goes.
      yield* placeContribution(request, frame, bound, true);
      observed.active();
      // Cancellation unless something says otherwise: the `finally` runs on an
      // unwind the work never returned from as well as on the two it did.
      let reason: "returned" | "failed" | "cancelled" = "cancelled";
      try {
        const value = yield* work(request);
        reason = "returned";
        return value;
      } catch (error) {
        reason = "failed";
        throw error;
      } finally {
        observed.settled(reason);
      }
    },
  );
}

function* expandIf(
  segment: ComponentElement,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  /** The region this renders into: the selected branch writes there directly. */
  owner: Segment[],
  path: string,
  /** Whether the enclosing region grants checked-failure recovery (§3.6). */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<void> {
  return yield* structural(segment, path, () => work(), outputFrame);

  function* work(): Operation<void> {
    // Decided from source alone and shared with validation: which props were
    // written, and how the body splits at its `<Else>`.
    const unknownProp = ifPropsViolation(segment);
    if (unknownProp !== undefined) {
      owner.push(yield* raise(ifError(segment, unknownProp.message)));
      return;
    }

    const structure = ifStructure(segment);
    if (structure.violations.length > 0) {
      for (const violation of structure.violations) {
        owner.push(yield* raise(structuralErrorSegment(violation, segment)));
      }
      return;
    }

    let condition: unknown;
    if ("condition" in segment.props) {
      condition = segment.props.condition;
    } else if ("condition" in segment.expressions) {
      try {
        // Evaluated directly rather than through resolveExpressionProps: that
        // helper normalizes its result through JSON, which rejects `undefined`,
        // rewrites `NaN` as `null`, and throws on a BigInt. A condition is
        // decided and discarded rather than passed on or recorded, so it takes
        // any JavaScript value and crosses no serialization boundary.
        condition = yield* evaluateExpression(
          segment.expressions.condition,
          "If",
          "condition",
          segment.projectedEnv,
        );
      } catch (error) {
        owner.push(
          yield* raise(ifError(segment, error instanceof Error ? error.message : String(error))),
        );
        return;
      }
    } else {
      owner.push(yield* raise(ifError(segment, ifConditionViolation(segment)!.message)));
      return;
    }

    const selected = !!condition;

    // The false arm belongs to `<Else>`, which is consumed above, so its frame is
    // added here — otherwise both arms of one `<If>` expand under one path.
    const branchPath =
      selected || structure.elseElement === undefined
        ? path
        : extendPath(
            path,
            elementFrame(
              structure.elseElement.name,
              elementSite(structure.elseElement.position, structure.elseIndex ?? 0),
            ),
          );

    const branch = function* (): Operation<void> {
      yield* expandSegmentsWithin(
        selected ? structure.whenTrue : structure.whenFalse,
        parentMeta,
        parentProps,
        hideSet,
        counter,
        owner,
        branchPath,
        0,
        checkedFailures,
        environment,
        imports,
        returnBody,
        filesystem,
        outputFrame,
      );
    };
    // The `<Else>` is an element of its own, and only when it is the arm that
    // runs: the unselected arm expands nothing, so it is told nothing.
    if (selected || structure.elseElement === undefined) {
      yield* branch();
      return;
    }
    yield* structural(structure.elseElement, branchPath, branch, outputFrame);
  }
}

function recordTerminalFailure(ledger: CheckedFailures | undefined, error: unknown): void {
  const release = ledger?.release;
  if (release === undefined || terminalTryFailure(error) === undefined) {
    return;
  }
  const current = asFailure(error);
  const previous = release.failure;
  if (
    previous === undefined ||
    previous === current ||
    firstCause(current, (cause) => (cause === previous ? previous : undefined)) !== undefined
  ) {
    release.failure = current;
  } else if (
    firstCause(previous, (cause) => (cause === current ? current : undefined)) === undefined
  ) {
    release.failure = new AggregateError([previous, current], previous.message, {
      cause: previous,
    });
  }
  if (release.failure !== undefined) {
    release.activate?.(release.failure);
  }
}

function terminalTryFailure(error: unknown): Error | undefined {
  return (
    durabilityFailure(error) ??
    filesFatalFailure(error) ??
    firstCause(error, (cause) =>
      cause instanceof InvocationTeardownError ? asFailure(error) : undefined,
    )
  );
}

function* expandTry(
  segment: ComponentElement,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  owner: Segment[],
  path: string,
  inherited: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined,
  outputFrame: OutputFrame | undefined,
): Operation<void> {
  yield* structural(
    segment,
    path,
    function* () {
      const structure = tryStructure(segment);
      if (structure.violations.length > 0) {
        for (const violation of structure.violations) {
          owner.push(yield* raise(structuralErrorSegment(violation, violation.element ?? segment)));
        }
        return;
      }
      const surrounding = yield* env;
      const mode = (yield* ErrorMode.get()) ?? "print";
      const loop = yield* ActiveLoop.get();
      const release = inherited?.release ?? {};
      const attempt: CheckedFailures = {
        ...inherited,
        authorized: false,
        failure: undefined,
        release,
      };
      let pending: Error | undefined;
      let finished = false;
      let finalizerEntered = false;
      let finalizerCompleted = false;
      const unchecked: ErrorSegment[] = [];

      function* phase(
        children: Segment[],
        element: ComponentElement | undefined,
        ledger: CheckedFailures,
        local: EvalEnv | undefined,
        errorMode: ErrorMode,
      ): Operation<void> {
        const phasePath =
          element === undefined
            ? path
            : extendPath(path, elementFrame(element.name, elementSite(element.position, 0)));
        const expand = function* (): Operation<void> {
          yield* withInvocation(
            function* (invocation) {
              yield* provideEvalScope(invocation.evalScope);
              yield* provideRetain(invocation.evalScope);
              if (local !== undefined) {
                yield* provideEnv(local);
              }
              yield* ErrorMode.set(errorMode);
              ledger.phase = invocation;
              ledger.phaseProjection = yield* ActiveProjection.get();
              yield* expandSegmentsWithin(
                children,
                parentMeta,
                parentProps,
                hideSet,
                counter,
                owner,
                phasePath,
                0,
                ledger,
                environment,
                imports,
                returnBody,
                filesystem,
                outputFrame,
              );
              if (ledger.release?.failure !== undefined) {
                throw ledger.release.failure;
              }
              yield* refuseCheckedFailure(ledger);
            },
            undefined,
            undefined,
            (error) => recordTerminalFailure(ledger, error),
          );
        };
        if (element === undefined) {
          yield* expand();
        } else {
          yield* structural(element, phasePath, expand, outputFrame);
        }
      }

      function* finalize(): Operation<void> {
        if (structure.finalizer === undefined) {
          return;
        }
        const ledger: CheckedFailures = {
          ...containedLedger(inherited),
          release,
          ignoredBreak: loop?.broken ? loop : inherited?.ignoredBreak,
        };
        try {
          yield* phase(
            structure.finalizer.children,
            structure.finalizer,
            ledger,
            surrounding,
            mode,
          );
        } catch (error) {
          const later = asFailure(error);
          pending =
            pending === undefined
              ? later
              : new AggregateError([pending, later], pending.message, { cause: pending });
        }
        if (ledger.failure !== undefined) {
          unchecked.push(ledger.failure);
        }
        finalizerCompleted = true;
      }

      function settledFailure(): Error | undefined {
        const teardown = release.failure;
        return pending === undefined
          ? teardown
          : teardown === undefined || teardown === pending
            ? pending
            : new AggregateError([pending, teardown], pending.message, { cause: pending });
      }

      yield* scoped(function* () {
        yield* ensure(function* () {
          const terminal = terminalTryFailure(settledFailure());
          if (terminal !== undefined) {
            throw terminal;
          }
          if (!finished && inherited?.cancellation?.() !== "terminal") {
            return;
          }
          if (!finalizerEntered && structure.finalizer !== undefined) {
            finalizerEntered = true;
            yield* finalize();
          }
          if (
            finalizerEntered &&
            !finalizerCompleted &&
            inherited?.cancellation?.() !== "terminal"
          ) {
            return;
          }
          const fatal = terminalTryFailure(settledFailure());
          if (fatal !== undefined) {
            throw fatal;
          }
          if (inherited !== undefined && !inherited.authorized) {
            inherited.failure ??= unchecked[0];
          }
          if (pending !== undefined) {
            throw pending;
          }
        });
        try {
          yield* phase(
            structure.body,
            undefined,
            attempt,
            surrounding,
            mode === "print" ? "output" : mode,
          );
        } catch (error) {
          pending = asFailure(error);
        }
        if (release.failure !== undefined || terminalTryFailure(pending) !== undefined) {
          finished = true;
          return;
        }
        if (pending !== undefined && structure.catcher !== undefined) {
          const local = spawnEnvironment(surrounding);
          if (structure.binding !== undefined) {
            local.values[structure.binding] = pending;
          }
          pending = undefined;
          const ledger: CheckedFailures = { ...containedLedger(inherited), release };
          try {
            yield* phase(structure.catcher.children, structure.catcher, ledger, local, mode);
          } catch (error) {
            pending = asFailure(error);
          }
          if (ledger.failure !== undefined) {
            unchecked.push(ledger.failure);
          }
        } else if (attempt.failure !== undefined) {
          unchecked.push(attempt.failure);
        }
        finished = true;
        if (terminalTryFailure(settledFailure()) !== undefined) {
          return;
        }
        if (structure.finalizer !== undefined) {
          yield* scoped(function* () {
            const begin = withResolvers<void>();
            const task = yield* spawnTask(function* () {
              yield* begin.operation;
              yield* finalize();
            });
            yield* ensure(function* () {
              if (inherited?.cancellation?.() === "terminal") {
                yield* task;
              }
            });
            finalizerEntered = true;
            begin.resolve();
            yield* task;
          });
        }
      });
    },
    outputFrame,
  );
}

function switchError(segment: ComponentElement, message: string): ErrorSegment {
  return { type: "error", message: positioned(message, segment), source: "Switch" };
}

function caseError(segment: ComponentElement, message: string): ErrorSegment {
  return { type: "error", message: positioned(message, segment), source: "Case" };
}

/**
 * The value a `<Switch>` or a `<Case>` compares with, exactly as written.
 *
 * Three spellings reach here, and the reading a structural operand needs is the
 * same for all three: the value the author's own expression produced. The
 * scanner resolves what it can read as JSON into `props` and keeps the authored
 * text beside it, so that text is evaluated in preference to the reading of it
 * — `undefined` stays `undefined`, `NaN` stays `NaN`, and an object stays the
 * object it was rather than a copy that no longer compares equal to itself.
 * A prop the scanner could not read at all is an ordinary expression, and a
 * quoted attribute is the string the author typed.
 */
function* structuralOperand(segment: ComponentElement, construct: string): Operation<unknown> {
  const authored = segment.authoredExpressions?.value;
  if (authored !== undefined) {
    return yield* evaluateExpression(authored, construct, "value", segment.projectedEnv);
  }
  if ("value" in segment.expressions) {
    return yield* evaluateExpression(
      segment.expressions.value,
      construct,
      "value",
      segment.projectedEnv,
    );
  }
  return segment.props.value;
}

/**
 * Expand the one `<Case>` the selector selects (spec §6.5 `<Switch>`). Every
 * other branch is never expanded, so nothing in it imports a component, runs a
 * code block, creates a binding, or reaches a provider — and neither does a
 * matcher written after the one that matched.
 *
 * The whole body's structure is decided from source first, so a malformed
 * branch stops the selector too: a switch that could not be read chooses
 * nothing rather than choosing from part of what was written.
 *
 * The selected case is transparent, exactly as a selected `<If>` branch is. It
 * opens no binding scope, no observation boundary and no loop boundary: a
 * `<Let>` it creates stays available after `</Switch>`, a `<Return>` reserves
 * the value body that owns the switch, and a `<Break>` exits the loop that
 * lexically encloses it. Errors the construct creates itself — a broken
 * structure, a selector or matcher that fails to evaluate — are reported here,
 * exactly once.
 */
function* expandSwitch(
  segment: ComponentElement,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  /** The region this renders into: the selected case writes there directly. */
  owner: Segment[],
  path: string,
  /** Whether the enclosing region grants checked-failure recovery (§3.6). */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<void> {
  return yield* structural(segment, path, () => work(), outputFrame);

  function* work(): Operation<void> {
    // Decided from source alone and shared with validation: which props were
    // written, and how the body divides into branches.
    const structure = switchStructure(segment);
    if (structure.violations.length > 0) {
      for (const violation of structure.violations) {
        owner.push(yield* raise(structuralErrorSegment(violation, segment)));
      }
      return;
    }

    let selector: unknown;
    try {
      selector = yield* structuralOperand(segment, "Switch");
    } catch (error) {
      owner.push(
        yield* raise(switchError(segment, error instanceof Error ? error.message : String(error))),
      );
      return;
    }

    let selected: SwitchCase | undefined;
    for (const candidate of structure.matching) {
      let matcher: unknown;
      try {
        matcher = yield* structuralOperand(candidate.element, "Case");
      } catch (error) {
        owner.push(
          yield* raise(
            caseError(candidate.element, error instanceof Error ? error.message : String(error)),
          ),
        );
        return;
      }
      // The `===` operator, and nothing else: `NaN` matches no case including one
      // written `NaN`, `0` and `-0` are the same value, and two objects match only
      // when they are the same object.
      if (selector === matcher) {
        selected = candidate;
        break;
      }
    }

    const chosen = selected ?? structure.fallback;
    if (chosen === undefined) {
      return;
    }

    // The selected `<Case>` is consumed above and never reaches dispatch, so its
    // frame is added here — otherwise corresponding children of two branches
    // would expand under one path (§5.6).
    const casePath = extendPath(
      path,
      elementFrame(chosen.element.name, elementSite(chosen.element.position, chosen.index)),
    );
    // The chosen `<Case>` is an element of its own; the ones that were not
    // chosen expand nothing and are told nothing.
    yield* structural(
      chosen.element,
      casePath,
      () =>
        expandSegmentsWithin(
          chosen.element.children,
          parentMeta,
          parentProps,
          hideSet,
          counter,
          owner,
          casePath,
          0,
          checkedFailures,
          environment,
          imports,
          returnBody,
          filesystem,
          outputFrame,
        ),
      outputFrame,
    );
  }
}

function loopError(segment: ComponentElement, message: string): ErrorSegment {
  return { type: "error", message: positioned(message, segment), source: "Loop" };
}

function breakError(segment: ComponentElement, message: string): ErrorSegment {
  return { type: "error", message: positioned(message, segment), source: "Break" };
}

/**
 * The bound a `<Loop>` runs to, `undefined` when it states none, or why the
 * prop rejects it. The caller turns the failure into a positioned printed error,
 * because it is the one that raises.
 */
function* resolveLoopBound(segment: ComponentElement): Operation<Result<number | undefined>> {
  if (!loopStatesBound(segment)) {
    return Ok(undefined);
  }
  let max: Json;
  if ("max" in segment.props) {
    max = segment.props.max;
  } else {
    try {
      const resolved = yield* resolveExpressionProps(
        {},
        { max: segment.expressions.max },
        "Loop",
        segment.projectedEnv,
      );
      max = resolved.max;
    } catch (error) {
      return Err(error);
    }
  }

  return loopBound(segment, max);
}

/**
 * Expand a repetition (spec §6.5 `<Loop>`). The body expands in document order
 * at most `max` times, and reaching `max` completes the loop normally —
 * exhaustion is not a failure. Whether an exhausted loop means success is the
 * surrounding document's error mode to state.
 *
 * Without a `max` the body repeats until a `<Break>`, a failure or cancellation.
 * Nothing limits how long that is, so between iterations such a loop also lets
 * cancellation in, stops once a checked failure has ended the run's work, and
 * lets go of the empty text the iteration left.
 *
 * `<Loop>` opens no binding scope. Every iteration expands in the enclosing
 * environment, so an iteration reads what earlier ones bound and the final
 * values stay readable after `</Loop>`.
 *
 * Like `<If>` it is not an observation boundary: it reports the errors it
 * creates itself and hands the body's segments back untouched. It adds no
 * error mode either — under a throwing error mode the first failure ends the
 * loop by propagating out of it, and under a printing one the printed error
 * renders and the next iteration runs.
 *
 * The loop writes its own execution records: one entry per iteration entered,
 * carrying that iteration's zero-based identity, and one terminal entry saying
 * the loop finished and how. They are written by the loop rather than derived
 * from whatever the body happened to journal, so an empty body is on the record
 * exactly like a busy one, and exhaustion, `<Break>` and failure are read from
 * the terminal entry instead of inferred. An interrupted loop has no terminal
 * entry — see `LoopOutcome`.
 */
function* expandLoop(
  segment: ComponentElement,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  /** The region this renders into: each iteration writes there as it runs. */
  owner: Segment[],
  path: string,
  /** Whether the enclosing region grants checked-failure recovery (§3.6). */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<void> {
  return yield* structural(segment, path, () => work(), outputFrame);

  function* work(): Operation<void> {
    const unknownProp = loopPropsViolation(segment);
    if (unknownProp !== undefined) {
      owner.push(yield* raise(loopError(segment, unknownProp.message)));
      return;
    }

    if ("name" in segment.expressions) {
      owner.push(
        yield* raise(loopError(segment, 'Prop "name" on <Loop /> must be a string literal.')),
      );
      return;
    }
    const name = segment.props.name;
    if (name !== undefined && (typeof name !== "string" || name.length === 0)) {
      owner.push(
        yield* raise(loopError(segment, 'Prop "name" on <Loop /> must be a non-empty string.')),
      );
      return;
    }

    const bound = yield* resolveLoopBound(segment);
    if (!bound.ok) {
      owner.push(yield* raise(loopError(segment, bound.error.message)));
      return;
    }

    // Taken from the shared block counter, so every `<Loop>` an execution enters
    // — including each entry into a nested one — has a distinct identity that
    // lands the same way on replay.
    const identity: LoopIdentity = {
      id: counter.next(),
      ...(name === undefined ? {} : { name }),
      ...(segment.position === undefined ? {} : { position: segment.position }),
    };

    const max = bound.value;
    const frame: LoopFrame = { broken: false };
    const reached = new Set<string>();
    let turn = performance.now();
    let started = 0;
    let stopped = false;

    try {
      yield* scoped(function* () {
        yield* ActiveLoop.set(frame);
        for (let iteration = 0; max === undefined || iteration < max; iteration++) {
          yield* recordIteration(identity, iteration);
          started = iteration + 1;
          const start = owner.length;
          yield* expandSegmentsWithin(
            segment.children,
            parentMeta,
            parentProps,
            hideSet,
            counter,
            owner,
            extendPath(path, { f: "iter", i: iteration }),
            0,
            checkedFailures,
            environment,
            imports,
            returnBody,
            filesystem,
            outputFrame,
          );
          if (max === undefined) {
            releaseEmptyText(owner, start, outputFrame, reached);
          }
          if (frame.broken) {
            break;
          }
          if (max === undefined) {
            // Middleware can answer a checked failure instead of throwing it. The
            // run has still failed and starts no later work, so nothing in this
            // body would run again, a <Break> included.
            if (checkedFailures?.failure !== undefined) {
              stopped = true;
              break;
            }
            // A body that never waits would otherwise hold the event loop, and
            // whatever cancels this run would never get a turn to do it. By
            // elapsed time rather than every pass, because a timer can cost
            // milliseconds and a replay passes quickly.
            if (performance.now() - turn >= LOOP_TURN_MS) {
              yield* sleep(0);
              turn = performance.now();
            }
          }
        }
      });
    } catch (error) {
      // A durability failure is not an outcome of the loop's work, and recording
      // one would reach the journal twice over: it appends an entry on top of a
      // journal already known not to describe this run, and on replay it consumes
      // a terminal entry an earlier run wrote — which is how a stale journal
      // would quietly hand this loop a different outcome. The durability failure
      // stays the primary error.
      const durability = durabilityFailure(error);
      if (durability !== undefined) {
        // The durability failure itself, not whatever wrapped it. A teardown
        // aggregate or an AggregateError says how the failure travelled, not what
        // went wrong, and the caller has to see which journal entry stopped
        // describing this run.
        throw durability;
      }
      // An ordinary document failure is the loop's own outcome. Recorded from the
      // catch rather than a destructor: this frame is still live here, so the
      // entry lands in the journal before the failure leaves the loop.
      try {
        yield* recordOutcome(identity, { iterations: started, outcome: "error" });
      } catch (recording) {
        // Recording found the journal recording a different outcome. That is the
        // more fundamental failure and becomes the primary one, but the document
        // failure that reached it is what the author has to fix.
        if (recording instanceof Error && recording.cause === undefined) {
          recording.cause = error;
        }
        throw recording;
      }
      throw error;
    }

    const outcome: LoopOutcome = frame.broken ? "break" : stopped ? "error" : "exhausted";
    yield* recordOutcome(identity, { iterations: started, outcome });
  }
}

/**
 * Exit the nearest enclosing `<Loop>` (spec §6.5 `<Break>`).
 *
 * Marking the frame is the whole effect: `expandSegments` sees the mark after
 * this element and stops, so the rest of the iteration expands no content,
 * imports no component, runs no block, and writes no journal entry. Everything
 * the iteration produced before the mark stands.
 *
 * A malformed `<Break>` performs no control action. Only a well-formed one
 * carries the author's instruction, so the printed error settles under the
 * ambient error mode — aborting under a throwing one, rendering under a printing
 * one while the loop runs on — rather than a rejected element also ending the
 * loop.
 */
function* expandBreak(
  segment: ComponentElement,
  loop: LoopFrame | undefined,
): Operation<Segment[]> {
  const violations = breakElementViolations(segment);

  if (loop && violations.length === 0) {
    loop.broken = true;
    return [];
  }

  if (!loop) {
    violations.unshift(strayBreakMessage());
  }

  const reported: Segment[] = [];
  for (const violation of violations) {
    reported.push(yield* raise(breakError(segment, violation)));
  }
  return reported;
}

/**
 * The environment one spawned child starts from (spec §6.5 `<Spawn>`).
 *
 * Shallow snapshots of both maps: the durable values the `<All>` was reached
 * with, and the private live overlay beside them. Ordinary binding values are
 * carried by identity — isolating what an author deliberately bound inside an
 * object is not this construct's business — while the maps themselves are the
 * child's own, so a name one child binds or rebinds is invisible to its
 * siblings and to the work after `</All>`.
 */
function spawnEnvironment(incoming: EvalEnv | undefined): EvalEnv {
  const child: EvalEnv = { values: { ...(incoming?.values ?? {}) } };
  const overlay = liveEnvironment(child);
  if (incoming !== undefined) {
    Object.assign(overlay.values, liveEnvironment(incoming).values);
  }
  return child;
}

/**
 * Expand one `<Spawn>` body into the emission runs its child closes with.
 *
 * Everything mutable the ordinary walk threads is allocated here rather than
 * inherited: the binding environment and its live overlay, an eval scope the
 * child owns and whose resources die with it, a block counter, a private
 * segment buffer, a checked-failure ledger and a copy of the hide set.
 * Concurrent children therefore share immutable inputs and nothing else.
 *
 * The outer `<Return>` and `<Loop>` owners are cleared: several children
 * running at once may not race to select one enclosing value or decide one
 * enclosing loop, and the structural rule already refused the elements that
 * would try. A `<Loop>` or value component created wholly inside the child
 * establishes its own owner exactly as it does anywhere else.
 */
function spawnChild(
  spawn: SpawnRegion,
  incoming: EvalEnv | undefined,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  path: string,
  inherited: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
  cancellation?: () => "terminal" | "resumable",
): Operation<SpawnRendering> {
  return scoped(function* () {
    const childFrame =
      outputFrame === undefined
        ? undefined
        : { ...outputFrame, marks: new WeakMap<Segment, readonly string[]>() };
    yield* provideEnv(spawnEnvironment(incoming));
    yield* provideEvalScope(yield* useEvalScope());
    yield* ActiveLoop.set(undefined);
    // The `<Spawn>` is consumed by its `<All>` and never reaches dispatch, so
    // its frame is added here — otherwise every child of one `<All>` would
    // expand under one path (§5.6).
    const childPath = extendPath(
      path,
      elementFrame(spawn.element.name, elementSite(spawn.element.position, spawn.ordinal)),
    );
    const segments: Segment[] = [];
    // A fresh record with the inherited recovery, like a contained invocation's:
    // a checked command failure inside one child fails that child, and a
    // sibling's walk is not stopped by a ledger it does not own.
    const ledger = { ...containedLedger(inherited), cancellation };
    // Runs rather than one joined string. What a child produced is prose, or a
    // program's approved source, or both in order — and exact presentation is a
    // provenance this execution recorded against the segments it marked. Those
    // segments do not leave the child, so the child states what they were: a
    // string would arrive in the caller as prose, and a durable close holding
    // one could not say otherwise on a replay either.
    const runs: SpawnRun[] = [];
    // Each child the `<All>` actually runs is its own element, observed on its
    // own: real siblings reach their phases independently of each other. What
    // it rendered is offered to a host following it before its `<All>` joins.
    yield* structural(
      spawn.element,
      childPath,
      function* (request) {
        // A host following this child reads where each of its commands
        // stands in what it renders.
        // Where the text it renders may still be left out of an <Output>, only
        // that <Output> tells what will be kept.
        const followed = contributionBox(request) !== undefined;
        const selects =
          childFrame !== undefined && childFrame.declared && !childFrame.active
            ? childFrame
            : undefined;
        const expand = () =>
          expandSegmentsWithin(
            spawn.element.children,
            parentMeta,
            parentProps,
            new Set(hideSet),
            createBlockCounter(),
            segments,
            childPath,
            0,
            ledger,
            environment,
            imports,
            undefined,
            filesystem,
            childFrame,
          );
        const region: FollowedRendering = { buffer: segments, from: () => 0, region: request };
        yield* followed
          ? FollowedRendering.with(
              selects === undefined ? region : selectingPart(region, selects, 0, false),
              expand,
            )
          : expand();
        runs.push(...spawnRuns(segments, childFrame, environment));
        yield* contribute(request, runs.map((run) => run.text).join(""));
      },
      childFrame,
    );
    yield* refuseCheckedFailure(ledger);
    return { runs };
  });
}

/**
 * Tell a host following this request when what the element renders does not
 * stand where the element is written: it binds it, or its region is captured
 * or private. Outside the `<Output>` regions of a body that selects, a call's
 * rendering is kept whole if a selected region is reached in it and dropped
 * otherwise, so that stays undecided until the call returns. A structural
 * element renders nothing of its own: each step in it answers for itself.
 *
 * Presentation only, and only for the trusted host that opened the request's
 * box. What renders, and where, is decided exactly as it is without it.
 */
function* placeContribution(
  request: ComponentExpansionRequest,
  frame: OutputFrame | undefined,
  bound: boolean,
  structuralElement: boolean,
): Operation<void> {
  const box = contributionBox(request);
  if (box === undefined) {
    return;
  }
  // A `<Let>` capture is a routing region whether or not an output frame is
  // open, and everything expanded inside it renders into its binding.
  const captured = (yield* declaredRouting())?.stdout === "capture";
  if (bound || captured || frame?.private === true) {
    box.elsewhere = true;
  } else if (frame?.declared === true && !frame.active && !structuralElement) {
    box.selecting = true;
  }
}

/** Offer what an element rendered at its site to the host following its request. */
function* contribute(request: ComponentExpansionRequest, text: string): Operation<void> {
  const box = contributionBox(request);
  if (box !== undefined && text.length > 0 && (yield* retainsOptionalText(text))) {
    box.rendered = text;
  }
}

/** What one `<Spawn>` rendered, as the runs its `<All>` appends. */
function spawnRuns(
  segments: Segment[],
  childFrame: OutputFrame | undefined,
  environment: ExecutionEnvironment | undefined,
): SpawnRun[] {
  const runs: SpawnRun[] = [];
  for (const segment of selectedOutput(childFrame, segments)) {
    const text = renderSegment(segment);
    const selection = [...(childFrame?.marks.get(segment) ?? [])].sort();
    if (text === "" && selection.length === 0) {
      continue;
    }
    const exact = exactly(environment?.sourceSegments, segment);
    const previous = runs[runs.length - 1];
    if (
      previous !== undefined &&
      previous.exact === exact &&
      previous.selection.length === selection.length &&
      previous.selection.every((source, index) => source === selection[index])
    ) {
      previous.text += text;
    } else {
      runs.push({ text, exact, selection });
    }
  }
  return runs;
}

/**
 * Run the children of an `<All>` at the same time (spec §6.5 `<All>`).
 *
 * The children are durable coroutines of the one that reached the `<All>`,
 * allocated in source order before any of them starts, so identity comes from
 * where a `<Spawn>` was written and never from the order work was scheduled in.
 * `durableAll()` is the whole join: it allocates those identities, returns the
 * results in input order, reuses a completed child's recorded close on replay,
 * and cancels unfinished siblings when one fails.
 *
 * Nothing is appended until the join succeeds. Each child renders into a buffer
 * of its own, and the strings are written to the caller's region in authored
 * order afterwards — so which child finished first may decide when its durable
 * records append, and never what the document renders. A failed or cancelled
 * join appends none of them.
 *
 * Expansion driven without a journal — a test, a tool describing a document —
 * runs the same children on the same join without durable identities, exactly
 * as `<Loop>` records nothing there and behaves identically otherwise.
 */
function* expandAll(
  segment: ComponentElement,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  /** The region this renders into, once every child has succeeded. */
  owner: Segment[],
  path: string,
  /** Whether the enclosing region grants checked-failure recovery (§3.6). */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<void> {
  return yield* structural(segment, path, () => work(), outputFrame);

  function* work(): Operation<void> {
    // Decided from source alone and shared with validation, completely, before a
    // child is constructed: a malformed `<All>` starts none of them.
    const structure = allStructure(segment);
    if (structure.violations.length > 0) {
      for (const violation of structure.violations) {
        owner.push(yield* raise(structuralErrorSegment(violation, segment)));
      }
      return;
    }

    // Read once, here: every child starts from the same incoming snapshot, and
    // reading it inside a child would let whichever ran first decide what the
    // others saw.
    const incoming = yield* env;
    const children = structure.spawns.map(
      (spawn) => (cancellation: () => "terminal" | "resumable") =>
        spawnChild(
          spawn,
          incoming,
          parentMeta,
          parentProps,
          hideSet,
          path,
          checkedFailures,
          environment,
          imports,
          filesystem,
          outputFrame,
          cancellation,
        ),
    );

    const scope = yield* useScope();
    const enclosing = checkedFailures?.cancellation ?? (() => "resumable");
    let abandoned = false;
    const childCancellation: () => "terminal" | "resumable" = () =>
      abandoned ? "terminal" : enclosing();
    const rendered =
      scope.get(DurableContext) === undefined
        ? yield* all(
            children.map((child) =>
              (function* () {
                try {
                  return yield* child(childCancellation);
                } catch (error) {
                  abandoned = true;
                  throw error;
                }
              })(),
            ),
          )
        : (yield* durableAll(
            children.map(
              (child) =>
                (cancellation): Workflow<Json> =>
                  ephemeral(retained(child(cancellation), checkedFailures)),
            ),
            { cancellation: enclosing },
          )).map(readEmissions);

    for (const child of rendered) {
      for (const run of child.runs) {
        // One segment per run, and the exact ones are marked again here: the
        // record is keyed by segment identity, and these segments are this
        // region's, not the child's. A child that ran on a previous attempt says
        // what its runs were through its own durable close, so a replay marks
        // exactly what the live run marked.
        const segment: Segment = { type: "text", content: run.text };
        owner.push(segment);
        markSelection(outputFrame, [segment], run.selection);
        if (run.exact) {
          markExactSource(environment?.sourceSegments, [segment]);
        }
      }
    }
  }
}

interface SpawnRun {
  text: string;
  readonly exact: boolean;
  readonly selection: string[];
}

interface SpawnRendering {
  readonly runs: SpawnRun[];
}

function retained(
  child: Operation<SpawnRendering>,
  ledger: CheckedFailures | undefined,
): Operation<Json> {
  return (function* (): Operation<Json> {
    try {
      const rendering = yield* child;
      return {
        runs: rendering.runs.map((run) => ({
          text: run.text,
          exact: run.exact,
          selection: run.selection,
        })),
      };
    } catch (error) {
      recordTerminalFailure(ledger, error);
      if (terminalTryFailure(error) !== undefined) {
        ledger?.publicationFailure?.(asFailure(error));
      }
      throw error;
    }
  })();
}

/** What a child's retained close is refused with when it will not read. */
const UNREADABLE_RUNS =
  "a spawned child's retained close cannot be read as what it rendered, so this run cannot " +
  "rebuild the document that child produced. A history is read whole or not at all.";

/**
 * The runs a child closed with, read back from what the journal holds.
 *
 * Parsed whole, and refused whole. A replay hands back whatever the history has;
 * skipping a member it cannot read, or reading a value that is not a list of
 * runs as an empty one, would publish a document missing exactly the part that
 * could not be read — and it would look like a document that rendered nothing
 * there. So every member is checked, the shape is closed at the three members a
 * run has, and anything else fails this run rather than shortening its output.
 */
function readEmissions(value: Json): SpawnRendering {
  if (!isJsonObject(value) || Object.keys(value).length !== 1 || !Array.isArray(value.runs)) {
    throw new StaleInputError(UNREADABLE_RUNS);
  }
  const runs: SpawnRun[] = [];
  for (const entry of value.runs) {
    if (!isJsonObject(entry)) {
      throw new StaleInputError(UNREADABLE_RUNS);
    }
    const { text, exact, selection } = entry;
    if (
      Object.keys(entry).length !== 3 ||
      typeof text !== "string" ||
      typeof exact !== "boolean" ||
      !Array.isArray(selection)
    ) {
      throw new StaleInputError(UNREADABLE_RUNS);
    }
    const sources: string[] = [];
    for (const source of selection) {
      if (typeof source !== "string" || sources.includes(source)) {
        throw new StaleInputError(UNREADABLE_RUNS);
      }
      sources.push(source);
    }
    runs.push({ text, exact, selection: sources });
  }
  return { runs };
}

function printErrorsPropError(segment: ComponentElement, message: string): ErrorSegment {
  return { type: "error", message: positioned(message, segment), source: "PrintErrors" };
}

/**
 * Continue past ordinary component failures in this region (spec §6.8.1
 * `<PrintErrors>`).
 *
 * The body expands as structured segments rather than a rendered string: this
 * is a region of the caller's document, expanded in the caller's own frame,
 * that happens to continue after an ordinary component failure.
 *
 * The element names a region and nothing else, so it takes no props at all —
 * including `as` and `slot`, which are ordinary prop entries here rather than
 * fields of their own. An invalid element performs no action: the body is not
 * expanded and a prop expression is never evaluated, because the mistake is the
 * prop being written at all rather than anything its value turns out to be.
 */
function* expandPrintErrors(
  segment: ComponentElement,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  /** The region this renders into: it writes there rather than returning. */
  owner: Segment[],
  path: string,
  /** The ledger this region grants recovery on top of (§3.6). */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<void> {
  const refusal = printErrorsViolations(segment)[0];
  if (refusal !== undefined) {
    owner.push(yield* raise(printErrorsPropError(segment, refusal.message)));
    return;
  }

  yield* scoped(function* () {
    yield* usePrintErrors();
    // The element the document was written with is the origin of the permission
    // to print a checked command failure and continue. It is handed to this
    // body's expansion by hand, so nothing outside the document can hold it.
    return yield* expandSegmentsWithin(
      segment.children,
      parentMeta,
      parentProps,
      hideSet,
      counter,
      owner,
      path,
      0,
      // The region grants recovery for the work it causes, and a failure it
      // recovers is not one the run suffered.
      recoveringLedger(checkedFailures),
      environment,
      imports,
      returnBody,
      filesystem,
      outputFrame,
    );
  });
}

function* expandComponent(
  name: string,
  props: Record<string, Json>,
  expressions: Record<string, string>,
  /** Authored text of the props the scanner resolved into `props` (§6.5). */
  authoredExpressions: Record<string, string>,
  children: Segment[],
  selfClosing: boolean,
  hideSet: Set<string>,
  counter: BlockCounter,
  projectedEnv: EvalEnv | undefined,
  position: SourcePosition | undefined,
  /** The invoking frame's meta and props, for content this element projects. */
  callerMeta: Record<string, unknown>,
  callerProps: Record<string, Json>,
  /**
   * The caller's output owner, when this invocation renders into it. An
   * invocation captured with `as` produces a binding rather than output and
   * passes none, so what its body rendered before failing stays out of the
   * document (§6.9).
   */
  owner: Segment[] | undefined,
  path: string,
  /**
   * Whether the element that invoked this sits inside a `<PrintErrors>` region.
   *
   * The recovery travels with the invocation because the element is the
   * region's own text: a component written inside the region is part of what
   * the region asked to print, and its body's commands are covered exactly as a
   * block written there would be.
   */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<Segment[]> {
  // Surrounded before resolution, props validation or any body: what an
  // observer is offered is the whole of this element's expansion, including
  // the parts that decide whether it has one.
  return yield* observeExpansion(snapshot(path, name, position), (observed, request) =>
    work(observed, request),
  );

  // Render the selected segments only when the host is following this request.
  function* record(
    request: ComponentExpansionRequest,
    segments: Segment[],
    start = 0,
  ): Operation<void> {
    const box = contributionBox(request);
    if (box === undefined) {
      return;
    }
    const selected = start === 0 ? segments : segments.slice(start);
    if (box.selecting === true) {
      // Decided now that it has returned: kept whole where a region it reached
      // was selected, and left out otherwise.
      box.selecting = undefined;
      if (
        outputFrame === undefined ||
        !selectionSources(outputFrame, selected).includes(outputFrame.source)
      ) {
        box.elsewhere = true;
        return;
      }
    }
    if (selected.length === 0) {
      return;
    }
    if (selected.some((segment) => segment.type === "error")) {
      return;
    }
    yield* contribute(request, renderSegments(selected));
  }

  function* work(
    observed: ObservedExpansion,
    request: ComponentExpansionRequest,
  ): Operation<Segment[]> {
    // `as` is a literal prop (§6.5), so whether this call binds is known here.
    yield* placeContribution(request, outputFrame, capturedBinding(props.as) !== undefined, false);
    // Cycle detection — Prosser's algorithm
    if (hideSet.has(name)) {
      return [
        yield* raise({
          type: "error",
          message: `Cycle detected: ${name} is already being expanded (hide set: ${[...hideSet].join(" → ")})`,
          source: name,
        }),
      ];
    }

    if (hideSet.size >= MAX_EXPANSION_DEPTH) {
      return [
        yield* raise({
          type: "error",
          message: `Maximum expansion depth (${MAX_EXPANSION_DEPTH}) exceeded`,
          source: name,
        }),
      ];
    }

    let imported: ComponentDefinition | FunctionComponentDefinition;
    let importedOwner: DurablePosition | undefined;
    let admissions = 0;
    const admitted = (coordinate: DurablePosition): void => {
      admissions += 1;
      importedOwner = admissions === 1 ? coordinate : undefined;
    };
    // Opened before the ask and settled the moment it answers, however it
    // answered: what canonical resolution selected here is what decides whether
    // this invocation is in one of this execution's identity domains, and nothing
    // on the answer or in the chain carries it (`invocation-identity.ts`).
    //
    // The frame is this dispatch's closure, and the terminal built for this one
    // import is the only thing that can select into it. That is what makes it this
    // invocation's own: a sibling `<Spawn>` resolving the same name at the same
    // time has its own frame behind its own terminal, and a handler delegating
    // through any number of descendant scopes still arrives at this one.
    const selection = environment?.componentIdentity?.beginImport(name);
    let selected: IdentityDomain | undefined;
    let dispatcher: FunctionComponent | undefined;
    /**
     * Whether canonical execution answered this import for a name it closed.
     *
     * The provenance exact source is read from. An open import's answer — the
     * chain's, unverified — never sets it, so nothing a handler writes into a
     * definition can reach the presentation decision below.
     */
    let authorizedCanonically = false;
    try {
      // The public chain answers, and canonical execution decides whether the
      // answer is one it produced. In a closed execution — one holding a
      // component bundle, a generated fragment holding an allowlist — a handler
      // may observe this import, delegate it, and refuse it by throwing; nothing
      // it returns is invoked. Without an environment the answer is whatever the
      // chain produced, exactly as it always was.
      // The offer is open for exactly this ask. Middleware composes inside it and
      // may observe, delegate or refuse the import; what it cannot do is obtain
      // the declaration for an element that did not author it, because the offer
      // is made from the closure the segments being expanded carry, is spent by
      // whatever asks first, and authorizes only the answer it produced itself.
      const offered = environment?.installedComponents?.offer(environment.componentBodyScope, name);
      let answered: ImportedDefinition;
      try {
        // Through this import's own terminal when the execution handed expansion
        // one: the public middleware chain composes around it by name, and `next`
        // terminates in the continuation that carries this frame. Where expansion
        // was handed none — driven directly, or a generated fragment answering
        // through its own narrowed provider — the ordinary public operation answers
        // exactly as it always did.
        answered =
          imports === undefined
            ? yield* importComponent(name, position)
            : yield* importThroughTerminal(name, position, (asked, at) =>
                imports(asked, at, selection, admitted),
              );
      } finally {
        offered?.close();
      }
      selected = selection?.settle();
      // A private import is authorized by the ask that made the offer, and by
      // nothing else. Not by the name: a private component runs for the element
      // the declaration that carries it authored, so an answer kept from another
      // import — however exactly it describes the same definition — authorizes
      // nothing here. And a private name written where no offer was made never
      // reaches this at all: selection resolves it to nothing, so what arrives is
      // the ordinary unresolved failure.
      let authorizedPrivate = false;
      if (environment?.installedComponents?.declaresPrivate(name) === true) {
        imported = requirePrivate(offered, name, answered);
        authorizedPrivate = true;
        environment.forms?.select(name, imported);
      } else if (
        environment?.componentResolution === undefined ||
        !environment.componentResolution.resolves(name)
      ) {
        // Closed for this exact name, not for the execution that closed it. A
        // bundled run closes every import; a host that declared exact Markdown
        // closed the names it declared, and an unrelated one is the open import it
        // has always been — the chain's answer, unverified, with no selection
        // recorded against it.
        imported = answered;
      } else {
        imported = environment.componentResolution.verify(name, answered);
        // This import is canonical execution's own answer for a name this
        // execution closed, which is the only provenance exact source is read
        // from. An open import — one no tier claims — never sets it, however its
        // answer describes itself.
        authorizedCanonically = true;
        // Closed authorization answers with core's retained copy rather than the
        // object the resolver recorded, and the copy is what this expansion
        // invokes — so the selection is recorded against it too. Only here: an
        // open execution's answer travelled through public middleware, and
        // nothing it hands back is canonical resolution's product. The record
        // takes its dispatcher from the copy's own `fn`, identical by retention;
        // a wrapper whose `fn` is no dispatcher records nothing, so a dispatcher
        // an environment recorded explicitly is never displaced.
        environment.forms?.select(name, imported);
      }
      // Whatever tier answered, and whatever this execution declares, an
      // implementation some declaration's private closure built runs only for an
      // import that closure authorized. Neither the name nor the current
      // execution can decide it: an answer kept from a legitimate private import
      // can be returned for any *other* name, in a copy of the definition, and in
      // a later run that declares nothing at all — and a run that has ended
      // authorizes nothing.
      if (!authorizedPrivate) {
        refuseEscapedPrivate(name, imported);
      }
      // Read off the answer rather than from a frame the engine opened: what is
      // recognized is the exact definition canonical resolution produced for this
      // exact name, whenever it produced it.
      dispatcher = environment?.forms?.dispatcherFor(name, imported);
    } catch (error) {
      selection?.settle();
      // Import is a durable effect, so it is the other place a stale journal
      // entry can surface.
      const fatal = fatalCause(error);
      if (fatal !== undefined) {
        throw fatal;
      }
      return [
        yield* raise({
          type: "error",
          message:
            error instanceof Error
              ? `Failed to import component ${name}: ${error.message}`
              : `Failed to import component ${name}: ${String(error)}`,
          source: name,
        }),
      ];
    }

    // Function component: call the generator function directly
    if (imported.kind === "function") {
      const fnSegments = yield* expandFunctionComponent(
        observed,
        name,
        props,
        expressions,
        authoredExpressions,
        children,
        selfClosing,
        imported,
        hideSet,
        counter,
        projectedEnv,
        position,
        callerMeta,
        callerProps,
        owner,
        path,
        checkedFailures,
        environment,
        imports,
        returnBody,
        selected,
        dispatcher,
        filesystem,
        outputFrame,
        contributionBox(request) !== undefined && !componentRendersElsewhere(request)
          ? request
          : undefined,
      );
      yield* record(request, fnSegments);
      return fnSegments;
    }

    const definition = imported;

    // What this definition's own body may write. A declaration carries its
    // private closure here; every other body clears the caller's private closure.
    // Decided from the definition canonical resolution retained — the one this
    // expansion is about to invoke, reporting the origin core declared — rather
    // than from the name alone.
    const bodyEnvironment = environmentForBody(environment, name, definition);

    const structureError = validateBodyStructure(definition.bodySegments, definition.returns);
    if (structureError) {
      return [yield* raise(structureError)];
    }

    const asExpression = asExpressionViolation(name, expressions);
    if (asExpression !== undefined) {
      return [yield* raise({ type: "error", message: asExpression.message, source: name })];
    }

    // Resolve eval expression props against env.values using the shared
    // VM context. This must happen before validation so that resolved
    // values can be type-checked. See spec §5.1 (expression prop evaluation).
    let resolvedProps: Record<string, Json>;
    try {
      resolvedProps = yield* resolveExpressionProps(props, expressions, name, projectedEnv);
    } catch (error) {
      return [
        yield* raise({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
          source: name,
        }),
      ];
    }

    // Validate caller props against the component's declared props schema.
    // Strip the `slot` prop before validation — it is consumed by the
    // expansion engine for slot assignment, not forwarded to the child.
    let validatedProps: Record<string, Json>;
    let asBinding: string | undefined;
    try {
      const refused = asBindingViolation(name, resolvedProps.as);
      if (refused !== undefined) {
        throw new Error(refused.message);
      }
      asBinding = capturedBinding(resolvedProps.as);

      const { slot: _slot, as: _as, ...propsForValidation } = resolvedProps;
      validatedProps = yield* validateProps(name, propsForValidation, definition.props);
    } catch (error) {
      return [yield* raise(schemaValidationErrorSegment(error, name))];
    }
    // Resolution and validation accepted this element, so whatever body it has
    // is the work that was accepted. Published here rather than at each body,
    // because every path past this point is work — and a refusal above it is
    // an element that never became active at all.
    observed.active();

    const missingCapture = returnCaptureViolation(
      name,
      definition.returns !== undefined,
      asBinding,
    );
    if (missingCapture !== undefined) {
      return [yield* raise({ type: "error", message: missingCapture.message, source: name })];
    }

    // Capture the caller's eval environment before creating the component's
    // own env. Children are caller-provided content — expression props like
    // {pr} should resolve against the scope where the JSX was written, not
    // the component that renders <Content />.
    //
    // For multi-level nesting (Root → Provider → Instruction → ReviewBody),
    // the projectedEnv from the outer caller must be merged with the current
    // context env so that ancestor bindings propagate through all levels.
    // The current context env's ordinary bindings take precedence; the shared
    // layering helper keeps a projected caller's props object lexical.
    const contextEnv = yield* env;
    const callerEvalEnv = layerEnvironments(projectedEnv, contextEnv);

    // Recurse with augmented hide set.
    // Each component gets its own fresh binding environment so that
    // eval blocks within a component share bindings but don't leak
    // into parent or sibling components. This is critical for the
    // provider pattern where each provider has isolated port/URL bindings.
    //
    // Each component also gets its own EvalScope, created as a child of
    // the parent component's eval scope. This ensures that middleware
    // installed via `persist eval` blocks (e.g., Sample.around()) is
    // scoped to the component. Nested providers produce a scope chain
    // where innermost middleware runs first (innermost-wins), and
    // next() delegates to the parent scope's middleware.
    const newHideSet = new Set([...hideSet, name]);
    const componentEnv: EvalEnv = propsEnvironment(validatedProps);
    liveEnvironment(componentEnv);

    // Children are caller-provided content, not the component's own body.
    // Use the parent's hide set (without the current component name) so
    // that caller-provided children can reference the same component name
    // without triggering false cycle detection. True cycles in a component's
    // body are still caught because body expansion uses newHideSet.
    //
    // Use the caller's eval env for the same reason: expression props (e.g.
    // {pr}) resolve against the scope where the JSX was written.
    const capturedCallerEnv = callerEvalEnv ?? componentEnv;
    const callerSourceOwner = yield* SourceOwner.get();
    // A body eval block can render errors away through a string projection
    // (renderChildren, render, useContent); the buffer records them so an
    // `as=` capture can be refused (§6.5).
    const bodyContentErrors: Segment[] = [];
    const stringSelection = new Set<string>();

    // Read before the invocation exists: the eval scope ambient here is the
    // caller's, and it is what `retain()` creates resources in. The loop is read
    // here for the same reason — it is the one the caller's content was written
    // in, and the invocation is about to clear it for the component's own body.
    const siteEvalScope = yield* evalScope;
    const siteLoop = yield* ActiveLoop.get();
    const siteReturn = returnBody;

    const expansion = snapshot(path, name, position);

    // Both bodies run inside one invocation, so a value component owns its
    // resources exactly like a rendered one.
    let claimProjection: ClaimFn = passthroughClaim;

    function* installInvocation(invocation: Invocation): Operation<void> {
      // Resolution and validation accepted this element, and its body is about
      // to run: that is what makes it active, and both bodies install here.
      observed.active();
      const enclosing = yield* ActiveProjection.get();
      const handle = createProjectionHandle({
        stringRendered: (segments, frame) => {
          if (!frame?.private && (!bodyHasOutput(definition.bodySegments) || frame?.active)) {
            for (const source of selectionSources(frame ?? outputFrame, segments)) {
              (frame?.stringSelection ?? stringSelection).add(source);
            }
          }
        },
        invocation,
        enclosing,
        children,
        narrowedSyntax: undefined,
        caller: {
          sourceOwner: callerSourceOwner,
          env: capturedCallerEnv,
          meta: callerMeta,
          props: callerProps,
          hideSet,
        },
        authored: {
          sourceOwner: importedOwner,
          env: componentEnv,
          meta: definition.meta,
          props: validatedProps,
          hideSet: newHideSet,
        },
        counter,
        callerLoop: siteLoop,
        callerReturn: siteReturn,
        ownPath: path,
        printedErrors: bodyContentErrors,
        checkedFailures,
        environment,
        filesystem,
        outputFrame,
        imports,
      });
      // Published on the eval scope, which every task the invocation owns
      // descends from — including its persist-eval blocks and its content.
      invocation.evalScope.scope.set(ActiveProjection, handle);
      claimProjection = handle.claim;

      // The component's own body is isolated from the loop that invoked it: a
      // `<Break>` written here belongs to a `<Loop>` written here. Set on the body
      // task, which the content scope descends from — so each projection restores
      // the caller's frame for the caller's own text (createProjectionHandle),
      // and anything the body does outside a projection finds none.
      yield* ActiveLoop.set(undefined);

      // And from the caller's value body for the same reason: a <Return> written
      // here satisfies this component's own `returns`, never the caller's. A
      // value body installs its own frame below; a rendered one owns none, so a
      // <Return> written in it stays reserved.
      // Published on the body task, so the component's own body and everything it
      // owns read this expansion, and a nested one uncovers it again on the way
      // out (§5.6).
      yield* publishExpansion(expansion);

      // Installed on the invocation's own body task rather than a nested
      // scoped(): anything the body acquires must still be alive when teardown
      // halts the content scope, and it is released by the body's own stage.
      yield* provideEnv(componentEnv);
      yield* provideEvalScope(invocation.evalScope);
      yield* provideRetain(siteEvalScope);

      // Render closures (spec §4.8). Non-serializable, so serializeExports
      // omits them from the journal. The optional error mode is supplied by a
      // persistent evaluation's binding snapshot (§4.3), which knows the error mode of the
      // block that started the projection; an ordinary block leaves it unset and
      // the projection site's error mode applies.
      componentEnv.values.renderChildren = (override?: unknown, mode?: ErrorMode) =>
        handle.projectToString({
          kind: "children",
          override: validateRenderOverride(override),
          mode,
        });
      componentEnv.values.render = (markdown: unknown, mode?: ErrorMode) =>
        handle.projectToString({
          kind: "markdown",
          segments: scanSegments(String(markdown)),
          mode,
        });
      componentEnv.values.useContent = (slot?: unknown, mode?: ErrorMode) =>
        handle.projectToString({
          kind: "slot",
          name: slot === undefined ? undefined : String(slot),
          mode,
        });
    }

    const returns = definition.returns;
    if (returns !== undefined) {
      let value: unknown;
      try {
        value = yield* SourceOwner.with(importedOwner, () =>
          withInvocation(
            function* (invocation) {
              yield* installInvocation(invocation);
              return yield* expandValueBody(
                name,
                returns,
                definition.bodySegments,
                children,
                definition.meta,
                validatedProps,
                newHideSet,
                counter,
                callerEvalEnv ?? undefined,
                claimProjection,
                path,
                checkedFailures,
                bodyEnvironment,
                imports,
                returnBody,
                filesystem,
                outputFrame,
              );
            },
            observed.settled,
            undefined,
            (error) => recordTerminalFailure(checkedFailures, error),
          ),
        );
      } catch (error) {
        // Body fail-fast propagates unchanged; a return-value failure is the
        // component's own printed error and follows the caller's error mode.
        recordTerminalFailure(checkedFailures, error);
        const fatal = fatalCause(error);
        if (fatal !== undefined) {
          throw fatal;
        }
        return [yield* raise(schemaValidationErrorSegment(error, name))];
      }

      // Bind only after the invocation has torn down, so the value reaches the
      // caller's environment and never the component's own.
      const parentEnv = yield* env;
      if (!parentEnv || asBinding === undefined) {
        return [
          yield* raise({
            type: "error",
            message: `Prop "as" on <${name} /> requires a parent evaluation environment.`,
            source: name,
          }),
        ];
      }
      parentEnv.values[asBinding] = value;
      return [];
    }

    const bodyOwner = asBinding === undefined ? owner : undefined;
    // Where this body's own segments start, so what it renders can be told apart
    // from what the caller had already produced into the same array.
    const renderedFrom = bodyOwner?.length ?? 0;
    const expanded = yield* SourceOwner.with(importedOwner, () =>
      withInvocation(
        function* (invocation) {
          yield* installInvocation(invocation);
          return yield* expandBody(
            definition.bodySegments,
            children,
            definition.meta,
            validatedProps,
            newHideSet,
            counter,
            callerEvalEnv ?? undefined,
            claimProjection,
            bodyOwner,
            path,
            checkedFailures,
            bodyEnvironment,
            imports,
            returnBody,
            filesystem,
            outputFrame,
          );
        },
        observed.settled,
        undefined,
        (error) => recordTerminalFailure(checkedFailures, error),
      ),
    );

    markSelection(
      outputFrame,
      bodyOwner === undefined ? expanded : bodyOwner.slice(renderedFrom),
      stringSelection,
    );

    // Exact source is a provenance, and both halves of it are read here from
    // things no answer can write: that canonical execution authorized this import
    // for a name this execution closed, and that the *host's own admitted
    // declaration* for that name states exact source. A definition claiming the
    // disposition, or segments arriving already marked, decide nothing.
    //
    // What a component declared exact renders is exact wherever it renders: the
    // caller's flow, its own returned region, or neither when the invocation
    // binds instead. Recording it here — against the segments this body produced,
    // after it produced them — is what carries the fact to the emission loop,
    // which is outside every scope the invocation owned.
    if (authorizedCanonically && environment?.installedComponents?.declaresExact(name) === true) {
      markExactSource(
        environment?.sourceSegments,
        bodyOwner === undefined ? expanded : bodyOwner.slice(renderedFrom),
      );
    }

    if (asBinding === undefined) {
      yield* record(request, bodyOwner ?? expanded, renderedFrom);
    }

    if (asBinding) {
      // A capture never swallows an error. The body reported these where they
      // were created (§6.9) — including the ones a string projection rendered
      // away — so they are handed back as they are and the binding stays unset.
      // Recorded errors precede expanded ones regardless of source position;
      // the order across the two lists is deliberately unspecified.
      const errors = [
        ...bodyContentErrors,
        ...expanded.filter((capturedSegment) => capturedSegment.type === "error"),
      ];
      if (errors.length > 0) {
        return errors;
      }

      const parentEnv = yield* env;
      if (!parentEnv) {
        return [
          yield* raise({
            type: "error",
            message: `Prop "as" on <${name} /> requires a parent evaluation environment.`,
            source: name,
          }),
        ];
      }
      parentEnv.values[asBinding] = renderSegments(expanded);
      return [];
    }

    // A rendering body already wrote into the owner, so there is nothing left to
    // hand back; one that kept its own returns what it rendered.
    return bodyOwner === undefined ? expanded : [];
  }
}

// Without `returns`, a function component's rendering is its return value, so
// anything else is a contract violation rather than something to stringify.
function asText(output: Json): string {
  if (typeof output !== "string") {
    throw new Error(
      `returned a non-string (${output === null ? "null" : typeof output}). ` +
        "A component renders text unless it declares `returns`.",
    );
  }
  return output;
}

/**
 * The engine's own content failure — the only one the invocation boundary turns
 * back into transported segments. An author who constructs and throws a
 * `ContentError` is reporting a component error, not moving errors that were
 * already observed, so it cannot inject unobserved segments into the document.
 *
 * Under a throwing error mode the original `DocumentationError` travels as the
 * cause, which is how the boundary restores it by identity when the component
 * does not recover.
 *
 * `rendered` is what the projection produced before it stopped. It travels with
 * the failure because a component that does not recover contributes nothing of
 * its own: the text is the caller's, it was going to render where the element
 * is written, and the invocation boundary is the last place that can hand it
 * over (§6.9 Partial output).
 */
class ContentExpansionFailure extends ContentError {
  readonly rendered: readonly Segment[];

  constructor(
    errors: readonly ErrorSegment[],
    cause?: DocumentationError,
    rendered: readonly Segment[] = [],
  ) {
    super(errors);
    this.cause = cause;
    this.rendered = rendered;
  }
}

function* projectSlot(handle: ProjectionHandle, mode: ErrorMode, name?: string): Operation<string> {
  const outcome = yield* handle.tryProject({ kind: "slot", name, mode });
  if (outcome.failure !== undefined) {
    if (outcome.failure instanceof DocumentationError) {
      throw new ContentExpansionFailure(
        [outcome.failure.segment],
        outcome.failure,
        outcome.segments,
      );
    }
    throw outcome.failure;
  }
  const errors = errorSegments(outcome.segments);
  if (errors.length > 0) {
    throw new ContentExpansionFailure(errors, undefined, outcome.segments);
  }
  return renderSegments(outcome.segments);
}

function errorSegments(segments: Segment[]): ErrorSegment[] {
  return segments.filter((segment) => segment.type === "error");
}

/**
 * Carries a non-Error value a function component threw. The invocation
 * boundary transports failures as Errors — `withInvocation` wraps anything
 * else with `asError`, which keeps the string but loses the value — so the
 * value rides across in this carrier and the printed error is translated from
 * the exact value the component threw, `undefined` included.
 */
class ThrownValue extends Error {
  constructor(readonly value: unknown) {
    super(String(value));
  }
}

/**
 * Report a printed error built from a failure, keeping that failure reachable
 * underneath whatever settlement produces.
 *
 * The printed error is what the document says, and under a throwing error mode the
 * `DocumentationError` carrying it is what the execution fails with. The failure
 * it was built from is the structural account of how the component got there —
 * a component that recovered from failed content and then reported a failure of
 * its own is the only place the original content failure survives.
 *
 * The link is attributed to the segment before it is raised, so settlement
 * constructs a failure that already carries it: middleware that catches what
 * `raise` throws is an observer like any other, and there is no moment in which
 * this printed error exists without its account. The observation itself is still the
 * single `raise` of the segment.
 */
function* raiseFrom(segment: ErrorSegment, from: unknown): Operation<ErrorSegment> {
  yield* attributeCause(segment, from);
  return yield* raise(segment);
}

/**
 * The fields one `<Elicit>` was written with, in authored order.
 *
 * Read before the invocation starts, so a field that cannot be used stops the
 * question ahead of anything its content does. Each name is imported as the
 * element itself would import it: what the name resolves to is the resolver's
 * decision, and an element naming any other component is not a field.
 */
function* readFormFields(
  children: readonly Segment[],
  imports: ComponentImportTerminal | undefined,
  resolution: ComponentResolution | undefined,
): Operation<Result<readonly FormField[]>> {
  const elements = children.filter(isFormField);
  if (elements.length === 0) {
    return Err(new Error(missingQuestionMessage()));
  }
  try {
    const { position } = elements[0];
    for (const name of formNames(elements)) {
      const answered: ImportedDefinition =
        imports === undefined
          ? yield* importComponent(name, position)
          : yield* importThroughTerminal(name, position, (asked, at) =>
              imports(asked, at, undefined),
            );
      // Held to the witness every other import is: where canonical execution
      // closed this name, a handler may refuse the answer and may not supply it.
      const imported = resolution?.resolves(name) ? resolution.verify(name, answered) : answered;
      if (imported.kind !== "function" || !isFormImplementation(imported.fn, name)) {
        return Err(new Error(replacedMessage(name)));
      }
    }
    const fields: FormField[] = [];
    for (const element of elements) {
      const accepted = yield* formElementProps(element);
      const items: Record<string, Json>[] = [];
      for (const item of element.children.filter(isFormItem)) {
        items.push(yield* formElementProps(item));
      }
      fields.push(formField(element.name, accepted, items));
    }
    return Ok(fields);
  } catch (error) {
    return Err(error instanceof Error ? error : new Error(String(error)));
  }
}

/** One form element's props, once its own source and its schema accept them. */
function* formElementProps(element: ComponentElement): Operation<Record<string, Json>> {
  const { name, props, expressions, projectedEnv } = element;
  const declared = FORM_ELEMENTS.get(name);
  if (declared === undefined) {
    throw new Error(`<${name}> is not a form element.`);
  }
  const refused = formElementViolation(element);
  if (refused !== undefined) {
    throw new Error(positioned(refused.message, element));
  }
  if (declared.form === "self-closing" && !element.selfClosing) {
    const message = `<${name}> has no content. Write it self-closing: <${name} … />.`;
    throw new Error(positioned(message, element));
  }
  const resolved = yield* resolveExpressionProps(props, expressions, name, projectedEnv);
  const accepted = yield* validateProps(name, resolved, declared.props);
  const checkbox = requiredCheckboxMessage(accepted);
  if (checkbox !== undefined) {
    throw new Error(positioned(checkbox, element));
  }
  return accepted;
}

/**
 * Expand a function component (.ts file).
 *
 * Function components are generator functions that return a rendered
 * string. They receive validated props, raw child segments, and an
 * `expandChildren` helper that renders children.
 */
function* expandFunctionComponent(
  /**
   * What this element's observers are told, from the expansion that issued
   * them. Publication only: nothing here reads an outcome or decides one.
   */
  observed: ObservedExpansion,
  name: string,
  props: Record<string, Json>,
  expressions: Record<string, string>,
  /** Authored text of the props the scanner resolved into `props` (§6.5). */
  authoredExpressions: Record<string, string>,
  children: Segment[],
  selfClosing: boolean,
  definition: FunctionComponentDefinition,
  hideSet: Set<string>,
  counter: BlockCounter,
  projectedEnv: EvalEnv | undefined,
  position: SourcePosition | undefined,
  /** The invoking frame's meta and props, for content this component projects. */
  callerMeta: Record<string, unknown>,
  callerProps: Record<string, Json>,
  /**
   * The caller's output owner, when this invocation renders into it. What the
   * projected content rendered before a failure the component did not recover
   * from goes here, and nowhere else: an invocation captured with `as` produces
   * a binding rather than output and passes none (§6.9).
   */
  callerOwner: Segment[] | undefined,
  path: string,
  /** This work's checked-failure ledger, inherited from the invoking element. */
  inherited: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  /**
   * The identity domain canonical resolution selected for this invocation.
   *
   * Absent unless this execution built the implementation that resolution
   * chose, which is what puts an invocation in a domain at all
   * (`invocation-identity.ts`).
   */
  selected: IdentityDomain | undefined,
  /**
   * The dispatcher canonical resolution selected for this invocation.
   *
   * Absent unless resolution answered with a form dispatcher this copy of core
   * built, which is what a dispatcher requires before it will enter one of its
   * form-specific bodies (`invocation-identity.ts`).
   */
  dispatcher: FunctionComponent | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
  /** The request a host follows this invocation by, where it renders in place. */
  following: ComponentExpansionRequest | undefined = undefined,
): Operation<Segment[]> {
  // An invocation of core's own `<Test>` keeps its checked failures to itself:
  // they become that invocation's failure, which is how a failing test is the
  // outcome of the test, and the run's own record stays clear so the work after
  // it still runs (§3.6).
  //
  // The definition being expanded, compared with the one this copy of core
  // registered — so containment is granted by canonical core to a construct
  // canonical core owns. A repository `Test`, or a package that registers the
  // name, is selected ahead of core's default: a different definition runs and
  // inherits the ordinary disposition.
  // Reporting a Test's joined teardown does not grant a durable child Close
  // permission to discard that failure's terminal disposition.
  const canonicalTest = definition.fn === CoreTest;
  const checkedFailures: CheckedFailures | undefined = canonicalTest
    ? {
        ...containedLedger(inherited),
        release: {
          activate(error) {
            if (durabilityFailure(error) !== undefined || filesFatalFailure(error) !== undefined) {
              inherited?.publicationFailure?.(error);
            }
          },
        },
      }
    : inherited;
  const asExpression = asExpressionViolation(name, expressions);
  if (asExpression !== undefined) {
    return [yield* raise({ type: "error", message: asExpression.message, source: name })];
  }

  // Captures are the engine's to hand over unresolved, like `slot` and `as` are
  // the engine's to consume: they never meet the JSON gate below, and never
  // appear in `validatedProps`.
  const captured = new Set(definition.captures ?? []);
  const literalCaptures: Record<string, Json> = {};
  const expressionCaptures: Record<string, string> = {};
  const openProps: Record<string, Json> = {};
  const openExpressions: Record<string, string> = {};
  for (const [key, value] of Object.entries(props)) {
    if (!captured.has(key)) {
      openProps[key] = value;
      continue;
    }
    // The scanner resolved this one because its text reads as JSON, but the
    // definition that was selected declares it a capture — so the reading is
    // not what the author asked for. Evaluating the authored text is: it is
    // the same expression, run where the by-reference contract holds, so a
    // value JSON has no shape for reaches the component as itself. A prop
    // written as a quoted attribute has no authored expression and stays the
    // literal string it was.
    const authored = authoredExpressions[key];
    if (authored === undefined) {
      literalCaptures[key] = value;
    } else {
      expressionCaptures[key] = authored;
    }
  }
  for (const [key, value] of Object.entries(expressions)) {
    if (captured.has(key)) {
      expressionCaptures[key] = value;
    } else {
      openExpressions[key] = value;
    }
  }

  let resolvedProps: Record<string, Json>;
  try {
    resolvedProps = yield* resolveExpressionProps(openProps, openExpressions, name, projectedEnv);
  } catch (error) {
    return [
      yield* raise({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
        source: name,
      }),
    ];
  }

  const asRefused = asBindingViolation(name, resolvedProps.as);
  if (asRefused !== undefined) {
    return [yield* raise({ type: "error", message: asRefused.message, source: name })];
  }
  const asBinding = capturedBinding(resolvedProps.as);
  const owner = asBinding === undefined ? callerOwner : undefined;
  const { slot: _slot, as: _as, ...propsForValidation } = resolvedProps;

  let validatedProps: Record<string, Json>;
  try {
    validatedProps = yield* validateProps(name, propsForValidation, definition.props);
  } catch (error) {
    return [yield* raise(schemaValidationErrorSegment(error, name))];
  }

  const returns = definition.returns;
  const missingCapture = returnCaptureViolation(name, returns !== undefined, asBinding);
  if (missingCapture !== undefined) {
    return [yield* raise({ type: "error", message: missingCapture.message, source: name })];
  }

  // Recognized by the definition being expanded: a repository or host component
  // of that name which states no fields operation receives its children as
  // content. The operation is the selected implementation's own, so a guard
  // around that implementation holds for fields too.
  const askFields = fieldsImplementation(definition.fn);
  const fields =
    askFields === undefined
      ? undefined
      : yield* readFormFields(children, imports, environment?.componentResolution);
  if (fields !== undefined && !fields.ok) {
    const fatal = fatalCause(fields.error);
    if (fatal !== undefined) {
      throw fatal;
    }
    return [yield* raise(schemaValidationErrorSegment(fields.error, name))];
  }

  // Read before the invocation exists: the eval scope ambient here is the
  // caller's, and it is what `retain()` creates resources in. The loop is read
  // here for the same reason — see expandComponent.
  const siteEvalScope = yield* evalScope;
  const siteLoop = yield* ActiveLoop.get();
  const siteReturn = returnBody;

  // Resolved once, here: an operand is what the call site meant, not what the
  // component's own body later did to the environment.
  const siteEnv = yield* env;
  const captureEnv = layerEnvironments(projectedEnv, siteEnv)?.values ?? {};

  // The error mode of the region this element is written in, read before the
  // invocation can install one of its own. Content the caller wrote belongs to
  // that region, so a `printErrors(fn)` declaration — the one thing that makes
  // the mode inside an invocation differ from the mode at its site — governs
  // the component and not the text somebody else put inside it (§6.9).
  const siteErrorMode = (yield* ErrorMode.get()) ?? "print";
  const sourceOwner = yield* SourceOwner.get();

  const expansion = snapshot(path, name, position);

  let publishedBinding = false;
  const binding: TestHarnessBinding = {
    has(): boolean {
      return asBinding !== undefined;
    },
    *publish(value: unknown): Operation<void> {
      if (publishedBinding) {
        throw new Error(`<${name} /> published its invocation binding more than once.`);
      }
      publishedBinding = true;
      if (asBinding === undefined) {
        return;
      }
      if (siteEnv === undefined) {
        throw new Error(`Prop "as" on <${name} /> requires a parent evaluation environment.`);
      }
      siteEnv.values[asBinding] = value;
    },
  };

  /** The invocation itself, and what a failure of it means. */
  const hooks =
    selected?.componentInvocations ??
    (environment?.componentIdentity === undefined
      ? environment?.componentRouting?.hooks(definition.fn)
      : undefined);
  const invocationObservation =
    hooks === undefined
      ? undefined
      : {
          hooks,
          value: Object.freeze({
            component: name,
            props: deepFreeze(structuredClone(validatedProps)),
            ...(expansion.position === undefined ? {} : { position: expansion.position }),
          }),
          accept: (value: unknown): Operation<unknown> =>
            returns === undefined
              ? unchangedReturn(value)
              : validateLiveReturnValue(name, value, returns),
        };
  const returnedSelection = new Set<string>();
  const invoke = function* (): Operation<Segment[]> {
    // Call the function component inside its invocation, with content middleware
    // in scope so it can render its invocation content through `yield* content()`.
    try {
      const output: unknown = yield* withInvocation(
        function* (invocation) {
          observed.active();
          const enclosing = yield* ActiveProjection.get();
          // Minted before the handle, because the handle is what raises it: an
          // invocation names nothing while it is expanding its own content, and
          // that is the whole of how a nested component is reached.
          //
          // The domain is this execution's own, for this authored name, from the
          // state installation built before anything could observe it — never
          // from a definition, a registry answer or a context, all of which a
          // handler may keep from one attachment and hand back inside another.
          // The frame is the one the body is about to run in, so an issuance
          // routed into a concurrent invocation of the same component answers
          // nothing there.
          //
          // The authored shape travels with it, taken from the scan the same way
          // the contextual answer below is. Both report it; only this one is
          // beyond reach of the chain that reports it, which is what a component
          // choosing an effect from it needs.
          const frame = yield* useScope();
          // An authored import must still settle its selection frame, including
          // refusing multiple delegations. Only a generated expansion has no such
          // table and issues through its narrowed protected route instead.
          const issued =
            (environment?.componentIdentity === undefined
              ? environment?.componentRouting?.issue(
                  definition.fn,
                  expansion.id,
                  name,
                  frame,
                  !selfClosing,
                  dispatcher,
                )
              : undefined) ??
            issueInvocation(expansion.id, name, selected, frame, !selfClosing, dispatcher);
          const dispatchBody = (body: Operation<unknown>) =>
            environment?.invokeGeneratedComponent === undefined
              ? body
              : environment.invokeGeneratedComponent(definition.fn, issued.invocation, body);
          const projectionState: ProjectionState = {
            ...(following === undefined ? {} : { following }),
            rendered: (segments, frame) => {
              for (const source of selectionSources(frame, segments)) {
                returnedSelection.add(source);
              }
            },
            invocation,
            projecting: issued.projecting,
            enclosing,
            children:
              definition.fn === Scenario
                ? scenarioContent(validatedProps.title, children, position)
                : fields === undefined
                  ? children
                  : children.filter((child) => !isFormField(child)),
            narrowedSyntax: undefined,
            caller: {
              sourceOwner,
              env: undefined,
              meta: callerMeta,
              props: callerProps,
              hideSet,
            },
            authored: {
              sourceOwner,
              env: undefined,
              meta: callerMeta,
              props: callerProps,
              hideSet,
            },
            counter,
            callerLoop: siteLoop,
            callerReturn: siteReturn,
            ownPath: path,
            checkedFailures,
            environment,
            filesystem,
            outputFrame,
            imports,
          };
          // Only the ordinary handle is published. The richer projection a
          // protected body may reach stays a closure at the dispatch below, so
          // nothing that can read `ActiveProjection` — another loaded copy, a
          // repository component, a registration, a declaration, middleware, a
          // context — obtains or influences it.
          const handle = createProjectionHandle(projectionState);
          invocation.evalScope.scope.set(ActiveProjection, handle);

          yield* ActiveLoop.set(undefined);
          yield* publishExpansion(expansion);
          yield* provideEvalScope(invocation.evalScope);
          yield* provideRetain(siteEvalScope);
          yield* Component.around(
            {
              content: ([slotName]) => projectSlot(handle, siteErrorMode, slotName),
              // The element's shape, not its rendered result: content that renders
              // an empty string is still content.
              // deno-lint-ignore require-yield
              *hasContent(_args, _next) {
                return !selfClosing;
              },
              // The engine's own answer about the engine's own prop: `as` was
              // validated and stripped above, and this reports whether it was
              // there. Nothing else about the binding crosses — not its name, not
              // the environment it will be written to.
              // deno-lint-ignore require-yield
              *hasBinding(_args, _next) {
                return asBinding !== undefined;
              },
              // deno-lint-ignore require-yield
              *hasCapture([captureName], _next) {
                return captureName in literalCaptures || captureName in expressionCaptures;
              },
              *capture([captureName], _next) {
                if (captureName in literalCaptures) {
                  return literalCaptures[captureName];
                }
                const expression = expressionCaptures[captureName];
                if (expression === undefined) {
                  throw new Error(`<${name} /> was not written with a "${captureName}" prop.`);
                }
                // Evaluated here, not during prop resolution: the component asked
                // for it, and owns whatever the expression does. Against the site
                // environment resolved before the invocation began.
                return yield* evaluateExpression(expression, name, captureName, {
                  values: captureEnv,
                });
              },
              *tryContent([slotName], _next) {
                const outcome = yield* handle.tryProject({
                  kind: "slot",
                  name: slotName,
                  mode: siteErrorMode,
                });
                // A documentation failure is presented in the public shape, as
                // `content()` does, so a component recovering from one sees the
                // same thing either way.
                const failure =
                  outcome.failure instanceof DocumentationError
                    ? new ContentExpansionFailure([outcome.failure.segment], outcome.failure)
                    : outcome.failure;
                return failure === undefined
                  ? { text: renderSegments(outcome.segments) }
                  : { text: renderSegments(outcome.segments), failure };
              },
            },
            { at: "min" },
          );
          // Projection follows the same ordinary-binding layering as Markdown
          // expansion while retaining the projected caller's props namespace.
          if (projectedEnv) {
            const siteEnv = yield* env;
            const projectedSiteEnv = layerEnvironments(projectedEnv, siteEnv) ?? { values: {} };
            yield* Component.around(
              {
                env: () => projectedSiteEnv,
              },
              { at: "min" },
            );
          }
          try {
            if (TestHarnessComponentDefinition.own(definition.fn)) {
              return yield* definition.fn.invoke(validatedProps, binding);
            }
            // A component canonical core protects reads one lexical fact — the
            // syntax reference for this site — and the fact changes as expansion
            // descends, so it cannot be closed over when the implementation is
            // built. It is delivered here instead, by the copy of core performing
            // the expansion, from the environment it is already holding.
            const guarded = environment?.componentRouting?.body(definition.fn);
            if (guarded !== undefined) {
              // What to project, under which environment and in which scope stays
              // here, where those things already are. How many times it may
              // answer, and for how long, is the lease's
              // (`protected-content.ts`).
              const lease = selfClosing
                ? undefined
                : protectedContentLease(name, function* (syntax: SyntaxReference) {
                    // The same state the ordinary handle was built from, with only
                    // the reference replaced: the producer keeps its own imports,
                    // declarations, closure, identities, bindings, providers,
                    // directory, forms, exact-source tracking and error mode, and
                    // sees a narrower vocabulary. This is a second handle over one
                    // content scope, not a second expansion.
                    const narrowed = createProjectionHandle({
                      ...projectionState,
                      narrowedSyntax: syntax,
                      // Only the reference is replaced, and only where there is an
                      // environment to replace it on: an expansion driven without
                      // one narrows nothing because it admitted nothing.
                      environment:
                        environment === undefined ? undefined : { ...environment, syntax },
                    });
                    return yield* projectSlot(narrowed, siteErrorMode);
                  });
              let active = true;
              try {
                return yield* dispatchBody(
                  guarded(validatedProps, issued.invocation, {
                    filesystem,
                    syntax: environment?.syntax,
                    evaluationProfile: environment?.evaluationProfile,
                    projectContent: lease?.project,
                    narrowComponentRouting: (implementations: Iterable<unknown>) =>
                      active ? environment?.componentRouting?.narrow(implementations) : undefined,
                  }),
                );
              } finally {
                // Closed in the same breath the issuance is: a projector a body
                // kept authorizes nothing once that body has finished.
                lease?.close();
                active = false;
                issued.close();
              }
            }
            // Ended in the same breath the body is: an issuance a wrapper kept
            // from a finished element authorizes nothing when it is routed here.
            try {
              const fixed = fixedFilesystemByFunction(dispatcher);
              const direct =
                fixed === undefined
                  ? undefined
                  : invokeFixedFilesystem(fixed, validatedProps, issued.invocation, {
                      filesystem,
                      children,
                      occurrence: expansion.id,
                      project: function* (frame) {
                        const projected = createProjectionHandle({
                          ...projectionState,
                          filesystem:
                            filesystem === undefined ? undefined : { ...filesystem, frame },
                        });
                        return yield* projectSlot(projected, siteErrorMode);
                      },
                    });
              return yield* dispatchBody(
                direct ??
                  (askFields === undefined || fields === undefined
                    ? definition.fn(validatedProps, issued.invocation)
                    : askFields(fields.value, issued.invocation)),
              );
            } finally {
              issued.close();
            }
          } catch (error) {
            if (error instanceof Error) {
              throw error;
            }
            throw new ThrownValue(error);
          }
        },
        observed.settled,
        invocationObservation,
        (error) => recordTerminalFailure(checkedFailures, error),
      );
      if (asBinding) {
        const parentEnv = yield* env;
        if (!parentEnv) {
          return [
            yield* raise({
              type: "error",
              message: `Prop "as" on <${name} /> requires a parent evaluation environment.`,
              source: name,
            }),
          ];
        }
        // By reference by default: the binding is the value the component
        // returned. `returns` is the opt-in that says this one is a validated
        // JSON record, and it is checked before binding.
        parentEnv.values[asBinding] =
          returns === undefined || invocationObservation !== undefined
            ? output
            : yield* validateLiveReturnValue(name, output, returns);
        return [];
      }
      // Without `as` there is nowhere to bind, so only text can be observed:
      // a string renders, and anything else renders nothing rather than being
      // stringified into the document.
      const rendered: Segment[] =
        typeof output === "string" ? [{ type: "text", content: output }] : [];
      markSelection(outputFrame, rendered, returnedSelection);
      return rendered;
    } catch (error) {
      // Everything below runs after `withInvocation()` has dismantled the
      // invocation, so what is handled here accounts for the body and its
      // teardown together.

      recordTerminalFailure(checkedFailures, error);
      const fatal = fatalCause(error);

      // A refused activation decision is not a failure any boundary may account
      // for. The test never ran, so a handler that printed it, contained it, or
      // recorded it as a result would be describing a test that does not exist —
      // and under a composition with no completion policy, absorbing it is what
      // lets a run that ran no test finish successfully.
      //
      // It therefore travels on exactly as it arrived, before any handler is
      // dispatched, and after the fatal search so that a durability or Files
      // failure underneath still wins. Recognized here, in the copy of core
      // whose own `<Test>` was expanding: the mark is private, so this is the
      // only place that can see it and the only place that needs to.
      if (fatal === undefined && carriesTestActivationDecision(error)) {
        throw error;
      }

      // A component's account of a failure that is not its own. Asked first,
      // because the decision it carries is this failure's *subject* rather than
      // a fatal error discovered beneath it — the same reason a
      // `ContentExpansionFailure` holding one is not fatal here either. Nothing
      // fatal can be the subject: a durability or Files failure is rethrown
      // wherever a segment would otherwise be raised, so it never becomes the
      // decision a region settled.
      const projected = projectedContentFailure(error);
      if (projected !== undefined) {
        // A `throw` decision is final and no boundary may print what left the
        // region, so the decision travels alone (see the same rule below).
        if (!decidedByOutput(projected)) {
          throw projected;
        }
        return [
          yield* handleFailure({
            name,
            ...(expansion.position === undefined ? {} : { position: expansion.position }),
            error: asFailure(error),
            // The sentence is this component's; the failure is the caller's.
            // A declaration the component made about itself passes it outward
            // (§6.8.1), so the region the content was written in settles it.
            origin: "content",
          }),
        ];
      }

      // Not the document's failure to render: a journal that no longer describes
      // this run, or an error mode that has already decided the document fails.
      if (fatal !== undefined) {
        throw fatal;
      }
      // The content the component asked for failed and it did not recover, so the
      // invocation is replaced by what the projection already reported (§6.9) and
      // reporting it again here would double-observe it.
      if (error instanceof ContentExpansionFailure) {
        if (error.cause instanceof DocumentationError) {
          // The component contributed nothing, so what its content rendered
          // before stopping is the caller's own text and belongs where the
          // element is written. A call site that produces a binding rather than
          // document text owns no region and receives none of it (§6.9).
          owner?.push(...error.rendered);
          // A `throw` decision is final: the region is hidden, so no printing
          // boundary may undo it. An `output` decision leaves an ordinary
          // propagating failure — the region already stopped, and printing what
          // left it is what a boundary is for. The region's own failure travels
          // on, not the segments it transported: reporting those again would
          // print an error the region already decided about.
          if (!decidedByOutput(error.cause)) {
            throw error.cause;
          }
          return [
            yield* handleFailure({
              name,
              ...(expansion.position === undefined ? {} : { position: expansion.position }),
              error: error.cause,
              // The caller's content failed, not this component. A boundary the
              // component declared about itself passes this outward; the
              // region's own boundary, if it has one, decides it (§6.8.1).
              origin: "content",
            }),
          ];
        }
        return [...error.errors];
      }
      // A return that failed its schema already names the component and carries
      // its issues; wrapping it would bury both.
      if (error instanceof SchemaValidationError) {
        return [yield* raise(schemaValidationErrorSegment(error, name))];
      }
      // An ordinary failure. Whether the document carries on is the nearest
      // printing boundary's decision, and the default is that it does not.
      const thrown = error instanceof ThrownValue ? error.value : error;
      return [
        yield* handleFailure({
          name,
          ...(expansion.position === undefined ? {} : { position: expansion.position }),
          error: asFailure(thrown),
        }),
      ];
    }
  };

  // The boundary sits outside the whole invocation, so it is still installed
  // while the invocation is being dismantled — middleware a component installs
  // for itself is gone by then. Outside also puts the nested components the
  // component itself reaches inside it, since their scopes descend from this
  // one. Scoped, so a component that prints its own failures does not quietly
  // decide the same for its siblings. Declared by the component, so it speaks
  // for the component's own work and not for the content a caller projected
  // through it — which keeps the mode of the region it is written in and
  // reports a failure past this boundary.
  // What this invocation returns is accepted only if the run's own record came
  // through it clear. A component may catch the `ContentError` its projected
  // content raised and return replacement text; that decides what the component
  // reports, not whether a command that exited nonzero left the run intact
  // (#441).
  //
  // The run's record, not this frame's: a contained invocation keeps its checked
  // failures, which is what makes them that test's failed result rather than the
  // region's. Re-raising one here would hand the enclosing region a failure the
  // containment exists to keep from it (§3.6).
  function* accepted(): Operation<Segment[]> {
    const before = inherited?.failure;
    let printsOwnFailures = false;
    if (!TestHarnessComponentDefinition.own(definition.fn)) {
      printsOwnFailures = printsErrors(definition.fn);
    }
    // Run the invocation here, before the ledger is read again: what the
    // component did to the run's record is the thing being asked about, and a
    // check made against an operation that has not run yet can only ever see
    // the record it started from.
    const produced = yield* printsOwnFailures
      ? scoped(function* () {
          yield* usePrintErrors("component");
          return yield* invoke();
        })
      : invoke();
    const suffered = inherited?.failure;
    if (suffered !== undefined && suffered !== before) {
      return [yield* raise(suffered)];
    }
    return produced;
  }
  try {
    return yield* accepted();
  } catch (error) {
    if (canonicalTest) {
      recordTerminalFailure(inherited, checkedFailures?.release?.failure);
      recordTerminalFailure(inherited, error);
    }
    throw error;
  }
}

/**
 * The thrown value as an `Error`.
 *
 * An `Error` is kept by identity, so its type and cause survive. Anything else
 * becomes one carrying the original value as its cause, because a component may
 * throw whatever it likes and none of it should be lost.
 */
function asFailure(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new Error(String(thrown), { cause: thrown });
}

/**
 * Resolve expression props against the binding environment and merge the
 * values into the props record.
 *
 * `ComponentElement.expressions` holds raw expression text. Generated props
 * use the restricted data interpreter with `env.values`; they never compile
 * JavaScript. Ordinary props use `new Function()` with those bindings as
 * parameters, and their text comes from the trusted document author.
 *
 * Results must pass serialization checks on either path. Errors are thrown,
 * not ErrorSegments, consistent with prop validation.
 */
function* resolveExpressionProps(
  props: Record<string, Json>,
  expressions: Record<string, string>,
  componentName: string,
  explicitEnv?: EvalEnv,
): Operation<Record<string, Json>> {
  const resolved = { ...props };

  if (Object.keys(expressions).length === 0) {
    return resolved;
  }

  const generated = yield* GeneratedDataExpressions.get();
  const evalEnv = yield* expressionEnv(componentName, Object.keys(expressions), explicitEnv);

  for (const [propName, expression] of Object.entries(expressions)) {
    const result = evaluateIn(evalEnv, expression, componentName, propName, generated === true);

    // A successful `undefined` is the absence of a value, and absence is
    // written by leaving the prop out (§6.5). It happens here, before
    // validation, so an optional prop stays unset, a declared default is
    // supplied by the schema, and a required one fails as missing — and no
    // prop, event or journal value ever holds `undefined`. `null` is a value
    // the author wrote and crosses the boundary as itself.
    if (typeof result === "undefined") {
      continue;
    }

    if (typeof result === "function") {
      throw new Error(
        `Expression prop "${propName}" on <${componentName} /> evaluated ` +
          `to a non-serializable value (${typeof result}). Props must be ` +
          `JSON-serializable.`,
      );
    }

    try {
      resolved[propName] = parseJson(JSON.parse(JSON.stringify(result)));
    } catch {
      throw new Error(
        `Expression prop "${propName}" on <${componentName} /> evaluated ` +
          `to a non-serializable value (${typeof result}). Props must be ` +
          `JSON-serializable.`,
      );
    }
  }

  return resolved;
}

/**
 * Evaluate a single expression and return its raw result. Callers that need
 * JSON decide how to cross that boundary: props normalize through
 * `JSON.stringify`, while a `<Return>` value is parsed strictly so a value
 * that could not survive replay is rejected rather than quietly rewritten.
 */
/**
 * Evaluate one expression prop against the binding environment.
 *
 * Exported within the package because an intercepted construct resolves its own
 * props: the expansion hook is offered the element before prop resolution
 * runs, so `<Answers>` and `<Answer>` reach their `value` and `delegate`
 * expressions through here rather than receiving them already evaluated.
 */
export function* evaluateExpression(
  expression: string,
  componentName: string,
  propName: string,
  explicitEnv?: EvalEnv,
): Operation<unknown> {
  const generated = yield* GeneratedDataExpressions.get();
  const evalEnv = yield* expressionEnv(componentName, [propName], explicitEnv);
  return evaluateIn(evalEnv, expression, componentName, propName, generated === true);
}

function* expressionEnv(
  componentName: string,
  names: string[],
  explicitEnv?: EvalEnv,
): Operation<EvalEnv> {
  const contextEnv = yield* env;

  // For projected children (substituted via <Content />), merge the
  // caller's env (explicitEnv) with the wrapping component's env
  // (contextEnv). The component's env takes priority because its eval
  // blocks run before <Content /> and may define bindings that children
  // reference. The caller's env provides fallback bindings from the
  const evalEnv = layerEnvironments(explicitEnv, contextEnv);

  if (!evalEnv) {
    throw new Error(
      `Expression props (${names.join(", ")}) on <${componentName} /> cannot be ` +
        `resolved: no eval context available. Expression props require ` +
        `a preceding eval block that defines the referenced bindings.`,
    );
  }
  return evalEnv;
}

function evaluateIn(
  evalEnv: EvalEnv,
  expression: string,
  componentName: string,
  propName: string,
  generated: boolean,
): unknown {
  // A generated fragment's expression is data, and the grammar that reads it
  // never compiles anything (`generated-expressions.ts`). Its refusal travels
  // as itself rather than under the wrapper below: the fragment has no author
  // to tell which prop of theirs failed, and the message must not quote
  // generated text back into a run's failure or its journal.
  if (generated) {
    return evaluateDataExpression(expression, evalEnv.values);
  }
  const envKeys = Object.keys(evalEnv.values);
  const envValues = envKeys.map((key) => evalEnv.values[key]);
  try {
    const fn = new Function(...envKeys, `return (${expression})`);
    return fn(...envValues);
  } catch (error) {
    // The wrapper names where evaluation failed; `cause` keeps what actually
    // failed, so an author's own error survives by identity rather than being
    // replaced by a description of it.
    throw new Error(
      `Failed to evaluate expression prop "${propName}={${expression}}" ` +
        `on <${componentName} />: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/**
 * Slot name validation pattern: must start with a letter, followed by
 * letters, digits, underscores, or hyphens.
 */
const SLOT_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]*$/;

function schemaValidationErrorSegment(error: unknown, name: string): ErrorSegment {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof SchemaValidationError) {
    return {
      type: "error",
      message,
      source: name,
      cause: parseJson({ componentName: error.componentName, errors: error.issues }),
    };
  }
  return { type: "error", message, source: name };
}

/**
 * Validate a slot name. Returns an ErrorSegment if invalid, undefined if ok.
 */
function validateSlotName(name: string, source: string): ErrorSegment | undefined {
  if (name === "") {
    return {
      type: "error",
      message: "Invalid slot name: slot name must not be empty",
      source,
    };
  }
  if (!SLOT_NAME_RE.test(name)) {
    return {
      type: "error",
      message: `Invalid slot name "${name}": must match [a-zA-Z][a-zA-Z0-9_-]*`,
      source,
    };
  }
  return undefined;
}

/**
 * Slot assignment: returns the slot name if the segment is a component
 * invocation with a `slot` prop, undefined otherwise.
 *
 * Only ComponentElement segments can carry a `slot` prop. Text
 * segments and code blocks are always default-slot content.
 */
function getSlotAssignment(segment: Segment): string | undefined {
  if (segment.type === "component" && segment.props.slot !== undefined) {
    return String(segment.props.slot);
  }
  return undefined;
}

/**
 * Slot map produced by partitionBySlot.
 */
export interface SlotMap {
  /** Children without a `slot` prop. */
  default: Segment[];
  /** Children keyed by slot name. */
  named: Map<string, Segment[]>;
  /** Validation errors from invalid slot names. */
  errors: ErrorSegment[];
}

/**
 * Partition children into slot buckets. Only ComponentElement segments
 * with a `slot` prop are assigned to named slots. Everything else goes
 * to the default slot.
 *
 * Invalid slot names produce ErrorSegments in the `errors` array.
 */
export function partitionBySlot(children: Segment[]): SlotMap {
  const named = new Map<string, Segment[]>();
  const defaultSlot: Segment[] = [];
  const errors: ErrorSegment[] = [];

  for (const child of children) {
    const slotName = getSlotAssignment(child);
    if (slotName !== undefined) {
      const error = validateSlotName(slotName, `slot="${slotName}"`);
      if (error) {
        errors.push(error);
        continue;
      }
      let bucket = named.get(slotName);
      if (!bucket) {
        bucket = [];
        named.set(slotName, bucket);
      }
      bucket.push(child);
    } else {
      defaultSlot.push(child);
    }
  }

  return { default: defaultSlot, named, errors };
}

/**
 * Strip the `slot` prop from a segment. Returns a shallow clone with
 * `slot` removed from props. Non-component segments pass through unchanged.
 *
 * The clone also leaves its line ending and indentation behind: a slotted
 * element renders where its slot is projected, not on the source line it
 * stood on.
 */
export function stripSlotProp(segment: Segment): Segment {
  if (segment.type === "component" && "slot" in segment.props) {
    const { slot: _, ...rest } = segment.props;
    const { lineEnd: _lineEnd, lineIndent: _lineIndent, ...element } = segment;
    return { ...element, props: rest };
  }
  return segment;
}

type ProjectFn = (segments: Segment[]) => Segment[];

/**
 * Marks a `<Content />` element as carrying a resolved projection. Identity,
 * not a name or a segment type, is what separates it from a `<Content />` an
 * author wrote somewhere the engine does not project.
 */
type ClaimFn = (element: ComponentElement) => ComponentElement;

const passthroughClaim: ClaimFn = (element) => element;

/** Mutable flag so slot validation errors are emitted only once. */
interface SubstitutionState {
  errorsEmitted: boolean;
}

/**
 * Build the projection function that tags substituted children with the
 * caller's eval env so their expression props resolve in the caller's scope.
 */
function makeProjectFn(callerEnv: EvalEnv | undefined): ProjectFn {
  const project: ProjectFn = (segments) => {
    if (!callerEnv) {
      return segments;
    }
    return segments.map((seg) => {
      if (seg.type === "component" && seg.name !== "Content") {
        return {
          ...seg,
          projectedEnv: callerEnv,
          children: project(seg.children),
        };
      }
      // A `<Content />` passing through is a projection the invocation that
      // wrote it already resolved: its content carries that invocation's env,
      // and it is recognized by identity, which a copy would lose.
      return seg;
    });
  };
  return project;
}

/**
 * Replace `<Content />` / `<Content slot="X" />` in a segment list with the
 * caller's children (partitioned by slot). Text interpolation waits until the
 * expansion frame is installed, so a current binding named `props` is used.
 * Slot validation errors are emitted once, at the first projection point,
 * tracked via the shared `state`.
 *
 * A projection point is wherever the body writes one, so this descends through
 * every authored element on the way. Only the body is walked: what a projection
 * resolves to belongs to the caller, and the caller's own body already
 * substituted it.
 */
function substituteSegmentList(
  segments: Segment[],
  slots: SlotMap,
  project: ProjectFn,
  state: SubstitutionState,
  claim: ClaimFn,
): Segment[] {
  return segments.flatMap((segment): Segment[] => {
    if (segment.type !== "component") {
      return [segment];
    }
    if (segment.name === "Content") {
      const targetSlot = segment.props.slot;
      const pendingErrors = !state.errorsEmitted ? slots.errors : [];
      if (pendingErrors.length > 0) {
        state.errorsEmitted = true;
      }

      // Slot resolution stays here — partitioning, validation and once-only
      // errors are unchanged. What changes is that the resolved segments ride
      // on the element instead of being spliced in, so expansion can run them
      // inside the invocation's content scope rather than its own.
      const projected =
        targetSlot !== undefined
          ? project((slots.named.get(String(targetSlot)) ?? []).map(stripSlotProp))
          : project(slots.default);
      // `slot` names which of this invocation's slots to read, and reading
      // them consumes it (§6.3.5). A resolved projection nested inside another
      // invocation is ordinary content there, so it partitions by position.
      const { slot: _, ...props } = segment.props;
      const element: ComponentElement = {
        ...segment,
        props,
        children: projected,
        selfClosing: false,
      };
      return [...pendingErrors, claim(element)];
    }
    const children = substituteSegmentList(segment.children, slots, project, state, claim);
    const untouched =
      children.length === segment.children.length &&
      children.every((child, index) => child === segment.children[index]);
    return untouched ? [segment] : [{ ...segment, children }];
  });
}

/**
 * Replace `<Content />` and `<Content slot="X" />` invocations with the
 * caller's children, partitioned by slot assignment.
 *
 * When no `slot` props are present anywhere, this behaves identically
 * to the original single-slot substituteContent.
 */
function substituteContent(
  bodySegments: Segment[],
  children: Segment[],
  callerEnv: EvalEnv | undefined,
  claim: ClaimFn,
): Segment[] {
  const slots = partitionBySlot(children);
  const state: SubstitutionState = { errorsEmitted: false };
  const project = makeProjectFn(callerEnv);
  return substituteSegmentList(bodySegments, slots, project, state, claim);
}

export { bodyHasOutput, validateBodyStructure };

/** Expand a source body in authored order, retaining only its selected rendering. */
export function* expandBody(
  bodySegments: Segment[],
  children: Segment[],
  meta: Record<string, unknown>,
  props: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  callerEnv: EvalEnv | undefined,
  claim: ClaimFn = passthroughClaim,
  /**
   * Where this body renders. A body that renders into the document shares its
   * caller's owner, so a region that fails partway has already handed over what
   * it produced; an invocation captured with `as` produces a binding rather
   * than output and passes none.
   */
  owner: Segment[] | undefined,
  path: string,
  /** Whether the invoking element sits inside a `<PrintErrors>` region. */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<Segment[]> {
  const frame = bodyOutput(bodySegments, path, outputFrame);
  const output = owner ?? [];
  const start = output.length;
  const substituted = substituteContent(bodySegments, children, callerEnv, claim);
  try {
    if (!frame.declared) {
      // Where an enclosing body still selects, the whole of this one is kept
      // once one of that body's <Output> regions is reached in it.
      const enclosing = yield* FollowedRendering.get();
      const expand = () =>
        expandSegmentsWithin(
          substituted,
          meta,
          props,
          hideSet,
          counter,
          output,
          path,
          0,
          checkedFailures,
          environment,
          imports,
          returnBody,
          filesystem,
          frame,
        );
      return yield* enclosing?.selecting !== undefined && enclosing.buffer === output
        ? FollowedRendering.with(selectingPart(enclosing, frame, start, true), expand)
        : expand();
    }
    return yield* scoped(function* () {
      yield* ErrorMode.set("throw");
      // What this body renders is selected only once it returns, so until then
      // the region holds text its <Output> may leave out: only its own <Output>
      // regions tell a host what the region will hold. Written where an
      // enclosing body may still leave it out, it tells nothing either.
      const enclosing = yield* FollowedRendering.get();
      if (enclosing?.selecting === undefined) {
        yield* FollowedRendering.set(
          enclosing?.buffer === output ? selectingPart(enclosing, frame, start, false) : undefined,
        );
      }
      return yield* expandSegmentsWithin(
        substituted,
        meta,
        props,
        hideSet,
        counter,
        output,
        path,
        0,
        checkedFailures,
        environment,
        imports,
        returnBody,
        filesystem,
        frame,
      );
    });
  } finally {
    const selected = selectedOutput(frame, output.slice(start));
    markSelection(frame, selected, selectionSources(frame, selected));
    output.splice(start, output.length - start, ...selected);
  }
}

/**
 * Run documentation for its side effects and discard what it renders. The
 * throwing error mode makes the first error stop the body immediately.
 *
 * Set as an error mode value, not as raise middleware: a projection launched from
 * here runs in the invocation's content scope, which inherits the value but
 * would never see middleware installed on this frame.
 */
function runDocumentation(
  segments: Segment[],
  meta: Record<string, unknown>,
  props: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  path: string,
  indexBase: number,
  /** Whether the region that caused this expansion grants recovery (§3.6). */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<Segment[]> {
  return scoped(function* () {
    yield* ErrorMode.set("throw");
    return yield* expandSegmentsWithin(
      segments,
      meta,
      props,
      hideSet,
      counter,
      undefined,
      path,
      indexBase,
      checkedFailures,
      environment,
      imports,
      returnBody,
      filesystem,
      outputFrame,
    );
  });
}

/**
 * Produce the value a `<Return>` selects. A literal `value` is already JSON; an
 * expression is evaluated raw, at this position in the body, and crosses the
 * JSON boundary during validation.
 */
export function* resolveReturnValue(
  componentName: string,
  returns: ReturnsSchema,
  segment: ComponentElement,
): Operation<unknown> {
  const raw =
    "value" in segment.expressions
      ? yield* evaluateExpression(
          segment.expressions.value,
          componentName,
          "value",
          segment.projectedEnv,
        )
      : segment.props.value;
  return yield* validateLiveReturnValue(componentName, raw, returns);
}

/**
 * Expand the body of a value component (spec §6.10) and return its validated
 * value. Everything except the definition-owned `<Return>` is documentation:
 * it executes in document order under fail-fast, and what it renders is
 * discarded. `<Return>` selects the value at its own position — it does not end
 * the body, so documentation after it still runs.
 *
 * The value is returned rather than bound, so the caller owns the binding
 * boundary and the value never enters the component's own environment.
 */
function* expandValueBody(
  componentName: string,
  returns: ReturnsSchema,
  bodySegments: Segment[],
  children: Segment[],
  meta: Record<string, unknown>,
  props: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  callerEnv: EvalEnv | undefined,
  claim: ClaimFn = passthroughClaim,
  path: string,
  /** Whether the invoking element sits inside a `<PrintErrors>` region. */
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment | undefined,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<unknown> {
  const slots = partitionBySlot(children);
  const state: SubstitutionState = { errorsEmitted: false };
  const project = makeProjectFn(callerEnv);

  // This body's own frame, published for the whole body rather than consulted
  // per top-level segment: a `<Return>` under `<If>` or inside a `<Loop>` is
  // reached by ordinary expansion, and finds this frame because those
  // directives keep the ambient one.
  // This body's own, held as a local for the whole expansion and handed to the
  // segments it expands. Nothing else can reach it.
  const ownBody = createReturnBody(componentName, returns);

  for (const [index, segment] of bodySegments.entries()) {
    const docSegments = substituteSegmentList([segment], slots, project, state, claim);
    yield* runDocumentation(
      docSegments,
      meta,
      props,
      hideSet,
      counter,
      path,
      index,
      checkedFailures,
      environment,
      imports,
      ownBody,
      filesystem,
      outputFrame,
    );
  }

  // Read after the body finished, so a return anywhere in it — including one a
  // projection reached — has been executed by now. Settled from the body this
  // expansion created and has held as a local ever since.
  const selected = ownBody.settle();
  if (!selected) {
    throw new Error(missingReturnMessage(componentName));
  }
  return selected.value;
}

/**
 * Expand one occurrence of structural syntax an installation declared
 * (spec §5.3).
 *
 * Everything a handler is given is settled before it is called: where the
 * regions sit, which forms were written, and every prop the construct and its
 * regions carry, evaluated and validated in authored source order. A failure
 * anywhere in that sequence is the occurrence's failure, raised where it was
 * written, and the handler is not entered — so a construct whose third region
 * names a prop that does not typecheck runs none of the first two.
 *
 * The handler itself is the one the installation supplied with its declaration,
 * taken from the catalog this expansion carries. It is called directly, inside
 * a scope of its own: nothing is published, no context is consulted, and the
 * only reach it gains is over the regions written inside its own occurrence.
 */
function* expandInstalledStructural(
  declaration: AdmittedStructural,
  segment: ComponentElement,
  parentMeta: Record<string, unknown>,
  parentProps: Record<string, Json>,
  hideSet: Set<string>,
  counter: BlockCounter,
  owner: Segment[],
  path: string,
  checkedFailures: CheckedFailures | undefined,
  environment: ExecutionEnvironment,
  imports: ComponentImportTerminal | undefined,
  returnBody: ReturnBody | undefined,
  filesystem: FilesystemExpansion | undefined = undefined,
  outputFrame: OutputFrame | undefined = undefined,
): Operation<void> {
  const name = segment.name;

  // Structure first. A region reached on its own is outside the construct that
  // declares it — the accepted ones never arrive here, because their construct
  // consumed them — so the shared analysis is asked with no enclosing name.
  const analysis = analyzeStructure(segment, declaration, undefined);
  if (analysis.violations.length > 0) {
    for (const violation of analysis.violations) {
      owner.push(
        yield* raise({
          type: "error",
          message: positioned(violation.message, violation.element ?? segment),
          source: violation.source,
        }),
      );
    }
    return;
  }

  const form: InvocationForm = segment.selfClosing ? "self-closing" : "paired";
  const refusedConstruct = refusedForm(declaration, segment);
  if (refusedConstruct !== undefined) {
    owner.push(
      yield* raise({
        type: "error",
        message: positioned(refusedConstruct, segment),
        source: name,
      }),
    );
    return;
  }

  // Each accepted region is a declaration in its own right, so the forms it
  // accepts are its own. They are all checked here, beside the construct's and
  // before any props: a form is a syntactic fact about what was written, and
  // settling every one of them first means no expression a construct or region
  // carries evaluates for an occurrence that was never going to be admitted.
  const declared = new Map<ComponentElement, AdmittedStructural>();
  for (const element of analysis.regions) {
    const region = environment.declarations.structural(element.name);
    if (region === undefined) {
      throw new Error(`${element.name} was accepted as a region nothing declares`);
    }
    declared.set(element, region);
    const refusedRegion = refusedForm(region, element);
    if (refusedRegion !== undefined) {
      owner.push(
        yield* raise({
          type: "error",
          message: positioned(refusedRegion, element),
          source: element.name,
        }),
      );
      return;
    }
  }

  const requested: RegionRequest[] = [];
  const parentProps_ = yield* structuralProps(segment, declaration, owner);
  if (parentProps_ === undefined) {
    return;
  }

  // Every region's props are evaluated and validated before the handler starts,
  // in the order they were authored: a construct is one occurrence, and half of
  // one having run is not a state a handler should be able to observe.
  for (const element of analysis.regions) {
    const region = declared.get(element)!;
    const props = yield* structuralProps(element, region, owner);
    if (props === undefined) {
      return;
    }
    // Where it sits among the construct's own direct children, whitespace
    // counted, so a region's identity is the site it was written at rather than
    // its rank among the ones that happened to be accepted.
    requested.push({
      declaration: region,
      element,
      props,
      ordinal: segment.children.indexOf(element),
    });
  }

  const handler = declaration.expand;
  if (handler === undefined) {
    // Admission pairs a construct with the handler its own installation
    // supplied, so an admitted entry without one is this engine having lost it
    // rather than a host having omitted it.
    throw new Error(`${name} was admitted as structural syntax with no expansion handler`);
  }

  const request = buildExpansionRequest(declaration, segment, form, parentProps_, requested, {
    parentMeta,
    parentProps,
    hideSet,
    counter,
    path,
    checkedFailures,
    environment,
    filesystem,
    outputFrame,
    imports,
    returnBody,
    children: segment.children,
  });

  // One scope, so a producer a handler entered is halted and joined before the
  // occurrence settles, whether the handler returned, failed or was cancelled.
  yield* scoped(function* () {
    yield* handler(request);
  });
}

/**
 * The refusal an element written in a form its own declaration does not accept
 * earns, or `undefined` when the form is one it accepts.
 *
 * One rule for the construct and for each of its regions. A region is declared
 * in its own right — its forms are its own, not its construct's — so a region
 * declared self-closing cannot be admitted merely because it was written inside
 * a construct that accepts paired.
 */
function refusedForm(
  declaration: AdmittedStructural,
  element: ComponentElement,
): string | undefined {
  const form: InvocationForm = element.selfClosing ? "self-closing" : "paired";
  if (declaration.forms.includes(form)) {
    return undefined;
  }
  return (
    `<${declaration.name} /> is not written in a form it accepts: it was invoked ${form}, ` +
    `and it accepts ${declaration.forms.join(" and ")}.`
  );
}

/** One accepted region, with everything settled before the handler exists. */
interface RegionRequest {
  readonly declaration: AdmittedStructural;
  readonly element: ComponentElement;
  readonly props: Record<string, Json>;
  /** Where the region sits among the construct's own direct children. */
  readonly ordinal: number;
}

/** The expansion state a region's producer continues from. */
interface RegionContext {
  readonly parentMeta: Record<string, unknown>;
  readonly parentProps: Record<string, Json>;
  readonly hideSet: Set<string>;
  readonly counter: BlockCounter;
  readonly path: string;
  readonly checkedFailures: CheckedFailures | undefined;
  readonly environment: ExecutionEnvironment;
  readonly filesystem?: FilesystemExpansion;
  readonly outputFrame?: OutputFrame;
  readonly imports: ComponentImportTerminal | undefined;
  readonly returnBody: ReturnBody | undefined;
  readonly children: Segment[];
}

/**
 * The props one structural element carries, evaluated and validated.
 *
 * `undefined` means the occurrence failed and said so: the diagnostic is
 * already in the owner, under the ambient error mode, exactly as every other
 * construct reports one.
 */
function* structuralProps(
  element: ComponentElement,
  declaration: AdmittedStructural,
  owner: Segment[],
): Operation<Record<string, Json> | undefined> {
  const name = element.name;
  const asExpression = asExpressionViolation(name, element.expressions);
  if (asExpression !== undefined) {
    owner.push(
      yield* raise({
        type: "error",
        message: positioned(asExpression.message, element),
        source: name,
      }),
    );
    return undefined;
  }

  let resolved: Record<string, Json>;
  try {
    resolved = yield* resolveExpressionProps(
      element.props,
      element.expressions,
      name,
      element.projectedEnv,
    );
  } catch (error) {
    owner.push(
      yield* raise({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
        source: name,
      }),
    );
    return undefined;
  }

  try {
    const refused = asBindingViolation(name, resolved.as);
    if (refused !== undefined) {
      throw new Error(refused.message);
    }
    // `as` and `slot` stay the engine's. A construct renders through its
    // regions and returns nothing, so a valid `as` binds nothing and is
    // consumed here rather than reaching the handler as a prop.
    const { as: _as, slot: _slot, ...forValidation } = resolved;
    return deepFreeze(yield* validateProps(name, forValidation, declaration.props));
  } catch (error) {
    owner.push(yield* raise(schemaValidationErrorSegment(error, name)));
    return undefined;
  }
}

/**
 * The request one occurrence hands its handler.
 *
 * Every member is a copy this engine owns: the authored facts, the validated
 * props already frozen, and one region object per accepted child. Nothing on it
 * reaches a segment, the children array, the environment, the counter or the
 * ledger — a handler holds what its own occurrence said, and the operation that
 * expands each region.
 */
function buildExpansionRequest(
  declaration: AdmittedStructural,
  segment: ComponentElement,
  form: InvocationForm,
  props: Record<string, Json>,
  regions: readonly RegionRequest[],
  context: RegionContext,
): ExpansionRequest {
  return Object.freeze({
    name: declaration.name,
    origin: declaration.origin,
    form,
    ...positionOf(segment),
    props,
    regions: Object.freeze(regions.map((region) => buildExpansionRegion(region, context))),
  });
}

function buildExpansionRegion(region: RegionRequest, context: RegionContext): ExpansionRegion {
  const { declaration, element, props, ordinal } = region;
  const form: InvocationForm = element.selfClosing ? "self-closing" : "paired";
  return Object.freeze({
    name: declaration.name,
    origin: declaration.origin,
    form,
    ...positionOf(element),
    props,
    *expand(): Operation<Stream<ExpansionChunk, void>> {
      return regionStream(function* (emit) {
        yield* produceRegion(element, ordinal, context, emit);
      });
    },
  });
}

/** The authored position one element reports, copied and frozen. */
function positionOf(element: ComponentElement): { position?: Readonly<SourcePosition> } {
  const position = element.position;
  return position === undefined ? {} : { position: Object.freeze({ ...position }) };
}

/**
 * Expand one region's authored body, one segment at a time, into its stream.
 *
 * The body is the author's own text and expands as such: the construct's
 * metadata and props, the region's own lexical environment, and the same hide
 * set, counter, ledger, return frame and environment the occurrence carries. What
 * the handler was handed as the region's props is data for the handler; it is
 * not what the body interpolates against.
 *
 * Segments are expanded one at a time so that demand governs authored work
 * rather than only delivery: what has not been asked for has not run.
 */
function* produceRegion(
  element: ComponentElement,
  ordinal: number,
  context: RegionContext,
  emit: (chunk: ExpansionChunk) => Operation<void>,
): Operation<void> {
  // One frame, not two: the path handed to this occurrence already ends in the
  // construct's own element frame, so adding it again would give a region a
  // parent it was never written under. Its site falls back to where it sits
  // among the construct's direct children, whitespace counted, so a region
  // beside skipped text keeps the identity of the place it was written.
  const regionPath = extendPath(
    context.path,
    elementFrame(element.name, elementSite(element.position, ordinal)),
  );

  const produced: Segment[] = [];
  let rendered = 0;
  for (const [index, child] of element.children.entries()) {
    // A segment that appended output and then threw has still produced that
    // output, and a reader that asked for it is owed it. The failure is held
    // until the prefix has crossed under the same demand discipline as any
    // other chunk, and is then raised unchanged — cancellation is not caught
    // here, because Effection unwinds a halted task rather than throwing into
    // it, so this sees real failures only.
    let failure: { readonly error: unknown } | undefined;
    try {
      yield* expandSegmentsWithin(
        [child],
        context.parentMeta,
        context.parentProps,
        context.hideSet,
        context.counter,
        produced,
        regionPath,
        index,
        context.checkedFailures,
        context.environment,
        context.imports,
        context.returnBody,
        context.filesystem,
        context.outputFrame,
      );
    } catch (error) {
      failure = { error };
    }
    // Only what this segment appended, and only what renders to text: the
    // exactness of each run is the execution's own record, never a field a
    // segment carries.
    for (const chunk of emissions(context.environment.sourceSegments, produced.slice(rendered))) {
      yield* emit(chunk);
    }
    rendered = produced.length;
    if (failure !== undefined) {
      throw failure.error;
    }
  }
}

/**
 * One validated props object, frozen through.
 *
 * A handler holds this for as long as it likes, and two regions of one
 * occurrence hold their own: freezing is what keeps one of them from editing
 * what another was given, or what a later expansion reads.
 */
function deepFreeze(props: Record<string, Json>): Record<string, Json> {
  for (const value of Object.values(props)) {
    if (typeof value === "object" && value !== null) {
      freezeJson(value);
    }
  }
  return Object.freeze(props);
}

function freezeJson(value: object): void {
  Object.freeze(value);
  for (const member of Object.values(value)) {
    if (typeof member === "object" && member !== null) {
      freezeJson(member);
    }
  }
}

// deno-lint-ignore require-yield
function* unchangedReturn(value: unknown): Operation<unknown> {
  return value;
}
