/**
 * The form field model, through the elicitation it prepares.
 *
 * Drafts are judged directly. Typed answers go through the real `<Elicit>` and
 * `<Answers>`, asked with the schema the form derived, because a form has
 * no validation, secret or recording path of its own.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { InMemoryStream } from "@executablemd/durable-streams";
import { useStubFs } from "@executablemd/runtime/test";
import { scoped } from "effection";
import type { Operation } from "effection";

import { collect } from "../src/collect.ts";
import { FormDraftError, formFields, formSchema } from "../src/elicit-form.ts";
import type { ElicitationForm, FormDraft, FormField } from "../src/elicit-form.ts";
import { ElicitValidationError, prepareForm, runPreparedElicitation } from "../src/elicit.ts";
import type { PreparedElicitation } from "../src/elicit.ts";
import { Elicitation } from "../src/elicitation-api.ts";
import { execute } from "../src/execute.ts";
import { useTempFileCompiler } from "../src/temp-file-compiler.ts";
import type { Json } from "../src/types.ts";

const PASSWORD = "correct-horse-battery";
const LINE_BREAKS = ["\n", "\r", "\r\n"];

const FIELDS: readonly FormField[] = [
  { kind: "text", name: "title", label: "Title", help: "Shown in the list.", required: true },
  { kind: "text", name: "note", label: "Note" },
  { kind: "number", name: "count", label: "Count", required: true },
  { kind: "number", name: "limit", label: "Limit" },
  { kind: "checkbox", name: "notify", label: "Notify me" },
  {
    kind: "choice",
    name: "priority",
    label: "Priority",
    required: true,
    options: [
      { label: "Can wait", value: "low" },
      { label: "Right now", value: "high" },
    ],
  },
  { kind: "password", name: "token", label: "Token", required: true },
];

const DRAFT: FormDraft = { title: "Ship", count: "42", priority: "high", token: PASSWORD };
const ANSWER = { title: "Ship", count: 42, notify: false, priority: "high", token: PASSWORD };

function refused(form: ElicitationForm, draft: FormDraft): FormDraftError {
  const result = form.accept(draft);
  if (result.ok || !(result.error instanceof FormDraftError)) {
    throw new Error("expected the draft to be refused with field errors");
  }
  return result.error;
}

function answering(answer: unknown): Operation<void> {
  return Elicitation.around(
    {
      // deno-lint-ignore require-yield
      *elicit() {
        return answer;
      },
    },
    { at: "min" },
  );
}

/** Ask the form's question of a provider that already holds a typed answer. */
function askTyped(
  prepared: PreparedElicitation,
  answer: Json,
): Operation<Json | ElicitValidationError> {
  return scoped(function* () {
    yield* answering(answer);
    try {
      return yield* runPreparedElicitation(prepared, "Fill this in.");
    } catch (error) {
      if (error instanceof ElicitValidationError) {
        return error;
      }
      throw error;
    }
  });
}

