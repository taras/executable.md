/**
 * Tier HC — which hosts can own an agent session, and what the others do
 * (specs/native-agent-session-launch-spec.md §Hosts).
 *
 * This file runs under all three runtimes, because the behavior it tests is about
 * the differences between them: Deno, the compiled binary and Bun 1.5 on macOS
 * and Linux build a coordinator, Node builds none, and a provider handed none
 * refuses every advertised provider-returned operation before contacting an
 * agent. Running it on one runtime would prove one side of that and assume the
 * other.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { ensure, scoped, until } from "effection";
import type { Operation } from "effection";
import { ensureDir, readTextFile, rm } from "@effectionx/fs";
import { randomUUID } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import process from "node:process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Agent } from "@executablemd/agent/api";
import type {
  AgentLaunchRequest,
  AgentLaunchCoordinator,
  LaunchRecord,
  PreparedLaunchRecord,
} from "@executablemd/agent/api";
import {
  API,
  createBunAgentSessionHost,
  createDenoAgentSessionCoordinator,
  hasDenoAgentSessionCoordinator,
  installControlledLauncher,
} from "@executablemd/runtime";
import type { AgentSessionCoordinator } from "@executablemd/runtime";
import {
  ADVERTISED_CLIENT_NATIVE_ATTACHMENT,
  ADVERTISED_NATIVE_LAUNCH,
  createAcpxProvider,
  createBunSessionRouteStore,
  createDenoSessionRouteStore,
  createMemorySessionRouteStore,
} from "@executablemd/acp";
import type { AgentSessionRouteStore, NativeAdapter, NativeBinding } from "@executablemd/acp";
import type { NativeLaunchRequest } from "@executablemd/runtime";
import { createFakeSelection } from "../../acp/tests/helpers.ts";
import type { FakeSelectionHarness } from "../../acp/tests/helpers.ts";
import {
  sessionCoordinatorRoot,
  useBunMachineSessions,
  useMachineSessions,
  useSessionCoordinator,
} from "../src/session-coordinator.ts";
import { ownsSessions } from "./support/session-host.ts";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

function onDeno(): boolean {
  const found: unknown = Reflect.get(globalThis, "Deno");
  return typeof found === "object" && found !== null;
}

/** What this runtime owns a session through under `root`, or neither half. */
function hostAt(root: string): {
  coordinator?: AgentSessionCoordinator;
  routeStore?: AgentSessionRouteStore;
} {
  const host = createBunAgentSessionHost(root);
  return host
    ? { coordinator: host.coordinator, routeStore: createBunSessionRouteStore(root, host) }
    : {
        coordinator: createDenoAgentSessionCoordinator(root),
        routeStore: createDenoSessionRouteStore(root),
      };
}

/** What this runtime's own entrypoint assembles. */
function assembly() {
  return onDeno() ? useMachineSessions() : useBunMachineSessions();
}

function entrypoint(name: string): Operation<string> {
  return readTextFile(join(SRC, name));
}

/** Enough of a runtime to prove the provider never reached one. */
interface RuntimeProbe {
  /**
   * Every way this runtime could have been contacted at all.
   *
   * Asking whether an agent is available spawns a probe child, and that is
   * provider work on a session whose construction nothing has settled yet.
   */
  doctors: number;
  runtimes: number;
  ensures: number;
  closes: number;
}

/**
 * A runtime that counts what reaches it.
 *
 * `confirms` lets it answer exactly one kind of work: an exact load of a named
 * conversation, asserting that same identity — what a fresh client-native
 * launch asks after its native child has exited. Everything else is refused.
 */
