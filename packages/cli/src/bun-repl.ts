import { useNodeReplProjectAccess } from "./node-repl-project-access.ts";
import { useNodeReplAssetImport } from "./node-repl-asset-import.ts";
import { useNodeReplPrivateFile } from "./node-repl-private-file.ts";
/**
 * The REPL's host on Bun.
 *
 * Named for its runtime because every answer here is one only the running
 * process can give: the platform and home directory it is standing on, a random
 * identifier, and the two filesystem operations `@effectionx/fs` does not offer.
 * Nothing registers it — `bun-host.ts` installs it when `xmd repl` is the
 * command that was selected.
 */

import { installTodoSource } from "./node-todo-source.ts";
import { randomBytes } from "node:crypto";
import { appendFile, open } from "node:fs/promises";
import { homedir } from "node:os";
import { sep } from "node:path";
import process from "node:process";
import type { Operation } from "effection";
import { installReplHost, platformDataRoot, replHostFacts } from "./repl-assembly.ts";
import { readSourceCheckout, requiredRuntimeDirectory } from "./node-repl-build.ts";
import { XMD_VERSION } from "./cli.ts";
import { ReplEntryHost } from "./repl-entry-installation.ts";
import { useBunReplTerminal } from "./bun-repl-terminal.ts";
import { useNodeReplClipboard } from "./node-repl-clipboard.ts";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import { nativeReplEntry } from "./deno-repositories.ts";
import { DEFAULT_REPOSITORY_ROOT } from "./run-repositories.ts";
import { bunManagedGitLockOpener } from "@executablemd/runtime/bun-managed-git-lock";

export function* useBunRepl(
  command: readonly string[],
  {
    interactive = true,
    binary,
    helper,
  }: { interactive?: boolean; binary?: string; helper: HelperAssembly },
): Operation<void> {
  yield* ReplEntryHost.set(
    nativeReplEntry(helper, DEFAULT_REPOSITORY_ROOT, bunManagedGitLockOpener),
  );
  yield* useNodeReplAssetImport();
  yield* useNodeReplProjectAccess();
  yield* useNodeReplPrivateFile();
  yield* installTodoSource();
  const checkout =
    interactive && binary === undefined ? yield* readSourceCheckout(command.at(-1)) : undefined;
  const directory = requiredRuntimeDirectory(command.slice(1, -1), process.cwd());
  const reopen = { command, directory };
  yield* installReplHost({
    reopen,
    dataRoot: () => platformDataRoot(process.platform, homedir(), process.env, sep),
    // What this process is, stated here because this is where it is known.
    // A reply reads these as the host's own facts; nothing downstream sniffs
    // for a runtime global to work them out again.
    environment: () =>
      replHostFacts({
        runtime:
          binary === undefined
            ? `bun ${process.versions.bun ?? "unknown"}`
            : `a compiled binary built with bun ${process.versions.bun ?? "unknown"}`,
        version: XMD_VERSION,
        launch: reopen,
        checkout,
        binary,
        platform: process.platform,
        architecture: process.arch,
      }),
    // Sixteen random bytes as hex: URL-safe, opaque, and not derived from a
    // path, a clock or a counter, none of which a location should leak.
    identify: () => randomBytes(16).toString("hex"),
    createExclusive: (path, mode) => open(path, "wx", mode).then((handle) => handle.close()),
    appendRecord: (path, record) => appendFile(path, record),
  });
  yield* useBunReplTerminal();
  yield* useNodeReplClipboard();
}
