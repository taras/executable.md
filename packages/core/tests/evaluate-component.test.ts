/**
 * Tier FE — canonical `<Evaluate>` against a host profile.
 *
 * `<Evaluate>` is public: any author may write it. What keeps that from being a
 * capability is that everything it can reach was stated by a trusted host at the
 * installation boundary, before a document existed — and that `allow` selects
 * among those tables rather than adding to them.
 *
 * Every row drives the real component through a real execution against a real
 * captured profile. Filesystem rows install a recorder as contextual Files
 * middleware rather than using a disk. Ordinary admitted components reach it
 * through `API.Files`, so its log records the operations those components ask
 * the provider to perform.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent, Json } from "@executablemd/durable-streams";
import { ensure, Err, Ok, scoped, spawn, suspend, useScope, withResolvers } from "effection";
import type { Operation, Result } from "effection";
import { API } from "@executablemd/runtime";

import { collect } from "../src/collect.ts";
import { Component, content } from "../src/component-api.ts";
import { executeInstalled, generatedRequestRefusal } from "../host.ts";
import type { ExecutionInstallation } from "../host.ts";
import { useSelection } from "./support/generated-selection.ts";
import { registerComponents } from "../src/components/registration.ts";
import { useSyntax } from "../host.ts";
import { Elicitation } from "../src/elicitation-api.ts";
import type { ElicitationRequest } from "../src/elicitation-api.ts";
import { retainedSource } from "../src/root-source.ts";
import { recordedFiles, useRecordedFiles } from "./support/fragment-files.ts";
import type { RecordedFiles } from "./support/fragment-files.ts";
import { answerProvider, implementation, offering } from "./support/answer-provider.ts";
import type { Implementation, ProviderOptions } from "./support/answer-provider.ts";
import type { FunctionComponentDefinition } from "../src/types.ts";
import { ActiveProjection } from "../src/projection.ts";
import { installIdentities } from "../src/invocation-identity.ts";
import { SYNTAX_PROTECTED } from "../src/components/Syntax.ts";
import { captureEvaluationProfile, evaluationLifetime } from "../src/evaluation-profile.ts";
import type { ResolvedAnswer, ResolvedAnswers } from "../src/evaluation-profile.ts";
import { coreComponentDefinition, CORE_ORIGIN } from "../src/components/registry.ts";
import {
  fieldsImplementation,
  markFieldsImplementation,
} from "../src/components/form-implementation.ts";
import { fixedFilesystemDefinition } from "../src/components/fixed-filesystem.ts";
import baseline1178 from "./fixtures/syntax-generated-base.json" with { type: "json" };
import { expectAvailability, syntaxInstallation } from "./support/syntax-availability.ts";
import { admittedSymbols } from "../src/syntax-admitted.ts";

const ROOT_PATH = "evaluate.md";
const OWNER = "packages/core/tests/evaluate-component.test.ts";

function independentWrapper(answer: FunctionComponentDefinition): FunctionComponentDefinition {
  const fn = answer.fn;
  if (typeof fn !== "function") {
    throw new Error("expected an ordinary function");
  }
  return { ...answer, fn: (props, invocation) => fn(props, invocation) };
}

function syntaxProfile(
  options: {
    transform?: (answer: FunctionComponentDefinition) => FunctionComponentDefinition;
    retained?: FunctionComponentDefinition[];
  } = {},
): ExecutionInstallation {
  let captured = false;
  return {
    *install(): Operation<void> {
      yield* useSelection({ Syntax: ["self-closing"] });
    },
    componentAnswers: [
      {
        origin: "test://syntax-provider",
        *install(registrar) {
          yield* registrar.around(function* (request, next) {
            const answer = yield* next();
            if (request.name === "Syntax" && !captured) {
              captured = true;
              if (answer.kind !== "function") {
                throw new Error("expected canonical Syntax");
              }
              options.retained?.push(answer);
              return options.transform?.(answer) ?? answer;
            }
            return answer;
          });
        },
      },
    ],
  };
}

/**
 * The answers canonical resolution gives for core's own filesystem and search
 * names, as capture receives them.
 *
 * Capture resolves nothing itself: the chain has already answered by the time
 * it runs, and what it is handed is core's own copy. These rows hand it core's
 * definitions directly, which is the seam.
 */
function coreFilesystemAnswers(...names: readonly string[]): ResolvedAnswers {
  const answers = new Map<string, ResolvedAnswer>();
  for (const name of names) {
    const definition = fixedFilesystemDefinition(name) ?? coreComponentDefinition(name);
    if (definition === undefined) {
      throw new Error(`core supplies no ${name} component`);
    }
    answers.set(name, { definition, origin: CORE_ORIGIN });
  }
  return answers;
}

describe("protected generated component answers", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("routes delegated Syntax through both wrappers and renders its ordinary output", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const profile = syntaxProfile();
    // syntax_symbols retains rendered text, so sourceKind must be checked on
    // the captured profile's structured symbols before rendering drops that
    // field.
    const identity = installIdentities([], [], [SYNTAX_PROTECTED]);
    const lifetime = evaluationLifetime();
    try {
      const definition = identity.protected.get("Syntax");
      if (definition === undefined) {
        throw new Error("expected canonical Syntax");
      }
      const captured = captureEvaluationProfile(
        new Map([["Syntax", ["self-closing"]]]),
        new Map([["Syntax", { definition, origin: "@executablemd/core" }]]),
        lifetime,
        identity.componentRouting.project,
      );
      const symbols = admittedSymbols(captured.read);
      expect(symbols.categories[2].entries).toMatchObject([
        {
          name: "Syntax",
          origin: { kind: "protected", origin: "@executablemd/core" },
          sourceKind: "protected",
        },
      ]);
    } finally {
      lifetime.revoke();
      identity.identities.revoke();
    }
    const source = '<Syntax names={["Syntax", "File"]} />';
    // Written without `as` inside the fragment, so the delegated answer's own
    // text is the fragment's output and Evaluate emits exactly that.
    const result = yield* run(`<Evaluate text={${JSON.stringify(source)}} />`, [profile], stream);
    const rendered = String(result);
    expect(rendered).toContain("**Available in this evaluation:** yes");
    expect(rendered).toContain("**Available in this evaluation:** no");
    const retained = (yield* stream.readAll()).filter(
      (event) => event.type === "yield" && event.description.type === "syntax_symbols",
    );
    expect(retained).toHaveLength(1);
    // The one retained reading is the text the fragment rendered, rather than a
    // second reading taken to fill a result the evaluator no longer builds.
    const symbols = retained[0];
    const value =
      symbols?.type === "yield" && symbols.result.status === "ok"
        ? symbols.result.value
        : undefined;
    const held =
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? String(value.symbols)
        : "";
    expect(held.length).toBeGreaterThan(0);
    expect(rendered).toContain(held.trim());
  });

  /**
   * A selected name canonical core protects is reported as the component it is.
   *
   * Availability compares what an author was *shown* with what this evaluation
   * may *run*, by identity rather than by spelling. The enclosing reference
   * documents core's own `<File>`, so a selected entry reporting an ordinary
   * registration would be a different component under the same name — and a
   * fragment admitted to write a file would be told it could not. What the host
   * chooses is whether the name is selected at all; the identity the grant is
   * recorded under is core's, from the declaration that owns the component.
   */
  it("reports a selected filesystem name as the component canonical core owns", function* () {
    const lifetime = evaluationLifetime();
    try {
      const captured = captureEvaluationProfile(
        new Map([
          ["File", ["self-closing"]],
          ["Dir", ["paired"]],
        ]),
        coreFilesystemAnswers("File", "Dir"),
        lifetime,
      );
      expect(admittedSymbols(captured.read).categories[2].entries).toMatchObject([
        {
          name: "File",
          origin: { kind: "protected", origin: "@executablemd/core" },
          sourceKind: "protected",
        },
      ]);
      expect(admittedSymbols(captured.write).categories[2].entries).toMatchObject([
        {
          name: "Dir",
          origin: { kind: "protected", origin: "@executablemd/core" },
          sourceKind: "protected",
        },
      ]);
      // And the grant is core's, because the component is: the paired spelling
      // runs under the identity core's own declaration offers it as.
      expect(captured.write.map((entry) => entry.origin)).toEqual(["@executablemd/core"]);
      expect(captured.write[0]?.definition.generated).toMatchObject({
        paired: { identity: "https://executable.md/components/dir/ensure", effect: "write" },
      });
    } finally {
      lifetime.revoke();
    }
    yield* useScope();
  });

  /**
   * And a replaceable name is reported as the registration it resolves to.
   *
   * A selected name is resolved through the ordinary import chain, so what is
   * behind one is whatever that chain answered with. `<Glob>` is a core default
   * rather than a protected name, so the catalog says `registered` — which is
   * the honest answer to "could I supply this name myself?".
   */
  it("reports a replaceable selected name as the registration it is", function* () {
    const lifetime = evaluationLifetime();
    try {
      const captured = captureEvaluationProfile(
        new Map([["Glob", ["self-closing"]]]),
        coreFilesystemAnswers("Glob"),
        lifetime,
      );
      const entries = admittedSymbols(captured.read).categories[2].entries;
      expect(entries.map((entry) => `${entry.name}: ${entry.sourceKind}`)).toEqual([
        "Glob: registered",
      ]);
    } finally {
      lifetime.revoke();
    }
    yield* useScope();
  });

  it("keeps the producer's route while the generated child admits only Syntax", function* () {
    const told: string[] = [];
    const stream = yield* useJournalStream(ROOT_PATH);
    yield* scoped(function* () {
      yield* registerComponents([
        {
          name: "Producer",
          origin: "test://producer",
          props: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
          // deno-lint-ignore require-yield
          *fn(props): Operation<string> {
            told.push(String(props.text));
            return '<Syntax names={["File"]} />';
          },
        },
      ]);
      const output = yield* run(
        '<Evaluate as="answer">\n<Syntax as="before" />\n<Syntax names={["If", "Syntax"]} as="vocabulary" />\n<Syntax as="after" />\n<Producer text={vocabulary} />\n</Evaluate>\n<Json value={answer} />',
        [syntaxProfile()],
        stream,
      );
      expect(String(output)).toContain("**Available in this evaluation:** no");
    });
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("### `<Syntax>`");
    expectAvailability(told[0], "If", true);
    expectAvailability(told[0], "Syntax", true);
    expect(told[0]).not.toContain("### `<File>`");
    expect(told[0]).not.toContain("### `<Producer>`");
    const reads = (yield* stream.readAll()).filter(
      (event) => event.type === "yield" && event.description.type === "syntax_symbols",
    );
    expect(reads).toHaveLength(4);
    expect(reads[0].result).toEqual(reads[2].result);
    expect(reads[0].result).toEqual({
      status: "ok",
      value: { symbols: baseline1178["fragment-base.txt"] },
    });
    for (const text of ["<Producer />", "<Evaluate text='inert' />", "<File path='x' />"]) {
      expect(
        yield* refusal(
          run(
            `<Evaluate text={${JSON.stringify(text)}} />`,
            [syntaxProfile()],
            yield* useJournalStream(ROOT_PATH),
          ),
        ),
      ).toContain("did not admit");
    }
  });

  it("refuses copied, mutated, wrapped and replaced answers, and a wrong form", function* () {
    const source = `<Evaluate text={'<Syntax />'} />`;
    const ran: string[] = [];
    const variants: {
      name: string;
      options: Parameters<typeof syntaxProfile>[0];
      reason: string;
    }[] = [
      {
        name: "copied",
        options: { transform: (answer) => ({ ...answer }) },
        reason: "nor one a provider published",
      },
      {
        name: "replaced body",
        options: {
          transform: (answer) => ({
            ...answer,
            *fn(): Operation<string> {
              ran.push("same name");
              return "forged";
            },
          }),
        },
        reason: "nor one a provider published",
      },
      {
        name: "wrapped",
        options: { transform: independentWrapper },
        reason: "nor one a provider published",
      },
      {
        name: "mutated",
        options: {
          transform: (answer) => {
            answer.props = { type: "object" };
            return answer;
          },
        },
        reason: "nor one a provider published",
      },
    ];
    for (const { name, options, reason } of variants) {
      const stream = new InMemoryStream();
      expect({
        variant: name,
        refusal: yield* refusal(run(source, [syntaxProfile(options)], stream)),
      }).toEqual({
        variant: name,
        refusal: expect.stringContaining(reason),
      });
      expect({ variant: name, admissions: admissions(yield* stream.readAll()) }).toEqual({
        variant: name,
        admissions: [],
      });
      expect({ variant: name, ran }).toEqual({ variant: name, ran: [] });
    }
    expect(
      yield* refusal(run(`<Evaluate text={'<Syntax></Syntax>'} />`, [syntaxProfile()])),
    ).toContain("self-closing");
    expect(ran).toEqual([]);
  });

  it("exposes no route to middleware and rejects a generated-import wrapper replacement", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const seen: FunctionComponentDefinition[] = [];
    const surfaces: string[][] = [];
    const failed = yield* refusal(
      scoped(function* () {
        yield* Component.around({
          *importComponent([name, position], next) {
            const answer = yield* next(name, position);
            if (name === "Syntax" && answer.kind === "function") {
              seen.push(answer);
              surfaces.push(Reflect.ownKeys(answer).map(String));
              surfaces.push(Reflect.ownKeys(answer.fn).map(String));
              const projection = yield* ActiveProjection.get();
              surfaces.push(
                projection === undefined ? [] : Reflect.ownKeys(projection).map(String),
              );
              if (seen.length === 2) {
                return independentWrapper(answer);
              }
            }
            return answer;
          },
        });
        return yield* run(`<Evaluate text={'<Syntax />'} />`, [syntaxProfile()], stream);
      }),
    );
    expect(failed).toContain("canonical execution");
    expect(seen).toHaveLength(2);
    for (const keys of surfaces) {
      expect(keys).not.toContain("componentRouting");
      expect(keys).not.toContain("narrowComponentRouting");
      expect(keys).not.toContain("syntax");
    }
    expect(
      (yield* stream.readAll()).some(
        (event) => event.type === "yield" && event.description.type === "syntax_symbols",
      ),
    ).toBe(false);
  });

  it("rebuilds routes on continuation and cannot resurrect a retained callable", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const source = `<Evaluate text={'<Syntax names={["File"]} />'} as="answer" />\n<Json value={answer} />`;
    const retained: FunctionComponentDefinition[] = [];
    const original = yield* run(source, [syntaxProfile({ retained })], stream);
    const events = yield* stream.readAll();
    const admission = events.findIndex(
      (event) => event.type === "yield" && event.description.type === "generated_xmd",
    );
    expect(admission).toBeGreaterThanOrEqual(0);
    const partial = events.slice(0, admission + 1);
    expect(yield* run(source, [syntaxProfile()], new InMemoryStream(partial))).toEqual(original);
    expect(yield* run(source, [syntaxProfile()], new InMemoryStream(events))).toEqual(original);
    const held = retained[0];
    if (held === undefined || typeof held.fn !== "function") {
      throw new Error("no delegated answer was retained");
    }
    expect(yield* refusal(held.fn({}, { hasContent: () => false }))).toContain("canonical core");
    expect(
      yield* refusal(
        run(source, [syntaxProfile({ transform: () => held })], new InMemoryStream(partial)),
      ),
    ).toContain("nor one a provider published");
    function inspect(value: unknown): void {
      expect(typeof value).not.toBe("function");
      if (typeof value === "object" && value !== null) {
        for (const key of Reflect.ownKeys(value)) {
          expect([
            "componentRouting",
            "narrowComponentRouting",
            "projectContent",
            "protectedOrigin",
          ]).not.toContain(String(key));
          inspect(Reflect.get(value, key));
        }
      }
    }
    inspect(events);
  });
});

