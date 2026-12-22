/**
 * The run host, answering the one request `command.ts` wrote.
 *
 * A test program rather than a command: its request is a JSON argument, it
 * validates none of it, and nothing outside `tests/` starts it. It calls
 * `runWorkflow()` and `runWorkflowManagement()`, which own every rule under
 * test, and prints what they answer.
 */

import process from "node:process";
import { fileURLToPath } from "node:url";
import { exit, main } from "effection";
import type { Operation, Result } from "effection";
import { compileDataUri, inspectDocument, retainedSource, validateProps } from "@executablemd/core";
import type { Json } from "@executablemd/durable-streams";
import { API } from "@executablemd/runtime";
import { importPluginModule } from "../../../../packages/cli/src/host-plugin-modules.ts";
import { loadPlugins } from "../../../../packages/cli/src/plugin-loader.ts";
import { WORKFLOW_RUN_STATUSES } from "../../mod.ts";
import { useDenoWorkflowHost } from "../../src/host/deno-workflow.ts";
import { runWorkflowManagement } from "../../src/host/workflow-management.ts";
import { establishDefinition } from "../../src/host/workflow-definition.ts";
import { runWorkflow } from "../../src/host/workflow.ts";
import type {
  WorkflowInspectionSource,
  WorkflowManagementRequest,
  WorkflowStart,
} from "../../src/host/workflow.ts";
import { executeRun, useRunPlugins } from "./execution.ts";

interface HostRequest {
  readonly action: string;
  readonly props: Record<string, Json>;
  readonly plugins: readonly string[];
}

function text(value: Json | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function record(value: Json | undefined): Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}

function settled<T>(result: Result<T>): T {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

function source(props: Record<string, Json>): WorkflowInspectionSource {
  const path = text(props.artifact);
  return path === undefined ? { kind: "run", runId: String(props.id) } : { kind: "artifact", path };
}

function management(action: string, props: Record<string, Json>): WorkflowManagementRequest {
  const runId = String(props.id);
  switch (action) {
    case "answer":
      return {
        action,
        runId,
        suspensionId: String(props.suspension),
        value: props.value ?? null,
        secretDetection: props.secretDetection !== false,
      };
    case "status":
      return { action, source: source(props) };
    case "history":
      return { action, source: source(props), forkable: props.forkable === true };
    case "list":
      return { action, status: WORKFLOW_RUN_STATUSES.find((status) => status === props.status) };
    case "cancel":
    case "delete":
      return { action, runId };
    case "export":
      return { action, runId, output: String(props.output) };
    default:
      throw new Error(`the run host has no ${action}`);
  }
}

/** Establish the document a start or a fork runs, before its run exists. */
function* established(action: string, props: Record<string, Json>): Operation<WorkflowStart> {
  const definition = settled(yield* establishDefinition(String(props.definition)));
  const { entrypoint, targetPath } = definition.definition;
  const document = yield* inspectDocument(
    retainedSource(
      entrypoint,
      definition.source,
      targetPath === undefined ? {} : { target: targetPath },
    ),
  );
  const given = record(props.props);
  if (action === "start") {
    // A fork is held to its document once the source's props are merged in.
    yield* validateProps("__root__", given, document.props);
  }
  return { established: definition, props: given, propsSchema: document.props };
}

function* answer({ action, props, plugins }: HostRequest): Operation<void> {
  if (action !== "start" && action !== "resume" && action !== "fork") {
    const answered = settled(
      yield* runWorkflowManagement(management(action, props), yield* useDenoWorkflowHost()),
    );
    console.log(props.json === true ? JSON.stringify(answered.value) : answered.text);
    return;
  }
  const start = action === "resume" ? undefined : yield* established(action, props);
  const selected = yield* useRunPlugins(
    yield* loadPlugins(plugins, process.cwd(), importPluginModule),
  );
  const secretDetection = props.secretDetection !== false;
  const id = text(props.id);
  const outcome = settled(
    yield* runWorkflow(
      action === "fork"
        ? {
            action,
            target: String(props.from),
            id,
            at: String(props.at),
            definition: String(props.definition),
            secretDetection,
          }
        : {
            action,
            target: String(action === "resume" ? props.id : props.definition),
            id: action === "resume" ? undefined : id,
            secretDetection,
          },
      start,
      yield* useDenoWorkflowHost(),
      (execution) =>
        executeRun(execution, selected, secretDetection, (rendered) => {
          process.stdout.write(rendered);
        }),
    ),
  );
  if (props.json === true) {
    console.log(JSON.stringify(outcome));
  }
}

await main(function* ([request]) {
  yield* API.Env.around(
    {
      // deno-lint-ignore require-yield
      *command([args = []]) {
        return [process.execPath, "run", "--allow-all", fileURLToPath(import.meta.url), ...args];
      },
      *compile([code, options]) {
        return yield* compileDataUri(code, options);
      },
    },
    { at: "min" },
  );
  try {
    yield* answer(JSON.parse(request));
  } catch (error) {
    yield* exit(1, error instanceof Error ? error.message : String(error));
  }
});
