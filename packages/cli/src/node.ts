import { usePosixSidekickTransport } from "./sidekick-acp/posix.ts";
/**
 * Node source and npm-package entrypoint.
 *
 * This is the module the published `xmd` bin runs, so the invocation it
 * hands back names this file. `execArgv` carries across the relaunch —
 * a loader the parent needs, the child needs too — except `--inspect`,
 * which would make the worker exit immediately on the debug port the
 * parent already holds.
 *
 * Node's tsx loader rejects `data:` URI imports, so eval blocks compile
 * through temporary files here.
 */

import { action, createSignal, main, run, spawn, withResolvers } from "effection";
import { isReplSubmit, runReplSubmit } from "./sidekick-acp/submit.ts";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { API, useHostFiles } from "@executablemd/runtime";
import { compileTempFile } from "@executablemd/core";
import { runXmd, XMD_VERSION } from "./cli.ts";
import { useNodeComponentModuleLoader } from "@executablemd/core/host/node";
import { useNodeRepl } from "./node-repl.ts";
import { useNodeReplTerminal } from "./node-repl-terminal.ts";
import { RunTerminal } from "./run-profile.ts";
import { readInputStream } from "./standard-input.ts";
import { importPluginModule } from "./host-plugin-modules.ts";
import type { UpgradeAssembly } from "./upgrade.ts";
import { unassembledMachineSessions } from "./session-coordinator.ts";
import { useNodeService } from "./node-service.ts";

const ENTRYPOINT = fileURLToPath(import.meta.url);

/**
 * What `xmd upgrade` may do here: nothing but explain who owns this copy.
 *
 * This module is what the published `xmd` bin runs, so the files belong to npm
 * and replacing them behind npm's back would leave its record describing a
 * version that is no longer installed.
 */
const UPGRADE: UpgradeAssembly = {
  provenance: "npm-node",
  currentVersion: XMD_VERSION,
  executablePath: process.execPath,
  platform: process.platform,
  architecture: process.arch,
};

const COMMAND = [
  process.execPath,
  ...process.execArgv.filter((option) => !/^--inspect(?:-brk|-wait)?(?:=|$)/.test(option)),
  ENTRYPOINT,
];

if (isReplSubmit(process.argv.slice(2))) {
  try {
    process.exitCode = await run(function* () {
      const signals = createSignal<void, never>();
      const incoming = yield* signals;
      const interrupted = withResolvers<void>();
      yield* spawn(function* () {
        yield* incoming.next();
        interrupted.resolve();
      });
      const onInterrupt = () => signals.send();
      try {
        process.on("SIGINT", onInterrupt);
        yield* usePosixSidekickTransport(process.platform);
        yield* useNodeRepl(COMMAND, false);
        return yield* runReplSubmit(
          process.argv.slice(2),
          (options) => readInputStream(process.stdin, options),
          interrupted.operation,
          (record) =>
            action<void>((resolve, reject) => {
              process.stdout.write(`${JSON.stringify(record)}\n`, (error) => {
                if (error) {
                  reject(error);
                } else {
                  resolve();
                }
              });
              return () => {};
            }),
          (message) => console.error(message),
        );
      } finally {
        process.off("SIGINT", onInterrupt);
      }
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Direct submission failed.");
    process.exitCode = 1;
  }
} else {
  await main(function* (args) {
    yield* usePosixSidekickTransport(process.platform);
    yield* useNodeComponentModuleLoader();
    // The base providers for this host. `at: "min"` puts them beneath ordinary
    // middleware, so middleware installed later can wrap either one.
    yield* API.Env.around(
      {
        *command([xmdArgs = []]) {
          return [...COMMAND, ...xmdArgs];
        },

        *compile([source, options]) {
          return yield* compileTempFile(source, options);
        },
      },
      { at: "min" },
    );
    // Document filesystem access resolves in the caller's own filesystem here.
    // It is installed explicitly, and at the same depth, because `API.Files` has
    // no host default: a run with no provider must fail rather than reach the
    // host by accident.
    yield* useHostFiles();
    // The same advertised agents, and none of the answers an advertised session
    // needs. This runtime exposes no cross-process advisory lock, and V1 emulates
    // none — a pid, heartbeat or stale-file timeout calls a paused process dead
    // and admits two owners. It keeps no construction routes and observes no
    // build either. Advertising the same names is what makes the refusal say so:
    // every advertised operation stops before provider work, while ordinary ACP
    // work is unaffected.
    // The same thirteen repository components, and no provider that operates
    // any of them. This runtime has no kernel-released advisory lock to hold a
    // managed checkout with, so a Repository, Worktree, Git, Issue or PullRequest
    // operation reports an absent provider before a local or remote change could
    // happen. `xmd syntax` still describes one language everywhere.
    yield* RunTerminal.set(useNodeReplTerminal);
    yield* runXmd(
      args,
      useNodeService,
      UPGRADE,
      (options) => readInputStream(process.stdin, options),
      importPluginModule,
      unassembledMachineSessions(),
      // A terminal and a history, and no entry capability: this runtime names
      // no native adapter, so `<Issue>` in an entry reaches its ordinary
      // missing-provider refusal.
      { install: () => useNodeRepl(COMMAND) },
    );
  });
}
