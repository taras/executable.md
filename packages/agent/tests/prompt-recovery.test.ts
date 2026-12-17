/**
 * A provider's recovery observation, retained with its Prompt's outcome
 * (specs/acp-client-spec.md §Prompt recovery diagnostics).
 *
 * Tier PRV-D pins the subscription destination and the closed value. Tier
 * PRV-R runs real documents over a stub provider that reports through the
 * coordinator and then ends its turn each way a Prompt can end, and reads the
 * one record the journal retained.
 */
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import { ensure, scoped } from "effection";
import type { Operation, Stream } from "effection";
import { ensureDir, rm, writeTextFile } from "@effectionx/fs";
import { randomUUID } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";
import { Agent } from "../src/agent-api.ts";
import type { AgentPromptEvent, PromptOptions, Session } from "../src/agent-api.ts";
import { executeInstalled } from "@executablemd/core/host";
import { agentIdentityComponents, installAgentComponents } from "../src/components.ts";
import type { AgentProviderFactory } from "../src/provider-api.ts";
import type { AgentLaunchCoordinator } from "../src/launch-coordinator.ts";
import { parsePromptRecord } from "../src/journal.ts";
import {
  canonicalRecovery,
  promptRecoveryDestination,
  readPromptRecovery,
  retainablePromptRecovery,
} from "../src/recovery.ts";
import type { PromptRecovery } from "../src/recovery.ts";
import { useSecretScannerFactory } from "../../core/src/secrets/policy.ts";
import type { SecretScanner } from "../../core/src/secrets/scanner.ts";
import type { SecretFinding } from "../../core/src/secrets/findings.ts";

const OWNER = "packages/agent/tests/prompt-recovery.test.ts";
const AGENT = "recovery-agent";

const OBSERVED: PromptRecovery = {
  kind: "acp-provisional-owner-lost",
  abandonedAcpSessionId: "abandoned-loading-target",
};

describe("Tier PRV-D — the recovery destination and value", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("PRV-D1: a report is copied as it arrives, repeats are idempotent and a late one is ignored", function* () {
    const destination = promptRecoveryDestination();
    const reported = { ...OBSERVED };
    destination.report(reported);
    reported.abandonedAcpSessionId = "mutated afterwards";
    destination.report({ ...OBSERVED });
    destination.seal();
    destination.report({ kind: "acp-provisional-owner-lost", abandonedAcpSessionId: "late" });
    expect(destination.reported()).toEqual(OBSERVED);
  });

  it("PRV-D2: a conflicting or malformed report leaves nothing rather than choosing", function* () {
    const conflicting = promptRecoveryDestination();
    conflicting.report(OBSERVED);
    conflicting.report({ kind: "acp-provisional-owner-lost", abandonedAcpSessionId: "other" });
    conflicting.report(OBSERVED);
    expect(conflicting.reported()).toBe(undefined);

    const malformed = promptRecoveryDestination();
    // Through the receiver as an untyped caller would reach it.
    Reflect.apply(malformed.report, undefined, [{ ...OBSERVED, attempt: 2 }]);
    malformed.report(OBSERVED);
    expect(malformed.reported()).toBe(undefined);
  });

  it("PRV-D3: more than one subscription supplies no owner for an observation", function* () {
    const one = promptRecoveryDestination();
    one.report(OBSERVED);
    const two = promptRecoveryDestination();
    expect(canonicalRecovery([one])).toEqual(OBSERVED);
    expect(canonicalRecovery([one, two])).toBe(undefined);
    expect(canonicalRecovery([])).toBe(undefined);
  });

  it("PRV-D4: the stored value is closed, nonempty and bounded to 512 code points", function* () {
    const bounded = "\u{1F600}".repeat(512);
    expect(readPromptRecovery({ ...OBSERVED, abandonedAcpSessionId: bounded })).toEqual({
      kind: "acp-provisional-owner-lost",
      abandonedAcpSessionId: bounded,
    });
    expect(readPromptRecovery({ ...OBSERVED, abandonedAcpSessionId: `${bounded}x` })).toBe(
      undefined,
    );
    expect(readPromptRecovery({ ...OBSERVED, abandonedAcpSessionId: null })).toEqual({
      kind: "acp-provisional-owner-lost",
      abandonedAcpSessionId: null,
    });
    for (const malformed of [
      { ...OBSERVED, abandonedAcpSessionId: "" },
      { ...OBSERVED, kind: "other" },
      { kind: OBSERVED.kind },
      { ...OBSERVED, retryCount: 1 },
      [OBSERVED],
      null,
    ]) {
      expect(readPromptRecovery(malformed)).toBe(undefined);
    }
  });

  it("PRV-D5: a Prompt record reads an absent member as absent and refuses a malformed one", function* () {
    const base = { sequence: 0, agent: AGENT, sessionKey: "k", status: "completed", text: "t" };
    expect(parsePromptRecord(base)?.recovery).toBe(undefined);
    expect(parsePromptRecord({ ...base, recovery: OBSERVED })?.recovery).toEqual(OBSERVED);
    expect(parsePromptRecord({ ...base, recovery: { ...OBSERVED, extra: true } })).toBe(undefined);
    expect(parsePromptRecord({ ...base, recovery: [OBSERVED] })).toBe(undefined);
  });

  it("PRV-D6: outside an execution's policy the identifier is withheld and the fact kept", function* () {
    expect(yield* retainablePromptRecovery(OBSERVED)).toEqual({
      kind: "acp-provisional-owner-lost",
      abandonedAcpSessionId: null,
    });
  });
});

/** How the stub turn ends, after it has reported. */
type Ending = "completed" | "failed" | "cancelled" | "before-started" | "no-report";

