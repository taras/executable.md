import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { scoped, sleep, spawn, until, withResolvers } from "effection";
import { copyFile, ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { exec, ProcessApi } from "@effectionx/process";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { Buffer } from "node:buffer";
import { writeFileSync } from "node:fs";
import {
  chmod,
  cp,
  lstat,
  readdir,
  readFile,
  realpath,
  rename,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseBuildBunArgs } from "../build-bun.ts";
import type { BunBundler } from "../build-web-client-bun.ts";
import { parseCompileBunArgs } from "../compile-bun.ts";
import { buildBunFull, buildBunWeb, compileBunGuarded } from "../lib/build-bun.ts";
import { verifyBunHost } from "../lib/bun-host.ts";
import type { BunHostProbe } from "../lib/bun-host.ts";
import { parseBunLockfile } from "../lib/bun-lockfile.ts";
import {
  admitTransferPacket,
  parseTransferReceipt,
  readGitHeadIdentity,
  TRANSFER_SCHEMA,
} from "../lib/bun-transfer.ts";
import type { TransferProvenance } from "../lib/bun-transfer.ts";
import { checkBunWorkspaceLock, parseBunLockText } from "../lib/bun-workspace-lock.ts";
import { BunCompileBuilds } from "../lib/compile-bun.ts";
import {
  GHOSTTY_VT_OUTPUT,
  GHOSTTY_VT_RECIPE,
  parseGhosttyRecipe,
  verifyGhosttyModule,
} from "../lib/ghostty-vt-recipe.ts";
import { GhosttyDownloads } from "../lib/prepare-ghostty-vt.ts";
import {
  assertBunLaunchFlags,
  assertBunPrepared,
  resolveExecutableOutput,
  resolveWebOutput,
  selectCompileRoute,
} from "../lib/preflight-bun.ts";
import {
  BUN_FIXED_SOURCE_INPUTS,
  BUN_PREPARED_SCHEMA_VERSION,
  buildBunPreparedRecord,
  sha256Bytes,
  snapshotFixedSource,
  verifyBunPrepared,
  verifyBunWebCurrent,
} from "../lib/prepared-bun.ts";
import {
  BUN_PREPARED_MARKER,
  CLAUDE_SNAPSHOT_OUTPUT,
  MARKDOWN_BOUNDARY_OUTPUT,
  PREPARED_MARKER,
  TTY_GENERATED_OUTPUT,
  WEB_BUN_RECEIPT,
  WEB_CLIENT_OUTPUT,
} from "../lib/prepared.ts";
import { publishableMembers, publishedName } from "../lib/publishable-members.ts";
import { runFullBunSetup } from "../lib/setup-bun.ts";
import { FileRenames } from "../lib/staged-write.ts";
import { versionLockstepFindings } from "../lib/version-lockstep.ts";
import { prepareMarkdownWithBun } from "../prepare-markdown-bun.ts";
import { invalidateBunReadiness, parseSetupBunArgs } from "../setup-bun.ts";
import {
  checkRootResolutionConfig,
  readWorkspaceManifests,
  runJoinedBunInstall,
  setupBunDependencies,
} from "../setup-bun-deps.ts";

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

const MAC_ARM_PROBE: BunHostProbe = {
  platform: "darwin",
  arch: "arm64",
  bun: "1.5.0",
  executable: "/opt/bun/bin/bun",
  runCommand: () => ({ status: 0, stdout: "0\n", stderr: "" }),
};

const MAC_INTEL_PROBE: BunHostProbe = {
  platform: "darwin",
  arch: "x64",
  bun: "1.5.0",
  executable: "/opt/bun/bin/bun",
  runCommand: () => ({
    status: 1,
    stdout: "",
    stderr: "sysctl: unknown oid 'sysctl.proc_translated'\n",
  }),
};

const REQUIRED_WEB_FONT_PATHS = [
  "@fontsource/montserrat/files/montserrat-latin-400-normal.woff2",
  "@fontsource/montserrat/files/montserrat-latin-500-normal.woff2",
  "@fontsource/montserrat/files/montserrat-latin-600-normal.woff2",
  "@fontsource/montserrat/files/montserrat-latin-700-normal.woff2",
  "@fontsource/space-mono/files/space-mono-latin-400-normal.woff2",
  "@fontsource/space-mono/files/space-mono-latin-700-normal.woff2",
];

function manifestFieldEntries(manifest: unknown, field: string): [string, string][] {
  const value: unknown = Reflect.get(Object(manifest), field);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [];
  }
  return Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );
}

function* sameLengthRestoredMtimeMutate(
  filePath: string,
  mutate: (bytes: Buffer) => Buffer,
): Operation<() => Operation<void>> {
  const original = yield* until(readFile(filePath));
  const stats = yield* until(lstat(filePath));
  const mutated = mutate(original);
  expect(mutated.byteLength).toBe(original.byteLength);
  expect(mutated.equals(original)).toBe(false);
  yield* until(writeFile(filePath, mutated));
  yield* until(utimes(filePath, stats.atime, stats.mtime));
  return function* () {
    yield* until(writeFile(filePath, original));
    yield* until(utimes(filePath, stats.atime, stats.mtime));
  };
}

function flipOneByte(bytes: Buffer, index: number): Buffer {
  const copy = Buffer.from(bytes);
  copy[index] = copy[index] === 0x20 ? 0x09 : copy[index] === 0x61 ? 0x62 : 0x61;
  return copy;
}

interface PreparedBunFixture {
  readonly parent: string;
  readonly root: string;
  readonly hostProbe: BunHostProbe;
  readonly effectionEntry: string;
  readonly oxlintBindingNode: string;
  readonly shadcnManifest: string;
  readonly fontFile: string;
  readonly markerPath: string;
}

/**
 * Miniature isolated Bun checkout carrying this repository's real manifests,
 * lockfile, fixed source/recipe files, fixed generated outputs and an isolated
 * `node_modules/.bun` store, plus an ancestor `node_modules/` in `parent` to
 * prove missing/redirected local links never fall back to ancestor modules.
 */
function* preparedBunFixture(): Operation<PreparedBunFixture> {
  const repoDir = fileURLToPath(repoRoot);
  const parent = yield* until(realpath(yield* useTempDirectory("bun-prepared-f4-")));
  const root = join(parent, "checkout");
  yield* ensureDir(root);

  const manifests = readWorkspaceManifests(repoDir);
  for (const dir of manifests.keys()) {
    const rel = dir === "" ? "package.json" : `${dir}/package.json`;
    yield* ensureDir(dirname(join(root, rel)));
    yield* copyFile(join(repoDir, rel), join(root, rel));
  }
  for (const configFile of ["bun.lock", "bunfig.toml", ".npmrc"]) {
    yield* copyFile(join(repoDir, configFile), join(root, configFile));
  }

  for (const rel of BUN_FIXED_SOURCE_INPUTS) {
    yield* ensureDir(dirname(join(root, rel)));
    yield* copyFile(join(repoDir, rel), join(root, rel));
  }
  for (const entry of [
    "packages/cli/src/bun.ts",
    "packages/agent/api.ts",
    "packages/agent/host.ts",
    "packages/workflow/plugin.ts",
    "packages/web/mod.ts",
  ]) {
    yield* ensureDir(dirname(join(root, entry)));
    yield* copyFile(join(repoDir, entry), join(root, entry));
  }

  // Real generated fixed outputs from this Deno-prepared worktree.
  for (const fixedOut of [CLAUDE_SNAPSHOT_OUTPUT, MARKDOWN_BOUNDARY_OUTPUT, GHOSTTY_VT_OUTPUT]) {
    yield* ensureDir(dirname(join(root, fixedOut)));
    yield* copyFile(join(repoDir, fixedOut), join(root, fixedOut));
  }
  yield* ensureDir(join(root, TTY_GENERATED_OUTPUT));
  for (const name of yield* until(readdir(join(repoDir, TTY_GENERATED_OUTPUT)))) {
    yield* copyFile(
      join(repoDir, TTY_GENERATED_OUTPUT, name),
      join(root, TTY_GENERATED_OUTPUT, name),
    );
  }

  // Populate an isolated `node_modules/.bun` store for every declared dependency.
  const bunStore = join(root, "node_modules/.bun");
  yield* ensureDir(bunStore);
  const memberByName = new Map<string, string>();
  for (const [dir, manifest] of manifests) {
    const name = Reflect.get(Object(manifest), "name");
    if (dir !== "" && typeof name === "string") {
      memberByName.set(name, dir);
    }
  }

  const createdStores = new Map<string, string>();
  function* ensureStorePackage(
    pkgName: string,
    version: string,
    extraFiles: Record<string, string | Buffer> = {},
  ): Operation<string> {
    const key = `${pkgName}@${version}`;
    const existing = createdStores.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const storeSlug = `${pkgName.replace("/", "+")}@${version}`;
    const pkgDir = join(bunStore, storeSlug, "node_modules", pkgName);
    yield* ensureDir(pkgDir);
    yield* writeTextFile(
      join(pkgDir, "package.json"),
      `${JSON.stringify({ name: pkgName, version }, null, 2)}\n`,
    );
    yield* writeTextFile(join(pkgDir, "index.js"), `export const pkg = ${JSON.stringify(key)};\n`);
    for (const [relFile, content] of Object.entries(extraFiles)) {
      const target = join(pkgDir, relFile);
      yield* ensureDir(dirname(target));
      if (typeof content === "string") {
        yield* writeTextFile(target, content);
      } else {
        yield* until(writeFile(target, content));
      }
    }
    createdStores.set(key, pkgDir);
    return pkgDir;
  }

  // Host native oxlint binding for MAC_ARM_PROBE (`darwin`/`arm64`).
  const oxlintBindingName = "@oxlint/binding-darwin-arm64";
  const oxlintBindingDir = yield* ensureStorePackage(oxlintBindingName, "1.0.0", {
    "oxlint.darwin-arm64.node": Buffer.from("fake-native-binding-payload-v1"),
  });
  const oxlintDir = yield* ensureStorePackage("oxlint", "1.0.0");
  const oxlintStoreNm = join(bunStore, "oxlint@1.0.0", "node_modules", "@oxlint");
  yield* ensureDir(oxlintStoreNm);
  yield* until(symlink(oxlintBindingDir, join(oxlintStoreNm, "binding-darwin-arm64"), "dir"));

  const fontBytes = Buffer.from("wOF2-fixture-font-bytes");
  const montserratFiles: Record<string, Buffer> = {};
  const spaceMonoFiles: Record<string, Buffer> = {};
  for (const fontRel of REQUIRED_WEB_FONT_PATHS) {
    if (fontRel.startsWith("@fontsource/montserrat/")) {
      montserratFiles[fontRel.slice("@fontsource/montserrat/".length)] = fontBytes;
    } else if (fontRel.startsWith("@fontsource/space-mono/")) {
      spaceMonoFiles[fontRel.slice("@fontsource/space-mono/".length)] = fontBytes;
    }
  }

  const pinnedVersions = new Map<string, string>([
    ["packages/acp:@agentclientprotocol/sdk", "2.15.0"],
    ["packages/cli:@agentclientprotocol/sdk", "1.3.0"],
    ["packages/test-agent:@agentclientprotocol/sdk", "1.3.0"],
    ["effection", "4.1.0"],
    ["@rjsf/shadcn", "6.7.1"],
    ["@rjsf/validator-ajv8", "6.7.1"],
    ["@fontsource/montserrat", "5.3.0"],
    ["@fontsource/space-mono", "5.3.0"],
    ["oxlint", "1.0.0"],
  ]);

  const shadcnDir = yield* ensureStorePackage("@rjsf/shadcn", "6.7.1", {
    "dist/default.css": ":root { color: black; }\n",
  });
  yield* ensureStorePackage("@rjsf/validator-ajv8", "6.7.1", {
    "lib/index.js": "export default {};\n",
    "lib/createPrecompiledValidator.js": "export default function () {}\n",
  });
  yield* ensureStorePackage("@fontsource/montserrat", "5.3.0", montserratFiles);
  const spaceMonoDir = yield* ensureStorePackage("@fontsource/space-mono", "5.3.0", spaceMonoFiles);
  const effectionDir = yield* ensureStorePackage("effection", "4.1.0");

  for (const [dir, manifest] of manifests) {
    const nmDir = dir === "" ? join(root, "node_modules") : join(root, dir, "node_modules");
    const declared = [
      ...manifestFieldEntries(manifest, "dependencies"),
      ...manifestFieldEntries(manifest, "devDependencies"),
    ];
    if (declared.length === 0) {
      continue;
    }
    yield* ensureDir(nmDir);
    for (const [depName, selector] of declared) {
      const linkPath = join(nmDir, depName);
      yield* ensureDir(dirname(linkPath));
      if (selector === "workspace:*") {
        const targetDir = memberByName.get(depName);
        expect(targetDir).toBeDefined();
        yield* until(symlink(join(root, targetDir!), linkPath, "dir"));
        continue;
      }
      const version =
        pinnedVersions.get(`${dir}:${depName}`) ?? pinnedVersions.get(depName) ?? "1.0.0";
      const pkgDir = yield* ensureStorePackage(depName, version);
      yield* until(symlink(pkgDir, linkPath, "dir"));
    }
  }

  // Ancestor `node_modules/` outside checkout so missing/redirected local links
  // prove preflight refuses even when an ancestor directory could satisfy resolution.
  const ancestorNm = join(parent, "node_modules");
  yield* ensureDir(join(ancestorNm, "effection"));
  yield* writeTextFile(
    join(ancestorNm, "effection/package.json"),
    `${JSON.stringify({ name: "effection", version: "4.1.0" }, null, 2)}\n`,
  );
  yield* ensureDir(join(ancestorNm, "@rjsf/shadcn/dist"));
  yield* writeTextFile(
    join(ancestorNm, "@rjsf/shadcn/package.json"),
    `${JSON.stringify({ name: "@rjsf/shadcn", version: "6.7.1" }, null, 2)}\n`,
  );
  yield* writeTextFile(join(ancestorNm, "@rjsf/shadcn/dist/default.css"), ":root {}\n");

  const host = verifyBunHost({ probe: MAC_ARM_PROBE });
  const record = buildBunPreparedRecord({ root, host, transfer: undefined });
  const markerPath = join(root, BUN_PREPARED_MARKER);
  yield* writeTextFile(markerPath, `${JSON.stringify(record, null, 2)}\n`);

  return {
    parent,
    root,
    hostProbe: MAC_ARM_PROBE,
    effectionEntry: join(effectionDir, "index.js"),
    oxlintBindingNode: join(oxlintBindingDir, "oxlint.darwin-arm64.node"),
    shadcnManifest: join(shadcnDir, "package.json"),
    fontFile: join(spaceMonoDir, "files/space-mono-latin-700-normal.woff2"),
    markerPath,
  };
}

