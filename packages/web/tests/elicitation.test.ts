/**
 * The WebForm elicitation provider (specs/web-form-spec.md).
 *
 * The provider is exercised through the Elicitation Api, as a host reaches it,
 * with the browser and the person substituted at the same contextual seams
 * `liveForm`'s own tests use. What is asserted here is the mapping: what the
 * request becomes on the page, and what does not cross the boundary.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { getDefaultFormState, optionsList } from "@rjsf/utils";
import type { RJSFSchema } from "@rjsf/utils";
import createPrecompiledValidator from "@rjsf/validator-ajv8/lib/createPrecompiledValidator.js";
import { Elicitation, isJsonObject, validateParsed } from "@executablemd/core";
import type { ElicitationRequest, FormField } from "@executablemd/core";
import { prepareForm } from "@executablemd/core/host";

import { secretPresentation } from "../client/secret-fields.ts";

import { createServerAjv } from "../src/ajv-options.ts";
import { FormAssets } from "../src/assets.ts";
import { installWebElicitation } from "../src/elicitation.ts";
import type { Json, JsonObject } from "../src/json.ts";
import { parseJson } from "../src/json.ts";
import { FormOpener } from "../src/opener.ts";
import { FormResponder, submitForm } from "../src/responder.ts";
import { REVIEW_SCHEMA } from "./server-support.ts";
import { runValidatorScript } from "./validator-script.ts";

/**
 * What the form actually served.
 *
 * The page shell is static: the body arrives through `config.json` and the UI
 * schema, when there is one, through the precompiled `validator.js`. Reading
 * those is the only way to see either from outside the server.
 */
interface Served {
  config: string;
  validator: string;
}

function fixtureAssets(): Operation<void> {
  return FormAssets.around({
    // deno-lint-ignore require-yield
    *assets() {
      return { clientJs: "/* fixture */", themeCss: "/* fixture */" };
    },
  });
}

function silentOpener(): Operation<void> {
  return FormOpener.around({
    // deno-lint-ignore require-yield
    *open() {},
  });
}

/**
 * Ask through the installed provider, answering with `answer`.
 *
 * `served` collects what the page was actually built from, which is the only
 * way to see the sanitized message from outside the server.
 */
function* ask(request: ElicitationRequest, answer: Json, served: Served): Operation<Json> {
  return yield* scoped(function* () {
    yield* fixtureAssets();
    yield* silentOpener();
    yield* FormResponder.around({
      *respond([url]) {
        served.config = yield* fetchText(`${url}config.json`);
        served.validator = yield* fetchText(`${url}validator.js`);
        yield* submitForm(url, answer);
      },
    });
    yield* installWebElicitation();
    // Parsed rather than asserted: the Api answers `unknown`, as it does for
    // any provider, and this is the boundary that reads it.
    return parseJson(yield* Elicitation.operations.elicit(request));
  });
}

function* fetchText(url: string): Operation<string> {
  const response = yield* until(fetch(url));
  return yield* until(response.text());
}

const FIELDS: readonly FormField[] = [
  { kind: "text", name: "version", label: "Version", required: true },
  { kind: "number", name: "rollout", label: "Rollout" },
  {
    kind: "choice",
    name: "gate",
    label: "Gate",
    options: [
      { label: "East gate", value: "e" },
      { label: "West gate", value: "w" },
    ],
  },
  { kind: "password", name: "token", label: "Token" },
  { kind: "checkbox", name: "announce", label: "Announce it" },
];

/** Ask with fields as `<Elicit>` does: Core derives the request and judges the answer. */
function* askFields(answer: Json, served: Served): Operation<Json> {
  const prepared = yield* prepareForm(FIELDS);
  const returned = yield* ask(
    {
      message: "Which release?",
      schema: prepared.schema,
      ...(prepared.form === undefined ? {} : { form: prepared.form }),
    },
    answer,
    served,
  );
  expect(validateParsed(prepared.validate, returned)).toEqual([]);
  return returned;
}

function readObject(value: Json | undefined): JsonObject {
  if (!isJsonObject(value)) {
    throw new Error("the page's schema is made of objects");
  }
  return value;
}