/** A provider that reports one observation through its coordinator, then ends as asked. */
function reportingProvider(
  ending: Ending,
  recovery: PromptRecovery = OBSERVED,
): AgentProviderFactory {
  return function* (_options, coordinator: AgentLaunchCoordinator) {
    yield* Agent.around(
      {
        // deno-lint-ignore require-yield
        *agent([name]) {
          return name ?? AGENT;
        },
        // deno-lint-ignore require-yield
        *session([name]) {
          return {
            sessionKey: `stub:${typeof name === "string" ? name : "default"}`,
            cwd: "/stub",
          };
        },
        // deno-lint-ignore require-yield
        *prompt([content, options]) {
          return turn(content, options, coordinator, ending, recovery);
        },
      },
      { at: "min" },
    );
  };
}

function turn(
  content: string,
  options: PromptOptions | undefined,
  coordinator: AgentLaunchCoordinator,
  ending: Ending,
  recovery: PromptRecovery,
): Stream<AgentPromptEvent, string> {
  return {
    *[Symbol.iterator]() {
      const report =
        coordinator.promptRecovery === undefined ? undefined : yield* coordinator.promptRecovery();
      if (ending !== "no-report") {
        report?.(recovery);
      }
      if (ending === "before-started") {
        throw new Error("the fresh preparation failed before its turn started");
      }
      const session: Session = { sessionKey: "stub:default", cwd: "/stub" };
      const events: AgentPromptEvent[] = [
        { type: "started", agent: options?.agent ?? AGENT, session },
        { type: "text_delta", text: `[${content}]` },
        {
          type: "terminal",
          status: ending === "failed" || ending === "cancelled" ? ending : "completed",
        },
      ];
      let index = 0;
      return {
        // deno-lint-ignore require-yield
        *next() {
          if (index < events.length) {
            return { done: false, value: events[index++]! };
          }
          return { done: true, value: `[${content}]` };
        },
      };
    },
  };
}

function* runDocument(
  factory: AgentProviderFactory,
  scanner?: () => SecretScanner,
): Operation<DurableEvent[]> {
  const dir = path.join(os.tmpdir(), `xmd-recovery-test-${randomUUID()}`);
  yield* ensureDir(dir);
  return yield* scoped(function* () {
    yield* ensure(() => rm(dir, { recursive: true, force: true }));
    const doc = path.join(dir, "doc.md");
    yield* writeTextFile(doc, "<Prompt>one</Prompt>\n");
    yield* installAgentComponents({
      rootProvider: { factory, options: { defaultAgent: AGENT, permissionMode: "deny-all" } },
    });
    if (scanner !== undefined) {
      yield* useSecretScannerFactory(scanner);
    }
    const stream = new InMemoryStream();
    const execution = yield* executeInstalled({ path: doc, stream, includes: [dir] }, [
      { components: agentIdentityComponents() },
    ]);
    const output = yield* execution.output;
    let next = yield* output.next();
    while (!next.done) {
      next = yield* output.next();
    }
    yield* execution;
    return yield* stream.readAll();
  });
}

/** Every retained Prompt record, read back as a cold reader reads it. */
function promptRecords(events: readonly DurableEvent[]) {
  return events.flatMap((event) => {
    if (
      event.type !== "yield" ||
      event.description.type !== "agent_prompt" ||
      event.result.status !== "ok"
    ) {
      return [];
    }
    const record = parsePromptRecord(event.result.value);
    return record === undefined ? [] : [record];
  });
}

/** A scanner that finds a secret in whatever text contains `marker`. */
function markerScanner(marker: string): () => SecretScanner {
  return () => ({
    // deno-lint-ignore require-yield
    *scan(content: string): Operation<SecretFinding[]> {
      return content.includes(marker)
        ? [
            {
              ruleId: "test-rule",
              messageId: "TEST_SECRET",
              location: { line: 1, column: 1 },
              fingerprint: "test-fingerprint",
            },
          ]
        : [];
    },
  });
}

describe("Tier PRV-R — retained with the acknowledged Prompt outcome", () => {
  beforeEach(journalBeforeEach(OWNER));

  for (const ending of ["completed", "failed", "cancelled", "before-started"] as const) {
    it(`PRV-R1: a ${ending} Prompt keeps the observation on its one record and adds no event`, function* () {
      const events = yield* runDocument(reportingProvider(ending));
      const records = promptRecords(events);
      expect(records).toHaveLength(1);
      expect(records[0]?.recovery).toEqual(OBSERVED);
      expect(records[0]?.status).toBe(ending === "before-started" ? "failed" : ending);
      // A completed Prompt invents no failure for having recovered.
      if (ending === "completed") {
        expect(records[0]?.error).toBe(undefined);
      }
      expect(JSON.stringify(events).split("acp-provisional-owner-lost")).toHaveLength(2);
    });
  }

  it("PRV-R2: a Prompt whose provider reported nothing retains no member", function* () {
    const records = promptRecords(yield* runDocument(reportingProvider("no-report")));
    expect(records).toHaveLength(1);
    expect(records[0]).not.toHaveProperty("recovery");
  });

  it("PRV-R3: an identifier the producing execution will not disclose is retained as null", function* () {
    const marker = ["tok", "en-", "RECOVERY01"].join("");
    const records = promptRecords(
      yield* runDocument(
        reportingProvider("completed", {
          kind: "acp-provisional-owner-lost",
          abandonedAcpSessionId: marker,
        }),
        markerScanner(marker),
      ),
    );
    expect(records[0]?.recovery).toEqual({
      kind: "acp-provisional-owner-lost",
      abandonedAcpSessionId: null,
    });
  });
});
