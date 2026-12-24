/**
 * Retain how a logical session was first constructed
 * (specs/native-agent-session-launch-spec.md §Construction route).
 *
 * The route is strict create-once state: never overwritten, deleted, converted,
 * repaired or partially read. Conflicting accounts refuse rather than inventing
 * history. It grants no right to ensure, prompt, detach, spawn, resume or accept
 * history; the coordinator remains the live owner and owns crash behavior.
 *
 * Route, lease and ownership record use the same natural key and digest, so later
 * attachment cannot reclassify an ACP-created conversation as client-allocated.
 */

import { ensure, scoped, until } from "effection";
import type { Operation } from "effection";
import { agentSessionKeyDigest } from "@executablemd/runtime";
import type { AgentSessionKey } from "@executablemd/runtime";
import type { ExecutableBuildBindingV1 } from "@executablemd/agent/api";

/**
 * The exact V1 record.
 *
 * An `acp-first` record carries no provider identity, instruction layer,
 * process fact, or provider history — there is nothing to say about a session
 * ACP created beyond that ACP created it. A `client-native` record says which
 * conversation the native process was told to make and under which instruction
 * layer, and nothing else: no executable path, version, digest, adapter
 * command, raw environment, argv, instruction text, credential, transcript,
 * process handle, or temporary path.
 */
export type AgentSessionRouteV1 =
  | {
      schema: "session-route.v1";
      route: "acp-first";
      provider: string;
      agent: string;
      sessionKey: string;
    }
  | {
      schema: "session-route.v1";
      route: "client-native";
      provider: string;
      agent: string;
      sessionKey: string;
      nativeSessionId: string;
      identityProvenance: "client-allocated";
      instructionsDigest: string;
      launcher: string;
    };

/**
 * The exact V2 record, which exists only for `client-native`.
 *
 * V2 adds the one fact V1 never had: which build of the provider executable
 * accepted the identity XMD chose. That fact is what lets a later ACP
 * attachment know it is talking to the same build the native UI is in, so it
 * is required rather than optional here.
 *
 * V1 `client-native` is not upgraded into this. A build observed later says
 * which build is installed now, not which one established the session, and
 * writing it into an old record would assert knowledge XMD never had.
 */
export interface AgentSessionRouteV2 {
  schema: "session-route.v2";
  route: "client-native";
  provider: string;
  agent: string;
  sessionKey: string;
  nativeSessionId: string;
  identityProvenance: "client-allocated";
  instructionsDigest: string;
  launcher: string;
  executableBinding: ExecutableBuildBindingV1;
}

/**
 * The exact V3 record, which exists only for `acp-first`.
 *
 * It carries the same fact V2 added, for the other construction. Native launch
 * uses the build ACP created the session through. A held Codex conversation
 * can instead prove continuity from the current build's ACP load response;
 * this record still describes the original construction.
 *
 * It still says nothing about the conversation. There remains no provider
 * identity, instruction layer or process fact here — an ACP-first route names
 * the construction and the build, and a session ACP created has nothing else to
 * report at this boundary.
 *
 * A V1 `acp-first` route is not upgraded into this, for the same reason a V1
 * `client-native` one is not upgraded into V2.
 */
export interface AgentSessionRouteV3 {
  schema: "session-route.v3";
  route: "acp-first";
  provider: string;
  agent: string;
  sessionKey: string;
  executableBinding: ExecutableBuildBindingV1;
}

/** Every route form this build accepts. */
export type AgentSessionRoute = AgentSessionRouteV1 | AgentSessionRouteV2 | AgentSessionRouteV3;

/** Why a route could not be used. Never carries a path or provider-private state. */
export class AgentSessionRouteError extends Error {
  override name = "AgentSessionRouteError";
}

