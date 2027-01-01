/**
 * Tier SR — the construction route
 * (specs/native-agent-session-launch-spec.md §Construction route).
 *
 * A route says how a logical session was first constructed, and nothing else.
 * It grants no right to ensure, prompt, detach, spawn or resume — the merged
 * coordinator remains the one live owner — so every case here is about
 * one question: can a later attachment be made to believe something about a
 * session that is not true?
 *
 * The strictness is the feature. Missing, extra, unknown-schema, malformed and
 * moved state all refuse rather than being read partially, and a winner is
 * never overwritten, deleted or converted to make a later caller's account
 * true.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { all, ensure, scoped, sleep, spawn, until, useScope, withResolvers } from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { randomUUID } from "node:crypto";
import * as files from "node:fs";
import * as fs from "node:fs/promises";
import { readdir, readFile, stat } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { agentSessionKeyDigest } from "@executablemd/runtime";
import type { AgentSessionKey } from "@executablemd/runtime";
import * as descriptorLock from "../../runtime/bun-descriptor-lock.ts";
import {
  AgentSessionRouteError,
  createDenoSessionRouteStore,
  createMemorySessionRouteStore,
  createSessionRouteStoreFromIO,
  parseAgentSessionRoute,
  serializeAgentSessionRoute,
} from "../src/session-route.ts";
import type {
  AgentSessionRoute,
  AgentSessionRouteStore,
  AgentSessionRouteV1,
  AgentSessionRouteV2,
  AgentSessionRouteV3,
} from "../src/session-route.ts";
import type { ExecutableBuildBindingV1 } from "@executablemd/agent/api";
import { cliRuntime, runtimeModuleBase, shellQuote } from "@executablemd/test-support/launch";
import { exec } from "@effectionx/process";
import { durableRouteStore } from "./fixtures/session-route-store.ts";

const KEY: AgentSessionKey = {
  provider: "acpx",
  agent: "claude-cmd",
  sessionKey: "xmd:v1:aaaa:bbbb:cccc",
};

function acpFirst(key: AgentSessionKey = KEY): AgentSessionRouteV1 {
  return {
    schema: "session-route.v1",
    route: "acp-first",
    provider: key.provider,
    agent: key.agent,
    sessionKey: key.sessionKey,
  };
}

function clientNative(
  overrides: Partial<Extract<AgentSessionRouteV1, { route: "client-native" }>> = {},
): AgentSessionRouteV1 {
  return {
    schema: "session-route.v1",
    route: "client-native",
    provider: KEY.provider,
    agent: KEY.agent,
    sessionKey: KEY.sessionKey,
    nativeSessionId: "11111111-2222-3333-4444-555555555555",
    identityProvenance: "client-allocated",
    instructionsDigest: "b".repeat(64),
    launcher: "claude",
    ...overrides,
  };
}

const BUILD: ExecutableBuildBindingV1 = {
  schema: "executable-build.v1",
  reportedVersion: "2.1.241 (Claude Code)",
  executableDigest: { algorithm: "sha256", value: "c".repeat(64) },
};

/** The bound client-native form, which is V2 and only V2. */
function boundClientNative(overrides: Partial<AgentSessionRouteV2> = {}): AgentSessionRouteV2 {
  return {
    ...(clientNative() as Extract<AgentSessionRouteV1, { route: "client-native" }>),
    schema: "session-route.v2",
    executableBinding: BUILD,
    ...overrides,
  };
}

/** The bound ACP-first form, which is V3 and only V3. */
function boundAcpFirst(overrides: Partial<AgentSessionRouteV3> = {}): AgentSessionRouteV3 {
  return {
    ...acpFirst(),
    schema: "session-route.v3",
    route: "acp-first",
    executableBinding: BUILD,
    ...overrides,
  };
}

function* workspace(): Operation<string> {
  const root = path.join(os.tmpdir(), `xmd-sr-${randomUUID()}`);
  yield* ensureDir(root);
  yield* ensure(() => rm(root, { recursive: true, force: true }));
  return root;
}

