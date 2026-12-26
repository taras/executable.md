/**
 * The fields of a single-page form, and what makes an answer to them valid.
 *
 * A form is a list of fields, and each field's name is a property of the JSON
 * answer. `formSchema` derives a draft-07 schema from the fields, and
 * `prepareForm` (`elicit.ts`) prepares it as any other question, so the
 * validator that judges an answer, the protection of a password, and what a
 * recording retains are the ones `<Elicit>` already has. A provider presents
 * the fields themselves; the schema only judges.
 *
 * Two kinds of input reach that validator. A draft is what a person has entered
 * so far, where a number is still text and an untouched field is absent;
 * `acceptDraft` decodes it first. A typed answer, such as `<Answers>` supplies,
 * is judged as it is, so `"42"` is not a number there.
 *
 * No message here quotes what was entered, because it may be a password.
 */

import type { ValidateFunction } from "ajv";
import { Err, Ok } from "effection";
import type { Result } from "effection";

import { canonicalJson } from "./canonical.ts";
import { ParseSchemaError, validateParsed } from "./components/parse-schema.ts";
import { isJsonObject } from "./json.ts";
import type { Json, JsonObject } from "./types.ts";
import type { NormalizedIssue } from "./validate.ts";

interface FieldText {
  /** The answer property this field fills. */
  readonly name: string;
  readonly label: string;
  readonly help?: string;
}

interface EnteredField extends FieldText {
  readonly kind: "text" | "number" | "password";
  readonly required?: boolean;
}

interface CheckboxField extends FieldText {
  readonly kind: "checkbox";
}

interface ChoiceField extends FieldText {
  readonly kind: "choice";
  readonly required?: boolean;
  readonly options: readonly { readonly label: string; readonly value: string }[];
}

export type FormField = EnteredField | CheckboxField | ChoiceField;

/**
 * What a person has entered: text for a text, number or password field, the
 * chosen option's value for a choice, a boolean for a checkbox. A field nobody
 * has touched is absent.
 */
export type FormDraft = Readonly<Record<string, string | boolean>>;

/** The form a provider presents, in the order its author wrote the fields. */
export interface ElicitationForm {
  readonly fields: readonly FormField[];
  /**
   * Decode one submitted draft and judge it by the fields' own rules.
   *
   * The value is the finished answer to return from the provider. A refusal is
   * a {@link FormDraftError} and changes nothing, so the same form can stay open
   * while its person corrects it.
   */
  accept(draft: FormDraft): Result<JsonObject>;
}

export interface FieldError {
  /** Absent when the answer as a whole is wrong rather than one field. */
  readonly name?: string;
  readonly message: string;
}

/** A draft that is not an answer yet. */
export class FormDraftError extends Error {
  readonly fields: readonly FieldError[];

  constructor(fields: readonly FieldError[]) {
    super(
      fields
        .map(({ name, message }) => (name === undefined ? message : `${name}: ${message}`))
        .join("\n"),
    );
    this.name = "FormDraftError";
    this.fields = fields;
  }
}

const SINGLE_LINE = "^[^\\r\\n]*$";
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** The schema an answer to these fields satisfies. */
export function formSchema(fields: readonly FormField[]): JsonObject {
  refuseRepeated(
    fields.map((field) => field.name),
    "field name",
  );
  return {
    type: "object",
    properties: Object.fromEntries(fields.map((field) => [field.name, fieldSchema(field)])),
    required: fields
      .filter((field) => field.kind === "checkbox" || field.required === true)
      .map((field) => field.name),
    additionalProperties: false,
  };
}

/**
 * The fields a schema was derived from, or nothing for any other schema.
 *
 * For a question that crossed a transport carrying its schema alone. These are
 * the author's fields rather than a guess at them: they derive this exact schema
 * again, and `formSchema` writes everything a field states.
 */
export function formFields(schema: JsonObject): readonly FormField[] | undefined {
  const { properties, required } = schema;
  if (!isJsonObject(properties) || !Array.isArray(required)) {
    return undefined;
  }
  const names = Object.keys(properties);
  const fields = names.flatMap(
    (name) => readField(name, properties[name], required.includes(name)) ?? [],
  );
  if (fields.length === 0 || fields.length < names.length || repeatsOption(fields)) {
    return undefined;
  }
  return canonicalJson(formSchema(fields)) === canonicalJson(schema) ? fields : undefined;
}

function readField(
  name: string,
  property: Json | undefined,
  required: boolean,
): FormField | undefined {
  if (!isJsonObject(property) || typeof property.title !== "string") {
    return undefined;
  }
  const { type, title: label, description: help, oneOf, writeOnly } = property;
  const text = { name, label, ...(typeof help === "string" ? { help } : {}) };
  if (type === "boolean") {
    return { ...text, kind: "checkbox" };
  }
  const entered = { ...text, ...(required ? { required } : {}) };
  if (Array.isArray(oneOf)) {
    const options = oneOf.flatMap((one) =>
      isJsonObject(one) && typeof one.const === "string" && typeof one.title === "string"
        ? [{ label: one.title, value: one.const }]
        : [],
    );
    return { ...entered, kind: "choice", options };
  }
  if (type === "number") {
    return { ...entered, kind: "number" };
  }
  return { ...entered, kind: writeOnly === true ? "password" : "text" };
}

