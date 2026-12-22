/**
 * The components this Plugin registers.
 *
 * Three execute a run: `<Workflow.Start>`, `<Workflow.Resume>` and
 * `<Workflow.Fork>`. The rest read, answer or control one and execute nothing.
 *
 * Every component renders text and, with `json`, returns a value for `as` to
 * bind instead. A run that fails, and a request that is refused, fail the
 * component, so a document that ignores the result does not carry on as if the
 * run had finished.
 */

import { Err, Ok } from "effection";
import type { Operation, Result } from "effection";
import {
  documented,
  inspectDocument,
  registerComponents,
  retainedSource,
  validateProps,
} from "@executablemd/core";
import type { ComponentRegistration, FunctionComponent, PropsSchema } from "@executablemd/core";
import type { Json } from "@executablemd/durable-streams";
import { cwd } from "@executablemd/runtime";
import { resolve } from "node:path";
import { WORKFLOW_RUN_STATUSES } from "../mod.ts";
import { useDenoWorkflowHost } from "./host/deno-workflow.ts";
import { executeRun, inIsolation, useRunPlugins } from "./host/execution.ts";
import type { RunProfile } from "./host/execution.ts";
import { establishDefinition } from "./host/workflow-definition.ts";
import { runWorkflowManagement } from "./host/workflow-management.ts";
import { runWorkflow } from "./host/workflow.ts";
import type {
  WorkflowInspectionSource,
  WorkflowManagementRequest,
  WorkflowRequest,
  WorkflowStart,
} from "./host/workflow.ts";

export const WORKFLOW_ORIGIN = "executablemd-workflow-example";

const NAME = { type: "string", minLength: 1 } as const;
const FLAG = { type: "boolean" } as const;

function schema(properties: Record<string, Json>, required: readonly string[] = []): PropsSchema {
  return { type: "object", properties, required: [...required], additionalProperties: false };
}

function text(value: Json | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function record(value: Json | undefined): Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}

/** Establish the document a start or a fork runs, before its run exists. */
function* establishStart(
  action: "start" | "fork",
  definition: string,
  props: Record<string, Json>,
): Operation<Result<WorkflowStart>> {
  const established = yield* establishDefinition(definition);
  if (!established.ok) {
    return established;
  }
  const { entrypoint, targetPath } = established.value.definition;
  const document = yield* inspectDocument(
    retainedSource(
      entrypoint,
      established.value.source,
      targetPath === undefined ? {} : { target: targetPath },
    ),
  );
  if (action === "start") {
    // A fork is held to its document once the source's props are merged in.
    yield* validateProps("__root__", props, document.props);
  }
  return Ok({ established: established.value, props, propsSchema: document.props });
}

/**
 * A run's failure, as the calling document's own.
 *
 * It carries no `cause`: core finds a divergence through that chain, and would
 * report the calling document as the one that diverged.
 */
function failed(error: Error): Error {
  return new Error(error.message);
}

/** Execute one run, and answer with the text or the value it was asked for. */
function execute(
  profile: RunProfile,
  request: WorkflowRequest,
  given: { readonly definition?: string; readonly props?: Record<string, Json> },
  json: boolean,
): Operation<unknown> {
  return inIsolation(function* () {
    const start =
      request.action === "resume" || given.definition === undefined
        ? undefined
        : yield* establishStart(request.action, given.definition, given.props ?? {});
    if (start !== undefined && !start.ok) {
      throw failed(start.error);
    }
    const plugins = yield* useRunPlugins(profile);
    const host = yield* useDenoWorkflowHost();
    if (!request.secretDetection) {
      console.error("WARNING: secret detection is disabled; credentials may be persisted.");
    }
    let output = "";
    const outcome = yield* runWorkflow(request, start?.value, host, (execution) =>
      executeRun(execution, plugins, request.secretDetection, (rendered) => {
        output += rendered;
      }),
    );
    if (!outcome.ok) {
      throw failed(outcome.error);
    }
    return json ? { ...outcome.value, output } : output;
  });
}

