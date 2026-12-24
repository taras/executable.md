/**
 * Validating a supplied document without executing any of it.
 *
 * A host that generated a program, or received one, needs to know whether it is
 * a program at all before it asks a person to approve it. That question is
 * answerable: component resolution, declaration admission, authored forms, body
 * shape, structure and prop schemas are all decided from source and
 * from what the host declared, never from a value the document computes.
 *
 * So this reads. It applies ordinary target selection to the supplied root,
 * scans that projection with the scanner execution uses, and follows ordinary
 * component selection through every Markdown definition the authored
 * invocations discover. It evaluates no expression, invokes no component,
 * imports no repository module, projects no content, calls no identity factory,
 * installs no provider, opens no journal, and performs no filesystem operation
 * the document asked for. The only bytes it reads are the root and the Markdown
 * definitions selection identified — the same reads inspection already makes.
 *
 * The answer is versioned data rather than a thrown exception or rendered
 * prose: one closed code per diagnostic, the normalized schema issues execution
 * already produces, and one record per authored invocation saying whether it is
 * valid, invalid, or not decidable without running the document. A generator or
 * a person reads the codes; nobody parses the messages.
 */

import type { Operation } from "effection";
import { readTextFile } from "@executablemd/runtime";

import {
  bodyStructureFacts,
  outputPropsViolation,
  previewOutput,
  previewReturn,
} from "./body-structure.ts";
import type { BodyStructureFacts } from "./body-structure.ts";
import { Component } from "./component-api.ts";
import { declaredRegistry } from "./components/declared-registry.ts";
import { admitExecutionDeclarations, analyzeStructure } from "./execution-declarations.ts";
import type {
  ExecutionDeclaration,
  ExecutionDeclarationCatalog,
} from "./execution-declarations.ts";
import { admitDeclaration, mergeRegistry } from "./components/registration.ts";
import { DEFAULT_INCLUDES, selectComponent, unresolvedMessage } from "./components/select.ts";
import {
  definitionFailure,
  isFunctionComponentPath,
  parseMarkdownDefinitionPhased,
  parseRootMarkdownDefinitionPhased,
} from "./definition.ts";
import type { DefinitionPhase } from "./definition.ts";
import { assertDistinctIdentityNames } from "./invocation-identity.ts";
import {
  asBindingViolation,
  asExpressionViolation,
  capturedBinding,
  returnCaptureViolation,
} from "./invocation-rules.ts";
import type { IdentityComponent } from "./invocation-identity.ts";
import { readRootSource, rootSourcePath } from "./root-source.ts";
import { composeRootDefinition } from "./root-composition.ts";
import type { RootDocumentSource } from "./root-source.ts";
import {
  allStructure,
  answersViolations,
  answerViolations,
  breakViolations,
  eachViolations,
  ifConditionViolation,
  ifPropsViolation,
  ifStructure,
  tryStructure,
  strayTryBranchMessage,
  letViolations,
  loopViolations,
  printErrorsViolations,
  strayAnswerMessage,
  strayCaseMessage,
  strayElseMessage,
  straySpawnMessage,
  strayStructuralMessage,
  switchStructure,
} from "./structural-rules.ts";
import type { StructuralViolation } from "./structural-rules.ts";
import {
  FORM_ELEMENTS,
  FORM_ITEM,
  FORM_SELECT1,
  formElementViolation,
  formNames,
  isFormField,
  missingQuestionMessage,
  replacedMessage,
  strayMessage,
} from "./components/FormFields.ts";
import { isFormImplementation } from "./components/form-implementation.ts";
import type {
  ComponentDefinition,
  ComponentElement,
  ComponentOrigin,
  ComponentRegistry,
  ComponentSelection,
  InvocationForm,
  Json,
  PropsSchema,
  Segment,
  SourcePosition,
} from "./types.ts";
import { PropValidationError, SchemaValidationError, validateProps } from "./validate.ts";
import type { NormalizedIssue } from "./validate.ts";

/**
 * What the host supplies beside the root itself.
 *
 * The same declarative environment `inspectSyntax()` reads, and no more: root
 * props as plain JSON, the ordered include path, and the identity components a
 * host would declare to an execution. There is no `cwd` option because there is
 * no second working directory — a relative root or include resolves against the
 * contextual runtime's, exactly as execution resolves it.
 */
export interface ValidateDocumentSettings {
  /** The props a run would supply. Absent is `{}`. */
  readonly props?: Record<string, Json>;
  /** Where components are looked for. Absent is `DEFAULT_INCLUDES`. */
  readonly includes?: readonly string[];
  /**
   * Identity components the host would declare to an execution, with the same
   * meaning `ExecuteOptions.components` and `InspectSyntaxOptions.components`
   * give them — admissibility included.
   *
   * A set an execution would refuse is refused here too, as a thrown
   * configuration error rather than a document diagnostic: a document is not
   * invalid because the host that asked about it described an environment no
   * document could run in. The factory is never called.
   */
  readonly components?: readonly IdentityComponent[];
  /**
   * The exact Markdown and structural syntax a host would declare, with the same
   * meaning `ExecutionInstallation.declarations` gives it — admissibility
   * included.
   *
   * A declared Markdown component describes itself completely, so an invocation
   * is checked against its contract exactly as a registration is. Its Markdown
   * body is not walked: those bytes are the host's, an author cannot change them,
   * and the names only they may write resolve nowhere else — so reporting on
   * them would be reporting a document's author for the engine's own asset.
   */
  readonly declarations?: readonly ExecutionDeclaration[];
}

/** The root to validate, and the environment to validate it against. */
export type ValidateDocumentOptions = RootDocumentSource & ValidateDocumentSettings;

/** Where one authored invocation was written. */
export interface InvocationSite {
  readonly name: string;
  readonly position?: Readonly<SourcePosition>;
}

/** Why an invocation could not be decided without running the document. */
export type InvocationOpacityReason = "dynamic-props" | "origin-only-contract";

/**
 * What validation concluded about one authored invocation.
 *
 * `valid` and `not-statically-checkable` both carry the origin selection chose,
 * because both of them resolved. `invalid` carries one only when it did: an
 * unresolved name has no origin to report, while a component whose source later
 * failed to parse keeps the origin it resolved to.
 */
export type InvocationValidation = InvocationSite &
  (
    | {
        readonly outcome: "valid";
        readonly origin: Readonly<ComponentOrigin>;
      }
    | {
        readonly outcome: "invalid";
        readonly origin?: Readonly<ComponentOrigin>;
        readonly diagnosticIndexes: readonly number[];
      }
    | {
        readonly outcome: "not-statically-checkable";
        readonly origin: Readonly<ComponentOrigin>;
        readonly reasons: readonly InvocationOpacityReason[];
      }
  );

