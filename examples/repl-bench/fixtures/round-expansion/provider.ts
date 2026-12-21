import { Agent, registerAgentProvider } from "@executablemd/agent/api";
import type { AgentPromptEvent } from "@executablemd/agent/api";
import { createAcpxProvider } from "@executablemd/acp";
import { Plugin } from "@executablemd/core/api";
import { cwd } from "@executablemd/runtime";
import { exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { sleep } from "effection";
import { join } from "node:path";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../../packages/cli/tests/support/fake-acp.ts";

export default Plugin({
  name: "empty-cart-provider",
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    const peer = createFakeAcp();
    const sessions = createAcpxProvider({
      createRuntime: peer.create,
      agentRegistry: makeRegistry({ coder: "coder" }),
      sessionStore: makeStore(),
    });
    const requests: string[] = [];
    yield* registerAgentProvider("empty-cart", function* (options, coordinator) {
      yield* sessions(options, coordinator);
      yield* Agent.around({
        *prompt([text, request]) {
          requests.push(text);
          yield* writeTextFile(join(directory, "requests.json"), JSON.stringify(requests));
          const session = request?.session;
          if (typeof session !== "object" || !session) {
            throw new Error("Expected a resolved Session");
          }
          // A journey may name the tool to exercise a label longer than the pane.
          const named = join(directory, "tool-label");
          const label = (yield* exists(named)) ? (yield* readTextFile(named)).trim() : "Working";
          const events: AgentPromptEvent[] = [
            { type: "started", agent: "coder", session },
            { type: "text_delta", text: "Reading cart.md." },
            { type: "tool_activity", toolCallId: "cart", label },
            {
              type: "text_delta",
              text: "\nThe subtotal has no starting value. An empty cart produces NaN.",
            },
            { type: "terminal", status: "completed" },
          ];
          return {
            *[Symbol.iterator]() {
              let index = 0;
              return {
                *next() {
                  const event = events[index];
                  if (!event) {
                    // A journey may read the Prompt after its tool finishes and before it returns.
                    if (yield* exists(join(directory, "hold-answer"))) {
                      yield* writeTextFile(join(directory, "waiting-answer"), "ready");
                      while (!(yield* exists(join(directory, "release-answer")))) {
                        yield* sleep(10);
                      }
                    }
                    return { done: true, value: "Final review: initialize subtotal to zero." };
                  }
                  if (index > 0) {
                    yield* writeTextFile(join(directory, `waiting-${index}`), "ready");
                    while (!(yield* exists(join(directory, `release-${index}`)))) {
                      yield* sleep(10);
                    }
                  }
                  index += 1;
                  return { done: false, value: event };
                },
              };
            },
          };
        },
      });
    });
    return undefined;
  },
});