/** Both stores, so every semantic case is asserted against each. */
function* stores(): Operation<{ name: string; store: AgentSessionRouteStore }[]> {
  const root = yield* workspace();
  const durable = durableRouteStore(root);
  return [
    { name: "memory", store: createMemorySessionRouteStore() },
    { name: "file", store: durable },
  ];
}

describe("Tier SR — the construction route", () => {
  it("SR1: both members round-trip through the strict reader", function* () {
    for (const route of [acpFirst(), clientNative(), boundClientNative()]) {
      const text = serializeAgentSessionRoute(route);
      expect(parseAgentSessionRoute(JSON.parse(text))).toEqual(route);
    }
  });

  it("SR2: an acp-first record carries nothing about a provider session", function* () {
    // The point of the shape: there is nothing to say about a session ACP
    // created beyond that ACP created it.
    const text = serializeAgentSessionRoute(acpFirst());
    expect(Object.keys(JSON.parse(text)).sort()).toEqual([
      "agent",
      "provider",
      "route",
      "schema",
      "sessionKey",
    ]);
  });

  it("SR3: a client-native record carries no path, build, or instruction text", function* () {
    const text = serializeAgentSessionRoute(clientNative());
    expect(Object.keys(JSON.parse(text)).sort()).toEqual([
      "agent",
      "identityProvenance",
      "instructionsDigest",
      "launcher",
      "nativeSessionId",
      "provider",
      "route",
      "schema",
      "sessionKey",
    ]);
    expect(text).not.toContain("/");
  });

  it("SR4: every way a record can be wrong refuses rather than reading partially", function* () {
    const good = clientNative() as Record<string, unknown>;
    const cases: [string, unknown][] = [
      ["not an object", "session-route.v1"],
      ["unknown schema", { ...good, schema: "session-route.v3" }],
      ["unknown route", { ...good, route: "native-first" }],
      ["extra member", { ...good, origin: "migrated" }],
      ["missing member", (({ launcher: _l, ...rest }) => rest)(good)],
      ["empty session key", { ...good, sessionKey: "" }],
      ["short instruction digest", { ...good, instructionsDigest: "b".repeat(63) }],
      ["wrong provenance", { ...good, identityProvenance: "provider-returned" }],
      // V1 is the released unbound form. A binding is a member that format
      // does not have, and an extra member is state this build cannot account
      // for — which is what keeps a V1 record from being read as a V2 one.
      ["a retained build binding", { ...good, executableBinding: BUILD }],
      ["an executable path", { ...good, executablePath: "/usr/local/bin/claude" }],
      // The suspended branch's shape was never a released compatibility
      // boundary, so it is unknown state like any other.
      [
        "the unmerged legacy mapping",
        {
          schema: "native-session-mapping.v1",
          provider: "acpx",
          agent: "claude-cmd",
          sessionKey: KEY.sessionKey,
          nativeSessionId: "x",
          origin: "client-native",
        },
      ],
      [
        "acp-first carrying provider identity",
        {
          ...acpFirst(),
          nativeSessionId: "11111111-2222-3333-4444-555555555555",
        },
      ],
    ];
    for (const [name, value] of cases) {
      expect([name, parseAgentSessionRoute(value)]).toEqual([name, undefined]);
    }
  });

  it("SR5: publication is create-once, and the loser adopts the winner", function* () {
    for (const { name, store } of yield* stores()) {
      const first = yield* store.publish(clientNative());
      const second = yield* store.publish(acpFirst());

      // The second caller described a different session. It does not get to
      // replace the first account, and it does not get a partial one.
      expect([name, first.route]).toEqual([name, "client-native"]);
      expect([name, second]).toEqual([name, first]);
      expect([name, yield* store.read(KEY)]).toEqual([name, first]);
    }
  });

  it("SR6: an absent route reads as absent, in both stores", function* () {
    for (const { name, store } of yield* stores()) {
      expect([name, yield* store.read(KEY)]).toEqual([name, undefined]);
    }
  });

  it("SR7: a record that names another session refuses", function* () {
    const root = yield* workspace();
    const store = durableRouteStore(root);
    const directory = path.join(root, "routes");
    yield* ensureDir(directory);
    // Planted under this key's digest, naming a different one: a moved
    // record is state this build cannot account for.
    yield* writeTextFile(
      path.join(directory, `${agentSessionKeyDigest(KEY)}.json`),
      serializeAgentSessionRoute(acpFirst({ ...KEY, sessionKey: "xmd:v1:other" })),
    );

    let refused: Error | undefined;
    try {
      yield* store.read(KEY);
    } catch (error) {
      refused = error instanceof Error ? error : new Error(String(error));
    }
    expect(refused).toBeInstanceOf(AgentSessionRouteError);
    expect(refused?.message).toContain("names a different session");
  });

  it("SR12: a durable record that is present and wrong refuses; an absent one does not", function* () {
    // SR4 is the reader's own claim, made against values. This is the store's:
    // a route the durable path holds is either a record this build accepts or a
    // refusal — never a partial read, and never mistaken for the one state that
    // legitimately means "no route", which is that the file is not there.
    const planted: [string, string][] = [
      ["not JSON at all", "{ this was never a record"],
      ["JSON that is not an object", '"session-route.v1"'],
      ["an unknown schema", JSON.stringify({ schema: "session-route.v2", route: "acp-first" })],
      [
        "a client-native record missing its identity",
        JSON.stringify({
          schema: "session-route.v1",
          route: "client-native",
          provider: "acpx",
          agent: "claude-cmd",
          sessionKey: KEY.sessionKey,
          identityProvenance: "client-allocated",
          instructionsDigest: "a".repeat(64),
          launcher: "claude",
        }),
      ],
      ["an empty file", ""],
    ];

    for (const [name, content] of planted) {
      const root = yield* workspace();
      const store = durableRouteStore(root);
      const directory = path.join(root, "routes");
      yield* ensureDir(directory);
      const record = path.join(directory, `${agentSessionKeyDigest(KEY)}.json`);

      // Absent first, from the same store at the same path: the distinction
      // this case exists to pin is between nothing and something wrong.
      expect([name, yield* store.read(KEY)]).toEqual([name, undefined]);

      yield* writeTextFile(record, content);
      let refused: Error | undefined;
      try {
        yield* store.read(KEY);
      } catch (error) {
        refused = error instanceof Error ? error : new Error(String(error));
      }
      expect([name, refused instanceof AgentSessionRouteError]).toEqual([name, true]);
      // And it stands: reading did not repair, replace or remove it.
      expect([name, yield* readTextFile(record)]).toEqual([name, content]);
    }
  });

  it("SR8: the namespace is the coordinator's, with 0700 directories and 0600 records", function* () {
    const root = yield* workspace();
    const store = durableRouteStore(root);
    yield* store.publish(clientNative());

    const directory = path.join(root, "routes");
    const record = path.join(directory, `${agentSessionKeyDigest(KEY)}.json`);
    expect((yield* until(stat(directory))).mode & 0o777).toBe(0o700);
    expect((yield* until(stat(record))).mode & 0o777).toBe(0o600);

    // Named by digest alone: the namespace holds no agent name, session name,
    // path or authored value.
    expect(path.basename(record)).toBe(`${agentSessionKeyDigest(KEY)}.json`);
    const text = yield* until(readFile(record, "utf8"));
    expect(text).not.toContain(root);
  });

  it("SR9: no staging file survives a publication", function* () {
    const root = yield* workspace();
    const store = durableRouteStore(root);
    yield* store.publish(acpFirst());
    yield* store.publish(clientNative());

    const entries = yield* until(readdir(path.join(root, "routes")));
    expect(entries).toEqual([`${agentSessionKeyDigest(KEY)}.json`]);
  });

  // These faults exercise the Deno adapter's filesystem calls.
  if (cliRuntime() === "deno") {
    it("SR13: a publication whose write failed leaves neither staging file nor winner", function* () {
      // The namespace holds exactly the winners. A staging file is how a winner
      // is made durable before anything can observe it, and a write that failed
      // part-way is precisely when one would be left behind — so cleanup is
      // registered before the write rather than after it.
      const root = yield* workspace();
      const directory = path.join(root, "routes");
      const original = Deno.writeTextFile.bind(Deno);
      let failed = false;
      let store;

      try {
        Object.defineProperty(Deno, "writeTextFile", {
          configurable: true,
          // Writes a partial record, then fails: the state the contract cares
          // about is a file that exists and is not a winner.
          value: (target: string | URL, data: string, options?: Deno.WriteFileOptions) => {
            if (!failed && String(target).endsWith(".staging")) {
              failed = true;
              return original(target, data.slice(0, 12), options).then(() => {
                throw new Error("the record could not be written");
              });
            }
            return original(target, data, options);
          },
        });

        // Built while the fault is installed: the store reads its filesystem
        // surface off the host once, when it is created.
        store = createDenoSessionRouteStore(root)!;
        let raised: Error | undefined;
        try {
          yield* store.publish(clientNative());
        } catch (error) {
          raised = error instanceof Error ? error : new Error(String(error));
        }
        expect(raised?.message).toContain("could not be written");
      } finally {
        Object.defineProperty(Deno, "writeTextFile", { configurable: true, value: original });
      }

      // Nothing at all: no winner, and no residue beside where one would go.
      expect(yield* until(readdir(directory))).toEqual([]);
      expect(yield* store.read(KEY)).toBe(undefined);

      // And the namespace still works: the next publication creates the sole winner.
      const winner = yield* store.publish(clientNative());
      expect(yield* store.read(KEY)).toEqual(winner);
      expect(yield* until(readdir(directory))).toEqual([`${agentSessionKeyDigest(KEY)}.json`]);
    });

    it("SR14: a flush that failed closes the file it opened", function* () {
      const root = yield* workspace();
      const original = Deno.open.bind(Deno);
      let opened = 0;
      let closed = 0;
      try {
        Object.defineProperty(Deno, "open", {
          configurable: true,
          value: (target: string, options?: Deno.OpenOptions) =>
            original(target, options).then((file) => {
              opened += 1;
              return {
                sync: () => Promise.reject(new Error("the record could not be flushed")),
                close() {
                  closed += 1;
                  file.close();
                },
              };
            }),
        });
        const store = createDenoSessionRouteStore(root)!;
        let raised = "";
        try {
          yield* store.publish(clientNative());
        } catch (error) {
          raised = String(error);
        }
        expect(raised).toContain("could not be flushed");
      } finally {
        Object.defineProperty(Deno, "open", { configurable: true, value: original });
      }
      expect([opened, closed]).toEqual([1, 1]);
      expect(yield* until(readdir(path.join(root, "routes")))).toEqual([]);
    });
  }

  // The same faults, through the Bun adapter's filesystem calls.
  if (cliRuntime() === "bun") {
    it("SR13: a publication whose write failed on Bun leaves neither staging file nor winner", function* () {
      // @ts-ignore: Bun-only module, unreachable on Deno
      const { mock } = yield* until(import("bun:test"));
      const root = yield* workspace();
      const directory = path.join(root, "routes");
      const store = durableRouteStore(root);
      const original = { ...fs };
      let partial: string | undefined;
      let raised: Error | undefined;

      try {
        // Replaces the binding the already loaded adapter calls.
        mock.module("node:fs/promises", () => ({
          ...original,
          writeFile: (target: string, data: string, options: { mode: number }) =>
            original
              .writeFile(target, data.slice(0, 12), options)
              .then(() => original.readFile(target, "utf8"))
              .then((text) => {
                partial = text;
                throw new Error("the record could not be written");
              }),
        }));
        yield* store.publish(clientNative());
      } catch (error) {
        raised = error instanceof Error ? error : new Error(String(error));
      } finally {
        mock.module("node:fs/promises", () => original);
      }

      expect(raised?.message).toContain("could not be written");
      expect(partial).toEqual(serializeAgentSessionRoute(clientNative()).slice(0, 12));
      expect(yield* until(readdir(directory))).toEqual([]);
      expect(yield* store.read(KEY)).toBe(undefined);

      const winner = yield* store.publish(clientNative());
      expect(yield* store.read(KEY)).toEqual(winner);
      expect(yield* until(readdir(directory))).toEqual([`${agentSessionKeyDigest(KEY)}.json`]);
    });

    it("SR14: a flush that failed on Bun closes the file it opened", function* () {
      // @ts-ignore: Bun-only module, unreachable on Deno
      const { mock } = yield* until(import("bun:test"));
      const root = yield* workspace();
      const lockModule = new URL("../../runtime/bun-descriptor-lock.ts", import.meta.url).href;
      const originalLock = { ...descriptorLock };
      const originalFiles = { ...files };
      const flushed: number[] = [];
      const closed: number[] = [];
      let raised = "";

      try {
        mock.module(lockModule, () => ({
          ...originalLock,
          createBunDescriptorLock: () => ({
            ...originalLock.createBunDescriptorLock(),
            sync(descriptor: number) {
              flushed.push(descriptor);
              return Promise.reject(new Error("the record could not be flushed"));
            },
          }),
        }));
        mock.module("node:fs", () => ({
          ...originalFiles,
          closeSync(descriptor: number) {
            // Recorded only after the real close, which raises on a descriptor
            // that is not open.
            originalFiles.closeSync(descriptor);
            closed.push(descriptor);
          },
        }));
        // Built while the fault is installed: the host takes its lock once.
        yield* durableRouteStore(root).publish(clientNative());
      } catch (error) {
        raised = String(error);
      } finally {
        mock.module("node:fs", () => originalFiles);
        mock.module(lockModule, () => originalLock);
      }

      expect(raised).toContain("could not be flushed");
      expect(flushed).toHaveLength(1);
      expect(closed).toEqual(flushed);
      expect(yield* until(readdir(path.join(root, "routes")))).toEqual([]);
    });
  }

  it("SR15: a cancelled publication ends after the host work it started, and starts no more", function* () {
    // The caller releases the session's ownership once this has ended.
    for (const held of ["write", "flush", "link"]) {
      const order: string[] = [];
      const reached = withResolvers<void>();
      const released = withResolvers<void>();
      const scope = yield* useScope();
      const step = (name: string) => () => {
        order.push(`${name} started`);
        if (name !== held) {
          return Promise.resolve();
        }
        reached.resolve();
        return scope
          .run(() => released.operation)
          .then(() => {
            order.push(`${name} settled`);
          });
      };
      const store = createSessionRouteStoreFromIO("/unused", {
        mkdir: () => Promise.resolve(),
        writeTextFile: step("write"),
        readTextFile: () => Promise.reject(new Error("nothing is read")),
        flush: step("flush"),
        link: step("link"),
        remove: step("remove"),
      });
      const publication = yield* spawn(() => store.publish(acpFirst()));
      yield* reached.operation;
      const halting = yield* spawn(function* () {
        yield* publication.halt();
        order.push("ended");
      });
      yield* sleep(20);
      expect([held, order.includes("ended")]).toEqual([held, false]);
      released.resolve();
      yield* halting;
      expect(order.slice(-4)).toEqual([
        `${held} started`,
        `${held} settled`,
        "remove started",
        "ended",
      ]);
    }
  });

  it("SR10: two real processes racing one route adopt one winner", function* () {
    // One runtime racing itself shares a filesystem cache and a scheduler, and
    // would agree with a broken create-once as readily as a working one.
    const root = yield* workspace();
    const ready = path.join(root, "go");
    const fixture = path.join(import.meta.dirname!, "fixtures", "session-route-publisher.ts");

    const [command, ...prefix] = runtimeModuleBase(fixture, true);
    if (command === undefined) {
      throw new Error("this runtime has no process launcher");
    }
    const candidates = [
      "aaaaaaaa-1111-2222-3333-444444444444",
      "bbbbbbbb-1111-2222-3333-444444444444",
    ];
    const children = [];
    for (const native of candidates) {
      children.push(
        yield* spawn(() =>
          exec(shellQuote(command), {
            arguments: [...prefix, root, KEY.sessionKey, native, ready],
          }).expect(),
        ),
      );
    }

    for (const native of candidates) {
      while (!(yield* exists(`${ready}.${native}`))) {
        yield* sleep(5);
      }
    }
    yield* writeTextFile(ready, "go");

    const outputs = yield* all(children);
    const winners = outputs.map(
      (output) => JSON.parse(output.stdout.trim()) as AgentSessionRouteV1,
    );

    // Both processes published, exactly one account exists, and both adopted
    // the same one.
    expect(winners[0]).toEqual(winners[1]);
    const store = durableRouteStore(root);
    expect(yield* store.read(KEY)).toEqual(winners[0]);
  });

  it("SR11: this host keeps durable routes", function* () {
    expect(durableRouteStore(yield* workspace())).toBeDefined();
  });
});

