import { createAcpxProvider } from "@executablemd/acp";
import { registerAgentProvider } from "@executablemd/agent/api";
import { installInvocationAgentProvider } from "@executablemd/agent/host";
import type { ReplPluginInstallation } from "@executablemd/cli/api";
import { Plugin } from "@executablemd/core/api";
import { cwd, stat } from "@executablemd/runtime";
import { writeTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { ensure, sleep, spawn } from "effection";
import { join } from "node:path";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../packages/cli/tests/support/fake-acp.ts";

const name = "bench-follow-off";
const round = [
  '<Let as="entry" select="code">',
  "````xmd",
  "```sh exec",
  "printf '%s\\n' 'Queue gate held'",
  "while [ ! -f queue-release ]; do sleep 0.05; done",
  "printf '%s\\n' 'Queue gate released'",
  "```",
  "````",
  "</Let>",
  "<REPL.EntryInput>{entry}</REPL.EntryInput>",
  "<REPL.Submit />",
].join("\n");

export default Plugin({
  name,
  *install({ command }): Operation<ReplPluginInstallation | undefined> {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    const peer = createFakeAcp();
    peer.script({ reply: round });
    peer.script({ held: true, reply: "<Output>Ordinary request received.</Output>" });
    yield* spawn(function* () {
      yield* peer.holdingTurns(1);
      while (!(yield* stat(join(directory, "acknowledge-request"))).exists) {
        yield* sleep(20);
      }
      peer.releaseTurn();
    });
    yield* ensure(() =>
      writeTextFile(join(directory, "requests.json"), JSON.stringify(peer.prompts)),
    );
    return {
      repl: {
        *sidekick() {
          yield* registerAgentProvider(
            name,
            createAcpxProvider({
              permissions: "strict",
              mcpServers: [],
              newSessionOptions: { allowedTools: [] },
              advertiseNativeLaunch: [],
              advertiseClientNativeAttachment: [],
              createRuntime(options) {
                return peer.create(options);
              },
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
