/**
 * Tier CL — XMD's own Claude worker, where it is visible from outside it.
 *
 * A copy that answers for Claude itself has to be found and launched as that
 * copy and as nothing else; the conversation it opens has to be the exact one
 * the host asked for; and the turn it serves has to decide, report and end the
 * way the carried adapter's does. The end-to-end rows drive the real ACPX
 * runtime over the production worker in a process of its own, with a stand-in
 * for the installed CLI named the way XMD names the host CLI — so what a row
 * asserts is what the CLI was actually told.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runtimeModuleBase } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, readTextFile, writeTextFile } from "@effectionx/fs";
import { each, ensure, resource, sleep, spawn, stream, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { spawn as spawnChild } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  carriedSessionStore,
  createAcpRuntime,
  launchesBridge,
  tagCarriedAgentArgv,
} from "../src/acpx-runtime.ts";
import type { AcpAgentRegistry, AcpRuntimeEvent } from "../src/acpx-runtime.ts";
import {
  adapterBridgeProgram,
  createEmbeddedAdapters,
  embeddedAdapterIdentities,
  isAdapterBridgeMode,
  overlaidAdapterRegistry,
} from "../src/adapter-snapshots.ts";
import type { AdapterBridges } from "../src/adapter-snapshots.ts";
import {
  applyAvailableModels,
  claudeCliArguments,
  claudeVector,
  matchResumedModel,
  resolveModelPreference,
  sessionRequestOf,
  toolInfoOf,
} from "../src/claude-bridge.ts";
import type { SessionRequest } from "../src/claude-bridge.ts";
import { createAcpxSessionStore } from "../src/session-store.ts";

/** The carried Claude snapshot every launch below is named against. */
const CLAUDE = embeddedAdapterIdentities().find(({ provider }) => provider === "claude")!;

const BUILD = `0.16.0+${"a".repeat(64)}`;
const OTHER = `0.17.0+${"a".repeat(64)}`;

function bridges(build: string, relaunch: readonly string[] = ["/opt/xmd"]): AdapterBridges {
  return { relaunch, builds: { claude: build } };
}

/** What one `session/new` or `session/load` states about its configuration. */
function request(
  options: Record<string, unknown> = {},
  meta: Record<string, unknown> = {},
): SessionRequest {
  return sessionRequestOf({ _meta: { claudeCode: { options }, ...meta } });
}

const NO_FORM = { form: false, url: false, terminalOutput: false } as const;
const FORM = { form: true, url: false, terminalOutput: false } as const;

describe("Tier CL — the launch a bridged Claude answers to", () => {
  it("CL1: names every session the same way whichever program runs it", function* () {
    const root = yield* useTempDirectory("xmd-claude-coordinate-");
    const [archive, bridged] = [{}, { bridges: bridges(BUILD) }].map((options) => {
      const adapters = createEmbeddedAdapters(root, options);
      return [adapters.command("claude"), adapters.executablePath("claude")];
    });
    expect(bridged).toEqual(archive);
  });

  it("CL2: launches itself for Claude and the archive for every other provider", function* () {
    const root = yield* useTempDirectory("xmd-claude-launch-");
    const adapters = createEmbeddedAdapters(root, { bridges: bridges(BUILD) });
    const registry = overlaidAdapterRegistry(adapters);
    const claude = registry.resolve("claude");
    expect(claude).toEqual([
      "/opt/xmd",
      "__xmd-acp-bridge",
      "claude",
      `xmd-bridge@${BUILD}+${CLAUDE.sha256}`,
    ]);
    expect(registry.resolve("codex")).toEqual(["node", adapters.executablePath("codex")]);
    expect(isAdapterBridgeMode([...claude].slice(1))).toBe(true);
    expect([launchesBridge(registry, "claude"), launchesBridge(registry, "codex")]).toEqual([
      true,
      false,
    ]);
    // Claude's worker runs a turn one way, so an ordinary launch is all there is
    // to name: the preset a diagnosis names is Codex's own.
    expect(adapterBridgeProgram([...claude].slice(1), bridges(BUILD))).toEqual({
      provider: "claude",
      turns: "ordinary",
    });
    expect(() => adapterBridgeProgram([...claude].slice(1), bridges(OTHER))).toThrow(
      "did not name a worker this build carries",
    );
    // The dialect the worker states and the program it answers to come from one
    // snapshot entry, so neither can go stale while the other moves.
    expect(CLAUDE.package).toBe("@agentclientprotocol/claude-agent-acp");
  });

  it("CL3: starts the host CLI the way the vendored runtime starts a carried shim", function* () {
    const posix = claudeVector("/usr/local/bin/claude", ["--verbose"], { platform: "darwin" });
    expect(posix).toEqual({ command: "/usr/local/bin/claude", args: ["--verbose"] });
    const windows = claudeVector("C:\\n\\claude.cmd", ["--settings", '{"a":1}'], {
      platform: "win32",
      comSpec: "C:\\Windows\\cmd.exe",
    });
    expect(windows.command).toBe("C:\\Windows\\cmd.exe");
    expect(windows.verbatim).toBe(true);
    expect(windows.args[3]).toBe('"C:\\n\\claude.cmd ^"--settings^" ^"{\\^"a\\^":1}^""');
    expect(claudeVector("C:\\bin\\claude.exe", ["--verbose"], { platform: "win32" })).toEqual({
      command: "C:\\bin\\claude.exe",
      args: ["--verbose"],
    });
  });
});

