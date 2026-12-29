/**
 * Tier CR — an explicit Claude selection across cold reconnects (#1177).
 *
 * The provider gives up its handle after every owned operation, so the next one
 * reconnects: a fresh adapter child resumes the same conversation. Two layers
 * used to act on that resume before any prompt — the adapter reasserted the
 * global model preference, and ACPX replayed the saved selection back — so each
 * prompt cost a switch away and a switch back.
 *
 * Everything here runs the production artifacts: the real ACPX runtime, the
 * packaged Claude adapter this build prepared, spawned as a real child, over the
 * stateful fake CLI. The fake persists each conversation's model and effort the
 * way a transcript does, logs every model write by name and records the model
 * each prompt actually ran under, so what is asserted is the work the backend
 * received — not which records were hidden.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { ensure, scoped, sleep, until } from "effection";
import type { Operation, Result } from "effection";
import { InMemoryStream } from "@executablemd/durable-streams";
import { ensureDir, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAcpRuntime } from "../src/acpx-runtime.ts";
import type { AcpSessionRecord } from "../src/acpx-runtime.ts";
import { createEmbeddedAdapters } from "../src/adapter-snapshots.ts";
import type { EmbeddedAdapters } from "../src/adapter-snapshots.ts";
import { Agent, sessionOf } from "@executablemd/agent/api";
import type {
  AgentLaunchCoordinator,
  Session,
  SessionConfiguration,
} from "@executablemd/agent/api";
import { openSessionRequest } from "../../agent/src/session-request.ts";
import { createSessionSetupOwner } from "../../agent/src/session-setup.ts";
import { installAgentComponents, useAgentConversation } from "@executablemd/agent/host";
import type { AgentConversation } from "@executablemd/agent/host";
import { createAcpxProvider } from "../src/provider.ts";
import { makeCoordinator, makeRegistry, useFlatWorld } from "./helpers.ts";

const FAKE_CLAUDE = fileURLToPath(new URL("./fixtures/fake-claude-cli.cjs", import.meta.url));

/** The exact offered id a Sidekick selects, distinct from the global alias. */
const EXPLICIT = "claude-fable-5";
const ANOTHER = "claude-sonnet-5-5";

/** One entry the fake CLI logged. */
interface Logged {
  readonly event?: string;
  readonly pid?: number;
  readonly control?: string;
  readonly session?: string;
  readonly model?: string;
  readonly effort?: string | null;
  readonly resumed?: boolean;
  readonly argv?: string[];
}

interface World {
  readonly root: string;
  readonly state: string;
  readonly log: string;
  readonly adapters: EmbeddedAdapters;
  readonly records: Map<string, AcpSessionRecord>;
}

/**
 * A private Claude home, conversation state and adapter install.
 *
 * `CLAUDE_CONFIG_DIR` points at this world's own settings, so the global model
 * a case configures is this one's and never the user's.
 */
function* useWorld(globalModel?: string): Operation<World> {
  const root = yield* until(mkdtemp(join(tmpdir(), "xmd-cr-")));
  yield* ensure(() => rm(root, { recursive: true, force: true }));
  const config = join(root, "config");
  const state = join(root, "state");
  yield* ensureDir(config);
  yield* ensureDir(state);
  yield* writeTextFile(
    join(config, "settings.json"),
    JSON.stringify(globalModel === undefined ? {} : { model: globalModel }),
  );
  const adapters = createEmbeddedAdapters(join(root, "adapters"));
  yield* adapters.materialize("claude");
  return { root, state, log: join(root, "cli.log"), adapters, records: new Map() };
}

