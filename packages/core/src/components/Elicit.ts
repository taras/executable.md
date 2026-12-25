/**
 * `<Elicit>` — ask a person a structured question, without choosing how
 * (specs/executable-mdx-spec.md §6.16).
 *
 * ```md
 * <Elicit schema={responseSchema} as="response">
 *   Review the implementation plan and provide your decision.
 * </Elicit>
 * ```
 *
 * A document that needs no schema of its own writes the fields instead, and the
 * answer is an object with one property per field:
 *
 * ```md
 * <Elicit as="release">
 *   Which version ships, and to how many people?
 *
 *   <Form.Input name="version" label="Version" required />
 *   <Form.Input name="rollout" label="Rollout" type="number" required />
 * </Elicit>
 * ```
 *
 * The document says what it is asking and what shape the answer must have. It
 * never says how the asking happens, and there is no prop for it: a `mode` prop
 * would make every document that used one a document about its own transport.
 *
 * Which *interaction* reaches a person — a browser form, a terminal, an editor
 * integration — is the host's decision, installed as middleware on the
 * Elicitation Api. That is what has no Markdown spelling, and hosts and tests
 * that need to observe an elicitation reach the same seam directly.
 *
 * A document can still answer its own question, and that is not a transport
 * choice: an `<Answers>` region (§6.16.2) supplies answers to the elicitations
 * inside it, so nobody is asked at all. Writing one says what the answer is, not
 * where the asking would have happened.
 *
 * Asking is three steps and the order is the whole of it. The schema compiles
 * first — the author's, or the one the fields derive — so a question that cannot
 * be used fails before the body expands and before anyone is asked. The body
 * expands next, on every execution including a replay, because the rendered message is half of what identifies
 * the question. The journal wraps only the asking, so a replay restores the
 * unmarked answer without contacting a provider. Marked continuation obtains
 * fresh missing fields while retaining recorded public context.
 *
 * It returns protected live fields for marked input, and validated JSON
 * otherwise. `as`, expression props,
 * props and return validation, binding, invocation lifetime, and settlement are
 * all core's, and this component deliberately does none of them.
 *
 * Unmarked, so a failure fails the document under #251's default. There is no
 * sensible way to carry on from "the person was never asked".
 */

import type { Operation } from "effection";

import { content } from "../component-api.ts";
import { getExpansion } from "../expansion.ts";
import {
  persistElicitation,
  persistProtectedElicitation,
  questionFingerprint,
  refuseChangedQuestion,
} from "../elicit-journal.ts";
import { prepareElicitation, prepareForm, runPreparedElicitation } from "../elicit.ts";
import type { PreparedElicitation } from "../elicit.ts";
import { markFieldsImplementation } from "./form-implementation.ts";
import type { FormField } from "../elicit-form.ts";
import type { Json, PropsSchema, ReturnsSchema } from "../types.ts";
import type { Expansion } from "../expansion.ts";

export const props = {
  type: "object",
  properties: {
    // Either captured JSON text or an already structured value; both normalize
    // through the same compiler. Absent when the question is asked with fields,
    // which are children and so nothing this schema can require.
    schema: {},
  },
  additionalProperties: false,
} satisfies PropsSchema;

/**
 * Any JSON value, because the author's `schema` is the real contract and core
 * enforces it against the provider's answer.
 *
 * The `$schema` marker is what says "a schema, taken as written". A `returns`
 * object carrying neither `type` nor `$schema` is the concise shorthand for an
 * object's properties (§5.1.1), so a bare `{}` would declare an object with no
 * properties — the opposite of any value.
 */
/**
 * The generated use this component is offered for, where it is implemented.
 *
 * Stated here rather than only at the registration, because a component is one
 * declaration wherever it is loaded from: core's registry reads this, and so
 * does a repository `Elicit.ts` on a search path, which is the same
 * implementation reached the other way. A host that selects the name is then
 * offered the same thing by whichever copy answers.
 */
export const generated = {
  paired: { identity: "https://executable.md/components/elicit/ask", effect: "write" },
} as const;

export const returns = {
  $schema: "http://json-schema.org/draft-07/schema#",
} satisfies ReturnsSchema;

export default function* Elicit(props: Record<string, Json>): Operation<unknown> {
  return yield* ask(yield* prepareElicitation(props.schema));
}

markFieldsImplementation(Elicit, elicitFields);

/**
 * The same question asked with fields.
 *
 * The component's mark carries this, and expansion calls it when the invocation
 * wrote no schema: fields are elements, and a component is handed only rendered
 * content.
 */
export function* elicitFields(fields: readonly FormField[]): Operation<unknown> {
  return yield* ask(yield* prepareForm(fields));
}

function* ask(prepared: PreparedElicitation): Operation<unknown> {
  const message = yield* content();

  const expansion = yield* getExpansion();
  const identity = {
    location: formatLocation(expansion),
    fingerprint: questionFingerprint({ schema: prepared.schema, message }),
    schema: prepared.schema,
    position: expansion.position,
  };

  // Before the record is read, so a resumed document cannot bind an answer that
  // was given to a different question.
  yield* refuseChangedQuestion(identity);

  if (prepared.secretFields.length > 0) {
    return yield* persistProtectedElicitation(identity, prepared, message);
  }
  return yield* persistElicitation(identity, () => runPreparedElicitation(prepared, message));
}

/** `path:line:column`, `line:column`, or `unknown` — the durable identity. */
function formatLocation(metadata: Expansion): string {
  const position = metadata.position;
  if (!position) {
    return "unknown";
  }
  const at = `${position.line}:${position.column}`;
  return position.path ? `${position.path}:${at}` : at;
}