describe("Tier CL — the arguments one conversation runs under", () => {
  it("CL4: a fresh conversation names itself and a reopened one resumes exactly", function* () {
    const fresh = claudeCliArguments("session-1", false, request(), NO_FORM, "default");
    expect(fresh).toContain("--session-id=session-1");
    expect(fresh).not.toContain("--resume=session-1");
    const resumed = claudeCliArguments("session-1", true, request(), NO_FORM, "default");
    expect(resumed).toContain("--resume=session-1");
    expect(resumed).not.toContain("--session-id=session-1");
    // The hook whose response confirms which session this process is, and the
    // matcher the CLI fires it under for each of the two openings.
    const settings = (args: readonly string[]): Record<string, unknown> =>
      JSON.parse(args[args.indexOf("--settings") + 1]!);
    expect(settings(fresh)).toEqual({
      hooks: {
        SessionStart: [{ matcher: "startup", hooks: [{ type: "command", command: "true" }] }],
      },
    });
    expect(
      (settings(resumed)["hooks"] as { SessionStart: { matcher: string }[] }).SessionStart[0]
        ?.matcher,
    ).toBe("resume");
    // Every run states the dialect this worker speaks, and asks the CLI for the
    // permission questions it routes.
    for (const flag of [
      "--input-format",
      "--output-format",
      "--include-partial-messages",
      "--replay-user-messages",
    ]) {
      expect(fresh).toContain(flag);
    }
    expect(fresh[fresh.indexOf("--permission-prompt-tool") + 1]).toBe("stdio");
    expect(fresh[fresh.indexOf("--permission-mode") + 1]).toBe("default");
  });

  it("CL5: reads a person's own settings only where they opted in", function* () {
    const sources = (args: readonly string[]): string | undefined =>
      args.find((argument) => argument.startsWith("--setting-sources="));
    expect(sources(claudeCliArguments("s", false, request(), NO_FORM, "default"))).toBe(
      "--setting-sources=project,local",
    );
    // What the runtime states for this route wins, because that is the decision
    // the released adapter runs under too.
    expect(
      sources(
        claudeCliArguments(
          "s",
          false,
          request({ settingSources: ["user", "project", "local"] }),
          NO_FORM,
          "default",
        ),
      ),
    ).toBe("--setting-sources=user,project,local");
  });

  it("CL6: states the tool restrictions one session was configured with", function* () {
    const configured = claudeCliArguments(
      "s",
      false,
      request({ allowedTools: ["Read"], disallowedTools: ["Write"], maxTurns: 3, model: "opus" }),
      FORM,
      "plan",
    );
    expect(configured[configured.indexOf("--allowedTools") + 1]).toBe("Read");
    expect(configured[configured.indexOf("--disallowedTools") + 1]).toBe("Write");
    expect(configured[configured.indexOf("--max-turns") + 1]).toBe("3");
    expect(configured[configured.indexOf("--model") + 1]).toBe("opus");
    expect(configured[configured.indexOf("--tools") + 1]).toBe("default");
    // An omitted list and an explicitly empty one are different answers: an
    // empty one disables the built-ins, an absent one keeps the preset.
    const bare = claudeCliArguments(
      "s",
      false,
      request({}, { disableBuiltInTools: true }),
      FORM,
      "default",
    );
    expect(bare[bare.indexOf("--tools") + 1]).toBe("");
    // The question tool surfaces as a form, so a client that presents none
    // keeps it disabled — the carried adapter's own rule.
    const unpresentable = claudeCliArguments("s", false, request(), NO_FORM, "default");
    expect(unpresentable[unpresentable.indexOf("--disallowedTools") + 1]).toBe("AskUserQuestion");
    expect(configured).not.toContain("AskUserQuestion");
  });
});

describe("Tier CL — what one tool use is, as activity", () => {
  it("CL7: reports the kinds a read-approving policy decides from", function* () {
    const kinds = (name: string, input: Record<string, unknown>): [string, string] => {
      const info = toolInfoOf(name, "tool-1", input, "/work", false);
      return [info.kind, info.title];
    };
    expect(kinds("Read", { file_path: "/work/src/main.ts" })).toEqual(["read", "Read src/main.ts"]);
    expect(kinds("Glob", { pattern: "**/*.ts" })[0]).toBe("search");
    expect(kinds("Grep", { pattern: "needle", "-i": true })).toEqual([
      "search",
      'grep -i "needle"',
    ]);
    expect(kinds("Bash", { command: "ls", description: "list" })).toEqual(["execute", "ls"]);
    expect(kinds("Write", { file_path: "/work/a.ts", content: "x" })).toEqual([
      "edit",
      "Write a.ts",
    ]);
    expect(kinds("WebFetch", { url: "https://example.test" })[0]).toBe("fetch");
    expect(kinds("ExitPlanMode", { plan: "do it" })[0]).toBe("switch_mode");
    expect(kinds("AskUserQuestion", { questions: [] })[0]).toBe("other");
    // The file a read names, so a host can show where it happened.
    expect(
      toolInfoOf("Read", "tool-1", { file_path: "/work/a.ts", offset: 4 }, "/work", false)
        .locations,
    ).toEqual([{ path: "/work/a.ts", line: 4 }]);
    // Terminal content only where the client declared it reads terminals.
    expect(toolInfoOf("Bash", "tool-1", { command: "ls" }, "/work", true).content).toEqual([
      { type: "terminal", terminalId: "tool-1" },
    ]);
  });
});

describe("Tier CL — the models a conversation offers", () => {
  const catalog = [
    {
      value: "default",
      displayName: "Default",
      description: "",
      resolvedModel: "claude-opus-5-6",
      supportsEffort: true,
      supportedEffortLevels: ["low", "high"],
    },
    {
      value: "opus",
      displayName: "Opus",
      description: "Opus 5.6",
      resolvedModel: "claude-opus-5-6",
      supportsEffort: true,
      supportedEffortLevels: ["low", "high"],
    },
    {
      value: "sonnet",
      displayName: "Sonnet",
      description: "Sonnet 5.6",
      resolvedModel: "claude-sonnet-5-6",
      supportsEffort: false,
      supportedEffortLevels: [],
    },
  ];

  it("CL8: resolves a retired id onto the row that still describes it", function* () {
    expect(resolveModelPreference(catalog, "sonnet")?.value).toBe("sonnet");
    expect(resolveModelPreference(catalog, "Opus")?.value).toBe("opus");
    // A concrete api id a pin names: the named alias, never the default row it
    // shares a resolution with.
    expect(resolveModelPreference(catalog, "claude-opus-5-6")?.value).toBe("opus");
    expect(resolveModelPreference(catalog, "claude-sonnet-5-6")?.value).toBe("sonnet");
    expect(resolveModelPreference(catalog, "")).toBe(undefined);
    expect(resolveModelPreference(catalog, "gpt-5")).toBe(undefined);
  });

  it("CL9: keeps a resumed conversation's own model truthful", function* () {
    // A never-customized conversation resumes as the default row rather than as
    // a concrete picker entry.
    expect(matchResumedModel(catalog, "claude-opus-5-6").value).toBe("default");
    expect(matchResumedModel(catalog, "claude-sonnet-5-6").value).toBe("sonnet");
    // A model no row names is kept verbatim: the picker shows no selection, and
    // the conversation's own bookkeeping still says what it runs.
    expect(matchResumedModel(catalog, "claude-retired-9").value).toBe("claude-retired-9");
  });

  it("CL10: restricts the catalog to the allowlist, and never the default row", function* () {
    expect(applyAvailableModels(catalog, ["sonnet"], undefined).map((one) => one.value)).toEqual([
      "default",
      "sonnet",
    ]);
    expect(applyAvailableModels(catalog, [], undefined).map((one) => one.value)).toEqual([
      "default",
    ]);
    // An entry the settings redirect is offered under what it redirects to,
    // which is the id a selection then passes to the backend.
    expect(
      applyAvailableModels(catalog, ["opus"], { opus: "arn:aws:bedrock:opus" }).map(
        (one) => one.value,
      ),
    ).toEqual(["default", "arn:aws:bedrock:opus"]);
  });
});

