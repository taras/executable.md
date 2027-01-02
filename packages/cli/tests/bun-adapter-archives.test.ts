/**
 * The carried Claude and Codex archives installed and run by Bun
 * (specs/acp-client-spec.md §Adapter snapshots).
 *
 * The archives, their installation and ACPX are real; the provider CLIs are the
 * scripted ones Tier EA uses. An adapter and its CLI have no Node or npm on
 * `PATH`. On POSIX, the project carries Bun configuration that would show if the
 * adapter read it. Windows uses compiled provider doubles; the five-target
 * launcher suite checks project configuration there. An installation starts Bun
 * by path but has this process's own `PATH`. The Bun source archive suite installs
 * with no Node or npm there and asks for sign-in, MCP servers, slash commands
 * and history.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliRuntime, launchEnvironment, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, exists, readdir, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import {
  AdapterSnapshotError,
  createEmbeddedAdapters,
  embeddedAdapterIdentities,
  overlaidAdapterRegistry,
} from "@executablemd/acp/embedded-adapters";
import type { AdapterArchives, EmbeddedAdapters } from "@executablemd/acp/embedded-adapters";
import { ensure, scoped, until } from "effection";
import type { Operation } from "effection";
import { chmod, readFile, realpath, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  carriedSessionStore,
  createAcpRuntime,
  resolveAgentCommand,
} from "../../acp/src/acpx-runtime.ts";
import { createAcpxSessionStore } from "../../acp/src/session-store.ts";
import { bunAdapterArchives } from "../src/bun-adapter-archives.ts";

const itOnBun = cliRuntime() === "bun" ? it : it.skip;
const compiledDouble =
  process.platform === "win32" || process.env.XMD_TEST_COMPILED_DOUBLES === "1";

const PROVIDERS = ["claude", "codex"] as const;
type Provider = (typeof PROVIDERS)[number];

const FIXTURES = {
  claude: { file: "fake-claude-cli.cjs", variable: "CLAUDE_CODE_EXECUTABLE" },
  codex: { file: "fake-codex-app-server.cjs", variable: "CODEX_PATH" },
};

interface Host {
  readonly root: string;
  readonly project: string;
  readonly adapters: EmbeddedAdapters;
  /** What a child gets: no Node or npm on `PATH`, and the scripted CLI. */
  readonly env: Record<string, string>;
  readonly checksProjectSettings: boolean;
}

function digestOf(provider: Provider): string {
  return embeddedAdapterIdentities().find((each) => each.provider === provider)!.sha256;
}

