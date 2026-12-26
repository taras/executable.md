import { usePosixSidekickTransport } from "./sidekick-acp/posix.ts";
/**
 * Compiled-binary entrypoint — what `deno task build` compiles.
 *
 * The binary carries its own entry module, so it relaunches itself with no
 * script path: the executable *is* the command.
 */

import { action, createSignal, main, run, spawn, withResolvers } from "effection";
import { isReplSubmit, runReplSubmit } from "./sidekick-acp/submit.ts";
import process from "node:process";
import { API, useHostFiles } from "@executablemd/runtime";
import { compileDataUri } from "@executablemd/core";
import { runXmd, XMD_VERSION } from "./cli.ts";
import { useDenoComponentModuleLoader } from "@executablemd/core/host/deno";
import { useCompiledRepl } from "./compiled-repl.ts";
import { readInputStream } from "./standard-input.ts";
import { importPluginModule } from "./host-plugin-modules.ts";
import { compiledUpgradeAssembly } from "./compiled-upgrade.ts";
import { useMachineSessions } from "./session-coordinator.ts";
import { denoRunRepositories, selectReplEntryHost } from "./deno-repositories.ts";
import { BundledRunPlugin, RunTerminal } from "./run-profile.ts";
import { useCompiledReplTerminal } from "./compiled-repl-terminal.ts";
import { nodeInputStream } from "./repl/terminal-host.ts";
import { isCredentialHelperMode, runCredentialHelper } from "@executablemd/git/credential-helper";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import type { PromptUsageHost } from "@executablemd/acp";
import { useCompiledService } from "./compiled-service.ts";

/**
 * What this host is, stated rather than inferred.
 *
 * The binary carries its own entry module, so the executable *is* the command
 * and the helper mode is one of the things it can be asked to be.
 */
const HELPER: HelperAssembly = {
  runtime: "compiled",
  platform: process.platform === "win32" ? "windows" : "unix",
  execPath: process.execPath,
};

/**
 * What `xmd upgrade` may do here, from what this process can observe.
 *
 * `process.execPath` is the spelling this binary was invoked as, and it is the
 * exact file an upgrade replaces — never a resolved one. A compiled binary
 * reached through a symbolic link reports the link, and the command refuses it
 * rather than following it to choose what to overwrite.
 */
const UPGRADE = compiledUpgradeAssembly({
  executablePath: process.execPath,
  platform: process.platform,
  architecture: process.arch,
  currentVersion: XMD_VERSION,
});

/**
 * What this host states about its own build for the Prompt usage its turns
 * retain. The version is this build's own; a digest or source revision this
 * process has not measured is left unknown rather than guessed.
 */
const USAGE: PromptUsageHost = { host: "compiled", xmd: { version: XMD_VERSION } };

// Before anything public is parsed, and absent from every public surface.
const COMMAND = [process.execPath];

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
        yield* useCompiledRepl(COMMAND, false);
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
} else if (isCredentialHelperMode(process.argv.slice(2))) {
  await main(() => runCredentialHelper(process.argv.slice(2)));
} else {
  await main(function* (args) {
    yield* usePosixSidekickTransport(process.platform);
    yield* useDenoComponentModuleLoader();
    // The base providers for this host. `at: "min"` puts them beneath ordinary
    // middleware, so middleware installed later can wrap either one.
    yield* API.Env.around(
      {
        *command([xmdArgs = []]) {
          return [...COMMAND, ...xmdArgs];
        },

        *compile([source, options]) {
          return yield* compileDataUri(source, options);
        },
      },
      { at: "min" },
    );
    // Document filesystem access resolves in the caller's own filesystem here.
    // It is installed explicitly, and at the same depth, because `API.Files` has
    // no host default: a run with no provider must fail rather than reach the
    // host by accident.
    yield* useHostFiles();
    // Machine-wide agent sessions: who owns one, how it was constructed, which
    // build it belongs to, and which adapters this host has proven for native
    // launch and for ACP attachment. Only a host with a kernel-released
    // advisory lock, durable record replacement and real executable observation
    // can offer them, and passing them here is what lets an advertised session
    // be acted on at all — a host that offers none refuses rather than risking
    // two owners of one conversation.
    // Helper mode does not receive this: it is not the public CLI.
    // The ordinary repository provider, on the same terms the Deno entrypoint
    // installs it: the binary is Deno, and the helper assembly it hands over is
    // the one that names this executable rather than a module path.
    // The bundled Plugin this host runs with: the configured native variant,
    // selected before any command is dispatched. The shared command path reads
    // the value and imports no adapter, and an ordinary execution installs it
    // in its own scope.
    yield* BundledRunPlugin.set(denoRunRepositories(HELPER));
    // One run can ask more than one question, and the stream Deno offers over
    // its own standard input cannot be read again once a reader let it go.
    yield* RunTerminal.set((output) =>
      useCompiledReplTerminal(() => nodeInputStream(process.stdin), output),
    );
    yield* runXmd(
      args,
      useCompiledService,
      UPGRADE,
      (options) => readInputStream(process.stdin, options),
      importPluginModule,
      { ...useMachineSessions(), usage: USAGE },
      // What this host selects for a REPL command, and what it installs for
      // one. The selection is the capability an entry runs with — its
      // checkouts, its local Git, its publications and its issues; Node and Bun
      // supply neither half.
      {
        select: () => selectReplEntryHost(HELPER),
        install: () => useCompiledRepl(COMMAND),
      },
    );
  });
}
