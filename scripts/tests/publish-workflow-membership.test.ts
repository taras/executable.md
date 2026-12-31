import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { readdir, readTextFile } from "@effectionx/fs";

import { compileArguments, COMPILE_ENTRYPOINT } from "../lib/compile.ts";
import { publishableMembers } from "../lib/publishable-members.ts";
import { RELEASE_TARGET } from "../lib/release-targets.ts";
import { listWorkspacePaths } from "../lib/workspace.ts";

const RELEASE_WORKFLOW = new URL("../../.github/workflows/release.yml", import.meta.url);
const REHEARSAL_WORKFLOW = new URL(
  "../../.github/workflows/bun-release-rehearsal.yml",
  import.meta.url,
);
const PUBLISH_ONE_WORKFLOW = new URL("../../.github/workflows/publish-one.yml", import.meta.url);

/** The one command every Deno compile site goes through, as a workflow spells it. */
const COMPILE_COMMAND = "scripts/compile.ts";

/** The one command every published executable is built by. */
const BUILD_COMMAND = "scripts/build-bun.ts";

const SCOPE = "@executablemd/";
const repoRoot = new URL("../../", import.meta.url);

interface Member {
  dir: string;
  isPrivate: boolean;
  hasJsrIdentity: boolean;
}

/**
 * Every `@executablemd` workspace member, identified by `package.json` name —
 * the identity both npm and the generator key membership on — together with
 * whether it is private and whether its `deno.json` carries a JSR identity
 * (`name` and `exports`). A private member omits both `deno.json` fields rather
 * than declaring an `exports`-less `name`, so it never warns on `deno install`
 * and `deno publish` finds no entry to publish.
 */
function* members(): Operation<Member[]> {
  const root = JSON.parse(yield* readTextFile(new URL("deno.json", repoRoot)));
  const found: Member[] = [];
  for (const dir of yield* listWorkspacePaths(root.workspace, repoRoot)) {
    let denoJson;
    let pkgJson;
    try {
      denoJson = JSON.parse(yield* readTextFile(new URL(`${dir}/deno.json`, repoRoot)));
      pkgJson = JSON.parse(yield* readTextFile(new URL(`${dir}/package.json`, repoRoot)));
    } catch {
      continue;
    }
    if (typeof pkgJson.name !== "string" || !pkgJson.name.startsWith(SCOPE)) {
      continue;
    }
    found.push({
      dir,
      isPrivate: pkgJson.private === true,
      hasJsrIdentity: typeof denoJson.name === "string" && denoJson.exports !== undefined,
    });
  }
  return found;
}

function* workflow(): Operation<string> {
  return yield* readTextFile(new URL(".github/workflows/publish-packages.yml", repoRoot));
}

