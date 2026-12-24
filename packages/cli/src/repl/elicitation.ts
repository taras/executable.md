import { projectElicitationAnswer } from "@executablemd/core/host";
/**
 * How this REPL asks the person sitting in front of it.
 *
 * A provider and nothing more. The document says what it is asking and what
 * shape the answer must have; this decides where the asking happens, publishes
 * the request so the application can draw it, and waits. Core normalized the
 * schema, Core compiles it, Core judges what comes back, and Core alone appends
 * the answer — so a question this provider could not present never becomes a
 * half-answered record.
 *
 * ## The form language is closed, and says so
 *
 * This presents a bounded subset of JSON Schema: a closed object of string
 * fields, each optionally an enum or a minimum length, with at most one
 * conditional that makes further fields required when one field holds one exact
 * value. That is what the packaged Plan and the generated README program ask
 * for.
 *
 * Anything else is refused as an `ElicitationProviderError` *before* a value is
 * yielded, before `asked` moves and before anything is published — and the
 * refusal names the offending keyword and where it sits, so the limit is legible
 * rather than mysterious. Refusing is deliberate: a provider that quietly
 * rendered a keyword it does not understand would collect an answer to a
 * question nobody was shown.
 *
 * ## Authored fields are presented as they were written
 *
 * A question asked with fields carries Core's own form beside the schema derived
 * from it. The provider shows those fields and offers a draft to the
 * form's `accept`, so the schema language above has no say in it. Only an owner
 * that asks for such questions is given them; every other one refuses.
 *
 * ## Validation is Core's, twice
 *
 * The provider compiles the request's schema through Core's own preparation and
 * judges each assembled object with Core's own validator before it resolves. An
 * object that fails leaves the question exactly where it was — nothing is
 * appended and nothing is resolved — and the normalized issues go back to the
 * application to show. Core then judges the resolved answer again on its way
 * out, which is the boundary that actually decides.
 *
 * ## Nothing here is durable
 *
 * No provider state, form state, focus or presentation reaches the Journal. A
 * pending request lives exactly as long as the suspended `action()` holding it:
 * if the run is halted the request disappears with it and no answer is
 * manufactured. Closing the drawer is a presentation decision and leaves the
 * request waiting; only a valid submission answers it.
 */

import { action, createSignal } from "effection";
import { ReplClock } from "./frame.ts";
import type { ReplWaits } from "./lifecycle.ts";
import type { Operation, Stream } from "effection";
import {
  Elicitation,
  ElicitationProviderError,
  FormDraftError,
  prepareElicitation,
} from "@executablemd/core";
import { validateParsed } from "@executablemd/core";
import type {
  ElicitationForm,
  ElicitationRequest,
  FieldError,
  NormalizedIssue,
} from "@executablemd/core";
import type { Json } from "@executablemd/durable-streams";

/** What a checked box holds in a form's values. An unchecked one holds nothing. */
export const CHECKED = "true";

/** What one field's value must also satisfy, when the schema says so. */
export interface ReplFieldConstraint {
  readonly name: string;
  /** The shortest accepted value, when the schema states one. */
  readonly minLength: number | undefined;
}

/** One field the form presents, in the order the schema declared it. */
export interface ReplFormField extends ReplFieldConstraint {
  readonly secret?: boolean;
  /** The schema's own label for it, when it wrote one. */
  readonly title: string | undefined;
  readonly description: string | undefined;
  /** The exact values offered, when the field is an enum. */
  readonly choices: readonly string[] | undefined;
  /** What each of `choices` is shown as, where that is not the value itself. */
  readonly labels?: readonly string[];
  /** A box to check, held as the one choice {@link CHECKED} or as nothing. */
  readonly checkbox?: true;
  /** Whether the root requires it however the rest of the form is filled. */
  readonly required: boolean;
}

/** What one conditional adds when its field holds one exact value. */
export interface ReplFormCondition {
  readonly field: string;
  readonly equals: string;
  /** The fields that become required, with whatever `then` adds to them. */
  readonly requires: readonly ReplFieldConstraint[];
}

