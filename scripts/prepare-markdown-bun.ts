/**
 * Prepare or check Core's Markdown module with Bun and the pinned Rust toolchain.
 *
 * Usage:
 *   bun --no-install scripts/prepare-markdown-bun.ts [--verify | --compare]
 *
 * This runs in a separate checkout that `scripts/setup-bun-deps.ts` installed:
 * `ci.yml`'s `standalone-bun` rows, or a disposable reproduction of one. `deno
 * task setup` prepares every other checkout. Without a flag it rebuilds the
 * generated module and writes it there. `--verify` holds the module already there
 * to the recipe and starts no program. `--compare` does that, then rebuilds in
 * scratch and refuses any difference. Neither flag writes to that module.
 *
 * The build is the one `deno task deps` runs. No mode installs a workspace
 * dependency or records that a checkout is prepared.
 */

import { exists } from "@effectionx/fs";
import { ProcessApi } from "@effectionx/process";
import { ensure, main, scoped, sleep, until } from "effection";
import type { Operation } from "effection";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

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

/** What stopping a program needs from the operating system. */
export interface ProcessHost {
  readonly platform: string;
  kill(pid: number, signal: "SIGTERM" | 0): unknown;
}

export interface BunMarkdown {
  readonly root: URL;
  readonly args: readonly string[];
  /** The version of the Bun running this, when Bun is. */
  readonly bun: string | undefined;
  readonly host: ProcessHost;
}

/** Signal a process group. False once no process is left in it. */
function signalGroup(host: ProcessHost, group: number, signal: "SIGTERM" | 0): boolean {
  try {
    host.kill(-group, signal);
    return true;
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "ESRCH") {
      return false;
    }
    // macOS answers EPERM while the members left have exited and none is reaped.
    if (host.platform === "darwin" && code === "EPERM") {
      return true;
    }
    throw error;
  }
}

/**
 * Hold each program's scope open until nothing it started can still write.
 *
 * On its own the process adapter stops waiting when a program's streams end, which
 * a program can do long before it exits. Cargo also runs compilers, so its own end
 * is not theirs. The adapter starts every POSIX program in a group of its own: that
 * group is told to stop, the program is joined, and the group is empty before the
 * scope, and then the build target, goes away.
 *
 * Windows has no such group. The program is left to finish there, and the adapter
 * keeps the rest of its tree.
 */
function settlePrograms(host: ProcessHost): Operation<void> {
  return ProcessApi.around({
    *exec([command, options], next) {
      let group: number | undefined;
      // Registered before the program, so it runs after the adapter's own teardown.
      yield* ensure(function* () {
        while (group !== undefined && signalGroup(host, group, 0)) {
          yield* sleep(10);
        }
      });
      const child = yield* next(command, options);
      if (host.platform !== "win32") {
        // Absent when the program did not start.
        group = child.pid;
      }
      let open = true;
      yield* ensure(function* () {
        if (!open) {
          return;
        }
        let refused: unknown;
        try {
          if (group !== undefined) {
            signalGroup(host, group, "SIGTERM");
          }
        } catch (error) {
          refused = error;
        }
        yield* close();
        if (refused !== undefined) {
          throw refused;
        }
      });
      function* close(): Operation<void> {
        try {
          yield* child.join();
        } catch {
          // It never started. `join` and `expect` report that to whoever waits on them.
        }
        open = false;
      }
      return {
        ...child,
        *join() {
          yield* close();
          return yield* child.join();
        },
        *expect() {
          yield* close();
          return yield* child.expect();
        },
      };
    },
  });
}

export function prepareMarkdownWithBun({ root, args, bun, host }: BunMarkdown): Operation<void> {
  return scoped(function* () {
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
          `host:   ${process.platform} ${process.arch}, Bun ${bun}`,
          `WASM:   ${wasm.length} bytes, SHA-256 ${sha256(wasm)}`,
          `module: ${bytes.length} bytes, SHA-256 ${sha256(bytes)}`,
          `${outcome} ${MARKDOWN_BOUNDARY_OUTPUT}`,
        ].join("\n"),
      );
    };

    yield* settlePrograms(host);

    if (flag === undefined) {
      yield* prepareMarkdownBoundary(root, output);
      report("wrote", yield* until(readFile(output)));
      return;
    }

    if (!(yield* exists(output))) {
      throw new Error(`${MARKDOWN_BOUNDARY_OUTPUT} is absent; ${flag} needs a prepared module`);
    }
    const supplied = yield* until(readFile(output));
    report("verified", supplied);
    if (flag === "--compare") {
      const scratch = yield* useTempDirectory("xmd-markdown-compare-");
      const built = pathToFileURL(join(scratch, "markdown-boundary.ts"));
      yield* prepareMarkdownBoundary(root, built);
      const bytes = yield* until(readFile(built));
      if (!bytes.equals(supplied)) {
        throw new Error(`the rebuilt module differs from ${MARKDOWN_BOUNDARY_OUTPUT}`);
      }
      report("rebuilt a module identical to", bytes);
    }
  });
}

if (import.meta.main) {
  main((args) =>
    prepareMarkdownWithBun({
      root: new URL("../", import.meta.url),
      args,
      bun: process.versions.bun,
      host: process,
    }),
  );
}
