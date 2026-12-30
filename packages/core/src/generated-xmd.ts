import type { FilesystemExpansion } from "./filesystem-placement.ts";
/**
 * Evaluating XMD an Agent generated, under a constrained allowlist
 * (specs/executable-mdx-spec.md §5.3.2).
 *
 * An Agent proposes work by returning a fragment of Executable Markdown. That
 * fragment is untrusted input: it carries data, never authorization. So a
 * trusted host — never a document, a component, or a middleware package — hands
 * this evaluator the candidate source together with the selection it may run
 * under, and that selection is captured before the fragment exists.
 *
 * ## Nothing happens before the whole fragment has been read
 *
 * The complete source is parsed and walked inside the durable admission itself,
 * before the first effect. A fragment whose second element is an executable
 * block performs nothing at all, however safe its first element was — which is
 * the difference between an allowlist and a filter that runs while the document
 * does.
 *
 * What is refused is a construct *class*: executable code blocks, expression
 * props, interpolation that reads a binding, a result binding, and a component
 * or form the host did not select. The record and the diagnostic name the class
 * and nothing else. Generated source is exactly the text a refusal must not
 * echo, which is why a refusal is *returned* by the admission rather than
 * thrown out of it: a thrown one is serialized into the journal with its
 * message and its stack.
 *
 * The line is admission. Before it, nothing of the candidate is retained, so a
 * refusal carries none of it. After it the exact source is retained on purpose,
 * so an ordinary expansion diagnostic quoting the fragment discloses nothing
 * the journal does not already hold.
 *
 * ## A name is not an identity
 *
 * The host admits pinned identities: the exact definition each admitted name
 * runs. Resolution never consults `includes`, a registration, or the
 * component bundle, so a repository `Fetch.md` — or any same-name file
 * beside the checkout — answers nothing here. `Component.importComponent`
 * middleware still composes around every import and may observe or refuse one;
 * it cannot answer one, because canonical core issues a witness for the answer
 * it produced and verifies it at the call site.
 *
 * ## Nor is a name a form
 *
 * The host states its identities in two tables — `read` and `write` — and the
 * caller selects which of them this fragment draws on. Each entry carries the
 * spellings it is admitted for, because a component whose two spellings do
 * different things is two identities: `<File />` reads and `<File>…</File>`
 * writes, so one name holds two entries and how the element was written chooses
 * between them. That choice is made in preflight, from the scan, before the
 * first effect — not inside the component after earlier elements have already
 * run, and never by whichever entry the host happened to list first.
 *
 * Each component keeps its ordinary binding and output behavior. A read
 * written without `as` renders what it ordinarily renders and one written with
 * `as` binds inside the fragment; nothing is copied into a separate result.
 *
 * The form holds where the component runs, too. `<File>` learns which spelling
 * it is from the invocation the engine issued (executable-mdx-spec §5.6), and
 * so does this: every admitted invocation is checked against that same fact
 * before the component runs, and refused when it is not the form its identity
 * was chosen for. Nothing a handler answers reaches either read, so an admitted
 * reading `<File />` cannot be turned into a write, or an admitted writing
 * `<File>…</File>` into a read, however many times something is asked.
 *
 * ## A resumed run is held to the selection it was admitted under
 *
 * Durable replay matches an effect by its type and name; what a description
 * carries is stored, never compared. So the retained admission carries the
 * normalized policy in its **result** as well as in the event input, and a
 * continuation checks that retained policy against the one this run states
 * before a single generated component is invoked or a single effect is
 * performed. Every term compares whole and exactly: a changed class selection,
 * a changed identity behind the same name, and a changed admitted form are
 * each refused there. Only the tables the selection reached take part, so a
 * write table a read-only admission never drew on may move without
 * invalidating it.
 *
 * What is deliberately absent is everything live. Which destination an admitted
 * `<Fetch />` may reach, and what timeout it resolves, are decided where the
 * request is performed — by the effective `Permissions` and `Config` of the
 * scope that performs it — so a continuation held to a retained copy of either
 * would refuse a run whose configuration legitimately moved.
 *
 * That is also why the walk lives inside the admission's live executor. A
 * continuation restores what was admitted without consulting the current source
 * at all, so what expands is the fragment this run admitted rather than
 * whatever a later caller happens to be holding.
 *
 * ## What the run keeps
 *
 * One ordinary durable event records the decision. An admission carries the
 * exact source, the identity and form of each element the fragment named, and
 * the normalized policy; a refusal carries the construct class and nothing
 * else. Either way it commits before the first generated effect, and the
 * effects themselves are retained by their own durable records — `fetch` for
 * `<Fetch>`, the Workspace file effect for `<File>` — so a replay restores both
 * without asking anyone anything a second time.
 *
 * An identity in that record is the URL the declaration that owns the
 * implementation offers that spelling under — `https://executable.md/components/file/read`
 * for `<File />` and `.../file/write` for `<File>…</File>` — retained beside
 * what kind of thing answered for the name and which effect table admitted it.
 * One component, one definition, one identity per form, all of them stated
 * where the implementation is. A record written by an earlier build holds a
 * shape this one does not have, and is refused as unreadable history before any
 * generated work rather than read as whichever current shape it most resembles.
 */

import { createDurableOperation } from "@executablemd/durable-streams";
import type { Json as DurableJson } from "@executablemd/durable-streams";
import { ensure, Err, Ok, scoped } from "effection";
import type { Operation, Result } from "effection";

import { ExecutionDeclarationCatalog } from "./execution-declarations.ts";
import { Component } from "./component-api.ts";
import {
  documentationFailure,
  durabilityFailure,
  ErrorMode,
  filesFatalFailure,
  firstCause,
} from "./errors.ts";
import { CanonicalImports, retain } from "./components/component-resolution.ts";
import type { ComponentResolution, ImportedDefinition } from "./components/component-resolution.ts";
import { isComponentName } from "./components/registration.ts";
import { CORE_ORIGIN, CORE_REGISTRY, formElementDefinition } from "./components/registry.ts";
import {
  FORM_ELEMENTS,
  formElementViolation,
  formField,
  isFormField,
  isFormItem,
} from "./components/FormFields.ts";
import {
  fieldsImplementation,
  markFieldsImplementation,
} from "./components/form-implementation.ts";
import { ParseSchemaError } from "./components/parse-schema.ts";
import { formSchema } from "./elicit-form.ts";
import type { FormField } from "./elicit-form.ts";
import { PropValidationError, validateProps } from "./validate.ts";
import { fixedFilesystemDefinition } from "./components/fixed-filesystem.ts";
import { admitGeneratedForms, isGeneratedIdentity } from "./components/generated-metadata.ts";
import type { GeneratedForms } from "./components/generated-metadata.ts";
import { acceptedForms, formsRefusal } from "./invocation-forms.ts";
import { createBlockCounter, expandBody, expandSegmentsWithin } from "./expand.ts";
import type { ExecutionEnvironment } from "./execution-environment.ts";
import { propsEnvironment } from "./eval-env.ts";
import { liveEnvironment } from "./live-env.ts";
import { extendPath } from "./expansion.ts";
import { isJsonObject, parseJson } from "./json.ts";
import { markGeneratedRequestRefusal } from "./generated-request-refusal.ts";
import { GeneratedDataExpressions, validateDataExpression } from "./generated-expressions.ts";
import { capturedBinding } from "./invocation-rules.ts";
import { renderSegments } from "./render.ts";
import { scanSegments, type UnfinishedConstruct } from "./scanner.ts";
import { readsBinding } from "./generated-interpolation.ts";
import { SourceOwner, sourceOwnerDescription } from "./source-owner.ts";
import { RESERVED_STRUCTURAL, STRUCTURAL_DECLARATIONS, engineSyntaxEntry } from "./structural.ts";
import type { EngineSyntaxEntry } from "./inspect.ts";
// The ordinary source rules, read rather than reimplemented: a construct means
// one thing whether a person wrote it or an Agent did.
import { InvocationTeardownError } from "./invocation.ts";
import { SecretDetectedError, SecretScannerError } from "./secrets/findings.ts";
import { admittedSymbols } from "./syntax-admitted.ts";
import type { CapturedEntry } from "./evaluation-profile.ts";
import { bodyHasOutput, outputPropsViolation } from "./body-structure.ts";
import {
  allStructure,
  answersViolations,
  answerViolations,
  breakViolations,
  eachCaptureBinding,
  eachItemBinding,
  eachViolations,
  ifConditionViolation,
  ifPropsViolation,
  ifStructure,
  tryStructure,
  isBlankText,
  letBindingName,
  letViolations,
  loopStatesBound,
  loopViolations,
  printErrorsViolations,
  switchStructure,
} from "./structural-rules.ts";
import type { StructuralViolation } from "./structural-rules.ts";
import { installFormSyntax, invocationForm } from "./invocation-identity.ts";
import type { FormSyntax, ComponentRouting } from "./invocation-identity.ts";
import type { ComponentInvocation } from "./invocation-identity.ts";
import type { SyntaxReference } from "./syntax-reference.ts";
import { useNarrowedSyntax } from "./syntax-api.ts";
import type {
  ComponentElement,
  FunctionComponent,
  FunctionComponentDefinition,
  Json,
  JsonObject,
  PropsSchema,
  Segment,
  SourcePosition,
} from "./types.ts";

/** A generated fragment this evaluator will not run, or an import it refuses. */
export class GeneratedXmdError extends Error {
  override name = "GeneratedXmdError";
}

/** The construct classes a fragment can be refused for. */
type Construct =
  | "block"
  | "expression"
  | "interpolation"
  | "binding"
  | "component"
  | "content"
  | "form"
  | "construct"
  | "structure"
  | "unclosed-output";

/**
 * The fixed diagnostics.
 *
 * Each names one construct class. None of them interpolates the source, a
 * component name, a URL, a header, or anything else the fragment carried: the
 * candidate is untrusted text, and a refusal is not a reason to publish it.
 */
const CONSTRUCT: Record<Construct, string> = {
  "unclosed-output":
    "The response ended before Output closed. Resend the answer with an explicit </Output>.",
  block: "a generated fragment carries an executable code block, which it may not.",
  expression:
    "a generated fragment states an expression prop that is not declarative data over its own " +
    "bindings.",
  interpolation: "a generated fragment reads a binding through interpolation, which it may not.",
  binding: "a generated fragment binds a result with an `as` that is not a binding name.",
  component: "a generated fragment names a component this host did not admit.",
  content:
    "a generated fragment gives content to a component this host admitted only in its " +
    "self-closing form.",
  form:
    "a generated fragment writes self-closing a component this host admitted only in its " +
    "paired form.",
  construct: "a generated fragment carries a construct this evaluator does not admit.",
  // Distinct from `component`, because the two refuse different things. A
  // structural construct is language rather than an admission: writing one badly,
  // or writing one where the generated root supplies no context for it, refuses
  // the request's own source — not a statement that the host withheld
  // something.
  structure:
    "a generated fragment writes a structural construct the language does not allow where it " +
    "was written.",
};

/**
 * What a resumed run is refused with when its selection moved.
 *
 * Fixed, like every other diagnostic here, and deliberately naming nothing it
 * compared: which name, identity or form changed is exactly the material a
 * refusal must not publish.
 */
const CEILING =
  "a generated fragment was admitted under a selection this run no longer states. A retained " +
  "admission resumes only under the exact effect classes, identities and forms it was admitted " +
  "with.";

const UNREADABLE = "the retained generated-XMD admission record cannot be read as one.";

/**
 * What a resumed run is refused with when the text it now offers is not the
 * text that was admitted.
 *
 * The admission is a decision about one exact fragment. Expanding the retained
 * copy while the caller holds a different one would run something nobody
 * admitted *this* run for — the earlier behavior, which silently preferred the
 * retained text and let a changed candidate pass unnoticed. Naming neither
 * fragment, because both are generated text.
 */
const STALE_TEXT =
  "a generated fragment was admitted for text this run no longer offers. A retained admission " +
  "resumes only for the exact text it was made about.";

/**
 * What an admitted invocation is refused with when its form is not the one its
 * identity was admitted for.
 *
 * Preflight decides the form from the scan and this reads the engine's own
 * account of the same element, so the two agree for every invocation the engine
 * made. What they do not agree about is an invocation something built rather
 * than received — which is the case this refuses, before the component runs and
 * therefore before any provider is reached. Fixed, and naming nothing the
 * fragment carried.
 */
const SHAPE =
  "a generated element was admitted for one form and invoked as another. An admitted identity " +
  "runs the form the element was written as, which is read from the invocation the engine " +
  "issued rather than from anything composed around it.";

/** How an import that did not come from canonical execution is refused. */
const WITNESS = {
  unissued:
    "Component.importComponent middleware answered a generated import with a definition " +
    "canonical execution did not produce. A handler may observe, delegate or refuse a " +
    "generated import; only canonical execution answers one.",
  "another-name":
    "Component.importComponent middleware answered a generated import with the definition " +
    "canonical execution produced for another component.",
  changed:
    "Component.importComponent middleware changed the definition canonical execution produced " +
    "for a generated import before it was invoked.",
} as const;

/**
 * One construct class the walk refused.
 *
 * Module-private and never published: the durable executor turns it into a
 * record, and the caller turns that record back into a `GeneratedXmdError`.
 */
class Refusal extends Error {
  override name = "GeneratedRefusal";
  readonly construct: Construct;

  constructor(construct: Construct) {
    super(construct);
    this.construct = construct;
  }
}