const ACP_FIRST_MEMBERS = ["schema", "route", "provider", "agent", "sessionKey"];
const CLIENT_NATIVE_MEMBERS = [
  ...ACP_FIRST_MEMBERS,
  "nativeSessionId",
  "identityProvenance",
  "instructionsDigest",
  "launcher",
];
const BOUND_ACP_FIRST_MEMBERS = [...ACP_FIRST_MEMBERS, "executableBinding"];
const BOUND_CLIENT_NATIVE_MEMBERS = [...CLIENT_NATIVE_MEMBERS, "executableBinding"];
const BINDING_MEMBERS = ["schema", "reportedVersion", "executableDigest"];
const DIGEST_MEMBERS = ["algorithm", "value"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactly(value: Record<string, unknown>, members: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === members.length && keys.every((key) => members.includes(key));
}

/**
 * Read a route strictly.
 *
 * Missing, extra, unknown-schema, or malformed state describes a session this
 * build cannot account for, and a session it cannot account for is one it must
 * not act on. There is deliberately no reader for the unmerged
 * `native-session-mapping.v1` shape: it was never a released compatibility
 * boundary, so it is unknown state and fails closed like any other.
 */
/**
 * Read a retained build binding strictly.
 *
 * The member set is exact rather than minimal, because a binding is compared
 * for equality: a member this build ignores is a fact the writer thought was
 * part of the build's identity, and comparing without it would call two
 * different builds the same one.
 */
function parseExecutableBinding(value: unknown): ExecutableBuildBindingV1 | undefined {
  if (!isRecord(value) || !exactly(value, BINDING_MEMBERS)) {
    return undefined;
  }
  const { schema, reportedVersion, executableDigest } = value;
  if (schema !== "executable-build.v1") {
    return undefined;
  }
  if (typeof reportedVersion !== "string" || reportedVersion.length === 0) {
    return undefined;
  }
  if (!isRecord(executableDigest) || !exactly(executableDigest, DIGEST_MEMBERS)) {
    return undefined;
  }
  const { algorithm, value: digest } = executableDigest;
  if (algorithm !== "sha256" || typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) {
    return undefined;
  }
  return {
    schema: "executable-build.v1",
    reportedVersion,
    executableDigest: { algorithm: "sha256", value: digest },
  };
}

export function parseAgentSessionRoute(value: unknown): AgentSessionRoute | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { schema, provider, agent, sessionKey } = value;
  if (
    schema !== "session-route.v1" &&
    schema !== "session-route.v2" &&
    schema !== "session-route.v3"
  ) {
    return undefined;
  }
  if (typeof provider !== "string" || provider.length === 0) {
    return undefined;
  }
  if (typeof agent !== "string" || agent.length === 0) {
    return undefined;
  }
  if (typeof sessionKey !== "string" || sessionKey.length === 0) {
    return undefined;
  }
  // Each schema admits exactly the constructions it was minted for. V2 is
  // client-native and V3 is ACP-first, so a record pairing one with the other
  // is state this build cannot account for rather than a route with a spare
  // member — which is also what keeps a V1 record from being read as a bound
  // one, and a bound one from being read past its binding.
  if (value.route === "acp-first") {
    if (schema === "session-route.v2") {
      return undefined;
    }
    if (schema === "session-route.v1") {
      return exactly(value, ACP_FIRST_MEMBERS)
        ? { schema: "session-route.v1", route: "acp-first", provider, agent, sessionKey }
        : undefined;
    }
    if (!exactly(value, BOUND_ACP_FIRST_MEMBERS)) {
      return undefined;
    }
    const executableBinding = parseExecutableBinding(value.executableBinding);
    if (!executableBinding) {
      return undefined;
    }
    return {
      schema: "session-route.v3",
      route: "acp-first",
      provider,
      agent,
      sessionKey,
      executableBinding,
    };
  }
  if (schema === "session-route.v3") {
    return undefined;
  }
  const bound = schema === "session-route.v2";
  const members = bound ? BOUND_CLIENT_NATIVE_MEMBERS : CLIENT_NATIVE_MEMBERS;
  if (value.route !== "client-native" || !exactly(value, members)) {
    return undefined;
  }
  const { nativeSessionId, instructionsDigest, launcher } = value;
  if (typeof nativeSessionId !== "string" || nativeSessionId.length === 0) {
    return undefined;
  }
  if (typeof instructionsDigest !== "string" || !/^[0-9a-f]{64}$/.test(instructionsDigest)) {
    return undefined;
  }
  if (typeof launcher !== "string" || launcher.length === 0) {
    return undefined;
  }
  if (value.identityProvenance !== "client-allocated") {
    return undefined;
  }
  if (!bound) {
    return {
      schema: "session-route.v1",
      route: "client-native",
      provider,
      agent,
      sessionKey,
      nativeSessionId,
      identityProvenance: "client-allocated",
      instructionsDigest,
      launcher,
    };
  }
  const executableBinding = parseExecutableBinding(value.executableBinding);
  if (!executableBinding) {
    return undefined;
  }
  return {
    schema: "session-route.v2",
    route: "client-native",
    provider,
    agent,
    sessionKey,
    nativeSessionId,
    identityProvenance: "client-allocated",
    instructionsDigest,
    launcher,
    executableBinding,
  };
}

