/**
 * The Deno workflow host: where runs are kept, and what is attached to one.
 *
 * This is the only module here that names the local run store. SQLite, DOFS and
 * the path a run lives at are behind `../../deno.ts`; everything else asks a
 * `WorkflowHost` to open storage and to attach a run's Workspace.
 *
 * A run's Agent profile is attached here too. It is strict: an empty
 * provider-owned working directory, no MCP servers and no native tool
 * permissions.
 *
 * Runs live beneath `~/.xmd/runs` by default. `XMD_WORKFLOW_RUNS` names a
 * different absolute directory, so that a test, or a caller keeping one
 * project's runs apart from another's, never touches the default one.
 */

import type { PromptUsageHost } from "@executablemd/acp";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Operation } from "effection";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { API, env as readEnv } from "@executablemd/runtime";
import { XMD_VERSION } from "../../../../packages/cli/src/cli.ts";
import {
  useWorkflowInputDelivery,
  useWorkflowLifecycle,
  useWorkflowRunHost,
  withWorkflowWorkspace,
} from "../../deno.ts";
import { gitWorkspaceAttachment } from "../git/attachment.ts";
import type { WorkflowExecutionTransitions } from "../../deno.ts";
import type { WorkflowRunDatabase } from "../../mod.ts";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import type { WorkflowHost } from "./workflow.ts";
import { useWorkflowAgentProfile } from "./workflow-agent.ts";

/** Where a run lives when nothing says otherwise. */
export const DEFAULT_RUN_STORAGE_ROOT: string = join(homedir(), ".xmd", "runs");

/** The variable that names a different run store. Absolute, or it is refused. */
export const RUN_STORAGE_ROOT_ENV = "XMD_WORKFLOW_RUNS";

/**
 * What a run's retained Prompt usage says about the build that ran it.
 *
 * This checkout's own sources execute a run, whichever xmd loaded the Plugin.
 */
const USAGE: PromptUsageHost = { host: "deno-source", xmd: { version: XMD_VERSION } };

/**
 * How Git re-invokes this program as its credential helper.
 *
 * A compiled xmd carries the helper mode itself, and re-invokes itself with no
 * arguments of its own. Deno needs a module that answers it.
 */
function* helperAssembly(): Operation<HelperAssembly> {
  const [, ...entrypoint] = yield* API.Env.operations.command([]);
  const platform = process.platform === "win32" ? "windows" : "unix";
  if (entrypoint.length === 0) {
    return { runtime: "compiled", platform, execPath: process.execPath };
  }
  const launcherEnvironment: Record<string, string> = {};
  for (const name of ["HOME", "DENO_DIR", "XDG_CACHE_HOME", "PATH"]) {
    const value = yield* readEnv(name);
    if (value !== undefined && value !== "") {
      launcherEnvironment[name] = value;
    }
  }
  return {
    runtime: "source",
    platform,
    execPath: process.execPath,
    modulePath: fileURLToPath(
      new URL("../../../../packages/cli/src/credential-helper-entry.ts", import.meta.url),
    ),
    launcherEnvironment,
  };
}

export function* useDenoWorkflowHost(): Operation<WorkflowHost> {
  const helper = yield* helperAssembly();
  const configured = yield* readEnv(RUN_STORAGE_ROOT_ENV);
  const root =
    configured === undefined || configured === "" ? DEFAULT_RUN_STORAGE_ROOT : configured;
  return {
    useRunHost(): Operation<WorkflowExecutionTransitions> {
      return useWorkflowRunHost({ root });
    },
    useLifecycle(): Operation<void> {
      return useWorkflowLifecycle({ root });
    },
    useDelivery(): Operation<void> {
      return useWorkflowInputDelivery({ root });
    },
    attach<T>(database: WorkflowRunDatabase, operation: Operation<T>): Operation<T> {
      return withWorkflowWorkspace(database, operation, {
        // The Git vocabulary is a feature this host attaches, not something the
        // run's own package installs: what `<Repository>` and `<Git.Push>` mean
        // belongs to `@executablemd/git`, and the credential helper and the two
        // GitHub ceilings are configuration for that feature rather than for
        // the run.
        attachments: [
          gitWorkspaceAttachment({
            helper,
          }),
        ],
        // Only a live or partial attachment reaches this, which is what keeps a
        // completed replay from starting an agent process to restore a turn it
        // already has the answer to.
        agent: (attachment) =>
          useWorkflowAgentProfile({
            root,
            attachment,
            promptUsageHost: USAGE,
          }),
      });
    },
  };
}
