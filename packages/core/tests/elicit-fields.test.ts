/**
 * `<Elicit>` asked with fields (spec §6.16).
 *
 * Every row runs a whole document against a provider installed where a host
 * installs one. The provider is a controlled double for a surface that can show
 * fields: it keeps one form open until a submitted draft is accepted, so a row
 * decides what a person submits and when.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { InMemoryStream } from "@executablemd/durable-streams";
import { useStubFs } from "@executablemd/runtime/test";
import { createQueue, scoped, spawn, withResolvers } from "effection";
import type { Operation, Queue, Result } from "effection";

import { collect } from "../src/collect.ts";
import { content } from "../src/component-api.ts";
import { registerComponents } from "../src/components/registration.ts";
import { validateDocument } from "../src/document-validation.ts";
import { inlineSource } from "../src/root-source.ts";
import { FormDraftError } from "../src/elicit-form.ts";
import type { ElicitationForm, FormDraft } from "../src/elicit-form.ts";
import { Elicitation, ElicitationProviderError } from "../src/elicitation-api.ts";
import type { ElicitationRequest } from "../src/elicitation-api.ts";
import { execute } from "../src/execute.ts";
import { useTempFileCompiler } from "../src/temp-file-compiler.ts";
import type { JsonObject } from "../src/types.ts";

const VERSION = '<Form.Input name="version" label="Version" required />';
const ROLLOUT = '<Form.Input name="rollout" label="Rollout" type="number" required />';
const NOTIFY =
  '<Form.Input name="notify" label="Notify the team" help="Sends a message." type="boolean" />';
const CHANNEL = [
  '<Form.Select1 name="channel" label="Channel" help="Who can install it.">',
  '  <Form.Item label="Early access" value="beta" />',
  '  <Form.Item label="Everyone" value="stable" />',
  "</Form.Select1>",
].join("\n");
const TOKEN = '<Form.Secret name="token" label="Release token" required />';

const READ = [
  "",
  "```js eval",
  "const kinds = [typeof answer.version, typeof answer.rollout].join();",
  "```",
  "",
  "Ship {answer.version} to {answer.rollout}: {kinds}",
  "",
].join("\n");

function asking(...fields: string[]): string {
  return ['<Elicit as="answer">', "Which release ships?", "", ...fields, "</Elicit>"].join("\n");
}

const REPOSITORY_INPUT = [
  "---",
  "props:",
  "  name: { type: string }",
  "  label: { type: string }",
  "  required: { type: boolean }",
  "---",
  "REPOSITORY {props.label}",
  "",
].join("\n");

const DOCUMENT = asking(VERSION, ROLLOUT) + "\n" + READ;

interface OpenForm {
  readonly request: ElicitationRequest;
  readonly form: ElicitationForm;
  submit(draft: FormDraft): Result<JsonObject>;
}

interface FormProvider {
  readonly requests: ElicitationRequest[];
  readonly opened: Queue<OpenForm, never>;
}

function* installFormProvider(): Operation<FormProvider> {
  const requests: ElicitationRequest[] = [];
  const opened = createQueue<OpenForm, never>();
  yield* Elicitation.around(
    {
      *elicit([request]) {
        requests.push(request);
        const { form } = request;
        if (form === undefined) {
          throw new ElicitationProviderError("this double shows fields only");
        }
        const answered = withResolvers<JsonObject>();
        opened.add({
          request,
          form,
          submit(draft) {
            const result = form.accept(draft);
            if (result.ok) {
              answered.resolve(result.value);
            }
            return result;
          },
        });
        return yield* answered.operation;
      },
    },
    { at: "min" },
  );
  return { requests, opened };
}

interface Run {
  readonly output: string;
  readonly failure: string;
}

function runDocument(
  source: string,
  stream: InMemoryStream = new InMemoryStream(),
  files: Record<string, string> = {},
): Operation<Run> {
  return scoped(function* () {
    yield* useStubFs({ "doc.md": source, ...files });
    try {
      const output = yield* collect(yield* execute({ path: "doc.md", stream, includes: ["."] }));
      return { output: String(output), failure: "" };
    } catch (error) {
      return { output: "", failure: error instanceof Error ? error.message : String(error) };
    }
  });
}

function unfinished(stream: InMemoryStream): InMemoryStream {
  return new InMemoryStream(
    stream.snapshot().filter((event) => !(event.type === "close" && event.coroutineId === "root")),
  );
}

/** A component that counts its runs, for content whose effects must not happen. */
function* countEffects(): Operation<{ count: number }> {
  const effects = { count: 0 };
  yield* registerComponents([
    {
      name: "Effect",
      origin: "elicit-fields-test",
      props: { type: "object", properties: {}, additionalProperties: false },
      // deno-lint-ignore require-yield
      *fn() {
        effects.count++;
        return "";
      },
    },
  ]);
  return effects;
}

