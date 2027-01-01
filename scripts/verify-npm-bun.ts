/** Verify rehearsal tarballs in a consumer directory outside the checkout. */
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { main, until } from "effection";
import type { Operation } from "effection";
import { readdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { publishableMembers } from "./lib/publishable-members.ts";
import { queryProbe } from "./lib/query-probe.ts";
import { useTempDirectory } from "./lib/temp-directory.ts";

const ROOT = new URL("../", import.meta.url);

const CONSUMER = `
import { execute } from "@executablemd/core";
import { API } from "@executablemd/runtime";

if (typeof execute !== "function" || typeof API !== "object" || API === null) {
throw new Error("Installed packages did not expose the consumer API");
}
`;

function bun(cwd: string, args: string[], env?: Record<string, string>): Operation<ProcessResult> {
  const executable = "'" + process.execPath.replaceAll("'", "'\\''") + "'";
  return exec(executable, {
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

function* verify(version: string, tarballs: string): Operation<void> {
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
    const installed = JSON.parse(
      yield* readTextFile(join(consumer, "node_modules", name, "package.json")),
    );
    if (installed.name !== name || installed.version !== version) {
      throw new Error(`Installed package must be ${name}@${version}`);
    }
  }

  yield* writeTextFile(join(consumer, "consumer.ts"), CONSUMER);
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
    ],
    env,
  );
  yield* runBun(consumer, ["--no-install", "consumer.ts"], env);

  const cli = ["--no-install", "--bun", "run", "xmd"];
  if ((yield* runBun(consumer, [...cli, "--version"], env)) !== version) {
    throw new Error(`Installed xmd must report ${version}`);
  }
  if (
    (yield* runBun(consumer, [...cli, "run", "document.md", "--raw"], env)) !== "The answer is 42."
  ) {
    throw new Error("Installed xmd did not execute the consumer document");
  }
  yield* verifyQueryEngine(consumer);
  // The entry itself, from elsewhere: `bun run` puts the consumer's
  // `node_modules/.bin` on PATH, and the engine's package installs a `yq` there.
  const installedCli = join(consumer, "node_modules/@executablemd/cli");
  const { bin } = JSON.parse(yield* readTextFile(join(installedCli, "package.json")));
  const entry = join(installedCli, bin.xmd);
  yield* queryProbe((args, cwd) =>
    bun(cwd, ["--no-install", entry, ...args], { ...env, PATH: cwd }),
  );
  const help = yield* runBun(consumer, [...cli, "syntax", "Plan"], env);
  if (!help.includes("### `<Plan>`") || !help.includes("Generate program text from a prompt.")) {
    throw new Error("Installed xmd did not describe its packaged Plan component");
  }
  console.log(
    `Verified ${members.length} npm packages and xmd ${version} in a separate Bun consumer`,
  );
}

if (import.meta.main) {
  const [version, tarballs, ...rest] = process.argv.slice(2);
  if (!version || !tarballs || rest.length > 0) {
    console.error(
      "usage: bun --no-install --no-env-file scripts/verify-npm-bun.ts <version> <tarballs>",
    );
    process.exitCode = 1;
  } else {
    await main(() => verify(version, resolve(tarballs)));
  }
}