/** The whole question shape this REPL presents, parsed once. */
export interface ReplQuestionForm {
  readonly title: string | undefined;
  readonly description: string | undefined;
  readonly fields: readonly ReplFormField[];
  readonly condition: ReplFormCondition | undefined;
  /**
   * Whether the author wrote these fields, rather than a schema.
   *
   * Such a form is checked as a whole on Submit and keeps its draft while it is
   * closed. A schema's form keeps the rules it already has.
   */
  readonly authored?: true;
}

/** What a submission did: it answered, or it is still the same question. */
export type ReplFormOutcome =
  /**
   * Taken. `answer` is the exact object the question was resolved with, so
   * whoever submitted it can recognise the record it causes among records it
   * did not cause.
   */
  | { readonly kind: "answered"; readonly answer: Json }
  | {
      readonly kind: "invalid";
      readonly issues: readonly NormalizedIssue[];
      /** What an authored form said to correct, which it says by field. */
      readonly fields?: readonly FieldError[];
    };

/** One question waiting for an answer in this process. */
export interface ReplQuestion {
  readonly schema?: Json;
  readonly active?: boolean;
  /** When this process was asked, in seconds of its own clock. */
  readonly started?: number;
  readonly message: string;
  readonly form: ReplQuestionForm;
  /**
   * Offer one assembled object as the answer.
   *
   * Judged by the same compiled schema the request carries, or by the authored
   * form's own rules where the request carries one. A valid object
   * resolves the wait exactly once; an invalid one changes nothing at all and
   * comes back with the issues to show, so the question a person is looking at
   * is still the question they are answering.
   */
  refuse?(error: ElicitationProviderError): void;
  submit(values: Readonly<Record<string, string>>): ReplFormOutcome;
}

/** What the application reads to draw the question, and to know there is one. */
export interface ReplElicitations {
  /** The question waiting right now, or none. */
  readonly pending: ReplQuestion | undefined;
  /** Every change to what is pending, as it changes. */
  readonly changes: Stream<ReplQuestion | undefined, never>;
  /** How many questions this provider has been asked. */
  readonly asked: number;
}

/** The keywords a root object may carry. */
const ROOT_KEYWORDS = new Set([
  "type",
  "additionalProperties",
  "properties",
  "required",
  "if",
  "then",
  "title",
  "description",
]);

/** The keywords one string field may carry. */
const FIELD_KEYWORDS = new Set(["type", "enum", "minLength", "title", "description", "writeOnly"]);

/** The keywords the `if` object may carry. */
const CONDITION_KEYWORDS = new Set(["type", "properties", "required", "additionalProperties"]);

/** The keywords the `then` object may carry. */
const CONSEQUENCE_KEYWORDS = new Set(["type", "properties", "required"]);

/**
 * The constraints one conditionally required field may restate.
 *
 * Narrower than a root field on purpose: what `then` adds is a requirement and
 * a minimum length, and those are the two things the form both draws and has
 * judged. Anything else would be a rule nothing here represents.
 */
const CONSEQUENCE_FIELD_KEYWORDS = new Set(["type", "minLength"]);

function refuse(what: string, path: string): never {
  throw new ElicitationProviderError(
    `this REPL presents a bounded form language, and this schema ${what} at ${path}. It asks ` +
      "for something this surface cannot draw, so nobody was asked. Supported: a closed " +
      "object of string fields, each optionally an enum or a minLength, with at most one " +
      "if/then that requires further string fields when one field holds one exact value.",
  );
}

function isObject(value: Json | undefined): value is { [key: string]: Json } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Every keyword on this object that the subset does not accept. */
function refuseUnknown(subject: { [key: string]: Json }, allowed: Set<string>, path: string): void {
  for (const keyword of Object.keys(subject)) {
    if (!allowed.has(keyword)) {
      refuse(`uses the unsupported keyword "${keyword}"`, `${path}.${keyword}`);
    }
  }
}

