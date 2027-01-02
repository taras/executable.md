import type { ComponentInvocationHooks } from "./component-invocation-hooks.ts";
import type { InputCommand } from "./secrets/inputs.ts";
import { createInputOwner, attachInputOwner, inputValues } from "./secrets/inputs.ts";
import type { InputValues } from "./secrets/inputs.ts";
import type { SecretInputOwner } from "./secrets/inputs.ts";
import type { FilesystemHost, FilesystemInstaller } from "./filesystem-host.ts";
import type { FilesystemExpansion } from "./filesystem-placement.ts";
/**
 * Entry point — execute (spec §7).
 *
 * Wires together the boundary scanner, component import, expansion engine,
 * modifier system, and journal infrastructure. `execute` is delivered
 * through the Execution Api so extensions can decorate the execution
 * lifecycle as middleware.
 *
 * Journal runtime integration is concentrated at execution boundaries.
 * See DEC-005 in specs/decisions.md.
 */

import { Err, Ok, ensure, scoped, spawn, useScope, withResolvers, until } from "effection";
import type { Operation, Result, Stream } from "effection";
import { type Api, createApi, type Operations } from "@effectionx/context-api";
import {
  durableRun,
  DurableContext,
  createDurableOperation,
  ephemeral,
  preserveJournalProvenance,
  retainEvents,
  StaleInputError,
  type CoroutineId,
  type DurableEvent,
  type DurableStream,
  type Yield,
} from "@executablemd/durable-streams";
import { API, readTextFile, cwd, timeoutExec } from "@executablemd/runtime";
import type { ProcessOutcome } from "@executablemd/runtime";
import { cwd as processCwd } from "@effectionx/fs";
import { useComponentModules } from "./typescript-module.ts";
import type { LoadComponentModule } from "./typescript-module.ts";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import type { DurableRootControl, Workflow, Json } from "@executablemd/durable-streams";
import { createReplayStream } from "./replay-stream.ts";
import { ExecutionProtocolError, issueExecution } from "./execution-request.ts";
import { DocumentProtocolError, issueDocument } from "./document-request.ts";
import { claimBoundExec } from "./bound-exec.ts";
import type { DocumentSettlement, IssuedDocument } from "./document-request.ts";
import type { DocumentRequest, DurablePreparation } from "./document-request.ts";
import {
  CANNOT_DISCLOSE,
  parseComputedBindings,
  useComputedBindings,
} from "./computed-bindings.ts";
import type { ComputedBindings } from "./computed-bindings.ts";
import type { CompletionFailure, ExecutionRequest } from "./execution-request.ts";
import { createContext } from "effection";
import type { Context } from "effection";
import type {
  ComponentDefinition,
  ComponentRegistry,
  FunctionComponent,
  FunctionComponentDefinition,
  JsonObject,
  PropsSchema,
  ReturnsSchema,
  Segment,
  SourcePosition,
} from "./types.ts";
import { isJsonObject, parseJson, parseJsonObject } from "./json.ts";
import {
  compilePropsSchema,
  compileReturnsSchema,
  usePropsCompiler,
  validateProps,
} from "./validate.ts";
import { useParseCompiler } from "./components/parse-schema.ts";
import {
  documentOutline,
  isFunctionComponentPath,
  parseMarkdownDefinition,
  parseRootMarkdownDefinition,
  resolveDocumentTarget,
} from "./definition.ts";
import {
  asDocumentTargetError,
  documentTargetError,
  documentTargetFailure,
  findTarget,
  isCanonicalTarget,
  recordedDocumentTargetFailure,
  sameDocumentTargetFailure,
} from "./document-targets.ts";
import type { DocumentOutline, DocumentTargetFailure } from "./document-targets.ts";
import { parseReturnsDeclaration } from "./frontmatter.ts";
import {
  expandSegmentsWithin,
  expandBody,
  bodyHasOutput,
  validateBodyStructure,
  createBlockCounter,
  FollowedRendering,
} from "./expand.ts";
import { createReturnBody, missingReturnMessage } from "./return-flow.ts";
import type { BlockCounter, ComponentImportTerminal } from "./expand.ts";
import {
  DocumentationError,
  documentationError,
  documentationFailure,
  durabilityFailure,
  ErrorMode,
  filesFatalFailure,
  firstCause,
  useSegmentCauses,
} from "./errors.ts";
import {
  Component,
  importComponent,
  importThroughTerminal,
  isMissingImportProvider,
  raise,
} from "./component-api.ts";
import { sourceDescription } from "./source-position.ts";
import { SourceOwner, sourceOwnerDescription } from "./source-owner.ts";
import { durablePosition } from "@executablemd/durable-streams";
import type { DurablePosition } from "@executablemd/durable-streams";
import { emissions, exactly, renderSegment } from "./render.ts";
import {
  passagesWithin,
  provideTerminalCaptures,
  terminalCaptures,
  TerminalCaptures,
} from "./terminal-captures.ts";
import type { KeptText, TerminalPassageObserver } from "./terminal-captures.ts";
import { createExactSource } from "./output/exact-source.ts";
import type { ExactSource as ExactSourceRecord } from "./output/exact-source.ts";
import { DocumentOutput } from "./api.ts";
import {
  composeBoundExecChain,
  composeModifierChain,
  buildCommand,
  createModifierRegistry,
  useCodeBlock,
} from "./modifiers.ts";
import type { BoundExecChain, CodeBlockWorkflow, ModifierFactory } from "./modifiers.ts";
import { evalFactory } from "./eval-handler.ts";
import { persistFactory } from "./modifiers/persist.ts";
import { timeoutFactory } from "./modifiers/timeout.ts";
import { daemonFactory } from "./modifiers/daemon.ts";
import { ephemeralFactory } from "./modifiers/ephemeral.ts";
import { serviceFactory } from "./modifiers/service.ts";
import {
  DEFAULT_INCLUDES,
  effectiveRegistry,
  selectComponent,
  unresolvedMessage,
} from "./components/select.ts";
import { installedBundle } from "./components/bundle.ts";
import { InstalledComponents, privateClosure } from "./components/declared-markdown.ts";
import {
  admitInstalledDeclarations,
  isKnownKind,
  refuseUnknownKind,
} from "./execution-declarations.ts";
import type {
  ExecutionDeclaration,
  ExecutionDeclarationCatalog,
  ExpansionHandler,
  ExpansionRequest,
  RetainedInstallation,
} from "./execution-declarations.ts";
import { documentationOf } from "./components/documentation.ts";
import { registerComponents } from "./components/registration.ts";
import { admitGeneratedForms } from "./components/generated-metadata.ts";
import {
  admittedGenerated,
  declaredForms,
  formDispatcher,
  installFormSyntax,
  installIdentities,
  parseFormDeclaration,
} from "./invocation-identity.ts";
import type {
  FormSyntax,
  IdentityComponent,
  IdentityInstallation,
  ImportSelection,
} from "./invocation-identity.ts";
import { CanonicalImports, ExecutionImports } from "./components/component-resolution.ts";
import type { ImportTier } from "./components/component-resolution.ts";
import type { ExecutionEnvironment } from "./execution-environment.ts";
import {
  EXECUTION_BUILT_COMPONENTS,
  FIXED_COMPONENTS,
  ProtectedImports,
} from "./components/protected.ts";
import { coreComponentDefinition, CORE_ORIGIN } from "./components/registry.ts";
import { bindGeneratedRootEvaluator, pinnedComponent } from "./generated-xmd.ts";
import type { GeneratedXmdRequest, GeneratedXmdRootResult } from "./generated-xmd.ts";
import {
  createGeneratedRootOwner,
  HostExecutionError,
  isGeneratedRootEvent,
} from "./generated-root-owner.ts";
import type { BoundRootEvaluator, GeneratedRootOwner } from "./generated-root-owner.ts";
import { SYNTAX_COMPONENT, SYNTAX_PROTECTED } from "./components/Syntax.ts";
import { rootSyntaxReference } from "./syntax-reference.ts";
import type { SyntaxReference } from "./syntax-reference.ts";
import { useRootSyntaxReference } from "./syntax-api.ts";
import { capturedDocumentation } from "./documentation-api.ts";
import {
  captureEvaluationProfile,
  evaluationLifetime,
  EvaluationProfileError,
  selectedTables,
} from "./evaluation-profile.ts";
import type {
  EvaluationLifetime,
  EvaluationProfile,
  ResolvedAnswer,
  ResolvedAnswers,
} from "./evaluation-profile.ts";
import { admitGeneratedSelection } from "./generated-selection.ts";
import type { AdmittedSelection } from "./generated-selection.ts";
import { componentAnswerRegistrar } from "./component-answers.ts";
import type { ComponentAnswerInstallation } from "./component-answers.ts";
import { packagedAssetReader } from "./component-documentation.ts";
import type { DocumentationContribution, DocumentationReader } from "./component-documentation.ts";
import type { ComponentBundle, ComponentBundleCatalog } from "./components/bundle.ts";
import type { CodeBlockContext, CodeBlockResult, EvalEnv } from "./types.ts";
import { readRootSource, rootSourcePath } from "./root-source.ts";
import { composeRootDefinition } from "./root-composition.ts";
import type { RootDocumentSource } from "./root-source.ts";
import { useEvalScope } from "@effectionx/scope-eval";
import { declaredRouting, FOREGROUND, route, withRouting } from "./foreground.ts";
import type { ForegroundRouting } from "./foreground.ts";
import { checkedFailureLedger, refuseCheckedFailure } from "./component-failures.ts";
import { authoredStop } from "./components/Fail.ts";
import { provideTestHarnessInstallers } from "./test-harness.ts";
import type { TestHarnessInstaller } from "./test-harness.ts";
import type { CheckedFailures } from "./component-failures.ts";
import { clearsLiveOutput, useSecretDetection } from "./secrets/policy.ts";
import { propsEnvironment } from "./eval-env.ts";
import { liveEnvironment, validateBindingName } from "./live-env.ts";

export interface ExecuteSettings {
  /** Durable stream for journaling. */
  stream: DurableStream;

  /** JSON values supplied to the root document (default: `{}`). */
  props?: Record<string, Json>;

  /** Component search directories (default: ["./components", "./"]) */
  includes?: string[];

  /** Custom modifier factories to register */
  modifiers?: Record<string, ModifierFactory>;

  /**
   * Detect credentials before durable events persist.
   * Enabled unless the trusted host explicitly supplies `false`.
   */
  secretDetection?: boolean;

  /**
   * Retain each foreground command's stdout and stderr in its durable record.
   *
   * Defaults to `true`, so a caller that hands over a durable stream keeps the
   * record it has always had. A host that wants no diagnostic record — the CLI
   * without `--journal` — passes `false`, and the run then keeps exit status
   * alone and never accumulates the bytes on their way to the reader (#441).
   */
  retainProcessOutput?: boolean;
}

/**
 * What to execute and how: the root document — a path, or text supplied with
 * its `<eval>` identity — together with the run's settings.
 */
export type ExecuteOptions = RootDocumentSource & ExecuteSettings;

/**
 * What resolving a name decided, in a form the journal can hold.
 *
 * Selection is an observation of the environment — which files exist, what is
 * registered — so it belongs inside the durable operation with the read it
 * leads to. A registration is recorded by origin rather than by value: a
 * function cannot be serialized, so replay restores the origin and looks the
 * implementation up again in the scope that is running now.
 */
type DurableSelection =
  | { kind: "repository"; path: string; content: string; target?: string }
  | { kind: "target-failure"; path: string; content: string; failure: TargetFailureRecord }
  | { kind: "registered"; origin: string; reserved: boolean }
  /**
   * A component the execution is closed over.
   *
   * The exact pinned source is retained, as a repository selection retains what
   * it read, so a replay reconstructs the component from the record instead of
   * resolving a name again. `path` is the canonical repository-relative path of
   * the blob, never the declaration a root document wrote, and the hash is the
   * blob's own object id — which is what a trusted host verifies the retained
   * selection against before any of it is replayed.
   */
  | { kind: "bundle"; path: string; sourceHash: string; content: string }
  /**
   * Exact Markdown this execution declares.
   *
   * The origin, the digest and the bytes are all retained, because what a
   * replay has to be sure of is that the run it is continuing was expanding
   * *this* asset. A build that ships different bytes under the same name, or a
   * host that no longer declares it, refuses rather than continuing somebody
   * else's policy.
   */
  | {
      kind: "declared-markdown";
      origin: string;
      digest: string;
      content: string;
      /**
       * Whether the host declared this component's rendering to be source.
       *
       * Closed: present only as `true`, and absent means the ordinary prose
       * disposition. It is retained because it decides how the bytes this
       * component produces are published — a continuation that resumed under a
       * different answer would present a program as prose, or prose as a
       * program, from the same origin and the same digest.
       */
      exact?: true;
    }
  /**
   * A component only the declaration that carries it may write.
   *
   * Nothing else is retained: the implementation is built from an identity
   * authenticator this execution minted and is reachable from nowhere, so a
   * replay reconstructs it the same way the live run did — by being inside the
   * same declaration's body when it asks.
   */
  | { kind: "declared-private"; origin: string }
  /**
   * A component canonical core protects.
   *
   * Nothing but the kind is retained. The name is already the record's identity,
   * and what the name resolves to is core's own table rather than anything a
   * host, a registry or a checkout supplies — so a replay reconstructs it the
   * way the live run did, by asking the copy of core that is running.
   */
  | { kind: "protected" };

/**
 * What a recorded import decided, read as a closed protocol.
 *
 * Journal data, so it is parsed rather than asserted: every variant declares
 * exactly its own members, an unknown kind is malformed rather than absent, and
 * a value that will not be read — an accessor that throws, a proxy that traps —
 * is malformed too. Nothing it holds reaches a diagnostic.
 */
function readDurableSelection(value: unknown): DurableSelection | undefined {
  const record = attempt(() => parseJson(value));
  if (record === undefined || !isJsonObject(record)) {
    return undefined;
  }
  const members = Object.keys(record).length;
  const kind = record["kind"];

  if (kind === "registered") {
    const origin = record["origin"];
    const reserved = record["reserved"];
    if (members !== 3 || typeof origin !== "string" || typeof reserved !== "boolean") {
      return undefined;
    }
    return { kind: "registered", origin, reserved };
  }

  if (kind === "declared-private") {
    const origin = record["origin"];
    if (members !== 2 || typeof origin !== "string") {
      return undefined;
    }
    return { kind: "declared-private", origin };
  }

  if (kind === "protected") {
    if (members !== 1) {
      return undefined;
    }
    return { kind: "protected" };
  }

  if (kind === "declared-markdown") {
    const origin = record["origin"];
    const digest = record["digest"];
    const declaredContent = record["content"];
    // Four members, or five when the optional disposition is present. Anything
    // else — a member this version does not know, or `exact` written as
    // anything but `true` — is a record this version cannot read rather than
    // one it may guess at.
    const exact = record["exact"];
    const withExact = Object.hasOwn(record, "exact");
    if (
      members !== (withExact ? 5 : 4) ||
      typeof origin !== "string" ||
      typeof digest !== "string" ||
      typeof declaredContent !== "string" ||
      (withExact && exact !== true)
    ) {
      return undefined;
    }
    return {
      kind: "declared-markdown",
      origin,
      digest,
      content: declaredContent,
      ...(withExact ? { exact: true } : {}),
    };
  }

  const path = record["path"];
  const content = record["content"];
  if (typeof path !== "string" || typeof content !== "string") {
    return undefined;
  }

  if (kind === "bundle") {
    const sourceHash = record["sourceHash"];
    if (members !== 4 || typeof sourceHash !== "string") {
      return undefined;
    }
    return { kind: "bundle", path, sourceHash, content };
  }

  if (kind === "repository") {
    const target = record["target"];
    if (target === undefined) {
      return members === 3 ? { kind: "repository", path, content } : undefined;
    }
    if (members !== 4 || typeof target !== "string" || !isCanonicalTarget(target)) {
      return undefined;
    }
    return { kind: "repository", path, content, target };
  }

  if (kind === "target-failure") {
    const failure = recordedDocumentTargetFailure(record["failure"]);
    if (members !== 4 || failure === undefined) {
      return undefined;
    }
    return {
      kind: "target-failure",
      path,
      content,
      failure: {
        kind: failure.kind,
        selector: failure.selector,
        matches: [...failure.matches],
        available: [...failure.available],
      },
    };
  }

  return undefined;
}

/**
 * What a resumed run says when a recorded component import cannot be read.
 *
 * Fixed: the record is journal data, and describing what it holds would put
 * whatever a hostile history planted into a diagnostic.
 */
const UNREADABLE_IMPORT_RECORD = "A recorded component import cannot be read by this version.";

/**
 * A selection that named no single section, as the journal holds it.
 *
 * A failed selection is an observation of the document, not an accident: the
 * text was read, and it does not offer what was asked for. Recording it as data
 * — rather than letting the effect fail and keeping only a serialized message —
 * is what lets a resumed run tell "the same request, failing the same way" from
 * "a different request the recorded run never made", and what lets the failure
 * be rebuilt with its fields intact instead of reduced to prose.
 *
 * `selector` is sanitized invocation metadata. It is never identity: it does
 * not occupy the exact-target field, and it never reaches a retained
 * definition.
 */
type TargetFailureRecord = {
  kind: string;
  selector: string;
  matches: string[];
  available: string[];
};

function targetFailureRecord(failure: DocumentTargetFailure): TargetFailureRecord {
  return {
    kind: failure.kind,
    selector: failure.selector,
    matches: [...failure.matches],
    available: [...failure.available],
  };
}

/**
 * Everything one import needs to decide a name and build what it decided.
 *
 * One value rather than eight parameters, because two callers pass it: the
 * ordinary durable terminal below, and canonical execution's own private
 * resolution of the provider-backed names an evaluation profile admits. The two
 * differ in whether the decision is journaled, and in nothing else — which is
 * the property this shape exists to make true rather than to promise.
 */
interface ImportInputs {
  readonly loadModule: LoadComponentModule;
  readonly searchPaths: string[];
  readonly registry: ComponentRegistry;
  readonly bundle: ComponentBundleCatalog | undefined;
  readonly declared: InstalledComponents | undefined;
  /** Everything this execution declares, as selection reads it. */
  readonly catalog: ExecutionDeclarationCatalog;
  readonly guarded: ReadonlyMap<string, FunctionComponentDefinition>;
}

/**
 * What resolving this name decides, before anything is built from it.
 *
 * The root import reads its own source here, so the journal holds the root's
 * identity and its text: a replay restores both without reading anything,
 * whether the source was a file or supplied. The selector resolves here too,
 * against the text this decision is about to record, so the exact target the run
 * executed is part of the record rather than something a later read has to
 * rediscover.
 */
function* selectImport(
  name: string,
  root: RootDocumentSource | undefined,
  inputs: ImportInputs,
  /** The private offer this element carries, taken before the decision. */
  claimed: PrivateOffer,
): Operation<DurableSelection> {
  if (name === "__root__" && root) {
    const path = rootSourcePath(root);
    const content = yield* readRootSource(root);
    if (root.target === undefined) {
      return { kind: "repository", path, content };
    }
    const resolved = resolveDocumentTarget(path, content, root.target);
    if (resolved.ok) {
      return { kind: "repository", path, content, target: resolved.value };
    }
    const failure = asDocumentTargetError(resolved.error);
    if (failure === undefined) {
      throw resolved.error;
    }
    return {
      kind: "target-failure",
      path,
      content,
      failure: targetFailureRecord(failure.data),
    };
  }

  if (claimed !== undefined) {
    return { kind: "declared-private", origin: claimed.origin };
  }

  const { searchPaths, registry, bundle, declared, catalog } = inputs;
  const selected = yield* selectComponent(name, {
    includes: searchPaths,
    registry,
    ...(bundle === undefined ? {} : { bundle }),
    declared: catalog,
  });

  switch (selected.kind) {
    case "protected":
      // Nothing about the answer is recorded: what this name means is core's
      // own, so a replay asks the copy of core that is running rather than
      // restoring an origin a registry would have to still hold.
      return { kind: "protected" };
    case "repository":
      return {
        kind: "repository",
        path: selected.path,
        content: yield* readTextFile(selected.path),
      };
    case "bundle":
      // The exact pinned source, already in hand: the bundle was read from the
      // definition's own commit before this run existed, so recording it reads
      // nothing and a replay reconstructs it without resolving a name.
      return {
        kind: "bundle",
        path: selected.path,
        sourceHash: selected.sourceHash,
        content: selected.content,
      };
    case "declared-markdown":
      // The exact declared bytes, already in hand: they were admitted before
      // this run imported a root, so recording them reads nothing and a replay
      // reconstructs the component without resolving a name.
      return {
        kind: "declared-markdown",
        origin: selected.origin,
        digest: selected.digest,
        content: selected.source,
        // Recorded only when it holds, so an ordinary declaration's record is
        // exactly what it always was.
        ...(selected.exact ? { exact: true } : {}),
      };
    case "registered":
      return {
        kind: "registered",
        origin: selected.origin.kind === "registered" ? selected.origin.origin : "",
        reserved: selected.origin.kind === "registered" && selected.origin.reserved,
      };
    case "structural":
      // Both arms end here the same way: syntax is expanded where it is
      // written rather than imported. Which one it is decides only who owns it.
      throw new Error(
        "construct" in selected
          ? `${name} is structural syntax the engine owns, so it never resolves a component`
          : `${name} is structural syntax this execution's host declared, so it never resolves ` +
              "a component",
      );
    case "unresolved":
      throw new Error(unresolvedMessage(name, selected.searched));
  }
}

/** What a declaration offered this element, when the element is inside one. */
type PrivateOffer = ReturnType<InstalledComponents["claim"]> | undefined;

/**
 * The definition one decided selection produces.
 *
 * A plain `Operation`, so both callers reach the identical code: the durable
 * terminal runs it behind one `ephemeral()`, which is what it always was — every
 * step here is transparent to the journal — and canonical execution's private
 * capture runs it directly, before a durable run exists to be transparent to.
 */
