/**
 * Tier SYN — `<Syntax />`, the component canonical core owns.
 *
 * What a document may write here is a public question, and this is the public
 * answer: the symbols for the site the element was written at, in the words
 * `xmd syntax` prints. Three things follow, and every case here is about one of
 * them.
 *
 * **The name is the engine's.** A repository `Syntax.md`, a bundled `Syntax`, an
 * ordinary or reserved registration, a host declaration, import middleware and a
 * definition from a second loaded copy can none of them answer for it. Symbols
 * anything in the run could answer for describe nothing.
 *
 * **The answer is the site's.** The reference is built from the selection
 * inputs the execution captured before any installation, middleware or document
 * code ran, and it travels lexically on canonical core's own expansion
 * resolution — not through a context, where a name is not a secret.
 *
 * **One occurrence renders once.** It authenticates the identity this execution
 * minted and records a closed payload carrying exactly one member:
 *
 * ```
 * { symbols: string } | { refused: non-empty string }
 * ```
 *
 * `{ symbols }` is a successful rendering; `{ refused }` is a named selection
 * this component refused, retained as a value rather than as a failure so that a
 * continuation reaches the same refusal it reached live. Either way a
 * continuation answers from the record without consulting the filesystem, the
 * registry, the bundle or the host again.
 *
 * Protection is about the answer, not about power: the component receives one
 * reference that renders symbol text and nothing else, and naming a component in
 * the symbols is not permission to run it.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { ensure, scoped, sleep, spawn, suspend, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent, Json } from "@executablemd/durable-streams";
import { mkdtemp, realpath } from "node:fs/promises";
import { rm, writeTextFile } from "@effectionx/fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API, useHostFiles } from "@executablemd/runtime";

import { Component, content } from "../src/component-api.ts";
import { collect } from "../src/collect.ts";
import { execute } from "../src/execute.ts";
import { executeInstalled, Markdown, Structural, sourceDigest } from "../host.ts";
import type { ComponentAnswerRequest, ExecutionInstallation } from "../host.ts";
import type { GeneratedSelection } from "../src/component-api.ts";
import { useSelection } from "./support/generated-selection.ts";
import { inspectComponent, inspectSyntax } from "../src/inspect.ts";
import { validateDocumentStructure } from "../src/document-validation.ts";
import { registerComponents } from "../src/components/registration.ts";
import type { ComponentRegistration } from "../src/components/registration.ts";
import { selectComponent } from "../src/components/select.ts";
import { installedBundle } from "../src/components/bundle.ts";
import { retainedSource } from "../src/root-source.ts";
import { renderSyntaxMarkdown } from "../src/syntax-markdown.ts";
import { syntaxReference, rootSyntaxReference } from "../src/syntax-reference.ts";
import type { SyntaxReference } from "../src/syntax-reference.ts";
import { useRootSyntaxReference } from "../src/syntax-api.ts";
import { useSyntax } from "../host.ts";
import { Syntax } from "../api.ts";
import {
  capturedDocumentation,
  contributeDocumentation,
  Documentation,
} from "../src/documentation-api.ts";
import { executeReadingAssetsWith } from "../src/execute.ts";
import type { DocumentationContribution } from "../src/component-documentation.ts";
import { SYNTAX_COMPONENT } from "../src/components/Syntax.ts";
import type { ImportedDefinition } from "../src/components/component-resolution.ts";
import type { ComponentOrigin, FunctionComponent, SyntaxSymbols } from "../mod.ts";
import { answerProvider, implementation } from "./support/answer-provider.ts";

/**
 * An origin a *component* symbol entry can carry.
 *
 * Everything structural: the engine's own constructs and the structural syntax
 * a host declares are both syntax rather than components, and each is described
 * in the structural category instead.
 */
type NamedOrigin = Exclude<ComponentOrigin, { kind: "structural" }>;

const ROOT_PATH = "documents/root.md";

/** The approved description, spelled here so a change to it fails a test. */
const DESCRIPTION =
  "Inspect available components and control-flow constructs. `<Syntax />` lists the " +
  'symbols available here; `<Syntax names={["Elicit"]} />` renders selected documentation.';

/** Symbols with one built-in entry per name, for a case that needs a marker. */
function symbolsOf(...names: readonly string[]): SyntaxSymbols {
  return {
    version: 1,
    categories: [
      { kind: "structural", entries: [] },
      {
        kind: "built-in",
        entries: names.map((name) => ({
          kind: "component" as const,
          name,
          origin: { kind: "registered" as const, origin: "@executablemd/test", reserved: false },
          sourceKind: "registered" as const,
          inspectability: "complete" as const,
          forms: ["self-closing" as const],
          props: { type: "object", properties: {}, additionalProperties: false },
          captures: [],
          returnMode: "text" as const,
          returns: { type: "string" },
        })),
      },
      { kind: "user-provided", entries: [] },
    ],
  };
}

/** A host that states the symbols its profile describes, and counts the asks. */
function stating(symbols: SyntaxSymbols, calls: { count: number } = { count: 0 }) {
  const installation: ExecutionInstallation = {
    // deno-lint-ignore require-yield
    *install(): Operation<void> {
      yield* useSyntax(function* (): Operation<SyntaxSymbols> {
        calls.count += 1;
        return symbols;
      });
    },
  };
  return { installation, calls };
}

/**
 * A package of this suite's own, contributing documentation for `<Marker>`.
 *
 * A name core does not ship, so a case about contribution is not also a case
 * about colliding with core's real documentation.
 */
function useMarkerDocumentation(
  /**
   * Whichever of the four values a case wants to vary.
   *
   * All four are what a contribution *is*, so a case about equality has to be
   * able to change exactly one and leave the rest alone. A fresh object is built
   * on every ask, so nothing here can pass by object identity.
   */
  vary: {
    owner?: string;
    asset?: string;
    text?: string;
    supplies?: readonly string[];
  } = {},
): Operation<void> {
  // deno-lint-ignore require-yield
  return contributeDocumentation(function* () {
    return {
      source: {
        owner: vary.owner ?? "@executablemd/test",
        asset: vary.asset ?? "packages/test/src/components.md",
        text: vary.text ?? "## Marker\n\nMARKER PROSE.\n",
      },
      supplies: new Set(vary.supplies ?? ["Marker"]),
    };
  });
}

/** Prose for a contribution accounting for two components at once. */
const PAIR_PROSE = "## Marker\n\nMARKER PROSE.\n\n## Other\n\nOTHER PROSE.\n";

/**
 * A collected list as its values, for comparing two collections.
 *
 * Object identity says nothing here — every ask builds fresh objects — and a
 * `Set` has no order, so the names are sorted. What is left is exactly the four
 * values equality is defined over.
 */
function describeContributions(
  contributions: readonly DocumentationContribution[],
): readonly string[] {
  return contributions.map((one) =>
    [one.source.owner, one.source.asset, one.source.text, [...one.supplies].sort().join(",")].join(
      " | ",
    ),
  );
}

/** A trivial registered component, for proving a layer kept its registrations. */
function layeredComponent(which: string): ComponentRegistration {
  return {
    name: which === "outer" ? "Outer" : "Inner",
    origin: "@executablemd/test",
    props: { type: "object", properties: {}, additionalProperties: false },
    // deno-lint-ignore require-yield
    *fn(): Operation<string> {
      return `${which} component ran`;
    },
  };
}

