import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { ensureDir, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseBunLockfile } from "../lib/bun-lockfile.ts";
import { checkBunWorkspaceLock, parseBunLockText } from "../lib/bun-workspace-lock.ts";
import { publishableMembers, publishedName } from "../lib/publishable-members.ts";
import { versionLockstepFindings } from "../lib/version-lockstep.ts";
import { readWorkspaceManifests, setupBunDependencies } from "../setup-bun-deps.ts";

const repoRoot = new URL("../../", import.meta.url);

interface MemberSpec {
  dir: string;
  /** `deno.json`'s name; omitted writes no `deno.json` at all. */
  denoName?: string;
  /** `package.json`'s name; omitted writes no `package.json` at all. */
  packageName?: string;
  /** What both manifests declare, unless `denoVersion` overrides `deno.json`. */
  version?: string;
  denoVersion?: string;
  private?: boolean;
  /** What `bun.lock` records; omitted writes no entry for the member. */
  locked?: string;
}

/** A workspace of `members`, with the `bun.lock` their `locked` versions describe. */
function* workspace(members: MemberSpec[]): Operation<URL> {
  const base = yield* useTempDirectory("version-lockstep-");
  const root = pathToFileURL(`${base}/`);

  yield* writeTextFile(
    new URL("deno.json", root),
    `${JSON.stringify({ workspace: ["packages/*"] }, null, 2)}\n`,
  );

  const entries = ['    "": {\n      "name": "root",\n    },'];
  for (const member of members) {
    yield* ensureDir(new URL(`packages/${member.dir}/`, root));
    if (member.denoName !== undefined) {
      yield* writeTextFile(
        new URL(`packages/${member.dir}/deno.json`, root),
        `${JSON.stringify(
          {
            name: member.denoName,
            version: member.denoVersion ?? member.version,
            exports: "./mod.ts",
          },
          null,
          2,
        )}\n`,
      );
    }
    if (member.packageName !== undefined) {
      yield* writeTextFile(
        new URL(`packages/${member.dir}/package.json`, root),
        `${JSON.stringify(
          { name: member.packageName, version: member.version, private: member.private },
          null,
          2,
        )}\n`,
      );
    }
    if (member.locked !== undefined) {
      entries.push(`    "packages/${member.dir}": {\n      "version": "${member.locked}",\n    },`);
    }
  }

  // Written with the trailing commas Bun writes, so every case reads the
  // lockfile through the same parse the repository's own does.
  yield* writeTextFile(
    new URL("bun.lock", root),
    `{\n  "lockfileVersion": 1,\n  "workspaces": {\n${entries.join("\n")}\n  },\n}\n`,
  );

  return root;
}

/** One publishable member, in lockstep, as the baseline every case varies. */
const SCOPED: MemberSpec = {
  dir: "scoped",
  denoName: "@executablemd/scoped",
  packageName: "@executablemd/scoped",
  version: "1.0.0",
  locked: "1.0.0",
};

describe("publishedName", () => {
  it("names a member from deno.json, whatever package.json calls it", function* () {
    expect(publishedName({ name: "@executablemd/renamed" }, { name: "renamed-on-npm" })).toEqual(
      "@executablemd/renamed",
    );
  });

  /**
   * The inverse, and the reason identity cannot come from `package.json`: this
   * member publishes nothing, because the publish generator and the npm
   * builder both read `deno.json`.
   */
  it("names no member whose scope is only in package.json", function* () {
    expect(
      publishedName({ name: "local-tool" }, { name: "@executablemd/looks-published" }),
    ).toBeUndefined();
  });

  it("names no private member", function* () {
    const withheld = { name: "@executablemd/support" };
    expect(
      publishedName(withheld, { name: "@executablemd/support", private: true }),
    ).toBeUndefined();
  });

  it("names no member that declares no name at all", function* () {
    expect(publishedName({ version: "1.0.0" }, { name: "@executablemd/nameless" })).toBeUndefined();
  });
});

