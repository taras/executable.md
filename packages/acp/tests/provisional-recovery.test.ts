/**
 * Provisional owner loss before a first Prompt's transport handoff
 * (specs/acp-client-spec.md §Creation).
 *
 * Tier PG pins the admission gate's routing. Tier PH pins the released runtime
 * hooks the gate depends on, with no provider in between. Tier PR drives the
 * real provider over the patched runtime and a controlled ACP child, killing
 * the provisional owner at named points and waiting for the runtime's own exit
 * observation, so every case meets the boundary it names rather than a race.
 */
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { cliRuntime } from "@executablemd/test-support/launch";
import { each, ensure, scoped, spawn, stream, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { spawn as spawnChild } from "node:child_process";
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { z } from "zod";
import { createAcpRuntime } from "../src/acpx-runtime.ts";
import type {
  AcpProcessLaunch,
  AcpRuntime,
  AcpRuntimeOptions,
  AcpRuntimeTurn,
  AcpSessionRecord,
  AcpSessionStore,
} from "../src/acpx-runtime.ts";
import {
  composeLifecycle,
  createAdmissionGate,
  lostBeforeHandoff,
} from "../src/provisional-admission.ts";
import { createAcpxProvider, useAcpxProvider } from "../src/provider.ts";
import type {
  AcpxProviderDependencies,
  AcpxSessionIdentity,
  ProbeCapableRuntime,
} from "../src/provider.ts";
import { useNormalizedOutput } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { installControlledLauncher } from "@executablemd/runtime";
import {
  agentIdentityComponents,
  installAgentComponents,
  parsePromptRecord,
} from "@executablemd/agent/host";
import type { PromptRecord } from "@executablemd/agent/host";

import { STANDARD_AGENT_SOURCE, world } from "./released-peer.ts";
import { makeCoordinator } from "./helpers.ts";
import { Agent } from "@executablemd/agent/api";
import type {
  AgentLaunchCoordinator,
  AgentLaunchRequest,
  MaterializedLaunchRecord,
} from "@executablemd/agent/api";

const OWNER = "packages/acp/tests/provisional-recovery.test.ts";

const methodReport = z.object({
  method: z.string(),
  value: z.string().optional(),
  sessionId: z.string().optional(),
  text: z.string().optional(),
  disallowedTools: z.array(z.string()).optional(),
});
type MethodReport = z.infer<typeof methodReport>;

function* reports(dir: string): Operation<MethodReport[]> {
  return (yield* readTextFile(join(dir, "methods.jsonl")))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => methodReport.parse(JSON.parse(line)));
}

function launch(sessionKey: string, args: readonly string[] = []): AcpProcessLaunch {
  return {
    launchId: "launch",
    scope: { kind: "runtime-session", sessionKey },
    command: "agent",
    args,
    cwd: "/",
  };
}

function refuses(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch {
    return true;
  }
}

describe("Tier PG — provisional admission routing", () => {
  it("PG1: a starting preparation admits its own startup, and a sealed one refuses cold launches", function* () {
    const gate = createAdmissionGate();
    const preparation = gate.admit("a");
    expect(refuses(() => gate.lifecycle.onBeforeSpawn?.(launch("a", ["--version"])))).toBe(false);
    expect(refuses(() => gate.lifecycle.onBeforeSpawn?.(launch("a")))).toBe(false);
    preparation.seal("acp-a");
    preparation.call = "turn";
    expect(refuses(() => gate.lifecycle.onBeforeSpawn?.(launch("a", ["--version"])))).toBe(true);
    expect(preparation.refusedDuring).toBe("turn");
    // The first refusal is the classification; a later one does not rewrite it.
    preparation.call = "restore";
    expect(refuses(() => gate.lifecycle.onBeforeSpawn?.(launch("a")))).toBe(true);
    expect(preparation.refusedDuring).toBe("turn");
  });

  it("PG2: other sessions, probes and clients are neither refused nor counted", function* () {
    const gate = createAdmissionGate();
    const preparation = gate.admit("a");
    preparation.seal("acp-a");
    expect(refuses(() => gate.lifecycle.onBeforeSpawn?.(launch("b")))).toBe(false);
    for (const scope of [
      { kind: "runtime-probe" as const, agent: "scribe" },
      { kind: "client" as const },
    ]) {
      expect(refuses(() => gate.lifecycle.onBeforeSpawn?.({ ...launch("a"), scope }))).toBe(false);
    }
    expect(preparation.refusedDuring).toBe(undefined);
  });

  it("PG3: a prompt is attributed only within its own runtime and loading target", function* () {
    const one = createAdmissionGate();
    const two = createAdmissionGate();
    const first = one.admit("same");
    const second = two.admit("same");
    first.seal("acp-1");
    second.seal("acp-1");
    const other = one.admit("other");
    other.seal("acp-2");
    one.observe("outbound", { method: "session/prompt", params: { sessionId: "acp-1" } });
    expect([first.handedOff, second.handedOff, other.handedOff]).toEqual([true, false, false]);
    // Inbound traffic and other methods hand nothing off.
    two.observe("inbound", { method: "session/prompt", params: { sessionId: "acp-1" } });
    two.observe("outbound", {
      method: "session/set_config_option",
      params: { sessionId: "acp-1" },
    });
    expect(second.handedOff).toBe(false);
    // A prompt that cannot be placed counts against every preparation.
    two.observe("outbound", { method: "session/prompt", params: {} });
    expect(second.handedOff).toBe(true);
  });

  it("PG4: an unsettled guard stays in force for a later preparation and only its owner retires it", function* () {
    const gate = createAdmissionGate();
    const stuck = gate.admit("a");
    stuck.seal("acp-a");
    const later = gate.admit("a");
    expect(later.phase).toBe("sealed");
    expect(refuses(() => gate.lifecycle.onBeforeSpawn?.(launch("a")))).toBe(true);
    later.retire();
    expect(refuses(() => gate.lifecycle.onBeforeSpawn?.(launch("a")))).toBe(true);
    stuck.retire();
    expect(refuses(() => gate.lifecycle.onBeforeSpawn?.(launch("a")))).toBe(false);
  });

  it("PG6: only a sealed, unhanded, unaccepted preparation refused during its own work is a loss", function* () {
    const refusedDuring = (call: "configure" | "restore" | "turn" | "settle") => {
      const gate = createAdmissionGate();
      const preparation = gate.admit("a");
      preparation.seal("acp-a");
      preparation.call = call;
      refuses(() => gate.lifecycle.onBeforeSpawn?.(launch("a")));
      return { gate, preparation };
    };
    expect(lostBeforeHandoff(refusedDuring("turn").preparation)).toBe(true);
    expect(lostBeforeHandoff(refusedDuring("configure").preparation)).toBe(true);
    expect(lostBeforeHandoff(refusedDuring("restore").preparation)).toBe(false);
    expect(lostBeforeHandoff(refusedDuring("settle").preparation)).toBe(false);
    // A prompt handed to a transport forbids it whatever was refused later.
    const handed = refusedDuring("turn");
    handed.gate.observe("outbound", { method: "session/prompt", params: { sessionId: "acp-a" } });
    expect(lostBeforeHandoff(handed.preparation)).toBe(false);
    const accepted = refusedDuring("turn");
    accepted.preparation.accept();
    expect(lostBeforeHandoff(accepted.preparation)).toBe(false);
    // Nothing refused, or an ensure that never answered, is no evidence of loss.
    const unrefused = createAdmissionGate().admit("a");
    unrefused.seal("acp-a");
    unrefused.call = "turn";
    expect(lostBeforeHandoff(unrefused)).toBe(false);
    const starting = createAdmissionGate().admit("a");
    starting.call = "turn";
    expect(lostBeforeHandoff(starting)).toBe(false);
  });

  it("PG5: another lifecycle's refusal stands and is not classified as owner loss", function* () {
    const gate = createAdmissionGate();
    const preparation = gate.admit("a");
    preparation.seal("acp-a");
    const composed = composeLifecycle(
      {
        onBeforeSpawn: () => {
          throw new Error("host policy refused this launch");
        },
      },
      gate.lifecycle,
    );
    expect(refuses(() => composed.onBeforeSpawn?.(launch("a")))).toBe(true);
    expect(preparation.refusedDuring).toBe(undefined);
  });
});

