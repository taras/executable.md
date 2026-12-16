import type { ReplPluginExtension } from "../../repl-api.ts";
/**
 * What the Sidekick's own conversations are built under (#883).
 *
 * The Sidekick is not an entry. An entry runs a document a person wrote and may
 * reasonably reach the tools that command was started with; a Sidekick
 * conversation is a chat about those documents, and what it is allowed to do is
 * this host's decision rather than an inheritance. So it installs a provider of
 * its own, and that provider is handed the constraints explicitly: no
 * coding-agent tools, no MCP servers, every native permission request denied
 * without asking anybody, and no customization of the agent's own system
 * prompt.
 *
 * Explicit, because an omitted option is not a constraint. A provider given no
 * tool list leaves the agent whatever tools it has, which is the opposite of
 * what this host means — and it is also unstatable, so a conversation could
 * not record what its sessions were built under. A reopened chat continues
 * through whatever adapter this build runs, and these constraints apply to
 * each of its turns because this assembly states them, not because the chat's
 * history remembers them.
 *
 * It reuses the command's resolved provider dependencies — the same runtime,
 * session store and registry the entry stack was assembled with — and replaces
 * only what the Sidekick decides. Nothing here changes what an entry, a Plan or
 * a raw programmatic session gets.
 */

import { installAgentComponents } from "@executablemd/agent/host";
import type { ExecutionInstallation } from "@executablemd/core/host";
import type { PermissionMode } from "@executablemd/agent/api";
import type { Operation } from "effection";
import { createAcpxProvider } from "@executablemd/acp";
import type {
  AcpSessionRecord,
  AcpxProviderDependencies,
  AcpxSessionStore,
} from "@executablemd/acp";

import type { SidekickAssembly } from "./owner.ts";
import type { ScriptedSidekick } from "./scripted.ts";

/**
 * How a Sidekick conversation answers a native permission request.
 *
 * `deny-all` and nothing else. There is no terminal in front of a Sidekick turn
 * — the person is reading a chat, not watching a document run — so a request
 * that asked would be a request nobody could answer.
 */
const PERMISSION_MODE: PermissionMode = "deny-all";

/**
 * Assemble the Sidekick's provider and the installation that installs it.
 *
 * One installation, carrying one root provider. It is the only thing a Sidekick
 * conversation's execution installs: the entry profile's vocabulary belongs to
 * entries, and a response is evaluated under the ceiling the evaluation was
 * handed rather than under whatever the command declared.
 */
export function sidekickAssembly(
  agent: string,
  dependencies: AcpxProviderDependencies,
  ownershipAdministration?: import("@executablemd/runtime").AgentSessionOwnershipAdministration,
  repl: readonly ReplPluginExtension[] = [],
  scripted?: ScriptedSidekick,
): SidekickAssembly {
  const ordinary = { install: () => installSidekickProvider(agent, dependencies) };
  // A consultation keeps its ACPX session record in memory for its own
  // lifetime, so a one-prompt decision leaves no session in the machine store.
  const consultation = {
    install: () =>
      installSidekickProvider(agent, { ...dependencies, sessionStore: memorySessionStore() }),
  };
  return {
    agent,
    repl,
    installations: [ordinary],
    consultation: [consultation],
    ...(scripted === undefined
      ? {}
      : {
          scripted: {
            agent: scripted.agent,
            hasScenario: scripted.hasScenario,
            installation(conversation: string): ExecutionInstallation {
              return {
                *install() {
                  const worker = yield* scripted.worker(conversation);
                  yield* installSidekickProvider(scripted.agent, {
                    sessionStore: scripted.store,
                    ...(dependencies.agentCwd === undefined
                      ? {}
                      : { agentCwd: dependencies.agentCwd }),
                    agentRegistry: {
                      resolve(name) {
                        if (name !== scripted.agent) {
                          throw new Error(`Unknown scripted Sidekick agent "${name}".`);
                        }
                        return worker;
                      },
                      list: () => [scripted.agent],
                    },
                    // ACPX's default environment allowlist omits DENO_DIR.
                    agentProcessEnv: function* () {
                      return scripted.denoDir === undefined
                        ? undefined
                        : { DENO_DIR: scripted.denoDir };
                    },
                  });
                },
              };
            },
          },
        }),
    ...(ownershipAdministration === undefined ? {} : { ownershipAdministration }),
  };
}

/** An ACPX session store that lives and dies with one installation. */
function memorySessionStore(): AcpxSessionStore {
  const sessions = new Map<string, AcpSessionRecord>();
  return {
    load: (id) => Promise.resolve(sessions.get(id)),
    save(record) {
      sessions.set(record.acpxRecordId, record);
      return Promise.resolve();
    },
  };
}

function* installSidekickProvider(
  agent: string,
  dependencies: AcpxProviderDependencies,
): Operation<void> {
  const options = { defaultAgent: agent, permissionMode: PERMISSION_MODE };
  const factory = createAcpxProvider({
    ...dependencies,
    permissions: "strict",
    mcpServers: [],
    newSessionOptions: { allowedTools: [] },
  });
  yield* installAgentComponents({
    defaultAgent: agent,
    permissionMode: PERMISSION_MODE,
    rootProvider: { factory, options },
  });
}