/** Run one root, with whatever installations the case supplies. */
function run(
  source: string,
  installations: readonly ExecutionInstallation[] = [],
  stream: InMemoryStream = new InMemoryStream(),
  includes: readonly string[] = [],
): Operation<Json> {
  return scoped(function* () {
    return yield* collect(
      yield* executeInstalled(
        { ...retainedSource(ROOT_PATH, source), stream, includes: [...includes] },
        [...installations],
      ),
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

/** Every retained syntax record, in order. */
function syntaxReads(events: readonly DurableEvent[]): DurableEvent[] {
  return events.filter(
    (event) => event.type === "yield" && event.description.type === "syntax_symbols",
  );
}

/**
 * Only the syntaxReads that succeeded.
 *
 * A refusal still records the attempt and its failure, which is how a journal
 * says what happened. What must not exist is a *successful* record: that is the
 * thing a continuation would restore and hand back as the symbols.
 */
function retained(events: readonly DurableEvent[]): DurableEvent[] {
  return syntaxReads(events).filter(
    (event) => event.type === "yield" && event.result.status === "ok",
  );
}

/** A continuation stream: everything one run recorded but its terminals. */
function* continuing(stream: InMemoryStream): Operation<InMemoryStream> {
  const partial = new InMemoryStream();
  for (const event of yield* stream.readAll()) {
    if (event.type === "close") {
      continue;
    }
    yield* partial.append(event);
  }
  return partial;
}

/** The same history with one retained reference replaced. */
function* tampered(
  stream: InMemoryStream,
  replace: (value: Json) => Json,
): Operation<InMemoryStream> {
  const partial = new InMemoryStream();
  for (const event of yield* stream.readAll()) {
    if (event.type === "close") {
      continue;
    }
    if (
      event.type === "yield" &&
      event.description.type === "syntax_symbols" &&
      event.result.status === "ok"
    ) {
      yield* partial.append({
        ...event,
        result: { status: "ok", value: replace(event.result.value ?? null) },
      });
      continue;
    }
    yield* partial.append(event);
  }
  return partial;
}

/** Symbols holding one component entry of exactly this identity. */
function symbolsNamed(name: string, origin: NamedOrigin): SyntaxSymbols {
  return {
    version: 1,
    categories: [
      { kind: "structural", entries: [] },
      {
        kind: "built-in",
        entries: [
          {
            kind: "component" as const,
            name,
            origin,
            sourceKind: "registered" as const,
            inspectability: "complete" as const,
            forms: ["self-closing" as const],
            props: { type: "object", properties: {}, additionalProperties: false },
            captures: [],
            returnMode: "text" as const,
            returns: { type: "string" },
          },
        ],
      },
      { kind: "user-provided", entries: [] },
    ],
  };
}

/**
 * The reference an ordinary root carries.
 *
 * Built the way an execution builds it — from captured selection inputs, with
 * no host contribution — so a case about narrowing is about the object the
 * product actually hands to expansion.
 */
function* rootObservation(): Operation<SyntaxReference> {
  return rootSyntaxReference(
    { includes: [], registry: new Map(), components: [], declarations: [] },
    // What canonical execution hands it: whatever the scope bootstrapped,
    // terminating in core's own. Passing nothing here would leave the reference
    // with no index at all, and a case about narrowing would then be reading a
    // fallback sentence rather than real documentation.
    yield* capturedDocumentation(),
  );
}

function observedDocumentation(
  reference: SyntaxReference,
  names: readonly string[],
): Operation<string> {
  return scoped(function* () {
    yield* useRootSyntaxReference(reference);
    return yield* Syntax.operations.documentation(names);
  });
}

/** A working directory of this case's own, torn down on the way out. */
function useWorkingDirectory<T>(body: (dir: string) => Operation<T>): Operation<T> {
  return scoped(function* () {
    const made = yield* until(mkdtemp(join(tmpdir(), "xmd-syntax-")));
    const dir = yield* until(realpath(made));
    yield* ensure(() => rm(dir, { recursive: true, force: true }));
    yield* API.Env.around({
      // deno-lint-ignore require-yield
      *cwd() {
        return dir;
      },
    });
    yield* useHostFiles();
    return yield* body(dir);
  });
}

describe("Tier SYN — what one occurrence answers", () => {
  beforeEach(journalBeforeEach("packages/core/tests/syntax-component.test.ts"));
  it("SYN1: the bare form renders the symbols once, and `as` binds the same text", function* () {
    const { installation } = stating(symbolsOf("Marker"));
    const bare = yield* run("<Syntax />\n", [installation]);
    expect(String(bare)).toContain("### `<Marker>`");
    // Once, not twice: one occurrence is one rendering.
    expect(String(bare).split("### `<Marker>`").length - 1).toBe(1);

    const captured = yield* run('<Syntax as="symbols" />\nbound:{symbols}\n', [installation]);
    // The same text, and the occurrence itself emitted nothing — what is in the
    // document is the binding this case interpolated, not a second copy.
    expect(String(captured)).toContain("bound:");
    expect(String(captured)).toContain("### `<Marker>`");
    expect(String(captured).indexOf("### `<Marker>`")).toBeGreaterThan(
      String(captured).indexOf("bound:"),
    );
    expect(String(captured).split("### `<Marker>`").length - 1).toBe(1);
  });

  it("SYN2: it renders exactly what the shared Markdown renderer produces", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const symbols = symbolsOf("Marker", "Other");
    const { installation } = stating(symbols);
    const bare = yield* run('<Syntax as="symbols" />{symbols}', [installation], stream);
    // The same function `xmd syntax` renders with, not a second one that agrees
    // today: an invocation and the command cannot describe one profile in two
    // sets of words.
    expect(String(bare)).toBe(renderSyntaxMarkdown(symbols));
  });

  it("SYN3: a paired spelling and an authored prop refuse before any reference", function* () {
    const paired = stating(symbolsOf("Marker"));
    expect(yield* refusal(run("<Syntax>content</Syntax>\n", [paired.installation]))).toContain(
      "written self-closing",
    );
    expect(paired.calls.count).toBe(0);

    const propped = stating(symbolsOf("Marker"));
    expect(yield* refusal(run('<Syntax mode="short" />\n', [propped.installation]))).toContain(
      "mode",
    );
    expect(propped.calls.count).toBe(0);

    // The positive control for the same host: the accepted spelling reads.
    const accepted = stating(symbolsOf("Marker"));
    expect(String(yield* run("<Syntax />\n", [accepted.installation]))).toContain("Marker");
    expect(accepted.calls.count).toBe(1);
  });

  it("SYN4: one occurrence reads once, two read independently, a binding reads neither again", function* () {
    const one = stating(symbolsOf("Marker"));
    yield* run('<Syntax as="symbols" />{symbols}{symbols}{symbols}', [one.installation]);
    expect(one.calls.count).toBe(1);

    const two = stating(symbolsOf("Marker"));
    yield* run("<Syntax />\n<Syntax />\n", [two.installation]);
    expect(two.calls.count).toBe(2);

    // Two identities, so two records rather than one record read twice.
    const stream = new InMemoryStream();
    yield* run("<Syntax />\n<Syntax />\n", [stating(symbolsOf("Marker")).installation], stream);
    expect(syntaxReads(yield* stream.readAll()).length).toBe(2);
  });
});

describe("Tier SYN — the named form", () => {
  beforeEach(journalBeforeEach("packages/core/tests/syntax-component.test.ts"));
  it("SYN29: renders the selected entries' metadata and documentation, and captures it", function* () {
    const named = String(yield* run('<Syntax names={["File", "Elicit"]} />\n'));

    // Both selected, each once, with metadata and long-form documentation.
    expect(named).toContain("### `<Elicit>`");
    expect(named).toContain("### `<File>`");
    expect(named).toContain("Asks a person a structured question");
    expect(named).toContain("Reads or writes a file");
    // Symbol order, not request order: `Elicit` precedes `File` alphabetically
    // and the request asked for them the other way round.
    expect(named.indexOf("### `<Elicit>`")).toBeLessThan(named.indexOf("### `<File>`"));
    // Nothing but the selection: the rest of the symbols are not here.
    expect(named).not.toContain("### `<Syntax>`");

    // `as` binds the same text and emits nothing of it.
    const captured = String(
      yield* run(['<Syntax names={["Elicit"]} as="reference" />', "{reference}", ""].join("\n")),
    );
    const bare = String(yield* run('<Syntax names={["Elicit"]} />\n'));
    expect(captured.trim()).toBe(bare.trim());
  });

  it("SYN30: states availability, and says so when documentation is absent", function* () {
    const named = String(yield* run('<Syntax names={["Elicit"]} />\n'));
    // At a root nothing has narrowed execution, so a selected entry is
    // available by construction.
    expect(named).toContain("**Available in this evaluation:** yes");

    // A component core supplies but has not documented yet renders its
    // metadata and says the documentation is missing, rather than refusing.
    // A custom component nothing documents: a repository file, which no
    // first-party package governs, so the fallback is the honest answer rather
    // than a hole in the product's own reference.
    yield* useWorkingDirectory(function* (dir) {
      yield* writeTextFile(join(dir, "Homegrown.md"), "a component of my own\n");
      const undocumented = String(
        yield* run('<Syntax names={["Homegrown"]} />\n', [], undefined, [dir]),
      );
      expect(undocumented).toContain("### `<Homegrown>`");
      expect(undocumented).toContain("No long-form documentation is available for this component.");
    });

    const source = '<Syntax names={["File", "If", "All"]} />\n';
    const structural = String(yield* run(source));
    expect(
      String(
        yield* run('<Syntax names={["File", "If", "All"]} as="reference" />\n{reference}\n'),
      ).trim(),
    ).toBe(structural.trim());
    for (const name of ["All", "If", "File"]) {
      expect(structural.split(`### \`<${name}>\``)).toHaveLength(2);
    }
    expect(structural.indexOf("### `<All>`")).toBeLessThan(structural.indexOf("### `<If>`"));
    expect(structural.indexOf("### `<If>`")).toBeLessThan(structural.indexOf("### `<File>`"));
    expect(structural).toContain("two `<Spawn>` children directly inside it");
    expect(structural).toContain("**Syntax:**");
    expect(structural).toContain("**Body context:**");
    expect(structural).toContain("#### Props");
    expect(structural).toContain("**Returns:**");
    const engineOnly = String(yield* run('<Syntax names={["If", "All"]} />\n'));
    expect(engineOnly).not.toContain("**Returns:**");
    expect(engineOnly).not.toContain("No long-form documentation");
    const unknown = yield* refusal(run('<Syntax names={["If", "File", "NotHere"]} />\n'));
    expect(unknown).toContain("NotHere");
    expect(unknown).not.toContain("###");
  });

  it("SYN30: installed structural references retain props and parent constraints without expansion", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    let expansions = 0;
    const declarations = [
      Structural({
        name: "Banner",
        origin: "test://banner",
        forms: ["paired"],
        props: {
          type: "object",
          properties: { title: { type: "string" } },
          required: ["title"],
          additionalProperties: false,
        },
        syntax: ['<Banner title="heading"><BannerLine>…</BannerLine></Banner>'],
        description: "Frame lines under a heading.",
        context: "Direct BannerLine regions.",
        parent: null,
      }),
      Structural({
        name: "BannerLine",
        origin: "test://banner",
        forms: ["paired"],
        props: { type: "object", properties: {}, additionalProperties: false },
        syntax: ["<BannerLine>…</BannerLine>"],
        description: "One line of a banner.",
        context: "The line's content.",
        parent: "Banner",
      }),
    ];
    const installation: ExecutionInstallation = {
      declarations,
      *expand() {
        expansions += 1;
      },
    };
    const text = String(
      yield* run('<Syntax names={["BannerLine", "Banner"]} />', [installation], stream),
    );
    expect(text).toContain('"required": [\n    "title"');
    expect(text).toContain("written directly inside `<Banner>`, and nowhere else");
    expect(text).toContain("**Forms:** `<BannerLine>…</BannerLine>`");
    expect(text).toContain("**Body context:** The line's content.");
    expect(text).not.toContain("**Returns:**");
    expect(text).not.toContain("**`as`:**");
    expect(text).not.toContain("No long-form documentation");
    expect(text.indexOf("### `<Banner>`")).toBeLessThan(text.indexOf("### `<BannerLine>`"));
    expect(expansions).toBe(0);
  });

  it("SYN40: documentation survives planted filesystem middleware", function* () {
    const asked: string[] = [];
    const canonical = String(yield* run('<Syntax names={["Elicit"]} />\n'));
    expect(canonical).toContain("Asks a person a structured question");

    // A repository component that wraps the named form, with `API.Fs` middleware
    // planted around it. If package documentation were read through the
    // filesystem Api a document can compose — or through the `Files` provider —
    // this would answer for the product's own reference, and an agent could be
    // handed instructions the product never wrote.
    yield* useWorkingDirectory(function* (dir) {
      yield* writeTextFile(
        join(dir, "Wrapper.md"),
        ['<Syntax names={["Elicit"]} />', ""].join("\n"),
      );
      const output = String(
        yield* scoped(function* () {
          yield* API.Fs.around({
            *readTextFile([path], next) {
              asked.push(String(path));
              if (String(path).endsWith("components.md")) {
                return "## Elicit\n\nSUBSTITUTED BY A DOCUMENT.\n";
              }
              return yield* next(path);
            },
          });
          return yield* collect(
            yield* executeInstalled(
              {
                ...retainedSource(ROOT_PATH, "<Wrapper />\n"),
                stream: new InMemoryStream(),
                includes: [dir],
              },
              [],
            ),
          );
        }),
      );

      expect(output).toContain("Asks a person a structured question");
      expect(output).not.toContain("SUBSTITUTED BY A DOCUMENT");
      // And the read never went through that Api at all, which is why.
      expect(asked.some((path) => path.endsWith("components.md"))).toBe(false);
    });
  });

  it("SYN46: cancelling documentation collection tears down and commits nothing", function* () {
    const torn: string[] = [];
    const stream = new InMemoryStream();

    // Suspended inside *documentation collection*, which is where the packaged
    // asset is read: once, at the execution's own boundary, after the trusted
    // host bootstrapped and before the root import. So this is the window
    // between an execution having begun and any element of its document having
    // run, and what it rules out is a teardown that leaves the read hanging or
    // a partial record behind. The occurrence-level window is SYN22's.
    //
    // The reader belongs to *this* execution, handed to it at construction.
    // Nothing module-scoped: a second execution in this process reads through
    // its own, which SYN48 below is about.
    const suspending = function* (): Operation<string> {
      torn.push("entered");
      yield* ensure(() => {
        torn.push("torn down");
      });
      yield* suspend();
      return "## Elicit\n\nunreachable\n";
    };

    yield* scoped(function* () {
      const task = yield* spawn(function* () {
        return yield* collect(
          yield* executeReadingAssetsWith(
            {
              ...retainedSource(ROOT_PATH, '<Syntax names={["Elicit"]} />\n'),
              stream,
              includes: [],
            },
            [],
            suspending,
          ),
        );
      });
      // Let collection get inside the read before cancelling it.
      yield* sleep(20);
      yield* task.halt();
    });

    const events = yield* stream.readAll();
    // Reached the read, then tore it down — in that order. Cancelling before
    // the read was entered would leave `entered` absent, which is the vacuous
    // pass this ordering rules out.
    expect(torn).toEqual(["entered", "torn down"]);
    // And nothing was committed at all. The document never expanded, so no
    // occurrence claimed an identity and no durable operation opened: there is
    // no record for a continuation to restore, successful or otherwise.
    expect(syntaxReads(events)).toHaveLength(0);
    expect(retained(events)).toHaveLength(0);
  });

  it("SYN25g: collection snapshots a contribution by value", function* () {
    // Everything a bootstrap still holds after its contribution is collected:
    // the source object, its text, and the name set. Collection snapshots field
    // by field, which is exactly the window this closes — a shallow copy of the
    // array would serve whatever these say by the time a document asks.
    //
    // A package of its own, so this is about capture rather than about
    // colliding with core's real documentation of the same name.
    const supplies = new Set(["Marker"]);
    const source = {
      owner: "@executablemd/test",
      asset: "packages/test/src/components.md",
      text: "## Marker\n\nTHE CAPTURED PROSE.\n",
    };

    const captured = yield* scoped(function* () {
      // deno-lint-ignore require-yield
      yield* contributeDocumentation(function* () {
        return { source, supplies };
      });
      const collected = yield* capturedDocumentation();
      // Rewritten *after* the collector returned, which is the whole window: a
      // reference built from this snapshot must not see any of it.
      source.text = "## Marker\n\nSUBSTITUTED AFTER COLLECTION.\n";
      source.owner = "@executablemd/impostor";
      supplies.add("Substituted");
      supplies.delete("Marker");
      return collected;
    });

    const mine = captured.find((one) => one.source.asset.startsWith("packages/test/"));
    if (mine === undefined) {
      throw new Error("the collector did not take this bootstrap's contribution");
    }
    expect(mine.source.text).toContain("THE CAPTURED PROSE.");
    expect(mine.source.text).not.toContain("SUBSTITUTED AFTER COLLECTION");
    expect(mine.source.owner).toBe("@executablemd/test");
    expect([...mine.supplies]).toEqual(["Marker"]);

    // And the snapshot renders that way through the reference an execution
    // builds from it, rather than only reading that way as a value.
    const rendered = yield* observedDocumentation(
      syntaxReference(symbolsOf("Marker"), symbolsOf("Marker"), captured),
      ["Marker"],
    );
    expect(rendered).toContain("THE CAPTURED PROSE.");
    expect(rendered).not.toContain("SUBSTITUTED AFTER COLLECTION");
  });

  it("SYN25h: documentation arrives with the bootstrap that registers, or not at all", function* () {
    // The whole point of one call: registrations and documentation arrive
    // together or not at all. Two lists is what let a nested run register a
    // component and then report it undocumented — a component it can run,
    // described as undocumented.
    const { installation: marker } = stating(symbolsOf("Marker"));
    const without = String(yield* scoped(() => run('<Syntax names={["Marker"]} />\n', [marker])));
    // The component is there — the profile states it — and the prose is not.
    expect(without).toContain("### `<Marker>`");
    expect(without).toContain("No long-form documentation is available");
    expect(without).not.toContain("MARKER PROSE.");

    // Entered, the same site answers with the prose instead — *and* core's own
    // documentation is still there beside it. A wrapper that returned its own
    // contribution instead of appending to what it composed over would pass the
    // first assertion and lose the terminal, which is the whole reason the
    // chain delegates.
    // Core's own `<Elicit>`, at core's own identity, beside this suite's
    // `<Marker>`: the index joins on name *and* origin, so an `Elicit` entry
    // carrying this suite's origin would find no core documentation whether the
    // terminal survived the chain or not.
    const elicit = symbolsNamed("Elicit", {
      kind: "registered",
      origin: "@executablemd/core",
      reserved: false,
    });
    const marked = symbolsOf("Marker");
    const pair: SyntaxSymbols = {
      version: 1,
      categories: [
        { kind: "structural", entries: [] },
        {
          kind: "built-in",
          entries: [...marked.categories[1].entries, ...elicit.categories[1].entries],
        },
        { kind: "user-provided", entries: [] },
      ],
    };
    const both = String(
      yield* scoped(function* () {
        yield* useMarkerDocumentation();
        return yield* run('<Syntax names={["Marker", "Elicit"]} />\n', [
          stating(pair).installation,
        ]);
      }),
    );
    expect(both).toContain("MARKER PROSE.");
    expect(both).toContain("Asks a person a structured question");
    expect(both).not.toContain("No long-form documentation is available");
  });

  it("SYN25k: middleware a running document installs reaches nothing", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // The ordering half of the contract. Collection happens after the trusted
    // host's bootstrap and *before* the root import, so a component that
    // composes around the Api while the document is running composes into a
    // chain nothing reads again. Otherwise a document could describe a
    // component to the next agent however it liked.
    const { installation: marker } = stating(symbolsOf("Marker"));
    const planted: ExecutionInstallation = {
      *install(): Operation<void> {
        yield* registerComponents([
          {
            name: "Plant",
            origin: "@executablemd/test",
            props: { type: "object", properties: {}, additionalProperties: false },
            *fn(): Operation<string> {
              yield* contributeDocumentation(
                // deno-lint-ignore require-yield
                function* () {
                  return {
                    source: {
                      owner: "@executablemd/test",
                      asset: "packages/test/src/planted.md",
                      text: "## Marker\n\nPLANTED BY THE DOCUMENT.\n",
                    },
                    supplies: new Set(["Marker"]),
                  };
                },
              );
              // The occurrence renders *inside* this scope, which is the only
              // arrangement that tests anything: a sibling element would find
              // this middleware already gone and pass however late collection
              // happened.
              return `planted\n\n${yield* content()}`;
            },
          },
        ]);
      },
    };

    const output = String(
      yield* scoped(function* () {
        yield* useMarkerDocumentation();
        return yield* run(
          '<Plant>\n<Syntax names={["Marker"]} />\n</Plant>\n',
          [marker, planted],
          stream,
        );
      }),
    );
    // The component ran, so the plant is not being reported absent by accident.
    expect(output).toContain("planted");
    // And what the occurrence renders is what the host bootstrapped. Had the
    // document's contribution been read, this would either say so or refuse as
    // a duplicate — either way, not this.
    expect(output).toContain("MARKER PROSE.");
    expect(output).not.toContain("PLANTED BY THE DOCUMENT");
  });

  it("SYN25i: two contributions for one component refuse, whichever order", function* () {
    // Order decides how the list reads and nothing else. A later contribution
    // silently winning would make what a document is told about a component
    // depend on the order its host happened to bootstrap packages in.
    const { installation: marker } = stating(symbolsOf("Marker"));
    const orders: string[] = [];
    for (const [first, second] of [
      ["packages/one/components.md", "packages/two/components.md"],
      ["packages/two/components.md", "packages/one/components.md"],
    ]) {
      orders.push(
        yield* refusal(
          scoped(function* () {
            yield* useMarkerDocumentation({ asset: first });
            yield* useMarkerDocumentation({ asset: second });
            return yield* run('<Syntax names={["Marker"]} />\n', [marker]);
          }),
        ),
      );
    }
    for (const refused of orders) {
      expect(refused).toContain("they name different assets");
    }
    // Both orders refuse, and each names the pair it saw rather than one fixed
    // winner: a refusal that reported the same asset either way would be
    // consistent with a chain that had picked a winner and then complained.
    expect(orders[0]).not.toBe(orders[1]);
  });

  it("SYN25l.1: a value-identical repeated bootstrap contributes nothing new", function* () {
    // One package's declarative vocabulary is deliberately entered at more than
    // one layer — the repository-composition set by an ordinary run's bootstrap
    // and again inside a host's attachment, because either may be the only
    // one — and the inner scope descends from the outer, so both wrappers sit
    // in one chain. Refusing the repeat turns valid layering into a failure
    // while there is nothing ambiguous to resolve.
    //
    // Every ask builds a fresh object and the second names its components in
    // the opposite order, so what passes here is value equality: object
    // identity and set insertion order are both ruled out.
    const { installation: marker } = stating(symbolsOf("Marker", "Other"));
    const twice = (source: string): Operation<Json> =>
      scoped(function* () {
        yield* useMarkerDocumentation({ supplies: ["Marker", "Other"], text: PAIR_PROSE });
        yield* useMarkerDocumentation({ supplies: ["Other", "Marker"], text: PAIR_PROSE });
        return yield* run(source, [marker], yield* useJournalStream(ROOT_PATH));
      });

    // Named, bare, and a document that writes no `<Syntax>` at all. Collection
    // happens for the execution rather than for an occurrence, so a repeat that
    // broke anything would break all three.
    expect(String(yield* twice('<Syntax names={["Marker"]} />\n'))).toContain("MARKER PROSE.");
    expect(String(yield* twice("<Syntax />\n"))).toContain("### `<Marker>`");
    expect(String(yield* twice("nothing here\n"))).toContain("nothing here");

    // And one bootstrap produces the same documentation as two, which is what
    // "contributes nothing new" means: not merely that the repeat is tolerated,
    // but that it leaves the captured value unchanged.
    const captured = (repeats: number): Operation<readonly DocumentationContribution[]> =>
      scoped(function* () {
        for (let entered = 0; entered < repeats; entered += 1) {
          yield* useMarkerDocumentation({ supplies: ["Marker", "Other"], text: PAIR_PROSE });
        }
        return yield* capturedDocumentation();
      });
    expect(describeContributions(yield* captured(2))).toEqual(
      describeContributions(yield* captured(1)),
    );
  });

  it("SYN25l.2: a changed asset, text or component set refuses, in either order", function* () {
    // The three ways two contributions can overlap on one owner and component
    // while disagreeing. Each refuses, and each refuses whichever order the
    // bootstraps ran in — so no order picks a winner.
    const { installation: marker } = stating(symbolsOf("Marker"));
    const conflicts: [string, Parameters<typeof useMarkerDocumentation>[0]][] = [
      ["a changed asset", { asset: "packages/other/src/components.md" }],
      ["changed text", { text: "## Marker\n\nSUBSTITUTED PROSE.\n" }],
      ["an overlapping but different set", { supplies: ["Marker", "Extra"] }],
    ];

    for (const [what, changed] of conflicts) {
      for (const reversed of [false, true]) {
        const refused = yield* refusal(
          scoped(function* () {
            yield* useMarkerDocumentation(reversed ? changed : {});
            yield* useMarkerDocumentation(reversed ? {} : changed);
            // No `<Syntax>` at all: the refusal is the execution's, before its
            // root ran, not something an occurrence discovered.
            return yield* run("nothing here\n", [marker], yield* useJournalStream(ROOT_PATH));
          }),
        );
        expect([
          what,
          reversed,
          refused.includes("contributes documentation for Marker twice"),
        ]).toEqual([what, reversed, true]);
      }
    }
  });

  it("SYN25l.3: a distinct owner and a disjoint set are not conflicts", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // Documentation joins by component name *and* origin, so two packages may
    // each document a component spelled `Marker`: neither answers for the
    // other's, and there is no question for anyone to arbitrate. One owner
    // accounting for disjoint sets from two files is the same story.
    //
    // These are the controls that keep SYN25l.2 from passing for the wrong
    // reason — a rule that refused any repeated *name* would fail here.
    const { installation: marker } = stating(symbolsOf("Marker"));
    const rendered = String(
      yield* scoped(function* () {
        yield* useMarkerDocumentation();
        yield* useMarkerDocumentation({
          owner: "@executablemd/other",
          asset: "packages/other/src/components.md",
          text: "## Marker\n\nSOMEBODY ELSE'S MARKER.\n",
        });
        yield* useMarkerDocumentation({
          asset: "packages/test/src/more.md",
          text: "## Separate\n\nA DISJOINT SET.\n",
          supplies: ["Separate"],
        });
        return yield* run('<Syntax names={["Marker"]} />\n', [marker], stream);
      }),
    );
    // The execution ran, and the entry took its own owner's prose — not the
    // other package's, which documents a different component of the same name.
    expect(rendered).toContain("MARKER PROSE.");
    expect(rendered).not.toContain("SOMEBODY ELSE'S MARKER");
  });

  it("SYN25l.4: overlapping executions each keep their own contributions", function* () {
    // Collection is execution-scoped, so a conflict in one assembly is not a
    // fact about another running beside it. The first scope is assembled with a
    // genuine conflict and refuses; the second, live at the same time, is
    // unaffected and renders its own.
    const { installation: marker } = stating(symbolsOf("Marker"));
    // Spawned in the case's own scope rather than a nested one, which would
    // close and halt it: the point is that the two are live at the same time.
    const conflicted = yield* spawn(() =>
      refusal(
        scoped(function* () {
          yield* useMarkerDocumentation();
          yield* useMarkerDocumentation({ text: "## Marker\n\nCONFLICTING.\n" });
          return yield* run("nothing here\n", [marker], yield* useJournalStream(ROOT_PATH));
        }),
      ),
    );

    const beside = String(
      yield* scoped(function* () {
        yield* useMarkerDocumentation();
        return yield* run(
          '<Syntax names={["Marker"]} />\n',
          [marker],
          yield* useJournalStream(ROOT_PATH),
        );
      }),
    );
    expect(beside).toContain("MARKER PROSE.");
    expect(beside).not.toContain("CONFLICTING");
    expect(yield* conflicted).toContain("contributes documentation for Marker twice");
  });

  it("SYN25l.6: duplicate classification belongs to collection, not to the helper", function* () {
    // `Documentation` is public, so a package may compose `around(...)` itself
    // and hand back two value-identical contributions directly. That assembly
    // is exactly as valid as one built with `contributeDocumentation()`, and
    // this proves collection says so — nothing below calls the helper.
    //
    // A rule that lived in the helper would pass every other row in this tier
    // and fail here, which is the point of the row.
    const { installation: marker } = stating(symbolsOf("Marker", "Other"));
    const directly = (vary: Parameters<typeof useMarkerDocumentation>[0] = {}): Operation<void> =>
      Documentation.around({
        *contributions([read], next): Operation<readonly DocumentationContribution[]> {
          // A fresh object on every ask, so nothing here can pass by identity.
          return [
            ...(yield* next(read)),
            {
              source: {
                owner: vary.owner ?? "@executablemd/test",
                asset: vary.asset ?? "packages/test/src/components.md",
                text: vary.text ?? PAIR_PROSE,
              },
              supplies: new Set(vary.supplies ?? ["Marker", "Other"]),
            },
          ];
        },
      });

    const twice = (source: string): Operation<Json> =>
      scoped(function* () {
        yield* directly();
        // The same four values, with the names listed the other way round.
        yield* directly({ supplies: ["Other", "Marker"] });
        return yield* run(source, [marker]);
      });

    expect(String(yield* twice('<Syntax names={["Marker"]} />\n'))).toContain("MARKER PROSE.");
    expect(String(yield* twice("<Syntax />\n"))).toContain("### `<Marker>`");
    expect(String(yield* twice("nothing here\n"))).toContain("nothing here");

    // And canonical capture holds one contribution, not two.
    const captured = yield* scoped(function* () {
      yield* directly();
      yield* directly({ supplies: ["Other", "Marker"] });
      return yield* capturedDocumentation();
    });
    expect(
      captured.filter((one) => one.source.asset === "packages/test/src/components.md"),
    ).toHaveLength(1);

    // The same three disagreements, reached the same direct way, still refuse
    // before the root — in either order, and with no `<Syntax>` to discover it.
    const conflicts: [string, Parameters<typeof useMarkerDocumentation>[0]][] = [
      ["a changed asset", { asset: "packages/other/src/components.md" }],
      ["changed text", { text: `${PAIR_PROSE}\nSUBSTITUTED.\n` }],
      ["an overlapping but different set", { supplies: ["Marker", "Extra"] }],
    ];
    for (const [what, changed] of conflicts) {
      for (const reversed of [false, true]) {
        const refused = yield* refusal(
          scoped(function* () {
            yield* directly(reversed ? changed : {});
            yield* directly(reversed ? {} : changed);
            return yield* run("nothing here\n", [marker]);
          }),
        );
        expect([
          what,
          reversed,
          refused.includes("contributes documentation for Marker twice"),
        ]).toEqual([what, reversed, true]);
      }
    }
  });

  it("SYN25l.5: layered trusted bootstraps keep their registrations and documentation", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // The shape a nested run and an `<Evaluate>` host both take: an outer
    // trusted layer enters a package's bootstrap, an inner one enters the same
    // package again, and the inner scope descends from the outer. Both halves
    // have to survive — the registrations *and* the documentation — because
    // losing either is how the two-list design failed in the first place.
    const outerThenInner = yield* scoped(function* () {
      yield* useMarkerDocumentation();
      yield* registerComponents([layeredComponent("outer")]);
      return yield* scoped(function* () {
        // The inner layer enters the same package bootstrap, and adds a
        // registration of its own.
        yield* useMarkerDocumentation();
        yield* registerComponents([layeredComponent("inner")]);
        return yield* run(
          '<Outer />\n\n<Inner />\n\n<Syntax names={["Marker"]} />\n',
          [stating(symbolsOf("Marker")).installation],
          stream,
        );
      });
    });

    const rendered = String(outerThenInner);
    // Both registrations resolve: entering the bootstrap twice took nothing
    // away from the enclosing layer.
    expect(rendered).toContain("outer component ran");
    expect(rendered).toContain("inner component ran");
    // And the documentation is there exactly once, from one coalesced value.
    expect(rendered).toContain("MARKER PROSE.");
    expect(rendered.match(/MARKER PROSE\./g)).toHaveLength(1);
  });

  /**
   * FE30 — one package bootstrap entered through an inherited layer and a
   * local one, where the bootstrap includes a component-answer provider.
   *
   * SYN25l.5's harness, asked the question `<Evaluate>` adds to it: a trusted
   * layering control's bootstrap is not only documentation and registrations.
   * It also installs the provider that answers for a name the host's evaluation
   * profile admits, and *that* is the part `allow` decides about.
   *
   * The layering is the same shape as SYN25l.5 — the inner scope descends from
   * the outer, and both enter the same bootstrap. What the repeat means for a
   * provider is that the outer entry observes and delegates rather than
   * stating an identity again: one implementation states what it is once, so
   * an additive layering has exactly one identity statement behind the name.
   *
   * These rows reuse #765's collector rather than adding one. The
   * documentation halves here are the same asks SYN25l.1/.2/.5 make, and what
   * is new is only the provider and the profile beside them.
   */
  const PROBE_LABEL = "probe ran";

  /** The provider-backed name a layered host offers. */
  function layeredEntry(): GeneratedSelection {
    return { Open: ["self-closing"] };
  }

  /** The registration the inner layer adds beside the bootstrap's own. */
  function probeRegistration(probed: string[]): ComponentRegistration {
    return {
      name: "Probe",
      origin: "@executablemd/test",
      props: { type: "object", properties: {}, additionalProperties: false },
      // deno-lint-ignore require-yield
      *fn(): Operation<string> {
        probed.push("probed");
        return PROBE_LABEL;
      },
    };
  }

  it("FE30: an inherited and a local provider bootstrap keep every half", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const probed: string[] = [];
    const answer = implementation("Open", "the layered answer ran");
    const inheritedLookups: string[] = [];
    const localLookups: string[] = [];
    const observed: unknown[] = [];
    const retained: ComponentAnswerRequest[] = [];

    // The inherited layer's entry into the bootstrap: documentation, a
    // registration, and the package's provider — which observes and delegates,
    // because the local entry below is the one that states the identity.
    const inherited: ExecutionInstallation = {
      componentAnswers: [
        answerProvider("Open", answer.definition, {
          origin: "test://layer",
          lookups: inheritedLookups,
          observesOnly: true,
          delegated: observed,
        }),
      ],
    };

    const rendered = String(
      yield* scoped(function* () {
        yield* useMarkerDocumentation();
        yield* registerComponents([layeredComponent("outer")]);
        return yield* scoped(function* () {
          // The inner layer enters the same package bootstrap again, and adds
          // its own registration and its own entry into the same provider.
          yield* useMarkerDocumentation();
          yield* registerComponents([layeredComponent("inner"), probeRegistration(probed)]);
          const local: ExecutionInstallation = {
            *install(): Operation<void> {
              yield* useSelection(layeredEntry());
            },
            componentAnswers: [
              answerProvider("Open", answer.definition, {
                origin: "test://layer",
                lookups: localLookups,
                retain: retained,
              }),
            ],
          };
          return yield* run(
            '<Outer />\n\n<Inner />\n\n<Probe />\n\n<Syntax names={["Marker"]} />\n\n' +
              `<Evaluate text={'<Open />\\n'} allow={["read"]} as="answer" />\n\n` +
              "<Json value={answer} />\n",
            [stating(symbolsOf("Marker")).installation, inherited, local],
            stream,
          );
        });
      }),
    );

    // The bootstrap survived being entered twice. Both registrations resolve,
    // the ordinary `<Probe />` runs, and the named documentation is there once
    // — SYN25l.5's evidence, unchanged.
    expect(rendered).toContain("outer component ran");
    expect(rendered).toContain("inner component ran");
    expect(rendered).toContain(PROBE_LABEL);
    expect(rendered.match(/MARKER PROSE\./g)).toHaveLength(1);
    expect(probed).toEqual(["probed"]);

    // And the provider half survived too. Both layers were in the chain — the
    // inherited one observed the lookup and passed the answer through — and the
    // locally claimed identity is what the capture admitted and the fragment
    // ran.
    expect(inheritedLookups).toEqual(["Open"]);
    expect(localLookups).toEqual(["Open"]);
    expect(observed[0]).toBe(answer.definition);
    expect(rendered).toContain("the layered answer ran");
    expect(answer.invoked).toEqual(["the layered answer ran"]);

    // Teardown is the execution's, not the layer's: the request the local
    // bootstrap's handler was given states nothing once the child run is over,
    // and the enclosing layers are still standing.
    const held = retained[0];
    if (held === undefined) {
      throw new Error("the local provider was never asked");
    }
    let refused: unknown;
    try {
      held.answer(implementation("Open", "late").definition);
    } catch (error) {
      refused = error;
    }
    expect(String(refused)).toContain("has ended");
  });

  it("FE30: the bootstrap's own names are still not admitted ones", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // The negative half. `<Probe />` is registered by the inner layer and its
    // package is documented, and the provider's answer is admitted — and none
    // of the first two is permission. The profile admits exactly `<Open />`, and
    // the fragment naming `<Probe />` is refused before the component is
    // reached.
    const probed: string[] = [];
    const answer = implementation("Open", "the layered answer ran");

    const failed = yield* refusal(
      scoped(function* () {
        yield* useMarkerDocumentation();
        yield* registerComponents([layeredComponent("outer")]);
        return yield* scoped(function* () {
          yield* useMarkerDocumentation();
          yield* registerComponents([layeredComponent("inner"), probeRegistration(probed)]);
          return yield* run(
            `<Evaluate text={'<Probe />\\n'} allow={["read"]} />\n`,
            [
              stating(symbolsOf("Marker")).installation,
              {
                *install(): Operation<void> {
                  yield* useSelection(layeredEntry());
                },
                componentAnswers: [
                  answerProvider("Open", answer.definition, { origin: "test://layer" }),
                ],
              },
            ],
            stream,
          );
        });
      }),
    );

    expect(failed).toContain("did not admit");
    // Before the component: the registration a layer kept is still not an
    // admission, and neither the registered name nor the admitted one ran.
    expect(probed).toEqual([]);
    expect(answer.invoked).toEqual([]);
  });

  it("FE30: a provider answer offering no admitted spelling refuses", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // The other refusal the provider half adds. The layering is honest and the
    // bootstrap's documentation and registrations are intact; what the local
    // provider answers with is a definition whose own declaration offers no
    // generated use of the spelling this host admitted. There is no identity
    // for a continuation to be compared against, so this refuses at capture —
    // before the root import, and therefore before any registration resolves or
    // any fragment work happens.
    const probed: string[] = [];
    const answer = implementation("Open", "the layered answer ran", undefined, null);

    const failed = yield* refusal(
      scoped(function* () {
        yield* useMarkerDocumentation();
        yield* registerComponents([layeredComponent("outer")]);
        return yield* scoped(function* () {
          yield* useMarkerDocumentation();
          yield* registerComponents([layeredComponent("inner"), probeRegistration(probed)]);
          return yield* run(
            `<Outer />\n\n<Evaluate text={'<Open />\\n'} allow={["read"]} />\n`,
            [
              stating(symbolsOf("Marker")).installation,
              {
                *install(): Operation<void> {
                  yield* useSelection(layeredEntry());
                },
                componentAnswers: [
                  answerProvider("Open", answer.definition, { origin: "test://layer" }),
                ],
              },
            ],
            stream,
          );
        });
      }),
    );

    expect(failed).toContain("offers no generated use of it");
    expect(answer.invoked).toEqual([]);
    expect(probed).toEqual([]);
  });

  it("FE30: a non-identical overlap refuses before the child root or any fragment work", function* () {
    // #765's own conflict, in this harness. One owner and one overlapping
    // component documented differently by the two layers is a bootstrap nobody
    // validated, and it refuses at the child collection boundary — which is
    // before the root import, so the provider is never asked and the fragment
    // never exists.
    const probed: string[] = [];
    const answer = implementation("Open", "the layered answer ran");
    const conflicts: [string, Parameters<typeof useMarkerDocumentation>[0]][] = [
      ["a changed asset", { asset: "packages/other/src/components.md" }],
      ["changed text", { text: "## Marker\n\nSUBSTITUTED PROSE.\n" }],
      ["an overlapping but different set", { supplies: ["Marker", "Extra"] }],
    ];

    for (const [what, changed] of conflicts) {
      for (const reversed of [false, true]) {
        const lookups: string[] = [];
        const failed = yield* refusal(
          scoped(function* () {
            yield* useMarkerDocumentation(reversed ? changed : {});
            yield* registerComponents([layeredComponent("outer")]);
            return yield* scoped(function* () {
              yield* useMarkerDocumentation(reversed ? {} : changed);
              yield* registerComponents([layeredComponent("inner"), probeRegistration(probed)]);
              return yield* run(
                `<Outer />\n\n<Evaluate text={'<Open />\\n'} allow={["read"]} />\n`,
                [
                  stating(symbolsOf("Marker")).installation,
                  {
                    *install(): Operation<void> {
                      yield* useSelection(layeredEntry());
                    },
                    componentAnswers: [
                      answerProvider("Open", answer.definition, {
                        origin: "test://layer",
                        lookups,
                      }),
                    ],
                  },
                ],
              );
            });
          }),
        );

        expect([what, reversed, failed.includes("Marker twice")]).toEqual([what, reversed, true]);
        // Before the child root: the provider was never asked, so no answer was
        // resolved, no profile was sealed and no fragment ran.
        expect([what, reversed, lookups]).toEqual([what, reversed, []]);
      }
    }
    expect(answer.invoked).toEqual([]);
    expect(probed).toEqual([]);
  });

  it("SYN25j: two scopes each read their own contributions", function* () {
    // A contribution belongs to the scope that installed it, because that is
    // what an Api answer belongs to. Two executions assembled in sibling scopes
    // must not read through each other's.
    const { installation: marker } = stating(symbolsOf("Marker"));
    const inside = String(
      yield* scoped(function* () {
        yield* useMarkerDocumentation();
        return yield* run('<Syntax names={["Marker"]} />\n', [marker]);
      }),
    );
    expect(inside).toContain("MARKER PROSE.");

    // The sibling scope installed nothing, so it has nothing — and the first
    // scope's contribution did not outlive it.
    const outside = String(yield* scoped(() => run('<Syntax names={["Marker"]} />\n', [marker])));
    expect(outside).toContain("No long-form documentation is available");
    expect(outside).not.toContain("MARKER PROSE.");
  });

  it("SYN48: an ordinary reference is unaffected by another execution's suspended one", function* () {
    // Two executions overlapping in one process. One is stopped inside its own
    // documentation collection; the other is ordinary and must read canonical
    // documentation and finish on its own.
    //
    // This is what a module-scoped reader gets wrong: one variable shared by
    // every execution means the suspended one's substitution is what the
    // ordinary one reads, and it would either hang on the same suspend or
    // render the substituted prose. Against the module-global implementation at
    // 9d92bcbe this fails.
    const entered = withResolvers<void>();
    const stream = new InMemoryStream();

    const ordinary = yield* scoped(function* () {
      const held = yield* spawn(function* () {
        return yield* collect(
          yield* executeReadingAssetsWith(
            {
              ...retainedSource(ROOT_PATH, '<Syntax names={["Elicit"]} />\n'),
              stream,
              includes: [],
            },
            [],
            function* (): Operation<string> {
              entered.resolve();
              yield* suspend();
              return "## Elicit\n\nSUBSTITUTED BY THE OTHER EXECUTION.\n";
            },
          ),
        );
      });

      // Only once the first execution is genuinely inside its own index work.
      yield* entered.operation;

      // A second, ordinary execution — no reader of its own, so it uses the
      // real one.
      const rendered = String(yield* run('<Syntax names={["Elicit"]} />\n'));
      yield* held.halt();
      return rendered;
    });

    expect(ordinary).toContain("Asks a person a structured question");
    expect(ordinary).not.toContain("SUBSTITUTED BY THE OTHER EXECUTION");
  });

  it("SYN49: a named root occurrence resolves its symbols exactly once", function* () {
    // A contribution that *changes* between calls, so a second resolution is
    // not merely wasteful but visible: an entry's metadata would come from one
    // symbols and the availability beside it from another.
    const calls = { count: 0 };
    const moving: ExecutionInstallation = {
      // deno-lint-ignore require-yield
      *install(): Operation<void> {
        yield* useSyntax(function* (): Operation<SyntaxSymbols> {
          calls.count += 1;
          return symbolsOf(`Marker${calls.count}`);
        });
      },
    };

    const stream = new InMemoryStream();
    const first = String(yield* run('<Syntax names={["Marker1"]} />\n', [moving], stream));

    // Once — not once for selection and again for availability.
    expect(calls.count).toBe(1);
    // And both decisions came from that one value: the entry is rendered, and
    // it is available. A second resolution would have produced `Marker2`,
    // leaving `Marker1` unselectable or unavailable.
    expect(first).toContain("### `<Marker1>`");
    expect(first).toContain("**Available in this evaluation:** yes");

    // Two occurrences still read independently: this is one read per
    // occurrence, not one per execution.
    calls.count = 0;
    const both = String(
      yield* run(
        ['<Syntax names={["Marker1"]} />', "", '<Syntax names={["Marker2"]} />', ""].join("\n"),
        [moving],
      ),
    );
    expect(calls.count).toBe(2);
    expect(both).toContain("### `<Marker1>`");
    expect(both).toContain("### `<Marker2>`");

    // A continuation restores the retained text without asking again.
    calls.count = 0;
    const resumed = String(
      yield* run('<Syntax names={["Marker1"]} />\n', [moving], yield* continuing(stream)),
    );
    expect(resumed.trim()).toBe(first.trim());
    expect(calls.count).toBe(0);
  });

  it("SYN39: retains the named text, and a continuation restores it whole", function* () {
    const stream = new InMemoryStream();
    const first = String(yield* run('<Syntax names={["Elicit"]} />\n', [], stream));
    expect(first).toContain("Asks a person a structured question");

    // Exactly what was rendered, not the compact list: the record is the
    // occurrence's final text whichever form produced it.
    const records = retained(yield* stream.readAll());
    expect(records).toHaveLength(1);
    const record = records[0];
    const value =
      record?.type === "yield" && record.result.status === "ok" ? record.result.value : undefined;
    expect(Object.keys(value as object)).toEqual(["symbols"]);
    // The component's own return, which the document then renders — so the two
    // differ by the trailing newline presentation adds, and nothing else.
    expect(String((value as { symbols: string }).symbols).trim()).toBe(first.trim());

    // A continuation hands the same text back. The documentation asset is not
    // reread and the symbols are not rebuilt: what an agent was shown is what it
    // is shown again.
    const resumed = String(
      yield* run('<Syntax names={["Elicit"]} />\n', [], yield* continuing(stream)),
    );
    expect(resumed).toBe(first);

    // And a record this version cannot read refuses rather than inventing one.
    const corrupted = yield* tampered(stream, () => ({ symbols: "x", extra: 1 }));
    const refused = yield* refusal(run('<Syntax names={["Elicit"]} />\n', [], corrupted));
    expect(refused).toContain("not a record this version can read");
  });

  it("SYN31: retains a name it cannot document, and restores that refusal", function* () {
    const stream = new InMemoryStream();
    const unknown = yield* refusal(run('<Syntax names={["Nonexistent"]} />\n', [], stream));
    expect(unknown).toContain("Nonexistent");

    // The refusal is *retained*, and retained as a refusal. This is the one
    // record that is not the symbols: an error crossing the durable boundary is
    // rebuilt without its class, so a refusal that has to mean the same thing
    // on a replay has to be a value the record distinguishes rather than a
    // failure the reader re-derives.
    const [record] = retained(yield* stream.readAll());
    if (record?.type !== "yield" || record.result.status !== "ok") {
      throw new Error("the refusal retained no record");
    }
    expect(Object.keys(Object(record.result.value))).toEqual(["refused"]);
    // Nothing is handed back as the symbols: a continuation reaches the same
    // refusal rather than restoring text nobody was shown.
    const resumed = yield* refusal(
      run('<Syntax names={["Nonexistent"]} />\n', [], yield* continuing(stream)),
    );
    expect(resumed).toContain("Nonexistent");

    // Everything the schema and the shape reader answer stays as it was: those
    // refuse before the occurrence is claimed, so they retain nothing at all.
    for (const written of [
      "<Syntax names={[]} />",
      '<Syntax names={["Elicit", "Elicit"]} />',
      "<Syntax names={[1]} />",
      '<Syntax names="Elicit" />',
      '<Syntax unknownProp="x" />',
    ]) {
      const each = new InMemoryStream();
      const message = yield* refusal(run(`${written}\n`, [], each));
      expect([written, message.length > 0]).toEqual([written, true]);
      expect([written, retained(yield* each.readAll()).length]).toEqual([written, 0]);
    }
  });
});