function probeRuntime(probe: RuntimeProbe, confirms = false) {
  return () => {
    probe.runtimes += 1;
    return {
      doctor() {
        probe.doctors += 1;
        return Promise.resolve({ ok: true, agents: [] } as never);
      },
      ensureSession(input: { sessionKey: string; resumeSessionId?: string }) {
        probe.ensures += 1;
        if (confirms && input.resumeSessionId !== undefined) {
          return Promise.resolve({
            sessionKey: input.sessionKey,
            backend: "acpx",
            runtimeSessionName: input.sessionKey,
            agentSessionId: input.resumeSessionId,
          });
        }
        return Promise.reject(new Error("this test's provider must not reach a runtime"));
      },
      startTurn() {
        throw new Error("this test's provider must not start a turn");
      },
      runTurn() {
        throw new Error("this test's provider must not start a turn");
      },
      cancel() {
        return Promise.resolve();
      },
      close() {
        probe.closes += 1;
        return Promise.resolve();
      },
    } as never;
  };
}

/** What core does with each phase, minus the journal. */
function collectingCoordinator(records: LaunchRecord[]): AgentLaunchCoordinator {
  return {
    // These suites route launches, never a `<Session>` request. Throwing
    // rather than answering means a request that did reach here fails
    // loudly instead of being handed an identity nobody derived.
    sessionSetup: () => {
      throw new Error("this stub coordinator routes no session request");
    },
    sessionUse: (routed) =>
      typeof routed === "object" && routed !== null ? { session: routed } : undefined,
    // As with a request, these suites name no provider turn. Throwing means a
    // checkpoint that did reach here fails loudly rather than being recorded by
    // a coordinator nothing is asserting against.
    checkpoint: () => {
      throw new Error("this stub coordinator names no provider turn");
    },
    *perform(_request, phases) {
      const prepared = yield* phases.prepare();
      records.push(prepared);
    },
    // deno-lint-ignore require-yield
    *refuse(_request, preparation) {
      records.push(preparation);
    },
  };
}

/**
 * The whole phase sequence, the way core drives it.
 *
 * `collectingCoordinator` stops after preparation, which is all the ownership
 * cases need. A case about what the host hands the launcher has to go the
 * distance, and stops at the first phase that carries a failure — exactly as
 * the real coordinator does before deriving a result.
 */
function performingCoordinator(records: LaunchRecord[]): AgentLaunchCoordinator {
  return {
    // As above: these suites route launches, never a `<Session>` request.
    sessionSetup: () => {
      throw new Error("this stub coordinator routes no session request");
    },
    sessionUse: (routed) =>
      typeof routed === "object" && routed !== null ? { session: routed } : undefined,
    // As with a request, these suites name no provider turn. Throwing means a
    // checkpoint that did reach here fails loudly rather than being recorded by
    // a coordinator nothing is asserting against.
    checkpoint: () => {
      throw new Error("this stub coordinator names no provider turn");
    },
    *perform(_request, phases) {
      const prepared = yield* phases.prepare();
      records.push(prepared);
      if (prepared.failure) {
        return;
      }
      const detached = yield* phases.detach(prepared);
      records.push(detached);
      if (detached.failure) {
        return;
      }
      records.push(yield* phases.exit(prepared));
    },
    // deno-lint-ignore require-yield
    *refuse(_request, preparation) {
      records.push(preparation);
    },
  };
}

function launchRequest(agent = "claude"): AgentLaunchRequest {
  const request = {
    instructions: "You are the repository implementor.",
    agent,
    cwd: "/work",
    additionalDirectories: [] as readonly string[],
    permissionMode: "deny-all" as const,
    with: () => request,
  };
  return request;
}

/**
 * A Claude-shaped adapter whose provider returns the identity.
 *
 * The merged #518 shape, declared here because the real Claude adapter names
 * its own sessions now. Keeping it is what lets these cases say that a
 * provider-returned agent gained no new host requirement.
 */
const PROVIDER_RETURNED: NativeAdapter = {
  launcher: "claude",
  identity: "provider-returned",
  resume: (nativeSessionId) => ["claude", "--resume", nativeSessionId],
};

