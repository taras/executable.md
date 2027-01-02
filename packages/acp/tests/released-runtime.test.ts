import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { cliRuntime } from "@executablemd/test-support/launch";
import {
  scoped,
  allSettled,
  createChannel,
  each,
  ensure,
  sleep,
  spawn,
  stream,
  until,
  useScope,
  withResolvers,
} from "effection";
import { ensureDir, readTextFile, rm, walk, writeTextFile } from "@effectionx/fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createAcpRuntime, resolveAgentCommand } from "../src/acpx-runtime.ts";
import type {
  AcpRuntime,
  AcpRuntimeEnsureInput,
  AcpRuntimeEvent,
  AcpRuntimeOptions,
  AcpRuntimeTurn,
  AcpSessionRecord,
} from "../src/acpx-runtime.ts";
import { retainedSession } from "../src/session-store.ts";
import { createAcpxProvider } from "../src/provider.ts";
import { registerComponents, useNormalizedOutput } from "@executablemd/core";
import { Agent, configurationOf } from "@executablemd/agent/api";
import {
  agentIdentityComponents,
  installAgentComponents,
  parsePromptRecord,
} from "@executablemd/agent/host";
import type { AgentPromptEvent, Session } from "@executablemd/agent/api";
import { executeInstalled } from "@executablemd/core/host";
import {
  InMemoryStream,
  parseDurableEvent,
  protocolToEffection,
  serializeDurableEvent,
} from "@executablemd/durable-streams";
import { applySessionConfiguration } from "../src/session-configuration.ts";
import { checkpointFromResult } from "../src/checkpoint.ts";
import { consumeTurn } from "../src/events.ts";
import { makeRecord } from "./helpers.ts";
import {
  LiveSessionCheckpoint,
  runPromptTurn,
} from "../vendor/acpx/generated/queue-owner-runtime-516db15c.js";

import {
  AGENT_SOURCE,
  READABLE_REASON,
  STANDARD_AGENT_SOURCE,
  SYNTHETIC_CREDENTIAL,
  readPeerMethods,
  world,
} from "./released-peer.ts";
import Capture, { props as captureProps } from "./fixtures/capture-component.ts";

const OWNER = "packages/acp/tests/released-runtime.test.ts";

function* runtimeWorld() {
  const current = yield* world();
  const runtime = createAcpRuntime({
    cwd: current.dir,
    sessionStore: current.store,
    agentRegistry: current.registry,
    permissionMode: "deny-all",
    nonInteractivePermissions: "deny",
  });
  yield* ensure(() => until(runtime.shutdown()));
  const handle = yield* until(
    runtime.ensureSession({
      sessionKey: "released",
      agent: "scribe",
      mode: "persistent",
    }),
  );
  return { ...current, runtime, handle };
}

describe("Released peer launch", { sanitizeOps: false, sanitizeResources: false }, () => {
  it("runs under Bun with no other runtime on PATH, and under Node for the other hosts", function* () {
    const current = yield* world(true);
    const bun = cliRuntime() === "bun";
    const witness = join(current.dir, "peer-runtime");
    yield* writeTextFile(
      current.agent,
      `require("node:fs").writeFileSync(${JSON.stringify(witness)}, ` +
        `process.versions.bun ? "bun" : process.versions.deno ? "deno" : "node");\n${AGENT_SOURCE}`,
    );
    const emptyPath = join(current.dir, "empty-path");
    yield* ensureDir(emptyPath);
    const runtime = createAcpRuntime({
      cwd: current.dir,
      sessionStore: current.store,
      agentRegistry: current.registry,
      permissionMode: "deny-all",
      nonInteractivePermissions: "deny",
      ...(bun ? { agentProcessEnv: { PATH: emptyPath } } : {}),
    });
    yield* ensure(() => until(runtime.shutdown()));
    const handle = yield* until(
      runtime.ensureSession({ sessionKey: "peer-launch", agent: "scribe", mode: "persistent" }),
    );
    const turn = runtime.startTurn({ handle, text: "hello", mode: "prompt", requestId: "launch" });
    let reply = "";
    for (const event of yield* each(stream(turn.events))) {
      if (event.type === "text_delta") {
        reply += event.text;
      }
      yield* each.next();
    }
    expect((yield* until(turn.result)).status).toBe("completed");
    expect(reply).toBe("answer:hello");
    expect(yield* readTextFile(witness)).toBe(bun ? "bun" : "node");
    expect(
      (yield* readPeerMethods(join(current.dir, "methods.jsonl"))).map(([method]) => method),
    ).toEqual(["session/new", "session/prompt"]);
  });
});

describe("1895 structured compaction", () => {
  it("keeps completion identity per turn, filters non-completions and preserves reply text", function* () {
    const base = yield* world();
    const updates = [
      { sessionUpdate: "compaction_update", compactionId: "a", status: "in_progress" },
      {
        sessionUpdate: "compaction_summary_chunk",
        compactionId: "a",
        content: { type: "text", text: "summary" },
      },
      { sessionUpdate: "compaction_update", compactionId: "failed", status: "failed" },
      { sessionUpdate: "compaction_update", compactionId: "cancelled", status: "cancelled" },
      { sessionUpdate: "compaction_update", compactionId: "a", status: "completed" },
      { sessionUpdate: "compaction_update", compactionId: "a", status: "completed" },
      { sessionUpdate: "compaction_update", compactionId: "b", status: "completed" },
    ];
    yield* writeTextFile(
      base.agent,
      AGENT_SOURCE.replace(
        'if (text !== "no-accept")',
        updates.map((value) => `update(${JSON.stringify(value)});`).join("\n") +
          '\nif (text !== "no-accept")',
      ),
    );
    const runtime = createAcpRuntime({
      cwd: base.dir,
      sessionStore: base.store,
      agentRegistry: base.registry,
      permissionMode: "deny-all",
      nonInteractivePermissions: "deny",
    });
    yield* ensure(() => until(runtime.shutdown()));
    const handle = yield* until(
      runtime.ensureSession({ sessionKey: "released", agent: "scribe", mode: "persistent" }),
    );
    const current = { ...base, runtime, handle };
    for (const requestId of ["first", "second"]) {
      const turn = current.runtime.startTurn({
        handle: current.handle,
        text: "hello",
        mode: "prompt",
        requestId,
      });
      const channel = createChannel<AgentPromptEvent, string>();
      const subscription = yield* channel;
      const task = yield* spawn(() =>
        consumeTurn(
          turn,
          { agent: "scribe", session: { sessionKey: "released", cwd: current.dir } },
          channel,
          () => {},
        ),
      );
      const events: AgentPromptEvent[] = [];
      let next = yield* subscription.next();
      while (!next.done) {
        events.push(next.value);
        next = yield* subscription.next();
      }
      yield* task;
      expect(events.filter((event) => event.type === "context_compacted")).toHaveLength(2);
      expect(next.value).toBe("answer:hello");
    }
  });
});

describe("Client version", { sanitizeOps: false, sanitizeResources: false }, () => {
  it("tells an agent the version of the package the runtime is in", function* () {
    const current = yield* world();
    const log = join(current.dir, "client.json");
    const recorder = fileURLToPath(new URL("./fixtures/client-recorder.cjs", import.meta.url));
    const runtime = createAcpRuntime({
      cwd: current.dir,
      sessionStore: current.store,
      agentRegistry: {
        resolve: () => [cliRuntime() === "bun" ? process.execPath : "node", recorder, log],
        list: () => ["recorder"],
      },
      permissionMode: "deny-all",
      nonInteractivePermissions: "deny",
    });
    yield* ensure(() => until(runtime.shutdown()));
    yield* until(
      runtime.ensureSession({ sessionKey: "version", agent: "recorder", mode: "persistent" }),
    );

    const manifest = fileURLToPath(new URL("../package.json", import.meta.url));
    expect(JSON.parse(yield* readTextFile(log))).toEqual({
      name: "acpx",
      version: JSON.parse(yield* readTextFile(manifest)).version,
    });
  });
});

