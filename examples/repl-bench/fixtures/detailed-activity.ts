import { ensureDir, exists, rm } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { createAcpxProvider, createAcpxSessionStore } from "@executablemd/acp";
import { embeddedAdapterIdentities } from "@executablemd/acp/embedded-adapters";
import type { EmbeddedAdapterSnapshot } from "@executablemd/acp/embedded-adapters";
import { registerAgentProvider } from "@executablemd/agent/api";
import { installInvocationAgentProvider } from "@executablemd/agent/host";
import type { ReplPluginInstallation } from "@executablemd/cli/api";
import { Execution, Plugin } from "@executablemd/core/api";
import { API, cwd, env, stat } from "@executablemd/runtime";
import { ensure, scoped, sleep, spawn, until } from "effection";
import type { Operation } from "effection";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ReplClock } from "../../../packages/cli/src/repl/frame.ts";

const PROVIDER_NAME = "bench-detailed-activity";
const REQUIRED_MEMBERS = ["package/package.json", "package/dist/index.js"] as const;

const codex = fileURLToPath(
  new URL("../../../packages/acp/tests/fixtures/fake-codex-app-server.cjs", import.meta.url),
);

function readVerifiedCodexTarball(): {
  readonly snapshot: EmbeddedAdapterSnapshot;
  readonly bytes: Uint8Array;
} {
  const snapshot = embeddedAdapterIdentities().find((entry) => entry.provider === "codex");
  if (snapshot === undefined) {
    throw new Error("The build carries no embedded codex adapter snapshot.");
  }
  const bytes = new Uint8Array(Buffer.from(snapshot.base64, "base64"));
  if (bytes.byteLength !== snapshot.byteLength) {
    throw new Error(
      `The embedded codex adapter is ${bytes.byteLength} bytes, expected ${snapshot.byteLength}.`,
    );
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== snapshot.sha256) {
    throw new Error(`The embedded codex adapter hashes to ${digest}, expected ${snapshot.sha256}.`);
  }
  return { snapshot, bytes };
}

function* provisionCarriedCodexAdapter(home: string): Operation<{
  readonly entry: string;
  readonly snapshot: EmbeddedAdapterSnapshot;
}> {
  const { snapshot, bytes } = readVerifiedCodexTarball();
  const root = join(home, ".xmd-bench-codex-adapter", snapshot.sha256);
  const tarball = join(root, "adapter.tgz");
  yield* ensureDir(root);
  yield* scoped(function* () {
    yield* ensure(() => rm(tarball, { force: true }));
    yield* until(writeFile(tarball, bytes));
    yield* exec("tar", {
      arguments: ["-xzf", tarball, "-C", root, ...REQUIRED_MEMBERS],
    }).expect();
  });
  const entry = join(root, "package", "dist", "index.js");
  if (!(yield* exists(entry))) {
    throw new Error(`The unpacked embedded codex adapter is missing ${entry}.`);
  }
  return { entry, snapshot };
}

export default Plugin({
  name: PROVIDER_NAME,
  *install({ command }): Operation<ReplPluginInstallation | undefined> {
    if (command !== "repl") {
      return undefined;
    }
    const directory = yield* cwd();
    let at = 0;
    yield* ReplClock.around({
      *now() {
        return at;
      },
    });
    yield* API.Env.around({
      *env([key], next) {
        if (key === "DEFAULT_AGENT_NAME") {
          return "codex";
        }
        return yield* next(key);
      },
    });
    yield* spawn(function* () {
      for (const second of [1, 2, 5, 8]) {
        while (!(yield* stat(join(directory, "clock-" + second))).exists) {
          yield* sleep(10);
        }
        at = second;
      }
    });
    return {
      repl: {
        *initialize() {
          const home = yield* env("HOME");
          if (home === undefined || home.length === 0) {
            throw new Error("Missing disposable test HOME for bench-detailed-activity.");
          }
          const { entry, snapshot } = yield* provisionCarriedCodexAdapter(home);
          yield* registerAgentProvider(
            PROVIDER_NAME,
            createAcpxProvider({
              advertiseNativeLaunch: [],
              advertiseClientNativeAttachment: [],
              agentRegistry: {
                resolve(agentName) {
                  if (agentName !== "codex") {
                    throw new Error(
                      `The detailed-activity fixture only provisions codex, not "${agentName}".`,
                    );
                  }
                  return ["node", entry];
                },
                list: () => ["codex"],
              },
              adapterBuild(agentName) {
                return agentName === "codex"
                  ? { version: snapshot.version, digest: `sha256:${snapshot.sha256}` }
                  : undefined;
              },
              // deno-lint-ignore require-yield
              *agentProcessEnv(agentName) {
                return agentName === "codex"
                  ? { CODEX_PATH: codex, FAKE_CODEX_ACTIVITY: directory }
                  : undefined;
              },
              sessionStore: createAcpxSessionStore(join(home, ".acpx")),
            }),
          );
          // Runs inside `runReplProgram` after `assembleReplProfile`'s root provider
          // and outside Sidekick's own conversation provider installation, so entries
          // use the unpacked carried Codex adapter while Sidekick keeps its scripted peer.
          yield* Execution.around({
            *execute([request], next) {
              yield* Execution.around({
                *document([document], nextDocument) {
                  yield* installInvocationAgentProvider(PROVIDER_NAME, {
                    defaultAgent: "codex",
                    permissionMode: "deny-all",
                  });
                  yield* nextDocument(document);
                },
              });
              yield* next(request);
            },
          });
        },
      },
    };
  },
});