/**
 * Every condition version 1 can establish before execution.
 *
 * Closed, and ordered: this is the order two diagnostics at one position sort
 * in, so the union's shape is part of the answer rather than a listing of it.
 */
export type DocumentValidationCode =
  | "source-unreadable"
  | "source-invalid"
  | "target-invalid"
  | "frontmatter-invalid"
  | "props-declaration-invalid"
  | "returns-declaration-invalid"
  | "component-unresolved"
  | "component-ambiguous"
  | "invocation-form-invalid"
  | "body-shape-invalid"
  | "props-invalid"
  | "binding-invalid"
  | "capture-invalid"
  | "return-usage-invalid"
  | "structural-usage-invalid";

/** One definite failure, in the source it belongs to. */
export interface DocumentValidationDiagnostic {
  readonly code: DocumentValidationCode;
  readonly message: string;
  readonly position?: Readonly<SourcePosition>;
  readonly component?: string;
  /** The normalized schema issues, when a schema is what failed. */
  readonly issues?: readonly NormalizedIssue[];
}

/** What validating one document concluded. */
export interface DocumentValidation {
  readonly version: 1;
  readonly outcome: "valid" | "invalid";
  readonly diagnostics: readonly DocumentValidationDiagnostic[];
  readonly invocations: readonly InvocationValidation[];
}

/** The order two diagnostics at one position are reported in. */
const CODE_ORDER: readonly DocumentValidationCode[] = [
  "source-unreadable",
  "source-invalid",
  "target-invalid",
  "frontmatter-invalid",
  "props-declaration-invalid",
  "returns-declaration-invalid",
  "component-unresolved",
  "component-ambiguous",
  "invocation-form-invalid",
  "body-shape-invalid",
  "props-invalid",
  "binding-invalid",
  "capture-invalid",
  "return-usage-invalid",
  "structural-usage-invalid",
];

/**
 * The rank a code sorts at, exported so a consumer ordering diagnostics of its
 * own reaches the same order this does rather than a second one.
 */
export function documentValidationCodeRank(code: DocumentValidationCode): number {
  return CODE_ORDER.indexOf(code);
}

/**
 * The forms a component accepts when it declares none: both of them.
 *
 * Omission is what every registration meant before forms could be declared, and
 * it is what a Markdown component means — a Markdown definition renders its
 * content where `<Content />` appears and renders without it either way.
 */
const BOTH_FORMS: readonly InvocationForm[] = ["self-closing", "paired"];

/** The name root-props validation reports itself under, as execution does. */
const ROOT_NAME = "__root__";

/**
 * One diagnostic while the walk is still running.
 *
 * The public index does not exist yet — it cannot, because it is an index into
 * an array that is only sorted once the walk ends. A draft therefore carries a
 * token an invocation refers to, and the sorter rewrites tokens into indexes.
 */
interface DraftDiagnostic {
  readonly token: number;
  readonly sourceOrdinal: number;
  readonly sequence: number;
  readonly code: DocumentValidationCode;
  readonly message: string;
  readonly position?: Readonly<SourcePosition>;
  readonly component?: string;
  readonly issues?: readonly NormalizedIssue[];
  /**
   * The failure a read or a parser produced, kept on the draft and never
   * published. The answer carries stable prose; an errno object, a stack, or a
   * host path from outside the workspace is not something a versioned
   * diagnostic hands to whoever reads it next.
   */
  readonly cause?: unknown;
}

/** One invocation record while the walk is still running. */
interface DraftInvocation {
  readonly name: string;
  readonly position?: Readonly<SourcePosition>;
  origin?: Readonly<ComponentOrigin>;
  readonly tokens: number[];
  readonly reasons: InvocationOpacityReason[];
}

/** A source that parsed, with everything its own declaration decided. */
interface ParsedSourceEntry {
  readonly state: "parsed";
  readonly ordinal: number;
  readonly definition: ComponentDefinition;
  /** The body-contract diagnostics this source's own declaration produced. */
  readonly bodyTokens: readonly number[];
  /** Which of those belong to one authored element. */
  readonly elementTokens: ReadonlyMap<ComponentElement, readonly number[]>;
}

/** A source that could not be read or parsed, and the one failure that says so. */
interface FailedSourceEntry {
  readonly state: "failed";
  readonly ordinal: number;
  readonly token: number;
}

type SourceEntry = ParsedSourceEntry | FailedSourceEntry;

/** Where in a source's own structure a walk currently is. */
interface LexicalContext {
  /** The source being walked. */
  readonly entry: ParsedSourceEntry;
  /** Whether this is the supplied root rather than a selected definition. */
  readonly isRoot: boolean;
  /** Whether a `<Loop>` in this source lexically encloses this point. */
  readonly insideLoop: boolean;
  /** Whether an `<If>` in this source lexically encloses this point. */
  readonly insideIf: boolean;
  readonly insideTry: boolean;
  /** Whether a `<Switch>` in this source lexically encloses this point. */
  readonly insideSwitch: boolean;
  /**
   * Whether an `<All>` in this source lexically encloses this point.
   *
   * Not the immediate parent: a `<Spawn>` written anywhere below an `<All>` is
   * that `<All>`'s to report, because the shared structure analysis walks the
   * whole region and anchors the diagnostic at the element. This is what tells
   * such a spawn from one written with no `<All>` above it at all, which is the
   * only case the element's own rule owns.
   */
  readonly insideAll: boolean;
  /**
   * Whether a `<Spawn>` in this source lexically encloses this point.
   *
   * A spawned child owns no value body and no loop it did not open itself, so
   * this is what tells a `<Return>` written inside one from the ordinary
   * `<Return>` of the body it was written in. It never clears again within one
   * source: a definition invoked inside the child is its own source and starts
   * the walk over.
   */
  readonly insideSpawn: boolean;
  /** Whether the immediate parent is an `<Answers>`. */
  readonly underAnswers: boolean;
  /** Whether the immediate parent is core's own `<Elicit>`, asking with fields. */
  readonly underFields: boolean;
  /** Whether the immediate parent is core's own `<Form.Select1>`. */
  readonly underChoice: boolean;
  /**
   * The element this point is written directly inside, when one encloses it.
   *
   * A declared region belongs to its own construct and to nothing else, and
   * that is a fact about the element it sits in rather than about anything
   * enclosing it further out — so this is the immediate parent's name, never a
   * flag that survives one.
   */
  readonly enclosing: string | undefined;
}

