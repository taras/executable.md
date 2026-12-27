import { writeTextFile } from "@effectionx/fs";
import { createAcpxProvider } from "@executablemd/acp";
import { registerAgentProvider } from "@executablemd/agent/api";
import { installInvocationAgentProvider } from "@executablemd/agent/host";
import type { ReplPluginInstallation } from "@executablemd/cli/api";
import { Plugin } from "@executablemd/core/api";
import { cwd, stat } from "@executablemd/runtime";
import { sleep, spawn } from "effection";
import type { Operation } from "effection";
import { join } from "node:path";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../packages/cli/tests/support/fake-acp.ts";
import { PASSAGE_REPLACEMENT_INFO } from "../../../packages/cli/src/repl/editor/passage.ts";

const name = "bench-document-passage";

function replacing(text: string): string {
  return `<Output>Rewritten.</Output>\n\n\`\`\`\`\`${PASSAGE_REPLACEMENT_INFO}\n${text}\n\`\`\`\`\`\n`;
}

/** The turns that wait for the journey to write `reply-<turn>`, in the order they are asked. */
const HELD = [
  "<Output>Nothing else is waiting.</Output>",
  replacing("Check that all tests pass and the changelog\nis up to date."),
  "<Output>No replacement here.</Output>",
  replacing("Check the tests."),
];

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
          const peer = createFakeAcp();
          peer.script({ reply: '<Editor.Open path="docs/release.md" />' });
          peer.script({ reply: "<Output>The release checks are open.</Output>" });
          for (const reply of HELD) {
            peer.script({ held: true, reply });
          }
          yield* spawn(function* () {
            for (const turn of HELD.keys()) {
              yield* peer.startedTurns(turn + 3);
              yield* writeTextFile(join(directory, `asked-${turn + 1}`), peer.prompts[turn + 2]);
              while (!(yield* stat(join(directory, `reply-${turn + 1}`))).exists) {
                yield* sleep(20);
              }
              peer.releaseTurn();
            }
          });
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
