/**
 * Which of this package's three halves each production module belongs to.
 *
 * `@executablemd/git` ships one Plugin and three kinds of module, and the
 * difference between them is a boundary rather than a directory:
 *
 * - **provider-neutral** — the contracts, records and effects every adapter is
 *   written against. They name no Git host at all, because a shared contract
 *   that names one has chosen it.
 * - **GitHub implementation** — protocol, parsing, matching, lazy
 *   configuration, normalization and provider behaviour. It knows GitHub and
 *   not the platform: the transport and the credential behind it arrive as an
 *   inert factory the host supplies.
 * - **Deno adapter** — environment, credential-helper invocation, subprocess,
 *   temporary paths, concrete `fetch`, and the orchestration that holds a run
 *   database. The only set permitted to name a concrete host operation.
 *
 * The sets are **declared here, not inferred**. Reading ownership off the
 * imports a module happens to have would make this scan agree with whatever
 * the code does, which is the one thing a boundary test must not do. So every
 * module is named below, and a module named nowhere fails: that is what stops
 * a new file from quietly joining whichever set its imports resemble.
 */

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { code, moduleSpecifiers, parse } from "@executablemd/test-support/host-boundary";
import { readTextFile } from "@effectionx/fs";
import { glob } from "@executablemd/runtime";
import type { Operation } from "effection";

const REPOSITORY = fileURLToPath(new URL("../../..", import.meta.url));
const PACKAGE = "packages/git";

/**
 * The provider-neutral half, named one module at a time.
 *
 * The contracts, records and effects every adapter is written against. Named
 * rather than described as "everything outside `src/deno/`", because a set
 * computed from where a file sits can never have an unclassified member: a new
 * module would join it by existing, which is the one thing this scan is for.
 */
const PROVIDER_NEUTRAL: readonly string[] = [
  "api.ts",
  "mod.ts",
  "src/composition/api.ts",
  "src/composition/check-logs.ts",
  "src/composition/commit-page.ts",
  "src/composition/components/GitAdd.ts",
  "src/composition/components/GitHubSearch.ts",
  "src/composition/components/GitCommit.ts",
  "src/composition/components/GitPush.ts",
  "src/composition/components/GitSwitch.ts",
  "src/composition/components/Issue.ts",
  "src/composition/components/IssueTracker.ts",
  "src/composition/components/ProjectFields.ts",
  "src/composition/components/ProjectItems.ts",
  "src/composition/components/PullRequest.ts",
  "src/composition/components/GitReads.ts",
  "src/composition/components/PullRequestReads.ts",
  "src/composition/components/Repository.ts",
  "src/composition/components/Worktree.ts",
  "src/composition/context.ts",
  "src/composition/definitions.ts",
  "src/composition/errors.ts",
  "src/composition/git-api.ts",
  "src/composition/git-push-records.ts",
  "src/composition/git-records.ts",
  "src/composition/installation.ts",
  "src/composition/invocation-binding.ts",
  "src/composition/locator.ts",
  "src/composition/observation-api.ts",
  "src/composition/observation-records.ts",
  "src/composition/parse.ts",
  "src/composition/pull-request-api.ts",
  "src/composition/pull-request-checks-watch.ts",
  "src/composition/pull-request-details-page.ts",
  "src/composition/pull-request-operations.ts",
  "src/composition/pull-request-read-execution.ts",
  "src/composition/pull-request-read-records.ts",
  "src/composition/pull-request-records.ts",
  "src/composition/pull-request-target.ts",
  "src/composition/push-evidence.ts",
  "src/composition/records.ts",
  "src/composition/selection.ts",
  "src/git-host/api.ts",
  "src/git-host/effect-type.ts",
  "src/git-host/effect.ts",
  "src/git-host/errors.ts",
  "src/git-host/identities.ts",
  "src/git-host/records.ts",
  "src/git.ts",
  "src/identities.ts",
  "src/issue/api.ts",
  "src/issue/context.ts",
  "src/issue/effect-type.ts",
  "src/issue/effect.ts",
  "src/issue/errors.ts",
  "src/issue/identities.ts",
  "src/issue/operations.ts",
  "src/issue/owned.ts",
  "src/issue/records.ts",
  "src/issue/tracker.ts",
  "src/plugin.ts",
];

/**
 * The GitHub implementation, named one module at a time.
 *
 * Every one of these is GitHub and nothing else. None of them may reach the
 * platform: what they are handed is a `GitHubAccess` or a factory for one, and
 * they return the values the composition contracts describe.
 */
