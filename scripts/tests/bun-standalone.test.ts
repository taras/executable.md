/**
 * The standalone executable `scripts/compile-bun.ts` builds, away from the
 * checkout that built it.
 *
 * A bundle that dropped an asset, or left a module to be resolved from disk,
 * still compiles and still prints its version. So every row runs the executable
 * from a temporary directory with no `node_modules`, no `HOME` of this
 * machine's, and a `PATH` with nothing on it, so no installed runtime can stand
 * in for the one it carries. On Windows that `PATH` is the system's own directory,
 * which holds none either and which stopping a command needs.
 *
 * Bun can also install a package it cannot resolve, which would let a build that
 * carries too little pass wherever npm answers. Every row therefore has an empty
 * package cache of its own and a registry nothing listens on.
 *
 * `xmd` reads every document through its WebAssembly boundary module and draws
 * the REPL through its WebAssembly terminal engine; neither has a fallback. The
 * agent sessions it owns through the kernel's lock have suites of their own,
 * `bun-session-ownership.test.ts` and `bun-sidekick-sessions.test.ts`.
 *
 * The REPL row needs a POSIX terminal, so on Windows this suite runs no terminal
 * engine.
 *
 * The suite builds one executable and every row but the incomplete build's runs
 * it. The file is only read; what a row writes lands in its own directory.
 *
 * A second group reads the dependencies all of that was built from: what
 * `scripts/setup-bun-deps.ts` refuses, and where the installed packages lead.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runCli, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { cp, lstat, readdir, realpath, stat, symlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fetch } from "@effectionx/fetch";
import { copyFile, ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { timebox } from "@effectionx/timebox";
import { scoped, sleep, spawn, until, withResolvers } from "effection";
import type { Operation } from "effection";

import { replMountsJourney } from "../../packages/cli/tests/support/repl-mounts-journey.ts";
import { FormAssets, readAssets } from "../../packages/web/src/assets.ts";
import { liveForm } from "../../packages/web/src/live-form.ts";
import { FormOpener } from "../../packages/web/src/opener.ts";
import { PAGE_SHELL, SECURITY_HEADERS } from "../../packages/web/src/page.ts";
import { FormResponder, submitForm } from "../../packages/web/src/responder.ts";
import { portRefuses } from "../../packages/web/tests/server-support.ts";
import { buildWebClientWithBun, runBuildWebClientBun } from "../build-web-client-bun.ts";
import type { BunBundler } from "../build-web-client-bun.ts";
import { compileBun } from "../lib/compile-bun.ts";
import { EMBEDDED_ASSETS, PACKAGED_DOCUMENTS } from "../lib/compile.ts";
import { checkGenerated } from "../lib/consumer-cycle.ts";
import { PREPARED_MARKER } from "../lib/prepared.ts";
import { CLIENT_ENTRY, FONT_FACES, fontFilePath } from "../lib/web-client-assets.ts";
import {
  byteLength,
  generatedModule,
  incomplete as incompleteModule,
} from "../lib/web-client-module.ts";
import { readWorkspaceManifests } from "../setup-bun-deps.ts";
import {
  assertBrutalistPalette,
  assertClassicScript,
  assertCssExactOrder,
  assertDecodedFontsMatch,
  assertExactModuleContract,
  assertFixedValidatorPath,
  assertNoEvalPath,
  assertNoNonSelfAssets,
  assertPageLayoutAndWidgets,
  assertThemeAndFontRules,
} from "./web-client-assertions.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TIMEOUT = 60_000;

const CALCULATED = [
  "```js eval",
  "const answer = 6 * 7;",
  "```",
  "",
  "The answer is {answer}",
  "",
].join("\n");

/** The document of issue #490, whose block publishes nothing it renders. */
const ISSUE_490 = ["```js eval", "const ready = true;", "```", "", "HI", ""].join("\n");

/**
 * A block that uses what every block is given, and one import it wrote.
 *
 * Bun drops an import nothing reads, so the two documents above resolve no
 * module at all; this one fails wherever a block cannot reach the host's.
 */
const HOST_MODULES = [
  "```js eval",
  'import { createContext } from "effection";',
  'const context = createContext("probe", 20);',
  "yield* sleep(0);",
  "const task = yield* spawn(function* () {",
  "  return (yield* context.expect()) + 22;",
  "});",
  "const total = yield* task;",
  "```",
  "",
  "The total is {total}",
  "",
].join("\n");

const WINDOWS = process.platform === "win32";

/** A command that would outlast every row, for a document to give up on. */
const ENDLESS = WINDOWS ? ["ping", "-n", "600", "127.0.0.1"] : ["/bin/sleep", "600"];

const ABANDONED = [
  "```js eval",
  'import { exec } from "@executablemd/runtime";',
  "const outcome = yield* (function* () {",
  "  try {",
  `    yield* exec({ command: ${JSON.stringify(ENDLESS)}, timeout: 1000 });`,
  '    return "finished";',
  "  } catch (error) {",
  "    return error.message;",
  "  }",
  "})();",
  "```",
  "",
  "{outcome}",
  "",
].join("\n");

/** The whole environment of a run in `directory`: its home and nothing installed. */
function environment(directory: string): Record<string, string> {
  if (!WINDOWS) {
    return { PATH: directory, HOME: directory };
  }
  const system = process.env.SystemRoot ?? "C:\\Windows";
  // Windows PowerShell finds commands through a module analysis cache, which a
  // host may keep outside the profile replaced here. Without it, a launch
  // analyses the installed modules again. It is data, and adds nothing to PATH.
  const analysisCache = process.env.PSModuleAnalysisCachePath;
  return {
    PATH: join(system, "System32"),
    SystemRoot: system,
    USERPROFILE: directory,
    LOCALAPPDATA: directory,
    APPDATA: directory,
    TEMP: directory,
    TMP: directory,
    ...(analysisCache === undefined ? {} : { PSModuleAnalysisCachePath: analysisCache }),
  };
}

interface Elsewhere {
  /** Where a row runs: a directory with no checkout above it. */
  readonly directory: string;
  /** The package cache a row starts with, empty unless something was installed. */
  readonly cache: string;
  /** Bun's own settings, for a run that reaches neither npm nor this machine's cache. */
  readonly packages: Record<string, string>;
  run(args: readonly string[]): Operation<ProcessResult>;
}