describe("Elicit fields: asking", () => {
  beforeAll(() => useTempFileCompiler());

  it("keeps one form open through an invalid number and binds the corrected answer", function* () {
    const provider = yield* installFormProvider();
    const stream = new InMemoryStream();
    const finished = yield* spawn(() => runDocument(DOCUMENT, stream));

    const { value: open } = yield* provider.opened.next();
    expect(open.form.fields).toEqual([
      { kind: "text", name: "version", label: "Version", required: true },
      { kind: "number", name: "rollout", label: "Rollout", required: true },
    ]);
    expect(open.request.message.trim()).toBe("Which release ships?");

    const refused = open.submit({ version: "1.2.0", rollout: "most" });
    if (refused.ok || !(refused.error instanceof FormDraftError)) {
      throw new Error("expected the draft to be refused with field errors");
    }
    expect(refused.error.fields).toEqual([
      { name: "rollout", message: "Enter a number, such as 42 or 3.5." },
    ]);
    expect(stream.snapshot().some((event) => event.type === "close")).toBe(false);

    expect(open.submit({ version: "1.2.0", rollout: "25" }).ok).toBe(true);
    const run = yield* finished;

    expect(run).toEqual({ output: expect.any(String), failure: "" });
    expect(run.output).toContain("Ship 1.2.0 to 25: string,number");
    expect(run.output).not.toContain("Which release ships?");
    expect(provider.requests).toHaveLength(1);
  });

  it("restores the answer on replay without asking again", function* () {
    const provider = yield* installFormProvider();
    const stream = new InMemoryStream();
    const finished = yield* spawn(() => runDocument(DOCUMENT, stream));
    const { value: open } = yield* provider.opened.next();
    open.submit({ version: "1.2.0", rollout: "25" });
    const { output } = yield* finished;

    expect(yield* runDocument(DOCUMENT, unfinished(stream))).toEqual({ output, failure: "" });
    expect(yield* runDocument(DOCUMENT, stream)).toEqual({ output, failure: "" });
    expect(provider.requests).toHaveLength(1);
  });

  it("evaluates a field's expression props where the <Elicit> is written", function* () {
    const provider = yield* installFormProvider();
    const finished = yield* spawn(() =>
      runDocument(
        '<Let as="title">Release name</Let>\n\n' +
          asking('<Form.Input name="version" label={title} />'),
      ),
    );
    const { value: open } = yield* provider.opened.next();

    expect(open.form.fields).toEqual([
      { kind: "text", name: "version", label: "Release name", required: false },
    ]);
    expect(open.submit({})).toEqual({ ok: true, value: {} });
    expect((yield* finished).failure).toBe("");
  });

  it("takes typed JSON from <Answers> by the same field rules", function* () {
    const provider = yield* installFormProvider();
    const answered = (value: string) =>
      `<Answers>\n<Answer template="Which release ships?{?spacing}" value={${value}} />\n\n${DOCUMENT}\n</Answers>\n`;

    const typed = yield* runDocument(answered('{ version: "1.2.0", rollout: 25 }'));
    expect(typed.failure).toBe("");
    expect(typed.output).toContain("Ship 1.2.0 to 25: string,number");

    const text = yield* runDocument(answered('{ version: "1.2.0", rollout: "25" }'));
    expect(text.failure).toContain('"/rollout" Enter a number, such as 42 or 3.5.');
    expect(provider.requests).toHaveLength(0);
  });
});

