import { createApi } from "@effectionx/context-api";
import { documented, formDispatcher } from "@executablemd/core";
import type { ComponentRegistration, JsonObject } from "@executablemd/core";
import type { Operation } from "effection";
import { COMPOSITION_ORIGIN } from "../definitions.ts";
import { GitOperationAdmissionError } from "../errors.ts";
import { projectTarget } from "./ProjectItems.ts";

export const PROJECT_FIELDS_ELEMENT = "<Project.Fields>";

export const ProjectFields = createApi<{
  read(url: string): Operation<JsonObject[]>;
}>("executablemd.git.project.fields", {
  *read(): Operation<JsonObject[]> {
    throw new GitOperationAdmissionError(
      PROJECT_FIELDS_ELEMENT,
      "this host has no Project Fields provider.",
    );
  },
});

export const projectFieldsRegistration: ComponentRegistration = {
  name: "Project.Fields",
  origin: COMPOSITION_ORIGIN,
  forms: ["self-closing"],
  props: {
    type: "object",
    properties: { url: { type: "string", minLength: 1 } },
    required: ["url"],
    additionalProperties: false,
  },
  returns: {
    type: "array",
    items: {
      type: "object",
      properties: {
        id: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        name: { type: "string" },
        data_type: { type: "string" },
      },
      required: ["id", "name", "data_type"],
    },
  },
  fn: formDispatcher({
    forms: "self-closing",
    *fn(props) {
      const target = projectTarget(props.url);
      if (target === undefined) {
        throw new GitOperationAdmissionError(
          PROJECT_FIELDS_ELEMENT,
          "use a GitHub organization or user project URL.",
        );
      }
      return yield* ProjectFields.operations.read(target.url);
    },
    refuse: () =>
      new GitOperationAdmissionError(PROJECT_FIELDS_ELEMENT, "write it as a self-closing element."),
  }),
  ...documented({
    description:
      'Look up the numeric field IDs you can pass to Project.Items. `<Project.Fields url="https://github.com/orgs/acme/projects/7" as="definitions" />` reads the project’s field definitions, including options for fields such as Status.',
    as: "Required. Binds an array of GitHub project field definitions.",
    context: null,
  }),
};