describe("Session information", { sanitizeOps: false, sanitizeResources: false }, () => {
  beforeEach(journalBeforeEach(OWNER));
  it("SI: standard public configured sessions retain loading identity through close and load", function* () {
    const current = yield* world(true);
    yield* writeTextFile(current.agent, STANDARD_AGENT_SOURCE);
    const sessionKey = "public-standard";
    let held: Session | undefined;
    let hostCalls = 0;
    let started = 0;
    function* run(existing: boolean, text: string) {
      return yield* scoped(function* () {
        yield* installAgentComponents({
          defaultAgent: "scribe",
          rootProvider: {
            options: { defaultAgent: "scribe", permissionMode: "deny-all" },
            factory: createAcpxProvider({
              sessionStore: current.store,
              agentRegistry: current.registry,
              advertiseNativeLaunch: [],
              advertiseClientNativeAttachment: [],
              *agentCwd() {
                return current.dir;
              },
              sessions: {
                *requestSession() {
                  return { sessionKey, cwd: current.dir, state: existing ? "existing" : "new" };
                },
                *recordSessionIdentity(_details, identity) {
                  expect((yield* retainedSession(current.store, sessionKey))?.acpSessionId).toBe(
                    identity.acpSessionId,
                  );
                  expect(identity.agentSessionId).toBe(undefined);
                  expect(started).toBe(existing ? 1 : 0);
                  hostCalls++;
                },
              },
            }),
          },
        });
        let resolved: Session | undefined;
        yield* Agent.around({
          *session(args, next) {
            const session = yield* next(...args);
            resolved = session;
            if (!existing) {
              held = session;
              expect(session.identity).toBe(undefined);
              const before = yield* retainedSession(current.store, sessionKey);
              for (let i = 0; i < 10; i++) {
                expect(JSON.parse(JSON.stringify(session)).identity).toBe(undefined);
                expect({ ...session }.identity).toBe(undefined);
              }
              expect(yield* retainedSession(current.store, sessionKey)).toEqual(before);
              expect(before).toBe(undefined);
              expect(hostCalls).toBe(0);
            } else {
              expect(session.identity).toEqual(held?.identity);
            }
            return session;
          },
          *prompt(args, next) {
            const source = yield* next(...args);
            return {
              *[Symbol.iterator]() {
                const subscription = yield* source;
                return {
                  *next() {
                    const event = yield* subscription.next();
                    if (!event.done && event.value.type === "started") {
                      started++;
                      expect(hostCalls).toBeGreaterThan(existing ? 1 : 0);
                      expect(event.value.session).toBe(resolved);
                      expect(configurationOf(event.value.session)).toEqual({
                        model: "selected",
                        effort: "xhigh",
                      });
                      expect(event.value.session.identity).toEqual({
                        kind: "acpx.acpSessionId",
                        value: "fixed-session",
                      });
                      expect(event.value.session.agentSessionId).toBe(undefined);
                      expect(Object.isFrozen(event.value.session.identity)).toBe(true);
                      const admissions = hostCalls;
                      const io = { ...current.storeCalls };
                      const history = journal.snapshot();
                      for (let i = 0; i < 10; i++) {
                        expect(JSON.parse(JSON.stringify(event.value.session)).identity).toEqual(
                          held?.identity,
                        );
                        expect({ ...event.value.session }.agentSessionId).toBe(undefined);
                      }
                      expect(hostCalls).toBe(admissions);
                      expect(current.storeCalls).toEqual(io);
                      expect(journal.snapshot()).toEqual(history);
                    }
                    return event;
                  },
                };
              },
            };
          },
        });
        const doc = join(current.dir, "standard.md");
        yield* writeTextFile(
          doc,
          `<Agent name="scribe"><Session name="review" model="selected" effort="xhigh"><Prompt text="${text}" /></Session></Agent>`,
        );
        yield* useNormalizedOutput();
        const journal = yield* useJournalStream(doc);
        const execution = yield* executeInstalled({ path: doc, stream: journal }, [
          { components: agentIdentityComponents() },
        ]);
        const output = yield* execution.output;
        while (!(yield* output.next()).done) {}
        return { result: yield* execution, history: journal.snapshot() };
      });
    }
    expect((yield* run(false, "marker")).result.ok).toBe(true);
    const saved = held?.identity;
    expect(saved).toEqual({ kind: "acpx.acpSessionId", value: "fixed-session" });
    const before = yield* until(current.store.load(sessionKey));
    const methods = yield* readTextFile(join(current.dir, "methods.jsonl"));
    expect(
      methods
        .trim()
        .split("\n")
        .map((line) => methodReport.parse(JSON.parse(line)).method),
    ).toEqual([
      "session/new",
      "session/set_config_option",
      "session/set_config_option",
      "session/prompt",
    ]);
    for (let i = 0; i < 10; i++) {
      expect(held?.identity).toBe(saved);
      expect(JSON.parse(JSON.stringify(held)).identity).toEqual(saved);
      expect({ ...held }.identity).toBe(saved);
    }
    expect(yield* readTextFile(join(current.dir, "methods.jsonl"))).toBe(methods);
    const continued = yield* run(true, "recall-fail");
    expect(continued.result.ok).toBe(false);
    expect(JSON.stringify(continued.history)).toContain("answer:recall-fail:marker");
    expect(held?.identity).toBe(saved);
    const after = yield* until(current.store.load(sessionKey));
    expect(after?.acpSessionId).toBe(before?.acpSessionId);
    expect(after?.messages.slice(0, before?.messages.length)).toEqual(before?.messages);
    const delta = (yield* readTextFile(join(current.dir, "methods.jsonl"))).slice(methods.length);
    const reports = delta
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => methodReport.parse(JSON.parse(line)));
    expect(reports.filter((report) => report.method === "session/load")).toEqual([
      expect.objectContaining({ sessionId: "fixed-session" }),
    ]);
    expect(reports.filter((report) => report.method === "session/prompt")).toEqual([
      expect.objectContaining({ sessionId: "fixed-session", text: "recall-fail" }),
    ]);
    const names = reports.map((report) => report.method);
    expect(names).toEqual([
      "session/load",
      "session/set_config_option",
      "session/set_config_option",
      "session/prompt",
    ]);
    expect(started).toBe(2);
  });
});

describe(
  "Unconfirmed Session information",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    beforeEach(journalBeforeEach(OWNER));

    it("a real strong first attempt without acceptance exposes no identity or started event", function* () {
      const current = yield* world(true);
      let retained = 0;
      yield* installAgentComponents({
        defaultAgent: "scribe",
        rootProvider: {
          options: { defaultAgent: "scribe", permissionMode: "deny-all" },
          factory: createAcpxProvider({
            sessionStore: current.store,
            agentRegistry: current.registry,
            nativeAdapters: {
              scribe: {
                launcher: "scribe",
                identity: "provider-returned",
                acceptance: "first-turn-acceptance",
                resume: () => [],
              },
            },
            advertiseNativeLaunch: [],
            advertiseClientNativeAttachment: [],
            *agentCwd() {
              return current.dir;
            },
            sessions: {
              *requestSession() {
                return { sessionKey: "unconfirmed", cwd: current.dir, state: "new" };
              },
              *recordSessionIdentity() {
                retained++;
              },
            },
          }),
        },
      });
      let session: Session | undefined;
      const events: AgentPromptEvent[] = [];
      yield* Agent.around({
        *session(args, next) {
          session = yield* next(...args);
          expect(session.identity).toBe(undefined);
          return session;
        },
        *prompt(args, next) {
          const source = yield* next(...args);
          return {
            *[Symbol.iterator]() {
              const subscription = yield* source;
              return {
                *next() {
                  const event = yield* subscription.next();
                  if (!event.done) {
                    events.push(event.value);
                  }
                  return event;
                },
              };
            },
          };
        },
      });
      const doc = join(current.dir, "uncertain.md");
      yield* writeTextFile(
        doc,
        '<Agent name="scribe"><Session name="uncertain" model="selected"><Prompt text="no-accept" /></Session></Agent>',
      );
      const journal = yield* useJournalStream(doc);
      const execution = yield* executeInstalled({ path: doc, stream: journal }, [
        { components: agentIdentityComponents() },
      ]);
      const output = yield* execution.output;
      while (!(yield* output.next()).done) {}
      const result = yield* execution;
      expect(result.ok).toBe(false);
      expect(events.filter((event) => event.type === "started")).toEqual([]);
      expect(session?.identity).toBe(undefined);
      expect(retained).toBe(0);
      expect(yield* retainedSession(current.store, "unconfirmed")).toMatchObject({
        agentCommand: expect.any(String),
      });
      expect((yield* retainedSession(current.store, "unconfirmed"))?.agentSessionId).toBe(
        undefined,
      );
      const methods = yield* readTextFile(join(current.dir, "methods.jsonl"));
      expect(
        methods
          .trim()
          .split("\n")
          .map((line) => methodReport.parse(JSON.parse(line)).method)
          .filter((method) => method === "session/prompt"),
      ).toHaveLength(1);
    });
  },
);