/**
 * The effect classes a host table is divided into.
 *
 * A class is what the caller selects, and the host table beneath the label is
 * what the selection resolves to. `read` observes and returns a value; `write`
 * mutates the run's own Workspace and returns nothing the result collects.
 */
export type GeneratedEffectClass = "read" | "write";

/**
 * Whether canonical core supplies the body behind an admitted name, or the
 * ordinary import chain answered for it.
 *
 * Retained beside the identity, because the two are different grants even under
 * one URL: the first cannot be composed around and the second was resolved
 * through middleware, so a record that confused them would compare a fragment's
 * admission equal to an admission it never had.
 */
export type GeneratedImplementation = "capability" | "component-answer";

/** The two ways a host can say what is behind an admitted name. */
const IMPLEMENTATIONS: readonly GeneratedImplementation[] = ["capability", "component-answer"];

/**
 * Whether the row this run states is the one a retained row was admitted under.
 *
 * Member by member: the URL the spelling runs under, the spelling itself, what
 * kind of thing answered for the name, and which effect table admitted it. A
 * changed URL, a form added, an implementation resolved another way and a read
 * moved into the write table are each a different grant.
 */
function sameRow(retained: RetainedEntry, current: RetainedEntry): boolean {
  return (
    retained.name === current.name &&
    retained.form === current.form &&
    retained.identity === current.identity &&
    retained.kind === current.kind &&
    retained.effect === current.effect
  );
}

/**
 * The authored forms one pinned identity runs in.
 *
 * A component whose two spellings do different things has two identities, so
 * the form travels with the identity rather than being decided inside the
 * component. `either` is one identity that does the same thing both ways.
 */
export type GeneratedComponentForm = "self-closing" | "paired" | "either";

/** The two forms an element is actually written in. */
type AuthoredForm = "self-closing" | "paired";

/** Canonical order, everywhere a class or a form is compared or retained. */
const EFFECT_CLASSES: readonly GeneratedEffectClass[] = ["read", "write"];
const AUTHORED_FORMS: readonly AuthoredForm[] = ["self-closing", "paired"];

function authoredForms(form: GeneratedComponentForm): readonly AuthoredForm[] {
  return form === "either" ? AUTHORED_FORMS : [form];
}

/**
 * One observation component a generated fragment may name, and the exact
 * definition that name runs.
 *
 * There is no identity beside the definition. Which URL each admitted spelling
 * runs under, and whether that spelling observes or mutates, is declared by
 * whoever owns the implementation and travels on the definition — so a host
 * admits a name and never describes what admitting it grants. A continuation is
 * compared against those URLs, so changing the definition behind a name means
 * changing what its owner declares.
 */
export interface GeneratedObservation {
  readonly name: string;
  readonly definition: FunctionComponentDefinition;
  /**
   * Whether canonical core supplies this body or the import chain answered for
   * it. Omitted is core's own operation, which is what a pinned entry is.
   */
  readonly kind?: GeneratedImplementation;
  /**
   * The form dispatcher underneath this entry's implementation, when the
   * definition wraps one.
   *
   * A host whose admitted definition is core's own guard around somebody else's
   * implementation still has to say which function decides the authored form,
   * because a selection reads that off the definition it was handed. Absent is
   * the ordinary case: the definition's own `fn` is the dispatcher.
   */
  readonly dispatch?: unknown;
  /**
   * Whether only the self-closing form of this name is admitted.
   *
   * A component whose two forms do different things offers each of them its own
   * identity and effect, and a host admitting one of them is not admitting the
   * other. `<File>` is the case that matters: `hasContent()` is exactly
   * `!selfClosing`, so the paired form writes. The constraint therefore travels
   * with the entry and is decided in preflight, before the first effect — not
   * checked inside the component after earlier elements have already run.
   */
  readonly selfClosing?: boolean;
  /** Whether the host presents fields written in this entry's paired content. */
  readonly fields?: true;
}

/**
 * Core's `<Json />`, as the composition table retains it.
 *
 * Json is trusted composition rather than an effect: there is no operation
 * behind it to grant, so it carries no read or write form for an owner to
 * offer. The identity is core's own, stated here because this is the one place
 * that admits it.
 */
export const JSON_COMPOSITION_IDENTITY = "https://executable.md/components/json";

/**
 * Core's own `<Fetch>`, as the evaluator admits it.
 *
 * Core's default definition, taken from the registry every execution and every
 * inspection resolves through — not the name `Fetch`, which a repository file
 * may also take. There is no request inventory beside it: which destination,
 * method and headers an admitted read may actually reach is a live question,
 * asked of the transformed request immediately before transport by whichever
 * `Permissions` restriction the host installed in the owner that performs the
 * work.
 */
export function pinnedFetch(): GeneratedObservation {
  const definition = CORE_REGISTRY.get("Fetch")?.default?.definition;
  if (definition === undefined || definition.kind !== "function") {
    throw new GeneratedXmdError("core supplies no Fetch component to admit.");
  }
  return { name: "Fetch", definition };
}

/**
 * The pinned core `<File>` identity, constrained to its read form.
 *
 * Core's own fixed definition, and only its self-closing spelling. `<File>`
 * reads when it has no content and writes when it has some, so admitting the
 * unconstrained definition would admit a write — which is why this constructor
 * exists rather than a caller reaching for the definition itself and hoping.
 * The identity the admission retains is the one core's declaration offers that
 * spelling under, so a run that later admitted the paired form would be stating
 * a different policy and a retained admission would refuse it.
 *
 * An admitted read invokes the ordinary `<File>` component and therefore the
 * installed Files provider, whichever one this execution
 * runs under. There is no second filesystem path here.
 */
export function pinnedFileRead(): GeneratedObservation {
  const definition = fixedFilesystemDefinition("File");
  if (definition === undefined) {
    throw new GeneratedXmdError("core supplies no File component to admit.");
  }
  return { name: "File", definition, selfClosing: true };
}

/**
 * One component the trusted composition table admits, and its identity.
 *
 * Composition is core's own and performs nothing, so it is the one admitted
 * thing whose identity is not read off an owner's generated metadata: a pure
 * component offers no read or write form for an owner to declare.
 */
export interface CompositionEntry {
  readonly name: string;
  readonly identity: string;
  readonly definition: FunctionComponentDefinition;
}

/**
 * Core's `<Json />`, admitted as trusted composition rather than as an effect.
 *
 * It is the one component every generated fragment may write whatever `allow`
 * selects, because rendering a value it already holds performs nothing: there
 * is no operation behind it to grant, so admitting it widens no permission. The
 * exact core definition, so a same-name replacement anywhere reaches nothing
 * here — purity is a property of this entry, never inferred from a name.
 *
 * Self-closing alone. `<Json>` refuses content of its own, and the composition
 * table admits that spelling rather than both, so the refusal is in preflight
 * rather than inside the component after earlier elements have run.
 */
export function pinnedJson(): CompositionEntry {
  const definition = CORE_REGISTRY.get("Json")?.default?.definition;
  if (definition === undefined || definition.kind !== "function") {
    throw new GeneratedXmdError("core supplies no Json component to admit.");
  }
  return { name: "Json", identity: JSON_COMPOSITION_IDENTITY, definition };
}

/**
 * The always-on trusted composition table.
 *
 * Core's own, and not a ceiling a host states: a host cannot remove Json from a
 * fragment's vocabulary by omitting it, and cannot add an effect to the table
 * by naming one. A trusted host that wants another pure component states its
 * exact definition, which is a different act from this one.
 */
export function coreComposition(): readonly CompositionEntry[] {
  return [pinnedJson()];
}

/**
 * One host-registered function observation component, by the exact definition
 * the host holds.
 *
 * The definition states what each of its spellings is offered as, so there is
 * nothing for the host to say about identity here.
 */
export function pinnedComponent(
  name: string,
  definition: FunctionComponentDefinition,
  kind?: GeneratedImplementation,
): GeneratedObservation {
  return { name, definition, ...(kind === undefined ? {} : { kind }) };
}

/**
 * One mutation component a generated fragment may name, and the exact
 * definition that name runs.
 *
 * The same shape a read entry has, with one difference that is the whole point:
 * `form` is required. A mutation is admitted for the spelling that mutates and
 * for no other, so `<File>` paired and `<File />` self-closing are two entries
 * under one name — and which one an element gets is decided in preflight, from
 * how the element was written, rather than by whichever entry the host listed
 * first.
 *
 * A mutation contributes nothing to the evaluator's result. What it did is
 * retained by its own ordinary durable effect, which is the authoritative
 * account of it.
 */
export interface GeneratedMutation {
  readonly name: string;
  readonly definition: FunctionComponentDefinition;
  /**
   * Whether canonical core supplies this body or the import chain answered for
   * it. Omitted is core's own operation, which is what a pinned entry is.
   */
  readonly kind?: GeneratedImplementation;
  /** The form dispatcher underneath this entry's implementation, when it wraps one. */
  readonly dispatch?: unknown;
  readonly form: GeneratedComponentForm;
  /** Whether the host presents fields written in this entry's paired content. */
  readonly fields?: true;
}

/**
 * The pinned core `<File>` identity, constrained to its write form.
 *
 * Core's own fixed definition again, and only its paired spelling — including
 * the empty paired one, which truncates. An admitted write invokes the ordinary
 * `<File>` component and therefore the installed Files provider, so the
 * mutation is that provider's ordinary effect rather than a path of the
 * evaluator's own.
 */
export function pinnedFileWrite(): GeneratedMutation {
  const definition = fixedFilesystemDefinition("File");
  if (definition === undefined) {
    throw new GeneratedXmdError("core supplies no File component to admit.");
  }
  return { name: "File", definition, form: "paired" };
}

/**
 * The pinned core `<File.Delete>` identity, in the one form it has.
 *
 * Core's own fixed definition, and its self-closing spelling. One name, one
 * form: unlike `<File>`, whose two spellings do different things, this
 * component answers the self-closing form and refuses the paired one, so the
 * form stated here names the whole of what core offers rather than narrowing it
 * to part. Stating it anyway is what puts the decision in preflight, before the
 * first effect of the fragment — a paired spelling costs an earlier admitted
 * element nothing.
 *
 * An admitted deletion invokes the ordinary `<File.Delete>` component and
 * therefore the installed Files provider, so the removal is that
 * provider's ordinary effect rather than a path of the evaluator's own. What it did is
 * retained by the `workspace_file` effect it publishes there, and the evaluator
 * invents no receipt beside it: a deletion renders nothing unless the fragment
 * authors output around it.
 */
export function pinnedFileDelete(): GeneratedMutation {
  const definition = fixedFilesystemDefinition("File.Delete");
  if (definition === undefined) {
    throw new GeneratedXmdError("core supplies no File.Delete component to admit.");
  }
  return { name: "File.Delete", definition, form: "self-closing" };
}

/**
 * One host-owned mutation component, by the exact definition the host holds and
 * the exact form it admits.
 *
 * The form chooses which of the definition's own offered spellings this entry
 * admits; what that spelling runs as is the definition's to say.
 */
export function pinnedMutation(
  name: string,
  definition: FunctionComponentDefinition,
  form: GeneratedComponentForm,
  kind?: GeneratedImplementation,
): GeneratedMutation {
  return { name, definition, form, ...(kind === undefined ? {} : { kind }) };
}

/**
 * What canonical `<Evaluate>` asks this evaluator to admit.
 *
 * Core-private, and the authored site's own handoff: the tables arrive with
 * the call because `<Evaluate>` resolves them from the captured profile at the
 * element it was written on. A trusted host states none of this — the public
 * root request is {@link GeneratedXmdRequest}, which carries no table at all.
 */
export interface GeneratedFragmentRequest {
  /** Which fragment this is. It names the durable admission record. */
  readonly id: string;
  /** The candidate source, exactly as it was generated. */
  readonly source: string;
  /** The pinned observation entries the `read` class resolves to. */
  readonly observations: readonly GeneratedObservation[];
  /** The pinned mutation entries the `write` class resolves to. */
  readonly mutations?: readonly GeneratedMutation[];
  /**
   * Which effect classes this fragment may draw on. Omitted selects `read`
   * alone, which is what a host stating no class at all is asking for.
   */
  readonly allow?: readonly GeneratedEffectClass[];
  /**
   * Where the authored element asking for this admission was written.
   * Diagnostic journal data beside the admission's identity and policy — it
   * takes no part in the durable name, the policy comparison, or admission.
   */
  readonly position?: Readonly<SourcePosition>;
}

/**
 * What a host asks a generated **root** to evaluate.
 *
 * Deliberately smaller than a fragment's handoff: a root is admitted from the
 * selection its owning execution already captured, so there is no table, no
 * inventory and no Workspace basis for a caller to state. What is left is which
 * evaluation this is, the candidate bytes, which classes it may draw on and
 * where the asking element was written.
 */
export interface GeneratedXmdRequest {
  /** Which root this is. It names the durable admission record. */
  readonly id: string;
  /** The candidate source, exactly as it was generated. */
  readonly source: string;
  /**
   * Which effect classes this root may draw on. Omitted selects `read` alone,
   * which is what a host stating no class at all is asking for.
   */
  readonly allow?: readonly GeneratedEffectClass[];
  /** Where the element asking for this admission was written. Journal data. */
  readonly position?: Readonly<SourcePosition>;
}

/** What a generated root rendered, and whether it chose what to render. */
export interface GeneratedXmdRootResult {
  /** The root's canonical rendered text after evaluation completes. */
  readonly output: string;
  /** Whether this root declares an explicit Output region. */
  readonly hasOutput: boolean;
}

