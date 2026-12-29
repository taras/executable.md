/**
 * Selecting a Plugin from the compiled binary.
 *
 * A compiled `xmd` has no checkout, no `node_modules` and no module graph to
 * add to — it has whatever `deno compile` embedded. So the question this asks
 * is the one nothing else can: can a binary with none of that still load a
 * module an operator named on the command line, and run it?
 *
 * The fixture imports nothing, because that is the portable contract. An
 * external Plugin that reached for a package would be asking the binary to
 * resolve a specifier in an environment it does not have, and a row that
 * depended on it would be testing this machine rather than the product.
 *
 * It runs against `dist/xmd`, so `deno task build` has to have happened. A
 * missing binary is reported as the setup it is rather than as a failed assertion.
 */

import { launchEnvironment, runCli } from "@executablemd/test-support/launch";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { ensure, scoped, until } from "effection";
import { ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { timebox } from "@effectionx/timebox";
import type { ProcessResult } from "@effectionx/process";
import type { Operation } from "effection";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const BINARY = path.join(ROOT, "dist", "xmd");
const FIXTURE = path.join(ROOT, "packages/cli/tests/fixtures/plugins/external.mjs");
const TIMEOUT = 120_000;

/**
 * The scratch Plugin's own name, written into a temporary tree. Nothing the
 * binary embeds can contain it, which is what makes "carries none of it"
 * provable by reading the binary.
 */
const MARKER = "compiled-directory-plugin";

/** Run the compiled binary somewhere that is not the checkout. */
function* runBinary(
  args: readonly string[],
  cwd: string,
  env?: Record<string, string>,
): Operation<ProcessResult> {
  const attempt = yield* timebox<ProcessResult>(TIMEOUT, function* () {
    return yield* exec(BINARY, {
      arguments: [...args],
      cwd,
      ...(env === undefined ? {} : { env: launchEnvironment(env) }),
    }).join();
  });
  if (attempt.timeout) {
    throw new Error(`the compiled binary timed out running ${args.join(" ")}`);
  }
  return attempt.value;
}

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

/** A directory that is not the checkout, holding one trivial document. */
function* useElsewhere(body: (dir: string) => Operation<void>): Operation<void> {
  const dir = yield* until(mkdtemp(path.join(tmpdir(), "xmd-compiled-plugin-")));
  yield* ensure(() => rm(dir, { recursive: true, force: true }));
  yield* writeTextFile(path.join(dir, "doc.md"), "document body\n");
  yield* body(dir);
}

describe("compiled xmd", { sanitizeOps: false, sanitizeResources: false }, () => {
  it("loads and installs an external Plugin module named by path", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    yield* useElsewhere(function* (dir) {
      const run = yield* runBinary(["run", `--plugin=${FIXTURE}`, "doc.md"], dir);
      if (run.code !== 0) {
        throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
      }
      // Loading is running: the module's top level executed before anything
      // could look at what it exported.
      expect(run.stderr).toContain("external-fixture: loaded");
      // And the install ran, and was told which command it was installing for.
      expect(run.stderr).toContain("external-fixture: installed for run");
      // The original argv, with the selection still in it.
      expect(run.stderr).toContain(`"--plugin=${FIXTURE}"`);
      expect(run.stdout).toContain("document body");
    });
  });

  it("documents installed structural owners identically from source and binary outside the checkout", function* () {
    const plugin = path.join(ROOT, "packages/cli/tests/fixtures/plugins/structural-reference.mjs");
    yield* useElsewhere(function* (dir) {
      for (const name of ["Banner", "BannerLine"]) {
        const args = ["syntax", name, `--plugin=${plugin}`, "--include", dir];
        const binary = yield* runBinary(args, dir);
        const source = yield* runCli(args, { cwd: dir }).expect();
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
      const missing = yield* runBinary(["syntax", "Banner", "--include", dir], dir);
      expect(missing.code).not.toBe(0);
      expect(missing.stdout).toBe("");
    });
  });

  it("describes the engine's language and the bundled Plugin's, and nothing else", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    // The binary bundles exactly one Plugin — `@executablemd/git` — and embeds
    // its assets. What it describes with no `--plugin` is therefore the
    // language `xmd` itself is *plus* that one vocabulary, and nothing an
    // operator did not select. Both halves matter: the first proves the
    // distribution really carries the Plugin rather than depending on one, and
    // the second is what makes the row below a claim about selection.
    yield* useElsewhere(function* (dir) {
      const run = yield* runBinary(["syntax", "--json", "--include", dir], dir);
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
  });

  it("gains a Plugin's vocabulary from a module the operator named by path", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    // No `node_modules` here and nothing embedded, so the module is reached
    // the way the accepted contract says it is: an explicit filesystem path.
    // The binary carries its own copy of core and the fixture resolves the
    // checkout's, which is the loaded-copy case under real conditions — for a
    // declared Markdown component and a reserved registration alike.
    yield* useElsewhere(function* (dir) {
      const declaring = path.join(ROOT, "packages/cli/tests/fixtures/plugins/declaring.mjs");
      const run = yield* runBinary(
        ["syntax", "--json", `--plugin=${declaring}`, "--include", dir],
        dir,
      );
      if (run.code !== 0) {
        throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
      }
      const names = describedNames(run.stdout);
      expect(names).toContain("Greeting");
      expect(names).toContain("Stamp");
    });
  });

  it("is not intercepted by a second copy's Api built under the bare name", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    // The same two copies as the row above, and the other half of the claim.
    // This fixture builds an Api called `Document` — the public name, not the
    // key canonical core publishes — and composes middleware that never
    // delegates. If the key were the bare name, the binary's own run would
    // render `INTERCEPTED` and the document would be gone.
    yield* useElsewhere(function* (dir) {
      const impostor = path.join(ROOT, "packages/cli/tests/fixtures/plugins/impostor.mjs");
      const wrapper = path.join(ROOT, "packages/cli/tests/fixtures/plugins/wrapper-one.mjs");
      const run = yield* runBinary(
        ["run", `--plugin=${impostor}`, `--plugin=${wrapper}`, "doc.md"],
        dir,
      );
      if (run.code !== 0) {
        throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
      }
      expect(run.stdout).not.toContain("INTERCEPTED");
      // And the Plugin that reached the canonical key still composes.
      expect(run.stdout).toContain("one open");
      expect(run.stdout).toContain("document body");
    });
  });

  it("refuses a module that exports no Plugin, and reads no document", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    yield* useElsewhere(function* (dir) {
      const missing = path.join(dir, "absent.mjs");
      const run = yield* runBinary(["run", `--plugin=${missing}`, "doc.md"], dir);
      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain("could not be loaded");
      expect(run.stdout).not.toContain("document body");
    });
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
      if (!(yield* exists(BINARY))) {
        throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
      }
      yield* useElsewhere(function* (dir) {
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

        const run = yield* runBinary(["--plugin=./selected", "run", "doc.md", "--raw"], dir);
        expect(run.code).toBe(0);
        expect(run.stdout).toContain("document body");
        expect(run.stderr).toContain(`${MARKER}: loaded`);
        expect(run.stderr).toContain(`${MARKER}: installed for run`);
        expect(run.stderr).not.toContain(`${MARKER}-sibling`);

        // A stock invocation names no Plugin, so neither marker is announced,
        // and the binary itself carries neither module.
        const stock = yield* runBinary(["run", "doc.md", "--raw"], dir);
        expect(stock.code).toBe(0);
        expect(stock.stderr).not.toContain(MARKER);
        expect((yield* readTextFile(BINARY)).includes(MARKER)).toBe(false);
      });
    });

    it("refuses a directory with no Plugin entry module", function* () {
      if (!(yield* exists(BINARY))) {
        throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
      }
      yield* useElsewhere(function* (dir) {
        yield* ensureDir(path.join(dir, "vacant"));
        yield* writeTextFile(path.join(dir, "vacant/notes.txt"), "no module here\n");
        const refused = yield* runBinary(["--plugin=./vacant", "run", "doc.md", "--raw"], dir);
        expect(refused.code).toBe(1);
        expect(refused.stderr).toContain("is a directory with no Plugin entry module");
      });
    });
  },
);