describe(
  "released ACPX production consumers",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    beforeEach(journalBeforeEach(OWNER));

    const roleControls = [
      {
        name: "workflow role deny lists and environment",
        sessionOptions: {
          disallowedTools: ["ScheduleWakeup", "Monitor"],
          env: { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" },
        },
      },
      { name: "an explicitly empty deny list", sessionOptions: { disallowedTools: [] } },
      { name: "an ordinary session's absent deny list", sessionOptions: undefined },
    ];
    for (const controls of roleControls) {
      it(`${controls.name}: retained across a cold reopen without being resupplied`, function* () {
        const current = yield* world(true);
        yield* writeTextFile(join(current.dir, "methods.jsonl"), "");
        const expected = controls.sessionOptions?.disallowedTools;
        for (const reopened of [false, true]) {
          yield* scoped(function* () {
            const runtime = createAcpRuntime({
              cwd: current.dir,
              sessionStore: current.store,
              agentRegistry: current.registry,
              permissionMode: "deny-all",
            });
            yield* ensure(() => until(runtime.shutdown()));
            const handle = yield* until(
              runtime.ensureSession({
                sessionKey: "controlled-role",
                agent: "scribe",
                mode: "persistent",
                ...(reopened || controls.sessionOptions === undefined
                  ? {}
                  : { sessionOptions: controls.sessionOptions }),
              }),
            );
            const turn = runtime.startTurn({
              handle,
              text: "hello",
              mode: "prompt",
              requestId: reopened ? "continued" : "initial",
            });
            for (const _event of yield* each(stream(turn.events))) {
              yield* each.next();
            }
            expect((yield* until(turn.result)).status).toBe("completed");
            const record = yield* until(current.store.load("controlled-role"));
            expect(record?.acpx?.session_options?.disallowed_tools).toEqual(expected);
            expect(record?.acpx?.session_options?.env).toEqual(controls.sessionOptions?.env);
          });
        }
        // What the adapter was told: the deny list on creation, and the same
        // list on the cold load that nobody resupplied it to.
        const text = yield* readTextFile(join(current.dir, "methods.jsonl"));
        const lifecycle = text
          .trim()
          .split("\n")
          .map((line) => methodReport.parse(JSON.parse(line)))
          .filter((report) => ["session/new", "session/load"].includes(report.method))
          .map((report) => ({ method: report.method, disallowedTools: report.disallowedTools }));
        expect(lifecycle).toEqual([
          { method: "session/new", disallowedTools: expected },
          { method: "session/load", disallowedTools: expected },
        ]);
      });
    }

    it("released child environments are snapshots, isolated and absent from retained state", function* () {
      const current = yield* world();
      const parent = process.env.CLAUDE_CODE_EXECUTABLE;
      const auth = process.env.ACPX_AUTH_XMD_TEST_AUTH;
      yield* ensure(() => {
        if (auth === undefined) {
          delete process.env.ACPX_AUTH_XMD_TEST_AUTH;
        } else {
          process.env.ACPX_AUTH_XMD_TEST_AUTH = auth;
        }
      });
      process.env.ACPX_AUTH_XMD_TEST_AUTH = "protected-auth";
      const overlay = {
        CLAUDE_CODE_EXECUTABLE: "bound-first",
        XMD_TEST_AUTH: "overlay-auth",
        XMD_RELEASE_ENV_LOG: join(current.dir, "first-env.json"),
      };
      const first = createAcpRuntime({
        cwd: current.dir,
        sessionStore: current.store,
        agentRegistry: current.registry,
        permissionMode: "deny-all",
        agentProcessEnv: overlay,
      });
      yield* ensure(() => until(first.shutdown()));
      overlay.CLAUDE_CODE_EXECUTABLE = "mutated-after-construction";
      const handle = yield* until(
        first.ensureSession({
          sessionKey: "env-first",
          agent: "scribe",
          mode: "persistent",
          sessionOptions: {
            env: { CLAUDE_CODE_EXECUTABLE: "session-binding", XMD_TEST_AUTH: "session-auth" },
          },
        }),
      );
      const observed: unknown = JSON.parse(yield* readTextFile(overlay.XMD_RELEASE_ENV_LOG));
      expect(observed).toEqual({ bound: "bound-first", auth: "protected-auth" });
      const turn = first.startTurn({ handle, text: "hello", mode: "prompt", requestId: "env" });
      const events: AcpRuntimeEvent[] = [];
      for (const event of yield* each(stream(turn.events))) {
        events.push(event);
        yield* each.next();
      }
      yield* until(turn.result);
      const retained = JSON.stringify({
        record: yield* until(current.store.load("env-first")),
        status: yield* until(first.getStatus({ handle })),
        events,
      });
      expect(retained).not.toContain("bound-first");
      expect(retained).not.toContain("protected-auth");
      expect(retained).not.toContain("overlay-auth");
      expect(retained).not.toContain("XMD_RELEASE_ENV_LOG");
      for (const binding of ["bound-second", undefined]) {
        const log = join(current.dir, binding ?? "absent");
        const runtime = createAcpRuntime({
          cwd: current.dir,
          sessionStore: current.store,
          agentRegistry: current.registry,
          permissionMode: "deny-all",
          agentProcessEnvAllow: ["PATH", "SystemRoot", "WINDIR"],
          agentProcessEnv: {
            XMD_RELEASE_ENV_LOG: log,
            ...(binding === undefined ? {} : { CLAUDE_CODE_EXECUTABLE: binding }),
          },
        });
        yield* ensure(() => until(runtime.shutdown()));
        yield* until(
          runtime.ensureSession({
            sessionKey: binding ?? "env-absent",
            agent: "scribe",
            mode: "persistent",
          }),
        );
        expect(JSON.parse(yield* readTextFile(log))).toEqual({
          bound: binding ?? null,
          auth: "protected-auth",
        });
      }
      expect(process.env.CLAUDE_CODE_EXECUTABLE).toBe(parent);
    });

    it("the provider commits real first-turn acceptance before exposing output", function* () {
      const current = yield* world();
      const retained: string[] = [];
      yield* installAgentComponents({
        defaultAgent: "scribe",
        rootProvider: {
          options: { defaultAgent: "scribe", permissionMode: "deny-all" },
          factory: createAcpxProvider({
            sessionStore: current.store,
            nativeAdapters: {
              scribe: {
                launcher: "scribe",
                identity: "provider-returned",
                acceptance: "first-turn-acceptance",
                resume: () => [],
              },
            },
            agentRegistry: current.registry,
            advertiseNativeLaunch: [],
            advertiseClientNativeAttachment: [],
            *agentCwd() {
              return current.dir;
            },
            sessions: {
              *requestSession() {
                return { sessionKey: "provider", cwd: current.dir, state: "new" };
              },
              *recordSessionIdentity(_details, identity) {
                const saved = yield* retainedSession(current.store, "provider");
                expect(saved?.agentSessionId).toBe(identity.agentSessionId);
                expect(identity.agentSessionId).toMatch(/^native-session-/);
                retained.push(identity.agentSessionId ?? "absent");
              },
            },
          }),
        },
      });
      const doc = join(current.dir, "consumer.md");
      yield* writeTextFile(
        doc,
        '<Agent name="scribe"><Session name="review"><Prompt text="hello" /></Session></Agent>',
      );
      expect(yield* retainedSession(current.store, "provider")).toBe(undefined);
      yield* useNormalizedOutput();
      const journal = yield* useJournalStream(doc);
      const execution = yield* executeInstalled({ path: doc, stream: journal }, [
        { components: agentIdentityComponents() },
      ]);
      const subscription = yield* execution.output;
      let next = yield* subscription.next();
      while (!next.done) {
        next = yield* subscription.next();
      }
      expect(next.value).toContain("answer:hello");
      expect((yield* execution).ok).toBe(true);
      expect(retained).toHaveLength(1);
      const history = JSON.stringify(yield* journal.readAll());
      expect(history).toContain("answer:hello");
      expect(history).not.toContain('"opaque"');
      expect((yield* retainedSession(current.store, "provider"))?.agentCommand).toBe(
        resolveAgentCommand(current.registry, "scribe"),
      );
    });

    it("configuration refreshes the same retained conversation after reconnect", function* () {
      const current = yield* runtimeWorld();
      const options: AcpRuntimeOptions = {
        cwd: current.dir,
        sessionStore: current.store,
        agentRegistry: current.registry,
        permissionMode: "deny-all",
      };
      function configurationTarget(runtime: AcpRuntime) {
        return {
          agent: "scribe",
          sessionKey: "released",
          readStatus: () => until(runtime.getStatus!({ handle: current.handle })),
          *write(key: string, value: string) {
            yield* until(runtime.setConfigOption!({ handle: current.handle, key, value }));
          },
          markUnusable() {
            throw new Error("configuration restoration failed");
          },
        };
      }
      const first = yield* applySessionConfiguration(configurationTarget(current.runtime), {
        model: "selected",
        effort: "xhigh",
      });
      expect(first.model?.set.selected).toBe("selected");
      const identity = current.handle.agentSessionId;
      yield* until(current.runtime.close({ handle: current.handle, reason: "reconnect" }));
      const resumed = createAcpRuntime(options);
      yield* ensure(() => until(resumed.shutdown()));
      const handle = yield* until(
        resumed.ensureSession({ sessionKey: "released", agent: "scribe", mode: "persistent" }),
      );
      expect(handle.agentSessionId).toBe(identity);
      const configured = yield* applySessionConfiguration(configurationTarget(resumed), {
        model: "selected",
        effort: "xhigh",
      });
      expect(configured.model?.set.selected).toBe("selected");
      expect(configured.effort?.set.selected).toBe("xhigh");
    });

    it("only a completed real response carries a checkpoint through the production consumer", function* () {
      const current = yield* runtimeWorld();
      for (const text of ["hello", "cancel", "fail"]) {
        const turn = current.runtime.startTurn({
          handle: current.handle,
          text,
          mode: "prompt",
          requestId: text,
        });
        const channel = createChannel<import("@executablemd/agent/api").AgentPromptEvent, string>();
        const subscription = yield* channel;
        const checkpoints: unknown[] = [];
        yield* spawn(() =>
          consumeTurn(
            turn,
            { agent: "scribe", session: { sessionKey: "released", cwd: current.dir } },
            channel,
            () => {},
            undefined,
            (_terminal, token) => {
              checkpoints.push(token);
            },
          ),
        );
        let next = yield* subscription.next();
        while (!next.done) {
          next = yield* subscription.next();
        }
        expect(next.value).toBe("answer:" + text);
        const result = yield* until(turn.result);
        expect(result.status).toBe(
          text === "hello" ? "completed" : text === "cancel" ? "cancelled" : "failed",
        );
        if (text === "hello") {
          expect(checkpoints).toEqual([
            { provider: "codex", kind: "app-server-turn-id", value: "turn-hello" },
          ]);
        } else {
          expect(checkpointFromResult(result)).toBe(undefined);
          expect(checkpoints).toEqual([]);
          if (result.status === "cancelled") {
            expect(result._meta).toEqual({
              codex: { turnId: "turn-cancel" },
              opaque: { left: [3, null] },
            });
          }
        }
      }
    });

    it("1039 A1/A5: real protocol failure details reach the terminal Error", function* () {
      const current = yield* runtimeWorld();
      const turn = current.runtime.startTurn({
        handle: current.handle,
        text: "diagnostic",
        mode: "prompt",
        requestId: "actual-request",
      });
      const channel = createChannel<AgentPromptEvent, string>();
      const subscription = yield* channel;
      const consumer = yield* spawn(() =>
        consumeTurn(
          turn,
          { agent: "scribe", session: { sessionKey: "released", cwd: current.dir } },
          channel,
          () => {},
        ),
      );
      const events: AgentPromptEvent[] = [];
      let next = yield* subscription.next();
      while (!next.done) {
        events.push(next.value);
        next = yield* subscription.next();
      }
      yield* consumer;
      expect(next.value).toBe("answer:diagnostic");
      const terminal = events.find((event) => event.type === "terminal");
      const result = yield* until(turn.result);
      expect(result).toMatchObject({
        status: "failed",
        error: {
          origin: "runtime",
          acp: { code: -32041, data: { details: "/work/project: adapter unavailable" } },
        },
      });
      expect(JSON.stringify(result)).not.toContain("<redacted>");
      expect(terminal?.error?.message).toBe("Internal error");
      expect(
        terminal?.error && Reflect.get(terminal.error, "executablemd.agent.prompt-diagnostic"),
      ).toEqual({
        provider: "acp",
        operation: "session/prompt",
        stage: "runtime-turn",
        requestId: "actual-request",
        code: "RUNTIME",
        origin: "runtime",
        acp: {
          code: -32041,
          message: "Internal error",
          details: "/work/project: adapter unavailable",
        },
      });
    });

    for (const [text, selected] of [
      ["structured-reason", { data: { message: READABLE_REASON, details: "" } }],
      ["streamed-reason", {}],
      ["blank-reason", {}],
      ["malformed-reason", {}],
    ] as const) {
      it(`1141: ${text} keeps only a nonblank string reason beside the protocol facts`, function* () {
        const current = yield* runtimeWorld();
        const turn = current.runtime.startTurn({
          handle: current.handle,
          text,
          mode: "prompt",
          requestId: "readable-" + text,
        });
        const channel = createChannel<AgentPromptEvent, string>();
        const subscription = yield* channel;
        const consumer = yield* spawn(() =>
          consumeTurn(
            turn,
            { agent: "scribe", session: { sessionKey: "released", cwd: current.dir } },
            channel,
            () => {},
          ),
        );
        const events: AgentPromptEvent[] = [];
        let next = yield* subscription.next();
        while (!next.done) {
          events.push(next.value);
          next = yield* subscription.next();
        }
        yield* consumer;
        const result = yield* until(turn.result);
        expect(result.status === "failed" ? result.error : result).toEqual({
          message: "Internal error",
          code: "RUNTIME",
          origin: "runtime",
          acp: { code: -32603, message: "Internal error", ...selected },
        });
        const terminal = events.find((event) => event.type === "terminal");
        expect(terminal?.error?.message).toBe("Internal error");
        const diagnostic =
          terminal?.error && Reflect.get(terminal.error, "executablemd.agent.prompt-diagnostic");
        expect(diagnostic).toEqual({
          provider: "acp",
          operation: "session/prompt",
          stage: "runtime-turn",
          requestId: "readable-" + text,
          code: "RUNTIME",
          origin: "runtime",
          acp: {
            code: -32603,
            message: "Internal error",
            ...(text === "structured-reason" ? { reason: READABLE_REASON, details: "" } : {}),
          },
        });
        // The reply streamed the same sentence; it stays reply text and never
        // becomes a failure fact.
        expect(next.value).toBe(
          "answer:" + text + (text === "streamed-reason" ? READABLE_REASON : ""),
        );
        for (const unselected of [SYNTHETIC_CREDENTIAL, "codexErrorInfo", "usageLimitExceeded"]) {
          expect(JSON.stringify({ result, diagnostic })).not.toContain(unselected);
        }
      });
    }

    it("a final save failure keeps the returned reply inspectable and does not reprompt", function* () {
      const current = yield* world();
      let fail = true;
      const store = {
        load: current.store.load.bind(current.store),
        save(record: import("../src/acpx-runtime.ts").AcpSessionRecord) {
          if (fail && JSON.stringify(record.messages).includes("answer:once")) {
            return Promise.reject(
              Object.assign(new Error("injected completion save failure"), { code: "EIO" }),
            );
          }
          return current.store.save(record);
        },
      };
      const runtime = createAcpRuntime({
        cwd: current.dir,
        sessionStore: store,
        agentRegistry: current.registry,
        permissionMode: "deny-all",
      });
      yield* ensure(function* () {
        fail = false;
        yield* until(runtime.shutdown());
      });
      const handle = yield* until(
        runtime.ensureSession({ sessionKey: "save-failure", agent: "scribe", mode: "persistent" }),
      );
      const turn = runtime.startTurn({ handle, text: "once", mode: "prompt", requestId: "once" });
      let text = "";
      for (const event of yield* each(stream(turn.events))) {
        if (event.type === "text_delta") {
          text += event.text;
        }
        yield* each.next();
      }
      const result = yield* until(turn.result);
      expect(result.status).toBe("failed");
      expect(result.status === "failed" ? result.error.message : "").toContain(
        "injected completion save failure",
      );
      expect(text).toBe("answer:once");
      const [again] = yield* allSettled([until(turn.result)]);
      expect(again.ok && again.value).toEqual(result);
    });
  },
);