/** The CLI stand-in every end-to-end row drives, and the worker entry. */
const FAKE_CLAUDE = fileURLToPath(
  new URL("./fixtures/fake-claude-stream-cli.cjs", import.meta.url),
);

/**
 * The shared stand-in the carried adapter's own tiers drive, unchanged.
 *
 * The Windows ownership journey launches this one against the worker, so it is
 * the only place a conversation runs where the CLI reports no context window at
 * all — which is exactly where an update the client cannot read was produced.
 */
const SHARED_CLAUDE = fileURLToPath(new URL("./fixtures/fake-claude-cli.cjs", import.meta.url));

/**
 * The published ACP schema the client validates every notification against.
 *
 * Read from the installed SDK rather than restated here: what a `usage_update`
 * must carry is the protocol's answer, not this suite's.
 */
const ACP_SCHEMA = fileURLToPath(
  new URL("../node_modules/@agentclientprotocol/sdk/schema/v1/schema.json", import.meta.url),
);
const WORKER_ENTRY = fileURLToPath(new URL("./fixtures/claude-bridge-worker.ts", import.meta.url));

/**
 * The worker entry as this runtime launches one of its own modules: Deno, Bun
 * and Node each read that TypeScript differently, and only the launcher the CLI
 * suites already use knows which.
 */
const WORKER_LAUNCH: readonly string[] = runtimeModuleBase(WORKER_ENTRY);

/**
 * A registry whose live Claude vector is the production worker in a process of
 * its own, driving the CLI stand-in under the environment a case scripts.
 *
 * The released coordinate and the carried entry stay exactly what they are, so
 * every row below differs from the carried one in the worker and in nothing
 * else.
 */
function bridgedRegistry(dir: string, environment: readonly string[]): AcpAgentRegistry {
  const entry = join(dir, "adapters", CLAUDE.sha256, "index.js");
  return {
    resolve: () =>
      tagCarriedAgentArgv({
        legacyCommand: `node "${entry}"`,
        argv: ["node", entry],
        live: [
          "/usr/bin/env",
          // The opt-in a case sets for the runtime must not reach the worker,
          // so what the worker runs under can only have come through the route.
          "-u",
          "ACPX_CLAUDE_INCLUDE_USER_SETTINGS",
          `CLAUDE_CODE_EXECUTABLE=${FAKE_CLAUDE}`,
          ...environment,
          ...WORKER_LAUNCH,
          BUILD,
          // The private launch grammar a compiled host writes, so the route
          // predicate reads exactly what it reads in production. This harness
          // launches the worker module directly rather than a compiled
          // executable, so the build it belongs to comes first.
          "__xmd-acp-bridge",
          "claude",
          `xmd-bridge@${BUILD}+${CLAUDE.sha256}`,
        ],
        bridge: BUILD,
      }),
    list: () => ["claude"],
  };
}

/** What the CLI stand-in recorded, as the lines it recorded them on. */
function* recorded(log: string): Operation<Record<string, unknown>[]> {
  return (yield* readTextFile(log))
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line));
}

/** Whether a process this case started is gone, within five seconds. */
function* departed(pid: number): Operation<boolean> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    yield* sleep(100);
  }
  return false;
}

/** One worker process this case speaks ACP to directly. */
interface Worker {
  request(method: string, params: unknown): Operation<Record<string, unknown>>;
  notify(method: string, params: unknown): void;
  /** Every request the worker asked this client, in arrival order. */
  readonly asked: Array<Record<string, unknown>>;
  /** Every notification the worker sent this client, in arrival order. */
  readonly notified: Array<Record<string, unknown>>;
}

/**
 * Speak ACP to the production worker with nothing in between.
 *
 * The ACPX runtime answers a question itself and retries a session that does not
 * open, which is exactly what a row about refusals and outstanding questions must
 * not have between it and the worker. The launch is the private one a compiled
 * host writes, under the runtime this suite is running on.
 */
function useWorker(
  environment: readonly string[],
  answer: (method: string, params: unknown) => unknown = () => ({}),
): Operation<Worker> {
  return resource(function* (provide) {
    let child: ChildProcess | undefined;
    const closed = withResolvers<void>();
    let gone = false;
    const onClose = (): void => {
      gone = true;
      closed.resolve();
    };
    yield* ensure(function* () {
      if (child === undefined) {
        return;
      }
      try {
        if (!gone) {
          child.stdin?.end();
          child.kill("SIGTERM");
          yield* closed.operation;
        }
      } finally {
        child.off("close", onClose);
      }
    });
    const [command, ...prefix] = [
      "/usr/bin/env",
      ...environment,
      ...WORKER_LAUNCH,
      BUILD,
      "__xmd-acp-bridge",
      "claude",
      `xmd-bridge@${BUILD}+${CLAUDE.sha256}`,
    ];
    child = spawnChild(command!, prefix, { stdio: ["pipe", "pipe", "inherit"] });
    child.on("close", onClose);
    const started = child;
    const pending = new Map<number, ReturnType<typeof withResolvers<Record<string, unknown>>>>();
    const asked: Array<Record<string, unknown>> = [];
    const notified: Array<Record<string, unknown>> = [];
    let next = 0;
    let buffer = "";
    const write = (message: Record<string, unknown>): void => {
      started.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    };
    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString("utf8");
      let index = buffer.indexOf("\n");
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");
        if (line.trim() === "") {
          continue;
        }
        const message = JSON.parse(line) as Record<string, unknown>;
        const id = message["id"];
        if (typeof message["method"] === "string") {
          if (id === undefined) {
            notified.push(message);
            continue;
          }
          asked.push(message);
          const reply = answer(message["method"], message["params"]);
          if (reply !== undefined) {
            write({ id, result: reply });
          }
          continue;
        }
        const waiting = typeof id === "number" ? pending.get(id) : undefined;
        if (waiting === undefined) {
          continue;
        }
        pending.delete(Number(id));
        const failure = message["error"];
        if (failure !== undefined) {
          waiting.reject(new Error(JSON.stringify(failure)));
          continue;
        }
        waiting.resolve((message["result"] ?? {}) as Record<string, unknown>);
      }
    };
    try {
      started.stdout?.on("data", onData);
      yield* provide({
        asked,
        notified,
        *request(method, params) {
          const id = next++;
          const answered = withResolvers<Record<string, unknown>>();
          pending.set(id, answered);
          write({ id, method, params });
          return yield* answered.operation;
        },
        notify(method, params) {
          write({ method, params });
        },
      });
    } finally {
      started.stdout?.off("data", onData);
    }
  });
}