describe("Elicit fields: checkbox, choice and password", () => {
  beforeAll(() => useTempFileCompiler());

  it("reads each control and answers untouched ones as their kind says", function* () {
    const provider = yield* installFormProvider();
    const finished = yield* spawn(() =>
      runDocument(
        `${asking(NOTIFY, CHANNEL, TOKEN.replace(" required", ""))}\n\n<Json value={answer} />\n`,
      ),
    );
    const { value: open } = yield* provider.opened.next();

    expect(open.form.fields).toEqual([
      { kind: "checkbox", name: "notify", label: "Notify the team", help: "Sends a message." },
      {
        kind: "choice",
        name: "channel",
        label: "Channel",
        help: "Who can install it.",
        required: false,
        options: [
          { label: "Early access", value: "beta" },
          { label: "Everyone", value: "stable" },
        ],
      },
      { kind: "password", name: "token", label: "Release token", required: false },
    ]);
    expect(open.request.message.trim()).toBe("Which release ships?");
    expect(open.submit({ channel: "Everyone" }).ok).toBe(false);
    expect(open.submit({})).toEqual({ ok: true, value: { notify: false } });
    const run = yield* finished;
    expect(run.failure).toBe("");
    expect(run.output).toContain('"notify": false');
    expect(run.output).not.toContain("channel");
  });

  it("evaluates a choice's items where the <Elicit> is written", function* () {
    const provider = yield* installFormProvider();
    const finished = yield* spawn(() =>
      runDocument(
        '<Let as="track">canary</Let>\n\n' +
          asking(CHANNEL.replace('value="beta"', "value={track}")) +
          "\n\nTo {answer.channel}.\n",
      ),
    );
    const { value: open } = yield* provider.opened.next();
    open.submit({ channel: "canary" });
    expect((yield* finished).output).toContain("To canary.");
  });

  it("keeps a password out of refusals and records, and asks only for it again", function* () {
    const provider = yield* installFormProvider();
    const stream = new InMemoryStream();
    const source = `${asking(VERSION, NOTIFY, TOKEN)}\n\n<Json value={answer} />\n`;
    const token = `tk-${Math.floor(100000 + Math.random() * 900000)}`;
    const asked = yield* spawn(() => runDocument(source, stream));
    const { value: open } = yield* provider.opened.next();

    for (const broken of [`${token}\n`, `${token}\r`]) {
      const refused = open.submit({ version: "2.4.0", token: broken });
      if (refused.ok || !(refused.error instanceof FormDraftError)) {
        throw new Error("expected the draft to be refused with field errors");
      }
      expect(refused.error.fields).toEqual([{ name: "token", message: "Must be a single line." }]);
      expect(String(refused.error)).not.toContain(token);
    }
    expect(open.submit({ version: "2.4.0", notify: true, token }).ok).toBe(true);
    const first = yield* asked;
    expect(first.failure).toBe("");
    expect(first.output).toContain('"notify": true');
    expect(JSON.stringify([first, stream.snapshot()])).not.toContain(token);

    // An unfinished document has the public answers and never had the password.
    const again = yield* spawn(() => runDocument(source, unfinished(stream)));
    const { value: reopened } = yield* provider.opened.next();
    expect(reopened.form.fields).toEqual([
      { kind: "password", name: "token", label: "Release token", required: true },
    ]);
    expect(reopened.request.message).toContain(
      'Recorded public fields: {"version":"2.4.0","notify":true}',
    );
    const missing = reopened.submit({});
    expect(missing.ok).toBe(false);
    expect(reopened.submit({ token }).ok).toBe(true);
    expect(yield* again).toEqual(first);

    // A finished one asks for nothing.
    expect(yield* runDocument(source, stream)).toEqual(first);
    expect(provider.requests).toHaveLength(2);
  });
});

