import { cwd } from "@executablemd/runtime";
import { pullRequestReadDeclaration } from "@executablemd/git";
import { denoPullRequestOperations, useReplGitHubCheckLogs } from "@executablemd/git/deno";
import type { ReplEntryInstallation } from "./repl-entry-installation.ts";
import {
  replPullRequestReadAdmission,
  replPullRequestReadPolicy,
} from "./repl/repositories/deno/pull-request-reads.ts";
import { workspaceMountInstallation } from "./repl/workspace-mount-installation.ts";

export const bunReplChecks: ReplEntryInstallation = function* (owner, placement) {
  const pullRequests = denoPullRequestOperations();
  const filesystem = workspaceMountInstallation(
    placement?.mounts ?? [],
    undefined,
    placement?.access,
    placement?.workspace ?? placement?.projectCwd,
  );
  return {
    ...filesystem,
    components: [
      pullRequestReadDeclaration(
        "checks",
        replPullRequestReadPolicy(owner, () => pullRequests),
      ),
    ],
    admissions: [...(filesystem.admissions ?? []), replPullRequestReadAdmission(owner)],
    *install() {
      yield* useReplGitHubCheckLogs(
        placement?.access?.project ?? placement?.projectCwd ?? (yield* cwd()),
        placement?.access,
      );
    },
  };
};
