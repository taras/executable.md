import { ElicitationProviderError } from "@executablemd/core";
import { formFields } from "@executablemd/core/host";
import { z } from "zod";
import type { XmdResponse } from "@executablemd/acp";
import type { ReplSession } from "../repl/session.ts";
import type { SidekickOwner } from "../repl/sidekick/owner.ts";
import type { FormField } from "@executablemd/core";
import { CHECKED } from "../repl/elicitation.ts";
import type { ReplFormOutcome, ReplQuestion } from "../repl/elicitation.ts";

const identity = z.string().min(1).max(512);
export const ChildInput = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("question"),
      requestId: identity,
      message: z.string(),
      schema: z.record(z.string(), z.json()),
    })
    .strict(),
  z
    .object({
      kind: z.literal("permission"),
      requestId: identity,
      toolCall: z
        .object({ toolCallId: identity, title: z.string().optional(), kind: z.string().optional() })
        .strict(),
      options: z.array(
        z
          .object({
            optionId: identity,
            name: z.string(),
            kind: z.enum(["allow_once", "allow_always", "reject_once", "reject_always"]),
          })
          .strict(),
      ),
    })
    .strict(),
]);
export type ChildInput = z.infer<typeof ChildInput>;
const address = z
  .object({
    kind: z.enum(["question", "permission"]),
    requestId: identity,
    presentationId: identity,
  })
  .strict();
export const ChildResponseRequest = address.extend({ value: z.unknown() }).strict();
const Content = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));

/** The JSON type a client answers each kind of field with. */
const ANSWERED_WITH: Readonly<Record<FormField["kind"], "string" | "number" | "boolean">> = {
  text: "string",
  password: "string",
  choice: "string",
  number: "number",
  checkbox: "boolean",
};

/**
 * Submit a client's typed answer to the form that holds what a person enters.
 *
 * A value of another type is refused here, because the form reads text as a
 * number and would take one for it.
 */
function submitTyped(
  question: ReplQuestion,
  fields: readonly FormField[],
  content: z.infer<typeof Content>,
): ReplFormOutcome {
  const wrong = fields.filter(
    ({ kind, name }) =>
      Object.hasOwn(content, name) && typeof content[name] !== ANSWERED_WITH[kind],
  );
  if (wrong.length > 0) {
    return {
      kind: "invalid",
      issues: [],
      fields: wrong.map(({ kind, name }) => ({
        name,
        message: `Must be a ${ANSWERED_WITH[kind]}.`,
      })),
    };
  }
  // A box that is not checked holds nothing in the form.
  const entered = Object.entries(content).filter(
    ([name, value]) =>
      value !== false || !fields.some((field) => field.name === name && field.kind === "checkbox"),
  );
  return question.submit(
    Object.fromEntries(
      entered.map(([name, value]) => [name, value === true ? CHECKED : String(value)]),
    ),
  );
}

/** What to correct as normalized issues, which is how a response carries it. */
function issuesOf(refused: Extract<ReplFormOutcome, { readonly kind: "invalid" }>) {
  return refused.fields === undefined
    ? [...refused.issues]
    : refused.fields.map(({ name, message }) => ({
        instancePath:
          name === undefined ? "" : `/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`,
        schemaPath: "",
        keyword: "field",
        params: {},
        message,
      }));
}

type Presentation = {
  input: ChildInput;
  current(): boolean;
  submit(value: unknown): XmdResponse;
  responded: boolean;
  retired: boolean;
};