describe("published binary compilation", () => {
  /**
   * A compile that produces published binaries is invoked directly rather
   * than through `deno task build`, so it carries its own isolation. Without
   * it, a release could fetch a dependency the lock does not name and rewrite
   * the lock while doing it — at tag time, from a tagged commit.
   *
   * The `xmd` binary reaches those flags through `scripts/lib/compile.ts` now,
   * and the case below holds it there. This one still covers every *other*
   * entrypoint a workflow compiles — `scripts/files-contract-probe.ts` is one —
   * because those carry their flags on the command line and nothing else reads
   * them.
   */
  it("compiles under the isolation flags, wherever a workflow compiles", function* () {
    const workflows = new URL("../../.github/workflows/", import.meta.url);
    const compiles: string[] = [];
    let invocations = 0;

    for (const entry of yield* readdir(workflows)) {
      // Executable lines only: several of these files name `deno compile` in a
      // comment, and a comment compiles nothing.
      const commands = (yield* readTextFile(new URL(entry, workflows)))
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"))
        .join("\n");
      if (!commands.includes("deno compile")) {
        continue;
      }
      // Every compile in the file, not only the first: a workflow may compile
      // more than one entrypoint, and reading to a single named one would let
      // the first invocation's flags answer for all of them.
      //
      // A folded shell command: read from `deno compile` to the entrypoint that
      // ends it — the first `.ts` path after the flags — so line breaks and
      // continuations do not matter.
      for (const invocation of commands.split("deno compile").slice(1)) {
        invocations += 1;
        const entrypoint = invocation.search(/\S+\.ts\b/);
        const flags = entrypoint === -1 ? invocation : invocation.slice(0, entrypoint);
        for (const flag of ["--node-modules-dir=none", "--cached-only", "--frozen"]) {
          if (!flags.includes(flag)) {
            compiles.push(`${entry} compiles without ${flag}`);
          }
        }
      }
    }

    expect(compiles).toEqual([]);
    // Non-vacuous: with no direct invocation left anywhere, the sweep above
    // would pass by reading nothing.
    expect(invocations).toBeGreaterThan(0);
  });

  /**
   * The `xmd` entrypoint is the one a release publishes, and no workflow names
   * it on a `deno compile` line of its own. Doing so would be a second answer to
   * what a binary contains — which is exactly how the release came to ship no
   * packaged component documentation while `deno task build` embedded all of
   * it. The published executable is now built by `scripts/build-bun.ts`, and
   * the same rule holds there: one command, in one workflow.
   */
  it("builds the published binary only through the shared command", function* () {
    const workflows = new URL("../../.github/workflows/", import.meta.url);
    const direct: string[] = [];
    const shared: string[] = [];

    for (const entry of yield* readdir(workflows)) {
      const commands = (yield* readTextFile(new URL(entry, workflows)))
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"))
        .join("\n");
      if (commands.includes(COMPILE_ENTRYPOINT)) {
        direct.push(`${entry} names ${COMPILE_ENTRYPOINT} instead of ${BUILD_COMMAND}`);
      }
      if (commands.includes(BUILD_COMMAND)) {
        shared.push(entry);
      }
    }

    expect(direct).toEqual([]);
    // Non-vacuous: a rename that took the command out of every workflow would
    // otherwise satisfy the check above by building the binary nowhere.
    expect(shared).toEqual(["bun-release-rehearsal.yml"]);
  });

  /**
   * And the flags themselves, at the one place the canonical Deno compile's are
   * written. `deno task build` and `verify:clean` still reach it; a release no
   * longer does.
   */
  it("keeps the isolation on the canonical compile command", function* () {
    const argv = compileArguments({ target: RELEASE_TARGET, output: "dist/xmd-release" });

    for (const flag of ["--node-modules-dir=none", "--cached-only", "--frozen"]) {
      expect({ flag, present: argv.includes(flag) }).toEqual({ flag, present: true });
    }
  });

  /**
   * A build installs nothing (AGENTS.md), so every workflow that builds on a
   * fresh checkout prepares first. Left out, the release fails at tag time,
   * which is the wrong moment to find out. The release's own builder is the
   * rehearsal, which prepares with `scripts/setup-bun.ts`.
   */
  it("prepares dependencies before building, in every workflow that builds", function* () {
    for (const [workflow, prepareCommand, buildCommand] of [
      [REHEARSAL_WORKFLOW, "scripts/setup-bun.ts", BUILD_COMMAND],
      [PUBLISH_ONE_WORKFLOW, "deno task deps", "scripts/build-npm.ts"],
    ] as const) {
      const steps = (yield* readTextFile(workflow))
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"));
      const deps = steps.findIndex((line) => line.includes(prepareCommand));
      const build = steps.findIndex((line) => line.includes(buildCommand));

      expect({ workflow: workflow.pathname, prepared: deps > -1 && deps < build }).toEqual({
        workflow: workflow.pathname,
        prepared: true,
      });
    }
  });

  /**
   * The release compiles nothing: a tag promotes the executables the rehearsal
   * built on that same revision, so a compile here would publish bytes none of
   * that pipeline's smokes, upgrade proofs or membership checks ever saw.
   */
  it("compiles nothing in the workflow that publishes", function* () {
    const commands = (yield* readTextFile(RELEASE_WORKFLOW))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");

    for (const command of [COMPILE_COMMAND, BUILD_COMMAND, "deno compile"]) {
      expect({ command, present: commands.includes(command) }).toEqual({
        command,
        present: false,
      });
    }
  });
});