/** Serialize a route in the schema it carries; nothing here upgrades one. */
export function serializeAgentSessionRoute(route: AgentSessionRoute): string {
  const payload: Record<string, unknown> = {
    schema: route.schema,
    route: route.route,
    provider: route.provider,
    agent: route.agent,
    sessionKey: route.sessionKey,
  };
  if (route.route === "client-native") {
    payload.nativeSessionId = route.nativeSessionId;
    payload.identityProvenance = route.identityProvenance;
    payload.instructionsDigest = route.instructionsDigest;
    payload.launcher = route.launcher;
  }
  if (route.schema === "session-route.v2" || route.schema === "session-route.v3") {
    payload.executableBinding = {
      schema: route.executableBinding.schema,
      reportedVersion: route.executableBinding.reportedVersion,
      executableDigest: {
        algorithm: route.executableBinding.executableDigest.algorithm,
        value: route.executableBinding.executableDigest.value,
      },
    };
  }
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/** Whether a route names the key it was found under. */
export function routeNamesKey(route: AgentSessionRoute, key: AgentSessionKey): boolean {
  return (
    route.provider === key.provider &&
    route.agent === key.agent &&
    route.sessionKey === key.sessionKey
  );
}

/** The natural key a route names. */
export function routeKey(route: AgentSessionRoute): AgentSessionKey {
  return { provider: route.provider, agent: route.agent, sessionKey: route.sessionKey };
}

export interface AgentSessionRouteStore {
  /** The published route for `key`, or nothing. */
  read(key: AgentSessionKey): Operation<AgentSessionRoute | undefined>;
  /**
   * Publish `candidate` create-once, and answer with the winner.
   *
   * The winner may be an earlier publication rather than this candidate. It is
   * never overwritten to make this caller's account true: whoever published
   * first described the session that exists, and a later caller either agrees
   * with that account or refuses.
   */
  publish(candidate: AgentSessionRoute): Operation<AgentSessionRoute>;
}

/**
 * A store whose lifetime is the partition holding it.
 *
 * Same semantics as the durable one, no filesystem. Every `<Test>` owns one, so
 * two sibling tests naming one session are two sessions rather than two writers
 * of one route.
 */
export function createMemorySessionRouteStore(): AgentSessionRouteStore {
  const published = new Map<string, string>();
  return {
    // deno-lint-ignore require-yield
    *read(key) {
      const held = published.get(agentSessionKeyDigest(key));
      if (held === undefined) {
        return undefined;
      }
      // Round-tripped through the same strict reader the durable store uses, so
      // parity is a property of the code rather than a claim about it.
      return parseAgentSessionRoute(JSON.parse(held));
    },
    // deno-lint-ignore require-yield
    *publish(candidate) {
      const digest = agentSessionKeyDigest(routeKey(candidate));
      const held = published.get(digest);
      if (held !== undefined) {
        const winner = parseAgentSessionRoute(JSON.parse(held));
        if (!winner) {
          throw new AgentSessionRouteError(
            `the construction route for session "${candidate.sessionKey}" is state this build ` +
              `cannot account for, so it is not acted on`,
          );
        }
        return winner;
      }
      published.set(digest, serializeAgentSessionRoute(candidate));
      return candidate;
    },
  };
}

type HostCall = (...args: unknown[]) => unknown;

function callable(host: object, name: string): HostCall | undefined {
  const member: unknown = Reflect.get(host, name);
  if (typeof member !== "function") {
    return undefined;
  }
  return (...args) => Reflect.apply(member, host, args);
}

/**
 * The filesystem surface the durable store needs, read off the host rather than
 * imported, so this module stays loadable where it is never constructed.
 */
export interface SessionRouteIO {
  mkdir(path: string, options: { recursive: boolean; mode: number }): Promise<unknown>;
  writeTextFile(path: string, data: string, options: { mode: number }): Promise<unknown>;
  readTextFile(path: string): Promise<string>;
  /** Make what `path` holds durable, and settle with nothing left open. */
  flush(path: string): Promise<void>;
  link(from: string, to: string): Promise<unknown>;
  remove(path: string): Promise<unknown>;
}

function routeHost(): SessionRouteIO | undefined {
  const found: unknown = Reflect.get(globalThis, "Deno");
  if (typeof found !== "object" || found === null) {
    return undefined;
  }
  const names = ["mkdir", "writeTextFile", "readTextFile", "open", "link", "remove"] as const;
  const calls = names.map((name) => callable(found, name));
  if (calls.some((call) => call === undefined)) {
    return undefined;
  }
  const [mkdir, writeTextFile, readTextFile, open, link, remove] = calls as HostCall[];
  // Windows flushes only a handle that may write, and a POSIX directory opens
  // only for reading.
  const write = Reflect.get(Object(Reflect.get(found, "build")), "os") === "windows";
  return {
    mkdir: (path, options) => Promise.resolve(mkdir(path, options)),
    writeTextFile: (path, data, options) => Promise.resolve(writeTextFile(path, data, options)),
    readTextFile: (path) => Promise.resolve(readTextFile(path)) as Promise<string>,
    flush: (path) =>
      Promise.resolve(open(path, { read: true, write })).then((value) => {
        const file = hostFile(value);
        return file?.sync().then(
          () => file.close(),
          (cause: unknown) => {
            file.close();
            throw cause;
          },
        );
      }),
    link: (from, to) => Promise.resolve(link(from, to)),
    remove: (path) => Promise.resolve(remove(path)),
  };
}

interface HostFile {
  sync(): Promise<unknown>;
  close(): void;
}

function hostFile(value: unknown): HostFile | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const sync = callable(value, "sync");
  const close = callable(value, "close");
  if (!sync || !close) {
    return undefined;
  }
  return { sync: () => Promise.resolve(sync()), close: () => void close() };
}

