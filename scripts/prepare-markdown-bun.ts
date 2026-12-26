/**
 * Prepare or check Core's Markdown module with Bun and the pinned Rust toolchain.
 *
 * Usage:
 *   bun --no-install scripts/prepare-markdown-bun.ts [--verify | --compare]
 *
 * This is a low-level native producer probe for separate Bun checkouts
 * (`ci.yml`'s `standalone-bun` rows or a disposable reproduction), and is also
 * invoked by `scripts/setup-bun.ts`. `deno task setup` prepares contributor
 * worktrees. Without a flag it rebuilds the generated module and writes it
 * there. `--verify` holds the module already there to the recipe and starts no
 * program. `--compare` does that, then rebuilds in scratch and refuses any
 * difference. Neither flag writes to that module.
 *
 * The build is the one `deno task deps` runs. No mode installs a workspace
 * dependency or records that a checkout is prepared.
 */

import { exists } from "@effectionx/fs";
import { main, until } from "effection";
import type { Operation } from "effection";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { bunProcessHost, reported, runProgram } from "./lib/bun-producer-process.ts";
import type { BunProcessHost } from "./lib/bun-producer-process.ts";
import { sha256 } from "./lib/claude-snapshot-module.ts";
import {
  prepareMarkdownBoundary,
  readMarkdownRecipe,
  verifyMarkdownModule,
} from "./lib/prepare-markdown-boundary.ts";
import { MARKDOWN_BOUNDARY_OUTPUT } from "./lib/prepared.ts";
import { useTempDirectory } from "./lib/temp-directory.ts";

const BUN_VERSION = "1.5.0";

const USAGE = "usage: bun --no-install scripts/prepare-markdown-bun.ts [--verify | --compare]";

/** Five-minute limit matching the native CI Markdown check bound. */
export const MARKDOWN_TIME_LIMIT = 5 * 60_000;

export type ProcessHost = BunProcessHost;

export interface BunMarkdown {
  readonly root: URL;
  readonly args: readonly string[];
  /** The version of the Bun running this, when Bun is. */
  readonly bun: string | undefined;
  readonly host?: ProcessHost;
  readonly limit?: number;
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stringEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(environment).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value]],
    ),
  );
}

export function prepareMarkdownWithBun({
  root,
  args,
  bun,
  host = bunProcessHost(),
  limit = MARKDOWN_TIME_LIMIT,
}: BunMarkdown): Operation<void> {
  return reported(function* (failures) {
    const [flag, ...rest] = args;
    if (![undefined, "--verify", "--compare"].includes(flag) || rest.length > 0) {
      throw new Error(USAGE);
    }
    if (bun !== BUN_VERSION) {
      throw new Error(
        `this preparation runs under Bun ${BUN_VERSION}, not ${bun ?? "another runtime"}`,
      );
    }
    const recipe = yield* readMarkdownRecipe(root);
    const output = new URL(MARKDOWN_BOUNDARY_OUTPUT, root);
    const report = (outcome: string, bytes: Uint8Array): void => {
      const wasm = verifyMarkdownModule(MARKDOWN_BOUNDARY_OUTPUT, bytes, recipe);
      console.log(
        [
          `host:   ${host.platform} ${host.arch}, Bun ${bun}`,
          `WASM:   ${wasm.length} bytes, SHA-256 ${sha256(wasm)}`,
          `module: ${bytes.length} bytes, SHA-256 ${sha256(bytes)}`,
          `${outcome} ${MARKDOWN_BOUNDARY_OUTPUT}`,
        ].join("\n"),
      );
    };

    const environment = stringEnvironment(host.environment);
    const ownedHost: BunProcessHost = {
      ...host,
      abandon: (message) =>
        host.abandon(failures.length > 0 ? [...failures.map(why), message].join("\n") : message),
    };
    const buildOptions = (scratch?: string) => ({
      cargoHome: host.environment.CARGO_HOME,
      tempDir: host.environment.TMPDIR,
      runRustup: ({
        args: rustupArgs,
        cwd,
        targetDir,
      }: {
        args: readonly string[];
        cwd: string;
        targetDir?: string;
      }) =>
        runProgram(ownedHost, targetDir ?? scratch, {
          executable: "rustup",
          args: rustupArgs,
          cwd,
          environment,
          label: "Markdown preparation",
        }),
    });

    if (flag === undefined) {
      yield* prepareMarkdownBoundary(root, output, buildOptions());
      report("wrote", yield* until(readFile(output)));
      return;
    }

    if (!(yield* exists(output))) {
      throw new Error(`${MARKDOWN_BOUNDARY_OUTPUT} is absent; ${flag} needs a prepared module`);
    }
    const supplied = yield* until(readFile(output));
    report("verified", supplied);
    if (flag === "--compare") {
      const scratch = yield* useTempDirectory(
        "xmd-markdown-compare-",
        host.environment.TMPDIR === undefined ? {} : { dir: host.environment.TMPDIR },
      );
      const built = pathToFileURL(join(scratch, "markdown-boundary.ts"));
      yield* prepareMarkdownBoundary(root, built, buildOptions(scratch));
      const bytes = yield* until(readFile(built));
      if (!bytes.equals(supplied)) {
        throw new Error(`the rebuilt module differs from ${MARKDOWN_BOUNDARY_OUTPUT}`);
      }
      report("rebuilt a module identical to", bytes);
    }
  }, limit);
}

if (import.meta.main) {
  main((args) =>
    prepareMarkdownWithBun({
      root: new URL("../", import.meta.url),
      args,
      bun: process.versions.bun,
      host: bunProcessHost(),
    }),
  );
}
