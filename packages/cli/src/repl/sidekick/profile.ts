import type {
  ComponentInvocationHooks,
  ComponentInvocationObservation,
  IdentityComponent,
} from "@executablemd/core/host";
import type { ReplPluginExtension } from "../../repl-api.ts";
import { fatalFailure } from "./testing.ts";
/**
 * The ceiling a reply is evaluated under, and the description of it a reply reads.
 *
 * One list does both jobs. The pinned entries below are what Core admits — a
 * name and an authored form resolve to exactly one of them or to nothing — and
 * the compact surface a new conversation is given is *derived from those same
 * entries*. That is the whole design choice here: a second catalogue, written
 * by hand to describe the first, is a document that starts out true and drifts.
 * An agent told about a control that is not admitted will write it and be
 * refused; one not told about a control that is cannot use it.
 *
 * ## What the ceiling says, and what it therefore cannot say
 *
 * Every control in this ceiling is *designated*: what it answered is collected
 * and sent to the next turn. Writes included — a reply that asked the root to
 * admit an entry has to be told which entry it admitted, or its next response is
 * written against a guess, and a reply that asked somebody a question has to be
 * told what they said. Canonical `<Syntax />` is the one exception, and it is an
 * exception about interception rather than about admission: it describes this
 * response context, and its return is the reply's own to render or capture.
 *
 * Two classes. `read` observes and returns: the acknowledged bindings, the
 * entry vocabulary, the six guide chapters, the environment, and an entry's
 * output. `write` is what changes what a person sees or asks them something:
 * filling the shared draft, submitting it, executing tests, and canonical `<Elicit>`. Keeping
 * them separate is what lets a captured ceiling state that a reply which only
 * read could not have written and interrupted nobody — something nobody can say
 * about a single undifferentiated list.
 *
 * The question is Core's own component rather than one of this feature's, so
 * `Elicit` is *selected* and not answered for: it is protected, canonical
 * resolution answers it from core's own tier, and the body a reply reaches is
 * the body an authored document reaches. What makes it the *Sidekick's*
 * question is where the provider is installed, which is the owner's scope and
 * not the session's.
 *
 * Everything else is unavailable, and unavailable by *absence* rather than by a
 * rule written here: `<Content>`, `<Return>`, executable fences, JavaScript
 * expressions, component definitions and unpinned resolution are refused by
 * Core's own root admission, and this module adds no filter of its own. There
 * is no second evaluator and no regular-expression preview parser in the CLI.
 *
 * Canonical `<Syntax />` is admitted too, by the execution that evaluates the
 * root rather than from here: a root is evaluated through
 * `HostExecution.evaluateGeneratedXmdRoot()`, and the execution lends it the
 * canonical implementation and the documentation it captured before its own
 * root import, so `<Syntax />` answers from the table this reply actually
 * admitted and from the chapters this execution's packages contributed. So it
 * appears in the description below, in the read class, and it is deliberately
 * not a designated result — its ordinary return is the reply's to render or
 * capture.
 *
 * ## Response syntax and entry syntax are different things
 *
 * They are described separately and labelled as such, because conflating them
 * is the mistake an unfamiliar agent will otherwise make: `<Each>` is ordinary
 * in an entry and unavailable in a reply, and a reply that tried to run one
 * would be refused for a reason it had no way to anticipate. The compact
 * surface below is the *reply's* vocabulary. The entry vocabulary is a read —
 * `<REPL.Syntax />` returns its compact index; named reads return complete
 * references. Both follow the current profile and selected Plugins.
 */

import { Component, Execution, selectComponent, SYNTAX_COMPONENT } from "@executablemd/core";
import type { GeneratedSelection, InvocationForm, Json } from "@executablemd/core";
import type {
  ComponentAnswerInstallation,
  ComponentAnswerRegistrar,
  ExecutionInstallation,
} from "@executablemd/core/host";
import type { FunctionComponentDefinition } from "@executablemd/core";
import type { Operation, Result } from "effection";

import { DESIGNATED, sidekickMutations, sidekickObservations } from "./controls.ts";
import type { ControlJournal, SidekickControl, SidekickRequests } from "./controls.ts";

/**
 * The ceiling one response is admitted under, as its execution captures it.
 *
 * Not a table passed with each call. A root is admitted from the selection its
 * owning execution captured, so what this holds is what that capture needs: the
 * controls this conversation owns, and the classes a response may draw on. The
 * installation below is how they reach the execution — once, at setup, before
 * any response exists.
 */