function* build(assets?: readonly string[]): Operation<string> {
  const binary = join(yield* useTempDirectory("xmd-bun-standalone-"), WINDOWS ? "xmd.exe" : "xmd");
  yield* compileBun({ output: binary, ...(assets === undefined ? {} : { assets }) });
  return binary;
}

function* useElsewhere(binary: string): Operation<Elsewhere> {
  const directory = yield* useTempDirectory("xmd-bun-elsewhere-");
  const cache = yield* useTempDirectory("xmd-bun-cache-");
  const packages = {
    BUN_INSTALL_CACHE_DIR: cache,
    BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
  };
  return {
    directory,
    cache,
    packages,
    *run(args) {
      const attempt = yield* timebox(TIMEOUT, () =>
        exec(shellQuote(binary), {
          arguments: [...args],
          cwd: directory,
          env: { ...environment(directory), ...packages },
        }).join(),
      );
      if (attempt.timeout) {
        throw new Error(`the standalone executable timed out running ${args.join(" ")}`);
      }
      return attempt.value;
    },
  };
}

describe("standalone Bun xmd", { sanitizeOps: false, sanitizeResources: false }, () => {
  let binary: string;

  beforeAll(function* () {
    binary = yield* build();
  });

  it("renders eval blocks as the source entrypoint does, installing nothing", function* () {
    const xmd = yield* useElsewhere(binary);
    for (const [name, source, rendered] of [
      ["example.md", CALCULATED, "The answer is 42"],
      ["issue-490.md", ISSUE_490, "HI"],
      ["host-modules.md", HOST_MODULES, "The total is 42"],
    ]) {
      yield* writeTextFile(join(xmd.directory, name), source);
      const standalone = yield* xmd.run(["run", name, "--raw"]);
      const fromSource = yield* runCli(["run", name, "--raw"], {
        cwd: xmd.directory,
        env: xmd.packages,
      }).join();

      expect(standalone.stderr).toBe("");
      expect(standalone.code).toBe(0);
      expect(standalone.stdout.trim()).toBe(rendered);
      expect(fromSource.stderr).toBe("");
      expect(fromSource.stdout).toBe(standalone.stdout);
    }
    expect(yield* until(readdir(xmd.cache))).toEqual([]);
  });

  it("carries the packaged documents and each package's own documentation", function* () {
    const xmd = yield* useElsewhere(binary);
    // One name per `components.md`: bundled modules share a URL, so files that
    // collapsed onto one address would answer for each other.
    for (const [name, prose] of [
      ["TempDir", "packages/core/src/components/components.md"],
      ["Prompt", "packages/agent/src/components.md"],
      ["Testing", "packages/testing/src/components.md"],
      ["WebForm", "packages/web/src/components.md"],
      ["Repository", "packages/git/src/composition/components.md"],
    ]) {
      const described = yield* xmd.run(["syntax", name]);
      expect(`${name}: ${described.code} ${described.stderr}`).toBe(`${name}: 0 `);
      const documentation = yield* readTextFile(join(ROOT, prose));
      const passage = documentation
        .split(`\n## ${name}\n`)[1]
        ?.split("\n")
        .find((line) => line.trim() !== "");
      expect(`${name}: ${passage !== undefined}`).toBe(`${name}: true`);
      expect(described.stdout).toContain(passage);
    }
    const plan = yield* xmd.run(["syntax", "Plan"]);
    expect(plan.code).toBe(0);
    expect(plan.stdout).toContain("### `<Plan>`");
  });

  it("names the packaged document a build left out", function* () {
    const incomplete = yield* build(
      EMBEDDED_ASSETS.filter((asset) => !PACKAGED_DOCUMENTS.includes(asset)),
    );
    const xmd = yield* useElsewhere(incomplete);
    yield* writeTextFile(join(xmd.directory, "example.md"), CALCULATED);
    const run = yield* xmd.run(["run", "example.md", "--raw"]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("the packaged document Plan.md is missing from this build");
    expect(run.stdout).not.toContain("The answer is");
  });

  it("answers help, formats XMD and reads no project configuration", function* () {
    const xmd = yield* useElsewhere(binary);
    const help = yield* xmd.run(["--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("Usage: xmd <COMMAND>");

    const draft = join(xmd.directory, "draft.md");
    yield* writeTextFile(draft, '<Dir path="x">\nhi\n</Dir>\n');
    expect((yield* xmd.run(["fmt", "draft.md"])).code).toBe(0);
    expect(yield* readTextFile(draft)).toBe('<Dir path="x">\n  hi\n</Dir>\n');

    yield* writeTextFile(join(xmd.directory, ".env"), "XMD_DOTENV_PROBE=leaked\n");
    yield* writeTextFile(
      join(xmd.directory, "env.md"),
      '```js eval\nconst probe = process.env.XMD_DOTENV_PROBE ?? "absent";\n```\n\n{probe}\n',
    );
    const run = yield* xmd.run(["run", "env.md", "--raw"]);
    expect(run.stdout.trim()).toBe("absent");
  });

  it("loads a Plugin whose packages its own installation resolves", function* () {
    const xmd = yield* useElsewhere(binary);
    const fixture = join(ROOT, "packages/cli/tests/fixtures/plugins/declaring.mjs");
    const described = yield* xmd.run(["syntax", "Stamp", `--plugin=${fixture}`]);
    expect(described.stderr).toBe("");
    expect(described.code).toBe(0);
    expect(described.stdout).toContain("Mark the output as the selected Plugin's.");
  });

  it("selects a Plugin directory over its sibling file", function* () {
    const xmd = yield* useElsewhere(binary);
    const announcingPlugin = (marker: string): string =>
      [
        `console.error(${JSON.stringify(`${marker}: loaded`)});`,
        "export default {",
        `  name: ${JSON.stringify(marker)},`,
        "  *install(request) {",
        `    console.error(${JSON.stringify(`${marker}: installed for `)} + request.command);`,
        "    return undefined;",
        "  },",
        "};",
        "",
      ].join("\n");

    yield* ensureDir(join(xmd.directory, "packages/workflow"));
    yield* ensureDir(join(xmd.directory, "vacant"));
    yield* writeTextFile(join(xmd.directory, "doc.md"), "root-result\n");
    yield* writeTextFile(
      join(xmd.directory, "packages/workflow/package.json"),
      '{ "type": "module", "main": "./plugin.js" }\n',
    );
    yield* writeTextFile(
      join(xmd.directory, "packages/workflow/plugin.js"),
      announcingPlugin("workflow-directory"),
    );
    yield* writeTextFile(
      join(xmd.directory, "packages/workflow.js"),
      announcingPlugin("workflow-sibling"),
    );
    yield* writeTextFile(join(xmd.directory, "vacant/notes.txt"), "no module here\n");
    yield* writeTextFile(join(xmd.directory, "vacant.js"), announcingPlugin("vacant-sibling"));

    const loaded = yield* xmd.run(["--plugin=./packages/workflow", "run", "doc.md", "--raw"]);
    expect(loaded.code).toBe(0);
    expect(loaded.stdout.trim()).toBe("root-result");
    expect(loaded.stderr).toContain("workflow-directory: loaded");
    expect(loaded.stderr).toContain("workflow-directory: installed for run");
    expect(loaded.stderr).not.toContain("workflow-sibling");

    const refused = yield* xmd.run(["--plugin=./vacant", "run", "doc.md", "--raw"]);
    expect(refused.code).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("./vacant");
    expect(refused.stderr).toContain("is a directory with no Plugin entry module");
    expect(refused.stderr).toContain('"main" field of its package.json');
    expect(refused.stderr).toContain("select the module file itself");
    expect(refused.stderr).not.toContain("vacant-sibling");

    expect(yield* until(readdir(xmd.cache))).toEqual([]);
  });

  it("serves the browser client it embeds", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* writeTextFile(
      join(xmd.directory, "form.md"),
      '<WebForm schema={{ type: "object", properties: {} }} as="answer">Ready?</WebForm>\n',
    );
    const served = yield* timebox(TIMEOUT, function* () {
      const form = yield* exec(shellQuote(binary), {
        arguments: ["run", "form.md"],
        cwd: xmd.directory,
        // No command to open a browser with, so the form only prints its URL.
        env: { ...environment(xmd.directory), PATH: xmd.directory, ...xmd.packages },
      });
      const output = yield* form.stderr;
      const decoder = new TextDecoder();
      let printed = "";
      let url: string | undefined;
      while (url === undefined) {
        const next = yield* output.next();
        if (next.done) {
          throw new Error(`the form ended before it printed a URL\n${printed}`);
        }
        printed += decoder.decode(next.value, { stream: true });
        url = /http:\/\/127\.0\.0\.1:\d+\/f\/[\w-]+\/(?=\s)/.exec(printed)?.[0];
      }
      const page = yield* fetch(url).expect().text();
      const client = yield* fetch(`${url}client.js`).expect().text();
      return { page, client };
    });
    if (served.timeout) {
      throw new Error("the standalone executable never served its form");
    }
    expect(served.value.page).toContain('<div id="root"></div>');
    const { clientJs } = yield* until(import("../../packages/web/generated/client-bundle.ts"));
    expect(served.value.client === clientJs).toBe(true);
  });

  it("relaunches itself as a test-agent worker", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* until(
      cp(join(ROOT, "smoke-test/test-agent"), join(xmd.directory, "test-agent"), {
        recursive: true,
      }),
    );
    const run = yield* xmd.run(["test", "test-agent/README.md", "--reporter=failures"]);
    expect(run.stderr).toContain("2 passed | 0 failed");
    expect(run.code).toBe(0);
  });

  it("stops a command the document gave up on", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* writeTextFile(join(xmd.directory, "abandoned.md"), ABANDONED);
    // Windows stops one through an addon and a helper program the build embeds.
    const run = yield* xmd.run(["run", "abandoned.md", "--raw"]);
    expect(run.stderr).toBe("");
    expect(run.stdout).toContain("timed out");
    expect((yield* until(readdir(xmd.directory))).filter((name) => name.includes("ctrlc"))).toEqual(
      [],
    );
  });

  const itInTerminal = WINDOWS ? it.skip : it;

  itInTerminal("reopens a retained REPL session in another process", function* () {
    const { cache, packages } = yield* useElsewhere(binary);
    // The journey runs this line in a shell of its own, so what isolates the
    // other rows' environment is assigned on the line. Its entry runs a `bash`
    // block, so this row alone keeps the system's commands.
    const settings = Object.entries({ PATH: "/usr/bin:/bin", ...packages }).map(
      ([name, value]) => `${name}=${shellQuote(value)}`,
    );
    yield* replMountsJourney((args) =>
      [...settings, ...[binary, ...args].map(shellQuote)].join(" "),
    );
    expect(yield* until(readdir(cache))).toEqual([]);
  });
});