describe("the bundled Git Plugin", { sanitizeOps: false, sanitizeResources: false }, () => {
  it("is compiled in once, with its documentation and released origins", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    yield* useElsewhere(function* (dir) {
      const run = yield* runBinary(["syntax", "--json", "--include", dir], dir);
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
  });

  it("is idempotent under the reserved selector, however many times it is written", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    yield* useElsewhere(function* (dir) {
      const bare = yield* runBinary(["syntax", "--json", "--include", dir], dir);
      const selected = yield* runBinary(
        ["syntax", "--json", "--include", dir, "--plugin", "git", "--plugin", "git"],
        dir,
      );
      if (selected.code !== 0) {
        throw new Error(`the compiled binary exited ${selected.code}\n${selected.stderr}`);
      }
      // The same catalog, byte for byte: writing the selector names the value
      // the profile already carries, so it adds nothing and reorders nothing.
      expect(selected.stdout).toBe(bare.stdout);
    });
  });

  it("refuses a module that claims the bundled Plugin's name", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    yield* useElsewhere(function* (dir) {
      // An impostor: a real module, exporting a real Plugin, named
      // `@executablemd/git`. The reserved selector is idempotent for the
      // host's own value; a module claiming that name is a duplicate.
      const impostor = path.join(dir, "impostor.mjs");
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
      const run = yield* runBinary(["run", `--plugin=${impostor}`, "doc.md"], dir);
      expect(run.code).not.toBe(0);
      expect(`${run.stdout}\n${run.stderr}`).toContain(
        "two selected Plugins are named @executablemd/git",
      );
    });
  });

  it("performs no GitHub configuration, credential or transport work when loaded", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    yield* useElsewhere(function* (dir) {
      // Deliberately unusable configuration. If loading the bundled Plugin
      // read either variable, this run would refuse before the document ran;
      // the variables are read by an invoked GitHub-backed operation, and this
      // document invokes none.
      const run = yield* timebox<ProcessResult>(TIMEOUT, function* () {
        return yield* exec(BINARY, {
          arguments: ["run", "doc.md"],
          cwd: dir,
          env: {
            XMD_WORKFLOW_GITHUB_ISSUES: "{not json at all",
            XMD_WORKFLOW_GITHUB_PULL_REQUESTS: "{also not json",
          },
        }).join();
      });
      if (run.timeout) {
        throw new Error("the compiled binary timed out");
      }
      expect(`${run.value.code}: ${run.value.stdout.includes("document body")}`).toBe("0: true");
    });
  });
});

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
      if (!(yield* exists(BINARY))) {
        throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
      }
      yield* useElsewhere(function* (dir) {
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

        const run = yield* runBinary(["run", "journey.md"], dir);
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
    });
  },
);