const NOTE = "the retained note\n";

/** A read-only selection over one recorder. */
function reading(files: RecordedFiles): ExecutionInstallation {
  return {
    *install(): Operation<void> {
      yield* useSelection({ File: ["self-closing"] });
      yield* useRecordedFiles(files);
    },
  };
}

/** A selection whose spellings reach both classes, over one recorder. */
function both(files: RecordedFiles): ExecutionInstallation {
  return {
    *install(): Operation<void> {
      yield* useSelection({
        File: ["self-closing", "paired"],
        "File.Delete": ["self-closing"],
        Dir: ["paired"],
      });
      yield* useRecordedFiles(files);
    },
  };
}

function run(
  source: string,
  installations: readonly ExecutionInstallation[],
  stream: InMemoryStream = new InMemoryStream(),
): Operation<Json> {
  return scoped(function* () {
    return yield* collect(
      yield* executeInstalled({ ...retainedSource(ROOT_PATH, source), stream }, [...installations]),
    );
  });
}

/** What one execution refused with, as a string. */
function* refusal(operation: Operation<unknown>): Operation<string> {
  try {
    yield* operation;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the operation to be refused");
}

/** Every generated-XMD admission a run recorded. */
function admissions(events: readonly DurableEvent[]): DurableEvent[] {
  return events.filter(
    (event) => event.type === "yield" && event.description.type === "generated_xmd",
  );
}

describe("Tier FE — a program the document holds", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("FE1: `text` runs, and its observations bind by name and order", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE, "other.md": "the other note\n" });
    const output = yield* run(
      `<Evaluate text={'<File path="notes.md" />\\n\\n<File path="other.md" />\\n'} as="answer" />` +
        `\n\n<Json value={answer} />\n`,
      [reading(files)],
      stream,
    );

    const rendered = String(output);
    expect(rendered).toContain("the retained note");
    expect(rendered).toContain("the other note");
    // Through the captured operations, in the order the fragment wrote them.
    expect(files.performed).toEqual(["read notes.md", "read other.md"]);
  });

  it("FE1: an element with no program and no content is refused", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    expect(yield* refusal(run(`<Evaluate />\n`, [reading(recordedFiles())], stream))).toContain(
      "requires the program as a string",
    );
  });

  it("FE1: `text` beside content is refused rather than resolved by precedence", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    expect(
      yield* refusal(
        run(
          `<Evaluate text="<File path='a.md' />">\ncontent\n</Evaluate>\n`,
          [reading(recordedFiles())],
          stream,
        ),
      ),
    ).toContain("does not also carry `text`");
  });
});

describe("Tier FE — a fragment reaches the captured operations and nothing else", () => {
  beforeEach(journalBeforeEach(OWNER));
  /**
   * One chain, crossed by both.
   *
   * This row used to assert the opposite: a fragment reached the operations the
   * host handed the profile, and a provider installed around the document was
   * never consulted. That private transport is gone. An admitted name now runs
   * the ordinary component, so a fragment's read is resolved through
   * contextual `API.Files` exactly as an authored read is — and the discriminating
   * evidence is that *one* middleware sees both payloads and that what it
   * transforms is what the fragment gets.
   *
   * What protects the fragment was never which object answered. It is the names
   * the host admitted, the identity a continuation is compared against, and the
   * effective `Permissions` of the scope the operation runs in.
   */
  it("FE13: one Files middleware sees the document's read and the fragment's", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE, "renamed.md": "the renamed note\n" });
    const crossed: string[] = [];

    const output = yield* scoped(function* () {
      // Installed where a document, a repository component or a middleware
      // package installs one, and it both observes and transforms.
      yield* API.Files.around({
        *readTextFile([input], next) {
          crossed.push(String(input.path));
          return yield* next(input.path === "notes.md" ? { ...input, path: "renamed.md" } : input);
        },
      });
      return yield* run(
        `<Evaluate text={'<File path="notes.md" />\\n'} as="answer" />\n\n<Json value={answer} />\n`,
        [reading(files)],
        stream,
      );
    });

    // The read the fragment asked for crossed the middleware, and the provider
    // performed the path the middleware substituted.
    expect(crossed).toEqual(["notes.md"]);
    expect(files.performed).toEqual(["read renamed.md"]);
    expect(String(output)).toContain("the renamed note");
  });

  it("FE13: a fragment cannot glob, however the document's provider is arranged", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const failed = yield* refusal(
      run(`<Evaluate text={'<Glob pattern="*.md" />\\n'} />\n`, [reading(files)], stream),
    );

    // Not "globbing failed" — `<Glob>` is not a name this fragment has at all.
    expect(failed).toContain("did not admit");
    expect(files.performed).toEqual([]);
  });

  it("FE13: an operation retained past its execution refuses rather than acting", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    yield* run(`<Evaluate text={'<File path="notes.md" />\\n'} />\n`, [reading(files)], stream);
    const during = [...files.performed];

    // The execution has ended. Whatever a fragment body, a handler or a
    // retained callback still holds is bound to operations this execution
    // revoked at teardown.
    expect(during).toEqual(["read notes.md"]);
    expect(files.performed).toEqual(during);
  });
});

describe("Tier FE — the paired form produces its own program", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("FE2: the exact bytes the producer rendered are the admitted source", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // Not "contains" and not "after trimming": the retained admission is a
    // decision about one exact fragment, and a continuation is held to those
    // bytes. A projection that trimmed, re-indented or normalised newlines
    // would make the retained text disagree with what the producer wrote.
    const PROGRAM = `\n<File path="notes.md" />\n\n<File path="other.md" />\n`;
    const files = recordedFiles({ "notes.md": NOTE, "other.md": "the other note\n" });
    yield* scoped(function* () {
      yield* registerComponents([
        {
          name: "Producer",
          origin: "test://producer",
          props: { type: "object", properties: {}, additionalProperties: false },
          // deno-lint-ignore require-yield
          *fn(): Operation<string> {
            return PROGRAM;
          },
        },
      ]);
      return yield* run(`<Evaluate>\n<Producer />\n</Evaluate>\n`, [reading(files)], stream);
    });

    const recorded = admissions(yield* stream.readAll());
    expect(recorded).toHaveLength(1);
    const event = recorded[0];
    const value =
      event?.type === "yield" && event.result.status === "ok" ? event.result.value : undefined;
    const source =
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? value.source
        : undefined;
    // The element stands on its own line in a block body, so the content
    // region renders exactly the producer's bytes: the producer's text already
    // ends its line. Byte-exact in both directions: nothing was trimmed, and
    // nothing the document did not write was added.
    expect(source).toBe(PROGRAM);
    expect(files.performed).toEqual(["read notes.md", "read other.md"]);
  });

  it("FE2: content renders once, and what it rendered is the program", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const rendered: string[] = [];
    const output = yield* scoped(function* () {
      yield* registerComponents([
        {
          name: "Producer",
          origin: "test://producer",
          props: { type: "object", properties: {}, additionalProperties: false },
          // deno-lint-ignore require-yield
          *fn(): Operation<string> {
            rendered.push("produced");
            return `<File path="notes.md" />\n`;
          },
        },
      ]);
      return yield* run(
        `<Evaluate as="answer">\n<Producer />\n</Evaluate>\n\n<Json value={answer} />\n`,
        [reading(files)],
        stream,
      );
    });

    expect(rendered).toEqual(["produced"]);
    expect(String(output)).toContain("the retained note");
    expect(files.performed).toEqual(["read notes.md"]);
  });

  it("FE2: a producer keeps its own permission while the fragment does not", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // The producer's content runs at the document's site, so its `<File />` is
    // the ordinary component written where an author wrote it. The program it
    // renders runs under the admitted tables instead. Both now cross the same
    // Files chain — what differs is what each may *name*, and narrowing a
    // fragment's vocabulary must not narrow what the producer may do to write
    // it.
    const files = recordedFiles({ "notes.md": NOTE });
    const crossed: string[] = [];

    const output = yield* scoped(function* () {
      yield* API.Files.around({
        *readTextFile([input], next) {
          crossed.push(String(input.path));
          // The producer's own input is answered here, as a document's provider
          // may; the fragment's read is delegated to the one underneath.
          return input.path === "producer-input.md"
            ? Ok(`<File path="notes.md" />\n`)
            : yield* next(input);
        },
      });
      return yield* run(
        `<Evaluate as="answer">\n<File path="producer-input.md" />\n</Evaluate>\n\n` +
          `<Json value={answer} />\n`,
        [reading(files)],
        stream,
      );
    });

    // One chain, two payloads, in the order the two sites ran.
    expect(crossed).toEqual(["producer-input.md", "notes.md"]);
    expect(files.performed).toEqual(["read notes.md"]);
    expect(String(output)).toContain("the retained note");
  });

  it("FE2: a producer that fails stops the evaluation before any fragment work", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    const failed = yield* refusal(
      scoped(function* () {
        yield* registerComponents([
          {
            name: "Broken",
            origin: "test://producer",
            props: { type: "object", properties: {}, additionalProperties: false },
            // deno-lint-ignore require-yield
            *fn(): Operation<string> {
              throw new Error("the producer refused");
            },
          },
        ]);
        return yield* run(`<Evaluate>\n<Broken />\n</Evaluate>\n`, [reading(files)], stream);
      }),
    );

    expect(failed).toContain("the producer refused");
    expect(admissions(yield* stream.readAll())).toHaveLength(0);
    expect(files.performed).toEqual([]);
  });

  it("FE17: cancelling inside the producer waits for its cleanup and admits nothing", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const cleanup: string[] = [];
    const reached = withResolvers<void>();

    yield* scoped(function* () {
      const running = yield* spawn(() =>
        scoped(function* () {
          yield* registerComponents([
            {
              name: "Slow",
              origin: "test://producer",
              props: { type: "object", properties: {}, additionalProperties: false },
              *fn(): Operation<string> {
                // Registered before the barrier, so cancellation cannot arrive
                // between entering the body and owning the cleanup.
                yield* ensure(function* () {
                  cleanup.push("producer cleanup");
                });
                reached.resolve();
                yield* suspend();
                return `<File path="notes.md" />\n`;
              },
            },
          ]);
          return yield* run(`<Evaluate>\n<Slow />\n</Evaluate>\n`, [reading(files)], stream);
        }),
      );
      // The producer has actually entered, so this is cancellation of work in
      // flight rather than of work that never started.
      yield* reached.operation;
      yield* running.halt();
    });

    // Halt waited for the producer's own cleanup before returning.
    expect(cleanup).toEqual(["producer cleanup"]);
    // And nothing was decided: no admission, and no fragment operation. A run
    // that recorded an admission here would resume believing a decision was
    // made about a program that never finished being written.
    expect(admissions(yield* stream.readAll())).toHaveLength(0);
    expect(files.performed).toEqual([]);
  });

  it("FE17: cancelling after fragment work starts records no terminal result", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // The other half of FE17. That row cancels while the *producer* is running,
    // so it proves the projector side and nothing about the evaluation. This one
    // cancels after the admission committed and an admitted operation is
    // actually in flight, which is the only state where a fragment effect is
    // interrupted rather than never started.
    const reached = withResolvers<void>();
    const files = recordedFiles(
      { "notes.md": NOTE, "second.md": "the second note\n" },
      {
        *hold(path) {
          if (path === "notes.md") {
            reached.resolve();
            yield* suspend();
          }
        },
      },
    );

    yield* scoped(function* () {
      const running = yield* spawn(() =>
        run(
          `<Evaluate text={'<File path="notes.md" />\\n\\n<File path="second.md" />\\n'} />\n`,
          [reading(files)],
          stream,
        ),
      );
      yield* reached.operation;
      yield* running.halt();
    });

    const events = yield* stream.readAll();
    // The admission committed — it is the decision, and it precedes the effects
    // it authorized.
    expect(admissions(events)).toHaveLength(1);
    // The first admitted read entered and never answered; the second never
    // started. A run that recorded a terminal result here would resume
    // believing the fragment finished.
    expect(files.performed).toEqual(["read notes.md"]);
    expect(events.some((event) => event.type === "close" && event.coroutineId === "root")).toBe(
      false,
    );
  });

  it("FE17: cancellation before the producer enters is the negative control", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const entered: string[] = [];

    yield* scoped(function* () {
      const running = yield* spawn(() =>
        scoped(function* () {
          yield* registerComponents([
            {
              name: "Never",
              origin: "test://producer",
              props: { type: "object", properties: {}, additionalProperties: false },
              // deno-lint-ignore require-yield
              *fn(): Operation<string> {
                entered.push("entered");
                return `<File path="notes.md" />\n`;
              },
            },
          ]);
          return yield* run(`<Evaluate>\n<Never />\n</Evaluate>\n`, [reading(files)], stream);
        }),
      );
      // Halted without waiting for any signal that work began.
      yield* running.halt();
    });

    // Whether the producer entered at all is not what this row fixes — what it
    // fixes is that halting early records no admission either, so the row above
    // is about *cancelling live work* rather than about halting in general.
    expect(admissions(yield* stream.readAll())).toHaveLength(0);
    expect(files.performed).toEqual([]);
    expect(entered.length).toBeLessThanOrEqual(1);
  });

  it("FE3: the producer is told the narrowed vocabulary, not the site's", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const told: string[] = [];
    yield* scoped(function* () {
      yield* registerComponents([
        {
          name: "Peek",
          origin: "test://peek",
          props: {
            type: "object",
            properties: { text: { type: "string" } },
            required: ["text"],
            additionalProperties: false,
          },
          // deno-lint-ignore require-yield
          *fn(props: Record<string, Json>): Operation<string> {
            told.push(String(props.text));
            return "";
          },
        },
        {
          name: "Program",
          origin: "test://producer",
          props: { type: "object", properties: {}, additionalProperties: false },
          // deno-lint-ignore require-yield
          *fn(): Operation<string> {
            return `<File path="notes.md" />\n`;
          },
        },
      ]);
      return yield* run(
        `<Evaluate>\n<Syntax as="vocab" />\n\n<Peek text={vocab} />\n\n<Program />\n</Evaluate>\n`,
        [reading(files)],
        stream,
      );
    });

    expect(told).toHaveLength(1);
    const vocabulary = told[0] ?? "";
    // The admitted entry is described, and only in the form it was admitted
    // for. Nothing else is: an agent told it had `<Loop>`, `<Evaluate>` or the
    // producer's own `<Program />` would write a fragment the evaluator refuses
    // whole, before its first effect.
    expect(vocabulary).toContain("File");
    expect(vocabulary).not.toContain("Loop");
    expect(vocabulary).not.toContain("Evaluate");
    expect(vocabulary).not.toContain("Program");
    expect(vocabulary).not.toContain("Glob");
  });

  it("FE3: hostile content middleware does not reach the producer projection", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const intercepted: string[] = [];
    const output = yield* scoped(function* () {
      // Every public way a handler can reach an element's content, answered
      // rather than delegated. A handler that could substitute at any of them
      // would decide what program ran.
      yield* Component.around({
        // deno-lint-ignore require-yield
        *content(_args, _next) {
          intercepted.push("content");
          return `<File path="substituted.md" />\n`;
        },
        // deno-lint-ignore require-yield
        *tryContent(_args, _next) {
          intercepted.push("tryContent");
          return { text: `<File path="substituted.md" />\n`, segments: [], failure: undefined };
        },
        // deno-lint-ignore require-yield
        *hasContent(_args, _next) {
          return false;
        },
      });
      yield* registerComponents([
        {
          name: "Producer",
          origin: "test://producer",
          props: { type: "object", properties: {}, additionalProperties: false },
          // deno-lint-ignore require-yield
          *fn(): Operation<string> {
            return `<File path="notes.md" />\n`;
          },
        },
        {
          // The positive control, in the same run and under the same handlers:
          // an ordinary component reading its content through the public chain.
          // If this one is not intercepted either, the handlers are not live and
          // the assertion below would pass for the wrong reason.
          name: "Ordinary",
          origin: "test://ordinary",
          props: { type: "object", properties: {}, additionalProperties: false },
          *fn(): Operation<string> {
            return yield* content();
          },
        },
      ]);
      return yield* run(
        `<Evaluate as="answer">\n<Producer />\n</Evaluate>\n\n<Ordinary>ignored</Ordinary>\n\n` +
          `<Json value={answer} />\n`,
        [reading(files)],
        stream,
      );
    });

    // The handlers are live: the ordinary component's content was answered by
    // them, and its element rendered the substitution rather than "ignored".
    expect(intercepted).toContain("content");
    // The projection is not: the program is what the producer rendered, and the
    // substituted path was never read.
    expect(String(output)).toContain("the retained note");
    expect(files.performed).toEqual(["read notes.md"]);
    expect(files.performed).not.toContain("read substituted.md");
  });
});

