/**
 * One conversation moved between a host that launches the carried adapter with
 * `node` and one that launches it with itself.
 *
 * A released `xmd` left two forms on disk: the quoted string alone, and that string
 * beside `["node", entry]`. A host that relaunches itself has to continue both, and
 * leave a record the other host continues. The relaunching program here is a small
 * script; the real one is the standalone executable, which
 * `scripts/tests/carried-adapter-parity.test.ts` runs.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import { collect, retainedSource } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import { agentIdentityComponents, installAgentComponents } from "@executablemd/agent/host";
import { InMemoryStream } from "@executablemd/durable-streams";
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { agentCommandIdentity, carriedSessionStore } from "../src/acpx-runtime.ts";
import {
  createEmbeddedAdapters,
  embeddedAdapterDependencies,
  embeddedAdapterIdentities,
  overlaidAdapterRegistry,
} from "../src/adapter-snapshots.ts";
import { createAcpxProvider } from "../src/provider.ts";
import type { AcpxProviderDependencies } from "../src/provider.ts";
import { deriveSessionKey } from "../src/session-key.ts";
import { createMemorySessionRouteStore } from "../src/session-route.ts";
import { createAcpxSessionStore } from "../src/session-store.ts";
import { makeCoordinator, makeRecord, useGitWorld } from "./helpers.ts";
import { readPeerMethods, writeEmbeddedPeer } from "./released-peer.ts";

type Registry = NonNullable<AcpxProviderDependencies["agentRegistry"]>;

function digestOf(provider: string): string {
  const carried = embeddedAdapterIdentities().find((one) => one.provider === provider);
  if (carried === undefined) {
    throw new Error(`this build carries no ${provider} adapter`);
  }
  return carried.sha256;
}

describe(
  "a carried launch that relaunches its host",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    for (const form of ["string", "vector"] as const) {
      it(`continues a record saved with the ${form} launch, and survives going back`, function* () {
        const root = yield* useTempDirectory("xmd-reopen-");
        const repo = join(root, "repo");
        const storeDir = join(root, "store");
        yield* ensureDir(repo);
        yield* ensureDir(storeDir);

        const started = join(root, "started.txt");
        const adapterRoot = join(root, "adapters");
        const viaNode = createEmbeddedAdapters(adapterRoot);
        const coordinate = viaNode.command("codex");
        const entry = viaNode.executablePath("codex");
        // It holds the adapter, so a launch names no file for it to run.
        const program = join(root, "program.mjs");
        yield* writeTextFile(
          program,
          `import { appendFileSync } from "node:fs";
const adapter = ${JSON.stringify(pathToFileURL(entry).href)};
appendFileSync(${JSON.stringify(started)}, process.argv.slice(2).join(" ") + "\\n");
process.argv = process.argv.slice(0, 2);
await import(adapter);
`,
        );
        yield* writeEmbeddedPeer(entry, root);
        // The adapter says that it ran, whoever started it.
        yield* writeTextFile(
          entry,
          `process.getBuiltinModule("node:fs").appendFileSync(${JSON.stringify(started)}, "entry\\n");
${yield* readTextFile(entry)}`,
        );
        const registryOf = (relaunch?: readonly string[]): Registry =>
          embeddedAdapterDependencies({
            ...createEmbeddedAdapters(adapterRoot, relaunch === undefined ? {} : { relaunch }),
            *materialize() {},
          }).agentRegistry!;
        const relaunching = registryOf(["node", program]);
        const released: Registry =
          form === "string" ? { resolve: () => coordinate, list: () => ["codex"] } : registryOf();

        const log = join(root, "methods.jsonl");
        const store = createAcpxSessionStore(storeDir);
        const routes = createMemorySessionRouteStore();
        const { coordinator, acquisitions } = makeCoordinator();
        const key = deriveSessionKey(coordinate, repo, "demo");
        const selected: string[] = [];

        function* ask(agentRegistry: Registry, text: string): Operation<string> {
          return yield* scoped(function* () {
            yield* useGitWorld({ value: repo }, repo);
            yield* installAgentComponents({
              defaultAgent: "codex",
              rootProvider: {
                options: { defaultAgent: "codex", permissionMode: "deny-all" },
                factory: createAcpxProvider({
                  agentRegistry,
                  // deno-lint-ignore require-yield
                  *agentProcessEnv(_name, command) {
                    selected.push(command);
                    return undefined;
                  },
                  sessionStore: store,
                  routeStore: routes,
                  coordinator,
                  advertiseNativeLaunch: ["codex"],
                  advertiseClientNativeAttachment: [],
                }),
              },
            });
            const execution = yield* executeInstalled(
              {
                ...retainedSource(
                  join(repo, "turn.md"),
                  `<Session name="demo"><Prompt text="${text}" /></Session>`,
                ),
                stream: new InMemoryStream(),
              },
              [{ components: agentIdentityComponents() }],
            );
            return String(yield* collect(execution));
          });
        }

        expect(yield* ask(released, "marker")).toContain("answer:marker");
        const saved = yield* until(store.load(key));
        if (saved === undefined) {
          throw new Error("the released launch saved no record");
        }
        expect(saved.agentArgv).toEqual(form === "string" ? undefined : ["node", entry]);
        const target = { provider: "acpx", agent: coordinate, sessionKey: key };
        const route = yield* routes.read(target);
        expect(route).toMatchObject({ route: "acp-first", ...target });

        for (const registry of [relaunching, relaunching, released, relaunching]) {
          yield* writeTextFile(log, "");
          yield* writeTextFile(started, "");
          expect(yield* ask(registry, "recall")).toContain("answer:recall:marker");
          // Every start of the adapter was this host's own way to launch it.
          const starts = (yield* readTextFile(started)).split("\n").filter((line) => line !== "");
          const ran = starts.filter((line) => line === "entry");
          expect(ran.length).toBeGreaterThan(0);
          expect(starts.filter((line) => line !== "entry")).toEqual(
            registry === relaunching
              ? ran.map(() => `__xmd-carried-adapter codex ${digestOf("codex")}`)
              : [],
          );

          const methods = (yield* readPeerMethods(log)).map(([method]) => method);
          expect(methods).toContain("session/load");
          expect(methods).not.toContain("session/new");
          const record = yield* until(store.load(key));
          expect(record).toMatchObject({
            agentCommand: coordinate,
            acpSessionId: saved.acpSessionId,
            agentSessionId: saved.agentSessionId,
          });
          expect(record?.agentArgv).toEqual(
            registry === released && form === "string" ? undefined : ["node", entry],
          );
          expect(record?.messages.slice(0, saved.messages.length)).toEqual(saved.messages);
          expect(yield* routes.read(target)).toEqual(route);
          expect(yield* readdir(join(storeDir, "sessions"))).toHaveLength(1);
        }

        expect(new Set(selected)).toEqual(new Set([coordinate]));
        expect(new Set(acquisitions.map((one) => one.key.agent))).toEqual(new Set([coordinate]));
      });
    }

    for (const [agent, other] of [
      ["codex", "claude"],
      ["claude", "codex"],
    ] as const) {
      it(`ACPX reads its own ${agent} launch from a released record, and no other record changes`, function* () {
        const root = yield* useTempDirectory("xmd-store-view-");
        const adapters = createEmbeddedAdapters(join(root, "adapters"), { relaunch: ["/opt/xmd"] });
        const registry = overlaidAdapterRegistry(adapters);
        const entry = adapters.executablePath(agent);
        const live = ["/opt/xmd", "__xmd-carried-adapter", agent, digestOf(agent)];
        const store = createAcpxSessionStore(join(root, "store"));
        const view = carriedSessionStore(store, registry, agent);

        function* saved(id: string, agentCommand: string, agentArgv?: string[]) {
          const record = {
            ...makeRecord(agentCommand, root),
            acpxRecordId: id,
            ...(agentArgv === undefined ? {} : { agentArgv }),
          };
          yield* until(view.save(record));
          const launch = (value: Awaited<ReturnType<typeof store.load>>) => ({
            command: value?.agentCommand,
            argv: value?.agentArgv,
          });
          return {
            kept: launch(yield* until(store.load(id))),
            seen: launch(yield* until(view.load(id))),
          };
        }

        const released = { command: adapters.command(agent), argv: ["node", entry] };
        const launched = { command: agentCommandIdentity(live), argv: live };
        for (const form of [released, launched]) {
          expect(yield* saved("carried", form.command, form.argv)).toEqual({
            kept: released,
            seen: launched,
          });
        }

        const older = entry.replace(/[0-9a-f]{64}/, "0".repeat(64));
        for (const [id, command, argv] of [
          ["string-only", adapters.command(agent), undefined],
          ["the-other-agent", adapters.command(other), ["node", adapters.executablePath(other)]],
          ["another-release", `node "${older}"`, ["node", older]],
          ["custom", "custom-codex --acp", ["custom-codex", "--acp"]],
          ["custom-node", agentCommandIdentity(["node", entry]), ["node", entry]],
        ] as const) {
          const unchanged = { command, argv: argv === undefined ? undefined : [...argv] };
          expect(yield* saved(id, command, argv === undefined ? undefined : [...argv])).toEqual({
            kept: unchanged,
            seen: unchanged,
          });
        }
      });
    }
  },
);