function* materializeImport(
  name: string,
  selection: DurableSelection,
  inputs: ImportInputs,
  claimed: PrivateOffer,
): Operation<ComponentDefinition | FunctionComponentDefinition> {
  const { registry, declared, guarded } = inputs;

  // Rebuilt here rather than carried out of the durable operation, so a replayed
  // failed selection and a live one raise the same error with the same fields.
  // Parsed rather than trusted: the record is journal data.
  if (selection.kind === "target-failure") {
    const failure = recordedDocumentTargetFailure(selection.failure);
    if (failure === undefined) {
      throw new Error(UNREADABLE_ROOT_RECORD);
    }
    throw documentTargetError(failure);
  }

  if (selection.kind === "protected") {
    // The implementation this execution built from the claimant it minted for
    // this component. Not a registry lookup and not a file: a protected name is
    // canonical core's answer, and an execution that built none for it has no
    // protected implementation to run.
    const own = guarded.get(name);
    if (own === undefined) {
      throw new Error(
        `Component ${name} was recorded as a component canonical core owns, and this execution ` +
          "built no implementation for it.",
      );
    }
    return own;
  }

  if (selection.kind === "registered") {
    // The function was never journaled. Find the implementation the recorded
    // origin names in the registry this run has; refusing when it is gone is
    // what keeps a replay from quietly invoking somebody else's component.
    const entry = effectiveRegistry(registry).get(name);
    const found = selection.reserved ? entry?.reserved : entry?.default;
    if (!found || found.origin !== selection.origin) {
      const kind = selection.reserved ? "reserved registration" : "registration";
      throw new Error(
        `Component ${name} was recorded as the ${kind} "${selection.origin}", which is not ` +
          `registered in this run${found ? ` — "${found.origin}" is registered instead` : ""}.`,
      );
    }
    return found.definition;
  }

  if (selection.kind === "declared-private") {
    // The offer is what makes a private name resolvable, and it was taken
    // before the record was read. A replay that reaches this without one is
    // expanding something other than the declaration that authored the element.
    if (claimed === undefined || claimed.origin !== selection.origin) {
      throw new Error(
        `Component ${name} was recorded as a private declaration, which nothing being expanded ` +
          "here declares.",
      );
    }
    return claimed.definition;
  }

  if (selection.kind === "declared-markdown") {
    const declaration = declared?.component(name);
    // The disposition compares like every other term, absence included: a host
    // that added or removed it is publishing the same bytes a different way,
    // which is a different answer to the question this run already recorded.
    if (
      declaration === undefined ||
      declaration.origin !== selection.origin ||
      declaration.digest !== selection.digest ||
      declaration.source !== selection.content ||
      declaration.exact !== (selection.exact === true)
    ) {
      throw new Error(
        `Component ${name} was recorded as the declared Markdown "${selection.origin}", which is ` +
          `not what this run declares${declaration ? ` — "${declaration.origin}" is declared instead` : ""}.`,
      );
    }
    // The parse admission produced, from the exact bytes the record carries.
    // Reading a file here would let a checkout answer for a first-party asset.
    return declaration.definition;
  }

  if (selection.kind === "bundle") {
    // Reconstructed from the record's own source. Selection already decided
    // this name, and a bundled component is Markdown by construction, so
    // nothing here reads a file or imports a module.
    return yield* parseMarkdownDefinition(name, selection.path, selection.content);
  }

  const { path, content, target } = selection;

  // Function component: .ts file — import() the module
  if (isFunctionComponentPath(path)) {
    // Against the process's directory, not the contextual `Env.cwd`: the search
    // that chose this path stats there too, so a component that rebinds `cwd`
    // for its content — `<TempDir>` — does not change which components that
    // content can resolve, or leave a selected path unloadable.
    const currentDir = yield* processCwd();
    const absolutePath = isAbsolute(path) ? path : `${currentDir}/${path}`;
    const mod = yield* inputs.loadModule(content, pathToFileURL(absolutePath).href);
    if (typeof mod !== "object" || mod === null) {
      throw new Error(`Function component "${name}" at ${path} did not load a module`);
    }

    // Read before the default export, because a declaration carries the bodies
    // for a component that has more than one. What it produces is a dispatcher
    // this copy of core built — the copy performing the execution — so a
    // component loaded from disk beside its own copy of core is still
    // authenticated against the invocation this engine minted.
    const declaration = parseFormDeclaration("form" in mod ? mod.form : undefined);
    const defaultExport = "default" in mod ? mod.default : undefined;
    let fn: FunctionComponent;
    if (declaration !== undefined) {
      fn = formDispatcher(declaration);
    } else {
      if (!isFunctionComponent(defaultExport)) {
        throw new Error(
          `Function component "${name}" at ${path} must have a default export that is a generator function`,
        );
      }
      fn = defaultExport;
    }

    const propsExport = "props" in mod ? mod.props : undefined;
    const props: PropsSchema =
      propsExport === undefined
        ? { type: "object", properties: {}, additionalProperties: false }
        : parseJsonObject(propsExport);
    yield* compilePropsSchema(props);

    const forms = declaration === undefined ? undefined : declaredForms(declaration);
    // What this component is offered generated use for, declared where it is
    // implemented. A module that states none is a component no selection can
    // admit, which is what a host's selection of the name then refuses on; one
    // that states something unusable refuses here, where it is read, rather
    // than at the first table that would admit the name.
    const offered = "generated" in mod ? admitGeneratedForms(mod.generated, forms) : undefined;
    if (offered !== undefined && !offered.ok) {
      throw new Error(`Function component "${name}" at ${path} ${offered.error.message}`);
    }

    const definition: FunctionComponentDefinition = {
      kind: "function",
      name,
      props,
      // Read off the same declaration the dispatcher is built from, so what the
      // component accepts and what it says it accepts come from one value.
      ...(forms === undefined ? {} : { forms }),
      ...(offered === undefined ? {} : { generated: offered.value }),
      fn,
    };

    if ("returns" in mod && mod.returns !== undefined) {
      const returns = parseReturnsDeclaration(mod.returns);
      yield* compileReturnsSchema(returns);
      definition.returns = returns;
    }

    return definition;
  }

  // Markdown component: parse at runtime — deterministic from content.
  // A recorded target projects the recorded content, so a resumed run executes
  // the same section from the same text the first run recorded, whatever the
  // file on disk says now.
  if (target !== undefined) {
    return (yield* parseRootMarkdownDefinition(name, path, content, target)).definition;
  }
  return yield* parseMarkdownDefinition(name, path, content);
}

/**
 * Resolve one name the way an execution's own capture does: through the same
 * decision and the same construction, and into no journal at all.
 *
 * Canonical execution reaches this for the provider-backed names an evaluation
 * profile admits, before the root import and before any document code. What it
 * skips is the durable record — a capture is not authored work, and an
 * `import_component` written for it would be an effect a continuation would then
 * have to account for.
 */
function* resolveImportUnrecorded(
  name: string,
  inputs: ImportInputs,
): Operation<ComponentDefinition | FunctionComponentDefinition> {
  const claimed = inputs.declared?.claim(name);
  const selection = yield* selectImport(name, undefined, inputs, claimed);
  return yield* materializeImport(name, selection, inputs, claimed);
}

/** What a selected name this execution could not retain an implementation for refuses with. */
const UNPUBLISHED_ANSWER =
  "a host selected a name for generated use, and the implementation the import chain answered " +
  "with is neither canonical resolution's own answer nor one a provider published. A fragment " +
  "runs the implementation its execution retained, or it runs none.";

/**
 * Resolve every name this host selected, once, before public execution policy,
 * before the root import and before any document code exists.
 *
 * Eager on purpose. A selection that resolved a name lazily would resolve it
 * through whatever middleware the running document had arranged by then, which
 * is exactly the substitution an admitted identity exists to close. So the
 * lookup happens here, through the complete ordinary `Component.importComponent`
 * chain — every provider handler composes around it — and terminates in a
 * private canonical resolver that writes no `import_component` record: a capture
 * is not authored work, and a durable record for it would be an effect a
 * continuation then had to account for.
 *
 * What comes back is asked about once, and there are exactly two ways it can be
 * an implementation this execution may retain. A provider may have published
 * it, through the request it was handed. Or canonical resolution produced it
 * and core published it there: core's defaults, its fixed filesystem
 * components, the protected tier, a registration a package made and a
 * repository component are all legitimate answers for a selected name, and
 * requiring a provider to publish them again would make a host install a
 * provider to be given what it already resolves to.
 *
 * Either way the publication is made where the answer was produced, not where
 * it came back. So a handler that replaces the answer returns something nobody
 * published, and one that edits the canonical answer in place is compared
 * against the copy taken at publication — both refuse.
 *
 * Either way the one call that identifies the answer is the call that answers
 * with core's own copy of it, taken when it was published and before the chain
 * could see it again. So the value this run keeps is the value the check was
 * made about: there is no second read of the chain's object for an alternating
 * proxy or a computed member to answer differently.
 *
 * What each selected form of that definition runs as is the definition's own,
 * and the capture holds every selected form to it.
 */
function* resolveSelectedComponents(
  names: readonly string[],
  imports: CanonicalImports,
  inputs: ImportInputs,
): Operation<ResolvedAnswers> {
  const answers = new Map<string, ResolvedAnswer>();
  if (names.length === 0) {
    return answers;
  }
  const canonicalProvider = imports.provider(CORE_ORIGIN);
  yield* scoped(function* () {
    yield* Component.around(
      {
        *importComponent([name, position], _next) {
          const answer = yield* resolveImportUnrecorded(name, inputs);
          // Published from the innermost position, on the exact object
          // materialization produced, so a handler composed around this one
          // publishes nothing: middleware that returns this answer unchanged
          // leaves the publication on it, middleware that edits it in place is
          // compared against the copy taken here, and middleware that returns
          // anything else returns something nobody published. A foreign
          // implementation carrying core's own URLs is not this object, so
          // copying them publishes nothing either.
          const asked = canonicalProvider.open(name, position);
          try {
            return asked.request.answer(answer);
          } finally {
            asked.close();
          }
        },
      },
      { at: "min" },
    );
    for (const name of names) {
      // One resolution, one publication window. It opens before the chain is
      // asked and closes however this iteration leaves — answered, refused, or
      // cancelled partway through — so a handler that lost this decision, or
      // one still holding its request while the *next* name resolves, publishes
      // nothing into a decision that is already made.
      const resolution = imports.beginResolution(name);
      let identified;
      try {
        // The resolution this run opened is handed to identification rather
        // than looked up: what makes an answer this import's is the exact
        // window object, so provenance is never read out of whichever window
        // happens to be current when the question is asked.
        identified = imports.identify(resolution, yield* importComponent(name));
      } finally {
        resolution.close();
      }
      if (identified === undefined) {
        throw new EvaluationProfileError(UNPUBLISHED_ANSWER);
      }
      const { origin, definition: own } = identified;
      // An answer this execution could not keep a copy of never reaches here:
      // identification refuses it above, because there would be nothing to hand
      // back. What is left is an answer that copied fine and is not something a
      // fragment can invoke — a Markdown definition, or a structural one.
      if (own.kind !== "function" || typeof own.fn !== "function") {
        throw new EvaluationProfileError(
          `a host selected <${name} /> for generated use, and the import chain answered with a ` +
            "definition that has no implementation to invoke. A selected name runs something.",
        );
      }
      answers.set(name, { definition: own, origin });
    }
  });
  return answers;
}

function* durableImportComponent(
  name: string,
  root: RootDocumentSource | undefined,
  position: Readonly<SourcePosition> | undefined,
  inputs: ImportInputs,
  admitted: ((owner: DurablePosition) => void) | undefined,
): Workflow<ComponentDefinition | FunctionComponentDefinition> {
  // Taken before the durable operation and outside it, because the offer is
  // canonical core's own and a replay has to reach this the same way the live
  // run did: the element asking is inside the declaration's body, or it is not.
  const claimed = name === "__root__" ? undefined : inputs.declared?.claim(name);
  const sourceOwner = yield* ephemeral(SourceOwner.get());
  const coordinate = yield* ephemeral(durablePosition());
  const recorded = yield createDurableOperation<DurableSelection>(
    // The root import is the run's own entry rather than an authored element,
    // so it carries no source however it was reached.
    {
      type: "import_component",
      name,
      ...(root ? {} : sourceOwnerDescription(position, sourceOwner)),
    },
    () => selectImport(name, root, inputs, claimed),
  );

  // Parsed rather than asserted: a replay hands back whatever the journal holds,
  // and a history somebody else wrote is not a `DurableSelection` because it
  // type-checked on the way in.
  const selection = readDurableSelection(recorded);
  if (selection === undefined) {
    throw new Error(name === "__root__" ? UNREADABLE_ROOT_RECORD : UNREADABLE_IMPORT_RECORD);
  }

  const definition = yield* ephemeral(materializeImport(name, selection, inputs, claimed));
  admitted?.(coordinate);
  return definition;
}

function isFunctionComponent(value: unknown): value is FunctionComponent {
  return typeof value === "function";
}

/**
 * What one run's selector decided: the whole document, one exact section, or a
 * failure that named none.
 *
 * Selection is compared as an outcome rather than as a target string, because a
 * failed selection is an outcome too. Without the third case a journal written
 * by one selector that matched nothing would answer a later request for a
 * section that does exist.
 */
type SelectionOutcome =
  | { kind: "whole" }
  | { kind: "exact"; target: string }
  | { kind: "failed"; failure: DocumentTargetFailure };

/**
 * What the fixed diagnostic says when a recorded root import cannot be read,
 * and all it says.
 *
 * Cause-free: the record is journal data, and quoting it back would put
 * whatever it holds into a diagnostic.
 */
const UNREADABLE_ROOT_RECORD = "The recorded root document import cannot be read by this version.";

/** The coroutine a document execution's own terminal result belongs to. */
/**
 * What a resumed run says when the history it was handed failed before
 * importing a root document, and that document was not this one.
 *
 * Fixed, like the unreadable-record diagnostic beside it: what the record names
 * is journal data, and naming it back would put it into a message.
 */
const DIFFERENT_PRE_ROOT_DOCUMENT =
  "The recorded run failed before importing its root document, and it recorded a " +
  "different root document than this one.";

const ROOT_COROUTINE = "root";

/**
 * What a root evaluation is refused with when this execution established no
 * authority for one.
 *
 * Values rather than failures, in the classification a closed and a busy
 * execution already refuse with: a host that asked an execution for something
 * it does not offer has an answer to act on, and its document goes on.
 */
const NO_ROOT_SELECTION =
  "this host selected no generated components, so nothing established what a generated root " +
  "may do";

const NO_ROOT_VOCABULARY =
  "this execution minted no canonical Syntax implementation, so a generated root has no " +
  "vocabulary to describe";

/**
 * What a document that was stopped completes as.
 *
 * Not a fault the document raised, and not a success: a run somebody ended is a
 * run that produced no outcome of its own, and this is what a caller reads
 * where there is nothing else to read. A run that had already acknowledged a
 * terminal keeps that terminal and never reaches this.
 */
const DOCUMENT_STOPPED = "this document execution was stopped";

/**
 * What a recorded event turned out to be.
 *
 * "Not the root import" and "the root import, malformed" are deliberately
 * different answers. Collapsing them into one absent value is what would let a
 * corrupted record fall through to the recorded terminal result, which is the
 * failure this distinction exists to prevent.
 */
type RootImportRecord =
  | { kind: "unrelated" }
  | { kind: "malformed" }
  | { kind: "read"; outline: DocumentOutline; selection: SelectionOutcome };

const UNRELATED: RootImportRecord = { kind: "unrelated" };
const MALFORMED: RootImportRecord = { kind: "malformed" };

/**
 * Read a value that may refuse to be read.
 *
 * Every value this boundary touches comes from the journal, and a journal is
 * data: a property may be an accessor that throws, a key list may come from a
 * Proxy that refuses, and content may be markdown whose frontmatter no parser
 * accepts. None of those is a failure of this run — they are ways of saying the
 * record cannot be read — so none of them may travel as an error of its own.
 *
 * Synchronous throughout, so nothing an Effection scope owns passes through
 * here: this cannot swallow a cancellation or a durability failure, because
 * neither can arise inside a synchronous parse.
 */
function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/**
 * Parse a recorded root import as a closed protocol.
 *
 * Two selection shapes are supported and nothing else: a repository selection
 * with an optional canonical target, and a failed selection with an exact
 * failure record. An unknown kind, a missing or mistyped member, an extra
 * member, a noncanonical target, and failure data that no selection could have
 * produced are each malformed rather than absent.
 *
 * A result that is not `ok` is left alone. A root import can fail for reasons
 * that have nothing to do with selection — an unreadable file — and those
 * recorded failures are not this protocol's to interpret.
 */
/**
 * A value the journal refused to produce.
 *
 * Distinct from `undefined`, which is an ordinary absent value. Reading a
 * member and finding nothing there, and reading a member that will not say what
 * is there, are different facts about a record, and one of them is a refusal:
 * conflating them is how "the root import will not say what it settled to"
 * became "this is not the root import" and fell through to terminal-result
 * reuse.
 */
const UNREADABLE: unique symbol = Symbol("unreadable");

/** One read of journal-controlled data: its value, or a refusal. */
function read<T>(get: () => T): T | typeof UNREADABLE {
  try {
    return get();
  } catch {
    return UNREADABLE;
  }
}

/** The settlements the protocol recognizes as an ordinary failed root import. */
const SETTLED_FAILURES: readonly string[] = ["err", "cancelled"];

function recordedRootImport(event: Yield): RootImportRecord {
  // Identification first. An event that will not say what it is cannot be
  // claimed as the root import, so it stays unrelated.
  const description = read(() => event.description);
  if (description === UNREADABLE) {
    return UNRELATED;
  }
  const type = read(() => description.type);
  const name = read(() => description.name);
  if (type !== "import_component" || name !== "__root__") {
    return UNRELATED;
  }

  // Identified. From here the event owes this protocol an answer, and every way
  // of not giving one is malformed — except the ordinary failed settlement,
  // which is a root import that failed for reasons selection knows nothing
  // about.
  const result = read(() => event.result);
  if (result === UNREADABLE || typeof result !== "object" || result === null) {
    return MALFORMED;
  }
  const status = read(() => result.status);
  if (status !== "ok") {
    return typeof status === "string" && SETTLED_FAILURES.includes(status) ? UNRELATED : MALFORMED;
  }
  const value = read(() => ("value" in result ? result.value : undefined));
  if (value === UNREADABLE || value === undefined) {
    return MALFORMED;
  }
  return attempt(() => readRootSelection(value)) ?? MALFORMED;
}

function readRootSelection(value: unknown): RootImportRecord {
  // Parsed rather than read in place. `parseJson` walks every property once and
  // rebuilds the record, so a trap that throws or a value that is not JSON is
  // discovered here — and every read below is of this run's own copy rather
  // than of an object the journal still controls.
  const record = parseJson(value);
  if (!isJsonObject(record)) {
    return MALFORMED;
  }
  const content = record["content"];
  const path = record["path"];
  if (typeof content !== "string" || typeof path !== "string") {
    return MALFORMED;
  }
  const kind = record["kind"];
  const members = Object.keys(record).length;
  // Parsing the recorded content is part of reading the record, for every
  // shape. It is what the verification below compares against, and doing it
  // here means a later read of the same content cannot be the first to
  // discover that it does not parse.
  const outline = documentOutline(path, content);

  if (kind === "repository") {
    const target = record["target"];
    if (target === undefined) {
      return members === 3 ? { kind: "read", outline, selection: { kind: "whole" } } : MALFORMED;
    }
    if (members !== 4 || typeof target !== "string" || !isCanonicalTarget(target)) {
      return MALFORMED;
    }
    // The recorded content is here, so the target is verified against it rather
    // than merely parsed: a well-formed target the recorded document does not
    // offer describes a selection that never happened.
    const resolved = findTarget(outline, target);
    if (!resolved.ok || resolved.value.target !== target) {
      return MALFORMED;
    }
    return { kind: "read", outline, selection: { kind: "exact", target } };
  }

  if (kind === "target-failure") {
    const failure = recordedDocumentTargetFailure(record["failure"]);
    if (members !== 4 || failure === undefined) {
      return MALFORMED;
    }
    // Same standard for a failure: the recorded selector must fail against the
    // recorded content in exactly the way the record claims. That verifies the
    // symbols and the matches too, which no amount of shape checking could.
    const rederived = findTarget(outline, failure.selector);
    if (rederived.ok) {
      return MALFORMED;
    }
    const actual = asDocumentTargetError(rederived.error);
    if (actual === undefined || !sameDocumentTargetFailure(actual.data, failure)) {
      return MALFORMED;
    }
    return { kind: "read", outline, selection: { kind: "failed", failure } };
  }

  return MALFORMED;
}

/**
 * What this run's selector decides against the outline the journal recorded.
 *
 * Takes the outline the record already produced rather than the content, so
 * this cannot be the call that discovers unparseable recorded markdown — that
 * discovery belongs to reading the record, where it is malformed rather than an
 * error of this run's own.
 */
function requestedSelection(root: RootDocumentSource, outline: DocumentOutline): SelectionOutcome {
  if (root.target === undefined) {
    return { kind: "whole" };
  }
  const found = findTarget(outline, root.target);
  if (found.ok) {
    return { kind: "exact", target: found.value.target };
  }
  const failure = asDocumentTargetError(found.error);
  // A failure this module did not build is not a selection outcome that can be
  // compared, so it cannot be shown compatible with anything.
  return failure === undefined
    ? { kind: "failed", failure: documentTargetFailure("invalid-selector", root.target, [], []) }
    : { kind: "failed", failure: failure.data };
}

function sameSelection(recorded: SelectionOutcome, requested: SelectionOutcome): boolean {
  if (recorded.kind === "whole" || requested.kind === "whole") {
    return recorded.kind === requested.kind;
  }
  if (recorded.kind === "exact" || requested.kind === "exact") {
    return (
      recorded.kind === "exact" &&
      requested.kind === "exact" &&
      recorded.target === requested.target
    );
  }
  return sameDocumentTargetFailure(recorded.failure, requested.failure);
}

function describeSelection(selection: SelectionOutcome): string {
  switch (selection.kind) {
    case "whole":
      return "the whole document";
    case "exact":
      return `the target ${JSON.stringify(selection.target)}`;
    case "failed":
      return `a selector that names no single target (${selection.failure.kind})`;
  }
}