const INTERNAL: readonly string[] = [
  "gitHubPullRequestAccess",
  "denoGitHubAccess",
  "denoGitHubLogin",
  "pullRequestProvider",
  "gitHubIssuesConfiguration",
  "gitHubPullRequestsConfiguration",
];

const GITHUB_IMPLEMENTATION: readonly string[] = [
  "src/deno/composition/github.ts",
  "src/deno/composition/github-search.ts",
  "src/deno/composition/github-pull-request.ts",
  "src/deno/composition/pull-request-configuration.ts",
  "src/deno/composition/pull-request-evidence.ts",
  "src/deno/composition/pull-request-reads.ts",
  "src/deno/issue/configuration.ts",
  "src/deno/issue/github.ts",
];

/**
 * The Deno adapter, named one module at a time.
 *
 * Concrete host operations, and the orchestration that terminates the Workflow
 * dependency before a GitHub module is handed anything. This is the only set a
 * `node:` import, a host global or a subprocess may appear in.
 */
const DENO_ADAPTER: readonly string[] = [
  "deno.ts",
  "credential-helper.ts",
  "src/deno/attachment.ts",
  "src/deno/repositories.ts",
  "src/deno/repository-operations.ts",
  "src/deno/selections.ts",
  "src/deno/composition/add.ts",
  "src/deno/composition/authentication.ts",
  "src/deno/composition/commit.ts",
  "src/deno/composition/commit-read.ts",
  "src/deno/composition/credential-helper.ts",
  "src/deno/composition/effects.ts",
  "src/deno/composition/git.ts",
  "src/deno/composition/github-host.ts",
  "src/deno/composition/github-check-log.ts",
  "src/deno/composition/pull-request-host.ts",
  "src/deno/issue/github-host.ts",
  "src/deno/composition/host.ts",
  "src/deno/composition/identity.ts",
  "src/deno/composition/locator.ts",
  "src/deno/composition/materialize.ts",
  "src/deno/composition/object-source.ts",
  "src/deno/composition/observations.ts",
  "src/deno/composition/operations.ts",
  "src/deno/composition/project-items.ts",
  "src/deno/composition/checkout-paths.ts",
  "src/deno/composition/provider.ts",
  "src/deno/composition/pull-request-operations.ts",
  "src/deno/composition/pull-request-checks-watch-retention.ts",
  "src/deno/composition/pull-request-read-retention.ts",
  "src/deno/composition/pull-request.ts",
  "src/deno/composition/push.ts",
  "src/deno/composition/refusals.ts",
  "src/deno/composition/repository.ts",
  "src/deno/composition/subprocess.ts",
  "src/deno/composition/switch.ts",
  "src/deno/composition/worktree.ts",
  "src/deno/run-composition/ambient.ts",
  "src/deno/run-composition/checkouts.ts",
  "src/deno/run-composition/errors.ts",
  "src/deno/run-composition/identity.ts",
  "src/deno/run-composition/lazy.ts",
  "src/deno/run-composition/leases.ts",
  "src/deno/run-composition/metadata.ts",
  "src/deno/run-composition/operations.ts",
  "src/deno/run-composition/checkout-layout.ts",
  "src/deno/run-composition/provider.ts",
  "src/deno/run-composition/pull-request.ts",
  "src/deno/run-composition/verification.ts",
];

/**
 * How many of the declared lists name each module.
 *
 * Counted across all three at once. Comparing them pairwise would miss a
 * module named twice inside one list, and a count is what lets "exactly one"
 * mean it: zero is unclassified, two is ambiguous, and neither is a partition.
 */
function memberships(lists: readonly (readonly string[])[]): Map<string, number> {
  const counted = new Map<string, number>();
  for (const list of lists) {
    for (const entry of list) {
      counted.set(entry, (counted.get(entry) ?? 0) + 1);
    }
  }
  return counted;
}

/** The modules a set of lists does not classify exactly once. */
function misclassified(counted: Map<string, number>): [string, number][] {
  return [...counted].filter(([, count]) => count !== 1);
}

/**
 * The subpaths a manifest's `exports` declares, or nothing when it declares no
 * readable map.
 *
 * Narrowed by asking the value what it is rather than telling the compiler. The
 * distinction matters here: this case verifies what the export map admits, and
 * a manifest this could not read would otherwise answer "no subpaths" and pass
 * the test by accident.
 */
