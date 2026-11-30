import { createAcpxProvider } from "@executablemd/acp";
import { registerAgentProvider } from "@executablemd/agent/api";
import { Plugin } from "@executablemd/core/api";
import { cwd, stat } from "@executablemd/runtime";
import { sleep, spawn } from "effection";
import { join } from "node:path";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../packages/cli/tests/support/fake-acp.ts";

const name = "bench-running-round";

export default Plugin({
  name,
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    function* gate(stage: string) {
      const path = join(directory, stage);
      while (!(yield* stat(path)).exists) {
        yield* sleep(20);
      }
    }
    const peer = createFakeAcp();
    peer.script({
      held: true,
      deltas: ["Inspecting the checkout.", "tool marker", "Checkout output witness."],
      holdsEachPiece: true,
    });
    yield* spawn(function* () {
      yield* peer.holdingTurns(1);
      yield* gate("stream");
      peer.releaseTurn();
      yield* peer.streamingTurns(1);
      yield* gate("tool");
      peer.releaseDeltas();
      yield* peer.streamingTurns(1);
      yield* gate("finish");
      peer.releaseDeltas();
    });
    yield* registerAgentProvider(
      name,
      createAcpxProvider({
        advertiseNativeLaunch: [],
        advertiseClientNativeAttachment: [],
        createRuntime(options) {
          const runtime = peer.create(options);
          const startTurn = runtime.startTurn.bind(runtime);
          runtime.startTurn = (input) => {
            const turn = startTurn(input);
            return {
              ...turn,
              events: {
                async *[Symbol.asyncIterator]() {
                  for await (const event of turn.events) {
                    yield event.type === "text_delta" && event.text === "tool marker"
                      ? {
                          type: "tool_call",
                          toolCallId: "cart",
                          title: "Reading cart.md.",
                          text: "",
                        }
                      : event;
                  }
                },
              },
            };
          };
          return runtime;
        },
        agentRegistry: makeRegistry({ claude: name }),
        sessionStore: makeStore(),
      }),
    );
    return undefined;
  },
});