/** The Claude-shaped build contract a client-allocated adapter carries. */
const BINDING: NativeBinding = {
  command: "claude",
  version: (output) => {
    const line = output.trim();
    return /^\d+\.\d+\.\d+ \(Claude Code\)$/.test(line) ? line : undefined;
  },
  environment: (livePath) => ({ CLAUDE_CODE_EXECUTABLE: livePath }),
};

/** A Claude-shaped adapter that names its own sessions. */
const CLIENT_ALLOCATED: NativeAdapter = {
  launcher: "claude",
  identity: "client-allocated",
  binding: BINDING,
  allocate: () => randomUUID(),
  create: (nativeSessionId, instructionFile) => [
    "claude",
    "--session-id",
    nativeSessionId,
    "--system-prompt-file",
    instructionFile,
  ],
  resume: (nativeSessionId) => ["claude", "--resume", nativeSessionId],
};

/**
 * A route store that records every operation performed on it.
 *
 * "Performs no route work" is an assertion about absence, and absence is only
 * provable where something was watching.
 */
function countingRoutes(): { store: AgentSessionRouteStore; operations: string[] } {
  const inner = createMemorySessionRouteStore();
  const operations: string[] = [];
  return {
    operations,
    store: {
      *read(key) {
        operations.push("read");
        return yield* inner.read(key);
      },
      *publish(candidate) {
        operations.push("publish");
        return yield* inner.publish(candidate);
      },
    },
  };
}

/**
 * Run one launch against a provider built with or without a coordinator.
 *
 * `defaults: true` passes neither an advertisement nor an adapter, so what the
 * provider serves is the package's own `ADVERTISED_NATIVE_LAUNCH` and the
 * built-in Claude adapter — which is what an actual host assembles, and the
 * only way these cases can say anything about the shipped default.
 */
function* launchUnder(
  coordinator: AgentSessionCoordinator | undefined,
  records: LaunchRecord[],
  probe: RuntimeProbe,
  options: {
    adapter?: NativeAdapter;
    routeStore?: AgentSessionRouteStore;
    defaults?: boolean;
    launched?: NativeLaunchRequest[];
    agent?: string;
    /** The build this host would observe. Absent means it can observe none. */
    selection?: FakeSelectionHarness;
    /** Drive every phase, not only preparation. */
    perform?: boolean;
  } = {},
): Operation<void> {
  const agent = options.agent ?? "claude";
  yield* scoped(function* () {
    yield* API.Env.around({
      // deno-lint-ignore require-yield
      *cwd() {
        return "/work";
      },
    });
    yield* installControlledLauncher({
      record: (request) => options.launched?.push(request),
    });
    const factory = createAcpxProvider({
      createRuntime: probeRuntime(probe, options.perform === true),
      sessionStore: {
        load: () => Promise.resolve(undefined),
        save: () => Promise.resolve(),
      },
      agentRegistry: {
        resolve: () => "claude-cmd",
        list: () => ["claude"],
      },
      ...(options.defaults
        ? {}
        : {
            advertiseNativeLaunch: ["claude"],
            advertiseClientNativeAttachment: ["claude"],
            nativeAdapters: { claude: options.adapter ?? PROVIDER_RETURNED },
          }),
      ...(coordinator ? { coordinator } : {}),
      ...(options.routeStore ? { routeStore: options.routeStore } : {}),
      ...(options.selection ? { agentProcessEnv: options.selection.agentProcessEnv() } : {}),
    });
    yield* factory(
      { defaultAgent: agent, permissionMode: "deny-all" },
      options.perform ? performingCoordinator(records) : collectingCoordinator(records),
    );
    yield* Agent.operations.launch(launchRequest(agent));
  });
}

/** A directory this test owns, removed with it. */
function* useOwnedRoot(label: string): Operation<string> {
  const root = join(tmpdir(), `xmd-${label}-${randomUUID()}`);
  yield* ensureDir(root);
  yield* ensure(() => rm(root, { recursive: true, force: true }));
  return root;
}