function runtimeFor(
  world: World,
  env: Record<string, string> = {},
  command = world.adapters.command("claude"),
) {
  return createAcpRuntime({
    cwd: world.root,
    sessionStore: {
      load: (id) => Promise.resolve(structuredClone(world.records.get(id))),
      save: (record) => {
        world.records.set(record.acpxRecordId, structuredClone(record));
        return Promise.resolve();
      },
    },
    agentRegistry: { resolve: () => command, list: () => ["claude"] },
    permissionMode: "approve-all",
    nonInteractivePermissions: "deny",
    agentProcessEnv: {
      CLAUDE_CODE_EXECUTABLE: FAKE_CLAUDE,
      CLAUDE_CONFIG_DIR: join(world.root, "config"),
      FAKE_CLAUDE_LOG: world.log,
      FAKE_CLAUDE_STATE_DIR: world.state,
      ANTHROPIC_MODEL: "",
      ...env,
    },
  });
}

type Runtime = ReturnType<typeof runtimeFor>;

function* logged(world: World): Operation<Logged[]> {
  let text = "";
  try {
    text = yield* readTextFile(world.log);
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line));
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, "code") === "ESRCH") {
      return false;
    }
    throw error;
  }
}

function* waitForTerminations(world: World, before: number, pids: number[]): Operation<Logged[]> {
  let repeated: Logged[] = [];
  for (let count = 0; count < 1000; count++) {
    repeated = (yield* logged(world)).slice(before);
    const terminated = repeated.filter((entry) => ["exit", "signal"].includes(entry.event ?? ""));
    if (pids.every((pid) => terminated.some((entry) => entry.pid === pid) && !running(pid))) {
      return repeated;
    }
    yield* sleep(5);
  }
  const terminated = repeated.filter((entry) => ["exit", "signal"].includes(entry.event ?? ""));
  const missing = pids.filter((pid) => !terminated.some((entry) => entry.pid === pid));
  const live = pids.filter(running);
  throw new Error(
    `fake Claude children did not terminate: ${terminated.length}/${pids.length} events, missing PIDs ${JSON.stringify(missing)}, live PIDs ${JSON.stringify(live)}; log ${world.log}`,
  );
}

/** What a span of the log says, in the terms the acceptance is stated in. */
function observed(entries: Logged[]) {
  return {
    modelWrites: entries.filter((entry) => entry.control === "set_model").map((e) => e.model),
    prompts: entries
      .filter((entry) => entry.event === "prompt")
      .map((entry) => ({ session: entry.session, model: entry.model, effort: entry.effort })),
  };
}

/**
 * The coordinator core delivers, reduced to what a configured prompt reaches:
 * the genuine setup owner settles and reads uses, and nothing is launched.
 */
function deliveredCoordinator(): AgentLaunchCoordinator {
  const owner = createSessionSetupOwner();
  return {
    sessionSetup: (request) => owner.setup(request),
    sessionUse: (routed) => owner.read(routed),
    checkpoint: () => {},
    // deno-lint-ignore require-yield
    *perform(): Operation<never> {
      throw new Error("this journey performs no launch");
    },
    // deno-lint-ignore require-yield
    *refuse(): Operation<never> {
      throw new Error("this journey refuses no launch");
    },
  };
}

/** One configured `<Session>` use and one prompt in it, through the provider. */
function* configuredPrompt(
  configuration: SessionConfiguration | undefined,
  text: string,
): Operation<Session> {
  const issuance = openSessionRequest(undefined, "sidekick");
  issuance.configure(configuration);
  try {
    const use = yield* Agent.operations.session(issuance.request);
    yield* scoped(function* () {
      const subscription = yield* yield* Agent.operations.prompt(text, { session: use });
      let next = yield* subscription.next();
      while (!next.done) {
        next = yield* subscription.next();
      }
    });
    return use;
  } finally {
    issuance.close();
  }
}

/**
 * The production provider over this world's adapter, behind the wire tee, with
 * the coordinator core delivers.
 */
