/**
 * `<Elicit>` (spec §6.16).
 *
 * `Elicit.test.md` covers the authoring contract in Markdown; these cover what a
 * document cannot construct — a provider that counts its calls, one that never
 * answers, a journal resumed against an edited question.
 *
 * Every test installs a real provider on the Elicitation Api. Nothing here stubs
 * a module or reaches into the component: the substitution happens at the same
 * contextual boundary a host uses, so what passes here is what a host gets.
 */

import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";

import { beforeEach, beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { ensure, race, resource, scoped, sleep, suspend, until } from "effection";
import type { Operation } from "effection";
import { exists, rm, writeTextFile } from "@effectionx/fs";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { Json, Yield } from "@executablemd/durable-streams";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { collect } from "../src/collect.ts";
import { ELICITATION_SCHEMA_FIELD, readElicitationSchema } from "../src/elicit-journal.ts";
import { elicit, prepareElicitation, runPreparedElicitation } from "../src/elicit.ts";
import { Elicitation } from "../src/elicitation-api.ts";
import type { ElicitationRequest } from "../src/elicitation-api.ts";
import { execute } from "../src/execute.ts";
import type { JsonObject } from "../src/types.ts";
import { useTempFileCompiler } from "../src/temp-file-compiler.ts";

const OWNER = "packages/core/tests/elicit-component.test.ts";

function useWorkspace(): Operation<string> {
  return resource(function* (provide) {
    const root = yield* until(realpath(yield* until(mkdtemp(join(tmpdir(), "elicit-test-")))));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    yield* provide(root);
  });
}

/** Every request a provider was given, in order. */
interface Recorder {
  requests: ElicitationRequest[];
}

/**
 * Install a provider on the *calling* scope and hand back what it records.
 *
 * Not a `resource`: middleware installs on the scope that runs the install, and
 * a resource's body runs on its own — so a provider installed there would be
 * invisible to the execution the test is about to start.
 *
 * `answer` is a function rather than a value so a test can decide per call —
 * counting, failing, or returning something the schema will reject.
 */
function* installProvider(
  answer: (request: ElicitationRequest, index: number) => Operation<unknown>,
): Operation<Recorder> {
  const recorder: Recorder = { requests: [] };
  yield* Elicitation.around(
    {
      *elicit([request]) {
        recorder.requests.push(request);
        return yield* answer(request, recorder.requests.length - 1);
      },
    },
    // The position a provider must install at: the default lets an outer
    // install shadow a nested one, which is the opposite of what a provider is.
    { at: "min" },
  );
  return recorder;
}

function constant(value: unknown): (request: ElicitationRequest) => Operation<unknown> {
  // deno-lint-ignore require-yield
  return function* () {
    return value;
  };
}

interface Run {
  output: string;
  requests: ElicitationRequest[];
  failure?: Error;
}

/**
 * Execute `source` with `answer` installed, returning what the document
 * produced and what the provider saw.
 *
 * A failure is captured rather than raised so a test can assert on the
 * printed error and on how far the run got, which is most of what these cover.
 */
function run(
  workspace: string,
  source: string,
  answer: (request: ElicitationRequest, index: number) => Operation<unknown>,
  stream: InMemoryStream = new InMemoryStream(),
): Operation<Run> {
  return scoped(function* () {
    const path = join(workspace, "doc.md");
    yield* writeTextFile(path, source);
    const recorder = yield* installProvider(answer);
    try {
      const output = yield* collect(yield* execute({ path, stream }));
      return { output: String(output), requests: recorder.requests };
    } catch (error) {
      return {
        output: "",
        requests: recorder.requests,
        failure: error instanceof Error ? error : new Error(String(error)),
      };
    }
  });
}

/** Execute with no provider installed at all. */
function runWithoutProvider(
  workspace: string,
  source: string,
  stream: InMemoryStream,
): Operation<Run> {
  return scoped(function* () {
    const path = join(workspace, "doc.md");
    yield* writeTextFile(path, source);
    try {
      const output = yield* collect(yield* execute({ path, stream }));
      return { output: String(output), requests: [] };
    } catch (error) {
      return {
        output: "",
        requests: [],
        failure: error instanceof Error ? error : new Error(String(error)),
      };
    }
  });
}

/**
 * The journal without the root's close, which is what makes the next run replay
 * what is there and then continue live rather than restoring a completed
 * execution.
 */
function* partial(stream: InMemoryStream): Operation<InMemoryStream> {
  const events = yield* stream.readAll();
  return new InMemoryStream(
    events.filter((event) => !(event.type === "close" && event.coroutineId === "root")),
  );
}

const DECISION_SCHEMA = decisionSchema(["approve", "reject"]);

/** What the choice below derives, written out so a change to it is noticed. */
function decisionSchema(values: readonly string[]): JsonObject {
  return {
    type: "object",
    properties: {
      decision: {
        type: "string",
        title: "Decision",
        oneOf: values.map((value) => ({ const: value, title: value })),
      },
    },
    required: ["decision"],
    additionalProperties: false,
  };
}

function document(body: string): string {
  return [
    '<Elicit as="response">',
    body,
    "",
    '<Form.Select1 name="decision" label="Decision" required>',
    '  <Form.Item label="approve" value="approve" />',
    '  <Form.Item label="reject" value="reject" />',
    "</Form.Select1>",
    "</Elicit>",
    "",
    "Decision: {response.decision}",
    "",
  ].join("\n");
}

/** Ask a host's own schema through the host API, with a provider installed. */
function* askHost(schema: Json): Operation<{ requests: ElicitationRequest[]; failure?: Error }> {
  return yield* scoped(function* () {
    const { requests } = yield* installProvider(constant({ decision: "approve" }));
    try {
      yield* elicit({ message: "Approve?", schema });
      return { requests };
    } catch (error) {
      return { requests, failure: error instanceof Error ? error : new Error(String(error)) };
    }
  });
}

describe("Elicit: the question", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("hands the provider the rendered message, the derived schema and the form, and nothing else", function* () {
    const workspace = yield* useWorkspace();
    const stream = yield* useJournalStream(join(workspace, "doc.md"));
    const result = yield* run(
      workspace,
      document("Approve the plan?"),
      constant({ decision: "approve" }),
      stream,
    );

    expect(result.failure).toBe(undefined);
    expect(result.requests).toHaveLength(1);
    expect(Object.keys(result.requests[0]).sort()).toEqual(["form", "message", "schema"]);
    expect(result.requests[0].message).toContain("Approve the plan?");
    expect(result.requests[0].schema).toEqual(DECISION_SCHEMA);
    expect(result.output).toContain("Decision: approve");
  });

  it("renders nothing of its own", function* () {
    const workspace = yield* useWorkspace();
    const stream = yield* useJournalStream(join(workspace, "doc.md"));
    const result = yield* run(
      workspace,
      document("Approve the plan?"),
      constant({ decision: "approve" }),
      stream,
    );

    expect(result.output).not.toContain("Approve the plan?");
  });

  it("accepts a host's schema as JSON text", function* () {
    const { requests, failure } = yield* askHost(JSON.stringify(DECISION_SCHEMA));

    expect(failure).toBe(undefined);
    expect(requests).toEqual([{ message: "Approve?", schema: DECISION_SCHEMA }]);
  });
});