describe("form drafts", () => {
  it("decodes a draft into typed JSON, omitting untouched optional fields", function* () {
    const { form } = yield* prepareForm(FIELDS);

    expect(form.accept(DRAFT)).toEqual({ ok: true, value: ANSWER });
    expect(form.accept({ ...DRAFT, note: "", limit: " -1.5e2 ", notify: true })).toEqual({
      ok: true,
      value: { ...ANSWER, note: "", limit: -150, notify: true },
    });
  });

  it("reads a number field cleared back to blank as not entered", function* () {
    const { form } = yield* prepareForm(FIELDS);

    expect(form.accept({ ...DRAFT, limit: " " })).toEqual({ ok: true, value: ANSWER });
    expect(refused(form, { ...DRAFT, count: "" }).fields).toEqual([
      { name: "count", message: "Enter a number, such as 42 or 3.5." },
    ]);
  });

  it("names every required field that is missing, and never a checkbox", function* () {
    const { form } = yield* prepareForm(FIELDS);

    expect(refused(form, {}).fields).toEqual([
      { name: "title", message: "Enter a value." },
      { name: "count", message: "Enter a number, such as 42 or 3.5." },
      { name: "priority", message: "Choose one of: Can wait, Right now." },
      { name: "token", message: "Enter a value." },
    ]);
  });

  it("reports one correction for each invalid value", function* () {
    const { form } = yield* prepareForm(FIELDS);
    const cases: readonly [string, string | boolean, string][] = [
      ["title", "", "Enter a value."],
      ["title", "two\nlines", "Must be a single line."],
      ["title", true, "Must be text."],
      ["count", "forty", "Enter a number, such as 42 or 3.5."],
      ["count", "0x10", "Enter a number, such as 42 or 3.5."],
      ["count", "1e999", "Enter a number, such as 42 or 3.5."],
      ["notify", "true", "Must be true or false."],
      ["priority", "Right now", 'Must be one of "low", "high".'],
      ["token", "", "Enter a value."],
      ["extra", "x", "Is not a field of this form."],
    ];
    for (const [name, value, message] of cases) {
      expect(refused(form, { ...DRAFT, [name]: value }).fields).toEqual([{ name, message }]);
    }
  });

  it("refuses a line break in a password without repeating what was entered", function* () {
    const { form } = yield* prepareForm(FIELDS);
    for (const lineBreak of LINE_BREAKS) {
      const error = refused(form, { ...DRAFT, token: `${PASSWORD}${lineBreak}${PASSWORD}` });

      expect(error.fields).toEqual([{ name: "token", message: "Must be a single line." }]);
      expect(error.message + JSON.stringify(error)).not.toContain(PASSWORD);
    }
  });

  it("keeps an entered password out of the errors its form reports", function* () {
    const { form } = yield* prepareForm(FIELDS);
    const error = refused(form, { ...DRAFT, count: "many", extra: "x" });

    expect(error.fields).toHaveLength(2);
    expect(error.message + JSON.stringify(error)).not.toContain(PASSWORD);
  });
});

function choice(options: { label: string; value: string }[]): FormField[] {
  return [{ kind: "choice", name: "pick", label: "Pick", options }];
}

describe("form declarations", () => {
  it("refuses names, labels and values that could not be told apart", function* () {
    const cases: readonly [readonly FormField[], string][] = [
      [[FIELDS[0], { ...FIELDS[1], name: "title" }], 'field name "title"'],
      [
        choice([
          { label: "A", value: "x" },
          { label: "B", value: "x" },
        ]),
        'option value in "pick" "x"',
      ],
      [
        choice([
          { label: "A", value: "x" },
          { label: "A", value: "y" },
        ]),
        'option label in "pick" "A"',
      ],
      [choice([]), "not a valid draft-07 JSON Schema"],
      [[{ kind: "text", name: "__proto__", label: "Name" }], "__proto__"],
    ];
    for (const [fields, message] of cases) {
      let failure = "";
      try {
        yield* prepareForm(fields);
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }
      expect(failure).toContain(message);
    }
  });
});

describe("fields read back from their schema", () => {
  it("returns exactly the fields a derived schema came from, also after transport", function* () {
    const schema = formSchema(FIELDS);
    expect(formFields(schema)).toEqual(FIELDS);
    expect(formFields(JSON.parse(JSON.stringify(schema)))).toEqual(FIELDS);
  });

  it("returns nothing for a schema no fields derive", function* () {
    const schema = formSchema(FIELDS);
    const untitled = { type: "object", properties: { a: { type: "string" } }, required: ["a"] };
    for (const other of [
      {},
      untitled,
      { ...untitled, additionalProperties: false },
      { ...schema, minProperties: 1 },
      { ...schema, additionalProperties: true },
      { ...schema, required: [] },
    ]) {
      expect(formFields(other)).toBeUndefined();
    }
  });
});