describe("publish-packages.yml membership", () => {
  it("publishes every non-private member to npm", function* () {
    const publishable = yield* publishableMembers(repoRoot);
    const generated = yield* workflow();

    // Non-vacuous: the workspace always has publishable members.
    expect(publishable.length).toBeGreaterThan(0);

    for (const member of publishable) {
      expect(generated).toContain(`package: ${member.dir}`);
    }
  });

  it("gives every non-private member a JSR identity and no private member one", function* () {
    for (const member of yield* members()) {
      expect({ dir: member.dir, jsr: member.hasJsrIdentity }).toEqual({
        dir: member.dir,
        jsr: !member.isPrivate,
      });
    }
  });

  /**
   * The exclusion itself is currently unexercised: `packages/web` was the one
   * private member, and it is published as of #195. The assertion is kept rather
   * than deleted because it costs nothing and starts working the moment a private
   * member exists again — but until one does, nothing here proves the generator
   * skips it, and the guarantee rests on §3 of the release spec alone.
   */
  it("withholds any private member from npm", function* () {
    const withheld = (yield* members()).filter((member) => member.isPrivate);
    const generated = yield* workflow();

    for (const member of withheld) {
      expect(generated).not.toContain(`package: ${member.dir}`);
    }
  });
});

/**
 * The reusable publish job builds once. Four attempts with sleeps between them
 * were how this repository tolerated npm indexing a sibling the previous job
 * had just published; they bounded the race rather than removing it, and three
 * consecutive releases lost to it anyway (#843). The builder now constructs the
 * closure from the checkout, so a retry here would only be timing-based
 * recovery for a wait that no longer exists.
 */
describe("publish-one.yml build step", () => {
  it("invokes the builder once, with no propagation retry", function* () {
    const commands = (yield* readTextFile(PUBLISH_ONE_WORKFLOW))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");

    const invocations = commands.split("scripts/build-npm.ts").length - 1;
    expect(invocations).toBe(1);

    for (const timing of ["sleep", "for attempt", "attempts"]) {
      expect({ timing, present: commands.includes(timing) }).toEqual({ timing, present: false });
    }

    // The guard that makes a tag rerun idempotent is a different mechanism and
    // stays: removing the retry must not remove it.
    expect(commands).toContain("is already on npm — skipping");
  });
});

/**
 * Both workflows refuse a tag the manifests do not declare, and they have to
 * refuse it for the same set of manifests. v0.13.0 is what it costs when they
 * disagree: `release.yml` read `packages/cli/deno.json` alone, passed, and
 * published binaries that no package release would ever join, while
 * `publish-packages.yml` read all eleven and refused on `packages/git`.
 */
describe("tag-time version gates", () => {
  it("reads every publishable manifest before publishing packages", function* () {
    const generated = yield* workflow();
    const publishable = yield* publishableMembers(repoRoot);

    // Non-vacuous: a sweep over no members would find nothing missing.
    expect(publishable.length).toBeGreaterThan(0);

    for (const member of publishable) {
      expect(generated).toContain(`${member.dir}/deno.json`);
    }
  });

  /**
   * The binary gate reaches the same set by walking the workspace, so a package
   * added after it was written joins it by existing. Naming one member is the
   * shape that failed, and it is what this refuses.
   */
  it("reaches the same set by walking the workspace before publishing binaries", function* () {
    const commands = (yield* readTextFile(RELEASE_WORKFLOW))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    const named = (yield* publishableMembers(repoRoot))
      .filter((member) => commands.includes(`${member.dir}/deno.json`))
      .map((member) => member.dir);

    expect(commands).toContain("for manifest in packages/*/deno.json");
    expect(named).toEqual([]);
  });
});