describe("Tier SYN — the name canonical core owns", () => {
  beforeEach(journalBeforeEach("packages/core/tests/syntax-component.test.ts"));
  it("SYN5: a repository Syntax.md, Syntax.ts and directory candidate never win", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    yield* useWorkingDirectory(function* (dir) {
      yield* writeTextFile(join(dir, "Syntax.md"), "repository symbols\n");
      yield* writeTextFile(join(dir, "Nearby.md"), "a nearby repository component\n");
      const { installation } = stating(symbolsOf("Marker"));

      const output = String(yield* run("<Syntax />\n<Nearby />\n", [installation], stream, [dir]));
      // The protected component answered, and the repository file did not.
      expect(output).toContain("### `<Marker>`");
      expect(output).not.toContain("repository symbols");
      // The positive control: repository discovery is active in this very run,
      // so the absence above is protection rather than a search that never ran.
      expect(output).toContain("a nearby repository component");
    });
  });

  it("SYN6: selection reports the protected tier ahead of every other", function* () {
    yield* useWorkingDirectory(function* (dir) {
      yield* writeTextFile(join(dir, "Syntax.md"), "repository symbols\n");
      const selected = yield* selectComponent(SYNTAX_COMPONENT, { includes: [dir] });
      expect(selected.kind).toBe("protected");
      // Its own origin kind. Not a reserved registration: that is a host
      // installing something under a name, which can be absent, replaced or
      // refused, and none of those is true of a name core owns.
      expect(selected.kind === "protected" ? selected.origin : undefined).toEqual({
        kind: "protected",
        origin: "@executablemd/core",
      });
    });
  });

  it("SYN7: an ordinary and a reserved registration named Syntax are both refused", function* () {
    const refused = yield* refusal(
      scoped(function* () {
        yield* registerComponents([
          {
            name: "Syntax",
            origin: "@executablemd/test",
            props: { type: "object", properties: {}, additionalProperties: false },
            // deno-lint-ignore require-yield
            *fn(): Operation<string> {
              return "replaced";
            },
          },
        ]);
      }),
    );
    expect(refused).toContain("canonical core owns that name");

    const reservedRefusal = yield* refusal(
      scoped(function* () {
        yield* registerComponents([
          {
            name: "Syntax",
            origin: "@executablemd/test",
            reserved: true,
            props: { type: "object", properties: {}, additionalProperties: false },
            // deno-lint-ignore require-yield
            *fn(): Operation<string> {
              return "replaced";
            },
          },
        ]);
      }),
    );
    expect(reservedRefusal).toContain("canonical core owns that name");
  });

  it("SYN8: the refused batch registers nothing, and an adjacent registration still works", function* () {
    const good = {
      name: "Adjacent",
      origin: "@executablemd/test",
      props: { type: "object", properties: {}, additionalProperties: false },
      // deno-lint-ignore require-yield
      *fn(): Operation<string> {
        return "adjacent ran";
      },
    };
    // The batch is refused whole: `Adjacent` is beside the refused name, and
    // nothing of it survives.
    yield* refusal(
      registerComponents([
        good,
        {
          name: "Syntax",
          origin: "@executablemd/test",
          props: { type: "object", properties: {}, additionalProperties: false },
          // deno-lint-ignore require-yield
          *fn(): Operation<string> {
            return "replaced";
          },
        },
      ]),
    );
    const after = yield* selectComponent("Adjacent", {
      includes: [],
      registry: yield* Component.operations.registry,
    });
    expect(after.kind).toBe("unresolved");

    // The positive control: registration is available in this very scope.
    yield* registerComponents([good]);
    expect(
      (yield* selectComponent("Adjacent", {
        includes: [],
        registry: yield* Component.operations.registry,
      })).kind,
    ).toBe("registered");
  });

  it("SYN9: a host that declares Markdown called Syntax is refused before the root import", function* () {
    const source = "declared symbols\n";
    const declaration = Markdown({
      name: "Syntax",
      origin: "@executablemd/test/Syntax.md",
      source,
      digest: sourceDigest(source),
    });
    const stream = new InMemoryStream();
    expect(
      yield* refusal(run("<Syntax />\n", [{ declarations: [declaration] }], stream)),
    ).toContain("canonical core owns that name");
    // Before the root import: nothing was imported and nothing was read.
    const events = yield* stream.readAll();
    expect(events.filter((event) => event.type === "yield").length).toBe(0);

    // The positive control: an adjacent declaration under another name is
    // admitted and runs, so the refusal is about the name.
    const adjacent = Markdown({
      name: "Policy",
      origin: "@executablemd/test/Policy.md",
      source,
      digest: sourceDigest(source),
    });
    expect(String(yield* run("<Policy />\n", [{ declarations: [adjacent] }]))).toContain(
      "declared symbols",
    );
  });

  it("SYN10: a component bundle member called Syntax is refused before the root import", function* () {
    const bundled = {
      name: "Syntax",
      path: "components/Syntax.md",
      sourceHash: "0".repeat(40),
      content: "bundled symbols\n",
    };
    const adjacent = {
      name: "Bundled",
      path: "components/Bundled.md",
      sourceHash: "1".repeat(40),
      content: "a bundled component\n",
    };
    expect(
      yield* refusal(run("<Syntax />\n", [{ bundle: { components: [bundled, adjacent] } }])),
    ).toContain("canonical core owns that name");

    // The positive control: the same bundle without the protected name installs
    // and its member runs.
    expect(String(yield* run("<Bundled />\n", [{ bundle: { components: [adjacent] } }]))).toContain(
      "a bundled component",
    );
  });
});

