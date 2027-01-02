/**
 * What an installed adapter archive serves beyond a turn: sign-in, MCP servers,
 * slash commands and the history a loaded session replays.
 *
 * The archive is spoken to over ACP, started by the vector its host launches it
 * with, in a project whose Bun configuration would show if the archive read it.
 */

import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { resource, scoped, sleep, spawn, withResolvers } from "effection";
import type { Operation } from "effection";
import { deepStrictEqual, ok } from "node:assert/strict";
import { join } from "node:path";
import { z } from "zod";

const SESSION = "11111111-1111-4111-8111-111111111111";
const SERVER = { name: "witness", command: "/witness-server", args: ["one"], env: [] };

export interface InstalledArchive {
  /** The whole vector, whose last member is the archive's entry. */
  readonly launch: readonly string[];
  /** A new directory the exchange writes in. */
  readonly root: string;
  /** All the archive gets, including which provider CLI to start. */
  readonly env: Record<string, string>;
}

interface Exchange extends InstalledArchive {
  readonly project: string;
  /** What the scripted provider CLI recorded. */
  readonly log: string;
}

interface Conversation {
  /** Every `session/update` so far, in arrival order. */
  readonly updates: Record<string, unknown>[];
  request(method: string, params: unknown): Operation<Record<string, unknown>>;
}

const Message = z.looseObject({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.looseObject({ update: z.looseObject({}).optional() }).optional(),
  result: z.looseObject({}).nullish(),
  error: z.unknown().optional(),
});

const Recorded = z.looseObject({ method: z.string().optional(), argv: z.unknown().optional() });

const AuthMethods = z.array(
  z.object({
    id: z.string(),
    _meta: z.object({
      "terminal-auth": z.object({ command: z.string(), args: z.array(z.string()) }),
    }),
  }),
);

/** One POSIX shell word. */
export function quote(word: string): string {
  return "'" + word.replaceAll("'", "'\\''") + "'";
}

export function* archiveCapabilities(provider: string, archive: InstalledArchive): Operation<void> {
  const { root } = archive;
  const project = join(root, "a project");
  const preloaded = join(root, "preloaded");
  yield* ensureDir(project);
  yield* writeTextFile(join(project, ".env"), "PROJECT_SETTING=leaked\n");
  yield* writeTextFile(
    join(project, "preload.ts"),
    `import { writeFileSync } from "node:fs";\n` +
      `writeFileSync(${JSON.stringify(preloaded)}, process.env.PROJECT_SETTING ?? "");\n`,
  );
  yield* writeTextFile(join(project, "bunfig.toml"), 'preload = ["./preload.ts"]\n');

  const exchange = { ...archive, project, log: join(root, "cli.jsonl") };
  yield* scoped(() => (provider === "claude" ? claude(exchange) : codex(exchange)));
  ok(!(yield* exists(preloaded)), `the ${provider} archive ran its project's bunfig.toml preload`);
}

function useConversation(
  { launch, project }: Exchange,
  env: Record<string, string>,
): Operation<Conversation> {
  return resource(function* (provide) {
    const [program, ...args] = launch;
    const child = yield* exec(quote(program!), { arguments: args, cwd: project, env });
    const pending = new Map<unknown, ReturnType<typeof withResolvers<Record<string, unknown>>>>();
    const updates: Record<string, unknown>[] = [];
    const send = (message: unknown) => child.stdin.send(`${JSON.stringify(message)}\n`);

    yield* spawn(function* () {
      const output = yield* child.stdout;
      const decoder = new TextDecoder();
      let buffer = "";
      for (let next = yield* output.next(); !next.done; next = yield* output.next()) {
        buffer += decoder.decode(next.value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines.filter((each) => each.trim() !== "")) {
          // Anything but protocol on this stream would break a client, so a line
          // that does not parse fails the exchange.
          const message = Message.parse(JSON.parse(line));
          if (message.method === "session/update") {
            updates.push(message.params?.update ?? {});
          } else if (message.method !== undefined && message.id !== undefined) {
            send({ jsonrpc: "2.0", id: message.id, result: {} });
          } else if (message.error !== undefined) {
            pending.get(message.id)?.reject(new Error(JSON.stringify(message.error)));
          } else {
            pending.get(message.id)?.resolve(message.result ?? {});
          }
        }
      }
      // An archive that left answers nothing, and a request would wait for it.
      throw new Error(`the archive stopped answering after ${JSON.stringify(updates)}`);
    });

    let id = 0;
    yield* provide({
      updates,
      *request(method, params) {
        const answer = withResolvers<Record<string, unknown>>();
        pending.set(++id, answer);
        send({ jsonrpc: "2.0", id, method, params });
        return yield* answer.operation;
      },
    });
  });
}

