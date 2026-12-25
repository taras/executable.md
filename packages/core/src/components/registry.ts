import search, { props as searchProps } from "./Search.ts";
/**
 * The components core supplies (spec §5.3).
 *
 * They resolve no source file: each is already in the module graph, so it ships
 * in the compiled binary and every published package without a search path or a
 * bundling step.
 *
 * They are ordinary **defaults**, not reserved names. A repository component
 * with one of these names is chosen ahead of the default, exactly as it would
 * be ahead of any other package's registration. Nothing here reserves a name a
 * document cannot take back.
 *
 * This is the terminal of `selectComponent()` rather than an installation, so
 * execution and inspection resolve against the same defaults without either one
 * having to install them.
 *
 * The components core supplies are not all here. `<File>`, `<File.Delete>`,
 * `<Dir>`, `<Syntax />` and `<Evaluate>` are names canonical core reserves
 * (`protected.ts`), so they are answered above every registry rather than from
 * one — which is why `CORE_COMPONENT_NAMES` below is the registrations alone
 * and documentation reads a wider set.
 */

import type { ComponentRegistry, FunctionComponentDefinition, RegistryEntry } from "../types.ts";
import { form as codeBlockForm, props as codeBlockProps } from "./CodeBlock.ts";
import Elicit, {
  generated as elicitGenerated,
  props as elicitProps,
  returns as elicitReturns,
} from "./Elicit.ts";
import Cwd, { props as cwdProps, generated as cwdGenerated } from "./Cwd.ts";
import TempDir, { props as tempDirProps } from "./TempDir.ts";
import { FORM_ELEMENTS, FORM_INPUT, FORM_ITEM, FORM_SECRET, FORM_SELECT1 } from "./FormFields.ts";
import { form as failForm, props as failProps } from "./Fail.ts";
import Fetch, { generated as fetchGenerated, props as fetchProps } from "./Fetch.ts";
import { form as fileCopyForm, props as fileCopyProps } from "./FileCopy.ts";
import Glob, {
  generated as globGenerated,
  props as globProps,
  returns as globReturns,
} from "./Glob.ts";
import Json, { props as jsonProps } from "./Json.ts";
import Query, { props as queryProps, generated as queryGenerated } from "./Query.ts";
import Yaml, { props as yamlProps } from "./Yaml.ts";
import Parse, { props as parseProps, returns as parseReturns } from "./Parse.ts";
import SafeParse, { props as safeParseProps, returns as safeParseReturns } from "./SafeParse.ts";
import Slice, { props as sliceProps } from "./Slice.ts";
import { form as sleepForm, props as sleepProps } from "./Sleep.ts";
import Scenario, { scenarioProps } from "./Scenario.ts";
import Test, { props as testProps } from "./Test.ts";
import { parseJsonObject } from "../json.ts";
import { declaredForms, formDispatcher } from "../invocation-identity.ts";
import { documented } from "./documentation.ts";
import { admitGeneratedForms } from "./generated-metadata.ts";
import type { GeneratedForms } from "./generated-metadata.ts";
import type { FirstPartyDocumentation } from "./documentation.ts";
import type {
  FormDeclaration,
  FunctionComponent,
  InvocationForm,
  PropsSchema,
  ReturnsSchema,
} from "../types.ts";

/** The origin every core component reports to inspection. */
export const CORE_ORIGIN = "@executablemd/core";

/**
 * What a core default declares beyond its name, function and props schema.
 *
 * Both members are what a `registerComponents()` registration may declare and a
 * props schema cannot describe, spelled the same way here so core's own
 * defaults and a host's registrations reach expansion through one shape.
 */
interface CoreOptions {
  returns?: ReturnsSchema;
  captures?: readonly string[];
  /**
   * The generated use each authored form is offered for.
   *
   * On the registration that owns the implementation, because that is what a
   * generated table admits: `<Glob />`, `<Fetch />` and `<Elicit>` are offered,
   * each in the one spelling it is written in, and every other core default
   * offers none.
   */
  generated?: GeneratedForms;
  /**
   * The forms this component accepts, when it is form-sensitive without being
   * a dispatcher.
   *
   * A component that hands over a `FormDeclaration` needs none of this: its
   * forms are read off that declaration below. This is for one that refuses a
   * form in its own body — `<Json>`, which will not render content — so what it
   * accepts and what it says it accepts are still written once each and agree.
   */
  forms?: readonly InvocationForm[];
}