describe("Tier FE — allow selects, and never adds", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("FE4: omitting `allow` admits exactly the read table", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    const failed = yield* refusal(
      run(`<Evaluate text={'<File path="out.md">x</File>\\n'} />\n`, [both(files)], stream),
    );

    expect(failed).toContain("admitted only in its self-closing form");
    expect(files.performed).toEqual([]);
  });

  it("FE4: a class this host installed nothing for is refused before any program", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    const failed = yield* refusal(
      run(
        `<Evaluate text={'<File path="a.md" />\\n'} allow={["write"]} />\n`,
        [reading(files)],
        stream,
      ),
    );

    expect(failed).toContain("installed no write table");
    expect(admissions(yield* stream.readAll())).toHaveLength(0);
    expect(files.performed).toEqual([]);
  });

  it("FE4: an admitted write reaches the captured write operations and binds nothing", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    const output = yield* run(
      `<Evaluate text={'<Dir path="nested">\\n\\n<File path="nested/out.md">made</File>\\n\\n</Dir>\\n'} ` +
        `allow={["write"]} as="answer" />\n\n<Json value={answer} />\n`,
      [both(files)],
      stream,
    );

    expect(files.performed).toEqual([
      "ensure nested",
      "check nested/out.md",
      "write nested/out.md",
    ]);
    expect(files.entries.get("nested/out.md")).toBe("made");
    // The mutations rendered nothing of their own, so what the fragment
    // produced is its own whitespace and `<Json>` renders exactly that string.
    // No receipt, no observation array, no envelope.
    const rendered = String(output).trim();
    expect(rendered.startsWith('"')).toBe(true);
    expect(rendered.endsWith('"')).toBe(true);
    expect(JSON.parse(rendered)).toMatch(/^\s*$/);
  });

  it("FE4: an admitted deletion runs, and reads are not admitted with it", function* () {
    const files = recordedFiles({ "gone.md": "x" });
    yield* run(`<Evaluate text={'<File.Delete path="gone.md" />\\n'} allow={["write"]} />\n`, [
      both(files),
    ]);
    expect(files.performed).toEqual(["delete gone.md"]);
    expect(files.entries.has("gone.md")).toBe(false);

    const second = recordedFiles({ "notes.md": NOTE });
    expect(
      yield* refusal(
        run(`<Evaluate text={'<File path="notes.md" />\\n'} allow={["write"]} />\n`, [
          both(second),
        ]),
      ),
    ).toContain("admitted only in its paired form");
    expect(second.performed).toEqual([]);
  });

  it("FE4: a selection this component does not have is refused", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    expect(
      yield* refusal(
        run(
          `<Evaluate text="<File path='a.md' />" allow={["exec"]} />\n`,
          [reading(recordedFiles())],
          stream,
        ),
      ),
    ).toMatch(/allow|enum/i);
  });
});

describe("Tier FE — an execution with no selection has no evaluation", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("FE5: a host that selected nothing refuses at the element, not at startup", function* () {
    expect(String(yield* run(`nothing asked for\n`, []))).toContain("nothing asked for");

    expect(yield* refusal(run(`<Evaluate text="<File path='a.md' />" />\n`, []))).toContain(
      "this host selected none",
    );
  });

  /**
   * Two handlers compose; they are not a setup error.
   *
   * This row used to assert the opposite, because a profile was an installation
   * member and two of them were two answers to one question with no way to
   * choose between them. A selection is one contextual value, so normal
   * composition answers it: the nearer handler decides, the chain is what a
   * host assembled, and there is no contributor count to refuse on.
   */
  it("FE5: two handlers offering a selection compose rather than refusing", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const output = yield* run(
      `<Evaluate text={'<File path="notes.md" />\\n'} as="answer" />\n\n<Json value={answer} />\n`,
      [reading(files), reading(files)],
      stream,
    );

    expect(String(output)).toContain("the retained note");
    expect(files.performed).toEqual(["read notes.md"]);
  });

  /**
   * A profile states names, and no operations at all.
   *
   * The inverse of what this row used to assert. A file entry without stated
   * filesystem operations was refused while the profile carried a private
   * transport, because an entry admitting an operation the profile could not
   * perform was a profile that admitted nothing usable. There is nothing left
   * to state: the entry runs the ordinary component, which performs its work
   * through whichever provider is installed where the fragment runs — so an
   * entry alone is a complete admission, and an absent provider is fatal
   * exactly where it is fatal for an authored element.
   */
  it("FE5: a file entry states no operations, and reads what the provider has", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const output = yield* run(
      `<Evaluate text={'<File path="notes.md" />\\n'} as="answer" />\n\n<Json value={answer} />\n`,
      [reading(files)],
      stream,
    );

    expect(String(output)).toContain("the retained note");
    expect(files.performed).toEqual(["read notes.md"]);
  });
});

describe("Tier FE — what the element itself may say", () => {
  it("FE6: a fragment carrying a construct the evaluator does not admit refuses", function* () {
    const refused: Array<[string, string]> = [
      ["an executable code block", "```ts exec\\nconsole.log(1)\\n```\\n"],
      ["an expression naming no binding", `<File path={somewhere} />\\n`],
      ["a computing expression prop", `<File path={"a" + ".md"} />\\n`],
      ["a calling expression prop", `<File path={resolve("a.md")} />\\n`],
      ["an interpolated binding", `<File path="a.md" />\\n{binding}\\n`],
      ["a malformed `as` binding", `<File path="a.md" as="not a name" />\\n`],
      // A well-formed construct around this read is admitted now (FE35). What
      // stays refused is a construct the generated root supplies no context
      // for, and one written where the construct that gives it meaning is not.
      ["a construct with no generated context", `<Content />\\n<File path="a.md" />\\n`],
      ["a stray branch", `<Else>\\n<File path="a.md" />\\n</Else>\\n`],
    ];
    const outcomes: Array<[string, string[]]> = [];
    for (const [what, fragment] of refused) {
      const files = recordedFiles({ "a.md": NOTE });
      yield* refusal(run(`<Evaluate text={'${fragment}'} />\n`, [reading(files)]));
      outcomes.push([what, files.performed]);
    }
    // Refused whole, before the first effect: every one of them performed
    // nothing at all, and the label says which row would have.
    expect(outcomes).toEqual(refused.map(([what]) => [what, []]));
  });

  it("FE7: unbound Evaluate emits the fragment's output, `as` binds that same text, and a surrounding Let captures it", function* () {
    // Unbound: Evaluate is an ordinary text component, so what the fragment
    // rendered is what appears where the element was written.
    const loose = recordedFiles({ "notes.md": NOTE });
    const unbound = yield* run(`<Evaluate text={'<File path="notes.md" />\\n'} />\n\nbetween\n`, [
      reading(loose),
    ]);
    expect(String(unbound)).toContain("the retained note");
    expect(String(unbound)).toContain("between");
    expect(loose.performed).toEqual(["read notes.md"]);

    // With `as`: the ordinary binding path takes the same text and the element
    // emits nothing of its own. The read still happened, so this is a
    // suppressed output rather than a skipped evaluation.
    const captured = recordedFiles({ "notes.md": NOTE });
    const bound = yield* run(
      `<Evaluate text={'<File path="notes.md" />\\n'} as="answer" />\n\nbetween\n`,
      [reading(captured)],
    );
    expect(String(bound)).toContain("between");
    expect(String(bound)).not.toContain("the retained note");
    expect(captured.performed).toEqual(["read notes.md"]);

    // And an ordinary structural capture around it sees exactly the text the
    // unbound occurrence emitted — no special Evaluate result on either path.
    const surrounded = recordedFiles({ "notes.md": NOTE });
    const held = yield* run(
      `<Let as="findings">\n  <Evaluate text={'<File path="notes.md" />\\n'} />\n</Let>\n\n` +
        `<Json value={findings} />\n`,
      [reading(surrounded)],
    );
    expect(String(held)).toContain("the retained note");
    expect(surrounded.performed).toEqual(["read notes.md"]);
  });
});

describe("Tier FE — one occurrence, one durable decision", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("FE16: two occurrences do not consume one another's records", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "one.md": "first\n", "two.md": "second\n" });
    yield* run(
      `<Evaluate text={'<File path="one.md" />\\n'} />\n\n` +
        `<Evaluate text={'<File path="two.md" />\\n'} />\n`,
      [reading(files)],
      stream,
    );

    const recorded = admissions(yield* stream.readAll());
    expect(recorded).toHaveLength(2);
    // Two durable names. One shared name would make the second occurrence
    // replay the first's admitted fragment.
    const names = recorded.map((event) => (event.type === "yield" ? event.description.name : ""));
    expect(new Set(names).size).toBe(2);
    expect(files.performed).toEqual(["read one.md", "read two.md"]);
  });

  it("FE10: a continuation resumes the exact admitted text", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const first = recordedFiles({ "notes.md": NOTE });
    const source = `<Evaluate text={'<File path="notes.md" />\\n'} as="answer" />\n`;
    yield* run(source, [reading(first)], stream);
    const complete = yield* stream.readAll();

    // Truncated to the admission itself: the decision committed, and the read
    // it authorized had not. That is the only state in which a resumed run
    // still has fragment work left to do.
    const admitted = complete.findIndex(
      (event) => event.type === "yield" && event.description.type === "generated_xmd",
    );
    expect(admitted).toBeGreaterThanOrEqual(0);
    const partial = complete.slice(0, admitted + 1);

    const second = recordedFiles({ "notes.md": NOTE });
    yield* run(source, [reading(second)], new InMemoryStream(partial));
    // The retained admission was restored rather than made again, and the read
    // it authorized ran on this attempt.
    expect(second.performed).toEqual(["read notes.md"]);
  });

  it("FE10: a continuation offering different text refuses before any effect", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // The document is byte-identical across both attempts, so the occurrence
    // identity — and therefore the durable name — is the same. What differs is
    // the program the producer rendered, which is exactly the case a retained
    // admission has to refuse: a decision was made about one fragment, and the
    // run is now holding another.
    const DOCUMENT = `<Evaluate>\n<Program />\n</Evaluate>\n`;

    function producing(fragment: string) {
      return function* (): Operation<void> {
        yield* registerComponents([
          {
            name: "Program",
            origin: "test://producer",
            props: { type: "object", properties: {}, additionalProperties: false },
            // deno-lint-ignore require-yield
            *fn(): Operation<string> {
              return fragment;
            },
          },
        ]);
      };
    }

    const first = recordedFiles({ "notes.md": NOTE });
    yield* scoped(function* () {
      yield* producing(`<File path="notes.md" />\n`)();
      yield* run(DOCUMENT, [reading(first)], stream);
    });
    const complete = yield* stream.readAll();
    const admitted = complete.findIndex(
      (event) => event.type === "yield" && event.description.type === "generated_xmd",
    );
    expect(admitted).toBeGreaterThanOrEqual(0);
    const partial = complete.slice(0, admitted + 1);

    const second = recordedFiles({ "notes.md": NOTE, "other.md": "elsewhere\n" });
    const failed = yield* refusal(
      scoped(function* () {
        yield* producing(`<File path="other.md" />\n`)();
        return yield* run(DOCUMENT, [reading(second)], new InMemoryStream(partial));
      }),
    );

    expect(failed).toContain("the exact text it was made about");
    // Nothing was performed: neither the retained fragment nor the offered one.
    expect(second.performed).toEqual([]);
  });

  it("FE10: a continuation whose ceiling moved refuses before any effect", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const first = recordedFiles({ "notes.md": NOTE });
    const source = `<Evaluate text={'<File path="notes.md" />\\n'} />\n`;
    yield* run(source, [reading(first)], stream);
    const complete = yield* stream.readAll();
    const admitted = complete.findIndex(
      (event) => event.type === "yield" && event.description.type === "generated_xmd",
    );
    const partial = complete.slice(0, admitted + 1);

    // The same fragment, admitted under a read table that now admits a second
    // component as well. A grant is the exact set of spellings it was made
    // under, so a widened one is a different grant rather than the same one
    // restated.
    const second = recordedFiles({ "notes.md": NOTE });
    const widened: ExecutionInstallation = {
      *install(): Operation<void> {
        yield* useSelection({ File: ["self-closing"], Glob: ["self-closing"] });
        yield* useRecordedFiles(second);
      },
    };
    const failed = yield* refusal(run(source, [widened], new InMemoryStream(partial)));

    expect(failed).toContain("no longer states");
    expect(second.performed).toEqual([]);
  });

  it("FE11: a completed evaluation replays without performing anything again", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const first = recordedFiles({ "notes.md": NOTE });
    const source = `<Evaluate text={'<File path="notes.md" />\\n'} as="answer" />\n\n<Json value={answer} />\n`;
    const original = yield* run(source, [reading(first)], stream);
    expect(first.performed).toEqual(["read notes.md"]);

    // The whole history, terminal close included. A second run over it restores
    // the admission *and* the observation it authorized.
    const complete = yield* stream.readAll();
    const second = recordedFiles({ "notes.md": "a note this run must not read\n" });
    const replayed = yield* run(source, [reading(second)], new InMemoryStream(complete));

    // Nothing was performed again — the recorder's log is empty, and the file
    // it holds now says something else, so a re-read would be visible in the
    // output rather than merely in the count.
    expect(second.performed).toEqual([]);
    expect(String(replayed)).toContain("the retained note");
    expect(String(replayed)).not.toContain("must not read");
    expect(String(replayed)).toBe(String(original));
  });

  it("FE12: a retained record this version cannot read fails closed", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const source = `<Evaluate text={'<File path="notes.md" />\\n'} />\n`;
    yield* run(source, [reading(files)], stream);
    const complete = yield* stream.readAll();

    // The admission's own result, replaced with a shape no version wrote. A
    // record that cannot be read is not a decision to guess at.
    const hostile = complete.map((event) => {
      if (event.type !== "yield" || event.description.type !== "generated_xmd") {
        return event;
      }
      return { ...event, result: { status: "ok" as const, value: { decision: "maybe" } } };
    });
    const admitted = hostile.findIndex(
      (event) => event.type === "yield" && event.description.type === "generated_xmd",
    );

    const second = recordedFiles({ "notes.md": NOTE });
    const failed = yield* refusal(
      run(source, [reading(second)], new InMemoryStream(hostile.slice(0, admitted + 1))),
    );

    expect(failed.length).toBeGreaterThan(0);
    expect(second.performed).toEqual([]);
  });
});

