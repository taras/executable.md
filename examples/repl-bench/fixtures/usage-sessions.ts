import { Agent, registerAgentProvider } from "@executablemd/agent/api";
import type { AgentPromptEvent, PromptUsage, Session } from "@executablemd/agent/api";
import { Plugin } from "@executablemd/core/api";
import type { Operation, Stream } from "effection";

const PROVIDER_NAME = "usage-sessions-provider";

function reading(
  coverage: PromptUsage["coverage"]["outerPrompt"],
  inputTokens: number,
  outputTokens: number,
): PromptUsage {
  return {
    provenance: { host: "deno-source", xmd: {}, runtime: {}, adapter: {} },
    readings: [
      {
        source: "response",
        scope: "main-loop",
        kind: "tokens",
        counter: "turn-total",
        tokens: { inputTokens, outputTokens },
      },
    ],
    coverage: { finalReport: "received", outerPrompt: coverage, limitations: [] },
  };
}

/** A turn that ended without its final report, after any interim counts. */
function unfinished(tokens?: PromptUsage["readings"]): PromptUsage {
  return {
    provenance: { host: "deno-source", xmd: {}, runtime: {}, adapter: {} },
    readings: tokens ?? [],
    coverage: { finalReport: "unavailable", outerPrompt: "unknown", limitations: [] },
  };
}

/** What each prompt's turn reports. A prompt that is not listed reports nothing. */
const REPORTED: ReadonlyMap<string, PromptUsage> = new Map([
  ["Review case", reading("verified", 123, 245)],
  ["Count zero", reading("verified", 0, 0)],
  ["Check totals", reading("partial", 819, 415)],
  [
    "Weigh parcels",
    unfinished([
      {
        source: "update",
        scope: "last-request",
        kind: "tokens",
        counter: "snapshot",
        tokens: { inputTokens: 1200, outputTokens: 180 },
      },
    ]),
  ],
  ["Seal crates", unfinished()],
]);

export default Plugin({
  name: PROVIDER_NAME,
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    yield* registerAgentProvider(PROVIDER_NAME, function* (options, coordinator) {
      yield* Agent.around(
        {
          // deno-lint-ignore require-yield
          *agent([requested]) {
            return requested ?? options.defaultAgent;
          },
          // deno-lint-ignore require-yield
          *session() {
            return Object.freeze({ sessionKey: "fixture:codex:usage", cwd: "/fixture" });
          },
          // deno-lint-ignore require-yield
          *prompt([text]): Operation<Stream<AgentPromptEvent, string>> {
            return {
              *[Symbol.iterator]() {
                const report = yield* coordinator.promptUsage?.() ?? unreported();
                const session: Session = { sessionKey: "fixture:codex:usage", cwd: "/fixture" };
                const events: AgentPromptEvent[] = [
                  { type: "started", agent: options.defaultAgent, session },
                  { type: "text_delta", text: "Done." },
                  { type: "terminal", status: "completed", stopReason: "end_turn" },
                ];
                return {
                  // deno-lint-ignore require-yield
                  *next() {
                    const event = events.shift();
                    if (event === undefined) {
                      return { done: true, value: "Done." };
                    }
                    const usage = REPORTED.get(text);
                    if (event.type === "terminal" && usage !== undefined) {
                      report?.(usage);
                    }
                    return { done: false, value: event };
                  },
                };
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

// deno-lint-ignore require-yield
function* unreported(): Operation<undefined> {
  return undefined;
}