/**
 * The journal a document execution reads and appends through, with the
 * definition-identity check that a resumed run must pass built into the read.
 *
 * **This check is not middleware.** Exact canonical target is
 * definition identity, and identity may not be decided by anything a
 * document, a component, or an enclosing scope can replace. A public
 * `ReplayGuard` handler installed further out can decline to call `next`, which
 * is exactly what composable policy is allowed to do — and exactly why the
 * comparison cannot live there. Here it is a step inside `readAll`, owned by
 * the execution, reachable through no context and replaceable by nothing.
 *
 * It runs where a journal first becomes readable, so it is ahead of everything
 * a wrong answer could reach: public guard policy, any retained Yield reaching
 * execution, a retained Close being reused, authored work, and any append.
 *
 * It also owns the retained snapshot. The events it validates are the events it
 * returns, so the identity and settlement it decided on are what every later
 * phase observes rather than a second reading of the backend's own objects.
 *
 * It is a trusted wrapping site, and says so explicitly. Journal provenance is
 * not transitive: a wrapper is unproven unless a wrapping site carries its
 * source's witness onto it, and a run whose journal is unproven is refused by a
 * Workspace provider before any transaction. This wrapper qualifies because
 * core installs it before any document code exists and it delegates every
 * append to the exact stream it was handed. What it transfers is only the
 * witness that exact source already has — it establishes none, so an unproven
 * source stays unproven and a wrapper somebody else built gains nothing.
 */
function guardedJournal(
  stream: DurableStream,
  root: RootDocumentSource,
  coroutineId: CoroutineId,
  admissions: readonly JournalAdmission[],
): DurableStream {
  const admitting: DurableStream = {
    *readAll(): Operation<DurableEvent[]> {
      // Frozen before anyone is offered it, and offered to everyone. `readonly`
      // is a compile-time claim: without this an admission could splice, reorder
      // or empty the history in place, and every later admission, root-history
      // validation and the replay itself would consume what it left behind.
      // The events themselves are the retained graph's own, already sealed.
      //
      // And an explicit root evaluation's events are not in it. They belong to
      // a sequence of this execution's own, beside the document's continuation
      // rather than inside it, so this history is the document's alone: a
      // retained response is not an admission the document is standing behind,
      // and its terminal is not this run having recorded a completion. The
      // partition is applied to the *retained* snapshot, so each event's
      // coroutine is read exactly once however many phases ask about it.
      const retained: readonly DurableEvent[] = Object.freeze(
        retainEvents(yield* stream.readAll()).filter((event) => !isGeneratedRootEvent(event)),
      );
      // What the trusted host required of this history, on that exact snapshot,
      // in the order it was captured and stopping at the first refusal. Ahead of
      // root-history admission, ReplayGuard, terminal reuse, authored work and
      // any append.
      for (const admission of admissions) {
        yield* admission(retained);
      }
      admitRootHistory(retained, root, coroutineId);
      // The same objects the admissions were held to. `readAll` is declared
      // mutable by the protocol, so this is a fresh array over the identical
      // sealed events rather than a second reading of the backend.
      return [...retained];
    },
    append: (event: DurableEvent) => stream.append(event),
  };
  return preserveJournalProvenance(stream, admitting);
}

/**
 * Decide whether this run may replay the history it was handed.
 *
 * Synchronous and total over journal-provided values: every way the history can
 * refuse to be read is the one fixed diagnostic, and the retained events it
 * reads are the ones the caller keeps.
 */
function admitRootHistory(
  retained: readonly DurableEvent[],
  root: RootDocumentSource,
  coroutineId: CoroutineId,
): void {
  const imports: Yield[] = [];
  let terminal = false;
  for (const event of retained) {
    // The retained history has already settled every discriminator, so one that
    // still refuses is a history this run cannot describe — not an event to
    // skip past on the way to reusing a terminal result.
    const kind = attempt(() => event.type);
    if (kind === undefined) {
      throw new Error(UNREADABLE_ROOT_RECORD);
    }
    if (kind === "close") {
      // Any recorded completion at all, not only this coroutine's. A Close
      // means some coroutine of this document execution finished, and every
      // coroutine it has exists because the root document was imported — so a
      // history holding one while the import that authorized it is absent
      // describes a run that never happened, whichever coroutine the Close
      // claims to belong to.
      //
      // Its result is recognized here as well as its coroutine. The retained
      // history has already settled both, and forcing them now is what makes a
      // refusal this run's fixed diagnostic rather than a failure surfacing
      // later, out of some other phase's hands.
      if (attempt(() => event.coroutineId) === undefined) {
        throw new Error(UNREADABLE_ROOT_RECORD);
      }
      if (attempt(() => event.result) === undefined) {
        throw new Error(UNREADABLE_ROOT_RECORD);
      }
      terminal = true;
      continue;
    }
    if (event.type !== "yield") {
      continue;
    }
    if (isRootImport(event)) {
      imports.push(event);
    }
  }

  // A journal that recorded no completion replays what it has and then
  // continues live, so a root import it does not contain is one this run
  // performs. A journal that recorded one is standing behind a selection: a
  // history that recorded no import, recorded two, or recorded one belonging to
  // some other coroutine establishes nothing for this coroutine to stand
  // behind.
  if (terminal) {
    const owned = imports.filter((event) => attempt(() => event.coroutineId) === coroutineId);
    if (imports.length === 0) {
      // No import at all. The one history this describes rather than
      // contradicts is one whose terminal core wrote before importing anything,
      // and said so.
      admitPreRootTerminal(retained, root, coroutineId);
    } else if (imports.length !== 1 || owned.length !== 1) {
      throw new Error(UNREADABLE_ROOT_RECORD);
    }
  }

  for (const event of imports) {
    admitRootSelection(event, root);
  }
}

/**
 * The member a terminal recorded before the root import carries.
 *
 * A run can fail before it has imported anything — a document handler that
 * refuses, a protocol violation, a preparation that will not prepare. The
 * durable root still records that outcome, and the history it leaves behind has
 * a terminal and no root import. Without something in that terminal saying
 * which document it was about, the only safe answer on replay is to refuse it,
 * which is what made a journal canonical core had just written unreadable to
 * the identical execution.
 *
 * So core writes the identity into the terminal it creates. It is core's own:
 * the value is built here, from the root source this execution was given, and
 * parsed here on the way back in. Nothing a host, a document or a middleware
 * package supplies reaches it, and a terminal that does not carry one stays
 * exactly as unreusable as it was.
 */
const ROOT_BINDING = "root_binding";

/** Which root document a pre-root terminal was about. */
interface RootBinding {
  readonly path: string;
  /**
   * The supplied text for an inline root, and nothing for a file root.
   *
   * Every inline root reports the same path, so the path alone would let one
   * supplied document reuse a terminal another one recorded. The text is the
   * identity there, and the journal already keeps it for any run that got as
   * far as importing.
   */
  readonly source: string | null;
  /** The requested selector as written, or nothing when the whole document. */
  readonly target: string | null;
}

function rootBinding(root: RootDocumentSource): RootBinding {
  return {
    path: rootSourcePath(root),
    source: root.source ?? null,
    target: root.target ?? null,
  };
}

/** The own enumerable keys of a journal value, in a fixed order, or nothing. */
function recordedKeys(value: object): string | undefined {
  const keys = read(() => Object.keys(value).sort().join(","));
  return typeof keys === "string" ? keys : undefined;
}

/** A recorded member, read once through the refusal-tolerant boundary. */
function recordedMember(value: object, name: string): unknown {
  const member: unknown = read(() => Reflect.get(value, name));
  return member === UNREADABLE ? undefined : member;
}

/** A recorded value that is an object, or nothing. */
function recordedObject(value: unknown): object | undefined {
  return typeof value === "object" && value !== null ? value : undefined;
}

/**
 * The complete terminal canonical core writes when it fails before importing a
 * root document, parsed, or nothing.
 *
 * A binding on its own establishes nothing. Core can only reach this lifecycle
 * position by failing, so the only history it can have written here is a
 * *failed* document result carrying a binding — and a recorded success that
 * carries a copied binding is a record core could not have produced. Parsing
 * the whole form is what tells those apart, so every member of it is checked,
 * exactly, including the ones this run has no other use for.
 *
 * Total over journal-provided values: a member that refuses to be read, a wrong
 * type and an extra member are each "not this form" rather than an error of
 * their own, and "not this form" is refused by the caller.
 */
function recordedPreRootTerminal(event: DurableEvent): RootBinding | undefined {
  const settlement = recordedObject(read(() => event.result));
  if (settlement === undefined || recordedKeys(settlement) !== "status,value") {
    return undefined;
  }
  // The outer settlement is `ok`: the body *returned* this record rather than
  // throwing it, which is the whole mechanism that makes it replayable.
  if (recordedMember(settlement, "status") !== "ok") {
    return undefined;
  }
  const result = recordedObject(recordedMember(settlement, "value"));
  if (result === undefined || recordedKeys(result) !== "error,output,root_binding,status") {
    return undefined;
  }
  // Never "ok". Canonical core arrives here only by failing.
  if (recordedMember(result, "status") !== "err") {
    return undefined;
  }
  if (recordedMember(result, "output") !== "") {
    return undefined;
  }
  if (!recordedPreRootFailure(recordedObject(recordedMember(result, "error")))) {
    return undefined;
  }
  return recordedBinding(recordedObject(recordedMember(result, ROOT_BINDING)));
}

/** Whether a recorded failure is the shape a pre-root terminal describes. */
function recordedPreRootFailure(failure: object | undefined): boolean {
  if (failure === undefined) {
    return false;
  }
  const keys = recordedKeys(failure);
  if (keys !== "message,name,segment" && keys !== "cause,message,name,segment") {
    return false;
  }
  if (typeof recordedMember(failure, "name") !== "string") {
    return false;
  }
  if (typeof recordedMember(failure, "message") !== "string") {
    return false;
  }
  if (keys.startsWith("cause") && typeof recordedMember(failure, "cause") !== "string") {
    return false;
  }
  const segment = recordedObject(recordedMember(failure, "segment"));
  if (segment === undefined || recordedKeys(segment) !== "message") {
    return false;
  }
  // Nothing was imported, so no segment failed and the description core writes
  // repeats the failure's own message in both places. A record whose two
  // messages disagree is one core could not have written, whatever else about
  // it looks well formed.
  return recordedMember(segment, "message") === recordedMember(failure, "message");
}

/** The binding a recorded pre-root terminal carries, or nothing. */
function recordedBinding(carried: object | undefined): RootBinding | undefined {
  if (carried === undefined || recordedKeys(carried) !== "path,source,target") {
    return undefined;
  }
  const path: unknown = recordedMember(carried, "path");
  const source: unknown = recordedMember(carried, "source");
  const target: unknown = recordedMember(carried, "target");
  if (typeof path !== "string") {
    return undefined;
  }
  if (source !== null && typeof source !== "string") {
    return undefined;
  }
  if (target !== null && typeof target !== "string") {
    return undefined;
  }
  return { path, source, target };
}

/**
 * The name and message a pre-root failure is recorded under when the failure
 * itself will not say.
 *
 * Fixed and core-owned. A failure raised before the root import is whatever a
 * handler or a preparation threw, which is to say: anything. It may be a
 * `Proxy` whose `Symbol.toPrimitive` throws, an `Error` subclass whose `message`
 * accessor refuses, or a value that is not an error at all. None of that may
 * decide whether this run can record a replayable terminal.
 */
const UNDESCRIBED_PRE_ROOT_NAME = "Error";
const UNDESCRIBED_PRE_ROOT_MESSAGE =
  "The document execution failed before importing its root document, and the " +
  "failure could not be described.";

/**
 * A string a value will give up willingly, or nothing.
 *
 * Never coerces. `String(value)` is a call into whatever the value decides
 * `Symbol.toPrimitive` means, and a description step that can be made to throw
 * is a description step that stops a terminal from being written at all.
 */
function safeText(get: () => unknown): string | undefined {
  const value = read(get);
  return typeof value === "string" ? value : undefined;
}

/**
 * Describe a failure raised before the root import, whatever it turns out to be.
 *
 * Total: every read goes through the same refusal-tolerant boundary the journal
 * protocol uses, and a member that will not be read is simply absent. What comes
 * out is JSON this run wrote, never a value the failure supplied — so nothing
 * planted in a trap reaches the journal, the diagnostic, or a later replay.
 */
function describePreRootFailure(error: unknown): DocumentFailure {
  const name = safeText(() => (error instanceof Error ? error.name : undefined));
  const message = safeText(() => (error instanceof Error ? error.message : undefined));
  const described = message ?? UNDESCRIBED_PRE_ROOT_MESSAGE;
  // A cause is recorded only when it hands over a string of its own accord.
  // There is no fallback: an absent cause and an unreadable one are the same
  // fact here, which is that this run has nothing to say about it.
  const cause = safeText(() =>
    error instanceof Error && Object.hasOwn(error, "cause") && error.cause instanceof Error
      ? error.cause.message
      : undefined,
  );
  return {
    name: name ?? UNDESCRIBED_PRE_ROOT_NAME,
    message: described,
    // Nothing was imported, so no segment failed and none is described. The
    // failure speaks for itself, as far as it will speak at all.
    segment: { message: described },
    ...(cause === undefined ? {} : { cause }),
  };
}

/**
 * What this run records when it fails before importing its root document.
 *
 * Returned rather than thrown, so the durable root closes around it and an
 * identical replay reads the same failure back instead of re-running policy
 * that already refused. A live run still reports the original object when that
 * object is an ordinary `Error` — the failure is remembered before this is
 * built — so nothing about identity changes for the execution that produced it.
 */
function preRootTerminal(
  error: unknown,
  root: RootDocumentSource,
): DocumentFailureResult & { readonly [ROOT_BINDING]: RootBinding } {
  return {
    status: "err",
    output: "",
    error: describePreRootFailure(error),
    [ROOT_BINDING]: rootBinding(root),
  };
}

/**
 * Admit a history whose terminal was created before any root import.
 *
 * Fails closed in every direction. The history must hold exactly one recorded
 * completion, it must be this coroutine's, it must carry a binding core wrote,
 * and that binding must name the document this run was asked for. A terminal
 * that merely *is* terminal establishes nothing — which is the point: an
 * arbitrary recorded failure does not become reusable by having no import.
 */
function admitPreRootTerminal(
  retained: readonly DurableEvent[],
  root: RootDocumentSource,
  coroutineId: CoroutineId,
): void {
  const closes = retained.filter((event) => attempt(() => event.type) === "close");
  if (closes.length !== 1) {
    throw new Error(UNREADABLE_ROOT_RECORD);
  }
  const close = closes[0];
  if (close === undefined || attempt(() => close.coroutineId) !== coroutineId) {
    throw new Error(UNREADABLE_ROOT_RECORD);
  }
  const recorded = recordedPreRootTerminal(close);
  if (recorded === undefined) {
    throw new Error(UNREADABLE_ROOT_RECORD);
  }
  const requested = rootBinding(root);
  if (
    recorded.path !== requested.path ||
    recorded.source !== requested.source ||
    recorded.target !== requested.target
  ) {
    throw new Error(DIFFERENT_PRE_ROOT_DOCUMENT);
  }
}

/** Whether a retained event is recognizably the root import. */
function isRootImport(event: DurableEvent): boolean {
  return (
    attempt(
      () =>
        event.type === "yield" &&
        event.description.type === "import_component" &&
        event.description.name === "__root__",
    ) === true
  );
}

/**
 * Hold a resumed run to the selection its journal recorded.
 *
 * Only `type` and `name` decide whether a journal entry matches, and the root
 * import's name is the same for every selector — so without this, resuming with
 * a different one would restore the recorded content and then project a section
 * the recorded run never executed, or restore a recorded selection failure as
 * the answer to a request that would have succeeded.
 *
 * The current selector is resolved against the *recorded* content, so what is
 * compared is what each run decided, not what each caller typed: a different
 * glob naming the same section replays, and so does the same failing selector,
 * while any difference in outcome is stale input.
 *
 * A recorded failed selection is reproduced here, not left for later. Nothing
 * later would reproduce it with its fields intact — `durableRun` reuses a
 * recorded root Close before any effect is replayed, and that path restores a
 * deserialized error — so a recorded failure is rebuilt from its structural
 * record and raised ahead of that reuse. Either way no authored effect runs.
 *
 * Partial histories are held to the same rule: a recorded root import that
 * names another section is refused before replay continues into it.
 */
function admitRootSelection(event: Yield, root: RootDocumentSource): void {
  const recorded = recordedRootImport(event);
  if (recorded.kind === "unrelated") {
    return;
  }
  if (recorded.kind === "malformed") {
    throw new Error(UNREADABLE_ROOT_RECORD);
  }
  const requested = requestedSelection(root, recorded.outline);
  if (!sameSelection(recorded.selection, requested)) {
    throw new StaleInputError(
      `the recorded root document import ran ${describeSelection(recorded.selection)}, and ` +
        `this run asks for ${describeSelection(requested)}. Re-run the document from the ` +
        "start rather than resuming from a journal that recorded another selection.",
      { coroutineId: event.coroutineId, description: event.description },
    );
  }
  if (recorded.selection.kind === "failed") {
    throw documentTargetError(recorded.selection.failure);
  }
}

/**
 * The exec terminal for one execution.
 *
 * `retainProcessOutput` is the trusted host's accepted choice and is captured
 * here by value. It decides what reaches durable storage and therefore what
 * crosses the secret gate, so it is not contextual state: no public middleware
 * and no separately loaded same-name Context can turn a journal's record off,
 * or make a run that asked for no record start keeping one. Routing stays
 * lexical and composable, because routing decides only what a reader sees.
 */
function createExecFactory(retainProcessOutput: boolean): ModifierFactory {
  return (_params) => (_args, _next) =>
    (function* () {
      // An ordinary block reads its context through the public operation, so
      // `codeBlock` middleware composes here exactly as it always has.
      const context = yield* useCodeBlock();
      return yield* execTerminal(retainProcessOutput, context, false);
    })();
}

/**
 * Run one command and report what it settled to.
 *
 * The context is an argument rather than something read back from the scope:
 * a bound command is executed against the context canonical core retained, so
 * public `codeBlock` middleware cannot change which command runs, weaken the
 * routing that keeps its channels off the reader's terminal, or decide whether
 * this execution is bound at all. `bound` is the same fact, held the same way —
 * it is what canonical core knew when it composed the chain, and it appears
 * nowhere a handler could add or remove it.
 */
function* execTerminal(
  retainProcessOutput: boolean,
  context: CodeBlockContext,
  bound: boolean,
  input?: InputCommand,
): CodeBlockWorkflow {
  {
    {
      const owner = yield* ephemeral(inputValues());
      if (input !== undefined && owner === undefined) {
        throw new Error("Protected command requires its owning execution.");
      }
      const command = buildCommand(context.language, context.content);
      // Resolved here, where the block is, and handed to the Process operation
      // explicitly: an enclosing `timeout=` has already made this its own value,
      // and the Process Api itself defaults to nothing (spec §Config).
      const timeout = yield* ephemeral(timeoutExec);
      // Where this block's output goes: a `<Let as>` region decided that
      // lexically, and a modifier inside the chain may have narrowed it. A bound
      // block is not a display at all — its outcome is data the document reads —
      // so it shows neither channel and takes its region's routing from nothing.
      const selected = bound
        ? BINDING_ROUTING
        : ((yield* ephemeral(declaredRouting())) ?? context.routing ?? FOREGROUND);

      const captured = selected.stdout === "capture";
      let live = "";
      let liveStdout = "";
      let liveStderr = "";
      const result = (yield createDurableOperation<Json>(
        {
          type: "exec",
          name: `exec:${context.content.slice(0, 40).replace(/\n/g, " ")}`,
          command: command as unknown as Json,
          ...sourceDescription(context.position),
        },
        function* (): Operation<Json> {
          // Routing and retention are established before the child exists, so
          // startup chunks are treated like every other byte.
          const finished = yield* route(selected, retainProcessOutput, bound);
          // `retain: false`: this execution keeps what it decided to keep, on
          // the chain above, where silencing cannot hide it from a record.
          const workingDirectory = yield* cwd();
          const execResult =
            input !== undefined && owner !== undefined
              ? yield* owner.exec(input, { cwd: workingDirectory, timeout })
              : yield* API.Process.operations.exec({
                  command,
                  cwd: workingDirectory,
                  timeout,
                  retain: false,
                });
          if (owner !== undefined) {
            yield* owner.flushOutput();
          }
          const kept = finished();
          live = kept.captured;
          liveStdout = kept.boundStdout ?? "";
          liveStderr = kept.boundStderr ?? "";
          return {
            exitCode: execResult.exitCode,
            ...(kept.retainedStdout === undefined ? {} : { stdout: kept.retainedStdout }),
            ...(kept.retainedStderr === undefined ? {} : { stderr: kept.retainedStderr }),
          } as unknown as Json;
        },
      )) as unknown as ProcessOutcome;

      return {
        // A capture's binding comes from the record when there is one and from
        // the region's own live buffer when there is not. That is what lets a
        // journaled run resume: replay never runs the child, so the retained
        // stdout — and only stdout, never stderr — is the binding. Forwarded
        // bytes reached the reader already and are never rendered again.
        output: captured ? (result.stdout ?? live) : "",
        exitCode: result.exitCode,
        stderr: result.stderr ?? "",
        // The binding comes from the record when there is one and from this
        // block's own buffers when there is not, on the same terms a capture's
        // does — which is what lets a resumed run rebuild the outcome without
        // starting the command again. It is a fresh object every time: what
        // replay preserves is the field values.
        ...(bound
          ? {
              bound: {
                exitCode: result.exitCode,
                stdout: result.stdout ?? liveStdout,
                stderr: result.stderr ?? liveStderr,
              },
            }
          : {}),
      };
    }
  }
}

/** A bound block displays neither channel: its outcome is read, not shown. */
const BINDING_ROUTING: ForegroundRouting = { stdout: "hidden", stderr: "hidden" };