function* installProvider(
  world: World,
  ownership: ReturnType<typeof makeCoordinator>,
  env: Record<string, string> = {},
): Operation<void> {
  yield* useFlatWorld(world.root);
  const runtimes: Runtime[] = [];
  yield* ensure(function* () {
    for (const runtime of runtimes) {
      yield* until(runtime.shutdown());
    }
  });
  const factory = createAcpxProvider({
    createRuntime: () => {
      const runtime = runtimeFor(
        world,
        { ACP_WIRE_TEE_LOG: join(world.root, "wire.log"), ...env },
        `node "${WIRE_TEE}" "${world.adapters.executablePath("claude")}"`,
      );
      runtimes.push(runtime);
      return runtime;
    },
    sessionStore: {
      load: (id) => Promise.resolve(structuredClone(world.records.get(id))),
      save: (record) => {
        world.records.set(record.acpxRecordId, structuredClone(record));
        return Promise.resolve();
      },
    },
    agentRegistry: makeRegistry({ claude: world.adapters.command("claude") }),
    advertiseNativeLaunch: ["claude"],
    advertiseClientNativeAttachment: [],
    nativeAdapters: {
      claude: {
        launcher: "claude",
        identity: "provider-returned",
        resume: (nativeSessionId) => ["claude", "--resume", nativeSessionId],
      },
    },
    coordinator: ownership.coordinator,
  });
  yield* factory({ defaultAgent: "claude", permissionMode: "deny-all" }, deliveredCoordinator());
}

describe(
  "Tier CR — the production provider journey",
  {
    sanitizeOps: false,
    sanitizeResources: false,
  },
  () => {
    it("CR7: configured Sidekick prompts reconnect unmarked under the exact model", function* () {
      const world = yield* useWorld("fable");
      const ownership = makeCoordinator();
      yield* scoped(function* () {
        yield* installProvider(world, ownership, { FAKE_CLAUDE_HOLD_AFTER_STDIN_END: "1" });

        const selection = { model: EXPLICIT, effort: "high" };
        const first = yield* configuredPrompt(selection, "first");
        const before = (yield* logged(world)).length;
        for (const text of ["second", "third", "fourth"]) {
          const use = yield* configuredPrompt(selection, text);
          expect(sessionOf(use)).toBe(sessionOf(first));
        }
        const started = (yield* logged(world)).slice(before);
        const starts = started.filter((entry) => entry.event === "started").length;
        expect(starts).toBeGreaterThanOrEqual(3);
        const pids = started.filter((entry) => entry.event === "started").map((entry) => entry.pid);
        expect(pids.every((pid) => typeof pid === "number")).toBe(true);
        const repeated = yield* waitForTerminations(
          world,
          before,
          pids.filter((pid) => pid !== undefined),
        );
        const { modelWrites, prompts } = observed(repeated);
        // Each unmarked reconnect reasserts the global alias in the adapter, and
        // ACPX replays the saved selection over it.
        const reconnects = repeated.filter((entry) => entry.event === "started").length;
        expect(modelWrites).toEqual(
          Array.from({ length: reconnects }, () => ["fable", EXPLICIT]).flat(),
        );
        const session = prompts[0]?.session;
        expect(prompts).toEqual([
          { session, model: EXPLICIT, effort: "high" },
          { session, model: EXPLICIT, effort: "high" },
          { session, model: EXPLICIT, effort: "high" },
        ]);
        // Each use reconnected through a fresh child and released it: the
        // eager resolution and the prompt each own one, and every one closed.
        expect(repeated.filter((entry) => entry.event === "started").length).toBe(starts);
        expect(
          repeated.filter((entry) => ["exit", "signal"].includes(entry.event ?? "")).length,
        ).toBe(starts);
        expect(repeated.filter((entry) => entry.event === "signal").length).toBeGreaterThan(0);
        expect(ownership.events.filter((event) => event === "released-active")).toEqual([]);
        // No XMD load or resume carries the explicit-model marker.
        expect(yield* markers(world)).not.toContain(true);
        expect((yield* markers(world)).length).toBeGreaterThanOrEqual(reconnects);

        // A genuine change is written by XMD after the replay of the saved
        // selection, and is what the next prompt runs.
        const change = (yield* logged(world)).length;
        yield* configuredPrompt({ model: ANOTHER, effort: "high" }, "changed");
        const changed = observed((yield* logged(world)).slice(change));
        expect(changed.modelWrites).toEqual(["fable", EXPLICIT, ANOTHER]);
        expect(changed.prompts).toEqual([{ session, model: ANOTHER, effort: "high" }]);
        expect(yield* markers(world)).not.toContain(true);
      });
    });

    it("CR10: an alias the resumed picker reports as another value still reconnects (#1239)", function* () {
      const world = yield* useWorld();
      yield* scoped(function* () {
        yield* installProvider(world, makeCoordinator(), {
          FAKE_CLAUDE_MODELS: JSON.stringify([
            {
              value: "default",
              resolvedModel: "claude-fable-5-1",
              displayName: "Default",
              description: "",
            },
            {
              value: "fable",
              resolvedModel: "claude-fable-5-1",
              displayName: "Fable",
              description: "",
            },
          ]),
        });
        const first = yield* configuredPrompt({ model: "fable" }, "first");
        const before = (yield* logged(world)).length;
        for (const text of ["second", "third"]) {
          const use = yield* configuredPrompt({ model: "fable" }, text);
          expect(sessionOf(use)).toBe(sessionOf(first));
        }
        const repeated = (yield* logged(world)).slice(before);
        const { modelWrites, prompts } = observed(repeated);
        const session = prompts[0]?.session;
        expect(prompts).toEqual([
          { session, model: "claude-fable-5-1", effort: null },
          { session, model: "claude-fable-5-1", effort: null },
        ]);
        const starts = repeated.filter((entry) => entry.event === "started");
        expect(starts.map((entry) => [entry.session, entry.resumed])).toEqual(
          starts.map(() => [session, true]),
        );
        // The adapter reports the running model as `default`, and ACPX replays
        // the saved `fable` over it on each reconnect.
        expect(modelWrites).toEqual(starts.map(() => "fable"));
        expect(yield* markers(world)).not.toContain(true);
      });
    });
  },
);