/** The same request, its path resolved from the directory the document stands in. */
function* located(request: WorkflowManagementRequest): Operation<WorkflowManagementRequest> {
  if (request.action === "export") {
    return { ...request, output: resolve(yield* cwd(), request.output) };
  }
  if (
    (request.action === "status" || request.action === "history") &&
    request.source.kind === "artifact"
  ) {
    const path = resolve(yield* cwd(), request.source.path);
    return { ...request, source: { kind: "artifact", path } };
  }
  return request;
}

function manage(request: WorkflowManagementRequest, json: boolean): Operation<unknown> {
  return inIsolation(function* () {
    const answered = yield* runWorkflowManagement(
      yield* located(request),
      yield* useDenoWorkflowHost(),
    );
    if (!answered.ok) {
      throw failed(answered.error);
    }
    // Fenced, because the columns are aligned with spaces and prose is not.
    return json ? answered.value.value : `\`\`\`text\n${answered.value.text}\n\`\`\``;
  });
}

/** The one thing an inspection reads: a retained run, or a sealed artifact. */
function inspected(element: string, props: Record<string, Json>): Result<WorkflowInspectionSource> {
  const runId = text(props.id);
  const path = text(props.artifact);
  if (runId !== undefined && path === undefined) {
    return Ok({ kind: "run", runId });
  }
  if (path !== undefined && runId === undefined) {
    return Ok({ kind: "artifact", path });
  }
  return Err(
    new Error(
      `<${element}> inspects one thing: write id for a retained run, or artifact for a sealed ` +
        ".xmd file, and not both.",
    ),
  );
}

function inspectionSource(element: string, props: Record<string, Json>): WorkflowInspectionSource {
  const source = inspected(element, props);
  if (!source.ok) {
    throw source.error;
  }
  return source.value;
}

/** An artifact is opened by seeking around it, so it is named and it is a file. */
function artifactPath(output: string): string {
  if (!output.endsWith(".xmd")) {
    throw new Error(
      `<Workflow.Export> writes an XMD artifact, so output names a .xmd file. ` +
        `${JSON.stringify(output)} does not.`,
    );
  }
  return output;
}

interface Declared {
  readonly name: string;
  readonly description: string;
  readonly props: PropsSchema;
  readonly fn: FunctionComponent;
  readonly as?: string;
}

function declared({ name, description, props, fn, as }: Declared): ComponentRegistration {
  return {
    name,
    origin: WORKFLOW_ORIGIN,
    fn,
    props,
    ...documented({
      description,
      as: as ?? "With `json`, the value this answers with. Otherwise the text it renders.",
      context: "Not accepted.",
    }),
  };
}

const RUN_RESULT =
  "With `json`, `{ runId, status, suspensionId, output }`. `status` is `completed` or " +
  "`suspended`, and `suspensionId` is present when it is `suspended`. Otherwise the text the run " +
  "rendered.";