/** What a client that can present everything this worker asks about says. */
const CLIENT = {
  protocolVersion: 1,
  clientCapabilities: { fs: {}, terminal: false, elicitation: { form: true, url: false } },
};

describe(
  "Tier CL — the conversation the worker itself serves",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const [mode, behavior, ran] of [
      ["approve-all", "allow", true],
      ["deny-all", null, false],
    ] as const) {
      it(`CL11: a ${mode} host decides the tool use the CLI asked about`, function* () {
        const dir = yield* useTempDirectory("xmd-claude-approval-");
        const log = join(dir, "claude.jsonl");
        const store = createAcpxSessionStore(dir);
        const registry = bridgedRegistry(dir, [
          `FAKE_CLAUDE_STREAM_LOG=${log}`,
          "FAKE_CLAUDE_STREAM_APPROVAL=tool",
          "FAKE_CLAUDE_STREAM_COMPACTION=1",
        ]);
        const runtime = createAcpRuntime({
          cwd: dir,
          sessionStore: carriedSessionStore(store, registry, "claude"),
          agentRegistry: registry,
          permissionMode: mode,
          nonInteractivePermissions: "deny",
        });
        yield* ensure(() => until(runtime.shutdown()));
        const handle = yield* until(
          runtime.ensureSession({
            sessionKey: "bridged-claude-approval",
            agent: "claude",
            mode: "persistent",
          }),
        );
        const turn = runtime.startTurn({
          handle,
          text: "run the thing",
          requestId: "approval",
          mode: "prompt",
        });
        const events: AcpRuntimeEvent[] = [];
        for (const event of yield* each(stream(turn.events))) {
          events.push(event);
          yield* each.next();
        }
        const result = yield* until(turn.result);
        expect(result.status).toBe("completed");

        const lines = yield* recorded(log);
        // What the CLI was told, which is the only answer it acts on. A refusal
        // grants nothing at all rather than denying with words.
        const decisions = lines.filter((line) => line["direction"] === "decision");
        const refusals = lines.filter((line) => line["direction"] === "refusal");
        if (behavior === null) {
          expect(decisions.map((line) => line["behavior"])).toEqual(["deny"]);
        } else {
          expect(decisions.map((line) => line["behavior"])).toEqual([behavior]);
        }
        expect(refusals).toEqual([]);

        // The tool use the decision governed, as live activity on the turn.
        const activity = events.flatMap((event) =>
          event.type === "tool_call" && event.toolCallId === "fixture-tool" ? [event] : [],
        );
        expect(activity.map((event) => [event.tag, event.status])).toEqual([
          ["tool_call", "pending"],
          ["tool_call_update", ran ? "completed" : "failed"],
        ]);
        expect([activity[0]?.kind, activity[0]?.title]).toEqual(["execute", "echo witness"]);

        // The compaction the turn confirmed: once, under the identity the
        // announcement opened rather than the boundary that followed it.
        expect(
          events.flatMap((event) =>
            event.type === "status" &&
            event.tag === "compaction_update" &&
            event.compaction?.status === "completed"
              ? [event.compaction.compactionId]
              : [],
          ),
        ).toEqual(["compaction:1"]);

        // The readings the turn reports: its own counters in the response, and
        // the same work split by model beside them.
        expect(result.usage?.response).toEqual({
          inputTokens: 10,
          outputTokens: 5,
          cachedReadTokens: 0,
          cachedWriteTokens: 0,
          totalTokens: 15,
        });
        expect(result.usage?.quota?.tokenCount).toEqual({
          totalTokens: 15,
          inputTokens: 10,
          cachedInputTokens: 0,
          cachedWriteTokens: 0,
          outputTokens: 5,
          reasoningOutputTokens: 0,
        });
        // Two readings: the one the compaction freed, read back from the CLI so
        // a client is not left showing the pre-compaction occupancy, and the one
        // the turn itself ended on.
        expect(
          events.flatMap((event) =>
            event.type === "status" && event.tag === "usage_update"
              ? [[event.used, event.size]]
              : [],
          ),
        ).toEqual([
          [120, 1000],
          [15, 1000],
        ]);

        // The conversation the CLI confirmed, under the released coordinate.
        const saved = yield* until(store.load("bridged-claude-approval"));
        const spawned = lines.find((line) => line["direction"] === "spawn");
        expect(saved?.agentSessionId).toBe(spawned?.["sessionId"]);
        expect(saved?.agentCommand).toBe(
          `node "${join(dir, "adapters", CLAUDE.sha256, "index.js")}"`,
        );
      });
    }

    it("CL12: a turn nobody cancelled publishes the backend's acceptance once", function* () {
      const dir = yield* useTempDirectory("xmd-claude-checkpoint-");
      const log = join(dir, "claude.jsonl");
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [`FAKE_CLAUDE_STREAM_LOG=${log}`]);
      const runtime = createAcpRuntime({
        cwd: dir,
        sessionStore: carriedSessionStore(store, registry, "claude"),
        agentRegistry: registry,
        permissionMode: "approve-all",
        nonInteractivePermissions: "deny",
      });
      yield* ensure(() => until(runtime.shutdown()));
      const handle = yield* until(
        runtime.ensureSession({
          sessionKey: "bridged-claude-checkpoint",
          agent: "claude",
          mode: "persistent",
        }),
      );
      const turn = runtime.startTurn({
        handle,
        text: "say something",
        requestId: "checkpoint",
        mode: "prompt",
      });
      const said: string[] = [];
      for (const event of yield* each(stream(turn.events))) {
        if (event.type === "text_delta" && event.stream === "output") {
          said.push(event.text);
        }
        yield* each.next();
      }
      expect((yield* until(turn.result)).status).toBe("completed");
      expect(said.join("")).toBe("fixture answer");
      // The record is asserting, which is what acceptance promotes it to.
      const saved = yield* until(store.load("bridged-claude-checkpoint"));
      expect(saved?.agentSessionId).toBeDefined();
      expect(saved?.sessionMaterialization).not.toBe("pending");
    });

    it("CL13: a cancelled turn interrupts the CLI and takes it with the worker", function* () {
      const dir = yield* useTempDirectory("xmd-claude-cancel-");
      const log = join(dir, "claude.jsonl");
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [
        `FAKE_CLAUDE_STREAM_LOG=${log}`,
        "FAKE_CLAUDE_STREAM_APPROVAL=tool",
        // The CLI stays busy past its own input, which is what the installed one
        // does while a tool it started is running.
        "FAKE_CLAUDE_STREAM_HOLD=1",
      ]);
      const runtime = createAcpRuntime({
        cwd: dir,
        sessionStore: carriedSessionStore(store, registry, "claude"),
        agentRegistry: registry,
        permissionMode: "approve-all",
        nonInteractivePermissions: "deny",
      });
      yield* ensure(() => until(runtime.shutdown()));
      const handle = yield* until(
        runtime.ensureSession({
          sessionKey: "bridged-claude-cancel",
          agent: "claude",
          mode: "persistent",
        }),
      );
      const turn = runtime.startTurn({
        handle,
        text: "run the thing",
        requestId: "cancel",
        mode: "prompt",
      });
      for (const event of yield* each(stream(turn.events))) {
        if (event.type === "tool_call" && event.tag === "tool_call_update") {
          yield* until(turn.cancel({ reason: "case cancelled the turn" }));
        }
        yield* each.next();
      }
      const result = yield* until(turn.result);
      expect(["cancelled", "completed"]).toContain(result.status);
      // The CLI was asked to stop, which is what lets it leave at all.
      const lines = yield* recorded(log);
      expect(
        lines.some((line) => line["direction"] === "control" && line["subtype"] === "interrupt"),
      ).toBe(true);
    });
  },
);