/**
 * What one invocation site captures, as far as its own `as` decided.
 *
 * `refused` is not the same as capturing nothing: a site that wrote an `as` the
 * engine rejected has already been told so, and asking the return contract
 * about it again would report one mistake as two.
 */
interface AuthoredCapture {
  readonly refused: boolean;
  readonly binding?: string;
}

/** What a complete contract states about one invocation. */
interface CompleteContract {
  readonly props: PropsSchema;
  readonly captures: readonly string[];
  readonly forms: readonly InvocationForm[];
  readonly hasReturns: boolean;
}

/**
 * Validate a supplied document, and every Markdown definition its authored
 * invocations reach, without executing any of it.
 *
 * Traversal follows source rather than execution: the selected root projection
 * first, then each discovered definition in the order its first invocation was
 * encountered. A path's bytes are read once and each view of them — the
 * projection a targeted root asked about, the full definition a component
 * selection asks about — is parsed and scanned once. An invocation written
 * inside `<If>`, `<Loop>` or `<Each>` is authored program structure and is
 * checked like any other; no branch is evaluated to decide whether it would
 * run. A definition that invokes itself, directly or through others, terminates
 * the walk when that view comes back around, and that is not a failure.
 *
 * The result is deterministic: the same document and environment produce
 * deep-equal diagnostics and invocation records every time.
 */
export function* validateDocument(options: ValidateDocumentOptions): Operation<DocumentValidation> {
  return yield* validate(options, true);
}

/**
 * The same answer, about the source alone.
 *
 * Every check `validateDocument()` makes is made here except one: the root's
 * own props are not validated against the values a run would supply, because
 * there are no such values to supply. A caller reaching for this is asking
 * whether a document *is* a document — its declarations, its component
 * resolution, its forms, its bodies, its bindings, its captures and its returns
 * — for a run that has not been asked for yet.
 *
 * A root that declares required props is therefore structurally valid here and
 * invalid to `validateDocument({})`, which is the difference between "this
 * source is a program" and "this source is a program that can run with
 * nothing". Everything else is byte for byte the same walk and the same rule
 * catalog, so the two cannot come to disagree about what a document says.
 */
export function* validateDocumentStructure(
  options: ValidateDocumentOptions,
): Operation<DocumentValidation> {
  return yield* validate(options, false);
}

function* validate(
  options: ValidateDocumentOptions,
  rootValues: boolean,
): Operation<DocumentValidation> {
  const includes = options.includes ?? DEFAULT_INCLUDES;
  const declared = options.components ?? [];
  // Admitted before anything is read, on exactly the terms ordinary execution
  // admits declarations on. A set an execution would refuse describes an
  // environment no document could run in, so it is the caller's error rather
  // than the document's, and it escapes instead of becoming a diagnostic.
  assertDistinctIdentityNames(declared);
  for (const component of declared) {
    yield* admitDeclaration(component);
  }
  const registry = mergeRegistry(yield* Component.operations.registry, declaredRegistry(declared));
  const declarations = yield* admitExecutionDeclarations(options.declarations ?? [], registry);

  const state = new ValidationState(includes, registry, declarations, rootValues);
  yield* state.run(options);
  return state.finish();
}

/**
 * The one walk, and everything it accumulates.
 *
 * A class rather than a bag of parameters because every step writes into the
 * same three places — the diagnostic drafts, the invocation drafts, and the
 * source cache — and because the sorter at the end has to see all three
 * together to rewrite tokens into indexes.
 */
class ValidationState {
  readonly #includes: readonly string[];
  readonly #registry: ComponentRegistry;
  readonly #declarations: ExecutionDeclarationCatalog;
  /** Whether the root's props are checked against the values a run would pass. */
  readonly #rootValues: boolean;
  readonly #diagnostics: DraftDiagnostic[] = [];
  readonly #invocations: DraftInvocation[] = [];
  /**
   * One read per physical path, whatever is parsed from it.
   *
   * A path is bytes; what those bytes *mean* depends on who asked. Reading is
   * shared here so that a file reaches the walk once however many views of it
   * the document needs, and so that a retained root's supplied text is what a
   * component selecting its path sees rather than whatever is on disk now.
   */
  readonly #contents = new Map<string, string>();
  /**
   * One parsed view per path: the full Markdown definition an ordinary
   * component selection of that path produces.
   *
   * A targeted root is deliberately absent from this map. Its body is a
   * projection of one section, which is the view *it* was asked about and
   * stands in for nothing else — a component selecting the same path is asking
   * for the whole definition, and would be answered wrongly by a projection
   * that omits the sections it never selected.
   */
  readonly #sources = new Map<string, SourceEntry>();
  /** Parsed sources still waiting to have their own body walked. */
  readonly #queue: ParsedSourceEntry[] = [];
  /**
   * Diagnostics a parent construct found about one of its descendants, waiting
   * for the walk to reach that descendant.
   *
   * `<If>` reads its own body to split it, so a misplaced `<Else>` beneath it
   * is discovered before the walk arrives at the `<Else>` itself. The finding
   * belongs to both — the `<If>`'s structure is malformed, and the `<Else>` is
   * the element that is wrong — and preorder guarantees the parent is visited
   * first, so the child's record picks it up here rather than losing it.
   */
  readonly #deferred = new Map<ComponentElement, number[]>();
  #nextOrdinal = 0;
  #nextToken = 0;
  #sequence = 0;

  constructor(
    includes: readonly string[],
    registry: ComponentRegistry,
    declarations: ExecutionDeclarationCatalog,
    rootValues: boolean,
  ) {
    this.#includes = includes;
    this.#registry = registry;
    this.#declarations = declarations;
    this.#rootValues = rootValues;
  }

