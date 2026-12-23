/** GitHub project reads under a workflow run: retained by run, allowed by configuration. */

import type { Operation } from "effection";
import { env } from "@executablemd/runtime";
import { getWorkflowRun } from "../run.ts";
import { member, readJson } from "./values.ts";
import { projectTarget } from "@executablemd/git/deno";
import type { RetainedProjectReads } from "@executablemd/git/deno";

const WORKFLOW_PROJECTS = "XMD_WORKFLOW_GITHUB_PROJECTS";

export const retainedProjectReads: RetainedProjectReads = {
  *owner() {
    return { runId: (yield* getWorkflowRun()).runId };
  },
  *baseUrl(target, element): Operation<unknown> {
    const config = readJson((yield* env(WORKFLOW_PROJECTS)) || '{"allowed":[]}');
    const allowed = member(config, "allowed");
    if (!Array.isArray(allowed) || !allowed.every((entry) => projectTarget(entry) !== undefined)) {
      throw new Error(
        `${element} requires ${WORKFLOW_PROJECTS} to contain a list of GitHub project URLs in a JSON object with an "allowed" array.`,
      );
    }
    if (!allowed.some((entry) => projectTarget(entry)?.url === target.url)) {
      throw new Error(`${element} URL must be listed in ${WORKFLOW_PROJECTS}.`);
    }
    return member(config, "endpoint");
  },
  watch: false,
};
