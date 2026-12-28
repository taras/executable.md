import { Agent, registerAgentProvider } from "@executablemd/agent/api";
import type { AgentPromptEvent, Session } from "@executablemd/agent/api";
import { Plugin } from "@executablemd/core/api";
import { cwd, stat, writeTextFile } from "@executablemd/runtime";
import { createChannel, sleep, spawn } from "effection";
import type { Operation, Stream } from "effection";
import { join } from "node:path";

const PROVIDER_NAME = "parcel-sessions-provider";

interface SessionMeta {
  readonly key: string;
  readonly agent: string;
  readonly name?: string;
}

const SESSION_META: Record<string, SessionMeta> = {
  north: { key: "fixture:codex:route-north", agent: "codex", name: "route review" },
  south: { key: "fixture:codex:route-south", agent: "codex", name: "route review" },
  proof: { key: "fixture:claude:label-proof", agent: "claude", name: "label proof" },
  copy: { key: "fixture:claude:copy-edit", agent: "claude", name: "copy edit" },
  unnamed: { key: "fixture:codex:unnamed", agent: "codex" },
};

function resolveMeta(
  promptText: string,
  requestedAgent: string | undefined,
  sessionName: string | undefined,
): SessionMeta {
  if (promptText.includes("[south]")) {
    return SESSION_META.south!;
  }
  if (promptText.includes("[north]")) {
    return SESSION_META.north!;
  }
  if (promptText.includes("[proof]") || sessionName === "label proof") {
    return SESSION_META.proof!;
  }
  if (promptText.includes("[copy]") || sessionName === "copy edit") {
    return SESSION_META.copy!;
  }
  if (sessionName === undefined && requestedAgent === "codex") {
    return SESSION_META.unnamed!;
  }
  if (sessionName === "route review") {
    return SESSION_META.north!;
  }
  return requestedAgent === "claude" ? SESSION_META.proof! : SESSION_META.unnamed!;
}

function scriptedReply(promptText: string): {
  readonly text: string;
  readonly status: "completed" | "failed" | "cancelled";
  readonly stopReason?: string;
  readonly error?: string;
  readonly gate?: string;
} {
  const gateMatch = /\[gate:([a-z0-9-]+)\]/i.exec(promptText);
  const gate = gateMatch?.[1];
  if (promptText.includes("Verify the damaged barcode")) {
    return {
      text: "Checked scanner optical head.",
      status: "failed",
      error: "Barcode reader unavailable.",
      gate,
    };
  }
  if (promptText.includes("Confirm the pickup window")) {
    return {
      text: "Contacted depot dispatcher.",
      status: "cancelled",
      error: "Pickup check interrupted.",
      gate,
    };
  }
  if (promptText.includes("Count the northbound parcels")) {
    return {
      // Leading blank lines and indentation, a first line longer than any
      // Transcript row, and a second line only the recorded event shows.
      text:
        "\n\n   I found the dispatch copy for north manifest and matched every carton label on the printed northbound sheet.\n" +
        "SEAL-NORTH-7731 confirms the dispatch label matches the printed northbound manifest.\n" +
        "Label 1 checked against the dispatch copy for north manifest.",
      status: "completed",
      stopReason: "end_turn",
      gate,
    };
  }
  if (promptText.includes("Read the south manifest")) {
    return {
      text: "Four green cartons are ready for south depot.",
      status: "completed",
      stopReason: "end_turn",
      gate,
    };
  }
  if (promptText.includes("Compare north dispatch label")) {
    return {
      text: "North dispatch label uses archival white stock.",
      status: "completed",
      stopReason: "end_turn",
      gate,
    };
  }
  if (promptText.includes("Compare south depot label")) {
    return {
      text: "South depot label matches the green carton batch.",
      status: "completed",
      stopReason: "end_turn",
      gate,
    };
  }
  const update = /Dispatch update (\d+)/.exec(promptText);
  if (update !== null) {
    // Short enough for one row of the narrowest Transcript column.
    return {
      text: `${update[1]} acknowledged.`,
      status: "completed",
      stopReason: "end_turn",
      gate,
    };
  }
  return {
    text: `Completed: ${promptText.replace(/\s*\[[^\]]+\]\s*/g, " ").trim()}`,
    status: "completed",
    stopReason: "end_turn",
    gate,
  };
}

export default Plugin({
  name: PROVIDER_NAME,
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    const sessionNames = new WeakMap<Session, string | undefined>();
    let counter = 0;

    function* waitForGate(name: string): Operation<void> {
      const path = join(directory, name);
      if (name.startsWith("arrival-")) {
        yield* writeTextFile(path + ".ready", "ready");
      }
      while (!(yield* stat(path)).exists) {
        yield* sleep(25);
      }
    }

    yield* registerAgentProvider(PROVIDER_NAME, function* (options) {
      yield* Agent.around(
        {
          // deno-lint-ignore require-yield
          *agent([requested]) {
            return requested ?? options.defaultAgent;
          },
          // deno-lint-ignore require-yield
          *session([request]) {
            const authored =
              typeof request === "string"
                ? request
                : request !== undefined && "name" in request
                  ? request.name
                  : undefined;
            const session: Session = Object.freeze({
              sessionKey: `pending:${++counter}`,
              cwd: directory,
            });
            sessionNames.set(session, authored);
            return session;
          },
          // deno-lint-ignore require-yield
          *prompt([text, promptOptions]): Operation<Stream<AgentPromptEvent, string>> {
            const authored =
              typeof promptOptions?.session === "object" && promptOptions.session !== null
                ? sessionNames.get(promptOptions.session)
                : undefined;
            const meta = resolveMeta(text, promptOptions?.agent ?? options.defaultAgent, authored);
            const scripted = scriptedReply(text);
            const channel = createChannel<AgentPromptEvent, string>();
            const resolvedSession: Session = Object.freeze({
              sessionKey: meta.key,
              cwd: directory,
            });
            return {
              *[Symbol.iterator]() {
                const sub = yield* channel;
                yield* spawn(function* () {
                  if (scripted.gate !== undefined) {
                    yield* waitForGate(scripted.gate);
                  }
                  yield* channel.send({
                    type: "started",
                    agent: meta.agent,
                    session: resolvedSession,
                    ...(meta.name === undefined ? {} : { sessionName: meta.name }),
                  });
                  if (scripted.text.length > 0) {
                    yield* channel.send({ type: "text_delta", text: scripted.text });
                  }
                  yield* channel.send({
                    type: "terminal",
                    status: scripted.status,
                    ...(scripted.stopReason === undefined
                      ? {}
                      : { stopReason: scripted.stopReason }),
                    ...(scripted.error === undefined ? {} : { error: new Error(scripted.error) }),
                  });
                  yield* channel.close(scripted.text);
                });
                return sub;
              },
            };
          },
        },
        { at: "min" },
      );
    });
    return undefined;
  },
});
