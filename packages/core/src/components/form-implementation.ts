import type { Operation } from "effection";

import type { FormField } from "../elicit-form.ts";
import type { ComponentInvocation } from "../invocation-identity.ts";
import type { FunctionComponent } from "../types.ts";

// A repository component can load from a different copy of Core than expansion.
const FORM_IMPLEMENTATION = Symbol.for("executablemd.core.form-implementation");
const FIELDS_IMPLEMENTATION = Symbol.for("executablemd.core.fields-implementation");

/** What an `<Elicit>` with no field of its own says. */
export function missingQuestionMessage(): string {
  return '<Elicit> needs fields to ask for: write <Form.Input name="…" label="…" /> directly inside it.';
}

/** Asks a question whose fields were written in its content. */
export type FieldsImplementation = (
  fields: readonly FormField[],
  invocation: ComponentInvocation,
) => Operation<unknown>;

/** Mark one of core's own form elements as the element of that name. */
export function markFormImplementation(fn: FunctionComponent, name: string): void {
  Object.defineProperty(fn, FORM_IMPLEMENTATION, { value: name });
}

export function isFormImplementation(fn: unknown, name: string): boolean {
  return (
    typeof fn === "function" &&
    Object.getOwnPropertyDescriptor(fn, FORM_IMPLEMENTATION)?.value === name
  );
}

/**
 * State how this `<Elicit>` asks when it was written with fields.
 *
 * On the implementation rather than known to expansion, because the selected
 * one may be a host's, or stand behind an admission guard: a wrapper that
 * forwards this keeps both of its entrances behind the same checks.
 */
export function markFieldsImplementation(fn: FunctionComponent, ask: FieldsImplementation): void {
  Object.defineProperty(fn, FIELDS_IMPLEMENTATION, { value: ask });
}

/** How this implementation asks with fields, or nothing when it reads none. */
export function fieldsImplementation(fn: unknown): FieldsImplementation | undefined {
  if (typeof fn !== "function") {
    return undefined;
  }
  const ask: unknown = Object.getOwnPropertyDescriptor(fn, FIELDS_IMPLEMENTATION)?.value;
  return isFieldsImplementation(ask) ? ask : undefined;
}

function isFieldsImplementation(value: unknown): value is FieldsImplementation {
  return typeof value === "function";
}