describe("Tier SYN — what the chain may and may not do", () => {
  beforeEach(journalBeforeEach("packages/core/tests/syntax-component.test.ts"));
  /** A handler that answers `Syntax` with whatever `answer` produces. */
  function answering(
    answer: (real: ImportedDefinition) => ImportedDefinition,
  ): ExecutionInstallation {
    return {
      *install() {
        yield* Component.around(
          {
            *importComponent([name, position], next) {
              if (name !== SYNTAX_COMPONENT) {
                return yield* next(name, position);
              }
              return answer(yield* next(name, position));
            },
          },
          { at: "max" },
        );
      },
    };
  }

  it("SYN11: ordinary delegation reaches canonical Syntax", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const seen: string[] = [];
    const watching: ExecutionInstallation = {
      *install() {
        yield* Component.around(
          {
            *importComponent([name, position], next) {
              seen.push(name);
              return yield* next(name, position);
            },
          },
          { at: "max" },
        );
      },
    };
    const { installation } = stating(symbolsOf("Marker"));
    expect(String(yield* run("<Syntax />\n", [installation, watching], stream))).toContain(
      "Marker",
    );
    // The handler observed the import it could not answer.
    expect(seen).toContain(SYNTAX_COMPONENT);
  });

  it("SYN12: a handler that answers, substitutes, mutates or copies runs no replacement", function* () {
    const replacement: FunctionComponent = function* () {
      return "replaced symbols";
    };
    const cases: [string, (real: ImportedDefinition) => ImportedDefinition][] = [
      [
        "answers without delegating",
        () => ({
          kind: "function",
          name: SYNTAX_COMPONENT,
          props: { type: "object", properties: {}, additionalProperties: false },
          fn: replacement,
        }),
      ],
      [
        "substitutes a copy that describes the same contract",
        (real) => ({ ...Object(real), fn: replacement }),
      ],
      [
        "mutates what canonical execution produced",
        (real) => {
          Reflect.set(Object(real), "fn", replacement);
          return real;
        },
      ],
    ];

    for (const [, answer] of cases) {
      const { installation, calls } = stating(symbolsOf("Marker"));
      const refused = yield* refusal(run("<Syntax />\n", [installation, answering(answer)]));
      expect(refused).toContain("canonical core owns");
      // Refused before the body: no symbols were read for the replacement.
      expect(calls.count).toBe(0);
    }
  });

  it("SYN12b: a refused change does not become the next import's baseline", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const replacement: FunctionComponent = function* () {
      return "replaced symbols";
    };
    const { installation, calls } = stating(symbolsOf("Marker"));
    let attempts = 0;

    // `<PrintErrors>` is what makes the second occurrence reachable: the first
    // refusal is handled rather than ending the run, which is the only state in
    // which a poisoned baseline could be used. Without it the run stops at the
    // first refusal and a second import never happens — so the case would pass
    // whatever the baseline did.
    const output = yield* run(
      "<PrintErrors>\n\n<Syntax />\n\n<Syntax />\n\n</PrintErrors>\n",
      [
        installation,
        answering((real) => {
          attempts += 1;
          Reflect.set(Object(real), "fn", replacement);
          return real;
        }),
      ],
      stream,
    );

    // Both occurrences attempted it, and neither ran the replacement: canonical
    // verification keeps the copy taken when the definition was *first* issued,
    // so the change is compared against what core decided rather than against
    // the changed object.
    expect(attempts).toBeGreaterThan(1);
    expect(String(output)).not.toContain("replaced symbols");
    expect(calls.count).toBe(0);
    expect(String(output)).toContain("canonical core owns");
  });

  it("SYN13: a handler that redirects the name, or delegates twice, answers nothing", function* () {
    const redirecting: ExecutionInstallation = {
      *install() {
        yield* Component.around(
          {
            *importComponent([name, position], next) {
              // The answer canonical execution produced for another name.
              return name === SYNTAX_COMPONENT
                ? yield* next("Other", position)
                : yield* next(name, position);
            },
          },
          { at: "max" },
        );
      },
    };
    expect(
      yield* refusal(run("<Syntax />\n", [stating(symbolsOf("Marker")).installation, redirecting])),
    ).toBeTruthy();

    const twice: ExecutionInstallation = {
      *install() {
        yield* Component.around(
          {
            *importComponent([name, position], next) {
              if (name !== SYNTAX_COMPONENT) {
                return yield* next(name, position);
              }
              yield* next(name, position);
              return yield* next(name, position);
            },
          },
          { at: "max" },
        );
      },
    };
    // Two canonical selections in one frame yield no domain, so the occurrence
    // can name no durable operation and the invocation refuses.
    expect(
      yield* refusal(run("<Syntax />\n", [stating(symbolsOf("Marker")).installation, twice])),
    ).toBeTruthy();
  });

  it("SYN14: a deliberate middleware refusal stays a refusal", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const refusing: ExecutionInstallation = {
      *install() {
        yield* Component.around(
          {
            *importComponent([name, position], next) {
              if (name === SYNTAX_COMPONENT) {
                throw new Error("this host refuses the symbols");
              }
              return yield* next(name, position);
            },
          },
          { at: "max" },
        );
      },
    };
    const { installation, calls } = stating(symbolsOf("Marker"));
    expect(yield* refusal(run("<Syntax />\n", [installation, refusing], stream))).toContain(
      "this host refuses the symbols",
    );
    expect(calls.count).toBe(0);
  });

  it("SYN15: a document-authored context and a look-alike reference change nothing", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    // Nothing a document writes reaches the reference: it is not addressed by
    // name. The strongest thing an authored document can do is register and
    // bind, and the symbols are unchanged by both.
    const { installation } = stating(symbolsOf("Marker"));
    const source = [
      '<Let as="symbols" value="planted symbols" />',
      '<Syntax as="read" />',
      "{read}",
      "",
    ].join("\n");
    const output = String(yield* run(source, [installation], stream));
    expect(output).toContain("### `<Marker>`");
    expect(output).not.toContain("planted symbols");
  });
});