/**
 * An ordinary failure of one generated root, and what it had rendered.
 *
 * `partial` is present exactly for a root that passed admission and began
 * evaluating, including one that failed before it rendered anything: an
 * admission refusal performed nothing, so there is nothing truthful to report
 * about what it rendered. The rendering is what the root actually produced
 * before the failure reached it — no further source is evaluated to complete a
 * region or summarize one.
 *
 * `unknownSyntax` is present for a root refused because it names components its
 * admitted selection does not hold, and lists every such name in the order it
 * was first written. The message stays the fixed diagnostic; the names are the
 * root's own text, handed back to the host that asked for it as data.
 */
export class GeneratedXmdRootError extends Error {
  override name = "GeneratedXmdRootError";
  readonly partial?: GeneratedXmdRootResult;
  readonly unknownSyntax?: readonly string[];

  constructor(
    message: string,
    partial?: GeneratedXmdRootResult,
    unknownSyntax?: readonly string[],
  ) {
    super(message);
    if (partial !== undefined) {
      this.partial = partial;
    }
    if (unknownSyntax !== undefined) {
      this.unknownSyntax = unknownSyntax;
    }
  }
}

/**
 * Every component name in `source` the walk would refuse as not admitted.
 *
 * The walk checks every component at every depth — structural bodies, branch
 * alternatives and admitted components' children alike — and dispatches a
 * reserved structural name before it consults the table. This reads the same
 * scan the same way, so it lists exactly the names the walk would refuse, in
 * the order each was first written.
 */
function unknownSyntax(source: string, table: ReadonlyMap<string, Entry[]>): readonly string[] {
  const names = new Set<string>();
  const visit = (segments: readonly Segment[]): void => {
    for (const segment of segments) {
      if (segment.type !== "component") {
        continue;
      }
      if (!RESERVED_STRUCTURAL.has(segment.name) && !table.has(segment.name)) {
        names.add(segment.name);
      }
      visit(segment.children);
    }
  };
  visit(scanSegments(source));
  if (admitsFields(table)) {
    for (const name of FORM_ELEMENTS.keys()) {
      names.delete(name);
    }
  }
  return Object.freeze([...names]);
}

/** Where a root's rendering goes, and what the admitted source said about it. */
interface RootRendering {
  readonly owner: Segment[];
  /** Called once, with what the admitted source declared. */
  readonly declared: (hasOutput: boolean) => void;
  /**
   * Called once, for a root refused for unknown syntax, with every such name.
   *
   * A root's alone: a fragment is handed no rendering, and its diagnostic
   * names nothing.
   */
  readonly unknownSyntax: (names: readonly string[]) => void;
}

/**
 * What the owning execution lends one root evaluation.
 *
 * Core-private, and data rather than authority: the captured tables it was
 * selected from, the execution's own route and descriptive reference, and the
 * liveness of the implementations behind them. Nothing here is a Context, a
 * callback protocol or a token a document could reach — the owning execution
 * hands it over across one Core-private call and keeps it.
 */
export interface GeneratedRootBinding {
  readonly filesystem?: FilesystemExpansion;
  /**
   * The execution's captured selection, resolved for the classes one root asks
   * for.
   *
   * A function because `allow` is the request's and the tables are the
   * execution's: the selection runs per evaluation, through the one machinery
   * the authored site also goes through, so neither kind can admit a row the
   * other would not. It is closed over the captured profile by canonical
   * execution and reaches nothing a document could read.
   */
  readonly select: (allow: readonly GeneratedEffectClass[]) => RootSelection;
  /** The execution's own route, narrowed here to what this root admitted. */
  readonly componentRouting: ComponentRouting;
  /** The vocabulary this execution captured, or none where it captured any. */
  readonly reference: SyntaxReference | undefined;
  /** Whether the captured implementations still belong to a live execution. */
  readonly live: () => boolean;
}

/**
 * One root evaluation, with its selection already resolved.
 *
 * What the shared body needs and no more: the entries this root's vocabulary is
 * described with, the route and reference to narrow, and the liveness of the
 * implementations behind them. The binding it came from stays with canonical
 * execution.
 */
interface ResolvedRoot {
  readonly filesystem?: FilesystemExpansion;
  readonly describing: readonly CapturedEntry[];
  readonly componentRouting: ComponentRouting;
  readonly reference: SyntaxReference | undefined;
  readonly live: () => boolean;
}

/**
 * One selection, as both the admitting tables and the describing entries.
 *
 * Complete as it arrives, canonical `<Syntax />` included. The execution that
 * captured the selection is the one place that knows whether it captured
 * `<Syntax />` already — a host may select it, and what it captured then is the
 * same protected implementation behind that execution's own routed guard. So
 * the one row is decided where that is known, rather than added again here,
 * where a second copy would offer a root one name under two definitions.
 */
export interface RootSelection {
  readonly observations: readonly GeneratedObservation[];
  readonly mutations: readonly GeneratedMutation[];
  readonly describing: readonly CapturedEntry[];
}

/**
 * One admitted identity, normalized out of the class table it came from.
 *
 * A composition entry, a read entry and a mutation entry differ in what selects
 * them; everything the preflight and the retained policy do with them is the
 * same, and this is that shape.
 */
interface Entry {
  readonly name: string;
  /**
   * The identity each admitted spelling runs under, read off the definition.
   *
   * One URL per form rather than one per entry, because that is where the
   * declaration that owns the implementation puts it: `<File />` and
   * `<File>…</File>` are one definition offering two spellings, and which one
   * an element wrote decides which identity the admission retains.
   */
  readonly identities: ReadonlyMap<AuthoredForm, string>;
  readonly definition: FunctionComponentDefinition;
  /** The form dispatcher under this entry's definition, when a host stated one. */
  readonly dispatch?: unknown;
  readonly forms: readonly AuthoredForm[];
  /** Whether the host stated that it presents fields written in the content. */
  readonly fields?: true;
  /** Whether core supplies this body or the import chain answered for it. */
  readonly kind: GeneratedImplementation;
  /**
   * Which table admitted this entry.
   *
   * `composition` is not a `GeneratedEffectClass`: it names the always-on
   * trusted table that carries no effect operation and that `allow` does not
   * select between.
   */
  readonly effect: GeneratedEffectClass | "composition";
}

/**
 * One admitted spelling, as the run retains it.
 *
 * One row per name and form rather than per entry, because the identity and the
 * effect belong to the spelling: a reader comparing two admissions sees exactly
 * which spelling of which name moved, and the table a row came from is retained
 * beside it rather than inferred from where it sits.
 */
interface RetainedEntry {
  readonly name: string;
  readonly form: AuthoredForm;
  readonly identity: string;
  readonly kind: GeneratedImplementation;
  readonly effect: GeneratedEffectClass | "composition";
}

/** One element the fragment actually named, as the run retains it. */
interface RetainedInvocation {
  readonly name: string;
  readonly identity: string;
  readonly form: AuthoredForm;
}

/**
 * The selection one fragment ran under, as the run retains it.
 *
 * Only the tables `allow` chose take part, so a host that changed a table this
 * admission never drew on has changed nothing this admission was granted under.
 * Nothing live is here: which destination an admitted request may reach and
 * what timeout it resolves are decided where the request is performed, and a
 * continuation compared against them would refuse a run whose configuration
 * legitimately moved.
 */
interface Policy {
  readonly allow: readonly GeneratedEffectClass[];
  /**
   * Every admitted spelling, in the order the selection resolved them:
   * composition first, then the read table, then the write table.
   */
  readonly allowed: readonly RetainedEntry[];
}

/** The decision this run recorded, restored from its own durable record. */
type RetainedAdmission =
  | {
      readonly decision: "admitted";
      readonly source: string;
      readonly named: readonly RetainedInvocation[];
      readonly policy: Policy;
    }
  | { readonly decision: "refused"; readonly construct: Construct };

/**
 * Refuse this invocation unless it is the form its identity was admitted for.
 *
 * Preflight decided the identity from the scan; this reads the engine's own
 * account of the same element, so the two agree unless something built the
 * invocation rather than receiving it — which is what this refuses.
 *
 * Neither `Component.hasContent()` nor the method on the invocation takes part.
 * The chain is answered by whoever installed a handler outside this expansion,
 * and the method belongs to whatever object a caller passed; both are answers
 * about something other than the element (executable-mdx-spec §5.6).
 */
/**
 * The admission this invocation runs under, chosen by the form it was written
 * as.
 *
 * The engine's own issuance decides, not the caller: a wrapper can mint an
 * object carrying a `hasContent` method, and it cannot mint an issuance. An
 * element whose form the host admitted for no entry under this name reaches no
 * admission and is refused with the same diagnostic a mismatched invocation
 * always produced.
 */
function plannedForm(
  byForm: ReadonlyMap<AuthoredForm, Planned>,
  invocation: ComponentInvocation,
): Planned {
  const written = invocationForm(invocation);
  const planned = written === undefined ? undefined : byForm.get(written);
  if (planned === undefined) {
    throw new GeneratedXmdError(SHAPE);
  }
  return planned;
}

function holdForm(form: AuthoredForm, invocation: ComponentInvocation): void {
  // The engine's own account of the element, not the method on the object this
  // was handed. A wrapper can mint an object carrying that method; it cannot
  // mint an issuance, and this reads the issuance
  // (`invocation-identity.ts`). A component whose form the engine-owned
  // dispatcher already enforces is held to the same fact twice, which is
  // harmless; one whose definition carries no dispatcher — a form-insensitive
  // pinned identity — is held to it here and nowhere else.
  const written = invocationForm(invocation);
  if (written === undefined || written !== form) {
    throw new GeneratedXmdError(SHAPE);
  }
}

/**
 * Canonical resolution a generated fragment imports through.
 *
 * Resolution is closed over what preflight decided and consults nothing else —
 * no component search path, no registration, no bundle. Each import mints a
 * fresh copy of the pinned definition, so what a handler does to one answer
 * cannot reach the table or a later import.
 *
 * It is closed over the *plan* rather than the table because one name can hold
 * two identities in two classes. `<File />` observes and `<File>…</File>`
 * writes, and only preflight — which read how each element was written — knows
 * which of them an import is for. Every entry for a name shares one definition,
 * so what the import answers with is the same either way; what differs is
 * whether the value it produced is collected, and that is a property of the
 * entry preflight selected rather than of what the component returned.
 */
class GeneratedComponentResolution implements ComponentResolution {
  /**
   * Every admission, by the name and the authored form it was made for.
   *
   * Two keys rather than one, and no consumption. Preflight reads every
   * alternative and every body once; the run enters one arm of an `<If>`, and
   * may enter one authored element many times or not at all — so a queue drawn
   * down per import has neither the cardinality nor the order the run has. A
   * name and a form select exactly one admission because the table says so:
   * `admitted()` refuses one name holding two definitions, and refuses one name
   * and form twice.
   */
  readonly #planned: Map<string, Map<AuthoredForm, Planned>>;
  readonly #imports = new CanonicalImports();
  /** Whether an admitted element here may read field declarations. */
  readonly #fields: boolean;
  /**
   * This fragment's own selection frames.
   *
   * A generated fragment resolves its imports here rather than through the
   * document's resolver, so it records what it selected here too — the same
   * boundary, owned by the same object that owns the admission.
   */
  readonly #forms = installFormSyntax();
  /** The form dispatcher under each admitted name's wrapper. */
  readonly #dispatchers = new Map<string, unknown>();
  readonly #componentRouting: ComponentRouting | undefined;
  readonly #invocations = new WeakMap<object, Map<AuthoredForm, Planned>>();

  /**
   * A generated fragment may invoke only what the host admitted for it, so
   * every import it makes is canonical execution's — including a name the
   * allowlist does not hold, which is refused rather than answered.
   */
  // deno-lint-ignore no-unused-vars
  resolves(_name: string): boolean {
    return true;
  }

  constructor(named: readonly Planned[], componentRouting?: ComponentRouting) {
    const planned = new Map<string, Map<AuthoredForm, Planned>>();
    for (const invocation of named) {
      const byForm = planned.get(invocation.name) ?? new Map<AuthoredForm, Planned>();
      byForm.set(invocation.form, invocation);
      planned.set(invocation.name, byForm);
    }
    this.#planned = planned;
    this.#fields = named.some(({ entry, form }) => form === "paired" && readsFields(entry));
    this.#componentRouting = componentRouting;
  }

