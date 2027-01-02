import { ensureDir, exists, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { gitRoot, resolveGitRevision } from "@executablemd/git/api";
import { API, command as xmdCommand } from "@executablemd/runtime";
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Launch, Size } from "./protocol.ts";
import { z } from "zod";
import { worktree } from "./protocol.ts";

export const root = dirname(fileURLToPath(new URL("deno.json", worktree)));
const evidence = join(root, ".bench");

export function* createRunDirectory() {
  const id = randomUUID();
  const directory = join(evidence, id);
  yield* ensureDir(directory);
  return { id, directory };
}

// Deno's progress output can erase cells the REPL's incremental renderer still
// considers painted, even when all dependencies are cached.
const sourceDenoFlags = ["--quiet", "--cached-only", "--frozen", "--node-modules-dir=none"];
const cliEntries = { bun: "packages/cli/src/bun.ts", deno: "packages/cli/src/deno.ts" };

export type SourceRuntime = keyof typeof cliEntries;

/** What runs a checkout's source: Bun when this XMD runs from source on Bun, otherwise Deno. */
export function* sourceRuntime(strict = false): Operation<SourceRuntime> {
  const entry = (yield* xmdCommand([])).at(-1);
  if (strict && !entry?.endsWith(`/${cliEntries.bun}`) && !entry?.endsWith(`/${cliEntries.deno}`)) {
    throw new Error("<ReplBench.SourceRun> needs XMD running from its Bun or Deno source entry");
  }
  return entry?.endsWith(`/${cliEntries.bun}`) ? "bun" : "deno";
}

/** The shell words that run a tooling checkout module on the source runtime running this XMD. */
export function* sourceRun(): Operation<string> {
  const runtime = yield* sourceRuntime(true);
  if (runtime === "bun") {
    return "bun --no-install --no-env-file";
  }
  return `deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "${join(root, "deno.json")}"`;
}

/** What runs a controlled agent peer: Bun when this XMD runs from source on Bun, otherwise Node. */
export function* peerCommand(): Operation<string[]> {
  const runtime = yield* sourceRuntime();
  return runtime === "bun" ? ["bun", "--no-install", "--no-env-file"] : ["node"];
}

/** `peerCommand` as the leading words of a `sidekick-agent` command. */
export function* peerRun(): Operation<string> {
  return (yield* peerCommand()).join(" ");
}

export function bunCommand(args: string[], checkout = root, entry = cliEntries.bun): string[] {
  return ["bun", "--no-install", "--no-env-file", join(checkout, entry), ...args];
}

export function denoCommand(args: string[], checkout = root, entry = cliEntries.deno): string[] {
  return [
    "deno",
    "run",
    "--allow-all",
    ...sourceDenoFlags,
    "--config",
    join(checkout, "deno.json"),
    join(checkout, entry),
    ...args,
  ];
}

function* readWorktree(checkout: string) {
  return yield* scoped(function* () {
    yield* API.Env.around({
      // deno-lint-ignore require-yield
      *cwd() {
        return checkout;
      },
    });
    const topLevel = yield* gitRoot();
    const revision = yield* resolveGitRevision("HEAD");
    yield* Stdio.around(
      {
        // deno-lint-ignore require-yield
        *stdout() {
          return;
        },
      },
      { at: "min" },
    );
    const status = (yield* exec("git", {
      cwd: checkout,
      arguments: ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all"],
    }).expect()).stdout;
    return { topLevel, revision, dirty: status.trim() !== "" };
  });
}

export interface PreparedBuild {
  readonly checkout: string;
  readonly expectedRevision?: string;
  readonly runtime: SourceRuntime;
}

export function* checkoutState(checkout: string, expectedRevision?: string) {
  const actual = yield* readWorktree(checkout);
  if ((yield* until(realpath(actual.topLevel))) !== checkout) {
    throw new Error(`XMD.Build needs the root of a worktree: ${checkout}`);
  }
  if (expectedRevision !== undefined && (actual.revision !== expectedRevision || actual.dirty)) {
    throw new Error(`XMD.Build needs a clean worktree at ${expectedRevision}: ${checkout}`);
  }
  if (!(yield* exists(join(checkout, "node_modules", ".xmd-prepared", "deno.lock")))) {
    throw new Error(`Run deno task setup in the XMD.Build worktree: ${checkout}`);
  }
  return actual;
}

export function* assertPinnedWorktree(checkout: string, expectedRevision: string) {
  yield* checkoutState(checkout, expectedRevision);
}

export function* denoCache(executable: string, checkout: string) {
  return yield* scoped(function* () {
    yield* Stdio.around(
      {
        // deno-lint-ignore require-yield
        *stdout() {
          return;
        },
      },
      { at: "min" },
    );
    const info = (yield* exec(executable, {
      cwd: checkout,
      arguments: ["info", "--json"],
    }).expect()).stdout;
    return z.object({ denoDir: z.string() }).parse(JSON.parse(info)).denoDir;
  });
}

export function* prepareRun(
  cwd: string,
  size: Size,
  args: string[],
  options: { home?: string; scenario?: string; attachment?: string; noColor?: boolean } & (
    | { build: PreparedBuild; command?: never }
    | { build?: never; command: string[] }
  ),
) {
  const checkout =
    options.build === undefined ? undefined : yield* until(realpath(options.build.checkout));
  const actual =
    checkout === undefined
      ? undefined
      : yield* checkoutState(checkout, options.build?.expectedRevision);
  const { id, directory } = yield* createRunDirectory();
  const sourceCommand = options.build?.runtime === "bun" ? bunCommand : denoCommand;
  let command = options.command ?? sourceCommand(["repl", ...args], checkout);
  const [executable, verb, permissions] = command;
  const isDenoSource = executable !== undefined && verb === "run" && permissions === "--allow-all";
  const denoDir = isDenoSource ? yield* denoCache(executable, checkout ?? root) : undefined;
  if (options.command !== undefined && isDenoSource) {
    // Preserve the source host's cache across the private home and forbid installs.
    command = [executable, verb, permissions, ...sourceDenoFlags, ...command.slice(3)];
  }
  const revision = actual?.revision ?? null;
  const launch: Launch = {
    ...size,
    ...(checkout === undefined || options.build === undefined
      ? {}
      : { entry: join(checkout, cliEntries[options.build.runtime]), worktree: checkout }),
    command,
    denoDir,
    directory,
    cwd,
    home: options.home ?? join(directory, "home"),
    scenario: options.scenario,
    attachment: options.attachment,
    ...(options.noColor === true ? { noColor: true } : {}),
    args,
  };
  yield* writeTextFile(
    join(directory, "run.json"),
    JSON.stringify({ id, revision, dirty: actual?.dirty ?? null, ...launch }, null, 2),
  );
  return { revision, launch };
}
