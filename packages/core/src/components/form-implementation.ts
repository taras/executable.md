import type { FunctionComponent } from "../types.ts";

// A repository component can load from a different copy of Core than expansion.
const FORM_IMPLEMENTATION = Symbol.for("executablemd.core.form-implementation");

export function markFormImplementation(fn: FunctionComponent, name: string): void {
  Object.defineProperty(fn, FORM_IMPLEMENTATION, { value: name });
}

export function isFormImplementation(fn: unknown, name: string): boolean {
  return (
    typeof fn === "function" &&
    Object.getOwnPropertyDescriptor(fn, FORM_IMPLEMENTATION)?.value === name
  );
}
