/**
 * The structural constructs (spec §5.3).
 *
 * These names are the language's own syntax, not components. The expansion
 * loop handles each one directly, so none of them reaches component
 * resolution: a repository file cannot supply them and a registration cannot
 * reserve them.
 *
 * The table below is the single place that decides which names are reserved,
 * and it carries the documentation `xmd syntax` prints beside each one.
 * Resolution consults the derived set first, and registration rejects anything
 * in it.
 */

import type { EngineSyntaxEntry } from "./inspect.ts";

/**
 * One construct the engine owns, as both a reservation and a description of
 * itself.
 *
 * Named for the table it belongs to, because an installation declares
 * structural syntax of its own: `Structural` on the host boundary is
 * that contract, and this is the engine's own entry, which no host contributes
 * to.
 *
 * `syntax` holds the canonical authored forms — documentation a reader copies,
 * not a grammar anything parses. Optional props stay in `description` rather
 * than multiplying the examples.
 *
 * `as` and `context` are decided rather than omitted: `null` states that the
 * construct takes no binding, or reads no content, so a missing sentence is a
 * fact about the construct instead of an unfinished entry.
 */
export interface EngineStructuralDeclaration {
  readonly name: string;
  readonly syntax: readonly string[];
  readonly description: string;
  /** What `as` binds here, or `null` when the construct takes no `as`. */
  readonly as: string | null;
  /** What the construct's content means, or `null` when it reads none. */
  readonly context: string | null;
}

export const STRUCTURAL_DECLARATIONS: readonly EngineStructuralDeclaration[] = [
  {
    name: "Try",
    syntax: ["<Try>…<Catch>…</Catch><Finally>…</Finally></Try>"],
    description:
      "Recover an ordinary failure after its resources close. `<Try>…<Catch>fallback</Catch></Try>` keeps the rendered prefix and stops the attempted body at failure. Write Catch, Finally, or both. Failed release and infrastructure failures end execution.",
    as: null,
    context: "Attempted content followed by direct Catch and Finally branches.",
  },
  {
    name: "Catch",
    syntax: ['<Catch as="error">…</Catch>', "<Catch>…</Catch>"],
    description:
      'Handle a failure in the preceding Try body. `<Catch as="error">{error.message}</Catch>` runs after clean release; its bindings stay local. Cancellation skips this branch.',
    as: "Optional. Binds the ordinary Error by reference in this branch.",
    context: "Recovery content.",
  },
  {
    name: "Finally",
    syntax: ["<Finally>…</Finally>"],
    description:
      "Finish a Try after its attempted body and recovery. `<Finally>Cleanup.</Finally>` also runs and joins on terminal Stop. Resumable Exit leaves an unentered branch pending; failed release and infrastructure failure prevent new entry.",
    as: null,
    context: "Completion content using the surrounding bindings.",
  },
  {
    name: "Content",
    syntax: ["<Content />", '<Content slot="name" />'],
    description:
      "Render what the caller wrote inside this component. `<Content />` renders all of " +
      'it; `<Content slot="footer" />` renders just the part the caller marked ' +
      '`slot="footer"`.',
    as: null,
    context: null,
  },
  {
    name: "Output",
    syntax: ["<Output>…</Output>"],
    description:
      "Restrict what a document or component renders. `<Output>…</Output>` becomes its " +
      "entire output; anything outside the region is not rendered.",
    as: null,
    context: "The rendered output the run presents.",
  },
  {
    name: "Return",
    syntax: ["<Return value={value} />"],
    description:
      "Return a value instead of rendered markdown. `<Return value={result} />` hands the " +
      "value to the caller, checked against the component's declared `returns` schema.",
    as: null,
    context: null,
  },
  {
    name: "Let",
    syntax: ['<Let as="name">…</Let>', '<Let as="name" value={value} />'],
    description:
      'Bind a name for the rest of the region. `<Let as="plan">…</Let>` binds what its ' +
      'content rendered; `<Let as="plan" value={result} />` binds the value. `select` ' +
      "narrows the rendered content to one CSS selection.",
    as: "Required. The binding name the value is available under.",
    context: "Markdown whose rendered text becomes the binding, in the paired form.",
  },
  {
    name: "Each",
    syntax: ['<Each in={list} let="item">…</Each>'],
    description:
      "Repeat content for each item in an array. " +
      '`<Each in={list} let="item">…</Each>` binds each one to `item` inside.',
    as: "Optional. Captures the whole rendered loop instead of emitting it.",
    context: "Markdown rendered once per element.",
  },
  {
    name: "If",
    syntax: ["<If condition={condition}>…</If>"],
    description:
      "Expand content only when a condition is true. " +
      "`<If condition={ready}>…</If>` expands its content, or the `<Else>` branch " +
      "instead. The branch not taken never runs.",
    as: null,
    context: "The branch taken when the condition holds, up to an `<Else>`.",
  },
  {
    name: "Else",
    syntax: ["<Else>…</Else>"],
    description:
      "The branch `<If>` takes when its condition is false. `<Else>…</Else>` is written " +
      "directly inside an `<If>`, and is an error anywhere else.",
    as: null,
    context: "The branch taken when the enclosing condition does not hold.",
  },
  {
    name: "Switch",
    syntax: ["<Switch value={value}>…</Switch>"],
    description:
      "Choose one branch by comparing a value with `===`. " +
      '`<Switch value={status}><Case value="ready">…</Case><Case default>…</Case></Switch>` ' +
      "expands the first matching case, or the final default when none matches.",
    as: null,
    context: "Direct `<Case>` branches considered in source order.",
  },
  {
    name: "Case",
    syntax: ["<Case value={value}>…</Case>", "<Case default>…</Case>"],
    description:
      'Define one branch of a `<Switch>`. `<Case value="ready">…</Case>` matches with ' +
      "`===`; `<Case default>…</Case>` is the final fallback.",
    as: null,
    context: "Markdown expanded when this case is selected.",
  },
  {
    name: "Loop",
    syntax: ["<Loop>…</Loop>", "<Loop max={count}>…</Loop>"],
    description:
      "Repeat content until a `<Break>` in it. `<Loop>…</Loop>` keeps going until then, " +
      "or until something in it fails or the run is stopped; `<Loop max={5}>…</Loop>` also " +
      "ends after 5 times. Generated XMD must set `max`.",
    as: null,
    context: "Markdown expanded once per iteration.",
  },
  {
    name: "Break",
    syntax: ["<Break />"],
    description:
      "Exit the nearest enclosing `<Loop>`. `<Break />` stops the current iteration " +
      "where it is; nothing after it in that iteration runs.",
    as: null,
    context: null,
  },
  {
    name: "All",
    syntax: ["<All><Spawn>…</Spawn><Spawn>…</Spawn></All>"],
    description:
      "Run tasks in parallel. " +
      "`<All><Spawn>first</Spawn><Spawn>second</Spawn></All>` expands every task at the same " +
      "time, waits for them all to succeed, and preserves their Markdown order. Write at least " +
      "two `<Spawn>` children directly inside it; if one fails, unfinished tasks are cancelled " +
      "and `<All>` produces no output.",
    as: null,
    context: "The `<Spawn>` children this runs at the same time.",
  },
  {
    name: "Spawn",
    syntax: ["<Spawn>…</Spawn>"],
    description:
      "Run a task in parallel inside of `<All>`. Write `<Spawn>…</Spawn>` directly inside " +
      "`<All>`; bindings made in its content stay with that task, and `<Return>` or `<Break>` " +
      "cannot affect work outside it.",
    as: null,
    context: "Markdown expanded in its own child, beside its siblings.",
  },
  {
    name: "PrintErrors",
    syntax: ["<PrintErrors>…</PrintErrors>"],
    description:
      "Convert thrown errors into output without failing. " +
      "`<PrintErrors>…</PrintErrors>` renders any failure inside it as part of the " +
      "output.",
    as: null,
    context: "The region whose failures are printed rather than raised.",
  },
  {
    name: "Answers",
    syntax: ["<Answers>…</Answers>"],
    description:
      "Answer any `<Elicit>` in its content without asking a person. " +
      "`<Answers>…</Answers>` replies from the `<Answer>` matchers declared inside it, " +
      "reaching elicitations from nested components too. `delegate` passes an unmatched " +
      "one outward instead of failing.",
    as: null,
    context: "`<Answer>` matchers, and the body they answer for.",
  },
  {
    name: "Answer",
    syntax: ['<Answer template="text" value={value} />', "<Answer value={value}>…</Answer>"],
    description:
      "Supply one answer inside `<Answers>`. " +
      '`<Answer template="Approve {?what}?" value={{ ok: true }} />` answers any ' +
      "elicitation its template matches — `{?name}` matches any text. The first " +
      "matching `<Answer>` wins.",
    as: null,
    context: "A multiline template, in place of the single-line `template` prop.",
  },
];