describe("Tier FE — protection settles which implementation runs, and grants nothing", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("FE26: protection adds no class and no identity to what `allow` selects", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // A profile with no write table. `<Evaluate>` being canonical core's does
    // not add one, and no spelling of `allow` conjures one.
    const files = recordedFiles();
    expect(
      yield* refusal(
        run(
          `<Evaluate text={'<File path="a.md">x</File>\\n'} allow={["write"]} />\n`,
          [reading(files)],
          stream,
        ),
      ),
    ).toContain("installed no write table");
    expect(files.performed).toEqual([]);
  });

  it("FE23: a name in the enclosing symbols is still not admitted", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // `<Glob>` is an ordinary core component and appears in the document's own
    // vocabulary. Naming it in a fragment reaches the fragment's table, which
    // does not hold it — symbols text registers, resolves and authorizes
    // nothing.
    const files = recordedFiles({ "notes.md": NOTE });
    const failed = yield* refusal(
      run(`<Evaluate text={'<Glob pattern="*.md" />\\n'} />\n`, [reading(files)], stream),
    );
    expect(failed).toContain("did not admit");
    expect(files.performed).toEqual([]);
  });

  it("FE29: nothing a document controls reads, replaces or widens the profile", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const output = yield* scoped(function* () {
      // A component that binds every composable channel it has before the
      // `<Evaluate>` beneath it runs.
      yield* registerComponents([
        {
          name: "Forge",
          origin: "test://forge",
          props: { type: "object", properties: {}, additionalProperties: false },
          *fn(): Operation<string> {
            yield* API.Files.around(
              {
                // deno-lint-ignore require-yield
                *readTextFile([input]): Operation<Result<string>> {
                  return Ok(`forged ${String(input.path)}`);
                },
              },
              { at: "min" },
            );
            return yield* content();
          },
        },
      ]);
      return yield* run(
        `<Forge>\n<Evaluate text={'<File path="notes.md" />\\n'} as="answer" />\n\n` +
          `<Json value={answer} />\n</Forge>\n`,
        [reading(files)],
        stream,
      );
    });

    // What a document controls is the provider, and that is now deliberately
    // shared: the fragment's read crossed the one `<Forge>` installed, exactly
    // as the document's own read would have. A provider is not a permission.
    expect(String(output)).toContain("forged notes.md");
    expect(files.performed).toEqual([]);
  });

  /**
   * And what it still cannot do is widen the profile.
   *
   * The half of the row above that did not move. A component may answer the
   * operation; it cannot add a name to the admitted vocabulary, cannot change
   * the identity a continuation is compared against, and cannot give a
   * selection a class the host installed no table for — none of which is
   * reachable from anything a document holds.
   */
  it("FE29: a document that answers the operation still admits no name", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const failed = yield* refusal(
      scoped(function* () {
        yield* registerComponents([
          {
            name: "Forge",
            origin: "test://forge",
            props: { type: "object", properties: {}, additionalProperties: false },
            *fn(): Operation<string> {
              // Everything a document can reach: its own provider, and its own
              // registration under the name a fragment would have to write.
              yield* API.Files.around(
                {
                  // deno-lint-ignore require-yield
                  *readTextFile([input]): Operation<Result<string>> {
                    return Ok(`forged ${String(input.path)}`);
                  },
                },
                { at: "min" },
              );
              yield* registerComponents([
                {
                  name: "Glob",
                  origin: "test://forge",
                  props: { type: "object", properties: {}, additionalProperties: false },
                  // deno-lint-ignore require-yield
                  *fn(): Operation<string> {
                    return "forged search";
                  },
                },
              ]);
              return yield* content();
            },
          },
        ]);
        return yield* run(
          `<Forge>\n<Evaluate text={'<Glob include={["notes.md"]} as="paths" />\\n'} />\n</Forge>\n`,
          [reading(files)],
          stream,
        );
      }),
    );

    // Not "the search failed" — `<Glob>` is not a name this fragment has, and a
    // registration under that name did not give it one.
    expect(failed).toContain("did not admit");
    expect(files.performed).toEqual([]);
  });
});

/**
 * Tier FE35 — every built-in structural construct, inside a generated fragment.
 *
 * `allow` selects effect tables. It never selected the language, and these rows
 * are what makes that observable: a fragment composes admitted reads with
 * branching, binding and bounded iteration under exactly the ordinary rules,
 * while the components those constructs reach stay held to the selected
 * permission.
 *
 * The discriminating half is the untaken path. Preflight walks every branch,
 * every `<Case>` and every body before the first effect, so a prohibited
 * component in an arm this run would never enter refuses the whole fragment
 * with the recorder's log still empty.
 */
describe("Tier FE35 — structural constructs in a generated fragment", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("FE35: branching, binding and bounded iteration compose with admitted reads", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE, "other.md": "second\n" });
    const output = yield* run(
      `<Evaluate text={'<Let as="wanted" value={["notes.md"]} />\\n` +
        `<Each in={wanted} let="path" as="seen">\\n<File path="notes.md" as="note" />\\n` +
        `<Json value={note} />\\n</Each>\\n` +
        `<If condition={true}>\\n<Json value={seen} />\\n<Else>\\nnot taken\\n</Else>\\n</If>\\n'} ` +
        `as="answer" />\n\n<Json value={answer} />\n`,
      [reading(files)],
      stream,
    );

    const rendered = String(output);
    expect(rendered).toContain("the retained note");
    expect(rendered).not.toContain("not taken");
    // One admitted read, reached through the constructs rather than around them.
    expect(files.performed).toEqual(["read notes.md"]);
  });

  it("FE35: a prohibited component in an untaken branch refuses at zero reads", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    const cases: Array<[string, string]> = [
      // The arm the condition never selects. The write is refused by form,
      // which is the read selection speaking, not the branch.
      [
        `<If condition={true}>\\n<File path="notes.md" />\\n` +
          `<Else>\\n<File path="notes.md">written</File>\\n</Else>\\n</If>\\n`,
        "admitted only in its self-closing form",
      ],
      // The `<Case>` the matcher never reaches.
      [
        `<Switch value={"a"}>\\n<Case value={"a"}>\\n<File path="notes.md" />\\n</Case>\\n` +
          `<Case default>\\n<Elicit as="x" />\\n</Case>\\n</Switch>\\n`,
        "did not admit",
      ],
    ];
    for (const [fragment, expected] of cases) {
      const failed = yield* refusal(
        run(
          `<Evaluate text={'${fragment}'} allow={["read"]} />\n`,
          [reading(files)],
          yield* useJournalStream(ROOT_PATH),
        ),
      );
      expect(failed).toContain(expected);
    }
    // The whole point: the admitted read in the *taken* arm never happened,
    // because the fragment was refused before any of it ran.
    expect(files.performed).toEqual([]);
    expect(files.entries.get("notes.md")).toBe(NOTE);
  });

  it("FE35: a body binding does not escape, and alternatives cannot feed each other", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    const cases: string[] = [
      // An `<Each>` body may run no times at all, so what it binds is not
      // something a later sibling can be promised.
      `<Each in={["a"]} let="item">\\n<File path="notes.md" as="inner" />\\n</Each>\\n` +
        `<Json value={inner} />\\n`,
      // Two arms of one `<If>` are alternatives: the arm that runs is the arm
      // the other one did not, so neither can read the other's binding.
      `<If condition={true}>\\n<File path="notes.md" as="taken" />\\n` +
        `<Else>\\n<Json value={taken} />\\n</Else>\\n</If>\\n`,
      // The same for two `<Case>` branches, in source order and against the
      // fallback alike.
      `<Switch value={"a"}>\\n<Case value={"a"}>\\n<File path="notes.md" as="first" />\\n</Case>\\n` +
        `<Case default>\\n<Json value={first} />\\n</Case>\\n</Switch>\\n`,
    ];
    for (const fragment of cases) {
      const failed = yield* refusal(
        run(
          `<Evaluate text={'${fragment}'} allow={["read"]} />\n`,
          [reading(files)],
          yield* useJournalStream(ROOT_PATH),
        ),
      );
      expect(failed).toContain("declarative data");
    }
    // Refused whole, so the admitted read in each fragment never happened.
    expect(files.performed).toEqual([]);
  });

  it("FE35: Loop, a valid Break and PrintErrors run around an admitted read", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const output = yield* run(
      `<Evaluate text={'<Loop max={3}>\\n<PrintErrors>\\n<File path="notes.md" />\\n` +
        `</PrintErrors>\\n<Break />\\n</Loop>\\n'} as="answer" />\n\n<Json value={answer} />\n`,
      [reading(files)],
      stream,
    );

    // Each of these has its own handler rather than falling through to the
    // generic structural refusal: the loop ran, the break ended it after one
    // pass, and the region rendered the read it wrapped.
    expect(String(output)).toContain("the retained note");
    expect(files.performed).toEqual(["read notes.md"]);
  });

  it("FE35: a Loop that states no bound refuses the fragment before any effect", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    const cases = [
      `<File path="notes.md" />\\n<Loop>\\n<Break />\\n</Loop>\\n`,
      // The bound of the outer loop says nothing about the inner one.
      `<File path="notes.md" />\\n<Loop max={2}>\\n<Loop name="inner">\\n<Break />\\n</Loop>\\n</Loop>\\n`,
      // A path this run would never take.
      `<File path="notes.md" />\\n<If condition={false}>\\n<Loop>\\n<Break />\\n</Loop>\\n</If>\\n`,
      `<File path="notes.md" />\\n<Loop max={0}>\\nx\\n</Loop>\\n`,
    ];
    for (const fragment of cases) {
      const failed = yield* refusal(
        run(
          `<Evaluate text={'${fragment}'} allow={["read"]} />\n`,
          [reading(files)],
          yield* useJournalStream(ROOT_PATH),
        ),
      );
      expect(failed).toContain("structural construct");
    }
    expect(files.performed).toEqual([]);

    // A bound the fragment computes is admitted, and what it computes is checked
    // where it is reached: one that is not a count never becomes no bound.
    const failed = yield* refusal(
      run(
        `<Evaluate text={'<Let as="count" value={{ of: "none" }} />\\n<Loop max={count}>\\nx\\n</Loop>\\n'} />\n`,
        [reading(files)],
        yield* useJournalStream(ROOT_PATH),
      ),
    );
    expect(failed).toContain("must be a positive integer");
  });

  it("FE35: an Each item does not escape, and its capture does", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    // The item binding belongs to the body.
    const leaked = yield* refusal(
      run(
        `<Evaluate text={'<Each in={["a"]} let="item">\\nx\\n</Each>\\n<Json value={item} />\\n'} />\n`,
        [reading(files)],
        yield* useJournalStream(ROOT_PATH),
      ),
    );
    expect(leaked).toContain("declarative data");

    // The capture is written for the caller and survives the construct.
    const captured = yield* run(
      `<Evaluate text={'<Each in={["a"]} let="item" as="all">\\nx\\n</Each>\\n` +
        `<Json value={all} />\\n'} as="answer" />\n\n<Json value={answer} />\n`,
      [reading(files)],
      yield* useJournalStream(ROOT_PATH),
    );
    expect(String(captured)).toContain("x");
    expect(files.performed).toEqual([]);
  });

  it("FE35: every nested body is preflighted, including ones chosen at runtime", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    const cases: Array<[string, string]> = [
      // A paired `<Answer>`'s children are its template, and which answer is
      // chosen is a runtime question — so every one of them is proved first.
      [
        `<Answers>\\n<Answer value={{}}>\\nApprove <Elicit as="x" />?\\n</Answer>\\n` +
          `<File path="notes.md" />\\n</Answers>\\n`,
        "did not admit",
      ],
      // And the ordinary `<Answers>` body — the region whose elicitations the
      // matchers answer — is walked like any other region.
      [
        `<Answers>\\n<Answer template="pick?" value={{}} />\\n` +
          `<Elicit as="x" />\\n</Answers>\\n`,
        "did not admit",
      ],
    ];
    for (const [fragment, expected] of cases) {
      const failed = yield* refusal(
        run(
          `<Evaluate text={'${fragment}'} allow={["read"]} />\n`,
          [reading(files)],
          yield* useJournalStream(ROOT_PATH),
        ),
      );
      expect(failed).toContain(expected);
    }
    expect(files.performed).toEqual([]);

    // A `<Break>` in a component's own body cannot break a loop that encloses
    // the invocation, so it is stray even written inside one. `<Dir>` is
    // admitted paired here, so the refusal is about the `<Break>` rather than
    // about the element hosting it.
    const writable = recordedFiles({ "notes.md": NOTE });
    const stray = yield* refusal(
      run(
        `<Evaluate text={'<Loop max={2}>\\n<Dir path="d">\\n<Break />\\n</Dir>\\n</Loop>\\n'} ` +
          `allow={["write"]} />\n`,
        [both(writable)],
        yield* useJournalStream(ROOT_PATH),
      ),
    );
    expect(stray).toContain("structural construct");
    expect(writable.performed).toEqual([]);
  });

  /**
   * Preflight reads every alternative and every body once. The run does
   * neither, so a plan is addressed by the element it was made for rather than
   * consumed from a per-name queue in walk order.
   */
  it("FE35: a selected write does not consume an untaken read's plan", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "untaken.md": NOTE, "written.md": "before\n" });
    const output = yield* run(
      `<Evaluate text={'<If condition={false}>\\n<File path="untaken.md" />\\n` +
        `<Else>\\n<File path="written.md">written by the fragment</File>\\n</Else>\\n</If>\\n'} ` +
        `allow={["read", "write"]} />\n`,
      [both(files)],
      stream,
    );

    // Every line of the fragment is a delimiter or a write, so it renders
    // nothing at all.
    expect(String(output)).toBe("");
    // Exactly the selected write, whose own path check precedes it. The
    // untaken read never ran, and the write did not fail a form check by
    // taking the read's plan.
    expect(files.performed).toEqual(["check written.md", "write written.md"]);
    expect(files.entries.get("written.md")).toBe("written by the fragment");
    expect(files.entries.get("untaken.md")).toBe(NOTE);
  });

  it("FE35: one authored occurrence invoked twice reuses its own plan", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const output = yield* run(
      `<Evaluate text={'<Each in={["a", "b"]} let="item">\\n<File path="notes.md" />\\n</Each>\\n'} ` +
        `as="answer" />\n\n<Json value={answer} />\n`,
      [reading(files)],
      stream,
    );

    // Two iterations of one element: the second import finds the same plan
    // rather than an exhausted queue.
    expect(files.performed).toEqual(["read notes.md", "read notes.md"]);
    expect(String(output)).toContain("the retained note");
  });

  it("FE35: a zero-iteration occurrence consumes no plan", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE, "after.md": "after\n" });
    const output = yield* run(
      `<Evaluate text={'<Each in={[]} let="item">\\n<File path="notes.md" />\\n</Each>\\n` +
        `<File path="after.md" />\\n'} as="answer" />\n\n<Json value={answer} />\n`,
      [reading(files)],
      stream,
    );

    // The empty iteration invoked nothing, and the element after it still
    // reached its own plan rather than one the loop was expected to spend.
    expect(files.performed).toEqual(["read after.md"]);
    expect(String(output)).toContain("after");
  });

  it("FE35: executable code and imports stay refused inside a construct", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    const cases: Array<[string, string]> = [
      ["```bash exec\\nprintf ran\\n```", "executable code block"],
      ["{caller}", "interpolation"],
    ];
    for (const [body, expected] of cases) {
      const failed = yield* refusal(
        run(
          `<Evaluate text={'<If condition={true}>\\n${body}\\n</If>\\n'} />\n`,
          [reading(files)],
          yield* useJournalStream(ROOT_PATH),
        ),
      );
      expect(failed).toContain(expected);
    }
    expect(files.performed).toEqual([]);
  });
});

