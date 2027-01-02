/** Verify rehearsal tarballs in a consumer directory outside the checkout. */
import { exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import * as sourceAgentApi from "@executablemd/agent/api";
import * as sourceAgentHost from "@executablemd/agent/host";
import * as sourceCoreApi from "@executablemd/core/api";
import { HELPER_MODE, HELPER_VARIABLES } from "@executablemd/git/credential-helper";
import * as sourceRuntimeApi from "@executablemd/runtime/api";
import { main, until } from "effection";
import type { Operation } from "effection";
import { deepStrictEqual } from "node:assert/strict";
import { access, readdir, readFile, realpath, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { carriedArchiveProbe } from "./lib/carried-archive-probe.ts";
import { gitApiProbe } from "./lib/git-api-probe.ts";
import { expectPackagedPlan } from "./lib/packaged-plan-catalog.ts";
import { TTY_GENERATED_OUTPUT } from "./lib/prepared.ts";
import { publishableMembers, SCOPE } from "./lib/publishable-members.ts";
import type { PublishableMember } from "./lib/publishable-members.ts";
import { queryProbe } from "./lib/query-probe.ts";
import { LONG, SHORT, TERMINAL_MEASUREMENT } from "./lib/terminal-sample.ts";
import { useTempDirectory } from "./lib/temp-directory.ts";
import { TtyRecipe } from "./lib/tty-recipe.ts";

const ROOT = new URL("../", import.meta.url);

const CONSUMER = `
import { execute } from "@executablemd/core";
import { API } from "@executablemd/runtime";

if (typeof execute !== "function" || typeof API !== "object" || API === null) {
throw new Error("Installed packages did not expose the consumer API");
}
`;

const AGENT_CONSUMER = `
import * as api from "@executablemd/agent/api";
import * as host from "@executablemd/agent/host";

console.log(JSON.stringify({ api: Object.keys(api).sort(), host: Object.keys(host).sort() }));
`;

const API_CONSUMER = `
import * as core from "@executablemd/core/api";
import * as runtime from "@executablemd/runtime/api";

console.log(JSON.stringify({ core: Object.keys(core).sort(), runtime: Object.keys(runtime).sort() }));
`;

/** Imports every host adapter, then installs Bun's own and runs `<Typed />`. */
const TYPED_CONSUMER = `
import { collect, execute } from "@executablemd/core";
import { ComponentModuleLoader } from "@executablemd/core/api";
import * as bun from "@executablemd/core/host/bun";
import * as deno from "@executablemd/core/host/deno";
import * as node from "@executablemd/core/host/node";
import { InMemoryStream } from "@executablemd/durable-streams";
import { main } from "effection";

await main(function* () {
  const imported = (yield* ComponentModuleLoader.get()) === undefined ? "none" : "installed";
  yield* bun.useBunComponentModuleLoader();
  const output = yield* collect(
    yield* execute({
      path: "<eval>",
      source: "<Typed />",
      includes: [process.argv[2]],
      stream: new InMemoryStream(),
    }),
  );
  console.log(JSON.stringify({
    imported,
    installers: [
      typeof bun.useBunComponentModuleLoader,
      typeof deno.useDenoComponentModuleLoader,
      typeof node.useNodeComponentModuleLoader,
    ],
    output: output.trim(),
    modules: [
      "@executablemd/core",
      "@executablemd/core/api",
      "@executablemd/core/host/bun",
      "@executablemd/core/host/deno",
      "@executablemd/core/host/node",
      "@executablemd/durable-streams",
    ].map((specifier) => import.meta.resolve(specifier)),
  }));
});
`;

const TYPED_HELPER = `
export const value: string = "npm-typed-component";
`;

const TYPED_COMPONENT = `
import { value } from "./helper.ts";

export default function* () {
  const typed: string = value;
  return typed;
}
`;

const GIT_API_TYPES = ["RepositoryApi", "GitApi", "GitQueryApi", "RepositoryContextApi"];
const FORMER_GIT_API_TYPES = ["RepositoryCompositionApi", "GitCompositionApi"];

const GIT_TYPES = `
export type { ${GIT_API_TYPES.join(", ")} } from "@executablemd/git/api";
`;

/** Measures two texts the published engine gave one width, and decodes one key. */
const TERMINAL_CONSUMER = `
import { close, createInput, createTerm, fit, open, text } from "./node_modules/@executablemd/cli/esm/generated/tty/mod.js";

const short = ${JSON.stringify(SHORT)};
const long = ${JSON.stringify(LONG)};
const term = await createTerm({ width: 186, height: 40 });
const natural = { layout: { width: fit(), height: fit() } };
const result = term.render([
  open("root", { layout: { width: fit(), height: fit(), direction: "ttb" } }),
  open("short", natural), text(short), close(),
  open("long", natural), text(long), close(),
  close(),
]);
const input = await createInput();
const { events } = input.scan(new TextEncoder().encode("a"));
console.log(JSON.stringify({
  errors: result.errors.length,
  short: result.info.get("short")?.bounds.width,
  long: result.info.get("long")?.bounds.width,
  key: events[0]?.type,
}));
`;

const TERMINAL_TYPES = `
import type * as tty from "./node_modules/@executablemd/cli/types/generated/tty/mod.js";
import type { Input, InputEvent, Op, Term } from "./node_modules/@executablemd/cli/types/generated/tty/mod.js";

declare const runtime: typeof tty;

export async function measured(): Promise<readonly number[]> {
  const term: Term = await runtime.createTerm({ width: 186, height: 40 });
  const ops: Op[] = [
    runtime.open("a", { layout: { width: runtime.fit(), height: runtime.fit() } }),
    runtime.text("a"),
    runtime.close(),
  ];
  const input: Input = await runtime.createInput();
  const events: InputEvent[] = input.scan(new Uint8Array([97])).events;
  return [term.render(ops).info.get("a")?.bounds.width ?? 0, events.length];
}
`;

/** What only the terminal producers read: their recipes, the patch, and Bun's encoder and host. */
const PRODUCER_TREES = [join("vendor", "tty"), join("vendor", "ghostty-vt")];
const PRODUCER_FILES = ["clay-text-cache.patch", "Cargo.toml", "Cargo.lock", "lib.rs", "host.mjs"];

/** The protected components every build offers, as the catalog states them. */
const PROTECTED_ENTRIES = [
  {
    name: "Evaluate",
    sourceKind: "protected",
    origin: { kind: "protected", origin: "@executablemd/core" },
    forms: ["self-closing", "paired"],
    returnMode: "text",
    description: 'Evaluate program text. `<Evaluate text={program} allow={["read"]} />` runs it.',
  },
  {
    name: "Syntax",
    sourceKind: "protected",
    origin: { kind: "protected", origin: "@executablemd/core" },
    forms: ["self-closing"],
    returnMode: "text",
    description:
      "Inspect available components and control-flow constructs. `<Syntax />` lists the " +
      'symbols available here; `<Syntax names={["Elicit"]} />` renders selected documentation.',
  },
];

const PLAN_RUN_REFUSAL = [
  "xmd plan --run was removed because xmd plan only produces approved source.",
  'xmd plan "..." | xmd run -',
  'xmd plan "..." --output release.md && xmd run release.md',
];

/** Prints the module a relaunch of the running xmd starts. */
const RELAUNCH_DOCUMENT = [
  "```js eval",
  'import { command } from "@executablemd/runtime";',
  "const entry = (yield* command()).at(-1);",
  "```",
  "",
  "ENTRY:{entry}",
  "",
].join("\n");

const UPGRADE_REFUSAL =
  "npm manages this xmd installation. Run npm install -g @executablemd/cli@latest, or " +
  "replace latest with an exact package version. No release was read, and the binary was " +
  "not changed.";

const Ranges = z.record(z.string(), z.string()).default({});
const Manifest = z.object({
  exports: z.unknown().optional(),
  dependencies: Ranges,
  peerDependencies: Ranges,
  optionalDependencies: Ranges,
  devDependencies: Ranges,
});
const ApiExport = z.object({
  "./api": z.object({ import: z.object({ types: z.string(), default: z.string() }) }),
});
const Catalog = z.object({
  categories: z.array(z.object({ entries: z.array(z.looseObject({ name: z.string() })) })),
});

/** One POSIX shell word, which `exec` also needs to keep a path whole. */
function quote(word: string): string {
  return "'" + word.replaceAll("'", "'\\''") + "'";
}

function bun(cwd: string, args: string[], env?: Record<string, string>): Operation<ProcessResult> {
  return exec(quote(process.execPath), {
    cwd,
    arguments: ["--no-env-file", ...args],
    ...(env === undefined ? {} : { env }),
  }).join();
}

function* runBun(cwd: string, args: string[], env?: Record<string, string>): Operation<string> {
  const result = yield* bun(cwd, args, env);
  if (result.code !== 0) {
    throw new Error(
      result.stdout + result.stderr || `Bun exited with ${result.code ?? result.signal}`,
    );
  }
  return result.stdout.trim();
}

/** The `xmd` the consumer's installation linked, and the environment every launch of it gets. */
interface InstalledXmd {
  readonly bin: string;
  readonly env: Record<string, string>;
}

/** Start the bin itself, so its own first line chooses the runtime. */
function xmd({ bin, env }: InstalledXmd, cwd: string, args: string[]): Operation<ProcessResult> {
  return exec(quote(bin), { cwd, arguments: args, env }).join();
}

function* runInstalled(installed: InstalledXmd, cwd: string, args: string[]): Operation<string> {
  const { code, signal, stdout, stderr } = yield* xmd(installed, cwd, args);
  if (code !== 0) {
    throw new Error(`Installed xmd exited with ${code ?? signal}:\n${stdout}${stderr}`);
  }
  return stdout.trim();
}

/** `exec` cannot close a child's stdin. A pipeline does, and exits as xmd does. */
function pipe(
  { bin, env }: InstalledXmd,
  cwd: string,
  args: string[],
  input: string,
): Operation<ProcessResult> {
  return exec(`printf '%s' ${quote(input)} | ${[bin, ...args].map(quote).join(" ")}`, {
    cwd,
    env,
    shell: true,
  }).join();
}

function* readManifest(path: string | URL): Operation<z.infer<typeof Manifest>> {
  return Manifest.parse(JSON.parse(yield* readTextFile(path)));
}

/** Every range a manifest states, in whichever field. */
function declaredRanges(manifest: z.infer<typeof Manifest>): [name: string, range: string][] {
  return [
    manifest.dependencies,
    manifest.peerDependencies,
    manifest.optionalDependencies,
    manifest.devDependencies,
  ].flatMap((ranges) => Object.entries(ranges));
}

/**
 * Each installed manifest carries its source's dependencies and is publishable.
 *
 * The consumer overrides every sibling with its tarball, so installation
 * succeeds whatever ranges these manifests declare.
 */
function* verifyManifests(
  consumer: string,
  version: string,
  members: PublishableMember[],
): Operation<void> {
  const release = `^${version}`;
  let siblings = 0;
  for (const { dir, name } of members) {
    const source = yield* readManifest(new URL(`${dir}/package.json`, ROOT));
    const installed = yield* readManifest(join(consumer, "node_modules", name, "package.json"));
    for (const [dependency, range] of Object.entries(source.dependencies)) {
      const expected = range.startsWith("workspace:") ? release : range;
      const actual = installed.dependencies[dependency];
      if (actual !== expected) {
        throw new Error(`Installed ${name} must declare ${dependency} ${expected}, not ${actual}`);
      }
    }
    for (const [dependency, range] of declaredRanges(installed)) {
      const sibling = dependency.startsWith(SCOPE);
      if (/^(?:workspace|file|link):/.test(range) || (sibling && range !== release)) {
        throw new Error(`Installed ${name} declares unpublishable ${dependency} ${range}`);
      }
      siblings += sibling ? 1 : 0;
    }
  }
  if (siblings === 0) {
    throw new Error("No installed package declares a workspace sibling");
  }
}

/** The Agent package publishes both entrypoints whole, and core does not depend on it. */
function* verifyAgent(consumer: string, env: Record<string, string>): Operation<void> {
  const packages = join(consumer, "node_modules/@executablemd");
  const core = declaredRanges(yield* readManifest(join(packages, "core/package.json")));
  const names = core.map(([name]) => name);
  // Without its runtime dependency, core would lack Agent by declaring nothing.
  if (!names.includes("@executablemd/runtime")) {
    throw new Error("Installed core must depend on @executablemd/runtime");
  }
  if (names.some((name) => name.startsWith("@executablemd/agent"))) {
    throw new Error("Installed core must not depend on @executablemd/agent");
  }

  const agent = yield* readManifest(join(packages, "agent/package.json"));
  deepStrictEqual(Object.keys(Object(agent.exports)).toSorted(), ["./api", "./host"]);
  yield* writeTextFile(join(consumer, "agent-entries.ts"), AGENT_CONSUMER);
  const published = JSON.parse(yield* runBun(consumer, ["--no-install", "agent-entries.ts"], env));
  if (!published.api?.includes("Agent") || !published.host?.includes("installAgentComponents")) {
    throw new Error("Installed Agent entrypoints are missing their public operations");
  }
  deepStrictEqual(published, {
    api: Object.keys(sourceAgentApi).toSorted(),
    host: Object.keys(sourceAgentHost).toSorted(),
  });
}

/** Where an installed package's `./api` subpath leads, for a runtime and for a typechecker. */
function* installedApi(
  consumer: string,
  name: string,
): Operation<{ module: string; types: string }> {
  const root = join(consumer, "node_modules", name);
  const { exports } = yield* readManifest(join(root, "package.json"));
  const entry = ApiExport.parse(exports)["./api"].import;
  if (entry.default !== "./esm/api.js") {
    throw new Error(`Installed ${name}/api must be ./esm/api.js, not ${entry.default}`);
  }
  return { module: join(root, entry.default), types: join(root, entry.types) };
}

/** The core and runtime subpaths a Plugin imports from arrive whole. */
function* verifyPluginApis(consumer: string, env: Record<string, string>): Operation<void> {
  for (const name of ["@executablemd/core", "@executablemd/runtime"]) {
    const { module } = yield* installedApi(consumer, name);
    yield* until(access(module));
  }
  yield* writeTextFile(join(consumer, "api-entries.ts"), API_CONSUMER);
  const published = JSON.parse(yield* runBun(consumer, ["--no-install", "api-entries.ts"], env));
  deepStrictEqual(published, {
    core: Object.keys(sourceCoreApi).toSorted(),
    runtime: Object.keys(sourceRuntimeApi).toSorted(),
  });
}

/** Importing a host adapter installs no component loader; installing Bun's runs `<Typed />`. */
function* verifyTypedComponent(consumer: string, env: Record<string, string>): Operation<void> {
  const components = yield* useTempDirectory("xmd-typed-");
  yield* writeTextFile(join(components, "helper.ts"), TYPED_HELPER);
  yield* writeTextFile(join(components, "Typed.ts"), TYPED_COMPONENT);
  yield* writeTextFile(join(consumer, "typed-consumer.ts"), TYPED_CONSUMER);
  const { modules, ...observed } = JSON.parse(
    yield* runBun(consumer, ["--no-install", "typed-consumer.ts", components], env),
  );
  deepStrictEqual(observed, {
    imported: "none",
    installers: ["function", "function", "function"],
    output: "npm-typed-component",
  });
  const packages = join(yield* until(realpath(consumer)), "node_modules");
  const installed = pathToFileURL(packages + sep).href;
  const elsewhere = modules.filter((url: string) => !url.startsWith(installed));
  if (elsewhere.length > 0) {
    throw new Error(`The typed consumer loaded uninstalled modules: ${elsewhere.join(", ")}`);
  }
}

/** The installed Git Apis keep their vocabulary and compose with the source tree's copy. */
function* verifyGitApi(consumer: string): Operation<void> {
  const { module, types } = yield* installedApi(consumer, "@executablemd/git");
  const declarations = yield* readTextFile(types);
  deepStrictEqual(
    [...GIT_API_TYPES, ...FORMER_GIT_API_TYPES].filter((name) => declarations.includes(name)),
    GIT_API_TYPES,
  );
  yield* gitApiProbe(yield* until(import(pathToFileURL(module).href)));
}

/** The installed CLI loads and installs a Plugin named by path, then runs the document. */
function* verifyNamedPlugin(installed: InstalledXmd): Operation<void> {
  const elsewhere = yield* useTempDirectory("xmd-plugin-");
  yield* writeTextFile(join(elsewhere, "doc.md"), "document body\n");
  const plugin = fileURLToPath(new URL("packages/cli/tests/fixtures/plugins/external.mjs", ROOT));
  const { code, stdout, stderr } = yield* xmd(installed, elsewhere, [
    "run",
    `--plugin=${plugin}`,
    "doc.md",
  ]);
  if (
    code !== 0 ||
    !stderr.includes("external-fixture: loaded") ||
    !stderr.includes("external-fixture: installed for run") ||
    !stdout.includes("document body")
  ) {
    throw new Error(`Installed xmd with a named Plugin exited ${code}:\n${stdout}${stderr}`);
  }
}

function* requireSameBytes(installed: string, source: URL): Operation<void> {
  const expected = yield* until(readFile(source));
  if (!expected.equals(yield* until(readFile(installed)))) {
    throw new Error(`${installed} differs from ${fileURLToPath(source)}`);
  }
}

/** The installed CLI carries the prepared terminal runtime whole, and that runtime works. */
function* verifyTerminal(consumer: string, env: Record<string, string>): Operation<void> {
  const cli = join(consumer, "node_modules/@executablemd/cli");
  const external = declaredRanges(yield* readManifest(join(cli, "package.json")))
    .map(([name]) => name)
    .filter((name) => name.includes("tty"));
  if (external.length > 0) {
    throw new Error(`Installed CLI declares an external terminal engine: ${external.join(", ")}`);
  }

  // Bun can nest a dependency inside the package; its files are not the CLI's.
  const packed = (yield* until(readdir(cli, { recursive: true }))).filter(
    (file) => !file.split(sep).includes("node_modules"),
  );
  const producer = packed.filter(
    (file) =>
      PRODUCER_TREES.some((tree) => file.includes(tree)) || PRODUCER_FILES.includes(basename(file)),
  );
  if (producer.length > 0) {
    throw new Error(`Installed CLI carries terminal producer inputs: ${producer.join(", ")}`);
  }

  const prepared = new URL(`${TTY_GENERATED_OUTPUT}/`, ROOT);
  const names = yield* until(readdir(prepared));
  const recipe = TtyRecipe.parse(
    JSON.parse(yield* readTextFile(new URL("packages/cli/vendor/tty/recipe.json", ROOT))),
  );
  deepStrictEqual(names.toSorted(), Object.keys(recipe.expected.runtime).toSorted());
  const runtime = names.map((name) => ({
    file: join(name.endsWith(".d.ts") ? "types" : "esm", "generated", "tty", name),
    source: new URL(name, prepared),
  }));
  deepStrictEqual(
    packed.filter((file) => file.includes(join("generated", "tty") + sep)).toSorted(),
    runtime.map(({ file }) => file).toSorted(),
  );
  const notice = join("esm", "ghostty-vt-NOTICE.txt");
  deepStrictEqual(
    packed.filter((file) => file.includes("ghostty-vt-NOTICE")),
    [notice],
  );
  for (const { file, source } of [
    ...runtime,
    { file: notice, source: new URL("packages/cli/ghostty-vt-NOTICE.txt", ROOT) },
  ]) {
    yield* requireSameBytes(join(cli, file), source);
  }

  yield* writeTextFile(join(consumer, "terminal.mjs"), TERMINAL_CONSUMER);
  const measured = JSON.parse(yield* runBun(consumer, ["--no-install", "terminal.mjs"], env));
  deepStrictEqual(measured, TERMINAL_MEASUREMENT);
}

/**
 * The installed CLI offers `<Plan>` from the source tree's exact bytes and none
 * of its parts, and offers each protected component once.
 */
function* verifyCatalog(installed: InstalledXmd): Operation<void> {
  const elsewhere = yield* useTempDirectory("xmd-plan-");
  const output = yield* runInstalled(installed, elsewhere, [
    "syntax",
    "--json",
    "--include",
    elsewhere,
  ]);
  const { categories } = Catalog.parse(JSON.parse(output));
  const components = categories.flatMap(({ entries }) => entries);
  yield* expectPackagedPlan(components);
  const offered = components
    .filter(({ name }) => PROTECTED_ENTRIES.some((entry) => entry.name === name))
    .map(({ name, sourceKind, origin, forms, returnMode, description }) => ({
      name,
      sourceKind,
      origin,
      forms,
      returnMode,
      description,
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
  deepStrictEqual(offered, PROTECTED_ENTRIES);
}

/** The installed CLI prints the source CLI's `<Prompt>` documentation, an Agent package asset. */
function* verifyDocumentation(xmdInstalled: InstalledXmd): Operation<void> {
  const elsewhere = yield* useTempDirectory("xmd-documentation-");
  const installed = yield* xmd(xmdInstalled, elsewhere, ["syntax", "Prompt"]);
  const sourceCli = fileURLToPath(new URL("packages/cli/src/bun.ts", ROOT));
  const source = yield* bun(
    elsewhere,
    ["--no-install", sourceCli, "syntax", "Prompt"],
    xmdInstalled.env,
  );
  for (const [cli, { code, stdout, stderr }] of Object.entries({ installed, source })) {
    if (code !== 0) {
      throw new Error(`The ${cli} xmd syntax Prompt exited ${code}:\n${stdout}${stderr}`);
    }
  }
  for (const text of [
    "### `<Prompt>`",
    "Sends a prompt and renders the reply",
    "**Available in this evaluation:** yes",
  ]) {
    if (!installed.stdout.includes(text)) {
      throw new Error(`Installed xmd did not document Prompt with: ${text}`);
    }
  }
  deepStrictEqual(installed.stdout, source.stdout);
}

/** The installed CLI refuses `plan --run` and `upgrade` before reaching an agent or a release. */
function* verifyRefusals(installed: InstalledXmd): Operation<void> {
  const elsewhere = yield* useTempDirectory("xmd-refusals-");
  const refuse = (args: string[]) => xmd(installed, elsewhere, args);

  const plan = yield* refuse(["plan", "prepare the release program", "--run"]);
  if (
    plan.code !== 1 ||
    plan.stdout !== "" ||
    !PLAN_RUN_REFUSAL.every((line) => plan.stderr.includes(line)) ||
    plan.stderr.includes("unavailable")
  ) {
    throw new Error(
      `Installed xmd plan --run did not answer with its migration (exit ${plan.code}):\n` +
        plan.stdout +
        plan.stderr,
    );
  }

  const upgrade = yield* refuse(["upgrade", "--status"]);
  if (
    upgrade.code !== 1 ||
    upgrade.stdout.trim() !== "# Upgrade XMD" ||
    !upgrade.stderr.includes(UPGRADE_REFUSAL)
  ) {
    throw new Error(
      `Installed xmd upgrade --status did not defer to npm (exit ${upgrade.code}):\n` +
        upgrade.stdout +
        upgrade.stderr,
    );
  }
}

/** The installed CLI runs a whole piped program, and places a malformed one's error in `<stdin>`. */
function* verifyStdin(installed: InstalledXmd): Operation<void> {
  const elsewhere = yield* useTempDirectory("xmd-stdin-");
  const run = (program: string) => pipe(installed, elsewhere, ["run", "-", "--raw"], program);

  const complete = yield* run("# Piped\n\nNPM_STDIN_MARKER\n");
  if (
    complete.code !== 0 ||
    !complete.stdout.includes("NPM_STDIN_MARKER") ||
    complete.stdout.includes("ERROR")
  ) {
    throw new Error(
      `The piped program exited ${complete.code}:\n${complete.stdout}${complete.stderr}`,
    );
  }

  const malformed = yield* run("PREFIX\n\n<Else>stray</Else>\n");
  if (malformed.code !== 1 || !malformed.stderr.includes("(<stdin>:3:1)")) {
    throw new Error(
      `The malformed piped program exited ${malformed.code}:\n${malformed.stdout}${malformed.stderr}`,
    );
  }
}

/**
 * The installed CLI relaunches through its own entry, for a worker and as the
 * credential helper Git starts.
 */
function* verifyRelaunch(installed: InstalledXmd): Operation<void> {
  const elsewhere = yield* useTempDirectory("xmd-relaunch-");
  const entry = yield* until(realpath(installed.bin));
  const reported = yield* pipe(installed, elsewhere, ["run", "-", "--raw"], RELAUNCH_DOCUMENT);
  if (reported.code !== 0 || reported.stdout.trim() !== `ENTRY:${entry}`) {
    throw new Error(
      `Installed xmd must relaunch through ${entry}:\n${reported.stdout}${reported.stderr}`,
    );
  }

  const answered = yield* pipe(
    {
      bin: installed.bin,
      env: {
        ...installed.env,
        [HELPER_VARIABLES.usernameVariable]: "synthetic-user",
        [HELPER_VARIABLES.passwordVariable]: "synthetic-word",
        [HELPER_VARIABLES.protocol]: "https",
        [HELPER_VARIABLES.host]: "git.example.test",
        [HELPER_VARIABLES.path]: "owner/repository.git",
      },
    },
    elsewhere,
    [HELPER_MODE, "get"],
    "protocol=https\nhost=git.example.test\npath=owner/repository.git\n\n",
  );
  if (
    answered.code !== 0 ||
    answered.stdout !== "username=synthetic-user\npassword=synthetic-word\n"
  ) {
    throw new Error(
      `The installed credential helper exited ${answered.code}:\n${answered.stdout}${answered.stderr}`,
    );
  }
}

/**
 * The installed CLI relaunches itself as the scripted agent's worker, at the top
 * level and for a nested run, and carries an information request to an approved
 * Plan that nothing runs.
 */
function* verifyTestAgent(installed: InstalledXmd): Operation<void> {
  const elsewhere = yield* useTempDirectory("xmd-test-agent-");
  function* smoke(name: string, expected: string[], options: string[] = []): Operation<void> {
    const document = fileURLToPath(new URL(`smoke-test/${name}/README.md`, ROOT));
    const { code, stdout, stderr } = yield* xmd(installed, elsewhere, [
      "test",
      document,
      ...options,
    ]);
    const missing = expected.filter((text) => !stdout.includes(text));
    if (code !== 0 || missing.length > 0 || stdout.includes("ERROR")) {
      throw new Error(
        `Installed xmd test ${name} exited ${code}, missing ${JSON.stringify(missing)}:\n` +
          stdout +
          stderr,
      );
    }
  }

  yield* smoke("test-agent", [
    "The review of **packages/core** at `abc123` passed.",
    "The review of **packages/core** passed.",
    "You chose to approve the review.",
  ]);
  yield* smoke("plan-information", ["# Approved program", "the approved Plan ran"], ["--raw"]);
  // The program's own text says it ran. Only the file it would write can say otherwise.
  if (yield* exists(join(elsewhere, "planned.txt"))) {
    throw new Error("Installed xmd ran the Plan it was only asked to approve");
  }
}

/** The one check whose CLI reaches the registry, for each archive's dependencies. */
function* verifyCarriedArchives({ bin }: InstalledXmd, installedCli: string): Operation<void> {
  const { bunAdapterArchives } = yield* until(
    import(pathToFileURL(join(installedCli, "esm/src/bun-adapter-archives.js")).href),
  );
  yield* carriedArchiveProbe({
    launch: z.array(z.string()).parse(bunAdapterArchives(process.execPath).launch),
    ask: (args, cwd, env) => xmd({ bin, env }, cwd, args),
  });
}

/** The installed core declares, resolves and imports the query engine the workspace pins. */
function* verifyQueryEngine(consumer: string): Operation<void> {
  const core = yield* until(realpath(join(consumer, "node_modules/@executablemd/core")));
  const manifest = join(core, "package.json");
  const declared = JSON.parse(yield* readTextFile(manifest)).dependencies["yq.rs"];
  const { imports } = JSON.parse(yield* readTextFile(new URL("deno.json", ROOT)));
  if (`npm:yq.rs@${declared}` !== imports["yq.rs"]) {
    throw new Error(`Installed core must declare ${imports["yq.rs"]}, not ${declared}`);
  }
  const engine = createRequire(manifest).resolve("yq.rs/package.json");
  const { version } = JSON.parse(yield* readTextFile(engine));
  if (version !== declared) {
    throw new Error(`Installed core must resolve yq.rs ${declared}, not ${version}`);
  }
  const emitted = yield* readTextFile(join(core, "esm/src/components/query-engine.js"));
  if (!emitted.includes('import("yq.rs")')) {
    throw new Error("Installed core does not import yq.rs on demand");
  }
}

function* verify(version: string, tarballs: string, carriedArchives: boolean): Operation<void> {
  const members = yield* publishableMembers(ROOT);
  const paths = members.map(({ name }) => {
    const archive = `${name.slice(1).replace("/", "-")}-${version}.tgz`;
    return { name, archive };
  });
  const actual = (yield* until(readdir(tarballs))).sort();
  const expected = paths.map(({ archive }) => archive).sort();
  if (expected.length === 0 || JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${expected.join(", ")} in ${tarballs}; found ${actual.join(", ")}`);
  }
  const dependencies = Object.fromEntries(
    paths.map(({ name, archive }) => [name, `file:${join(tarballs, archive)}`]),
  );

  const consumer = yield* useTempDirectory("xmd-npm-consumer-");
  const workspace = JSON.parse(yield* readTextFile(new URL("package.json", ROOT)));
  yield* writeTextFile(
    join(consumer, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies,
      overrides: dependencies,
      devDependencies: { "@types/node": workspace.devDependencies["@types/node"] },
    }),
  );
  yield* runBun(consumer, ["install", "--ignore-scripts"]);
  for (const { name } of members) {
    const manifest = JSON.parse(
      yield* readTextFile(join(consumer, "node_modules", name, "package.json")),
    );
    if (manifest.name !== name || manifest.version !== version) {
      throw new Error(`Installed package must be ${name}@${version}`);
    }
  }
  yield* verifyManifests(consumer, version, members);

  yield* writeTextFile(join(consumer, "consumer.ts"), CONSUMER);
  yield* writeTextFile(join(consumer, "terminal-types.ts"), TERMINAL_TYPES);
  yield* writeTextFile(join(consumer, "git-types.ts"), GIT_TYPES);
  const fence = String.fromCharCode(96).repeat(3);
  yield* writeTextFile(
    join(consumer, "document.md"),
    [fence + "js eval", "const answer = 6 * 7;", fence, "", "The answer is {answer}.", ""].join(
      "\n",
    ),
  );
  const env = {
    PATH: consumer,
    HOME: consumer,
    BUN_INSTALL_CACHE_DIR: join(consumer, "empty-bun-cache"),
    BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
  };
  const tsc = fileURLToPath(new URL("node_modules/typescript/bin/tsc", ROOT));
  yield* runBun(
    consumer,
    [
      "--no-install",
      tsc,
      "--noEmit",
      "--strict",
      "--module",
      "NodeNext",
      "--target",
      "ESNext",
      "consumer.ts",
      "terminal-types.ts",
      "git-types.ts",
      // The CLI's own declarations that import the terminal's.
      "node_modules/@executablemd/cli/types/src/repl/screen.d.ts",
      "node_modules/@executablemd/cli/types/src/repl/input.d.ts",
    ],
    env,
  );
  yield* runBun(consumer, ["--no-install", "consumer.ts"], env);
  yield* verifyPluginApis(consumer, env);
  yield* verifyTypedComponent(consumer, env);
  yield* verifyGitApi(consumer);
  yield* verifyAgent(consumer, env);
  yield* verifyTerminal(consumer, env);

  // Bun and no Node: a bin whose first line named Node would not start here.
  const runtime = yield* useTempDirectory("xmd-bun-only-");
  yield* until(symlink(process.execPath, join(runtime, "bun")));
  const installed: InstalledXmd = {
    bin: join(consumer, "node_modules/.bin/xmd"),
    env: { ...env, PATH: runtime },
  };
  const withoutBun = yield* useTempDirectory("xmd-no-bun-");
  yield* until(symlink(process.execPath, join(withoutBun, "node")));
  const noBun = yield* xmd({ bin: installed.bin, env: { ...env, PATH: withoutBun } }, consumer, [
    "--version",
  ]);
  if (noBun.code !== 127 || noBun.stdout !== "" || !noBun.stderr.includes("bun")) {
    throw new Error(`Installed xmd started without Bun on PATH: ${noBun.stdout}${noBun.stderr}`);
  }
  if ((yield* runInstalled(installed, consumer, ["--version"])) !== version) {
    throw new Error(`Installed xmd must report ${version}`);
  }
  if (
    (yield* runInstalled(installed, consumer, ["run", "document.md", "--raw"])) !==
    "The answer is 42."
  ) {
    throw new Error("Installed xmd did not execute the consumer document");
  }
  yield* verifyQueryEngine(consumer);
  // Not through `bun run`, which puts the consumer's `node_modules/.bin` on
  // PATH, where the engine's package installs a `yq`.
  yield* queryProbe((args, cwd) => xmd(installed, cwd, args));
  const installedCli = join(consumer, "node_modules/@executablemd/cli");
  yield* verifyNamedPlugin(installed);
  yield* verifyCatalog(installed);
  yield* verifyDocumentation(installed);
  for (const document of ["Plan.md", "plan-command.md", "upgrade-command.md"]) {
    yield* requireSameBytes(
      join(installedCli, "esm/src/documents", document),
      new URL(`packages/cli/src/documents/${document}`, ROOT),
    );
  }
  yield* verifyRefusals(installed);
  yield* verifyStdin(installed);
  yield* verifyRelaunch(installed);
  yield* verifyTestAgent(installed);
  if (carriedArchives) {
    yield* verifyCarriedArchives(installed, installedCli);
  }
  const help = yield* runInstalled(installed, consumer, ["syntax", "Plan"]);
  if (!help.includes("### `<Plan>`") || !help.includes("Generate program text from a prompt.")) {
    throw new Error("Installed xmd did not describe its packaged Plan component");
  }
  console.log(
    `Verified ${members.length} npm packages and xmd ${version} in a separate Bun consumer`,
  );
}

if (import.meta.main) {
  const [version, tarballs, flag, ...rest] = process.argv.slice(2);
  if (!version || !tarballs || rest.length > 0 || (flag && flag !== "--carried-archives")) {
    console.error(
      "usage: bun --no-install --no-env-file scripts/verify-npm-bun.ts <version> <tarballs> [--carried-archives]",
    );
    process.exitCode = 1;
  } else {
    await main(() => verify(version, resolve(tarballs), flag === "--carried-archives"));
  }
}