/**
 * One core default, with its implementation normalized here.
 *
 * A component that declares an authored form hands over a declaration and this
 * builds the dispatcher — in the copy of core that will perform the execution,
 * which is the whole point (`invocation-identity.ts`). A component that
 * declares nothing is form-insensitive and its function is used as it is.
 *
 * The accepted forms are read off that same declaration rather than restated,
 * so `<Fail>`'s and `<CodeBlock>`'s one accepted form each is documented by the
 * value that dispatches it. Each registration specifies which prose it
 * contributes to the catalog.
 */
function core(
  name: string,
  implementation: FunctionComponent | FormDeclaration,
  props: PropsSchema,
  documentation: FirstPartyDocumentation,
  options: CoreOptions = {},
): [string, RegistryEntry] {
  const declaration = typeof implementation === "function" ? undefined : implementation;
  const fn = typeof implementation === "function" ? implementation : formDispatcher(implementation);
  const { returns, captures, generated } = options;
  const forms = declaration === undefined ? options.forms : declaredForms(declaration);
  // Read through the same validator a host's registration is, where it is
  // declared: a core default's offered spellings are part of what every
  // execution resolves, so a malformed one refuses here rather than at the
  // first table that admits the name.
  const offered = generated === undefined ? undefined : admitGeneratedForms(generated, forms);
  if (offered !== undefined && !offered.ok) {
    throw new Error(`canonical core's <${name}> ${offered.error.message}`);
  }
  return [
    name,
    {
      default: {
        definition: {
          kind: "function",
          name,
          props,
          ...(returns === undefined ? {} : { returns }),
          ...(captures === undefined ? {} : { captures }),
          ...(forms === undefined ? {} : { forms }),
          ...(offered === undefined || !offered.ok ? {} : { generated: offered.value }),
          ...documented(documentation),
          fn,
        },
        origin: CORE_ORIGIN,
      },
    },
  ];
}

/** One element of a form, which binds nothing and shows no content of its own. */
function formElement(name: string, description: string): [string, RegistryEntry] {
  const element = FORM_ELEMENTS.get(name);
  if (element === undefined) {
    throw new Error(`canonical core's <${name}> is not a form element.`);
  }
  return core(
    name,
    element.fn,
    parseJsonObject(element.props),
    { description, as: null, context: null },
    { forms: [element.form] },
  );
}

/**
 * The one name canonical core registers `<Elicit>` under.
 *
 * Stated here rather than spelled at each use, because two places depend on it
 * being exactly this: the registration below, and the evaluation-profile entry
 * that admits core's own answer for it to a generated fragment.
 */
export const ELICIT_COMPONENT = "Elicit";

/**
 * The exact definition canonical core registered for this name.
 *
 * Read by evaluation-profile capture, and by nothing else: a component-answer
 * entry naming core's own identity is admitted only when what the import chain
 * produced *is* this object. A registration a nested scope layered over, a
 * repository component of the same name and a middleware's replacement are all
 * other objects, so none of them receives the grant.
 */
export function coreComponentDefinition(name: string): FunctionComponentDefinition | undefined {
  const entry = CORE_REGISTRY.get(name)?.default;
  return entry === undefined ? undefined : entry.definition;
}

/**
 * The definition a nested field declaration resolves to in generated XMD.
 *
 * No table admits these names and no identity is retained for them: they are
 * data the admitted `<Elicit>` around them reads.
 */
export function formElementDefinition(name: string): FunctionComponentDefinition | undefined {
  return FORM_ELEMENTS.has(name) ? coreComponentDefinition(name) : undefined;
}

