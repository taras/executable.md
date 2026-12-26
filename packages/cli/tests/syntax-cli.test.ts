/**
 * Tier SX — the `xmd syntax` command.
 *
 * Two halves, matching the command's own. The profile rows run in process,
 * because what they check is which declarations `xmd run` installs — an assertion about assembly, not about argv. The grammar, failure and delivery rows shell
 * out, so exit status, stdout and stderr are the ones an operator sees.
 *
 * Symbol behavior itself is Tier SY's; nothing here re-proves selection.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  cliRuntime,
  cliShellCommand,
  runCli,
  runShell,
  shellQuote,
} from "@executablemd/test-support/launch";
import { ensureDir, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { ensure, scoped, until } from "effection";
import type { Operation } from "effection";
import { symlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { platform, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { API } from "@executablemd/runtime";
import {
  capturedDocumentation,
  CORE_COMPONENT_NAMES,
  documentationIndexFor,
} from "@executablemd/core";
import { Syntax } from "@executablemd/core/api";
import type { PropsSchema, SyntaxSymbols } from "@executablemd/core";
import {
  renderSyntaxJson,
  renderSyntaxMarkdown,
  syntaxSymbols,
  useCommandSyntax,
} from "../src/syntax.ts";
import { installPlugins } from "../src/plugin-host.ts";
import { BUNDLED_PLUGIN } from "../src/run-profile.ts";

function* useWorkspace<T>(
  files: Record<string, string>,
  body: (dir: string) => Operation<T>,
): Operation<T> {
  const dir = join(tmpdir(), `xmd-sx-${randomUUID()}`);
  return yield* scoped(function* () {
    yield* ensure(() => rm(dir, { recursive: true, force: true }));
    for (const [name, content] of Object.entries(files)) {
      const path = join(dir, name);
      yield* ensureDir(dirname(path));
      yield* writeTextFile(path, content);
    }
    return yield* body(dir);
  });
}

/**
 * A directory symlink, spelled the way the running platform accepts one. A
 * junction is what Windows gives an unprivileged process; everywhere else it is
 * an ordinary directory symlink.
 */
const DIRECTORY_LINK = platform() === "win32" ? "junction" : "dir";

function linkDirectory(target: string, path: string): Operation<void> {
  return until(symlink(target, path, DIRECTORY_LINK));
}

/** A workspace whose default include path holds a component of its own. */
const WORKSPACE: Record<string, string> = {
  "components/Default.md": "the default include path\n",
  "first/Shared.md": "---\ndescription: from the first include.\n---\n\nfirst\n",
  "second/Shared.md": "---\ndescription: from the second include.\n---\n\nsecond\n",
  "second/Only.md": "only in the second include\n",
};

function parseSymbols(text: string): SyntaxSymbols {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("the symbols are not an object");
  }
  const version = Reflect.get(parsed, "version");
  const categories = Reflect.get(parsed, "categories");
  if (version !== 1 || !Array.isArray(categories) || categories.length !== 3) {
    throw new Error("the symbols are not the version-1 shape");
  }
  return { version, categories: readCategories(categories) };
}

function readCategories(categories: unknown[]): SyntaxSymbols["categories"] {
  const [structural, builtIn, userProvided] = categories.map(readCategory);
  if (
    structural?.kind !== "structural" ||
    builtIn?.kind !== "built-in" ||
    userProvided?.kind !== "user-provided"
  ) {
    throw new Error("the symbol categories are not the fixed tuple");
  }
  return [
    { kind: "structural", entries: structural.entries },
    { kind: "built-in", entries: builtIn.entries },
    { kind: "user-provided", entries: userProvided.entries },
  ];
}

// deno-lint-ignore no-explicit-any
function readCategory(category: unknown): { kind: unknown; entries: any[] } {
  if (typeof category !== "object" || category === null) {
    throw new Error("a symbol category is not an object");
  }
  const entries = Reflect.get(category, "entries");
  if (!Array.isArray(entries)) {
    throw new Error("a symbol category has no entries");
  }
  return { kind: Reflect.get(category, "kind"), entries };
}

function names(entries: readonly { name: string }[]): string[] {
  return entries.map((entry) => entry.name);
}

/** One built-in entry carrying `props`, for a renderer row that supplies its own. */
function symbolsWith(props: PropsSchema): SyntaxSymbols {
  return {
    version: 1,
    categories: [
      { kind: "structural", entries: [] },
      {
        kind: "built-in",
        entries: [
          {
            kind: "component",
            name: "Awkward",
            origin: { kind: "registered", origin: "test", reserved: false },
            sourceKind: "registered",
            inspectability: "complete",
            forms: ["self-closing"],
            props,
            captures: [],
            returnMode: "text",
            returns: { type: "string" },
          },
        ],
      },
      { kind: "user-provided", entries: [] },
    ],
  };
}