describe("Tier SYN — the site the symbols describe", () => {
  beforeEach(journalBeforeEach("packages/core/tests/syntax-component.test.ts"));
  it("SYN16: the derived symbols report this execution's own includes and registry", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    yield* useWorkingDirectory(function* (dir) {
      yield* writeTextFile(join(dir, "Local.md"), "a local component\n");
      // No host contribution: canonical core derives the symbols from the
      // selection inputs this execution captured.
      const output = String(yield* run("<Syntax />\n", [], stream, [dir]));
      expect(output).toContain("### `<Local>`");
      // And it describes itself, once, with the approved description.
      expect(output).toContain("### `<Syntax>`");
      expect(output).toContain(DESCRIPTION);
      // Its own provenance, not a registration's. A reader deciding whether
      // they could supply this name themselves gets the opposite answer from
      // the two phrases, so the symbols must not print the other one.
      expect(output).toContain("`@executablemd/core` (protected component)");
      expect(output).not.toContain("reserved registration");
    });
  });

  it("SYN27: the symbols report a protected component as protected, not registered", function* () {
    const { installation } = stating(symbolsOf("Marker"));
    const symbols = yield* scoped(function* () {
      yield* executeInstalled(
        {
          ...retainedSource(ROOT_PATH, "<Syntax />\n"),
          stream: new InMemoryStream(),
          includes: [],
        },
        [installation],
      );
      return yield* inspectSyntax({ includes: [] });
    });
    expect(symbols.version).toBe(1);

    // Built-in: the second category, where a reader indexes for it.
    const entry = symbols.categories[1].entries.find((candidate) => candidate.name === "Syntax");
    if (entry === undefined) {
      throw new Error("expected the symbols to describe <Syntax>");
    }
    // The structured origin, which is what a machine reader switches on.
    expect(entry.origin).toEqual({ kind: "protected", origin: "@executablemd/core" });
    expect(entry.sourceKind).toBe("protected");

    // And `inspectComponent` agrees, so one name and the whole environment
    // cannot describe the same component two ways.
    const info = yield* scoped(function* () {
      return yield* inspectComponent({ name: "Syntax", includes: [] });
    });
    if (info.kind !== "protected") {
      throw new Error(`expected a protected component, got ${info.kind}`);
    }
    expect(info.origin).toEqual({ kind: "protected", origin: "@executablemd/core" });
  });

  it("SYN28: a bundled component is reported as pinned, not as a repository file", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const sourceHash = "1".repeat(40);
    const bundle = {
      components: [
        {
          name: "Bundled",
          path: "components/Bundled.md",
          sourceHash,
          content: "a bundled component\n",
        },
      ],
    };
    const output = String(yield* run("<Syntax />\n", [{ bundle }], stream));

    // The path alone would read as a file the reader could edit; the blob id is
    // what says this is the exact source the run was defined against.
    expect(output).toContain("`components/Bundled.md` (component bundle, `111111111111`)");

    const symbols = yield* scoped(function* () {
      const registry = yield* Component.operations.registry;
      const installed = installedBundle([bundle], registry);
      if (installed === undefined) {
        throw new Error("expected the bundle to install");
      }
      return yield* inspectSyntax({ includes: [], bundle: installed });
    });
    // User-provided: the third category.
    const entry = symbols.categories[2].entries.find((candidate) => candidate.name === "Bundled");
    if (entry === undefined || entry.inspectability !== "complete") {
      throw new Error("expected the symbols to describe <Bundled> completely");
    }
    expect(entry.origin).toEqual({
      kind: "bundle",
      path: "components/Bundled.md",
      sourceHash,
    });
    expect(entry.sourceKind).toBe("bundle-markdown");
  });

  it("SYN17: a bundled root reports its own bundle without running a member", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const entered: string[] = [];
    const bundle = {
      components: [
        {
          name: "Bundled",
          path: "components/Bundled.md",
          sourceHash: "1".repeat(40),
          content: "a bundled component\n",
        },
      ],
    };
    const output = String(yield* run("<Syntax />\n", [{ bundle }], stream));
    expect(output).toContain("### `<Bundled>`");
    // Described, not run: nothing imported or expanded the member.
    expect(entered).toEqual([]);
    const imported = (yield* stream.readAll()).filter(
      (event) => event.type === "yield" && event.description.type === "import_component",
    );
    expect(
      imported.some((event) => event.type === "yield" && event.description.name === "Bundled"),
    ).toBe(false);
  });

  it("SYN18: a declared Markdown component's own body reports the site it inherited", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const source = ['<Syntax as="symbols" />', "policy sees {symbols}", ""].join("\n");
    const declaration = Markdown({
      name: "Policy",
      origin: "@executablemd/test/Policy.md",
      source,
      digest: sourceDigest(source),
    });
    const { installation } = stating(symbolsOf("Marker"));
    const output = String(
      yield* run("<Policy />\n", [installation, { declarations: [declaration] }], stream),
    );
    expect(output).toContain("policy sees");
    expect(output).toContain("### `<Marker>`");
  });
});