// `silent` suppresses output; it does not convert failure into success (#307).
// The outcome it hands back is the inner chain's, so a silenced command that
// failed is still a failure — carrying the exit code and the stderr that say
// so, with only the channel the author asked to hide removed.
const silentFactory: ModifierFactory = (_params) => (_args, next) =>
  (function* () {
    // Silence is a routing decision, so it is made before the child starts:
    // neither channel is displayed. What the run retains is the host's choice
    // and is unaffected — a journaled silent block still records its output.
    const result = yield* ephemeral(
      withRouting(
        { stdout: "hidden", stderr: "hidden" },
        () => next() as unknown as Operation<CodeBlockResult>,
      ),
    );
    return { ...result, output: "" };
  })();

/**
 * What a document run produces. `output` is rendered body text — the
 * observability channel — and a completed run adds its return value: the same
 * rendered text for a text root, the validated JSON for a value root. The pair
 * is journaled together so replay restores both; only `value` is public.
 */
export type DocumentResult = DocumentSuccess | DocumentFailureResult;

type DocumentSuccess = {
  status: "ok";
  output: string;
  value: Json;
  /**
   * The eligible root data this run computed, when it created a root at all.
   *
   * A byproduct rather than a second value: the public `value` and the rendered
   * `output` keep their own channels, and this is what the document's own root
   * environment held when the result was built. Absent says this result carries
   * no byproduct — an older record, or a run that failed before a root existed.
   */
  bindings?: JsonObject;
};

/**
 * A document that decided it failed. This is an outcome, not an accident: the
 * run is over, what it rendered first is part of the record, and the journal
 * closes `ok` around it so a replay restores both without re-executing
 * anything. A durability failure is the opposite case and never arrives here
 * (§6.11) — it says the journal no longer describes this run, so recording it
 * as the run's own result would write onto a journal already known to be wrong.
 */
type DocumentFailureResult = {
  status: "err";
  output: string;
  error: DocumentFailure;
  /**
   * What the run had computed before it failed.
   *
   * An authored failure is an outcome, and the data the document produced
   * before reaching it is as real as the text it rendered. Carrying it here is
   * what lets the entry after a failed one start from what that entry actually
   * established.
   */
  bindings?: JsonObject;
};

/**
 * What crosses the journal about a failure. Everything here is JSON: object
 * identity, stacks, and the cause graph stay behind, which is why the live path
 * resolves a live object instead of this description (`LiveFailure`).
 *
 * A field is absent when the failure had nothing to say there, and present when
 * it did. The distinction is load-bearing for `cause`: an absent key says the
 * failure had no own cause, while `"undefined"` says it had one whose value was
 * `undefined` — a component may throw exactly that.
 */
type DocumentFailure = {
  name: string;
  message: string;
  segment: { message: string; source?: string };
  cause?: string;
  errors?: { name: string; message: string }[];
};

/**
 * Where one execution leaves the failure it caught, for its own completion.
 *
 * The handoff is short and entirely inside a run: the workflow's catch fills
 * this, and the completion takes it. A live run therefore reports the failure it
 * actually caught — same object, same type, same `cause`, same aggregate
 * members — while a replayed run never enters the workflow, leaves the slot
 * empty, and reports the account the journal kept. The empty slot is the signal;
 * nothing asks whether it is replaying.
 *
 * The slot belongs to the run's scope, so it is gone when the run is.
 */
interface LiveFailureSlot {
  failure?: unknown;
}

const LiveFailure: Context<LiveFailureSlot | undefined> = createContext<
  LiveFailureSlot | undefined
>("execution.liveFailure", undefined);

function* rememberLiveFailure(error: unknown): Operation<void> {
  const slot = yield* LiveFailure.get();
  if (slot) {
    slot.failure = error;
  }
}

/** The live failure this run recorded, taken so it answers exactly once. */
function* takeLiveFailure(slot: LiveFailureSlot): Operation<unknown> {
  const live = slot.failure;
  slot.failure = undefined;
  return live;
}

function describeFailure(
  caught: unknown,
  documentation: DocumentationError | undefined,
): DocumentFailure {
  const wrapper = caught instanceof Error ? caught : new Error(String(caught));
  // Without a printed description the failure speaks for itself: an authored
  // `<Fail>` carries its own message and no separate segment account, so the
  // record repeats that message rather than inventing a second one.
  const described = documentation?.segment;
  return {
    name: wrapper.name,
    message: wrapper.message,
    segment: {
      message: described?.message ?? wrapper.message,
      ...(described?.source === undefined ? {} : { source: described.source }),
    },
    // An own property, not an inherited one: every Error inherits `cause` from
    // nowhere useful, and what this records is what this failure was given.
    ...(Object.hasOwn(wrapper, "cause") ? { cause: describeCause(wrapper.cause) } : {}),
    ...(wrapper instanceof AggregateError
      ? {
          errors: wrapper.errors.map((member: unknown) => ({
            name: member instanceof Error ? member.name : "Error",
            message: member instanceof Error ? member.message : String(member),
          })),
        }
      : {}),
  };
}

function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * The error a completion reports for a failed document: the one this run put in
 * the slot, and otherwise the documented reconstruction of it.
 *
 * What goes in the slot is the caller of `rememberLiveFailure`'s decision, and
 * the two callers decide differently. A failure the document itself raised is
 * remembered as it is — it came from authored work this run was executing. A
 * failure raised *before* the root import came from public middleware or a
 * host's preparation, and what is remembered there is a value this run
 * constructed, never the object that came back.
 */
function failureError(failure: DocumentFailure, live: unknown): unknown {
  if (live !== undefined) {
    return live;
  }
  const members = failure.errors;
  const replayed = members
    ? new AggregateError(
        members.map((member) => withName(new Error(member.message), member.name)),
        failure.message,
      )
    : new Error(failure.message);
  if (failure.cause !== undefined) {
    replayed.cause = failure.cause;
  }
  return withName(replayed, failure.name);
}

function withName(error: Error, name: string): Error {
  error.name = name;
  return error;
}

/**
 * Narrow what the journal or the workflow handed back, field by field.
 *
 * The result is parsed rather than trusted: a journal is data, and a replayed
 * run must fail on a shape it cannot read instead of carrying it further. The
 * live failure is looked up from the value `durableRun` returned, before this
 * runs, so parsing is free to build its own object.
 */
function parseDocumentResult(value: unknown): DocumentResult {
  const candidate = parseJsonObject(value);
  const output = candidate["output"];
  if (typeof output !== "string") {
    throw new Error("A document result must carry its rendered output as a string.");
  }
  const status = candidate["status"];
  const bindings = parseComputedBindings(candidate["bindings"]);
  const carried = bindings === undefined ? {} : { bindings };
  if (status === "ok") {
    return { status: "ok", output, value: parseJson(candidate["value"]), ...carried };
  }
  if (status === "err") {
    return { status: "err", output, error: parseFailure(candidate["error"]), ...carried };
  }
  throw new Error(
    `A document result records its outcome as "ok" or "err", and this one records ` +
      `${JSON.stringify(status)}. A journal written before the outcome contract ` +
      `(#318) has no status at all and cannot be replayed by this version.`,
  );
}

/**
 * The byproduct member an ordinary outcome carries, or nothing.
 *
 * Nothing before a root exists, which is a different record from one whose root
 * computed no data: a result that never had a root says so by omitting the
 * member rather than by reporting an empty environment.
 */
function carriedBindings(computed: ComputedBindings): { bindings?: JsonObject } {
  const data = computed.computed();
  return data === undefined ? {} : { bindings: data };
}

function parseFailure(value: unknown): DocumentFailure {
  const candidate = parseJsonObject(value);
  const name = candidate["name"];
  const message = candidate["message"];
  if (typeof name !== "string" || typeof message !== "string") {
    throw new Error("A failure description carries a name and a message.");
  }
  const segment = parseJsonObject(candidate["segment"]);
  const segmentMessage = segment["message"];
  if (typeof segmentMessage !== "string") {
    throw new Error("A failure description carries the message of the segment that failed.");
  }
  // An optional field is absent or well-formed. Anything else is a journal this
  // run cannot read, and coercing it to "absent" would report a failure that
  // quietly disagrees with the one recorded.
  const source = optionalString(segment, "source", "The source of a failed segment");
  const cause = optionalString(candidate, "cause", "The cause of a failure");
  const errors = candidate["errors"];
  if (errors !== undefined && !Array.isArray(errors)) {
    throw new Error("The aggregate members of a failure are a list.");
  }
  return {
    name,
    message,
    segment: { message: segmentMessage, ...(source === undefined ? {} : { source }) },
    ...(cause === undefined ? {} : { cause }),
    ...(errors === undefined ? {} : { errors: errors.map(parseFailureMember) }),
  };
}

function optionalString(holder: JsonObject, key: string, subject: string): string | undefined {
  const value = holder[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`${subject} is text when it is recorded at all.`);
  }
  return value;
}

function parseFailureMember(value: Json): { name: string; message: string } {
  const member = parseJsonObject(value);
  const name = member["name"];
  const message = member["message"];
  if (typeof name !== "string" || typeof message !== "string") {
    throw new Error("An aggregate member carries a name and a message.");
  }
  return { name, message };
}

/**
 * Run a value root (spec §5.4). Its body executes completely under fail-fast,
 * so no printed error can pass for a result, while rendered text still reaches the
 * output stream as observability. `<Return>` selects the value at its position
 * and the body continues past it.
 */
function* runValueRoot(
  root: ComponentDefinition,
  returns: ReturnsSchema,
  validatedProps: Record<string, Json>,
  counter: BlockCounter,
  /** What this root emitted, held by the caller so a failure still finds it. */
  chunks: string[],
  path: string,
  /** This run's record of an unauthorized checked command failure (#441). */
  checkedFailures: CheckedFailures,
  environment: ExecutionEnvironment,
  /** This execution's own import resolution, for the expansions below. */
  importTerminal: ComponentImportTerminal,
  /** This execution's own binding owner, for the byproduct its body computes. */
  computed: ComputedBindings,
  filesystem?: FilesystemExpansion,
): Operation<DocumentResult> {
  // Created outside the scope the body runs in, so the value it selected is
  // still readable after that scope — and its teardown — has finished.
  // The root's own, held as a local and handed to the segments it expands, so
  // nothing a document can read or replace decides what this root returns.
  const ownBody = createReturnBody("__root__", returns);

  yield* scoped(function* () {
    yield* Component.around(
      {
        *raise([error], _next) {
          throw yield* documentationError(error, "throw");
        },
      },
      { at: "min" },
    );

    for (const segment of root.bodySegments) {
      const expanded = yield* expandSegmentsWithin(
        [segment],
        root.meta,
        validatedProps,
        new Set(),
        counter,
        undefined,
        path,
        0,
        checkedFailures,
        environment,
        importTerminal,
        ownBody,
        filesystem,
      );
      const exactRecord = environment.sourceSegments;
      for (const resolved of expanded) {
        const text = renderSegment(resolved);
        if (text) {
          yield* ephemeral(DocumentOutput.operations.output(text, exactly(exactRecord, resolved)));
          chunks.push(text);
        }
      }
    }
  });

  yield* refuseCheckedFailure(checkedFailures);
  // Read after the body finished, so a return anywhere in it has executed.
  const selected = ownBody.settle();
  if (!selected) {
    throw new Error(missingReturnMessage("__root__"));
  }
  const inputs = yield* inputValues();
  const safe = inputs?.display(selected.value);
  if (safe !== undefined && !safe.ok) {
    throw safe.error;
  }
  return {
    status: "ok",
    output: chunks.join(""),
    value: safe?.ok ? safe.value : parseJson(selected.value),
    ...carriedBindings(computed),
  };
}

/** Protected-input display for one text, or nothing where no owner answers. */
function shownText(
  inputs: InputValues | undefined,
): ((text: string) => string | undefined) | undefined {
  if (inputs === undefined) {
    return undefined;
  }
  return (text) => {
    const shown = inputs.display(text);
    return shown.ok && typeof shown.value === "string" ? shown.value : undefined;
  };
}