const WIRE_TEE = fileURLToPath(new URL("./fixtures/acp-wire-tee.cjs", import.meta.url));

/** The one place this host keeps its chat's session. */
const CHAT_KEY = "chat";

/**
 * Open the conversation `history` holds through a freshly installed provider,
 * so every opening reconnects the way a later process does, and hand it to
 * `body`.
 */
function* inConversation(
  world: World,
  history: InMemoryStream,
  env: Record<string, string>,
  body: (conversation: AgentConversation) => Operation<void>,
): Operation<void> {
  const runtimes: Runtime[] = [];
  yield* scoped(function* () {
    yield* ensure(function* () {
      for (const runtime of runtimes) {
        yield* until(runtime.shutdown());
      }
    });
    const sessionStore = {
      load: (id: string) => Promise.resolve(structuredClone(world.records.get(id))),
      save: (record: AcpSessionRecord) => {
        world.records.set(record.acpxRecordId, structuredClone(record));
        return Promise.resolve();
      },
    };
    const opened = yield* useAgentConversation({
      history,
      id: "chat-1",
      agent: "claude",
      installations: [
        {
          *install(): Operation<void> {
            yield* useFlatWorld(world.root);
            yield* installAgentComponents({
              defaultAgent: "claude",
              permissionMode: "deny-all",
              rootProvider: {
                factory: createAcpxProvider({
                  createRuntime: () => {
                    const runtime = createAcpRuntime({
                      cwd: world.root,
                      sessionStore,
                      agentRegistry: {
                        resolve: () =>
                          `node "${WIRE_TEE}" "${world.adapters.executablePath("claude")}"`,
                        list: () => ["claude"],
                      },
                      permissionMode: "approve-all",
                      nonInteractivePermissions: "deny",
                      agentProcessEnv: {
                        CLAUDE_CODE_EXECUTABLE: FAKE_CLAUDE,
                        CLAUDE_CONFIG_DIR: join(world.root, "config"),
                        FAKE_CLAUDE_LOG: world.log,
                        FAKE_CLAUDE_STATE_DIR: world.state,
                        ACP_WIRE_TEE_LOG: join(world.root, "wire.log"),
                        ANTHROPIC_MODEL: "",
                        ...env,
                      },
                    });
                    runtimes.push(runtime);
                    return runtime;
                  },
                  sessionStore,
                  agentRegistry: makeRegistry({ claude: world.adapters.command("claude") }),
                  advertiseNativeLaunch: ["claude"],
                  advertiseClientNativeAttachment: [],
                  nativeAdapters: {
                    claude: {
                      launcher: "claude",
                      identity: "provider-returned",
                      resume: (nativeSessionId) => ["claude", "--resume", nativeSessionId],
                    },
                  },
                  coordinator: makeCoordinator().coordinator,
                  mcpServers: [],
                  newSessionOptions: { allowedTools: [], systemPrompt: "none" },
                  sessions: {
                    *requestSession() {
                      return {
                        sessionKey: CHAT_KEY,
                        cwd: world.root,
                        state: world.records.has(CHAT_KEY) ? "existing" : "new",
                      };
                    },
                    // deno-lint-ignore require-yield
                    *recordSessionIdentity() {},
                  },
                }),
                options: { defaultAgent: "claude", permissionMode: "deny-all" },
              },
            });
          },
        },
      ],
    });
    if (!opened.ok) {
      throw opened.error;
    }
    yield* body(opened.value);
  });
}

