import { createAcpxProvider } from "@executablemd/acp";
import { registerAgentProvider } from "@executablemd/agent/api";
import { installInvocationAgentProvider } from "@executablemd/agent/host";
import type { ReplPluginInstallation } from "@executablemd/cli/api";
import { Plugin } from "@executablemd/core/api";
import { cwd, stat } from "@executablemd/runtime";
import type { Operation } from "effection";
import { sleep, spawn } from "effection";
import { join } from "node:path";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../packages/cli/tests/support/fake-acp.ts";

const name = "bench-exploring";

/** What each turn replies. A held one waits for its file in the working directory. */
const turns: readonly { readonly reply: string; readonly until?: string }[] = [
  { reply: '<REPL.Search query="Count zero" scope="files" />' },
  {
    until: "go-1",
    reply: [
      "<REPL.Bindings />",
      "<REPL.Environment />",
      '<REPL.Search query="A longer phrase about parcels" scope="files" />',
    ].join("\n"),
  },
  { until: "go-2", reply: '<REPL.File.Read request={{"path":"missing.txt"}} />' },
  { reply: "<Output>No notes were found.</Output>" },
  { reply: "<Output>Checking the desk first.</Output>\n<REPL.Bindings />" },
  { reply: "<REPL.EntryInput>Twelve parcels.</REPL.EntryInput>\n<REPL.Submit />" },
  { reply: "<REPL.Entry.Output entry={1} />" },
  { reply: "<Output>Twelve parcels counted.</Output>" },
];

export default Plugin({
  name,
  *install({ command }): Operation<ReplPluginInstallation | undefined> {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    const peer = createFakeAcp();
    for (const { reply, until } of turns) {
      peer.script({ reply, ...(until === undefined ? {} : { held: true }) });
    }
    yield* spawn(function* () {
      for (const { until } of turns) {
        if (until === undefined) {
          continue;
        }
        yield* peer.holdingTurns(1);
        while (!(yield* stat(join(directory, until))).exists) {
          yield* sleep(20);
        }
        peer.releaseTurn();
      }
    });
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
