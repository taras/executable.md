/**
 * Prompt usage in a workflow run (specs/acp-client-spec.md §Prompt usage).
 *
 * The run's Agent profile is the product's own assembly with the scripted
 * runtime underneath, and what is read back is the record its journal retains.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
import { join } from "node:path";
import { useHostFiles } from "@executablemd/runtime";
import { collect, retainedSource } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { agentIdentityComponents, parsePromptRecord } from "@executablemd/agent/host";
import { createEmbeddedAdapters } from "@executablemd/acp/embedded-adapters";
import { withWorkflowWorkspace } from "../../deno.ts";
import { useWorkflowAgentProfile } from "../../src/host/workflow-agent.ts";
import { createFakeAcp, makeStore } from "../../../../packages/cli/tests/support/fake-acp.ts";
import { createRun, useStorageRoot, withStorage } from "./support/workflow-run.ts";

const HOST = { host: "deno-source", xmd: { version: "0.0.0-hosts" } } as const;

const RETAINED = {
  promptMessageId: "message-hosts",
  acpxRecordId: "record-hosts",
  sessionId: "acp-session-hosts",
  response: { inputTokens: 11, outputTokens: 2, totalTokens: 13 },
};

describe("Prompt usage in a workflow run", () => {
  it("the workflow Agent profile retains usage in the run's journal", function* () {
    yield* useHostFiles();
    const root = yield* useStorageRoot();
    const fake = createFakeAcp();
    fake.script({ reply: "ok", usage: RETAINED });
    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* withWorkflowWorkspace(
        database,
        scoped(function* () {
          return yield* collect(
            yield* executeInstalled(
              {
                ...retainedSource(
                  "workflows/usage.md",
                  '<Session name="review"><Prompt>measure me</Prompt></Session>',
                ),
                stream: database.journal,
              },
              [{ components: [...agentIdentityComponents()] }],
            ),
          );
        }),
        {
          agent: (attachment) =>
            useWorkflowAgentProfile({
              // deno-lint-ignore require-yield
              agentProcessEnv: function* () {
                return undefined;
              },
              root,
              attachment,
              defaultAgent: "codex",
              sessionStore: makeStore(),
              createRuntime: fake.create,
              adapters: { ...createEmbeddedAdapters(join(root, "adapters")), *materialize() {} },
              promptUsageHost: HOST,
            }),
        },
      );
      const prompts = (yield* database.journal.readAll()).flatMap((event) =>
        event.type === "yield" &&
        event.description.type === "agent_prompt" &&
        event.result.status === "ok"
          ? [parsePromptRecord(event.result.value)?.usage]
          : [],
      );
      expect(prompts).toHaveLength(1);
      const [usage] = prompts;
      expect(usage?.providerMessageId).toBe("message-hosts");
      expect(usage?.providerRecordId).toBe("record-hosts");
      expect(usage?.provenance.host).toBe("deno-source");
      expect(usage?.provenance.xmd).toEqual({ version: "0.0.0-hosts" });
      expect(usage?.provenance.adapter.version).toBe("1.8.0");
      expect(usage?.readings[0]).toEqual({
        source: "response",
        scope: "last-request",
        kind: "tokens",
        counter: "snapshot",
        tokens: { inputTokens: 11, outputTokens: 2, totalTokens: 13 },
      });
    });
  });
});