/** The repository vocabulary, exactly as a document writes it. */
const COMPOSITION_NAMES = [
  "Repository",
  "Worktree",
  "Git.Switch",
  "Git.Add",
  "Git.Commit",
  "Git.Push",
  "Git.Files",
  "Git.Changes",
  "Git.Diff",
  "Git.File",
  "PullRequest",
  "PullRequest.Reviews",
  "PullRequest.Comments",
  "PullRequest.Checks",
  "GitHub.Search",
  // Expects the catalog to describe the listing.
  "GitHub.Actions.Runs",
  // Expects the catalog to describe the single read.
  "GitHub.Actions.Runs.Get",
  "Project.Fields",
  "Project.Items",
  "IssueTracker",
  "Issue",
] as const;

describe("Tier SX — the run profile the command describes", () => {
  it("SX1: names core, Agent and testing defaults, and <Session>", function* () {
    const catalog = yield* syntaxSymbols([]);
    const builtIn = names(catalog.categories[1].entries);

    for (const name of CORE_COMPONENT_NAMES) {
      expect(builtIn).toContain(name);
    }
    for (const name of [
      "Agent",
      "AgentProvider",
      "Prompt",
      "Session",
      "Session.Launch",
      "Testing",
      "AssertEquals",
      "AssertThrows",
      "Execution",
      "CollectOutput",
    ]) {
      expect(builtIn).toContain(name);
    }
    expect(catalog.categories[2].entries).toEqual([]);
  });

  it("SX1b: describes <Syntax> once, as the component canonical core owns", function* () {
    const catalog = yield* syntaxSymbols([]);
    const everywhere = catalog.categories.flatMap((category) =>
      category.entries.filter((entry) => entry.name === "Syntax"),
    );
    // Once, and in the built-in category: a name a document cannot take back is
    // not user-provided, and two entries would mean two tiers answered.
    expect(everywhere).toHaveLength(1);
    expect(names(catalog.categories[1].entries)).toContain("Syntax");

    const [entry] = everywhere;
    if (entry === undefined || entry.kind !== "component" || entry.inspectability !== "complete") {
      throw new Error("the symbols describe <Syntax> without a contract");
    }
    expect(entry.origin).toEqual({ kind: "protected", origin: "@executablemd/core" });
    expect(entry.sourceKind).toBe("protected");
    expect(entry.forms).toEqual(["self-closing"]);
    // One optional prop, closed: `names` selects documentation.
    expect(Object.keys((entry.props.properties ?? {}) as object)).toEqual(["names"]);
    expect(entry.props.additionalProperties).toBe(false);
    expect(entry.captures).toEqual([]);
    expect(entry.returnMode).toBe("text");
    expect(entry.description).toBe(
      "Inspect available components and control-flow constructs. `<Syntax />` lists the " +
        'symbols available here; `<Syntax names={["Elicit"]} />` renders selected documentation.',
    );
    expect(entry.as).toBe("Optional. Captures the rendered text instead of emitting it.");
  });

  it("ORC1: names the repository-composition components with their contracts", function* () {
    // Described because the profile carries the Plugin that declares them.
    // `xmd syntax` renders the run profile's vocabulary, and the repository
    // components are the bundled Plugin's rather than the engine's own.
    const catalog = yield* syntaxSymbols(
      [],
      yield* installPlugins([BUNDLED_PLUGIN], { command: "syntax", args: ["syntax"] }),
    );
    const entries = catalog.categories[1].entries;
    const builtIn = names(entries);

    for (const name of COMPOSITION_NAMES) {
      expect(builtIn).toContain(name);
    }

    // A complete contract, not a bare name: every one of them says what it is
    // for, which forms it takes, and what its props are.
    for (const name of COMPOSITION_NAMES) {
      const entry = entries.find((candidate) => candidate.name === name);
      expect(entry?.description ?? "").not.toBe("");
      expect(entry?.forms?.length ?? 0).toBeGreaterThan(0);
      // Registered rather than reserved, which is what makes a repository
      // component of the same name win.
      expect(entry?.origin).toEqual({
        kind: "registered",
        origin: "@executablemd/workflow/composition",
        reserved: false,
      });
    }

    // `<Dir>` is still part of this host's vocabulary, and it is no longer part
    // of the Plugin's: canonical core owns the name, so a bundled host
    // describes it once, with core's own origin.
    const everywhereDir = catalog.categories.flatMap((category) =>
      category.entries.filter((entry) => entry.name === "Dir"),
    );
    expect(everywhereDir).toHaveLength(1);
    expect(builtIn).toContain("Dir");
    expect(everywhereDir[0]?.origin).toEqual({ kind: "protected", origin: "@executablemd/core" });

    // The ones that produce a value say what `as` binds; the ones that render
    // nothing and produce nothing do not pretend to.
    expect(entries.find((entry) => entry.name === "Git.Commit")?.as).toContain("object id");
    expect(entries.find((entry) => entry.name === "PullRequest.Reviews")?.as).toContain("Required");
    expect(entries.find((entry) => entry.name === "Git.Push")?.as).toBe(undefined);
    // Checks each workflow-run read separately, so one cannot hide the other's metadata.
    for (const name of ["GitHub.Actions.Runs", "GitHub.Actions.Runs.Get"]) {
      // Looks up the entry once for its form and optional-binding checks.
      const entry = entries.find((candidate) => candidate.name === name);
      // Expects exactly the self-closing form, which is all the dispatcher accepts.
      expect(entry?.forms).toEqual(["self-closing"]);
      // Expects text return mode, which lets documents omit `as` and render JSON.
      expect(entry?.returnMode).toBe("text");
      // Expects the default string return schema when `as` is optional.
      expect(entry?.returns).toEqual({ type: "string" });
    }
    // Looks up the listing without changing the separate Get contract.
    const actionsRuns = entries.find((entry) => entry.name === "GitHub.Actions.Runs");
    // Preserves the maintainer's approved wording and inline example.
    expect(actionsRuns?.description).toBe(
      "List GitHub Actions runs for the current repository. " +
        '`<GitHub.Actions.Runs workflow="ci.yml" branch="main" paginate as="pages" />` ' +
        "reads all available pages of CI runs on `main`, starting at the first page.",
    );
    // Documents optional binding and JSON display for both listing modes.
    expect(actionsRuns?.as).toBe(
      "Optional. Binds one page with the total count and runs, or an ordered array of pages " +
        "with paginate enabled. Omit `as` to display the result as JSON.",
    );
    // Documents automatic pagination as an optional boolean prop.
    expect(actionsRuns?.props).toMatchObject({
      // Checks the boolean type and updated return wording.
      properties: {
        // Expects paginate to describe returning an ordered page array.
        paginate: {
          type: "boolean",
          description:
            "Follow GitHub's next page links starting at page and return an ordered array of pages.",
        },
      },
    });
    // Looks up the single read separately.
    const actionsRunGet = entries.find((entry) => entry.name === "GitHub.Actions.Runs.Get");
    // Preserves the maintainer's approved Get description verbatim.
    expect(actionsRunGet?.description).toBe(
      "Get a GitHub Actions run by ID in the current repository. " +
        '`<GitHub.Actions.Runs.Get id={30433642} as="run" />` returns the latest attempt for run `30433642`.',
    );
    // Verifies the approved optional `as` help for Get.
    expect(actionsRunGet?.as).toBe(
      "Optional. Binds the run record. Omit `as` to display the record as JSON.",
    );
    const projectItems = entries.find((entry) => entry.name === "Project.Items");
    expect(projectItems?.props).toMatchObject({
      properties: {
        fields: { type: "array", items: { type: "integer" } },
        timeoutSeconds: { type: "number", exclusiveMinimum: 0 },
      },
    });
  });

  it("ORC1: a repository component of the same name shadows the default", function* () {
    yield* useWorkspace(
      {
        "Worktree.md": [
          "---",
          "description: the repository's own Worktree",
          "---",
          "",
          "shadowed",
          "",
        ].join("\n"),
      },
      function* (dir) {
        const catalog = yield* syntaxSymbols([dir]);
        const provided = catalog.categories[2].entries.find((entry) => entry.name === "Worktree");
        expect(provided).toBeDefined();
        expect(names(catalog.categories[1].entries)).not.toContain("Worktree");
      },
    );
  });

  it("SX2: documents every complete built-in in the profile", function* () {
    const { catalog, docs } = yield* scoped(function* () {
      yield* useCommandSyntax([]);
      return {
        catalog: yield* Syntax.operations.symbols,
        docs: documentationIndexFor(yield* capturedDocumentation()),
      };
    });
    const undocumented = catalog.categories[1].entries.filter(
      (entry) =>
        !entry.description?.trim() && !docs.documentationFor(entry.name, entry.origin)?.trim(),
    );

    expect(names(undocumented)).toEqual([]);
  });

  it("SX2b: reports the testing contracts as they actually are", function* () {
    const catalog = yield* syntaxSymbols([]);
    const entries = catalog.categories[1].entries;

    const throws = entries.find((entry) => entry.name === "AssertThrows");
    // `message` is a capture, so it is deliberately absent from the schema —
    // which is exactly why the prose has to say it is required.
    expect(throws?.captures).toEqual(["message"]);
    expect(throws?.props.properties).toEqual({});
    expect(throws?.description).toContain("required");
    // The return binds by reference, so `as` receives the segment itself.
    expect(throws?.as).toContain("caught error segment");

    // An ordinary assertion returns its report, so `as` binds text — not the
    // outcome, which a failing assertion never returns at all.
    const equals = entries.find((entry) => entry.name === "AssertEquals");
    expect(equals?.as).toContain("diagnostic report");
    expect(equals?.returnMode).toBe("text");

    // A kind that reads expected children accepts both forms; one that refuses
    // them accepts one, and `assertions.test.ts` proves the refusal.
    expect(equals?.forms).toEqual(["self-closing", "paired"]);
    expect(entries.find((entry) => entry.name === "Assert")?.forms).toEqual(["self-closing"]);
    expect(entries.find((entry) => entry.name === "AssertMatch")?.forms).toEqual(["self-closing"]);
    expect(entries.find((entry) => entry.name === "AssertStringIncludes")?.forms).toEqual([
      "self-closing",
      "paired",
    ]);
  });

  it("SX2b: publishes no terminal-grid construct, and probes no terminal to say so", function* () {
    // Whatever this runtime can or cannot open, the language is the same, so
    // the one boundary a capability probe would cross is a trap here.
    const catalog = yield* scoped(function* () {
      yield* API.Process.around({
        // deno-lint-ignore require-yield
        *exec([options]): Operation<never> {
          throw new Error(`describing the syntax ran ${JSON.stringify(options.command)}`);
        },
      });
      return yield* syntaxSymbols([]);
    });
    const [structural, builtIn, userProvided] = catalog.categories;

    // The whole structural vocabulary this profile publishes, so a construct
    // returning to it has to be written down here.
    expect([...names(structural.entries)].sort()).toEqual([
      "All",
      "Answer",
      "Answers",
      "Break",
      "Case",
      "Catch",
      "Content",
      "Each",
      "Else",
      "Finally",
      "If",
      "Let",
      "Loop",
      "Output",
      "PrintErrors",
      "Return",
      "Spawn",
      "Switch",
      "Try",
    ]);
    for (const name of ["Terminal.Grid", "Terminal"]) {
      expect(names(builtIn.entries)).not.toContain(name);
      expect(names(userProvided.entries)).not.toContain(name);
    }
  });

  it("SX3: describes <Session> without minting an execution claimant", function* () {
    const catalog = yield* syntaxSymbols([]);
    const session = catalog.categories[1].entries.find((entry) => entry.name === "Session");

    // A registered default, described from the declaration a host makes: had
    // anything built the implementation it would have needed a claimant, and
    // there is no execution here to mint one.
    expect(session?.origin).toEqual({
      kind: "registered",
      origin: "@executablemd/core",
      reserved: false,
    });
    expect(session?.description).toBeDefined();
  });
});