export interface ResponseCeiling {
  /** Every control this conversation owns, reads and writes alike. */
  readonly controls: readonly SidekickControl[];
  readonly components?: readonly IdentityComponent[];
  readonly componentInvocations?: ComponentInvocationHooks;
  readonly extensions?: readonly ReplPluginExtension[];
  /** Both classes, always: a reply may read and may write the draft. */
  readonly allow: readonly ["read", "write"];
}

/**
 * Build the ceiling for one conversation's responses.
 *
 * Built per owner rather than once per process, because the controls close over
 * the requests that answer them: two conversations are two sets of semantic
 * requests, and sharing one ceiling would let a reply in one conversation ask
 * the other one's root to submit an entry.
 */
export function sidekickResponseCeiling(
  requests: SidekickRequests,
  journal: ControlJournal,
  extensions: readonly ReplPluginExtension[] = [],
  failed: (error: Error) => void = () => {},
  project?: (value: unknown) => Result<Json | undefined>,
): ResponseCeiling {
  const components = Object.freeze(
    extensions.flatMap((one) => [...(one.components ?? []), ...(one.sidekickComponents ?? [])]),
  );
  const builtin = [
    ...sidekickObservations(requests, journal),
    ...sidekickMutations(requests, journal),
  ];
  for (const component of components) {
    if (builtin.some((control) => control.name === component.name)) {
      throw new Error(`Contributed component ${component.name} conflicts with a Sidekick control`);
    }
  }
  const orders = new WeakMap<ComponentInvocationObservation, number>();
  return {
    components,
    extensions,
    componentInvocations: {
      *before(observation) {
        try {
          // The observation's own position: `before` runs before the body
          // publishes this element's expansion, so an ambient read here would
          // answer for whatever element encloses it.
          const order = yield* journal.began({
            component: observation.component,
            arguments: observation.props,
            ...(observation.position === undefined ? {} : { position: observation.position }),
          });
          orders.set(observation, order);
        } catch (error) {
          failed(error instanceof Error ? error : new Error(String(error)));
          throw error;
        }
      },
      *after(observation, outcome, cancelled) {
        const order = orders.get(observation);
        orders.delete(observation);
        if (order === undefined || cancelled) {
          return;
        }
        if (!outcome.ok) {
          const fatal = fatalFailure(outcome.error);
          if (fatal !== undefined) {
            failed(fatal);
            throw fatal;
          }
        }
        let observed: Json | undefined;
        if (outcome.ok && project !== undefined) {
          const observation = project(outcome.value);
          if (!observation.ok) {
            throw observation.error;
          }
          observed = observation.value;
        }
        try {
          // A contributed body answers with a value or raises; an `Err` here is
          // what it raised.
          yield* outcome.ok
            ? journal.settled(order, outcome, observed)
            : journal.failed(order, outcome.error);
        } catch (error) {
          failed(error instanceof Error ? error : new Error(String(error)));
          throw error;
        }
      },
    },
    controls: Object.freeze([
      ...builtin,
      ...components.flatMap((component) => {
        const controls: SidekickControl[] = [];
        for (const form of ["self-closing", "paired"] satisfies InvocationForm[]) {
          const generated = component.generated?.[form];
          if (generated !== undefined) {
            controls.push({
              name: component.name,
              form,
              effect: generated.effect,
              definition: { ...component, kind: "function", fn: descriptiveOnly },
            });
          }
        }
        return controls;
      }),
    ]),
    allow: ["read", "write"] as const,
  };
}

/** Core's own reads a reply may write, each returning to the reply itself. */
const ORDINARY_READS = [
  { name: "Cwd", props: [] },
  { name: "Query", props: ["value", "yq"] },
] as const;

/** Those reads, less any a Plugin contributes its own component for. */
function ordinaryReads(ceiling: ResponseCeiling) {
  return ORDINARY_READS.filter(
    ({ name }) => !(ceiling.components ?? []).some((component) => component.name === name),
  );
}

/**
 * The selection this conversation's execution captures.
 *
 * One name per control, each in the single spelling it is offered for. What
 * each admitted spelling then runs under — its identity and whether it
 * observes or mutates — is read off the definition the capture resolved, so
 * this states which names a response may write and nothing about what writing
 * them grants.
 */
export function sidekickSelection(ceiling: ResponseCeiling): GeneratedSelection {
  const selection: Record<string, readonly (InvocationForm | "fields")[]> = {};
  for (const { name } of ordinaryReads(ceiling)) {
    selection[name] = ["self-closing"];
  }
  for (const control of ceiling.controls) {
    selection[control.name] = [
      ...(selection[control.name] ?? []),
      control.form,
      ...(control.fields === true ? (["fields"] as const) : []),
    ];
  }
  return Object.freeze(selection);
}