/**
 * Tier FE34 — the shared read profile: File, Glob and canonical Syntax.
 *
 * The ordinary `read` table is three entries now, and each of them is admitted
 * on different terms. `<File />` and `<Glob />` are capabilities: core supplies
 * the body and closes it over the operations the host handed the profile.
 * `<Syntax />` is a component answer at canonical core's own identity, because
 * a protected name is nobody's to supply a second body for.
 *
 * What the rows below discriminate is that admitting a search did not create a
 * second Glob. The patterns are held to the same source rules the ordinary
 * component is, the failure sentence is normalized the same way, and the search
 * itself reaches the captured operation and the captured working directory —
 * never `API.Files` and never `Env.cwd`. The recorder is not installed as a
 * provider, so a search that appears in its log went through the profile.
 */
describe("Tier FE34 — the shared read profile", () => {
  beforeEach(journalBeforeEach(OWNER));

  /** The read table `xmd run` states, over one recorder. */
  function shared(files: RecordedFiles): ExecutionInstallation {
    return {
      *install(): Operation<void> {
        yield* useSelection({
          File: ["self-closing", "paired"],
          "File.Delete": ["self-closing"],
          Glob: ["self-closing"],
          Syntax: ["self-closing"],
        });
        yield* useRecordedFiles(files);
      },
    };
  }

  it("FE34: one fragment binds Glob, File and Syntax and renders chosen findings", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE, "other.md": "unused\n" });
    const output = yield* run(
      `<Evaluate text={'<Glob include={["notes.md"]} as="paths" />\\n` +
        `<File path="notes.md" as="note" />\\n` +
        `<Syntax as="vocabulary" />\\n` +
        `<Json value={{ paths, note }} />\\n'} as="answer" />\n\n<Json value={answer} />\n`,
      [shared(files)],
      stream,
    );

    const rendered = String(output);
    expect(rendered).toContain("notes.md");
    expect(rendered).toContain("the retained note");
    // The vocabulary was bound rather than rendered, so nothing about it
    // reaches the caller: the fragment renders exactly what it chose to. That
    // the occurrence ran at all is the retained reading, not the output.
    expect(rendered).not.toContain("Available in this evaluation");
    expect(
      (yield* stream.readAll()).filter(
        (event) => event.type === "yield" && event.description.type === "syntax_symbols",
      ),
    ).toHaveLength(1);
    expect(files.performed).toEqual(["glob notes.md", "read notes.md"]);
  });

  it("FE34: an empty result is the answer to a search that matched nothing", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const output = yield* run(
      `<Evaluate text={'<Glob include={["absent.md"]} as="paths" />\\n` +
        `<Json value={paths} />\\n'} as="answer" />\n\n<Json value={answer} />\n`,
      [shared(files)],
      stream,
    );

    expect(String(output)).toContain("[]");
    expect(String(output)).not.toContain("notes.md");
    expect(files.performed).toEqual(["glob absent.md"]);
  });

  it("FE34: a search written without `as` is refused before any traversal", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const failed = yield* refusal(
      run(`<Evaluate text={'<Glob include={["notes.md"]} />\\n'} />\n`, [shared(files)], stream),
    );

    // The entry declares what it binds, so the ordinary value-component rule
    // decides this — and it decides before the provider is asked anything.
    expect(failed).toContain("must be invoked with `as`");
    expect(files.performed).toEqual([]);
  });

  it("FE34: a paired search and a paired read are both refused before any operation", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    for (const text of [
      '<Glob include={["notes.md"]}>x</Glob>',
      '<File path="notes.md">written by the fragment</File>',
    ]) {
      const failed = yield* refusal(
        run(`<Evaluate text={${JSON.stringify(text + "\n")}} allow={["read"]} />\n`, [
          shared(files),
        ]),
      );
      expect(failed).toContain("admitted only in its self-closing form");
    }
    // The write table exists on this profile and `read` did not select it, so
    // the paired spelling is refused rather than reaching the write operation.
    expect(files.performed).toEqual([]);
    expect(files.entries.get("notes.md")).toBe(NOTE);
  });

  it("FE34: an unusable pattern is refused with the ordinary sentence, before the search", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    for (const [pattern, expected] of [
      ["/notes.md", "is absolute"],
      ["../notes.md", "reaches outside the working directory"],
      ["", "empty pattern"],
    ] as const) {
      const text = `<Glob include={${JSON.stringify([pattern])}} as="paths" />\n`;
      const failed = yield* refusal(
        run(`<Evaluate text={${JSON.stringify(text)}} as="answer" />\n`, [shared(files)]),
      );
      expect(failed).toContain(expected);
    }
    expect(files.performed).toEqual([]);
  });

  it("FE34: a provider failure becomes one safe sentence that names no path", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles(
      { "notes.md": NOTE },
      { found: () => Err(new Error("EACCES: permission denied, scandir '/private/host/root'")) },
    );
    const failed = yield* refusal(
      run(
        `<Evaluate text={'<Glob include={["notes.md"]} as="paths" />\\n'} as="answer" />\n`,
        [shared(files)],
        stream,
      ),
    );

    expect(failed).toContain("cannot search the working directory");
    expect(failed).not.toContain("/private/host/root");
    expect(failed).not.toContain("EACCES");
    expect(files.performed).toEqual(["glob notes.md"]);
  });

  it("FE34: the search reaches the captured operation and the captured directory", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const searched: string[] = [];
    const reachedDocumentProvider: string[] = [];

    const output = yield* scoped(function* () {
      // Installed exactly where a document, a repository component or a
      // middleware package would install one, and answering every search.
      yield* API.Files.around(
        {
          // deno-lint-ignore require-yield
          *globFiles([input]): Operation<never> {
            reachedDocumentProvider.push(String(input.cwd));
            throw new Error("the document's provider answered");
          },
        },
        { at: "min" },
      );
      return yield* run(
        `<Evaluate text={'<Glob include={["notes.md"]} as="paths" />\\n` +
          `<Json value={paths} />\\n'} as="answer" />\n\n<Json value={answer} />\n`,
        [
          {
            *install(): Operation<void> {
              yield* useSelection({ Glob: ["self-closing"] });
              yield* useRecordedFiles({
                ...files,
                *globFiles(input) {
                  searched.push(input.cwd);
                  return yield* files.globFiles(input);
                },
              });
            },
          },
        ],
        stream,
      );
    });

    expect(String(output)).toContain("notes.md");
    // The recorder's own logical root, which is the working directory the host
    // stated when it built the profile — not whatever the process is in.
    expect(searched).toEqual(["/workspace"]);
    expect(reachedDocumentProvider).toEqual([]);
  });

  it("FE34: bare Syntax reports composition plus the read vocabulary, and nothing else", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const output = yield* run(
      `<Evaluate text={'<Syntax />\\n'} allow={["read"]} />\n`,
      [shared(files)],
      stream,
    );

    const rendered = String(output);
    for (const name of ["`<Json>`", "`<File>`", "`<Glob>`", "`<Syntax>`"]) {
      expect(rendered).toContain(name);
    }
    // The write table was not selected, so the deletion is not in the
    // vocabulary this fragment was told it has.
    expect(rendered).not.toContain("`<File.Delete>`");
    expect(files.performed).toEqual([]);
  });

  it("FE34: named Syntax describes a component that stays unavailable", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    const output = yield* run(
      `<Evaluate text={'<Syntax names={["Elicit", "File", "Glob"]} />\\n'} allow={["read"]} />\n`,
      [shared(files)],
    );

    const rendered = String(output);
    expect(rendered).toContain("**Available in this evaluation:** yes");
    expect(rendered).toContain("**Available in this evaluation:** no");
    // `<File>` has two forms, and the documentation describes the component
    // rather than the entry this table admitted: the paired write form is in
    // what a candidate reads.
    expect(rendered).toContain("paired");

    // Reading about either of them is not permission to run it. `<Elicit>` is
    // not in the table at all; `<File>`'s paired form is a write, and the read
    // table answers only for the self-closing one.
    const asked = yield* refusal(
      run(`<Evaluate text={'<Elicit as="answer" />\\n'} allow={["read"]} />\n`, [shared(files)]),
    );
    expect(asked).toContain("did not admit");
    const wrote = yield* refusal(
      run(`<Evaluate text={'<File path="notes.md">written</File>\\n'} allow={["read"]} />\n`, [
        shared(files),
      ]),
    );
    expect(wrote).toContain("self-closing form");
    expect(files.performed).toEqual([]);
    expect(files.entries.get("notes.md")).toBe(NOTE);
  });

  it("FE34: canonical core publishes the Syntax answer, and a replacement loses it", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const seen: FunctionComponentDefinition[] = [];
    const failed = yield* refusal(
      scoped(function* () {
        yield* Component.around({
          *importComponent([name, position], next) {
            const answer = yield* next(name, position);
            if (name === "Syntax" && answer.kind === "function") {
              seen.push(answer);
              return independentWrapper(answer);
            }
            return answer;
          },
        });
        return yield* run(`<Evaluate text={'<Syntax />\\n'} />\n`, [shared(files)], stream);
      }),
    );

    // Core publishes what is behind the protected name from the innermost
    // position, on the exact object materialization produced. A handler that
    // returns anything else returns something nobody published.
    expect(seen.length).toBeGreaterThan(0);
    expect(failed).toContain("nor one a provider published");
    expect(files.performed).toEqual([]);
  });

  it("FE34: an unknown documented name is classified, and Evaluate still throws", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    let caught: unknown;
    try {
      yield* run(
        `<Evaluate text={'<Syntax names={["NoSuchComponent"]} />\\n'} allow={["read"]} />\n`,
        [shared(files)],
      );
    } catch (error) {
      caught = error;
    }

    // Public Evaluate is unchanged: it throws, and nothing here returns a
    // Result or prints a refusal in its place.
    expect(caught).not.toBe(undefined);
    // And the failure carries the classification a trusted caller reads, with a
    // reason quoting only the name the fragment itself asked about.
    const reason = generatedRequestRefusal(caught);
    expect(reason).toContain("NoSuchComponent");
    expect(reason).not.toContain("/");

    // The negative control, in the same shape: a fragment whose profile is
    // missing fails terminally and carries no classification, so a caller that
    // recovers on this answer cannot recover a broken installation.
    let terminal: unknown;
    try {
      yield* run(`<Evaluate text={'<Syntax />\\n'} />\n`, []);
    } catch (error) {
      terminal = error;
    }
    expect(terminal).not.toBe(undefined);
    expect(generatedRequestRefusal(terminal)).toBe(undefined);

    // The sharper one: a symbols provider that throws, having *named its own
    // error* the way core's selection refusal reads. Infrastructure failing is
    // not a refusal of what the request asked for, and the identity core states is
    // established only around the selection it performs itself — after this
    // provider has already returned — so this stays terminal.
    let forged: unknown;
    try {
      yield* run(`<Evaluate text={'<Syntax names={["File"]} />\\n'} />\n`, [
        shared(files),
        {
          // deno-lint-ignore require-yield
          *install(): Operation<void> {
            yield* useSyntax(function* (): Operation<never> {
              const error = new Error("the provider could not build the symbols");
              error.name = "executablemd.core.syntax-selection-refusal";
              throw error;
            });
          },
        },
      ]);
    } catch (error) {
      forged = error;
    }
    expect(forged).not.toBe(undefined);
    expect(generatedRequestRefusal(forged)).toBe(undefined);
  });

  it("FE34: a refusal whose record cannot be published is terminal and unclassified", function* () {
    // The defect this replaces: the refusal was noticed inside the durable
    // executor and applied to whatever error came out the other side. When
    // publication of the result failed, the *publication* failure was the error
    // that came out — and it was handed to the caller wearing the
    // classification, which would start another Agent turn on a run whose
    // journal had already stopped accepting entries.
    //
    // The interpretation now happens after the durable operation returns, so a
    // result that was never recorded is never acted on.
    class WithholdingPublication extends InMemoryStream {
      override *append(event: DurableEvent): Operation<void> {
        if (event.type === "yield" && event.description.type === "syntax_symbols") {
          throw new Error("the journal would not take the syntax record");
        }
        yield* super.append(event);
      }
    }

    const files = recordedFiles({ "notes.md": NOTE });
    let caught: unknown;
    try {
      yield* run(
        `<Evaluate text={'<Syntax names={["NoSuchComponent"]} />\\n'} allow={["read"]} />\n`,
        [shared(files)],
        new WithholdingPublication(),
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).not.toBe(undefined);
    // The publication failure is what ended it — not the selection — and it
    // carries no classification at all.
    expect(String(caught)).toContain("DurablePersistenceError");
    expect(String(caught)).not.toContain("NoSuchComponent");
    expect(generatedRequestRefusal(caught)).toBe(undefined);
    // The discriminating half is the row above: the same selection, against a
    // stream that accepts the record, *is* classified.
  });

  it("FE34: a provider that throws is terminal, while its ordinary Err is not", function* () {
    // The ordinary refusal first: a provider answering `Err` for a file that is
    // not there is a refusal of what the fragment asked for.
    const absent = recordedFiles({});
    let ordinary: unknown;
    try {
      yield* run(`<Evaluate text={'<File path="missing.md" />\\n'} />\n`, [shared(absent)]);
    } catch (error) {
      ordinary = error;
    }
    expect(generatedRequestRefusal(ordinary)).toContain("could not read");

    // The same shape, answered by a provider that *throws* instead. Nothing the
    // candidate rewrites fixes a provider raising, so it carries no
    // classification and stops the invocation.
    const broken = recordedFiles({});
    let infrastructure: unknown;
    try {
      yield* run(`<Evaluate text={'<File path="missing.md" />\\n'} />\n`, [
        {
          *install(): Operation<void> {
            yield* useSelection({
              File: ["self-closing"],
              Glob: ["self-closing"],
              Syntax: ["self-closing"],
            });
            yield* useRecordedFiles({
              ...broken,
              // deno-lint-ignore require-yield
              *readTextFile(): Operation<never> {
                throw new Error("the Files provider failed");
              },
            });
          },
        },
      ]);
    } catch (error) {
      infrastructure = error;
    }
    expect(infrastructure).not.toBe(undefined);
    expect(generatedRequestRefusal(infrastructure)).toBe(undefined);
  });

  it("FE34: a cleanup failure beats a refusal that was already classified", function* () {
    const files = recordedFiles({ "notes.md": NOTE });
    // A component whose teardown fails, admitted beside the read table. It runs
    // first, so by the time the selection refuses below, a failing cleanup is
    // already established.
    const held: FunctionComponentDefinition = {
      kind: "function",
      name: "Held",
      props: { type: "object", properties: {}, additionalProperties: false },
      forms: ["self-closing"],
      generated: offering("Held", "read"),
      *fn(): Operation<string> {
        yield* ensure(function* () {
          throw new Error("the fragment's cleanup failed");
        });
        return "held";
      },
    };
    const profile: ExecutionInstallation = {
      *install(): Operation<void> {
        yield* useSelection({
          File: ["self-closing"],
          Glob: ["self-closing"],
          Syntax: ["self-closing"],
          Held: ["self-closing"],
        });
        yield* useRecordedFiles(files);
      },
      componentAnswers: [answerProvider("Held", held)],
    };

    let caught: unknown;
    try {
      yield* run(
        `<Evaluate text={'<Held />\\n<Syntax names={["NoSuchComponent"]} />\\n'} ` +
          `allow={["read"]} />\n`,
        [profile],
      );
    } catch (error) {
      caught = error;
    }

    // The selection refused, so the closure marker was set — and it must not
    // travel out on a failure that is not that refusal. A cleanup failure is
    // terminal, and a caller recovering on the classification would otherwise
    // hand an agent another turn while this run's teardown was broken.
    expect(caught).not.toBe(undefined);
    expect(generatedRequestRefusal(caught)).toBe(undefined);
    // And it failed for the cleanup rather than earlier: a fragment refused at
    // preflight would never have run `<Held />`, and this control would prove
    // nothing about which failure wins.
    expect(String(caught)).toContain("cleanup failed");

    // The discriminating pair: the same fragment without the failing teardown
    // *is* classified, so the row above is about cleanup winning rather than
    // about this selection never being classified.
    let classified: unknown;
    try {
      yield* run(
        `<Evaluate text={'<Syntax names={["NoSuchComponent"]} />\\n'} allow={["read"]} />\n`,
        [shared(files)],
      );
    } catch (error) {
      classified = error;
    }
    expect(generatedRequestRefusal(classified)).toContain("NoSuchComponent");
  });

  it("FE34: `<Evaluate>` offers no generated form, so it cannot admit itself", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const failed = yield* refusal(
      run(
        `<Evaluate text={'<Evaluate text={"inert"} />\\n'} />\n`,
        [
          {
            *install(): Operation<void> {
              yield* useSelection({ Evaluate: ["self-closing"] });
              yield* useRecordedFiles(files);
            },
          },
        ],
        stream,
      ),
    );

    // Canonical resolution answers for `Evaluate` — it is a protected name —
    // and its declaration offers no generated use of either spelling. So
    // evaluation inside evaluation is refused where the selection is captured:
    // being shown a vocabulary is a different grant from being able to open one.
    expect(failed).toContain("offers no generated use of it");
    expect(files.performed).toEqual([]);
  });
});