describe(
  "Tier CL — the route the vendored runtime takes for a worker",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("CL14: recognizes the private launch as the Claude route", function* () {
      const dir = yield* useTempDirectory("xmd-claude-route-");
      const log = join(dir, "claude.jsonl");
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [`FAKE_CLAUDE_STREAM_LOG=${log}`]);
      const previous = process.env["ACPX_CLAUDE_INCLUDE_USER_SETTINGS"];
      process.env["ACPX_CLAUDE_INCLUDE_USER_SETTINGS"] = "1";
      yield* ensure(() => {
        if (previous === undefined) {
          delete process.env["ACPX_CLAUDE_INCLUDE_USER_SETTINGS"];
        } else {
          process.env["ACPX_CLAUDE_INCLUDE_USER_SETTINGS"] = previous;
        }
      });
      const runtime = createAcpRuntime({
        cwd: dir,
        sessionStore: carriedSessionStore(store, registry, "claude"),
        agentRegistry: registry,
        permissionMode: "approve-all",
        nonInteractivePermissions: "deny",
      });
      yield* ensure(() => until(runtime.shutdown()));
      yield* until(
        runtime.ensureSession({
          sessionKey: "bridged-claude-route",
          agent: "claude",
          mode: "persistent",
        }),
      );
      const spawned = (yield* recorded(log)).find((line) => line["direction"] === "spawn");
      // The worker's own process never saw the opt-in, so the only way the CLI
      // reads a person's settings here is the session options the Claude route
      // states — which a launch the runtime did not recognize never carries.
      expect(spawned?.["argv"]).toContain("--setting-sources=user,project,local");
    });
  },
);

/**
 * One scripted ACP worker reporting either identity, for the continuity rows.
 *
 * It answers only what those rows read. A session is one conversation with a
 * fixed native name, so a reopen that checks the native identity again finds
 * the one it saved, and the model selector is there because a configured
 * reconnect replays a selection against it.
 */
const SCRIPTED = `
const mode = process.argv[2];
const fs = require("node:fs");
const note = (entry) => {
  if (process.env.SCRIPT_LOG) {
    fs.appendFileSync(process.env.SCRIPT_LOG, JSON.stringify({ mode, ...entry }) + "\\n");
  }
};
const identity = {
  bridge: {
    agentInfo: { name: "xmd-acp-bridge", title: "Claude", version: ${JSON.stringify(BUILD)} },
    _meta: {
      "executablemd.acp-bridge/v1": {
        backend: "claude",
        adapter: {
          name: "@agentclientprotocol/claude-agent-acp",
          version: ${JSON.stringify(CLAUDE.version)},
        },
      },
    },
  },
  carried: {
    agentInfo: {
      name: "@agentclientprotocol/claude-agent-acp",
      title: "Claude Agent",
      version: ${JSON.stringify(CLAUDE.version)},
    },
  },
}[mode];
let model = "sonnet";
const options = () => [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: model,
    options: [{ value: "sonnet", name: "Sonnet" }, { value: "opus", name: "Opus" }] },
];
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const update = (sessionId, body) =>
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: body } });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) respond(JSON.parse(line));
  }
});
function respond(request) {
  if (request.id === undefined) return;
  note({ method: request.method });
  if (request.method === "initialize") {
    reply(request.id, {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: {},
        sessionCapabilities: { resume: {} },
      },
      authMethods: [],
      ...identity,
    });
  } else if (
    request.method === "session/new" ||
    request.method === "session/load" ||
    request.method === "session/resume"
  ) {
    reply(request.id, {
      sessionId: "acp-claude-1",
      configOptions: options(),
      _meta: { agentSessionId: "native-claude-1" },
    });
  } else if (request.method === "session/set_config_option") {
    if (request.params.configId === "model") model = request.params.value;
    reply(request.id, { configOptions: options() });
  } else if (request.method === "session/prompt") {
    update(request.params.sessionId, {
      sessionUpdate: "session_info_update",
      _meta: { "executablemd.session-materialization/v1": { state: "accepted" } },
    });
    update(request.params.sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "answer" },
    });
    reply(request.id, { stopReason: "end_turn" });
  } else {
    send({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "unsupported" } });
  }
}
`;