/** Whether a choice repeats an option, which no author's fields can. */
function repeatsOption(fields: readonly FormField[]): boolean {
  return fields.some(
    (field) =>
      field.kind === "choice" &&
      (new Set(field.options.map(({ value }) => value)).size < field.options.length ||
        new Set(field.options.map(({ label }) => label)).size < field.options.length),
  );
}

/**
 * Decode a draft and judge the result by the validator compiled from the fields.
 *
 * Text that is not a number stays text, so the validator refuses it rather than
 * a second set of rules here. The accepted answer holds a password as entered;
 * `<Elicit>` protects it when it records the answer.
 */
export function acceptDraft(
  fields: readonly FormField[],
  validate: ValidateFunction,
  draft: FormDraft,
): Result<JsonObject> {
  const answer: JsonObject = { ...draft };
  for (const { kind, name } of fields) {
    const entered = Object.hasOwn(draft, name) ? draft[name] : undefined;
    if (kind === "checkbox" && entered === undefined) {
      answer[name] = false;
    }
    if (kind === "number" && typeof entered === "string") {
      const text = entered.trim();
      if (text === "") {
        delete answer[name];
      } else if (DECIMAL.test(text)) {
        answer[name] = Number(text);
      }
    }
  }
  const issues = validateParsed(validate, answer);
  return issues.length === 0
    ? Ok(answer)
    : Err(
        new FormDraftError(
          fieldIssues(fields, issues).map((issue) => {
            const name = issueField(issue);
            return name === undefined
              ? { message: issue.message }
              : { name, message: issue.message };
          }),
        ),
      );
}

/** The validator's issues as what to correct, once per field. */
export function fieldIssues(
  fields: readonly FormField[],
  issues: readonly NormalizedIssue[],
): NormalizedIssue[] {
  const corrections = new Map<string | undefined, NormalizedIssue>();
  for (const issue of issues) {
    const name = issueField(issue);
    if (!corrections.has(name)) {
      const field = fields.find((candidate) => candidate.name === name);
      corrections.set(name, { ...issue, message: correction(name, field, issue.keyword) });
    }
  }
  return [...corrections.values()];
}

function fieldSchema(field: FormField): JsonObject {
  const text: JsonObject = {
    title: field.label,
    ...(field.help === undefined ? {} : { description: field.help }),
  };
  switch (field.kind) {
    case "checkbox":
      return { type: "boolean", ...text };
    case "number":
      return { type: "number", ...text };
    case "choice":
      refuseRepeated(
        field.options.map((option) => option.value),
        `option value in "${field.name}"`,
      );
      refuseRepeated(
        field.options.map((option) => option.label),
        `option label in "${field.name}"`,
      );
      // `oneOf` rather than `enum`, which has nowhere to put a label.
      return {
        type: "string",
        ...text,
        oneOf: field.options.map(({ label, value }) => ({ const: value, title: label })),
      };
    case "text":
    case "password":
      return {
        type: "string",
        ...text,
        pattern: SINGLE_LINE,
        ...(field.kind === "password" ? { writeOnly: true } : {}),
        ...(field.required === true ? { minLength: 1 } : {}),
      };
  }
}

function refuseRepeated(values: readonly string[], what: string): void {
  const repeated = values.find((value, index) => values.indexOf(value) !== index);
  if (repeated !== undefined) {
    throw new ParseSchemaError(`<Elicit /> form repeats the ${what} ${JSON.stringify(repeated)}.`);
  }
}

/** Every rule sits on the root or on one field, so the path is at most one token. */
function issueField(issue: NormalizedIssue): string | undefined {
  if (issue.instancePath !== "") {
    return issue.instancePath.slice(1).replaceAll("~1", "/").replaceAll("~0", "~");
  }
  const params = isJsonObject(issue.params) ? issue.params : {};
  const name = params.missingProperty ?? params.additionalProperty;
  return typeof name === "string" ? name : undefined;
}

function correction(
  name: string | undefined,
  field: FormField | undefined,
  keyword: string,
): string {
  if (field === undefined) {
    return name === undefined
      ? "Must be an object with one property per field."
      : "Is not a field of this form.";
  }
  switch (field.kind) {
    case "checkbox":
      return "Must be true or false.";
    case "number":
      return "Enter a number, such as 42 or 3.5.";
    case "choice":
      return keyword === "required"
        ? `Choose one of: ${field.options.map((option) => option.label).join(", ")}.`
        : `Must be one of ${field.options.map((option) => JSON.stringify(option.value)).join(", ")}.`;
    case "text":
    case "password":
      if (keyword === "type") {
        return "Must be text.";
      }
      return keyword === "pattern" ? "Must be a single line." : "Enter a value.";
  }
}