function subpaths(declared: unknown): string[] | undefined {
  if (typeof declared !== "object" || declared === null) {
    return undefined;
  }
  const exports: unknown = Reflect.get(declared, "exports");
  if (typeof exports !== "object" || exports === null) {
    return undefined;
  }
  return Object.keys(exports);
}

/**
 * The names an entrypoint's source exports, read as named bindings.
 *
 * Line-oriented rather than parsed, because what is needed here is which names
 * a module lists — and an export block spanning several lines lists one name
 * per line. A statement this cannot read contributes nothing, which the
 * non-vacuity checks below are what guard.
 */
function exportedNames(source: string): string[] {
  const found = new Set<string>();
  for (const block of source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}\s*from/g)) {
    for (const entry of (block[1] ?? "").split(",")) {
      const name = entry.replace("type ", "").split(" as ").pop()?.trim();
      if (name !== undefined && name !== "") {
        found.add(name);
      }
    }
  }
  return [...found].sort();
}

/** The named bindings one import statement brings in, with where from. */
function importedNames(source: string): { specifier: string; names: string[] }[] {
  const found: { specifier: string; names: string[] }[] = [];
  for (const statement of source.matchAll(
    /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"([^"]+)";/g,
  )) {
    const specifier = statement[2] ?? "";
    const names = (statement[1] ?? "")
      .split(",")
      .map((entry) => entry.replace("type ", "").split(" as ")[0]?.trim() ?? "")
      .filter((name) => name !== "");
    found.push({ specifier, names });
  }
  return found;
}

/**
 * Which rule a specifier is judged by, or nothing when it names neither route.
 *
 * The two differ, and the difference is the point. The **root** is a legitimate
 * home for a record a consumer only wants to read, so importing `IssueInput`
 * from `@executablemd/git` is fine and only a name the root no longer exports
 * is a violation. A **source module** is nobody's route: reaching
 * `../src/issue/api.ts` bypasses the export map entirely, so every name `/api`
 * publishes is a violation there, additive contract types included.
 */
function route(consumer: string, specifier: string): "root" | "source" | undefined {
  if (specifier === "@executablemd/git") {
    return "root";
  }
  if (!specifier.startsWith(".")) {
    return undefined;
  }
  const reaches =
    specifier.includes("git/src/") ||
    (consumer.startsWith(`${PACKAGE}/tests/`) && specifier.startsWith("../src/"));
  return reaches ? "source" : undefined;
}

/** Where a module the scan finds is resolved from. */
function path(relative: string): string {
  return `${PACKAGE}/${relative}`;
}

/** Every production module this package ships, as the filesystem holds them. */
function* production(): Operation<string[]> {
  const found = yield* glob({
    root: REPOSITORY,
    patterns: [
      `${PACKAGE}/api.ts`,
      `${PACKAGE}/mod.ts`,
      `${PACKAGE}/deno.ts`,
      `${PACKAGE}/credential-helper.ts`,
      `${PACKAGE}/src/**/*.ts`,
    ],
  });
  return found.map((entry) => entry.path).sort();
}

/** The specifiers a module loads, resolved to repository paths where local. */
function* loaded(relative: string): Operation<string[]> {
  const source = yield* readTextFile(join(REPOSITORY, path(relative)));
  const parsed = parse(source);
  // A parse that failed would report every module as importing nothing, and a
  // boundary that admits what it cannot read is not a boundary.
  if (/^import\s/m.test(source)) {
    expect(`${relative}: ${moduleSpecifiers(parsed.file).length > 0}`).toBe(`${relative}: true`);
  }
  return moduleSpecifiers(parsed.file);
}