describe("typed form answers", () => {
  beforeAll(() => useTempFileCompiler());

  it("accepts a typed answer unchanged", function* () {
    const prepared = yield* prepareForm(FIELDS);

    expect(yield* askTyped(prepared, ANSWER)).toEqual(ANSWER);
  });

  it("judges typed JSON by the same field rules, coercing and defaulting nothing", function* () {
    const prepared = yield* prepareForm(FIELDS);
    const { notify: _, ...unchecked } = ANSWER;
    const cases: readonly [Json, string | undefined, string][] = [
      [{ ...ANSWER, count: "42" }, "count", "Enter a number, such as 42 or 3.5."],
      [unchecked, "notify", "Must be true or false."],
      [{ ...ANSWER, title: "two\nlines" }, "title", "Must be a single line."],
      [{ ...ANSWER, priority: "Right now" }, "priority", 'Must be one of "low", "high".'],
      [{ ...ANSWER, token: [PASSWORD] }, "token", "Must be text."],
      [PASSWORD, undefined, "Must be an object with one property per field."],
    ];
    for (const [answer, name, message] of cases) {
      const failure = yield* askTyped(prepared, answer);
      if (!(failure instanceof ElicitValidationError)) {
        throw new Error("expected the typed answer to be refused");
      }
      expect(failure.issues.map((issue) => issue.message)).toEqual([message]);
      expect(failure.message).toContain(name === undefined ? "(root)" : `"/${name}"`);
      expect(failure.message + JSON.stringify(failure)).not.toContain(PASSWORD);
    }
  });

  it("binds an accepted draft through <Elicit> and records a receipt for its password", function* () {
    const prepared = yield* prepareForm(FIELDS);
    const accepted = prepared.form.accept(DRAFT);
    if (!accepted.ok) {
      throw accepted.error;
    }
    yield* answering(accepted.value);
    const run = yield* runDocument(elicitElement);

    expect(run.output).toContain("42 false high");
    expect(run.output).toContain("[redacted]");
    expect(run.journal).toContain("executablemd.input");
    expect(run.output + run.journal).not.toContain(PASSWORD);
  });

  it("takes a typed value from <Answers> and refuses an untyped one", function* () {
    expect((yield* runDocument(answered(ANSWER))).output).toContain("42 false high");

    const { failure } = yield* runDocument(answered({ ...ANSWER, count: "42" }));
    expect(failure).toContain('"/count" Enter a number, such as 42 or 3.5.');
    expect(failure).not.toContain(PASSWORD);
  });

  it("refuses a password with a line break, withholding it from the failure and the journal", function* () {
    for (const lineBreak of LINE_BREAKS) {
      const answer = { ...ANSWER, token: `${PASSWORD}${lineBreak}${PASSWORD}` };

      const answers = yield* runDocument(answered(answer));
      expect(answers.failure).toContain('"/token" Must be a single line.');
      expect(answers.output + answers.failure).not.toContain(PASSWORD);

      // The matcher above is authored source, which the journal retains, so what
      // a refusal records is read from a run whose source holds no password.
      const supplied = yield* scoped(function* () {
        yield* answering(answer);
        return yield* runDocument(elicitElement);
      });
      expect(supplied.failure).toContain('"/token" Must be a single line.');
      expect(supplied.output + supplied.failure + supplied.journal).not.toContain(PASSWORD);
    }
  });
});

const elicitElement = [
  '<Elicit as="answer">',
  "Fill this in.",
  "",
  '<Form.Input name="title" label="Title" help="Shown in the list." required />',
  '<Form.Input name="note" label="Note" />',
  '<Form.Input name="count" label="Count" type="number" required />',
  '<Form.Input name="limit" label="Limit" type="number" />',
  '<Form.Input name="notify" label="Notify me" type="boolean" />',
  '<Form.Select1 name="priority" label="Priority" required>',
  '<Form.Item label="Can wait" value="low" />',
  '<Form.Item label="Right now" value="high" />',
  "</Form.Select1>",
  '<Form.Secret name="token" label="Token" required />',
  "</Elicit>",
  "",
  "{answer.count} {answer.notify} {answer.priority}",
  "",
  "<Json value={answer} />",
].join("\n");

function answered(answer: Json): string {
  return [
    `<Answers><Answer value={${JSON.stringify(answer)}} />`,
    "",
    elicitElement,
    "",
    "</Answers>",
  ].join("\n");
}

function runDocument(
  body: string,
): Operation<{ output: string; failure: string; journal: string }> {
  return scoped(function* () {
    yield* useStubFs({
      "doc.md": [body, ""].join("\n"),
    });
    const stream = new InMemoryStream();
    let output = "";
    let failure = "";
    try {
      output = String(yield* collect(yield* execute({ path: "doc.md", stream })));
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    return { output, failure, journal: JSON.stringify(stream.snapshot()) };
  });
}
