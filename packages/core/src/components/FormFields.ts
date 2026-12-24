/**
 * The fields of the form an `<Elicit>` asks with, and the choices inside one
 * (specs/executable-mdx-spec.md §6.16).
 *
 * Declarations rather than work. Core's own `<Elicit>`, written without a
 * schema, reads its direct field children before its content expands, so an
 * unusable field stops the question before the content has any effect. The
 * functions here run only where nothing read the element, and say so.
 *
 * Every name is an ordinary default. A document whose `Form.Input` is another
 * component has written that component and not a field, so what a name resolved
 * to must carry the declaration's own mark.
 */

import type { Operation } from "effection";

import { markFormImplementation } from "./form-implementation.ts";
import type { FormField } from "../elicit-form.ts";
import { isBlankText } from "../structural-rules.ts";
import type { StructuralViolation } from "../structural-rules.ts";
import type {
  ComponentElement,
  FunctionComponent,
  InvocationForm,
  Json,
  PropsSchema,
  Segment,
} from "../types.ts";

export const FORM_INPUT = "Form.Input";
export const FORM_SELECT1 = "Form.Select1";
export const FORM_SECRET = "Form.Secret";
export const FORM_ITEM = "Form.Item";

const words = { type: "string", minLength: 1 } satisfies PropsSchema;

const named = { name: words, label: words, help: words };

const required = { type: "boolean", default: false } satisfies PropsSchema;

export const inputProps = {
  type: "object",
  properties: {
    ...named,
    type: { type: "string", enum: ["text", "number", "boolean"], default: "text" },
    required,
  },
  required: ["name", "label"],
  additionalProperties: false,
} satisfies PropsSchema;

/** What a choice and a password both take. */
export const fieldProps = {
  type: "object",
  properties: { ...named, required },
  required: ["name", "label"],
  additionalProperties: false,
} satisfies PropsSchema;

export const itemProps = {
  type: "object",
  properties: { label: words, value: words },
  required: ["label", "value"],
  additionalProperties: false,
} satisfies PropsSchema;

// deno-lint-ignore require-yield
export function* FormInput(): Operation<never> {
  throw new Error(strayMessage(FORM_INPUT));
}

// deno-lint-ignore require-yield
export function* FormSelect1(): Operation<never> {
  throw new Error(strayMessage(FORM_SELECT1));
}

// deno-lint-ignore require-yield
export function* FormSecret(): Operation<never> {
  throw new Error(strayMessage(FORM_SECRET));
}

// deno-lint-ignore require-yield
export function* FormItem(): Operation<never> {
  throw new Error(strayMessage(FORM_ITEM));
}

/** One of core's form elements: what implements it and how it is written. */
export interface FormElement {
  readonly fn: FunctionComponent;
  readonly props: PropsSchema;
  readonly form: InvocationForm;
}

export const FORM_ELEMENTS: ReadonlyMap<string, FormElement> = new Map<string, FormElement>([
  [FORM_INPUT, { fn: FormInput, props: inputProps, form: "self-closing" }],
  [FORM_SELECT1, { fn: FormSelect1, props: fieldProps, form: "paired" }],
  [FORM_SECRET, { fn: FormSecret, props: fieldProps, form: "self-closing" }],
  [FORM_ITEM, { fn: FormItem, props: itemProps, form: "self-closing" }],
]);

for (const [name, element] of FORM_ELEMENTS) {
  markFormImplementation(element.fn, name);
}

export function strayMessage(name: string): string {
  return name === FORM_ITEM
    ? "<Form.Item> declares a choice only directly inside a <Form.Select1>."
    : `<${name}> declares a field only directly inside an <Elicit> that has no schema.`;
}

/** What an `<Elicit>` with neither a schema nor a field of its own says. */
export function missingQuestionMessage(): string {
  return '<Elicit> needs fields to ask for: write <Form.Input name="…" label="…" /> directly inside it, or pass schema={…}.';
}

/** What an `<Elicit>` says when a field's name is some other component. */
export function replacedMessage(name: string): string {
  return `<Elicit> cannot read its fields: ${name} is another component in this document. Pass schema={…} instead.`;
}

/** Whether this element has the name of a field, whatever that name resolves to. */
export function isFormField(segment: Segment): segment is ComponentElement {
  return (
    segment.type === "component" && segment.name !== FORM_ITEM && FORM_ELEMENTS.has(segment.name)
  );
}

export function isFormItem(segment: Segment): segment is ComponentElement {
  return segment.type === "component" && segment.name === FORM_ITEM;
}

/** The names of core's form elements these fields are written with, each once. */
export function formNames(fields: readonly ComponentElement[]): readonly string[] {
  const elements = fields.flatMap((field) => [field, ...field.children.filter(isFormItem)]);
  return [...new Set(elements.map(({ name }) => name))];
}

/** What a form element's own source decides, before any of its props has a value. */
export function formElementViolation(element: ComponentElement): StructuralViolation | undefined {
  const { name } = element;
  const refuse = (message: string): StructuralViolation => ({
    code: "structural-usage-invalid",
    source: name,
    message,
    element,
  });
  const what = name === FORM_ITEM ? "choice" : "field";
  if ("as" in element.props || "as" in element.expressions) {
    return refuse(`<${name}> binds nothing. Put \`as\` on the <Elicit> to capture every answer.`);
  }
  if ("slot" in element.props || "slot" in element.expressions) {
    return refuse(`<${name}> takes no slot: it is a ${what} and not content.`);
  }
  if (name === FORM_SELECT1) {
    if (!element.children.some(isFormItem)) {
      return refuse(
        '<Form.Select1> needs choices: write <Form.Item label="…" value="…" /> directly inside it.',
      );
    }
    if (!element.children.every((child) => isFormItem(child) || isBlankText(child))) {
      return refuse(
        "<Form.Select1> holds only <Form.Item> choices. Put other text before the field, or in `help`.",
      );
    }
  }
  const checkbox = name === FORM_INPUT ? requiredCheckboxMessage(element.props) : undefined;
  return checkbox === undefined ? undefined : refuse(checkbox);
}

/** An unchecked box is an answer, so there is nothing `required` could ask of one. */
export function requiredCheckboxMessage(props: Record<string, Json>): string | undefined {
  return props.type === "boolean" && props.required === true
    ? '<Form.Input type="boolean"> is always answered, true or false. Remove `required`.'
    : undefined;
}

/** One field, from props its own schema has accepted and the choices inside it. */
export function formField(
  element: string,
  accepted: Record<string, Json>,
  items: readonly Record<string, Json>[],
): FormField {
  const text = {
    name: String(accepted.name),
    label: String(accepted.label),
    ...(accepted.help === undefined ? {} : { help: String(accepted.help) }),
  };
  if (element === FORM_INPUT && accepted.type === "boolean") {
    return { kind: "checkbox", ...text };
  }
  const entered = { ...text, required: accepted.required === true };
  if (element === FORM_SELECT1) {
    return {
      kind: "choice",
      ...entered,
      options: items.map((item) => ({ label: String(item.label), value: String(item.value) })),
    };
  }
  if (element === FORM_SECRET) {
    return { kind: "password", ...entered };
  }
  return { kind: accepted.type === "number" ? "number" : "text", ...entered };
}