function isMissing(cause: unknown): boolean {
  return (
    (typeof cause === "object" && cause !== null && Reflect.get(cause, "code") === "ENOENT") ||
    (cause instanceof Error && cause.name === "NotFound")
  );
}

function exists(cause: unknown): boolean {
  return (
    (typeof cause === "object" && cause !== null && Reflect.get(cause, "code") === "EEXIST") ||
    (cause instanceof Error && cause.name === "AlreadyExists")
  );
}

/**
 * Host work that a cancelled publication waits for.
 *
 * The caller holds the session's ownership until this publication ends. A write,
 * flush or link still running after that would act on a session someone else may
 * own by then.
 */
function joined<T>(start: () => Promise<T>): Operation<T> {
  return scoped(function* () {
    let running: Promise<T> | undefined;
    yield* ensure(function* () {
      if (running) {
        yield* until(running);
      }
    });
    running = start();
    const value = yield* until(running);
    running = undefined;
    return value;
  });
}

/** Whether this host can keep durable routes at all. */
export function hasDenoSessionRouteStore(): boolean {
  return routeHost() !== undefined;
}

/** The durable store on Deno, or nothing where Deno's filesystem is absent. */
export function createDenoSessionRouteStore(root: string): AgentSessionRouteStore | undefined {
  const host = routeHost();
  return host ? createSessionRouteStoreFromIO(root, host) : undefined;
}