/** Every component, for one command's selection of Plugins. */
export function workflowRegistrations(profile: RunProfile): readonly ComponentRegistration[] {
  return [
    declared({
      name: "Workflow.Start",
      description:
        "Run a document as a retained workflow run. `id` names the run, and one is generated " +
        "without it.",
      props: schema(
        {
          definition: NAME,
          id: NAME,
          props: { type: "object" },
          secretDetection: FLAG,
          json: FLAG,
        },
        ["definition"],
      ),
      as: RUN_RESULT,
      fn: (props) => {
        const definition = String(props.definition);
        return execute(
          profile,
          {
            action: "start",
            target: definition,
            id: text(props.id),
            secretDetection: props.secretDetection !== false,
          },
          { definition, props: record(props.props) },
          props.json === true,
        );
      },
    }),
    declared({
      name: "Workflow.Resume",
      description: "Continue a retained run from its journal, or replay it when it completed.",
      props: schema({ id: NAME, secretDetection: FLAG, json: FLAG }, ["id"]),
      as: RUN_RESULT,
      fn: (props) =>
        execute(
          profile,
          {
            action: "resume",
            target: String(props.id),
            id: undefined,
            secretDetection: props.secretDetection !== false,
          },
          {},
          props.json === true,
        ),
    }),
    declared({
      name: "Workflow.Fork",
      description:
        "Create a new run from the history of the run `from`, up to the event `at`, and continue " +
        "it with another document. `props` adds to or overrides what the source run retained.",
      props: schema(
        {
          from: NAME,
          at: NAME,
          definition: NAME,
          id: NAME,
          props: { type: "object" },
          secretDetection: FLAG,
          json: FLAG,
        },
        ["from", "at", "definition"],
      ),
      as: RUN_RESULT,
      fn: (props) => {
        const definition = String(props.definition);
        return execute(
          profile,
          {
            action: "fork",
            target: String(props.from),
            id: text(props.id),
            at: String(props.at),
            definition,
            secretDetection: props.secretDetection !== false,
          },
          { definition, props: record(props.props) },
          props.json === true,
        );
      },
    }),
    declared({
      name: "Workflow.Answer",
      description:
        "Retain the answer a suspended run is waiting for. It starts nothing: resume the run to " +
        "continue it.",
      props: schema({ id: NAME, suspension: NAME, value: {}, secretDetection: FLAG, json: FLAG }, [
        "id",
        "suspension",
        "value",
      ]),
      fn: (props) =>
        manage(
          {
            action: "answer",
            runId: String(props.id),
            suspensionId: String(props.suspension),
            value: props.value ?? null,
            secretDetection: props.secretDetection !== false,
          },
          props.json === true,
        ),
    }),
    declared({
      name: "Workflow.Status",
      description: "Read the status of a retained run, or of a sealed artifact.",
      props: schema({ id: NAME, artifact: NAME, json: FLAG }),
      fn: (props) =>
        manage(
          { action: "status", source: inspectionSource("Workflow.Status", props) },
          props.json === true,
        ),
    }),
    declared({
      name: "Workflow.History",
      description:
        "Read the journal of a retained run, or of a sealed artifact. `forkable` adds which " +
        "events a fork may continue from.",
      props: schema({ id: NAME, artifact: NAME, forkable: FLAG, json: FLAG }),
      fn: (props) =>
        manage(
          {
            action: "history",
            source: inspectionSource("Workflow.History", props),
            forkable: props.forkable === true,
          },
          props.json === true,
        ),
    }),
    declared({
      name: "Workflow.List",
      description: "List retained runs, or only those with one status.",
      props: schema({ status: { enum: [...WORKFLOW_RUN_STATUSES] }, json: FLAG }),
      fn: (props) =>
        manage(
          {
            action: "list",
            status: WORKFLOW_RUN_STATUSES.find((status) => status === props.status),
          },
          props.json === true,
        ),
    }),
    declared({
      name: "Workflow.Cancel",
      description: "Mark a stopped run cancelled, so that nothing resumes it.",
      props: schema({ id: NAME, json: FLAG }, ["id"]),
      fn: (props) => manage({ action: "cancel", runId: String(props.id) }, props.json === true),
    }),
    declared({
      name: "Workflow.Delete",
      description: "Delete a run and everything retained for it. This cannot be undone.",
      props: schema({ id: NAME, json: FLAG }, ["id"]),
      fn: (props) => manage({ action: "delete", runId: String(props.id) }, props.json === true),
    }),
    declared({
      name: "Workflow.Export",
      description:
        "Write a run to a sealed `.xmd` artifact. It never replaces a file that already exists.",
      props: schema({ id: NAME, output: NAME, json: FLAG }, ["id", "output"]),
      fn: (props) =>
        manage(
          {
            action: "export",
            runId: String(props.id),
            output: artifactPath(String(props.output)),
          },
          props.json === true,
        ),
    }),
  ];
}

export function useWorkflowComponents(profile: RunProfile): Operation<void> {
  return registerComponents(workflowRegistrations(profile));
}
