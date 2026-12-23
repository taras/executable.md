/**
 * `<Form.Input>` — one field of the form an `<Elicit>` asks with
 * (specs/executable-mdx-spec.md §6.16).
 *
 * A declaration rather than work. Core's own `<Elicit>`, written without a
 * schema, reads its direct `<Form.Input>` children before its content expands,
 * so an unusable field stops the question before the content has any effect.
 * This function runs only where no `<Elicit>` read the element, and says so.
 *
 * The name is an ordinary default. A document whose `Form.Input` is another
 * component has written that component and not a field, so `<Elicit>` compares
 * what the name resolved to with this function instead of trusting the name.
 */

import type { Operation } from "effection";

import type { FormField } from "../elicit-form.ts";
import type { StructuralViolation } from "../structural-rules.ts";
import type { ComponentElement, InvocationForm, Json, PropsSchema, Segment } from "../types.ts";

export const FORM_INPUT = "Form.Input";

export const forms: readonly InvocationForm[] = ["self-closing"];

export const props = {
  type: "object",
  properties: {
    name: { type: "string", minLength: 1 },
    label: { type: "string", minLength: 1 },
    type: { type: "string", enum: ["text", "number"], default: "text" },
    required: { type: "boolean", default: false },
  },
  required: ["name", "label"],
  additionalProperties: false,
} satisfies PropsSchema;

// deno-lint-ignore require-yield
export default function* FormInput(): Operation<never> {
  throw new Error(strayFormInputMessage());
}

export function strayFormInputMessage(): string {
  return "<Form.Input> declares a field only directly inside an <Elicit> that has no schema.";
}

/** What an `<Elicit>` with neither a schema nor a field of its own says. */
export function missingQuestionMessage(): string {
  return '<Elicit> needs fields to ask for: write <Form.Input name="…" label="…" /> directly inside it, or pass schema={…}.';
}

/** What an `<Elicit>` says when `Form.Input` names some other component. */
export function replacedFormInputMessage(): string {
  return "<Elicit> cannot read its fields: Form.Input is another component in this document. Pass schema={…} instead.";
}

export function isFormInput(segment: Segment): segment is ComponentElement {
  return segment.type === "component" && segment.name === FORM_INPUT;
}

/** What a field's own source decides, before any of its props has a value. */
export function formInputViolation(element: ComponentElement): StructuralViolation | undefined {
  const refuse = (message: string): StructuralViolation => ({
    code: "structural-usage-invalid",
    source: FORM_INPUT,
    message,
    element,
  });
  if ("as" in element.props || "as" in element.expressions) {
    return refuse("<Form.Input> binds nothing. Put `as` on the <Elicit> to capture every answer.");
  }
  if ("slot" in element.props || "slot" in element.expressions) {
    return refuse("<Form.Input> takes no slot: it is a field and not content.");
  }
  return undefined;
}

/** One field, from props this module's schema has accepted. */
export function formField(accepted: Record<string, Json>): FormField {
  return {
    kind: accepted.type === "number" ? "number" : "text",
    name: String(accepted.name),
    label: String(accepted.label),
    required: accepted.required === true,
  };
}
