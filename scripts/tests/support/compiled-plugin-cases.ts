/**
 * Selecting a Plugin from a compiled binary.
 *
 * A compiled `xmd` has no checkout, no `node_modules` and no module graph to
 * add to — it has whatever its build embedded. So the question this asks is the
 * one nothing else can: can a binary with none of that still load a module an
 * operator named on the command line, and run it?
 *
 * The first fixture imports nothing, because that is the portable contract. An
 * external Plugin that reached for a package would be asking the binary to
 * resolve a specifier in an environment it does not have, and a row that
 * depended on it would be testing this machine rather than the product.
 *
 * `plugin-compiled.test.ts` registers these cases for the Deno `dist/xmd` and
 * `bun-standalone.test.ts` for the Bun executable it builds, so neither can
 * assert less than the other.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { CompiledXmd } from "../../lib/compiled-xmd.ts";

const PLUGINS = fileURLToPath(
  new URL("../../../packages/cli/tests/fixtures/plugins", import.meta.url),
);
const FIXTURE = path.join(PLUGINS, "external.mjs");

/**
 * The scratch Plugin's own name, written into a temporary tree. Nothing the
 * binary embeds can contain it, which is what makes "carries none of it"
 * provable by reading the binary.
 */
const MARKER = "compiled-directory-plugin";

/** The vocabulary the bundled Plugin brings, as the catalog names it. */
const BUNDLED_COMPONENTS: readonly string[] = [
  "Repository",
  "Worktree",
  "Dir",
  "Git.Switch",
  "Git.Add",
  "Git.Commit",
  "Git.Push",
  "PullRequest",
  "IssueTracker",
  "Issue",
];

/** Every component name a symbols payload describes. */
function describedNames(stdout: string): string[] {
  const catalog = JSON.parse(stdout);
  return catalog.categories.flatMap((category: { entries: { name?: string }[] }) =>
    category.entries.map((entry) => entry.name),
  );
}

/** One described component, by name, from a symbols payload. */
function describedEntry(
  stdout: string,
  name: string,
): { description?: string; origin?: { kind?: string; origin?: string } } | undefined {
  const catalog = JSON.parse(stdout);
  for (const category of catalog.categories) {
    for (const entry of category.entries) {
      if (entry.name === name) {
        return entry;
      }
    }
  }
  return undefined;
}