/** Install each selected Plugin's Sidekick provider around the document. */
function* installPluginSidekicks(extensions: readonly ReplPluginExtension[]): Operation<void> {
  yield* Execution.around({
    *execute([request], next) {
      yield* Execution.around({
        *document([document], nextDocument) {
          for (const extension of extensions) {
            if (extension.sidekick !== undefined) {
              yield* extension.sidekick();
            }
          }
          yield* nextDocument(document);
        },
      });
      yield* next(request);
    },
  });
}

/**
 * The selected Plugins' Sidekick providers, and nothing else.
 *
 * What a one-prompt consultation needs to reach the same agent the Sidekick
 * conversation reaches, without the response ceiling, its controls or any
 * generated evaluation.
 */
export function sidekickProviderInstallation(
  extensions: readonly ReplPluginExtension[],
): ExecutionInstallation {
  return { install: () => installPluginSidekicks(extensions) };
}

/**
 * The installation that hands this conversation's controls to its execution.
 *
 * Both halves of one act, and both at setup: each control this CLI defines is
 * published as a component answer under its own name, and the selection naming
 * them is offered from `install()` — which canonical execution calls in the
 * invocation's own scope *before* it reads the selection and resolves each
 * name. A control with no definition of its own is selected and not answered
 * for: it is a protected name, and core's own tier answers it.
 *
 * Capturing here rather than per response is what makes a response's ceiling
 * this conversation's: the profile is resolved and sealed once, so a later
 * registration, a middleware replacement or a second selection changes nothing
 * a response is admitted under.
 */
export function sidekickCeilingInstallation(ceiling: ResponseCeiling): ExecutionInstallation {
  /** The definition this CLI answers each owned name with. */
  const owned = new Map<string, FunctionComponentDefinition>();
  for (const control of ceiling.controls) {
    if (
      control.definition !== undefined &&
      !(ceiling.components ?? []).some((one) => one.name === control.name)
    ) {
      owned.set(control.name, control.definition);
    }
  }
  const selection = sidekickSelection(ceiling);
  const answers: ComponentAnswerInstallation = {
    origin: CONTROL_ORIGIN,
    *install(registrar: ComponentAnswerRegistrar): Operation<void> {
      /**
       * Which names this execution's capture has already been answered for.
       *
       * A provider answers the *capture*, once per name, and then settles: the
       * capture resolves each selected name before the conversation's root
       * import and seals what it retained, so an admitted control runs that
       * sealed snapshot — and a provider still answering when a response
       * resolves its admitted name would be substituting into the response,
       * which canonical execution refuses.
       *
       * Per `install()` and therefore per execution, because one owner opens
       * more than one conversation over its life: a reopening, a replacement
       * and a switch are each a fresh execution with a capture of its own, and
       * a set kept outside this call would have told the second one that every
       * name was already settled — leaving its selected controls unresolvable.
       */
      const settled = new Set<string>();
      const answered = new Map(owned);
      // The names this conversation selects and core defines. A project may
      // define one for its documents; left to the import chain, that component
      // would answer the capture and refuse the whole conversation. Searching
      // no directory selects core's exact definition instead.
      for (const name of Object.keys(selection)) {
        if (!owned.has(name) && !(ceiling.components ?? []).some((one) => one.name === name)) {
          const core = yield* selectComponent(name, { includes: [] });
          if (core.kind === "registered") {
            answered.set(name, core.definition);
          }
        }
      }
      yield* registrar.around(function* (request, next) {
        const definition = answered.get(request.name);
        if (definition === undefined || settled.has(request.name)) {
          // Every other name, and every later import of a name already
          // answered for: the chain answers, and for a protected name that is
          // core's own tier.
          return yield* next();
        }
        settled.add(request.name);
        // Published through the request canonical execution minted for this
        // invocation, which is what makes the object the capture seals the
        // object this CLI meant to supply.
        return request.answer(definition);
      });
    },
  };
  return {
    components: ceiling.components,
    componentInvocations: ceiling.componentInvocations,
    componentAnswers: [answers],
    *install(): Operation<void> {
      yield* installPluginSidekicks(ceiling.extensions ?? []);
      yield* Component.around({ generated: () => selection });
    },
  };
}

/** Where this conversation's own controls are published from. */
const CONTROL_ORIGIN = "@executablemd/cli:repl/sidekick";