describe("Elicit: what it refuses", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("fails with no provider configured, before asking anything", function* () {
    const workspace = yield* useWorkspace();
    const stream = yield* useJournalStream(join(workspace, "doc.md"));
    const result = yield* runWithoutProvider(workspace, document("Approve?"), stream);

    expect(result.failure?.message).toContain("no elicitation provider configured");
  });

  /**
   * The body writes a file: asserting the file does not exist is what proves the
   * ordering, where asserting only that the run failed would pass even if the
   * body had run first. The fields beside the removed prop are usable, so the
   * prop is the only thing there is to refuse.
   */
  for (const [spelling, attribute] of [
    ["a literal", 'schema={{ type: "object" }}'],
    ["JSON text", `schema='{"type":"object"}'`],
    ["an expression", "schema={responseSchema}"],
  ]) {
    it(`refuses the removed schema prop as ${spelling}, before its content expands`, function* () {
      const workspace = yield* useWorkspace();
      const stream = yield* useJournalStream(join(workspace, "doc.md"));
      const marker = join(workspace, "expanded.txt");
      const source = [
        "```js eval",
        'const responseSchema = { type: "object" };',
        "```",
        "",
        `<Elicit ${attribute} as="response">`,
        "",
        "```js eval",
        `Deno.writeTextFileSync(${JSON.stringify(marker)}, "expanded");`,
        "```",
        "",
        '<Form.Input name="decision" label="Decision" />',
        "</Elicit>",
        "",
      ].join("\n");

      const result = yield* run(workspace, source, constant({ decision: "approve" }), stream);

      expect(result.failure?.message).toContain("schema");
      expect(result.failure?.message).toContain("additional properties");
      expect(result.requests).toHaveLength(0);
      expect(yield* exists(marker)).toBe(false);
    });
  }

  it("refuses a schema declaring __proto__ as a name, naming the position", function* () {
    const { requests, failure } = yield* askHost(
      '{"type":"object","properties":{"__proto__":{"type":"string"}}}',
    );

    expect(failure?.message).toContain("__proto__");
    expect(failure?.message).toContain("#/properties");
    expect(requests).toHaveLength(0);
  });

  it("refuses a reference that leaves the schema, naming the position", function* () {
    const { requests, failure } = yield* askHost({
      type: "object",
      properties: { decision: { $ref: "other.json#/x" } },
    });

    expect(failure?.message).toContain("other.json#/x");
    expect(failure?.message).toContain("#192");
    expect(requests).toHaveLength(0);
  });

  it("refuses a schema that is not an object", function* () {
    const { requests, failure } = yield* askHost([1, 2]);

    expect(failure?.message).toContain("schema must be a JSON Schema object");
    expect(requests).toHaveLength(0);
  });

  it("refuses schema text that is not JSON", function* () {
    const { requests, failure } = yield* askHost("not json at all");

    expect(failure?.message).toContain("schema text is not JSON");
    expect(requests).toHaveLength(0);
  });
});