/** What a runtime asked its lifecycle and what its children did, for one test. */
interface Observed {
  readonly launches: { sessionKey?: string; args: readonly string[]; refused: boolean }[];
  readonly spawned: { sessionKey?: string; pid: number }[];
  exited(pid: number): Promise<void>;
}

/**
 * Wrap a runtime's lifecycle so a test can see every admission, process and
 * exit. Composed around what the runtime was given, never in place of it.
 */
function observing(options: AcpRuntimeOptions): { options: AcpRuntimeOptions; observed: Observed } {
  const given = options.processLifecycle;
  const exits = new Map<number, { promise: Promise<void>; resolve: () => void }>();
  const exitOf = (pid: number) => {
    let known = exits.get(pid);
    if (known === undefined) {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => {
        resolve = done;
      });
      known = { promise, resolve };
      exits.set(pid, known);
    }
    return known;
  };
  const observed: Observed = {
    launches: [],
    spawned: [],
    exited: (pid) => exitOf(pid).promise,
  };
  const keyOf = (scope: AcpProcessLaunch["scope"]) =>
    scope.kind === "runtime-session" ? scope.sessionKey : undefined;
  return {
    observed,
    options: {
      ...options,
      processLifecycle: {
        ...given,
        onBeforeSpawn(launched) {
          const entry = { sessionKey: keyOf(launched.scope), args: launched.args, refused: false };
          observed.launches.push(entry);
          try {
            const decided = given?.onBeforeSpawn?.(launched);
            return decided?.catch((error: unknown) => {
              entry.refused = true;
              throw error;
            });
          } catch (error) {
            entry.refused = true;
            throw error;
          }
        },
        onSpawned(started) {
          observed.spawned.push({ sessionKey: keyOf(started.scope), pid: started.pid });
          exitOf(started.pid);
          return given?.onSpawned?.(started);
        },
        onExit(exit) {
          exitOf(exit.pid).resolve();
          return given?.onExit?.(exit);
        },
      },
    },
  };
}

/** Kill the newest agent this runtime started for `sessionKey`, and wait for the runtime to see it go. */
function killOwner(observed: Observed, sessionKey: string): Promise<void> {
  const agent = observed.spawned.filter((entry) => entry.sessionKey === sessionKey).at(-1);
  if (agent === undefined) {
    throw new Error(`no agent was started for ${sessionKey}`);
  }
  process.kill(agent.pid, "SIGKILL");
  return observed.exited(agent.pid);
}

function* drained(turn: AcpRuntimeTurn) {
  for (const _event of yield* each(stream(turn.events))) {
    yield* each.next();
  }
  return yield* until(turn.result);
}

/** Every save the store saw, so a pending record asserting an identity cannot pass unseen. */
interface RecordingStore extends AcpSessionStore {
  readonly saved: AcpSessionRecord[];
  /** Rewrite what the next load answers, once. */
  tamperNextLoad?: (record: AcpSessionRecord) => AcpSessionRecord;
}

function recordingStore(store: AcpSessionStore): RecordingStore {
  const saved: AcpSessionRecord[] = [];
  const recording: RecordingStore = {
    saved,
    load: (key) =>
      store.load(key).then((record) => {
        const tamper = recording.tamperNextLoad;
        if (record === undefined || tamper === undefined) {
          return record;
        }
        recording.tamperNextLoad = undefined;
        return tamper(structuredClone(record));
      }),
    save: (record) => {
      saved.push(structuredClone(record));
      return store.save(record);
    },
  };
  return recording;
}