function* useHost(provider: Provider, archives?: AdapterArchives): Operation<Host> {
  const root = yield* until(realpath(yield* useTempDirectory("xmd bun archives ")));
  const project = join(root, "a project");
  const path = join(root, "only bun");
  for (const directory of [project, path]) {
    yield* ensureDir(directory);
  }
  if (!compiledDouble) {
    yield* until(symlink(process.execPath, join(path, "bun")));
    yield* writeTextFile(join(project, ".env"), "PROJECT_SETTING=leaked\n");
    yield* writeTextFile(
      join(project, "preload.ts"),
      `import { writeFileSync } from "node:fs";\n` +
        `writeFileSync(${JSON.stringify(join(root, "preloaded"))}, process.env.PROJECT_SETTING ?? "");\n`,
    );
    yield* writeTextFile(join(project, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
  }

  const { file, variable } = FIXTURES[provider];
  const fixture = fileURLToPath(new URL(`../../acp/tests/fixtures/${file}`, import.meta.url));
  const cli = join(root, provider + (process.platform === "win32" ? ".exe" : ""));
  if (compiledDouble) {
    yield* exec(shellQuote(process.execPath), {
      arguments: ["--no-install", "--no-env-file", "build", "--compile", fixture, "--outfile", cli],
      cwd: root,
    }).expect();
  } else {
    // The fixtures name Node on their first line, and there is none here. From
    // another directory, so this CLI's own Bun does not read the project's settings.
    yield* writeTextFile(
      cli,
      `#!/bin/sh\n[ -z "\${PROJECT_SETTING+set}" ] || : > ${shellQuote(join(root, "leaked"))}\n` +
        `cd ${shellQuote(path)}\n` +
        `exec ${shellQuote(process.execPath)} ${shellQuote(fixture)} "$@"\n`,
    );
    yield* until(chmod(cli, 0o755));
  }
  return {
    root,
    project,
    adapters: createEmbeddedAdapters(join(root, "the adapters"), {
      archives: archives ?? bunAdapterArchives(process.execPath),
    }),
    checksProjectSettings: !compiledDouble,
    env: launchEnvironment({
      PATH: path,
      HOME: root,
      TMPDIR: root,
      CLAUDE_CONFIG_DIR: join(root, "claude settings"),
      [variable]: cli,
    }),
  };
}

describe("carried archives on Bun", { sanitizeOps: false, sanitizeResources: false }, () => {
  it("launches with the host's programs under the released coordinate and identity", function* () {
    const root = join(yield* useTempDirectory("xmd bun archives "), "adapters");
    const node = createEmbeddedAdapters(root);
    const bun = createEmbeddedAdapters(root, { archives: bunAdapterArchives("/a bun/bun") });
    for (const provider of PROVIDERS) {
      const entry = node.executablePath(provider);
      const nodeRegistry = overlaidAdapterRegistry(node);
      const bunRegistry = overlaidAdapterRegistry(bun);
      expect(nodeRegistry.resolve(provider)).toEqual(["node", entry]);
      const launch = bunRegistry.resolve(provider);
      expect([launch[0], launch.at(-1)]).toEqual(["/a bun/bun", entry]);
      expect(bun.identity(provider)).toBe(node.identity(provider));
      expect(resolveAgentCommand(bunRegistry, provider)).toBe(`node "${entry}"`);
      expect(resolveAgentCommand(bunRegistry, provider)).toBe(
        resolveAgentCommand(nodeRegistry, provider),
      );
    }
    expect(yield* exists(root)).toBe(false);
  });

  for (const provider of PROVIDERS) {
    itOnBun(`installs ${provider} whole, and replaces edited files`, function* () {
      const host = yield* useHost(provider);
      yield* host.adapters.materialize(provider);
      const installed = join(host.root, "the adapters", digestOf(provider));
      expect(yield* readdir(join(host.root, "the adapters"))).toEqual([digestOf(provider)]);
      const packages = yield* until(readFile(join(installed, "bun.lock"), "utf8"));
      expect(packages).not.toContain("@anthropic-ai/");
      expect(packages).not.toContain("@openai/");

      const entry = host.adapters.executablePath(provider);
      // One link: the file is this tree's own and not the shared cache's too.
      expect((yield* until(stat(entry))).nlink).toBe(1);
      const original = yield* until(readFile(entry));
      yield* until(writeFile(entry, `${original.toString("utf8")}\n// edited\n`));
      yield* host.adapters.materialize(provider);
      expect((yield* until(readFile(entry))).equals(original)).toBe(true);
    });

    itOnBun(`leaves nothing when ${provider} cannot be installed, and recovers`, function* () {
      const archives = bunAdapterArchives(process.execPath);
      const host = yield* useHost(provider, {
        ...archives,
        install: [
          ...archives.install,
          "--registry=http://127.0.0.1:9/",
          `--cache-dir=${yield* useTempDirectory("xmd-empty-cache-")}`,
        ],
      });
      let refused: unknown;
      try {
        yield* host.adapters.materialize(provider);
      } catch (error) {
        refused = error;
      }
      expect(refused).toBeInstanceOf(AdapterSnapshotError);
      expect(String(refused)).toContain(`installing the embedded ${provider} adapter failed`);
      // Why, and not only that it did.
      expect(String(refused)).toContain("ConnectionRefused");
      expect(yield* readdir(join(host.root, "the adapters"))).toEqual([]);

      const retried = createEmbeddedAdapters(join(host.root, "the adapters"), { archives });
      yield* retried.materialize(provider);
      expect(yield* exists(retried.executablePath(provider))).toBe(true);
    });

    itOnBun(`continues a ${provider} conversation a released build saved`, function* () {
      const host = yield* useHost(provider);
      yield* host.adapters.materialize(provider);
      const store = createAcpxSessionStore(join(host.root, "store"));
      const agentRegistry = overlaidAdapterRegistry(host.adapters);

      function* turn(resumeSessionId?: string): Operation<void> {
        yield* scoped(function* () {
          const runtime = createAcpRuntime({
            cwd: host.project,
            sessionStore: carriedSessionStore(store, agentRegistry, provider),
            agentRegistry,
            agentProcessEnv: host.env,
            permissionMode: "deny-all",
            nonInteractivePermissions: "deny",
          });
          yield* ensure(() => until(runtime.shutdown()));
          const handle = yield* until(
            runtime.ensureSession({
              sessionKey: "continued",
              agent: provider,
              mode: "persistent",
              ...(resumeSessionId === undefined ? {} : { resumeSessionId }),
            }),
          );
          const started = runtime.startTurn({
            handle,
            text: "hello",
            requestId: crypto.randomUUID(),
            mode: "prompt",
          });
          expect((yield* until(started.result)).status).toBe("completed");
        });
      }

      yield* turn();
      const first = yield* until(store.load("continued"));
      // What every other host writes and reads, with no Bun in it.
      const released = {
        agentCommand: host.adapters.command(provider),
        agentArgv: ["node", host.adapters.executablePath(provider)],
        acpSessionId: first!.acpSessionId,
      };
      expect(first).toMatchObject(released);

      yield* turn(first!.acpSessionId);
      expect(yield* until(store.load("continued"))).toMatchObject(released);

      // A release that saved the command alone.
      const { agentArgv: _vector, ...older } = (yield* until(store.load("continued")))!;
      yield* until(store.save(older));
      yield* turn(first!.acpSessionId);
      expect(yield* until(store.load("continued"))).toMatchObject(released);
      // The project's `bunfig.toml` and its `.env`, each on its own.
      if (host.checksProjectSettings) {
        expect(yield* exists(join(host.root, "preloaded"))).toBe(false);
        expect(yield* exists(join(host.root, "leaked"))).toBe(false);
      }
    });
  }
});
