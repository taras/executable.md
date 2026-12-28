/**
 * What `xmd` runs as on Bun, from source or from a standalone executable.
 *
 * `bun.ts` and `bun-compiled.ts` differ only in what a copy is and how it is
 * launched again, so each states those facts and everything else is here.
 */

import { action, createSignal, main, run, spawn, withResolvers } from "effection";
import { usePosixSidekickTransport } from "./sidekick-acp/posix.ts";
import { isReplSubmit, runReplSubmit } from "./sidekick-acp/submit.ts";
import process from "node:process";
import { carriedProgram, isCarriedAdapterMode } from "@executablemd/acp/embedded-adapters";
import type { CarriedProgram } from "@executablemd/acp/embedded-adapters";
import { API, useHostFiles } from "@executablemd/runtime";
import { compileTempFile } from "@executablemd/core";
import { runXmd } from "./cli.ts";
import { useBunComponentModuleLoader } from "@executablemd/core/host/bun";
import { useBunRepl } from "./bun-repl.ts";
import { useBunReplTerminal } from "./bun-repl-terminal.ts";
import { RunTerminal } from "./run-profile.ts";
import { readInputStream } from "./standard-input.ts";
import { importPluginModule } from "./host-plugin-modules.ts";
import type { UpgradeAssembly } from "./upgrade.ts";
import { useBunMachineSessions } from "./session-coordinator.ts";
import { installBunEvalModules } from "./bun-eval-modules.ts";
import { useBunService } from "./bun-service.ts";

/** Every carried program, each evaluated only when it is asked for. */
export type CarriedModules = Readonly<Record<CarriedProgram, () => Promise<unknown>>>;

/** The facts only a Bun entrypoint can state about the copy that is running. */
export interface BunHost {
  /** The complete invocation that launches this copy again, without arguments. */
  readonly command: readonly string[];
  /** The standalone executable, when this copy is one. */
  readonly binary?: string;
  /** Evaluate a carried adapter's program, from a copy that holds them as modules. */
  readonly carried?: CarriedModules;
  readonly upgrade: UpgradeAssembly;
}

/**
 * Be one of the carried programs, on this process's own standard streams. It sees no
 * arguments, as under `node <entry>`, and nothing of `xmd` is running beside it.
 */
async function runCarried(carried: CarriedModules): Promise<void> {
  let program: CarriedProgram;
  try {
    program = carriedProgram(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }
  process.argv = process.argv.slice(0, 2);
  await carried[program]();
}

export async function runBunHost(host: BunHost): Promise<void> {
  if (host.carried !== undefined && isCarriedAdapterMode(process.argv.slice(2))) {
    await runCarried(host.carried);
  } else if (isReplSubmit(process.argv.slice(2))) {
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
          yield* useBunRepl(host.command, { interactive: false });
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
      yield* useBunComponentModuleLoader();
      installBunEvalModules();
      // The base providers for this host. `at: "min"` puts them beneath ordinary
      // middleware, so middleware installed later can wrap either one.
      yield* API.Env.around(
        {
          *command([xmdArgs = []]) {
            return [...host.command, ...xmdArgs];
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
      // Machine-wide agent sessions, owned through the kernel's own lock in the
      // namespace the Deno hosts use. Where this Bun has no such lock the same
      // names stay advertised with none of the answers, so every advertised
      // operation refuses before provider work.
      yield* RunTerminal.set(useBunReplTerminal);
      yield* runXmd(
        args,
        useBunService,
        host.upgrade,
        (options) => readInputStream(process.stdin, options),
        importPluginModule,
        {
          ...useBunMachineSessions(),
          ...(host.carried === undefined ? {} : { adapterRelaunch: host.command }),
        },
        { install: () => useBunRepl(host.command, { binary: host.binary }) },
      );
    });
  }
}