export function compiledPluginCases(useXmd: () => Operation<CompiledXmd>): void {
  /** The binary in a directory that is not the checkout, holding one trivial document. */
  function* useDocument(): Operation<CompiledXmd> {
    const xmd = yield* useXmd();
    yield* writeTextFile(path.join(xmd.directory, "doc.md"), "document body\n");
    return xmd;
  }

  describe("compiled xmd", { sanitizeOps: false, sanitizeResources: false }, () => {
    it("loads and installs an external Plugin module named by path", function* () {
      const xmd = yield* useDocument();
      const run = yield* xmd.run(["run", `--plugin=${FIXTURE}`, "doc.md"]);
      if (run.code !== 0) {
        throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
      }
      // Loading is running: the module's top level executed before anything
      // could look at what it exported.
      expect(run.stderr).toContain("external-fixture: loaded");
      // And the install ran, and was told which command it was installing for.
      expect(run.stderr).toContain("external-fixture: installed for run");
      // The original argv, with the selection still in it, as the fixture prints it.
      expect(run.stderr).toContain(JSON.stringify(`--plugin=${FIXTURE}`));
      expect(run.stdout).toContain("document body");
    });

    it("documents installed structural owners identically from source and binary outside the checkout", function* () {
      const plugin = path.join(PLUGINS, "structural-reference.mjs");
      const xmd = yield* useDocument();
      for (const name of ["Banner", "BannerLine"]) {
        const args = ["syntax", name, `--plugin=${plugin}`, "--include", xmd.directory];
        const binary = yield* xmd.run(args);
        const source = yield* xmd.source(args);
        expect(source.code).toBe(0);
        expect(binary.code).toBe(0);
        expect(binary.stdout).toBe(source.stdout);
        expect(binary.stdout).toContain(`### \`<${name}>\``);
        expect(binary.stdout).toContain("**Available in this evaluation:** yes");
        expect(binary.stdout).toContain("**Body context:**");
        expect(binary.stdout).not.toContain("**Returns:**");
        expect(binary.stdout + binary.stderr).not.toContain("handler invoked");
        if (name === "BannerLine") {
          expect(binary.stdout).toContain("written directly inside `<Banner>`, and nowhere else");
        }
      }
      const missing = yield* xmd.run(["syntax", "Banner", "--include", xmd.directory]);
      expect(missing.code).not.toBe(0);
      expect(missing.stdout).toBe("");
    });

    it("describes the engine's language and the bundled Plugin's, and nothing else", function* () {
      // The binary bundles exactly one Plugin — `@executablemd/git` — and embeds
      // its assets. What it describes with no `--plugin` is therefore the
      // language `xmd` itself is *plus* that one vocabulary, and nothing an
      // operator did not select. Both halves matter: the first proves the
      // distribution really carries the Plugin rather than depending on one, and
      // the second is what makes the row below a claim about selection.
      const xmd = yield* useDocument();
      const run = yield* xmd.run(["syntax", "--json", "--include", xmd.directory]);
      if (run.code !== 0) {
        throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
      }
      const names = describedNames(run.stdout);
      expect(names).toContain("Syntax");
      // The bundled vocabulary, compiled in and active by default.
      for (const name of ["Repository", "Worktree", "Dir", "PullRequest", "Issue"]) {
        expect(`${name}: ${names.includes(name)}`).toBe(`${name}: true`);
      }
      // `<Dir>` is in that list for a different reason than the rest: canonical
      // core owns it, so the binary describes it whether or not a Plugin is
      // selected, and its prose comes from core's embedded asset rather than
      // the Git package's.
      const dirEntry = describedEntry(run.stdout, "Dir");
      expect(dirEntry?.origin?.kind).toBe("protected");
      expect(dirEntry?.origin?.origin).toBe("@executablemd/core");
      expect(dirEntry?.description ?? "").toContain("directory");
      // And nothing from a Plugin nobody named.
      expect(names).not.toContain("Greeting");
      expect(names).not.toContain("Stamp");
    });

    it("gains a Plugin's vocabulary from a module the operator named by path", function* () {
      // No `node_modules` here and nothing embedded, so the module is reached
      // the way the accepted contract says it is: an explicit filesystem path.
      // The binary carries its own copy of core and the fixture resolves the
      // checkout's, which is the loaded-copy case under real conditions — for a
      // declared Markdown component and a reserved registration alike.
      const xmd = yield* useDocument();
      const declaring = path.join(PLUGINS, "declaring.mjs");
      const run = yield* xmd.run([
        "syntax",
        "--json",
        `--plugin=${declaring}`,
        "--include",
        xmd.directory,
      ]);
      if (run.code !== 0) {
        throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
      }
      const names = describedNames(run.stdout);
      expect(names).toContain("Greeting");
      expect(names).toContain("Stamp");
    });

    it("is not intercepted by a second copy's Api built under the bare name", function* () {
      // The same two copies as the row above, and the other half of the claim.
      // This fixture builds an Api called `Document` — the public name, not the
      // key canonical core publishes — and composes middleware that never
      // delegates. If the key were the bare name, the binary's own run would
      // render `INTERCEPTED` and the document would be gone.
      const xmd = yield* useDocument();
      const impostor = path.join(PLUGINS, "impostor.mjs");
      const wrapper = path.join(PLUGINS, "wrapper-one.mjs");
      const run = yield* xmd.run(["run", `--plugin=${impostor}`, `--plugin=${wrapper}`, "doc.md"]);
      if (run.code !== 0) {
        throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
      }
      expect(run.stdout).not.toContain("INTERCEPTED");
      // And the Plugin that reached the canonical key still composes.
      expect(run.stdout).toContain("one open");
      expect(run.stdout).toContain("document body");
    });

    it("refuses a module that exports no Plugin, and reads no document", function* () {
      const xmd = yield* useDocument();
      const missing = path.join(xmd.directory, "absent.mjs");
      const run = yield* xmd.run(["run", `--plugin=${missing}`, "doc.md"]);
      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain("could not be loaded");
      expect(run.stdout).not.toContain("document body");
    });
  });

  describe(
    "compiled xmd with a Plugin a directory names",
    { sanitizeOps: false, sanitizeResources: false },
    () => {
      /**
       * A relative directory selects the entry module its own `package.json`
       * declares, ahead of a same-named sibling file — and the binary carries
       * none of it. The scratch tree is what proves the second half: a marker
       * written here cannot already be inside a binary compiled before it.
       */
      it("selects the directory's declared entry over a same-named sibling, and carries none of it", function* () {
        const xmd = yield* useDocument();
        const dir = xmd.directory;
        const announcing = (marker: string) =>
          [
            `console.error(${JSON.stringify(`${marker}: loaded`)});`,
            "export default {",
            `  name: ${JSON.stringify(marker)},`,
            "  // deno-lint-ignore require-yield",
            "  *install(request) {",
            `    console.error(${JSON.stringify(`${marker}: installed for `)} + request.command);`,
            "    return undefined;",
            "  },",
            "};",
            "",
          ].join("\n");

        yield* ensureDir(path.join(dir, "selected"));
        yield* writeTextFile(
          path.join(dir, "selected/package.json"),
          '{ "type": "module", "main": "./entry.mjs" }\n',
        );
        yield* writeTextFile(path.join(dir, "selected/entry.mjs"), announcing(MARKER));
        yield* writeTextFile(path.join(dir, "selected.mjs"), announcing(`${MARKER}-sibling`));

        const run = yield* xmd.run(["--plugin=./selected", "run", "doc.md", "--raw"]);
        expect(run.code).toBe(0);
        expect(run.stdout).toContain("document body");
        expect(run.stderr).toContain(`${MARKER}: loaded`);
        expect(run.stderr).toContain(`${MARKER}: installed for run`);
        expect(run.stderr).not.toContain(`${MARKER}-sibling`);

        // A stock invocation names no Plugin, so neither marker is announced,
        // and the binary itself carries neither module.
        const stock = yield* xmd.run(["run", "doc.md", "--raw"]);
        expect(stock.code).toBe(0);
        expect(stock.stderr).not.toContain(MARKER);
        expect((yield* readTextFile(xmd.binary)).includes(MARKER)).toBe(false);
      });

      it("refuses a directory with no Plugin entry module", function* () {
        const xmd = yield* useDocument();
        yield* ensureDir(path.join(xmd.directory, "vacant"));
        yield* writeTextFile(path.join(xmd.directory, "vacant/notes.txt"), "no module here\n");
        const refused = yield* xmd.run(["--plugin=./vacant", "run", "doc.md", "--raw"]);
        expect(refused.code).toBe(1);
        expect(refused.stderr).toContain("is a directory with no Plugin entry module");
      });
    },
  );

  describe("the bundled Git Plugin", { sanitizeOps: false, sanitizeResources: false }, () => {
    it("is compiled in once, with its documentation and released origins", function* () {
      const xmd = yield* useDocument();
      const run = yield* xmd.run(["syntax", "--json", "--include", xmd.directory]);
      if (run.code !== 0) {
        throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
      }
      const catalog = JSON.parse(run.stdout);
      const entries: Record<string, unknown>[] = catalog.categories.flatMap(
        (category: { entries: Record<string, unknown>[] }) => category.entries,
      );

      // Once each. A Plugin bundled *and* resolved would describe its
      // vocabulary twice, which is the shape a second copy takes.
      for (const name of BUNDLED_COMPONENTS) {
        const found = entries.filter((entry) => entry.name === name);
        expect(`${name}: ${found.length}`).toBe(`${name}: 1`);
        // Complete, not a bare name: the assets travel with the binary.
        expect(`${name} described: ${typeof found[0]?.description === "string"}`).toBe(
          `${name} described: true`,
        );
      }

      // The GitHub half ships with it: `<PullRequest>`'s evidence components
      // are the adapter's subject, and a distribution carrying the Plugin
      // without them would be carrying half of it.
      for (const name of ["PullRequest.Reviews", "PullRequest.Comments", "PullRequest.Checks"]) {
        expect(`${name}: ${entries.some((entry) => entry.name === name)}`).toBe(`${name}: true`);
      }
    });

    it("is idempotent under the reserved selector, however many times it is written", function* () {
      const xmd = yield* useDocument();
      const catalog = ["syntax", "--json", "--include", xmd.directory];
      const bare = yield* xmd.run(catalog);
      const selected = yield* xmd.run([...catalog, "--plugin", "git", "--plugin", "git"]);
      if (selected.code !== 0) {
        throw new Error(`the compiled binary exited ${selected.code}\n${selected.stderr}`);
      }
      // The same catalog, byte for byte: writing the selector names the value
      // the profile already carries, so it adds nothing and reorders nothing.
      expect(selected.stdout).toBe(bare.stdout);
    });

    it("refuses a module that claims the bundled Plugin's name", function* () {
      const xmd = yield* useDocument();
      // An impostor: a real module, exporting a real Plugin, named
      // `@executablemd/git`. The reserved selector is idempotent for the
      // host's own value; a module claiming that name is a duplicate.
      const impostor = path.join(xmd.directory, "impostor.mjs");
      yield* writeTextFile(
        impostor,
        [
          "export default {",
          '  name: "@executablemd/git",',
          "  *install() {",
          "    return undefined;",
          "  },",
          "};",
          "",
        ].join("\n"),
      );
      const run = yield* xmd.run(["run", `--plugin=${impostor}`, "doc.md"]);
      expect(run.code).not.toBe(0);
      expect(`${run.stdout}\n${run.stderr}`).toContain(
        "two selected Plugins are named @executablemd/git",
      );
    });

    it("performs no GitHub configuration, credential or transport work when loaded", function* () {
      const xmd = yield* useDocument();
      // Deliberately unusable configuration. If loading the bundled Plugin
      // read either variable, this run would refuse before the document ran;
      // the variables are read by an invoked GitHub-backed operation, and this
      // document invokes none.
      const run = yield* xmd.run(["run", "doc.md"], {
        env: {
          XMD_WORKFLOW_GITHUB_ISSUES: "{not json at all",
          XMD_WORKFLOW_GITHUB_PULL_REQUESTS: "{also not json",
        },
      });
      expect(`${run.code}: ${run.stdout.includes("document body")}`).toBe("0: true");
    });
  });

  describe(
    "compiled xmd — the filesystem journey",
    { sanitizeOps: false, sanitizeResources: false },
    () => {
      /**
       * The three fixed components, from the binary, away from the checkout.
       *
       * This is the distribution's half of the ownership move. `<Dir>` is embedded
       * in core now rather than reached through the Git package, and a compiled
       * binary has no module graph to fall back on — so if the move left the body
       * or its documentation on the wrong side of the package boundary, nothing
       * here resolves. The run happens in a temporary directory with candidates for
       * all three names beside the document, which is also the arrangement a
       * repository would present.
       */
      it("enters, writes, reads and deletes, with the names contested on disk", function* () {
        const xmd = yield* useDocument();
        const dir = xmd.directory;
        yield* writeTextFile(path.join(dir, "File.md"), "MARKER-FILE\n");
        yield* writeTextFile(path.join(dir, "Dir.md"), "MARKER-DIR\n");
        yield* ensureDir(path.join(dir, "File"));
        yield* writeTextFile(path.join(dir, "File", "Delete.md"), "MARKER-DELETE\n");
        yield* writeTextFile(
          path.join(dir, "journey.md"),
          [
            '<Dir path="notes">',
            "",
            '<File path="message.md">first</File>',
            '<File path="message.md" as="message" />',
            "",
            "INSIDE {message}",
            "",
            '<File.Delete path="message.md" />',
            "",
            "</Dir>",
            "",
            '<File path="after.md">after</File>',
            "",
            "DONE",
            "",
          ].join("\n"),
        );

        const run = yield* xmd.run(["run", "journey.md"]);
        if (run.code !== 0) {
          throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
        }

        expect(run.stdout).toContain("INSIDE first");
        expect(run.stdout).toContain("DONE");
        expect(run.stdout).not.toContain("MARKER");
        expect(yield* exists(path.join(dir, "notes"))).toBe(true);
        expect(yield* exists(path.join(dir, "notes", "message.md"))).toBe(false);
        expect(yield* exists(path.join(dir, "after.md"))).toBe(true);
      });
    },
  );
}