/** The annotations a reader is shown, which change no rule. */
function annotations(
  subject: { [key: string]: Json },
  path: string,
): {
  title: string | undefined;
  description: string | undefined;
} {
  for (const key of ["title", "description"]) {
    const value = subject[key];
    if (value !== undefined && typeof value !== "string") {
      refuse(`declares a non-string "${key}"`, `${path}.${key}`);
    }
  }
  return {
    title: typeof subject["title"] === "string" ? subject["title"] : undefined,
    description: typeof subject["description"] === "string" ? subject["description"] : undefined,
  };
}

/** The exact values one enum offers, or none when the field declares none. */
function choicesOf(field: { [key: string]: Json }, path: string): readonly string[] | undefined {
  const declared = field["enum"];
  if (declared === undefined) {
    return undefined;
  }
  if (!Array.isArray(declared) || declared.length === 0) {
    refuse("declares an enum that is not a non-empty array", `${path}.enum`);
  }
  const offered: string[] = [];
  for (const [index, choice] of declared.entries()) {
    if (typeof choice !== "string") {
      refuse("declares a non-string enum member", `${path}.enum[${index}]`);
    }
    offered.push(choice);
  }
  return Object.freeze(offered);
}

/** The shortest accepted value, when the field states one. */
function minLengthOf(field: { [key: string]: Json }, path: string): number | undefined {
  const declared = field["minLength"];
  if (declared === undefined) {
    return undefined;
  }
  if (typeof declared !== "number" || !Number.isInteger(declared) || declared < 0) {
    refuse("declares a minLength that is not a non-negative integer", `${path}.minLength`);
  }
  return declared;
}

/** One list of names the schema declared, checked for shape rather than meaning. */
function namesOf(declared: Json | undefined, path: string): readonly string[] {
  if (!Array.isArray(declared)) {
    refuse('declares a "required" that is not an array', path);
  }
  const names: string[] = [];
  for (const [index, name] of declared.entries()) {
    if (typeof name !== "string") {
      refuse("declares a non-string required name", `${path}[${index}]`);
    }
    if (names.includes(name)) {
      refuse(`declares "${name}" as required twice`, `${path}[${index}]`);
    }
    names.push(name);
  }
  return names;
}

