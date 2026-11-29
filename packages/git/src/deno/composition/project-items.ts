import { getExpansion, isJsonObject, parseJson, sourceDescription } from "@executablemd/core";
import type { Json, JsonObject } from "@executablemd/core";
import { createDurableOperation, StaleInputError } from "@executablemd/durable-streams";
import { getWorkflowRun } from "@executablemd/workflow";
import { env } from "@executablemd/runtime";
import { race, scoped } from "effection";
import type { Operation } from "effection";
import {
  PROJECT_ITEMS_ELEMENT,
  ProjectItems,
  projectTarget,
  type ProjectItemsRequest,
  type ProjectItemsResult,
} from "../../composition/components/ProjectItems.ts";
import {
  CHECK_WATCH_POLL_MS,
  PullRequestWatchClock,
  untilDeadline,
} from "../../composition/pull-request-checks-watch.ts";
import {
  authorizedHeaders,
  member,
  nextPage,
  readJson,
  type GitHubAccess,
  type GitHubSource,
} from "./github.ts";
import { GitOperationAdmissionError } from "../../composition/errors.ts";
import { replGitHubBaseUrl } from "../issue/configuration.ts";
import { canonicalEndpoint } from "./pull-request-configuration.ts";
import { denoGitHubSource } from "./github-host.ts";
import { gitOperationFingerprint } from "./operations.ts";
import { joinedReadCoordinator } from "./pull-request-read-retention.ts";

const REPL_PROJECTS = "XMD_REPL_GITHUB_PROJECTS";
const WORKFLOW_PROJECTS = "XMD_WORKFLOW_GITHUB_PROJECTS";

export function useReplProjectItems(
  owner: string,
  source: (endpoint?: string) => GitHubSource = denoGitHubSource,
): Operation<void> {
  return useProjectItems({ entryOwner: owner }, source);
}

export function useProjectItems(
  host: "run" | "workflow" | { readonly entryOwner: string },
  source: (endpoint?: string) => GitHubSource = denoGitHubSource,
): Operation<void> {
  return ProjectItems.around({
    *read([request]): Operation<ProjectItemsResult> {
      const repl = typeof host === "object";
      if (request.watch && !repl) {
        throw new GitOperationAdmissionError(PROJECT_ITEMS_ELEMENT, "watch requires a REPL entry");
      }
      const { path, endpoint } = yield* admitProject(request.url, repl);
      const read = () => perform(request, path, () => source(endpoint));
      if (host === "run") {
        return yield* read();
      }
      const owner = repl ? host.entryOwner : (yield* getWorkflowRun()).runId;
      const expansion = yield* getExpansion();
      const { fields, ...input } = request;
      const configuration = gitOperationFingerprint([
        owner,
        request.url,
        request.query,
        String(request.watch),
        ...(fields === undefined ? [] : [fields.join(",")]),
        request.timeoutSeconds === null ? null : String(request.timeoutSeconds),
      ]);
      return yield* scoped(function* () {
        const stored = yield createDurableOperation<ProjectItemsResult>(
          {
            type: "github_project_items",
            name: `${expansion.id}:${configuration}`,
            configuration,
            input: {
              ...input,
              ...(fields === undefined ? {} : { fields: [...fields] }),
              ...(repl ? { entryOwner: owner } : { runId: owner }),
              expansionId: expansion.id,
            },
            ...sourceDescription(expansion.position),
          },
          read,
          { coordinator: joinedReadCoordinator },
        );
        return restore(stored, request);
      });
    },
  });
}

function* admitProject(
  url: string,
  repl: boolean,
): Operation<{ path: string; endpoint: string | undefined }> {
  const target = projectTarget(url);
  const variable = repl ? REPL_PROJECTS : WORKFLOW_PROJECTS;
  const written = yield* env(variable);
  const config = readJson(written || (repl ? "[]" : '{"allowed":[]}'));
  const allowed = repl ? config : member(config, "allowed");
  if (!Array.isArray(allowed) || !allowed.every((entry) => projectTarget(entry) !== undefined)) {
    throw new Error(
      `${PROJECT_ITEMS_ELEMENT} requires ${variable} to contain a list of GitHub project URLs` +
        (repl ? "." : ' in a JSON object with an "allowed" array.'),
    );
  }
  if (target === undefined || !allowed.some((entry) => projectTarget(entry)?.url === target.url)) {
    throw new Error(`${PROJECT_ITEMS_ELEMENT} URL must be listed in ${variable}.`);
  }
  const base = repl ? yield* replGitHubBaseUrl() : member(config, "endpoint");
  const endpoint = canonicalEndpoint(base);
  if (base !== undefined && endpoint === undefined) {
    throw new Error(`${PROJECT_ITEMS_ELEMENT} requires a valid GitHub API base URL.`);
  }
  return { path: target.path, endpoint };
}

