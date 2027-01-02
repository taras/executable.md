/**
 * The packaged `<Plan>` Component, as a compiled binary reports it.
 *
 * A compiled `xmd` has no checkout to read from and no module graph to lose an
 * asset out of — it has whatever its build embedded. `<Plan>` is packaged
 * Markdown rather than a module, so a build that forgot the include ships a
 * binary that resolves the name and then cannot find the program behind it, at
 * a person's first `xmd plan` rather than here.
 *
 * So this asks the binary what it would let a document write, from a directory
 * that is not the checkout: the origin names the asset, the digest names the
 * bytes, and a build carrying different ones answers differently.
 *
 * `plan-component-compiled.test.ts` registers these cases for the Deno
 * `dist/xmd` and `bun-standalone.test.ts` for the Bun executable it builds, so
 * neither can assert less than the other.
 */

import baseline1178 from "../../../packages/core/tests/fixtures/syntax-generated-base.json" with { type: "json" };
import { expectAvailability } from "../../../packages/core/tests/support/syntax-availability.ts";
import { shellQuote } from "@executablemd/test-support/launch";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ended } from "../../../packages/cli/tests/support/repl-files-journey.ts";
import { allocate } from "../../../packages/cli/tests/support/pty.ts";
import { until } from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { createHash } from "node:crypto";
import { cp, readdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { expectPackagedPlan } from "../packaged-plan-catalog.ts";
import type { CompiledXmd } from "../../lib/compiled-xmd.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const PLUGINS = path.join(ROOT, "packages/cli/tests/fixtures/plugins");

/** The scripted journey both installations run, relative to the checkout. */
const SMOKE = "smoke-test/plan-information";
/**
 * A journey spawns an agent worker of its own, so it is not a syntax lookup.
 *
 * The smoke document gives its own test 180 seconds and Bun gives a case 300,
 * so a journey that hangs is reported by the run rather than by the runner.
 */
const JOURNEY_TIMEOUT = 240_000;

export function compiledPlanCases(useXmd: () => Operation<CompiledXmd>): void {
  const itInTerminal = process.platform === "win32" ? it.skip : it;

  describe("compiled xmd", { sanitizeOps: false, sanitizeResources: false }, () => {
    it("carries the same <Plan> Component the source tree ships", function* () {
      // Somewhere that is not the checkout, with an include of its own: a lookup
      // that reached for the working directory or the component search path would
      // find nothing here, and neither may decide which Component this build runs.
      const xmd = yield* useXmd();
      const elsewhere = xmd.directory;

      const run = yield* xmd.run(["syntax", "--json", "--include", elsewhere]);
      if (run.code !== 0) {
        throw new Error(`the compiled binary exited ${run.code}\n${run.stderr}`);
      }

      const catalog = JSON.parse(run.stdout);
      const entries = catalog.categories.flatMap(
        (category: { entries: unknown[] }) => category.entries,
      );
      yield* expectPackagedPlan(entries);

      // `<Syntax />` is public, and the compiled binary describes it exactly once
      // from the canonical origin. The protected tier ships inside the binary
      // rather than being assembled by whoever installs the profile, so a build
      // that lost it would describe no catalog component at all.
      const syntax = entries.filter((entry: { name?: string }) => entry?.name === "Syntax");
      expect(syntax).toHaveLength(1);
      expect(syntax[0].origin).toEqual({ kind: "protected", origin: "@executablemd/core" });
      expect(syntax[0].sourceKind).toBe("protected");
      expect(syntax[0].forms).toEqual(["self-closing"]);
      expect(syntax[0].returnMode).toBe("text");
      expect(syntax[0].description).toBe(
        "Inspect available components and control-flow constructs. `<Syntax />` lists the " +
          'symbols available here; `<Syntax names={["Elicit"]} />` renders selected documentation.',
      );

      // FE28, at the compiled boundary. `<Evaluate>` is the tier's second member
      // and ships inside the binary for the same reason: a build that carried the
      // protected tier without it would let a document write the name with no
      // implementation able to answer it, at a person's first `<Evaluate>` rather
      // than here. This boundary is asserted explicitly because `--changed`
      // cannot see it — nothing in a compiled binary shares a path with the core
      // sources the name is defined in.
      const evaluate = entries.filter((entry: { name?: string }) => entry?.name === "Evaluate");
      expect(evaluate).toHaveLength(1);
      expect(evaluate[0].origin).toEqual({ kind: "protected", origin: "@executablemd/core" });
      expect(evaluate[0].sourceKind).toBe("protected");
      // Both spellings, because the two input forms are two ways of stating one
      // argument.
      expect(evaluate[0].forms).toEqual(["self-closing", "paired"]);
      expect(evaluate[0].description).toBe(
        'Evaluate program text. `<Evaluate text={program} allow={["read"]} />` runs it.',
      );
      // And the closed schema travels with it: a build that shipped a widened one
      // would let a fragment-bearing prop nobody validated reach the body.
      expect(evaluate[0].props.additionalProperties).toBe(false);
      expect(Object.keys(evaluate[0].props.properties)).toEqual(["text", "allow"]);

      // The documentation asset travels with the binary, not with a checkout. A
      // build that forgot to embed it would still list the component and still
      // print its metadata, and would silently have no prose to attach — so the
      // probe is the documentation itself, asked for from a directory that is not
      // the checkout.
      const lookup = yield* xmd.run(["syntax", "Elicit", "--include", elsewhere]);
      const sourceLookup = yield* xmd.source(["syntax", "Elicit", "--include", elsewhere]);
      expect(sourceLookup.code).toBe(0);
      expect(lookup.stdout).toBe(sourceLookup.stdout);
      expect(lookup.code).toBe(0);
      expect(lookup.stdout).toContain("### `<Elicit>`");
      expect(lookup.stdout).toContain("Asks a person a structured question");
      expect(lookup.stdout).toContain("**Available in this evaluation:** yes");

      for (const name of ["If", "All"]) {
        const structural = yield* xmd.run(["syntax", name, "--include", elsewhere]);
        const source = yield* xmd.source(["syntax", name, "--include", elsewhere]);
        expect(source.code).toBe(0);
        expect(structural.stdout).toBe(source.stdout);
        expect(structural.code).toBe(0);
        expect(structural.stdout).toContain(`### \`<${name}>\``);
        expect(structural.stdout).toContain("**Syntax:**");
        expect(structural.stdout).toContain("**Body context:**");
        expect(structural.stdout).not.toContain("**Returns:**");
      }

      // A component from a boundary *outside* core's own documentation file, so
      // the probe exercises a second copied asset path rather than proving only
      // that the first one shipped.
      const outside = yield* xmd.run(["syntax", "Git.Commit", "--include", elsewhere]);
      expect(outside.code).toBe(0);
      expect(outside.stdout).toContain("### `<Git.Commit>`");
      expect(outside.stdout).toContain("Commits what is staged");

      // And the compiled answer is the source answer, byte for byte.
      const fromSource = yield* xmd.source(["syntax", "Git.Commit", "--include", elsewhere]);
      expect(fromSource.stdout).toBe(outside.stdout);

      // The command surface those bytes belong to is source-only in this build
      // too: help describes both explicit compositions and names no option that
      // would run the approved program.
      const helped = yield* xmd.run(["plan", "--help"]);
      expect(helped.code).toBe(0);
      expect(helped.stdout).toContain("Planning never runs the approved program.");
      expect(helped.stdout).toContain('xmd plan "Prepare the release program." | xmd run -');
      expect(helped.stdout).toContain(
        'xmd plan "Prepare the release program." --output release.md && xmd run release.md',
      );
      // The two options that observe this command's own authorship travel with
      // those bytes too, in full, and so does what a journal costs.
      expect(helped.stdout).toContain(
        "--verbose                 show generated drafts and XMD check diagnostics on stderr",
      );
      expect(helped.stdout).toContain(
        "--journal [JOURNAL]       record the planning process as diagnostic JSONL " +
          "(path must not exist)",
      );
      expect(helped.stdout).toContain(
        "Secret detection checks journal entries before they are recorded",
      );
      // And nothing that would run the approved program. Matched as whole tokens,
      // because `-j` is a substring of the `--journal` this command does define.
      for (const option of ["--run", "--props", "--raw", "--deny-all", "-V", "-j"]) {
        expect(`${option}: ${new RegExp(`(^|\\s)${option}\\b`, "m").test(helped.stdout)}`).toBe(
          `${option}: false`,
        );
      }
    });

    /**
     * PI9 — one scripted request-to-approved-Plan journey, one case for each
     * installation.
     *
     * The catalog case above asks what a build *says*. This asks it to do the
     * thing: a coding agent answers the drafting turn with a read-only XMD
     * program, `<Plan>` evaluates it under the ceiling this build ships, and the
     * findings come back as the next turn's context.
     *
     * Which is a distribution question three times over. `<Syntax>` documentation
     * is answered from packaged assets, the protected tier that implements
     * `<Evaluate>` ships inside the binary, and `Plan.md` is Markdown rather than
     * a module. A build that lost any of them resolves every name in the document
     * and then fails, and the smoke document's own agent is what notices: its
     * second `<WhenPrompt>` answers only a prompt carrying the selected
     * documentation.
     *
     * Both installations run the same file, so a divergence is a build's and not
     * a fixture's.
     */
    for (const [label, installation] of [
      ["compiled", "run"],
      ["source", "source"],
    ] as const) {
      it(`answers an information request and approves a Plan, ${label}`, function* () {
        const xmd = yield* useXmd();
        yield* until(
          cp(path.join(ROOT, SMOKE), path.join(xmd.directory, "plan-information"), {
            recursive: true,
          }),
        );

        const run = yield* xmd[installation](["test", "plan-information/README.md", "--raw"], {
          timeout: JOURNEY_TIMEOUT,
        });
        expect(`${label}: ${run.code}`).toBe(`${label}: 0`);
        // The approved program reached the document that asked for it, whole.
        expect(`${label}: ${run.stdout.includes("# Approved program")}`).toBe(`${label}: true`);
        expect(`${label}: ${run.stdout.includes("the approved Plan ran")}`).toBe(`${label}: true`);
        // And nothing ran it: `<Plan>` renders program text, so the file that
        // program names is still nobody's.
        expect(`${label}: ${yield* exists(path.join(xmd.directory, "planned.txt"))}`).toBe(
          `${label}: false`,
        );
      });
    }

    /**
     * The command document itself is embedded, not only the Component it declares.
     *
     * `plan-command.md` is the second packaged asset on this path and has no
     * catalog entry, so the digest case above cannot see it. This runs the command
     * far enough to prove the bytes are there and then stops on the one dependency
     * a build cannot supply: an agent name that resolves to nothing.
     *
     * The phases are the evidence. A binary that shipped no command document
     * fails before the first of them — there is no program to announce anything —
     * while this one announces Preparing, builds the catalog through the protected
     * `<Syntax />` it also embeds, and only then cannot find an agent.
     *
     * `HOME` is a directory this case made, so the session the command
     * derives is under it and never the developer's own tree.
     */
    itInTerminal("embeds the command document, not just the Component it declares", function* () {
      const xmd = yield* useXmd();
      const home = yield* useTempDirectory("xmd-compiled-plan-home-");
      const elsewhere = yield* useTempDirectory("xmd-compiled-plan-cwd-");

      const stdout = path.join(home, "stdout");
      const command = xmd.line([
        "plan",
        "write a greeting",
        "--default-agent",
        "no-such-agent-here",
      ]);
      // Without a terminal on stdin and stderr, Plan refuses before resolving the agent.
      const pty = yield* allocate(
        `cd ${shellQuote(elsewhere)} && ${command} > ${shellQuote(stdout)}`,
        home,
      );
      const code = yield* ended(pty);
      const stderr = yield* pty.finalOutput();

      // It got as far as an agent, which means every packaged byte before that
      // resolved: the command document, the `<Plan>` declaration it writes, and
      // the protected tier its catalog phase reaches.
      expect(stderr).toContain("Preparing the Plan");
      expect(stderr).toContain("Getting the available XMD components");
      expect(stderr).toContain("no-such-agent-here");
      // And it is the agent that was missing, not a program.
      expect(stderr).not.toContain("Cannot resolve component");
      expect(stderr).not.toContain("could not read");
      expect(code).not.toBe(0);
      // Nothing was delivered and nothing reached the caller's directory.
      expect(yield* readTextFile(stdout)).toBe("");
      expect((yield* until(readdir(elsewhere))).length).toBe(0);
    });
  });

  /**
   * Its own suite rather than a case inside the one above, because the name is
   * how this is run on its own: `deno test --filter` matches the registered test,
   * which is the `describe`, and a step buried in another suite could not be
   * asked for by name.
   */
  describe(
    "a selected Plugin's own names, as both installations load it",
    { sanitizeOps: false, sanitizeResources: false },
    () => {
      /**
       * The names a selected Plugin declares or reserves belong to it, in both
       * installations, and a checkout cannot take one back.
       *
       * Everything here is deliberately hostile to the mechanism. The working
       * directory is not the checkout, so a lookup that resolved relative to the
       * process or to a subject tree finds nothing. The one include that is
       * passed contains same-named `Shadowed.md` and `Stamp.md` files — one for
       * the declared Markdown tier, one for the reserved registration — that
       * would succeed and quietly emit their own markers if selection preferred
       * them, rather than failing in a way that would pass this case for the
       * wrong reason.
       *
       * The unrelated `CustomProbe.md` in the same directory is the other half:
       * reserving names is not the same as turning discovery off, and a change
       * that secured them by disabling `--include` would be a regression this
       * would catch.
       */
      it("supplies the selected Plugin's components to both installations", function* () {
        const xmd = yield* useXmd();
        const elsewhere = xmd.directory;

        // The bytes `declaring.mjs` declares for `<Shadowed>`.
        const shadowed = "the selected declaration, not the checkout's\n";
        const digest = createHash("sha256").update(shadowed, "utf8").digest("hex");

        const custom = path.join(elsewhere, "custom");
        yield* ensureDir(custom);
        yield* writeTextFile(path.join(custom, "Shadowed.md"), "HOSTILE-SHADOWED");
        yield* writeTextFile(path.join(custom, "Stamp.md"), "HOSTILE-STAMP");
        yield* writeTextFile(path.join(custom, "CustomProbe.md"), "the caller's own component ran");
        yield* writeTextFile(
          path.join(elsewhere, "doc.md"),
          ["<Shadowed />", "", "<Stamp />", "", "<CustomProbe />"].join("\n"),
        );

        // Both installations name the Plugin the same way: an explicit path, which
        // is also the route an installation with no checkout has.
        const plugin = `--plugin=${path.join(PLUGINS, "declaring.mjs")}`;

        const rendered: Record<string, string> = {};
        const reported: Record<string, unknown> = {};

        for (const [label, launch] of [
          ["compiled", xmd.run],
          ["source", xmd.source],
        ] as const) {
          // One include, and it is the caller's: a selected declaration or
          // reservation beats a same-named file in it.
          const run = yield* launch(["run", plugin, "doc.md", "--include", "custom"]);
          expect(`${label}: ${run.code}\n${run.stderr}`).toBe(`${label}: 0\n`);
          rendered[label] = run.stdout;

          expect(`${label}: ${run.stdout.includes(shadowed.trim())}`).toBe(`${label}: true`);
          expect(`${label}: ${run.stdout.includes("stamped by the selected Plugin")}`).toBe(
            `${label}: true`,
          );
          // And the checkout's same-named components never ran.
          expect(`${label}: ${run.stdout.includes("HOSTILE")}`).toBe(`${label}: false`);
          // While the caller's unrelated component resolved exactly as it always
          // did. A change that secured the names by disabling inclusion fails here.
          expect(`${label}: ${run.stdout.includes("the caller's own component ran")}`).toBe(
            `${label}: true`,
          );

          // The same selection: what an installation describes is what it would run.
          const described = yield* launch(["syntax", plugin, "--json", "--include", "custom"]);
          expect(`${label}: ${described.code}`).toBe(`${label}: 0`);
          const catalog = JSON.parse(described.stdout);
          const entries = catalog.categories.flatMap(
            (category: { entries: unknown[] }) => category.entries,
          );

          const declared = entries.filter((entry: { name?: string }) => entry?.name === "Shadowed");
          // Once. A build listing it twice would be describing the caller's copy
          // beside the declared one, which is a vocabulary no run has.
          expect(`${label}: ${declared.length}`).toBe(`${label}: 1`);
          // The identity, whole: the declared origin rather than a path, and the
          // digest of the bytes the Plugin states.
          expect(declared[0].origin).toEqual({
            kind: "declared-markdown",
            origin: "fixture/declaring/Shadowed.md",
            digest,
          });
          expect(declared[0].sourceKind).toBe("declared-markdown");
          reported[label] = declared[0];

          // The registered tier is reserved as well.
          const stamp = entries.filter((entry: { name?: string }) => entry?.name === "Stamp");
          expect(`${label}: ${stamp.length}`).toBe(`${label}: 1`);
          expect(stamp[0].origin).toEqual({
            kind: "registered",
            origin: "fixture/declaring",
            reserved: true,
          });

          // And every declaration is present, not just the one probed above.
          const all = entries.filter(
            (entry: { sourceKind?: string; origin?: { origin?: string } }) =>
              entry?.sourceKind === "declared-markdown" &&
              entry.origin?.origin?.startsWith("fixture/declaring/"),
          );
          expect(`${label}: ${all.length}`).toBe(`${label}: 2`);
        }

        // The two installations are one product, so a declaration that reached
        // one and not the other shows up here.
        expect(rendered.compiled).toBe(rendered.source);
        expect(reported.compiled).toEqual(reported.source);
      });
    },
  );

  describe(
    "1178 narrowed structural availability",
    { sanitizeOps: false, sanitizeResources: false },
    () => {
      it("matches source and rebuilt binary through real Evaluate outside the checkout", function* () {
        const xmd = yield* useXmd();
        const elsewhere = xmd.directory;
        const plugin = path.join(PLUGINS, "structural-reference.mjs");
        const names = ["If", "Syntax", "Content", "Return", "Output", "Banner", "BannerLine"];
        const fragment = `<Syntax as="before" /><Syntax names={${JSON.stringify(names)}} as="reference" /><Syntax as="after" /><Json value={{before, reference, after}} />1178-CUT<If condition={true}>1178-DISTRIBUTED-IF</If>`;
        yield* writeTextFile(
          path.join(elsewhere, "availability.md"),
          `<Evaluate text={${JSON.stringify(fragment)}} />`,
        );
        const args = ["run", `--plugin=${plugin}`, "--include", elsewhere, "availability.md"];
        const source = yield* xmd.source(args);
        expect(source.code).toBe(0);
        const compiled = yield* xmd.run(args);
        expect(compiled.code).toBe(0);
        expect(compiled.stdout).toBe(source.stdout);
        expect(compiled.stdout + compiled.stderr).not.toContain("handler invoked");
        const [captured, marker] = compiled.stdout.split("1178-CUT");
        const { before, reference, after } = JSON.parse(captured);
        expect(before).toBe(baseline1178["cli-fragment-base.txt"]);
        expect(after).toBe(baseline1178["cli-fragment-base.txt"]);
        expect(marker).toContain("1178-DISTRIBUTED-IF");
        for (const name of ["If", "Syntax"]) {
          expectAvailability(reference, name, true);
        }
        for (const name of ["Content", "Return", "Output", "Banner", "BannerLine"]) {
          expectAvailability(reference, name, false);
        }
        // Empty includes keep these catalog fixtures independent of temporary paths.
        const empty = path.join(elsewhere, "empty");
        yield* ensureDir(empty);
        for (const [extra, expected] of [
          [[], baseline1178["cli-bare-base.txt"]],
          [["--json"], baseline1178["cli-json-base.txt"]],
        ] as const) {
          const lookup = yield* xmd.source(["syntax", "--include", empty, ...extra]);
          expect(lookup.code).toBe(0);
          expect(lookup.stdout).toBe(expected);
        }
      });
    },
  );
}