/** The one conditional this subset accepts, read from `if` and `then` together. */
function conditionOf(
  root: { [key: string]: Json },
  declared: ReadonlySet<string>,
): ReplFormCondition | undefined {
  const when = root["if"];
  const consequence = root["then"];
  if (when === undefined && consequence === undefined) {
    return undefined;
  }
  if (when === undefined) {
    refuse('declares a "then" with no "if"', "$.then");
  }
  if (consequence === undefined) {
    refuse('declares an "if" with no "then"', "$.if");
  }
  if (!isObject(when)) {
    refuse('declares an "if" that is not an object schema', "$.if");
  }
  if (!isObject(consequence)) {
    refuse('declares a "then" that is not an object schema', "$.then");
  }
  refuseUnknown(when, CONDITION_KEYWORDS, "$.if");
  refuseUnknown(consequence, CONSEQUENCE_KEYWORDS, "$.then");
  const sides: readonly { readonly side: string; readonly schema: { [key: string]: Json } }[] = [
    { side: "if", schema: when },
    { side: "then", schema: consequence },
  ];
  for (const { side, schema } of sides) {
    if (schema["type"] !== undefined && schema["type"] !== "object") {
      refuse(`declares a "${side}" whose type is not object`, `$.${side}.type`);
    }
  }
  if (when["additionalProperties"] !== undefined && when["additionalProperties"] !== false) {
    refuse('declares an "if" that is not closed', "$.if.additionalProperties");
  }

  const tested = when["properties"];
  if (!isObject(tested)) {
    refuse('declares an "if" with no tested properties', "$.if.properties");
  }
  const names = Object.keys(tested);
  if (names.length !== 1) {
    refuse("tests more than one field in its condition", "$.if.properties");
  }
  const field = names[0]!;
  if (!declared.has(field)) {
    refuse(`tests "${field}", which the root does not declare`, `$.if.properties.${field}`);
  }
  const test = tested[field];
  if (!isObject(test)) {
    refuse("declares a condition that is not an object schema", `$.if.properties.${field}`);
  }
  refuseUnknown(test, new Set(["const", "type"]), `$.if.properties.${field}`);
  // Core evaluates this type as part of the condition. This form reduces the
  // whole condition to one string equality, so a tested type of anything else
  // would draw a form that requires different fields than validation does.
  if (test["type"] !== undefined && test["type"] !== "string") {
    refuse("tests its field as a type other than string", `$.if.properties.${field}.type`);
  }
  const equals = test["const"];
  if (typeof equals !== "string") {
    refuse(
      "tests its field with something other than a string const",
      `$.if.properties.${field}.const`,
    );
  }
  // Not defaulted to the tested field. `properties` does not require a property
  // to exist, so an `if` without `required` also matches an object where the
  // field is absent — Core would apply `then` there, and this form would be
  // waiting for a value the person never has to give.
  if (when["required"] === undefined) {
    refuse("tests a field without requiring it to be present", "$.if.required");
  }
  const requiredByCondition = namesOf(when["required"], "$.if.required");
  if (requiredByCondition.length !== 1 || requiredByCondition[0] !== field) {
    refuse("requires something other than the field it tests", "$.if.required");
  }

  // What the condition adds. Each name has to be a field the root declared, and
  // may restate its own string constraints; nothing new is introduced here.
  const added = namesOf(consequence["required"], "$.then.required");
  const constraints: ReplFieldConstraint[] = [];
  const restated = consequence["properties"];
  if (restated !== undefined && !isObject(restated)) {
    refuse('declares a "then" properties that is not an object', "$.then.properties");
  }
  for (const name of added) {
    if (!declared.has(name)) {
      refuse(`requires "${name}", which the root does not declare`, "$.then.required");
    }
    const own = restated === undefined ? undefined : restated[name];
    if (own !== undefined && !isObject(own)) {
      refuse(
        "restates a field as something other than an object schema",
        `$.then.properties.${name}`,
      );
    }
    if (own !== undefined) {
      // Only the constraints this condition actually models. A conditional
      // `enum`, title or description would be accepted and then never drawn or
      // enforced by anything here, so it is refused rather than ignored.
      refuseUnknown(own, CONSEQUENCE_FIELD_KEYWORDS, `$.then.properties.${name}`);
      if (own["type"] !== undefined && own["type"] !== "string") {
        refuse("restates a field as a type other than string", `$.then.properties.${name}.type`);
      }
    }
    constraints.push(
      Object.freeze({
        name,
        minLength: own === undefined ? undefined : minLengthOf(own, `$.then.properties.${name}`),
      }),
    );
  }
  if (restated !== undefined) {
    for (const name of Object.keys(restated)) {
      if (!added.includes(name)) {
        refuse(`restates "${name}" without requiring it`, `$.then.properties.${name}`);
      }
    }
  }
  return Object.freeze({ field, equals, requires: Object.freeze(constraints) });
}

/**
 * The form one normalized schema describes, or a refusal naming why not.
 *
 * Read from the normalized schema Core compiled rather than from the source that
 * produced it: what the person is shown has to be what the answer will be judged
 * against. Nothing here retains or freezes the caller's object — every value is
 * copied out.
 */