/** A `workspace:*` reference: the member that declares it and the one it names. */
interface Edge {
  readonly from: string;
  readonly name: string;
  readonly to: string;
}

/** Every reference between members, from the manifests on disk. */
function workspaceEdges(): Edge[] {
  const manifests = [...readWorkspaceManifests(ROOT)].map(([directory, manifest]) => ({
    directory,
    name: Reflect.get(Object(manifest), "name"),
    declared: ["dependencies", "devDependencies"].flatMap((field) =>
      Object.entries(Object(Reflect.get(Object(manifest), field))),
    ),
  }));
  const directories = new Map(manifests.map(({ name, directory }) => [name, directory]));
  return manifests.flatMap(({ directory, declared }) =>
    declared.flatMap(([name, selector]) =>
      selector === "workspace:*"
        ? [{ from: directory, name, to: directories.get(name) ?? `no member named ${name}` }]
        : [],
    ),
  );
}

/** What Bun imports for `specifier` from a package at `directory`, links followed. */
function* resolved(specifier: string, directory: string): Operation<string> {
  const resolveSync: unknown = Reflect.get(Object(Reflect.get(globalThis, "Bun")), "resolveSync");
  if (typeof resolveSync !== "function") {
    throw new Error("the native dependency checks run under Bun");
  }
  const path = yield* until(realpath(resolveSync(specifier, directory)));
  const inside = relative(yield* until(realpath(ROOT)), path);
  if (inside.startsWith("..") || isAbsolute(inside)) {
    throw new Error(`${specifier} resolved outside this checkout, to ${path}`);
  }
  if ((yield* until(stat(path))).size === 0) {
    throw new Error(`${specifier} resolved to an empty file at ${path}`);
  }
  return path;
}