describe("versionLockstepFindings", () => {
  it("reports nothing when every manifest and the lockfile agree", function* () {
    const root = yield* workspace([SCOPED]);

    expect(yield* versionLockstepFindings(root)).toEqual([]);
    // Non-vacuous: a walk that found no members would report nothing too.
    expect((yield* publishableMembers(root)).map((member) => member.dir)).toEqual([
      "packages/scoped",
    ]);
  });

  it("reports a member the bump left behind", function* () {
    const root = yield* workspace([
      SCOPED,
      {
        dir: "behind",
        denoName: "@executablemd/behind",
        packageName: "@executablemd/behind",
        version: "0.9.0",
        locked: "0.9.0",
      },
    ]);

    expect(yield* versionLockstepFindings(root)).toEqual([
      "the workspace declares more than one version: 0.9.0 (packages/behind/deno.json, " +
        "packages/behind/package.json); 1.0.0 (packages/scoped/deno.json, " +
        "packages/scoped/package.json)",
    ]);
  });

  it("reports one member whose two manifests disagree", function* () {
    const root = yield* workspace([{ ...SCOPED, denoVersion: "0.9.0" }]);

    expect(yield* versionLockstepFindings(root)).toEqual([
      "the workspace declares more than one version: 0.9.0 (packages/scoped/deno.json); " +
        "1.0.0 (packages/scoped/package.json)",
    ]);
  });

  it("reports a manifest that declares no version", function* () {
    const root = yield* workspace([
      { dir: "scoped", denoName: "@executablemd/scoped", packageName: "@executablemd/scoped" },
    ]);

    expect(yield* versionLockstepFindings(root)).toEqual([
      "packages/scoped/deno.json declares no version",
      "packages/scoped/package.json declares no version",
      "bun.lock has no workspace entry for packages/scoped",
    ]);
  });

  /**
   * The member the reviewed commit let through: the publish workflow generates
   * a job for it, so the release version has to cover it too.
   */
  it("holds a member whose npm name differs from its JSR name", function* () {
    const root = yield* workspace([
      SCOPED,
      {
        dir: "renamed",
        denoName: "@executablemd/renamed",
        packageName: "renamed-on-npm",
        version: "0.9.0",
        locked: "0.9.0",
      },
    ]);

    expect(yield* versionLockstepFindings(root)).toEqual([
      "the workspace declares more than one version: 0.9.0 (packages/renamed/deno.json, " +
        "packages/renamed/package.json); 1.0.0 (packages/scoped/deno.json, " +
        "packages/scoped/package.json)",
    ]);
  });

  it("holds no private member to the release version", function* () {
    const root = yield* workspace([
      SCOPED,
      {
        dir: "support",
        denoName: "@executablemd/support",
        packageName: "@executablemd/support",
        version: "0.0.0",
        private: true,
      },
    ]);

    expect(yield* versionLockstepFindings(root)).toEqual([]);
  });

  it("holds no member outside the @executablemd scope to it either", function* () {
    const root = yield* workspace([
      SCOPED,
      { dir: "outside", denoName: "outside-tool", packageName: "outside-tool", version: "7.7.7" },
    ]);

    expect(yield* versionLockstepFindings(root)).toEqual([]);
  });

  it("reports a member the lockfile has never heard of", function* () {
    const root = yield* workspace([{ ...SCOPED, locked: undefined }]);

    expect(yield* versionLockstepFindings(root)).toEqual([
      "bun.lock has no workspace entry for packages/scoped",
    ]);
  });

  it("reports a lockfile entry left at the previous release", function* () {
    const root = yield* workspace([{ ...SCOPED, locked: "0.9.0" }]);

    expect(yield* versionLockstepFindings(root)).toEqual([
      "bun.lock records packages/scoped at 0.9.0, not 1.0.0",
    ]);
  });

  /**
   * The gate against the tree it guards. `packages/git` reached `main` at
   * `0.12.1` while every sibling moved to `0.13.0`, and `v0.13.0` published
   * binaries and no packages because only the package gate read every
   * manifest — this is that state, asserted where a pull request can see it.
   */
  it("holds this workspace in lockstep", function* () {
    expect(yield* versionLockstepFindings(repoRoot)).toEqual([]);
    expect((yield* publishableMembers(repoRoot)).length).toBeGreaterThan(1);
  });
});

describe("parseBunLockfile", () => {
  it("reads the workspace members Bun's trailing commas would hide from JSON", function* () {
    const parsed = parseBunLockfile(
      `{\n  "workspaces": {\n    "packages/one": {\n      "version": "1.2.3",\n    },\n  },\n}\n`,
    );

    expect(parsed).toEqual({ "packages/one": { version: "1.2.3" } });
  });

  it("keeps a comma that closes nothing because it is inside a string", function* () {
    const parsed = parseBunLockfile(
      `{\n  "workspaces": {\n    "packages/one": {\n      "name": "weird, }",\n      "version": "1.2.3",\n    },\n  },\n}\n`,
    );

    expect(parsed["packages/one"]).toEqual({ name: "weird, }", version: "1.2.3" });
  });
});