describe("native Bun launch, host, route, config and output invariants", () => {
  it("enforces --no-install --no-env-file and rejects conflicting launch flags and env", function* () {
    assertBunLaunchFlags(["--no-install", "--no-env-file"], {});

    expect(refusal(() => assertBunLaunchFlags(["--no-install"], {}))).toContain("--no-env-file");
    expect(refusal(() => assertBunLaunchFlags(["--no-env-file"], {}))).toContain("--no-install");
    for (const badFlag of [
      "--install",
      "--auto-install=fallback",
      "--preload=./hook.ts",
      "-r",
      "--config=bunfig.toml",
      "-c",
      "--env-file=.env",
    ]) {
      expect(
        refusal(() => assertBunLaunchFlags(["--no-install", "--no-env-file", badFlag], {})),
      ).toContain("conflicting Bun flag");
    }
    for (const key of [
      "NODE_OPTIONS",
      "BUN_OPTIONS",
      "BUN_CONFIG_AUTO_INSTALL",
      "BUN_CONFIG_PRELOAD",
      "BUN_CONFIG_FILE",
      "BUN_CONFIG_LINKER",
    ]) {
      expect(
        refusal(() => assertBunLaunchFlags(["--no-install", "--no-env-file"], { [key]: "1" })),
      ).toContain(`conflicting preboot environment variable ${key}`);
    }
  });

  it("rejects malformed, duplicate, flag-like and mixed CLI operands before work", function* () {
    expect(parseSetupBunArgs([])).toEqual({});
    expect(parseBuildBunArgs([])).toEqual({ mode: "full" });
    expect(parseBuildBunArgs(["--web-only"])).toEqual({ mode: "web-only" });
    expect(parseBuildBunArgs(["--web-only", "--out", "/tmp/c.ts"])).toEqual({
      mode: "web-only",
      rawOut: "/tmp/c.ts",
    });
    expect(parseBuildBunArgs(["--output", "dist/xmd-bun"])).toEqual({
      mode: "full",
      rawOutput: "dist/xmd-bun",
    });
    expect(parseCompileBunArgs(["--output", "dist/xmd-bun"])).toEqual({
      rawOutput: "dist/xmd-bun",
    });

    for (const bad of [
      ["--from"],
      ["--from", ""],
      ["--from", "--other"],
      ["--unknown"],
      ["--from", "/tmp/a", "--from", "/tmp/b"],
    ]) {
      expect(refusal(() => parseSetupBunArgs(bad))).toContain("usage:");
    }
    for (const bad of [
      ["--output"],
      ["--output", ""],
      ["--output", "--web-only"],
      ["--web-only", "--output", "dist/xmd-bun"],
      ["--web-only", "--out"],
      ["--web-only", "--out", ""],
      ["--web-only", "--out", "-x"],
      ["--out", "/tmp/c.ts"],
      ["--output", "dist/a", "--output", "dist/b"],
    ]) {
      expect(refusal(() => parseBuildBunArgs(bad))).toContain("usage:");
    }
    for (const bad of [["--output"], ["--output", ""], ["--output", "--flag"], ["--web-only"]]) {
      expect(refusal(() => parseCompileBunArgs(bad))).toContain("usage:");
    }
  });

  it("verifies exact host identity, translation and libc without conflating sysctl failure", function* () {
    expect(verifyBunHost({ probe: MAC_ARM_PROBE }).target).toBe("aarch64-apple-darwin");
    expect(verifyBunHost({ probe: MAC_INTEL_PROBE }).target).toBe("x86_64-apple-darwin");

    // Wrong Bun version and unsupported target
    expect(refusal(() => verifyBunHost({ probe: { ...MAC_ARM_PROBE, bun: "1.4.0" } }))).toContain(
      "requires Bun 1.5.0",
    );
    expect(
      refusal(() =>
        verifyBunHost({ probe: { ...MAC_ARM_PROBE, platform: "freebsd", arch: "x64" } }),
      ),
    ).toContain("unsupported platform/architecture");
    expect(
      refusal(() => verifyBunHost({ probe: MAC_ARM_PROBE, expectedTarget: "x86_64-apple-darwin" })),
    ).toContain("this machine is aarch64-apple-darwin, not x86_64-apple-darwin");

    // Translated macOS vs failed sysctl launch (distinct from Intel missing-key exception)
    expect(
      refusal(() =>
        verifyBunHost({
          probe: { ...MAC_ARM_PROBE, runCommand: () => ({ status: 0, stdout: "1\n", stderr: "" }) },
        }),
      ),
    ).toContain("running under translation");
    expect(
      refusal(() =>
        verifyBunHost({
          probe: {
            ...MAC_INTEL_PROBE,
            runCommand: () => ({
              status: null,
              stdout: "",
              stderr: "",
              error: new Error("ENOENT"),
            }),
          },
        }),
      ),
    ).toContain("failed to run sysctl");

    // Linux glibc vs musl/non-glibc
    expect(
      verifyBunHost({
        probe: {
          platform: "linux",
          arch: "x64",
          bun: "1.5.0",
          executable: "/usr/local/bin/bun",
          runCommand: () => ({ status: 0, stdout: "glibc 2.39\n", stderr: "" }),
        },
      }).libc,
    ).toBe("glibc 2.39");
    expect(
      refusal(() =>
        verifyBunHost({
          probe: {
            platform: "linux",
            arch: "x64",
            bun: "1.5.0",
            executable: "/usr/local/bin/bun",
            runCommand: () => ({ status: 1, stdout: "", stderr: "musl" }),
          },
        }),
      ),
    ).toContain("Linux host requires glibc");

    // Windows translation
    expect(
      refusal(() =>
        verifyBunHost({
          probe: {
            platform: "win32",
            arch: "x64",
            bun: "1.5.0",
            executable: "C:\\bun\\bun.exe",
            windowsTranslates: () => true,
          },
        }),
      ),
    ).toContain("running under translation");
  });

  it("selects Deno vs Bun compile routes strictly and refuses mixed, linked or bare trees", function* () {
    const base = yield* useTempDirectory("compile-route-");

    // Bare unprepared checkout
    expect(refusal(() => selectCompileRoute(base))).toContain("setup-bun.ts");

    // Deno marker alone -> deno
    const denoTree = join(base, "deno-only");
    yield* ensureDir(join(denoTree, PREPARED_MARKER));
    expect(selectCompileRoute(denoTree)).toBe("deno");

    // Bun store without marker -> bun (never falls back to deno)
    const bunStoreOnly = join(base, "bun-store-only");
    yield* ensureDir(join(bunStoreOnly, "node_modules/.bun"));
    expect(selectCompileRoute(bunStoreOnly)).toBe("bun");

    // Mixed Deno + Bun -> refused
    const mixed = join(base, "mixed");
    yield* ensureDir(join(mixed, PREPARED_MARKER));
    yield* ensureDir(join(mixed, "node_modules/.bun"));
    expect(refusal(() => selectCompileRoute(mixed))).toContain("mixed Deno and Bun");

    // Bare node_modules with no marker -> refused
    const bareNm = join(base, "bare-nm");
    yield* ensureDir(join(bareNm, "node_modules"));
    expect(refusal(() => selectCompileRoute(bareNm))).toContain("node_modules exists without");

    // Symlinked node_modules or marker -> refused
    const linked = join(base, "linked");
    const external = join(base, "ext-nm");
    yield* ensureDir(linked);
    yield* ensureDir(external);
    yield* until(symlink(external, join(linked, "node_modules"), "dir"));
    expect(refusal(() => selectCompileRoute(linked))).toContain("node_modules is a symbolic link");
  });

  it("enforces output safety, Windows .exe normalization and alias/symlink refusals", function* () {
    const parent = yield* until(realpath(yield* useTempDirectory("output-safety-")));
    const root = join(parent, "checkout");
    const external = join(parent, "external");
    yield* ensureDir(root);
    yield* ensureDir(external);

    // Default paths & Windows .exe normalization
    expect(resolveExecutableOutput({ root, rawOutput: undefined, platform: "darwin" })).toEqual({
      targetPath: join(root, "dist/xmd-bun"),
      displayPath: "dist/xmd-bun",
    });
    expect(resolveExecutableOutput({ root, rawOutput: "dist/custom", platform: "win32" })).toEqual({
      targetPath: join(root, "dist/custom.exe"),
      displayPath: "dist/custom.exe",
    });
    expect(
      resolveExecutableOutput({ root, rawOutput: "dist/custom.exe", platform: "win32" }),
    ).toEqual({
      targetPath: join(root, "dist/custom.exe"),
      displayPath: "dist/custom.exe",
    });

    // Symlinked OS parent of checkout (e.g. /var -> /private/var) still resolves cleanly
    const parentAlias = join(parent, "parent-alias");
    yield* until(symlink(parent, parentAlias, "dir"));
    const aliasedRoot = join(parentAlias, "checkout");
    expect(
      resolveExecutableOutput({ root: aliasedRoot, rawOutput: "dist/xmd-bun", platform: "darwin" }),
    ).toEqual({
      targetPath: join(root, "dist/xmd-bun"),
      displayPath: "dist/xmd-bun",
    });

    // Refused release/Deno names and paths outside dist/ inside checkout
    for (const badOut of [
      "dist/xmd",
      "dist/XMD",
      "dist/xmd.exe",
      "dist/xmd-aarch64-apple-darwin",
      "scripts/xmd-bun",
      "package.json",
    ]) {
      expect(
        refusal(() => resolveExecutableOutput({ root, rawOutput: badOut, platform: "darwin" })),
      ).toContain("output check:");
    }

    // External symlink alias pointing back into checkout
    const evilAlias = join(external, "to-checkout");
    yield* until(symlink(root, evilAlias, "dir"));
    expect(
      refusal(() =>
        resolveExecutableOutput({
          root,
          rawOutput: join(evilAlias, "dist/xmd-bun"),
          platform: "darwin",
        }),
      ),
    ).toContain("aliases into checkout");
    expect(
      refusal(() =>
        resolveWebOutput({
          root,
          cwd: external,
          rawOut: join(evilAlias, "packages/web/generated/client-bundle.ts"),
        }),
      ),
    ).toContain("aliases into checkout");

    // Private --out must lie outside the checkout
    for (const insideOut of [WEB_CLIENT_OUTPUT, "bunfig.toml", "dist/client.ts", "README.md"]) {
      expect(refusal(() => resolveWebOutput({ root, cwd: root, rawOut: insideOut }))).toContain(
        "private --out must lie outside the checkout",
      );
    }
    expect(resolveWebOutput({ root, cwd: external, rawOut: "private-client.ts" })).toEqual({
      targetPath: join(external, "private-client.ts"),
      canonical: false,
    });

    // Symlinked dist/ and symlinked packages/web/generated/
    yield* until(symlink(external, join(root, "dist"), "dir"));
    expect(refusal(() => resolveExecutableOutput({ root, rawOutput: "dist/xmd-bun" }))).toContain(
      "dist/ is a symbolic link",
    );
    yield* rm(join(root, "dist"));

    yield* ensureDir(join(root, "packages/web"));
    yield* until(symlink(external, join(root, "packages/web/generated"), "dir"));
    expect(refusal(() => resolveWebOutput({ root, cwd: root, rawOut: undefined }))).toContain(
      "symbolic link",
    );
    yield* rm(join(root, "packages/web/generated"));
    yield* ensureDir(join(root, "packages/web/generated"));
    yield* until(symlink(join(external, "r.json"), join(root, WEB_BUN_RECEIPT)));
    expect(refusal(() => resolveWebOutput({ root, cwd: root, rawOut: undefined }))).toContain(
      "symbolic link",
    );
  });

  it("refuses conflicting root lockfiles, bunfig.toml overrides and unsupported .npmrc lines", function* () {
    const root = yield* useTempDirectory("root-config-");
    yield* copyFile(join(fileURLToPath(repoRoot), "bunfig.toml"), join(root, "bunfig.toml"));
    yield* copyFile(join(fileURLToPath(repoRoot), ".npmrc"), join(root, ".npmrc"));
    checkRootResolutionConfig(root);

    for (const forbidden of ["bun.lockb", ".bunfig.toml", "package-lock.json", "yarn.lock"]) {
      yield* writeTextFile(join(root, forbidden), "x\n");
      expect(refusal(() => checkRootResolutionConfig(root))).toContain(forbidden);
      yield* rm(join(root, forbidden));
    }

    const origBunfig = yield* readTextFile(join(root, "bunfig.toml"));
    yield* writeTextFile(join(root, "bunfig.toml"), `${origBunfig}\npreload = ["./evil.ts"]\n`);
    expect(refusal(() => checkRootResolutionConfig(root))).toContain("conflicting setting");
    yield* writeTextFile(join(root, "bunfig.toml"), origBunfig);

    const origNpmrc = yield* readTextFile(join(root, ".npmrc"));
    yield* writeTextFile(join(root, ".npmrc"), `${origNpmrc}\nregistry=https://evil.invalid/\n`);
    expect(refusal(() => checkRootResolutionConfig(root))).toContain("unsupported setting");
  });
});

