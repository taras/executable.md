/**
 * Claude and Codex conversations that an `xmd` on Bun holds through the archives
 * it carries, with no Node or npm on `PATH`.
 *
 * The source entrypoint and the installed package answer the same journey. A
 * failed check is thrown, because `scripts/verify-npm-bun.ts` runs where no test
 * library is loaded.
 */

import { ensureDir, exists, readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import type { ProcessResult } from "@effectionx/process";
import { until } from "effection";
import type { Operation } from "effection";
import { deepStrictEqual, throws } from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { chmod, realpath, symlink } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { z } from "zod";

import { archiveCapabilities, quote } from "./archive-capabilities.ts";
import { useTempDirectory } from "./temp-directory.ts";

const ROOT = new URL("../../", import.meta.url);

const PROVIDERS = [
  {
    agent: "claude",
    fixture: "fake-claude-cli.cjs",
    variable: "CLAUDE_CODE_EXECUTABLE",
    package: "@agentclientprotocol/claude-agent-acp",
  },
  {
    agent: "codex",
    fixture: "fake-codex-app-server.cjs",
    variable: "CODEX_PATH",
    package: "@agentclientprotocol/codex-acp",
  },
];

const REPLY = "ARCHIVE_ANSWER";

const Saved = z.looseObject({
  agent_command: z.string(),
  agent_argv: z.array(z.string()).optional(),
  acp_session_id: z.string(),
});

/** The archive digest the source tree pins for one provider. */
function* pinnedDigest(agent: string): Operation<string> {
  if (agent === "claude") {
    const recipe = new URL("packages/acp/vendor/adapters/claude/recipe.json", ROOT);
    return JSON.parse(yield* readTextFile(recipe)).expected.sha256;
  }
  const { EMBEDDED_ADAPTER_SNAPSHOTS } = yield* until(
    import("../../packages/acp/vendor/adapters/generated/snapshots.ts"),
  );
  const { base64 } = EMBEDDED_ADAPTER_SNAPSHOTS.find(({ provider }) => provider === agent)!;
  return createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex");
}

/** The `xmd` under test. */
export interface ArchiveHost {
  /** What its own modules launch an archive's entry with. */
  readonly launch: readonly string[];
  /** Starts it once with exactly this environment. */
  ask(args: string[], cwd: string, env: Record<string, string>): Operation<ProcessResult>;
}

export function* carriedArchiveProbe(host: ArchiveHost): Operation<void> {
  for (const provider of PROVIDERS) {
    yield* conversation(provider, host);
  }
}

function* conversation(
  { agent, fixture, variable, package: name }: (typeof PROVIDERS)[number],
  { launch, ask }: ArchiveHost,
): Operation<void> {
  const root = yield* until(realpath(yield* useTempDirectory("xmd carried archive ")));
  const [home, project, path, state] = ["a home", "a project", "only bun", "state"].map((each) =>
    join(root, each),
  );
  for (const directory of [
    home,
    join(project, ".git"),
    path,
    join(state, "holders"),
    join(state, "replies"),
  ]) {
    yield* ensureDir(directory);
  }
  yield* until(symlink(process.execPath, join(path, "bun")));
  const cli = join(root, agent);
  const script = fileURLToPath(new URL(`packages/acp/tests/fixtures/${fixture}`, ROOT));
  // The fixture's own first line names Node, which is not here. It starts in
  // another directory, so its own Bun does not read the project's settings.
  // A setting that is here already came from the archive's environment.
  const leaked = join(root, "leaked");
  const launched = join(root, "fixture-pids");
  yield* writeTextFile(
    cli,
    `#!/bin/sh\nprintf '%s\\n' "$$" >> ${quote(launched)}\n` +
      `[ -z "\${PROJECT_SETTING+set}" ] || : > ${quote(leaked)}\ncd ${quote(path)}\n` +
      `exec ${quote(process.execPath)} --no-env-file ${quote(script)} "$@"\n`,
  );
  yield* until(chmod(cli, 0o755));
  for (const turn of [1, 2, 3]) {
    yield* writeTextFile(join(state, "replies", `${turn}.txt`), REPLY);
  }

  const env = {
    PATH: path,
    HOME: home,
    TMPDIR: root,
    [variable]: cli,
    FAKE_CLAUDE_REPLY: REPLY,
    FAKE_CLAUDE_STATE_DIR: state,
    FAKE_CODEX_WRITERS: state,
  };
  const adapters = join(home, ".xmd", "adapters");
  const sessions = join(home, ".acpx", "sessions");
  const document = join(project, "turn.md");

  function* fixturePids(): Operation<number[]> {
    if (!(yield* exists(launched))) {
      return [];
    }
    return (yield* readTextFile(launched))
      .trim()
      .split("\n")
      .map((line) => {
        const pid = Number(line);
        if (!Number.isSafeInteger(pid) || pid < 1) {
          throw new Error(`invalid ${agent} fixture PID: ${line}`);
        }
        return pid;
      });
  }
  function* assertClosedSince(before: number, minimum: number): Operation<void> {
    const added = (yield* fixturePids()).slice(before);
    if (added.length < minimum) {
      throw new Error(`${agent} started ${added.length} fixture children, expected ${minimum}`);
    }
    for (const pid of added) {
      throws(() => process.kill(pid, 0), { code: "ESRCH" }, `${agent} child ${pid} survived`);
    }
  }
  function* run(extra: Record<string, string> = {}, minimumChildren = 0): Operation<ProcessResult> {
    const before = (yield* fixturePids()).length;
    const args = ["run", document, "--default-agent", agent, "--deny-all", "--raw"];
    const result = yield* ask(args, project, { ...env, ...extra });
    yield* assertClosedSince(before, minimumChildren);
    return result;
  }
  function failure(step: string, { code, stdout, stderr }: ProcessResult): Error {
    return new Error(`${agent} ${step} exited ${code}:\n${stdout}${stderr}`);
  }
  function* savedFile(): Operation<string> {
    const files = (yield* readdir(sessions)).filter((file) => /^(?!index).*\.json$/.test(file));
    if (files.length !== 1) {
      throw new Error(`${agent} must keep one session, not ${files.join(", ")}`);
    }
    return join(sessions, files[0]!);
  }
  function* turn(step: string, extra?: Record<string, string>): Operation<z.infer<typeof Saved>> {
    const result = yield* run(extra, 1);
    // Installing says nothing either, because none of it is this run's output.
    if (result.code !== 0 || !result.stdout.includes(REPLY) || result.stderr !== "") {
      throw failure(step, result);
    }
    return Saved.parse(JSON.parse(yield* readTextFile(yield* savedFile())));
  }

  yield* writeTextFile(document, "NO_AGENT\n");
  const silent = yield* run();
  if (silent.code !== 0 || !silent.stdout.includes("NO_AGENT") || (yield* exists(adapters))) {
    throw failure("without an agent", silent);
  }

  yield* writeTextFile(document, '<Session name="kept"><Prompt text="hello" /></Session>\n');
  const refused = yield* run({
    BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
    BUN_INSTALL_CACHE_DIR: join(root, "empty cache"),
  });
  if (refused.code === 0 || !refused.stderr.includes(`installing the embedded ${agent} adapter`)) {
    throw failure("with no registry", refused);
  }
  deepStrictEqual(yield* readdir(adapters), []);

  const digest = yield* pinnedDigest(agent);
  const entry = join(adapters, digest, "node_modules", name, "dist", "index.js");
  const first = yield* turn("first turn");
  deepStrictEqual(yield* readdir(adapters), [digest]);
  // The record every release writes, whatever ran the archive here.
  const released = {
    agent_command: `node "${entry}"`,
    agent_argv: ["node", entry],
    acp_session_id: first.acp_session_id,
  };
  const identity = ({ agent_command, agent_argv, acp_session_id }: z.infer<typeof Saved>) => ({
    agent_command,
    agent_argv,
    acp_session_id,
  });
  deepStrictEqual(identity(first), released);

  // An older release saved no vector. The installed archive answers with no registry.
  const { agent_argv: _vector, ...older } = first;
  yield* writeTextFile(yield* savedFile(), JSON.stringify(older));
  const offline = { BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/" };
  deepStrictEqual(identity(yield* turn("continued older turn", offline)), released);
  deepStrictEqual(identity(yield* turn("continued turn", offline)), released);

  const beforeCapabilities = (yield* fixturePids()).length;
  yield* archiveCapabilities(agent, {
    launch: [...launch, entry],
    root: join(root, "capabilities"),
    env: { PATH: path, HOME: home, TMPDIR: root, [variable]: cli },
  });
  yield* assertClosedSince(beforeCapabilities, agent === "claude" ? 2 : 1);
  if (yield* exists(leaked)) {
    throw new Error(`the ${agent} archive read its project's .env`);
  }
}