const methodReport = z.object({
  method: z.string(),
  value: z.string().optional(),
  sessionId: z.string().optional(),
  text: z.string().optional(),
  disallowedTools: z.array(z.string()).optional(),
});

function* explicitResumeWorld() {
  const current = yield* world(true);
  yield* writeTextFile(join(current.dir, "methods.jsonl"), "");
  const options: AcpRuntimeOptions = {
    cwd: current.dir,
    sessionStore: current.store,
    agentRegistry: current.registry,
    permissionMode: "deny-all",
    nonInteractivePermissions: "deny",
  };
  let runtime = createAcpRuntime(options);
  yield* ensure(function* () {
    yield* writeTextFile(join(current.dir, "release-load"), "release");
    yield* writeTextFile(join(current.dir, "release-prompt"), "release");
    yield* until(runtime.shutdown());
  });
  const input: AcpRuntimeEnsureInput = {
    sessionKey: "explicit",
    agent: "scribe",
    mode: "persistent",
    sessionOptions: { systemPrompt: "immutable instructions" },
  };
  const original = yield* until(runtime.ensureSession(input));
  yield* until(runtime.setConfigOption({ handle: original, key: "model", value: "gpt-5.6-luna" }));
  yield* until(runtime.setConfigOption({ handle: original, key: "effort", value: "xhigh" }));
  yield* until(runtime.close({ handle: original, reason: "cold reconnect" }));
  const before = yield* until(current.store.load(input.sessionKey));
  if (!before) {
    throw new Error("missing original record");
  }
  expect(before.acpx?.session_origin).toBe("new");
  expect(before.messages).toEqual([]);
  expect(before.acpx?.session_options?.model).toBe("gpt-5.6-luna");
  expect(before.acpx?.desired_config_options?.effort).toBe("xhigh");
  function* reports() {
    const text = yield* readTextFile(join(current.dir, "methods.jsonl"));
    return text
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => methodReport.parse(JSON.parse(line)));
  }
  return {
    ...current,
    input,
    original,
    before,
    get runtime() {
      return runtime;
    },
    reports,
    *lifecycle() {
      return (yield* reports())
        .map((report) => report.method)
        .filter((method) => ["session/new", "session/load"].includes(method));
    },
    mark: (name: string) => writeTextFile(join(current.dir, name), "enabled"),
    unmark: (name: string) => rm(join(current.dir, name), { force: true }),
    attach: () =>
      until(runtime.ensureSession({ ...input, resumeSessionId: original.backendSessionId })),
    *restart() {
      yield* until(runtime.shutdown());
      runtime = createAcpRuntime(options);
    },
    *waitFor(method: string) {
      for (let count = 0; count < 1000; count++) {
        if ((yield* reports()).some((report) => report.method === method)) {
          return;
        }
        yield* sleep(5);
      }
      throw new Error(`child did not receive ${method}`);
    },
  };
}