export const CORE_REGISTRY: ComponentRegistry = new Map<string, RegistryEntry>([
  core(
    ELICIT_COMPONENT,
    Elicit,
    parseJsonObject(elicitProps),
    {
      description:
        'Ask a person a structured question. `<Elicit schema={decision} as="answer">…</Elicit>` ' +
        "shows the content as the request. To ask with fields instead of a schema, leave " +
        '`schema` out and write `<Form.Input name="version" label="Version" />` directly in ' +
        "the content.",
      as: "Required. The validated answer, as a structured value.",
      context: "The request message the person is shown.",
    },
    {
      returns: parseJsonObject(elicitReturns),
      generated: elicitGenerated,
    },
  ),
  formElement(
    FORM_INPUT,
    "Add a field to the form an `<Elicit>` asks with. " +
      '`<Form.Input name="rollout" label="Rollout" type="number" required />` is written ' +
      "directly in the content of an `<Elicit>` that has no `schema`. `name` is the " +
      "answer's property. A field left empty that is not `required` is absent from it. " +
      '`type="boolean"` is a checkbox, which answers `false` until it is checked.',
  ),
  formElement(
    FORM_SELECT1,
    "Ask for one of several choices in the form an `<Elicit>` asks with. " +
      '`<Form.Select1 name="channel" label="Channel"><Form.Item label="Stable" value="stable" />' +
      "</Form.Select1>` answers with the chosen item's `value`.",
  ),
  formElement(
    FORM_ITEM,
    "One choice of a `<Form.Select1>`, written directly inside it. " +
      '`<Form.Item label="Stable" value="stable" />` shows `label` and answers `value`.',
  ),
  formElement(
    FORM_SECRET,
    "Ask for a password in the form an `<Elicit>` asks with. " +
      '`<Form.Secret name="token" label="Release token" required />` hides what is typed, and ' +
      "the value is never recorded.",
  ),
  core(
    "Cwd",
    Cwd,
    parseJsonObject(cwdProps),
    {
      description:
        "Read the working directory. `<Cwd />` renders its path without adding a newline.",
      as: "Optional. Captures the directory path instead of emitting it.",
      context: null,
    },
    { forms: ["self-closing"], generated: cwdGenerated },
  ),
  core("TempDir", TempDir, parseJsonObject(tempDirProps), {
    description:
      "Run work in a temporary working directory. `<TempDir>…</TempDir>` expands its content " +
      "with the temporary directory as the working directory, so `<File>` and commands inside " +
      "write there rather than in the current one. `<TempDir />` renders the path instead.",
    as: "Optional. Captures the rendered directory path instead of emitting it.",
    context: "Markdown expanded with the temporary directory as its working directory.",
  }),
  core("Sleep", sleepForm, parseJsonObject(sleepProps), {
    description:
      'Wait before continuing. `<Sleep duration="5s" />` delays the elements after it; a ' +
      "`<Spawn>` running beside it in `<All>` keeps going. Write durations like `500ms`, " +
      "`30s` or `5min`.",
    as: null,
    context: null,
  }),
  core("Fail", failForm, parseJsonObject(failProps), {
    description:
      "Stop authored work with an actionable failure. " +
      '`<Fail message="No acceptable candidate was approved." />` raises the message where it ' +
      "is written.",
    as: null,
    context: null,
  }),
  core(
    "Fetch",
    Fetch,
    parseJsonObject(fetchProps),
    {
      description:
        'Fetch a URL. `<Fetch url="https://example.com/status" as="response" />` binds the ' +
        "response, and any status is data you can branch on. Without `as`, a non-2xx status " +
        "fails. Only GET and HEAD methods currently supported.",
      as:
        "Optional. Captures the response, which is what makes a non-2xx status data instead " +
        "of a failure.",
      context: null,
    },
    {
      generated: fetchGenerated,
    },
  ),
  core(
    "Search",
    search,
    parseJsonObject(searchProps),
    {
      description:
        'Find literal text in project files with `<Search query="error message" as="page" />`.',
      as: "Capture the bounded matches and continuation.",
      context: null,
    },
    { forms: ["self-closing"] },
  ),
  core("File.Copy", fileCopyForm, parseJsonObject(fileCopyProps), {
    description: null,
    as: null,
    context: null,
  }),
  core(
    "Glob",
    Glob,
    parseJsonObject(globProps),
    {
      description:
        'List files by pattern. `<Glob include={["**/*.md"]} as="docs" />` matches paths ' +
        "relative to the working directory. The list is sorted. Directories and symbolic " +
        "links are never results.",
      as: "Required. The matched paths, as a string array.",
      context: null,
    },
    {
      returns: parseJsonObject(globReturns),
      generated: globGenerated,
    },
  ),
  core("CodeBlock", codeBlockForm, parseJsonObject(codeBlockProps), {
    description:
      "Show arbitrary text as a fenced Markdown code block. " +
      '`<CodeBlock value={source} language="markdown" />` chooses a fence the value cannot ' +
      "close.",
    as: "Optional. Captures the exact fenced Markdown instead of emitting it.",
    context: null,
  }),
  core("Slice", Slice, parseJsonObject(sliceProps), {
    description:
      "Show a window of rendered text. " +
      "`<Slice offset={-4096} length={4096}>…</Slice>` counts Unicode code points and labels " +
      "partial excerpts.",
    as: "Optional. Captures the resulting text, including any range note, instead of emitting it.",
    context: "The content whose completed rendering the window is taken from.",
  }),
  core(
    "Json",
    Json,
    parseJsonObject(jsonProps),
    {
      description:
        "Render a value as JSON text. `<Json value={config} />` writes the JSON where you " +
        "put it.",
      as: "Optional. Captures the JSON text instead of emitting it.",
      context: null,
    },
    { captures: ["value"], forms: ["self-closing"] },
  ),
  core(
    "Query",
    Query,
    parseJsonObject(queryProps),
    {
      description:
        "Select part of a value with a yq expression. " +
        '`<Query value={packageText} yq="from_json | .scripts" as="scripts" />` binds the ' +
        "scripts object; the same element without `as` writes the selected value as JSON. " +
        "Text is decoded only where the expression says `from_json` or `from_yaml`, and an " +
        "expression that selects nothing or several values says to collect them with `[ … ]`.",
      as: "Optional. Binds the selected value as data instead of writing it as JSON.",
      context: null,
    },
    { forms: ["self-closing"], generated: queryGenerated },
  ),
  core(
    "Yaml",
    Yaml,
    parseJsonObject(yamlProps),
    {
      description:
        "Render a value as YAML text. `<Yaml value={config} />` writes the YAML where you " +
        "put it.",
      as: "Optional. Captures the YAML text instead of emitting it.",
      context: null,
    },
    { captures: ["value"], forms: ["self-closing"] },
  ),
  core(
    "Parse",
    Parse,
    parseJsonObject(parseProps),
    {
      description:
        'Parse a value using a JSON schema. `<Parse schema={plan} as="plan">…</Parse>` parses ' +
        "its content. Errors on invalid content.",
      as: "Required. The validated value.",
      context: "The JSON text to parse.",
    },
    { returns: parseJsonObject(parseReturns) },
  ),
  core(
    "SafeParse",
    SafeParse,
    parseJsonObject(safeParseProps),
    {
      description:
        "Parse a value using a JSON schema. " +
        '`<SafeParse schema={plan} as="plan">…</SafeParse>` parses its content. Binds a ' +
        "result object instead of erroring.",
      as: "Required. The result: either the validated value or the issues that rejected it.",
      context: "The JSON text to parse.",
    },
    { returns: parseJsonObject(safeParseReturns) },
  ),
  core("Scenario", Scenario, parseJsonObject(scenarioProps), {
    description:
      'Describe a behavior with <Scenario title="…">. Its Given, When and Then steps run together as one named test.',
    as: null,
    context: "One Given, one When and one or more Then steps.",
  }),
  core("Test", Test, parseJsonObject(testProps), {
    description:
      'Define a test. `<Test name="parses a manifest">…</Test>` runs under `xmd test`, or ' +
      "inside a `<Testing>` region; elsewhere it is skipped. A failing command or assertion " +
      "inside fails the test rather than the document.",
    as: null,
    context: "The body of the test: its assertions and the work they judge.",
  }),
]);

/**
 * The names core supplies, as a set.
 *
 * Derived from the registry above rather than restated, so a host deciding
 * whether a name is already core's reads the one authoritative list. They stay
 * ordinary defaults: this says which names core answers for, not which names
 * anything is forbidden to register.
 */
export const CORE_COMPONENT_NAMES: ReadonlySet<string> = new Set(CORE_REGISTRY.keys());
