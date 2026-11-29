import { createApi } from "@effectionx/context-api";
import { documented, formDispatcher } from "@executablemd/core";
import type { ComponentRegistration, Json, JsonObject } from "@executablemd/core";
import type { Operation } from "effection";
import { COMPOSITION_ORIGIN } from "../definitions.ts";
import { GitOperationAdmissionError } from "../errors.ts";

export const PROJECT_ITEMS_ELEMENT = "<Project.Items>";

export interface ProjectItemsRequest {
  readonly url: string;
  readonly query: string | null;
  readonly fields?: readonly number[];
  readonly watch: boolean;
  readonly timeoutSeconds: number | null;
}

export type ProjectItemsResult =
  | JsonObject[]
  | { outcome: "matched"; items: JsonObject[] }
  | { outcome: "incomplete"; reason: "timeout" | "read-error"; items: [] };

interface ProjectItemsApi {
  read(request: ProjectItemsRequest): Operation<ProjectItemsResult>;
}

export const ProjectItems = createApi<ProjectItemsApi>("executablemd.git.project.items", {
  *read(): Operation<ProjectItemsResult> {
    throw new GitOperationAdmissionError(
      PROJECT_ITEMS_ELEMENT,
      "this host has no Project Items provider.",
    );
  },
});

export function projectTarget(value: unknown) {
  if (typeof value !== "string") {
    return undefined;
  }
  const match =
    /^https:\/\/github\.com\/(orgs|users)\/([a-z0-9]+(?:-[a-z0-9]+)*)\/projects\/([1-9][0-9]*)\/?$/i.exec(
      value,
    );
  if (match === null || !Number.isSafeInteger(Number(match[3]))) {
    return undefined;
  }
  const ownerType = match[1]?.toLowerCase();
  const owner = match[2]?.toLowerCase();
  const number = match[3];
  return {
    url: `https://github.com/${ownerType}/${owner}/projects/${number}`,
    path: `/${ownerType}/${owner}/projectsV2/${number}/items`,
  };
}

function* read(props: Record<string, Json>): Operation<ProjectItemsResult> {
  const target = projectTarget(props.url);
  if (target === undefined) {
    throw new GitOperationAdmissionError(
      PROJECT_ITEMS_ELEMENT,
      "use a GitHub organization or user project URL.",
    );
  }
  const watch = props.watch === true;
  const timeoutSeconds = props.timeoutSeconds;
  if (
    timeoutSeconds !== undefined &&
    (!watch ||
      typeof timeoutSeconds !== "number" ||
      !Number.isFinite(timeoutSeconds) ||
      timeoutSeconds <= 0)
  ) {
    throw new GitOperationAdmissionError(
      PROJECT_ITEMS_ELEMENT,
      "timeoutSeconds requires watch and a positive number.",
    );
  }
  const fields = props.fields;
  return yield* ProjectItems.operations.read({
    url: target.url,
    query: typeof props.query === "string" ? props.query : null,
    ...(Array.isArray(fields) && fields.every((id) => typeof id === "number") ? { fields } : {}),
    watch,
    timeoutSeconds: timeoutSeconds ?? null,
  });
}

const items = { type: "array", items: { type: "object" } };

export const projectItemsRegistration: ComponentRegistration = {
  name: "Project.Items",
  origin: COMPOSITION_ORIGIN,
  forms: ["self-closing"],
  props: {
    type: "object",
    properties: {
      url: { type: "string", minLength: 1 },
      query: { type: "string" },
      fields: {
        type: "array",
        minItems: 1,
        items: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      },
      watch: { type: "boolean" },
      timeoutSeconds: { type: "number", exclusiveMinimum: 0 },
    },
    required: ["url"],
    additionalProperties: false,
  },
  returns: {
    oneOf: [
      items,
      {
        type: "object",
        properties: { outcome: { const: "matched" }, items: { ...items, minItems: 1 } },
        required: ["outcome", "items"],
        additionalProperties: false,
      },
      {
        type: "object",
        properties: {
          outcome: { const: "incomplete" },
          reason: { enum: ["timeout", "read-error"] },
          items: { ...items, maxItems: 0 },
        },
        required: ["outcome", "reason", "items"],
        additionalProperties: false,
      },
    ],
  },
  fn: formDispatcher({
    forms: "self-closing",
    fn: read,
    refuse: () =>
      new GitOperationAdmissionError(PROJECT_ITEMS_ELEMENT, "write it as a self-closing element."),
  }),
  ...documented({
    description:
      'Read work from a GitHub project. Supply fields as an array of numeric project field IDs to retrieve their values. `<Project.Items url="https://github.com/orgs/acme/projects/7" query="status:Ready" as="ready" />` reads the Ready items. In a REPL entry, add `watch` to wait for a match.',
    as: "Required. Binds the array of project items, or a watch outcome with items and a reason if incomplete.",
    context: null,
  }),
};