  *run(options: ValidateDocumentOptions): Operation<void> {
    const root = yield* this.#readRoot(options);
    if (root === undefined) {
      return;
    }

    // Root props are supplied JSON rather than document expressions, so the
    // whole object is validated: there is no dynamic value here to be opaque
    // about. A failure belongs to the root itself and invents no invocation.
    if (this.#rootValues) {
      yield* this.#validateRootProps(root, options.props ?? {});
    }

    this.#queue.push(root);
    while (this.#queue.length > 0) {
      const entry = this.#queue.shift()!;
      yield* this.#walk(entry.definition.bodySegments, {
        entry,
        isRoot: entry.ordinal === 0,
        insideLoop: false,
        insideAll: false,
        insideIf: false,
        insideTry: false,
        insideSwitch: false,
        insideSpawn: false,
        underAnswers: false,
        underFields: false,
        underChoice: false,
        enclosing: undefined,
      });
    }
  }

  /** The root, read and parsed, or `undefined` when it failed to become one. */
  *#readRoot(options: ValidateDocumentOptions): Operation<ParsedSourceEntry | undefined> {
    const ordinal = this.#nextOrdinal++;
    const path = rootSourcePath(options);
    if (isFunctionComponentPath(path)) {
      // A `.ts` root is a module execution would import, not a document. There
      // is no markdown to scan and no frontmatter to read, so the source itself
      // is what is wrong with it.
      this.#draft(ordinal, "source-invalid", {
        message: "Root document must be a markdown file, not a function component",
      });
      return undefined;
    }

    let content: string;
    try {
      content = yield* readRootSource(options);
    } catch (error) {
      this.#draft(ordinal, "source-unreadable", { message: unreadable(path), cause: error });
      return undefined;
    }
    // Supplied or read, these are this path's bytes for the rest of the walk.
    this.#contents.set(path, content);

    const parsed = yield* parseRootMarkdownDefinitionPhased(
      ROOT_NAME,
      path,
      content,
      options.target,
    );
    if (!parsed.ok) {
      const failure = definitionFailure(parsed.error);
      this.#draft(ordinal, codeForPhase(failure.phase), {
        message: messageOf(failure.original),
        cause: failure.original,
      });
      return undefined;
    }
    // An untargeted root's body *is* the whole file, which is exactly the
    // definition an ordinary component selection of this path parses — so it
    // registers as that view, and a name resolving here finds it already
    // scanned. A targeted root registers no view: it was asked about one
    // section, and a component selecting this path is asking about the whole
    // definition. Either way the bytes above are read once.
    const view = options.target === undefined ? path : undefined;
    // The same composition a run performs. A wrapper a Plugin composes is part
    // of the program this root becomes, so it is walked on the same terms — and
    // a candidate is checked against the profile that will run it (spec §5.4).
    let composed: ComponentDefinition;
    try {
      composed = yield* composeRootDefinition(parsed.value.definition);
    } catch (error) {
      this.#draft(ordinal, "source-invalid", { message: messageOf(error), cause: error });
      return undefined;
    }
    return this.#admitParsed(ordinal, composed, view);
  }

  /**
   * The cache entry for a selected Markdown definition, reading and parsing it
   * on its first invocation and reusing that one answer afterwards.
   *
   * The canonical selected path is the identity of this view, so two names
   * selecting one file share the entry, a definition that invokes itself finds
   * itself here rather than recursing, and a file that could not be read
   * carries one failure however many invocations selected it.
   *
   * The bytes come from the shared content cache when something has already
   * read them — a targeted root at this same path, most of all — so producing a
   * second view of one file costs a parse and never a second read.
   */
  *#loadSource(name: string, path: string): Operation<SourceEntry> {
    const cached = this.#sources.get(path);
    if (cached !== undefined) {
      return cached;
    }
    const ordinal = this.#nextOrdinal++;

    let content = this.#contents.get(path);
    if (content === undefined) {
      try {
        content = yield* readTextFile(path);
      } catch (error) {
        return this.#failSource(path, ordinal, "source-unreadable", unreadable(path), name, error);
      }
      this.#contents.set(path, content);
    }

    const parsed = yield* parseMarkdownDefinitionPhased(name, path, content);
    if (!parsed.ok) {
      const failure = definitionFailure(parsed.error);
      return this.#failSource(
        path,
        ordinal,
        codeForPhase(failure.phase),
        `${path}: ${messageOf(failure.original)}`,
        name,
        failure.original,
      );
    }

    const entry = this.#admitParsed(ordinal, parsed.value, path);
    this.#queue.push(entry);
    return entry;
  }

  #failSource(
    path: string,
    ordinal: number,
    code: DocumentValidationCode,
    message: string,
    component: string,
    cause?: unknown,
  ): FailedSourceEntry {
    // No position: nothing inside the file was reached, so there is no authored
    // place to point at. The file names itself in the message instead.
    const token = this.#draft(ordinal, code, { message, component, cause });
    const entry: FailedSourceEntry = { state: "failed", ordinal, token };
    this.#sources.set(path, entry);
    return entry;
  }

  /**
   * Record a parsed source, together with what its own body contract decided.
   *
   * The body contract is read here rather than during the walk because an
   * invocation of this definition may be checked long before this source's turn
   * in the queue comes up, and it has to be able to point at the same
   * diagnostics every other caller points at.
   */
  #admitParsed(
    ordinal: number,
    definition: ComponentDefinition,
    /** The path this parse is the full-definition view of, when it is one. */
    view?: string,
  ): ParsedSourceEntry {
    const facts = bodyStructureFacts(definition.bodySegments, definition.returns);
    const elementTokens = new Map<ComponentElement, number[]>();
    const bodyTokens: number[] = [];
    const owner = definition.name === ROOT_NAME ? undefined : definition.name;
    for (const drafted of this.#draftBodyFacts(ordinal, facts, owner)) {
      bodyTokens.push(drafted.token);
      if (drafted.element === undefined) {
        continue;
      }
      const existing = elementTokens.get(drafted.element);
      if (existing === undefined) {
        elementTokens.set(drafted.element, [drafted.token]);
      } else {
        existing.push(drafted.token);
      }
    }
    const entry: ParsedSourceEntry = {
      state: "parsed",
      ordinal,
      definition,
      bodyTokens,
      elementTokens,
    };
    if (view !== undefined) {
      this.#sources.set(view, entry);
    }
    return entry;
  }

  /**
   * One body-contract fact per diagnostic, at the position it was authored.
   *
   * Expansion renders the same facts as one aggregate printed error, which is
   * the right shape for a reader. A consumer acting on them needs each
   * violation separately, under its own code, so an `<Output>` in the wrong
   * place and a `<Return>` with no declaration do not arrive as one sentence.
   */
  #draftBodyFacts(
    ordinal: number,
    facts: BodyStructureFacts,
    owner: string | undefined,
  ): { token: number; element?: ComponentElement }[] {
    const drafted: { token: number; element?: ComponentElement }[] = [];
    for (const element of facts.exclusiveOutputs) {
      drafted.push({
        element,
        token: this.#draft(ordinal, "body-shape-invalid", {
          message: `${previewOutput(element)} — <Output> and \`returns\` are exclusive.`,
          component: "Output",
          ...positionOf(element),
        }),
      });
    }
    for (const element of facts.undeclaredReturns) {
      drafted.push({
        element,
        token: this.#draft(ordinal, "return-usage-invalid", {
          message:
            `${previewReturn(element)} requires a document or component that declares ` +
            "`returns`. Declare a return schema, or remove <Return>.",
          component: "Return",
          ...positionOf(element),
        }),
      });
    }
    if (facts.missingReturn) {
      drafted.push({
        token: this.#draft(ordinal, "return-usage-invalid", {
          message:
            "A component that declares `returns` renders nothing and produces exactly one " +
            "value through a <Return> its own body executes. This body writes no <Return>.",
          ...(owner === undefined ? {} : { component: owner }),
        }),
      });
    }
    for (const violation of facts.returnViolations) {
      drafted.push({
        element: violation.element,
        token: this.#draft(ordinal, "return-usage-invalid", {
          message: `${violation.message}.`,
          component: "Return",
          ...positionOf(violation.element),
        }),
      });
    }
    return drafted;
  }

  *#validateRootProps(root: ParsedSourceEntry, props: Record<string, Json>): Operation<void> {
    try {
      yield* validateProps(ROOT_NAME, props, root.definition.props);
    } catch (error) {
      if (error instanceof PropValidationError) {
        this.#draft(root.ordinal, "props-invalid", {
          message: error.message,
          issues: error.issues,
        });
        return;
      }
      throw error;
    }
  }

  *#walk(segments: readonly Segment[], context: LexicalContext): Operation<void> {
    for (const segment of segments) {
      if (segment.type === "codeBlock") {
        // The block is never compiled or run. Its `as=` annotation is authored
        // structure the scanner already decided about, so a refused one is a
        // definite failure of the source rather than of a process.
        const binding = segment.binding;
        if (binding !== undefined && !binding.ok) {
          this.#draft(context.entry.ordinal, "binding-invalid", {
            message: binding.error.message,
            ...(segment.position === undefined ? {} : { position: segment.position }),
          });
        }
        continue;
      }
      if (segment.type !== "component") {
        continue;
      }
      const selected = yield* this.#select(segment.name);
      yield* this.#visit(segment, selected, context);
      yield* this.#walk(segment.children, childContext(segment, selected, context));
    }
  }

  #select(name: string): Operation<ComponentSelection> {
    return selectComponent(name, {
      includes: this.#includes,
      registry: this.#registry,
      declared: this.#declarations,
    });
  }

  *#visit(
    segment: ComponentElement,
    selected: ComponentSelection,
    context: LexicalContext,
  ): Operation<void> {
    const draft: DraftInvocation = {
      name: segment.name,
      ...(segment.position === undefined ? {} : { position: segment.position }),
      tokens: [
        ...(context.entry.elementTokens.get(segment) ?? []),
        ...(this.#deferred.get(segment) ?? []),
      ],
      reasons: [],
    };
    this.#invocations.push(draft);

    // The engine's own constructs only. An installation's is checked against
    // the contract it declared, below, and never through the hard-coded rules
    // that belong to names this table owns.
    if (selected.kind === "structural" && "construct" in selected) {
      draft.origin = { kind: "structural", construct: selected.construct };
      for (const violation of this.#structuralViolations(segment, context)) {
        // A violation names the construct it is about and, when the check
        // walked past the element it was given, the element it is about. Both
        // the diagnostic and the record that points at it follow that element.
        const anchor = violation.element ?? segment;
        const token = this.#draft(context.entry.ordinal, violation.code, {
          message: violation.message,
          component: violation.source,
          ...positionOf(anchor),
        });
        draft.tokens.push(token);
        if (anchor !== segment) {
          this.#defer(anchor, token);
        }
      }
      // A structural operand the scanner could not read is a value the document
      // computes, and comparing it is expansion's alone. The construct's own
      // structure was still decided above, so a definite failure is reported as
      // a failure and only a well-formed element is reported opaque.
      if (draft.tokens.length === 0 && hasDynamicOperand(segment)) {
        draft.reasons.push("dynamic-props");
      }
      return;
    }

    if (selected.kind === "structural") {
      draft.origin = { kind: "structural", origin: selected.origin };
      // The contract is the admitted entry, read from the catalog this walk
      // already holds: selection reports which name was chosen, not what the
      // construct accepts.
      const admitted = this.#declarations.structural(segment.name);
      if (admitted === undefined) {
        throw new Error(`${segment.name} resolved as declared structural syntax nothing admitted`);
      }
      // Structure first, from the shared analysis canonical expansion reads, so
      // a region reported for sitting outside its construct is not also
      // reported for the props it wrote there. Both are decided from source;
      // neither reaches the installation's handler or expands a region body.
      for (const violation of analyzeStructure(segment, admitted, context.enclosing).violations) {
        const anchor = violation.element ?? segment;
        const token = this.#draft(context.entry.ordinal, violation.code, {
          message: violation.message,
          component: violation.source,
          ...positionOf(anchor),
        });
        draft.tokens.push(token);
        if (anchor !== segment) {
          this.#defer(anchor, token);
        }
      }
      yield* this.#checkContract(
        segment,
        context,
        draft,
        {
          props: admitted.props,
          captures: [],
          forms: admitted.forms,
          // A construct renders through its regions, so there is no value for a
          // site to capture and no `as` for one to have forgotten.
          hasReturns: false,
        },
        { refused: false },
      );
      return;
    }

    if (selected.kind === "unresolved") {
      // No origin: nothing was selected, so there is nothing to report having
      // been selected. That is the one invalid outcome with no origin at all.
      draft.tokens.push(
        this.#draft(context.entry.ordinal, "component-unresolved", {
          message: unresolvedMessage(segment.name, selected.searched),
          component: segment.name,
          ...positionOf(segment),
        }),
      );
      return;
    }

    if (selected.kind === "bundle") {
      // A component bundle is canonical resolution one document execution runs under.
      // Validation installs none, so this tier answers for no validation.
      throw new Error(
        `Component ${segment.name} resolved through a component bundle, which ` +
          "describes a document execution rather than a document.",
      );
    }

    // Engine-owned and independent of any contract, so the same two rules
    // expansion applies decide it here: how `as` was written, and what it may
    // name. Expansion asks the second about the value it resolved; this asks it
    // about the literal the author wrote, which is the value this phase has.
    const captureViolations: StructuralViolation[] = [];
    const asExpression = asExpressionViolation(segment.name, segment.expressions);
    if (asExpression !== undefined) {
      captureViolations.push(asExpression);
    }
    const asRefused = asBindingViolation(segment.name, segment.props.as);
    if (asRefused !== undefined) {
      captureViolations.push(asRefused);
    }
    for (const violation of captureViolations) {
      draft.tokens.push(
        this.#draft(context.entry.ordinal, violation.code, {
          message: violation.message,
          component: violation.source,
          ...positionOf(segment),
        }),
      );
    }
    // What this site captures, for the contract checks below. An `as` already
    // refused names nothing, and saying so a second time would report one
    // mistake twice.
    const capture: AuthoredCapture =
      captureViolations.length > 0
        ? { refused: true }
        : { refused: false, binding: capturedBinding(segment.props.as) };

    if (selected.kind === "declared-markdown") {
      draft.origin = {
        kind: "declared-markdown",
        origin: selected.origin,
        digest: selected.digest,
      };
      yield* this.#checkContract(
        segment,
        context,
        draft,
        {
          props: selected.definition.props,
          captures: [],
          forms: selected.forms,
          hasReturns: selected.definition.returns !== undefined,
        },
        capture,
      );
      return;
    }

    if (selected.kind === "protected") {
      // Checked from the declaration alone: what the name means is core's, and
      // validation neither runs an execution nor calls a factory to learn it.
      draft.origin = selected.origin;
      yield* this.#checkContract(
        segment,
        context,
        draft,
        {
          props: selected.component.props,
          captures: selected.component.captures ?? [],
          forms: selected.component.forms ?? BOTH_FORMS,
          hasReturns: selected.component.returns !== undefined,
        },
        capture,
      );
      return;
    }

    if (selected.kind === "registered") {
      draft.origin = selected.origin;
      const misused = yield* this.#fieldViolation(segment, selected, context);
      if (misused !== undefined) {
        draft.tokens.push(
          this.#draft(context.entry.ordinal, misused.code, {
            message: misused.message,
            component: misused.source,
            ...positionOf(segment),
          }),
        );
      }
      yield* this.#checkContract(
        segment,
        context,
        draft,
        {
          props: selected.definition.props,
          captures: selected.definition.captures ?? [],
          forms: selected.definition.forms ?? BOTH_FORMS,
          hasReturns: selected.definition.returns !== undefined,
        },
        capture,
      );
      return;
    }

    const origin: ComponentOrigin = { kind: "repository", path: selected.path };
    draft.origin = origin;

    if (isFunctionComponentPath(selected.path)) {
      // Its contract lives on the module's exports, and reading them would run
      // the module's top-level code. Nothing is assumed in its place: no forms,
      // no props schema, no captures, no return mode. Only the engine-owned
      // checks above applied, and what is left is unknown rather than accepted.
      if (draft.tokens.length === 0) {
        if (hasDynamicProp(segment, [])) {
          draft.reasons.push("dynamic-props");
        }
        draft.reasons.push("origin-only-contract");
      }
      return;
    }

    const source = yield* this.#loadSource(segment.name, selected.path);
    if (source.state === "failed") {
      // Every invocation that selected this definition points at the one
      // failure the source has, and none of them invents a second.
      draft.tokens.push(source.token);
      return;
    }
    // A definition whose own body contract is broken is broken for every
    // caller, at the position its own source states.
    draft.tokens.push(...source.bodyTokens);
    yield* this.#checkContract(
      segment,
      context,
      draft,
      {
        props: source.definition.props,
        captures: [],
        forms: BOTH_FORMS,
        hasReturns: source.definition.returns !== undefined,
      },
      capture,
    );
  }

  /**
   * The checks a complete contract makes possible: the authored form, the
   * return-mode requirement, and the props schema.
   */
  *#checkContract(
    segment: ComponentElement,
    context: LexicalContext,
    draft: DraftInvocation,
    contract: CompleteContract,
    capture: AuthoredCapture,
  ): Operation<void> {
    const ordinal = context.entry.ordinal;
    const form: InvocationForm = segment.selfClosing ? "self-closing" : "paired";
    if (!contract.forms.includes(form)) {
      draft.tokens.push(
        this.#draft(ordinal, "invocation-form-invalid", {
          message:
            `<${segment.name} /> is not written in a form it accepts: it was invoked ` +
            `${form}, and it accepts ${contract.forms.join(" and ")}.`,
          component: segment.name,
          ...positionOf(segment),
        }),
      );
    }

    // The same rule expansion applies, asked about the capture this site names.
    // A site whose `as` was already refused is not asked again.
    const missingCapture = capture.refused
      ? undefined
      : returnCaptureViolation(segment.name, contract.hasReturns, capture.binding);
    if (missingCapture !== undefined) {
      draft.tokens.push(
        this.#draft(ordinal, missingCapture.code, {
          message: missingCapture.message,
          component: missingCapture.source,
          ...positionOf(segment),
        }),
      );
    }

    // `slot` and `as` are the engine's, and a declared capture is handed over
    // unresolved — none of the three meets the schema, during execution or here.
    const statics = schemaVisible(segment.props, contract.captures);
    const dynamics = schemaVisible(segment.expressions, contract.captures);

    if (Object.keys(dynamics).length > 0) {
      // A required key is absent or it is not, and no value is needed to say
      // which — so this stays definite even beside a prop nothing can resolve.
      const missing = missingRequired(contract.props, statics, dynamics);
      if (missing.length > 0) {
        const error = new SchemaValidationError(
          segment.name,
          `Prop validation failed for <${segment.name} />:`,
          missing,
        );
        draft.tokens.push(
          this.#draft(ordinal, "props-invalid", {
            message: error.message,
            component: segment.name,
            issues: missing,
            ...positionOf(segment),
          }),
        );
      }
      // Ajv is not asked a question about an object it has not been given.
      // Partially solving a schema across the values that are there and the
      // ones that are not would answer with conclusions nothing established.
      draft.reasons.push("dynamic-props");
      return;
    }

    try {
      yield* validateProps(segment.name, statics, contract.props);
    } catch (error) {
      if (error instanceof PropValidationError) {
        draft.tokens.push(
          this.#draft(ordinal, "props-invalid", {
            message: error.message,
            component: segment.name,
            issues: error.issues,
            ...positionOf(segment),
          }),
        );
        return;
      }
      throw error;
    }
  }

  /**
   * What core's `<Elicit>` and its form elements need of each other, which no
   * one's props schema can say. Asked about the selected implementation, so a
   * document's own component of any of these names is held to its own contract.
   */
  *#fieldViolation(
    segment: ComponentElement,
    selected: ComponentSelection,
    context: LexicalContext,
  ): Operation<StructuralViolation | undefined> {
    const { name } = segment;
    const refuse = (message: string): StructuralViolation => ({
      code: "structural-usage-invalid",
      source: name,
      message,
    });
    if (isFormElement(selected, name)) {
      const read = name === FORM_ITEM ? context.underChoice : context.underFields;
      return read ? formElementViolation(segment) : refuse(strayMessage(name));
    }
    if (!asksWithFields(segment, selected)) {
      return undefined;
    }
    const fields = segment.children.filter(isFormField);
    if (fields.length === 0) {
      return refuse(missingQuestionMessage());
    }
    for (const used of formNames(fields)) {
      if (!isFormElement(yield* this.#select(used), used)) {
        return refuse(replacedMessage(used));
      }
    }
    return undefined;
  }

  /** Everything one structural construct's own source decided. */
  #structuralViolations(
    segment: ComponentElement,
    context: LexicalContext,
  ): readonly StructuralViolation[] {
    switch (segment.name) {
      case "Let":
        return letViolations(segment);
      case "Each":
        return eachViolations(segment);
      case "If": {
        // Every one of these is decided from source alone, so every one of them
        // is reported. Expansion stops at the first and expands neither branch,
        // which is its own established behavior over the same shared facts —
        // an author reading a validation result is owed all of them.
        const found: StructuralViolation[] = [];
        const unknownProp = ifPropsViolation(segment);
        if (unknownProp !== undefined) {
          found.push(unknownProp);
        }
        found.push(...ifStructure(segment).violations);
        const condition = ifConditionViolation(segment);
        if (condition !== undefined) {
          found.push(condition);
        }
        return found;
      }
      case "Try":
        return tryStructure(segment).violations;
      case "Catch":
      case "Finally":
        return context.insideTry
          ? []
          : [
              {
                code: "structural-usage-invalid",
                source: segment.name,
                message: strayTryBranchMessage(segment.name),
              },
            ];
      case "Switch":
        // Every branch's own source is decided here too, so a malformed `<Case>`
        // is reported wherever it was written — including one the comparison
        // would never have reached.
        return switchStructure(segment).violations;
      case "Loop":
        return loopViolations(segment);
      case "All":
        // Every child's own source is decided here too, so a malformed
        // `<Spawn>` — and a `<Return>` or `<Break>` that would leave one — is
        // reported wherever it was written, before any child could start.
        return allStructure(segment).violations;
      case "Spawn":
        // Every `<Spawn>` below an `<All>` belongs to that `<All>`, wherever it
        // was written: `allStructure()` walks the whole region and reports a
        // misplaced one at the element it found, so a second report here would
        // be the same sentence twice about one mistake. What is left is a
        // `<Spawn>` with no `<All>` above it at all.
        return context.insideAll
          ? []
          : [{ code: "structural-usage-invalid", source: "Spawn", message: straySpawnMessage() }];
      case "Break":
        // A `<Break>` reaching past its spawn is already reported by that
        // spawn's `<All>`, which says what is actually wrong with it — the loop
        // it reached for is outside the child — rather than that no loop exists.
        return context.insideSpawn && !context.insideLoop
          ? []
          : breakViolations(segment, context.insideLoop);
      case "PrintErrors":
        return printErrorsViolations(segment);
      case "Answers":
        return answersViolations(segment);
      case "Answer":
        return context.underAnswers
          ? answerViolations(segment)
          : [
              {
                code: "structural-usage-invalid",
                source: "Answer",
                message: strayAnswerMessage(),
              },
            ];
      case "Case":
        // A well-placed `<Case>` is its `<Switch>`'s, and one placed wrongly
        // under a `<Switch>` is already reported by that `<Switch>`'s own
        // structure. What is left is a `<Case>` with no `<Switch>` above it.
        return context.insideSwitch
          ? []
          : [{ code: "structural-usage-invalid", source: "Case", message: strayCaseMessage() }];
      case "Else":
        // A well-placed `<Else>` is its `<If>`'s, and one placed wrongly under
        // an `<If>` is already reported by that `<If>`'s own structure. What is
        // left is an `<Else>` with no `<If>` above it at all.
        return context.insideIf
          ? []
          : [{ code: "structural-usage-invalid", source: "Else", message: strayElseMessage() }];
      case "Output": {
        const propsViolation = outputPropsViolation(segment);
        return propsViolation === undefined
          ? []
          : [{ code: "structural-usage-invalid", source: "Output", message: propsViolation }];
      }
      case "Content":
        // A component's body projects what its invocation was given. A root
        // document is nobody's invocation, so there is nothing to project.
        return context.isRoot
          ? [
              {
                code: "structural-usage-invalid",
                source: "Content",
                message: strayStructuralMessage("Content"),
              },
            ]
          : [];
      default:
        // `<Return>` is the remaining case, and its whole contract belongs to
        // the body that declares — or fails to declare — `returns`, which the
        // source's own facts already stated. One written inside a `<Spawn>`
        // belongs to no such body, and is reported by that spawn's `<All>`.
        return [];
    }
  }

  /** Hold a parent's finding for the descendant record it belongs to. */
  #defer(element: ComponentElement, token: number): void {
    const existing = this.#deferred.get(element);
    if (existing === undefined) {
      this.#deferred.set(element, [token]);
      return;
    }
    existing.push(token);
  }

  #draft(
    sourceOrdinal: number,
    code: DocumentValidationCode,
    detail: {
      message: string;
      position?: Readonly<SourcePosition>;
      component?: string;
      issues?: readonly NormalizedIssue[];
      cause?: unknown;
    },
  ): number {
    const token = this.#nextToken++;
    this.#diagnostics.push({
      token,
      sourceOrdinal,
      sequence: this.#sequence++,
      code,
      message: detail.message,
      ...(detail.position === undefined ? {} : { position: detail.position }),
      ...(detail.component === undefined ? {} : { component: detail.component }),
      ...(detail.issues === undefined ? {} : { issues: detail.issues }),
      ...(detail.cause === undefined ? {} : { cause: detail.cause }),
    });
    return token;
  }

  /**
   * The finished answer.
   *
   * Ordering is decided once, here, and never during the walk: the root first,
   * then definitions in the order their first invocation discovered them; a
   * source's own unpositioned failure before anything positioned inside it;
   * then authored offset; then the closed code order; then discovery, which is
   * the stable tie breaker and is never public.
   */
  finish(): DocumentValidation {
    const sorted = [...this.#diagnostics].sort(compareDrafts);
    const indexes = new Map<number, number>();
    sorted.forEach((draft, index) => indexes.set(draft.token, index));

    const diagnostics: DocumentValidationDiagnostic[] = sorted.map((draft) => ({
      code: draft.code,
      message: draft.message,
      ...(draft.position === undefined ? {} : { position: draft.position }),
      ...(draft.component === undefined ? {} : { component: draft.component }),
      ...(draft.issues === undefined ? {} : { issues: draft.issues }),
    }));

    const invocations: InvocationValidation[] = this.#invocations.map((draft) => {
      const site: InvocationSite = {
        name: draft.name,
        ...(draft.position === undefined ? {} : { position: draft.position }),
      };
      if (draft.tokens.length > 0) {
        const diagnosticIndexes = [
          ...new Set(draft.tokens.map((token) => indexes.get(token)!)),
        ].sort((left, right) => left - right);
        return {
          ...site,
          outcome: "invalid",
          ...(draft.origin === undefined ? {} : { origin: draft.origin }),
          diagnosticIndexes,
        };
      }
      // Both remaining outcomes resolved, so both report an origin. A record
      // reaching here without one would mean selection answered and nothing
      // wrote down what it answered.
      const origin = draft.origin!;
      if (draft.reasons.length > 0) {
        return { ...site, outcome: "not-statically-checkable", origin, reasons: draft.reasons };
      }
      return { ...site, outcome: "valid", origin };
    });

    return {
      version: 1,
      outcome: diagnostics.length === 0 ? "valid" : "invalid",
      diagnostics,
      invocations,
    };
  }
}