describe("Elicit: judging the answer", () => {
  beforeEach(journalBeforeEach(OWNER));
  beforeAll(() => useTempFileCompiler());

  it("validates the provider's answer against the same schema", function* () {
    const workspace = yield* useWorkspace();
    const stream = yield* useJournalStream(join(workspace, "doc.md"));
    const result = yield* run(
      workspace,
      document("Approve?"),
      constant({ decision: "maybe" }),
      stream,
    );

    expect(result.failure?.message).toContain("failed its schema");
    expect(result.failure?.message).toContain("decision");
  });

  it("fails once, without asking a second time", function* () {
    const workspace = yield* useWorkspace();
    const stream = yield* useJournalStream(join(workspace, "doc.md"));
    const result = yield* run(workspace, document("Approve?"), constant({ wrong: true }), stream);

    expect(result.failure).toBeDefined();
    expect(result.requests).toHaveLength(1);
  });

  /**
   * An error crossing the execution boundary keeps its name and message and
   * nothing else — the journal protocol reconstructs it. So the structured
   * issues are asserted where they are raised, and their rendering is asserted
   * where a document would read it.
   */
  it("raises normalized issues, not only prose", function* () {
    const prepared = yield* prepareElicitation({
      type: "object",
      properties: { decision: { type: "string", enum: ["approve", "reject"] } },
      required: ["decision"],
      additionalProperties: false,
    });
    let raised: Error | undefined;

    yield* scoped(function* () {
      yield* Elicitation.around(
        {
          *elicit() {
            return { decision: 7 };
          },
        },
        { at: "min" },
      );
      try {
        yield* runPreparedElicitation(prepared, "Approve?");
      } catch (error) {
        raised = error instanceof Error ? error : new Error(String(error));
      }
    });

    // Every issue, not the first one: the validator collects them all, and a
    // printed error that reported one at a time would send a person round twice.
    expect(readIssues(raised)).toEqual([
      { instancePath: "/decision", keyword: "type" },
      { instancePath: "/decision", keyword: "enum" },
    ]);
  });

  it("renders those issues into the printed error a document sees", function* () {
    const workspace = yield* useWorkspace();
    const stream = yield* useJournalStream(join(workspace, "doc.md"));
    const result = yield* run(workspace, document("Approve?"), constant({ decision: 7 }), stream);

    expect(result.failure?.message).toContain("<Elicit />");
    expect(result.failure?.message).toContain("/decision");
  });

  /**
   * A provider's own failure travels verbatim. Wrapping it would replace the
   * only description of what actually went wrong — the provider knows why it
   * could not reach anyone and `<Elicit>` does not.
   */
  it("propagates a provider failure rather than swallowing it", function* () {
    const workspace = yield* useWorkspace();
    const stream = yield* useJournalStream(join(workspace, "doc.md"));
    const result = yield* run(
      workspace,
      document("Approve?"),
      function* () {
        throw new Error("the provider could not reach anyone");
      },
      stream,
    );

    expect(result.failure?.message).toBe("the provider could not reach anyone");
    expect(result.output).toBe("");
  });
});