describe(
  "Tier PH — released hooks a provisional preparation relies on",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    beforeEach(journalBeforeEach(OWNER));

    it("PH1: an outbound prompt is observed before its bytes reach the transport", function* () {
      const current = yield* world();
      let observedPrompt = false;
      const atWrite: boolean[] = [];
      const runtime = createAcpRuntime({
        cwd: current.dir,
        sessionStore: current.store,
        agentRegistry: current.registry,
        permissionMode: "deny-all",
        onAcpMessage(direction, message) {
          const sent = message as { method?: string };
          if (direction === "outbound" && sent.method === "session/prompt") {
            observedPrompt = true;
          }
        },
        launchProcess(command, args, options) {
          const child = spawnChild(command, args, options);
          const stdin = child.stdin;
          if (stdin !== null) {
            const write = stdin.write.bind(stdin);
            const decoder = new TextDecoder();
            stdin.write = ((chunk: unknown, ...rest: unknown[]) => {
              const text = chunk instanceof Uint8Array ? decoder.decode(chunk) : String(chunk);
              if (text.includes('"session/prompt"')) {
                atWrite.push(observedPrompt);
              }
              return Reflect.apply(write, stdin, [chunk, ...rest]);
            }) as typeof stdin.write;
          }
          return child;
        },
      });
      yield* ensure(() => until(runtime.shutdown()));
      const handle = yield* until(
        runtime.ensureSession({ sessionKey: "ordering", agent: "scribe", mode: "persistent" }),
      );
      const result = yield* drained(
        runtime.startTurn({ handle, text: "hello", mode: "prompt", requestId: "ordering" }),
      );
      expect(result.status).toBe("completed");
      expect(atWrite).toEqual([true]);
    });

    for (const load of ["loads", "-32002", "-32603"] as const) {
      for (const operation of ["turn", "control"] as const) {
        it(`PH2: a sealed preparation refuses a cold ${operation} before any process (${load})`, function* () {
          const current = yield* world(true);
          yield* writeTextFile(join(current.dir, "methods.jsonl"), "");
          const store = recordingStore(current.store);
          const gate = createAdmissionGate();
          const { options, observed } = observing({
            cwd: current.dir,
            sessionStore: store,
            agentRegistry: current.registry,
            permissionMode: "deny-all",
            processLifecycle: gate.lifecycle,
          });
          const runtime = createAcpRuntime(options);
          yield* ensure(() => until(runtime.shutdown()));
          const preparation = gate.admit("cold");
          const handle = yield* until(
            runtime.ensureSession({
              sessionKey: "cold",
              agent: "scribe",
              mode: "persistent",
              materialization: "first-turn-acceptance",
            }),
          );
          preparation.seal(handle.backendSessionId);
          preparation.call = operation === "turn" ? "turn" : "configure";
          yield* until(killOwner(observed, "cold"));
          if (load !== "loads") {
            yield* writeTextFile(
              join(current.dir, "fail-load"),
              JSON.stringify({ code: Number(load), message: "controlled" }),
            );
          }
          const before = (yield* reports(current.dir)).length;
          if (operation === "turn") {
            const turn = runtime.startTurn({
              handle,
              text: "never sent",
              mode: "prompt",
              requestId: "cold",
            });
            const [materialized] = yield* until(Promise.allSettled([turn.materialized]));
            expect(materialized.status).toBe("rejected");
            expect((yield* drained(turn)).status).toBe("failed");
          } else {
            const [written] = yield* until(
              Promise.allSettled([
                runtime.setConfigOption({ handle, key: "model", value: "selected" }),
              ]),
            );
            expect(written.status).toBe("rejected");
          }
          expect(preparation.refusedDuring).toBe(operation === "turn" ? "turn" : "configure");
          expect(observed.spawned).toHaveLength(1);
          expect(observed.launches.filter((entry) => entry.refused)).toHaveLength(1);
          expect((yield* reports(current.dir)).slice(before)).toEqual([]);
          const record = yield* until(current.store.load("cold"));
          expect(record?.sessionMaterialization?.state).toBe("pending");
          expect(record?.agentSessionId).toBe(undefined);
          expect(
            store.saved.filter(
              (saved) =>
                saved.sessionMaterialization?.state === "pending" &&
                saved.agentSessionId !== undefined,
            ),
          ).toEqual([]);
        });
      }
    }

    it("PH3: command probes ask the same admission, admitted while starting and refused cold", function* () {
      const current = yield* world();
      // A launcher named the way the runtime probes before starting it.
      const gemini = join(current.dir, "gemini");
      yield* writeTextFile(
        gemini,
        `#!/usr/bin/env ${cliRuntime() === "bun" ? "bun" : "node"}\n` +
          'if (process.argv.includes("--version")) { console.log("9.9.9"); process.exit(0); }\n' +
          `process.argv = [process.argv[0], ${JSON.stringify(current.agent)}];\n` +
          `require(${JSON.stringify(current.agent)});\n`,
      );
      yield* until(chmod(gemini, 0o755));
      const gate = createAdmissionGate();
      const { options, observed } = observing({
        cwd: current.dir,
        sessionStore: current.store,
        agentRegistry: { resolve: () => [gemini, "--acp"], list: () => ["gemini"] },
        permissionMode: "deny-all",
        processLifecycle: gate.lifecycle,
      });
      const runtime = createAcpRuntime(options);
      yield* ensure(() => until(runtime.shutdown()));
      const preparation = gate.admit("probed");
      const handle = yield* until(
        runtime.ensureSession({
          sessionKey: "probed",
          agent: "gemini",
          mode: "persistent",
          materialization: "first-turn-acceptance",
        }),
      );
      preparation.seal(handle.backendSessionId);
      expect(
        observed.launches.map((entry) => [entry.sessionKey, entry.args.includes("--version")]),
      ).toEqual([
        ["probed", true],
        ["probed", false],
      ]);
      preparation.call = "turn";
      yield* until(killOwner(observed, "probed"));
      const result = yield* drained(
        runtime.startTurn({ handle, text: "never sent", mode: "prompt", requestId: "probed" }),
      );
      expect(result.status).toBe("failed");
      // The cold start's first ask is its probe, and nothing runs after it.
      expect(observed.launches.slice(2)).toEqual([
        { sessionKey: "probed", args: expect.arrayContaining(["--version"]), refused: true },
      ]);
      // The probe and the agent it admitted while starting, and nothing since.
      expect(observed.spawned).toHaveLength(2);
    });
  },
);