function* perform(
  request: ProjectItemsRequest,
  path: string,
  source: () => GitHubSource,
): Operation<ProjectItemsResult> {
  if (!request.watch) {
    return yield* observe(yield* source().open(), path, request);
  }

  function* poll(): Operation<ProjectItemsResult> {
    try {
      const access = yield* source().open();
      for (;;) {
        const items = yield* observe(access, path, request);
        if (items.length > 0) {
          return { outcome: "matched", items };
        }
        yield* PullRequestWatchClock.operations.sleep(CHECK_WATCH_POLL_MS);
      }
    } catch {
      return { outcome: "incomplete", reason: "read-error", items: [] };
    }
  }

  if (request.timeoutSeconds === null) {
    return yield* poll();
  }
  const deadline =
    BigInt(Math.trunc(yield* PullRequestWatchClock.operations.now())) +
    BigInt(Math.trunc(request.timeoutSeconds)) * 1000n +
    BigInt(Math.ceil((request.timeoutSeconds % 1) * 1000));
  return yield* race([
    poll(),
    (function* (): Operation<ProjectItemsResult> {
      yield* untilDeadline(deadline);
      return { outcome: "incomplete", reason: "timeout", items: [] };
    })(),
  ]);
}

function unreadable(): Error {
  return new Error(
    `${PROJECT_ITEMS_ELEMENT} could not read a complete project listing from GitHub.`,
  );
}

function* observe(
  access: GitHubAccess,
  path: string,
  { query, fields }: ProjectItemsRequest,
): Operation<JsonObject[]> {
  const headers = yield* authorizedHeaders(access, false);
  if (headers === undefined) {
    throw new Error(`${PROJECT_ITEMS_ELEMENT} requires a GitHub Projects read credential.`);
  }
  headers["X-GitHub-Api-Version"] = "2026-03-10";
  const first = new URL(access.endpoint + path);
  first.searchParams.set("per_page", "100");
  if (query !== null) {
    first.searchParams.set("q", query);
  }

  if (fields !== undefined) {
    first.searchParams.set("fields", fields.join(","));
  }
  const items: JsonObject[] = [];
  const visited = new Set<string>();
  const url = new URL(first);
  for (;;) {
    const response = yield* access.send({
      method: "GET",
      url: url.href,
      headers,
      redirect: "error",
    });
    if (response.status !== 200) {
      throw new Error(
        `${PROJECT_ITEMS_ELEMENT} GitHub project listing returned HTTP ${response.status}.`,
      );
    }
    for (const item of parseItems(readJson(response.body))) {
      items.push(item);
    }
    const next = nextPage(response.link?.replaceAll("&amp;", "&"), access.endpoint);
    if (next.kind === "complete") {
      return items;
    }
    if (next.kind !== "next") {
      throw unreadable();
    }
    const target = new URL(next.url);
    const cursors = target.searchParams.getAll("after");
    const cursor = cursors[0];
    const filters = target.searchParams.getAll("q");
    if (
      !projectContinuation(first, target) ||
      filters.some((filter) => filter !== query) ||
      cursors.length !== 1 ||
      !cursor?.trim() ||
      visited.has(cursor)
    ) {
      throw unreadable();
    }
    visited.add(cursor);
    url.searchParams.set("after", cursor);
  }
}

function projectContinuation(first: URL, target: URL): boolean {
  if (target.pathname === first.pathname) {
    return true;
  }
  // GitHub can write an owner ID in the Link header. Only the cursor goes
  // back to GitHub, on the original login-based request.
  const original = /^(.*)\/(orgs|users)\/[^/]+(\/projectsV2\/[0-9]+\/items)$/.exec(first.pathname);
  const alias = /^(.*)\/(organizations|users|user)\/[1-9][0-9]*(\/projectsV2\/[0-9]+\/items)$/.exec(
    target.pathname,
  );
  return (
    original !== null &&
    alias !== null &&
    original[1] === alias[1] &&
    original[3] === alias[3] &&
    (original[2] === "orgs" ? alias[2] === "organizations" : alias[2] !== "organizations")
  );
}

function parseItems(value: unknown): JsonObject[] {
  const parsed = parseJson(value);
  if (!Array.isArray(parsed) || !parsed.every(isProjectItem)) {
    throw unreadable();
  }
  return parsed;
}

function isProjectItem(item: Json): item is JsonObject {
  return (
    isJsonObject(item) &&
    typeof item.id === "number" &&
    Number.isSafeInteger(item.id) &&
    item.id > 0 &&
    (item.content_type === "Issue" ||
      item.content_type === "PullRequest" ||
      item.content_type === "DraftIssue") &&
    (item.content === undefined || item.content === null || isJsonObject(item.content))
  );
}

function restore(value: unknown, request: ProjectItemsRequest): ProjectItemsResult {
  try {
    if (!request.watch) {
      return parseItems(value);
    }
    const result = parseJson(value);
    if (isJsonObject(result)) {
      const items = parseItems(result.items);
      if (result.outcome === "matched" && items.length > 0) {
        return { outcome: "matched", items };
      }
      if (
        result.outcome === "incomplete" &&
        items.length === 0 &&
        (result.reason === "read-error" ||
          (result.reason === "timeout" && request.timeoutSeconds !== null))
      ) {
        return { outcome: "incomplete", reason: result.reason, items: [] };
      }
    }
  } catch {
    throw new StaleInputError("Invalid retained Project.Items result.");
  }
  throw new StaleInputError("Invalid retained Project.Items result.");
}
