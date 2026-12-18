import { createAcpxProvider } from "@executablemd/acp";
import { registerAgentProvider } from "@executablemd/agent/api";
import { Plugin } from "@executablemd/core/api";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../packages/cli/tests/support/fake-acp.ts";

export default Plugin({
  name: "parcel-provider",
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    for (const [id, agent] of [
      ["north", "Codex"],
      ["south", "Codex"],
      ["proof", "Claude"],
      ["copy", "Claude"],
      ["unnamed", "Codex"],
    ]) {
      const fixture = createFakeAcp();
      yield* registerAgentProvider(
        id,
        createAcpxProvider({
          createRuntime(options) {
            const runtime = fixture.create(options);
            return {
              ...runtime,
              startTurn(input) {
                const failure = input.text.includes("damaged barcode") && id === "proof";
                const interrupted = input.text.includes("pickup window") && id === "copy";
                fixture.script({
                  reply:
                    id +
                    " reported on " +
                    input.text +
                    "\nThe dispatch label matches the printed manifest.",
                  failure: failure ? "Barcode reader unavailable." : undefined,
                  cancelled: interrupted,
                });
                return runtime.startTurn(input);
              },
            };
          },
          agentRegistry: makeRegistry({ [agent]: id }),
          sessionStore: makeStore(),
        }),
      );
    }
    return undefined;
  },
});
