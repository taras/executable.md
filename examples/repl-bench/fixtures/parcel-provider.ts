import { exists, readTextFile } from "@effectionx/fs";
import { createAcpxProvider } from "@executablemd/acp";
import { registerAgentProvider } from "@executablemd/agent/api";
import { Plugin } from "@executablemd/core/api";
import { cwd } from "@executablemd/runtime";
import { sleep, spawn } from "effection";
import { join } from "node:path";
import { z } from "zod";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../packages/cli/tests/support/fake-acp.ts";

const gateList = z.array(
  z.object({
    provider: z.string().min(1),
    prompt: z.string().min(1),
    release: z.string().min(1),
  }),
);

export default Plugin({
  name: "parcel-provider",
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    const gateFile = join(directory, "parcel-gates.json");
    const gates = (yield* exists(gateFile))
      ? gateList.parse(JSON.parse(yield* readTextFile(gateFile)))
      : [];
    for (const [id, agent] of [
      ["north", "Codex"],
      ["south", "Codex"],
      ["proof", "Claude"],
      ["copy", "Claude"],
      ["unnamed", "Codex"],
    ]) {
      const fixture = createFakeAcp();
      const providerGates = gates.filter((gate) => gate.provider === id);
      let nextGate = 0;
      if (providerGates.length > 0) {
        yield* spawn(function* () {
          for (const gate of providerGates) {
            yield* fixture.holdingTurns(1);
            const release = join(directory, gate.release);
            while (!(yield* exists(release))) {
              yield* sleep(20);
            }
            fixture.releaseTurn();
          }
        });
      }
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
                const gate = providerGates[nextGate];
                const held = gate !== undefined && input.text === gate.prompt;
                if (held) {
                  nextGate += 1;
                }
                fixture.script({
                  reply:
                    id +
                    " reported on " +
                    input.text +
                    "\nThe dispatch label matches the printed manifest.",
                  failure: failure ? "Barcode reader unavailable." : undefined,
                  cancelled: interrupted,
                  held,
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