describe(
  "Tier CL — one conversation across the worker and the carried archive",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const [first, second] of [
      ["bridge", "carried"],
      ["carried", "bridge"],
    ] as const) {
      it(`CL15: a ${first} conversation continues as a ${second} one`, function* () {
        const dir = yield* useTempDirectory("xmd-claude-continuity-");
        const worker = join(dir, "worker.cjs");
        yield* writeTextFile(worker, SCRIPTED);
        const store = createAcpxSessionStore(dir);
        const asked = join(dir, "asked.jsonl");
        const entry = join(dir, "adapters", CLAUDE.sha256, "index.js");
        const sessionKey = "claude-both-directions";

        /** One released coordinate, two live launches: what a bridged copy has. */
        function registryFor(identity: "bridge" | "carried"): AcpAgentRegistry {
          return {
            resolve: () =>
              tagCarriedAgentArgv({
                legacyCommand: `node "${entry}"`,
                argv: ["node", entry],
                live: ["/usr/bin/env", `SCRIPT_LOG=${asked}`, "node", worker, identity],
                ...(identity === "bridge" ? { bridge: BUILD } : {}),
              }),
            list: () => ["claude"],
          };
        }

        function* leg(identity: "bridge" | "carried", text: string): Operation<void> {
          const registry = registryFor(identity);
          const runtime = createAcpRuntime({
            cwd: dir,
            sessionStore: carriedSessionStore(store, registry, "claude"),
            agentRegistry: registry,
            permissionMode: "deny-all",
            nonInteractivePermissions: "deny",
          });
          yield* ensure(() => until(runtime.shutdown()));
          const existing = yield* until(store.load(sessionKey));
          const handle = yield* until(
            runtime.ensureSession({
              sessionKey,
              agent: "claude",
              mode: "persistent",
              ...(existing === undefined
                ? {}
                : {
                    resumeSessionId: existing.acpSessionId,
                    ...(existing.agentSessionId === undefined
                      ? {}
                      : { expectedAgentSessionId: existing.agentSessionId }),
                  }),
            }),
          );
          const turn = runtime.startTurn({ handle, text, requestId: text, mode: "prompt" });
          for (const _event of yield* each(stream(turn.events))) {
            yield* each.next();
          }
          expect([text, (yield* until(turn.result)).status]).toEqual([text, "completed"]);
          yield* until(runtime.close({ handle, reason: "end of leg" }));
        }

        yield* leg(first, "first");
        const opened = yield* until(store.load(sessionKey));
        expect(opened?.agentSessionId).toBe("native-claude-1");
        expect(opened?.agentCommand).toBe(`node "${entry}"`);

        yield* leg(second, "second");
        const continued = yield* until(store.load(sessionKey));
        // One conversation throughout, whichever program served which leg: the
        // released coordinate the key and route are named by, the native
        // identity the reopen was required to find, and the ACP record itself.
        expect(continued?.agentCommand).toBe(`node "${entry}"`);
        expect(continued?.agentSessionId).toBe(opened?.agentSessionId);
        expect(continued?.acpSessionId).toBe(opened?.acpSessionId);
        // And the second program reopened that conversation rather than
        // starting one of its own, which is what continuing it means.
        const methods = (yield* recorded(asked)).map((line) => [line["mode"], line["method"]]);
        expect(methods.filter(([, method]) => method === "session/new")).toEqual([
          [first, "session/new"],
        ]);
        expect(
          methods.filter(([, method]) => method === "session/resume" || method === "session/load"),
        ).toEqual([[second, expect.any(String)]]);
      });
    }
  },
);

describe(
  "Tier CL — reopening the exact conversation the CLI confirmed",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("CL16: attaches to the native identity it saved, with no turn spent on it", function* () {
      const dir = yield* useTempDirectory("xmd-claude-attach-");
      const log = join(dir, "claude.jsonl");
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [`FAKE_CLAUDE_STREAM_LOG=${log}`]);
      const sessionKey = "bridged-claude-attach";

      function* leg(text: string): Operation<void> {
        const runtime = createAcpRuntime({
          cwd: dir,
          sessionStore: carriedSessionStore(store, registry, "claude"),
          agentRegistry: registry,
          permissionMode: "approve-all",
          nonInteractivePermissions: "deny",
        });
        yield* ensure(() => until(runtime.shutdown()));
        const existing = yield* until(store.load(sessionKey));
        const handle = yield* until(
          runtime.ensureSession({
            sessionKey,
            agent: "claude",
            mode: "persistent",
            ...(existing === undefined
              ? {}
              : {
                  resumeSessionId: existing.acpSessionId,
                  // The exact native identity: a reopen that found another one
                  // refuses rather than continuing a different conversation.
                  ...(existing.agentSessionId === undefined
                    ? {}
                    : { expectedAgentSessionId: existing.agentSessionId }),
                }),
          }),
        );
        const turn = runtime.startTurn({ handle, text, requestId: text, mode: "prompt" });
        for (const _event of yield* each(stream(turn.events))) {
          yield* each.next();
        }
        expect([text, (yield* until(turn.result)).status]).toEqual([text, "completed"]);
        yield* until(runtime.close({ handle, reason: "end of leg" }));
      }

      yield* leg("first");
      const opened = yield* until(store.load(sessionKey));
      yield* leg("second");
      const continued = yield* until(store.load(sessionKey));

      const lines = yield* recorded(log);
      const spawns = lines.filter((line) => line["direction"] === "spawn");
      expect(spawns.length).toBe(2);
      const identity = String(spawns[0]!["sessionId"]);
      const argv = (entry: Record<string, unknown>): string[] =>
        (Array.isArray(entry["argv"]) ? entry["argv"] : []).map((one) => String(one));
      // The first conversation named itself; the second asked the CLI for that
      // exact one back, which is the identity the record already held.
      expect(argv(spawns[0]!)).toContain(`--session-id=${identity}`);
      expect(argv(spawns[1]!)).toContain(`--resume=${identity}`);
      expect([opened?.agentSessionId, continued?.agentSessionId]).toEqual([identity, identity]);
      // Two turns asked for, two prompts queued: attaching to the saved identity
      // costs no turn of its own.
      expect(lines.filter((line) => line["direction"] === "prompt").length).toBe(2);
    });

    it("CL17: leaves no CLI behind when the worker ends", function* () {
      const dir = yield* useTempDirectory("xmd-claude-teardown-");
      const log = join(dir, "claude.jsonl");
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [
        `FAKE_CLAUDE_STREAM_LOG=${log}`,
        "FAKE_CLAUDE_STREAM_APPROVAL=tool",
        // The CLI stays busy past its own input, which is what the installed one
        // does while a tool it started is still running.
        "FAKE_CLAUDE_STREAM_HOLD=1",
      ]);
      const runtime = createAcpRuntime({
        cwd: dir,
        sessionStore: carriedSessionStore(store, registry, "claude"),
        agentRegistry: registry,
        permissionMode: "approve-all",
        nonInteractivePermissions: "deny",
      });
      const handle = yield* until(
        runtime.ensureSession({
          sessionKey: "bridged-claude-teardown",
          agent: "claude",
          mode: "persistent",
        }),
      );
      const turn = runtime.startTurn({
        handle,
        text: "run the thing",
        requestId: "teardown",
        mode: "prompt",
      });
      // Wait until the CLI is holding a turn open, so the shutdown below is the
      // one case the escalation exists for.
      yield* until(turn.cancel({ reason: "case cancelled the turn" }));
      for (const _event of yield* each(stream(turn.events))) {
        yield* each.next();
      }
      yield* until(turn.result);
      const spawned = (yield* recorded(log)).find((line) => line["direction"] === "spawn");
      const pid = Number(spawned?.["pid"]);
      expect(Number.isInteger(pid)).toBe(true);

      yield* until(runtime.shutdown());
      // The child the worker started is gone with it: nothing the worker ran
      // outlives the host that asked for it.
      const gone = function* (): Operation<boolean> {
        for (let attempt = 0; attempt < 50; attempt += 1) {
          try {
            process.kill(pid, 0);
          } catch {
            return true;
          }
          yield* sleep(100);
        }
        return false;
      };
      expect(yield* gone()).toBe(true);
    });
  },
);