/**
 * The durable store, rooted beside the coordinator's leases and ownership
 * records so one session's three facts live in one namespace.
 *
 * Publication is create-once by hard link. A rename would overwrite, and
 * overwriting is the one thing a create-once record may never do: the loser of
 * a race has to read the winner, not replace it. `link()` answering EEXIST *is*
 * the answer, and the staging file is removed whichever way it went.
 */
export function createSessionRouteStoreFromIO(
  root: string,
  host: SessionRouteIO,
): AgentSessionRouteStore {
  const directory = `${root}/routes`;

  function* prepared(): Operation<void> {
    yield* until(host.mkdir(root, { recursive: true, mode: 0o700 }));
    yield* until(host.mkdir(directory, { recursive: true, mode: 0o700 }));
  }

  function destination(key: AgentSessionKey): string {
    return `${directory}/${agentSessionKeyDigest(key)}.json`;
  }

  function* readAt(path: string): Operation<AgentSessionRoute | undefined> {
    const text = yield* until(
      host.readTextFile(path).catch((cause: unknown) => {
        if (isMissing(cause)) {
          return undefined;
        }
        throw cause;
      }),
    );
    if (text === undefined) {
      // Absence, and only absence: no file is the one answer that means this
      // session has not been constructed yet.
      return undefined;
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new AgentSessionRouteError(
        `the construction route record for this session is not readable, so it is not acted on`,
      );
    }
    const route = parseAgentSessionRoute(value);
    if (!route) {
      // Present, and unreadable by this build. Treating that as "no route" is
      // how a session gets constructed a second way.
      throw new AgentSessionRouteError(
        `the construction route record for this session is state this build cannot account ` +
          `for, so it is not acted on`,
      );
    }
    return route;
  }

  return {
    *read(key) {
      yield* prepared();
      const path = destination(key);
      const route = yield* readAt(path);
      if (route === undefined) {
        return undefined;
      }
      // A record found under one digest that names another key has moved, and
      // a moved record is state this build cannot account for.
      if (!routeNamesKey(route, key)) {
        throw new AgentSessionRouteError(
          `the construction route for session "${key.sessionKey}" names a different session, ` +
            `so it is not acted on`,
        );
      }
      return route;
    },

    publish(candidate) {
      // Scoped, so the staging file is removed when this publication ends
      // rather than when the caller's scope does. A finalizer registered in the
      // caller's scope would leave one staging file per publication lying in
      // the namespace for the life of the run.
      return scoped(function* (): Operation<AgentSessionRoute> {
        yield* prepared();
        const key = routeKey(candidate);
        const path = destination(key);

        // Named, then guaranteed removable, then written. Registering cleanup
        // after the write would leave a partial one behind when the write is
        // what failed — and a staging file is state in a namespace whose whole
        // contract is that it holds exactly the winners.
        const staging = `${path}.${crypto.randomUUID()}.staging`;
        yield* ensure(function* () {
          // The winner is published or it is not; a leftover staging file changes
          // neither answer, so a failure to remove one is not worth raising.
          yield* until(host.remove(staging).catch(() => undefined));
        });

        // Complete and durable before anything can observe it: a reader that
        // found a half-written winner would be reading a session nobody has.
        yield* joined(() =>
          host.writeTextFile(staging, serializeAgentSessionRoute(candidate), { mode: 0o600 }),
        );
        yield* joined(() => host.flush(staging));

        const linked = yield* joined(() =>
          host.link(staging, path).then(
            () => true,
            (cause: unknown) => {
              if (exists(cause)) {
                return false;
              }
              throw cause;
            },
          ),
        );
        if (linked) {
          yield* joined(() => host.flush(directory));
          return candidate;
        }

        const winner = yield* readAt(path);
        if (!winner || !routeNamesKey(winner, key)) {
          throw new AgentSessionRouteError(
            `the construction route for session "${candidate.sessionKey}" is state this build ` +
              `cannot account for, so it is not acted on`,
          );
        }
        return winner;
      });
    },
  };
}