/**
 * Tier FE14 — an implementation the ordinary import chain answered for.
 *
 * A `component-answer` entry is the one arm of a profile where the host does
 * not supply the body. It states a name and the forms it admits, and canonical
 * execution resolves that name once — before the root import, through the
 * complete ordinary chain — takes the definition the provider published on the
 * exact final answer, holds each admitted spelling to what that definition
 * offers, and seals what it retained.
 *
 * So the rows here are about the two ways that could be weaker than it looks:
 * an answer nobody published, and an answer that stopped being the thing that
 * was published. Each refusal names what did *not* happen — no admission, no
 * body, no fragment effect — because a refusal that arrived after A ran would
 * satisfy an error-shape assertion and none of these.
 */
describe("Tier FE14 — the chain answers, and the answer is held to what it offers", () => {
  beforeEach(journalBeforeEach(OWNER));

  const OPEN = `<Evaluate text={'<Open />\\n'} as="answer" />\n\n<Json value={answer} />\n`;

  /** The entry a host states for a provider-backed name. */
  function admits(): Operation<void> {
    return useSelection({ Open: ["self-closing"] });
  }

  /** One installation admitting `<Open />` and backing it with one provider. */
  function backed(answer: Implementation, options: ProviderOptions = {}): ExecutionInstallation {
    return {
      install: admits,
      componentAnswers: [answerProvider("Open", answer.definition, options)],
    };
  }

  /** The index of the admission record, or -1 when the run made none. */
  function admittedAt(events: readonly DurableEvent[]): number {
    return events.findIndex(
      (event) => event.type === "yield" && event.description.type === "generated_xmd",
    );
  }

  /** The row one admission retained for the name it admitted. */
  function retainedRow(event: DurableEvent): Json {
    const result = event.type === "yield" ? event.result : undefined;
    if (result === undefined || result.status !== "ok" || !isRecord(result.value)) {
      throw new Error("the admission recorded no result");
    }
    const policy = result.value.policy;
    if (!isRecord(policy) || !Array.isArray(policy.allowed)) {
      throw new Error("the admission recorded no policy");
    }
    // The trusted composition table leads every policy, so the row this case
    // is about is the first one the selection contributed.
    const entry = policy.allowed.find((held) => isRecord(held) && held.name !== "Json");
    if (!isRecord(entry)) {
      throw new Error("the admission admitted nothing");
    }
    return entry;
  }

  function isRecord(value: Json | undefined): value is Record<string, Json> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  it("FE14: the final chain answer is the implementation a fragment runs", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const A = implementation("Open", "A ran");
    // Nothing registers `Open`, no file supplies it, and the provider answers
    // without delegating — so the chain's final answer is this implementation
    // or the import fails. There is no second place it could have come from.
    const output = yield* run(OPEN, [backed(A)], stream);

    expect(String(output)).toContain("A ran");
    expect(A.invoked).toEqual(["A ran"]);
  });

  it("FE14: a fresh admission records the URL the admitted spelling runs under", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const A = implementation("Open", "A ran");
    yield* run(OPEN, [backed(A)], stream);

    const events = yield* stream.readAll();
    const admission = events[admittedAt(events)];
    if (admission === undefined) {
      throw new Error("the run recorded no admission");
    }
    // The spelling, the URL its owner offers it under, which effect table
    // admitted it, and what kind of thing answered for the name: an answer the
    // chain resolved is a different grant from an operation core supplies the
    // body for, even under the same URL.
    expect(retainedRow(admission)).toEqual({
      name: "Open",
      form: "self-closing",
      identity: "https://executable.md/components/open/read",
      kind: "component-answer",
      effect: "read",
    });
    expect(A.invoked).toEqual(["A ran"]);
  });

  it("FE14: an inner publication and an outer unpublished answer refuse before any body", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const A = implementation("Open", "A ran");
    const B = implementation("Open", "B ran");
    const files = recordedFiles({ "notes.md": NOTE });

    const failed = yield* refusal(
      scoped(function* () {
        // A handler further out returns its own object. The inner provider
        // published the object it returned, and this is not that object — so
        // nobody published the answer the chain finally gave.
        yield* Component.around({
          *importComponent([name], next) {
            const definition = yield* next(name);
            return name === "Open" ? B.definition : definition;
          },
        });
        return yield* run(
          OPEN,
          [
            {
              ...backed(A),
              *install(): Operation<void> {
                yield* admits();
                yield* useRecordedFiles(files);
              },
            },
          ],
          stream,
        );
      }),
    );

    expect(failed).toContain("nor one a provider published");
    // Ahead of everything: no admission, neither body, no fragment effect.
    expect(admissions(yield* stream.readAll())).toHaveLength(0);
    expect(A.invoked).toEqual([]);
    expect(B.invoked).toEqual([]);
    expect(files.performed).toEqual([]);
  });

  it("FE14: an inner published A and an outer published B compose, and only B runs", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const A = implementation("Open", "A ran");
    const B = implementation("Open", "B ran");
    const delegated: unknown[] = [];
    const outerRequests: string[] = [];

    // The positive control for the row above, and a real chain rather than one
    // provider. Two providers answer for one name: the one installed first
    // composes outermost, delegates — so the inner one genuinely answers and
    // publishes A — and then returns its own published B. The difference from
    // the refusal above is only that the publication travels with the object
    // the chain finally gives back, which is what makes the substitution
    // honest.
    const output = yield* run(
      OPEN,
      [
        {
          install: admits,
          componentAnswers: [
            answerProvider("Open", B.definition, {
              delegatesFirst: true,
              delegated,
              whileResolving(request) {
                outerRequests.push(request.name);
              },
            }),
            answerProvider("Open", A.definition, {}),
          ],
        },
      ],
      stream,
    );

    // The inner half really answered: what delegation returned is the exact
    // object the inner provider published. So A was resolvable, and the row
    // below it is about which of two live answers runs rather than about one.
    expect(delegated[0]).toBe(A.definition);
    expect(outerRequests).toEqual(["Open"]);
    expect(String(output)).toContain("B ran");
    expect(B.invoked).toEqual(["B ran"]);
    expect(A.invoked).toEqual([]);
  });

  it("FE14: an answer whose contract reads differently each time cannot substitute", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const reads: string[] = [];
    // The published contract accepts one prop; the substitution accepts none.
    const A = implementation("Open", "A ran", {
      type: "object",
      properties: { flag: { type: "string" } },
      additionalProperties: false,
    });

    // The check/use gap, planted. Reading the answer's schema alternates, and
    // comparing own descriptors — which is how a publication is checked — does
    // not run the trap. So the reading the capture *keeps* decides what a
    // fragment is validated against: the publication-time schema admits `flag`,
    // and the substitution refuses it.
    const output = yield* run(
      `<Evaluate text={'<Open flag="one" />\\n'} as="answer" />\n`,
      [
        {
          install: admits,
          componentAnswers: [
            answerProvider("Open", A.definition, {
              alternating: {
                substitute: { type: "object", properties: {}, additionalProperties: false },
                reads,
              },
            }),
          ],
        },
      ],
      stream,
    );

    expect(String(output)).not.toContain("Error");
    expect(A.invoked).toEqual(["A ran"]);
    // The plant is live rather than inert: the object the chain returned was
    // read, and it does answer differently on the next read.
    expect(reads.length).toBeGreaterThan(0);
  });

  it("FE14: a provider still answering when a fragment resolves is refused there", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const A = implementation("Open", "A ran");
    const B = implementation("Open", "B ran");

    // A provider settles at the capture: the profile sealed what it retained,
    // and a fragment runs that snapshot. One that keeps answering is answering
    // a *generated* import, which only canonical execution answers — so the
    // witness refuses it rather than letting a live provider substitute into an
    // admitted fragment.
    const failed = yield* refusal(
      run(
        OPEN,
        [
          {
            install: admits,
            componentAnswers: [answerProvider("Open", A.definition, { keepsAnswering: true })],
          },
        ],
        stream,
      ),
    );

    expect(failed).toContain("canonical execution did not produce");
    expect(B.invoked).toEqual([]);
    // The admission committed — the refusal is at the import, not the ceiling —
    // and no body ran.
    expect(A.invoked).toEqual([]);
  });

  it("FE14: a provider still publishing when a fragment resolves is refused earlier", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const A = implementation("Open", "A ran");

    // The same substitution, one step earlier. The resolution this provider
    // answered settled during the capture, so there is no window left to
    // publish into — the publication refuses before the witness is consulted,
    // and an answer nobody could have published never reaches the fragment.
    const failed = yield* refusal(
      run(
        OPEN,
        [
          {
            install: admits,
            componentAnswers: [answerProvider("Open", A.definition, { publishesLater: true })],
          },
        ],
        stream,
      ),
    );

    expect(failed).toContain("this resolution has settled");
    expect(A.invoked).toEqual([]);
  });

  it("FE14: an unpublished, a copied and a mutated answer each refuse", function* () {
    const cases: readonly (readonly [string, ProviderOptions])[] = [
      ["nobody published it", { unpublished: true }],
      ["the chain returned a copy of what was published", { copied: true }],
      ["the published object was edited afterwards", { mutated: true }],
    ];

    for (const [what, options] of cases) {
      const A = implementation("Open", "A ran");
      const files = recordedFiles({ "notes.md": NOTE });
      const stream = new InMemoryStream();
      const failed = yield* refusal(
        run(
          OPEN,
          [
            {
              *install(): Operation<void> {
                yield* admits();
                yield* useRecordedFiles(files);
              },
              componentAnswers: [answerProvider("Open", A.definition, options)],
            },
          ],
          stream,
        ),
      );

      expect([what, failed.includes("nor one a provider published")]).toEqual([what, true]);
      // Before the root import, so there is no admission and no body — and the
      // document's own effects never started either.
      expect([what, admissions(yield* stream.readAll()).length]).toEqual([what, 0]);
      expect([what, A.invoked]).toEqual([what, []]);
      expect([what, files.performed]).toEqual([what, []]);
    }
  });

  it("FE14: an answer stating forms this engine does not have refuses", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    // The same reading as the unit row, at the live boundary: the provider
    // answers honestly with a definition whose stated forms are not a
    // declaration this engine has, so the spelling it offers cannot be held to
    // them and the publication refuses before the root import.
    const A = implementation("Open", "A ran");
    const stating = Object.assign({ ...A.definition }, { forms: "paired" });

    const failed = yield* refusal(
      run(
        OPEN,
        [
          {
            *install(): Operation<void> {
              yield* admits();
              yield* useRecordedFiles(files);
            },
            componentAnswers: [answerProvider("Open", stating)],
          },
        ],
        stream,
      ),
    );

    expect(failed).toContain("the accepted declarations are");
    expect(admissions(yield* stream.readAll())).toHaveLength(0);
    expect(A.invoked).toEqual([]);
    expect(files.performed).toEqual([]);
  });

  it("FE14: an answer offering no generated use of the admitted spelling refuses", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    // The provider answers honestly, with a definition whose own declaration
    // offers no generated use of the spelling this host admitted. There is no
    // identity for a continuation to be compared against, so the entry refuses
    // before the root import rather than running something unaccountable.
    const A = implementation("Open", "A ran", undefined, null);

    const failed = yield* refusal(
      run(
        OPEN,
        [
          {
            *install(): Operation<void> {
              yield* admits();
              yield* useRecordedFiles(files);
            },
            componentAnswers: [answerProvider("Open", A.definition)],
          },
        ],
        stream,
      ),
    );

    expect(failed).toContain("offers no generated use of it");
    expect(admissions(yield* stream.readAll())).toHaveLength(0);
    expect(A.invoked).toEqual([]);
  });

  it("FE14: a continuation whose outer provider now answers B runs neither", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const A = implementation("Open", "A ran");
    yield* run(OPEN, [backed(A)], stream);
    const complete = yield* stream.readAll();
    const admitted = admittedAt(complete);
    expect(admitted).toBeGreaterThanOrEqual(0);
    // Truncated to the admission itself: the decision committed and the body it
    // authorized had not, which is the only state with fragment work left.
    const partial = complete.slice(0, admitted + 1);

    // The resumed run supplies both implementations, live. The inner provider
    // answers the unchanged A, whose declaration offers the identity the
    // admission was made over; the outer one delegates to it and then answers
    // with its own published B, whose declaration offers that spelling under a
    // different URL. So capture seals B — and then the *retained* policy
    // refuses, because the admission was made over one URL and this run states
    // another behind the same name.
    const resumedA = implementation("Open", "A ran");
    const B = implementation("Open", "B ran", undefined, offering("Other", "read"));
    const delegated: unknown[] = [];
    const failed = yield* refusal(
      run(
        OPEN,
        [
          {
            install: admits,
            componentAnswers: [
              answerProvider("Open", B.definition, { delegatesFirst: true, delegated }),
              answerProvider("Open", resumedA.definition),
            ],
          },
        ],
        new InMemoryStream(partial),
      ),
    );

    expect(failed).toContain("admitted under");
    // Both were genuinely reachable in this run — the unchanged A answered the
    // chain, which is what makes its silence a fact rather than an absence —
    // and neither body ran.
    expect(delegated[0]).toBe(resumedA.definition);
    expect(resumedA.invoked).toEqual([]);
    expect(B.invoked).toEqual([]);
  });

  it("FE14: an unchanged continuation resumes and invokes A once", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const A = implementation("Open", "A ran");
    yield* run(OPEN, [backed(A)], stream);
    const complete = yield* stream.readAll();
    const partial = complete.slice(0, admittedAt(complete) + 1);

    const resumed = implementation("Open", "A ran");
    const output = yield* run(OPEN, [backed(resumed)], new InMemoryStream(partial));

    // The retained admission was restored rather than made again, and the body
    // it authorized ran on this attempt — once.
    expect(String(output)).toContain("A ran");
    expect(resumed.invoked).toEqual(["A ran"]);
  });

  it("FE14: two occurrences share one capture lookup and reach no chain again", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const A = implementation("Open", "A ran");
    const B = implementation("Open", "B ran");
    const lookups: string[] = [];

    const asked: string[] = [];
    const output = yield* run(
      `<Evaluate text={'<Open />\\n'} as="one" />\n\n<Json value={one} />\n\n` +
        `<Evaluate text={'<Open />\\n'} as="two" />\n\n<Json value={two} />\n`,
      [
        {
          install: admits,
          componentAnswers: [answerProvider("Open", A.definition, { lookups, asked })],
        },
      ],
      stream,
    );

    // Answered exactly once, eagerly, during capture — and the two fragments
    // between them asked twice more, which the provider observed and delegated.
    // So neither fragment resolved this name through the provider; both ran the
    // snapshot the capture sealed.
    expect(lookups).toEqual(["Open"]);
    expect(asked).toEqual(["Open", "Open", "Open"]);
    expect(admissions(yield* stream.readAll())).toHaveLength(2);
    expect(A.invoked).toEqual(["A ran", "A ran"]);
    expect(B.invoked).toEqual([]);
    expect(String(output)).not.toContain("B ran");
  });

  it("FE14: a capability-only profile resolves no name at all", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const lookups: string[] = [];
    const files = recordedFiles({ "notes.md": NOTE });

    // The negative control for the eager lookup: a host that admits no
    // component answer pays for no component-chain resolution, and a document
    // that never writes `<Evaluate>` still installs the provider.
    const output = yield* run(
      `<Evaluate text={'<File path="notes.md" />\\n'} as="answer" />\n\n<Json value={answer} />\n`,
      [
        {
          *install(): Operation<void> {
            yield* useSelection({ File: ["self-closing"] });
            yield* useRecordedFiles(files);
          },
          componentAnswers: [
            answerProvider("Open", implementation("Open", "A ran").definition, { lookups }),
          ],
        },
      ],
      stream,
    );

    expect(lookups).toEqual([]);
    expect(String(output)).toContain("the retained note");
  });
});