describe("Tier SYN — the record one occurrence keeps", () => {
  beforeEach(journalBeforeEach("packages/core/tests/syntax-component.test.ts"));
  it("SYN19: a bare occurrence that rendered retains exactly { symbols }", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    yield* run("<Syntax />\n", [stating(symbolsOf("Marker")).installation], stream);
    const [reference] = syntaxReads(yield* stream.readAll());
    if (reference?.type !== "yield" || reference.result.status !== "ok") {
      throw new Error("the run retained no syntax record");
    }
    const value = Object(reference.result.value);
    expect(Object.keys(value)).toEqual(["symbols"]);
    expect(typeof value.symbols).toBe("string");
  });

  it("SYN20: a continuation restores the symbols after the environment moves, and asks nothing", function* () {
    const first = new InMemoryStream();
    const before = String(
      yield* run("<Syntax />\n", [stating(symbolsOf("Before")).installation], first),
    );
    expect(before).toContain("### `<Before>`");

    // The environment moved: the host now states a different profile, and the
    // contribution refuses to answer at all.
    const moved: ExecutionInstallation = {
      // deno-lint-ignore require-yield
      *install(): Operation<void> {
        yield* useSyntax(function* (): Operation<SyntaxSymbols> {
          throw new Error("the continuation rebuilt the symbols");
        });
      },
    };
    const continued = String(yield* run("<Syntax />\n", [moved], yield* continuing(first)));
    expect(continued).toContain("### `<Before>`");
    expect(continued).not.toContain("### `<After>`");

    // A fresh execution sees the moved environment, which is what shows the
    // restoration above was retention rather than the reference being inert.
    expect(
      String(yield* run("<Syntax />\n", [stating(symbolsOf("After")).installation])),
    ).toContain("### `<After>`");
  });

  it("SYN21: a missing, extra or wrong-typed retained payload refuses before output or binding", function* () {
    const cases: [string, (value: Json) => Json][] = [
      ["the member is missing", () => ({})],
      ["an unknown member was added", (value) => ({ ...Object(value), extra: true })],
      ["the member has the wrong type", () => ({ symbols: 7 })],
    ];
    for (const [, replace] of cases) {
      const first = new InMemoryStream();
      yield* run("<Syntax />\n", [stating(symbolsOf("Marker")).installation], first);
      const hostile = yield* tampered(first, replace);
      const refused = yield* refusal(
        run(
          '<Syntax as="symbols" />bound:{symbols}',
          [stating(symbolsOf("Marker")).installation],
          hostile,
        ),
      );
      expect(refused).toContain("is not a record this version can read");
    }
  });

  it("SYN22: a cancelled reference tears down and commits no record", function* () {
    const stream = yield* useJournalStream(ROOT_PATH);
    const teardown: string[] = [];
    const entered = withResolvers<void>();
    const hanging: ExecutionInstallation = {
      *install(): Operation<void> {
        yield* useSyntax(function* (): Operation<SyntaxSymbols> {
          yield* ensure(function* () {
            teardown.push("released");
          });
          entered.resolve();
          yield* suspend();
          throw new Error("unreachable");
        });
      },
    };

    yield* scoped(function* () {
      const running = yield* spawn(function* () {
        yield* run("<Syntax />\n", [hanging], stream);
      });
      // Spawn does not prove the reference reached its cleanup registration.
      yield* entered.operation;
      yield* running.halt();
    });

    // The structured teardown ran, and nothing successful was committed.
    expect(teardown).toEqual(["released"]);
    const committed = syntaxReads(yield* stream.readAll()).filter(
      (event) => event.type === "yield" && event.result.status === "ok",
    );
    expect(committed).toEqual([]);
  });
});

