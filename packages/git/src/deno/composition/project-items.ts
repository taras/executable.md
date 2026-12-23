import { getExpansion, isJsonObject, parseJson, sourceDescription } from "@executablemd/core";
import type { Json, JsonObject } from "@executablemd/core";
import { createDurableOperation, StaleInputError } from "@executablemd/durable-streams";
import { createContext, race, scoped } from "effection";
import type { Context, Operation } from "effection";
import {
  PROJECT_FIELDS_ELEMENT,
  ProjectFields,
} from "../../composition/components/ProjectFields.ts";
import {
  PROJECT_ITEMS_ELEMENT,
  ProjectItems,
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

/** A GitHub project URL in its canonical spelling, and the API path it reads. */
export interface ProjectTarget {
  readonly url: string;
  readonly path: string;
}

/** How a host that retains project reads names, admits and watches them. */
export interface RetainedProjectReads {
  /** The retained history these reads belong to, resolved for each read. */
  owner(): Operation<{ readonly runId: string } | { readonly entryOwner: string }>;
  /** The configured API base for an admitted project, or a refusal by throwing. */
  baseUrl(target: ProjectTarget, element: string): Operation<unknown>;
  /** Whether `<Project.Items watch>` may wait here. */
  readonly watch: boolean;
}

export const ProjectGitHubSource: Context<(endpoint?: string) => GitHubSource> = createContext(
  "executablemd.git.projectGitHubSource",
);

export function useReplProjectItems(owner: string): Operation<void> {
  return useProjectItems({
    // deno-lint-ignore require-yield
    *owner() {
      return { entryOwner: owner };
    },
    baseUrl: () => replGitHubBaseUrl(),
    watch: true,
  });
}

/** Install project reads: retained as the host states, or performed afresh when it states nothing. */
export function* useProjectItems(retained?: RetainedProjectReads): Operation<void> {
  const source = (yield* ProjectGitHubSource.get()) ?? denoGitHubSource;
  yield* ProjectItems.around({
    *read([request]): Operation<ProjectItemsResult> {
      if (request.watch && retained?.watch !== true) {
        throw new GitOperationAdmissionError(PROJECT_ITEMS_ELEMENT, "watch requires a REPL entry");
      }
      const { url, path, endpoint } = yield* admitProject(
        request.url,
        retained,
        PROJECT_ITEMS_ELEMENT,
      );
      const read = () => perform(request, path + "/items", () => source(endpoint));
      if (retained === undefined) {
        return yield* read();
      }
      const { fields, ...input } = request;
      const stored = yield* retainProjectRead(
        retained,
        "github_project_items",
        [
          url,
          request.query,
          String(request.watch),
          ...(fields === undefined ? [] : [fields.join(",")]),
          request.timeoutSeconds === null ? null : String(request.timeoutSeconds),
        ],
        { ...input, url, ...(fields === undefined ? {} : { fields: [...fields] }) },
        read,
      );
      return restore(stored, request);
    },
  });
  yield* ProjectFields.around({
    *read([projectUrl]) {
      const { url, path, endpoint } = yield* admitProject(
        projectUrl,
        retained,
        PROJECT_FIELDS_ELEMENT,
      );
      const read = function* () {
        return yield* observe(
          yield* source(endpoint).open(),
          path + "/fields",
          new URLSearchParams(),
          PROJECT_FIELDS_ELEMENT,
          isProjectField,
        );
      };
      if (retained === undefined) {
        return yield* read();
      }
      const stored = yield* retainProjectRead(
        retained,
        "github_project_fields",
        [url],
        { url },
        read,
      );
      try {
        return parseListing(stored, PROJECT_FIELDS_ELEMENT, isProjectField);
      } catch {
        throw new StaleInputError("Invalid retained Project.Fields result.");
      }
    },
  });
}

function* retainProjectRead<T extends Json>(
  retained: RetainedProjectReads,
  type: "github_project_items" | "github_project_fields",
  identity: (string | null)[],
  input: JsonObject,
  read: () => Operation<T>,
): Operation<unknown> {
  const owner = yield* retained.owner();
  const expansion = yield* getExpansion();
  const configuration = gitOperationFingerprint([
    "runId" in owner ? owner.runId : owner.entryOwner,
    ...identity,
  ]);
  return yield* scoped(function* () {
    return yield createDurableOperation<T>(
      {
        type,
        name: `${expansion.id}:${configuration}`,
        configuration,
        input: {
          ...input,
          ...owner,
          expansionId: expansion.id,
        },
        ...sourceDescription(expansion.position),
      },
      read,
      { coordinator: joinedReadCoordinator },
    );
  });
}

/** The project a GitHub URL names, or `undefined` when it names none. */
export function projectTarget(value: unknown): ProjectTarget | undefined {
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
    path: `/${ownerType}/${owner}/projectsV2/${number}`,
  };
}