describe("Elicit: the provider is contextual", () => {
  beforeAll(() => useTempFileCompiler());

  it("uses the nearest installed provider, and restores the outer one after", function* () {
    const seen: string[] = [];

    yield* scoped(function* () {
      yield* Elicitation.around(
        {
          // deno-lint-ignore require-yield
          *elicit() {
            seen.push("outer");
            return { decision: "approve" };
          },
        },
        { at: "min" },
      );

      yield* scoped(function* () {
        yield* Elicitation.around(
          {
            // deno-lint-ignore require-yield
            *elicit() {
              seen.push("inner");
              return { decision: "reject" };
            },
          },
          { at: "min" },
        );
        expect(yield* Elicitation.operations.elicit(request())).toEqual({ decision: "reject" });
      });

      expect(yield* Elicitation.operations.elicit(request())).toEqual({ decision: "approve" });
    });

    expect(seen).toEqual(["inner", "outer"]);
  });

  it("halts an active provider when the surrounding scope leaves", function* () {
    let released = false;

    yield* race([
      scoped(function* () {
        yield* Elicitation.around({
          *elicit() {
            yield* ensure(() => {
              released = true;
            });
            yield* suspend();
            return null;
          },
        });
        yield* Elicitation.operations.elicit(request());
      }),
      sleep(30),
    ]);

    expect(released).toBe(true);
  });
});