export function readQuestionForm(schema: Json): ReplQuestionForm {
  if (!isObject(schema)) {
    refuse("is not an object schema", "$");
  }
  refuseUnknown(schema, ROOT_KEYWORDS, "$");
  if (schema["type"] !== "object") {
    refuse('declares a root that is not type "object"', "$.type");
  }
  if (schema["additionalProperties"] !== false) {
    refuse("declares a root that is not closed", "$.additionalProperties");
  }
  const properties = schema["properties"];
  if (!isObject(properties)) {
    refuse("declares no properties", "$.properties");
  }
  const order = Object.keys(properties);
  if (order.length === 0) {
    refuse("declares no properties", "$.properties");
  }
  const declared = new Set(order);
  const required = namesOf(schema["required"] ?? [], "$.required");
  for (const name of required) {
    if (!declared.has(name)) {
      refuse(`requires "${name}", which it does not declare`, "$.required");
    }
  }

  const fields: ReplFormField[] = [];
  for (const name of order) {
    const path = `$.properties.${name}`;
    const field = properties[name];
    if (!isObject(field)) {
      refuse("declares a field that is not an object schema", path);
    }
    refuseUnknown(field, FIELD_KEYWORDS, path);
    if (field["type"] !== "string") {
      refuse("declares a field whose type is not string", `${path}.type`);
    }
    fields.push(
      Object.freeze({
        name,
        ...annotations(field, path),
        choices: choicesOf(field, path),
        minLength: minLengthOf(field, path),
        required: required.includes(name),
        ...(field.writeOnly === true ? { secret: true } : {}),
      }),
    );
  }

  return Object.freeze({
    ...annotations(schema, "$"),
    fields: Object.freeze(fields),
    condition: conditionOf(schema, declared),
  });
}

/** An authored form as this REPL presents it, read from its fields and not their schema. */
function authoredForm(form: ElicitationForm): ReplQuestionForm {
  return Object.freeze({
    title: undefined,
    description: undefined,
    fields: Object.freeze(
      form.fields.map((field): ReplFormField => {
        const shown = {
          name: field.name,
          title: field.label,
          description: field.help,
          choices: undefined,
          minLength: undefined,
          required: field.kind !== "checkbox" && field.required === true,
        };
        switch (field.kind) {
          case "checkbox":
            return Object.freeze({ ...shown, choices: Object.freeze([CHECKED]), checkbox: true });
          case "choice":
            return Object.freeze({
              ...shown,
              choices: Object.freeze(field.options.map(({ value }) => value)),
              labels: Object.freeze(field.options.map(({ label }) => label)),
            });
          case "password":
            return Object.freeze({ ...shown, secret: true });
          case "text":
          case "number":
            return Object.freeze(shown);
        }
      }),
    ),
    condition: undefined,
    authored: true,
  });
}

/** What one submission's values come to: the answer, or why they are not one. */
type Judgement =
  | { readonly kind: "valid"; readonly value: Json }
  | Extract<ReplFormOutcome, { readonly kind: "invalid" }>;

/** One question as this REPL asks it: what it shows, and what judges a draft. */
export interface Presented {
  readonly message: string;
  readonly form: ReplQuestionForm;
  judge(values: Readonly<Record<string, string>>): Judgement;
}

/** The question an author asked with fields, as every terminal asks it. */
export function authoredQuestion(message: string, form: ElicitationForm): Presented {
  return {
    // The lines between the author's last words and the fields are not words.
    message: message.trimEnd(),
    form: authoredForm(form),
    judge(values) {
      const draft: Record<string, string | boolean> = { ...values };
      for (const { kind, name } of form.fields) {
        if (kind === "checkbox") {
          draft[name] = values[name] === CHECKED;
        }
      }
      const accepted = form.accept(draft);
      if (accepted.ok) {
        return { kind: "valid", value: accepted.value };
      }
      const { error } = accepted;
      return {
        kind: "invalid",
        issues: [],
        fields: error instanceof FormDraftError ? error.fields : [{ message: error.message }],
      };
    },
  };
}