function* admitProject(
  url: string,
  retained: RetainedProjectReads | undefined,
  element: string,
): Operation<{ url: string; path: string; endpoint: string | undefined }> {
  const target = projectTarget(url);
  if (target === undefined) {
    throw new GitOperationAdmissionError(element, "use a GitHub organization or user project URL.");
  }
  const base = retained === undefined ? undefined : yield* retained.baseUrl(target, element);
  const endpoint = canonicalEndpoint(base);
  if (base !== undefined && endpoint === undefined) {
    throw new Error(`${element} requires a valid GitHub API base URL.`);
  }
  return { ...target, endpoint };
}

function* perform(
  request: ProjectItemsRequest,
  path: string,
  source: () => GitHubSource,
): Operation<ProjectItemsResult> {
  if (!request.watch) {
    return yield* observeItems(yield* source().open(), path, request);
  }

  function* poll(): Operation<ProjectItemsResult> {
    try {
      const access = yield* source().open();
      for (;;) {
        const items = yield* observeItems(access, path, request);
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

function unreadable(element: string): Error {
  return new Error(`${element} could not read a complete project listing from GitHub.`);
}

function observeItems(
  access: GitHubAccess,
  path: string,
  { query, fields }: ProjectItemsRequest,
): Operation<JsonObject[]> {
  const params = new URLSearchParams();
  if (query !== null) {
    params.set("q", query);
  }
  if (fields !== undefined) {
    params.set("fields", fields.join(","));
  }
  return observe(access, path, params, PROJECT_ITEMS_ELEMENT, isProjectItem);
}

function* observe(
  access: GitHubAccess,
  path: string,
  params: URLSearchParams,
  element: string,
  isEntry: (value: Json) => value is JsonObject,
): Operation<JsonObject[]> {
  const headers = yield* authorizedHeaders(access, false);
  if (headers === undefined) {
    throw new Error(`${element} requires a GitHub Projects read credential.`);
  }
  headers["X-GitHub-Api-Version"] = "2026-03-10";
  const first = new URL(access.endpoint + path);
  first.searchParams.set("per_page", "100");
  for (const [name, value] of params) {
    first.searchParams.set(name, value);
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
      throw new Error(`${element} GitHub project listing returned HTTP ${response.status}.`);
    }
    for (const item of parseListing(readJson(response.body), element, isEntry)) {
      items.push(item);
    }
    const next = nextPage(response.link?.replaceAll("&amp;", "&"), access.endpoint);
    if (next.kind === "complete") {
      return items;
    }
    if (next.kind !== "next") {
      throw unreadable(element);
    }
    const target = new URL(next.url);
    const cursors = target.searchParams.getAll("after");
    const cursor = cursors[0];
    const filters = target.searchParams.getAll("q");
    if (
      !projectContinuation(first, target) ||
      filters.some((filter) => filter !== params.get("q")) ||
      cursors.length !== 1 ||
      !cursor?.trim() ||
      visited.has(cursor)
    ) {
      throw unreadable(element);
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
  const original = /^(.*)\/(orgs|users)\/[^/]+(\/projectsV2\/[0-9]+\/(?:items|fields))$/.exec(
    first.pathname,
  );
  const alias =
    /^(.*)\/(organizations|users|user)\/[1-9][0-9]*(\/projectsV2\/[0-9]+\/(?:items|fields))$/.exec(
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

function parseListing(
  value: unknown,
  element: string,
  isEntry: (value: Json) => value is JsonObject,
): JsonObject[] {
  const parsed = parseJson(value);
  if (!Array.isArray(parsed) || !parsed.every(isEntry)) {
    throw unreadable(element);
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

function isProjectField(field: Json): field is JsonObject {
  return (
    isJsonObject(field) &&
    typeof field.id === "number" &&
    Number.isSafeInteger(field.id) &&
    field.id > 0 &&
    typeof field.name === "string" &&
    typeof field.data_type === "string"
  );
}

function restore(value: unknown, request: ProjectItemsRequest): ProjectItemsResult {
  try {
    if (!request.watch) {
      return parseListing(value, PROJECT_ITEMS_ELEMENT, isProjectItem);
    }
    const result = parseJson(value);
    if (isJsonObject(result)) {
      const items = parseListing(result.items, PROJECT_ITEMS_ELEMENT, isProjectItem);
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