describe(
  "Tier CL — the flags one conversation is told to run under",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("CL18: states an effort level the way the installed CLI takes one", function* () {
      const dir = yield* useTempDirectory("xmd-claude-effort-");
      const log = join(dir, "claude.jsonl");
      // A workspace that states an effort level, which is what makes the worker
      // tell the CLI anything about flags at all.
      yield* ensureDir(join(dir, ".claude"));
      yield* writeTextFile(
        join(dir, ".claude", "settings.json"),
        JSON.stringify({ effortLevel: "high" }),
      );
      const store = createAcpxSessionStore(dir);
      const registry = bridgedRegistry(dir, [`FAKE_CLAUDE_STREAM_LOG=${log}`]);
      const runtime = createAcpRuntime({
        cwd: dir,
        sessionStore: carriedSessionStore(store, registry, "claude"),
        agentRegistry: registry,
        permissionMode: "approve-all",
        nonInteractivePermissions: "deny",
      });
      yield* ensure(() => until(runtime.shutdown()));
      const handle = yield* until(
        runtime.ensureSession({
          sessionKey: "bridged-claude-effort",
          agent: "claude",
          mode: "persistent",
        }),
      );
      // The CLI answered rather than refused: the double rejects a payload that
      // is not wrapped in `settings`, in the installed CLI's own words, so a
      // session opening at all is the assertion that the shape is the real one.
      const applied = (yield* recorded(log)).filter((line) => line["direction"] === "settings");
      expect(applied.map((line) => line["applied"])).toEqual([{ effortLevel: "high" }]);

      // A later change reaches the same place, and the CLI reports what it is
      // now running under rather than only what changed.
      yield* until(runtime.setConfigOption?.({ handle, key: "effort", value: "low" }));
      const after = (yield* recorded(log)).filter((line) => line["direction"] === "settings");
      expect(after.map((line) => [line["applied"], line["effective"]])).toEqual([
        [{ effortLevel: "high" }, { effortLevel: "high" }],
        [{ effortLevel: "low" }, { effortLevel: "low" }],
      ]);
    });
  },
);

describe(
  "Tier CL — a conversation whose identity the CLI cannot confirm",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const confirmation of ["failed", "mismatch", "wrong-event", "conflicting"] as const) {
      it(`CL19: refuses a ${confirmation} SessionStart answer and keeps no CLI`, function* () {
        const dir = yield* useTempDirectory(`xmd-claude-${confirmation}-`);
        const log = join(dir, "claude.jsonl");
        const worker = yield* useWorker([
          `CLAUDE_CODE_EXECUTABLE=${FAKE_CLAUDE}`,
          `FAKE_CLAUDE_STREAM_LOG=${log}`,
          `FAKE_CLAUDE_STREAM_CONFIRMATION=${confirmation}`,
        ]);
        yield* worker.request("initialize", CLIENT);
        let refusal: string | undefined;
        try {
          yield* worker.request("session/new", { cwd: dir, mcpServers: [] });
        } catch (error) {
          refusal = String(error);
        }
        // The carried adapter's own words for the same answers it refuses: one
        // for a hook that answered wrongly, one for a CLI that answered nothing.
        expect(refusal).toContain(
          confirmation === "wrong-event"
            ? "Claude SessionStart identity confirmation missing"
            : "Claude SessionStart identity confirmation failed",
        );
        // Nothing was put to a conversation that never opened.
        const lines = yield* recorded(log);
        expect(lines.filter((line) => line["direction"] === "prompt")).toEqual([]);
        // The CLI the refusal started does not outlive it.
        const pid = Number(lines.find((line) => line["direction"] === "spawn")?.["pid"]);
        expect(Number.isInteger(pid)).toBe(true);
        expect(yield* departed(pid)).toBe(true);
      });
    }

    /**
     * A CLI that stays up and simply never answers is the one case this worker
     * cannot tell from a slow one, so it is the host's own session-creation
     * timeout rather than a refusal — the retryable Claude timeout the vendored
     * runtime applies to this route. The row states that contract by observing
     * that the worker is still waiting, and that it answers the moment a real
     * confirmation arrives on another conversation.
     */
    it("CL19: an answer that never comes is the host's timeout, not a refusal", function* () {
      const dir = yield* useTempDirectory("xmd-claude-absent-");
      const log = join(dir, "claude.jsonl");
      const silent = yield* useWorker([
        `CLAUDE_CODE_EXECUTABLE=${FAKE_CLAUDE}`,
        `FAKE_CLAUDE_STREAM_LOG=${log}`,
        "FAKE_CLAUDE_STREAM_CONFIRMATION=absent",
      ]);
      yield* silent.request("initialize", CLIENT);
      const opening = yield* spawn(function* () {
        return yield* silent.request("session/new", { cwd: dir, mcpServers: [] });
      });
      yield* sleep(1500);
      // Still open rather than refused: the CLI was started and asked, and the
      // worker is waiting for an answer it has no way to call wrong.
      const lines = yield* recorded(log);
      expect(lines.some((line) => line["direction"] === "spawn")).toBe(true);
      expect(lines.filter((line) => line["direction"] === "prompt")).toEqual([]);
      yield* opening.halt();

      // The same worker, a confirming CLI: a session opens and answers, so the
      // wait above is about the answer and not about this path.
      const answering = yield* useWorker([
        `CLAUDE_CODE_EXECUTABLE=${FAKE_CLAUDE}`,
        `FAKE_CLAUDE_STREAM_LOG=${join(dir, "answered.jsonl")}`,
      ]);
      yield* answering.request("initialize", CLIENT);
      const opened = yield* answering.request("session/new", { cwd: dir, mcpServers: [] });
      expect(typeof opened["sessionId"]).toBe("string");
    });
  },
);