  /** The answer canonical execution produces for this name. */
  issue(name: string): ImportedDefinition {
    const byForm = this.#planned.get(name);
    if (byForm === undefined) {
      // A declaration the admitted `<Elicit>` around it reads. Preflight refused
      // every other place one could be written, so nothing expands this answer.
      const declaration = this.#fields ? formElementDefinition(name) : undefined;
      const field = declaration === undefined ? undefined : retain(declaration);
      if (field !== undefined) {
        return this.#imports.issue(name, field);
      }
      throw new GeneratedXmdError(CONSTRUCT.component);
    }
    // Every entry under one name shares one definition — the table refuses two
    // — so the implementation is the same whichever form the element turns out
    // to have been written as. Which *admission* it runs under is decided per
    // invocation below, from the engine's own account of the form.
    const [first] = [...byForm.values()];
    if (first === undefined) {
      throw new GeneratedXmdError(CONSTRUCT.component);
    }
    const entry = first.entry;
    const copy = retain(entry.definition);
    if (copy === undefined || copy.kind !== "function" || typeof copy.fn !== "function") {
      throw new GeneratedXmdError(CONSTRUCT.component);
    }
    const implementation = copy.fn;
    // The wrapper below is the answer to the import; the dispatcher underneath
    // it is the form dispatcher. Recording it is what binds the
    // invocation to it — a wrapper that collected results is trusted host code
    // and takes no part in deciding which form-specific body runs.

    const admitted: FunctionComponentDefinition = {
      ...copy,
      *fn(props, invocation) {
        // Per invocation, because one authored element may be entered many
        // times and two elements of one name may be written in two forms. The
        // admission is selected by the form the engine issued for *this*
        // element, and an element whose form the host admitted for no entry is
        // refused here exactly as it always was.
        holdForm(plannedForm(byForm, invocation).form, invocation);
        return yield* implementation(props, invocation);
      },
    };
    const ask = fieldsImplementation(implementation);
    if (ask !== undefined && typeof admitted.fn === "function") {
      markFieldsImplementation(admitted.fn, function* (fields, invocation) {
        holdForm(plannedForm(byForm, invocation).form, invocation);
        return yield* ask(fields, invocation);
      });
    }
    this.#invocations.set(admitted.fn, byForm);
    // The wrapper above is the answer to the import; the dispatcher underneath
    // it is the form dispatcher. Remembered by name so `verify` can record it
    // against core's own copy — the object expansion actually invokes — because
    // a trusted collection wrapper takes no part in deciding which
    // form-specific body runs. A host that admitted a definition of its own
    // states that dispatcher explicitly, because an entry whose implementation
    // is core's guard around somebody else's would otherwise offer the guard,
    // and a form dispatcher read off the guard selects no body at all.
    this.#dispatchers.set(name, entry.dispatch ?? implementation);
    this.#componentRouting?.project(implementation, admitted.fn);
    return this.#imports.issue(name, admitted);
  }

  // Protected dispatch bypasses the public wrapper function, so collection and
  // form checking surround canonical dispatch rather than that function alone.
  *invoke(
    fn: unknown,
    invocation: ComponentInvocation,
    body: Operation<unknown>,
  ): Operation<unknown> {
    const byForm = typeof fn === "function" ? this.#invocations.get(fn) : undefined;
    if (byForm === undefined) {
      throw new GeneratedXmdError(CONSTRUCT.component);
    }
    holdForm(plannedForm(byForm, invocation).form, invocation);
    return yield* body;
  }

  /** The frames this fragment's own imports record into. */
  get forms(): FormSyntax {
    return this.#forms;
  }

  verify(name: string, answer: ImportedDefinition): ImportedDefinition {
    const canonical = this.#imports.verify(
      name,
      answer,
      (refusal) => new GeneratedXmdError(WITNESS[refusal]),
    );
    // Recorded here rather than at issue, because this is the object expansion
    // invokes: `verify` answers with core's own copy of the definition
    // rather than the one the chain handed back.
    this.#forms.select(name, canonical, this.#dispatchers.get(name));
    return canonical;
  }
}

/**
 * The classes this request selects, canonically ordered.
 *
 * Defensive on purpose. A document host validates `allow` against its own
 * closed schema, and a host that is not a document has no schema at all — so
 * an empty, duplicated or unknown selection is refused here too, before a
 * candidate is parsed and before any record of it exists.
 */
function selection(allow: readonly GeneratedEffectClass[] | undefined): GeneratedEffectClass[] {
  if (allow === undefined) {
    return ["read"];
  }
  if (allow.length === 0) {
    throw new GeneratedXmdError("a generated-XMD allowlist selected no effect class.");
  }
  const selected = new Set<GeneratedEffectClass>();
  for (const effect of allow) {
    if (!EFFECT_CLASSES.includes(effect)) {
      throw new GeneratedXmdError(
        "a generated-XMD allowlist selected an effect class this evaluator does not have.",
      );
    }
    if (selected.has(effect)) {
      throw new GeneratedXmdError("a generated-XMD allowlist selected one effect class twice.");
    }
    selected.add(effect);
  }
  // Authored order is not identity: two hosts asking for the same two classes
  // are asking for the same thing, and a continuation compares this.
  return EFFECT_CLASSES.filter((effect) => selected.has(effect));
}

/**
 * Every entry the selected classes resolve to, in the order the host stated
 * them: the read table first, then the write table.
 *
 * A selected class the host supplied no table for fails here, as the host's own
 * error and before a candidate is read. Asking for `write` of a host that
 * admits no mutation is not a fragment being refused; it is a policy that
 * cannot be stated.
 */
function selectedEntries(
  request: GeneratedFragmentRequest,
  allow: readonly GeneratedEffectClass[],
): Entry[] {
  const entries: Entry[] = [];
  // One kept reading per definition object, so a name admitted for two
  // spellings stays one component with one implementation.
  const retained = new Map<FunctionComponentDefinition, AdmittedDefinition>();
  // Before either effect table and under every selection: composition is not a
  // class `allow` chooses between, so its entries are in the policy the same
  // way whatever the caller asked for, and in one canonical position.
  for (const composition of coreComposition()) {
    entries.push({
      name: composition.name,
      // Core's own, and the one admitted identity not read off an owner's
      // generated metadata: a pure component offers no effect to declare.
      identities: new Map([["self-closing", composition.identity]]),
      definition: composition.definition,
      forms: ["self-closing"],
      kind: "capability",
      effect: "composition",
    });
  }
  if (allow.includes("read")) {
    if (request.observations.length === 0) {
      throw new GeneratedXmdError("a generated-XMD allowlist selected `read` with no read table.");
    }
    for (const observation of request.observations) {
      // Read once, before anything is derived from it. A host pins this
      // definition directly, so nothing has validated what it offers — and
      // everything below reads what this kept rather than the host's object: an
      // identity that is not a URL in the accepted namespace, or a spelling its
      // own declaration does not accept, is refused before the admission record
      // and before any body, and a member that answers differently on a second
      // reading never gets one.
      const admitted = admitOffered(observation.name, observation.definition, retained);
      // The spellings this component is offered to observe in, narrowed by the
      // host where it constrained the entry to the self-closing one. Derived
      // rather than assumed: a component offering one reading spelling admits
      // that one, and a host cannot widen it to a spelling its owner never
      // offered as a read.
      const forms = observedForms(observation, admitted);
      entries.push({
        name: observation.name,
        identities: offeredIdentities(observation.name, admitted, forms, "read"),
        definition: admitted.definition,
        ...(observation.dispatch === undefined ? {} : { dispatch: observation.dispatch }),
        forms,
        ...(observation.fields === undefined ? {} : { fields: observation.fields }),
        kind: observation.kind ?? "capability",
        effect: "read",
      });
    }
  }
  if (allow.includes("write")) {
    const mutations = request.mutations ?? [];
    if (mutations.length === 0) {
      throw new GeneratedXmdError(
        "a generated-XMD allowlist selected `write` with no write table.",
      );
    }
    for (const mutation of mutations) {
      const admitted = admitOffered(mutation.name, mutation.definition, retained);
      const forms = authoredForms(mutation.form);
      entries.push({
        name: mutation.name,
        identities: offeredIdentities(mutation.name, admitted, forms, "write"),
        definition: admitted.definition,
        ...(mutation.dispatch === undefined ? {} : { dispatch: mutation.dispatch }),
        forms,
        ...(mutation.fields === undefined ? {} : { fields: mutation.fields }),
        kind: mutation.kind ?? "capability",
        effect: "write",
      });
    }
  }
  return entries;
}

/**
 * One directly pinned definition, as this run keeps it.
 *
 * What a host pinned is read once into this, and the admission uses it for
 * everything afterwards: which spellings are admitted, the URL each of them
 * runs under, the rows the policy retains, and the definition a fragment's
 * import is answered with. Checking the host's object and then reading it again
 * would be two readings of a value the host controls — the journal would hold
 * the second one, which is not what was validated.
 */
interface AdmittedDefinition {
  /** The definition this run holds, with the metadata below on it. */
  readonly definition: FunctionComponentDefinition;
  /** The offered spellings, owned and frozen, or none for a definition offering none. */
  readonly generated: GeneratedForms | undefined;
}

/**
 * Hold one admitted definition to what its own declaration offers, and keep
 * what it said.
 *
 * Every live generated admission reads this, because every one of them is
 * handed a definition nothing else validated: a provider's published answer was
 * read where it was published, and a directly pinned entry is read here. The
 * Json composition entry is not among them — a pure component offers no
 * spelling for an owner to declare, and its identity is core's own.
 *
 * Kept per definition *object*, not per entry, because a name admitted for two
 * spellings is one component seen from two sides: `<File />` and
 * `<File>…</File>` are one definition, and two copies of it would be one name
 * with two implementations.
 *
 * The implementation crosses by reference, because a function is not copyable
 * and is the one thing a fragment must invoke as itself.
 */
function admitOffered(
  name: string,
  definition: FunctionComponentDefinition,
  retained: Map<FunctionComponentDefinition, AdmittedDefinition>,
): AdmittedDefinition {
  const held = retained.get(definition);
  if (held !== undefined) {
    return held;
  }
  const refuse = (reason: string): never => {
    throw new GeneratedXmdError(
      `a generated-XMD allowlist admitted <${name}> whose declaration ${reason}.`,
    );
  };
  // One read of every member, into this run's own object.
  const copy: FunctionComponentDefinition = { ...definition };
  const badForms = formsRefusal(copy.forms);
  if (badForms !== undefined) {
    refuse(badForms);
  }
  const offered =
    copy.generated === undefined
      ? undefined
      : admitGeneratedForms(copy.generated, acceptedForms(copy.forms));
  if (offered !== undefined && !offered.ok) {
    refuse(offered.error.message);
  }
  const generated = offered === undefined || !offered.ok ? undefined : offered.value;
  const admitted: AdmittedDefinition = Object.freeze({
    definition: Object.freeze({
      ...copy,
      ...(generated === undefined ? {} : { generated }),
    }),
    generated,
  });
  retained.set(definition, admitted);
  return admitted;
}

/**
 * The spellings one observation entry admits.
 *
 * Every spelling its owner offers as a read, and the host may narrow that to
 * the self-closing one. An entry whose owner offers no reading spelling at all
 * is a table admitting a component to observe that does not observe, so it
 * refuses here rather than at the first element that writes the name.
 */
function observedForms(
  observation: GeneratedObservation,
  admitted: AdmittedDefinition,
): readonly AuthoredForm[] {
  const offered = AUTHORED_FORMS.filter((form) => admitted.generated?.[form]?.effect === "read");
  const forms =
    observation.selfClosing === true ? offered.filter((form) => form === "self-closing") : offered;
  if (forms.length === 0) {
    throw new GeneratedXmdError(
      `a generated-XMD allowlist admitted <${observation.name}> to observe, and the declaration ` +
        "that owns that implementation offers no reading spelling of it.",
    );
  }
  return forms;
}

/**
 * The identity each admitted spelling of one entry runs under.
 *
 * Read off the reading this run kept, because the declaration that owns the
 * implementation is what states it and a second reading of the host's object
 * would be a different statement. Two refusals, both about the host table
 * rather than about the fragment: a spelling its owner offers no
 * generated use of has no identity for a continuation to be compared against,
 * and a spelling offered as a read cannot be admitted in the write table —
 * what a spelling does belongs to the component, so a table placing it
 * elsewhere would grant what the implementation does not do.
 */
function offeredIdentities(
  name: string,
  admitted: AdmittedDefinition,
  forms: readonly AuthoredForm[],
  effect: GeneratedEffectClass,
): ReadonlyMap<AuthoredForm, string> {
  const identities = new Map<AuthoredForm, string>();
  for (const form of forms) {
    const offered = admitted.generated?.[form];
    if (offered === undefined) {
      throw new GeneratedXmdError(
        `a generated-XMD allowlist admitted <${name}> in its ${form} form, and the declaration ` +
          "that owns that implementation offers no generated use of it.",
      );
    }
    if (offered.effect !== effect) {
      throw new GeneratedXmdError(
        `a generated-XMD allowlist admitted <${name}> in its ${form} form as a ${effect}, and ` +
          `its owner offers that form as a ${offered.effect}.`,
      );
    }
    identities.set(form, offered.identity);
  }
  return identities;
}

/**
 * The pinned identities this fragment may name, keyed by the name it writes.
 *
 * A name may hold more than one entry, because a component whose two spellings
 * do different things offers each of them its own identity. What it may not
 * hold is two entries that could both answer for one element, or two
 * definitions: an import is asked for by name, so a name resolves to exactly
 * one implementation and the form chooses only which identity that
 * implementation ran as. Either ambiguity is a malformed host table, refused
 * before anything is retained rather than settled by whichever entry was listed
 * first.
 */
