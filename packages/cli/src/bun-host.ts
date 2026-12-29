/**
 * What `xmd` runs as on Bun, from source or from a standalone executable.
 *
 * `bun.ts` and `bun-compiled.ts` differ only in what a copy is and how it is
 * launched again, so each states those facts and everything else is here.
 */

import { action, createSignal, main, run, spawn, withResolvers } from "effection";
import type { Operation } from "effection";
import { usePosixSidekickTransport } from "./sidekick-acp/posix.ts";
import { isReplSubmit, runReplSubmit } from "./sidekick-acp/submit.ts";
import process from "node:process";
import { adapterBridgeProgram, isAdapterBridgeMode } from "@executablemd/acp/embedded-adapters";
import type {
  AdapterBridgeLaunch,
  AdapterBridges,
  AdapterBridgeTurns,
} from "@executablemd/acp/embedded-adapters";
import { API, useHostFiles } from "@executablemd/runtime";
import { compileTempFile } from "@executablemd/core";
import { runXmd } from "./cli.ts";
import { useBunComponentModuleLoader } from "@executablemd/core/host/bun";
import { useBunRepl } from "./bun-repl.ts";
import { useBunReplTerminal } from "./bun-repl-terminal.ts";
import { RunTerminal } from "./run-profile.ts";
import { readInputStream } from "./standard-input.ts";
import { importPluginModule } from "./host-plugin-modules.ts";
import type { PromptUsageHost } from "@executablemd/acp";
import type { UpgradeAssembly } from "./upgrade.ts";
import { useBunMachineSessions } from "./session-coordinator.ts";
import { installBunEvalModules } from "./bun-eval-modules.ts";
import { useBunService } from "./bun-service.ts";

/**
 * The ACP workers a copy serves itself, in place of a carried adapter archive.
 *
 * The build that puts a worker here is what knows which XMD release it is, so
 * the workers and that release are one value. A copy that states none runs every
 * carried adapter from its archive with `node`, which is what every host but the
 * standalone executable does.
 */
export interface AcpBridgeWorkers {
  /**
   * The build these workers belong to: the release, and what tells this program
   * from another build of that release carrying another worker.
   */
  readonly build: string;
  /**
   * Each provider this copy answers for itself, and the worker that answers.
   *
   * A worker is told what its own launch named it for. Nothing else states that,
   * so a worker a caller launched itself runs an ordinary session's preset.
   */
  readonly workers: Readonly<
    Partial<Record<string, (turns: AdapterBridgeTurns) => Operation<void>>>
  >;
}

/** The facts only a Bun entrypoint can state about the copy that is running. */
export interface BunHost {
  /** The complete invocation that launches this copy again, without arguments. */
  readonly command: readonly string[];
  /** The standalone executable, when this copy is one. */
  readonly binary?: string;
  /** The ACP workers this copy serves itself, from a copy that carries them. */
  readonly bridges?: AcpBridgeWorkers;
  /**
   * Where a turn this copy runs says its usage was produced.
   *
   * Stated by the entrypoint, because only it knows what this copy is. A copy
   * that states none reports no usage at all, which is what a source checkout
   * running under Bun does.
   */
  readonly usage?: PromptUsageHost;
  readonly upgrade: UpgradeAssembly;
}

/** What this copy states to the adapters about the workers it serves itself. */
function bridgesIn(host: BunHost): AdapterBridges | undefined {
  const bridges = host.bridges;
  if (bridges === undefined) {
    return undefined;
  }
  return {
    relaunch: host.command,
    builds: Object.fromEntries(
      Object.keys(bridges.workers).map((provider) => [provider, bridges.build]),
    ),
  };
}

/**
 * Be one of the ACP workers this copy carries, on its own standard streams.
 *
 * It sees no arguments, as the carried archive does under `node <entry>`, and
 * nothing of `xmd` is running beside it.
 */
async function runBridge(host: BunHost, bridges: AdapterBridges): Promise<void> {
  let launch: AdapterBridgeLaunch;
  try {
    launch = adapterBridgeProgram(process.argv.slice(2), bridges);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }
  const worker = host.bridges?.workers[launch.provider];
  if (worker === undefined) {
    console.error("an internal launch did not name a worker this build carries");
    process.exitCode = 1;
    return;
  }
  process.argv = process.argv.slice(0, 2);
  await main(() => worker(launch.turns));
}

export async function runBunHost(host: BunHost): Promise<void> {
  const bridges = bridgesIn(host);
  if (bridges !== undefined && isAdapterBridgeMode(process.argv.slice(2))) {
    await runBridge(host, bridges);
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
          ...(bridges === undefined ? {} : { adapterBridges: bridges }),
          ...(host.usage === undefined ? {} : { usage: host.usage }),
        },
        { install: () => useBunRepl(host.command, { binary: host.binary }) },
      );
    });
  }
}