describe(
  "Tier CL — what a cancelled turn leaves the CLI holding",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("CL20: answers an outstanding question before interrupting, and takes the next turn", function* () {
      const dir = yield* useTempDirectory("xmd-claude-aborted-");
      const log = join(dir, "claude.jsonl");
      const asked = withResolvers<void>();
      const worker = yield* useWorker(
        [
          `CLAUDE_CODE_EXECUTABLE=${FAKE_CLAUDE}`,
          `FAKE_CLAUDE_STREAM_LOG=${log}`,
          "FAKE_CLAUDE_STREAM_APPROVAL=tool",
          // The CLI holds the turn open around its question, which is what the
          // installed one does while it waits for a decision.
          "FAKE_CLAUDE_STREAM_HOLD=1",
        ],
        (method) => {
          if (method !== "session/request_permission") {
            return {};
          }
          // Nobody answers this one: it is outstanding when the turn is
          // cancelled, which is the case this row exists for.
          asked.resolve();
          return undefined;
        },
      );
      yield* worker.request("initialize", CLIENT);
      const opened = yield* worker.request("session/new", { cwd: dir, mcpServers: [] });
      const sessionId = String(opened["sessionId"]);
      const turn = yield* spawn(function* () {
        return yield* worker.request("session/prompt", {
          sessionId,
          prompt: [{ type: "text", text: "run the thing" }],
        });
      });
      yield* asked.operation;
      worker.notify("session/cancel", { sessionId });
      const answer = yield* turn;
      expect(answer["stopReason"]).toBe("cancelled");

      const lines = yield* recorded(log);
      // The CLI was told the question is dead, in the carried adapter's words,
      // and was interrupted rather than only being told.
      expect(
        lines.filter((line) => line["direction"] === "refusal").map((one) => one["error"]),
      ).toEqual(["Tool use aborted"]);
      expect(
        lines.some((line) => line["direction"] === "control" && line["subtype"] === "interrupt"),
      ).toBe(true);
      // Nothing was decided: a cancelled turn authorizes no tool use at all.
      expect(lines.filter((line) => line["direction"] === "decision")).toEqual([]);

      // The conversation is still usable, which is what draining the cancelled
      // turn's own result is for: the next turn reaches the CLI and is asked
      // about, and this CLI holds every turn it is given open, so the row
      // cancels that one too rather than waiting for an answer it will not give.
      const again = yield* spawn(function* () {
        return yield* worker.request("session/prompt", {
          sessionId,
          prompt: [{ type: "text", text: "ask again" }],
        });
      });
      const asking = function* (): Operation<number> {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          if (worker.asked.length > 1) {
            return worker.asked.length;
          }
          yield* sleep(100);
        }
        return worker.asked.length;
      };
      expect(yield* asking()).toBe(2);
      expect((yield* recorded(log)).filter((line) => line["direction"] === "prompt").length).toBe(
        2,
      );
      worker.notify("session/cancel", { sessionId });
      expect((yield* again)["stopReason"]).toBe("cancelled");
      expect(
        (yield* recorded(log)).filter(
          (line) => line["direction"] === "control" && line["subtype"] === "interrupt",
        ).length,
      ).toBe(2);
    });
  },
);

describe(
  "Tier CL — updates a client can actually read",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    /**
     * A turn whose CLI never says how large the context window is.
     *
     * The shared stand-in answers a fresh conversation with usage and no window
     * — no `modelUsage` on the result, and no context report asked for on a
     * conversation that was not reopened. The carried adapter reports a window
     * regardless, because `used` without `size` is not a reading the protocol
     * has: a client validating the notification refuses it as invalid params
     * and the turn's own report is lost.
     */
    it("CL21: reports context usage the protocol can read when the CLI names no window", function* () {
      const dir = yield* useTempDirectory("xmd-claude-window-");
      const state = join(dir, "State Claude");
      yield* ensureDir(state);
      const worker = yield* useWorker([
        `CLAUDE_CODE_EXECUTABLE=${SHARED_CLAUDE}`,
        `FAKE_CLAUDE_LOG=${join(dir, "events.jsonl")}`,
        // The stateful stand-in the Windows journey runs, which is what makes
        // this a conversation with a model catalog and no window report.
        `FAKE_CLAUDE_STATE_DIR=${state}`,
        "FAKE_CLAUDE_REPLY=win-claude-answer",
      ]);
      yield* worker.request("initialize", CLIENT);
      const opened = yield* worker.request("session/new", { cwd: dir, mcpServers: [] });
      const answered = yield* worker.request("session/prompt", {
        sessionId: String(opened["sessionId"]),
        prompt: [{ type: "text", text: "turn one" }],
      });
      expect(answered["stopReason"]).toBe("end_turn");

      const usage = worker.notified
        .filter((one) => one["method"] === "session/update")
        .map((one) => Object(Object(one["params"])["update"]) as Record<string, unknown>)
        .filter((one) => one["sessionUpdate"] === "usage_update");
      expect(usage.length).toBeGreaterThan(0);

      // Every member the protocol requires of this update, as the installed
      // schema states them — the client refuses the whole notification when one
      // is missing, which is the stderr the Windows journey reported.
      const schema = JSON.parse(yield* readTextFile(ACP_SCHEMA)) as Record<string, unknown>;
      const required = Object(
        Object(Object(schema["$defs"])["UsageUpdate"])["required"],
      ) as string[];
      expect(required).toEqual(expect.arrayContaining(["used", "size"]));
      for (const one of usage) {
        expect([one["sessionUpdate"], required.filter((name) => !(name in one))]).toEqual([
          "usage_update",
          [],
        ]);
        expect([typeof one["used"], typeof one["size"]]).toEqual(["number", "number"]);
        expect(Number.isInteger(one["size"]) && Number(one["size"]) > 0).toBe(true);
      }
    });
  },
);
