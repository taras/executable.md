import { createAcpxProvider, createAcpxSessionStore } from "@executablemd/acp";
import { Plugin } from "@executablemd/core/api";
import { registerAgentProvider } from "@executablemd/agent/api";
import { installInvocationAgentProvider } from "@executablemd/agent/host";
import type { ReplPluginInstallation } from "@executablemd/cli/api";
import { env, readTextFile } from "@executablemd/runtime";
import { useTestAgentController } from "@executablemd/test-agent";
import { createContext } from "effection";
import type { Operation } from "effection";
import { fileURLToPath } from "node:url";
import { basename, dirname, join } from "node:path";
import { exists } from "@effectionx/fs";
import { requestFile } from "./provider-requests.ts";
import { bunCommand, denoCommand, peerCommand, root, sourceRuntime } from "./run.ts";

const AGENT = "scripted";
const Worker = createContext<{ name: string; command: string[] }>(
  "xmd.repl-bench.scripted-sidekick.worker",
);

export default Plugin({
  name: AGENT,
  *install({ command: selected }): Operation<ReplPluginInstallation | undefined> {
    if (selected !== "repl") {
      return undefined;
    }
    return {
      repl: {
        *initialize() {
          const path = yield* env("XMD_SIDEKICK_SCENARIO");
          if (path === undefined) {
            yield* Worker.set({
              name: "bench-session-peer",
              command: [
                ...(yield* peerCommand()),
                fileURLToPath(new URL("../fixtures/reopen-sidekick.cjs", import.meta.url)),
                "session-peer",
              ],
            });
            return;
          }
          const source = yield* readTextFile(path);
          const controller = yield* useTestAgentController();
          const scenario = yield* controller.useScenario({
            document: { path: basename(path), source },
            rootDir: dirname(path),
          });
          const home = yield* env("HOME");
          if (!home) {
            throw new Error("Missing private Bench home");
          }
          const runtime = yield* sourceRuntime();
          const sourceCommand = runtime === "bun" ? bunCommand : denoCommand;
          const worker = (yield* exists(join(home, requestFile)))
            ? sourceCommand(
                [scenario.route, home],
                root,
                `examples/repl-bench/lib/provider-requests-worker-${runtime}.ts`,
              )
            : sourceCommand(["test-agent", "--connect", scenario.route]);
          yield* Worker.set({ name: AGENT, command: worker });
        },
        *sidekick() {
          const worker = yield* Worker.expect();
          const home = yield* env("HOME");
          if (home === undefined) {
            throw new Error("The scripted Sidekick requires a home directory for its sessions.");
          }
          const denoDir = yield* env("DENO_DIR");
          const factory = createAcpxProvider({
            permissions: "strict",
            mcpServers: [],
            newSessionOptions: { allowedTools: [] },
            agentRegistry: {
              resolve(name) {
                if (name !== worker.name) {
                  throw new Error(
                    `The scripted Sidekick requires --sidekick-agent ${worker.name}.`,
                  );
                }
                return worker.command;
              },
              list: () => [worker.name],
            },
            sessionStore: createAcpxSessionStore(join(home, ".xmd-scripted-sidekick")),
            // ACPX's default allowlist omits DENO_DIR.
            agentProcessEnv: function* () {
              return denoDir === undefined ? undefined : { DENO_DIR: denoDir };
            },
          });
          yield* registerAgentProvider(worker.name, factory);
          yield* installInvocationAgentProvider(worker.name, {
            defaultAgent: worker.name,
            permissionMode: "deny-all",
          });
        },
      },
    };
  },
});