type Path = readonly (string | number)[];

/** This repository's manifests and lock, each safe for a case to edit. */
interface Recorded {
  readonly manifests: Map<string, unknown>;
  readonly lock: unknown;
}

function* recorded(): Operation<Recorded> {
  return {
    manifests: readWorkspaceManifests(fileURLToPath(repoRoot)),
    lock: parseBunLockText(yield* readTextFile(new URL("bun.lock", repoRoot))),
  };
}

function at(value: unknown, path: Path): unknown {
  return path.reduce((parent, key) => Reflect.get(Object(parent), key), value);
}

/** Set what `path` names, or remove it when `next` is undefined. */
function edit(value: unknown, path: Path, next: unknown): void {
  const parent = Object(at(value, path.slice(0, -1)));
  const key = path[path.length - 1];
  if (next === undefined) {
    Reflect.deleteProperty(parent, key);
  } else {
    Reflect.set(parent, key, next);
  }
}

/** The same value with every object's keys in the opposite order. */
function reversed(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(reversed);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, entry]) => [key, reversed(entry)]),
  );
}

function refusal(check: () => void): string {
  try {
    check();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "accepted";
}

describe("checkBunWorkspaceLock", () => {
  it("accepts this workspace, private member and all, in any key order", function* () {
    const { manifests, lock } = yield* recorded();
    expect([...manifests.keys()]).toContain("");
    expect([...manifests.keys()]).toContain("packages/test-support");
    checkBunWorkspaceLock(lock, manifests);
    checkBunWorkspaceLock(
      reversed(lock),
      new Map([...manifests].reverse().map(([key, manifest]) => [key, reversed(manifest)])),
    );
  });

  /** `bun install --frozen-lockfile` itself accepts the first of these. */
  it("names the manifest, the key and both values wherever the two disagree", function* () {
    const AGENT = "packages/agent";
    const SUPPORT = "packages/test-support";
    const cases: [string, Path, unknown, string][] = [
      [
        AGENT,
        ["dependencies", "zod"],
        undefined,
        `${AGENT}/package.json dependencies.zod is absent, ` +
          `bun.lock workspaces["${AGENT}"].dependencies.zod is "^4.3.6"`,
      ],
      [
        AGENT,
        ["dependencies", "zod"],
        "^4.0.0",
        `${AGENT}/package.json dependencies.zod is "^4.0.0", ` +
          `bun.lock workspaces["${AGENT}"].dependencies.zod is "^4.3.6"`,
      ],
      [
        "",
        ["devDependencies", "knip"],
        undefined,
        'package.json devDependencies.knip is absent, bun.lock workspaces[""].devDependencies.knip is "6.41.0"',
      ],
      [
        "packages/web",
        ["devDependencies"],
        undefined,
        "packages/web/package.json devDependencies is absent, " +
          'bun.lock workspaces["packages/web"].devDependencies is {',
      ],
      [
        "packages/cli",
        ["bin", "xmd"],
        "./src/bun.ts",
        'packages/cli/package.json bin.xmd is "./src/bun.ts", ' +
          'bun.lock workspaces["packages/cli"].bin.xmd is "./src/node.ts"',
      ],
      [
        AGENT,
        ["name"],
        "@executablemd/renamed",
        `${AGENT}/package.json name is "@executablemd/renamed", ` +
          `bun.lock workspaces["${AGENT}"].name is "@executablemd/agent"`,
      ],
      [
        SUPPORT,
        ["version"],
        "0.0.1",
        `${SUPPORT}/package.json version is "0.0.1", ` +
          `bun.lock workspaces["${SUPPORT}"].version is "0.0.0"`,
      ],
    ];
    for (const [directory, path, next, expected] of cases) {
      const { manifests, lock } = yield* recorded();
      edit(manifests.get(directory), path, next);
      const message = refusal(() => checkBunWorkspaceLock(lock, manifests));
      expect(message).toContain(expected);
      expect(message).toContain("Running setup again cannot repair this.");
    }
  });

  it("refuses members only one side knows, and local records that lead elsewhere", function* () {
    const AGENT = "@executablemd/agent";
    const cases: [string, (workspace: Recorded) => void, string][] = [
      [
        "a manifest the lock never heard of",
        ({ manifests }) => manifests.set("packages/new", { name: "new", version: "1.0.0" }),
        'packages/new/package.json is present, bun.lock workspaces["packages/new"] is absent',
      ],
      [
        "a removed member still locked",
        ({ manifests }) => manifests.delete("packages/agent"),
        'packages/agent/package.json is absent, bun.lock workspaces["packages/agent"] is present',
      ],
      [
        "two members with one name",
        ({ manifests, lock }) => {
          edit(manifests.get("packages/web"), ["name"], AGENT);
          edit(lock, ["workspaces", "packages/web", "name"], AGENT);
        },
        `packages/web/package.json and packages/agent/package.json are both named ${AGENT}`,
      ],
      [
        "a record that leads to another directory",
        ({ lock }) => edit(lock, ["packages", AGENT, 0], `${AGENT}@workspace:packages/web`),
        `bun.lock packages["${AGENT}"] is ["${AGENT}@workspace:packages/web"], not ["${AGENT}@workspace:packages/agent"]`,
      ],
      [
        "a registry copy of a member",
        ({ lock }) => {
          const zod = at(lock, ["packages", "zod"]);
          const copy = Array.isArray(zod) ? [`${AGENT}@0.15.0`, ...zod.slice(1)] : zod;
          edit(lock, ["packages", `@executablemd/cli/${AGENT}`], copy);
        },
        `records ${AGENT}@0.15.0 from a registry, and ${AGENT} is a member here`,
      ],
      [
        "an edge to no member",
        ({ manifests, lock }) => {
          const path = ["dependencies", "@executablemd/gone"];
          edit(manifests.get("packages/agent"), path, "workspace:*");
          edit(lock, ["workspaces", "packages/agent", ...path], "workspace:*");
        },
        "and no workspace member has that name",
      ],
      [
        "a member taken by range",
        ({ manifests, lock }) => {
          const path = ["dependencies", "@executablemd/core"];
          edit(manifests.get("packages/agent"), path, "^0.15.0");
          edit(lock, ["workspaces", "packages/agent", ...path], "^0.15.0");
        },
        'a workspace member is referenced as "workspace:*"',
      ],
    ];
    for (const [name, change, expected] of cases) {
      const workspace = yield* recorded();
      change(workspace);
      const message = refusal(() => checkBunWorkspaceLock(workspace.lock, workspace.manifests));
      expect(`${name}: ${message}`).toContain(expected);
    }
  });

  it("refuses a lock or a declaration whose shape it does not know", function* () {
    const cases: [Path, unknown, string][] = [
      [["lockfileVersion"], 2, "bun.lock lockfileVersion is 2, not 1"],
      [["configVersion"], undefined, "bun.lock configVersion is absent, not 1"],
      [["overrides"], {}, "bun.lock.overrides is not a field"],
      [
        ["workspaces", "packages/web", "optionalDependencies"],
        {},
        'bun.lock workspaces["packages/web"].optionalDependencies is not a field',
      ],
      [
        ["workspaces", "packages/web", "dependencies"],
        [],
        'bun.lock workspaces["packages/web"].dependencies is [], not an object',
      ],
      [
        ["workspaces", "packages/web", "dependencies", "ajv"],
        8,
        'bun.lock workspaces["packages/web"].dependencies.ajv is 8, not a string',
      ],
      [["packages", "zod", 1], "https://npm.jsr.io", "is not a registry package record"],
      [["packages", "zod", 3], "sha1-abc", "is not a registry package record"],
      [["packages", "zod", 0], "yaml@4.6.7", "which is not the package its key names"],
      [["packages", "zod", 2], { scripts: {} }, 'packages["zod"][2].scripts is not a field'],
    ];
    for (const [path, next, expected] of cases) {
      const { manifests, lock } = yield* recorded();
      edit(lock, path, next);
      expect(refusal(() => checkBunWorkspaceLock(lock, manifests))).toContain(expected);
    }

    // A frozen install accepts the last two and records neither: one installs
    // altered code, the other executables of the member's own.
    for (const [directory, field] of [
      ["packages/web", "peerDependencies"],
      ["", "patchedDependencies"],
      ["packages/agent", "directories"],
    ]) {
      const { manifests, lock } = yield* recorded();
      edit(manifests.get(directory), [field], {});
      expect(refusal(() => checkBunWorkspaceLock(lock, manifests))).toContain(
        `package.json ${field} is not a field this setup supports`,
      );
    }
  });
});

describe("setupBunDependencies", () => {
  const FROZEN = ["install", "--frozen-lockfile", "--ignore-scripts", "--linker", "isolated"];

  /** A checkout holding this repository's manifests and lock and nothing else. */
  function* checkout(): Operation<{ root: string; lock: string }> {
    const root = yield* useTempDirectory("bun-deps-");
    for (const directory of readWorkspaceManifests(fileURLToPath(repoRoot)).keys()) {
      yield* ensureDir(join(root, directory));
      const manifest = join(directory, "package.json");
      yield* writeTextFile(
        join(root, manifest),
        yield* readTextFile(join(fileURLToPath(repoRoot), manifest)),
      );
    }
    const lock = yield* readTextFile(new URL("bun.lock", repoRoot));
    yield* writeTextFile(join(root, "bun.lock"), lock);
    return { root, lock };
  }

  it("launches this Bun once, in the checkout, with the frozen isolated install", function* () {
    const { root } = yield* checkout();
    const launched: unknown[] = [];
    for (const args of [[], ["--offline"]]) {
      setupBunDependencies({
        root,
        args,
        bun: "1.5.0",
        launch(...call) {
          launched.push(call);
          return { status: 0, signal: null };
        },
      });
    }
    const options = { cwd: root, stdio: "inherit" };
    expect(launched).toEqual([
      [process.execPath, FROZEN, options],
      [process.execPath, [...FROZEN, "--offline"], options],
    ]);
  });

  it("launches nothing for another Bun, an unknown argument or another workspace", function* () {
    const { root } = yield* checkout();
    let launches = 0;
    const attempt = (bun: string | undefined, args: string[]) =>
      refusal(() =>
        setupBunDependencies({
          root,
          args,
          bun,
          launch() {
            launches += 1;
            return { status: 0, signal: null };
          },
        }),
      );

    expect(attempt("1.4.0", [])).toBe("this setup runs under Bun 1.5.0, not 1.4.0");
    expect(attempt(undefined, [])).toBe("this setup runs under Bun 1.5.0, not another runtime");
    expect(attempt("1.5.0", ["--production"])).toContain("usage:");
    expect(attempt("1.5.0", ["--offline", "--offline"])).toContain("usage:");

    const manifest = join(root, "package.json");
    const text = yield* readTextFile(manifest);
    yield* writeTextFile(manifest, text.replace('"packages/*"', '"packages/*", "site"'));
    expect(attempt("1.5.0", [])).toContain('this setup supports ["packages/*"] only');
    yield* writeTextFile(manifest, "{");
    expect(attempt("1.5.0", [])).toContain("package.json cannot be parsed:");
    yield* writeTextFile(manifest, text);
    yield* rm(join(root, "bun.lock"));
    expect(attempt("1.5.0", [])).toContain("bun.lock cannot be read:");
    expect(launches).toBe(0);
  });

  it("reports the installer's failure first, and a changed lock whatever it exited", function* () {
    const settled = [
      { result: { status: 0, signal: null }, failure: undefined, status: 1 },
      { result: { status: 7, signal: null }, failure: "bun install exited 7.", status: 7 },
      {
        result: { status: null, signal: "SIGTERM" },
        failure: "bun install was stopped by SIGTERM",
        status: 1,
      },
      { result: undefined, failure: "bun install did not start: no such program", status: 1 },
    ];
    for (const { result, failure, status } of settled) {
      const { root, lock } = yield* checkout();
      let caught: unknown;
      try {
        setupBunDependencies({
          root,
          args: [],
          bun: "1.5.0",
          launch() {
            // The launch is synchronous, so the change it stands for is too.
            // oxlint-disable-next-line local/no-sync-filesystem
            writeFileSync(join(root, "bun.lock"), `${lock}\n`);
            if (result === undefined) {
              throw new Error("no such program");
            }
            return result;
          },
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ status });
      const lines = String(Object(caught).message).split("\n");
      expect(lines.pop()).toBe("bun.lock changed during the install; discard this checkout");
      expect(lines).toHaveLength(failure === undefined ? 0 : 1);
      expect(lines.join()).toContain(failure ?? "");
    }
  });
});