function assertProjection(before: AcpSessionRecord, after: AcpSessionRecord | undefined) {
  if (!after) {
    throw new Error("original projection disappeared");
  }
  expect(after.acpSessionId).toBe(before.acpSessionId);
  expect(after.createdAt).toBe(before.createdAt);
  expect(after.eventLog).toEqual(before.eventLog);
  expect(after.acpx?.session_options).toEqual(before.acpx?.session_options);
  expect(after.acpx?.session_options?.model).toBe("gpt-5.6-luna");
  expect(after.acpx?.desired_config_options?.effort).toBe("xhigh");
}

function* drainedResult(turn: AcpRuntimeTurn) {
  for (const _event of yield* each(stream(turn.events))) {
    yield* each.next();
  }
  return yield* until(turn.result);
}

describe("verified native resume", { sanitizeOps: false, sanitizeResources: false }, () => {
  for (const operation of ["control", "prompt"]) {
    it(`checks the live identity again on a cold ${operation}`, function* () {
      const f = yield* explicitResumeWorld();
      yield* f.restart();
      const handle = yield* until(
        f.runtime.ensureSession({
          ...f.input,
          resumeSessionId: f.before.acpSessionId,
          expectedAgentSessionId: f.before.agentSessionId,
        }),
      );
      expect(yield* f.lifecycle()).toEqual(["session/new", "session/load"]);
      yield* until(f.runtime.close({ handle, reason: "force a cold client in the same runtime" }));
      yield* f.mark("different-native-identity");
      const before = (yield* f.reports()).length;
      if (operation === "control") {
        const [outcome] = yield* allSettled([
          until(f.runtime.setConfigOption({ handle, key: "model", value: "initial" })),
        ]);
        if (outcome.ok) {
          throw new Error("The cold configuration write was accepted");
        }
        expect(outcome.error).toMatchObject({ detailCode: "NATIVE_SESSION_IDENTITY_UNAVAILABLE" });
      } else {
        const result = yield* drainedResult(
          f.runtime.startTurn({ handle, text: "unsent", requestId: "refused", mode: "prompt" }),
        );
        expect(result).toMatchObject({
          status: "failed",
          error: { detailCode: "NATIVE_SESSION_IDENTITY_UNAVAILABLE" },
        });
      }
      expect((yield* f.reports()).slice(before).map((report) => report.method)).toEqual([
        "session/load",
      ]);
      const after = yield* until(f.store.load(f.input.sessionKey));
      assertProjection(f.before, after);
      expect(after?.agentSessionId).toBe(f.before.agentSessionId);
    });
  }
});

/**
 * The cold load failures ACPX answers with a fresh session for a never-prompted
 * record. An exact explicit resume refuses each of them instead.
 */
const UNUSED_SESSION_LOAD_FAILURES = [
  { code: -32603, message: "Controlled cold load failure" },
  { code: -32002, message: "Resource not found" },
] as const;

describe(
  "verified native resume after a recoverable load failure",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const failure of UNUSED_SESSION_LOAD_FAILURES) {
      for (const operation of ["control", "prompt"]) {
        it(`${failure.code} refuses a cold ${operation} with no replacement or prompt`, function* () {
          const f = yield* explicitResumeWorld();
          yield* f.restart();
          const handle = yield* until(
            f.runtime.ensureSession({
              ...f.input,
              resumeSessionId: f.before.acpSessionId,
              expectedAgentSessionId: f.before.agentSessionId,
            }),
          );
          yield* until(
            f.runtime.close({ handle, reason: "force a cold client in the same runtime" }),
          );
          yield* writeTextFile(join(f.dir, "fail-load"), JSON.stringify(failure));
          const controls = (yield* f.reports()).filter(
            (report) => report.method === "session/set_config_option",
          );
          if (operation === "control") {
            const [outcome] = yield* allSettled([
              until(f.runtime.setConfigOption({ handle, key: "model", value: "initial" })),
            ]);
            expect(outcome.ok).toBe(false);
            if (!outcome.ok) {
              expect(outcome.error.message).toContain("could not be resumed");
            }
          } else {
            const result = yield* drainedResult(
              f.runtime.startTurn({
                handle,
                text: "must not send",
                requestId: "refused",
                mode: "prompt",
              }),
            );
            expect(result.status).toBe("failed");
            if (result.status === "failed") {
              expect(result.error.message).toContain("could not be resumed");
            }
          }
          expect(yield* f.lifecycle()).toEqual(["session/new", "session/load", "session/load"]);
          expect(
            (yield* f.reports()).filter((report) => report.method === "session/set_config_option"),
          ).toEqual(controls);
          expect((yield* f.reports()).some((report) => report.method === "session/prompt")).toBe(
            false,
          );
          const after = yield* until(f.store.load(f.input.sessionKey));
          assertProjection(f.before, after);
          expect(after?.agentSessionId).toBe(f.before.agentSessionId);
        });
      }
    }
  },
);