function compareDrafts(left: DraftDiagnostic, right: DraftDiagnostic): number {
  if (left.sourceOrdinal !== right.sourceOrdinal) {
    return left.sourceOrdinal - right.sourceOrdinal;
  }
  const leftPositioned = left.position === undefined ? 0 : 1;
  const rightPositioned = right.position === undefined ? 0 : 1;
  if (leftPositioned !== rightPositioned) {
    return leftPositioned - rightPositioned;
  }
  if (left.position !== undefined && right.position !== undefined) {
    if (left.position.offset !== right.position.offset) {
      return left.position.offset - right.position.offset;
    }
  }
  const rank = documentValidationCodeRank(left.code) - documentValidationCodeRank(right.code);
  if (rank !== 0) {
    return rank;
  }
  return left.sequence - right.sequence;
}

/**
 * Whether this construct compares a value it cannot read from source.
 *
 * `<Switch>` and `<Case>` are the two that compare one, and the answer is how
 * the operand was written: a literal, and an expression the scanner resolved,
 * are both static. Every other construct decides its whole contract from source
 * and is never opaque.
 */
function hasDynamicOperand(segment: ComponentElement): boolean {
  if (segment.name !== "Switch" && segment.name !== "Case") {
    return false;
  }
  return "value" in segment.expressions;
}