function admitted(entries: readonly Entry[]): Map<string, Entry[]> {
  const table = new Map<string, Entry[]>();
  for (const entry of entries) {
    const { name } = entry;
    if (!isComponentName(name) || RESERVED_STRUCTURAL.has(name)) {
      throw new GeneratedXmdError(
        "a generated-XMD allowlist admitted a name that is not a component name.",
      );
    }
    if (entry.definition.kind !== "function") {
      throw new GeneratedXmdError(
        "a generated-XMD allowlist admitted a definition that is not a function component.",
      );
    }
    if (typeof entry.definition.fn !== "function") {
      // The `<Test>` harness marker is a definition whose `fn` is data rather
      // than an implementation. Nothing invokes it here, and an entry whose
      // effect cannot be performed is not one.
      throw new GeneratedXmdError(
        "a generated-XMD allowlist admitted a definition with no invocable implementation.",
      );
    }
    const existing = table.get(name);
    if (existing === undefined) {
      table.set(name, [entry]);
      continue;
    }
    if (existing.some((other) => other.definition !== entry.definition)) {
      throw new GeneratedXmdError(
        "a generated-XMD allowlist admitted one name with two definitions.",
      );
    }
    if (existing.some((other) => other.forms.some((form) => entry.forms.includes(form)))) {
      throw new GeneratedXmdError("a generated-XMD allowlist admitted one name and form twice.");
    }
    existing.push(entry);
  }
  return table;
}

/** Two lists of the same strings, in the same order. */
function sameStrings(one: readonly string[], other: readonly string[]): boolean {
  return one.length === other.length && one.every((value, index) => value === other[index]);
}

/** The selected rows this run states, in the order the selection resolved them. */
function currentPolicy(allow: readonly GeneratedEffectClass[], entries: readonly Entry[]): Policy {
  const allowed: RetainedEntry[] = [];
  for (const entry of entries) {
    // One row per admitted spelling, in canonical form order within the entry,
    // so the retained table says which spelling of which name was admitted as
    // what rather than leaving the effect to be inferred from a position.
    for (const form of AUTHORED_FORMS.filter((candidate) => entry.forms.includes(candidate))) {
      const identity = entry.identities.get(form);
      if (identity === undefined) {
        throw new GeneratedXmdError(
          `a generated-XMD allowlist admitted <${entry.name}> in its ${form} form with no ` +
            "identity for it.",
        );
      }
      allowed.push({
        name: entry.name,
        form,
        identity,
        kind: entry.kind,
        effect: entry.effect,
      });
    }
  }
  return { allow: [...allow], allowed };
}

/**
 * The policy as journal data, in the one closed shape this build has.
 *
 * It tags itself, which is what lets a record written by any other build be
 * recognized as a shape this one does not have rather than guessed at. What it
 * holds is the selection and nothing live: a destination policy and an
 * effective timeout are decided where the request is performed, so retaining
 * them would compare a continuation against values that legitimately move.
 */
function policyRecord(policy: Policy, marker: RecordMarker): JsonObject {
  return {
    version: marker,
    allow: [...policy.allow],
    allowed: policy.allowed.map((entry) => ({
      name: entry.name,
      form: entry.form,
      identity: entry.identity,
      kind: entry.kind,
      effect: entry.effect,
    })),
  };
}

/**
 * The policy a record holds, parsed rather than trusted.
 *
 * A history is durable input: a record somebody else wrote is not a policy
 * because it happens to have the right keys, and a policy this version cannot
 * read is refused rather than treated as matching.
 */
/**
 * Whether an object carries exactly these members and nothing else.
 *
 * Every retained shape below is closed, which is a stronger requirement than
 * "the members it needs are present and well-typed". A record carrying an
 * extra member was written by something this build does not know the rules of,
 * and reading the members it recognizes would be admitting a grant on terms it
 * never saw. Destructuring alone cannot say that, because a destructure is
 * blind to what it did not name.
 */
function exactly(
  value: JsonObject,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  if (!required.every((member) => Object.hasOwn(value, member))) {
    return false;
  }
  const known = new Set([...required, ...optional]);
  return Object.keys(value).every((member) => known.has(member));
}

/**
 * The policy a record holds, in the one closed shape this build has.
 *
 * Exact: the version tag has to be this build's, the members have to be these
 * members, and nothing is read partially. A record from any other build — the
 * untagged #369 one, a tagged one holding structural identity objects, one
 * carrying an extra member — describes a shape whose rules this build does not
 * know, so it is refused rather than read as whichever shape it most resembles.
 */
function readPolicy(value: Json, marker: RecordMarker): Policy | undefined {
  if (!isJsonObject(value)) {
    return undefined;
  }
  // The expected marker, not merely a marker this build knows: a policy
  // carrying the other kind's is a grant for the other kind.
  if (value.version !== marker) {
    return undefined;
  }
  if (!exactly(value, ["version", "allow", "allowed"])) {
    return undefined;
  }
  const classes = readClasses(value.allow);
  const allowed = readAllowed(value.allowed);
  if (classes === undefined || allowed === undefined) {
    return undefined;
  }
  return { allow: classes, allowed };
}

/** The selected classes, which are a non-empty set in canonical order. */
function readClasses(value: Json): GeneratedEffectClass[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }
  const classes: GeneratedEffectClass[] = [];
  for (const effect of value) {
    const parsed = EFFECT_CLASSES.find((known) => known === effect);
    if (parsed === undefined || classes.includes(parsed)) {
      return undefined;
    }
    classes.push(parsed);
  }
  return sameStrings(
    classes,
    EFFECT_CLASSES.filter((known) => classes.includes(known)),
  )
    ? classes
    : undefined;
}

/**
 * One retained identity: the URL string the spelling ran under.
 *
 * A string in the accepted namespace and nothing else. An object — the
 * structural identity an earlier build wrote — a relative reference, a URL
 * somewhere else and an empty value are each refused rather than read as
 * whichever shape the value most resembles.
 */
function readIdentity(value: Json | undefined): string | undefined {
  if (typeof value !== "string" || !isGeneratedIdentity(value)) {
    return undefined;
  }
  return value;
}

/** The effect table one row was admitted from. */
function readEffect(value: Json | undefined): RetainedEntry["effect"] | undefined {
  return value === "composition" ? "composition" : EFFECT_CLASSES.find((known) => known === value);
}

function readAllowed(value: Json): RetainedEntry[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const allowed: RetainedEntry[] = [];
  for (const entry of value) {
    if (!isJsonObject(entry) || !exactly(entry, ["name", "form", "identity", "kind", "effect"])) {
      return undefined;
    }
    const { name } = entry;
    const identity = readIdentity(entry.identity);
    const form = AUTHORED_FORMS.find((known) => known === entry.form);
    const kind = IMPLEMENTATIONS.find((known) => known === entry.kind);
    const effect = readEffect(entry.effect);
    if (
      typeof name !== "string" ||
      identity === undefined ||
      form === undefined ||
      kind === undefined ||
      effect === undefined
    ) {
      return undefined;
    }
    allowed.push({ name, form, identity, kind, effect });
  }
  return allowed;
}

function readNamed(value: Json): RetainedInvocation[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const named: RetainedInvocation[] = [];
  for (const entry of value) {
    if (!isJsonObject(entry) || !exactly(entry, ["name", "identity", "form"])) {
      return undefined;
    }
    const { name } = entry;
    const identity = readIdentity(entry.identity);
    const form = AUTHORED_FORMS.find((known) => known === entry.form);
    if (typeof name !== "string" || identity === undefined || form === undefined) {
      return undefined;
    }
    named.push({ name, identity, form });
  }
  return named;
}

/**
 * Whether a resumed run still holds the grant the retained admission was made
 * under.
 *
 * Every term compares whole and exactly, in order: a widened class selection,
 * one identity behind a spelling replaced, a form added, or a spelling moved
 * into the other effect table each make this false. Widening is the case that
 * matters most — a selection that still holds the original spelling is
 * precisely the one that comparing the *fragment* against the *current* policy
 * would wave through.
 */
function policyHolds(retained: Policy, current: Policy): boolean {
  if (!sameStrings(retained.allow, current.allow)) {
    return false;
  }
  if (retained.allowed.length !== current.allowed.length) {
    return false;
  }
  return retained.allowed.every((entry, index) => {
    const here = current.allowed[index];
    return here !== undefined && sameRow(entry, here);
  });
}

/** One element the fragment named, and the entry preflight selected for it. */
interface Planned extends RetainedInvocation {
  readonly entry: Entry;
}

/** What one fragment turned out to name, in the order it named it. */
interface Preflight {
  readonly segments: Segment[];
  readonly named: Planned[];
}

/**
 * Walk the complete fragment, admitting it or refusing it whole.
 *
 * Nothing here performs an effect, and nothing here decides a destination. What
 * the fragment may *name* is settled from its own language — the constructs,
 * the names, the forms, the props and the effect classes — while what an
 * admitted `<Fetch />` may actually reach is the live terminal's question,
 * asked of the transformed request immediately before transport. So a dynamic
 * destination the fragment's data expressions produce is an ordinary input
 * here rather than something preflight has to resolve.
 */
function* preflight(
  id: string,
  source: string,
  table: ReadonlyMap<string, Entry[]>,
  language: AdmissionLanguage,
): Operation<Preflight> {
  const named: Planned[] = [];
  // Scanned as the fragment it is: generated text has no path, so every
  // executable position in it names this admission instead. That is what lets a
  // reader of the history say which fragment performed an effect — and it is
  // decided here, in the scan preflight runs, rather than by anything watching
  // the expansion afterwards.
  const unfinished: UnfinishedConstruct[] | undefined = language === "root" ? [] : undefined;
  const segments = scanSegments(
    source,
    { generatedSource: id, baseOffset: 0, baseLine: 1 },
    undefined,
    undefined,
    unfinished,
  );
  if (
    unfinished?.some((element) => element.name === "Output" && element.contentStart !== undefined)
  ) {
    throw new Refusal("unclosed-output");
  }
  // A generated fragment starts with no bindings: it imports none from the
  // document that admitted it, and exports none back to it.
  yield* walk(segments, table, named, new Set<string>(), topLevelLexical(language));
  return { segments, named };
}

/**
 * Whole-fragment preflight, over the scope the fragment will actually have.
 *
 * `scope` is the set of bindings in effect where the next segment is written.
 * A component's `as` joins it *after* that component, so an expression cannot
 * name the binding its own element is producing, and the names a component's
 * children introduce stay in the child set the recursion passes down — the
 * fragment's later siblings never see them, exactly as expansion's
 * environments never see them. Preflight and expansion therefore refuse the
 * same identifier, and a fragment cannot reach an effect by naming a binding
 * that is only visible after one.
 */
function* walk(
  segments: readonly Segment[],
  table: ReadonlyMap<string, Entry[]>,
  named: Planned[],
  scope: Set<string>,
  lexical: Lexical,
): Operation<void> {
  for (const segment of segments) {
    switch (segment.type) {
      case "text": {
        // A fragment is admitted *into* a document and expands against that
        // document's environment, so a brace it writes could name a binding
        // the document holds — which is why a fragment may not read one at
        // all, and why that refusal is about disclosure rather than syntax.
        //
        // A root inherits no environment. It begins with empty bindings, empty
        // meta and empty props, so the only names it can resolve are the ones
        // it bound itself and text naming anything else stays exactly as
        // written. Refusing interpolation here would refuse the response its
        // own `<Let>` capture — and with it the one way a response has of
        // writing an entry draft, whose source is entry text that legitimately
        // carries braces of its own.
        if (lexical.language !== "root" && readsBinding(segment)) {
          throw new Refusal("interpolation");
        }
        break;
      }
      case "codeBlock": {
        throw new Refusal("block");
      }
      case "component": {
        // Structural names are language, not admission, so they are decided
        // before the admitted table is consulted — exactly as expansion decides
        // them before it resolves a component. A construct that reached the
        // table lookup would be refused as a component the host withheld, which
        // is a different and misleading thing to tell a candidate.
        if (RESERVED_STRUCTURAL.has(segment.name)) {
          yield* structural(segment, table, named, scope, lexical);
          break;
        }
        const entries = table.get(segment.name);
        if (entries === undefined) {
          // A field written where no `<Elicit>` reads it is misplaced language
          // where fields may be written at all, and an unadmitted name elsewhere.
          throw new Refusal(
            FORM_ELEMENTS.has(segment.name) && admitsFields(table) ? "structure" : "component",
          );
        }
        // Data over the bindings that exist here, and refused as a class: the
        // grammar's own diagnostic names the offending form, and a refusal of
        // generated text may not carry the text back out (see `Refusal`).
        //
        // Both readings of a brace, because the scanner splits them: a brace it
        // could read as JSON becomes a resolved prop and the text it read is
        // kept beside it, while anything else stays as expression text. Only
        // the second reaches expansion, so validating it alone would admit
        // whatever the first silently rewrote — `{1e999}`, which JSON has no
        // number for, is resolved to `null` rather than refused. The authored
        // text is what the fragment actually stated, so it is what preflight
        // holds the fragment to.
        const stated = [
          ...Object.values(segment.expressions),
          ...Object.values(segment.authoredExpressions ?? {}),
        ];
        for (const expression of stated) {
          try {
            validateDataExpression(expression, scope);
          } catch {
            throw new Refusal("expression");
          }
        }
        // How the element was written, read from the scan rather than from
        // anything the run could answer differently later. This is what
        // separates the two `<File>` identities, so it is decided here — once,
        // before the first effect — and travels with the invocation.
        const form: AuthoredForm = segment.selfClosing ? "self-closing" : "paired";
        const entry = entries.find((candidate) => candidate.forms.includes(form));
        if (entry === undefined) {
          throw new Refusal(form === "paired" ? "content" : "form");
        }
        // The identity this spelling runs under, from the entry's own
        // definition. The form was decided from the scan just above, which is
        // what separates `<File />` from `<File>…</File>`.
        const identity = entry.identities.get(form);
        if (identity === undefined) {
          throw new Refusal("form");
        }
        named.push({ name: entry.name, identity, form, entry });
        let children = segment.children;
        if (form === "paired" && fieldsImplementation(entry.definition.fn) !== undefined) {
          const fields = children.filter(isFormField);
          if (fields.length === 0 || statesUndeclaredProp(segment, entry.definition.props)) {
            throw new Refusal("structure");
          }
          // Where the host offers no fields they stay content, and the walk
          // refuses their names as ones it did not admit.
          if (entry.fields === true) {
            yield* fieldDeclarations(fields, table, scope);
            children = children.filter((child) => !isFormField(child));
          }
        }
        // The children see this element's bindings but not its own `as`, and
        // nothing they bind escapes back to its siblings. They are a component
        // body rather than a transparent region, so the lexical facts reset:
        // a `<Break>` written in a component's own body cannot break a loop
        // that encloses the invocation.
        yield* walk(children, table, named, new Set(scope), rootLexical(lexical.language));
        // After the element, because a component's result does not exist until
        // it has run: `<File as="x" />` beside `<Json value={x} />` is ordered,
        // and `<Json value={x} as="x" />` names nothing.
        if ("as" in segment.props) {
          const bound = capturedBinding(segment.props.as);
          if (bound === undefined) {
            throw new Refusal("binding");
          }
          scope.add(bound);
        }
        break;
      }
      default: {
        throw new Refusal("construct");
      }
    }
  }
}