describe(
  "vendored strict explicit resume",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const failure of UNUSED_SESSION_LOAD_FAILURES) {
      for (const operation of ["control", "prompt"]) {
        it(`same-record aliases refuse cold ${operation} replacement after ${failure.code}`, function* () {
          const f = yield* explicitResumeWorld();
          yield* f.restart();
          const handle = yield* f.attach();
          yield* until(f.runtime.close({ handle, reason: "strict alias remains strict" }));
          yield* until(f.runtime.ensureSession(f.input));
          yield* writeTextFile(join(f.dir, "fail-load"), JSON.stringify(failure));
          const controls = (yield* f.reports()).filter(
            (report) => report.method === "session/set_config_option",
          );
          if (operation === "control") {
            const [outcome] = yield* allSettled([
              until(
                f.runtime.setConfigOption({ handle: f.original, key: "model", value: "initial" }),
              ),
            ]);
            expect({ refused: !outcome.ok, lifecycle: yield* f.lifecycle() }).toEqual({
              refused: true,
              lifecycle: ["session/new", "session/load"],
            });
            if (!outcome.ok) {
              expect(outcome.error.message).toContain("could not be resumed");
            }
          } else {
            const result = yield* drainedResult(
              f.runtime.startTurn({
                handle,
                text: "must not send",
                requestId: "refused",
                mode: "prompt",
              }),
            );
            expect({ status: result.status, lifecycle: yield* f.lifecycle() }).toEqual({
              status: "failed",
              lifecycle: ["session/new", "session/load"],
            });
            if (result.status === "failed") {
              expect(result.error.message).toContain("could not be resumed");
            }
          }
          expect(yield* f.lifecycle()).toEqual(["session/new", "session/load"]);
          expect(
            (yield* f.reports()).filter((report) => report.method === "session/set_config_option"),
          ).toEqual(controls);
          expect((yield* f.reports()).some((report) => report.method === "session/prompt")).toBe(
            false,
          );
          const after = yield* until(f.store.load(f.input.sessionKey));
          assertProjection(f.before, after);
          if (operation === "control") {
            expect(after?.messages).toEqual([]);
            yield* f.unmark("fail-load");
            yield* f.restart();
            const next = yield* f.attach();
            expect(
              (yield* drainedResult(
                f.runtime.startTurn({
                  handle: next,
                  text: "after refusal",
                  requestId: "after-refusal",
                  mode: "prompt",
                }),
              )).status,
            ).toBe("completed");
            assertProjection(f.before, yield* until(f.store.load(f.input.sessionKey)));
            expect(yield* f.lifecycle()).toEqual(["session/new", "session/load", "session/load"]);
          } else {
            expect(JSON.stringify(after?.messages)).toContain("must not send");
          }
        });
      }
    }

    it("cold exact reconnect replays omitted settings on the original projection", function* () {
      const f = yield* explicitResumeWorld();
      yield* f.restart();
      const handle = yield* f.attach();
      expect(
        (yield* drainedResult(
          f.runtime.startTurn({ handle, text: "continue", requestId: "continued", mode: "prompt" }),
        )).status,
      ).toBe("completed");
      expect((yield* until(f.runtime.getStatus({ handle }))).models?.currentModelId).toBe(
        "gpt-5.6-luna",
      );
      const after = yield* until(f.store.load(f.input.sessionKey));
      assertProjection(f.before, after);
      expect(
        after?.acpx?.config_options?.find((option) => option.id === "effort")?.currentValue,
      ).toBe("xhigh");
      expect(yield* f.lifecycle()).toEqual(["session/new", "session/load"]);
      expect(
        (yield* f.reports())
          .filter((report) => report.method === "session/set_config_option")
          .map((report) => report.value),
      ).toEqual(["gpt-5.6-luna", "xhigh", "gpt-5.6-luna", "xhigh"]);
    });

    it("a reopened conversation keeps its own settings and transcript beside another session's updates", function* () {
      const f = yield* explicitResumeWorld();
      yield* f.restart();
      const handle = yield* until(
        f.runtime.ensureSession({
          ...f.input,
          resumeSessionId: f.before.acpSessionId,
          expectedAgentSessionId: f.before.agentSessionId,
        }),
      );
      expect(
        (yield* drainedResult(
          f.runtime.startTurn({ handle, text: "foreign", requestId: "foreign", mode: "prompt" }),
        )).status,
      ).toBe("completed");
      const after = yield* until(f.store.load(f.input.sessionKey));
      assertProjection(f.before, after);
      expect(after?.agentSessionId).toBe(f.before.agentSessionId);
      expect(
        ["model", "effort"].map(
          (id) => after?.acpx?.config_options?.find((option) => option.id === id)?.currentValue,
        ),
      ).toEqual(["gpt-5.6-luna", "xhigh"]);
      expect(JSON.stringify(after?.messages)).toContain("answer:foreign");
      expect(JSON.stringify(after)).not.toContain("somebody else");
    });

    for (const failure of UNUSED_SESSION_LOAD_FAILURES) {
      it(`an independent untargeted record retains its empty-record fallback after ${failure.code}`, function* () {
        const f = yield* explicitResumeWorld();
        yield* f.attach();
        const other = yield* until(f.runtime.ensureSession({ ...f.input, sessionKey: "other" }));
        yield* until(f.runtime.close({ handle: other, reason: "cold reconnect" }));
        yield* writeTextFile(join(f.dir, "fail-load"), JSON.stringify(failure));
        yield* until(
          f.runtime.setConfigOption({ handle: other, key: "model", value: "gpt-5.6-luna" }),
        );
        expect(yield* f.lifecycle()).toEqual([
          "session/new",
          "session/new",
          "session/load",
          "session/new",
        ]);
      });

      it(`an unused untargeted record sends its first prompt once to a replacement after ${failure.code}`, function* () {
        const f = yield* explicitResumeWorld();
        yield* f.attach();
        const other = yield* until(f.runtime.ensureSession({ ...f.input, sessionKey: "other" }));
        yield* until(f.runtime.close({ handle: other, reason: "cold reconnect" }));
        yield* writeTextFile(join(f.dir, "fail-load"), JSON.stringify(failure));
        const result = yield* drainedResult(
          f.runtime.startTurn({ handle: other, text: "first", requestId: "first", mode: "prompt" }),
        );
        expect(result.status).toBe("completed");
        expect(yield* f.lifecycle()).toEqual([
          "session/new",
          "session/new",
          "session/load",
          "session/new",
        ]);
        expect(
          (yield* f.reports())
            .filter((report) => report.method === "session/prompt")
            .map((report) => report.text),
        ).toEqual(["first"]);
      });

      it(`an untargeted record with a reply refuses replacement after ${failure.code}`, function* () {
        const f = yield* explicitResumeWorld();
        yield* f.attach();
        const other = yield* until(f.runtime.ensureSession({ ...f.input, sessionKey: "other" }));
        expect(
          (yield* drainedResult(
            f.runtime.startTurn({
              handle: other,
              text: "earlier",
              requestId: "earlier",
              mode: "prompt",
            }),
          )).status,
        ).toBe("completed");
        yield* until(f.runtime.close({ handle: other, reason: "cold reconnect" }));
        yield* writeTextFile(join(f.dir, "fail-load"), JSON.stringify(failure));
        const result = yield* drainedResult(
          f.runtime.startTurn({
            handle: other,
            text: "must not send",
            requestId: "later",
            mode: "prompt",
          }),
        );
        expect(result.status).toBe("failed");
        if (result.status === "failed") {
          expect(result.error.message).toContain("could not be resumed");
        }
        expect(yield* f.lifecycle()).toEqual(["session/new", "session/new", "session/load"]);
        expect(
          (yield* f.reports())
            .filter((report) => report.method === "session/prompt")
            .map((report) => report.text),
        ).toEqual(["earlier"]);
      });
    }

    it("explicit preparation permits a fresh untargeted arrangement", function* () {
      const f = yield* explicitResumeWorld();
      const handle = yield* f.attach();
      yield* until(f.runtime.prepareFreshSession({ handle }));
      const fresh = yield* until(f.runtime.ensureSession(f.input));
      yield* until(f.runtime.close({ handle: fresh, reason: "after explicit reset" }));
      yield* f.mark("fail-load");
      yield* until(
        f.runtime.setConfigOption({ handle: fresh, key: "model", value: "gpt-5.6-luna" }),
      );
      expect(yield* f.lifecycle()).toEqual([
        "session/new",
        "session/new",
        "session/load",
        "session/new",
      ]);
    });

    it("first strict attachment refuses unfinished untargeted work", function* () {
      const f = yield* explicitResumeWorld();
      yield* f.restart();
      yield* until(f.runtime.ensureSession(f.input));
      yield* f.mark("hold-load");
      yield* f.mark("fail-load");
      const control = yield* spawn(() =>
        allSettled([
          until(f.runtime.setConfigOption({ handle: f.original, key: "model", value: "initial" })),
        ]),
      );
      yield* f.waitFor("session/load");
      const [attachment] = yield* allSettled([f.attach()]);
      expect(attachment.ok).toBe(false);
      if (!attachment.ok) {
        expect(attachment.error.message).toContain("unfinished");
      }
      yield* f.mark("release-load");
      const [outcome] = yield* control;
      expect(outcome.ok).toBe(true);
      expect(yield* f.lifecycle()).toEqual(["session/new", "session/load", "session/new"]);
      yield* f.attach();
    });

    it("already strict compatible ensure remains available during a prompt", function* () {
      const f = yield* explicitResumeWorld();
      const handle = yield* f.attach();
      yield* f.mark("hold-prompt");
      const turn = f.runtime.startTurn({
        handle,
        text: "hold",
        requestId: "strict-active",
        mode: "prompt",
      });
      yield* until(turn.promptStarted);
      yield* f.waitFor("session/prompt");
      const alias = yield* f.attach();
      expect(alias.backendSessionId).toBe(handle.backendSessionId);
      yield* f.mark("release-prompt");
      expect((yield* drainedResult(turn)).status).toBe("completed");
      expect(yield* f.lifecycle()).toEqual(["session/new", "session/load"]);
    });
  },
);

describe("released response recovery", () => {
  it("a checkpoint already waiting on a save cannot overtake materialization", function* () {
    const scope = yield* useScope();
    const firstEntered = withResolvers<void>();
    const firstRelease = withResolvers<void>();
    const promoting = withResolvers<void>();
    const promotionRelease = withResolvers<void>();
    let saves = 0;
    let held = false;
    let overlap = false;
    const checkpoint = new LiveSessionCheckpoint({
      save: () =>
        scope.run(function* () {
          saves++;
          if (held) {
            overlap = true;
          }
          if (saves === 1) {
            firstEntered.resolve();
            yield* firstRelease.operation;
          }
        }),
    });
    const first = checkpoint.checkpoint();
    yield* firstEntered.operation;
    const promotion = checkpoint.runMaterializationExclusive(() =>
      scope.run(function* () {
        held = true;
        promoting.resolve();
        yield* promotionRelease.operation;
        held = false;
      }),
    );
    const waiting = checkpoint.checkpoint();
    firstRelease.resolve();
    yield* promoting.operation;
    yield* until(first);
    promotionRelease.resolve();
    yield* until(promotion);
    yield* until(waiting);
    expect(overlap).toBe(false);
    expect(saves).toBe(2);
  });

  for (const responds of [true, false]) {
    it(
      responds
        ? "a response arriving during timeout drain retains its own metadata"
        : "a timeout without a response supplies no checkpoint",
      function* () {
        const scope = yield* useScope();
        const response = withResolvers<{
          stopReason: string;
          _meta: { codex: { turnId: string } };
        }>();
        const pending = scope.run(() => response.operation);
        const outcomes = yield* allSettled([
          until(
            runPromptTurn({
              client: {
                prompt: () => pending,
                waitForSessionUpdatesIdle() {
                  return scope.run(function* () {
                    if (responds) {
                      response.resolve({
                        stopReason: "end_turn",
                        _meta: { codex: { turnId: "recovered" } },
                      });
                      yield* pending;
                    }
                  });
                },
              },
              sessionId: "recovery",
              prompt: [],
              timeoutMs: 1,
              conversation: makeRecord("scribe", "/unused"),
              promptMessageId: "prompt",
            }),
          ),
        ]);
        const outcome = outcomes[0];
        if (responds) {
          if (!outcome.ok) {
            throw outcome.error;
          }
          expect(outcome.ok).toBe(true);
          if (outcome.ok) {
            expect(outcome.value).toMatchObject({
              source: "session",
              _meta: { codex: { turnId: "recovered" } },
            });
          }
        } else {
          expect(outcome.ok).toBe(false);
        }
      },
    );
  }
});

