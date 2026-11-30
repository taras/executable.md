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

const name = "bench-overlapping-prompts";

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
    peer.script({ held: true, deltas: ["Alpha one.", " Alpha two."], holdsEachPiece: true });
    peer.script({
      held: true,
      deltas: ["Beta one.", " Beta two."],
      holdsEachPiece: true,
    });
    yield* spawn(function* () {
      yield* peer.holdingTurns(1);
      peer.releaseTurn();
      yield* peer.streamingTurns(1);
      yield* peer.holdingTurns(1);
      yield* gate("finish-first");
      peer.releaseDeltas();
      yield* gate("stream-second");
      peer.releaseTurn();
      yield* peer.streamingTurns(1);
      yield* gate("finish-second");
      peer.releaseDeltas();
    });
    yield* registerAgentProvider(
      name,
      createAcpxProvider({
        advertiseNativeLaunch: [],
        advertiseClientNativeAttachment: [],
        createRuntime(options) {
          return peer.create(options);
        },
        agentRegistry: makeRegistry({ claude: name }),
        sessionStore: makeStore(),
      }),
    );
    return undefined;
  },
});