/** Whether the host offers this entry fields its implementation can ask with. */
function readsFields(entry: Entry): boolean {
  return entry.fields === true && fieldsImplementation(entry.definition.fn) !== undefined;
}

/** Whether an element states a prop its component does not declare. */
function statesUndeclaredProp(segment: ComponentElement, declared: PropsSchema): boolean {
  const known = isJsonObject(declared.properties) ? declared.properties : {};
  return [...Object.keys(segment.props), ...Object.keys(segment.expressions)].some(
    (name) => name !== "as" && name !== "slot" && !Object.hasOwn(known, name),
  );
}

/** Whether a fragment under this table may write field declarations anywhere. */
function admitsFields(table: ReadonlyMap<string, Entry[]>): boolean {
  return [...table.values()].some((entries) =>
    entries.some((entry) => entry.forms.includes("paired") && readsFields(entry)),
  );
}

/**
 * The fields one admitted `<Elicit>` declares, held to everything their own
 * source decides.
 *
 * Data rather than invocations: nothing here joins the named components, so a
 * retained admission says what it always did and the exact source is what
 * carries the fields. A name the host admitted as some other component is not a
 * declaration, and an `<Elicit>` cannot read it as one.
 *
 * An expression's value is judged when the element runs, as any prop's is.
 */
function* fieldDeclarations(
  elements: readonly ComponentElement[],
  table: ReadonlyMap<string, Entry[]>,
  scope: ReadonlySet<string>,
): Operation<void> {
  if (elements.length === 0) {
    throw new Refusal("structure");
  }
  const fields: FormField[] = [];
  for (const element of elements) {
    const accepted = yield* declaredProps(element, table, scope);
    const items: Record<string, Json>[] = [];
    for (const item of element.children.filter(isFormItem)) {
      const choice = yield* declaredProps(item, table, scope);
      if ("label" in choice && "value" in choice) {
        items.push(choice);
      }
    }
    if ("name" in accepted) {
      fields.push(formField(element.name, { label: accepted.name, ...accepted }, items));
    }
  }
  try {
    formSchema(fields);
  } catch (error) {
    throw error instanceof ParseSchemaError ? new Refusal("structure") : error;
  }
}

/** The props one declaration states as literals, once its source is accepted. */
function* declaredProps(
  element: ComponentElement,
  table: ReadonlyMap<string, Entry[]>,
  scope: ReadonlySet<string>,
): Operation<Record<string, Json>> {
  const { name, props, expressions } = element;
  const declared = FORM_ELEMENTS.get(name);
  if (
    declared === undefined ||
    table.has(name) ||
    formElementViolation(element) !== undefined ||
    declared.form !== (element.selfClosing ? "self-closing" : "paired")
  ) {
    throw new Refusal("structure");
  }
  stated(element, scope);
  const { properties, required } = declared.props;
  const known = isJsonObject(properties) ? properties : {};
  if (Object.keys(expressions).some((prop) => !Object.hasOwn(known, prop))) {
    throw new Refusal("structure");
  }
  const literal = Array.isArray(required)
    ? required.filter((prop) => !(String(prop) in expressions))
    : [];
  try {
    return yield* validateProps(name, props, {
      ...declared.props,
      required: literal,
    });
  } catch (error) {
    throw error instanceof PropValidationError ? new Refusal("structure") : error;
  }
}

/**
 * The lexical facts a construct is decided against.
 *
 * Only what a construct's own rule actually consults. `<Break>` is legal
 * because a `<Loop>` encloses it lexically — not because one is running — so
 * that is a property of where it was written and travels down the walk.
 */
interface Lexical {
  readonly insideLoop: boolean;
  /**
   * Which constructs this admission's own language allows.
   *
   * A root and a fragment admit different constructs, so what may be written is
   * a property of the evaluation rather than of the record: the record's marker
   * says which kind it is, and this says what that kind may name. It travels
   * with the walk because every nested position is admitted under the same
   * language as the source that contains it.
   */
  readonly language: AdmissionLanguage;
  /**
   * Whether the next segment is written as a direct child of the source's own
   * top level.
   *
   */
  readonly topLevel: boolean;
}

/**
 * What encloses the fragment's own top level.
 *
 * A generated fragment is not a component body and not a value body: there is
 * no caller content for `<Content>` to project, no output region for
 * `<Output>` to select, and no value body for `<Return>` to answer. It is also
 * not inside a loop.
 */
function rootLexical(language: AdmissionLanguage): Lexical {
  return Object.freeze({ insideLoop: false, language, topLevel: false });
}

/**
 * What encloses the source's own top level.
 *
 * The one place a root may declare an output region. Everything else about it
 * is what `rootLexical` says.
 */
function topLevelLexical(language: AdmissionLanguage): Lexical {
  return Object.freeze({ insideLoop: false, language, topLevel: true });
}

/** Which constructs one admission's own language allows. */
type AdmissionLanguage = "fragment" | "root";

/** A typed empty table, so an absent one reads as no expressions rather than as `{}`. */
const NO_EXPRESSIONS: Record<string, string> = {};

/**
 * Every expression prop one element states, held to the fragment's own scope.
 *
 * Both readings of a brace, because the scanner splits them: a brace it could
 * read as JSON becomes a resolved prop with the original token kept beside it,
 * while anything else stays as expression text. Validating only the second
 * would admit whatever the first silently rewrote — `{1e999}`, which JSON has
 * no number for, resolves to `null` rather than refusing.
 */
function stated(segment: ComponentElement, scope: ReadonlySet<string>): void {
  const expressions = [
    ...Object.values(segment.expressions),
    ...Object.values(segment.authoredExpressions ?? NO_EXPRESSIONS),
  ];
  for (const expression of expressions) {
    try {
      validateDataExpression(expression, scope);
    } catch {
      throw new Refusal("expression");
    }
  }
}

/** The structural names that only their own parent may consume. */
const CONSUMED_BY_PARENT: ReadonlySet<string> = new Set([
  "Else",
  "Case",
  "Answer",
  "Spawn",
  "Catch",
  "Finally",
]);

/**
 * The structural names the generated root supplies no context for.
 *
 * Each of these is ordinary language wherever its context exists, and a
 * fragment is simply not that place. Refused as a structural mistake rather
 * than as a withheld permission, because nothing about the host's tables would
 * make one of them work.
 */
/**
 * The constructs no generated source has a caller for.
 *
 * `<Output>` is not among them any more: a root declares its own regions with
 * it. `<Content>` and `<Return>` stay unavailable to both kinds, because
 * neither has a caller to take content from nor a value body to answer.
 */
const NO_GENERATED_CONTEXT: ReadonlySet<string> = new Set(["Content", "Return"]);

/** Engine syntax supported at a valid placement in this generated language. */
export function generatedStructuralEntries(
  language: "fragment" | "root",
): readonly EngineSyntaxEntry[] {
  return STRUCTURAL_DECLARATIONS.filter(
    ({ name }) => !NO_GENERATED_CONTEXT.has(name) && (language === "root" || name !== "Output"),
  ).map(({ name }) => engineSyntaxEntry(name));
}

/**
 * One structural construct, held to the ordinary source rules.
 *
 * The rules come from `structural-rules.ts` — the same module ordinary
 * validation and expansion read — so a construct means one thing wherever it is
 * written. What is different here is only *when*: every branch, every `<Case>`,
 * every body and every path the run will not take is walked before the
 * fragment's first effect, so a prohibited component in an untaken branch
 * refuses the whole fragment rather than being discovered after an earlier read
 * already happened.
 *
 * What stays at runtime stays at runtime. A condition, a matcher, a `max` an
 * expression computes and a read that fails are values, and preflight proves
 * the source and the admission of every possible path without fabricating one.
 */
function* structural(
  segment: ComponentElement,
  table: ReadonlyMap<string, Entry[]>,
  named: Planned[],
  scope: Set<string>,
  lexical: Lexical,
): Operation<void> {
  const name = segment.name;
  // Consumed by the construct that gives them meaning, so reaching one here is
  // an element written where that construct is not.
  if (CONSUMED_BY_PARENT.has(name) || NO_GENERATED_CONTEXT.has(name)) {
    throw new Refusal("structure");
  }
  // Whatever this construct encloses is not the top level, whichever construct
  // it is. Settled once here so no branch below has to remember it.
  const inner: Lexical = lexical.topLevel ? { ...lexical, topLevel: false } : lexical;

  if (name === "Output") {
    // A root's own output declaration, and only there: a fragment renders what
    // it renders, and an `<Output>` written anywhere below the top level
    // declares nothing in an authored body either (`body-structure.ts`). The
    // props rule is that body's as well, read from the same function rather
    // than restated, because `<Output>` accepting a prop here and refusing one
    // there would be two contracts.
    if (lexical.language !== "root") {
      throw new Refusal("structure");
    }
    if (outputPropsViolation(segment) !== undefined) {
      throw new Refusal("structure");
    }
    // Transparent, because expansion expands the regions and the documentation
    // around them against one live environment in source order — so a binding a
    // region produces is visible after it, and preflight says the same.
    yield* transparent(segment.children, table, named, scope, inner);
    return;
  }

  // The construct's own props, over the bindings in effect where it was
  // written.
  stated(segment, scope);

  if (name === "Break") {
    refuseStructure(breakViolations(segment, lexical.insideLoop));
    return;
  }

  if (name === "If") {
    refuseStructure(ifPropsViolation(segment));
    if (!("condition" in segment.props) && !("condition" in segment.expressions)) {
      refuseStructure(ifConditionViolation(segment));
    }
    const structure = ifStructure(segment);
    refuseStructure(structure.violations);
    // Both arms, whichever the condition would select, and each from the same
    // incoming bindings. A prohibited component in the arm this run never
    // enters still refuses the whole fragment.
    yield* alternatives(
      [{ body: structure.whenTrue }, { body: structure.whenFalse }],
      table,
      named,
      scope,
      inner,
    );
    return;
  }

  if (name === "Try") {
    const structure = tryStructure(segment);
    refuseStructure(structure.violations);
    yield* transparent(structure.body, table, named, scope, inner);
    if (structure.catcher !== undefined) {
      const local = new Set(scope);
      if (structure.binding !== undefined) {
        local.add(structure.binding);
      }
      yield* transparent(structure.catcher.children, table, named, local, inner);
    }
    if (structure.finalizer !== undefined) {
      yield* transparent(structure.finalizer.children, table, named, scope, inner);
    }
    return;
  }

  if (name === "Switch") {
    const structure = switchStructure(segment);
    refuseStructure(structure.violations);
    const branches = [...structure.matching, ...(structure.fallback ? [structure.fallback] : [])];
    // Each branch is an alternative to the others, so each is checked from the
    // bindings that reach the `<Switch>` — including its matcher, which is the
    // branch's own expression and is validated whether or not the comparison
    // would ever reach it.
    yield* alternatives(
      branches.map((branch) => ({ matcher: branch.element, body: branch.element.children })),
      table,
      named,
      scope,
      inner,
    );
    return;
  }

  if (name === "Loop") {
    refuseStructure(loopViolations(segment));
    // An authored loop may omit its bound. Generated source may not: it runs
    // where it was produced, before anybody could decide it should run until
    // stopped.
    if (!loopStatesBound(segment)) {
      throw new Refusal("structure");
    }
    // Inside for the body alone: a `<Break>` after the loop is as stray as one
    // written where no loop ever was.
    yield* transparent(segment.children, table, named, scope, {
      ...lexical,
      insideLoop: true,
    });
    return;
  }

  if (name === "All") {
    const structure = allStructure(segment);
    refuseStructure(structure.violations);
    // Every child, before the fragment's first effect, and each from the
    // bindings that reach the `<All>`: the children run at the same time and
    // merge nothing back, so none of them may be proved against a binding
    // another one makes, and nothing any of them binds is visible afterwards.
    // The lexical facts reset with the boundary, exactly as the shared rule
    // above already refused a `<Break>` or `<Return>` that would cross it.
    const incoming: ReadonlySet<string> = new Set(scope);
    for (const spawn of structure.spawns) {
      yield* walk(
        spawn.element.children,
        table,
        named,
        new Set(incoming),
        rootLexical(lexical.language),
      );
    }
    return;
  }

  if (name === "PrintErrors") {
    refuseStructure(printErrorsViolations(segment));
    yield* transparent(segment.children, table, named, scope, inner);
    return;
  }

  if (name === "Answers") {
    refuseStructure(answersViolations(segment));
    // Its `<Answer>` children are the matchers; everything else is the region
    // whose elicitations they answer. Both are walked — the matchers because
    // which one is chosen is a runtime question, and the body because it is
    // ordinary segments.
    const body: Segment[] = [];
    for (const child of segment.children) {
      if (child.type === "component" && child.name === "Answer") {
        refuseStructure(answerViolations(child));
        stated(child, scope);
        yield* transparent(child.children, table, named, scope, inner);
        continue;
      }
      if (!isBlankText(child)) {
        body.push(child);
      }
    }
    yield* transparent(body, table, named, scope, inner);
    return;
  }

  if (name === "Let") {
    refuseStructure(letViolations(segment));
    yield* transparent(segment.children, table, named, scope, inner);
    // After its own body, like a component's `as`: a `<Let>` cannot name the
    // binding it is producing.
    const bound = letBindingName(segment);
    if (bound === undefined) {
      throw new Refusal("structure");
    }
    scope.add(bound);
    return;
  }

  if (name === "Each") {
    refuseStructure(eachViolations(segment));
    const item = eachItemBinding(segment);
    if (item === undefined) {
      throw new Refusal("structure");
    }
    // A fresh scope, seeded with what encloses the construct and the item this
    // iteration names. Nothing the body binds survives it: the body runs once
    // per item and may run no times at all, so a binding made inside it is not
    // something a later sibling can be promised. What the construct offers its
    // caller is the one capture it was asked for.
    const body = new Set(scope);
    body.add(item);
    yield* walk(segment.children, table, named, body, inner);
    const capture = eachCaptureBinding(segment);
    if (capture !== undefined) {
      scope.add(capture);
    }
    return;
  }

  // Every structural name is either handled above or refused above, and
  // `RESERVED_STRUCTURAL` is derived from the declarations, so a name added
  // there without a rule here arrives as an ordinary structural refusal rather
  // than as silently admitted syntax.
  throw new Refusal("structure");
}