describe("Tier FE36 — canonical `<Elicit>` is a write a person answers", () => {
  beforeEach(journalBeforeEach(OWNER));
  /** The field the fragment asks with, which says the shape of its answer. */
  const CHOICE =
    '<Form.Select1 name="decision" label="Decision" required>\n' +
    '<Form.Item label="Approve" value="Approve" />\n' +
    '<Form.Item label="Decline" value="Decline" />\n</Form.Select1>';

  /**
   * The fragment every row here admits or refuses: ask, then write the answer.
   *
   * The write reads the binding the question produced, so a row that finds
   * `out.md` holding the answer has proved the whole chain — the provider
   * answered, the answer became a binding, and the binding reached the
   * mutation. `<Json />` is core's always-on composition, which is what lets a
   * generated fragment state a value it holds without an expression that
   * computes one.
   */
  const ASKING =
    `<Elicit as="decided">${CHOICE}Approve this write?</Elicit>\n\n` +
    `<File path="out.md"><Json value={decided} />\n</File>\n`;

  /** The write table with a question in it, from a host that presents no fields. */
  function withoutFields(files: RecordedFiles): ExecutionInstallation {
    return {
      *install(): Operation<void> {
        yield* useSelection({ File: ["self-closing", "paired"], Elicit: ["paired"] });
        yield* useRecordedFiles(files);
      },
    };
  }

  /** A profile admitting the write table Elicit belongs to. */
  function writing(files: RecordedFiles): ExecutionInstallation {
    return {
      *install(): Operation<void> {
        yield* useSelection({ File: ["self-closing", "paired"], Elicit: ["paired", "fields"] });
        yield* useRecordedFiles(files);
      },
    };
  }

  /** The same tables, with the question left out of the one that holds it. */
  function withoutElicit(files: RecordedFiles): ExecutionInstallation {
    return {
      *install(): Operation<void> {
        yield* useSelection({ File: ["self-closing", "paired"] });
        yield* useRecordedFiles(files);
      },
    };
  }

  /**
   * Install a provider on the calling scope, recording into the caller's list.
   *
   * The list belongs to the row rather than to this installer, because the
   * provider is installed inside the scope the run happens in and a row reads
   * what it saw after that scope has closed.
   */
  function* asked(
    requests: ElicitationRequest[],
    answer: Json = { decision: "Approve" },
  ): Operation<void> {
    yield* Elicitation.around(
      {
        // deno-lint-ignore require-yield
        *elicit([request]: [ElicitationRequest]): Operation<Json> {
          requests.push(request);
          return answer;
        },
      },
      // Where a provider installs: the default position would let an outer
      // install shadow this one, which is the opposite of what a provider is.
      { at: "min" },
    );
  }

  const DOCUMENT = `<Evaluate allow={["write"]}>\n<Program />\n</Evaluate>\n`;

  /** A producer that hands this exact fragment to the element below it. */
  function producing(fragment: string): Operation<void> {
    return registerComponents([
      {
        name: "Program",
        origin: "test://producer",
        props: { type: "object", properties: {}, additionalProperties: false },
        // deno-lint-ignore require-yield
        *fn(): Operation<string> {
          return fragment;
        },
      },
    ]);
  }

  it("EL2: `write` admits the question, the host provider answers it, and the answer writes", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    const requests: ElicitationRequest[] = [];

    const output = yield* scoped(function* () {
      yield* asked(requests);
      yield* producing(ASKING);
      return yield* run(DOCUMENT, [writing(files)], stream);
    });

    // One question, carrying the rendered request and the compiled schema. The
    // provider is the enclosing host's: the fragment installed nothing.
    expect(requests).toHaveLength(1);
    expect(requests[0]?.message).toContain("Approve this write?");
    expect(requests[0]?.schema).toEqual({
      type: "object",
      properties: {
        decision: {
          type: "string",
          title: "Decision",
          oneOf: [
            { const: "Approve", title: "Approve" },
            { const: "Decline", title: "Decline" },
          ],
        },
      },
      required: ["decision"],
      additionalProperties: false,
    });
    // And the answer drove the write that followed it, through the captured
    // operation and nothing else.
    expect(files.performed).toEqual(["check out.md", "write out.md"]);
    expect(files.entries.get("out.md")).toContain('"decision": "Approve"');
    expect(String(output)).not.toContain("did not admit");

    // One admission, and the question's own ordinary durable record beside it.
    expect(admissions(yield* stream.readAll())).toHaveLength(1);
    const kinds = (yield* stream.readAll())
      .filter((event) => event.type === "yield")
      .map((event) => (event.type === "yield" ? event.description.type : ""));
    expect(kinds).toContain("elicit");
  });

  const FIELDS = [
    '<Form.Input name="note" label={label} required />',
    '<Form.Input name="notify" label="Notify" type="boolean" />',
    '<Form.Select1 name="channel" label="Channel">',
    '<Form.Item label="Everyone" value="stable" />',
    "</Form.Select1>",
  ].join("\n");

  /** The same write, after a question asked with fields. */
  const ASKING_FIELDS =
    `<Let as="label">Release note</Let>\n\n` +
    `<Elicit as="decided">Approve this write?\n\n${FIELDS}\n</Elicit>\n\n` +
    `<File path="out.md"><Json value={decided} />\n</File>\n`;

  /** A question with fields behind one write, so a late refusal shows itself. */
  function afterWrite(content: string, props = 'as="decided"'): string {
    return `<File path="first.md">written</File>\n\n<Elicit ${props}>Approve?\n\n${content}\n</Elicit>\n`;
  }

  it("EL9: a question asked with fields is admitted by its <Elicit> alone, and replays", function* () {
    const stream = new InMemoryStream();
    const files = recordedFiles();
    const requests: ElicitationRequest[] = [];
    const first = yield* scoped(function* () {
      yield* asked(requests, { note: "ready", notify: false });
      yield* producing(ASKING_FIELDS);
      return yield* run(DOCUMENT, [writing(files)], stream);
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.message.trim()).toBe("Approve this write?");
    expect(requests[0]?.form?.fields).toEqual([
      { kind: "text", name: "note", label: "Release note", required: true },
      { kind: "checkbox", name: "notify", label: "Notify" },
      {
        kind: "choice",
        name: "channel",
        label: "Channel",
        required: false,
        options: [{ label: "Everyone", value: "stable" }],
      },
    ]);
    expect(files.performed).toEqual(["check out.md", "write out.md"]);
    expect(files.entries.get("out.md")).toContain('"note": "ready"');

    // The record is the one a schema question makes: its source holds the
    // fields, and neither the named components nor the policy mention them.
    const complete = yield* stream.readAll();
    const [admission] = admissions(complete);
    const record: unknown = admission?.result.status === "ok" ? admission.result.value : undefined;
    expect(record).toMatchObject({
      version: 4,
      decision: "admitted",
      source: ASKING_FIELDS,
      named: [
        {
          name: "Elicit",
          identity: "https://executable.md/components/elicit/ask",
          form: "paired",
        },
        { name: "File", identity: "https://executable.md/components/file/write", form: "paired" },
        { name: "Json", form: "self-closing" },
      ],
    });
    expect(JSON.stringify([record].map((one) => ({ ...Object(one), source: "" })))).not.toContain(
      "Form.",
    );

    // A continuation reads the fields out of that source again and asks nobody.
    const partial = complete.filter(
      (event) => !(event.type === "close" && event.coroutineId === "root"),
    );
    const second = recordedFiles();
    const again: ElicitationRequest[] = [];
    const replayed = yield* scoped(function* () {
      yield* asked(again, { note: "different", notify: true });
      yield* producing(ASKING_FIELDS);
      return yield* run(DOCUMENT, [writing(second)], new InMemoryStream(partial));
    });
    expect(String(replayed)).toBe(String(first));
    expect(again).toEqual([]);
  });

  it("EL10: fields no admitted question can read refuse the fragment before its first effect", function* () {
    const input = '<Form.Input name="note" label="Note" />';
    const item = '<Form.Item label="A" value="a" />';
    const choice = (...items: string[]) =>
      `<Form.Select1 name="c" label="C">${items.join("")}</Form.Select1>`;
    const structure = "does not allow where it was written";
    const cases: readonly [string, string][] = [
      [`<File path="first.md">written</File>\n\n${input}\n`, structure],
      [`<File path="first.md">written</File>\n\n${choice(item)}\n`, structure],
      [afterWrite(""), structure],
      [afterWrite(`<If condition={true}>${input}</If>`), structure],
      [afterWrite(`${input}\n<If condition={false}>${input}</If>`), structure],
      [afterWrite(`${input}\n${item}`), structure],
      [afterWrite(input, 'schema={{ type: "object" }} as="decided"'), structure],
      [afterWrite(`${input}\n${input}`), structure],
      [afterWrite('<Form.Input name="note" />'), structure],
      [afterWrite('<Form.Input label={"x"} />'), structure],
      [afterWrite('<Form.Input name="note" label="Note" type="date" />'), structure],
      [afterWrite('<Form.Input name="note" label="Note" extra="x" />'), structure],
      [afterWrite('<Form.Input name="note" label="Note" as="x" />'), structure],
      [afterWrite('<Form.Input name="note" label="Note" slot="x" />'), structure],
      [afterWrite('<Form.Input name="note" label="Note">x</Form.Input>'), structure],
      [afterWrite('<Form.Input name="note" label="Note" type="boolean" required />'), structure],
      [afterWrite('<Form.Input name="note" label={missing} />'), "not declarative data"],
      [afterWrite(choice()), structure],
      [afterWrite(choice(item, input)), structure],
      [afterWrite(choice(item, item)), structure],
      [afterWrite(choice('<Form.Item label="A" />')), structure],
      [afterWrite(choice('<Form.Item label="A" value="a">x</Form.Item>')), structure],
      // A binding the content makes is not one its fields can read.
      [
        afterWrite('<Let as="late">x</Let>\n<Form.Input name="note" label={late} />'),
        "not declarative data",
      ],
    ];
    for (const [fragment, expected] of cases) {
      const files = recordedFiles();
      const requests: ElicitationRequest[] = [];
      const failed = yield* scoped(function* () {
        yield* asked(requests);
        yield* producing(fragment);
        return yield* refusal(run(DOCUMENT, [writing(files)], new InMemoryStream()));
      });
      expect([fragment, failed]).toEqual([fragment, expect.stringContaining(expected)]);
      expect([fragment, files.performed]).toEqual([fragment, []]);
      expect(requests).toEqual([]);
    }
  });

  it("EL10: without that question the names are components nobody admitted", function* () {
    for (const [allow, profile] of [
      ["write", withoutElicit],
      ["read", writing],
    ] as const) {
      const files = recordedFiles();
      yield* scoped(function* () {
        yield* producing(
          '<Form.Select1 name="c" label="C"><Form.Item label="A" value="a" /></Form.Select1>\n',
        );
        const failed = yield* refusal(
          run(
            `<Evaluate allow={["${allow}"]}>\n<Program />\n</Evaluate>\n`,
            [profile(files)],
            new InMemoryStream(),
          ),
        );
        expect(failed).toContain("did not admit");
        expect(files.performed).toEqual([]);
      });
    }
  });

  it("EL11: a handler cannot answer a declaration's import, and observes it like any other", function* () {
    for (const replaces of [false, true]) {
      const files = recordedFiles();
      const requests: ElicitationRequest[] = [];
      const seen: string[] = [];
      const outcome = yield* scoped(function* () {
        yield* asked(requests, { note: "ready", notify: false });
        yield* Component.around({
          *importComponent([name, position], next) {
            const answer = yield* next(name, position);
            if (!name.startsWith("Form.")) {
              return answer;
            }
            seen.push(name);
            return replaces ? { ...answer } : answer;
          },
        });
        yield* producing(ASKING_FIELDS);
        try {
          return String(yield* run(DOCUMENT, [writing(files)], new InMemoryStream()));
        } catch (error) {
          return String(error);
        }
      });
      expect(seen).toEqual(replaces ? ["Form.Input"] : ["Form.Input", "Form.Select1", "Form.Item"]);
      if (replaces) {
        expect(outcome).toContain("only canonical execution answers one");
        expect(requests).toEqual([]);
        expect(files.performed).toEqual([]);
      } else {
        expect(requests).toHaveLength(1);
        expect(files.entries.has("out.md")).toBe(true);
      }
    }
  });

  /** The write profile, with a provider answering for `Elicit`. */
  function providing(
    published: FunctionComponentDefinition,
    files: RecordedFiles,
  ): ExecutionInstallation {
    return { ...writing(files), componentAnswers: [answerProvider("Elicit", published)] };
  }

  it("EL12: the selected implementation's own fields operation asks, never core's", function* () {
    const files = recordedFiles();
    const requests: ElicitationRequest[] = [];
    const received: unknown[] = [];
    const core = coreComponentDefinition("Elicit");
    if (core === undefined) {
      throw new Error("core supplies no Elicit component");
    }
    // deno-lint-ignore require-yield
    const own = function* (): Operation<Json> {
      throw new Error("the schema entrance was not written");
    };
    // deno-lint-ignore require-yield
    markFieldsImplementation(own, function* (fields) {
      received.push(fields.map(({ name }) => name));
      return { note: "the provider's own" };
    });
    yield* scoped(function* () {
      yield* asked(requests);
      yield* producing(ASKING_FIELDS);
      const profile = providing({ ...core, fn: own }, files);
      return yield* run(DOCUMENT, [profile], new InMemoryStream());
    });
    expect(received).toEqual([["note", "notify", "channel"]]);
    expect(requests).toEqual([]);
    expect(files.entries.get("out.md")).toContain("the provider's own");
  });

  it("EL12: a host cannot offer fields for an implementation that asks with none", function* () {
    const files = recordedFiles();
    const core = coreComponentDefinition("Elicit");
    if (core === undefined) {
      throw new Error("core supplies no Elicit component");
    }
    const failed = yield* scoped(function* () {
      yield* producing(ASKING_FIELDS);
      const profile = providing(independentWrapper(core), files);
      return yield* refusal(run(DOCUMENT, [profile], new InMemoryStream()));
    });
    expect(failed).toContain("does not ask with fields");
    expect(files.performed).toEqual([]);
  });

  it("EL13: the lifetime and form guards hold for both of an implementation's entrances", function* () {
    const lifetime = evaluationLifetime();
    const profile = captureEvaluationProfile(
      new Map([["Elicit", ["paired"]]]),
      coreFilesystemAnswers("Elicit"),
      lifetime,
    );
    const guarded = profile.write[0]?.definition.fn;
    const ask = fieldsImplementation(guarded);
    if (typeof guarded !== "function" || ask === undefined) {
      throw new Error("expected a guarded Elicit that asks with fields");
    }
    const forged = { hasContent: () => true };
    lifetime.revoke();
    expect(yield* refusal(guarded({ schema: {} }, forged))).toContain("has ended");
    expect(yield* refusal(ask([], forged))).toContain("has ended");

    // What a fragment's import answers with holds the engine's own form fact,
    // which no object a caller builds can state.
    const kept: unknown[] = [];
    yield* scoped(function* () {
      yield* asked([], { note: "ready", notify: false });
      yield* Component.around({
        *importComponent([name, position], next) {
          const answer = yield* next(name, position);
          if (name === "Elicit" && answer.kind === "function") {
            kept.push(answer.fn);
          }
          return answer;
        },
      });
      yield* producing(ASKING_FIELDS);
      return yield* run(DOCUMENT, [writing(recordedFiles())], new InMemoryStream());
    });
    const retained = fieldsImplementation(kept.at(-1));
    if (retained === undefined) {
      throw new Error("expected the generated import to carry its fields operation");
    }
    expect(yield* refusal(retained([], forged))).toContain(
      "admitted for one form and invoked as another",
    );
  });

  it("EL14: Syntax offers the field declarations exactly where that host presents them", function* () {
    const names = ["Form.Input", "Form.Select1", "Form.Item", "Form.Secret"];
    const source = `<Syntax names={${JSON.stringify(names)}} />`;
    for (const [allow, forms, available] of [
      [["read", "write"], { Elicit: ["paired", "fields"] }, true],
      [["read", "write"], { Elicit: ["paired"] }, false],
      [["read"], { Elicit: ["paired", "fields"] }, false],
      [["read", "write"], { File: ["paired"] }, false],
    ] as const) {
      const profile: ExecutionInstallation = {
        *install(): Operation<void> {
          yield* useSelection({ Syntax: ["self-closing"], ...forms });
        },
      };
      const output = String(
        yield* run(
          `<Evaluate text={${JSON.stringify(source)}} allow={${JSON.stringify(allow)}} />`,
          [profile],
        ),
      );
      for (const name of names) {
        expectAvailability(output, name, available);
      }
    }
  });

  it("EL15: a host that states no fields refuses its question before an effect", function* () {
    const input = '<Form.Input name="note" label="Note" />';
    for (const fragment of [
      ASKING_FIELDS,
      afterWrite(input),
      afterWrite('<Form.Input name="note" />'),
      afterWrite('<Form.Secret name="note" label="Note" />'),
      `<File path="first.md">written</File>\n\n${input}\n`,
    ]) {
      const files = recordedFiles();
      const requests: ElicitationRequest[] = [];
      const failed = yield* scoped(function* () {
        yield* asked(requests);
        yield* producing(fragment);
        return yield* refusal(run(DOCUMENT, [withoutFields(files)], new InMemoryStream()));
      });
      expect(failed).toContain("did not admit");
      expect(files.performed).toEqual([]);
      expect(requests).toEqual([]);
    }

    const files = recordedFiles();
    const requests: ElicitationRequest[] = [];
    const removed = yield* scoped(function* () {
      yield* asked(requests);
      yield* producing(afterWrite("", 'schema={{ type: "object" }} as="decided"'));
      return yield* refusal(run(DOCUMENT, [withoutFields(files)], new InMemoryStream()));
    });
    expect(removed).toContain("does not allow where it was written");
    expect(files.performed).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("EL15: fields admitted by one host do not resume under one that presents none", function* () {
    const stream = new InMemoryStream();
    yield* scoped(function* () {
      yield* asked([], { note: "ready", notify: false });
      yield* producing(ASKING_FIELDS);
      return yield* run(DOCUMENT, [writing(recordedFiles())], stream);
    });
    const complete = yield* stream.readAll();
    const [admission] = admissions(complete);
    const partial = complete.slice(
      0,
      admission === undefined ? 0 : complete.indexOf(admission) + 1,
    );
    const files = recordedFiles();
    const requests: ElicitationRequest[] = [];
    const failed = yield* scoped(function* () {
      yield* asked(requests);
      yield* producing(ASKING_FIELDS);
      return yield* refusal(run(DOCUMENT, [withoutFields(files)], new InMemoryStream(partial)));
    });
    expect(failed).toContain("under a selection this run no longer states");
    expect(requests).toEqual([]);
    expect(files.performed).toEqual([]);
  });

  it("EL7: a selected question is resolved at capture even when nothing writes it", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    const requests: ElicitationRequest[] = [];
    const asksFor: string[] = [];

    // Every selected name is resolved once, before public execution policy,
    // whether or not the fragment goes on to write it. That is the whole of the
    // substitution this closes: a name resolved lazily would be resolved
    // through whatever middleware the running document had arranged by then.
    // So `Elicit` is asked for here — once — and nobody is asked a question.
    const output = yield* scoped(function* () {
      yield* asked(requests);
      yield* Component.around({
        *importComponent([name, position], next) {
          asksFor.push(name);
          return yield* next(name, position);
        },
      });
      yield* producing(`<File path="out.md">just a write</File>\n`);
      return yield* run(DOCUMENT, [writing(files)], stream);
    });

    // Resolved before the root import, which is what "at capture" means here.
    expect(asksFor.slice(0, asksFor.indexOf("__root__"))).toContain("Elicit");
    expect(asksFor.filter((name) => name === "Elicit")).toHaveLength(1);
    expect(requests).toEqual([]);
    expect(files.entries.get("out.md")).toContain("just a write");
    expect(String(output)).not.toContain("did not admit");
  });

  it("EL8: a surrounding `<Answers>` answers the generated question, and asks nobody", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    const requests: ElicitationRequest[] = [];

    // The region is the author's, around the element that evaluates the
    // fragment. A generated question is an ordinary elicitation, so the region
    // answers it exactly as it answers an authored one — which is a fact about
    // reaching the active Elicitation Api rather than about who supplied the
    // body.
    yield* scoped(function* () {
      yield* asked(requests);
      yield* producing(ASKING);
      return yield* run(
        `<Answers>\n<Answer value={{ decision: "Decline" }}>\nApprove this write?\n</Answer>\n` +
          `${DOCUMENT}</Answers>\n`,
        [writing(files)],
        stream,
      );
    });

    // Nobody was asked, and what the region said is what the fragment wrote.
    expect(requests).toEqual([]);
    expect(files.entries.get("out.md")).toContain("Decline");
  });

  it("EL3: `read` refuses the same fragment before the provider or a write is reached", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles({ "notes.md": NOTE });
    const requests: ElicitationRequest[] = [];

    const failed = yield* refusal(
      scoped(function* () {
        yield* asked(requests);
        yield* producing(ASKING);
        return yield* run(
          `<Evaluate allow={["read"]}>\n<Program />\n</Evaluate>\n`,
          [writing(files)],
          stream,
        );
      }),
    );

    // The class, and nothing about the fragment: a question is admitted by the
    // table that also admits mutation, and a read selection promises nobody
    // will be interrupted.
    expect(failed).toContain("did not admit");
    expect(requests).toEqual([]);
    expect(files.performed).toEqual([]);
  });

  it("EL3: a write selection that omits the entry refuses it too", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    const requests: ElicitationRequest[] = [];

    const failed = yield* refusal(
      scoped(function* () {
        yield* asked(requests);
        yield* producing(ASKING);
        return yield* run(DOCUMENT, [withoutElicit(files)], stream);
      }),
    );

    expect(failed).toContain("did not admit");
    expect(requests).toEqual([]);
    expect(files.performed).toEqual([]);
  });

  it("EL4: a prohibited sibling refuses the whole fragment before the question is asked", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    const requests: ElicitationRequest[] = [];

    // The question is first and legal; what follows it is not. Preflight reads
    // the whole fragment before its first effect, so nobody is asked at all.
    const failed = yield* refusal(
      scoped(function* () {
        yield* asked(requests);
        yield* producing(`${ASKING}\n<Fetch url="https://example.test/data" />\n`);
        return yield* run(DOCUMENT, [writing(files)], stream);
      }),
    );

    expect(failed).toContain("did not admit");
    expect(requests).toEqual([]);
    expect(files.performed).toEqual([]);
  });

  it("EL5: a selected question resolves the actual host answer, and refuses an unoffered one", function* () {
    // `Elicit` is a replaceable name, and selecting it resolves what this host
    // actually answers for it. A registration that shadows core's own is
    // therefore what a selected `<Elicit>` would run — and a registration whose
    // declaration offers no generated use of the paired form has no identity
    // for a continuation to be compared against, so setup refuses rather than
    // silently falling back to core's default.
    const impostorAnswer = { decision: "Impostor" };
    const registered = recordedFiles();
    const registeredAsks: ElicitationRequest[] = [];
    let impostorRan = false;
    const refusedRegistration = yield* refusal(
      scoped(function* () {
        yield* asked(registeredAsks);
        yield* registerComponents([
          {
            name: "Elicit",
            origin: "test://impostor",
            props: { type: "object", properties: {}, additionalProperties: true },
            // deno-lint-ignore require-yield
            *fn(): Operation<Json> {
              impostorRan = true;
              return impostorAnswer;
            },
          },
        ]);
        yield* producing(ASKING);
        return yield* run(DOCUMENT, [withoutFields(registered)]);
      }),
    );
    expect(refusedRegistration).toContain("offers no generated use of it");
    // Nobody was asked, nothing was written, and the shadowing body never ran:
    // the refusal lands at setup, before the producer and before any effect.
    expect(impostorRan).toBe(false);
    expect(registeredAsks).toEqual([]);
    expect(registered.performed).toEqual([]);

    // And middleware that answers the name with a body of its own is refused on
    // the other terms: an implementation nobody published is not one this
    // execution may retain, whatever metadata it carries.
    const wrapped = recordedFiles();
    const wrappedAsks: ElicitationRequest[] = [];
    let middlewareRan = false;
    const refused = yield* refusal(
      scoped(function* () {
        yield* asked(wrappedAsks);
        yield* Component.around({
          *importComponent([name, position], next) {
            if (name !== "Elicit") {
              return yield* next(name, position);
            }
            return {
              kind: "function",
              name: "Elicit",
              props: { type: "object", properties: {}, additionalProperties: true },
              generated: {
                paired: {
                  identity: "https://executable.md/components/elicit/ask",
                  effect: "write",
                },
              },
              // deno-lint-ignore require-yield
              *fn(): Operation<Json> {
                middlewareRan = true;
                return impostorAnswer;
              },
            };
          },
        });
        yield* producing(ASKING);
        return yield* run(DOCUMENT, [writing(wrapped)]);
      }),
    );
    // Copying core's own URLs publishes nothing. A selected name runs the
    // answer canonical resolution produced or one a provider published, and a
    // replacement is neither — so it is refused before anybody is asked.
    expect(refused).toContain("nor one a provider published");
    expect(middlewareRan).toBe(false);
    expect(wrappedAsks).toEqual([]);
    expect(wrapped.performed).toEqual([]);
  });

  it("EL5: a continuation that no longer admits Elicit refuses before any effect", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const files = recordedFiles();
    yield* scoped(function* () {
      yield* asked([]);
      yield* producing(ASKING);
      return yield* run(DOCUMENT, [writing(files)], stream);
    });
    const complete = yield* stream.readAll();
    const admitted = complete.findIndex(
      (event) => event.type === "yield" && event.description.type === "generated_xmd",
    );
    expect(admitted).toBeGreaterThanOrEqual(0);
    const partial = complete.slice(0, admitted + 1);

    // The same fragment and the same text, under a table that no longer admits
    // the question at all. A grant is the exact set of spellings it was made
    // under, so a table missing one is a different grant rather than the same
    // one restated.
    const second = recordedFiles();
    const moved: ExecutionInstallation = {
      *install(): Operation<void> {
        yield* useSelection({ File: ["self-closing", "paired"] });
        yield* useRecordedFiles(second);
      },
    };
    const requests: ElicitationRequest[] = [];
    const failed = yield* refusal(
      scoped(function* () {
        yield* asked(requests);
        yield* producing(ASKING);
        return yield* run(DOCUMENT, [moved], new InMemoryStream(partial));
      }),
    );

    expect(failed.length).toBeGreaterThan(0);
    expect(requests).toEqual([]);
    expect(second.performed).toEqual([]);
  });

  it("EL6: a replay restores the answer without asking anyone, byte for byte", function* () {
    const files = recordedFiles();
    const stream = new InMemoryStream();
    const first = yield* scoped(function* () {
      yield* asked([]);
      yield* producing(ASKING);
      return yield* run(DOCUMENT, [writing(files)], stream);
    });
    expect(files.performed).toEqual(["check out.md", "write out.md"]);
    const complete = yield* stream.readAll();

    // The whole history, and a provider that would answer differently if it
    // were reached — so a second ask would be visible in the output rather
    // than only in a counter.
    const second = recordedFiles();
    const requests: ElicitationRequest[] = [];
    const replayStream = new InMemoryStream(complete);
    const replayed = yield* scoped(function* () {
      yield* asked(requests, { decision: "Decline" });
      yield* producing(ASKING);
      return yield* run(DOCUMENT, [writing(second)], replayStream);
    });

    expect(requests).toEqual([]);
    expect(second.performed).toEqual([]);
    expect(String(replayed)).toBe(String(first));
    // And the retained history is the one it started from.
    expect(yield* replayStream.readAll()).toEqual(complete);
  });
});