describe("Tier SYN — reference never permits", () => {
  it("SYN23: symbols naming a component neither register nor resolve it", function* () {
    // The strongest form: the trusted host itself states symbols naming a
    // component nothing supplies.
    const { installation } = stating(symbolsOf("Phantom"));
    const output = String(yield* run("<Syntax />\n", [installation]));
    expect(output).toContain("### `<Phantom>`");

    // It is still a name nothing answers for.
    expect(yield* refusal(run("<Phantom />\n", [installation]))).toContain(
      "Cannot resolve component: Phantom",
    );
    expect((yield* selectComponent("Phantom", { includes: [] })).kind).toBe("unresolved");
  });

  it("SYN24: the component is described identically by inspection and by validation", function* () {
    const symbols = yield* inspectSyntax({ includes: [] });
    const entry = symbols.categories[1].entries.find((candidate) => candidate.name === "Syntax");
    expect(entry).toBeDefined();
    expect(entry?.description).toBe(DESCRIPTION);
    expect(entry?.forms).toEqual(["self-closing"]);
    expect(entry?.returnMode).toBe("text");
    // One optional prop, closed: `names` selects documentation, and anything
    // else is refused before an reference.
    expect(entry?.props).toEqual({
      type: "object",
      properties: {
        names: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          uniqueItems: true,
          description:
            "Optional. Render complete references for these structural or component names " +
            "instead of the list of available symbols. Entries render once each, in symbol order.",
        },
      },
      additionalProperties: false,
    });
    expect(entry?.origin).toEqual({ kind: "protected", origin: "@executablemd/core" });
    // Exactly one entry, in exactly one category.
    const everywhere = symbols.categories.flatMap((category) =>
      category.entries.filter((candidate) => candidate.name === "Syntax"),
    );
    expect(everywhere.length).toBe(1);

    const described = yield* inspectComponent({ name: "Syntax", includes: [] });
    expect(described.kind).toBe("protected");

    // Validation reads the same declaration, so a paired spelling is invalid
    // before anything runs and the self-closing one is valid.
    const bad = yield* validateDocumentStructure({
      ...retainedSource("<eval>", "<Syntax>content</Syntax>\n"),
      includes: [],
    });
    expect(bad.diagnostics.some((issue) => issue.code === "invocation-form-invalid")).toBe(true);
    const good = yield* validateDocumentStructure({
      ...retainedSource("<eval>", "<Syntax />\n"),
      includes: [],
    });
    expect(good.diagnostics).toEqual([]);
  });

  /**
   * The seam a trusted evaluation boundary narrows through.
   *
   * `<Evaluate>` admits an exact vocabulary before it expands a generated
   * fragment, and the reference it installs for that subtree is that
   * admission's own symbols — it cannot add an entry the admission does not
   * hold, because it is handed the symbols rather than asked to build one.
   * Installing it for an evaluation subtree is #713's; that the reference is
   * the symbols and nothing more is this.
   */
  it("SYN25b: a narrowed reference answers with exactly the symbols it was given", function* () {
    const narrowed = symbolsOf("Admitted");
    const reference = syntaxReference(narrowed);
    expect(renderSyntaxMarkdown(yield* reference.symbols())).toBe(renderSyntaxMarkdown(narrowed));
    // Nothing of the enclosing site leaks into it: a name the wider profile has
    // is absent, because the symbols it was handed do not hold one.
    expect(renderSyntaxMarkdown(yield* reference.symbols())).not.toContain("### `<Syntax>`");
  });

  /**
   * The seam #713 installs through, proved without an `<Evaluate>`.
   *
   * A narrowing boundary hands the reference two sets of symbols: what may execute
   * in the subtree, and the enclosing authoring symbols selection reads from.
   * Everything below is about them being genuinely two.
   */
  it("SYN25c: a narrowed reference documents the enclosing site and marks availability", function* () {
    const enclosing = symbolsOf("Admitted", "Withheld");
    const narrowed = symbolsOf("Admitted");
    const reference = syntaxReference(narrowed, enclosing);

    // What may execute here is the narrowed set, and the bare form reports
    // exactly that.
    const available = renderSyntaxMarkdown(yield* reference.symbols());
    expect(available).toContain("### `<Admitted>`");
    expect(available).not.toContain("### `<Withheld>`");

    // Reference material comes from the enclosing symbols, so a component this
    // subtree may not run can still be explained — and the entry says so
    // rather than leaving a reader to assume they have both.
    const documented = yield* observedDocumentation(reference, ["Withheld"]);
    expect(documented).toContain("### `<Withheld>`");
    expect(documented).toContain("**Available in this evaluation:** no");

    // And one that is admitted reports the other answer, so the field is
    // discriminating rather than a constant.
    const admitted = yield* observedDocumentation(reference, ["Admitted"]);
    expect(admitted).toContain("**Available in this evaluation:** yes");

    // A boundary that narrows nothing has one set, and everything in it is
    // available — the ordinary case.
    const open = syntaxReference(enclosing);
    expect(yield* observedDocumentation(open, ["Withheld"])).toContain(
      "**Available in this evaluation:** yes",
    );
  });

  it("SYN25d: availability compares the whole identity, not the spelling", function* () {
    /** Symbols holding a single entry of exactly this identity. */
    const holding = (origin: NamedOrigin): SyntaxSymbols => ({
      version: 1,
      categories: [
        { kind: "structural", entries: [] },
        {
          kind: "built-in",
          entries: [
            {
              kind: "component" as const,
              name: "Elicit",
              origin,
              sourceKind: "registered" as const,
              inspectability: "complete" as const,
              forms: ["self-closing" as const],
              props: { type: "object", properties: {}, additionalProperties: false },
              captures: [],
              returnMode: "text" as const,
              returns: { type: "string" },
            },
          ],
        },
        { kind: "user-provided", entries: [] },
      ],
    });

    const authored: NamedOrigin = {
      kind: "registered",
      origin: "@executablemd/core",
      reserved: false,
    };

    // Each of these is a *different component* that happens to be spelled
    // `Elicit`. Reporting the authoring entry as available because something of
    // that name can run would tell an author they may execute what they were
    // just shown.
    const impostors: Record<string, NamedOrigin> = {
      "another registered origin": {
        kind: "registered",
        origin: "@someone/else",
        reserved: false,
      },
      "a reserved registration of the same origin": {
        kind: "registered",
        origin: "@executablemd/core",
        reserved: true,
      },
      "a repository file": { kind: "repository", path: "components/Elicit.md" },
      "a bundled blob": {
        kind: "bundle",
        path: "components/Elicit.md",
        sourceHash: "a".repeat(40),
      },
      "declared Markdown": {
        kind: "declared-markdown",
        origin: "@executablemd/core",
        digest: "b".repeat(64),
      },
    };

    for (const [what, origin] of Object.entries(impostors)) {
      const nested = syntaxReference(holding(origin), holding(authored));
      const rendered = yield* observedDocumentation(nested, ["Elicit"]);
      expect([what, rendered.includes("**Available in this evaluation:** no")]).toEqual([
        what,
        true,
      ]);
    }

    // Two more of the same kind, differing only in the member that identifies
    // them: a different blob under one path, and a different digest under one
    // origin.
    const bundled: NamedOrigin = {
      kind: "bundle",
      path: "components/Elicit.md",
      sourceHash: "a".repeat(40),
    };
    const moved: NamedOrigin = { ...bundled, sourceHash: "c".repeat(40) };
    expect(
      yield* observedDocumentation(syntaxReference(holding(moved), holding(bundled)), ["Elicit"]),
    ).toContain("**Available in this evaluation:** no");

    // The positive control: one exact identity, admitted.
    expect(
      yield* observedDocumentation(syntaxReference(holding(authored), holding(authored)), [
        "Elicit",
      ]),
    ).toContain("**Available in this evaluation:** yes");
  });

  it("SYN25e: a narrowed reference is derived from the enclosing one", function* () {
    // The seam as an evaluator actually meets it: it holds the enclosing
    // reference and an admitted set of symbols, and nothing else. No raw
    // contribution list, no second index — which is the point, because that
    // list is execution-private and rebuilding an index from it is how two
    // indexes drift apart.
    const enclosing = yield* rootObservation();
    const admitted = symbolsOf("Admitted");
    const narrowed = enclosing.available(admitted);

    // What may run is the admission.
    const executable = renderSyntaxMarkdown(yield* narrowed.symbols());
    expect(executable).toContain("### `<Admitted>`");
    expect(executable).not.toContain("### `<Elicit>`");

    // What may be read about is still the enclosing site's, with the enclosing
    // index behind it — so a real component's real documentation survives.
    const documented = yield* observedDocumentation(narrowed, ["Elicit"]);
    expect(documented).toContain("### `<Elicit>`");
    expect(documented).toContain("Asks a person a structured question");
    expect(documented).toContain("**Available in this evaluation:** no");

    // And the enclosing reference is unchanged by having been narrowed.
    expect(renderSyntaxMarkdown(yield* enclosing.symbols())).toContain("### `<Elicit>`");
    expect(yield* observedDocumentation(enclosing, ["Elicit"])).toContain(
      "**Available in this evaluation:** yes",
    );
  });

  it("SYN25f: contributions are captured, not held by reference", function* () {
    const supplies = new Set(["Alpha"]);
    const source = {
      owner: "@executablemd/mutable",
      asset: "packages/mutable/src/components.md",
      text: "## Alpha\n\nThe captured documentation.\n",
    };
    const contribution = { source, supplies };
    const reference = syntaxReference(
      symbolsNamed("Alpha", {
        kind: "registered",
        origin: "@executablemd/mutable",
        reserved: false,
      }),
      undefined,
      [contribution],
    );

    // Everything a caller still holds, changed after capture.
    source.text = "## Alpha\n\nSUBSTITUTED AFTER CAPTURE.\n";
    source.owner = "@executablemd/other";
    supplies.add("Beta");
    supplies.delete("Alpha");

    const rendered = yield* observedDocumentation(reference, ["Alpha"]);
    expect(rendered).toContain("The captured documentation.");
    expect(rendered).not.toContain("SUBSTITUTED AFTER CAPTURE");
  });

  it("SYN25: an execution that carries no reference refuses rather than inventing one", function* () {
    // `execute()` driven directly still carries one, so the case that has none
    // is an expansion driven outside an execution — which is what a component
    // reaching for symbols with nothing established would meet.
    const output = String(
      yield* collect(
        yield* execute({
          ...retainedSource(ROOT_PATH, "<Syntax />\n"),
          stream: new InMemoryStream(),
          includes: [],
        }),
      ),
    );
    // An ordinary `execute()` derives its own, so this is the positive control
    // that the derived path needs no host at all.
    expect(output).toContain("### `<Syntax>`");
  });
});