/** Points at which a provider test loses the provisional owner, or arranges another failure. */
interface Plan {
  /** Kill the owner once the nth ensure (counting from one) has answered. */
  killAfterEnsure?: (n: number) => boolean;
  /** Kill the owner before delegating the nth configuration write. */
  killBeforeWrite?: (n: number) => boolean;
  /** Kill the owner after the nth configuration write has answered. */
  killAfterWrite?: (n: number) => boolean;
  /** Reject the nth close without closing. */
  failClose?: (n: number) => boolean;
  /** Kill the owner when the runtime saves the first prompt submission. */
  killOnSubmission?: boolean;
  /** Hold the nth ensure until the returned promise settles. */
  holdEnsure?: (n: number) => Promise<void> | undefined;
  /**
   * Replace every turn with one that reports its prompt as handed to the
   * transport, then asks for a cold launch, then fails.
   */
  handoffThenRefuse?: boolean;
  /** Rewrite the saved record the first load after acceptance answers with. */
  tamperPromotion?: (record: AcpSessionRecord) => AcpSessionRecord;
}

interface ProviderRun {
  readonly ok: boolean;
  readonly output: string;
  readonly history: string;
  /** Every Prompt record the run retained, read back as a cold reader reads it. */
  readonly prompts: PromptRecord[];
}

/**
 * One provider over the patched runtime and a controlled child, with the
 * plan's losses applied at the runtime boundary and nowhere else.
 */