describe("Elicit fields: refusals", () => {
  beforeAll(() => useTempFileCompiler());

  it("refuses unusable fields before the content has an effect or anyone is asked", function* () {
    const provider = yield* installFormProvider();
    const effects = yield* countEffects();
    const cases: readonly [string[], string][] = [
      [[], "<Elicit> needs fields to ask for"],
      [["<If condition={true}>", VERSION, "</If>"], "<Elicit> needs fields to ask for"],
      [[VERSION, VERSION], 'repeats the field name "version"'],
      [['<Form.Input name="version" />'], "must have required property 'label'"],
      [['<Form.Input name="a" label="A" type="date" />'], "/type"],
      [['<Form.Input name="a" label="A" as="b" />'], "<Form.Input> binds nothing"],
      [['<Form.Input name="a" label="A">x</Form.Input>'], "<Form.Input> has no content"],
      [
        ['<Form.Input name="a" label="A" type="boolean" required />'],
        '<Form.Input type="boolean"> is always answered',
      ],
      [
        ['<Form.Input name="a" label="A" type={"boolean"} required={true} />'],
        '<Form.Input type="boolean"> is always answered',
      ],
      [['<Form.Select1 name="a" label="A"></Form.Select1>'], "<Form.Select1> needs choices"],
      [['<Form.Select1 name="a" label="A" />'], "<Form.Select1> needs choices"],
      [
        [CHANNEL.replace("  <Form.Item", "<Effect />\n  <Form.Item")],
        "<Form.Select1> holds only <Form.Item> choices",
      ],
      [
        [CHANNEL.replace('value="beta"', 'value="stable"')],
        'repeats the option value in "channel"',
      ],
      [
        [CHANNEL.replace("Early access", "Everyone")],
        'repeats the option label in "channel" "Everyone"',
      ],
      [[CHANNEL.replace(' value="beta"', "")], "must have required property 'value'"],
      [[CHANNEL.replace(' value="beta"', ' value="beta" as="b"')], "<Form.Item> binds nothing"],
      [['<Form.Secret name="a" label="A">x</Form.Secret>'], "<Form.Secret> has no content"],
      [['<Form.Item label="A" value="a" />'], "<Elicit> needs fields to ask for"],
    ];
    for (const [fields, message] of cases) {
      const run = yield* runDocument(asking("<Effect />", ...fields));
      expect(run.failure).toContain(message);
    }
    expect(effects.count).toBe(0);
    expect(provider.requests).toHaveLength(0);
  });

  it("refuses a field no <Elicit> reads", function* () {
    const provider = yield* installFormProvider();
    const stray = "<Form.Input> declares a field only directly inside an <Elicit>";

    expect((yield* runDocument(VERSION)).failure).toContain(stray);
    expect((yield* runDocument(CHANNEL)).failure).toContain(
      "<Form.Select1> declares a field only directly inside an <Elicit>",
    );
    expect((yield* runDocument(TOKEN)).failure).toContain(
      "<Form.Secret> declares a field only directly inside an <Elicit>",
    );
    expect(
      (yield* runDocument(asking(VERSION, '<Form.Item label="A" value="a" />'))).failure,
    ).toContain("<Form.Item> declares a choice only directly inside a <Form.Select1>");
    expect(
      (yield* runDocument(
        `<Elicit schema={{ type: "object" }} as="answer">\n${VERSION}\n</Elicit>\n`,
      )).failure,
    ).toContain(stray);
    expect(provider.requests).toHaveLength(0);
  });

  it("leaves a repository's own Form.Input to be that component", function* () {
    const requests: ElicitationRequest[] = [];
    yield* Elicitation.around(
      {
        // deno-lint-ignore require-yield
        *elicit([request]) {
          requests.push(request);
          return {};
        },
      },
      { at: "min" },
    );
    const files = {
      "Form/Input.md": REPOSITORY_INPUT,
    };

    const fields = yield* runDocument(asking(VERSION), new InMemoryStream(), files);
    expect(fields.failure).toContain("Form.Input is another component in this document");
    expect(requests).toHaveLength(0);

    const schema = yield* runDocument(
      `<Elicit schema={{ type: "object" }} as="answer">\n${VERSION}\n</Elicit>\n`,
      new InMemoryStream(),
      files,
    );
    expect(schema.failure).toBe("");
    expect(requests).toHaveLength(1);
    expect(requests[0].message).toContain("REPOSITORY Version");
    expect(Object.keys(requests[0]).sort()).toEqual(["message", "schema"]);
  });

  it("asks nobody when a choice's item is a repository's own component", function* () {
    const provider = yield* installFormProvider();
    const run = yield* runDocument(asking(CHANNEL), new InMemoryStream(), {
      "Form/Item.md": REPOSITORY_INPUT,
    });
    expect(run.failure).toContain("Form.Item is another component in this document");
    expect(provider.requests).toHaveLength(0);
  });

  it("hands a repository's own <Elicit> its children as content", function* () {
    const run = yield* runDocument(`<Elicit>\n<Effect />\n</Elicit>\n`, new InMemoryStream(), {
      "Elicit.md": "REPOSITORY <Content />\n",
      "Effect.md": "content\n",
    });

    expect(run.failure).toBe("");
    expect(run.output).toContain("REPOSITORY");
    expect(run.output).toContain("content");
  });
});

