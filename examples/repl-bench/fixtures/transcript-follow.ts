import { createAcpxProvider } from "@executablemd/acp";
import { registerAgentProvider } from "@executablemd/agent/api";
import { Plugin } from "@executablemd/core/api";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../packages/cli/tests/support/fake-acp.ts";

// One Codex session that echoes each prompt back, so a Transcript feed of
// distinguishable agent events can be grown a prompt at a time and each
// arrival named by the text it carries.
export default Plugin({
  name: "transcript-follow",
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    const fixture = createFakeAcp();
    yield* registerAgentProvider(
      "log",
      createAcpxProvider({
        createRuntime(options) {
          const runtime = fixture.create(options);
          return {
            ...runtime,
            startTurn(input) {
              fixture.script({ reply: `${input.text} acknowledged.` });
              return runtime.startTurn(input);
            },
          };
        },
        agentRegistry: makeRegistry({ Codex: "log" }),
        sessionStore: makeStore(),
      }),
    );
    return undefined;
  },
});
