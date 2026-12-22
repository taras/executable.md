/** `<Git.Switch>` as one durable effect of a workflow run's Workspace. */
import { type Operation } from "effection";
import { getExpansion, sourceDescription } from "@executablemd/core";
import type { EffectDescription } from "@executablemd/durable-streams";
import { GitOperationProtocolError } from "@executablemd/git";
import {
  filteredRepositoryIdentity,
  gitSwitchResultJson,
  parseGitSwitchResult,
  type GitSwitchRequest,
  type GitSwitchResult,
} from "@executablemd/git";
import { SWITCH } from "@executablemd/git";
import type { WorkflowRunDatabase } from "../../mod.ts";
import type { RepositoryHost } from "../../../../packages/git/src/deno/composition/host.ts";
import { settled, type CompositionOutcome, type MutationContext } from "./effects.ts";
import { gitOperationFingerprint, type DenoRepositoryOperations } from "@executablemd/git/deno";
import { performInCheckout } from "./operations.ts";
import { checkoutPathAgrees } from "./identity.ts";

/** Acquires the one native operation a switch needs, for the scope that asks. */
export type SwitchOperations = () => Operation<Pick<DenoRepositoryOperations, "switch">>;

/** The effect type one branch change is recorded under. */
export const WORKSPACE_GIT_SWITCH = "workspace_git_switch";

/**
 * How one switch is identified.
 *
 * Takes the admitted snapshot, like everything below it: `createGitSwitch()` is
 * the only door, so nothing here can be handed a request whose values may still
 * change underneath it.
 *
 * The expansion makes two elements different effects and one element the same
 * effect across replays; the configuration fingerprint makes a document edited
 * to name another branch, base or checkout diverge rather than replaying the
 * previous one's retained result. Durable identity is type and name, so the
 * fingerprint belongs in the name rather than beside it.
 */
function* describeSwitch(admitted: GitSwitchRequest): Operation<EffectDescription> {
  const expansion = yield* getExpansion();
  // The whole observation, not only what it asked for. The record a document was
  // written against is part of what this effect is: replaying a result recorded
  // for one Repository under an observation naming another would hand back a
  // transition that never described this invocation — and the encoding is
  // injective, so no two observations can arrive at one name.
  const configuration = gitOperationFingerprint([
    admitted.repository.name,
    admitted.repository.locatorFingerprint,
    admitted.repository.requestedBase,
    admitted.repository.creationCommit,
    admitted.repository.primaryBranch,
    admitted.repository.objectFormat,
    admitted.repository.checkoutPath,
    admitted.workingDirectory,
    admitted.branch,
    admitted.base ?? null,
  ]);
  return {
    type: WORKSPACE_GIT_SWITCH,
    name: `${expansion.id}:${admitted.repository.name}:${configuration}`,
    configuration,
    ...sourceDescription(expansion.position),
  };
}

/**
 * The switch itself, which the Git package performs in the exported checkout.
 *
 * The handle is acquired inside the materialization, so what it opens is gone
 * before the transaction settles.
 */
function performGitSwitch(
  context: MutationContext,
  host: RepositoryHost,
  useOperations: SwitchOperations,
  admitted: GitSwitchRequest,
): Operation<CompositionOutcome> {
  return performInCheckout(
    context,
    host,
    SWITCH,
    { repository: admitted.repository, workingDirectory: admitted.workingDirectory },
    function* (checkout) {
      const operations = yield* useOperations();
      const switched = yield* operations.switch(
        {
          root: checkout.directory,
          identity: filteredRepositoryIdentity(admitted.repository),
          repositoryName: checkout.identity.repositoryName,
          worktreeName: checkout.identity.worktreeName,
          // A switch publishes nothing, so it is given nowhere to publish to.
          origin: undefined,
        },
        checkout.workingDirectory,
        admitted.branch,
        admitted.base,
      );
      // The result names the exported directory. What this run retains is the
      // checkout's own identity, which outlives the export.
      return gitSwitchResultJson({ ...switched, checkout: checkout.identity });
    },
  );
}

/** The whole of what `<Git.Switch>` asks for: one durable effect, exactly parsed. */
export function* createGitSwitch(
  database: WorkflowRunDatabase,
  host: RepositoryHost,
  useOperations: SwitchOperations,
  request: GitSwitchRequest,
): Operation<GitSwitchResult> {
  // Admission takes a snapshot, and the snapshot is what the operation runs on.
  // A caller's request and the record inside it are its own objects, and this
  // operation has suspension points — a transaction, several Git commands, an
  // import — across which whoever handed them over can still change them.
  // Reading them again later would let an effect identify one branch change,
  // hand Git a second and retain a third, against a Repository it never
  // authenticated.
  const admitted: GitSwitchRequest = Object.freeze({
    repository: Object.freeze({ ...request.repository }),
    workingDirectory: request.workingDirectory,
    branch: request.branch,
    base: request.base,
  });

  const outcome = yield* settled(
    "git",
    SWITCH,
    database,
    yield* describeSwitch(admitted),
    (context) => performGitSwitch(context, host, useOperations, admitted),
  );
  // Read for this request rather than merely read: a result that does not
  // describe the checkout, branch, base and transition this invocation asked for
  // is not this invocation's result, whatever else it is. The identity it names
  // is then held to this provider's own paths, which is the half of it the
  // shared protocol has no way to decide.
  const result = parseGitSwitchResult(outcome, admitted);
  if (result === undefined || !checkoutPathAgrees(result.checkout, admitted.repository)) {
    throw new GitOperationProtocolError(SWITCH);
  }
  return result;
}