describe(
  "resume retention: standard retained-session refusal",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    beforeEach(journalBeforeEach(OWNER));

    for (const [failure, stage, detail] of [
      ["fail-load", "runtime-turn", "Release the active writer before reconnecting."],
      ["fail-load", "runtime-turn", undefined],
      ["fail-load", "runtime-turn", ""],
      ["fail-load", "runtime-turn", ["ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"].join("")],
      ["fail-load", "prompt-ensure", "Release the active writer before reconnecting."],
      ["no-load", "runtime-turn", undefined],
      ["unused-no-load", "runtime-turn", undefined],
    ] as const) {
      const ensureRefusal = stage === "prompt-ensure";
      it(`${failure} at ${stage} preserves conversation facts without replacement (detail length ${detail?.length ?? "absent"})`, function* () {
        const current = yield* world(true);
        yield* writeTextFile(
          current.agent,
          (ensureRefusal ? AGENT_SOURCE : STANDARD_AGENT_SOURCE).replace(
            'if (text !== "no-accept") update({sessionUpdate: "session_info_update", _meta: {"executablemd.session-materialization/v1": {state: "accepted"}}});',
            "",
          ),
        );
        const seed = createAcpRuntime({
          cwd: current.dir,
          sessionStore: current.store,
          agentRegistry: current.registry,
          permissionMode: "deny-all",
        });
        yield* ensure(() => until(seed.shutdown()));
        const sessionKey = "standard-" + randomUUID();
        const handle = yield* until(
          seed.ensureSession({ sessionKey, agent: "scribe", mode: "persistent" }),
        );
        if (failure !== "unused-no-load") {
          expect(
            (yield* drainedResult(
              seed.startTurn({ handle, text: "seed", mode: "prompt", requestId: "seed" }),
            )).status,
          ).toBe("completed");
        }
        yield* until(seed.shutdown());
        const before = yield* until(current.store.load(sessionKey));
        if (before === undefined) {
          throw new Error("missing seeded record");
        }
        const baseline = yield* readTextFile(join(current.dir, "methods.jsonl"));
        const flag = join(current.dir, failure === "unused-no-load" ? "no-load" : failure);
        const unrelated = "unrelated-adapter-envelope";
        yield* writeTextFile(
          flag,
          failure === "fail-load"
            ? JSON.stringify({
                code: -32041,
                message: "Internal error",
                data: { details: detail, unrelated },
              })
            : "enabled",
        );
        const run = function* (text: string) {
          return yield* scoped(function* () {
            yield* installAgentComponents({
              defaultAgent: "scribe",
              rootProvider: {
                options: { defaultAgent: "scribe", permissionMode: "deny-all" },
                factory: createAcpxProvider({
                  sessionStore: current.store,
                  agentRegistry: current.registry,
                  ...(ensureRefusal
                    ? {
                        createRuntime(options: AcpRuntimeOptions) {
                          const runtime = createAcpRuntime(options);
                          const ensureSession = runtime.ensureSession.bind(runtime);
                          return Object.assign(runtime, {
                            ensureSession(input: AcpRuntimeEnsureInput) {
                              return ensureSession({
                                ...input,
                                resumeSessionId: before.acpSessionId,
                                expectedAgentSessionId: before.agentSessionId,
                              });
                            },
                          });
                        },
                      }
                    : {}),
                  advertiseNativeLaunch: [],
                  advertiseClientNativeAttachment: [],
                  *agentCwd() {
                    return current.dir;
                  },
                  sessions: {
                    *requestSession() {
                      return { sessionKey, cwd: current.dir, state: "existing" };
                    },
                    *recordSessionIdentity() {},
                  },
                }),
              },
            });
            const started: unknown[] = [];
            yield* Agent.around({
              *prompt(args, next) {
                const source = yield* next(...args);
                return {
                  *[Symbol.iterator]() {
                    const subscription = yield* source;
                    return {
                      *next() {
                        const event = yield* subscription.next();
                        if (!event.done && event.value.type === "started") {
                          started.push(event.value);
                        }
                        return event;
                      },
                    };
                  },
                };
              },
            });
            const doc = join(current.dir, "refusal.md");
            yield* writeTextFile(
              doc,
              ensureRefusal
                ? `<Agent name="scribe"><Prompt session="review" text="${text}" /></Agent>`
                : `<Agent name="scribe"><Session name="review"><Prompt text="${text}" /></Session></Agent>`,
            );
            yield* useNormalizedOutput();
            const journal = yield* useJournalStream(doc);
            const execution = yield* executeInstalled({ path: doc, stream: journal }, [
              { components: agentIdentityComponents() },
            ]);
            const output = yield* execution.output;
            while (!(yield* output.next()).done) {}
            return { result: yield* execution, history: journal.snapshot(), started };
          });
        };
        const refused = yield* run("must not send");
        expect(refused.result.ok).toBe(false);
        expect(refused.started).toEqual([]);
        const recorded = refused.history.find(
          (event) => event.type === "yield" && event.description.type === "agent_prompt",
        );
        if (recorded?.type !== "yield" || recorded.result.status !== "ok") {
          throw new Error("No canonical refusal");
        }
        const prompt = parsePromptRecord(recorded.result.value);
        if (prompt?.error === undefined) {
          throw new Error("No saved failure");
        }
        const saved = prompt.error;
        expect(prompt.status).toBe("failed");
        expect(prompt.text).toBe("");
        expect(saved.message).toContain("could not be resumed");
        expect(saved.message).not.toContain("Name a different <Session>");
        const sensitive = detail?.startsWith("ghp_") === true;
        expect(saved).toEqual({
          message: saved.message,
          name: "SessionResumeRequiredError",
          diagnostic: {
            provider: "acp",
            operation: "session/prompt",
            stage,
            ...(ensureRefusal ? {} : { requestId: expect.stringMatching(/^[0-9a-f-]+$/) }),
            code: "RUNTIME",
            detailCode: "SESSION_RESUME_REQUIRED",
            origin: "acp",
            retryable: true,
            ...(failure !== "fail-load"
              ? {}
              : {
                  acp: {
                    code: -32041,
                    message: "Internal error",
                    ...(sensitive || detail === undefined ? {} : { details: detail }),
                  },
                }),
          },
        });
        expect(JSON.stringify(refused.history)).not.toContain(unrelated);
        if (sensitive) {
          expect(JSON.stringify(refused.history)).not.toContain(detail);
        }
        if (refused.result.ok) {
          throw new Error("The refused Prompt completed");
        }
        const publicError =
          refused.result.error instanceof AggregateError
            ? refused.result.error.errors[0]
            : refused.result.error;
        expect(publicError?.name).toBe("SessionResumeRequiredError");
        expect(publicError?.message).toBe(saved.message);
        expect(publicError?.cause).toBe(undefined);
        expect(Reflect.get(publicError!, "executablemd.agent.prompt-diagnostic")).toEqual(
          saved.diagnostic,
        );
        const delta = (yield* readTextFile(join(current.dir, "methods.jsonl"))).slice(
          baseline.length,
        );
        const methods = delta
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => methodReport.parse(JSON.parse(line)).method);
        expect(methods).toEqual(failure === "fail-load" ? ["session/load"] : []);
        const after = yield* until(current.store.load(sessionKey));
        if (after === undefined) {
          throw new Error("record disappeared");
        }
        for (const field of [
          "acpSessionId",
          "agentSessionId",
          "agentCommand",
          "cwd",
          "createdAt",
          "sessionMaterialization",
          "acpx",
        ] satisfies (keyof AcpSessionRecord)[]) {
          expect(after[field]).toEqual(before[field]);
        }
        expect(after.sessionMaterialization).toBe(undefined);
        expect(after.agentSessionId).toBe(before.agentSessionId);
        expect(after.messages.slice(0, before.messages.length)).toEqual(before.messages);
        expect(after.messages.slice(before.messages.length)).toEqual(
          ensureRefusal
            ? []
            : [
                expect.objectContaining({
                  User: expect.objectContaining({ content: [{ Text: "must not send" }] }),
                }),
              ],
        );
        yield* rm(flag);
        const recoveredBaseline = yield* readTextFile(join(current.dir, "methods.jsonl"));
        expect((yield* run("only the new prompt")).result.ok).toBe(true);
        const recoveredMethods = (yield* readTextFile(join(current.dir, "methods.jsonl")))
          .slice(recoveredBaseline.length)
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => methodReport.parse(JSON.parse(line)).method);
        expect(recoveredMethods).toEqual(["session/load", "session/prompt"]);
      });
    }
  },
);