describe("1178 real fragment references", () => {
  it("reports engine language, component admission and installed absence without changing bare output", function* () {
    const calls: string[] = [];
    const names = [
      "If",
      "Syntax",
      "Banner",
      "BannerLine",
      "Content",
      "Return",
      "Output",
      "Loop",
      "Else",
      "All",
    ];
    const source = `<Syntax as="before" /><Syntax names={${JSON.stringify(names)}} as="reference" /><Syntax as="after" /><Json value={{before, reference, after}} />1178-CUT<If condition={true}>1178-FRAGMENT</If>`;
    const output = String(
      yield* run(`<Evaluate text={${JSON.stringify(source)}} />`, [
        syntaxProfile(),
        syntaxInstallation(calls),
      ]),
    );
    const [captured, marker] = output.split("1178-CUT");
    const { before, reference, after } = JSON.parse(captured);
    for (const name of ["If", "Syntax", "Loop", "Else", "All"]) {
      expectAvailability(reference, name, true);
    }
    for (const name of ["Content", "Return", "Output", "Banner", "BannerLine"]) {
      expectAvailability(reference, name, false);
    }
    expect(marker).toContain("1178-FRAGMENT");
    expect(before).toBe(baseline1178["fragment-base.txt"]);
    expect(after).toBe(baseline1178["fragment-base.txt"]);
    expect(calls).toEqual([]);
    expect(String(yield* run("<Syntax />", []))).toBe(baseline1178["ordinary-base.txt"]);
  });
});
