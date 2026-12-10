import { main, until } from "effection";
import { runTestAgentWorker } from "@executablemd/test-agent";
import { compileDataUri } from "@executablemd/core";
import { API, useHostFiles } from "@executablemd/runtime";
import { useDenoComponentModuleLoader } from "@executablemd/core/host/deno";
import { randomUUID } from "node:crypto";
import { sidekickAgentCallLogPath } from "./sidekick-agent-call-log.ts";

await main(function* () {
  const [connect, home] = Deno.args;
  if (!connect || !home) {
    throw new Error("Expected a scenario route and Bench home");
  }
  yield* API.Env.around(
    { compile: ([source, options]) => compileDataUri(source, options) },
    { at: "min" },
  );
  yield* useHostFiles();
  yield* useDenoComponentModuleLoader();
  const path = sidekickAgentCallLogPath(home);
  function record(event: object) {
    return until(Deno.writeTextFile(path, JSON.stringify(event) + "\n", { append: true }));
  }
  yield* runTestAgentWorker({
    connect,
    agentCallRecorder: {
      recordSessionCall: (method, session) => record({ method, session }),
      *recordPromptCall(session, prompt, turn) {
        const id = randomUUID();
        yield* record({ id, session, prompt, attachment: true });
        let result;
        try {
          result = yield* turn;
        } catch (error) {
          yield* record({ id, status: "failed" });
          throw error;
        }
        yield* record(
          result.cancelled
            ? { id, status: "cancelled" }
            : { id, status: "completed", answer: result.text },
        );
        return result;
      },
    },
  });
});