/** One admitted control, as the compact surface describes it. */
export interface SurfaceEntry {
  readonly name: string;
  /** `read` observes and returns; `write` changes something a person sees. */
  readonly effect: "read" | "write";
  /**
   * Which spelling is admitted.
   *
   * The control's own, read off what its owner offers rather than guessed
   * here: a control offered paired is described paired, because that is the
   * one spelling the capture admitted it for.
   */
  readonly form: InvocationForm;
  /** The props this control admits, by name, from its own schema. */
  readonly props: readonly string[];
  /** Whether its definition declares a value that the invocation must capture. */
  readonly requiresCapture: boolean;
  /** Whether its return is collected and sent back as the next turn's input. */
  readonly designated: boolean;
}

/**
 * The compact canonical description of what a reply may write.
 *
 * Read off the pinned entries, so it cannot describe a control that is not
 * admitted or omit one that is. `props` comes from each definition's own
 * schema — the same schema Core validates against — which is why a control
 * gaining a prop cannot leave this description behind.
 */
export function responseSurface(ceiling: ResponseCeiling): readonly SurfaceEntry[] {
  const entries: SurfaceEntry[] = ordinaryReads(ceiling).map(({ name, props }) => ({
    name,
    effect: "read",
    form: "self-closing",
    props,
    requiresCapture: false,
    designated: false,
  }));
  entries.push({
    // Admitted by the execution that evaluates the root, not by this
    // ceiling, so it is named here rather than read off the entries. It
    // describes this response's own vocabulary, which is the one thing the
    // derived list below cannot say about itself.
    name: SYNTAX_COMPONENT,
    effect: "read",
    form: "self-closing",
    props: ["names"],
    requiresCapture: false,
    designated: false,
  });
  for (const control of ceiling.controls) {
    entries.push({
      name: control.name,
      effect: control.effect,
      form: control.form,
      // The props each control's own schema admits. A control this CLI does not
      // define — a protected name selected rather than answered for — has no
      // schema here to read, so it states the authored contract it was selected
      // for instead.
      props: control.definition === undefined ? (control.props ?? []) : propsOf(control.definition),
      requiresCapture:
        control.definition?.returns !== undefined ||
        (control.name === "Sidekick.Todo" && control.form === "paired"),
      designated:
        DESIGNATED.has(control.name) ||
        (ceiling.components ?? []).some((one) => one.name === control.name),
    });
  }
  return Object.freeze(entries.map((entry) => Object.freeze(entry)));
}

/** How one control is written, in the form it is admitted for. */
function spellingOf(entry: SurfaceEntry): string {
  const tag = entry.requiresCapture ? `${entry.name} as="result"` : entry.name;
  switch (entry.form) {
    case "paired":
      return `<${tag}>…</${entry.name}>`;
    case "self-closing":
      return `<${tag} />`;
    default:
      // Both spellings admitted, so both are stated: an agent told only one
      // would treat the other as unavailable.
      return `<${tag} /> or <${tag}>…</${entry.name}>`;
  }
}

/** The prop names one definition's schema admits, in schema order. */
function propsOf(definition: { props?: unknown }): readonly string[] {
  const schema = definition.props;
  if (typeof schema !== "object" || schema === null) {
    return [];
  }
  const properties = (schema as { properties?: unknown }).properties;
  if (typeof properties !== "object" || properties === null) {
    return [];
  }
  return Object.freeze(Object.keys(properties));
}

/**
 * The compact surface as the text a first turn is given.
 *
 * Deliberately terse. A first turn carries orientation, this surface, the guide
 * index, the current draft and the person's request — and the detail lives in
 * the chapters a reply reads when it needs them. A long description here would
 * spend the first turn's attention on vocabulary the reply may never use.
 */
export function describeSurface(entries: readonly SurfaceEntry[]): string {
  const lines = [
    "Controls you may write in a reply (nothing else is available). After your " +
      "response finishes, what each one answered comes back to you as feedback, " +
      "except where a line says otherwise:",
  ];
  for (const entry of entries) {
    const spelling = spellingOf(entry);
    const props = entry.props.length === 0 ? "" : ` props: ${entry.props.join(", ")}`;
    // Stated as the exception rather than the rule. Every control in this
    // ceiling answers back, so marking each of them would be the same note on
    // every line but one — and that one line is the thing a reply has to know.
    const ordinary = entry.designated ? "" : " (its return is yours to render, not feedback)";
    lines.push(`- ${spelling} — ${entry.effect}.${props}${ordinary}`);
  }
  return lines.join("\n");
}

// deno-lint-ignore require-yield
function* descriptiveOnly(): Operation<never> {
  throw new Error("A descriptive contribution is not an execution implementation.");
}