function* documentWorkflow(
  props: Record<string, Json>,
  environment: ExecutionEnvironment,
  /**
   * How this execution resolves one component import, handed to every expansion
   * this root causes.
   *
   * By hand, beside the environment rather than on it: what a host installed and
   * what a fragment narrowed are described by the environment, and this is
   * neither — it is the execution's own resolution, reachable only by having been
   * given it (`expand.ts`).
   */
  importTerminal: ComponentImportTerminal,
  /**
   * The bare root bindings this execution starts with, already this execution's
   * own detached copy. Ordinary mutable values from here on.
   */
  initialBindings: Readonly<JsonObject>,
  /**
   * The owner of this execution's explicit root evaluations.
   *
   * Handed over as an argument beside the expansion inputs, for the reason the
   * import terminal is: it is the execution's own, not something the
   * environment describes, and nothing a document, a component or middleware
   * can name reaches it.
   */
  roots: GeneratedRootOwner,
  /**
   * This execution's own binding owner.
   *
   * Handed the actual root environment below, once, by the expansion that
   * creates it. Carried as an argument beside the import terminal and the root
   * owner for the same reason they are: it is the execution's own, and nothing
   * a document, a component or middleware can name reaches it.
   */
  computed: ComputedBindings,
  filesystem?: FilesystemExpansion,
  cancellation?: () => "terminal" | "resumable",
  failedRelease?: (error: Error) => void,
): Workflow<DocumentResult> {
  // This run's memory of a checked command failure it never authorized. Passed
  // by value into core's own expansion and reachable from nowhere else, so no
  // document, component, or printing boundary can clear it (#441).
  const checkedFailures = checkedFailureLedger(cancellation, failedRelease);
  // Import root — same pipeline as any component. The provider middleware
  // installed by execute maps "__root__" to the run's root document source.
  // The ephemeral() wrapper bridges typing only — the import inside remains a
  // durable, journaled operation.
  let sourceOwner: DurablePosition | undefined;
  let rootAdmissions = 0;
  const imported = yield* ephemeral(
    (function* (): Operation<ComponentDefinition | FunctionComponentDefinition> {
      const imported = yield* importThroughTerminal("__root__", undefined, (name, position) =>
        importTerminal(name, position, undefined, (owner) => {
          rootAdmissions += 1;
          sourceOwner = rootAdmissions === 1 ? owner : undefined;
        }),
      );
      const imports = environment.componentResolution;
      // Asked only when a tier actually closes this name, exactly as an
      // ordinary import is. The environment used to be absent altogether for a
      // run with no bundle and no declarations, so this could authorize
      // unconditionally; the protected tier is present in *every* execution, so
      // an unguarded call now refuses the root of every ordinary run — nothing
      // claims `__root__` unless a bundle closes the execution.
      return imports?.resolves("__root__") === true
        ? imports.verify("__root__", imported)
        : imported;
    })(),
  );

  if (imported.kind === "function") {
    throw new Error("Root document must be a markdown file, not a function component");
  }

  // What this run executes, after the Document and RootMetadata APIs have been
  // asked. With no Plugin middleware the answer is the definition that was just
  // imported, so the durable record above and the body below describe the same
  // document they always did (spec §5.4).
  const root = yield* ephemeral(composeRootDefinition(imported));

  const validatedProps = yield* ephemeral(validateProps("__root__", props, root.props));

  const rootEnv: EvalEnv = propsEnvironment(validatedProps);
  // Every name, unconditionally. The one name that could have collided with what
  // this invocation just established is `props`, and that is refused where the
  // record is read — so there is no name to skip here, and skipping one would be
  // a value the caller believes it passed and nothing ever installed.
  //
  // Each name is *defined* rather than assigned, for the reason `parseJson`
  // defines it: `values["__proto__"] = …` reaches `Object.prototype`'s inherited
  // setter, and what that does depends on the engine — V8 under Node and
  // JavaScriptCore under Bun replace the object's prototype and drop the name,
  // while Deno keeps it as an own property. A record read back from a journal
  // can hold that name, because `JSON.parse` makes it an own property, so the
  // same retained value would become a different environment on different
  // runtimes.
  for (const [name, value] of Object.entries(initialBindings)) {
    Object.defineProperty(rootEnv.values, name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  liveEnvironment(rootEnv);
  // The one place the owner learns which object this run's root is. Identity,
  // not a lookup: what may be reported is this environment's own data.
  computed.attach(rootEnv);

  // Per-root-segment emission loop (spec §9).
  // Mutable counter preserves deterministic blockIds across
  // per-segment expansion calls (see spec §6.1).
  const counter = createBlockCounter();

  // Which segments this run produced as source. Read off the private environment
  // this execution built, so the emission paths below reach it without a
  // context — there is nothing here for a document to name.
  const exactRecord = environment.sourceSegments;
  const captures = yield* ephemeral(terminalCaptures(exactRecord));

  // What the document rendered before it stopped, held outside the expansion
  // scope so a failure still leaves it here (§6.9 Partial output). The buffered
  // root fills `selected`; every streaming root has already emitted `streamed`.
  const selected: Segment[] = [];
  const streamed: string[] = [];
  const produced: Segment[] = [];
  let emittedThrough = 0;

  // The root binding environment is installed as scope-local middleware
  // around the entire loop so all segments share it. Resources spawned by
  // `persist` blocks are retained in the eval scope until expansion
  // completes, then torn down.
  // No frame for the root document itself: every element the root's body holds
  // carries that document's path in its own source position, so two roots are
  // already two identities. A frame here would add nothing an assertion could
  // ever observe (§5.6).
  const rootPath = "";

  const scopedExpansion: Operation<DocumentResult> = scoped(function* () {
    yield* SourceOwner.set(sourceOwner);
    // Before any authored work, and in this scope rather than outside
    // `durableRun`: this is the scope `Execution.document` has already
    // installed the document's runtime services in — its Agent provider, its
    // launch coordinator, whatever middleware a trusted host wrapped the
    // document in — so an explicit root evaluation reaches exactly what the
    // document's own elements reach. A host that calls the method sooner waits
    // for this rather than running somewhere else, and this scope ending is
    // what stops the owner admitting work after the document is over.
    yield* roots.activate();
    yield* Component.around({ env: () => rootEnv }, { at: "min" });
    // A text root is fail-capable. An undecided error no boundary handled is
    // the run's own outcome, and `<Output>` decides which regions render rather
    // than whether a failure counts. Installed before the structural preflight
    // and before either body branch, so a buffered root, a streaming root and
    // an invalid root all settle the same way. A value root keeps the `throw`
    // decision `runValueRoot` installs for itself.
    if (root.returns === undefined) {
      yield* ErrorMode.set("output");
    }
    // Structural preflight (spec §6.9, §6.10): a structurally invalid root
    // executes no body side effects. The aggregate is raised like any other
    // undecided error, so it is observed once and the root's own mode decides
    // it; a value root has no rendered result to fall back on at all.
    const structureError = validateBodyStructure(root.bodySegments, root.returns);
    if (structureError) {
      if (root.returns !== undefined) {
        throw new Error(structureError.message);
      }
      const text = renderSegment(yield* raise(structureError));
      yield* ephemeral(DocumentOutput.operations.output(text));
      streamed.push(text);
      return { status: "ok", output: text, value: text, ...carriedBindings(computed) };
    }

    if (root.returns !== undefined) {
      // Each channel is forwarded on the operation it was received on. stdout
      // belongs to the result here, so a host that prints the result on its own
      // stdout shows a command's stdout on the stream it leaves free — that is
      // a decision about the host's streams, taken downstream of the per-exec
      // boundary, and it does not change the channel already retained.
      return yield* runValueRoot(
        root,
        root.returns as ReturnsSchema,
        validatedProps,
        counter,
        streamed,
        rootPath,
        checkedFailures,
        environment,
        importTerminal,
        computed,
        filesystem,
      );
    }

    // A root declaring <Output> selects what renders, and selecting
    // needs the whole body (spec §5.4): execute it, then emit the selected
    // regions once. The owner is allocated outside this expansion so that a
    // failure partway still leaves this frame holding what the regions rendered
    // before it. Which regions render is the only thing the declaration
    // decides; the root already fails on an undecided error without it.
    if (bodyHasOutput(root.bodySegments)) {
      // A host capturing this terminal reads, of what the root's <Output>
      // selects, where each command written there stands.
      yield* FollowedRendering.with(
        captures === undefined ? undefined : { buffer: selected, from: () => 0 },
        () =>
          expandBody(
            root.bodySegments,
            [],
            root.meta,
            validatedProps,
            new Set(),
            counter,
            undefined,
            undefined,
            selected,
            rootPath,
            checkedFailures,
            environment,
            importTerminal,
            undefined,
            filesystem,
          ),
      );
      // An empty buffered root emits no output event.
      const runs = emissions(exactRecord, selected);
      const passages = captures?.rendered(selected) ?? [];
      let at = 0;
      for (const run of runs) {
        const output = () => DocumentOutput.operations.output(run.text, run.exact);
        yield* ephemeral(
          captures === undefined
            ? output()
            : captures.announced(
                run.text,
                passagesWithin(passages, at, at + run.text.length),
                output,
              ),
        );
        at += run.text.length;
      }
      const text = runs.map((run) => run.text).join("");
      yield* refuseCheckedFailure(checkedFailures);
      captures?.settled(text, passages, shownText(yield* inputValues()));
      return { status: "ok", output: text, value: text, ...carriedBindings(computed) };
    }

    // Per-root-segment emission loop for roots without <Output> (spec §5.4).
    // The loop owns the segments, so a component whose own region fails partway
    // has still handed over what it rendered — the root emits that before the
    // failure is reported, exactly as a buffered root does.
    // A host capturing this terminal reads where each command written at the
    // root stands in the text the root has not emitted yet.
    const following =
      captures === undefined ? undefined : { buffer: produced, from: () => emittedThrough };
    for (const segment of root.bodySegments) {
      yield* FollowedRendering.with(following, () =>
        expandSegmentsWithin(
          [segment],
          root.meta,
          validatedProps,
          new Set(),
          counter,
          produced,
          rootPath,
          0,
          checkedFailures,
          environment,
          importTerminal,
          undefined,
          filesystem,
        ),
      );

      while (emittedThrough < produced.length) {
        const resolved = produced[emittedThrough];
        emittedThrough += 1;
        const text = resolved === undefined ? "" : renderSegment(resolved);
        if (text) {
          // Emit through the Document Output Api (spec §9).
          // ephemeral() bridges from Workflow (durable) to Operation
          // (non-durable) — output emission is a derived side effect,
          // not journaled.
          yield* ephemeral(
            DocumentOutput.operations.output(
              text,
              resolved !== undefined && exactly(exactRecord, resolved),
            ),
          );
          streamed.push(text);
        }
      }
    }

    const text = streamed.join("");
    yield* refuseCheckedFailure(checkedFailures);
    return { status: "ok", output: text, value: text, ...carriedBindings(computed) };
  });

  // The catch is outside the `yield*`, not inside the scope: the expansion's
  // teardown — the invocation being dismantled, retained work, and whatever
  // aggregate the platform builds from a body failure and a teardown failure
  // together — finishes as this returns. Describing the failure any earlier
  // would describe an error whose account of itself is not complete yet.
  try {
    return yield* ephemeral(scopedExpansion);
  } catch (error) {
    // What the failing segment handed over but never reached the emission step.
    // Emitted here whatever the failure turns out to be: a consumer reading
    // chunks is who the preservation is for, and the completion path only emits
    // for a run that streamed nothing at all — which stops being true as soon
    // as an earlier segment went out.
    const runs = emissions(exactRecord, produced.slice(emittedThrough));
    const tail = runs.map((run) => run.text).join("");
    for (const run of runs) {
      yield* ephemeral(DocumentOutput.operations.output(run.text, run.exact));
    }
    // A durability failure is not something the document did, so it never
    // becomes the document's own outcome (§6.11). A Files infrastructure
    // failure is not either, and both keep escaping ahead of everything below.
    if (durabilityFailure(error) !== undefined || filesFatalFailure(error) !== undefined) {
      throw error;
    }
    // An authored failure the document decided is its outcome. Usually that
    // decision arrives described, through a printing boundary. The one other
    // eligible failure is the Error a valid `<Fail>` raised: it reaches here
    // unchanged and undescribed, and before it was recognized it left the
    // canonical boundary with no document result at all — so the body's own
    // rendered text and the data it had computed were lost to every later
    // reader, even though the run was over and had decided.
    //
    // Everything else undescribed is not the document's outcome and escapes as
    // it always has: a Git protocol refusal, a retained-history rejection, an
    // assertion abort, a missing launcher. The mark is read off the object this
    // boundary was handed, never searched for underneath it, so a wrapper or a
    // teardown failure that merely carries an authored stop is not adopted as
    // one. `describeFailure` reads the wrapper for its own account when there
    // is no description to read.
    const documentation = documentationFailure(error);
    if (documentation === undefined && !authoredStop(error)) {
      throw error;
    }
    // Everything the document rendered: the buffered selection, or what the
    // streaming loop emitted together with that tail.
    const rendered =
      selected.length > 0 ? selected.map(renderSegment).join("") : streamed.join("") + tail;
    if (selected.length > 0) {
      captures?.settled(
        rendered,
        captures.rendered(selected),
        shownText(yield* ephemeral(inputValues())),
      );
    }
    yield* ephemeral(rememberLiveFailure(error));
    return {
      status: "err",
      output: rendered,
      error: describeFailure(error, documentation),
      ...carriedBindings(computed),
    };
  }
}

/**
 * A running document execution.
 *
 * `yield* execution` waits for completion and returns a `Result<Json>`:
 * `Ok(value)` on success, `Err(error)` on document, infrastructure, or
 * middleware failure. Completion never throws once the handle exists. The
 * successful value is the document's return value — its rendered Markdown for
 * a text root, the validated JSON for a root declaring `returns` (§5.4).
 *
 * `execution.output` is a `Stream<string, string>` for consuming chunks as
 * they arrive. It carries rendered body text for both kinds of root — for a
 * value root it is observability, never the result. The close value is the
 * complete rendered output, or the partial output rendered before a failure.
 */
export interface DocumentExecution extends Operation<Result<Json>> {
  /** Stream of output chunks. Close value is the full (or partial) output. */
  output: Stream<string, string>;
}

/**
 * The same execution, as the trusted host that assembled it holds it.
 *
 * Everything a `DocumentExecution` is, plus owned disclosure, bindings and
 * generated-root evaluation. That is a method rather than a module export
 * because of what evaluating one requires — the documentation this execution
 * captured before its root import, the guarded route its canonical
 * `<Syntax />` is entered through, and the runtime services its own document
 * installed. All three belong to one live execution, and the only honest way
 * for a caller to ask for them is to ask the execution that has them.
 *
 * Its main completion is untouched. `yield* execution` still observes the
 * canonical document's own result after cleanup, and evaluating a root neither
 * completes nor replaces it: the generated rendering comes back from the method
 * and reaches the main output stream not at all.
 *
 * The method works while this execution is live. A host that means to evaluate
 * repeatedly keeps its execution open; a completed or closed one refuses rather
 * than reopening, because reopening a finished document to run a response in it
 * would be running that response somewhere the document no longer is.
 */
export interface HostExecution extends DocumentExecution {
  /**
   * Evaluate one complete generated root under this execution's captured
   * reference.
   *
   * One at a time: an overlapping call refuses rather than queuing, because
   * there is one next sequence and two evaluations in flight have no single
   * one. Cancelling the call cancels the work and waits for it to finish
   * unwinding, so a caller whose halt has returned knows the evaluation is
   * over.
   *
   * An ordinary failure of the request comes back as `Err`, carrying what the
   * root had rendered. A failure of the *run* does not: it leaves this
   * operation as itself, and it is this execution's outcome as well, so
   * catching it cannot leave the document looking successful.
   */
  evaluateGeneratedXmdRoot(request: GeneratedXmdRequest): Operation<Result<GeneratedXmdRootResult>>;
  /**
   * The eligible root data this execution computed.
   *
   * Bindings are a byproduct of running the document, so this reports what the
   * run's own root environment holds — while it is live, and from its accepted
   * ordinary result afterwards, so a settled run answers without being executed
   * again. `props`, engine helpers, the live overlay and every value outside
   * the strict JSON domain are left out, and what comes back is a copy.
   *
   * It is a read and nothing more: it authorizes no assignment, no execution
   * and no continuation, and it hands over no environment, resource or
   * capability. A run that ended without an accepted result answers `Err`
   * rather than reporting data no later run could start from, and a disclosure
   * this execution's own secret policy rejects answers `Err` carrying neither
   * the data nor the matched text.
   */
  bindings(): Operation<Result<JsonObject>>;
  /**
   * Return a detached safe copy through this execution's contextual disclosure.
   *
   * Dispatch Execution.disclose middleware, then clear its successful candidate
   * through this execution's captured protected-input projection and scanner.
   * Before policy readiness, after settlement or disposal, or if any step cannot
   * clear the data, return a data-free Err. Cancellation remains cancellation.
   * This read executes and records nothing, grants no permission and changes no
   * execution outcome. Retaining the handle does not extend the owner's lifetime.
   */
  disclose(data: JsonObject): Operation<Result<JsonObject>>;
  /**
   * End this execution explicitly, and wait for all of it.
   *
   * For the one caller that owns the run: a host that decided this document
   * should stop. It asks this execution's own root to end as cancelled while
   * the root is still open, halts the document runner so the root's own
   * finalizer writes that ending through the journal it still owns, joins it,
   * closes the output with whatever had actually been rendered, and then waits
   * for this invocation's installations to unwind.
   *
   * `Ok` means the stop and the join completed. It never means the document
   * succeeded: a stopped document is not `Ok` to `yield* execution`, and a
   * document that had already acknowledged a terminal of its own keeps it. A
   * failed append or a cleanup that could not finish is `Err` here and is this
   * execution's completion too, so a caller cannot read a successful stop
   * around one. A document that merely failed on its own is still a successful
   * stop — the failure is its completion's to carry.
   *
   * It writes no record itself and is handed no stream, no append and no event
   * to write one with. What it holds is the authority to ask the root that owns
   * them.
   */
  stop(): Operation<Result<void>>;
}

/**
 * Execute a markdown document as a durable workflow.
 *
 * Returns a `DocumentExecution` — an operation you can `yield*` for the
 * completion `Result<Json>`, with a `.output` stream for chunk-by-chunk
 * consumption. Once the handle exists, completion never throws: every
 * later failure — document, infrastructure, or middleware — closes
 * `output` (with the complete or partial rendered text) and resolves
 * `Err(error)`.
 *
 * Simple — get the outcome:
 *
 * ```ts
 * const execution = yield* execute(options);
 * const result = yield* execution;
 * if (result.ok) {
 *   console.log(result.value);
 * }
 * ```
 *
 * Streaming — consume chunks as they arrive:
 *
 * ```ts
 * const execution = yield* execute(options);
 * const output = yield* forEach(function* (chunk) {
 *   process.stdout.write(chunk);
 * }, execution.output);
 * ```
 */
/**
 * Everything canonical component resolution establishes, assembled before
 * public execution policy can observe or replace any of it.
 *
 * It is one value rather than a set of separate results because every member
 * of it is decided from the same reading: the registrations the execution
 * started with, the bundle it is closed over, the declarations its host made,
 * the protected tier, the identity domains it minted, and the implementations
 * the host's generated selection resolved to. Authored execution reuses this
 * assembly rather than building a second one, so what a fragment was admitted
 * under and what a document imports through are the same decisions.
 */
interface ComponentAssembly {
  readonly loadModule: LoadComponentModule;
  readonly startingRegistry: ComponentRegistry;
  readonly bundle: ComponentBundleCatalog | undefined;
  readonly catalog: ExecutionDeclarationCatalog;
  readonly installedComponents: InstalledComponents | undefined;
  readonly identity: IdentityInstallation;
  readonly forms: FormSyntax;
  readonly imports: ExecutionImports;
  /**
   * This execution's own description, as a function of the search paths it
   * accepted.
   *
   * Every other input the description is built from was captured before policy
   * ran and is closed over here. The search paths are not, because a policy may
   * legitimately replace them through `request.withOptions()`, and a
   * description built from paths an authored import no longer resolves through
   * would describe a different execution than the one running.
   */
  readonly describe: (includes: readonly string[]) => SyntaxReference;
  /**
   * What a generated fragment may do here, when this host selected anything.
   *
   * Absent is a host that selected nothing, and `<Evaluate>` refuses on that
   * rather than inventing a selection for it.
   */
  readonly evaluationProfile: EvaluationProfile | undefined;
}

/**
 * Assemble canonical component resolution, read the host's generated selection
 * once, and retain what it selected.
 *
 * Called by the invocation owner, after initialization and the captured
 * installation callbacks have assembled the host and before public
 * `Execution.execute` policy. The order inside it is the contract: the registry,
 * the bundle, the declarations, the protected tier and the identity domains are
 * established first, because resolving a selected name goes through all of them;
 * then the contextual selection is read and validated whole; then each selected
 * name is resolved once and its implementation and metadata retained together.
 *
 * A policy that runs afterwards may still modify or refuse its document
 * request, and its registry, import or selection replacement cannot replace or
 * widen what is captured here — selection resolved against the host environment
 * this established, including the search paths the host supplied.
 *
 * What it does *not* decide is how the document's own authored imports resolve.
 * Those go through the options the canonical request settled to, so a policy
 * that replaces the search paths through `request.withOptions()` still changes
 * them; this capture keeps the paths it resolved against to itself.
 */
function* assembleComponents(
  options: ExecuteOptions,
  bundles: readonly ComponentBundle[],
  identityComponents: readonly IdentityComponent[],
  observations: ReadonlyMap<IdentityComponent, ComponentInvocationHooks>,
  installed: readonly RetainedInstallation[],
  documentation: readonly DocumentationContribution[],
  canonicalImports: CanonicalImports,
  lifetime: EvaluationLifetime,
  loadModule: LoadComponentModule,
): Operation<ComponentAssembly> {
  // The paths *this capture* resolves against, copied: the selection below is
  // resolved against the environment the host assembled, and a later edit to
  // the caller's own array describes a different one. What the document's
  // authored imports resolve against is the accepted request's, read there.
  const includes = [...(options.includes ?? DEFAULT_INCLUDES)];
  // The compilers the admissions below compile schemas through, owned by the
  // invocation that performs that admission: a compiler created per call would
  // give one schema a fresh validator for every reading of it.
  yield* usePropsCompiler();
  yield* useParseCompiler();

  // The bundle this execution is closed over, resolved against the
  // registrations it starts with. A name the engine, a core default, or a
  // reserved registration already owns is refused here — before the journal
  // is read, before the root document is imported, and before any component
  // runs — because a bundle that could take one back would change what a
  // document already written means.
  const startingRegistry = yield* Component.operations.registry;
  const bundle = installedBundle(bundles, startingRegistry);

  // Everything this host declares, admitted before the journal is read,
  // before the root document is imported, and before any component runs. A
  // declaration that disagrees with the source it names, that claims a name
  // a host already reserved, or that is half of a structural pair describes
  // a document that cannot mean what it says.
  const catalog = yield* admitInstalledDeclarations(installed, startingRegistry);
  const admittedDeclarations = catalog.markdown();
  const declaredMarkdown = catalog.markdownCatalog();

  // What this execution gives a durable identity to, from what installation
  // declared before anything could observe or replace it. Each factory is
  // called here, with a claimant this execution minted for that component
  // and nothing else — delivered as the argument of this call and published
  // nowhere. Registration goes through the ordinary path, so a refused one
  // throws before `activate()`, and a claimant that was never activated
  // answers for nothing.
  const identity = installIdentities(
    identityComponents,
    admittedDeclarations.flatMap((declaration) => [...declaration.privates]),
    // Core's own, minted the same way and registered nowhere. Every
    // execution has them, whatever its host declared, which is what makes a
    // protected name mean one thing everywhere.
    EXECUTION_BUILT_COMPONENTS,
    // Core's own as well, and already built: the filesystem components are
    // ordinary definitions this copy of core made once, so every execution
    // answers for them with that same object.
    FIXED_COMPONENTS.map((component) => component.definition),
    observations,
  );
  yield* registerComponents(identity.registrations);
  identity.activate();
  // The domains stop answering with the execution that minted them, so an
  // implementation kept past teardown names nothing.
  yield* ensure(() => identity.identities.revoke());
  // This execution's own selection frames, held here and handed to core's
  // expansion by value. Nothing a document, a component or middleware can
  // name reaches them.
  const forms = installFormSyntax();
  // The private closures, built from the minted implementations rather than
  // from the declarations: what a private name resolves to is the function
  // this execution built, and it names nothing once the execution is torn
  // down above.
  const installedComponents =
    declaredMarkdown === undefined
      ? undefined
      : new InstalledComponents(
          declaredMarkdown,
          identity.privates,
          new Map(
            admittedDeclarations.map((declaration) => [
              declaration.name,
              privateClosure(declaration.privates),
            ]),
          ),
        );
  // The bundle first, so a bundled execution words every refusal exactly as
  // it always did; a tier answers for the names it claims and the first one
  // answers for the rest.
  const tiers: ImportTier[] = [];
  if (bundle !== undefined) {
    tiers.push(bundle);
  }
  if (installedComponents !== undefined) {
    tiers.push(installedComponents);
  }
  // Last, because a tier that claims a name answers for it and the earlier
  // ones claim names of their own; a bundled execution still words every
  // other refusal exactly as it always did. Present in every execution,
  // because a protected name is closed in every execution.
  tiers.push(new ProtectedImports());
  const imports = new ExecutionImports(tiers, canonicalImports);

  // Built from what this execution captured before any installation,
  // middleware or document code ran, except the search paths — those are the
  // accepted request's, so the caller closes over this and supplies them. Asked
  // only when an occurrence renders: a run whose document never writes
  // `<Syntax />` enumerates nothing.
  const declarations = installed.flatMap((one) => [...one.declarations]);
  const describe = (includes: readonly string[]): SyntaxReference =>
    rootSyntaxReference(
      {
        includes,
        registry: startingRegistry,
        components: identityComponents,
        declarations,
        ...(bundle === undefined ? {} : { bundle }),
      },
      documentation,
    );

  // The host's own selection, read exactly once and validated whole before a
  // single name is resolved. One contextual read rather than a collection: a
  // selection is one complete value a host composed, so there is no contributor
  // count and no automatic union, and two middleware handlers are not by
  // themselves a setup error.
  const selection = admitGeneratedSelection(yield* Component.operations.generated);
  // One import per selected name, through the ordinary chain and the canonical
  // terminal behind it, with everything above already established and the root
  // import not yet asked for. So the chain a capture resolves through is the
  // ordinary one, and no document code has run to arrange it.
  const evaluationProfile =
    selection === undefined
      ? undefined
      : captureEvaluationProfile(
          selection,
          yield* resolveSelectedComponents([...selection.keys()], canonicalImports, {
            searchPaths: includes,
            registry: yield* Component.operations.registry,
            bundle,
            declared: installedComponents,
            catalog,
            guarded: identity.protected,
            loadModule,
          }),
          lifetime,
          identity.componentRouting.project,
        );

  return {
    startingRegistry,
    loadModule,
    bundle,
    catalog,
    installedComponents,
    identity,
    forms,
    imports,
    describe,
    evaluationProfile,
  };
}

function* executeDocument(
  options: ExecuteOptions,
  /**
   * Canonical component resolution, already assembled by the invocation owner
   * before public policy ran.
   *
   * Carried by value rather than rebuilt. What a generated fragment was
   * admitted under and what this document imports through are the same
   * decisions, so a second assembly here would be a second answer to which
   * implementation a name has.
   */
  assembly: ComponentAssembly,
  admissions: readonly JournalAdmission[] = [],
  completions: readonly CompletionFailure[] = [],
  preparations: readonly DurablePreparation[] = [],
  /**
   * The root bindings this execution starts with, parsed and copied by the
   * invocation that captured them.
   *
   * Carried by value from there to the one place that builds the root eval
   * environment, like the profile and the documentation beside it. It is not on
   * `ExecutionEnvironment`: that bundle describes what a document is expanded
   * *against*, and these are values the document's own namespace starts with.
   */
  initialBindings: Readonly<JsonObject> = NO_INITIAL_BINDINGS,
  filesystem?: FilesystemExpansion,
  terminalPassages: readonly TerminalPassageObserver[] = [],
): Operation<CanonicalInvocation> {
  const {
    stream,
    props = {},
    // From the options the canonical request settled to, like every other
    // authored input here. A policy that replaced them through
    // `request.withOptions()` replaced where this document's imports resolve
    // from; what the pre-policy capture resolved against is its own and is not
    // read again.
    includes = [...DEFAULT_INCLUDES],
    modifiers: customModifiers = {},
    secretDetection,
    retainProcessOutput = true,
  } = options;
  const {
    startingRegistry,
    bundle,
    catalog,
    installedComponents,
    identity,
    forms,
    imports,
    describe,
    evaluationProfile,
  } = assembly;

  // Carried through exactly as supplied. Rewriting an identity here would let
  // the same value inspect and execute under different ones.
  const root: RootDocumentSource = options;

  // Build modifier registry — pure data, no scope side effects.
  // This execution's own binding owner, acquired in the canonical invocation's
  // own scope before anything it will hold: the document's root arrives when
  // expansion creates it, and the disclosure policy when the execution
  // establishes one. Acquired here, ahead of that work, so its finalizer is
  // established before there is a live reference for it to release.
  const inputs = yield* inputValues();
  const computed = yield* useComputedBindings(inputs);
  const captures =
    terminalPassages.length === 0 ? undefined : new TerminalCaptures(terminalPassages);

  const registry = createModifierRegistry();
  // Held by identity as well as by name: a bound block is authorized against
  // these exact factories, so a modifier registered under either name is a
  // replacement rather than the middleware the binding contract names.
  const boundChain: BoundExecChain = {
    exec: createExecFactory(retainProcessOutput),
    timeout: timeoutFactory,
    silent: silentFactory,
    terminal: (context, bound = true, input) =>
      execTerminal(retainProcessOutput, context, bound, input),
  };
  registry.set("exec", boundChain.exec);
  registry.set("silent", silentFactory);
  registry.set("eval", evalFactory);
  registry.set("persist", persistFactory);
  registry.set("timeout", boundChain.timeout);
  registry.set("daemon", daemonFactory);
  registry.set("ephemeral", ephemeralFactory);
  registry.set("service", serviceFactory);
  for (const [name, handler] of Object.entries(customModifiers)) {
    registry.set(name, handler);
  }

  // Replay-safe transport: late subscribers receive every chunk and the
  // close value, so subscription readiness before first emission is never
  // required (spec §9; see replay-stream.ts).
  const channel = createReplayStream<string, string>();
  const { operation, resolve } = withResolvers<Result<Json>>();

  // What this invocation owns about its own run, held out here rather than
  // inside the runner task, because the stop below is a *second* frame that has
  // to read and finish the same things: the text that actually cleared the live
  // scanner, the one settlement this completion ever takes, and the one close
  // its consumers ever see.
  let emittedText = "";
  let documentText: import("./secrets/inputs.ts").InputText | undefined;
  let settled = false;
  /** Settle this completion once. A terminal already acknowledged wins. */
  const settle = (result: Result<Json>): void => {
    if (!settled) {
      settled = true;
      resolve(result);
    }
  };
  let closed = false;
  /** Close the output once, with whatever had actually been rendered. */
  function* closeOutput(text: string): Operation<void> {
    if (closed) {
      return;
    }
    closed = true;
    yield* scoped(function* () {
      // Whatever the last piece meets, a reader is always told the output ended.
      yield* ensure(() => channel.close(text));
      const tail = documentText?.finish() ?? "";
      documentText = undefined;
      if (tail !== "") {
        emittedText += tail;
        captures?.live(tail, tail, []);
        yield* channel.send(tail);
      }
    });
  }
  /**
   * This root's own authority to end as cancelled, while it is still open.
   *
   * Minted by `durableRun` over its own ctx, replay index and terminal phase,
   * and handed here by value: it carries no stream, no append and no event, so
   * what this invocation holds is the authority to *ask* and to read back what
   * actually settled.
   */
  let rootControl: DurableRootControl | undefined;
  let terminalStop = false;

  // Created before the run it belongs to, because the handle is published
  // before the document workflow has installed anything: a trusted host holds
  // the operation immediately, and what that operation can do begins when the
  // document scope activates this owner. Nothing is read, allocated or
  // installed by creating it.
  const roots = createGeneratedRootOwner();
  // Registered in the invocation's scope, before the run task exists, so the
  // operation a host is already holding is closed however this invocation ends
  // — including the ways it ends without ever entering the document body, when
  // the runner's own closure is never reached. Closing a handle does not
  // require having activated its runner first.
  yield* roots.attend();

  // Retained, because stopping this document is halting *this* task and
  // joining it: the root's own cancellation finalizer runs inside it, while the
  // canonical journal and its policy are still owned. Halting anything above it
  // would take that journal down before the close could be written.
  const runner = yield* spawn(function* () {
    let emitted = false;
    let restoring = false;

    // The ENTIRE setup and workflow sit inside one error boundary: once the
    // handle exists, any failure closes output (with whatever rendered so
    // far) and resolves Err — completion never throws.
    try {
      // No compiler is installed here. Which one suits the host is the
      // entrypoint's decision, and installing one from inside this task would
      // shadow whatever the caller installed outside it. A document with no
      // eval blocks never reaches API.Env.compile at all.

      // DocumentOutput → channel bridge (innermost middleware — output flows
      // through caller-installed normalize/terminal middleware first, then here).
      // A live chunk the execution's scanner cannot clear is withheld in full —
      // not sent, accumulated, or described — while the durable journal gate
      // stays what fails the run. Restored output crossed that
      // gate when it was journaled, so restoration is not screened again.
      documentText = inputs?.text();
      yield* DocumentOutput.around({
        *output([received]) {
          const kept: KeptText[] = [];
          const text =
            restoring || documentText === undefined
              ? received
              : documentText.write(
                  received,
                  captures && ((start, end, at) => void kept.push({ start, end, at })),
                );
          if (!restoring && !(yield* clearsLiveOutput(text))) {
            return;
          }
          emitted = true;
          emittedText += text;
          captures?.live(
            received,
            text,
            restoring || documentText === undefined
              ? [{ start: 0, end: received.length, at: 0 }]
              : kept,
          );
          yield* channel.send(text);
        },
      });

      // The state this run owns: the table its printed errors record their
      // causes in, the schema compilers, and the slot its completion reads its
      // failure from. All created here and reclaimed with this task, so nothing
      // a run decided outlives it.
      yield* useSegmentCauses();
      const liveFailure: LiveFailureSlot = {};
      yield* LiveFailure.set(liveFailure);

      // Create per-document eval scope (spec §3.1).
      // Created in the same scope as durableRun so that DurableContext
      // (set by durableRun) is visible to eval code that calls
      // renderChildren → importComponent → createDurableOperation.
      const rootEvalScope = yield* useEvalScope();

      /**
       * Resolve one component import the way this execution resolves them, and
       * the only thing that puts an invocation in one of its identity domains.
       *
       * Owned by the execution and handed to expansion **as an argument**, never
       * on the environment: `ExecutionEnvironment` is the boundary a host's
       * installation and a fragment's narrowed table are described against, and
       * an execution-private terminal belongs in neither. Expansion calls this as
       * the terminal of a descriptor it created for one authored import, passing
       * that import's own frame; the ordinary provider below calls it with no
       * frame, for a direct `importComponent()` an invocation started itself.
       * Neither path publishes the frame, and nothing outside core can name this
       * operation.
       */
      function* resolveComponentImport(
        name: string,
        position: Readonly<SourcePosition> | undefined,
        selection: ImportSelection | undefined,
        admitted?: (owner: DurablePosition) => void,
      ): Operation<ComponentDefinition | FunctionComponentDefinition> {
        // Read per import, in the invoking scope, so a component registered
        // by a nested scope is visible to what that scope expands.
        const registered = yield* Component.operations.registry;
        const definition = yield* durableImportComponent(
          name,
          name === "__root__" ? root : undefined,
          position,
          {
            searchPaths: includes,
            registry: registered,
            bundle,
            declared: installedComponents,
            catalog,
            guarded: identity.protected,
            loadModule: assembly.loadModule,
          },
          admitted,
        );
        // Canonical selection, recorded into the frame of the import that asked
        // for it. This is the only thing that puts an invocation in one of this
        // execution's identity domains: not the name, not the answer that comes
        // back, and nothing a handler above this can hold
        // (`invocation-identity.ts`).
        if (definition.kind === "function") {
          selection?.select(name, definition);
          // The same record, for the other thing canonical resolution decides
          // here: which dispatcher — if any — this import selected. A dispatcher
          // a handler kept from another import reaches no body without it.
          forms.select(name, definition);
        }
        // The witness for this answer. It is issued where the answer is
        // produced and verified where it is invoked, so what a handler does to
        // the value in between is visible rather than authoritative.
        return imports === undefined ? definition : imports.issue(name, definition);
      }

      // What this execution describes itself with: everything the assembly
      // captured before any installation, middleware or document code ran,
      // against the search paths the request settled to. `xmd syntax` and an
      // authored `<Syntax />` enumerate the components a document here can
      // actually import, so the paths they read are the accepted ones.
      const derivedSyntax = describe(includes);
      // Bound as the contextual Api's fallback, not installed in front of
      // anything: a host that stated its own profile with `useSyntax()` still
      // answers, and this is what answers when none did.
      yield* useRootSyntaxReference(derivedSyntax);

      const environment: ExecutionEnvironment = {
        componentResolution: imports,
        // Everything this host declared, admitted above. Expansion asks it
        // about every name it reaches, which is how an installed construct is
        // dispatched without core holding a branch for its name.
        declarations: catalog,
        ...(installedComponents === undefined ? {} : { installedComponents }),
        componentIdentity: identity.identities,
        componentRouting: identity.componentRouting,
        forms,
        // Created here, held here, and reclaimed with this execution. Nothing a
        // document, a component, middleware or a separately loaded copy can
        // name reaches this object.
        sourceSegments: createExactSource(),
        syntax: derivedSyntax,
        // The ceiling a generated fragment is evaluated under, when this host
        // offers evaluation at all. Absent is a host that offers none, and
        // `<Evaluate>` refuses on that rather than inventing one.
        ...(evaluationProfile === undefined ? {} : { evaluationProfile }),
      };
      if (captures !== undefined && environment.sourceSegments !== undefined) {
        yield* provideTerminalCaptures(environment.sourceSegments, captures);
      }

      // Install the document's runtime Component providers before durableRun
      // so the workflow inherits them: component import, modifier execution,
      // and the root eval scope.
      yield* Component.around(
        {
          *importComponent([name, position], next) {
            // Delegation first. An authored import is asked through a descriptor
            // that supplied a terminal of its own, so `next` answers it there —
            // in that import's frame — and this provider is the middleware it
            // composed through rather than the thing that resolved it.
            try {
              return yield* next(name, position);
            } catch (error) {
              // Only an empty public terminal reporting *this* name: nothing
              // answered this call, so it is a direct `importComponent()` an
              // invocation started for itself. It resolves ordinarily and names
              // no frame, which is what makes it a separate import rather than a
              // delegation of the authored one. Every other failure is somebody
              // else's and propagates unchanged.
              //
              // The mark is parsed rather than the class compared: the terminal
              // that raised it belongs to whichever copy of core built the
              // descriptor that was asked, and a component loaded with
              // `--include` or a middleware package holding its own copy is an
              // ordinary arrangement, not a hypothetical.
              if (!isMissingImportProvider(error, name)) {
                throw error;
              }
              return yield* resolveComponentImport(name, position, undefined);
            }
          },
          *applyModifiers([modifiers, context], _next) {
            const chain = composeModifierChain(modifiers, context, registry);
            return yield* chain();
          },
          // The terminal for one bound block: it composes against the context
          // that block was issued with, so what a handler delegated decides
          // nothing about what runs, and the outcome goes back to the issuing
          // expansion rather than through this operation's return value.
          *applyBoundModifiers([_modifiers, request], _next) {
            // The delegated array is inspectable data and nothing more: what
            // runs is the chain the request retained.
            yield* claimBoundExec(request, (authored, context, input, binding) => {
              const chain = composeBoundExecChain(
                authored,
                context,
                registry,
                boundChain,
                input,
                binding,
              );
              return chain() as unknown as Operation<CodeBlockResult>;
            });
          },
          evalScope: () => rootEvalScope,
        },
        { at: "min" },
      );

      // The policy is selected here — before the durable run and before any
      // document, frontmatter, prop, component, or eval code exists — so the
      // root component import is already behind the gate. What comes back is
      // the stream to journal through; the policy itself stays inside the
      // execution that owns it.
      const detection = yield* useSecretDetection(secretDetection, stream, inputs);
      const journal = detection.journal;
      // Adopted here, where the policy is established, and held by value: a
      // reader asking this execution later must be answered by the scanner the
      // journal gate closes over rather than by whatever Context is installed
      // by then.
      computed.adopt(detection.disclose);

      // The three values a generated root is evaluated under, handed over here
      // by value and reaching the public handle only as one bound operation.
      //
      // The *minted* implementation rather than the static declaration, because
      // the guarded route answers for the exact function it built: a second
      // implementation of the same declaration is a different function and
      // reaches no body. The execution's own route, because the narrowing a
      // root does has to descend from it. And the reference built above from
      // the documentation this execution captured before its root import,
      // because that is the one thing holding every bootstrapped package's
      // chapter — a root that read core's own asset instead would report a
      // package's component as undocumented.
      // Absent, not fatal. Most executions never evaluate a root, and a host
      // that selected no generated components established nothing a root may
      // do — so the operation a trusted handle already holds refuses when it is
      // called rather than this execution failing to start. The same is true of
      // an execution that minted no canonical `<Syntax />`: there is then no
      // vocabulary for a root to describe itself with.
      //
      // And it refuses with a *result*, in the classification a closed and a
      // busy execution already refuse with. An absent selection is an answer
      // about what this execution offers, which a host catches, acts on and
      // goes on holding a live document for; raising it would make the
      // document's own completion fail for a question somebody asked it.
      const guardedSyntax = identity.protected.get(SYNTAX_COMPONENT);
      const profile = evaluationProfile;
      const bound: BoundRootEvaluator =
        profile === undefined || guardedSyntax === undefined
          ? // deno-lint-ignore require-yield
            function* (): Operation<Result<GeneratedXmdRootResult>> {
              return Err(
                new HostExecutionError(
                  profile === undefined ? NO_ROOT_SELECTION : NO_ROOT_VOCABULARY,
                ),
              );
            }
          : bindGeneratedRootEvaluator({
              filesystem,
              // The selection this execution captured, resolved per evaluation
              // through the one machinery the authored site also goes through, and
              // complete: canonical `<Syntax />` is in the table a root is admitted
              // from and among the entries it is *described* with, so a root asking
              // what it may write is told about the one protected answer it may
              // write.
              //
              // Once, though. A host may select `Syntax` itself, and main's capture
              // then holds this execution's own protected implementation behind its
              // routed guard — adding core's copy beside it would offer a root one
              // name under two definitions, which admission refuses. So a captured
              // row this execution's route answered for is kept as it stands.
              //
              // Recognized by that provenance rather than by its name or its URL:
              // `protectedOrigin` is set by `ComponentRouting.project`, which
              // answers only for an implementation this execution's own route
              // built, and core mints one protected implementation per name. A
              // definition the route did not build is a different implementation
              // under a protected name, and stays the collision it is.
              select: (allow) => {
                const tables = selectedTables(profile, allow);
                const captured = tables.admitted.some(
                  (entry) =>
                    entry.name === SYNTAX_COMPONENT && entry.protectedOrigin === CORE_ORIGIN,
                );
                if (captured) {
                  return {
                    observations: tables.observations,
                    mutations: tables.mutations,
                    describing: tables.admitted,
                  };
                }
                return {
                  observations: [
                    ...tables.observations,
                    pinnedComponent(SYNTAX_COMPONENT, guardedSyntax),
                  ],
                  mutations: tables.mutations,
                  describing: [
                    ...tables.admitted,
                    {
                      name: SYNTAX_COMPONENT,
                      origin: CORE_ORIGIN,
                      protectedOrigin: CORE_ORIGIN,
                      forms: SYNTAX_PROTECTED.forms ?? ["self-closing"],
                      props: SYNTAX_PROTECTED.props,
                      kind: "component-answer" as const,
                      definition: guardedSyntax,
                      ...(SYNTAX_PROTECTED.description === undefined
                        ? {}
                        : { description: SYNTAX_PROTECTED.description }),
                    },
                  ],
                };
              },
              componentRouting: identity.componentRouting,
              reference: derivedSyntax,
              live: profile.live,
            });
      roots.supply({ journal, evaluator: bound });

      // The journal is wrapped before it reaches `durableRun`, so the identity
      // check happens inside the read that every phase downstream depends on
      // rather than in middleware anything could replace.
      //
      // And the document reads its *own* history rather than the whole journal:
      // an explicit root evaluation owns a sequence of its own, so its events
      // are not history this continuation has to align with, and a terminal it
      // left behind is not this run having recorded a completion.
      const returned = yield* durableRun(
        function* (): Operation<DocumentResult> {
          // Capture the kernel's shared slot before preparations or document
          // middleware can replace the ambient context. Later release reports
          // reach this root even when their invocation shadows DurableContext.
          const failureState = (yield* DurableContext.expect()).durability;
          if (failureState === undefined) {
            throw new Error("Durable root has no shared failure state");
          }
          let publishedFailure: Error | undefined;
          const failedRelease = (error: Error): void => {
            const previous = failureState.failure;
            // A guard's independently selected failure belongs to the durable
            // owner even when Core cannot classify its Error type.
            if (previous !== undefined && previous !== publishedFailure) {
              return;
            }
            const fatal =
              durabilityFailure(previous) ??
              durabilityFailure(error) ??
              filesFatalFailure(previous) ??
              filesFatalFailure(error);
            if (fatal !== undefined) {
              failureState.failure = fatal;
            } else if (
              previous === undefined ||
              firstCause(error, (cause) => (cause === previous ? previous : undefined)) !==
                undefined
            ) {
              failureState.failure = error;
            } else if (
              firstCause(previous, (cause) => (cause === error ? error : undefined)) === undefined
            ) {
              failureState.failure = new AggregateError([previous, error], previous.message, {
                cause: previous,
              });
            }
            publishedFailure = failureState.failure;
          };
          const issued = issueDocument<DocumentResult>(props, (claimed) =>
            documentWorkflow(
              claimed,
              environment,
              resolveComponentImport,
              initialBindings,
              roots,
              computed,
              filesystem,
              () => (terminalStop ? "terminal" : "resumable"),
              failedRelease,
            ),
          );
          try {
            return yield* beforeAnyImport(issued);
          } catch (error) {
            // Reaching the terminal means a root import was attempted, so the
            // history already carries one and this failure is the document's.
            if (issued.settlement().status !== "absent") {
              throw error;
            }
            // A durability failure says the journal no longer describes this
            // run, and a Files infrastructure failure is not this run's outcome
            // to record either. Both keep escaping, by identity.
            //
            // Asked through the same boundary as everything else here: the
            // search walks a cause graph with `instanceof` checks, and a value
            // that refuses to be walked is not thereby fatal. A refusal to
            // classify must not stop the bound terminal from being written.
            const fatal = read(() => fatalOf(error));
            if (fatal !== UNREADABLE && fatal !== undefined) {
              throw error;
            }
            // Remembered before it is described, so the live run still reports
            // the original object while the journal keeps a replayable account.
            // Nothing that came back through public middleware is published as
            // it stands.
            //
            // Inspecting an untrusted value cannot establish that publishing it
            // is safe: an accessor or a `Proxy` trap may answer harmlessly while
            // core is looking and throw when the caller reads the same member
            // afterwards, so a value that passed inspection is a value that
            // behaved once. And provenance alone is not enough either — a
            // handler can catch the very refusal this expansion raised, replace
            // its members with throwing accessors, and rethrow the same object.
            // It is still core's object; it is no longer core's diagnostic.
            //
            // So a canonical refusal is rebuilt from the reason this expansion
            // recorded when it refused, and everything else is described from
            // whatever the failure will safely give up. Either way what gets
            // published, and what reaches the journal, is a value this run
            // constructed and nobody else has held.
            const refusal = issued.republish(error);
            if (refusal !== undefined) {
              yield* ephemeral(rememberLiveFailure(refusal));
            }
            return preRootTerminal(refusal ?? error, root);
          }

          function* beforeAnyImport(
            issued: IssuedDocument<DocumentResult>,
          ): Operation<DocumentResult> {
            // Preparation first: what a trusted host records inside the
            // durable root precedes every public document policy and the root
            // import, so nothing a handler does can prevent it or observe the
            // run before it exists.
            for (const prepare of preparations) {
              yield* prepare();
            }
            // The terminal for this expansion and no other: a same-name
            // instance whose default core owns, so every public handler still
            // composes while none of them can produce a document.
            const expansion = createApi<{ document(request: DocumentRequest): Operation<void> }>(
              "Execution",
              {
                *document(request: DocumentRequest): Operation<void> {
                  yield* issued.claim(request);
                },
              },
            );
            // Whatever a handler returns is not a document, so it is not read.
            // What it *throws* is kept rather than propagated, because a policy
            // failure raised after delegation must not bury the outcome
            // canonical execution already produced. Halting is not caught here:
            // cancellation unwinds through `return()`, so structured teardown is
            // unaffected.
            let policy: { raised: unknown } | undefined;
            try {
              yield* expansion.operations.document(issued.request);
            } catch (error) {
              policy = { raised: error };
            }
            return reconcileExpansion(issued.settlement(), policy);
          }
        },
        {
          stream: guardedJournal(journal, root, ROOT_COROUTINE, admissions),
          control: (own) => {
            rootControl = own;
          },
        },
      );
      // Taken rather than read, so the handoff belongs to the run that made it.
      const live = yield* takeLiveFailure(liveFailure);
      const projected = inputs?.display(returned);
      if (projected !== undefined && !projected.ok) {
        throw projected.error;
      }
      const result = parseDocumentResult(projected?.ok ? projected.value : returned);
      // Accepted, live or restored: from here the owner answers from the result
      // rather than from a root environment, which is what lets a completed run
      // be read without being executed again.
      computed.settle(result.bindings);

      // Preserve output for any completion path that did not emit through the
      // streaming API — a replayed run restores its body text from the journal
      // instead of re-executing, and callback consumers only ever see chunks,
      // never the close value. A failed document takes the same path, so what
      // it rendered first reaches consumers before its failure does.
      if (!emitted && result.output) {
        restoring = true;
        const { output } = result;
        const restore = () => DocumentOutput.operations.output(output);
        yield* captures === undefined
          ? restore()
          : captures.announced(output, captures.recorded(output), restore);
        restoring = false;
      }

      yield* closeOutput(result.output);
      if (result.status === "err") {
        const failure = failureError(result.error, live);
        settle(Err(failure instanceof Error ? failure : new Error(String(failure))));
        return;
      }
      // The execution's own evaluation policy first, then whatever the host
      // registered. An authoritative failure one of this execution's root
      // evaluations raised is this run's outcome: a host that caught the
      // failure on the call cannot read a successful main result around it.
      settle(settleCompletion(Ok(result.value), [roots.completion, ...completions]));
    } catch (error) {
      // Close with everything already emitted — printed errors produced before
      // an abort stay visible to consumers of the close value.
      yield* closeOutput(emittedText);
      settle(Err(error instanceof Error ? error : new Error(String(error))));
    }
  });

  /**
   * End this document explicitly, and join everything it owns.
   *
   * Four things in one order, and the order is the whole of it.
   *
   * The root is **asked** first, while it is still open: a root whose own
   * terminal append has already begun keeps the ending it was writing, and
   * this says so by being refused. Then the runner task is **halted** — that
   * task and not the invocation owner above it, because the root's cancellation
   * finalizer appends inside it and the canonical journal, its secret policy
   * and its guard are still owned there. Halting returns once that unwinding
   * has finished, so what comes back is a joined runner rather than a request
   * that one stop.
   *
   * Then the consumers are finished: the output is closed with the text that
   * actually cleared the live scanner — partial, and still only what this run
   * rendered — and completion settles. A normal terminal that had already been
   * acknowledged wins both, because both are taken once.
   *
   * `Ok` says the stop and the join completed; it never says the document
   * succeeded. A failure the halt raised — a refused append, a cleanup that
   * could not finish — is this operation's answer *and* this document's
   * completion, so a caller cannot read a successful stop around it.
   */
  function* stopDocument(): Operation<Result<void>> {
    // The root has not been created yet: this run is still starting, or it
    // failed before reaching its workflow. There is no terminal to lose, so
    // halting the runner is the whole of ending it.
    if (rootControl === undefined) {
      return yield* haltRunner();
    }
    if (!rootControl.requestInterruption()) {
      // Refused, which means this root's own terminal is being written or has
      // already been acknowledged. That terminal is the one it ends with. So
      // nothing is halted, nothing is closed here and nothing is settled here:
      // the run finishes writing, publishes its own result and output, and this
      // waits for it. Halting now would cancel an append over a backend that
      // may already hold it, and a cancelled ending written around it would be
      // this run recording two.
      yield* operation;
      return Ok(undefined);
    }
    terminalStop = true;
    return yield* haltRunner();
  }

  /**
   * End the runner and finish the consumers, for the two endings that halt it.
   *
   * The accepted interruption, where the root's own cancellation finalizer
   * appends inside this task; and the startup that has no root yet. Both leave
   * nothing acknowledged behind them, so the output is closed with what had
   * actually been rendered and completion settles as stopped — unless the run
   * settled something of its own first, in which case both are already taken.
   */
  function* haltRunner(): Operation<Result<void>> {
    try {
      yield* runner.halt();
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      yield* closeOutput(emittedText);
      settle(Err(failure));
      return Err(failure);
    }
    yield* closeOutput(emittedText);
    settle(Err(new HostExecutionError(DOCUMENT_STOPPED)));
    return Ok(undefined);
  }

  return {
    execution: {
      *[Symbol.iterator]() {
        return yield* operation;
      },
      output: channel,
    },
    evaluateGeneratedXmdRoot: roots.evaluate,
    evaluation: roots.completion,
    computed,
    stop: stopDocument,
  };
}

/**
 * What canonical execution produces, before a public entrypoint decides how
 * much of it to publish.
 *
 * Three members rather than one object with methods on it. The document handle
 * is what every caller gets, and the bound evaluator travels beside it so that
 * the ordinary `execute()` surface can hand over the handle alone — its runtime
 * object then has no evaluator to find, by its own name or through its
 * prototype, rather than one hidden behind a narrower annotation.
 */
interface CanonicalInvocation {
  readonly execution: DocumentExecution;
  readonly evaluateGeneratedXmdRoot: BoundRootEvaluator;
  /** This execution's own computed root data, for the trusted handle to read. */
  readonly computed: ComputedBindings;
  /**
   * The authoritative failure one of this execution's root evaluations raised.
   *
   * Travels out of canonical execution because it has to be reconciled on
   * paths canonical execution does not decide. A document that produced its
   * own outcome has it ranked against that outcome, and an invocation that was
   * cancelled before producing one — which is how a conversation's held
   * document always ends — has nothing of its own for it to be additive to.
   */
  readonly evaluation: CompletionFailure;
  /**
   * End this document explicitly, and join it.
   *
   * Private to canonical execution and published only to a trusted host. It is
   * bound over this invocation's own runner task and root writer state, so
   * there is nothing to look up and nothing to name: a caller that does not
   * already hold this invocation cannot reach it.
   */
  readonly stop: () => Operation<Result<void>>;
}

/**
 * What an installation requires of the retained history, decided inside the
 * execution's own journal read.
 *
 * Refusal-only: it throws or it returns. It is handed the exact retained
 * snapshot and hands nothing back, so it cannot substitute a history, and it
 * never receives a `next` to decline.
 */
export type JournalAdmission = (retained: readonly DurableEvent[]) => Operation<void>;

/**
 * What a trusted host attaches to one execution.
 *
 * Canonical execution captures the host inputs below by value before any
 * installation runs. Later installation, middleware and document code cannot
 * replace those captured inputs or alter the collections execution owns.
 * `install` runs contextual behavior the document inherits.
 */
export interface ExecutionInstallation {
  /** Observe only this installation's canonically selected identity components. */
  readonly componentInvocations?: ComponentInvocationHooks;
  /** Observe where a command's own output lies in what this execution renders. */
  readonly terminalPassages?: TerminalPassageObserver;
  readonly secretInputs?: SecretInputOwner;
  readonly filesystem?: FilesystemInstaller;
  /**
   * Retained-history requirements, copied into an execution-owned collection
   * that installed code cannot observe, add to or remove from.
   */
  readonly admissions?: readonly JournalAdmission[];
  /**
   * The component bundle this execution is closed over.
   *
   * Plain immutable data: the authored names, their canonical paths inside the
   * pinned tree, their blob object ids, and the exact sources read from it.
   * One execution runs under one bundle. Two installations supplying one is
   * refused rather than merged.
   */
  readonly bundle?: ComponentBundle;
  /**
   * What this host declares to the execution, under one discriminant.
   *
   * Plain immutable data. Exact Markdown states the public name, the reported
   * origin, the bytes, their digest, the forms and any private declarations
   * those bytes alone may write; structural syntax states the name, the origin,
   * the forms, the props schema, its documentation, and whether it is a
   * construct or one of that construct's regions.
   */
  readonly declarations?: readonly ExecutionDeclaration[];
  /**
   * How this installation expands the structural syntax it declared.
   *
   * Read once and bound with the declarations it belongs to. An installation
   * that declares structural syntax supplies one, and one that supplies it
   * declares structural syntax: either half alone is refused before the root
   * document is read.
   */
  expand?(request: ExpansionRequest): Operation<void>;
  /**
   * What this installation records inside the durable root.
   *
   * Invoked after retained-history admission and before any public document
   * policy or the root import. A handler cannot prevent it, and cannot observe
   * the run before it exists.
   */
  readonly prepare?: DurablePreparation;
  /**
   * Who receives the harness canonical `<Test>` mints for each of its
   * invocations.
   *
   * Nothing is published — the capability exists only as the argument of this
   * call — so a document run by a host that attaches none has no nested-execution
   * permission anywhere in it.
   */
  readonly testHarness?: TestHarnessInstaller;
  /**
   * The components of this host's whose implementations name durable work
   * after their own invocation.
   *
   * Each factory is called once, with an identity authenticator this execution
   * minted for that component — delivered as the argument of that call and
   * published nowhere — and what it returns is registered through the ordinary
   * path. A host that declares none has no component that can name a durable
   * operation after its invocation.
   */
  readonly components?: readonly IdentityComponent[];
  /**
   * The providers behind this installation's `component-answer` entries.
   *
   * Run during profile capture, before this installation's ordinary
   * `install()`, and handed a registrar fixed to each provider installation.
   * Every registered handler receives a fresh request carrying that
   * installation's origin.
   */
  readonly componentAnswers?: readonly ComponentAnswerInstallation[];
  install?(): Operation<void>;
}

/**
 * Execution Api — a policy surface around document execution.
 *
 * No handler is given the execution. Canonical execution decisions ignore
 * handler return values: only canonical execution completes a document.
 * Disclosure instead composes a candidate Result before mandatory clearance. What a handler *is*
 * given differs by member — `init` nothing, `execute` an `ExecutionRequest`,
 * `document` a `DocumentRequest` — and each one below says what it may decide
 * with what it was handed. Any of them may install contextual behavior the
 * document will inherit, refuse by throwing, and delegate.
 */
export interface ExecutionApi {
  /**
   * Compose the data proposed for a selected host execution's disclosure.
   *
   * A layer may replace the JSON object or Result, transform it, refuse, or
   * delegate. The selected host handle dispatches this contextual operation;
   * after its entire chain returns, that handle applies its own captured
   * protected-input projection and scanner to the successful candidate.
   * A middleware result alone is not evidence of completed disclosure.
   * Calling the public descriptor without a selected host defaults to refusal.
   */
  disclose(data: JsonObject): Operation<Result<JsonObject>>;
  /**
   * Establish the live dependencies this execution runs on.
   *
   * The seam a command host uses to install what it provides — a Files
   * provider, a recorder, a service — once per execution, inside the scope the
   * invocation already owns. So a resource acquired here belongs to this
   * execution, ordinary descendants inherit it, two concurrent executions get
   * their own, and teardown is joined before the invocation settles.
   *
   * It receives nothing. There is no request to brand, no installation array
   * to read and no receipt to return, because initialization is not a decision
   * about this run: it is the run's dependencies being put in place. A layer
   * establishes its state and delegates with `yield* next()`.
   *
   * Invoked after the trusted host contributions are copied and their
   * revocation armed, and before installation callbacks, documentation capture
   * and `execute`'s policy — so what a host installs here is visible to all
   * three, and nothing a host installs here can reach back and change what was
   * already captured.
   */
  init(): Operation<void>;
  /**
   * The policy seam for one execution request.
   *
   * A handler may inspect the options, narrow or replace them with
   * `withOptions()`, register an additive completion failure, and delegate.
   */
  execute(request: ExecutionRequest): Operation<void>;
  /**
   * The document's expansion, as `durableRun` runs it.
   *
   * A layer here wraps the whole document while the durable stream is still
   * live and before the root Close is written — the only place work that has to
   * outlast every element but still be journaled can go.
   */
  document(request: DocumentRequest): Operation<void>;
}

/**
 * The public Execution surface.
 *
 * Its `execute` default always refuses. A stable name composes replaceable
 * policy across loaded copies, and this descriptor is the one everybody can
 * reach — so it must not be a terminal that would settle any branded request
 * handed to it. Canonical core dispatches through a private instance instead.
 */
export const Execution: Api<ExecutionApi> = createApi<ExecutionApi>("Execution", {
  *disclose(_data: JsonObject): Operation<Result<JsonObject>> {
    return Err(new Error(CANNOT_DISCLOSE));
  },
  // No-op rather than a refusal, unlike the two below. Initialization is not a
  // protocol a caller can complete on core's behalf — there is nothing to
  // settle and nothing to record — so an execution with no host middleware
  // simply has no live dependencies to establish, and invents none.
  *init() {},
  // deno-lint-ignore require-yield
  *execute(_request: ExecutionRequest): Operation<void> {
    throw new ExecutionProtocolError("invoked execution outside canonical core");
  },
  // deno-lint-ignore require-yield
  *document(_request: DocumentRequest): Operation<void> {
    throw new DocumentProtocolError("invoked a document expansion outside canonical core");
  },
});

/**
 * Run one document execution, authoritatively, with the invocation owning its
 * own lifetime.
 *
 * The order is the contract. Admissions are copied and frozen first, so what
 * ends up authoritative is fixed before any installation, any middleware and
 * any document code exists. Initialization then establishes the live
 * dependencies, installations run, and the chain is invoked with one opaque
 * request; then the request must have reached the terminal exactly once, and
 * only then does canonical core execute the document with the options the
 * terminal recorded.
 *
 * One structured owner task holds the invocation scope. Everything an
 * installation established, and every child the document spawned, lives inside
 * it — and settlement closes it. That is the difference from attaching a
 * resource to the caller: a resource would keep the invocation standing for as
 * long as the caller's scope lasted, so a suspended authored child would still
 * be running while the caller went on to other work.
 *
 * The handle canonical core returns is the authoritative one. It exposes the
 * inner execution's replay-safe output directly — there is no second channel
 * bridging identical chunks — and its completion is the owner's final result,
 * published only after the invocation scope has finished tearing down. So a
 * caller that continues on the completion continues after cleanup, and a
 * completed handle carries no live scope to re-enter.
 *
 * Cancelling a live handle cancels the invocation. A consumer that is halted
 * before settlement halts the owner on its way out, which is what closes the
 * scope and the authored work inside it; the owner then settles the completion
 * so no other observer is left waiting on a run that is over. Once settled,
 * observing the handle again reads the recorded result and starts nothing.
 *
 * Failure before a handle exists keeps the existing pre-handle throwing
 * behavior; once readiness is published, every later failure is a `Result`,
 * reconciled with whatever the document itself produced. That reconciliation
 * ranks by kind — durability, then Files infrastructure, then ordinary — and
 * *within* a kind by occurrence, so the document's own failure precedes the
 * teardown's and is returned by exact identity.
 */
function* runInvocation(
  options: ExecuteOptions,
  installations: readonly ExecutionInstallation[],
  /**
   * How this execution reads its packaged documentation assets.
   *
   * Defaulted to the real filesystem reader and carried by value from here into
   * the syntax reference, so it belongs to this execution alone.
   */
  readAsset: DocumentationReader = packagedAssetReader,
  observed?: () => void,
  /** What a trusted host initializes this execution's root bindings with. */
  initialization?: ExecutionInitialization,
): Operation<CanonicalInvocation> {
  // Parsed, name-validated and copied here, before the owner task exists: an
  // input this execution cannot have refuses before an installation has run,
  // before a document has been read, and before there is a handle to report it
  // on. The copy is what makes the caller's own object graph unreachable
  // afterwards; nothing is frozen, so the values stay as ordinary to work with
  // as any other binding.
  const initialBindings = initialRootBindings(initialization);
  const ready = withResolvers<CanonicalInvocation>();
  const settled = withResolvers<Result<Json>>();
  const state: { finished: boolean; document: Result<Json> | undefined } = {
    finished: false,
    document: undefined,
  };

  const finish = (result: Result<Json>): void => {
    if (!state.finished) {
      state.finished = true;
      settled.resolve(result);
    }
  };

  // This execution's own evaluation policy, reachable from every settlement
  // path rather than only from the one canonical execution reaches. Defaulted
  // to no failure for the window before a handle exists, which is also the
  // window in which no evaluation can have been asked for.
  let evaluation: CompletionFailure = () => undefined;

  /**
   * What this invocation's own teardown raised, from the frame that raised it.
   *
   * Kept beside the completion rather than read back out of it: a stop is a
   * success only when the cleanup after it finished, and "did cleanup fail" is
   * not a question the reconciled completion's error text can be asked. A
   * document that failed on its own is a different thing and leaves this unset.
   */
  let teardownFailure: Error | undefined;

  const owner = yield* spawn(function* () {
    // Whatever ends this task — completion, failure, or a cancelled handle —
    // leaves no observer waiting on a run that is over. A document that already
    // produced an outcome keeps it: cancelling a handle during teardown ends the
    // run, it does not erase what the run decided.
    yield* ensure(() => {
      const fatal = evaluation();
      finish(
        reconcile(
          // A cancelled invocation decided nothing of its own, so an
          // authoritative evaluation failure it is holding is the only outcome
          // it has. The placeholder is what a caller reads when there is not
          // even that.
          state.document ??
            (fatal === undefined
              ? Err(new Error("the document execution was cancelled"))
              : undefined),
          undefined,
          fatal,
        ),
      );
    });

    let published = false;
    try {
      yield* scoped(function* () {
        const invoked = yield* invoke(options, installations, readAsset, initialBindings);
        published = true;
        evaluation = invoked.evaluation;
        ready.resolve(invoked);
        state.document = yield* invoked.execution;
      });
    } catch (error) {
      const teardown = error instanceof Error ? error : new Error(String(error));
      teardownFailure = teardown;
      if (!published) {
        // No handle exists, so this throws — but a durability or Files failure
        // raised during cleanup is still the failure that gets reported.
        ready.reject(fatalOf(teardown) ?? teardown);
        return;
      }
      finish(reconcile(state.document, teardown, evaluation()));
      return;
    }
    finish(reconcile(state.document, undefined, evaluation()));
  });

  const invoked = yield* ready.operation;
  /**
   * End this invocation explicitly, and wait for all of it.
   *
   * The canonical stop first: it asks the root, halts the document runner and
   * joins it, so the cancelled close is written while the journal is still
   * owned. Then this invocation's own completion, which is what the owner
   * resolves *after* its installations have unwound — so a caller whose stop
   * has returned knows the whole of it is over, not merely the document part.
   *
   * What the two say is ranked rather than merged. A document that failed on
   * its own is not this operation's failure: the stop still happened, and the
   * completion carries the document's outcome for whoever reads it. A failed
   * append or a cleanup that could not finish is different — it comes from the
   * frame that raised it rather than from the completion's text, and it is this
   * operation's answer, because a stop whose cleanup failed stopped nothing
   * safely.
   */
  function* stopInvocation(): Operation<Result<void>> {
    const stopped = yield* invoked.stop();
    // The whole of it, joined: this resolves once the installations have
    // unwound and the completion has been reconciled, so what is ranked below
    // is what this invocation actually ended as rather than what the document
    // part of it reported.
    const completion = yield* settled.operation;
    const stopFailure = stopped.ok ? undefined : stopped.error;
    const documentFailure = completion.ok ? undefined : completion.error;

    // Kind first, then occurrence within that kind, by identity — the same
    // ranking the completion was reconciled by, extended by this stop's own
    // report, which happened last. A durability or Files failure is the run's
    // whichever layer raised it, so it can neither be reported as a successful
    // stop nor lose to an ordinary cleanup error that happened after it.
    const durable = fromEach(durabilityFailure, documentFailure, teardownFailure, stopFailure);
    if (durable !== undefined) {
      return Err(durable);
    }
    const files = fromEach(filesFatalFailure, documentFailure, teardownFailure, stopFailure);
    if (files !== undefined) {
      return Err(files);
    }
    // Below the fatal kinds, what this operation answers for is the stop and
    // the join, not the document. A document that failed on its own stopped
    // cleanly and that failure is its completion's to carry; a cleanup that
    // could not finish did not stop cleanly, and neither did a refused append.
    if (stopFailure !== undefined) {
      return Err(stopFailure);
    }
    return teardownFailure === undefined ? Ok(undefined) : Err(teardownFailure);
  }

  return {
    evaluateGeneratedXmdRoot: invoked.evaluateGeneratedXmdRoot,
    computed: invoked.computed,
    stop: stopInvocation,
    // Carried through unchanged. The completion this handle publishes has
    // already been reconciled with it, so nothing above reads it again; it
    // stays on the handle because it is this invocation's policy and a handle
    // that dropped it would be the one object that could not answer for it.
    evaluation: invoked.evaluation,
    execution: {
      output: invoked.execution.output,
      *[Symbol.iterator]() {
        // Registered in the *consumer's* scope, so halting a consumer that is
        // still waiting takes the invocation down with it. After settlement this
        // does nothing, which is what lets a completed handle be read again.
        yield* ensure(function* () {
          if (!state.finished) {
            yield* owner.halt();
          }
        });
        // The callback this invocation was started with, captured by value at
        // the boundary rather than reread from a record the caller still holds —
        // so replacing that record afterwards changes nothing here. It exists so
        // a test can cancel a consumer at the one moment that matters, after this
        // observation is cancellable, without waiting a scheduler turn and calling
        // that a proof. It carries nothing and decides nothing.
        observed?.();
        return yield* settled.operation;
      },
    },
  };
}

/**
 * The one outcome of an expansion whose public policy also failed.
 *
 * Ranked on the same terms `reconcile()` ranks an invocation against its
 * teardown, for the same reason: a fatal failure is the run's regardless of
 * which layer raised it, and within one kind the earlier one is the real one.
 * Canonical execution is always the earlier of the two here.
 *
 * The one thing policy may do to a canonical outcome is fail a success. It can
 * neither replace a document that already failed nor rescue a failure canonical
 * execution raised — catching that failure and returning normally leaves it
 * exactly as authoritative as letting it propagate.
 */
function reconcileExpansion(
  settlement: DocumentSettlement<DocumentResult>,
  policy: { raised: unknown } | undefined,
): DocumentResult {
  const canonical = settlement.status === "raised" ? settlement.raised : undefined;
  const raised = policy?.raised;

  const durable = fromEach(durabilityFailure, canonical, raised);
  if (durable !== undefined) {
    throw durable;
  }
  const files = fromEach(filesFatalFailure, canonical, raised);
  if (files !== undefined) {
    throw files;
  }

  if (settlement.status === "raised") {
    throw settlement.raised;
  }
  if (settlement.status === "absent") {
    // A chain that threw did not "return without delegating": its own refusal
    // is what went wrong, and it is reported instead of the protocol violation
    // that never happened.
    throw policy === undefined ? settlement.refusal : policy.raised;
  }
  if (settlement.outcome.status === "err") {
    return settlement.outcome;
  }
  if (policy !== undefined) {
    throw policy.raised;
  }
  return settlement.outcome;
}

/** The fatal failure this one carries, if it carries one. */
function fatalOf(error: unknown): Error | undefined {
  return durabilityFailure(error) ?? filesFatalFailure(error);
}

/**
 * The first failure of one kind among these, in the order they happened.
 *
 * The order of the arguments is the order of occurrence, which is what decides
 * within a kind. What comes back is the object the classifier found, never a
 * rebuilt one, because the engine's fences match on identity.
 */
function fromEach<T>(
  classify: (error: unknown) => T | undefined,
  ...failures: readonly unknown[]
): T | undefined {
  for (const failure of failures) {
    if (failure === undefined) {
      continue;
    }
    const found = classify(failure);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/**
 * The one result of a document whose invocation also failed to tear down, or
 * whose own root evaluations did.
 *
 * Every outcome is kept until the scope has closed, and then ranked. A fatal
 * failure is reported by identity from wherever it came — a durability failure
 * first, then a Files infrastructure failure — because the engine's fences
 * match on the exact object. Below that a document that already failed keeps
 * its own failure, and only a success is converted.
 *
 * Within one kind the earliest is the one reported. An evaluation runs only
 * while the document is still live, so its failure precedes whatever the
 * document went on to produce, which in turn precedes the invocation's
 * teardown. That ordering is why an evaluation whose journal stopped
 * describing the run is this execution's outcome even when the document then
 * failed for an ordinary reason of its own: the caller that caught the
 * evaluation failure must not be able to read a main result that looks like
 * the only thing that went wrong.
 */
function reconcile(
  document: Result<Json> | undefined,
  teardown: Error | undefined,
  /** The authoritative failure one of this execution's evaluations raised. */
  evaluation?: Error | undefined,
): Result<Json> {
  const failed = document !== undefined && !document.ok ? document.error : undefined;

  // Kind first, then occurrence *within* that kind — by identity, because the
  // engine's fences match the exact object rather than a rebuilt one.
  const durable = fromEach(durabilityFailure, evaluation, failed, teardown);
  if (durable !== undefined) {
    return Err(durable);
  }
  const files = fromEach(filesFatalFailure, evaluation, failed, teardown);
  if (files !== undefined) {
    return Err(files);
  }

  // Below the classified kinds, occurrence still decides, and an evaluation's
  // failure happened first. Core already classified it as a failure of the
  // *run* rather than a reply worth correcting — a failed teardown, a refused
  // secret policy — and a failure of that standing is not discarded merely
  // because the document went on to fail for an ordinary reason of its own.
  // Returned as the object the caller was handed, never rebuilt.
  if (evaluation !== undefined) {
    return Err(evaluation);
  }
  if (document !== undefined && !document.ok) {
    return document;
  }
  if (teardown !== undefined) {
    return Err(teardown);
  }
  return document ?? Err(new Error("the document execution did not complete"));
}

/**
 * One declared component, read once and held by this execution.
 *
 * Every member is copied here — the factory bound, the arrays copied, the
 * schemas and prose read — because reading one later would be reading it after
 * an installation ran. A host that hands over a declaration and then replaces
 * its factory, its schemas or its prose has replaced nothing: what is admitted,
 * registered and executed is what it declared at the moment the invocation
 * captured it.
 *
 * Shared by the components a host declares to an execution and by the private
 * declarations one declared Markdown component carries, so a member added to
 * one is not silently dropped from the other.
 *
 * The generated use each form is offered for is read through the validator that
 * owns that contract, because it is the one member whose copy is a grant: an
 * identity and an effect decide which implementation a continuation admits, so
 * a reading taken later — or a nested object left live for the factory to be
 * handed — would be a grant this declaration never made. What the validator
 * answers with is what is retained, and what the forms are built from.
 */
function retainedIdentityComponent(component: IdentityComponent): IdentityComponent {
  const name = component.name;
  // Read before the metadata, so the forms the offer is held against are the
  // forms this execution accepts the component in.
  const forms = component.forms === undefined ? undefined : Object.freeze([...component.forms]);
  const generated = admittedGenerated({ name, generated: component.generated, forms });
  return Object.freeze({
    name,
    origin: component.origin,
    props: detachedSchema(component.props),
    ...(component.returns === undefined ? {} : { returns: detachedSchema(component.returns) }),
    ...(component.captures === undefined ? {} : { captures: [...component.captures] }),
    ...(forms === undefined ? {} : { forms }),
    ...(generated === undefined ? {} : { generated }),
    ...documentationOf(component),
    factory: component.factory.bind(component),
  });
}

/**
 * One declaration, read once and held by this execution.
 *
 * Every member is copied here, for the reason the identity components above are
 * copied: a host that hands over a declaration and then rewrites its schema, its
 * forms or its prose from inside `install()` has rewritten nothing.
 *
 * Capture reads the discriminant once and refuses an unknown kind before any
 * other member is read. A known kind is retained with its arm's copied members,
 * so the branch and the retained declaration cannot disagree if a later read
 * would return a different kind.
 */
function retainedDeclaration(declaration: ExecutionDeclaration): ExecutionDeclaration {
  // Read once, before any other member of this value is read, and used for both
  // the branch and the copy. Everything below is a statement *about* one arm or
  // the other, so reading one of those from a value that named neither would be
  // treating it as that arm — and reading the discriminant a second time to
  // write it down would let a value answer one way about which arm it belongs
  // to and another about what this execution retains.
  const kind = declaration.kind;
  if (!isKnownKind(kind)) {
    throw refuseUnknownKind();
  }
  if (kind === "structural") {
    return Object.freeze({
      kind,
      name: declaration.name,
      origin: declaration.origin,
      forms: retainedList(declaration.forms),
      props: detachedSchema(declaration.props),
      syntax: retainedList(declaration.syntax),
      description: declaration.description,
      context: declaration.context,
      parent: declaration.parent,
    });
  }
  return Object.freeze({
    kind,
    name: declaration.name,
    origin: declaration.origin,
    source: declaration.source,
    digest: declaration.digest,
    ...(declaration.forms === undefined ? {} : { forms: Object.freeze([...declaration.forms]) }),
    ...(declaration.props === undefined ? {} : { props: detachedSchema(declaration.props) }),
    ...(declaration.returns === undefined ? {} : { returns: detachedSchema(declaration.returns) }),
    ...(declaration.privates === undefined
      ? {}
      : { privates: Object.freeze([...declaration.privates].map(retainedIdentityComponent)) }),
    ...(declaration.exact === undefined ? {} : { exact: declaration.exact }),
  });
}

/**
 * One declared list, copied — or carried through when it is not a list at all.
 *
 * Capture states what the host stated; it does not decide whether the host
 * stated something usable. A member that is not an array reaches admission as it
 * was written and is refused there as the malformed declaration it is, rather
 * than failing here as whatever the copy happened to throw.
 */
function retainedList<Member>(value: readonly Member[]): readonly Member[] {
  return Array.isArray(value) ? Object.freeze([...value]) : value;
}

/**
 * A schema this execution owns, copied out of the object the host handed over.
 *
 * A schema is the one member of a declaration that is a whole object graph
 * rather than a value, so copying the reference copies nothing: an installation
 * hook — or anything else still holding the caller's object — could reach into
 * it after the capture and change the contract admission compiles, registration
 * publishes and expansion validates every invocation against. The copy is
 * structural, so a `__proto__` key stays an ordinary own property instead of
 * reaching `Object.prototype`'s setter the way an assignment would.
 *
 * A value that will not copy is not a JSON Schema, and refusing here is the
 * first place that can say so.
 */
function detachedSchema<Schema extends PropsSchema | ReturnsSchema>(schema: Schema): Schema {
  return structuredClone(schema);
}

function* invoke(
  options: ExecuteOptions,
  installations: readonly ExecutionInstallation[],
  /** This execution's packaged-asset reader, carried by value from its caller. */
  readAsset: DocumentationReader = packagedAssetReader,
  /**
   * This execution's own detached copy of the root bindings it starts with.
   *
   * Already parsed and name-validated when it arrives here, so nothing below can
   * be the first thing to look at it: the invocation refused an input it could
   * not have before this function was reached.
   */
  initialBindings: Readonly<JsonObject> = NO_INITIAL_BINDINGS,
): Operation<CanonicalInvocation> {
  const owners = installations.flatMap((installation) =>
    installation.secretInputs === undefined ? [] : [installation.secretInputs],
  );
  if (owners.length > 1) {
    throw new Error("Multiple protected-input owners");
  }
  yield* attachInputOwner(owners[0] ?? (yield* createInputOwner()));
  const filesystemFactories = installations.flatMap((installation) => {
    const factory = installation.filesystem;
    return factory === undefined ? [] : [factory.bind(installation)];
  });
  if (filesystemFactories.length > 1) {
    throw new Error("Multiple filesystem owners");
  }
  let filesystem: FilesystemExpansion | undefined;
  let filesystemLive = true;
  yield* ensure(() => {
    filesystemLive = false;
    filesystem = undefined;
  });
  const admissions = Object.freeze(
    installations.flatMap((installation) => [...(installation.admissions ?? [])]),
  );
  // Captured by value at the same moment, and for the same reason: what ends up
  // authoritative is fixed before any installation, middleware or document code
  // exists.
  const preparations = Object.freeze(
    installations.flatMap((installation) => {
      // Read once. A property that answers differently the second time would
      // otherwise let a host be tested for a preparation and then run a
      // different one.
      const prepare = installation.prepare;
      return prepare === undefined ? [] : [prepare];
    }),
  );
  // Read once and frozen for the same reason, and copied entry by entry so the
  // catalog is closed over this run's own values rather than over an array a
  // host still holds.
  const bundles = Object.freeze(
    installations.flatMap((installation) => {
      const bundle = installation.bundle;
      return bundle === undefined
        ? []
        : [
            Object.freeze({
              components: Object.freeze(
                [...bundle.components].map((component) =>
                  Object.freeze({
                    name: component.name,
                    path: component.path,
                    sourceHash: component.sourceHash,
                    content: component.content,
                  }),
                ),
              ),
            }),
          ];
    }),
  );

  const terminalPassages = Object.freeze(
    installations.flatMap((installation) => {
      const observer = installation.terminalPassages;
      const live = observer?.live;
      const settled = observer?.settled;
      return live === undefined && settled === undefined
        ? []
        : [
            Object.freeze({
              ...(live === undefined ? {} : { live: live.bind(observer) }),
              ...(settled === undefined ? {} : { settled: settled.bind(observer) }),
            }),
          ];
    }),
  );

  // Read once and frozen, like the preparations above, and published before any
  // installation runs: a property that answered differently the second time
  // would otherwise let a host be tested for one receiver and deliver to
  // another.
  const harnessInstallers = Object.freeze(
    installations.flatMap((installation) => {
      const testHarness = installation.testHarness;
      return testHarness === undefined ? [] : [testHarness];
    }),
  );
  yield* provideTestHarnessInstallers(harnessInstallers);

  // Read once and copied entry by entry, before any installation runs and for
  // the same reason as the rest: what may name durable work in this execution
  // is settled before anything can observe it, and the execution closes over
  // its own values rather than over an array a host still holds.
  const observations = new Map<IdentityComponent, ComponentInvocationHooks>();
  const identityComponents = Object.freeze(
    installations.flatMap((installation) => {
      const container = installation.componentInvocations;
      const before = container?.before;
      const after = container?.after;
      const hooks =
        container === undefined
          ? undefined
          : Object.freeze({
              ...(before === undefined ? {} : { before: before.bind(container) }),
              ...(after === undefined ? {} : { after: after.bind(container) }),
            });
      return [...(installation.components ?? [])].map((input) => {
        const component = retainedIdentityComponent(input);
        if (hooks !== undefined) {
          observations.set(component, hooks);
        }
        return component;
      });
    }),
  );

  // Read once and copied entry by entry, before any installation runs and for
  // the reason the rest are: what a declared name means here is settled before
  // anything can observe it, and the execution closes over its own values
  // rather than over an array a host still holds.
  // Kept as the installations rather than as one flat list, because two facts
  // are about the installation and not about any declaration: which structural
  // constructs belong to one pair, and which handler expands them.
  const installed = Object.freeze(
    installations.map((installation) => {
      // Read once, like the preparation and the harness installer above. A
      // property that answered differently the second time would otherwise let
      // a host be tested for one handler and have another called.
      const expand = installation.expand;
      const bound: ExpansionHandler | undefined =
        expand === undefined ? undefined : expand.bind(installation);
      return Object.freeze({
        declarations: Object.freeze(
          [...(installation.declarations ?? [])].map(retainedDeclaration),
        ),
        ...(bound === undefined ? {} : { expand: bound }),
      });
    }),
  );

  // What each installation will actually be asked to do, read once and in
  // order, before the first of them runs. Both members are read here for the
  // reason everything else on the installation is: a property that answered
  // differently the second time would let a host be tested for one provider and
  // install another, and a provider installer added from inside an earlier
  // `install()` would be one nothing captured.
  const installers = Object.freeze(
    installations.map((installation) =>
      Object.freeze({
        providers: Object.freeze(
          [...(installation.componentAnswers ?? [])].map((provider) =>
            Object.freeze({ origin: provider.origin, install: provider.install.bind(provider) }),
          ),
        ),
        install: installation.install?.bind(installation),
      }),
    ),
  );

  // The lifetime every captured generated implementation is held to, opened
  // and armed before a single `install()` runs — so what a capture retains is
  // revoked however the execution ends, including when it is halted partway
  // through assembly. A fragment body, a handler or a retained callback that
  // reaches one afterwards refuses rather than acting on a filesystem the run
  // no longer holds a transaction for.
  const lifetime = evaluationLifetime();
  yield* ensure(function* () {
    lifetime.revoke();
  });

  // The one owner of every answer this execution produces or a provider
  // identifies. Constructed inactive, and activated only after its teardown is
  // registered: a claim recorded in between would be a claim with nothing behind
  // it to revoke.
  const canonicalImports = new CanonicalImports();
  yield* ensure(function* () {
    canonicalImports.revoke();
  });
  canonicalImports.activate();

  // The host's live dependencies, established here: after everything trusted
  // has been copied and its revocation armed, so initialization cannot reach
  // back and change what is already authoritative, and before the installation
  // callbacks and documentation capture below, so what it establishes is there
  // for all of them. In this scope, which the owner task holds — so what a
  // layer acquires is torn down with this execution and joined before it
  // settles, and a failure here reaches no policy, no root import and no body.
  yield* Execution.operations.init();
  if (filesystemFactories[0] !== undefined) {
    let accepting = true;
    let delivered: FilesystemHost | undefined;
    try {
      yield* filesystemFactories[0]((host) => {
        if (!accepting || delivered !== undefined || !filesystemLive) {
          throw new Error("Invalid filesystem delivery");
        }
        delivered = host;
      });
    } finally {
      accepting = false;
    }
    if (delivered === undefined) {
      throw new Error("Filesystem owner supplied no host");
    }
    const selected = delivered;
    const prepare = selected.prepareDirectory.bind(selected);
    const read = selected.read.bind(selected);
    const ensure = selected.ensure.bind(selected);
    const host = Object.freeze<FilesystemHost>({
      root: Object.freeze({ ...selected.root }),
      prepareDirectory(authored, enclosing) {
        if (!filesystemLive) {
          throw new Error("Filesystem owner has closed");
        }
        return prepare(authored, enclosing);
      },
      *read(authored, request) {
        if (!filesystemLive) {
          throw new Error("Filesystem owner has closed");
        }
        return yield* read(authored, request);
      },
      *ensure(authored, request) {
        if (!filesystemLive) {
          throw new Error("Filesystem owner has closed");
        }
        return yield* ensure(authored, request);
      },
    });
    filesystem = Object.freeze({ host, frame: host.root });
  }

  // Each provider installer first, then that installation's ordinary `install`,
  // in the order the installations were captured. A provider registers
  // middleware through its registrar, and each invocation states what it is
  // returning through a fresh request fixed to the provider's origin.
  for (const { providers, install } of installers) {
    for (const { origin, install: installProvider } of providers) {
      yield* installProvider(componentAnswerRegistrar(canonicalImports.provider(origin)));
    }
    if (install !== undefined) {
      yield* install();
    }
  }

  // The documentation this execution's packages contributed, collected once
  // here and snapshotted by value.
  //
  // Asked *after* the trusted host's bootstrap, because that is where a package
  // installs its registrations and its documentation together, and *before* the
  // root import and every element below it, because what a document is told
  // about a component must not be something the document arranged. Middleware
  // installed later composes into a chain nothing reads again.
  const documentation = yield* capturedDocumentation(readAsset);

  const issued = issueExecution(options);

  // The terminal for this invocation and no other.
  //
  // A stable Api *name* shares the middleware context, so every public handler
  // installed anywhere — including through another loaded copy's descriptor —
  // composes around this call exactly as it composes around the public
  // descriptor's. What a name does not share is the default handler: each
  // `createApi()` instance owns its own, and this one is closed over this
  // invocation. So the public chain terminates in a continuation no middleware
  // can reach, replace, or reorder, and a request another invocation issued is
  // refused here rather than settling somebody else's execution.
  const invocationExecution = createApi<{
    execute(request: ExecutionRequest): Operation<void>;
  }>("Execution", {
    // deno-lint-ignore require-yield
    *execute(request: ExecutionRequest): Operation<void> {
      issued.consume(request);
    },
  });

  // Canonical component resolution and the host's generated selection, both
  // established here: after initialization and the captured installation
  // callbacks have assembled the host, and before the public policy below. A
  // policy that replaces a registration, imports a different body or supplies a
  // broader selection afterwards changes neither the vocabulary nor the
  // implementations this retained.
  const assembly = yield* assembleComponents(
    options,
    bundles,
    identityComponents,
    observations,
    installed,
    documentation,
    canonicalImports,
    lifetime,
    yield* useComponentModules(),
  );

  // Whatever a handler returns is not an execution, so it is not read.
  yield* invocationExecution.operations.execute(issued.request);

  return yield* executeDocument(
    issued.settle(),
    assembly,
    admissions,
    issued.completions(),
    preparations,
    initialBindings,
    filesystem,
    terminalPassages,
  );
}

/**
 * What one invocation may be watched by, and nothing more.
 *
 * Non-authoritative by construction: the callback takes no arguments, returns
 * nothing, and is read at exactly one point. Nothing here can change what an
 * execution does, what it settles to, or how it is torn down.
 *
 * The record is the caller's; what the invocation keeps is the function it held
 * at the moment the invocation started.
 */
export interface InvocationObservers {
  /** Called once a consumer of the returned handle has become cancellable. */
  observed?: () => void;
}

/**
 * The ordinary entrypoint: one execution, nothing installed around it.
 *
 * What comes back is the document handle alone. The bound root evaluator stays
 * in the private invocation result, so this object has no evaluator to find —
 * by name or through its prototype — rather than one a narrower annotation
 * merely declines to mention.
 */
export function* execute(options: ExecuteOptions): Operation<DocumentExecution> {
  return (yield* runInvocation(options, [])).execution;
}

/**
 * The same invocation, watched.
 *
 * Package-internal and test-only: neither `@executablemd/core` nor
 * `@executablemd/core/host` exports it, and the observers it takes belong to
 * this call alone rather than to a slot every execution shares.
 */
export function* executeObserved(
  options: ExecuteOptions,
  installations: readonly ExecutionInstallation[],
  observers: InvocationObservers,
): Operation<DocumentExecution> {
  // The callback is read here, once, and passed on as a value. What the caller
  // does to its own record afterwards is its own business.
  return (yield* runInvocation(
    options,
    [...installations],
    packagedAssetReader,
    observers.observed,
  )).execution;
}

/**
 * What a trusted host initializes one execution's root environment with.
 *
 * Invocation input, and only that. It is not an `ExecutionInstallation`, a
 * Context, a component, a middleware answer, a document prop or a durable
 * record, because each of those is something a running document can name, reach
 * or be asked about — and what an earlier execution retained is none of a
 * document's business to discover. It crosses once, as the third argument of one
 * call, and nothing published anywhere describes it afterwards.
 *
 * The REPL supplies the root JSON values its earlier entries durably published,
 * so a later entry starts from them. That is the whole purpose: ordinary
 * `execute()` has no predecessor, and takes no such input.
 */
export interface ExecutionInitialization {
  /**
   * The bare root bindings this execution starts with.
   *
   * Parsed, name-validated and recursively copied before any installation or
   * document code runs, so what the execution reads is its own graph rather than
   * the caller's. Inside the run they are ordinary durable values: a document
   * that inherits a list and appends to it is doing what any block does to any
   * binding. They behave like values authored before the document, so an
   * ordinary export of the same name replaces one through the rules that replace
   * any other binding.
   *
   * `props` is not one of them. Each execution's props namespace is the one its
   * own root validated, so a record carrying that name is refused rather than
   * installed over the namespace or quietly dropped.
   */
  readonly initialBindings?: Readonly<Record<string, Json>>;
}

/**
 * Nothing retained.
 *
 * Frozen because it is *shared* — every ordinary run reads this one object — and
 * for no other reason. A record a host actually supplies is copied and left
 * mutable; this one has no members to mutate.
 */
const NO_INITIAL_BINDINGS: Readonly<JsonObject> = Object.freeze({});

/** The root namespace an execution's own validated props owns, and keeps. */
const ROOT_PROPS_BINDING = "props";

/**
 * Core's own copy of one execution's initial root bindings.
 *
 * Parsed rather than read in place, and parsed *whole*: `parseJsonObject` walks
 * every member once and builds a new graph, so a function, a non-finite number,
 * a class instance, a cycle or a sparse hole is refused here instead of
 * reaching an eval block as something that is not JSON. That copy is what makes
 * a caller's later mutation of its own object graph invisible to this run, and
 * it is the whole of the isolation: nothing is frozen, because a durable eval
 * value is ordinary mutable data and an execution handed a frozen graph could
 * not do to an inherited value what it can do to any other binding.
 *
 * Every name is checked against the same parser an authored binding is checked
 * against, here and not later. An unbindable name reaches the generated preamble
 * otherwise, and fails there as whatever that happens to be — a syntax error
 * about somebody's document, naming nothing about the record that caused it.
 *
 * Refusing is a throw rather than a `Result`, because this is the earliest
 * point in an invocation: nothing is installed, no document exists, and there is
 * no handle to carry an outcome on.
 */
function initialRootBindings(
  initialization: ExecutionInitialization | undefined,
): Readonly<JsonObject> {
  // Read once. A property that answered differently the second time would let a
  // host be inspected for one record and run with another.
  const supplied = initialization?.initialBindings;
  if (supplied === undefined) {
    return NO_INITIAL_BINDINGS;
  }
  const copied = parseJsonObject(supplied);
  for (const name of Object.keys(copied)) {
    if (name === ROOT_PROPS_BINDING) {
      throw new Error(
        "an initial root binding may not be named `props`. Each execution's props namespace is " +
          "the one its own root validated, so a retained value of that name is not something a " +
          "later execution inherits.",
      );
    }
    const binding = validateBindingName(name);
    if (!binding.ok) {
      throw new Error(`an initial root binding name ${binding.error.message}`);
    }
  }
  return copied;
}

/**
 * The trusted-host entrypoint.
 *
 * Reached through `@executablemd/core/host`, because attaching an admission is
 * infrastructure rather than authoring: the value crosses as a function the
 * host holds and passes, so a separately loaded host package composes by
 * handing its closure over rather than by agreeing on a name.
 */
export function* executeInstalled(
  options: ExecuteOptions,
  installations: readonly ExecutionInstallation[],
  initialization?: ExecutionInitialization,
): Operation<HostExecution> {
  const invoked = yield* runInvocation(
    options,
    [...installations],
    packagedAssetReader,
    undefined,
    initialization,
  );
  const disclosure = createApi<Pick<ExecutionApi, "disclose">>("Execution", {
    *disclose(data): Operation<Result<JsonObject>> {
      return Ok(data);
    },
  });
  const { execution } = invoked;
  const clearDisclosure = invoked.computed.disclose;
  // Assembled here, at the trusted boundary, and nowhere else. The document
  // handle this delegates to is the authoritative one: the consumer's own
  // `ensure` is registered in the consumer's scope exactly as before, so
  // halting a consumer still takes the invocation down with it.
  return {
    output: execution.output,
    *[Symbol.iterator]() {
      return yield* execution;
    },
    evaluateGeneratedXmdRoot: invoked.evaluateGeneratedXmdRoot,
    bindings: invoked.computed.read,
    disclose(data) {
      return clearDisclosure(data, disclosure.operations.disclose);
    },
    stop: invoked.stop,
  };
}

/**
 * One execution whose packaged-asset reads go through `read`.
 *
 * Core's own evidence seam, exported from this module and from neither `mod.ts`
 * nor `host.ts`, so it is not part of the package's surface. It *builds a new
 * execution* around the reader rather than changing anything an existing one
 * holds — so importing it from a repository component, an installed package or
 * a document's own code cannot reach the current execution's reader, and two
 * executions in one process are unaffected by each other.
 *
 * It exists because cancelling *inside documentation-index construction* is a
 * different cancellation boundary from cancelling inside symbol discovery, and
 * there is no other point in that operation a test can stand at.
 */
export function* executeReadingAssetsWith(
  options: ExecuteOptions,
  installations: readonly ExecutionInstallation[],
  readAsset: DocumentationReader,
): Operation<DocumentExecution> {
  return (yield* runInvocation(options, [...installations], readAsset)).execution;
}

/**
 * Apply every additive completion policy, in registration order.
 *
 * Additive means one direction only: the first policy that reports a failure
 * turns a success into that failure, and nothing after it can turn a failure
 * back into a success or replace it with a different one.
 */
function settleCompletion(
  result: Result<Json>,
  completions: readonly CompletionFailure[],
): Result<Json> {
  let settled = result;
  for (const completion of completions) {
    if (!settled.ok) {
      return settled;
    }
    const failure = completion();
    if (failure !== undefined) {
      settled = Err(failure);
    }
  }
  return settled;
}
