/**
 * The usage a turn retains when the executable's own Claude worker answers it
 * (specs/acp-client-spec.md §Prompt usage).
 *
 * `scripts/smoke-prompt-usage.ts` asks the Deno `dist/xmd` the same question
 * about the adapter archive it carries.
 */

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { ensureDir, readTextFile, writeTextFile } from "@effectionx/fs";
import { parsePromptRecord } from "@executablemd/agent/host";
import { expect } from "@executablemd/test-support/expect";
import { until } from "effection";
import type { Operation } from "effection";

import type { CompiledXmd } from "../../lib/compiled-xmd.ts";

/**
 * Every counter differs, and the per-model tally differs from the turn's own,
 * so a reading taken from the wrong counter or the wrong view is a wrong number.
 */
const REPORTED = {
  usage: {
    input_tokens: 11,
    output_tokens: 7,
    cache_read_input_tokens: 5,
    cache_creation_input_tokens: 3,
  },
  modelUsage: {
    "claude-opus-5-6": {
      inputTokens: 110,
      outputTokens: 70,
      cacheReadInputTokens: 50,
      cacheCreationInputTokens: 30,
      contextWindow: 1000,
    },
  },
};

/** What a turn this executable answers for itself says produced it. */
export function bridgedProvenance(release: string): Record<string, unknown> {
  return {
    host: "compiled",
    xmd: { version: release },
    runtime: { version: "0.27.4" },
    adapter: { version: "xmd-bridge" },
  };
}

/** What the turn itself spent, and what every model it involved spent. */
const READINGS = [
  {
    source: "response",
    scope: "main-loop",
    kind: "tokens",
    counter: "turn-total",
    tokens: {
      inputTokens: 11,
      outputTokens: 7,
      cachedReadTokens: 5,
      cachedWriteTokens: 3,
      totalTokens: 26,
    },
  },
  {
    source: "quota-total",
    scope: "main-loop",
    kind: "tokens",
    counter: "turn-total",
    tokens: {
      inputTokens: 11,
      outputTokens: 7,
      cachedInputTokens: 5,
      cachedWriteTokens: 3,
      reasoningOutputTokens: 0,
      totalTokens: 26,
    },
  },
  {
    source: "quota-model",
    scope: "broader-model-work",
    model: "claude-opus-5-6",
    kind: "tokens",
    counter: "turn-total",
    tokens: {
      inputTokens: 110,
      outputTokens: 70,
      cachedInputTokens: 50,
      cachedWriteTokens: 30,
      reasoningOutputTokens: 0,
      totalTokens: 260,
    },
  },
  { source: "update", scope: "session", kind: "context", used: 15, size: 1000 },
  { source: "update", scope: "unknown", kind: "cost", amount: 0.25, currency: "USD" },
];

/** The files under `directory` that hold a retained Prompt. */
function* retainedPrompts(directory: string): Operation<string[]> {
  const entries = yield* until(readdir(directory, { recursive: true, withFileTypes: true }));
  const holding: string[] = [];
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile() && (yield* readTextFile(path)).includes('"agent_prompt"')) {
      holding.push(path);
    }
  }
  return holding;
}

/**
 * A run without `--journal` retains no Prompt anywhere, and a run with one
 * retains the turn's exact usage, its builds and the identities that lead back
 * to the saved conversation.
 *
 * `claude` is an executable of `fake-claude-stream-cli.cjs`.
 */
export function* bridgedUsageJourney(
  xmd: CompiledXmd,
  claude: string,
  release: string,
): Operation<void> {
  // Apart from the home, where the conversation itself is always saved.
  const project = join(xmd.directory, "project");
  yield* ensureDir(project);
  yield* writeTextFile(
    join(project, "doc.md"),
    '<Agent name="claude"><Prompt>measure me</Prompt></Agent>\n',
  );
  const run = function* (log: string, options: readonly string[]): Operation<void> {
    const ran = yield* xmd.run(["run", "doc.md", "--deny-all", "--raw", ...options], {
      cwd: project,
      env: {
        CLAUDE_CODE_EXECUTABLE: claude,
        FAKE_CLAUDE_STREAM_LOG: join(xmd.directory, log),
        FAKE_CLAUDE_STREAM_USAGE: JSON.stringify([REPORTED]),
      },
    });
    expect([ran.code, ran.stderr]).toEqual([0, ""]);
    expect(ran.stdout).toContain("fixture answer");
    const asked = (yield* readTextFile(join(xmd.directory, log)))
      .split("\n")
      .filter((line) => line.includes('"direction":"prompt"'));
    expect(asked.length).toBe(1);
    expect(asked[0]).toContain("measure me");
  };

  yield* run("transient.log", []);
  expect(yield* until(readdir(project))).toEqual(["doc.md"]);
  expect(yield* retainedPrompts(xmd.directory)).toEqual([]);

  const journal = join(project, "run.jsonl");
  yield* run("retained.log", ["--journal", "run.jsonl"]);
  expect((yield* until(readdir(project))).sort()).toEqual(["doc.md", "run.jsonl"]);
  expect(yield* retainedPrompts(xmd.directory)).toEqual([journal]);

  const prompts = (yield* readTextFile(journal))
    .split("\n")
    .filter((line) => line.includes('"agent_prompt"'))
    .map((line) => parsePromptRecord(JSON.parse(line).result.value));
  expect(prompts.length).toBe(1);
  const usage = prompts[0]?.usage;
  expect(usage?.provenance).toEqual(bridgedProvenance(release));
  expect(usage?.readings).toEqual(READINGS);
  expect(usage?.coverage).toEqual({
    finalReport: "received",
    outerPrompt: "partial",
    limitations: [
      "claude-imputed-zero",
      "claude-quota-model-overlaps-response",
      "claude-subagent-inclusion-unverified",
      "cost-scope-unverified",
      "native-build-unobserved",
    ],
  });

  // The identities name the conversation saved in the home and the CLI session
  // that answered, so each is compared with what the other side wrote.
  const sessions = join(xmd.directory, ".acpx", "sessions");
  const saved: unknown[] = [];
  for (const name of yield* until(readdir(sessions))) {
    if (name.endsWith(".json")) {
      saved.push(JSON.parse(yield* readTextFile(join(sessions, name))));
    }
  }
  const record = Object(
    saved.find((one) => Reflect.get(Object(one), "acpx_record_id") === usage?.providerRecordId),
  );
  const messages: unknown[] = Array.isArray(record.messages) ? record.messages : [];
  expect(
    messages.map((message) => Reflect.get(Object(Reflect.get(Object(message), "User")), "id")),
  ).toContain(usage?.providerMessageId);
  expect(typeof usage?.providerMessageId).toBe("string");
  expect(typeof usage?.requestId).toBe("string");

  const spawned = (yield* readTextFile(join(xmd.directory, "retained.log")))
    .split("\n")
    .filter((line) => line.includes('"direction":"spawn"'))
    .map((line) => JSON.parse(line).sessionId);
  expect(spawned).toContain(usage?.providerSessionId);
}