/** One of several regions the run chooses between, with its own matcher. */
interface Alternative {
  /** The element carrying the branch's own expression, when it has one. */
  readonly matcher?: ComponentElement;
  readonly body: readonly Segment[];
}

/**
 * Regions the run chooses *between*, checked from one incoming snapshot.
 *
 * The alternatives of an `<If>` or a `<Switch>` are mutually exclusive, so none
 * of them may be checked against bindings another one produced: doing that in
 * source order would let the second arm read a binding only the first makes,
 * and admit a fragment whose second arm cannot run. Each is therefore walked
 * from the bindings that reach the construct.
 *
 * What they may all contribute is what comes *after*. Once every alternative
 * has been proved, the union of what they produce becomes visible past the
 * construct — the accepted runtime-dependent behavior, where reading a binding
 * only one alternative makes fails when the value is needed rather than at
 * preflight.
 */
function* alternatives(
  branches: readonly Alternative[],
  table: ReadonlyMap<string, Entry[]>,
  named: Planned[],
  scope: Set<string>,
  lexical: Lexical,
): Operation<void> {
  const incoming: ReadonlySet<string> = new Set(scope);
  const outgoing = new Set<string>();
  for (const branch of branches) {
    if (branch.matcher !== undefined) {
      stated(branch.matcher, incoming);
    }
    const region = new Set(incoming);
    yield* walk(branch.body, table, named, region, lexical);
    for (const bound of region) {
      if (!incoming.has(bound)) {
        outgoing.add(bound);
      }
    }
  }
  for (const bound of outgoing) {
    scope.add(bound);
  }
}

/**
 * A region that runs in the environment enclosing it.
 *
 * `<If>` arms, `<Case>` bodies, `<Loop>` and `<PrintErrors>` bodies and a
 * `<Let>` body are transparent: expansion expands them against the same live
 * environment, so a binding one of them produces is visible after the construct
 * and preflight says so too. Which arm actually ran is a runtime question, and
 * a fragment that reads a binding only one arm produces fails where it always
 * would — when the value is needed.
 */
function* transparent(
  segments: readonly Segment[],
  table: ReadonlyMap<string, Entry[]>,
  named: Planned[],
  scope: Set<string>,
  lexical: Lexical,
): Operation<void> {
  const region = new Set(scope);
  yield* walk(segments, table, named, region, lexical);
  for (const bound of region) {
    scope.add(bound);
  }
}

/** Refuse when the ordinary source rules found anything wrong. */
function refuseStructure(
  found: StructuralViolation | readonly StructuralViolation[] | undefined,
): void {
  if (found === undefined) {
    return;
  }
  if (Array.isArray(found) ? found.length > 0 : true) {
    throw new Refusal("structure");
  }
}

const GENERATED_XMD = "generated_xmd";

/**
 * The two record shapes this build writes and reads.
 *
 * A fixed marker rather than a version to negotiate: every record carries it,
 * and a record carrying anything else — the untagged #369 shape, the tagged one
 * whose identities were structural records of an origin, a key and a revision,
 * or the marker-3 one carrying a Workspace basis and a request inventory — is a
 * shape whose rules this build does not know. Such a record is refused as
 * unreadable history, before the admission it would have restored performs
 * anything, rather than being migrated or read in part.
 *
 * A fragment and a root hold the same ordered fields and differ by marker
 * alone. That is deliberate: the two admit different constructs, so they are
 * different grants, and the marker is what says which one a record is. A
 * marker-4 record cannot authorize a root and a marker-5 record cannot
 * authorize a fragment — including when their source and selected rows are
 * equal — so neither needs a context member, a defaulted field or a
 * conversion to tell them apart, and marker 4's closed shape is exactly what
 * it already was.
 */
/** What a root whose captured implementations no longer belong to a run refuses with. */
const REVOKED_IMPLEMENTATIONS =
  "the generated components this root was admitted under belong to an execution that has ended.";

const FRAGMENT_RECORD = 4;
const ROOT_RECORD = 5;

/** Which of the two a record is expected to be, at the result and its policy. */
type RecordMarker = typeof FRAGMENT_RECORD | typeof ROOT_RECORD;

/**
 * What the durable admission records for this source.
 *
 * A refusal is a value rather than a failure. Throwing out of a durable
 * executor journals the error *and its stack*, which for a refusal caused by
 * untrusted input would put host paths in the run's history to say something
 * one word already says.
 */
function* admitSource(
  id: string,
  source: string,
  table: ReadonlyMap<string, Entry[]>,
  policy: Policy,
  marker: RecordMarker,
  language: AdmissionLanguage,
): Operation<DurableJson> {
  try {
    const { named } = yield* preflight(id, source, table, language);
    return parseJson({
      version: marker,
      decision: "admitted",
      source,
      named: named.map((entry) => ({
        name: entry.name,
        identity: entry.identity,
        form: entry.form,
      })),
      policy: policyRecord(policy, marker),
    });
  } catch (error) {
    if (error instanceof Refusal) {
      return parseJson({
        version: marker,
        decision: "refused",
        construct: error.construct,
      });
    }
    throw error;
  }
}

/**
 * Decide this fragment, once, and keep the decision.
 *
 * The walk runs inside the executor, so a continuation restores what was
 * decided without reading the current source at all.
 */
function* persistAdmission(
  id: string,
  source: string,
  table: ReadonlyMap<string, Entry[]>,
  policy: Policy,
  position: Readonly<SourcePosition> | undefined,
  marker: RecordMarker,
  language: AdmissionLanguage,
): Operation<Json> {
  const sourceOwner = yield* SourceOwner.get();
  const stored = yield createDurableOperation<DurableJson>(
    {
      type: GENERATED_XMD,
      name: `generated:${id}`,
      input: policyRecord(policy, marker),
      ...sourceOwnerDescription(position, sourceOwner),
    },
    () => admitSource(id, source, table, policy, marker, language),
  );
  return parseJson(stored);
}

/**
 * The decision this run recorded, read back from the journal.
 *
 * Parsed rather than trusted: a replay hands back whatever the history holds,
 * and a record somebody else wrote is not an admission because it happens to
 * have the right keys.
 */
function readAdmission(value: Json, marker: RecordMarker): RetainedAdmission | undefined {
  if (!isJsonObject(value)) {
    return undefined;
  }
  // Marked at the result level as well as inside the policy, and both have to
  // be the expected one: a record missing either marker, carrying another
  // build's, or carrying the other evaluation kind's describes no shape this
  // call has. Cross-kind refuses here, before anything is performed.
  if (value.version !== marker) {
    return undefined;
  }
  const { decision } = value;
  if (decision === "refused") {
    if (!exactly(value, ["version", "decision", "construct"])) {
      return undefined;
    }
    const { construct } = value;
    return typeof construct === "string" && isConstruct(construct)
      ? { decision, construct }
      : undefined;
  }
  if (decision !== "admitted") {
    return undefined;
  }
  if (!exactly(value, ["version", "decision", "source", "named", "policy"])) {
    return undefined;
  }
  const { source } = value;
  if (typeof source !== "string") {
    return undefined;
  }
  const invocations = readNamed(value.named);
  const retained = readPolicy(value.policy, marker);
  if (invocations === undefined || retained === undefined) {
    return undefined;
  }
  return { decision, source, named: invocations, policy: retained };
}

/** Whether a retained string names one of the construct classes this version has. */
function isConstruct(value: string): value is Construct {
  return Object.hasOwn(CONSTRUCT, value);
}

/**
 * Expand the admitted fragment through ordinary durable XMD effects.
 *
 * The import provider installs at `min` on this scope alone, so it answers
 * ahead of the execution's own terminal and is gone when the fragment is. It
 * reaches no component search path: what a name resolves to is the pinned
 * identity or nothing.
 *
 * Errors here fail rather than print. A printed error is something an author
 * reads and acts on; a generated fragment has no author, and a refusal that
 * rendered as text would leave every element after it still running — which is
 * the partial effect the whole-fragment preflight exists to prevent.
 */
function expand(
  id: string,
  segments: Segment[],
  named: readonly Planned[],
  language: AdmissionLanguage,
  componentRouting: ComponentRouting | undefined,
  syntax: SyntaxReference | undefined,
  /**
   * Where a root's rendering accumulates.
   *
   * Allocated by the caller so a failure partway still leaves it holding what
   * the root produced before it — the same reason the document root allocates
   * its own owner outside the expansion.
   */
  owner: Segment[] | undefined,
  filesystem?: FilesystemExpansion,
): Operation<string> {
  return scoped(function* () {
    yield* SourceOwner.set(undefined);
    // A root selects what it renders, so a failure inside it renders as the
    // document's own partial output rather than throwing the whole evaluation
    // away. A fragment is admitted *into* a document and keeps throwing.
    yield* ErrorMode.set(language === "root" ? "output" : "throw");
    if (language === "root") {
      // A root begins with an empty binding environment, and this is what makes
      // that true rather than assumed. Interpolation reads whatever environment
      // it finds through the component Api, so a root evaluated inside a host
      // component's invocation would otherwise resolve *that* document's
      // bindings: a response could read one by naming it, and a captured entry
      // draft could carry one out. With an environment of its own the only
      // names a root resolves are the ones it bound itself, and every other
      // brace renders exactly as written.
      //
      // A fragment is deliberately left as it was. It is admitted into a
      // document and expands against that document's environment, which is why
      // its own rule is that it may not read a binding through interpolation at
      // all; changing what it sees would change released fragment behavior.
      const isolated = propsEnvironment({});
      liveEnvironment(isolated);
      yield* Component.around({ env: () => isolated }, { at: "min" });
    }
    // The admission this fragment was evaluated under, reported for the length
    // of the fragment. Named documentation stays with the enclosing owner, so a
    // generated body can still be told about a component it may not run.
    if (syntax !== undefined) {
      yield* useNarrowedSyntax(syntax);
    }
    // Every expression this expansion resolves — an ordinary prop and a
    // declared capture alike — reads the declarative grammar rather than the
    // trusted-document evaluator. Set on this scope, so it ends with the
    // fragment and reaches nothing the document expands afterwards.
    yield* GeneratedDataExpressions.set(true);
    const resolution = new GeneratedComponentResolution(named, componentRouting);
    yield* Component.around(
      {
        // deno-lint-ignore require-yield
        *importComponent([name], _next) {
          return resolution.issue(name);
        },
      },
      { at: "min" },
    );
    // No enclosing identity table: protected invocation domains travel only
    // through the narrowed route. Import and form selection belong to this
    // source, while the reference preserves the admitting site's documentation.
    //
    // Named once because both expansion paths below pass the same one: a
    // declaring root and everything else have to run under one environment or
    // they are two languages.
    const environment: ExecutionEnvironment = {
      componentResolution: resolution,
      forms: resolution.forms,
      // Generated source writes the admitted composition table and nothing
      // else, so it declares none. The empty catalog states that explicitly
      // rather than inheriting the host's: a generated execution environment
      // admits no installed structural syntax.
      declarations: new ExecutionDeclarationCatalog([], []),
      invokeGeneratedComponent: (
        fn: unknown,
        invocation: ComponentInvocation,
        body: Operation<unknown>,
      ) => resolution.invoke(fn, invocation, body),
      ...(componentRouting === undefined ? {} : { componentRouting }),
      ...(syntax === undefined ? {} : { syntax }),
    };
    const path = extendPath("", { f: "gen", id });
    const counter = createBlockCounter();
    if (language === "root" && bodyHasOutput(segments)) {
      // A root declaring `<Output>` selects what renders, and
      // selecting needs the whole body: `expandBody` executes the
      // documentation around the regions and emits the regions, exactly as the
      // document root does, so one rule decides what a root renders.
      yield* expandBody(
        segments,
        [],
        {},
        {},
        new Set<string>(),
        counter,
        undefined,
        undefined,
        owner,
        path,
        undefined,
        environment,
        undefined,
        undefined,
        filesystem,
      );
      return renderSegments(owner ?? []);
    }
    const expanded = yield* expandSegmentsWithin(
      segments,
      {},
      {},
      new Set<string>(),
      counter,
      owner,
      path,
      0,
      undefined,
      environment,
      // No execution terminal: this fragment's imports are answered by the
      // narrowed provider installed above, and it inherits nothing of the
      // document execution that admitted it.
      undefined,
      // A generated fragment is the engine's own text, so it owns no value body
      // and a <Return> written into it satisfies no declaration.
      undefined,
      filesystem,
    );
    return renderSegments(expanded);
  });
}