/** Whether a name selected this implementation, whatever the name is. */
function selectsFormImplementation(selected: ComponentSelection, name: string): boolean {
  return selected.kind === "registered" && isFormImplementation(selected.definition.fn, name);
}

/** Whether a name selected core's own form element of that name. */
function isFormElement(selected: ComponentSelection, name: string): boolean {
  return FORM_ELEMENTS.has(name) && selectsFormImplementation(selected, name);
}

/** Whether this is core's own `<Elicit>`, written without a schema. */
function asksWithFields(segment: ComponentElement, selected: ComponentSelection): boolean {
  return (
    selectsFormImplementation(selected, "Elicit") &&
    !("schema" in segment.props) &&
    !("schema" in segment.expressions)
  );
}

/** The lexical facts one element's children are written under. */
function childContext(
  segment: ComponentElement,
  selected: ComponentSelection,
  context: LexicalContext,
): LexicalContext {
  const spawned = segment.name === "Spawn";
  return {
    entry: context.entry,
    isRoot: context.isRoot,
    // A spawn is a control-flow boundary: the loop that encloses the `<All>` is
    // not a loop its children may break, so the outer fact stops here and only
    // a `<Loop>` written inside the spawn opens a new one.
    insideLoop: !spawned && (context.insideLoop || segment.name === "Loop"),
    insideIf: context.insideIf || segment.name === "If",
    insideTry: context.insideTry || segment.name === "Try",
    insideSwitch: context.insideSwitch || segment.name === "Switch",
    // Never cleared by a spawn: a nested `<All>` owns its own descendants, and
    // everything below the outermost one already has an owner.
    insideAll: context.insideAll || segment.name === "All",
    insideSpawn: context.insideSpawn || spawned,
    underAnswers: segment.name === "Answers",
    underFields: asksWithFields(segment, selected),
    underChoice: isFormElement(selected, FORM_SELECT1),
    enclosing: segment.name,
  };
}