describe("Elicit fields: validation without running", () => {
  function* diagnose(source: string, files: Record<string, string> = {}): Operation<string[]> {
    return yield* scoped(function* () {
      yield* useStubFs(files);
      const result = yield* validateDocument({ ...inlineSource(source), includes: ["."] });
      return result.diagnostics.map(({ code, message }) => `${code}: ${message}`);
    });
  }

  it("accepts a question asked with fields", function* () {
    expect(yield* diagnose(asking(VERSION, ROLLOUT, NOTIFY, CHANNEL, TOKEN))).toEqual([]);
  });

  it("reads fields only for core's own <Elicit>, as expansion does", function* () {
    const source = `<Elicit>\n${VERSION}\n</Elicit>\n`;
    const stray = "<Form.Input> declares a field only directly inside an <Elicit>";
    const repository = { "Elicit.md": "REPOSITORY <Content />\n" };

    expect((yield* runDocument(source, new InMemoryStream(), repository)).failure).toContain(stray);
    const shadowed = yield* diagnose(source, repository);
    expect(shadowed).toHaveLength(1);
    expect(shadowed[0]).toContain(stray);

    yield* scoped(function* () {
      yield* registerComponents([
        {
          name: "Elicit",
          origin: "test://elicit",
          props: { type: "object", additionalProperties: false },
          *fn() {
            return yield* content();
          },
        },
      ]);
      expect((yield* runDocument(source)).failure).toContain(stray);
      const registered = yield* diagnose(source);
      expect(registered).toHaveLength(1);
      expect(registered[0]).toContain(stray);
    });

    const both = { ...repository, "Form/Input.md": REPOSITORY_INPUT };
    expect((yield* runDocument(source, new InMemoryStream(), both)).output).toContain(
      "REPOSITORY Version",
    );
    expect(yield* diagnose(source, both)).toEqual([]);
  });

  it("reports what expansion refuses", function* () {
    const cases: readonly [string, string, Record<string, string>?][] = [
      [asking(), "structural-usage-invalid: <Elicit> needs fields to ask for"],
      [VERSION, "structural-usage-invalid: <Form.Input> declares a field only directly inside"],
      [
        `<Elicit schema={{ type: "object" }} as="answer">\n${VERSION}\n</Elicit>`,
        "structural-usage-invalid: <Form.Input> declares a field only directly inside",
      ],
      [
        asking('<Form.Input name="a" label="A" as="b" />'),
        "structural-usage-invalid: <Form.Input> binds nothing",
      ],
      [asking('<Form.Input name="a" />'), "props-invalid: Prop validation failed"],
      [
        asking('<Form.Input name="a" label="A">x</Form.Input>'),
        "invocation-form-invalid: <Form.Input />",
      ],
      [
        asking('<Form.Input name="a" label="A" type="boolean" required />'),
        'structural-usage-invalid: <Form.Input type="boolean"> is always answered',
      ],
      [CHANNEL, "structural-usage-invalid: <Form.Select1> declares a field only directly inside"],
      [
        asking(VERSION, '<Form.Item label="A" value="a" />'),
        "structural-usage-invalid: <Form.Item> declares a choice only directly inside",
      ],
      [
        asking('<Form.Select1 name="a" label="A">text</Form.Select1>'),
        "structural-usage-invalid: <Form.Select1> needs choices",
      ],
      [
        asking(CHANNEL),
        "structural-usage-invalid: <Elicit> cannot read its fields: Form.Item is another",
        {
          "Form/Item.md": REPOSITORY_INPUT.replace(
            "  required: { type: boolean }",
            "  value: { type: string }",
          ),
        },
      ],
      [
        asking('<Form.Input name="a" label="A" />'),
        "structural-usage-invalid: <Elicit> cannot read its fields",
        { "Form/Input.md": REPOSITORY_INPUT },
      ],
    ];
    for (const [source, expected, files] of cases) {
      const found = yield* diagnose(source, files);
      expect(found).toHaveLength(1);
      expect(found[0]).toContain(expected);
    }
  });
});
