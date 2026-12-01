import { writeTextFile } from "@effectionx/fs";
import { createAcpxProvider } from "@executablemd/acp";
import { registerAgentProvider } from "@executablemd/agent/api";
import { installInvocationAgentProvider } from "@executablemd/agent/host";
import type { ReplPluginInstallation } from "@executablemd/cli/api";
import { Plugin } from "@executablemd/core/api";
import { cwd, readTextFile, stat } from "@executablemd/runtime";
import { sleep, spawn } from "effection";
import type { Operation } from "effection";
import { join } from "node:path";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../packages/cli/tests/support/fake-acp.ts";

const name = "bench-queue-hold";

export default Plugin({
  name,
  *install({ command }): Operation<ReplPluginInstallation | undefined> {
    if (command !== "repl") {
      return undefined;
    }
    return {
      repl: {
        *sidekick() {
          const directory = yield* cwd();
          const mode = (yield* readTextFile(join(directory, "queue-case"))).trim();
          const peer = createFakeAcp();
          peer.script({
            held: true,
            deltas: ["<Output>Provider turn held.", "</Output>"],
            holdAfter: 1,
            stopReason: mode === "failure" ? "max_tokens" : "end_turn",
          });
          peer.script({ held: true, reply: "<Output>Next message acknowledged.</Output>" });
          yield* spawn(function* () {
            for (const count of [1, 2]) {
              yield* peer.consumedTurns(count);
              const messages = peer.prompts.map(
                (prompt) => prompt.split("The person says:\n\n").at(-1)?.split("\n\n")[0],
              );
              yield* writeTextFile(
                join(directory, "provider-records.json"),
                JSON.stringify(messages),
              );
              peer.releaseTurn();
            }
          });
          if (mode === "failure") {
            yield* spawn(function* () {
              yield* peer.streamingTurns(1);
              while (!(yield* stat(join(directory, "fail-reply"))).exists) {
                yield* sleep(20);
              }
              peer.releaseDeltas();
            });
          }
          yield* registerAgentProvider(
            name,
            createAcpxProvider({
              permissions: "strict",
              mcpServers: [],
              newSessionOptions: { allowedTools: [] },
              advertiseNativeLaunch: [],
              advertiseClientNativeAttachment: [],
              createRuntime: peer.create,
              agentRegistry: makeRegistry({ [name]: name }),
              sessionStore: makeStore(),
            }),
          );
          yield* installInvocationAgentProvider(name, {
            defaultAgent: name,
            permissionMode: "deny-all",
          });
        },
      },
    };
  },
});
