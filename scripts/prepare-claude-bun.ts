/**
 * Prepare the Claude adapter snapshot with Bun, Git and tar alone.
 *
 * Usage:
 *   bun --no-install scripts/prepare-claude-bun.ts [--compare]
 *
 * This is a low-level native producer probe for separate Bun checkouts
 * (`ci.yml`'s `standalone-bun` rows or a disposable reproduction), and is also
 * invoked by `scripts/setup-bun.ts`. `deno task setup` prepares contributor
 * worktrees. Without a flag it writes the generated module there. `--compare`
 * leaves the module it was given alone, rebuilds it in scratch and refuses any
 * difference.
 *
 * It verifies and packs through the builder Deno uses. Only the programs differ:
 * Bun derives a lock from upstream's `package-lock.json`, installs from it and
 * runs the compiler it installed. Neither mode installs a workspace dependency or
 * records that a checkout is prepared.
 */

import { ProcessApi } from "@effectionx/process";
import type { ExitStatus } from "@effectionx/process";
import { exists, readTextFile } from "@effectionx/fs";
import { ensure, main, scoped, until } from "effection";
import type { Operation } from "effection";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";

import { parseBunLockText } from "./lib/bun-workspace-lock.ts";
import { ClaudeRecipe } from "./lib/claude-recipe.ts";
import { sha256 } from "./lib/claude-snapshot-module.ts";
import {
  CLAUDE_OUTPUT,
  CLAUDE_RECIPE,
  ensureDirectory,
  prepareClaude,
  verifyHash,
} from "./lib/prepare-claude.ts";
import type { PinnedPackages, UseClaudeTools } from "./lib/prepare-claude.ts";
import { useTempDirectory } from "./lib/temp-directory.ts";

const BUN_VERSION = "1.5.0";

const USAGE = "usage: bun --no-install scripts/prepare-claude-bun.ts [--compare]";

/**
 * The `bun.lock` that Bun 1.5.0 derives from the recipe's `package-lock.json`.
 * The recipe pins that file; this pins what the derivation makes of it, on every
 * host. A recipe change that moves the first moves this.
 */
export const DERIVED_LOCK_SHA256 =
  "550b9a7105a6ffe0e163443a9be921ffde9b2713b36f6bd3593c028e399dc902";

const MIGRATE = ["install", "--offline", "--lockfile-only", "--ignore-scripts"];
const INSTALL = ["install", "--frozen-lockfile", "--ignore-scripts", "--omit", "optional"];

const PACKAGE_LOCK = "package-lock.json";
const BUN_LOCK = "bun.lock";

const DerivedLock = z.object({ packages: z.record(z.string(), z.unknown()) });
const RegistryPackage = z.tuple([z.string(), z.literal(""), z.unknown(), z.string()]);

/**
 * What a program still needs from the host: where programs are, what Windows
 * starts any process with, and how the network is reached and trusted. Bun and
 * npm settings, `NODE_PATH`, `CI` and the rest are left behind.
 */
const KEPT = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
]);

export interface BunHost {
  /** The Bun running this, by absolute path. */
  readonly executable: string;
  readonly platform: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly lockSha256: string;
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function* privateEnvironment(
  scratch: string,
  inherited: BunHost["environment"],
): Operation<Record<string, string>> {
  const directories = {
    home: join(scratch, "home"),
    config: join(scratch, "config"),
    xdgCache: join(scratch, "xdg-cache"),
    bunCache: join(scratch, "bun-cache"),
    temporary: join(scratch, "tmp"),
  };
  for (const directory of Object.values(directories)) {
    yield* ensureDirectory(directory);
  }
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(inherited)) {
    if (value !== undefined && KEPT.has(name.toUpperCase())) {
      environment[name] = value;
    }
  }
  return {
    ...environment,
    HOME: directories.home,
    USERPROFILE: directories.home,
    APPDATA: directories.config,
    LOCALAPPDATA: directories.xdgCache,
    XDG_CONFIG_HOME: directories.config,
    XDG_CACHE_HOME: directories.xdgCache,
    BUN_INSTALL_CACHE_DIR: directories.bunCache,
    TMPDIR: directories.temporary,
    TEMP: directories.temporary,
    TMP: directories.temporary,
    // Git for Windows ships a system setting that rewrites line endings.
    GIT_CONFIG_NOSYSTEM: "1",
  };
}

