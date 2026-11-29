import { getExpansion, isJsonObject, parseJson, sourceDescription } from "@executablemd/core";
import type { Json, JsonObject } from "@executablemd/core";
import { createDurableOperation, StaleInputError } from "@executablemd/durable-streams";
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
  nextPage,
  readJson,
  type GitHubAccess,
  type GitHubSource,
} from "./github.ts";
import { denoGitHubSource } from "./github-host.ts";
import { gitOperationFingerprint } from "./operations.ts";
import { joinedReadCoordinator } from "./pull-request-read-retention.ts";

const ALLOWED_PROJECTS = "XMD_REPL_GITHUB_PROJECTS";

export function useReplProjectItems(
  owner: string,
  source: () => GitHubSource = denoGitHubSource,
): Operation<void> {
  return ProjectItems.around({
    *read([request]): Operation<ProjectItemsResult> {
      const path = yield* admittedPath(request.url);
      const expansion = yield* getExpansion();
      const configuration = gitOperationFingerprint([
        owner,
        request.url,
        request.query,
        String(request.watch),
        request.timeoutSeconds === null ? null : String(request.timeoutSeconds),
      ]);
      return yield* scoped(function* () {
        const stored = yield createDurableOperation<ProjectItemsResult>(
          {
            type: "github_project_items",
            name: `${expansion.id}:${configuration}`,
            configuration,
            input: { ...request, entryOwner: owner, expansionId: expansion.id },
            ...sourceDescription(expansion.position),
          },
          () => perform(request, path, source),
          { coordinator: joinedReadCoordinator },
        );
        return restore(stored, request);
      });
    },
  });
}

function* admittedPath(url: string): Operation<string> {
  const target = projectTarget(url);
  const written = yield* env(ALLOWED_PROJECTS);
  const allowed = readJson(written ?? "[]");
  if (!Array.isArray(allowed) || !allowed.every((entry) => projectTarget(entry) !== undefined)) {
    throw new Error(
      `${PROJECT_ITEMS_ELEMENT} requires ${ALLOWED_PROJECTS} to be a JSON array of GitHub project URLs.`,
    );
  }
  if (target === undefined || !allowed.some((entry) => projectTarget(entry)?.url === target.url)) {
    throw new Error(`${PROJECT_ITEMS_ELEMENT} URL must be listed in ${ALLOWED_PROJECTS}.`);
  }
  return target.path;
}

function* perform(
  request: ProjectItemsRequest,
  path: string,
  source: () => GitHubSource,
): Operation<ProjectItemsResult> {
  if (!request.watch) {
    return yield* observe(yield* source().open(), path, request.query);
  }

  function* poll(): Operation<ProjectItemsResult> {
    try {
      const access = yield* source().open();
      for (;;) {
        const items = yield* observe(access, path, request.query);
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
  query: string | null,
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

  first.searchParams.sort();
  const items: JsonObject[] = [];
  const visited = new Set<string>();
  let url = first.href;
  for (;;) {
    const response = yield* access.send({ method: "GET", url, headers, redirect: "error" });
    if (response.status !== 200) {
      throw new Error(
        `${PROJECT_ITEMS_ELEMENT} GitHub project listing returned HTTP ${response.status}.`,
      );
    }
    for (const item of parseItems(readJson(response.body))) {
      items.push(item);
    }
    const next = nextPage(response.link, access.endpoint);
    if (next.kind === "complete") {
      return items;
    }
    if (next.kind !== "next") {
      throw unreadable();
    }
    const target = new URL(next.url);
    const cursors = target.searchParams.getAll("after");
    const cursor = cursors[0];
    target.searchParams.delete("after");
    target.searchParams.sort();
    if (target.href !== first.href || cursors.length !== 1 || !cursor || visited.has(cursor)) {
      throw unreadable();
    }
    visited.add(cursor);
    url = next.url;
  }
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
