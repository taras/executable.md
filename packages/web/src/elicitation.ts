/**
 * Answering an elicitation with a browser form.
 *
 * `<Elicit>` describes a question without saying how it is asked. This is one
 * answer to "how": a host installs it, and every elicitation in that scope opens
 * the same loopback form `<WebForm>` serves.
 *
 * The adapter is deliberately thin, and what it does *not* do is the point. It
 * closes over nothing. It never calls `content()`, `invocation()`, or reads a
 * binding environment — everything it uses arrives in the request, which carries
 * the rendered message and the compiled schema and nothing else. No `as`, no run
 * identity, no journal handle crosses this boundary, so the provider cannot
 * depend on the component that asked and can be replaced without it noticing.
 *
 * A host's question asked with a schema has no UI schema. The request has no way
 * to express one, and inventing a default here would make the same document render
 * differently depending on which provider a host installed. An author who wants
 * RJSF presentation control writes `<WebForm>`, which is exactly what it is for.
 *
 * A question asked with fields says how two of its controls are shown, so those
 * are restated for this page by `authoredForm`. The rest of the derived schema
 * draws what the author wrote.
 *
 * It lives here rather than in the CLI because the sanitization boundary does.
 * `renderBody` is the only supported way to turn a document's markdown into
 * page content, and its threat model is documented beside it; exporting it so a
 * second package could call it correctly would be worse than keeping the one
 * caller here.
 *
 * `parseDeclaration` re-checks what core already refused — a `__proto__`
 * declared name, a reference leaving the schema. Reached through the
 * Elicitation Api's own callers those are unreachable, because core refuses both
 * before any provider is contacted. They stay as defense in depth for a host calling `liveForm`
 * directly, and because this module should not depend on which of its callers
 * happens to be strict.
 */

import { Elicitation, type ElicitationForm, isJsonObject } from "@executablemd/core";
import type { Operation } from "effection";

import { parseDeclaration } from "./declaration.ts";
import type { Json, JsonObject } from "./json.ts";
import { liveForm } from "./live-form.ts";
import { renderBody } from "./markdown.ts";

/**
 * Answer elicitations in this scope with a browser form.
 *
 * Installed at `{ at: "min" }` like any provider: the nearest one answers, so a
 * document's own `<Answers>` region still wins inside it and the host's form is
 * what everything else falls back to.
 */
export function installWebElicitation(): Operation<void> {
  return Elicitation.around(
    {
      *elicit([request]): Operation<Json> {
        const { schema } = parseDeclaration("Elicit", request.schema);
        const content = renderBody(request.message);
        const { form } = request;
        if (form === undefined) {
          return yield* liveForm({ schema, content });
        }
        const answer = yield* liveForm({ ...authoredForm(schema, form), content });
        return isJsonObject(answer) ? { ...unchecked(form), ...answer } : answer;
      },
    },
    { at: "min" },
  );
}

/**
 * The derived schema as this page can show it.
 *
 * The page chooses the first of a `oneOf`'s constants before anyone has, so a
 * choice is an `enum` whose labels stand beside it. It leaves a box nobody
 * checked out of the answer and marks a required one, so a checkbox is not
 * required here and `unchecked` completes the answer.
 */
function authoredForm(
  schema: JsonObject,
  { fields }: ElicitationForm,
): { schema: JsonObject; uiSchema: JsonObject } {
  const properties = isJsonObject(schema.properties) ? { ...schema.properties } : {};
  const uiSchema: JsonObject = {};
  for (const field of fields) {
    const property = properties[field.name];
    if (field.kind === "choice" && isJsonObject(property)) {
      const { oneOf: _, ...rest } = property;
      properties[field.name] = { ...rest, enum: field.options.map(({ value }) => value) };
      uiSchema[field.name] = { "ui:enumNames": field.options.map(({ label }) => label) };
    }
  }
  const required = fields
    .filter((field) => field.kind !== "checkbox" && field.required === true)
    .map(({ name }) => name);
  return { schema: { ...schema, properties, required }, uiSchema };
}

/** Every checkbox of this form, as a box nobody checked answers. */
function unchecked({ fields }: ElicitationForm): JsonObject {
  return Object.fromEntries(
    fields.filter(({ kind }) => kind === "checkbox").map(({ name }) => [name, false]),
  );
}