describe("native Bun fixed readiness preflight (F4)", () => {
  it("excludes editable Web scripts and docs from BUN_FIXED_SOURCE_INPUTS", function* () {
    for (const editable of [
      "scripts/build-web-client-bun.ts",
      "scripts/lib/web-client-assets.ts",
      "scripts/lib/web-client-module.ts",
      "scripts/lib/build-bun.ts",
      "packages/git/src/composition/components.md",
      "packages/web/client/helpers.ts",
    ]) {
      expect(BUN_FIXED_SOURCE_INPUTS).not.toContain(editable);
    }
    // Every required fixed recipe and both Markdown Rust sources stay pinned.
    for (const fixed of [
      "packages/acp/vendor/adapters/claude/sdk-transform.mjs",
      "scripts/prepare-claude-bun.ts",
      "packages/cli/vendor/tty/clay-text-cache.patch",
      "packages/cli/vendor/tty/NOTICE.txt",
      "packages/cli/vendor/tty/host.mjs",
      "packages/cli/vendor/tty/encoder/src/lib.rs",
      "packages/core/vendor/markdown-boundary/Cargo.lock",
      "packages/core/vendor/markdown-boundary/src/lib.rs",
      "packages/core/vendor/markdown-boundary/src/indent.rs",
      "packages/cli/vendor/ghostty-vt/recipe.json",
      "scripts/lib/ghostty-vt-recipe.ts",
      "scripts/lib/prepare-ghostty-vt.ts",
      "packages/cli/ghostty-vt-NOTICE.txt",
    ]) {
      expect(BUN_FIXED_SOURCE_INPUTS).toContain(fixed);
    }
  });

  it("refuses removed, truncated, schema/host-altered, symlinked and provenance-corrupted records", function* () {
    const fx = yield* preparedBunFixture();
    const check = () =>
      assertBunPrepared({
        root: fx.root,
        execArgv: ["--no-install", "--no-env-file"],
        env: {},
        hostProbe: fx.hostProbe,
      });
    const originalRecordBytes = yield* until(readFile(fx.markerPath));
    const originalRecord = JSON.parse(originalRecordBytes.toString("utf8"));
    check();

    // Remove record
    yield* rm(fx.markerPath);
    expect(refusal(check)).toContain("is missing");
    yield* until(writeFile(fx.markerPath, originalRecordBytes));
    check();

    // Truncate record
    yield* until(writeFile(fx.markerPath, originalRecordBytes.subarray(0, 64)));
    expect(refusal(check)).toContain("malformed JSON");
    yield* until(writeFile(fx.markerPath, originalRecordBytes));

    // Schema, bunVersion, host, unexpected field, malformed nested field, unexpected transfer provenance
    const recordCases: [string, (r: Record<string, unknown>) => void, string][] = [
      [
        "schemaVersion",
        (r) => {
          r.schemaVersion = BUN_PREPARED_SCHEMA_VERSION + 1;
        },
        "schemaVersion",
      ],
      [
        "bunVersion",
        (r) => {
          r.bunVersion = "1.4.0";
        },
        "bunVersion",
      ],
      [
        "host target",
        (r) => {
          Object.assign(Object(r.host), { target: "x86_64-apple-darwin" });
        },
        "was recorded for",
      ],
      [
        "unexpected field",
        (r) => {
          r.extra = true;
        },
        "unexpected field",
      ],
      [
        "malformed nested fixedOutputs",
        (r) => {
          r.fixedOutputs = {};
        },
        "malformed nested readiness fields",
      ],
      [
        "corrupted transfer provenance on self-producing host",
        (r) => {
          r.transfer = {
            schema: TRANSFER_SCHEMA,
            receiptSha256: "a".repeat(64),
            commit: "b".repeat(40),
            tree: "c".repeat(40),
            senderTarget: "aarch64-apple-darwin",
            producerMode: "bun-1.5.0",
            files: {},
          };
        },
        "unexpected transfer provenance",
      ],
      [
        "corrupted output origin",
        (r) => {
          Object.assign(Object(Reflect.get(Object(r.fixedOutputs), "markdownBoundary")), {
            origin: "transfer",
          });
        },
        "does not match recorded Bun readiness",
      ],
      [
        "corrupted ghostty origin",
        (r) => {
          Object.assign(Object(Reflect.get(Object(r.fixedOutputs), "ghosttyVt")), {
            origin: "transfer",
          });
        },
        "does not match recorded Bun readiness",
      ],
    ];
    for (const [label, mutate, expected] of recordCases) {
      const copy = JSON.parse(originalRecordBytes.toString("utf8"));
      mutate(copy);
      yield* writeTextFile(fx.markerPath, `${JSON.stringify(copy, null, 2)}\n`);
      expect(`${label}: ${refusal(check)}`).toContain(expected);
    }
    yield* until(writeFile(fx.markerPath, originalRecordBytes));

    // Symlink replacing readiness record
    const externalRecord = join(fx.parent, "external-record.json");
    yield* until(writeFile(externalRecord, originalRecordBytes));
    yield* rm(fx.markerPath);
    yield* until(symlink(externalRecord, fx.markerPath));
    expect(refusal(check)).toContain("not a regular file");
    yield* rm(fx.markerPath);
    yield* until(writeFile(fx.markerPath, originalRecordBytes));
    expect(originalRecord.schemaVersion).toBe(BUN_PREPARED_SCHEMA_VERSION);
    check();
  });

  it("refuses mutated lock, settings, raw-byte manifests, membership, links, Web-local deps, store, native binding and missing font", function* () {
    const fx = yield* preparedBunFixture();
    const check = () => verifyBunPrepared({ root: fx.root, hostProbe: fx.hostProbe });
    check();

    // Same-length restored-mtime raw-byte edits on bun.lock, root & member package.json, bunfig.toml, .npmrc
    for (const rel of [
      "bun.lock",
      "package.json",
      "packages/agent/package.json",
      "bunfig.toml",
      ".npmrc",
    ]) {
      const target = join(fx.root, rel);
      const restore = yield* sameLengthRestoredMtimeMutate(target, (bytes) => {
        const text = bytes.toString("utf8");
        const spaceIdx = text.indexOf(" ");
        if (spaceIdx >= 0) {
          const out = Buffer.from(bytes);
          out[spaceIdx] = 0x09;
          return out;
        }
        return flipOneByte(bytes, 0);
      });
      expect(`${rel}: ${refusal(check)}`).not.toBe(`${rel}: accepted`);
      yield* restore();
      check();
    }

    // Add and remove workspace member
    const extraMember = join(fx.root, "packages/extra");
    yield* ensureDir(extraMember);
    yield* writeTextFile(
      join(extraMember, "package.json"),
      `${JSON.stringify({ name: "@executablemd/extra", version: "0.0.0", private: true })}\n`,
    );
    expect(refusal(check)).toContain("packages/extra");
    yield* rm(extraMember, { recursive: true });
    check();

    const agentManifest = join(fx.root, "packages/agent/package.json");
    const savedAgentManifest = yield* until(readFile(agentManifest));
    yield* rm(agentManifest);
    expect(refusal(check)).toContain("packages/agent/package.json");
    yield* until(writeFile(agentManifest, savedAgentManifest));
    check();

    // Remove and redirect workspace link
    const wsLink = join(fx.root, "packages/cli/node_modules/@executablemd/core");
    const wsTarget = yield* until(realpath(wsLink));
    yield* rm(wsLink);
    expect(refusal(check)).toContain("@executablemd/core is missing");
    yield* until(symlink(join(fx.root, "packages/agent"), wsLink, "dir"));
    expect(refusal(check)).toContain("expected workspace member packages/core");
    yield* rm(wsLink);
    yield* until(symlink(wsTarget, wsLink, "dir"));
    check();

    // Remove and redirect Web-local dependency despite ancestor availability in fx.parent/node_modules
    const webShadcnLink = join(fx.root, "packages/web/node_modules/@rjsf/shadcn");
    const webShadcnTarget = yield* until(realpath(webShadcnLink));
    yield* rm(webShadcnLink);
    expect(refusal(check)).toContain("@rjsf/shadcn is missing");
    yield* until(symlink(join(fx.parent, "node_modules/@rjsf/shadcn"), webShadcnLink, "dir"));
    expect(refusal(check)).toContain("resolves outside checkout");
    yield* rm(webShadcnLink);
    yield* until(symlink(webShadcnTarget, webShadcnLink, "dir"));
    check();

    // Remove root effection despite ancestor availability in fx.parent/node_modules
    const effectionLink = join(fx.root, "node_modules/effection");
    const effectionTarget = yield* until(realpath(effectionLink));
    yield* rm(effectionLink);
    expect(refusal(check)).toContain("effection is missing");
    yield* until(symlink(effectionTarget, effectionLink, "dir"));
    check();

    // Damage store entry (same-length restored mtime), store manifest (valid JSON raw-byte swap), native binding, and replace store file with symlink
    const storeFiles: [string, string, (bytes: Buffer) => Buffer][] = [
      ["store entry", fx.effectionEntry, (bytes) => flipOneByte(bytes, 1)],
      [
        "store manifest",
        fx.shadcnManifest,
        (bytes) => {
          const idx = bytes.indexOf(0x20);
          const out = Buffer.from(bytes);
          out[idx] = 0x09;
          return out;
        },
      ],
      ["native binding", fx.oxlintBindingNode, (bytes) => flipOneByte(bytes, 1)],
    ];
    for (const [label, filePath, mutate] of storeFiles) {
      const restore = yield* sameLengthRestoredMtimeMutate(filePath, mutate);
      expect(`${label}: ${refusal(check)}`).toContain("executable dependency inputs");
      yield* restore();
      check();
    }

    const externalCopy = join(fx.parent, "symlinked-store-entry.js");
    const origEffectionEntry = yield* until(readFile(fx.effectionEntry));
    yield* until(writeFile(externalCopy, origEffectionEntry));
    yield* rm(fx.effectionEntry);
    yield* until(symlink(externalCopy, fx.effectionEntry));
    expect(refusal(check)).toContain("executable dependency inputs");
    yield* rm(fx.effectionEntry);
    yield* until(writeFile(fx.effectionEntry, origEffectionEntry));
    check();

    // Missing installed font is fixed damage (refused before Web-only can even run)
    const savedFont = join(fx.parent, "saved-font.woff2");
    yield* until(rename(fx.fontFile, savedFont));
    expect(refusal(check)).toContain("space-mono-latin-700-normal.woff2");
    yield* until(rename(savedFont, fx.fontFile));
    check();
  });

  it("refuses every fixed recipe/source edit, extra Rust source, payload damage, extra tty file and symlinked regular files", function* () {
    const fx = yield* preparedBunFixture();
    const check = () => verifyBunPrepared({ root: fx.root, hostProbe: fx.hostProbe });
    check();

    // Each required fixed recipe/source input (same-length restored mtime)
    const fixedInputs = [
      "packages/acp/vendor/adapters/claude/sdk-transform.mjs",
      "scripts/prepare-claude-bun.ts",
      "packages/cli/vendor/tty/clay-text-cache.patch",
      "packages/cli/vendor/tty/NOTICE.txt",
      "packages/cli/vendor/tty/encoder/src/lib.rs",
      "packages/cli/vendor/tty/host.mjs",
      "packages/core/vendor/markdown-boundary/Cargo.lock",
      "packages/core/vendor/markdown-boundary/src/lib.rs",
      "packages/core/vendor/markdown-boundary/src/indent.rs",
      "packages/cli/vendor/ghostty-vt/recipe.json",
      "scripts/lib/ghostty-vt-recipe.ts",
      "scripts/lib/prepare-ghostty-vt.ts",
      "packages/cli/ghostty-vt-NOTICE.txt",
    ];
    for (const rel of fixedInputs) {
      const restore = yield* sameLengthRestoredMtimeMutate(join(fx.root, rel), (bytes) =>
        flipOneByte(bytes, 0),
      );
      expect(`${rel}: ${refusal(check)}`).toContain(rel);
      yield* restore();
      check();
    }

    // Unexpected extra Rust source file in either crate
    for (const extraRs of [
      "packages/core/vendor/markdown-boundary/src/extra.rs",
      "packages/cli/vendor/tty/encoder/src/extra.rs",
    ]) {
      yield* writeTextFile(join(fx.root, extraRs), "pub fn extra() {}\n");
      expect(refusal(check)).toContain("expected source files");
      yield* rm(join(fx.root, extraRs));
      check();
    }

    // Damage, remove and symlink-replace each fixed payload
    const ttyNames = (yield* until(readdir(join(fx.root, TTY_GENERATED_OUTPUT)))).sort();
    const payloads = [
      CLAUDE_SNAPSHOT_OUTPUT,
      MARKDOWN_BOUNDARY_OUTPUT,
      GHOSTTY_VT_OUTPUT,
      `${TTY_GENERATED_OUTPUT}/${ttyNames[0]!}`,
    ];
    for (const rel of payloads) {
      const full = join(fx.root, rel);
      const original = yield* until(readFile(full));

      // Damage
      yield* until(writeFile(full, flipOneByte(original, 0)));
      expect(`${rel} damaged: ${refusal(check)}`).not.toBe(`${rel} damaged: accepted`);

      // Remove
      yield* rm(full);
      expect(`${rel} removed: ${refusal(check)}`).toContain("expected");

      // Replace regular file with symlink to identical bytes
      const copy = join(fx.parent, `copy-${rel.replaceAll("/", "_")}`);
      yield* until(writeFile(copy, original));
      yield* until(symlink(copy, full));
      expect(`${rel} symlink: ${refusal(check)}`).toContain("expected a regular file");

      yield* rm(full);
      yield* until(writeFile(full, original));
      check();
    }

    // Extra tty file (including dotfile)
    for (const extraName of ["extra.bin", ".hidden-extra"]) {
      const extraPath = join(fx.root, TTY_GENERATED_OUTPUT, extraName);
      yield* writeTextFile(extraPath, "unexpected\n");
      expect(refusal(check)).toContain("expected exact 21 files");
      yield* rm(extraPath);
      check();
    }

    // Replace an expected regular fixed source file with a symlink
    const indentRel = "packages/core/vendor/markdown-boundary/src/indent.rs";
    const indentFull = join(fx.root, indentRel);
    const indentBytes = yield* until(readFile(indentFull));
    const indentCopy = join(fx.parent, "indent-copy.rs");
    yield* until(writeFile(indentCopy, indentBytes));
    yield* rm(indentFull);
    yield* until(symlink(indentCopy, indentFull));
    expect(refusal(check)).toContain("not a regular file");
    yield* rm(indentFull);
    yield* until(writeFile(indentFull, indentBytes));
    check();
  });

  it("refuses corrupted transfer provenance and HEAD switches on receiving targets", function* () {
    const fx = yield* preparedBunFixture();
    // Add the x86_64 macOS oxlint binding so MAC_INTEL_PROBE passes layout validation.
    const intelBindingDir = join(
      fx.root,
      "node_modules/.bun/@oxlint+binding-darwin-x64@1.0.0/node_modules/@oxlint/binding-darwin-x64",
    );
    yield* ensureDir(intelBindingDir);
    yield* writeTextFile(
      join(intelBindingDir, "package.json"),
      `${JSON.stringify({ name: "@oxlint/binding-darwin-x64", version: "1.0.0" }, null, 2)}\n`,
    );
    yield* until(
      writeFile(join(intelBindingDir, "oxlint.darwin-x64.node"), Buffer.from("intel-binding")),
    );
    yield* until(
      symlink(
        intelBindingDir,
        join(fx.root, "node_modules/.bun/oxlint@1.0.0/node_modules/@oxlint/binding-darwin-x64"),
        "dir",
      ),
    );

    const mdHash = sha256Bytes(yield* until(readFile(join(fx.root, MARKDOWN_BOUNDARY_OUTPUT))));
    const head = { commit: "1".repeat(40), tree: "2".repeat(40) };
    const validTransfer: TransferProvenance = {
      schema: TRANSFER_SCHEMA,
      receiptSha256: "3".repeat(64),
      commit: head.commit,
      tree: head.tree,
      senderTarget: "aarch64-apple-darwin",
      producerMode: "bun-1.5.0",
      files: { "markdown-boundary.ts": mdHash },
    };

    const intelHost = verifyBunHost({ probe: MAC_INTEL_PROBE });
    const record = buildBunPreparedRecord({
      root: fx.root,
      host: intelHost,
      transfer: validTransfer,
      git: { head: () => head },
    });
    yield* writeTextFile(fx.markerPath, `${JSON.stringify(record, null, 2)}\n`);

    const checkIntel = (currentHead = head) =>
      verifyBunPrepared({
        root: fx.root,
        hostProbe: MAC_INTEL_PROBE,
        git: { head: () => currentHead },
      });
    checkIntel();

    // HEAD commit switch invalidates imported state
    expect(refusal(() => checkIntel({ commit: "9".repeat(40), tree: head.tree }))).toContain(
      "no longer matches imported transfer",
    );

    // Corrupted transfer provenance fields inside the readiness record
    const corruptCases: [string, unknown, string][] = [
      ["missing transfer", null, "missing transfer provenance"],
      [
        "wrong schema",
        { ...validTransfer, schema: "xmd-bun-inputs-2" },
        "unsupported transfer schema",
      ],
      [
        "untrusted sender",
        { ...validTransfer, senderTarget: "x86_64-apple-darwin" },
        "untrusted transfer sender",
      ],
      [
        "corrupted transfer file hash",
        { ...validTransfer, files: { "markdown-boundary.ts": "0".repeat(64) } },
        "does not match current fixed output",
      ],
      [
        "extra transfer file",
        {
          ...validTransfer,
          files: { "markdown-boundary.ts": mdHash, "tty/extra": "0".repeat(64) },
        },
        "do not match required roles",
      ],
    ];
    for (const [label, brokenTransfer, expected] of corruptCases) {
      yield* writeTextFile(
        fx.markerPath,
        `${JSON.stringify({ ...record, transfer: brokenTransfer }, null, 2)}\n`,
      );
      expect(`${label}: ${refusal(() => checkIntel())}`).toContain(expected);
    }
  });
});