/** One turn's reply, or the refusal standing in its place. */
function replied(result: Result<string>): string {
  return result.ok ? result.value : `refused: ${result.error.message}`;
}

/** Whether each Claude load or resume the adapter received carried the marker. */
function* markers(world: World): Operation<boolean[]> {
  let text = "";
  try {
    text = yield* readTextFile(join(world.root, "wire.log"));
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.method === "session/load" || entry.method === "session/resume")
    .map((entry) => entry.meta?.["executablemd.has-explicit-model/v1"] === true);
}

describe(
  "Tier CR — a held conversation asking again for the model it runs (#1239)",
  {
    sanitizeOps: false,
    sanitizeResources: false,
  },
  () => {
    for (const [name, catalog, newer, writes] of [
      [
        "an alias whose running model the picker does not name",
        [
          {
            value: "default",
            resolvedModel: "claude-fable-5-1",
            displayName: "D",
            description: "",
          },
          { value: "fable", resolvedModel: "claude-fable-5-1", displayName: "F", description: "" },
        ],
        undefined,
        // ACPX replays the saved selection over the adapter's `default` answer
        // on each resume; the conversation names no model.
        "fable",
      ],
      [
        "a picker whose concrete entry is older than the running model",
        [
          { value: "fable", resolvedModel: "claude-fable-5-1", displayName: "F", description: "" },
          {
            value: "claude-fable-5-1",
            resolvedModel: "claude-fable-5-1",
            displayName: "F 5.1",
            description: "",
          },
        ],
        "claude-fable-5-2",
        undefined,
      ],
    ] as const) {
      it(`CR11: ${name} continues the same conversation unasked`, function* () {
        const world = yield* useWorld();
        const history = new InMemoryStream();
        const env = { FAKE_CLAUDE_MODELS: JSON.stringify(catalog) };
        yield* inConversation(world, history, env, function* (conversation) {
          expect(replied(yield* conversation.prompt("first", { model: "fable" }))).toBe("answered");
        });
        const session = observed(yield* logged(world)).prompts[0]?.session;
        expect(session).toBeDefined();
        if (newer !== undefined) {
          const conversation = join(world.state, `${encodeURIComponent(session ?? "")}.json`);
          const persisted = JSON.parse(yield* readTextFile(conversation));
          yield* writeTextFile(conversation, JSON.stringify({ ...persisted, model: newer }));
        }
        const before = (yield* logged(world)).length;
        const resumes = (yield* markers(world)).length;
        for (const text of ["second", "third"]) {
          yield* inConversation(world, history, env, function* (conversation) {
            expect(replied(yield* conversation.prompt(text, { model: "fable" }))).toBe("answered");
          });
        }
        const entries = (yield* logged(world)).slice(before);
        const starts = entries.filter((entry) => entry.event === "started");
        // Each opening resumes for its session and again for its prompt.
        expect(starts.length).toBeGreaterThanOrEqual(2);
        expect(starts.map((e) => [e.session, e.resumed])).toEqual(
          starts.map(() => [session, true]),
        );
        expect(observed(entries).modelWrites).toEqual(
          writes === undefined ? [] : starts.map(() => writes),
        );
        expect(observed(entries).prompts.map((prompt) => prompt.session)).toEqual([
          session,
          session,
        ]);
        expect((yield* markers(world)).slice(resumes)).toEqual(starts.map(() => false));
      });
    }

    it("CR12: a change, an unoffered model and an effort change still name what they ask", function* () {
      const world = yield* useWorld();
      const history = new InMemoryStream();
      // The first turn of a new conversation applies and verifies its model.
      yield* inConversation(world, history, {}, function* (conversation) {
        expect(replied(yield* conversation.prompt("first", { model: EXPLICIT }))).toBe("answered");
      });
      expect(observed(yield* logged(world)).modelWrites).toEqual([EXPLICIT]);
      const session = observed(yield* logged(world)).prompts[0]?.session;

      let before = (yield* logged(world)).length;
      let resumes = (yield* markers(world)).length;
      // Unchanged model, changed effort: the effort is written, the model is not named.
      yield* inConversation(world, history, {}, function* (conversation) {
        expect(
          replied(yield* conversation.prompt("effort", { model: EXPLICIT, effort: "high" })),
        ).toBe("answered");
      });
      let entries = (yield* logged(world)).slice(before);
      expect(observed(entries)).toEqual({
        modelWrites: [],
        prompts: [{ session, model: EXPLICIT, effort: "high" }],
      });
      expect((yield* markers(world)).slice(resumes)).not.toContain(true);

      // A change is named, written once and verified before its prompt.
      before = (yield* logged(world)).length;
      resumes = (yield* markers(world)).length;
      yield* inConversation(world, history, {}, function* (conversation) {
        expect(replied(yield* conversation.prompt("changed", { model: ANOTHER }))).toBe("answered");
      });
      entries = (yield* logged(world)).slice(before);
      expect(observed(entries).modelWrites).toEqual([ANOTHER]);
      expect(observed(entries).prompts).toEqual([{ session, model: ANOTHER, effort: "high" }]);
      expect((yield* markers(world)).slice(resumes)).not.toContain(true);

      // Asking again for the model just changed to names nothing.
      before = (yield* logged(world)).length;
      yield* inConversation(world, history, {}, function* (conversation) {
        expect(replied(yield* conversation.prompt("again", { model: ANOTHER }))).toBe("answered");
      });
      expect(observed((yield* logged(world)).slice(before)).modelWrites).toEqual([]);

      // A model the picker does not offer still refuses before any write or prompt.
      before = (yield* logged(world)).length;
      yield* inConversation(world, history, {}, function* (conversation) {
        expect(
          replied(yield* conversation.prompt("unoffered", { model: "claude-unoffered" })),
        ).toContain('Unknown model "claude-unoffered"');
      });
      expect(observed((yield* logged(world)).slice(before))).toEqual({
        modelWrites: [],
        prompts: [],
      });
    });
  },
);