describe("Elicit: durability", () => {
  beforeAll(() => useTempFileCompiler());

  it("records the answer and restores it without asking again", function* () {
    const workspace = yield* useWorkspace();
    const stream = new InMemoryStream();
    const source = document("Approve?");

    const first = yield* run(workspace, source, constant({ decision: "approve" }), stream);
    expect(first.requests).toHaveLength(1);
    expect(first.output).toContain("Decision: approve");

    // A provider that would fail if it were reached at all, so the assertion is
    // that nothing reached it — not that it happened to answer the same way.
    const replayed = yield* run(
      workspace,
      source,
      // deno-lint-ignore require-yield
      function* () {
        throw new Error("the provider was contacted on replay");
      },
      yield* partial(stream),
    );

    expect(replayed.failure).toBe(undefined);
    expect(replayed.requests).toHaveLength(0);
    expect(replayed.output).toContain("Decision: approve");
  });

  /**
   * A partial replay runs the *recorded* document: `import_component` journals
   * the root's source, so editing the file and resuming does not change the
   * question — and the recorded answer is the answer to the question that was
   * actually asked. This is the behaviour, and it is why the guard below cannot
   * be reached by editing a file.
   */
  it("replays the recorded document, so editing the body does not re-ask", function* () {
    const workspace = yield* useWorkspace();
    const stream = new InMemoryStream();

    yield* run(
      workspace,
      document("Approve the first plan?"),
      constant({ decision: "approve" }),
      stream,
    );

    const edited = yield* run(
      workspace,
      document("Approve a completely different plan?"),
      // deno-lint-ignore require-yield
      function* () {
        throw new Error("the provider was contacted on replay");
      },
      yield* partial(stream),
    );

    expect(edited.failure).toBe(undefined);
    expect(edited.output).toContain("Decision: approve");
  });

  /**
   * The guard exists for the journal that does not describe this run's
   * question — one merged, hand-edited, or carried over from a document that
   * has since changed. Only `type` and `name` decide whether an entry matches,
   * and the name is a source position, so without this a resumed document would
   * bind an answer nobody gave to the question being asked.
   */
  it("refuses a recorded answer whose question does not match this run", function* () {
    const workspace = yield* useWorkspace();
    const stream = new InMemoryStream();
    const source = document("Approve?");

    yield* run(workspace, source, constant({ decision: "approve" }), stream);

    const doctored = yield* run(
      workspace,
      source,
      // deno-lint-ignore require-yield
      function* () {
        throw new Error("the provider was contacted");
      },
      yield* withDifferentQuestion(yield* partial(stream)),
    );

    expect(doctored.failure?.message).toContain("given to a different question");
  });

  it("still restores when only the surrounding prose changed", function* () {
    const workspace = yield* useWorkspace();
    const stream = new InMemoryStream();

    yield* run(workspace, document("Approve?"), constant({ decision: "approve" }), stream);

    const again = yield* run(
      workspace,
      `${document("Approve?")}\nAn unrelated sentence.\n`,
      // deno-lint-ignore require-yield
      function* () {
        throw new Error("the provider was contacted on replay");
      },
      yield* partial(stream),
    );

    expect(again.failure).toBe(undefined);
    expect(again.output).toContain("Decision: approve");
  });

  /**
   * The answer is the result; the compiled schema is description beside it.
   *
   * A host reading the history back — the REPL's read-only drawer is the one
   * this exists for (#848) — has to know which fields the person was shown, and
   * the provider that could have said so is not running any more. So the schema
   * is retained where a position is retained: in the description, under its own
   * namespaced field, where it cannot change what a replay matches.
   */
  it("retains the compiled schema in the description and the answer as the result", function* () {
    const workspace = yield* useWorkspace();
    const stream = new InMemoryStream();

    const first = yield* run(
      workspace,
      document("Approve?"),
      constant({ decision: "approve" }),
      stream,
    );

    expect(first.failure).toBe(undefined);
    const records = yield* elicitRecords(stream);
    expect(records).toHaveLength(1);
    expect(records[0].description.type).toBe("elicit");
    expect(records[0].description[ELICITATION_SCHEMA_FIELD]).toEqual(DECISION_SCHEMA);
    expect(readElicitationSchema(records[0].description)).toEqual(DECISION_SCHEMA);
    expect(records[0].result).toEqual({ status: "ok", value: { decision: "approve" } });
  });

  /**
   * Retaining the schema does not make it identity.
   *
   * `type` and `name` still decide whether an entry matches, so the guard is
   * still what stands between a resumed run and an answer to a question nobody
   * was asked. Reached here by changing a choice in the recorded root source,
   * at the same length, so every position is the recorded one: the root source
   * replays from the record, so editing the file cannot change the question.
   */
  it("refuses a recorded answer when the schema changed at the same position", function* () {
    const workspace = yield* useWorkspace();
    const stream = new InMemoryStream();
    const source = document("Approve?");

    yield* run(workspace, source, constant({ decision: "approve" }), stream);

    const doctored = yield* run(
      workspace,
      source,
      // deno-lint-ignore require-yield
      function* () {
        throw new Error("the provider was contacted");
      },
      yield* withRecordedSource(stream, 'value="reject"', 'value="refuse"'),
    );

    expect(doctored.failure?.message).toContain("given to a different question");
  });

  /**
   * The same guard, reached from the other half of the fingerprint.
   *
   * The rendered message is what the person read, and the recorded root source
   * is where it comes from on a resumed run. The replacement keeps the byte
   * count, so every source position in the document is the one that was
   * recorded and only the question changed.
   */
  it("refuses a recorded answer when the message changed at the same position", function* () {
    const workspace = yield* useWorkspace();
    const stream = new InMemoryStream();

    yield* run(workspace, document("Approve?"), constant({ decision: "approve" }), stream);

    const doctored = yield* run(
      workspace,
      document("Approve?"),
      // deno-lint-ignore require-yield
      function* () {
        throw new Error("the provider was contacted");
      },
      yield* withRecordedSource(stream, "Approve?", "Reject!!"),
    );

    expect(doctored.failure?.message).toContain("given to a different question");
  });

  /**
   * An answer the schema rejects binds nothing and is never restorable.
   *
   * What the record holds is the failure, not a value: the validation runs
   * inside the durable executor, so the entry settles `err` and there is no
   * answer in the journal for a later run to find. The document fails with it
   * and nothing downstream of the question renders.
   */
  it("records no answer when the provider's answer fails its schema", function* () {
    const workspace = yield* useWorkspace();
    const stream = new InMemoryStream();

    const rejected = yield* run(
      workspace,
      document("Approve?"),
      constant({ decision: "maybe" }),
      stream,
    );

    expect(rejected.output).not.toContain("Decision:");
    const records = yield* elicitRecords(stream);
    expect(records).toHaveLength(1);
    expect(records[0].result.status).toBe("err");
    expect("value" in records[0].result).toBe(false);
  });
});

