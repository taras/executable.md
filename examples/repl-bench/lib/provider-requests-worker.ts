import { useHostFiles } from "@executablemd/runtime";
import { runTestAgentWorker } from "@executablemd/test-agent";
import { until } from "effection";
import type { Operation } from "effection";
import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { requestFile } from "./provider-requests.ts";

/** Answers one scenario and records each provider request in the private Bench home. */
export function* recordProviderRequests([connect, home]: string[]): Operation<void> {
  if (!connect || !home) {
    throw new Error("Expected a scenario route and Bench home");
  }
  yield* useHostFiles();
  const path = join(home, requestFile);
  function record(event: object) {
    return until(appendFile(path, JSON.stringify(event) + "\n"));
  }
  yield* runTestAgentWorker({
    connect,
    requestRecorder: {
      session: (method, session) => record({ method, session }),
      *prompt(session, prompt, turn) {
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
}