describe("the three halves of @executablemd/git", () => {
  it("assign every production module to exactly one declared set", function* () {
    const modules = yield* production();
    const neutral = PROVIDER_NEUTRAL.map(path);
    const github = GITHUB_IMPLEMENTATION.map(path);
    const adapter = DENO_ADAPTER.map(path);

    // Non-empty, each of them. A set that matched nothing would satisfy every
    // rule below without constraining a single module.
    expect(neutral.length > 0).toBe(true);
    expect(github.length > 0).toBe(true);
    expect(adapter.length > 0).toBe(true);

    // The counting has to be able to fail, or an empty report means nothing.
    // A module named by two lists, and one named twice by a single list, are
    // both ambiguous ownership and both are caught.
    expect(misclassified(memberships([["a.ts"], ["a.ts"]]))).toEqual([["a.ts", 2]]);
    expect(misclassified(memberships([["a.ts", "a.ts"], []]))).toEqual([["a.ts", 2]]);
    expect(misclassified(memberships([["a.ts"], ["b.ts"]]))).toEqual([]);

    // Exactly one membership each, across all three lists at once.
    const counted = memberships([neutral, github, adapter]);
    expect(misclassified(counted)).toEqual([]);

    // Complete. A module named in no set is the failure this exists for: it is
    // how a new file joins whichever half its imports resemble.
    expect(modules.filter((entry) => !counted.has(entry))).toEqual([]);
    // And every declared name is a module that exists, so a rename cannot
    // silently empty a set.
    const present = new Set(modules);
    expect([...neutral, ...github, ...adapter].filter((entry) => !present.has(entry))).toEqual([]);
  });

  it("keep the GitHub implementation free of the platform and of Workflow", function* () {
    const crossings: Record<string, string[]> = {};
    for (const relative of GITHUB_IMPLEMENTATION) {
      const source = yield* readTextFile(join(REPOSITORY, path(relative)));
      const scanned = code(source);
      const specifiers = yield* loaded(relative);
      const named: string[] = [];

      for (const specifier of specifiers) {
        // Workflow and the CLI are above this set, not beside it. The host half
        // is beside it and must arrive as a capability rather than an import.
        if (/^@executablemd\/(workflow|cli)(\/|$)/.test(specifier)) {
          named.push(specifier);
        }
        if (/^node:/.test(specifier)) {
          named.push(specifier);
        }
        if (specifier === "@effectionx/process") {
          named.push(specifier);
        }
        if (/(^|\/)github-host\.ts$/.test(specifier)) {
          named.push(specifier);
        }
        if (/(^|\/)subprocess\.ts$/.test(specifier)) {
          named.push(specifier);
        }
        if (/\/workflow\/src\//.test(specifier)) {
          named.push(specifier);
        }
      }
      // Host globals and the platform's own transport, read from code with its
      // prose removed — these modules explain in comments that they reach none
      // of them.
      for (const global of ["Deno.", "process.", "Bun.", "__dirname"]) {
        if (scanned.includes(global)) {
          named.push(global);
        }
      }
      if (/(^|[^.\w])fetch\s*\(/.test(scanned)) {
        named.push("fetch(");
      }
      if (named.length > 0) {
        crossings[relative] = named;
      }
    }
    expect(crossings).toEqual({});
  });

  it("keep GitHub out of the provider-neutral half", function* () {
    const implementation = new Set(GITHUB_IMPLEMENTATION.map((entry) => entry.split("/").pop()));
    const reaching: Record<string, string[]> = {};
    for (const relative of PROVIDER_NEUTRAL) {
      const specifiers = yield* loaded(relative);
      const named = specifiers.filter((specifier) => {
        const last = specifier.split("/").pop();
        return (
          /(^|\/)deno(\/|$)/.test(specifier) || (last !== undefined && implementation.has(last))
        );
      });
      if (named.length > 0) {
        reaching[relative] = named;
      }
    }
    expect(reaching).toEqual({});
  });

  it("leave concrete host operations to the Deno adapter alone", function* () {
    // The set is not merely non-empty: it is where the host actually is. If no
    // adapter named a concrete host operation, the rule above would be holding
    // the GitHub half to a standard nothing else in the package meets.
    const naming: string[] = [];
    for (const relative of DENO_ADAPTER) {
      const scanned = code(yield* readTextFile(join(REPOSITORY, path(relative))));
      if (
        scanned.includes("process.") ||
        scanned.includes("Deno.") ||
        /(^|[^.\w])fetch\s*\(/.test(scanned) ||
        scanned.includes("node:")
      ) {
        naming.push(relative);
      }
    }
    expect(naming.length > 0).toBe(true);
    expect(naming).toContain("src/deno/composition/github-host.ts");
  });

  it("names no seam in either entrypoint's own source", function* () {
    // The export map is one route and a re-export is another: a name absent
    // from the runtime namespace but written into `deno.ts` is a line waiting
    // to be uncommented, so the source is read too.
    for (const entry of ["mod.ts", "deno.ts"]) {
      const source = yield* readTextFile(join(REPOSITORY, PACKAGE, entry));
      const exported = source
        .split("\n")
        .filter((line) => line.startsWith("export"))
        .join("\n");
      expect(`${entry}: ${exported.length > 0}`).toBe(`${entry}: true`);
      for (const name of INTERNAL) {
        expect(`${entry} exports ${name}: ${exported.includes(name)}`).toBe(
          `${entry} exports ${name}: false`,
        );
      }
    }
  });

  it("admits exactly the entrypoints the manifests declare", function* () {
    // Each subpath is a separate contract, so the list is exact rather than a
    // minimum: `./api` publishes the contextual Apis, `./deno` the host that
    // answers them, and `./credential-helper` the standalone program Git spawns
    // as itself. None of them is GitHub's.
    for (const manifest of ["deno.json", "package.json"]) {
      const declared: unknown = JSON.parse(
        yield* readTextFile(join(REPOSITORY, PACKAGE, manifest)),
      );
      // Narrowed rather than asserted: a manifest whose `exports` was missing,
      // or was not an object, would otherwise satisfy both checks below by
      // having no keys at all. `subpaths()` answers `undefined` for anything it
      // cannot read, and `undefined` is what the next line refuses.
      const declaredSubpaths = subpaths(declared);
      expect(`${manifest}: ${declaredSubpaths !== undefined}`).toBe(`${manifest}: true`);
      const names = declaredSubpaths ?? [];
      // Copied before sorting: `toSorted` is ES2023 and the Node typecheck's
      // lib is ES2022, and `names` is read again below.
      expect(`${manifest}: ${[...names].sort().join(" ")}`).toBe(
        `${manifest}: . ./api ./credential-helper ./deno`,
      );
      // And no subpath names GitHub: the implementation ships inside this
      // package rather than beside it.
      expect(`${manifest}: ${names.filter((key) => /github/i.test(key)).length}`).toBe(
        `${manifest}: 0`,
      );
    }
  });
  /**
   * A public contextual Api is imported from `/api` and from nowhere else.
   *
   * The runtime namespace says what an entrypoint publishes; this says what
   * consumers actually reach for. Those are different failures: the root could
   * publish no Api while a consumer still imported one by relative path into
   * `packages/git/src`, which resolves, typechecks, and quietly makes the
   * subpath optional.
   *
   * The exclusive set is computed rather than listed — whatever `/api` exports
   * and the root does not — so a name added to `/api` is covered here the day
   * it is added, without a list to keep in step.
   */
  it("keeps every consumer's public Api imports on the subpath", function* () {
    const api = exportedNames(yield* readTextFile(join(REPOSITORY, PACKAGE, "api.ts")));
    const root = exportedNames(yield* readTextFile(join(REPOSITORY, PACKAGE, "mod.ts")));
    const exclusive = api.filter((name) => !root.includes(name));

    // Both readings have to have worked. An unreadable `api.ts` would make the
    // exclusive set empty and every consumer below innocent.
    expect(api.length > 0).toBe(true);
    expect(root.length > 0).toBe(true);
    expect(exclusive).toContain("Git");
    expect(exclusive).toContain("GitHost");
    expect(exclusive).toContain("GitQuery");
    expect(exclusive).toContain("Repository");
    // And the additive branch has something to catch: these are published by
    // `/api` *and* by the root, so they are legal from the root and forbidden
    // from a source module. A set holding only exclusive names would make the
    // second rule identical to the first.
    const additive = api.filter((name) => root.includes(name));
    expect(additive).toContain("GitHostProvider");
    expect(additive).toContain("IssueInput");

    // Every module that could consume Git, except the package's own
    // implementation — which is entitled to its relative imports — and the two
    // entrypoints that define the split.
    const candidates = yield* glob({
      root: REPOSITORY,
      patterns: ["packages/*/src/**/*.ts", "packages/*/tests/**/*.ts", "scripts/**/*.ts"],
    });
    const consumers = candidates
      .map((entry) => entry.path)
      .filter((file) => !file.startsWith(`${PACKAGE}/src/`))
      .sort();
    expect(consumers.length > 0).toBe(true);

    const violations: string[] = [];
    for (const consumer of consumers) {
      const source = yield* readTextFile(join(REPOSITORY, consumer));
      for (const { specifier, names } of importedNames(source)) {
        const judged = route(consumer, specifier);
        if (judged === undefined) {
          continue;
        }
        // The root is judged against the names it no longer publishes; a
        // source module against everything `/api` does.
        const forbidden = judged === "root" ? exclusive : api;
        for (const name of names) {
          if (forbidden.includes(name)) {
            violations.push(`${consumer} imports ${name} from ${specifier}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

/**
 * The 27 names the credential-encapsulated amendment removed, and the one it
 * added.
 *
 * Fenced by source text rather than by importing the entrypoint, because a
 * `export type { … }` row disappears at runtime: `Object.keys()` on a loaded
 * module cannot see it, which is exactly how two of these rows survived an
 * entrypoint control that only read values. The amendment removed the public
 * host, session, authentication, source, access and raw-operation surface; a
 * row reappearing here is a credential-bearing seam becoming reachable from a
 * bare package specifier again.
 */
const WITHHELD: readonly string[] = [
  "GitAuthentication",
  "GitAuthenticationSession",
  "GitCheckout",
  "GitHubSource",
  "GitSession",
  "RepositoryHost",
  "commitPresent",
  "currentBranch",
  "denoGitHubSource",
  "denoRepositoryHost",
  "discoverAmbientCheckout",
  "discoverAmbientRepository",
  "gitHubPullRequestReadHandler",
  "gitHubPullRequestReadResolver",
  "gitSession",
  "liveAdd",
  "liveCheckout",
  "liveCommit",
  "liveSwitch",
  "objectSourceAt",
  "performGitObservation",
  "pullRequestProvider",
  "pushProvider",
  "resolveCommit",
  "selectManagedRepository",
  "selectManagedWorktree",
  "useGitAuthentication",
];

/** Where each name the amendment publishes has to be reachable from. */
const AMENDED_ROUTES: readonly { readonly name: string; readonly route: string }[] = [
  { name: "useDenoRepositoryOperations", route: "deno.ts" },
  { name: "DenoRepositoryOperations", route: "deno.ts" },
  { name: "denoPullRequestOperations", route: "deno.ts" },
  { name: "DenoPullRequestOperations", route: "deno.ts" },
  { name: "AdmittedReadExecution", route: "deno.ts" },
  { name: "useDenoGitHubIssues", route: "deno.ts" },
  // The neutral locator grammar has one route, and it is the portable one: the
  // provider-neutral record codecs in the REPL command read it, and the Deno
  // entrypoint reaches native adapters and Workflow storage.
  { name: "admitLocator", route: "mod.ts" },
];

describe("the amended credential boundary", () => {
  it("publishes none of the withheld host, session or raw-operation names", function* () {
    const violations: string[] = [];
    for (const route of ["mod.ts", "api.ts", "deno.ts", "credential-helper.ts"]) {
      const names = exportedNames(yield* readTextFile(join(REPOSITORY, PACKAGE, route)));
      // Non-vacuity: an unreadable entrypoint would publish "nothing" and make
      // every row below innocent.
      expect(`${route}: ${names.length > 0}`).toBe(`${route}: true`);
      for (const name of WITHHELD) {
        if (names.includes(name)) {
          violations.push(`${route} publishes ${name}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("publishes each amended member from exactly its own route", function* () {
    const published = new Map<string, string[]>();
    for (const route of ["mod.ts", "api.ts", "deno.ts", "credential-helper.ts"]) {
      published.set(route, exportedNames(yield* readTextFile(join(REPOSITORY, PACKAGE, route))));
    }
    const wrong: string[] = [];
    for (const { name, route } of AMENDED_ROUTES) {
      for (const [where, names] of published) {
        const carries = names.includes(name);
        if (where === route && !carries) {
          wrong.push(`${route} is missing ${name}`);
        }
        if (where !== route && carries) {
          wrong.push(`${where} also publishes ${name}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("keeps the provider-neutral record codecs out of the Deno graph", function* () {
    // These two read the neutral locator grammar and nothing native. Reaching
    // it through the Deno entrypoint would pull native adapters and Workflow
    // storage into a module whose whole point is that it runs anywhere.
    const neutral = [
      "packages/cli/src/repl/repositories/push-records.ts",
      "packages/cli/src/repl/repositories/pull-request-records.ts",
    ];
    const violations: string[] = [];
    for (const consumer of neutral) {
      const source = yield* readTextFile(join(REPOSITORY, consumer));
      expect(`${consumer}: ${source.length > 0}`).toBe(`${consumer}: true`);
      for (const { specifier } of importedNames(source)) {
        if (specifier === "@executablemd/git/deno") {
          violations.push(`${consumer} imports from ${specifier}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
