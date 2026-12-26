import { usePosixSidekickTransport } from "./sidekick-acp/posix.ts";
/**
 * Deno source entrypoint.
 *
 * `deno run` needs the module path and its permissions restated to launch a
 * second copy of this CLI, so the invocation is rebuilt from this module's
 * own URL rather than from `process.argv`, which reflects only how this
 * process happened to be started.
 */

import { action, createSignal, main, run, spawn, withResolvers } from "effection";
import { isReplSubmit, runReplSubmit } from "./sidekick-acp/submit.ts";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { API, useHostFiles } from "@executablemd/runtime";
import { compileDataUri } from "@executablemd/core";
import { runXmd, XMD_VERSION } from "./cli.ts";
import { useDenoComponentModuleLoader } from "@executablemd/core/host/deno";
import { useDenoRepl } from "./deno-repl.ts";
import { readInputStream } from "./standard-input.ts";
import { importPluginModule } from "./host-plugin-modules.ts";
import type { UpgradeAssembly } from "./upgrade.ts";
import { useMachineSessions } from "./session-coordinator.ts";
import { denoRunRepositories, selectReplEntryHost } from "./deno-repositories.ts";
import { BundledRunPlugin, RunTerminal } from "./run-profile.ts";
import { useDenoReplTerminal } from "./deno-repl-terminal.ts";
import { nodeInputStream } from "./repl/terminal-host.ts";
import { isCredentialHelperMode, runCredentialHelper } from "@executablemd/git/credential-helper";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import type { PromptUsageHost } from "@executablemd/acp";
import { useDenoService } from "./deno-service.ts";

const ENTRYPOINT = fileURLToPath(import.meta.url);

/**
 * What this host is, stated rather than inferred.
 *
 * Running from source the executable is Deno, so the helper's module has to be
 * named to it. The platform is read here, at the entrypoint, because that is
 * where the program that is running knows what it is standing on.
 */
const HELPER: HelperAssembly = {
  runtime: "source",
  platform: process.platform === "win32" ? "windows" : "unix",
  execPath: process.execPath,
  modulePath: fileURLToPath(new URL("./credential-helper-entry.ts", import.meta.url)),
  launcherEnvironment: Object.fromEntries(
    ["HOME", "DENO_DIR", "XDG_CACHE_HOME", "PATH"]
      .map((name) => [name, process.env[name]])
      .filter(([, value]) => value !== undefined && value !== ""),
  ) as Record<string, string>,
};

/**
 * What `xmd upgrade` may do here: read what this is, and say so.
 *
 * One refusal covers both readings, because this entrypoint cannot honestly
 * tell them apart. `deno run jsr:@executablemd/cli` and a repository checkout
 * both arrive here as the same module under the same executable, so the answer
 * names both remedies rather than inventing a provenance to choose between
 * them.
 */
const UPGRADE: UpgradeAssembly = {
  provenance: "deno-source",
  currentVersion: XMD_VERSION,
  executablePath: process.execPath,
  platform: process.platform,
  architecture: process.arch,
};

/**
 * What this host states about its own build for the Prompt usage its turns
 * retain. The version is this build's own; a digest or source revision this
 * process has not measured is left unknown rather than guessed.
 */
const USAGE: PromptUsageHost = { host: "deno-source", xmd: { version: XMD_VERSION } };

const INTERNAL_COMMAND = [process.execPath, "run", "--allow-all", ENTRYPOINT];
function launcherEvidence(): string | undefined {
  try {
    const profile = process.env["XMD_REPL_DENO_PROFILE"];
    const launcher = process.env["XMD_REPL_LAUNCHER"];
    if (profile !== undefined) {
      delete process.env["XMD_REPL_DENO_PROFILE"];
    }
    if (launcher !== undefined) {
      delete process.env["XMD_REPL_LAUNCHER"];
    }
    if (profile === "repository-task") {
      return "repository-task";
    }
    if (profile !== "allow-all" || launcher === undefined || !isAbsolute(launcher)) {
      return undefined;
    }
    return launcher;
  } catch {
    return undefined;
  }
}

const LAUNCHER = launcherEvidence();

// The internal helper mode runs before anything public is parsed. It is not a
// command: it appears in no help and in no public grammar, and a caller who did
// not select it gets the ordinary command line unchanged.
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
        yield* useDenoRepl();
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
          return [...INTERNAL_COMMAND, ...xmdArgs];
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
    // The ordinary repository provider: managed checkouts under
    // `~/.xmd/repositories`, the ambient repository this command was run in,
    // and the two GitHub configurations this deployment authorizes. It is
    // parameterized by the credential-helper assembly, because the program that
    // is running is what knows how to re-invoke itself as one.
    // The bundled Plugin this host runs with: the configured native variant,
    // selected before any command is dispatched. The shared command path reads
    // the value and imports no adapter, and an ordinary execution installs it
    // in its own scope.
    yield* BundledRunPlugin.set(denoRunRepositories(HELPER));
    // One run can ask more than one question, and the stream Deno offers over
    // its own standard input cannot be read again once a reader let it go.
    yield* RunTerminal.set((output) =>
      useDenoReplTerminal(() => nodeInputStream(process.stdin), output),
    );
    yield* runXmd(
      args,
      useDenoService,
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
        install: () => useDenoRepl(ENTRYPOINT, LAUNCHER),
      },
    );
  });
}