const WIN_X64_PROBE: BunHostProbe = {
  platform: "win32",
  arch: "x64",
  bun: "1.5.0",
  executable: "C:\\bun\\bun.exe",
  windowsTranslates: () => false,
};

function* runCmd(
  command: string,
  args: readonly string[],
  cwd: string,
): Operation<{
  readonly code: number | undefined;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const result = yield* exec(command, {
    arguments: [...args],
    cwd,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: cwd,
      LC_ALL: "C",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_OPTIONAL_LOCKS: "0",
    },
  }).join();
  return { code: result.code, stdout: result.stdout, stderr: result.stderr };
}

function* initGitFixture(fx: PreparedBunFixture): Operation<{
  readonly rev: string;
  readonly tree: string;
  readonly validatorEntry: string;
  readonly bundler: BunBundler;
}> {
  const repoDir = fileURLToPath(repoRoot);
  for (const rel of [
    "scripts/bun-transfer.sh",
    "scripts/build-web-client-bun.ts",
    "scripts/lib/web-client-assets.ts",
    "scripts/lib/web-client-module.ts",
    "scripts/lib/build-bun.ts",
  ]) {
    yield* ensureDir(dirname(join(fx.root, rel)));
    yield* copyFile(join(repoDir, rel), join(fx.root, rel));
  }
  yield* until(
    cp(join(repoDir, "packages/web/client"), join(fx.root, "packages/web/client"), {
      recursive: true,
    }),
  );
  yield* writeTextFile(
    join(fx.root, ".gitignore"),
    ["node_modules/", "packages/*/generated/", "dist/", ""].join("\n"),
  );

  // Add cross-target native bindings and Windows ctrlc-windows assets so all 3 target policies can run.
  const extraBindings: readonly [string, string][] = [
    ["@oxlint/binding-darwin-x64", "oxlint.darwin-x64.node"],
    ["@oxlint/binding-win32-x64-msvc", "oxlint.win32-x64-msvc.node"],
  ];
  for (const [pkgName, fileName] of extraBindings) {
    const slug = `${pkgName.replace("/", "+")}@1.0.0`;
    const pkgDir = join(fx.root, "node_modules/.bun", slug, "node_modules", pkgName);
    yield* ensureDir(pkgDir);
    yield* writeTextFile(
      join(pkgDir, "package.json"),
      `${JSON.stringify({ name: pkgName, version: "1.0.0" }, null, 2)}\n`,
    );
    yield* until(writeFile(join(pkgDir, fileName), Buffer.from(`binding:${pkgName}`)));
    const linkDest = join(fx.root, "node_modules/.bun/oxlint@1.0.0/node_modules", pkgName);
    yield* ensureDir(dirname(linkDest));
    yield* until(symlink(pkgDir, linkDest, "dir"));
  }
  const ctrlcDir = join(
    fx.root,
    "node_modules/.bun/ctrlc-windows@1.0.0/node_modules/ctrlc-windows",
  );
  yield* ensureDir(join(ctrlcDir, "dist/x64"));
  yield* writeTextFile(
    join(ctrlcDir, "package.json"),
    `${JSON.stringify({ name: "ctrlc-windows", version: "1.0.0" }, null, 2)}\n`,
  );
  yield* until(writeFile(join(ctrlcDir, "dist/x64/ctrlc-windows.node"), Buffer.from("ctrlc-node")));
  yield* until(
    writeFile(join(ctrlcDir, "dist/x64/process-killer.exe"), Buffer.from("process-killer")),
  );
  yield* until(
    symlink(
      ctrlcDir,
      join(fx.root, "node_modules/.bun/effection@4.1.0/node_modules/ctrlc-windows"),
      "dir",
    ),
  );

  const gitSteps: readonly (readonly string[])[] = [
    ["init", "-q", "-b", "main"],
    ["config", "user.name", "XMD Test"],
    ["config", "user.email", "test@example.invalid"],
    ["add", "."],
    ["commit", "-q", "-m", "fixture-base"],
  ];
  for (const args of gitSteps) {
    const res = yield* runCmd("git", args, fx.root);
    expect(`git ${args.join(" ")}: ${res.code} ${res.stderr}`).toBe(`git ${args.join(" ")}: 0 `);
  }
  const head = readGitHeadIdentity(fx.root);
  const validatorEntry = join(
    fx.root,
    "node_modules/.bun/@rjsf+validator-ajv8@6.7.1/node_modules/@rjsf/validator-ajv8/lib/index.js",
  );
  const bundler: BunBundler = {
    resolveSync: () => validatorEntry,
    build: () =>
      Promise.resolve({
        success: true,
        logs: [],
        outputs: [
          {
            kind: "entry-point",
            path: "main.js",
            text: () => Promise.resolve('(() => { window.__XMD_TRANSFER__ = "ok"; })();'),
          },
        ],
      }),
  };
  return { rev: head.commit, tree: head.tree, validatorEntry, bundler };
}