describe(
  "resume retention: ordinary Session refusal reporting",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    const credential = ["ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"].join("");
    const unrelated = "unrelated-adapter-envelope";
    for (const [row, failure, detail] of [
      ["I1", "fail-load", "Release the active writer before reconnecting."],
      ["I2", "fail-load", credential],
      ["I3", "no-load", undefined],
    ] as const) {
      it(`${row}: ${failure} reaches the root, its journal and Capture screened, with the original conversation unchanged`, function* () {
        const current = yield* world(true);
        const seed = createAcpRuntime({
          cwd: current.dir,
          sessionStore: current.store,
          agentRegistry: current.registry,
          permissionMode: "deny-all",
        });
        yield* ensure(() => until(seed.shutdown()));
        const sessionKey = "ordinary-" + randomUUID();
        const handle = yield* until(
          seed.ensureSession({ sessionKey, agent: "scribe", mode: "persistent" }),
        );
        expect(
          (yield* drainedResult(
            seed.startTurn({ handle, text: "seed", mode: "prompt", requestId: "seed" }),
          )).status,
        ).toBe("completed");
        yield* until(seed.shutdown());
        const before = yield* until(current.store.load(sessionKey));
        if (before === undefined) {
          throw new Error("missing seeded record");
        }
        expect(before.sessionMaterialization).toBe(undefined);
        expect(before.agentSessionId).toBe(`native-${before.acpSessionId}`);
        const flag = join(current.dir, failure);
        yield* writeTextFile(
          flag,
          failure === "fail-load"
            ? JSON.stringify({
                code: -32041,
                message: "Internal error",
                data: { details: detail, unrelated },
              })
            : "enabled",
        );
        const docs = join(current.dir, "documents");
        const ignored = [join(current.dir, "methods.jsonl"), flag, docs];
        function* files() {
          const contents: Record<string, string> = {};
          for (const entry of yield* each(walk(current.dir, { includeDirs: false }))) {
            if (!ignored.some((path) => entry.path.startsWith(path))) {
              contents[entry.path] = yield* readTextFile(entry.path);
            }
            yield* each.next();
          }
          return contents;
        }
        const physical = yield* files();
        expect(Object.values(physical).some((text) => text.includes(before.acpSessionId))).toBe(
          true,
        );
        const saves = current.storeCalls.save;

        const run = function* (doc: string) {
          return yield* scoped(function* () {
            yield* installAgentComponents({
              defaultAgent: "scribe",
              rootProvider: {
                options: { defaultAgent: "scribe", permissionMode: "deny-all" },
                factory: createAcpxProvider({
                  sessionStore: current.store,
                  agentRegistry: current.registry,
                  nativeAdapters: {
                    scribe: {
                      launcher: "scribe",
                      identity: "provider-returned",
                      acceptance: "first-turn-acceptance",
                      resume: () => [],
                    },
                  },
                  advertiseNativeLaunch: [],
                  advertiseClientNativeAttachment: [],
                  *agentCwd() {
                    return current.dir;
                  },
                  sessions: {
                    *requestSession() {
                      return { sessionKey, cwd: current.dir, state: "existing" };
                    },
                    *recordSessionIdentity() {},
                  },
                }),
              },
            });
            const prompts: unknown[] = [];
            yield* Agent.around({
              *prompt(args, next) {
                prompts.push(args[0]);
                return yield* next(...args);
              },
            });
            const captured: { status: string; output: string; failure: string | null }[] = [];
            yield* registerComponents([
              {
                name: "Capture",
                origin: "test",
                props: captureProps,
                *fn() {
                  const value = yield* Capture();
                  captured.push(value);
                  return value;
                },
              },
            ]);
            const path = join(docs, `${randomUUID()}.md`);
            yield* writeTextFile(path, doc);
            yield* useNormalizedOutput();
            const journal = new InMemoryStream();
            const methodsBefore = yield* readTextFile(join(current.dir, "methods.jsonl"));
            const execution = yield* executeInstalled({ path, stream: journal }, [
              { components: agentIdentityComponents() },
            ]);
            const output = yield* execution.output;
            let next = yield* output.next();
            while (!next.done) {
              next = yield* output.next();
            }
            const result = yield* execution;
            const methods = (yield* readTextFile(join(current.dir, "methods.jsonl")))
              .slice(methodsBefore.length)
              .trim()
              .split("\n")
              .filter(Boolean)
              .map((line) => methodReport.parse(JSON.parse(line)).method);
            return {
              result,
              output: next.value,
              history: journal.snapshot(),
              prompts,
              captured,
              methods,
            };
          });
        };
        yield* ensureDir(docs);

        const facts = [
          `Session "${sessionKey}" could not be resumed. Retry this operation with the same <Session> if its caller permits; a different <Session> starts a new conversation.`,
          "Resume diagnostic (provider=acp, operation=session/ensure, stage=session-ensure)",
          "Normalization origin: acp",
          'Runtime code: "RUNTIME" (normalizer fallback)',
          'Runtime detail code: "SESSION_RESUME_REQUIRED"',
          ...(failure === "fail-load"
            ? [
                "ACP code: -32041",
                'ACP message: "Internal error"',
                ...(detail === credential ? [] : [`ACP details: ${JSON.stringify(detail)}`]),
              ]
            : []),
        ].join("\n");
        function excludesPrivate(text: string) {
          expect(text).not.toContain(unrelated);
          expect(text).not.toContain(credential);
          expect(text).not.toContain("Persistent ACP session");
        }
        const body = "Session body must not run.";
        const later = "Later success must not run.";
        const session = `<Agent name="scribe"><Session name="review">${body}</Session></Agent>`;

        const direct = yield* run(`${session}\n\n${later}\n`);
        expect(direct.result.ok).toBe(false);
        if (direct.result.ok) {
          throw new Error("the refused Session completed");
        }
        const chain: Error[] = [];
        for (let error: unknown = direct.result.error; error instanceof Error; ) {
          chain.push(error);
          error = error.cause;
        }
        expect(chain.map((error) => error.message).join("\n")).toContain(facts);
        for (const error of chain) {
          excludesPrivate(`${error.message}\n${error.stack ?? ""}`);
        }
        expect(direct.output).not.toContain(body);
        expect(direct.output).not.toContain(later);
        excludesPrivate(direct.output);
        const retained = direct.history.map((event) =>
          parseDurableEvent(serializeDurableEvent(event)),
        );
        const close = retained.findLast(
          (event) =>
            event.ok && event.value.type === "close" && event.value.result.status === "err",
        );
        if (close?.ok !== true || close.value.result.status !== "err") {
          throw new Error("no retained root failure");
        }
        const reread = protocolToEffection(close.value.result);
        expect(!reread.ok && reread.error.message).toContain(facts);
        excludesPrivate(JSON.stringify(direct.history));
        expect(
          direct.history.filter(
            (event) => event.type === "yield" && event.description.type === "agent_prompt",
          ),
        ).toEqual([]);
        expect(direct.prompts).toEqual([]);
        expect(direct.methods).toEqual(failure === "fail-load" ? ["session/load"] : []);

        const capture = yield* run(`<Capture>\n\n${session}\n\n${later}\n\n</Capture>\n`);
        expect(capture.captured).toHaveLength(1);
        const [captured] = capture.captured;
        expect(captured?.status).toBe("failed");
        expect(captured?.failure).toContain(facts);
        excludesPrivate(captured?.failure ?? "");
        expect(captured?.output).not.toContain(body);
        expect(captured?.output).not.toContain(later);
        expect(capture.output).not.toContain(body);
        expect(capture.output).not.toContain(later);
        excludesPrivate(JSON.stringify(capture.history));
        expect(
          capture.history.filter(
            (event) => event.type === "yield" && event.description.type === "agent_prompt",
          ),
        ).toEqual([]);
        expect(capture.prompts).toEqual([]);
        expect(capture.methods).toEqual(failure === "fail-load" ? ["session/load"] : []);

        expect(yield* until(current.store.load(sessionKey))).toEqual(before);
        expect(yield* files()).toEqual(physical);
        expect(current.storeCalls.save).toBe(saves);
      });
    }
  },
);