describe("Tier HC — host session ownership", () => {
  it("HC1: only a host with advisory locking builds a coordinator", function* () {
    const { coordinator, routeStore } = hostAt(yield* useOwnedRoot("hc1"));
    expect(coordinator !== undefined).toBe(yield* ownsSessions());
    expect(routeStore !== undefined).toBe(yield* ownsSessions());
    expect(hasDenoAgentSessionCoordinator()).toBe(onDeno());
    expect(useSessionCoordinator() === undefined).toBe(!onDeno());
  });

  it("HC2: the coordination namespace is the machine-wide one, not a run's", function* () {
    const root = sessionCoordinatorRoot();
    // Found by every XMD process on the host, or it coordinates nothing.
    expect(root.endsWith(join(".acpx", "xmd-native-sessions", "v1"))).toBe(true);
    expect(root.includes("/work")).toBe(false);
  });

  it("HC3: a provider with no coordinator refuses before contacting the agent", function* () {
    const records: LaunchRecord[] = [];
    const probe: RuntimeProbe = { ensures: 0, closes: 0, doctors: 0, runtimes: 0 };
    yield* launchUnder(undefined, records, probe);

    const failure = records.find((record) => record.failure)?.failure;
    expect(failure?.class).toBe("unsupported-capability");
    // The refusal is what a host with no lock produces, and it costs nothing:
    // no ACP session was created, and none was closed.
    expect(probe.ensures).toBe(0);
    expect(probe.closes).toBe(0);
  });

  it("HC4: a coordinator this host can build gets past the ownership question", function* () {
    if (!(yield* ownsSessions())) {
      // Node builds none at all, which HC1 and HC3 already say.
      return;
    }
    // Rooted in a directory this test owns, never the machine-wide one: a
    // launch that stops mid-handoff leaves a recovery tombstone by design, and
    // planting one of those in the user's home is not a test's business.
    const root = join(tmpdir(), `xmd-hc-${randomUUID()}`);
    yield* ensureDir(root);
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const records: LaunchRecord[] = [];
    const probe: RuntimeProbe = { ensures: 0, closes: 0, doctors: 0, runtimes: 0 };
    let reached = false;
    try {
      yield* launchUnder(hostAt(root).coordinator, records, probe);
    } catch (error) {
      reached = error instanceof Error && error.message.includes("must not reach a runtime");
    }

    // Ownership was granted, so the launch got as far as the runtime this test
    // deliberately makes unreachable — it did not stop at the coordinator.
    expect(reached).toBe(true);
    expect(probe.ensures).toBe(1);
    expect(records.find((record) => record.failure)).toBe(undefined);
  });

  it("HC6: an agent that names its own sessions needs a route store too", function* () {
    // Fail-closed means what this agent actually needs. A host that can say who
    // owns the session but not how it was constructed cannot act on one a
    // native UI may be in — and it says so before any provider effect.
    const records: LaunchRecord[] = [];
    const probe: RuntimeProbe = { ensures: 0, closes: 0, doctors: 0, runtimes: 0 };
    yield* launchUnder(
      hostAt(join(tmpdir(), `xmd-hc6-${randomUUID()}`)).coordinator,
      records,
      probe,
      { adapter: CLIENT_ALLOCATED, selection: createFakeSelection() },
    );

    const failure = records.find((record) => record.failure)?.failure;
    expect(failure?.class).toBe("unsupported-capability");
    if (yield* ownsSessions()) {
      expect(failure?.message).toContain("construction routes");
    }
    // Zero provider work: no runtime was built and no probe child was spawned.
    expect(probe.runtimes).toBe(0);
    expect(probe.doctors).toBe(0);
    expect(probe.ensures).toBe(0);
    expect(probe.closes).toBe(0);
  });

  it("HC7: a provider-returned agent performs no route work at all", function* () {
    // #518's path is unchanged. It uses the coordinator and the existing ACP
    // path, and gains no route requirement merely because the same provider
    // package also serves an agent that names its own sessions.
    if (!(yield* ownsSessions())) {
      return;
    }
    const root = join(tmpdir(), `xmd-hc7-${randomUUID()}`);
    yield* ensureDir(root);
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const records: LaunchRecord[] = [];
    const probe: RuntimeProbe = { ensures: 0, closes: 0, doctors: 0, runtimes: 0 };
    const counted = countingRoutes();

    try {
      yield* launchUnder(hostAt(root).coordinator, records, probe, {
        routeStore: counted.store,
      });
    } catch {
      // The probe runtime is deliberately unreachable; what matters is what was
      // touched on the way there.
    }

    expect(probe.ensures).toBe(1);
    expect(counted.operations).toEqual([]);
  });

  it("HC8: the shipped default advertises exactly the adapters that were proven", function* () {
    // What a host actually assembles. A case that injected an advertisement
    // would prove the mechanism and say nothing about what ships.
    expect([...ADVERTISED_NATIVE_LAUNCH]).toEqual(["claude", "codex"]);
    // Advertisement is a claim about what has been proven against an installed
    // CLI, so an adapter nobody has run that proof for stays off the list.
    expect(ADVERTISED_NATIVE_LAUNCH).not.toContain("gemini");
  });

  it("HC9: a default Claude launch reaches the launcher here, and refuses elsewhere", function* () {
    const root = yield* useOwnedRoot("hc9");
    const records: LaunchRecord[] = [];
    const probe: RuntimeProbe = { ensures: 0, closes: 0, doctors: 0, runtimes: 0 };
    const launched: NativeLaunchRequest[] = [];
    // A host with a lock assembles both halves. Node builds neither, which is
    // what makes the same call refuse there.
    const { coordinator, routeStore } = hostAt(root);
    // A controlled selection, because the subject is the host assembly rather
    // than which Claude happens to be installed on the machine running this.
    const selection = createFakeSelection();

    yield* launchUnder(coordinator, records, probe, {
      defaults: true,
      perform: true,
      launched,
      selection,
      ...(routeStore ? { routeStore } : {}),
    });

    if (!(yield* ownsSessions())) {
      // Advertised and unservable is a refusal, and it costs nothing: no
      // runtime was built, no availability probe spawned, no identity
      // allocated and no child started.
      const failure = records.find((record) => record.failure)?.failure;
      expect(failure?.class).toBe("unsupported-capability");
      expect(launched).toEqual([]);
      expect(probe.runtimes).toBe(0);
      expect(probe.doctors).toBe(0);
      expect(probe.ensures).toBe(0);
      expect(probe.closes).toBe(0);
      return;
    }

    // The whole way to the launcher, and nothing was created through ACP on the
    // way: a session Claude names is materialized by the native process. Only
    // once that process exited was its allocated identity loaded over ACP, and
    // confirmed, before the launch reported success.
    expect(records.find((record) => record.failure)).toBe(undefined);
    expect(probe.runtimes).toBe(1);
    expect(probe.ensures).toBe(1);
    expect(probe.closes).toBe(1);
    expect(launched.length).toBe(1);
    const command = launched[0]!.command;
    // The exact file the host selected, not the launcher name: the name is
    // what the durable record carries, and this is what the run spawns.
    expect(command[0]).toBe(selection.path);
    expect(command[1]).toBe("--session-id");
    expect(command[3]).toBe("--system-prompt-file");
    // The prepared text crossed as a path, so it is in neither surface another
    // process can read.
    expect(command.some((argument) => argument.includes("repository implementor"))).toBe(false);

    // Narrowed by the discriminant the union already carries, so reading
    // `nativeSessionId` is the type saying it is there rather than this test.
    const prepared = records.find(
      (record): record is PreparedLaunchRecord => record.phase === "prepared",
    );
    expect(prepared).toMatchObject({
      identityProvenance: "client-allocated",
      launcher: "claude",
      sessionState: "created",
    });
    expect(command[2]).toBe(prepared?.nativeSessionId);
  });

  it("HC10: an unadvertised agent keeps ordinary behavior on every runtime", function* () {
    // An agent with a command shape and no advertisement, so nothing about
    // session ownership applies to it — including on the host that could have
    // owned it. `codex` used to stand here and no longer can: it is advertised
    // now, which is exactly the difference this row is about.
    const records: LaunchRecord[] = [];
    const probe: RuntimeProbe = { ensures: 0, closes: 0, doctors: 0, runtimes: 0 };
    yield* launchUnder(undefined, records, probe, { defaults: true, agent: "gemini" });

    const failure = records.find((record) => record.failure)?.failure;
    expect(failure?.class).toBe("unsupported-capability");
    expect(failure?.message).toContain("not advertised");
  });

  it("HC5: the Deno, compiled and Bun hosts assemble machine sessions; Node does not", function* () {
    for (const name of ["deno.ts", "compiled.ts"]) {
      expect((yield* entrypoint(name)).includes("useMachineSessions()")).toBe(true);
    }
    // The Bun host builds its answer from Bun's own lock, and never reads one
    // off a `Deno` global that is not there.
    const bunHost = yield* entrypoint("bun-host.ts");
    expect(bunHost.includes("useBunMachineSessions()")).toBe(true);
    expect(bunHost.includes("useMachineSessions")).toBe(false);
    const node = yield* entrypoint("node.ts");
    expect(node.includes("useMachineSessions")).toBe(false);
    expect(node.includes("useBunMachineSessions")).toBe(false);
    // The same advertised names, and none of the answers: the refusal has to
    // say so rather than the agent quietly not existing here.
    expect(node.includes("unassembledMachineSessions()")).toBe(true);
    // Neither Bun entrypoint selects sessions or runs a command itself, so the
    // host's answer above is the only one either of them can give.
    for (const name of ["bun.ts", "bun-compiled.ts"]) {
      const source = yield* entrypoint(name);
      expect([name, source.includes('import { runBunHost } from "./bun-host.ts";')]).toEqual([
        name,
        true,
      ]);
      expect([name, /^await runBunHost\(\{$/m.test(source)]).toEqual([name, true]);
      expect([name, source.includes("MachineSessions")]).toEqual([name, false]);
      expect([name, source.includes("runXmd")]).toEqual([name, false]);
    }
  });

  /**
   * One pretended Bun: its version, its system, and what that system lacks.
   *
   * Every runtime can pretend, so the hosts no job runs on are still told apart.
   */
  function* pretendBun(bun: string | undefined, system: string, absent: string): Operation<void> {
    const [platform, arch = "x64"] = system.split("/");
    const held = ["versions", "platform", "arch", "getBuiltinModule"].map(
      (name) => [name, Object.getOwnPropertyDescriptor(process, name)] as const,
    );
    yield* ensure(() => {
      for (const [name, descriptor] of held) {
        Reflect.deleteProperty(process, name);
        if (descriptor) {
          Object.defineProperty(process, name, descriptor);
        }
      }
    });
    const { bun: _bun, ...others } = process.versions;
    const symbol = () => 0;
    const answers: [string, unknown][] = [
      ["versions", { ...others, ...(bun === undefined ? {} : { bun }) }],
      ["platform", platform],
      ["arch", arch],
      [
        "getBuiltinModule",
        () => ({
          dlopen(library: string, symbols: Record<string, unknown>) {
            if (absent in symbols) {
              throw new Error(`Symbol "${absent}" not found in "${library}"`);
            }
            return {
              symbols: Object.fromEntries(Object.keys(symbols).map((name) => [name, symbol])),
            };
          },
          toArrayBuffer: () => new ArrayBuffer(4),
        }),
      ],
    ];
    for (const [name, value] of answers) {
      Object.defineProperty(process, name, { configurable: true, value });
    }
  }

  it("HC15: only Bun 1.5 on a release target's system assembles, and every other Bun keeps the names", function* () {
    const hosts: [string, string | undefined, string, string, boolean][] = [
      ["macOS", "1.5.0", "darwin", "", true],
      ["glibc Linux", "1.5.0", "linux", "", true],
      ["a later Bun", "2.0.0", "linux", "", true],
      // musl's loader answers to glibc's library name and has its own `flock`.
      ["musl Linux", "1.5.0", "linux", "gnu_get_libc_version", false],
      ["Windows x64", "1.5.0", "win32/x64", "", true],
      ["Windows on Arm", "1.5.0", "win32/arm64", "", false],
      ["a Windows Bun that exports no handles", "1.5.0", "win32/x64", "uv_get_osfhandle", false],
      ["a Windows without the lock call", "1.5.0", "win32/x64", "NtLockFile", false],
      ["Bun 1.4", "1.4.9", "darwin", "", false],
      ["no Bun", undefined, "darwin", "", false],
    ];
    for (const [name, bun, system, absent, supported] of hosts) {
      const sessions = yield* scoped(function* () {
        yield* pretendBun(bun, system, absent);
        return useBunMachineSessions();
      });
      expect([
        name,
        sessions.coordinator !== undefined,
        sessions.ownershipAdministration !== undefined,
        sessions.routeStore !== undefined,
      ]).toEqual([name, supported, supported, supported]);
      expect([...sessions.advertiseNativeLaunch]).toEqual([...ADVERTISED_NATIVE_LAUNCH]);
      expect([...sessions.advertiseClientNativeAttachment]).toEqual([
        ...ADVERTISED_CLIENT_NATIVE_ATTACHMENT,
      ]);
    }
  });

  it("HC16: what this host publishes is private, create-once and leaves no staging file", function* () {
    if (!(yield* ownsSessions())) {
      return;
    }
    const root = yield* useOwnedRoot("hc16");
    const { coordinator, routeStore } = hostAt(root);
    const key = { provider: "acpx", agent: "hc16-cmd", sessionKey: "xmd:v1:hc16" };
    const route = { schema: "session-route.v1", route: "acp-first", ...key } as const;
    const outcome = yield* coordinator!.coordinate(
      key,
      { kind: "session", operationId: "hc16" },
      function* (ownership) {
        const winner = yield* routeStore!.publish(route);
        const loser = yield* routeStore!.publish({
          ...route,
          route: "client-native",
          nativeSessionId: "11111111-2222-3333-4444-555555555555",
          identityProvenance: "client-allocated",
          instructionsDigest: "b".repeat(64),
          launcher: "claude",
        });
        expect(loser).toEqual(winner);
        ownership.quiesced();
        return yield* routeStore!.read(key);
      },
    );
    expect(outcome).toEqual({ ok: true, value: route });
    const digest = agentSessionKeyDigest(key);
    for (const [directory, name] of [
      ["leases", `${digest}.lease`],
      ["ownership", `${digest}.json`],
      ["routes", `${digest}.json`],
    ] as const) {
      expect(yield* until(readdir(join(root, directory)))).toEqual([name]);
      expect((yield* until(stat(join(root, directory)))).mode & 0o777).toBe(0o700);
      expect((yield* until(stat(join(root, directory, name)))).mode & 0o777).toBe(0o600);
    }
  });

  it("HC12: the two advertised sets are separate, and this host states both", function* () {
    // What a host actually assembles. Native launch and ACP attachment are
    // different proofs, so they are different lists — and the ordinary profile
    // says which adapters it has proven for each rather than inheriting either.
    // Codex passed the native-launch proof and not the attachment one, so the
    // two lists genuinely differ rather than agreeing by coincidence.
    expect([...ADVERTISED_NATIVE_LAUNCH]).toEqual(["claude", "codex"]);
    expect([...ADVERTISED_CLIENT_NATIVE_ATTACHMENT]).toEqual(["claude"]);
    const sessions = assembly();
    expect([...sessions.advertiseNativeLaunch]).toEqual(["claude", "codex"]);
    expect([...sessions.advertiseClientNativeAttachment]).toEqual(["claude"]);
    // Built from the same trusted root as the coordinator beside it.
    expect(sessions.coordinator === undefined).toBe(!(yield* ownsSessions()));
    expect(sessions.routeStore === undefined).toBe(!(yield* ownsSessions()));
  });
});

import {
  parseAgentSessionOwnership,
  serializeAgentSessionOwnership,
  agentSessionKeyDigest,
} from "@executablemd/runtime";
import { hostAcpDependencies, resolvePlanWriterStack } from "../src/agent-stack.ts";

describe("Current ownership format and administration assembly", () => {
  it("HC13: one closed current shape retains force facts and refuses format selection", function* () {
    const keyDigest = agentSessionKeyDigest({
      provider: "acpx",
      agent: "fixture",
      sessionKey: "fixture",
    });
    const current = {
      keyDigest,
      state: "idle",
      ownerKind: "session",
      operationId: "old",
      release: "quiesced",
      lastForcedRecovery: null,
    };
    const marker = {
      recoveryId: "00000000-0000-4000-8000-000000000001",
      abandonedOwnerKind: "prompt",
      abandonedOperationId: "old",
      expectedRevision: "a".repeat(64),
      backendQuiescenceProved: false,
      interruptedOutcome: "unknown",
    };
    const forced = {
      ...current,
      ownerKind: "prompt",
      release: "forced",
      lastForcedRecovery: marker,
    };
    for (const value of [current, forced]) {
      const parsed = parseAgentSessionOwnership(value);
      expect(parsed).toEqual(value);
      if (!parsed) {
        throw new Error("valid fixture refused");
      }
      expect(JSON.parse(serializeAgentSessionOwnership(parsed))).not.toHaveProperty("schema");
      expect(
        parseAgentSessionOwnership(JSON.parse(serializeAgentSessionOwnership(parsed))),
      ).toEqual(value);
    }
    const { release: _release, lastForcedRecovery: _last, ...incomplete } = current;
    for (const invalid of [
      incomplete,
      { schema: "agent-session-ownership.v1", ...incomplete },
      { schema: "agent-session-ownership.v2", ...forced },
      { schema: "agent-session-ownership.v3", ...forced },
      { ...current, extra: true },
      { ...forced, lastForcedRecovery: null },
      { ...forced, lastForcedRecovery: { ...marker, extra: true } },
      { ...forced, lastForcedRecovery: { ...marker, backendQuiescenceProved: true } },
      { ...forced, state: "active" },
      { ...forced, release: "none" },
      { ...forced, operationId: "different" },
      { ...forced, lastForcedRecovery: { ...marker, recoveryId: "not-a-uuid" } },
      { ...forced, keyDigest: "BAD" },
    ]) {
      expect(parseAgentSessionOwnership(invalid)).toBe(undefined);
    }
    for (const value of [
      { ...forced, state: "active", release: "none", operationId: "next" },
      { ...forced, release: "quiesced", operationId: "next" },
      { ...current, state: "active", release: "none" },
    ]) {
      expect(parseAgentSessionOwnership(value)).not.toBe(undefined);
    }
  });
  it("HC14: administration stays in host assembly and never crosses the provider whitelist", function* () {
    const sessions = assembly();
    expect(sessions.ownershipAdministration === undefined).toBe(!(yield* ownsSessions()));
    const stack = yield* resolvePlanWriterStack(
      { agentProvider: "acpx", defaultAgent: "claude" },
      sessions,
    );
    if (!stack.ok) {
      throw stack.error;
    }
    const dependencies = hostAcpDependencies(stack.value);
    expect(Reflect.has(dependencies, "ownershipAdministration")).toBe(false);
    expect(dependencies.coordinator).toBe(sessions.coordinator);
  });
});
