/**
 * The generator's private-member rule, isolated over a fixture workspace.
 *
 * The repository's own private member cannot exercise it. `packages/web` also
 * carries no `deno.json` name, so the earlier identity check already excludes
 * it: delete the private rule and the repository assertions and the committed
 * `publish-packages.yml` are all unchanged. Only a member that holds a full
 * `@executablemd/` JSR identity *and* declares `"private": true` reaches the
 * rule, and the repository has none — by design, since a real private member is
 * withheld from JSR too.
 *
 * So the fixture supplies one, runs the real committed generator over it, and
 * checks the workflow it wrote.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { ensureDir, readTextFile, writeTextFile } from "@effectionx/fs";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { pathToFileURL } from "node:url";
import { launchPublishWorkflowGenerator } from "./support/publish-workflow-fixture.ts";

const REPO_ROOT = new URL("../../", import.meta.url);

interface FixtureMember {
  dir: string;
  name: string;
  /** Merged over the member's `package.json`; this is where `private` goes. */
  pkgJson: Record<string, unknown>;
}

/**
 * Build a workspace of `members` and return the workflow the generator writes
 * for it. Every member gets a full JSR identity, so `private` is the only thing
 * that varies between cases.
 */
function* generate(members: FixtureMember[]): Operation<string> {
  const base = yield* useTempDirectory("publish-workflow-");
  const root = pathToFileURL(`${base}/`);

  yield* writeTextFile(
    new URL("deno.json", root),
    `${JSON.stringify({ workspace: ["packages/*"] })}\n`,
  );
  yield* ensureDir(new URL(".github/workflows/", root));

  for (const member of members) {
    yield* ensureDir(new URL(`${member.dir}/`, root));
    yield* writeTextFile(
      new URL(`${member.dir}/deno.json`, root),
      `${JSON.stringify({ name: member.name, version: "0.0.0", exports: { ".": "./mod.ts" } })}\n`,
    );
    yield* writeTextFile(
      new URL(`${member.dir}/package.json`, root),
      `${JSON.stringify({ name: member.name, version: "0.0.0", ...member.pkgJson })}\n`,
    );
  }

  yield* launchPublishWorkflowGenerator(root);

  return yield* readTextFile(new URL(".github/workflows/publish-packages.yml", root));
}

const ALPHA: FixtureMember = {
  dir: "packages/alpha",
  name: "@executablemd/alpha",
  pkgJson: {},
};

function beta(pkgJson: Record<string, unknown>): FixtureMember {
  return {
    dir: "packages/beta",
    name: "@executablemd/beta",
    pkgJson: { dependencies: { "@executablemd/alpha": "workspace:*" }, ...pkgJson },
  };
}

/** Workflow lines that run, with comments and prose removed. */
function commandLines(workflow: string): string[] {
  return workflow.split("\n").filter((line) => !line.trim().startsWith("#"));
}

describe("publish-packages.yml generation", () => {
  /**
   * A build or publish installs nothing (AGENTS.md), so a fresh checkout
   * prepares dependencies before publishing the workspace to JSR.
   */
  it("prepares dependencies before publishing to JSR", function* () {
    // Executable lines only: the comments beside these steps name the commands
    // too, and matching prose would compare the wrong positions.
    const steps = commandLines(yield* generate([ALPHA]));
    const deps = steps.findIndex((line) => line.includes("deno task deps"));
    const publish = steps.findIndex((line) => line.includes("deno publish"));

    expect(deps).toBeGreaterThan(-1);
    expect(publish).toBeGreaterThan(-1);
    expect(deps).toBeLessThan(publish);
  });

  it("withholds a member that carries a JSR identity and declares private", function* () {
    const workflow = yield* generate([ALPHA, beta({ private: true })]);

    expect(workflow).toContain("package: packages/alpha");
    expect(workflow).not.toContain("package: packages/beta");
    expect(workflow).not.toContain("packages/beta/deno.json");
  });

  it("publishes that same member, after its dependency, once private is cleared", function* () {
    const workflow = yield* generate([ALPHA, beta({})]);

    expect(workflow).toContain("package: packages/alpha");
    expect(workflow).toContain("package: packages/beta");
    expect(workflow).toContain("needs: [version, alpha]");
    expect(workflow).toContain("packages/beta/deno.json");
  });

  /**
   * The generator is where a package gets the release run its tarball comes
   * from. Checking it here rather than only on the committed file is what makes
   * it true of a package added later: adding one regenerates this file, and a
   * job the generator wrote without the run id would be a package that cannot
   * reach its own tarball.
   */
  it("gives each member's call the release run the version job reports", function* () {
    const workflow = yield* generate([ALPHA, beta({})]);
    const occurrences = (needle: string) => workflow.split(needle).length - 1;

    expect(occurrences("uses: ./.github/workflows/publish-one.yml")).toBe(2);
    expect(occurrences("release-run-id: ${{ needs.version.outputs.release-run-id }}")).toBe(2);
    expect(workflow).toContain("release-run-id: ${{ steps.release.outputs.run-id }}");
  });
});
