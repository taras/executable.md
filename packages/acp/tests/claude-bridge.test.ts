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
import { readTextFile } from "@effectionx/fs";
import { each, ensure, stream, until } from "effection";
import type { Operation } from "effection";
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
    expect(adapterBridgeProgram([...claude].slice(1), bridges(BUILD))).toBe("claude");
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
const FAKE_CLAUDE = fileURLToPath(new URL("./fixtures/fake-claude-cli.cjs", import.meta.url));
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
          `FAKE_CLAUDE_LOG=${log}`,
          "FAKE_CLAUDE_APPROVAL=tool",
          "FAKE_CLAUDE_COMPACTION=1",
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
      const registry = bridgedRegistry(dir, [`FAKE_CLAUDE_LOG=${log}`]);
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
        `FAKE_CLAUDE_LOG=${log}`,
        "FAKE_CLAUDE_APPROVAL=tool",
        // The CLI stays busy past its own input, which is what the installed one
        // does while a tool it started is running.
        "FAKE_CLAUDE_HOLD=1",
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
      const registry = bridgedRegistry(dir, [`FAKE_CLAUDE_LOG=${log}`]);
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