function stop(pid: number, platform: string): void {
  try {
    process.kill(platform === "win32" ? pid : -pid, "SIGTERM");
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    // macOS answers EPERM for a group whose only member has already exited.
    if (code !== "ESRCH" && !(platform === "darwin" && code === "EPERM")) {
      throw error;
    }
  }
}

/**
 * Run one program to its end, and past a halt to its close: what follows reads
 * or removes the files it writes. The program starts no other, so stopping it
 * stops everything. An `ExecError` prints its environment, proxy credentials
 * included, so the failure is described here instead.
 */
function run(
  executable: string,
  args: string[],
  cwd: string,
  environment: Record<string, string>,
  platform: string,
): Operation<void> {
  return scoped(function* () {
    console.log(`Claude preparation: ${executable} ${args.join(" ")}`);
    // `exec()` would split a path that holds a space.
    const child = yield* ProcessApi.operations.exec(executable, {
      arguments: args,
      cwd,
      env: environment,
    });
    let open = true;
    yield* ensure(function* () {
      if (open) {
        stop(child.pid, platform);
        yield* child.join();
      }
    });
    let status: ExitStatus;
    try {
      status = yield* child.join();
    } catch (error) {
      open = false;
      throw new Error(`${executable} did not start: ${why(error)}`, { cause: error });
    }
    open = false;
    if (status.code !== 0) {
      const outcome = status.signal ? `was stopped by ${status.signal}` : `exited ${status.code}`;
      throw new Error(`${executable} ${args.join(" ")} ${outcome}`);
    }
  });
}

/** Do `work`, then hold each lock to the bytes it had, however the work ended. */
function* keepingLocks(
  step: string,
  source: string,
  locks: ReadonlyMap<string, Uint8Array>,
  work: Operation<void>,
): Operation<void> {
  let failure: unknown;
  try {
    yield* work;
  } catch (error) {
    failure = error;
  }
  const damage: string[] = [];
  for (const [name, original] of locks) {
    try {
      if (!(yield* until(readFile(join(source, name)))).equals(original)) {
        damage.push(`${name} changed during the ${step}`);
      }
    } catch (error) {
      damage.push(`${name} cannot be read after the ${step}: ${why(error)}`);
    }
  }
  if (damage.length > 0) {
    const first = failure === undefined ? [] : [why(failure)];
    throw new Error([...first, ...damage].join("\n"), { cause: failure });
  }
  if (failure !== undefined) {
    throw failure;
  }
}

function checkPinned(text: string, pinned: PinnedPackages): void {
  const { packages } = DerivedLock.parse(parseBunLockText(text));
  for (const [name, pin] of Object.entries(pinned)) {
    const [identity, , , integrity] = RegistryPackage.parse(packages[name]);
    const expected = `${name}@${pin.version}`;
    if (identity !== expected || integrity !== pin.integrity) {
      throw new Error(
        `derived ${BUN_LOCK} ${name}: expected ${expected} ${pin.integrity}, ` +
          `actual ${identity} ${integrity}`,
      );
    }
  }
}