/**
 * Tier SV — the bound construction routes
 * (specs/native-agent-session-launch-spec.md §Construction route).
 *
 * Both bound schemas add one fact V1 never had: which build the session's
 * provider-native identity belongs to. V2 says it for `client-native`, where a
 * build accepted the identity XMD chose; V3 says it for `acp-first`, where a
 * build issued the identity XMD was handed. Each schema admits exactly the
 * construction it was minted for, and a V1 record is never read as a bound one
 * in either direction.
 */
describe("Tier SV — the bound construction routes", () => {
  it("SV1: a bound record carries the binding and nothing else", function* () {
    const text = serializeAgentSessionRoute(boundClientNative());
    expect(Object.keys(JSON.parse(text)).sort()).toEqual([
      "agent",
      "executableBinding",
      "identityProvenance",
      "instructionsDigest",
      "launcher",
      "nativeSessionId",
      "provider",
      "route",
      "schema",
      "sessionKey",
    ]);
    // No path: a path says where a build was, which stops being true, and
    // names host layout besides.
    expect(text).not.toContain("/");
  });

  it("SV2: each bound schema admits only its own construction", function* () {
    // A record pairing one schema with the other's construction is state this
    // build cannot account for, not a route with a spare member.
    expect(parseAgentSessionRoute({ ...acpFirst(), schema: "session-route.v2" })).toBe(undefined);
    expect(
      parseAgentSessionRoute({
        ...acpFirst(),
        schema: "session-route.v2",
        executableBinding: BUILD,
      }),
    ).toBe(undefined);
    expect(parseAgentSessionRoute({ ...boundClientNative(), schema: "session-route.v3" })).toBe(
      undefined,
    );
    expect(parseAgentSessionRoute({ ...clientNative(), schema: "session-route.v3" })).toBe(
      undefined,
    );
  });

  it("SV6: a bound acp-first record carries the binding and nothing else", function* () {
    const parsed = parseAgentSessionRoute(JSON.parse(serializeAgentSessionRoute(boundAcpFirst())));
    expect(parsed).toEqual(boundAcpFirst());
    const text = serializeAgentSessionRoute(boundAcpFirst());
    expect(Object.keys(JSON.parse(text)).sort()).toEqual([
      "agent",
      "executableBinding",
      "provider",
      "route",
      "schema",
      "sessionKey",
    ]);
    // Still nothing about the conversation: the provider named it, and no
    // identity, instruction layer, process fact or path is recorded here.
    expect(text).not.toContain("/");
    expect(text).not.toContain("nativeSessionId");
  });

  it("SV7: a bound acp-first record is exact on the way in", function* () {
    // Built as what the parser is actually handed — a record read back off
    // disk — rather than as the type the parser is being asked to produce.
    const good: Record<string, unknown> = { ...boundAcpFirst() };
    const cases: [string, unknown][] = [
      ["no binding at all", (({ executableBinding: _b, ...rest }) => rest)(good)],
      ["unknown binding schema", { ...good, executableBinding: { ...BUILD, schema: "v2" } }],
      ["extra binding member", { ...good, executableBinding: { ...BUILD, path: "/bin/codex" } }],
      [
        "short digest",
        {
          ...good,
          executableBinding: {
            ...BUILD,
            executableDigest: { algorithm: "sha256", value: "c".repeat(63) },
          },
        },
      ],
      ["binding is not a record", { ...good, executableBinding: "executable-build.v1" }],
      ["a native identity beside it", { ...good, nativeSessionId: "11111111" }],
      ["extra member beside it", { ...good, executablePath: "/usr/local/bin/codex" }],
    ];
    for (const [name, value] of cases) {
      expect([name, parseAgentSessionRoute(value)]).toEqual([name, undefined]);
    }
  });

  it("SV8: a V1 acp-first record is never read as a bound one", function* () {
    // A build observed today says which build is installed now, not which one
    // issued this session's identity, so the unbound record stays unbound.
    const parsed = parseAgentSessionRoute(acpFirst());
    expect(parsed?.schema).toBe("session-route.v1");
    expect((parsed as { executableBinding?: unknown }).executableBinding).toBe(undefined);
  });

  it("SV9: both stores publish a bound acp-first route create-once", function* () {
    for (const { name, store } of yield* stores()) {
      const winner = yield* store.publish(boundAcpFirst());
      expect([name, winner]).toEqual([name, boundAcpFirst()]);
      const loser = yield* store.publish(
        boundAcpFirst({
          executableBinding: {
            schema: "executable-build.v1",
            reportedVersion: "codex-cli 0.153.3",
            executableDigest: { algorithm: "sha256", value: "e".repeat(64) },
          },
        }),
      );
      expect([name, loser]).toEqual([name, boundAcpFirst()]);
      expect([name, yield* store.read(KEY)]).toEqual([name, boundAcpFirst()]);
    }
  });

  it("SV3: a bound record without an exact binding refuses", function* () {
    const good = boundClientNative() as unknown as Record<string, unknown>;
    const cases: [string, unknown][] = [
      ["no binding at all", (({ executableBinding: _b, ...rest }) => rest)(good)],
      ["unknown binding schema", { ...good, executableBinding: { ...BUILD, schema: "v2" } }],
      ["extra binding member", { ...good, executableBinding: { ...BUILD, path: "/bin/claude" } }],
      ["empty version", { ...good, executableBinding: { ...BUILD, reportedVersion: "" } }],
      [
        "another algorithm",
        {
          ...good,
          executableBinding: {
            ...BUILD,
            executableDigest: { algorithm: "sha1", value: "c".repeat(64) },
          },
        },
      ],
      [
        "uppercase digest",
        {
          ...good,
          executableBinding: {
            ...BUILD,
            executableDigest: { algorithm: "sha256", value: "C".repeat(64) },
          },
        },
      ],
      [
        "short digest",
        {
          ...good,
          executableBinding: {
            ...BUILD,
            executableDigest: { algorithm: "sha256", value: "c".repeat(63) },
          },
        },
      ],
      ["binding is not a record", { ...good, executableBinding: "executable-build.v1" }],
      ["extra member beside it", { ...good, executablePath: "/usr/local/bin/claude" }],
    ];
    for (const [name, value] of cases) {
      expect([name, parseAgentSessionRoute(value)]).toEqual([name, undefined]);
    }
  });

  it("SV4: serialization preserves the schema it was given", function* () {
    // Nothing here upgrades a route. A V1 record read and written again is
    // still V1, which is what keeps a build observed today from being written
    // into a session that never recorded one.
    const routes: AgentSessionRoute[] = [
      acpFirst(),
      clientNative(),
      boundClientNative(),
      boundAcpFirst(),
    ];
    for (const route of routes) {
      const round = parseAgentSessionRoute(JSON.parse(serializeAgentSessionRoute(route)));
      expect(round?.schema).toBe(route.schema);
    }
  });

  it("SV5: both stores publish a bound route create-once and adopt one winner", function* () {
    for (const { name, store } of yield* stores()) {
      const winner = yield* store.publish(boundClientNative());
      expect([name, winner]).toEqual([name, boundClientNative()]);
      // A later caller with another build does not replace the account that
      // already describes this session; it reads it.
      const loser = yield* store.publish(
        boundClientNative({
          nativeSessionId: "99999999-0000-0000-0000-000000000000",
          executableBinding: {
            schema: "executable-build.v1",
            reportedVersion: "2.1.242 (Claude Code)",
            executableDigest: { algorithm: "sha256", value: "d".repeat(64) },
          },
        }),
      );
      expect([name, loser]).toEqual([name, boundClientNative()]);
      expect([name, yield* store.read(KEY)]).toEqual([name, boundClientNative()]);
    }
  });
});
