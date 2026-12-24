/** How an admitted GitHub search is retained under the execution that asked it. */

import { getExpansion, sourceDescription } from "@executablemd/core";
import type { SearchRequest, SearchResult } from "../../composition/components/GitHubSearch.ts";
import { createDurableOperation } from "@executablemd/durable-streams";
import { scoped, type Operation } from "effection";
import { joinedReadCoordinator } from "./pull-request-read-retention.ts";
import { gitOperationFingerprint } from "./operations.ts";

/** Retain an admitted search under the execution owner that asked it. */
export function* retainGitHubSearch(
  owner: { readonly runId: string } | { readonly entryOwner: string },
  repository: string,
  request: SearchRequest,
  transport: () => Operation<SearchResult>,
  validate: (value: unknown) => SearchResult,
): Operation<SearchResult> {
  const expansion = yield* getExpansion();
  const configuration = gitOperationFingerprint([
    repository,
    request.query,
    request.sort ?? null,
    request.order ?? null,
    String(request.page),
    String(request.perPage),
    ...(request.paginate ? ["paginate"] : []),
  ]);
  const stored = yield* scoped(function* () {
    return yield createDurableOperation(
      {
        type: "github_search",
        name: `${expansion.id}:${configuration}`,
        input: { repository, request, ...owner, expansionId: expansion.id },
        configuration,
        ...sourceDescription(expansion.position),
      },
      transport,
      { coordinator: joinedReadCoordinator },
    );
  });
  return validate(stored);
}