function initialize(conversation: Conversation): Operation<Record<string, unknown>> {
  return conversation.request("initialize", {
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: false, writeTextFile: false },
      _meta: { "terminal-auth": true },
    },
  });
}

/** The text a client was given under one update kind. */
function textOf({ updates }: Conversation, kind: string): string {
  return updates
    .filter((update) => update.sessionUpdate === kind)
    .map((update) => z.object({ content: z.object({ text: z.string() }) }).parse(update))
    .map(({ content }) => content.text)
    .join("");
}

function requireText(conversation: Conversation, kind: string, text: string): void {
  ok(
    textOf(conversation, kind).includes(text),
    `no ${text} under ${kind} in ${JSON.stringify(conversation.updates)}`,
  );
}

function requireHistory(conversation: Conversation): void {
  requireText(conversation, "user_message_chunk", "EARLIER_QUESTION");
  requireText(conversation, "agent_message_chunk", "EARLIER_ANSWER");
}

/** Wait for a command list, which the adapters send after they answer. */
function* requireCommand({ updates }: Conversation, name: string): Operation<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const found = updates.find((update) => update.sessionUpdate === "available_commands_update");
    if (found !== undefined) {
      ok(JSON.stringify(found).includes(`"${name}"`), `no ${name} in ${JSON.stringify(found)}`);
      return;
    }
    yield* sleep(25);
  }
  throw new Error(`no command list in ${JSON.stringify(updates)}`);
}

function* recorded(log: string): Operation<z.infer<typeof Recorded>[]> {
  return (yield* readTextFile(log))
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => Recorded.parse(JSON.parse(line)));
}