function* schemaQuestion({ message, schema }: ElicitationRequest): Operation<Presented> {
  // The whole schema, before anything else happens. A refusal here has
  // asked nobody, moved no counter and published no drawer.
  const form = readQuestionForm(schema);
  // Core's own compiler, so what the person is judged against is the
  // thing that will judge the answer on its way out.
  const prepared = yield* prepareElicitation(schema, "Elicit");
  return {
    message,
    form,
    judge(values) {
      // Every property the form actually holds, copied into a plain
      // object — the empty string included. An optional field someone
      // deliberately cleared is present and empty, which a schema may
      // well accept; dropping it would answer a different question from
      // the one on the screen. A field nobody has touched is absent.
      const assembled: Record<string, Json> = { ...values };
      const issues = validateParsed(prepared.validate, assembled);
      return issues.length === 0
        ? { kind: "valid", value: assembled }
        : {
            kind: "invalid",
            issues: Object.freeze(
              issues.map((issue) => ({
                ...issue,
                params: {},
                message:
                  prepared.secretFields.length > 0 ? "does not satisfy this field" : issue.message,
              })),
            ),
          };
    },
  };
}

/**
 * Install this REPL's provider on the calling scope.
 *
 * At `{ at: "min" }`: middleware installed at the default position runs
 * outermost, so an outer provider would answer ahead of this one — the opposite
 * of what a provider is.
 */
export function* useReplElicitation(
  /**
   * Where a question says the element asking it is waiting, or none.
   *
   * Optional because the provider is complete without it: counting a wait is
   * something a reading wants, not something answering a question needs.
   */
  waits?: ReplWaits,
  /**
   * Whether this owner's screen shows authored fields.
   *
   * Off unless an owner says otherwise. The Sidekick's own form and a child
   * REPL answered over ACP show neither, so a question asked with fields is
   * refused there.
   */
  authoredFields = false,
): Operation<ReplElicitations> {
  const changes = createSignal<ReplQuestion | undefined, never>();
  let pending: ReplQuestion | undefined;
  let asked = 0;

  function publish(question: ReplQuestion | undefined): void {
    pending = question;
    changes.send(question);
  }

  yield* Elicitation.around(
    {
      *elicit([request]: [ElicitationRequest]) {
        // Before the schema is read: it judges the fields' answer and does not
        // describe them, so a form drawn from it would not be the author's.
        if (request.form !== undefined && !authoredFields) {
          throw new ElicitationProviderError(
            "This REPL cannot show fields written inside <Elicit> here, so nobody was asked. " +
              "Ask with <Elicit schema={…}>.",
          );
        }
        const presented =
          request.form === undefined
            ? yield* schemaQuestion(request)
            : authoredQuestion(request.message, request.form);
        asked++;
        // This element is waiting on an answer, from here until the question
        // stops existing — however it stops: answered, halted or failed above.
        const release = yield* waits?.hold("question") ?? noWait();
        const started = yield* ReplClock.operations.now();
        try {
          return yield* action<Json>(function (resolve, reject) {
            let settled = false;
            const question: ReplQuestion = {
              get schema() {
                return structuredClone(request.schema);
              },
              get active() {
                return !settled;
              },
              started,
              message: presented.message,
              form: presented.form,
              refuse(error) {
                if (!settled) {
                  settled = true;
                  reject(error);
                }
              },
              submit(values: Readonly<Record<string, string>>): ReplFormOutcome {
                if (settled) {
                  return { kind: "invalid", issues: [] };
                }
                const judged = presented.judge(values);
                if (judged.kind === "invalid") {
                  return judged;
                }
                const projected = projectElicitationAnswer(request.schema, judged.value);
                if (!projected.ok) {
                  settled = true;
                  reject(projected.error);
                  return { kind: "invalid", issues: [] };
                }
                settled = true;
                resolve(judged.value);
                return { kind: "answered", answer: projected.value };
              },
            };
            publish(question);
            // Whatever ends this — an answer, a halt, a failure upstream — the
            // request stops being pending exactly when it stops existing.
            return () => {
              settled = true;
              publish(undefined);
            };
          });
        } finally {
          release();
        }
      },
    },
    { at: "min" },
  );

  return {
    get pending() {
      return pending;
    },
    changes,
    get asked() {
      return asked;
    },
  };
}

/** No reading is counting waits, so nothing is held and nothing is released. */
// deno-lint-ignore require-yield
function* noWait(): Operation<() => void> {
  return () => {};
}