describe("Tier SX — the renderers take a value", () => {
  it("SX4: renders both formats without reaching the filesystem", function* () {
    const catalog = yield* syntaxSymbols([]);

    const rendered = yield* scoped(function* () {
      yield* API.Fs.around({
        // deno-lint-ignore require-yield
        *readTextFile([path]) {
          throw new Error(`a renderer read ${path}`);
        },
        // deno-lint-ignore require-yield
        *stat([path]) {
          throw new Error(`a renderer stat'd ${path}`);
        },
        // deno-lint-ignore require-yield
        *lstat([path]) {
          throw new Error(`a renderer lstat'd ${path}`);
        },
        // deno-lint-ignore require-yield
        *glob([options]) {
          throw new Error(`a renderer walked ${options.root}`);
        },
      });
      return {
        markdown: renderSyntaxMarkdown(catalog),
        json: renderSyntaxJson(catalog),
      };
    });

    expect(rendered.markdown).toContain("## Built-in components");
    expect(rendered.json.endsWith("\n")).toBe(true);
  });

  it("SX4b: escapes a table cell that would otherwise shift the columns", function* () {
    const markdown = renderSyntaxMarkdown(
      symbolsWith({
        type: "object",
        properties: {
          "left|right": { type: "string", description: "a | in the description, and\na break" },
          plain: { type: ["string", "number"] },
        },
        required: ["left|right"],
        additionalProperties: false,
      }),
    );

    const rows = markdown.split("\n").filter((line) => line.startsWith("| `"));
    expect(rows).toEqual([
      "| `left\\|right` | `string` | yes | a \\| in the description, and a break |",
      "| `plain` | `string` \\| `number` | no |  |",
    ]);
    // Every row still has the four columns the header declares.
    for (const line of rows) {
      expect(line.split(/(?<!\\)\|/).length).toBe(6);
    }
  });

  it("SX5: renders the same bytes twice from the same symbols", function* () {
    const catalog = yield* syntaxSymbols([]);

    expect(renderSyntaxMarkdown(catalog)).toBe(renderSyntaxMarkdown(catalog));
    expect(renderSyntaxJson(catalog)).toBe(renderSyntaxJson(catalog));
  });

  it("SX6: renders the fixed category headings in order", function* () {
    const markdown = renderSyntaxMarkdown(yield* syntaxSymbols([]));
    const headings = [
      "## Built-in structural syntax",
      "## Built-in components",
      "## User-provided components",
    ];
    const positions = headings.map((heading) => markdown.indexOf(heading));

    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});

describe("Tier SX — the command line", { sanitizeOps: false, sanitizeResources: false }, () => {
  it("SX7: explicit includes replace the defaults, in caller order", function* () {
    yield* useWorkspace(WORKSPACE, function* (cwd) {
      const forward = yield* runCli(
        ["syntax", "--json", "--include", "first", "--include", "second"],
        { cwd },
      ).expect();
      const forwardCatalog = parseSymbols(forward.stdout);
      expect(names(forwardCatalog.categories[2].entries)).toEqual(["Only", "Shared"]);
      const shared = forwardCatalog.categories[2].entries.find((one) => one.name === "Shared");
      expect(shared?.origin).toEqual({ kind: "repository", path: "first/Shared.md" });
      // The default include path holds a component, and an explicit include
      // replaces the defaults rather than adding to them.
      expect(names(forwardCatalog.categories[2].entries)).not.toContain("Default");

      const reversed = yield* runCli(
        ["syntax", "--json", "--include", "second", "--include", "first"],
        { cwd },
      ).expect();
      const reversedShared = parseSymbols(reversed.stdout).categories[2].entries.find(
        (one) => one.name === "Shared",
      );
      expect(reversedShared?.origin).toEqual({ kind: "repository", path: "second/Shared.md" });
    });
  });

  it("SX8: falls back to components and . when no include is written", function* () {
    yield* useWorkspace(WORKSPACE, function* (cwd) {
      const { stdout } = yield* runCli(["syntax", "--json"], { cwd }).expect();
      const catalog = parseSymbols(stdout);

      expect(names(catalog.categories[2].entries)).toContain("Default");
    });
  });

  it("SX8b: an ordinary run observes its own profile and includes, and agrees with the command", function* () {
    yield* useWorkspace(
      {
        "components/Local.md": "---\ndescription: the first description.\n---\n\nlocal\n",
        "catalog.md": "<Syntax />\n",
      },
      function* (cwd) {
        // The same site, asked two ways: the command that describes an
        // environment, and a document running in it. A run that derived its
        // catalog from anything but its own captured inputs would disagree.
        const described = yield* runCli(["syntax"], { cwd }).expect();
        const observed = yield* runCli(["run", "catalog.md"], { cwd }).expect();
        expect(observed.stdout.trim()).toBe(described.stdout.trim());
        expect(observed.stdout).toContain("### `<Local>`");
        expect(observed.stdout).toContain("the first description.");
        // And the run really is describing the run profile it has, not a
        // reduced one: `<Plan>` is declared to every ordinary run.
        expect(observed.stdout).toContain("### `<Plan>`");

        // A fresh occurrence sees a moved environment. Nothing is cached across
        // executions, and the catalog is the working tree's rather than the
        // build's.
        yield* writeTextFile(
          join(cwd, "components/Local.md"),
          "---\ndescription: the second description.\n---\n\nlocal\n",
        );
        const again = yield* runCli(["run", "catalog.md"], { cwd }).expect();
        expect(again.stdout).toContain("the second description.");
        expect(again.stdout).not.toContain("the first description.");
      },
    );
  });

  it("SX9: reports an unusable include on stderr, exits 1, and prints no symbols", function* () {
    yield* useWorkspace({ components: "not a directory\n" }, function* (cwd) {
      const { code, stdout, stderr } = yield* runCli(["syntax", "--include", "components"], {
        cwd,
      }).join();

      expect(code).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain("components");
      expect(stderr).toContain("not a directory");
    });
  });

  it("SX16: `xmd syntax Elicit` renders the same text the named component does", function* () {
    const named = yield* runCli(["syntax", "Elicit", "--include", "."], { cwd: "." }).expect();

    // Metadata, then documentation, then availability — the detailed renderer,
    // not the compact catalog.
    expect(named.stdout).toContain("### `<Elicit>`");
    expect(named.stdout).toContain("Asks a person a structured question");
    expect(named.stdout).toContain("**Available in this evaluation:** yes");
    // Only the one asked for: the compact catalog's other entries are absent.
    expect(named.stdout).not.toContain("### `<File>`");

    // The compact form is untouched by the addition.
    const compact = yield* runCli(["syntax", "--include", "."], { cwd: "." }).expect();
    expect(compact.stdout).toContain("## Built-in components");
    expect(compact.stdout).not.toContain("Asks a person a structured question");

    // An unknown name refuses whole rather than printing a partial answer.
    const unknown = yield* runCli(["syntax", "Nonexistent", "--include", "."], {
      cwd: ".",
    }).join();
    expect(unknown.code).not.toBe(0);
    expect(unknown.stdout).toBe("");
  });

  it("SX16: named File.Copy shows concise usage and two required paths", function* () {
    const named = yield* runCli(["syntax", "File.Copy"], { cwd: "." }).expect();
    for (const text of [
      "**Forms:** `<File.Copy />`",
      "| `from` | `string` | yes |",
      "| `to` | `string` | yes |",
      [
        "Copy a file into an existing directory.",
        "",
        "```mdx",
        '<File.Copy from="reports/test.log" to="evidence/test.log" />',
        "```",
      ].join("\n"),
    ]) {
      expect(named.stdout).toContain(text);
    }
    expect(named.stdout.match(/Copy a file into an existing directory\./g)).toHaveLength(1);
    expect(named.stdout).not.toMatch(
      /replay|working directory|occupied destination|<\/File.Copy>/i,
    );
  });

  it("SX16: engine and selected installed structural names match canonical component references", function* () {
    const plugin = new URL("./fixtures/plugins/structural-reference.mjs", import.meta.url).pathname;
    for (const name of ["If", "All", "Banner", "BannerLine"]) {
      const options = ["--include", ".", `--plugin=${plugin}`];
      const command = yield* runCli(["syntax", name, ...options], { cwd: "." }).expect();
      const document = yield* runCli(
        ["run", "-e", `<Syntax names={[${JSON.stringify(name)}]} />`, ...options],
        { cwd: "." },
      ).expect();
      expect(document.stdout.trimEnd()).toBe(command.stdout.trimEnd());
      expect(command.stdout).toContain(`### \`<${name}>\``);
      expect(command.stdout).toContain("**Syntax:**");
      expect(command.stdout).not.toContain("**Returns:**");
      expect(command.stdout + command.stderr).not.toContain("handler invoked");
    }
    const missing = yield* runCli(["syntax", "Banner", "--include", "."], { cwd: "." }).join();
    expect(missing.code).not.toBe(0);
    expect(missing.stdout).toBe("");
  });

  it("SX17: the command and the component read one index, for every package", function* () {
    // `Prompt` is an Agent component: a different registration boundary from
    // core's own file, and the one that exposed this. The command assembled the
    // profile's contributions while a document's own named form fell back to a
    // core-only index, so one product answered the same question two ways.
    const command = yield* runCli(["syntax", "Prompt", "--include", "."], { cwd: "." }).expect();
    const document = yield* runCli(
      ["run", "-e", '<Syntax names={["Prompt"]} />', "--include", "."],
      { cwd: "." },
    ).expect();

    // The whole rendered result, not a phrase from it. Both surfaces render the
    // same text through the same renderer; they differ only in the trailing
    // newline a rendered document ends with, which is the presentation boundary
    // rather than the answer. Comparing substrings would pass just as happily
    // if one surface silently dropped the documentation and kept the heading.
    expect(document.stdout.trimEnd()).toBe(command.stdout.trimEnd());

    // And it is a real answer rather than two matching empties.
    expect(command.stdout).toContain("### `<Prompt>`");
    expect(command.stdout).toContain("Sends a prompt and renders the reply");
    expect(command.stdout).toContain("**Available in this evaluation:** yes");
    expect(command.stdout.length).toBeGreaterThan(400);
  });

  it("SX10: writes markdown by default and version-1 JSON with --json", function* () {
    yield* useWorkspace(WORKSPACE, function* (cwd) {
      const markdown = yield* runCli(["syntax", "--include", "first"], { cwd }).expect();
      expect(markdown.stdout).toContain("## Built-in structural syntax");
      expect(markdown.stdout).toContain("### `<Shared>`");
      expect(markdown.stdout).toContain("from the first include.");

      const json = yield* runCli(["syntax", "--json", "--include", "first"], { cwd }).expect();
      const catalog = parseSymbols(json.stdout);
      expect(catalog.version).toBe(1);
      expect(names(catalog.categories[2].entries)).toEqual(["Shared"]);
    });
  });

  it("SX10b: prints neither terminal-grid name as syntax, and a file claiming one as a component", function* () {
    yield* useWorkspace(
      {
        ...WORKSPACE,
        "components/Terminal.md": "---\ndescription: a repository terminal.\n---\n\npane\n",
        "components/Terminal/Grid.md": "---\ndescription: a repository grid.\n---\n\ngrid\n",
      },
      function* (cwd) {
        const markdown = yield* runCli(["syntax"], { cwd }).expect();
        // The structural section names every construct it publishes, and
        // neither of these is one of them.
        expect(markdown.stdout).toContain("## Built-in structural syntax");
        expect(markdown.stdout).not.toContain("<Terminal.Grid columns={2}>…</Terminal.Grid>");
        expect(markdown.stdout).not.toContain('<Terminal title="Shell" />');
        // They are printed — under the author's own components, with the
        // author's own descriptions.
        expect(markdown.stdout).toContain("## User-provided components");
        expect(markdown.stdout).toContain("### `<Terminal.Grid>`");
        expect(markdown.stdout).toContain("### `<Terminal>`");
        expect(markdown.stdout).toContain("a repository terminal.");
        expect(markdown.stdout).toContain("a repository grid.");

        const json = yield* runCli(["syntax", "--json"], { cwd }).expect();
        const [structural, builtIn, userProvided] = parseSymbols(json.stdout).categories;
        for (const name of ["Terminal.Grid", "Terminal"]) {
          expect(names(structural.entries)).not.toContain(name);
          expect(names(builtIn.entries)).not.toContain(name);
        }
        expect(userProvided.entries.find((entry) => entry.name === "Terminal")?.origin).toEqual({
          kind: "repository",
          path: "components/Terminal.md",
        });
        expect(
          userProvided.entries.find((entry) => entry.name === "Terminal.Grid")?.origin,
        ).toEqual({
          kind: "repository",
          path: "components/Terminal/Grid.md",
        });
      },
    );
  });

  it("SX12: succeeds with the defaults in a package tree full of directory links", function* () {
    yield* useWorkspace(
      {
        "components/Widget.md": "---\ndescription: a repository widget.\n---\n\nwidget\n",
        // A pnpm-shaped tree: real packages under a store, and the links into
        // it that every install creates.
        "node_modules/.pnpm/effection@4.0.0/node_modules/effection/mod.js": "export {};\n",
        "node_modules/.pnpm/zod@3.0.0/node_modules/zod/mod.js": "export {};\n",
      },
      function* (cwd) {
        yield* linkDirectory(
          join(cwd, "node_modules/.pnpm/effection@4.0.0/node_modules/effection"),
          join(cwd, "node_modules/effection"),
        );
        yield* linkDirectory(
          join(cwd, "node_modules/.pnpm/zod@3.0.0/node_modules/zod"),
          join(cwd, "node_modules/zod"),
        );

        // No `--include`: the defaults are `["components", "."]`, so `.` walks
        // the whole tree and reaches both links.
        const { code, stdout, stderr } = yield* runCli(["syntax", "--json"], { cwd }).join();

        expect(stderr).toBe("");
        expect(code).toBe(0);
        const catalog = parseSymbols(stdout);
        expect(names(catalog.categories[2].entries)).toEqual(["Widget"]);
      },
    );
  });

  it("SX11: the symbols are inspection, and plan is the command that writes with them", function* () {
    const { stdout } = yield* runCli(["--help"]).expect();

    expect(stdout).toContain("syntax");
    // `xmd plan` is the other reader of this catalog: it feeds the same
    // structured value to a generator rather than spawning this command and
    // parsing what it printed.
    expect(stdout).toMatch(/^\s+plan\s/m);
  });
});

/**
 * Tier SX — what a pipe receives.
 *
 * These rows shell out to a real pipeline rather than capturing a stream this
 * process owns, because the subject is the boundary itself: an operating-system
 * pipe holds about 64 KiB, and a catalog handed to a fire-and-forget
 * `process.stdout.write()` ends mid-token there while the same invocation
 * redirected to a file is whole. Nothing smaller than an oversize catalog
 * through an actual pipe tells the two apart.
 *
 * The two completeness rows are answered by Node and Bun, where that write
 * truncates at 80 and 64 KiB. Deno's own `process.stdout` flushes a pipe on the
 * way out, so it cannot distinguish them — a change verified under Deno alone
 * has not been verified. The closing-consumer row fails under all three.
 */
describe(
  "Tier SX — the catalog a pipe receives",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("SX13: the Markdown form arrives whole, and equals a file redirect", function* () {
      yield* useWorkspace(OVERSIZE, function* (cwd) {
        const { redirected, piped } = yield* deliveries([], cwd);

        expect(piped).toBe(redirected);
        expect(piped.lastIndexOf("### `<ZBeyondTheBuffer>`")).toBeGreaterThan(PIPE_BUFFER);
      });
    });

    it("SX14: the JSON form arrives whole, parses, and equals a file redirect", function* () {
      yield* useWorkspace(OVERSIZE, function* (cwd) {
        const { redirected, piped } = yield* deliveries(["--json"], cwd);

        expect(piped).toBe(redirected);
        const catalog = parseSymbols(piped);
        expect(catalog.version).toBe(1);
        expect(names(catalog.categories[2].entries)).toContain("ZBeyondTheBuffer");
        expect(piped.lastIndexOf(`"ZBeyondTheBuffer"`)).toBeGreaterThan(PIPE_BUFFER);
      });
    });

    it("SX18: a run's own output arrives whole, and equals a file redirect", function* () {
      // The same boundary, reached by the other command that writes a whole
      // result in one call: `xmd run` collects a piped document's output and
      // hands it over at the end, so an oversize document truncates exactly
      // where an oversize catalog did.
      yield* useWorkspace({ ...OVERSIZE, "catalog.md": "<Syntax />\n" }, function* (cwd) {
        const { redirected, piped } = yield* pipeDeliveries(["run", "catalog.md"], cwd);

        expect(piped).toBe(redirected);
        expect(piped.lastIndexOf("### `<ZBeyondTheBuffer>`")).toBeGreaterThan(PIPE_BUFFER);
      });
    });

    it("SX19: a consumer that closes a run's output early is not raised", function* () {
      yield* useWorkspace({ ...OVERSIZE, "catalog.md": "<Syntax />\n" }, function* (cwd) {
        const { stdout, stderr } = yield* runShell(
          `{ ${cliShellCommand(["run", "catalog.md"])}; echo "xmd-exit=$?" >&2; } | head -c 100`,
          { cwd },
        ).join();

        expect(stdout.length).toBe(100);
        // However the runtime reports the broken pipe, it is reported and not
        // raised: an unwatched write failure ends the process with one of these.
        expect(stderr).not.toContain("Unhandled 'error' event");
        expect(stderr).not.toContain("Uncaught");
        // Bun accepts a whole oversize write to a pipe whose reader has gone,
        // calling back without an error and leaving the stream neither errored
        // nor destroyed, so there is nothing for the run to report. Deno and
        // Node surface the refusal, and there the run fails on it rather than
        // passing a truncated document off as a whole one.
        if (cliRuntime() !== "bun") {
          expect(stderr).toContain("xmd-exit=1");
        }
      });
    });

    it("SX15: a consumer that closes early fails the command", function* () {
      yield* useWorkspace(OVERSIZE, function* (cwd) {
        // A pipeline reports its last stage's status, so the command's own
        // travels on stderr, which the closing consumer never held.
        const { stdout, stderr } = yield* runShell(
          `{ ${cliShellCommand(["syntax", "--json"])}; echo "xmd-exit=$?" >&2; } | head -c 100`,
          { cwd },
        ).join();

        expect(stdout.length).toBe(100);
        expect(stderr).toContain("xmd-exit=1");
        expect(stderr).toContain("stdout did not accept the whole output");
        // The broken pipe is reported, not raised: an unhandled write failure
        // ends the process with one of these instead.
        expect(stderr).not.toContain("Unhandled 'error' event");
        expect(stderr).not.toContain("Uncaught");
      });
    });
  },
);

/** What an operating-system pipe holds before a writer has to wait. */
const PIPE_BUFFER = 64 * 1024;

/**
 * A workspace whose catalog is past that buffer in both forms.
 *
 * The built-ins alone render about 89 KiB of JSON but only about 63 KiB of
 * Markdown, so the padding is what puts the *default* form past the boundary
 * too. `ZBeyondTheBuffer` sorts after every filler, which is how a row names
 * bytes that a truncated delivery could not contain.
 */
const OVERSIZE: Record<string, string> = {
  ...Object.fromEntries(
    Array.from({ length: 8 }, (_unused, index) => [
      `components/Filler${index}.md`,
      described(`filler ${index} ${"padding ".repeat(220)}`),
    ]),
  ),
  "components/ZBeyondTheBuffer.md": described("the entry past the pipe buffer."),
};

function described(description: string): string {
  return `---\ndescription: ${description}\n---\n\nbody\n`;
}

/**
 * A reader that takes one line at a time, so the writer blocks on a full pipe
 * long before the catalog ends. It reproduces its input byte for byte: both
 * renderers end every line, `IFS=` keeps the surrounding whitespace, and `-r`
 * keeps the backslashes.
 */
const SLOW_READER = `while IFS= read -r line; do printf '%s\\n' "$line"; done`;

/** The same invocation delivered twice: to a regular file, and through a pipe. */
function* deliveries(
  form: string[],
  cwd: string,
): Operation<{ redirected: string; piped: string }> {
  return yield* pipeDeliveries(["syntax", ...form], cwd);
}

/** The same, for any invocation whose whole result goes to stdout. */
function* pipeDeliveries(
  argv: string[],
  cwd: string,
): Operation<{ redirected: string; piped: string }> {
  const command = cliShellCommand(argv);
  const direct = join(cwd, "direct.out");
  const through = join(cwd, "piped.out");

  yield* runShell(`${command} > ${shellQuote(direct)}`, { cwd }).expect();
  const redirected = yield* readTextFile(direct);
  // Without this the comparison proves nothing: a catalog that fits in one
  // pipe buffer arrives whole however it was written.
  expect(redirected.length).toBeGreaterThan(PIPE_BUFFER);

  yield* runShell(`${command} | (${SLOW_READER}) > ${shellQuote(through)}`, { cwd }).expect();
  return { redirected, piped: yield* readTextFile(through) };
}