/**
 * Admit one generated fragment and perform what it asks for.
 *
 * An `Operation`, so its durable records belong to the caller's own durable
 * sequence: a document reaches it through the host-declared
 * `<Evaluate>` component inside the owning document expansion, and the
 * admission together with every durable effect the admitted fragment performs
 * is offered inline there, in authored order. A partial continuation offers
 * the same sequence and restores the admission and every effect that already
 * committed rather than performing them again.
 *
 * What it answers with is the fragment's rendered text.
 */
export function evaluateGeneratedXmd(request: GeneratedFragmentRequest): Operation<string> {
  return evaluateProtectedGeneratedXmd(request, undefined, undefined);
}

/** Canonical Evaluate's internal handoff; absent from the public host surface. */
export function* evaluateProtectedGeneratedXmd(
  request: GeneratedFragmentRequest,
  componentRouting: ComponentRouting | undefined,
  syntax: SyntaxReference | undefined,
  filesystem?: FilesystemExpansion,
): Operation<string> {
  return yield* evaluateGenerated(
    request,
    "fragment",
    FRAGMENT_RECORD,
    componentRouting,
    syntax,
    undefined,
    undefined,
    filesystem,
  );
}

/**
 * Admit one generated source and perform what it asks for.
 *
 * One body for both kinds, because they are one admission: the same durable
 * record, the same exact-terms comparison and the same pinned resolution. What
 * differs is the language the walk admits, the marker the record carries, and
 * where a root's rendering goes — and a root's route and reference are derived
 * here rather than handed in, because this is where its admitted table exists.
 */
function* evaluateGenerated(
  request: GeneratedFragmentRequest,
  language: AdmissionLanguage,
  marker: RecordMarker,
  componentRouting: ComponentRouting | undefined,
  syntax: SyntaxReference | undefined,
  rendering: RootRendering | undefined,
  /** What this root was resolved to, for a root evaluation. */
  resolved?: ResolvedRoot,
  filesystem?: FilesystemExpansion,
): Operation<string> {
  const allow = selection(request.allow);
  const entries = selectedEntries(request, allow);
  const table = admitted(entries);
  const policy = currentPolicy(allow, entries);
  // A fragment's pair arrives already narrowed, from the protected site
  // canonical `<Evaluate>` holds. A root's is derived here.
  let narrowed = componentRouting;
  let reference = syntax;
  if (resolved !== undefined) {
    if (!resolved.live()) {
      throw new GeneratedXmdError(REVOKED_IMPLEMENTATIONS);
    }
    // Seeded with the exact implementations this root admitted. Closed rather
    // than revoked, and registered before anything expands: cleanups
    // registered later unwind first, so the route outlives every body inside
    // it and a wrapper kept past this root answers for nothing while the
    // execution stays open for the next one.
    const route = resolved.componentRouting.narrow(entries.map((entry) => entry.definition.fn));
    yield* ensure(() => {
      route.close();
    });
    narrowed = route;
    // Narrowing is the reference's own operation, exactly as a fragment's is,
    // and for the same reason: what this source may *write* is its admitted
    // table, while what it may *read about* is the vocabulary its execution
    // captured — every bootstrapped package's chapter included, each entry
    // reported with its availability here.
    // The captured entries this root was selected from, which is the shape
    // `admittedSymbols` already describes an evaluation's vocabulary with — the
    // same call the authored site makes, so one description mechanism answers
    // for both kinds.
    reference = resolved.reference?.available(
      admittedSymbols(resolved.describing),
      generatedStructuralEntries("root"),
    );
  }

  const stored = yield* persistAdmission(
    request.id,
    request.source,
    table,
    policy,
    request.position,
    marker,
    language,
  );
  const decided = readAdmission(stored, marker);
  if (decided === undefined) {
    throw new GeneratedXmdError(UNREADABLE);
  }
  if (decided.decision === "refused") {
    // The one failure in this function that is a refusal of the request itself:
    // its own text was wrong. Everything below — a moved ceiling, changed
    // source, an unreadable record — is this run's history rather than anything
    // the request asked for, and is deliberately left unmarked so a caller
    // reading the classification cannot mistake one for the other.
    const refusal = markGeneratedRequestRefusal(
      new GeneratedXmdError(CONSTRUCT[decided.construct]),
      CONSTRUCT[decided.construct],
    );
    // Read from this request's source, which the retained refusal was decided
    // about, and handed back to a root's host alone.
    if (rendering !== undefined && decided.construct === "component") {
      rendering.unknownSyntax(unknownSyntax(request.source, table));
    }
    throw refusal;
  }
  // Before a single component is invoked or a single effect is performed: a
  // retained admission is a grant whose selected spellings, identities,
  // effects and classes must be stated exactly again. A run that moved any of
  // them is asking for a different grant.
  if (!policyHolds(decided.policy, policy)) {
    throw new GeneratedXmdError(CEILING);
  }
  // And for the exact text, on the same terms as the selection. An admission is
  // a decision about one fragment; a caller now holding a different one is
  // asking for a decision that was never made, so it refuses here rather than
  // quietly expanding the retained copy in its place.
  if (decided.source !== request.source) {
    throw new GeneratedXmdError(STALE_TEXT);
  }

  // The retained source is what expands, so a continuation runs exactly the
  // bytes this run admitted rather than a caller's copy of them.
  //
  // The policy holds, so what this run refuses in a source it admitted is a
  // field its host no longer presents: a different grant, like any other.
  let restored: Preflight;
  try {
    restored = yield* preflight(request.id, decided.source, table, language);
  } catch (error) {
    throw error instanceof Refusal ? new GeneratedXmdError(CEILING) : error;
  }
  // Read from the admitted segments, which is the same reading `expand` selects
  // regions with, and reported before the first effect so a failure partway
  // still describes the root truthfully.
  rendering?.declared(bodyHasOutput(restored.segments));
  return yield* expand(
    request.id,
    restored.segments,
    restored.named,
    language,
    // Core-private arguments, as a fragment's narrowed pair already are: a
    // root's route holds its one canonical implementation and nothing else,
    // and neither reaches the environment by any other path.
    narrowed,
    reference,
    rendering?.owner,
    filesystem,
  );
}

/**
 * Whether this failure is the request's own rather than this run's.
 *
 * Almost everything that leaves the expansion of an admitted root is the
 * request's: source core refused, an element that failed on its own terms, a
 * host control that declined what the source asked for. Those are what a
 * caller decides about, so they come back as a value.
 *
 * Four kinds are not, and each keeps the classification it already has. They
 * are asked about by kind rather than by position, because every one of them
 * can arrive wrapped around a failure of the root's own, and the wrapper's
 * shape must not decide which is reported (`errors.ts`):
 *
 * - a **durability failure** — the journal no longer describes this run, so
 *   there is no root whose outcome this could be;
 * - a **Files infrastructure failure** — a provider is absent or broke its own
 *   contract, which is not something generated source could have caused;
 * - a **secret-policy failure** — the one decision that must not become a
 *   correctable answer, because correcting it is asking again for the
 *   publication it refused; and
 * - a **teardown failure** — work the root owned did not finish unwinding, and
 *   a rendering reported beside that would describe a root still running.
 */
function ordinaryGeneratedFailure(error: unknown): boolean {
  if (error instanceof InvocationTeardownError) {
    return false;
  }
  if (durabilityFailure(error) !== undefined || filesFatalFailure(error) !== undefined) {
    return false;
  }
  return firstCause(error, secretPolicyFailure) === undefined;
}

/** The secret-policy refusal this failure carries, if any. */
function secretPolicyFailure(candidate: unknown): Error | undefined {
  return candidate instanceof SecretDetectedError || candidate instanceof SecretScannerError
    ? candidate
    : undefined;
}

/**
 * What a host is told about an ordinary failure.
 *
 * The canonical sentence and nothing around it. A stack names host paths, a
 * cause graph carries whatever the elements were holding, and the generated
 * source is the one thing a diagnostic about generated source must not echo.
 * A document failure answers with the sentence the error mode already settled,
 * which is what an operator reading a printed error would have read.
 */
function safeDiagnostic(error: unknown): string {
  const documented = documentationFailure(error);
  if (documented !== undefined) {
    return documented.message;
  }
  return error instanceof Error ? error.message : String(error);
}
/**
 * Admit one generated root and perform what it asks for.
 *
 * The same admission, the same durable record and the same pinned resolution a
 * fragment gets, in the one context that supplies `<Output>`. What it answers
 * with is the root's canonical rendering and whether the root chose it, so a
 * host can tell an empty region from no region at all without reading the
 * source itself.
 *
 * An ordinary failure of the request — source core refused, or work the root's
 * own elements failed at — comes back as `Err` carrying a
 * {@link GeneratedXmdRootError}, because deciding what to do about generated
 * source that did not work is the caller's. A failure of *this run* does not:
 * a journal that no longer describes the run, a Files provider that is not
 * there and a teardown that failed each keep the classification they already
 * have, so a host cannot mistake one for a response worth correcting.
 */
function* evaluateRoot(
  request: GeneratedXmdRequest,
  binding: GeneratedRootBinding,
): Operation<Result<GeneratedXmdRootResult>> {
  // Allocated out here, so a failure partway leaves this frame holding exactly
  // what the root rendered before it. The flag is read from the source core
  // admitted rather than from the caller's copy, and it is the same reading
  // `expand` selects regions with.
  const owner: Segment[] = [];
  let hasOutput = false;
  let admitted = false;
  let unknown: readonly string[] | undefined;
  try {
    // Resolved inside the boundary, and once. Once, because the tables this
    // root is admitted from and the entries its vocabulary is described with
    // are two readings of one selection, and a second call could answer
    // differently. Inside, because resolving a class the host installed
    // nothing for refuses *this request*: the caller asked for something the
    // captured selection does not offer, which is an answer about the request
    // rather than a failure of the execution holding it.
    const selected = binding.select(selection(request.allow));
    const output = yield* scoped(function* (): Operation<string> {
      return yield* evaluateGenerated(
        {
          id: request.id,
          source: request.source,
          // The selection its execution captured, resolved for the classes
          // this root asked for, canonical `<Syntax />` already among them.
          observations: selected.observations,
          ...(selected.mutations.length === 0 ? {} : { mutations: selected.mutations }),
          ...(request.allow === undefined ? {} : { allow: request.allow }),
          ...(request.position === undefined ? {} : { position: request.position }),
        },
        "root",
        ROOT_RECORD,
        undefined,
        undefined,
        {
          owner,
          declared: (value) => {
            admitted = true;
            hasOutput = value;
          },
          unknownSyntax: (names) => {
            unknown = names;
          },
        },
        {
          describing: selected.describing,
          componentRouting: binding.componentRouting,
          reference: binding.reference,
          live: binding.live,
        },
        binding.filesystem,
      );
    });
    return Ok({ output, hasOutput });
  } catch (error) {
    if (!ordinaryGeneratedFailure(error)) {
      throw error;
    }
    // Only for a root that passed admission. A refusal performed nothing, so
    // reporting an empty rendering for it would be reporting something that
    // never happened — and an admitted root that failed before rendering
    // anything still began, which is what tells a host the two apart.
    const partial: GeneratedXmdRootResult | undefined = admitted
      ? { output: renderSegments(owner), hasOutput }
      : undefined;
    return Err(new GeneratedXmdRootError(safeDiagnostic(error), partial, unknown));
  }
}

/**
 * Bind one execution's root evaluator to the authority that execution captured.
 *
 * Core-private, and the whole of the handoff: canonical execution calls this
 * once, with the values it alone holds, and what comes back is one operation. A
 * trusted host handle receives that operation and nothing behind it — no
 * protected definition, no route, no domain, no identity holder and no
 * documentation index — so the public method can evaluate a root and cannot
 * describe, re-register or widen what it evaluates under.
 *
 * There is no siteless form. A root that narrowed from nothing would have to
 * mint a second Syntax implementation and read core's own asset for its
 * chapters, which is exactly the arrangement that reported a bootstrapped
 * package's component as undocumented.
 */
export function bindGeneratedRootEvaluator(
  binding: GeneratedRootBinding,
): (request: GeneratedXmdRequest) => Operation<Result<GeneratedXmdRootResult>> {
  return (request) => evaluateRoot(request, binding);
}