function positionOf(segment: ComponentElement): { position?: Readonly<SourcePosition> } {
  return segment.position === undefined ? {} : { position: segment.position };
}

/**
 * The props a schema may see: everything but the engine's own two and whatever
 * the selected definition declared a capture.
 */
function schemaVisible<T>(
  written: Record<string, T>,
  captures: readonly string[],
): Record<string, T> {
  const captured = new Set(captures);
  const visible: Record<string, T> = {};
  for (const [key, value] of Object.entries(written)) {
    if (key === "slot" || key === "as" || captured.has(key)) {
      continue;
    }
    visible[key] = value;
  }
  return visible;
}

/** Whether any schema-visible prop is written as an expression. */
function hasDynamicProp(segment: ComponentElement, captures: readonly string[]): boolean {
  return Object.keys(schemaVisible(segment.expressions, captures)).length > 0;
}

/**
 * Required properties whose key is written nowhere at all.
 *
 * Presence, not value: this asks only whether the author wrote the key, so it
 * stays definite beside a prop whose value nothing here can resolve. Every
 * other schema conclusion — type, additional properties, conditionals,
 * dependencies — is left to the one full-schema call, which runs only when
 * every schema-visible value is there.
 */
function missingRequired(
  schema: PropsSchema,
  statics: Record<string, Json>,
  dynamics: Record<string, string>,
): NormalizedIssue[] {
  const required = schema["required"];
  if (!Array.isArray(required)) {
    return [];
  }
  const issues: NormalizedIssue[] = [];
  for (const name of required) {
    if (typeof name !== "string" || name in statics || name in dynamics) {
      continue;
    }
    issues.push({
      instancePath: "",
      schemaPath: "#/required",
      keyword: "required",
      params: { missingProperty: name },
      message: `must have required property '${name}'`,
    });
  }
  return issues;
}

/** The code one parsing phase's failure is reported under. */
function codeForPhase(phase: DefinitionPhase): DocumentValidationCode {
  switch (phase) {
    case "source":
      return "source-invalid";
    case "target":
      return "target-invalid";
    case "frontmatter":
      return "frontmatter-invalid";
    case "props-declaration":
      return "props-declaration-invalid";
    case "returns-declaration":
      return "returns-declaration-invalid";
  }
}

/** What a source that could not be read says. */
function unreadable(path: string): string {
  return `Cannot read document source: ${path}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