function* claude(exchange: Exchange): Operation<void> {
  const { root, project, log } = exchange;
  const settings = join(root, "claude settings");
  const transcript = join(settings, "projects", "a-project");
  yield* ensureDir(transcript);
  const entry = (type: string, uuid: string, parentUuid: string | null, message: unknown) =>
    JSON.stringify({
      type,
      uuid,
      parentUuid,
      sessionId: SESSION,
      cwd: project,
      isSidechain: false,
      timestamp: "2026-01-01T00:00:00.000Z",
      message,
    });
  const asked = "22222222-2222-4222-8222-222222222222";
  yield* writeTextFile(
    join(transcript, `${SESSION}.jsonl`),
    [
      entry("user", asked, null, { role: "user", content: "EARLIER_QUESTION" }),
      entry("assistant", "33333333-3333-4333-8333-333333333333", asked, {
        id: "msg_earlier",
        type: "message",
        role: "assistant",
        model: "fake-model",
        content: [{ type: "text", text: "EARLIER_ANSWER" }],
      }),
      "",
    ].join("\n"),
  );

  const env = { ...exchange.env, CLAUDE_CONFIG_DIR: settings, FAKE_CLAUDE_LOG: log };
  const conversation = yield* useConversation(exchange, {
    ...env,
    FAKE_CLAUDE_COMMANDS: JSON.stringify([
      { name: "witness", description: "a scripted command", argumentHint: "" },
    ]),
  });
  const { authMethods } = yield* initialize(conversation);
  yield* conversation.request("session/load", {
    sessionId: SESSION,
    cwd: project,
    mcpServers: [SERVER],
  });
  requireHistory(conversation);
  yield* requireCommand(conversation, "witness");
  const [launched] = yield* recorded(log);
  ok(JSON.stringify(launched).includes(SERVER.command), "Claude was given no MCP server");
  const argv = z.array(z.string()).parse(launched?.argv);
  const settingsAt = argv.indexOf("--settings");
  ok(settingsAt >= 0, "Claude was given no settings");
  const hookSettings = z
    .object({
      hooks: z.object({
        SessionStart: z.array(
          z.object({
            hooks: z.array(z.object({ command: z.string(), args: z.array(z.string()) })),
          }),
        ),
      }),
    })
    .parse(JSON.parse(argv[settingsAt + 1]!));
  const hook = hookSettings.hooks.SessionStart.at(-1)?.hooks[0];
  ok(hook, "Claude was given no internal SessionStart hook");
  yield* exec(
    `printf '%s' '{"session_id":"${SESSION}"}' | ${[hook.command, ...hook.args].map(quote).join(" ")}`,
    { shell: true, cwd: project, env },
  ).expect();
  ok(
    !(yield* exists(join(root, "preloaded"))),
    "Claude's SessionStart helper read the project preload",
  );

  yield* conversation.request("session/prompt", {
    sessionId: SESSION,
    prompt: [{ type: "text", text: "/witness" }],
  });
  requireText(conversation, "agent_message_chunk", "answered");

  // The sign-in a client runs in its own terminal is the archive again.
  const login = AuthMethods.parse(authMethods).find(({ id }) => id === "claude-ai-login")!;
  const { command, args } = login._meta["terminal-auth"];
  yield* writeTextFile(log, "");
  yield* exec(`${[command, ...args].map(quote).join(" ")} < /dev/null`, {
    shell: true,
    cwd: project,
    env,
  }).expect();
  deepStrictEqual(
    (yield* recorded(log)).flatMap(({ argv }) => (argv === undefined ? [] : [argv])),
    [["auth", "login", "--claudeai"]],
  );
}

function* codex(exchange: Exchange): Operation<void> {
  const { project, log } = exchange;
  const conversation = yield* useConversation(exchange, {
    ...exchange.env,
    FAKE_CODEX_LOG: log,
    FAKE_CODEX_SKILLS: JSON.stringify([{ name: "witness", description: "a scripted skill" }]),
    FAKE_CODEX_HISTORY: JSON.stringify([
      {
        id: "turn-earlier",
        status: "completed",
        error: null,
        items: [
          {
            type: "userMessage",
            id: "earlier-question",
            content: [{ type: "text", text: "EARLIER_QUESTION", text_elements: [] }],
          },
          { type: "agentMessage", id: "earlier-answer", text: "EARLIER_ANSWER" },
        ],
      },
    ]),
  });
  yield* initialize(conversation);
  deepStrictEqual(
    yield* conversation.request("authenticate", {
      methodId: "api-key",
      _meta: { "api-key": { apiKey: "synthetic" } },
    }),
    {},
  );
  yield* conversation.request("session/load", {
    sessionId: "thread-earlier",
    cwd: project,
    mcpServers: [SERVER],
  });
  requireHistory(conversation);
  yield* requireCommand(conversation, "$witness");

  const requests = yield* recorded(log);
  const sent = (method: string) =>
    JSON.stringify(requests.filter((request) => request.method === method));
  ok(sent("thread/resume").includes(SERVER.command), "Codex was given no MCP server");
  ok(sent("account/login/start").includes('"type":"apiKey"'), "Codex was not signed in");

  // A slash command reaches the App Server as its own request and not as text.
  yield* conversation.request("session/prompt", {
    sessionId: "thread-earlier",
    prompt: [{ type: "text", text: "/review" }],
  });
  ok(
    (yield* recorded(log)).some(({ method }) => method === "review/start"),
    "Codex's /review reached the App Server as something else",
  );
}
