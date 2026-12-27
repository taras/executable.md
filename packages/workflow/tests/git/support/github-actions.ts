/** GitHub Actions for the workflow-run suites: one run, and a double at the adapter's own `GitHubAccess` boundary. */

import {
  gitHubSource,
  type GitHubHttpRequest,
  type GitHubHttpResponse,
} from "../../../../git/src/deno/composition/github.ts";

export const REPOSITORY = "https://github.com/octo/project";
export const ENDPOINT = "https://api.github.com";
export const HEAD = "a".repeat(40);

export const PAYLOAD = {
  id: 30433642,
  run_attempt: 2,
  run_number: 562,
  workflow_id: 159038,
  name: "Build",
  path: ".github/workflows/ci.yml",
  event: "push",
  status: "in_progress",
  conclusion: null,
  head_sha: HEAD,
  head_branch: "main",
  html_url: `${REPOSITORY}/actions/runs/30433642`,
  created_at: "2026-01-22T19:33:08Z",
  updated_at: "2026-01-22T19:34:08Z",
  repository: { id: 42, full_name: "Octo/Project" },
  actor: { login: "not-part-of-the-contract" },
};

export const RUN = {
  id: 30433642,
  runAttempt: 2,
  runNumber: 562,
  workflowId: 159038,
  name: "Build",
  path: ".github/workflows/ci.yml",
  event: "push",
  status: "in_progress",
  conclusion: null,
  headSha: HEAD,
  headBranch: "main",
  url: `${REPOSITORY}/actions/runs/30433642`,
  createdAt: "2026-01-22T19:33:08Z",
  updatedAt: "2026-01-22T19:34:08Z",
};

export function ok(body: unknown): GitHubHttpResponse {
  return { status: 200, body: JSON.stringify(body) };
}

export function pageOf(...runs: unknown[]): GitHubHttpResponse {
  return ok({ total_count: runs.length, workflow_runs: runs });
}

export function provider(
  answer: (request: GitHubHttpRequest) => GitHubHttpResponse,
  allowed = [REPOSITORY],
  token: () => string | undefined = () => "private-test-token",
) {
  const requests: GitHubHttpRequest[] = [];
  const credentials: string[] = [];
  const access = gitHubSource({
    endpoint: ENDPOINT,
    // deno-lint-ignore require-yield
    *token() {
      credentials.push("token");
      return token();
    },
    // deno-lint-ignore require-yield
    *send(request) {
      requests.push(request);
      return answer(request);
    },
  });
  return { requests, credentials, options: { access, configuration: { allowed } } };
}