describe("native Bun trusted transfer sender and receiver (F3)", () => {
  it("validates transfer receipt syntax strictly including line endings, ordering and traversal", function* () {
    const commit = "a".repeat(40);
    const tree = "b".repeat(40);
    const hash = "c".repeat(64);
    const valid = [
      TRANSFER_SCHEMA,
      commit,
      tree,
      "aarch64-apple-darwin",
      "bun-1.5.0",
      `${hash}  markdown-boundary.ts`,
      "",
    ].join("\n");
    expect(parseTransferReceipt(Buffer.from(valid, "ascii"))).toEqual({
      schema: TRANSFER_SCHEMA,
      commit,
      tree,
      senderTarget: "aarch64-apple-darwin",
      producerMode: "bun-1.5.0",
      files: { "markdown-boundary.ts": hash },
    });

    const invalidCases: [string, string, string][] = [
      ["CRLF", valid.replaceAll("\n", "\r\n"), "ASCII with LF"],
      ["non-ASCII", `${valid.slice(0, -1)}é\n`, "ASCII with LF"],
      ["no trailing LF", valid.slice(0, -1), "single LF"],
      ["bad schema", valid.replace(TRANSFER_SCHEMA, "xmd-bun-inputs-9"), "schema"],
      ["short commit", valid.replace(commit, "abc"), "commit is invalid"],
      ["unsupported mode", valid.replace("bun-1.5.0", "node-22"), "producer mode is unsupported"],
      [
        "untrusted sender for bun",
        valid.replace("aarch64-apple-darwin", "x86_64-apple-darwin"),
        "not trusted",
      ],
      ["untrusted sender for deno", valid.replace("bun-1.5.0", "deno-2.9.5"), "not trusted"],
      ["traversal path", valid.replace("markdown-boundary.ts", "../escape.ts"), "path is unsafe"],
      [
        "unsorted paths",
        [
          TRANSFER_SCHEMA,
          commit,
          tree,
          "aarch64-apple-darwin",
          "bun-1.5.0",
          `${hash}  tty/z.js`,
          `${hash}  markdown-boundary.ts`,
          "",
        ].join("\n"),
        "strictly sorted",
      ],
    ];
    for (const [label, body, expected] of invalidCases) {
      expect(
        `${label}: ${refusal(() => parseTransferReceipt(Buffer.from(body, "utf8")))}`,
      ).toContain(expected);
    }
  });

  it("produces real packets via scripts/bun-transfer.sh and exercises actual receiver policies and refusals", function* () {
    const fx = yield* preparedBunFixture();
    const { rev, tree } = yield* initGitFixture(fx);
    const packetsDir = join(fx.parent, "packets");
    yield* ensureDir(packetsDir);

    const mdPacket = join(packetsDir, "md-only");
    const winPacket = join(packetsDir, "md-tty");

    // Real sender producing markdown-only and markdown+tty packets from Bun readiness.
    const sendMd = yield* runCmd(
      "bash",
      ["scripts/bun-transfer.sh", rev, "aarch64-apple-darwin", "bun-1.5.0", "markdown", mdPacket],
      fx.root,
    );
    expect(`sendMd: ${sendMd.code} ${sendMd.stderr}`).toBe("sendMd: 0 ");

    const sendWin = yield* runCmd(
      "bash",
      [
        "scripts/bun-transfer.sh",
        rev,
        "aarch64-apple-darwin",
        "bun-1.5.0",
        "markdown+tty",
        winPacket,
      ],
      fx.root,
    );
    expect(`sendWin: ${sendWin.code} ${sendWin.stderr}`).toBe("sendWin: 0 ");
    expect((yield* until(readdir(mdPacket))).sort()).toEqual(["markdown-boundary.ts", "receipt"]);
    expect((yield* until(readdir(winPacket))).sort()).toEqual([
      "markdown-boundary.ts",
      "receipt",
      "tty",
    ]);

    // Also verify the Linux x64 deno-2.9.5 sender mode against a Deno readiness directory.
    const denoPacket = join(packetsDir, "deno-md-tty");
    yield* ensureDir(join(fx.root, PREPARED_MARKER));
    const sendDeno = yield* runCmd(
      "bash",
      [
        "scripts/bun-transfer.sh",
        rev,
        "x86_64-unknown-linux-gnu",
        "deno-2.9.5",
        "markdown+tty",
        denoPacket,
      ],
      fx.root,
    );
    expect(`sendDeno: ${sendDeno.code} ${sendDeno.stderr}`).toBe("sendDeno: 0 ");
    const admittedFromDeno = admitTransferPacket({
      root: fx.root,
      target: "x86_64-pc-windows-msvc",
      fromDir: denoPacket,
    });
    expect(admittedFromDeno?.provenance.producerMode).toBe("deno-2.9.5");
    expect(admittedFromDeno?.provenance.senderTarget).toBe("x86_64-unknown-linux-gnu");
    yield* rm(join(fx.root, PREPARED_MARKER), { recursive: true });

    // Real sender refuses existing destination, inside-checkout destination, wrong mode/target, dirty tracked file and extra generated file.
    const dupDest = yield* runCmd(
      "bash",
      ["scripts/bun-transfer.sh", rev, "aarch64-apple-darwin", "bun-1.5.0", "markdown", mdPacket],
      fx.root,
    );
    expect(dupDest.code).not.toBe(0);
    expect(dupDest.stderr).toContain("destination already exists");

    const insideDest = yield* runCmd(
      "bash",
      [
        "scripts/bun-transfer.sh",
        rev,
        "aarch64-apple-darwin",
        "bun-1.5.0",
        "markdown",
        join(fx.root, "inside-packet"),
      ],
      fx.root,
    );
    expect(insideDest.code).not.toBe(0);
    expect(insideDest.stderr).toContain("outside the checkout");

    const badSenderMode = yield* runCmd(
      "bash",
      [
        "scripts/bun-transfer.sh",
        rev,
        "aarch64-apple-darwin",
        "deno-2.9.5",
        "markdown",
        join(packetsDir, "bad-deno-arm"),
      ],
      fx.root,
    );
    expect(badSenderMode.code).not.toBe(0);
    expect(badSenderMode.stderr).toContain("requires x86_64-unknown-linux-gnu");

    // Extra file in packages/core/generated refused by sender.
    const extraGen = join(fx.root, "packages/core/generated/extra.ts");
    yield* writeTextFile(extraGen, "export {};\n");
    const extraGenRes = yield* runCmd(
      "bash",
      [
        "scripts/bun-transfer.sh",
        rev,
        "aarch64-apple-darwin",
        "bun-1.5.0",
        "markdown",
        join(packetsDir, "extra-gen"),
      ],
      fx.root,
    );
    expect(extraGenRes.code).not.toBe(0);
    expect(extraGenRes.stderr).toContain("unexpected entries in packages/core/generated");
    yield* rm(extraGen);

    // Extra, damaged or symlinked Ghostty entry in packages/cli/generated refused by markdown+tty sender.
    const extraCliGen = join(fx.root, "packages/cli/generated/extra.ts");
    yield* writeTextFile(extraCliGen, "export {};\n");
    const extraCliGenRes = yield* runCmd(
      "bash",
      [
        "scripts/bun-transfer.sh",
        rev,
        "aarch64-apple-darwin",
        "bun-1.5.0",
        "markdown+tty",
        join(packetsDir, "extra-cli-gen"),
      ],
      fx.root,
    );
    expect(extraCliGenRes.code).not.toBe(0);
    expect(extraCliGenRes.stderr).toContain("unexpected entries in packages/cli/generated");
    yield* rm(extraCliGen);

    const ghosttyFull = join(fx.root, GHOSTTY_VT_OUTPUT);
    const origGhosttyBytes = yield* until(readFile(ghosttyFull));
    yield* writeTextFile(ghosttyFull, "export const ghosttyVtBase64 = '';\n");
    const badGhosttyRes = yield* runCmd(
      "bash",
      [
        "scripts/bun-transfer.sh",
        rev,
        "aarch64-apple-darwin",
        "bun-1.5.0",
        "markdown+tty",
        join(packetsDir, "bad-ghostty"),
      ],
      fx.root,
    );
    expect(badGhosttyRes.code).not.toBe(0);
    expect(badGhosttyRes.stderr).toContain("ghostty-vt.ts hash");

    const ghosttyCopy = join(packetsDir, "ghostty-copy.ts");
    yield* until(writeFile(ghosttyCopy, origGhosttyBytes));
    yield* rm(ghosttyFull);
    yield* until(symlink(ghosttyCopy, ghosttyFull));
    const linkGhosttyRes = yield* runCmd(
      "bash",
      [
        "scripts/bun-transfer.sh",
        rev,
        "aarch64-apple-darwin",
        "bun-1.5.0",
        "markdown+tty",
        join(packetsDir, "link-ghostty"),
      ],
      fx.root,
    );
    expect(linkGhosttyRes.code).not.toBe(0);
    expect(linkGhosttyRes.stderr).toContain("generated Ghostty module is missing or linked");
    yield* rm(ghosttyFull);
    yield* until(writeFile(ghosttyFull, origGhosttyBytes));

    // Real receiver admission across all three target policies.
    expect(
      admitTransferPacket({
        root: fx.root,
        target: "aarch64-apple-darwin",
        fromDir: undefined,
      }),
    ).toBeUndefined();
    expect(
      refusal(() =>
        admitTransferPacket({
          root: fx.root,
          target: "aarch64-apple-darwin",
          fromDir: mdPacket,
        }),
      ),
    ).toContain("accepts no --from packet");

    expect(
      refusal(() =>
        admitTransferPacket({
          root: fx.root,
          target: "x86_64-apple-darwin",
          fromDir: undefined,
        }),
      ),
    ).toContain("requires --from");
    expect(
      refusal(() =>
        admitTransferPacket({
          root: fx.root,
          target: "x86_64-apple-darwin",
          fromDir: winPacket,
        }),
      ),
    ).toContain("expected entries [markdown-boundary.ts, receipt]");
    const admittedMacIntel = admitTransferPacket({
      root: fx.root,
      target: "x86_64-apple-darwin",
      fromDir: mdPacket,
    });
    expect(admittedMacIntel?.provenance.commit).toBe(rev);
    expect(admittedMacIntel?.provenance.tree).toBe(tree);
    expect(admittedMacIntel?.ttyFiles).toBeUndefined();

    expect(
      refusal(() =>
        admitTransferPacket({
          root: fx.root,
          target: "x86_64-pc-windows-msvc",
          fromDir: mdPacket,
        }),
      ),
    ).toContain("expected entries [markdown-boundary.ts, receipt, tty]");
    const admittedWin = admitTransferPacket({
      root: fx.root,
      target: "x86_64-pc-windows-msvc",
      fromDir: winPacket,
    });
    expect(Object.keys(admittedWin?.ttyFiles ?? {})).toHaveLength(21);

    // Wrong commit with identical tree bytes (empty second commit) -> refused.
    const emptyCommit = yield* runCmd(
      "git",
      ["commit", "--allow-empty", "-m", "same-tree"],
      fx.root,
    );
    expect(emptyCommit.code).toBe(0);
    expect(
      refusal(() =>
        admitTransferPacket({
          root: fx.root,
          target: "x86_64-apple-darwin",
          fromDir: mdPacket,
        }),
      ),
    ).toContain("does not match checkout HEAD");
    const resetBack = yield* runCmd("git", ["reset", "--hard", rev], fx.root);
    expect(resetBack.code).toBe(0);

    // Wrong tree with identical commit and identical payload bytes -> refused.
    expect(
      refusal(() =>
        admitTransferPacket({
          root: fx.root,
          target: "x86_64-apple-darwin",
          fromDir: mdPacket,
          git: { head: () => ({ commit: rev, tree: "9".repeat(40) }) },
        }),
      ),
    ).toContain("does not match checkout HEAD tree");

    // Divergent local indent.rs and encoder/Cargo.lock refused even though packet hashes match.
    for (const rel of [
      "packages/core/vendor/markdown-boundary/src/indent.rs",
      "packages/cli/vendor/tty/encoder/Cargo.lock",
    ]) {
      const full = join(fx.root, rel);
      const restore = yield* sameLengthRestoredMtimeMutate(full, (bytes) => flipOneByte(bytes, 0));
      expect(
        `${rel}: ${refusal(() =>
          admitTransferPacket({
            root: fx.root,
            target: "x86_64-pc-windows-msvc",
            fromDir: winPacket,
          }),
        )}`,
      ).toContain(`tracked file ${rel} diverges`);
      yield* restore();
    }

    // Mutate copies of the real packet: unsupported sender, stale receipt, damaged payload, links, external alias, extra tty file.
    const mutatePacket = function* (
      source: string,
      name: string,
      target: string,
      mutate: (dir: string) => Operation<void>,
    ): Operation<string> {
      const copy = join(packetsDir, name);
      yield* until(cp(source, copy, { recursive: true }));
      yield* mutate(copy);
      return refusal(() => admitTransferPacket({ root: fx.root, target, fromDir: copy }));
    };

    expect(
      yield* mutatePacket(mdPacket, "bad-sender", "x86_64-apple-darwin", function* (dir) {
        const text = yield* readTextFile(join(dir, "receipt"));
        yield* writeTextFile(
          join(dir, "receipt"),
          text.replace("aarch64-apple-darwin", "x86_64-apple-darwin"),
        );
      }),
    ).toContain("not trusted");

    expect(
      yield* mutatePacket(mdPacket, "stale-receipt", "x86_64-apple-darwin", function* (dir) {
        const text = yield* readTextFile(join(dir, "receipt"));
        yield* writeTextFile(
          join(dir, "receipt"),
          text.replace(
            /[0-9a-f]{64}  markdown-boundary\.ts/,
            `${"0".repeat(64)}  markdown-boundary.ts`,
          ),
        );
      }),
    ).toContain("does not match receipt");

    expect(
      yield* mutatePacket(mdPacket, "damaged-md", "x86_64-apple-darwin", function* (dir) {
        yield* writeTextFile(join(dir, "markdown-boundary.ts"), "export const x = 1;\n");
      }),
    ).toContain("does not match receipt");

    expect(
      yield* mutatePacket(mdPacket, "linked-md", "x86_64-apple-darwin", function* (dir) {
        const ext = join(packetsDir, "linked-md-target.ts");
        yield* copyFile(join(dir, "markdown-boundary.ts"), ext);
        yield* rm(join(dir, "markdown-boundary.ts"));
        yield* until(symlink(ext, join(dir, "markdown-boundary.ts")));
      }),
    ).toContain("expected a regular file");

    expect(
      yield* mutatePacket(winPacket, "extra-tty", "x86_64-pc-windows-msvc", function* (dir) {
        yield* writeTextFile(join(dir, "tty/.extra-dot"), "nope\n");
      }),
    ).toContain("tty directory entries do not match local recipe");

    expect(
      yield* mutatePacket(winPacket, "linked-tty", "x86_64-pc-windows-msvc", function* (dir) {
        const extTty = join(packetsDir, "ext-tty");
        yield* until(cp(join(dir, "tty"), extTty, { recursive: true }));
        yield* rm(join(dir, "tty"), { recursive: true });
        yield* until(symlink(extTty, join(dir, "tty"), "dir"));
      }),
    ).toContain("symbolic link");

    // Symlinked packet dir itself and external symlink ancestor aliasing inside checkout.
    const symlinkPacket = join(packetsDir, "symlink-packet");
    yield* until(symlink(mdPacket, symlinkPacket, "dir"));
    expect(
      refusal(() =>
        admitTransferPacket({
          root: fx.root,
          target: "x86_64-apple-darwin",
          fromDir: symlinkPacket,
        }),
      ),
    ).toContain("is not a directory");

    const insideDir = join(fx.root, "dist/hidden-packet");
    yield* until(cp(mdPacket, insideDir, { recursive: true }));
    const externalAliasToRoot = join(packetsDir, "alias-to-root");
    yield* until(symlink(fx.root, externalAliasToRoot, "dir"));
    expect(
      refusal(() =>
        admitTransferPacket({
          root: fx.root,
          target: "x86_64-apple-darwin",
          fromDir: join(externalAliasToRoot, "dist/hidden-packet"),
        }),
      ),
    ).toContain("aliases inside the checkout");
    yield* rm(join(fx.root, "dist"), { recursive: true });
  });

  it("prepares receiving checkouts with zero compiler calls, survives packet removal, invalidates on HEAD switch, and refuses verify fallback on local failure", function* () {
    const fx = yield* preparedBunFixture();
    const { rev, bundler } = yield* initGitFixture(fx);
    const packetsDir = join(fx.parent, "recv-packets");
    yield* ensureDir(packetsDir);
    const winPacket = join(packetsDir, "win-packet");

    const sent = yield* runCmd(
      "bash",
      [
        "scripts/bun-transfer.sh",
        rev,
        "aarch64-apple-darwin",
        "bun-1.5.0",
        "markdown+tty",
        winPacket,
      ],
      fx.root,
    );
    expect(`sent: ${sent.code} ${sent.stderr}`).toBe("sent: 0 ");

    // Remove existing generated outputs and readiness record to simulate a fresh Windows receiver after install.
    const savedClaude = join(fx.parent, "saved-claude.ts");
    yield* copyFile(join(fx.root, CLAUDE_SNAPSHOT_OUTPUT), savedClaude);
    const ghosttyRecipe = parseGhosttyRecipe(yield* readTextFile(join(fx.root, GHOSTTY_VT_RECIPE)));
    const ghosttyWasm = verifyGhosttyModule(
      GHOSTTY_VT_OUTPUT,
      yield* until(readFile(join(fx.root, GHOSTTY_VT_OUTPUT))),
      ghosttyRecipe,
    );
    yield* rm(join(fx.root, "packages/acp/generated"), { recursive: true });
    yield* rm(join(fx.root, "packages/core/generated"), { recursive: true });
    yield* rm(join(fx.root, "packages/cli/generated"), { recursive: true });
    yield* rm(fx.markerPath);

    const winHost = verifyBunHost({ probe: WIN_X64_PROBE });
    const admitted = admitTransferPacket({
      root: fx.root,
      target: winHost.target,
      fromDir: winPacket,
    });
    expect(admitted).toBeDefined();

    // Prove ZERO compiler/subprocess calls occur for transferred Markdown & tty roles,
    // while Ghostty prepares locally from its pinned recipe via prepareGhosttyVt.
    let spawnedProcesses = 0;
    const ghosttyDownloads: string[] = [];
    yield* scoped(function* () {
      yield* GhosttyDownloads.set(function* (url) {
        ghosttyDownloads.push(url);
        return ghosttyWasm;
      });
      yield* ProcessApi.around({
        // deno-lint-ignore require-yield
        *exec([command, options]) {
          spawnedProcesses += 1;
          throw new Error(
            `unexpected compiler/process call during transferred role: ${command} ${(options?.arguments ?? []).join(" ")}`,
          );
        },
      });
      yield* runFullBunSetup({
        root: pathToFileURL(`${fx.root}/`),
        host: winHost,
        transfer: admitted,
        fixedSourceBeforeInstall: snapshotFixedSource(fx.root),
        bundler,
        *prepareClaude() {
          yield* ensureDir(join(fx.root, "packages/acp/generated"));
          yield* copyFile(savedClaude, join(fx.root, CLAUDE_SNAPSHOT_OUTPUT));
        },
      });
    });
    expect(spawnedProcesses).toBe(0);
    expect(ghosttyDownloads).toEqual([ghosttyRecipe.url]);

    // Delete the external packet directory completely; offline preflight and Web rebuild still succeed!
    yield* rm(winPacket, { recursive: true });
    expect(yield* exists(winPacket)).toBe(false);
    assertBunPrepared({
      root: fx.root,
      requireCurrentWeb: true,
      execArgv: ["--no-install", "--no-env-file"],
      env: {},
      hostProbe: WIN_X64_PROBE,
    });
    yield* buildBunWeb({
      root: pathToFileURL(`${fx.root}/`),
      bun: "1.5.0",
      outputPath: join(fx.root, WEB_CLIENT_OUTPUT),
      canonical: true,
      bundler,
    });
    verifyBunWebCurrent(fx.root);

    // Real receiver Git HEAD switch immediately invalidates imported state.
    const switched = yield* runCmd(
      "git",
      ["commit", "--allow-empty", "-m", "head-switch"],
      fx.root,
    );
    expect(switched.code).toBe(0);
    expect(
      refusal(() =>
        assertBunPrepared({
          root: fx.root,
          execArgv: ["--no-install", "--no-env-file"],
          env: {},
          hostProbe: WIN_X64_PROBE,
        }),
      ),
    ).toContain("no longer matches imported transfer");

    // Break a required local producer (aarch64-apple-darwin Markdown) and prove NO --verify fallback occurs.
    const localHost = verifyBunHost({ probe: MAC_ARM_PROBE });
    yield* rm(fx.markerPath);
    let localError = "";
    yield* scoped(function* () {
      yield* ProcessApi.around({
        // deno-lint-ignore require-yield
        *exec([command]) {
          throw new Error(`simulated broken local compiler: ${command}`);
        },
      });
      try {
        // Even though valid packages/core/generated/markdown-boundary.ts is already on disk,
        // local mode must fail on broken rustup and never fall back to --verify!
        yield* prepareMarkdownWithBun({
          root: pathToFileURL(`${fx.root}/`),
          args: [],
          bun: "1.5.0",
          host: {
            executable: localHost.executable,
            platform: localHost.platform,
            arch: localHost.architecture,
            environment: { PATH: process.env.PATH },
            kill: () => {},
            // deno-lint-ignore require-yield
            *processes() {
              return "";
            },
            abandon(message) {
              throw new Error(message);
            },
          },
        });
      } catch (error) {
        localError = error instanceof Error ? error.message : String(error);
      }
    });
    expect(localError).toContain("simulated broken local compiler: rustup");
    expect(yield* exists(fx.markerPath)).toBe(false);
  });
});