/**
 * The names the engine owns, derived from the declarations above so a construct
 * cannot be reserved without also describing itself.
 */
export const RESERVED_STRUCTURAL: ReadonlySet<string> = new Set(
  STRUCTURAL_DECLARATIONS.map((declaration) => declaration.name),
);

export function isStructural(name: string): boolean {
  return RESERVED_STRUCTURAL.has(name);
}

/**
 * The prop each construct binds by reference rather than as data.
 *
 * `<Let value>` binds the exact value its expression produced (spec §6.5).
 * Resolving that prop to JSON while scanning would be a projection like any
 * other: it turns `undefined` into `null`, and JSON has no shape for a
 * function, a class instance or a cycle. The authored expression is kept
 * instead, and evaluated where the by-reference contract holds.
 */
const REFERENCE_PROPS: ReadonlyMap<string, string> = new Map([["Let", "value"]]);

/** Whether this prop is authored text a construct evaluates for itself. */
export function bindsByReference(componentName: string, propName: string): boolean {
  return REFERENCE_PROPS.get(componentName) === propName;
}

/** The engine declaration projected into its inspected reference entry. */
export function engineSyntaxEntry(construct: string): EngineSyntaxEntry {
  const declaration = STRUCTURAL_DECLARATIONS.find((candidate) => candidate.name === construct);
  if (declaration === undefined) {
    throw new Error(`structural construct ${construct} has no declaration`);
  }
  return {
    kind: "structural",
    name: declaration.name,
    origin: { kind: "structural", construct: declaration.name },
    syntax: declaration.syntax,
    description: declaration.description,
    ...(declaration.as === null ? {} : { as: declaration.as }),
    ...(declaration.context === null ? {} : { context: declaration.context }),
  };
}