describe("the WebForm elicitation provider", () => {
  it("preserves marked field metadata for password presentation without serving the entered value", function* () {
    yield* fixtureAssets();
    yield* silentOpener();
    let value = "";
    let config = "";
    let validator = "";
    yield* FormResponder.around({
      *respond([url]) {
        config = yield* fetchText(`${url}config.json`);
        validator = yield* fetchText(`${url}validator.js`);
        value = String(Math.floor(100000 + Math.random() * 900000));
        yield* submitForm(url, { code: value });
      },
    });
    yield* installWebElicitation();
    const answer = parseJson(
      yield* Elicitation.operations.elicit({
        message: "Code",
        schema: {
          type: "object",
          properties: { code: { type: "string", writeOnly: true } },
          required: ["code"],
          additionalProperties: false,
        },
      }),
    );
    expect(JSON.stringify(answer).includes(value)).toBe(true);
    expect(/"writeOnly"\s*:\s*true/.test(validator)).toBe(true);
    expect((config + validator).includes(value)).toBe(false);
  });

  it("answers an elicitation with a real form", function* () {
    const served: Served = { config: "", validator: "" };

    const answer = yield* ask(
      { message: "Decide.", schema: REVIEW_SCHEMA },
      { decision: "approve" },
      served,
    );

    expect(answer).toEqual({ decision: "approve" });
  });

  /**
   * The message is a document's markdown, which a document may have generated.
   * It reaches the page through the same boundary `<WebForm>` uses, so what a
   * form serves does not depend on which component asked.
   */
  it("renders the message through the sanitizing pipeline", function* () {
    const served: Served = { config: "", validator: "" };

    yield* ask(
      { message: "# Decide\n\nRead <script>alert(1)</script> and choose.", schema: REVIEW_SCHEMA },
      { decision: "approve" },
      served,
    );

    expect(served.config).toContain("<h1>Decide</h1>");
    expect(served.config).not.toContain("<script>alert(1)</script>");
  });

  it("serves no UI schema", function* () {
    const served: Served = { config: "", validator: "" };

    yield* ask({ message: "Decide.", schema: REVIEW_SCHEMA }, { decision: "approve" }, served);

    // The precompiled validator registers the UI schema when there is one. An
    // elicitation has no way to express one and must not acquire a default.
    expect(served.validator).not.toContain("ui:");
    expect(served.validator).toContain("register(");
  });

  it("shows every authored control with nothing chosen for the person", function* () {
    const served: Served = { config: "", validator: "" };
    const answer = yield* askFields({ version: "2.4.0" }, served);
    // The number, the choice and the password nobody filled in are absent, and
    // the box nobody checked says so.
    expect(answer).toEqual({ version: "2.4.0", announce: false });

    const page = yield* runValidatorScript(served.validator);
    // What the page itself starts from: RJSF fills in the first constant of a
    // `oneOf` here, which would be an answer nobody gave.
    const schema: RJSFSchema = page.schema;
    const [key] = Object.keys(page.validateFns);
    const validator = createPrecompiledValidator(
      { [key]: createServerAjv().compile(schema) },
      schema,
    );
    expect(getDefaultFormState(validator, schema, {})).toEqual({});
    const gate = readObject(readObject(page.schema.properties).gate);
    const ui = secretPresentation(page.schema, page.uiSchema);
    expect(optionsList(gate, ui.gate)).toEqual([
      { label: "East gate", value: "e" },
      { label: "West gate", value: "w" },
    ]);
    expect(ui.token).toEqual({ "ui:widget": "password" });
    expect(page.schema.required).toEqual(["version"]);
    expect(Object.keys(readObject(page.schema.properties))).toEqual([
      "version",
      "rollout",
      "gate",
      "token",
      "announce",
    ]);
  });

  it("keeps the type of every authored answer and serves no password", function* () {
    const served: Served = { config: "", validator: "" };
    const entered = {
      version: "2.4.0",
      rollout: 25,
      gate: "w",
      token: "correct-horse",
      announce: true,
    };
    expect(yield* askFields(entered, served)).toEqual(entered);
    expect(served.config + served.validator).not.toContain("correct-horse");
  });

  it("refuses on the page an authored answer the fields do not accept", function* () {
    const served: Served = { config: "", validator: "" };
    yield* askFields({ version: "2.4.0" }, served);
    const { validateFns, schema } = yield* runValidatorScript(served.validator);
    const judge = Object.values(validateFns)[0];
    expect(schema.additionalProperties).toBe(false);
    const refused: readonly Json[] = [
      {},
      { version: "" },
      { version: "2.4.0", rollout: "25" },
      { version: "2.4.0", gate: "East gate" },
      { version: "2.4.0", token: "two\nlines" },
      { version: "2.4.0", other: "x" },
    ];
    for (const wrong of refused) {
      expect({ wrong, valid: judge(wrong) }).toEqual({ wrong, valid: false });
    }
  });

  it("refuses a schema it cannot serve, before opening anything", function* () {
    let opened = 0;
    let failure: string | undefined;

    yield* scoped(function* () {
      yield* fixtureAssets();
      yield* FormOpener.around({
        // deno-lint-ignore require-yield
        *open() {
          opened++;
        },
      });
      yield* installWebElicitation();
      try {
        yield* Elicitation.operations.elicit({
          message: "Decide.",
          schema: { type: "object", properties: { decision: { $ref: "other.json#/x" } } },
        });
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }
    });

    // Named for the component the author wrote, not for <WebForm>.
    expect(failure).toContain("<Elicit>");
    expect(failure).toContain("other.json#/x");
    expect(opened).toBe(0);
  });
});