/** The recorded elicitations, in append order. */
function* elicitRecords(stream: InMemoryStream): Operation<Yield[]> {
  const records: Yield[] = [];
  for (const event of yield* stream.readAll()) {
    if (event.type === "yield" && event.description.type === "elicit") {
      records.push(event);
    }
  }
  return records;
}

/**
 * The same journal, with one equal-length substitution inside the recorded root
 * source.
 *
 * Equal length on purpose: every offset, line and column in the document stays
 * what was recorded, so the only thing this run computes differently is the
 * rendered message.
 */
function* withRecordedSource(
  stream: InMemoryStream,
  from: string,
  to: string,
): Operation<InMemoryStream> {
  if (from.length !== to.length) {
    throw new Error("a source substitution must preserve every position it is not about");
  }
  const events = yield* stream.readAll();
  return new InMemoryStream(
    events
      .filter((event) => !(event.type === "close" && event.coroutineId === "root"))
      .map((event) => {
        if (event.type !== "yield" || event.description.type !== "import_component") {
          return event;
        }
        if (event.result.status !== "ok" || !isRecordedContent(event.result.value)) {
          return event;
        }
        return {
          ...event,
          result: {
            status: "ok",
            value: {
              ...event.result.value,
              content: event.result.value.content.split(from).join(to),
            },
          },
        };
      }),
  );
}

/** Whether a recorded import retained the source it read. */
function isRecordedContent(
  value: Json | undefined,
): value is { [key: string]: Json; content: string } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  return typeof value["content"] === "string";
}

/**
 * The same journal, with the elicitation's recorded question replaced.
 *
 * Rewriting the fingerprint is how a journal that answers something else is
 * built without also having to fabricate an execution that produced it.
 */
function* withDifferentQuestion(stream: InMemoryStream): Operation<InMemoryStream> {
  const events = yield* stream.readAll();
  return new InMemoryStream(
    events.map((event) => {
      if (event.type !== "yield" || event.description.type !== "elicit") {
        return event;
      }
      return {
        ...event,
        description: { ...event.description, input: "a-different-question" },
      };
    }),
  );
}

function request(): ElicitationRequest {
  return { message: "ask", schema: { type: "object" } };
}

interface ReadableIssue {
  instancePath: string;
  keyword: string;
}

/** The normalized issues a `SchemaValidationError` carries, if it is one. */
function readIssues(failure: Error | undefined): ReadableIssue[] {
  const issues = (failure as { issues?: unknown } | undefined)?.issues;
  if (!Array.isArray(issues)) {
    return [];
  }
  return issues.flatMap((issue) => {
    if (issue === null || typeof issue !== "object") {
      return [];
    }
    const { instancePath, keyword } = issue as Record<string, unknown>;
    if (typeof instancePath !== "string" || typeof keyword !== "string") {
      return [];
    }
    return [{ instancePath, keyword }];
  });
}
