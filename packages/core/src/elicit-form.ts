/**
 * A single-page form, as one elicitation.
 *
 * A form is a list of fields, and each field's name is a property of the JSON
 * answer. `prepareForm` derives a draft-07 schema from the fields and prepares
 * it as any other question, so the validator that judges an answer, the
 * protection of a password, and what a recording retains are the ones
 * `<Elicit>` already has.
 *
 * Two kinds of input reach that validator. A draft is what a person has entered
 * so far, where a number is still text and an untouched field is absent;
 * `acceptDraft` decodes it first. A typed answer, such as `<Answers>` supplies,
 * goes to `runPreparedElicitation` as it is, so `"42"` is not a number there.
 *
 * No message here quotes what was entered, because it may be a password.
 */

import { Err, Ok } from "effection";
import type { Operation, Result } from "effection";

import { ParseSchemaError, validateParsed } from "./components/parse-schema.ts";
import { prepareElicitation } from "./elicit.ts";
import type { PreparedElicitation } from "./elicit.ts";
import { isJsonObject } from "./json.ts";
import type { JsonObject } from "./types.ts";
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

export interface PreparedForm {
  readonly fields: readonly FormField[];
  readonly elicitation: PreparedElicitation;
}

/**
 * What a person has entered: text for a text, number or password field, the
 * chosen option's value for a choice, a boolean for a checkbox. A field nobody
 * has touched is absent.
 */
export type FormDraft = Readonly<Record<string, string | boolean>>;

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

export function* prepareForm(fields: readonly FormField[]): Operation<PreparedForm> {
  refuseRepeated(
    fields.map((field) => field.name),
    "field name",
  );
  const schema: JsonObject = {
    type: "object",
    properties: Object.fromEntries(fields.map((field) => [field.name, fieldSchema(field)])),
    required: fields
      .filter((field) => field.kind === "checkbox" || field.required === true)
      .map((field) => field.name),
    additionalProperties: false,
  };
  return { fields, elicitation: yield* prepareElicitation(schema) };
}

/**
 * Decode a draft and judge the result by the form's own schema.
 *
 * Text that is not a number stays text, so the validator refuses it rather than
 * a second set of rules here. The accepted answer holds a password as entered;
 * `<Elicit>` protects it when it records the answer.
 */
export function acceptDraft(form: PreparedForm, draft: FormDraft): Result<JsonObject> {
  const answer: JsonObject = { ...draft };
  for (const { kind, name } of form.fields) {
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
  const issues = validateParsed(form.elicitation.validate, answer);
  return issues.length === 0 ? Ok(answer) : Err(new FormDraftError(fieldErrors(form, issues)));
}

/** What to correct, once per field, from the validator's issues with an answer. */
export function fieldErrors(
  form: PreparedForm,
  issues: readonly NormalizedIssue[],
): readonly FieldError[] {
  const errors = new Map<string | undefined, FieldError>();
  for (const issue of issues) {
    const name = issueField(issue);
    if (errors.has(name)) {
      continue;
    }
    const field = form.fields.find((candidate) => candidate.name === name);
    if (name === undefined) {
      errors.set(name, { message: "Must be an object with one property per field." });
    } else if (field === undefined) {
      errors.set(name, { name, message: "Is not a field of this form." });
    } else {
      errors.set(name, { name, message: correction(field, issue.keyword) });
    }
  }
  return [...errors.values()];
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

function correction(field: FormField, keyword: string): string {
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