function joinedInstallDriverCommand(
  driver: string,
  args: readonly string[],
): { command: string; arguments: string[] } {
  if (process.versions.bun) {
    return { command: process.execPath, arguments: ["--no-install", driver, ...args] };
  }
  if ("Deno" in globalThis) {
    return {
      command: process.execPath,
      arguments: ["run", "--allow-all", "--no-config", driver, ...args],
    };
  }
  // Load tsx directly on Node so SIGTERM reaches the driver process itself rather than
  // tsx's CLI supervisor, which escalates to SIGKILL after 30ms.
  return {
    command: process.execPath,
    arguments: ["--import", import.meta.resolve("tsx"), driver, ...args],
  };
}

describe("native Bun setup lifecycle controls (F1/F2)", () => {
  const itPosix = process.platform === "win32" ? it.skip : it;

  it("invalidates existing Bun readiness before failing fresh-tree checks and refuses symlinked markers", function* () {
    const fx = yield* preparedBunFixture();
    expect(yield* exists(fx.markerPath)).toBe(true);
    expect(invalidateBunReadiness(fx.root)).toBe(true);
    expect(yield* exists(fx.markerPath)).toBe(false);
    // Second call on absent marker returns false cleanly (ENOENT is fine).
    expect(invalidateBunReadiness(fx.root)).toBe(false);

    // Symlink in place of readiness marker must be refused, never unlinked.
    const ext = join(fx.parent, "linked-marker.json");
    yield* writeTextFile(ext, "{}\n");
    yield* until(symlink(ext, fx.markerPath));
    expect(refusal(() => invalidateBunReadiness(fx.root))).toContain("not a regular file");
    expect(yield* exists(ext)).toBe(true);
  });

  itPosix(
    "joins setup installer, preserves nonzero status with simultaneous lock damage, and stops on SIGTERM",
    function* () {
      const base = yield* useTempDirectory("joined-install-");
      const lockPath = join(base, "bun.lock");
      const origLock = Buffer.from('{"lockfileVersion":1}\n', "utf8");
      yield* until(writeFile(lockPath, origLock));

      // Script that mutates bun.lock AND exits 7: primary exit status 7 must be preserved alongside lock damage.
      const failingScript = join(base, "fail-install.sh");
      yield* writeTextFile(
        failingScript,
        ["#!/bin/sh", `printf 'mutated\\n' >> ${JSON.stringify(lockPath)}`, "exit 7", ""].join(
          "\n",
        ),
      );
      yield* until(chmod(failingScript, 0o755));

      let caught: unknown;
      try {
        yield* until(
          runJoinedBunInstall({
            root: base,
            executable: failingScript,
            env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
            lockBytes: origLock,
          }),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ status: 7 });
      const msg = caught instanceof Error ? caught.message : String(caught);
      expect(msg).toContain("bun install exited 7");
      expect(msg).toContain("bun.lock changed during the install");

      // SIGTERM stops a long-running installer child, waits for close before lock comparison,
      // exits with 143, and leaves no live child process behind.
      yield* until(writeFile(lockPath, origLock));
      const pidFile = join(base, "installer.pid");
      const sleepingScript = join(base, "sleep-install.sh");
      yield* writeTextFile(
        sleepingScript,
        ["#!/bin/sh", `printf '%s' "$$" > ${JSON.stringify(pidFile)}`, "sleep 30", ""].join("\n"),
      );
      yield* until(chmod(sleepingScript, 0o755));

      const driver = fileURLToPath(
        new URL("./fixtures/joined-bun-install-driver.ts", import.meta.url),
      );
      const launch = joinedInstallDriverCommand(driver, [base, sleepingScript, lockPath]);
      const proc = yield* ProcessApi.operations.exec(launch.command, {
        arguments: launch.arguments,
        cwd: base,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: base, TMPDIR: base },
      });
      let childPid = 0;
      for (let i = 0; i < 200; i += 1) {
        if (yield* exists(pidFile)) {
          const text = (yield* readTextFile(pidFile)).trim();
          if (/^\d+$/.test(text)) {
            childPid = Number(text);
            break;
          }
        }
        yield* sleep(25);
      }
      expect(childPid).toBeGreaterThan(0);
      process.kill(proc.pid, "SIGTERM");
      const termStatus = yield* proc.join();
      expect(termStatus.code).toBe(143);
      // Child process must already be gone once the joined parent returned.
      let childAlive = false;
      try {
        process.kill(childPid, 0);
        childAlive = true;
      } catch {
        childAlive = false;
      }
      expect(childAlive).toBe(false);
    },
  );

  it("gates producer, Web and final rename on runFullBunSetup with late-rename settlement and no collateral cleanup", function* () {
    const fx = yield* preparedBunFixture();
    const { bundler } = yield* initGitFixture(fx);
    const localHost = verifyBunHost({ probe: MAC_ARM_PROBE });
    const rootUrl = pathToFileURL(`${fx.root}/`);
    const fixedBefore = snapshotFixedSource(fx.root);
    const nmDir = join(fx.root, "node_modules");
    const siblingSentinel = join(nmDir, ".xmd-bun-prepared.json.sibling-sentinel.staged");
    yield* writeTextFile(siblingSentinel, "keep-me\n");

    const runWithGates = (overrides: {
      prepareLocalMarkdown?: () => Operation<void>;
      bundler?: BunBundler;
    }) =>
      runFullBunSetup({
        root: rootUrl,
        host: localHost,
        transfer: undefined,
        fixedSourceBeforeInstall: fixedBefore,
        bundler: overrides.bundler ?? bundler,
        *prepareClaude() {},
        prepareLocalMarkdown: overrides.prepareLocalMarkdown ?? function* () {},
        *prepareLocalTty() {},
        *prepareGhostty() {},
      });

    // 1. Producer failure leaves readiness absent and preserves primary error.
    yield* rm(fx.markerPath);
    let prodErr = "";
    try {
      yield* runWithGates({
        // deno-lint-ignore require-yield
        *prepareLocalMarkdown() {
          throw new Error("primary-markdown-failure");
        },
      });
    } catch (error) {
      prodErr = error instanceof Error ? error.message : String(error);
    }
    expect(prodErr).toContain("primary-markdown-failure");
    expect(yield* exists(fx.markerPath)).toBe(false);

    // 2. Web failure leaves readiness absent and preserves primary error.
    let webErr = "";
    try {
      yield* runWithGates({
        bundler: {
          resolveSync: bundler.resolveSync,
          build: () => Promise.reject(new Error("primary-web-failure")),
        },
      });
    } catch (error) {
      webErr = error instanceof Error ? error.message : String(error);
    }
    expect(webErr).toContain("primary-web-failure");
    expect(yield* exists(fx.markerPath)).toBe(false);

    // 3. Final rename failure leaves readiness absent, cleans own staging, keeps sibling sentinel intact.
    let renameErr = "";
    yield* scoped(function* () {
      yield* FileRenames.set((from, to) => {
        if (fileURLToPath(to) === fx.markerPath) {
          return Promise.reject(new Error("simulated-final-rename-failure"));
        }
        return rename(from, to);
      });
      try {
        yield* runWithGates({});
      } catch (error) {
        renameErr = error instanceof Error ? error.message : String(error);
      }
    });
    expect(renameErr).toContain("simulated-final-rename-failure");
    expect(yield* exists(fx.markerPath)).toBe(false);
    expect(yield* readTextFile(siblingSentinel)).toBe("keep-me\n");
    const leakedAfterRenameFail = (yield* until(readdir(nmDir))).filter(
      (name) =>
        name.startsWith(".xmd-bun-prepared.json.") &&
        name !== ".xmd-bun-prepared.json.sibling-sentinel.staged",
    );
    expect(leakedAfterRenameFail).toEqual([]);

    // 4. Halt BEFORE commit (during Web build) leaves readiness absent and waits for settlement.
    const webStarted = withResolvers<void>();
    let webSettled = false;
    let releaseWeb = (): void => {};
    const heldWeb = new Promise<unknown>((resolve) => {
      releaseWeb = () => {
        webSettled = true;
        resolve({
          success: true,
          logs: [],
          outputs: [{ kind: "entry-point", path: "main.js", text: () => Promise.resolve("1;") }],
        });
      };
    });
    const preCommitTask = yield* spawn(() =>
      runWithGates({
        bundler: {
          resolveSync: bundler.resolveSync,
          build: () => {
            webStarted.resolve();
            return heldWeb;
          },
        },
      }),
    );
    yield* webStarted.operation;
    expect(yield* exists(fx.markerPath)).toBe(false);
    let preHaltDone = false;
    const preHalting = yield* spawn(function* () {
      yield* preCommitTask.halt();
      preHaltDone = true;
    });
    yield* sleep(30);
    expect(webSettled).toBe(false);
    expect(preHaltDone).toBe(false);
    releaseWeb();
    yield* preHalting;
    expect(webSettled).toBe(true);
    expect(yield* exists(fx.markerPath)).toBe(false);

    // 5. Late-rename settlement: halting while final readiness rename is in flight waits for rename
    // to settle, and the completed final rename IS the commit point!
    const renameStarted = withResolvers<void>();
    let renameSettled = false;
    let finishFinalRename = (): void => {};
    const lateRenameOwner = yield* spawn(function* () {
      yield* FileRenames.set((from, to) => {
        if (fileURLToPath(to) === fx.markerPath) {
          renameStarted.resolve();
          return new Promise<void>((resolve, reject) => {
            finishFinalRename = () => {
              rename(from, to).then(() => {
                renameSettled = true;
                resolve();
              }, reject);
            };
          });
        }
        return rename(from, to);
      });
      yield* runWithGates({});
    });
    yield* renameStarted.operation;
    expect(yield* exists(fx.markerPath)).toBe(false);
    let lateHaltDone = false;
    const lateHalting = yield* spawn(function* () {
      yield* lateRenameOwner.halt();
      lateHaltDone = true;
    });
    yield* sleep(30);
    expect(renameSettled).toBe(false);
    expect(lateHaltDone).toBe(false);
    finishFinalRename();
    yield* lateHalting;
    expect(renameSettled).toBe(true);
    expect(lateHaltDone).toBe(true);
    // Final rename completed -> readiness record is valid and committed; sibling sentinel untouched!
    verifyBunPrepared({ root: fx.root, hostProbe: MAC_ARM_PROBE });
    expect(yield* readTextFile(siblingSentinel)).toBe("keep-me\n");
    const leakedAfterLate = (yield* until(readdir(nmDir))).filter(
      (name) =>
        name.startsWith(".xmd-bun-prepared.json.") &&
        name !== ".xmd-bun-prepared.json.sibling-sentinel.staged",
    );
    expect(leakedAfterLate).toEqual([]);
  });

  it("rechecks fixed readiness and Web currency before publishing in guarded full and compile-only builds", function* () {
    const fx = yield* preparedBunFixture();
    const { bundler } = yield* initGitFixture(fx);
    const localHost = verifyBunHost({ probe: fx.hostProbe });
    const rootUrl = pathToFileURL(`${fx.root}/`);
    const canonicalWebPath = join(fx.root, WEB_CLIENT_OUTPUT);

    // Refresh readiness record after initGitFixture added Web files and extra bindings.
    const refreshedRecord = buildBunPreparedRecord({
      root: fx.root,
      host: localHost,
      transfer: undefined,
    });
    yield* writeTextFile(fx.markerPath, `${JSON.stringify(refreshedRecord, null, 2)}\n`);
    yield* buildBunWeb({
      root: rootUrl,
      bun: "1.5.0",
      outputPath: canonicalWebPath,
      canonical: true,
      bundler,
    });
    verifyBunPrepared({ root: fx.root, hostProbe: fx.hostProbe });
    verifyBunWebCurrent(fx.root);

    const distDir = join(fx.root, "dist");
    yield* ensureDir(distDir);
    const targetBin = join(distDir, "xmd-bun");
    const siblingSentinel = join(distDir, ".xmd-bun.sibling-sentinel.staged");
    const priorBytes = Buffer.from("#!/bin/sh\necho prior-guarded\n", "utf8");
    const stagedBytes = Buffer.from("#!/bin/sh\necho new-guarded\n", "utf8");
    yield* until(writeFile(targetBin, priorBytes));
    yield* until(chmod(targetBin, 0o755));
    yield* writeTextFile(siblingSentinel, "keep-guarded-sibling\n");

    const stagedOutfileOf = (options: Record<string, unknown>): string => {
      const compile = Reflect.get(options, "compile");
      const outfile = Reflect.get(Object(compile), "outfile");
      if (typeof outfile !== "string") {
        throw new Error("expected compile.outfile string");
      }
      return outfile;
    };

    const assertCleanDistStaging = function* (): Operation<void> {
      const stray = (yield* until(readdir(distDir))).filter(
        (name) => name.includes(".staged") && name !== ".xmd-bun.sibling-sentinel.staged",
      );
      expect(stray).toEqual([]);
      expect(yield* readTextFile(siblingSentinel)).toBe("keep-guarded-sibling\n");
    };

    const webHelperPath = join(fx.root, "packages/web/client/helpers.ts");
    const originalWebHelper = yield* until(readFile(webHelperPath));
    const originalEffection = yield* until(readFile(fx.effectionEntry));

    const runHeldMidCompileDrift = function* (options: {
      readonly mutateDuringCompile: () => Operation<void>;
      readonly run: () => Operation<string>;
    }): Operation<{
      readonly outcome: string;
      readonly renameCalls: number;
      readonly stagedPath: string;
    }> {
      const compileStarted = withResolvers<void>();
      let releaseCompile = (): void => {};
      let stagedPath = "";
      let renameCalls = 0;

      const task = yield* spawn(function* () {
        yield* BunCompileBuilds.set((compileOptions) => {
          stagedPath = stagedOutfileOf(compileOptions);
          compileStarted.resolve();
          return new Promise<{ success: boolean; logs: unknown[] }>((resolve, reject) => {
            releaseCompile = () => {
              writeFile(stagedPath, stagedBytes).then(() => {
                resolve({ success: true, logs: [] });
              }, reject);
            };
          });
        });
        yield* FileRenames.set((from, to) => {
          if (fileURLToPath(to) === targetBin) {
            renameCalls += 1;
          }
          return rename(from, to);
        });
        try {
          return yield* options.run();
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      });

      yield* compileStarted.operation;
      yield* options.mutateDuringCompile();
      releaseCompile();
      const outcome = yield* task;
      return { outcome, renameCalls, stagedPath };
    };

    // 1. compileBunGuarded refuses stale Web inputs before rename, keeping prior bytes and cleaning stage.
    const compileWebDrift = yield* runHeldMidCompileDrift({
      *mutateDuringCompile() {
        yield* until(writeFile(webHelperPath, flipOneByte(originalWebHelper, 0)));
      },
      run: () =>
        compileBunGuarded({
          root: rootUrl,
          outputPath: targetBin,
          displayPath: "dist/xmd-bun",
          hostProbe: fx.hostProbe,
          assets: [],
        }),
    });
    expect(compileWebDrift.outcome).toContain("--web-only");
    expect(compileWebDrift.renameCalls).toBe(0);
    expect((yield* until(readFile(targetBin))).equals(priorBytes)).toBe(true);
    expect(yield* exists(compileWebDrift.stagedPath)).toBe(false);
    yield* assertCleanDistStaging();
    yield* until(writeFile(webHelperPath, originalWebHelper));

    // 2. buildBunFull refuses mid-compile Web drift before rename, keeping prior bytes and cleaning stage.
    const fullWebDrift = yield* runHeldMidCompileDrift({
      *mutateDuringCompile() {
        yield* until(writeFile(webHelperPath, flipOneByte(originalWebHelper, 0)));
      },
      run: () =>
        buildBunFull({
          root: rootUrl,
          bun: "1.5.0",
          outputPath: targetBin,
          displayPath: "dist/xmd-bun",
          canonicalWebPath,
          bundler,
          hostProbe: fx.hostProbe,
          assets: [],
        }),
    });
    expect(fullWebDrift.outcome).toContain("--web-only");
    expect(fullWebDrift.renameCalls).toBe(0);
    expect((yield* until(readFile(targetBin))).equals(priorBytes)).toBe(true);
    expect(yield* exists(fullWebDrift.stagedPath)).toBe(false);
    yield* assertCleanDistStaging();
    yield* until(writeFile(webHelperPath, originalWebHelper));

    // 3. compileBunGuarded refuses mid-compile fixed readiness drift before rename.
    const compileFixedDrift = yield* runHeldMidCompileDrift({
      *mutateDuringCompile() {
        yield* until(writeFile(fx.effectionEntry, flipOneByte(originalEffection, 0)));
      },
      run: () =>
        compileBunGuarded({
          root: rootUrl,
          outputPath: targetBin,
          displayPath: "dist/xmd-bun",
          hostProbe: fx.hostProbe,
          assets: [],
        }),
    });
    expect(compileFixedDrift.outcome).not.toBe(targetBin);
    expect(compileFixedDrift.renameCalls).toBe(0);
    expect((yield* until(readFile(targetBin))).equals(priorBytes)).toBe(true);
    expect(yield* exists(compileFixedDrift.stagedPath)).toBe(false);
    yield* assertCleanDistStaging();
    yield* until(writeFile(fx.effectionEntry, originalEffection));

    // 4. Clean guarded compile-only and full builds pass pre-publish checks and publish new bytes.
    const cleanCompile = yield* runHeldMidCompileDrift({
      *mutateDuringCompile() {},
      run: () =>
        compileBunGuarded({
          root: rootUrl,
          outputPath: targetBin,
          displayPath: "dist/xmd-bun",
          hostProbe: fx.hostProbe,
          assets: [],
        }),
    });
    expect(cleanCompile.outcome).toBe(targetBin);
    expect(cleanCompile.renameCalls).toBe(1);
    expect((yield* until(readFile(targetBin))).equals(stagedBytes)).toBe(true);
    expect(yield* exists(cleanCompile.stagedPath)).toBe(false);
    yield* assertCleanDistStaging();

    yield* until(writeFile(targetBin, priorBytes));
    const cleanFull = yield* runHeldMidCompileDrift({
      *mutateDuringCompile() {},
      run: () =>
        buildBunFull({
          root: rootUrl,
          bun: "1.5.0",
          outputPath: targetBin,
          displayPath: "dist/xmd-bun",
          canonicalWebPath,
          bundler,
          hostProbe: fx.hostProbe,
          assets: [],
        }),
    });
    expect(cleanFull.outcome).toBe(targetBin);
    expect(cleanFull.renameCalls).toBe(1);
    expect((yield* until(readFile(targetBin))).equals(stagedBytes)).toBe(true);
    expect(yield* exists(cleanFull.stagedPath)).toBe(false);
    yield* assertCleanDistStaging();
  });
});