function* recoveryWorld(plan: Plan = {}, dependencies: Partial<AcpxProviderDependencies> = {}) {
  const current = yield* world(true);
  yield* writeTextFile(join(current.dir, "methods.jsonl"), "");
  yield* writeTextFile(join(current.dir, "unique-sessions"), "enabled");
  const store = recordingStore(current.store);
  const counts = { ensures: 0, writes: 0, closes: 0, turns: 0 };
  const mappings: AcpxSessionIdentity[] = [];
  const mappedAgainst: (AcpSessionRecord | undefined)[] = [];
  let observed: Observed | undefined;
  let submissionKilled = false;
  const sessionKey = "provisional";

  const createRuntime = (given: AcpRuntimeOptions): ProbeCapableRuntime => {
    const watched = observing({
      ...given,
      sessionStore: {
        load: (key) => given.sessionStore.load(key),
        save: (record) => {
          const saving = given.sessionStore.save(record);
          if (
            plan.killOnSubmission === true &&
            !submissionKilled &&
            record.sessionMaterialization?.state === "pending" &&
            record.messages.length > 0
          ) {
            submissionKilled = true;
            return saving.then(() => killOwner(watched.observed, sessionKey));
          }
          return saving;
        },
      },
    });
    observed = watched.observed;
    const runtime = createAcpRuntime(watched.options);
    const overrides: Partial<ProbeCapableRuntime> = {
      ensureSession(input) {
        const n = ++counts.ensures;
        const held = plan.holdEnsure?.(n);
        const answer = runtime
          .ensureSession(input)
          .then((handle) =>
            plan.killAfterEnsure?.(n) === true
              ? killOwner(watched.observed, input.sessionKey).then(() => handle)
              : handle,
          );
        return held === undefined ? answer : held.then(() => answer);
      },
      setConfigOption(input) {
        const n = ++counts.writes;
        const before =
          plan.killBeforeWrite?.(n) === true
            ? killOwner(watched.observed, sessionKey)
            : Promise.resolve();
        return before
          .then(() => runtime.setConfigOption(input))
          .then((response) =>
            plan.killAfterWrite?.(n) === true
              ? killOwner(watched.observed, sessionKey).then(() => response)
              : response,
          );
      },
      startTurn(input) {
        counts.turns++;
        if (plan.handoffThenRefuse === true) {
          // The order a later runtime could use: the prompt reaches the
          // transport, then turn cleanup asks for a cold launch of the same
          // session, then the turn fails. Through the hooks the provider
          // composed, exactly as the runtime would call them.
          given.onAcpMessage?.("outbound", {
            jsonrpc: "2.0",
            id: counts.turns,
            method: "session/prompt",
            params: { sessionId: input.handle.backendSessionId, prompt: [] },
          });
          try {
            const decided = watched.options.processLifecycle?.onBeforeSpawn?.({
              launchId: `cold-${counts.turns}`,
              scope: { kind: "runtime-session", sessionKey: input.handle.sessionKey },
              command: "agent",
              args: [],
              cwd: current.dir,
            });
            decided?.catch(() => {});
          } catch {
            // Refused, as a sealed preparation refuses any cold launch.
          }
          const failure = new Error("the transport failed after the prompt was handed to it");
          const rejected = Promise.reject(failure);
          rejected.catch(() => {});
          const turn: AcpRuntimeTurn = {
            requestId: input.requestId,
            materialized: rejected,
            promptStarted: rejected,
            events: {
              [Symbol.asyncIterator]: () => ({
                next: () => Promise.resolve({ done: true as const, value: undefined }),
              }),
            },
            result: Promise.resolve({ status: "failed", error: { message: failure.message } }),
            cancel: () => Promise.resolve(),
            closeStream: () => Promise.resolve(),
          };
          return turn;
        }
        const turn = runtime.startTurn(input);
        const tamper = plan.tamperPromotion;
        if (tamper === undefined) {
          return turn;
        }
        // Accepted for real; what the provider then reads back is rewritten.
        const materialized = turn.materialized.then((value) => {
          store.tamperNextLoad = tamper;
          return value;
        });
        materialized.catch(() => {});
        return new Proxy(turn, {
          get(target, property) {
            if (property === "materialized") {
              return materialized;
            }
            const value = Reflect.get(target, property);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      },
      close(input) {
        const n = ++counts.closes;
        if (plan.failClose?.(n) === true) {
          return Promise.reject(new Error("controlled close failure"));
        }
        return runtime.close(input);
      },
    };
    // Forwarding, so every method the provider reaches that is not overridden
    // is the runtime's own, called on the runtime.
    return new Proxy(runtime, {
      get(target, property) {
        if (Object.hasOwn(overrides, property)) {
          return Reflect.get(overrides, property);
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };

  const providerDependencies: AcpxProviderDependencies = {
    sessionStore: store,
    createRuntime,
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
        return {
          sessionKey,
          cwd: current.dir,
          state: mappings.length > 0 ? "existing" : "new",
        };
      },
      *recordSessionIdentity(_details, identity) {
        mappedAgainst.push(yield* until(current.store.load(sessionKey)));
        mappings.push(identity);
      },
    },
    ...dependencies,
  };

  function* run(source: string): Operation<ProviderRun> {
    return yield* scoped(function* () {
      yield* installAgentComponents({
        defaultAgent: "scribe",
        rootProvider: {
          options: { defaultAgent: "scribe", permissionMode: "deny-all" },
          factory: createAcpxProvider(providerDependencies),
        },
      });
      const doc = join(current.dir, "provisional.md");
      yield* writeTextFile(doc, source);
      yield* useNormalizedOutput();
      const journal = yield* useJournalStream(doc);
      const execution = yield* executeInstalled({ path: doc, stream: journal }, [
        { components: agentIdentityComponents() },
      ]);
      const output = yield* execution.output;
      let next = yield* output.next();
      while (!next.done) {
        next = yield* output.next();
      }
      const result = yield* execution;
      return {
        ok: result.ok,
        output: String(next.value),
        history: JSON.stringify(journal.snapshot()),
        prompts: journal.snapshot().flatMap((event) => {
          if (
            event.type !== "yield" ||
            event.description.type !== "agent_prompt" ||
            event.result.status !== "ok"
          ) {
            return [];
          }
          const record = parsePromptRecord(event.result.value);
          return record === undefined ? [] : [record];
        }),
      };
    });
  }

  return {
    ...current,
    store,
    sessionKey,
    createRuntime,
    providerDependencies,
    counts,
    mappings,
    mappedAgainst,
    run,
    observed: () => observed,
    reports: () => reports(current.dir),
    *lifecycle() {
      return (yield* reports(current.dir))
        .filter((report) =>
          ["session/new", "session/load", "session/prompt"].includes(report.method),
        )
        .map((report) =>
          report.method === "session/prompt"
            ? `prompt(${report.sessionId}:${report.text})`
            : report.method,
        );
    },
  };
}

const ONE_PROMPT =
  '<Agent name="scribe"><Session name="review"><Prompt text="hello" /></Session></Agent>';
const TWO_PROMPTS =
  '<Agent name="scribe"><Session name="review"><Prompt text="hello" /><Prompt text="again" /></Session></Agent>';

function sessionIdsOf(all: MethodReport[], method: string): (string | undefined)[] {
  return all.filter((report) => report.method === method).map((report) => report.sessionId);
}

describe(
  "Tier PR — provider-owned first-Prompt recovery",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    beforeEach(journalBeforeEach(OWNER));

    it("PR1: a lost provisional owner is prepared fresh once, and the replacement is what is mapped and used next", function* () {
      const f = yield* recoveryWorld({ killAfterEnsure: (n) => n === 1 });
      const ran = yield* f.run(TWO_PROMPTS);
      expect(ran.ok).toBe(true);
      expect(ran.output).toContain("answer:hello");
      expect(ran.output).toContain("answer:again");
      expect(f.counts.ensures).toBe(2);
      const all = yield* f.reports();
      // A unique-session peer names each session after its own process.
      const created = (f.observed()?.spawned ?? []).map((entry) => `session-${entry.pid}`);
      expect(sessionIdsOf(all, "session/new")).toHaveLength(2);
      expect(created).toHaveLength(2);
      expect(created[0]).not.toBe(created[1]);
      // Nothing was loaded beneath the abandoned handle, and every prompt went
      // to the replacement: the first exactly once, the next one reusing it.
      expect(sessionIdsOf(all, "session/load")).toEqual([]);
      expect(all.filter((report) => report.method === "session/prompt")).toEqual([
        expect.objectContaining({ sessionId: created[1], text: "hello" }),
        expect.objectContaining({ sessionId: created[1], text: "again" }),
      ]);
      const record = yield* until(f.store.load(f.sessionKey));
      expect(f.mappings).toEqual([
        {
          acpxRecordId: f.sessionKey,
          acpSessionId: created[1],
          agentSessionId: `native-${created[1]}`,
        },
      ]);
      // Saved before it was mapped, under the same identities.
      expect(f.mappedAgainst[0]?.agentSessionId).toBe(`native-${created[1]}`);
      expect(record?.acpSessionId).toBe(created[1]);
      expect(record?.agentSessionId).toBe(`native-${created[1]}`);
      expect(
        f.store.saved.filter(
          (saved) =>
            saved.sessionMaterialization?.state === "pending" && saved.agentSessionId !== undefined,
        ),
      ).toEqual([]);
      expect(f.observed()?.launches.filter((entry) => entry.refused)).toHaveLength(1);
      // One record per Prompt: the recovered one keeps its observation, the next
      // keeps none, and nothing else was retained.
      expect(ran.prompts.map((record) => [record.status, record.recovery])).toEqual([
        ["completed", { kind: "acp-provisional-owner-lost", abandonedAcpSessionId: created[0] }],
        ["completed", undefined],
      ]);
    });

    it("PR2: a second loss ends the Prompt with no prompt sent and no third preparation", function* () {
      const f = yield* recoveryWorld({ killAfterEnsure: () => true });
      const ran = yield* f.run(ONE_PROMPT);
      expect(ran.ok).toBe(false);
      expect(ran.history).toContain("lost the one fresh preparation made to replace it");
      // The failed Prompt keeps the one recovery it authorized, naming the
      // first abandoned loading target.
      const abandoned = `session-${f.observed()?.spawned[0]?.pid}`;
      expect(ran.prompts.map((record) => [record.status, record.recovery])).toEqual([
        ["failed", { kind: "acp-provisional-owner-lost", abandonedAcpSessionId: abandoned }],
      ]);
      expect(f.counts.ensures).toBe(2);
      const all = yield* f.reports();
      expect(sessionIdsOf(all, "session/new")).toHaveLength(2);
      expect(all.filter((report) => report.method !== "session/new")).toEqual([]);
      expect(f.mappings).toEqual([]);
      const record = yield* until(f.store.load(f.sessionKey));
      expect(record?.sessionMaterialization?.state).toBe("pending");
      expect(record?.agentSessionId).toBe(undefined);
    });

    it("PR3: a prompt handed to the transport is never resent, even when its owner is then lost", function* () {
      const f = yield* recoveryWorld();
      yield* writeTextFile(join(f.dir, "hold-prompt"), "enabled");
      const killed = withResolvers<void>();
      yield* spawn(function* () {
        for (let i = 0; i < 2000; i++) {
          if ((yield* f.reports()).some((report) => report.method === "session/prompt")) {
            yield* until(killOwner(f.observed()!, f.sessionKey));
            killed.resolve();
            return;
          }
          yield* until(new Promise((done) => setTimeout(done, 5)));
        }
      });
      const ran = yield* f.run(ONE_PROMPT);
      yield* killed.operation;
      expect(ran.ok).toBe(false);
      expect(f.counts.ensures).toBe(1);
      const all = yield* f.reports();
      expect(all.filter((report) => report.method === "session/prompt")).toHaveLength(1);
      expect(sessionIdsOf(all, "session/new")).toHaveLength(1);
      expect(f.mappings).toEqual([]);
    });

    it("PR4: an owner lost after the turn selected it fails without a fresh preparation", function* () {
      const f = yield* recoveryWorld({ killOnSubmission: true });
      const ran = yield* f.run(ONE_PROMPT);
      expect(ran.ok).toBe(false);
      expect(f.counts.ensures).toBe(1);
      expect(sessionIdsOf(yield* f.reports(), "session/new")).toHaveLength(1);
      expect(f.mappings).toEqual([]);
    });

    it("PR5: a validation failure prepares nothing fresh even though no prompt was sent", function* () {
      const f = yield* recoveryWorld();
      const ran = yield* f.run(
        '<Agent name="scribe"><Session name="review" model="no-such-model"><Prompt text="hello" /></Session></Agent>',
      );
      expect(ran.ok).toBe(false);
      expect(ran.history).toContain("no-such-model");
      expect(f.counts.ensures).toBe(1);
      expect((yield* f.reports()).some((report) => report.method === "session/prompt")).toBe(false);
    });

    it("PR6: a configured first Prompt applies and reads back its settings on the replacement", function* () {
      const f = yield* recoveryWorld({ killAfterEnsure: (n) => n === 1 });
      const ran = yield* f.run(CONFIGURED);
      expect(ran.ok).toBe(true);
      expect(f.counts.ensures).toBe(2);
      const replacement = `session-${f.observed()?.spawned.at(-1)?.pid}`;
      const all = yield* f.reports();
      // The abandoned preparation's write was refused before any process, so
      // every setting on the wire was written to the replacement.
      expect(
        all
          .filter((report) => report.method === "session/set_config_option")
          .map((report) => [report.sessionId, report.value]),
      ).toEqual([
        [replacement, "selected"],
        [replacement, "xhigh"],
      ]);
      expect(all.filter((report) => report.method === "session/prompt")).toEqual([
        expect.objectContaining({ sessionId: replacement, text: "hello" }),
      ]);
    });

    it("PR7: a configuration failure whose restoration then meets the lost owner is not recovered", function* () {
      // The effort write lands but is not applied, and the owner is lost after
      // it answers: the request fails on its own terms, and only restoration
      // meets the sealed gate.
      const f = yield* recoveryWorld({ killAfterWrite: (n) => n === 2 });
      yield* writeTextFile(join(f.dir, "ignore-effort"), "enabled");
      const ran = yield* f.run(CONFIGURED);
      expect(ran.ok).toBe(false);
      expect(ran.history).toContain('did not apply the effort level \\"xhigh\\"');
      expect(ran.history).toContain("will not be used again during this run");
      expect(f.counts.ensures).toBe(1);
      expect(f.observed()?.launches.filter((entry) => entry.refused)).toHaveLength(1);
      expect((yield* f.reports()).some((report) => report.method === "session/prompt")).toBe(false);
    });

    it("PR8: an owner lost during the request's own write recovers, and restoration's poisoning of the abandoned conversation is not kept", function* () {
      // The model write lands, the owner is lost, the effort write is refused,
      // and restoring the model is refused as well — leaving the abandoned
      // preparation unusable. The fresh preparation is configured from scratch.
      const f = yield* recoveryWorld({ killAfterWrite: (n) => n === 1 });
      const ran = yield* f.run(CONFIGURED_TWICE);
      expect(ran.ok).toBe(true);
      expect(f.counts.ensures).toBe(2);
      const replacement = `session-${f.observed()?.spawned.at(-1)?.pid}`;
      const all = yield* f.reports();
      expect(
        all
          .filter(
            (report) =>
              report.method === "session/set_config_option" && report.sessionId === replacement,
          )
          .map((report) => report.value),
      ).toEqual(["selected", "xhigh"]);
      expect(all.filter((report) => report.method === "session/prompt")).toEqual([
        expect.objectContaining({ sessionId: replacement, text: "hello" }),
        // The same session is used again: nothing the abandoned conversation's
        // restoration left behind refuses it.
        expect.objectContaining({ sessionId: replacement, text: "again" }),
      ]);
      expect(f.observed()?.launches.filter((entry) => entry.refused)).toHaveLength(2);
    });

    it("PR9: a close that did not settle keeps the lost preparation owned and prepares nothing fresh", function* () {
      const f = yield* recoveryWorld({
        killAfterEnsure: (n) => n === 1,
        failClose: (n) => n === 1,
      });
      const ran = yield* f.run(ONE_PROMPT);
      expect(ran.ok).toBe(false);
      expect(f.counts.ensures).toBe(1);
      expect(sessionIdsOf(yield* f.reports(), "session/new")).toHaveLength(1);
      expect(f.mappings).toEqual([]);
    });

    it("PR10: cancellation during the fresh preparation starts no turn and closes what it answered", function* () {
      let release!: () => void;
      const held = new Promise<void>((done) => {
        release = done;
      });
      const f = yield* recoveryWorld({
        killAfterEnsure: (n) => n === 1,
        holdEnsure: (n) => (n === 2 ? held : undefined),
      });
      const task = yield* spawn(() => f.run(ONE_PROMPT));
      for (let i = 0; i < 2000 && f.counts.ensures < 2; i++) {
        yield* until(new Promise((done) => setTimeout(done, 5)));
      }
      expect(f.counts.ensures).toBe(2);
      const halting = yield* spawn(() => task.halt());
      // The halted ensure is still answered and closed, not walked away from.
      release();
      yield* halting;
      expect(f.counts.ensures).toBe(2);
      expect((yield* f.reports()).some((report) => report.method === "session/prompt")).toBe(false);
      expect(f.mappings).toEqual([]);
      expect(f.counts.closes).toBeGreaterThanOrEqual(2);
    });

    it("PR11: the replacement is created under the same workflow tool and environment controls", function* () {
      const controls = {
        disallowedTools: ["ScheduleWakeup", "Monitor"],
        env: { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" },
      };
      const f = yield* recoveryWorld(
        { killAfterEnsure: (n) => n === 1 },
        { newSessionOptions: controls },
      );
      const ran = yield* f.run(ONE_PROMPT);
      expect(ran.ok).toBe(true);
      expect(
        (yield* f.reports())
          .filter((report) => report.method === "session/new")
          .map((report) => report.disallowedTools),
      ).toEqual([controls.disallowedTools, controls.disallowedTools]);
      const record = yield* until(f.store.load(f.sessionKey));
      expect(record?.acpx?.session_options?.disallowed_tools).toEqual(controls.disallowedTools);
      expect(record?.acpx?.session_options?.env).toEqual(controls.env);
    });

    it("PR12: an established conversation still reopens cold, and an unprovisional one is not gated", function* () {
      const f = yield* recoveryWorld();
      expect((yield* f.run(ONE_PROMPT)).ok).toBe(true);
      const reopened = yield* f.run(
        '<Agent name="scribe"><Session name="review"><Prompt text="again" /></Session></Agent>',
      );
      expect(reopened.ok).toBe(true);
      // The established reopen loads the original conversation, as it always has,
      // and creates nothing in its place.
      const all = yield* f.reports();
      expect(sessionIdsOf(all, "session/new")).toHaveLength(1);
      const prompted = all.filter((report) => report.method === "session/prompt");
      expect(prompted.map((report) => report.text)).toEqual(["hello", "again"]);
      expect(prompted[1]?.sessionId).toBe(prompted[0]?.sessionId);
      expect(all.some((report) => report.method === "session/load")).toBe(true);
      expect(f.observed()?.launches.some((entry) => entry.refused)).toBe(false);
      expect(reopened.prompts.map((record) => record.recovery)).toEqual([undefined]);
    });

    it("PR13: a direct caller with no recovery receiver or journal still recovers", function* () {
      const f = yield* recoveryWorld({ killAfterEnsure: (n) => n === 1 });
      yield* Agent.around(
        {
          // deno-lint-ignore require-yield
          *agent([name]) {
            return name ?? "scribe";
          },
        },
        { at: "min" },
      );
      const provider = yield* useAcpxProvider(
        { defaultAgent: "scribe", permissionMode: "deny-all" },
        f.providerDependencies,
      );
      const reply = yield* scoped(function* () {
        const subscription = yield* provider.promptStream("hello", { session: "review" });
        let next = yield* subscription.next();
        while (!next.done) {
          next = yield* subscription.next();
        }
        return next.value;
      });
      expect(reply).toContain("answer:hello");
      expect(f.counts.ensures).toBe(2);
      const replacement = `session-${f.observed()?.spawned.at(-1)?.pid}`;
      expect((yield* f.reports()).filter((report) => report.method === "session/prompt")).toEqual([
        expect.objectContaining({ sessionId: replacement, text: "hello" }),
      ]);
    });
  },
);

const CONFIGURED =
  '<Agent name="scribe"><Session name="review" model="selected" effort="xhigh"><Prompt text="hello" /></Session></Agent>';

describe(
  "Tier PN — provisional native-launch preparation",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    beforeEach(journalBeforeEach(OWNER));

    it("PN1: a lost provisional owner refuses the materialization turn, with no fresh preparation or handoff", function* () {
      const f = yield* recoveryWorld({ killAfterEnsure: (n) => n === 1 });
      const nativeSpawns: unknown[] = [];
      yield* installControlledLauncher({
        record: (request) => {
          nativeSpawns.push(request);
        },
        onNotify: () => {},
        outcome: () => ({ exitCode: 0 }),
      });
      const phases: string[] = [];
      let materialized: MaterializedLaunchRecord | undefined;
      const coordinator: AgentLaunchCoordinator = {
        *perform(_request, launched) {
          const prepared = yield* launched.prepare();
          phases.push("prepared");
          if (prepared.failure !== undefined || prepared.materialization === undefined) {
            throw new Error(`preparation planned no turn: ${JSON.stringify(prepared.failure)}`);
          }
          if (launched.materialize === undefined) {
            throw new Error("this provider offers no materialization phase");
          }
          const record = yield* launched.materialize(prepared, prepared.materialization);
          materialized = record;
          phases.push("materialized");
          if (record.failure === undefined) {
            yield* launched.detach(prepared);
            phases.push("detached");
          }
        },
        // deno-lint-ignore require-yield
        *refuse(_request, preparation) {
          phases.push(`refused:${preparation.failure?.class}`);
        },
        sessionUse: () => undefined,
        sessionSetup: () => {
          throw new Error("this launch routes no session request");
        },
        checkpoint: () => {
          throw new Error("this launch names no provider turn");
        },
      };
      const factory = createAcpxProvider({
        sessionStore: f.store,
        createRuntime: f.createRuntime,
        agentRegistry: f.registry,
        coordinator: makeCoordinator().coordinator,
        nativeAdapters: {
          scribe: {
            launcher: "scribe",
            identity: "provider-returned",
            acceptance: "first-turn-acceptance",
            resume: (id) => ["scribe", id],
            materialization: { promptVersion: "test-v1", prompt: "materialize" },
          },
        },
        advertiseNativeLaunch: ["scribe"],
        advertiseClientNativeAttachment: [],
        *agentCwd() {
          return f.dir;
        },
      });
      yield* factory({ defaultAgent: "scribe", permissionMode: "deny-all" }, coordinator);
      const request: AgentLaunchRequest = {
        instructions: "launch instructions",
        agent: "scribe",
        cwd: f.dir,
        additionalDirectories: [],
        permissionMode: "approve-reads",
        with: () => request,
      };
      yield* Agent.operations.launch(request);
      expect(phases).toEqual(["prepared", "materialized"]);
      expect(nativeSpawns).toEqual([]);
      expect(materialized?.failure?.class).toBe("materialization-failed");
      expect(f.counts.ensures).toBe(1);
      const all = yield* f.reports();
      expect(all.map((report) => report.method)).toEqual(["session/new"]);
      expect(f.observed()?.launches.filter((entry) => entry.refused)).toHaveLength(1);
      const launchedKey = f.observed()?.spawned[0]?.sessionKey ?? "";
      const record = yield* until(f.store.load(launchedKey));
      expect(record?.sessionMaterialization?.state).toBe("pending");
      expect(record?.agentSessionId).toBe(undefined);
    });
  },
);

const CONFIGURED_TWICE =
  '<Agent name="scribe"><Session name="review" model="selected" effort="xhigh"><Prompt text="hello" /><Prompt text="again" /></Session></Agent>';

describe("Tier PF — review corrections", { sanitizeOps: false, sanitizeResources: false }, () => {
  beforeEach(journalBeforeEach(OWNER));

  it("PF1: after an exhausted recovery lost during configuration, a later Prompt prepares fresh and succeeds", function* () {
    const f = yield* recoveryWorld({ killAfterEnsure: (n) => n <= 2 });
    const ran = yield* f.run(CONFIGURED_TWICE);
    expect(ran.prompts.map((record) => [record.status, record.recovery?.kind])).toEqual([
      ["failed", "acp-provisional-owner-lost"],
      ["completed", undefined],
    ]);
    expect(ran.prompts[0]?.error?.message).toContain("lost the one fresh preparation");
    // Two preparations for the first Prompt and its own one for the second;
    // never a third within the first Prompt's operation.
    expect(f.counts.ensures).toBe(3);
    const third = `session-${f.observed()?.spawned.at(-1)?.pid}`;
    expect((yield* f.reports()).filter((report) => report.method === "session/prompt")).toEqual([
      expect.objectContaining({ sessionId: third, text: "again" }),
    ]);
  });

  it("PF2: when the exhausted preparation's close fails, it stays owned and sealed and nothing fresh starts", function* () {
    const f = yield* recoveryWorld({
      killAfterEnsure: (n) => n <= 2,
      failClose: (n) => n === 2,
    });
    const ran = yield* f.run(CONFIGURED_TWICE);
    expect(ran.ok).toBe(false);
    expect(ran.prompts.map((record) => record.status)).toEqual(["failed", "failed"]);
    expect(ran.prompts[1]?.error?.message).toContain("cannot be reopened");
    expect(f.counts.ensures).toBe(2);
    expect((yield* f.reports()).some((report) => report.method === "session/prompt")).toBe(false);
    expect(f.mappings).toEqual([]);
  });

  it("PF3: a failed first Prompt whose owner is lost afterwards does not strand its session", function* () {
    const f = yield* recoveryWorld({ killAfterEnsure: (n) => n === 1 });
    const ran = yield* f.run(
      '<Agent name="scribe"><Session name="review" model="no-such-model"><Prompt text="hello" /></Session>' +
        '<Session name="review"><Prompt text="again" /></Session></Agent>',
    );
    expect(ran.prompts.map((record) => [record.status, record.recovery])).toEqual([
      ["failed", undefined],
      ["completed", undefined],
    ]);
    expect(f.counts.ensures).toBe(2);
    const second = `session-${f.observed()?.spawned.at(-1)?.pid}`;
    expect((yield* f.reports()).filter((report) => report.method === "session/prompt")).toEqual([
      expect.objectContaining({ sessionId: second, text: "again" }),
    ]);
  });

  it("PF4: a prompt handed to the transport forbids a fresh preparation even when a cold launch is then refused", function* () {
    const f = yield* recoveryWorld({ handoffThenRefuse: true });
    const ran = yield* f.run(ONE_PROMPT);
    expect(ran.ok).toBe(false);
    // The refusal was recorded during the turn, so only the handoff witness
    // keeps this from reading as a provisional owner loss.
    expect(f.observed()?.launches.filter((entry) => entry.refused)).toHaveLength(1);
    expect(f.counts.ensures).toBe(1);
    expect(f.counts.turns).toBe(1);
    expect(ran.prompts).toHaveLength(1);
    expect(ran.prompts[0]?.recovery).toBe(undefined);
    expect(ran.prompts[0]?.error?.message).toContain(
      "the transport failed after the prompt was handed to it",
    );
    expect(f.mappings).toEqual([]);
  });

  const tampered: [string, (record: AcpSessionRecord) => AcpSessionRecord][] = [
    [
      "is still pending",
      (record) => ({
        ...record,
        sessionMaterialization: {
          state: "pending",
          contract: "executablemd.session-materialization/v1",
        },
      }),
    ],
    ["names another loading target", (record) => ({ ...record, acpSessionId: "another-target" })],
    [
      "asserts another native identity",
      (record) => ({ ...record, agentSessionId: "another-native" }),
    ],
  ];
  for (const [name, tamper] of tampered) {
    it(`PF5: an accepted turn whose saved record ${name} is not mapped and exposes nothing`, function* () {
      const f = yield* recoveryWorld({ tamperPromotion: tamper });
      const ran = yield* f.run(ONE_PROMPT);
      expect(ran.ok).toBe(false);
      expect(f.mappings).toEqual([]);
      expect(ran.output).not.toContain("answer:hello");
      expect(ran.prompts).toHaveLength(1);
      expect(ran.prompts[0]?.status).toBe("failed");
      expect(ran.prompts[0]?.agentSessionId).toBe(undefined);
      expect(ran.prompts[0]?.error?.message).toContain("saved record does not name");
      // Given up through its runtime, and nothing prepared in its place.
      expect(f.counts.closes).toBe(1);
      expect(f.counts.ensures).toBe(1);
    });
  }

  it("PF6: an adapter that asserts no native identity is mapped once accepted", function* () {
    const f = yield* recoveryWorld();
    yield* writeTextFile(f.agent, STANDARD_AGENT_SOURCE);
    const ran = yield* f.run(ONE_PROMPT);
    expect(ran.ok).toBe(true);
    expect(ran.output).toContain("answer:hello");
    const record = yield* until(f.store.load(f.sessionKey));
    expect(record?.agentSessionId).toBe(undefined);
    expect(f.mappings).toEqual([
      { acpxRecordId: f.sessionKey, acpSessionId: record?.acpSessionId },
    ]);
  });
});