/** Git, tar and this Bun, each in an environment that belongs to the preparation. */
export function bunClaudeTools(host: BunHost): UseClaudeTools {
  return function* (scratch, recipe) {
    const environment = yield* privateEnvironment(scratch, host.environment);
    const locks = new Map<string, Uint8Array>();
    const launch = (cwd: string, executable: string, args: string[]): Operation<void> =>
      run(executable, args, cwd, environment, host.platform);

    function* retain(source: string, name: string): Operation<Uint8Array> {
      const bytes = yield* until(readFile(join(source, name)));
      locks.set(name, bytes);
      return bytes;
    }

    function* download(source: string): Operation<void> {
      try {
        yield* launch(source, host.executable, INSTALL);
      } catch (error) {
        throw new Error(
          `${why(error)}. Every preparation starts from an empty package cache; ` +
            "if a download failed, run it again",
          { cause: error },
        );
      }
    }

    yield* launch(scratch, "git", ["--version"]);
    return {
      command(cwd, tool, args) {
        if (tool !== "tar" || host.platform !== "win32") {
          return launch(cwd, tool, args);
        }
        // Windows' own tar, which cannot make upstream's one link without a
        // privilege. Nothing compiles or packs what the link names.
        const link = `claude-agent-acp-${recipe.upstreamCommit}/CLAUDE.md`;
        const root = host.environment.SystemRoot ?? "C:\\Windows";
        return launch(cwd, `${root}\\System32\\tar.exe`, [`--exclude=${link}`, ...args]);
      },
      *install(source, pinned) {
        for (const name of ["node_modules", BUN_LOCK, "bun.lockb"]) {
          if (yield* exists(join(source, name))) {
            throw new Error(`${name} exists before the install; upstream's source carries none`);
          }
        }
        yield* retain(source, PACKAGE_LOCK);
        yield* keepingLocks("derivation", source, locks, launch(source, host.executable, MIGRATE));
        const derived = yield* retain(source, BUN_LOCK);
        verifyHash(`derived ${BUN_LOCK}`, derived, host.lockSha256);
        checkPinned(new TextDecoder().decode(derived), pinned);
        console.log(`Claude preparation: derived ${BUN_LOCK} SHA-256 ${sha256(derived)}`);
        yield* keepingLocks("install", source, locks, download(source));
      },
      compile: (source, args) =>
        keepingLocks(
          "compilation",
          source,
          locks,
          launch(source, host.executable, ["--no-install", ...args]),
        ),
    };
  };
}

export interface BunPreparation {
  readonly root: URL;
  readonly args: readonly string[];
  /** The version of the Bun running this, when Bun is. */
  readonly bun: string | undefined;
  readonly useTools: UseClaudeTools;
}

export function prepareClaudeWithBun({
  root,
  args,
  bun,
  useTools,
}: BunPreparation): Operation<void> {
  return scoped(function* () {
    const [flag, ...rest] = args;
    if ((flag !== undefined && flag !== "--compare") || rest.length > 0) {
      throw new Error(USAGE);
    }
    if (bun !== BUN_VERSION) {
      throw new Error(
        `this preparation runs under Bun ${BUN_VERSION}, not ${bun ?? "another runtime"}`,
      );
    }
    const { expected } = ClaudeRecipe.parse(
      JSON.parse(yield* readTextFile(new URL(CLAUDE_RECIPE, root))),
    );
    const module = new URL(CLAUDE_OUTPUT, root);
    let built = module;
    let supplied: Uint8Array | undefined;
    if (flag === "--compare") {
      if (!(yield* exists(module))) {
        throw new Error(`${CLAUDE_OUTPUT} is absent; --compare needs the module Deno prepared`);
      }
      supplied = yield* until(readFile(module));
      verifyHash(CLAUDE_OUTPUT, supplied, expected.moduleSha256);
      const scratch = yield* useTempDirectory("xmd-claude-compare-");
      built = pathToFileURL(join(scratch, "claude-snapshot.ts"));
    }

    yield* prepareClaude(root, built, useTools);

    const bytes = yield* until(readFile(built));
    if (supplied !== undefined && !bytes.equals(supplied)) {
      throw new Error(`the rebuilt module differs from ${CLAUDE_OUTPUT}`);
    }
    console.log(
      [
        `host:    ${process.platform} ${process.arch}, Bun ${bun}`,
        `archive: ${expected.byteLength} bytes, SHA-256 ${expected.sha256}`,
        `depends: ${expected.dependencies.byteLength} bytes, SHA-256 ${expected.dependencies.sha256}`,
        `module:  ${bytes.length} bytes, SHA-256 ${sha256(bytes)}`,
        supplied === undefined ? `wrote ${CLAUDE_OUTPUT}` : `identical to ${CLAUDE_OUTPUT}`,
      ].join("\n"),
    );
  });
}

if (import.meta.main) {
  main((args) =>
    prepareClaudeWithBun({
      root: new URL("../", import.meta.url),
      args,
      bun: process.versions.bun,
      useTools: bunClaudeTools({
        executable: process.execPath,
        platform: process.platform,
        environment: process.env,
        lockSha256: DERIVED_LOCK_SHA256,
      }),
    }),
  );
}