export function createChildRequests(
  owner: SidekickOwner,
  session: ReplSession,
  identify: () => string,
) {
  const names = new WeakMap<ReplQuestion, string>();
  const presentations = new Map<string, Presentation>();
  function name(question: ReplQuestion): string {
    let known = names.get(question);
    if (known === undefined) {
      known = identify();
      names.set(question, known);
    }
    return known;
  }
  function questions(): ReplQuestion[] {
    return [owner.questions.pending, session.elicitation.pending].filter(
      (one): one is ReplQuestion => one !== undefined && one.active !== false,
    );
  }
  function list(): ChildInput[] {
    return [
      ...questions().map((question) =>
        ChildInput.parse({
          kind: "question",
          requestId: name(question),
          message: question.message,
          schema: question.schema,
        }),
      ),
      ...session.agent.requests.map((request) =>
        ChildInput.parse({
          kind: "permission",
          requestId: request.key,
          toolCall: { toolCallId: request.toolCallId, title: request.title, kind: request.kind },
          options: request.choices,
        }),
      ),
    ];
  }
  return {
    list,
    release(presentationId: string) {
      presentations.delete(presentationId);
    },
    offer(requestId: string) {
      const input = list().find((one) => one.requestId === requestId);
      if (input === undefined) {
        return null;
      }
      if (presentations.size >= 64) {
        throw new Error("This child input connection has reached its presentation bound.");
      }
      const presentationId = identify();
      const correlation = { kind: input.kind, requestId, presentationId };
      const question = questions().find((one) => name(one) === requestId);
      const current = () =>
        input.kind === "question"
          ? question !== undefined && questions().includes(question)
          : session.agent.requests.some((one) => one.key === requestId);
      presentations.set(presentationId, {
        input,
        current,
        responded: false,
        retired: false,
        submit(value): XmdResponse {
          if (!current()) {
            return { ...correlation, event: "response", outcome: "stale" };
          }
          if (input.kind === "question" && question !== undefined) {
            const refusal = z
              .object({ action: z.literal("refuse"), reason: z.literal("live-input-required") })
              .strict()
              .safeParse(value);
            if (refusal.success && question.form.fields.some((field) => field.secret)) {
              question.refuse?.(
                new ElicitationProviderError(
                  "Protected input requires a live form-capable responder; attach a capable client and resume in the foreground.",
                ),
              );
              return { ...correlation, event: "response", outcome: "not-submitted" };
            }
            const response = z
              .discriminatedUnion("action", [
                z
                  .object({
                    action: z.literal("accept"),
                    content: Content,
                  })
                  .strict(),
                z.object({ action: z.enum(["cancel", "decline"]) }).strict(),
              ])
              .safeParse(value);
            if (!response.success) {
              return {
                ...correlation,
                event: "response",
                outcome: "invalid",
                reason: "response-format",
              };
            }
            if (response.data.action !== "accept") {
              return { ...correlation, event: "response", outcome: "not-submitted" };
            }
            const { content } = response.data;
            const fields = formFields(input.schema);
            const text = z.record(z.string(), z.string()).safeParse(content);
            if (fields === undefined && !text.success) {
              return {
                ...correlation,
                event: "response",
                outcome: "invalid",
                reason: "response-format",
              };
            }
            const result =
              fields === undefined
                ? question.submit(text.data ?? {})
                : submitTyped(question, fields, content);
            return result.kind === "answered"
              ? { ...correlation, event: "response", outcome: "accepted" }
              : {
                  ...correlation,
                  kind: "question",
                  event: "response",
                  outcome: "invalid",
                  reason: "schema",
                  issues: issuesOf(result),
                };
          }
          const response = z
            .object({
              outcome: z.discriminatedUnion("outcome", [
                z.object({ outcome: z.literal("selected"), optionId: z.string() }).strict(),
                z.object({ outcome: z.literal("cancelled") }).strict(),
              ]),
            })
            .strict()
            .safeParse(value);
          if (!response.success) {
            return {
              ...correlation,
              event: "response",
              outcome: "invalid",
              reason: "response-format",
            };
          }
          if (response.data.outcome.outcome === "cancelled") {
            return { ...correlation, event: "response", outcome: "not-submitted" };
          }
          const optionId = response.data.outcome.optionId;
          if (
            input.kind !== "permission" ||
            !input.options.some((one) => one.optionId === optionId)
          ) {
            return {
              ...correlation,
              kind: "permission",
              event: "response",
              outcome: "invalid",
              reason: "option-not-offered",
            };
          }
          return {
            ...correlation,
            event: "response",
            outcome: session.permissions.choose(requestId, optionId) ? "accepted" : "stale",
          };
        },
      });
      return { input, presentationId };
    },
    respond(request: z.infer<typeof ChildResponseRequest>): XmdResponse {
      const held = presentations.get(request.presentationId);
      if (
        held === undefined ||
        held.input.requestId !== request.requestId ||
        held.input.kind !== request.kind
      ) {
        throw new Error("This presentation is unknown or already classified.");
      }
      if (held.responded) {
        throw new Error("This presentation has already classified its one response.");
      }
      held.responded = true;
      presentations.delete(request.presentationId);
      if (held.retired) {
        return {
          kind: request.kind,
          requestId: request.requestId,
          presentationId: request.presentationId,
          event: "response",
          outcome: "stale",
        };
      }
      return held.submit(request.value);
    },
    retire(presentationId: string): XmdResponse | undefined {
      const held = presentations.get(presentationId);
      if (held === undefined || held.retired || held.responded || held.current()) {
        return undefined;
      }
      held.retired = true;
      return {
        kind: held.input.kind,
        requestId: held.input.requestId,
        presentationId,
        event: "retired",
        reason: "request-ended",
      };
    },
  };
}