/** `resolved`, or that Bun finds nothing there. */
function* found(specifier: string, directory: string): Operation<string> {
  try {
    return yield* resolved(specifier, directory);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Cannot find")) {
      return "not found";
    }
    throw error;
  }
}

function* installedVersion(name: string, directory: string): Operation<unknown> {
  const manifest = join(ROOT, directory, "node_modules", name, "package.json");
  return Reflect.get(Object(JSON.parse(yield* readTextFile(manifest))), "version");
}

describe("native Bun dependencies", { sanitizeOps: false, sanitizeResources: false }, () => {
  const SETUP = "scripts/setup-bun-deps.ts";
  const AGENT = "packages/agent/package.json";

  /** The setup, the manifests and the lock, in a directory with nothing else. */
  function* useCheckout(): Operation<Elsewhere> {
    const elsewhere = yield* useElsewhere(process.execPath);
    for (const path of [
      SETUP,
      "scripts/lib/bun-workspace-lock.ts",
      "bun.lock",
      "bunfig.toml",
      ...[...readWorkspaceManifests(ROOT).keys()].map((member) => join(member, "package.json")),
    ]) {
      yield* ensureDir(join(elsewhere.directory, path, ".."));
      yield* copyFile(join(ROOT, path), join(elsewhere.directory, path));
    }
    return elsewhere;
  }

  /** Run a setup that has to fail, and require that it left the lock alone. */
  function* setup(checkout: Elsewhere): Operation<ProcessResult> {
    const run = yield* checkout.run(["--no-install", SETUP, "--offline"]);
    expect(run.code).toBe(1);
    const lock = yield* readTextFile(join(checkout.directory, "bun.lock"));
    expect(lock).toBe(yield* readTextFile(join(ROOT, "bun.lock")));
    return run;
  }

  /** What the setup said, having refused before Bun's installer did anything. */
  function* refusal(checkout: Elsewhere): Operation<string> {
    const { stdout, stderr } = yield* setup(checkout);
    expect(stdout).toBe("");
    expect(stderr).not.toContain("bun install");
    expect(yield* exists(join(checkout.directory, "node_modules"))).toBe(false);
    expect(yield* until(readdir(checkout.cache))).toEqual([]);
    return stderr.split("\n")[0];
  }

  it("refuses a workspace the lock does not describe before Bun installs", function* () {
    const checkout = yield* useCheckout();
    const manifest = join(checkout.directory, AGENT);
    const declared = JSON.parse(yield* readTextFile(manifest));
    delete declared.dependencies.zod;
    yield* writeTextFile(manifest, JSON.stringify(declared));

    expect(yield* refusal(checkout)).toBe(
      `${AGENT} dependencies.zod is absent, ` +
        'bun.lock workspaces["packages/agent"].dependencies.zod is "^4.3.6"',
    );

    yield* rm(manifest);
    expect(yield* refusal(checkout)).toBe(
      `${AGENT} is absent, bun.lock workspaces["packages/agent"] is present`,
    );
  });

  it("refuses a checkout something already installed into, and leaves it alone", function* () {
    const checkout = yield* useCheckout();
    const sentinel = join(checkout.directory, "packages/agent/node_modules/sentinel");
    yield* ensureDir(join(sentinel, ".."));
    yield* writeTextFile(sentinel, "kept");

    expect(yield* refusal(checkout)).toContain("packages/agent/node_modules exists.");
    expect(yield* readTextFile(sentinel)).toBe("kept");
  });

  it("reaches Bun with a matching workspace, which names the package it lacks", function* () {
    const run = yield* setup(yield* useCheckout());
    expect(run.stderr).toMatch(/--offline: "[^"]+" is not in the cache/);
    expect(run.stderr).toContain("bun install exited 1.");
  });

  it("links every reference between members to that member's own directory", function* () {
    expect(yield* exists(join(ROOT, "node_modules/.bun"))).toBe(true);
    const edges = workspaceEdges();
    expect(edges.map(({ from }) => from)).toContain("");
    expect(edges.map(({ from }) => from)).toContain("packages/workflow");
    // Its own link, so an ancestor that could answer for it does not.
    const broken: string[] = [];
    for (const { from, name, to } of edges) {
      const link = join(ROOT, from, "node_modules", name);
      const target = (yield* exists(link)) ? yield* until(realpath(link)) : "nothing";
      if (target !== (yield* until(realpath(join(ROOT, to))))) {
        broken.push(`${from || "the root"} reaches ${target} for ${name}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("resolves each package where it is declared and nowhere else", function* () {
    const cli = join(ROOT, "packages/cli");
    const web = join(ROOT, "packages/web");
    const root = yield* until(realpath(ROOT));
    for (const [specifier, directory, expected] of [
      ["@executablemd/cli", ROOT, "packages/cli/src/bun.ts"],
      ["@executablemd/agent/api", ROOT, "packages/agent/api.ts"],
      ["@executablemd/agent/host", ROOT, "packages/agent/host.ts"],
      ["@executablemd/workflow", ROOT, "packages/workflow/plugin.ts"],
      ["@executablemd/web", cli, "packages/web/mod.ts"],
    ]) {
      expect(yield* resolved(specifier, directory)).toBe(join(root, expected));
    }
    for (const specifier of [
      "@executablemd/web",
      "@executablemd/agent",
      "@agentclientprotocol/sdk",
    ]) {
      expect(`${specifier}: ${yield* found(specifier, ROOT)}`).toBe(`${specifier}: not found`);
    }

    const sdk = "@agentclientprotocol/sdk";
    expect(yield* installedVersion(sdk, "packages/acp")).toBe("2.15.0");
    expect(yield* installedVersion(sdk, "packages/cli")).toBe("1.3.0");
    expect(yield* installedVersion(sdk, "packages/test-agent")).toBe("1.3.0");
    expect(yield* resolved(sdk, join(ROOT, "packages/acp"))).not.toBe(yield* resolved(sdk, cli));

    const effection = yield* resolved("effection", ROOT);
    expect(yield* installedVersion("effection", "")).toBe("4.1.0");
    expect(yield* resolved("effection", join(ROOT, "packages/core"))).toBe(effection);
    expect(yield* resolved("effection", cli)).toBe(effection);

    for (const specifier of [
      "@rjsf/shadcn/lib/Theme/index.js",
      "@rjsf/validator-ajv8",
      "react",
      "@fontsource/montserrat/files/montserrat-latin-400-normal.woff2",
      "@fontsource/space-mono/files/space-mono-latin-400-normal.woff2",
    ]) {
      yield* resolved(specifier, web);
    }
  });

  it("installs the development tools and this platform's native package", function* () {
    yield* resolved("typescript", ROOT);
    const oxlint = yield* until(realpath(join(ROOT, "node_modules/oxlint")));
    const libc = { linux: "-gnu", win32: "-msvc" }[String(process.platform)] ?? "";
    yield* resolved(`@oxlint/binding-${process.platform}-${process.arch}${libc}`, oxlint);
  });
});

interface Gate {
  readonly promise: Promise<void>;
  open(): void;
}

function gate(): Gate {
  let open = (): void => {};
  const promise = new Promise<void>((resolve) => {
    open = () => resolve();
  });
  return { promise, open };
}

function* linkDirectory(source: string, dest: string): Operation<void> {
  const target = yield* until(realpath(source));
  yield* until(symlink(target, dest, WINDOWS ? "junction" : "dir"));
}

/**
 * Create a disposable native checkout copy whose mutated files live privately
 * inside the temporary directory so no cache-backed link in the real checkout
 * is ever modified. Directory links target canonical real directories (NTFS
 * junctions on Windows) rather than copying `.bun` reparse points verbatim.
 */
function* useDisposableWebCheckout(): Operation<string> {
  const copy = yield* until(realpath(yield* useTempDirectory("xmd-bun-web-damage-")));
  const bunStoreSrc = join(ROOT, "node_modules/.bun");
  const bunStoreDest = join(copy, "node_modules/.bun");
  yield* ensureDir(bunStoreDest);

  const validatorReal = yield* until(
    realpath(join(ROOT, "packages/web/node_modules/@rjsf/validator-ajv8")),
  );
  const validatorStoreEntry = relative(yield* until(realpath(bunStoreSrc)), validatorReal).split(
    /[\\/]/,
  )[0]!;

  const validatorNodeModulesSrc = join(bunStoreSrc, validatorStoreEntry, "node_modules");
  const validatorNodeModulesDest = join(bunStoreDest, validatorStoreEntry, "node_modules");
  yield* ensureDir(join(validatorNodeModulesDest, "@rjsf"));
  yield* until(
    cp(validatorReal, join(validatorNodeModulesDest, "@rjsf/validator-ajv8"), { recursive: true }),
  );
  for (const entry of yield* until(readdir(validatorNodeModulesSrc))) {
    if (entry.startsWith(".")) {
      continue;
    }
    const entrySrc = join(validatorNodeModulesSrc, entry);
    const entryDest = join(validatorNodeModulesDest, entry);
    if (entry.startsWith("@")) {
      yield* ensureDir(entryDest);
      for (const member of yield* until(readdir(entrySrc))) {
        if (entry === "@rjsf" && member === "validator-ajv8") {
          continue;
        }
        yield* linkDirectory(join(entrySrc, member), join(entryDest, member));
      }
      continue;
    }
    yield* linkDirectory(entrySrc, entryDest);
  }

  yield* ensureDir(join(copy, "packages/web/node_modules/@rjsf"));
  yield* ensureDir(join(copy, "packages/web/node_modules/@fontsource"));
  yield* copyFile(join(ROOT, "packages/web/package.json"), join(copy, "packages/web/package.json"));
  yield* until(
    cp(join(ROOT, "packages/web/client"), join(copy, "packages/web/client"), { recursive: true }),
  );

  const webModules = join(ROOT, "packages/web/node_modules");
  for (const entry of yield* until(readdir(webModules))) {
    if (entry.startsWith(".")) {
      continue;
    }
    const entrySrc = join(webModules, entry);
    const entryDest = join(copy, "packages/web/node_modules", entry);
    if (entry.startsWith("@")) {
      yield* ensureDir(entryDest);
      for (const member of yield* until(readdir(entrySrc))) {
        const name = `${entry}/${member}`;
        const source = join(entrySrc, member);
        const dest = join(entryDest, member);
        if (name === "@rjsf/validator-ajv8") {
          yield* linkDirectory(join(validatorNodeModulesDest, "@rjsf/validator-ajv8"), dest);
        } else if (name === "@fontsource/space-mono") {
          yield* until(cp(yield* until(realpath(source)), dest, { recursive: true }));
        } else {
          yield* linkDirectory(source, dest);
        }
      }
      continue;
    }
    yield* linkDirectory(entrySrc, entryDest);
  }
  return copy;
}

function* assertGeneratedLine(
  stdout: string,
  expectedPath: string,
  expectedBytes: number,
): Operation<void> {
  const match = /^generated (.+) \((\d+) bytes\)$/.exec(stdout.trim());
  expect(match).not.toBeNull();
  expect(Number(match?.[2])).toBe(expectedBytes);
  expect(yield* until(realpath(match?.[1] ?? ""))).toBe(yield* until(realpath(expectedPath)));
}

function liveBunBuild(): (options: Record<string, unknown>) => Promise<unknown> {
  const bun: unknown = Reflect.get(globalThis, "Bun");
  if (
    typeof bun !== "object" ||
    bun === null ||
    !("build" in bun) ||
    typeof bun.build !== "function"
  ) {
    throw new Error("the native Bun Web client checks run under Bun");
  }
  const buildFn = bun.build;
  return (options) => Promise.resolve(buildFn.call(bun, options));
}

function liveBunResolve(): (specifier: string, from: string) => string {
  const bun: unknown = Reflect.get(globalThis, "Bun");
  if (
    typeof bun !== "object" ||
    bun === null ||
    !("resolveSync" in bun) ||
    typeof bun.resolveSync !== "function"
  ) {
    throw new Error("the native Bun Web client checks run under Bun");
  }
  const resolveFn = bun.resolveSync;
  return (specifier, from) => String(resolveFn.call(bun, specifier, from));
}

function* readingModule(output: string): Operation<string> {
  let text: string;
  try {
    text = yield* readTextFile(output);
  } catch {
    return "absent";
  }
  const wrong = incompleteModule(text);
  return wrong === undefined ? `whole ${byteLength(text)}` : `partial: ${wrong}`;
}

describe("native Bun Web client", { sanitizeOps: false, sanitizeResources: false }, () => {
  const BUILD_SCRIPT = join(ROOT, "scripts/build-web-client-bun.ts");
  const ROOT_URL = pathToFileURL(`${ROOT}/`);
  const WEB_DIR = join(ROOT, "packages/web");
  const WEB_NODE_MODULES = new URL("packages/web/node_modules/", ROOT_URL);

  function* buildCandidate(elsewhere: Elsewhere, outArg: string): Operation<ProcessResult> {
    return yield* elsewhere.run(["--no-install", BUILD_SCRIPT, "--out", outArg]);
  }

  it("resolves Web browser inputs from packages/web without hoisting Web-only packages", function* () {
    for (const specifier of [
      "react",
      "react-dom/client",
      "effection",
      "ajv/dist/runtime/equal.js",
      "ajv/dist/runtime/ucs2length.js",
      "@rjsf/core/lib/withTheme.js",
      "@rjsf/shadcn/lib/Theme/index.js",
      "@rjsf/validator-ajv8/lib/createPrecompiledValidator.js",
      "@rjsf/validator-ajv8",
    ]) {
      yield* resolved(specifier, WEB_DIR);
    }

    expect(yield* resolved("effection", WEB_DIR)).toBe(yield* resolved("effection", ROOT));

    for (const webOnly of ["@rjsf/shadcn", "@fontsource/montserrat", "@fontsource/space-mono"]) {
      expect(`${webOnly}: ${yield* found(webOnly, ROOT)}`).toBe(`${webOnly}: not found`);
    }

    expect(yield* exists(join(WEB_DIR, "node_modules/@rjsf/shadcn/dist/default.css"))).toBe(true);
    for (const face of FONT_FACES) {
      expect(yield* exists(join(WEB_DIR, "node_modules", fontFilePath(face)))).toBe(true);
    }
  });

  it("builds deterministically to private outputs, matches Deno CSS and leaves inputs untouched", function* () {
    const elsewhere = yield* useElsewhere(process.execPath);
    const lockBefore = yield* readTextFile(join(ROOT, "bun.lock"));
    const suppliedPath = join(ROOT, "packages/web/generated/client-bundle.ts");
    const suppliedBefore = yield* readTextFile(suppliedPath);
    const validatorManifestPath = join(WEB_DIR, "node_modules/@rjsf/validator-ajv8/package.json");
    const validatorBefore = yield* readTextFile(validatorManifestPath);
    const validatorInoBefore = (yield* until(lstat(validatorManifestPath))).ino;

    const elsewhereDir = yield* until(realpath(elsewhere.directory));
    const outOneRel = "nested/client one.ts";
    const outTwoRel = "other/client two.ts";
    const outOne = join(elsewhereDir, outOneRel);
    const outTwo = join(elsewhereDir, outTwoRel);

    const firstRun = yield* buildCandidate(elsewhere, outOneRel);
    const secondRun = yield* buildCandidate(elsewhere, outTwoRel);

    expect({ code: firstRun.code, stderr: firstRun.stderr }).toEqual({ code: 0, stderr: "" });
    expect({ code: secondRun.code, stderr: secondRun.stderr }).toEqual({ code: 0, stderr: "" });

    const firstSource = yield* readTextFile(outOne);
    const secondSource = yield* readTextFile(outTwo);
    expect(firstSource).toBe(secondSource);

    yield* assertGeneratedLine(firstRun.stdout, outOne, byteLength(firstSource));
    yield* assertGeneratedLine(secondRun.stdout, outTwo, byteLength(secondSource));
    expect(yield* until(readdir(elsewhere.cache))).toEqual([]);
    expect((yield* until(readdir(dirname(outOne)))).filter((n) => n.includes(".staged"))).toEqual(
      [],
    );
    expect((yield* until(readdir(dirname(outTwo)))).filter((n) => n.includes(".staged"))).toEqual(
      [],
    );

    expect(yield* readTextFile(join(ROOT, "bun.lock"))).toBe(lockBefore);
    expect(yield* readTextFile(suppliedPath)).toBe(suppliedBefore);
    expect(yield* readTextFile(validatorManifestPath)).toBe(validatorBefore);
    expect((yield* until(lstat(validatorManifestPath))).ino).toBe(validatorInoBefore);

    const loaded: unknown = yield* until(import(`${pathToFileURL(outOne).href}?check=1`));
    const candidate = assertExactModuleContract(firstSource, loaded, outOne);

    assertNoEvalPath(candidate.clientJs);
    assertNoNonSelfAssets(candidate.clientJs);
    assertFixedValidatorPath(candidate.clientJs);
    assertClassicScript(candidate.clientJs);
    assertThemeAndFontRules(candidate.themeCss);
    yield* assertDecodedFontsMatch(candidate.themeCss, WEB_NODE_MODULES);
    yield* assertCssExactOrder(candidate.themeCss, ROOT_URL, WEB_NODE_MODULES);
    assertBrutalistPalette(candidate.themeCss);
    assertPageLayoutAndWidgets(candidate.themeCss);

    const suppliedModule: unknown = yield* until(
      import(`${pathToFileURL(suppliedPath).href}?supplied=1`),
    );
    const supplied = readAssets(suppliedModule);
    expect(candidate.themeCss).toBe(supplied.themeCss);
  });

  it("rejects the unannotated validator control that retains Ajv's Function call", function* () {
    const bunBuild = liveBunBuild();
    const built: unknown = yield* until(
      bunBuild({
        entrypoints: [join(ROOT, CLIENT_ENTRY)],
        target: "browser",
        format: "iife",
        packages: "bundle",
        minify: true,
        splitting: false,
        sourcemap: "none",
        env: "disable",
        define: { "process.env.NODE_ENV": '"production"' },
        throw: false,
      }),
    );
    if (
      typeof built !== "object" ||
      built === null ||
      !("success" in built) ||
      built.success !== true ||
      !("outputs" in built) ||
      !Array.isArray(built.outputs) ||
      built.outputs.length !== 1
    ) {
      throw new Error("unannotated control build failed unexpectedly");
    }
    const artifact: unknown = built.outputs[0];
    if (
      typeof artifact !== "object" ||
      artifact === null ||
      !("text" in artifact) ||
      typeof artifact.text !== "function"
    ) {
      throw new Error("unannotated control build returned no text output");
    }
    const unshakenJs: unknown = yield* until(Promise.resolve(artifact.text.call(artifact)));
    expect(typeof unshakenJs).toBe("string");

    let failed = false;
    try {
      assertNoEvalPath(String(unshakenJs));
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
  });

  it("refuses malformed arguments, wrong Bun version, and Deno-prepared markers before building", function* () {
    const elsewhere = yield* useElsewhere(process.execPath);
    const outDir = yield* useTempDirectory("xmd-bun-web-bad-args-");
    for (const badArgs of [
      ["--out"],
      ["--out", ""],
      ["--out", "--other"],
      ["--out", join(outDir, "a.ts"), "--out", join(outDir, "b.ts")],
      ["--unknown"],
      ["extra"],
    ]) {
      const run = yield* elsewhere.run(["--no-install", BUILD_SCRIPT, ...badArgs]);
      expect(run.code).not.toBe(0);
      expect(run.stdout).toBe("");
      expect(run.stderr).toContain("usage: bun --no-install scripts/build-web-client-bun.ts");
    }
    expect(yield* until(readdir(outDir))).toEqual([]);

    let wrongBunError = "";
    try {
      yield* buildWebClientWithBun({ root: ROOT_URL, bun: "1.3.14" });
    } catch (error) {
      wrongBunError = error instanceof Error ? error.message : String(error);
    }
    expect(wrongBunError).toContain("Bun 1.5.0");
    expect(wrongBunError).toContain("1.3.14");

    const markedDir = yield* useTempDirectory("xmd-bun-web-marked-");
    const markedRoot = pathToFileURL(`${markedDir}/`);
    yield* ensureDir(join(markedDir, PREPARED_MARKER));
    let markerError = "";
    try {
      yield* buildWebClientWithBun({ root: markedRoot, bun: "1.5.0" });
    } catch (error) {
      markerError = error instanceof Error ? error.message : String(error);
    }
    expect(markerError).toContain(fileURLToPath(new URL(PREPARED_MARKER, markedRoot)));
    expect(markerError).toContain("setup-bun-deps.ts");
  });

  it("replaces a private output atomically and preserves it on failure or controlled halt", function* () {
    const elsewhere = yield* useElsewhere(process.execPath);
    const outFile = join(elsewhere.directory, "client-bundle.ts");
    const oldModule = generatedModule("const oldBundle = 1;", ":root { --old: 1; }");
    yield* writeTextFile(outFile, oldModule);
    const oldIno = (yield* until(lstat(outFile))).ino;
    const before = yield* readingModule(outFile);

    const observed: string[] = [];
    const buildTask = yield* spawn(() => buildCandidate(elsewhere, "client-bundle.ts"));
    const watch = yield* spawn(function* () {
      while (true) {
        observed.push(yield* readingModule(outFile));
        yield* sleep(1);
      }
    });
    const run = yield* buildTask;
    yield* watch.halt();

    expect({ code: run.code, stderr: run.stderr }).toEqual({ code: 0, stderr: "" });
    const after = yield* readingModule(outFile);
    expect(observed.filter((seen) => !seen.startsWith("whole"))).toEqual([]);
    expect(observed).toContain(before);
    expect(after).not.toBe(before);
    expect(after.startsWith("whole")).toBe(true);
    if (oldIno !== 0) {
      expect((yield* until(lstat(outFile))).ino).not.toBe(oldIno);
    }
    expect(
      (yield* until(readdir(elsewhere.directory))).filter((name) => name.includes(".staged")),
    ).toEqual([]);

    // Controlled settlement: halting while Bun.build is pending waits for build
    // settlement and publishes nothing over the existing file.
    const heldOut = join(elsewhere.directory, "held-client.ts");
    yield* writeTextFile(heldOut, oldModule);
    const buildStarted = gate();
    const buildRelease = gate();
    let buildSettled = false;

    const controlledBundler: BunBundler = {
      resolveSync: liveBunResolve(),
      build: () => {
        buildStarted.open();
        return buildRelease.promise.then(() => {
          buildSettled = true;
          return {
            success: true,
            logs: [],
            outputs: [{ kind: "entry-point", path: "main.js", text: () => Promise.resolve("1;") }],
          };
        });
      },
    };

    const owner = yield* spawn(() =>
      runBuildWebClientBun({
        root: ROOT_URL,
        args: ["--out", heldOut],
        cwd: elsewhere.directory,
        bun: process.versions.bun,
        bundler: controlledBundler,
      }),
    );

    yield* until(buildStarted.promise);
    let haltDone = false;
    const halting = yield* spawn(function* () {
      yield* owner.halt();
      haltDone = true;
    });
    yield* sleep(30);
    expect(buildSettled).toBe(false);
    expect(haltDone).toBe(false);

    buildRelease.open();
    yield* halting;
    expect(buildSettled).toBe(true);
    expect(haltDone).toBe(true);
    expect(yield* readTextFile(heldOut)).toBe(oldModule);
    expect(
      (yield* until(readdir(elsewhere.directory))).filter((name) => name.includes(".staged")),
    ).toEqual([]);
  });

  it("refuses broken validator, font, or client inputs without touching an existing output", function* () {
    const outDir = yield* useTempDirectory("xmd-bun-web-fail-out-");
    const outFile = join(outDir, "client-bundle.ts");
    const sentinel = generatedModule("const kept = 1;", ":root { --kept: 1; }");
    yield* writeTextFile(outFile, sentinel);

    function* expectFailure(copyRoot: string, expectedTexts: readonly string[]): Operation<void> {
      let message = "";
      try {
        yield* runBuildWebClientBun({
          root: pathToFileURL(`${copyRoot}/`),
          args: ["--out", outFile],
          cwd: outDir,
          bun: process.versions.bun,
        });
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      for (const expectedText of expectedTexts) {
        expect(message).toContain(expectedText);
      }
      expect(yield* readTextFile(outFile)).toBe(sentinel);
      expect((yield* until(readdir(outDir))).filter((n) => n.includes(".staged"))).toEqual([]);
    }

    // Wrong validator version
    const wrongValidator = yield* useDisposableWebCheckout();
    const validatorPkgPath = join(
      wrongValidator,
      "packages/web/node_modules/@rjsf/validator-ajv8/package.json",
    );
    const validatorPkg = JSON.parse(yield* readTextFile(validatorPkgPath));
    yield* writeTextFile(validatorPkgPath, JSON.stringify({ ...validatorPkg, version: "6.7.0" }));
    yield* expectFailure(wrongValidator, ["expected @rjsf/validator-ajv8@6.7.1"]);

    // Conflicting validator sideEffects metadata
    const conflictingSideEffects = yield* useDisposableWebCheckout();
    const sideEffectsPath = join(
      conflictingSideEffects,
      "packages/web/node_modules/@rjsf/validator-ajv8/package.json",
    );
    const sideEffectsPkg = JSON.parse(yield* readTextFile(sideEffectsPath));
    yield* writeTextFile(
      sideEffectsPath,
      JSON.stringify({ ...sideEffectsPkg, sideEffects: ["./setup.js"] }),
    );
    yield* expectFailure(conflictingSideEffects, ['conflicting "sideEffects"']);

    // Wrong font package identity
    const wrongFont = yield* useDisposableWebCheckout();
    const fontPkgPath = join(
      wrongFont,
      "packages/web/node_modules/@fontsource/space-mono/package.json",
    );
    const fontPkg = JSON.parse(yield* readTextFile(fontPkgPath));
    yield* writeTextFile(fontPkgPath, JSON.stringify({ ...fontPkg, version: "5.2.0" }));
    yield* expectFailure(wrongFont, ["expected @fontsource/space-mono@5.3.0"]);

    // Missing font file
    const missingFont = yield* useDisposableWebCheckout();
    yield* rm(
      join(
        missingFont,
        "packages/web/node_modules/@fontsource/space-mono/files/space-mono-latin-700-normal.woff2",
      ),
    );
    yield* expectFailure(missingFont, ["space-mono-latin-700-normal.woff2"]);

    // Broken client import
    const brokenImport = yield* useDisposableWebCheckout();
    const entryPath = join(brokenImport, CLIENT_ENTRY);
    yield* writeTextFile(
      entryPath,
      `import "./missing-web-client-module.ts";\n${yield* readTextFile(entryPath)}`,
    );
    yield* expectFailure(brokenImport, ["bundle", "missing-web-client-module.ts"]);
  });

  it("serves the freshly built candidate through liveForm with exact headers, validation and teardown", function* () {
    const elsewhere = yield* useElsewhere(process.execPath);
    const outFile = join(elsewhere.directory, "served-candidate.ts");
    const built = yield* buildCandidate(elsewhere, "served-candidate.ts");
    expect({ code: built.code, stderr: built.stderr }).toEqual({ code: 0, stderr: "" });

    const source = yield* readTextFile(outFile);
    const loaded: unknown = yield* until(import(`${pathToFileURL(outFile).href}?serve=1`));
    checkGenerated(loaded, outFile);
    const candidate = readAssets(loaded);
    expect(incompleteModule(source)).toBeUndefined();

    const secretSchema = {
      type: "object",
      properties: {
        code: {
          type: "string",
          title: "Code",
          minLength: 10,
          writeOnly: true,
        },
      },
      required: ["code"],
      additionalProperties: false,
    };
    const sanitizedContent = "<h1>Check title</h1>\n<p>Provide the code.</p>";

    const observedUrl = withResolvers<string>();
    const answer = yield* scoped(function* () {
      yield* FormAssets.around({
        // deno-lint-ignore require-yield
        *assets() {
          return candidate;
        },
      });
      yield* FormOpener.around({
        // deno-lint-ignore require-yield
        *open([url]) {
          observedUrl.resolve(url);
        },
      });
      yield* FormResponder.around({
        *respond([url]) {
          const routes: readonly [string, string, string | undefined][] = [
            ["", "text/html; charset=utf-8", PAGE_SHELL],
            ["client.js", "text/javascript; charset=utf-8", candidate.clientJs],
            ["theme.css", "text/css; charset=utf-8", candidate.themeCss],
            ["config.json", "application/json; charset=utf-8", undefined],
            ["validator.js", "text/javascript; charset=utf-8", undefined],
          ];
          for (const [route, expectedType, expectedBody] of routes) {
            const response = yield* fetch(`${url}${route}`);
            expect(response.status).toBe(200);
            expect(response.headers.get("content-type")).toBe(expectedType);
            for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
              expect(response.headers.get(header.toLowerCase())).toBe(value);
            }
            const body = yield* response.text();
            if (expectedBody !== undefined) {
              expect(body).toBe(expectedBody);
            } else if (route === "config.json") {
              const config = JSON.parse(body);
              expect(config).toEqual({ bodyHtml: sanitizedContent });
            } else if (route === "validator.js") {
              expect(body).toContain("__WEBFORM__");
              expect(body).toContain("ucs2length");
              expect(body).toContain('"writeOnly":true');
              expect(body).toContain('"minLength":10');
            }
          }

          const invalid = yield* submitForm(url, { code: "short" });
          expect(invalid.status).toBe(422);

          const valid = yield* submitForm(url, { code: "valid-placeholder" });
          expect(valid.status).toBe(204);
        },
      });

      return yield* liveForm({ schema: secretSchema, content: sanitizedContent });
    });

    expect(answer).toEqual({ code: "valid-placeholder" });
    const servedPort = Number(new URL(yield* observedUrl.operation).port);
    expect(yield* portRefuses(servedPort)).toBe(true);
  });
});
