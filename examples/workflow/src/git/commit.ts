/** `<Git.Commit>` as one durable effect of a workflow run's Workspace. */
import {
  gitCommitMessageEvidence,
  gitOperationFingerprint,
  type GitCommitIdentity,
} from "@executablemd/git/deno";
import { type Operation } from "effection";
import { getExpansion, sourceDescription } from "@executablemd/core";
import type { EffectDescription } from "@executablemd/durable-streams";
import { GitOperationProtocolError } from "@executablemd/git";
import {
  gitCommitResultJson,
  parseGitCommitResult,
  type GitCommitMessageSource,
  type GitCommitRequest,
  type GitCommitResult,
} from "@executablemd/git";
import { admitCommitMessage, admitMessageSource, COMMIT } from "@executablemd/git";
import type { WorkflowRunDatabase } from "../../mod.ts";
import type { RepositoryHost } from "../../../../packages/git/src/deno/composition/host.ts";
import { settled, type CompositionOutcome, type MutationContext } from "./effects.ts";
import { performInCheckout, registeredCheckout, type LocalGitOperations } from "./operations.ts";
import { checkoutPathAgrees } from "./identity.ts";

/** The effect type one commit is recorded under. */
export const WORKSPACE_GIT_COMMIT = "workspace_git_commit";

/**
 * Who every commit of a run is by.
 *
 * Fixed, because a run's retained state must not depend on whose machine made
 * it. Neither the checkout's configuration nor the invoking person's replaces
 * it.
 */
const RUN_IDENTITY: GitCommitIdentity = Object.freeze({
  authorName: "Executable.md workflow",
  authorEmail: "workflow@executable.md.invalid",
  committerName: "Executable.md workflow",
  committerEmail: "workflow@executable.md.invalid",
});

/**
 * How one commit is identified.
 *
 * Takes the admitted snapshot, like everything below it: `createGitCommit()` is
 * the only door, so nothing here can be handed a request whose values may still
 * change underneath it.
 *
 * The message itself takes part rather than its digest. The encoding is
 * injective over the values it covers, so a document edited to commit other
 * prose in the same place is a different effect and diverges rather than
 * replaying the previous one's SHA. What is deliberately absent is the time:
 * the second is captured while the effect runs, and an identity that included it
 * would make every replay a different effect from the one it is replaying.
 */
function* describeCommit(admitted: GitCommitRequest): Operation<EffectDescription> {
  const expansion = yield* getExpansion();
  const configuration = gitOperationFingerprint([
    admitted.repository.name,
    admitted.repository.locatorFingerprint,
    admitted.repository.requestedBase,
    admitted.repository.creationCommit,
    admitted.repository.primaryBranch,
    admitted.repository.objectFormat,
    admitted.repository.checkoutPath,
    admitted.workingDirectory,
    admitted.messageSource,
    admitted.message,
  ]);
  return {
    type: WORKSPACE_GIT_COMMIT,
    name: `${expansion.id}:${admitted.repository.name}:${configuration}`,
    configuration,
    ...sourceDescription(expansion.position),
  };
}

function performGitCommit(
  context: MutationContext,
  host: RepositoryHost,
  useOperations: LocalGitOperations,
  admitted: GitCommitRequest,
): Operation<CompositionOutcome> {
  return performInCheckout(
    context,
    host,
    COMMIT,
    { repository: admitted.repository, workingDirectory: admitted.workingDirectory },
    function* (checkout) {
      const operations = yield* useOperations();
      const committed = yield* operations.commit(
        registeredCheckout(checkout, admitted.repository),
        checkout.workingDirectory,
        admitted.message,
        admitted.messageSource,
        RUN_IDENTITY,
      );
      return gitCommitResultJson({ ...committed, checkout: checkout.identity });
    },
  );
}

/** The whole of what `<Git.Commit>` asks for: one durable effect, exactly parsed. */
export function* createGitCommit(
  database: WorkflowRunDatabase,
  host: RepositoryHost,
  useOperations: LocalGitOperations,
  request: GitCommitRequest,
): Operation<GitCommitResult> {
  // Admission takes a snapshot, and the snapshot is what the operation runs on.
  // A caller's request and the record inside it are its own objects, and this
  // operation has suspension points — a transaction, several Git commands, an
  // import — across which whoever handed them over can still change them.
  // Reading them again later would let an effect identify one commit, hand Git
  // the bytes of another and retain a digest of a third.
  const source: GitCommitMessageSource = admitMessageSource(request.messageSource);
  const admitted: GitCommitRequest = Object.freeze({
    repository: Object.freeze({ ...request.repository }),
    workingDirectory: request.workingDirectory,
    message: admitCommitMessage(request.message),
    messageSource: source,
  });
  const evidence = gitCommitMessageEvidence(admitted.message);

  const outcome = yield* settled(
    "git",
    COMMIT,
    database,
    yield* describeCommit(admitted),
    (context) => performGitCommit(context, host, useOperations, admitted),
  );
  // Read for this request rather than merely read: a result whose checkout,
  // message evidence or object graph does not describe this invocation is not
  // this invocation's result, whatever else it is. The identity it names is then
  // held to this provider's own paths, which is the half of it the shared
  // protocol has no way to decide.
  const result = parseGitCommitResult(outcome, {
    repository: admitted.repository,
    workingDirectory: admitted.workingDirectory,
    messageSource: admitted.messageSource,
    messageDigest: evidence.digest,
    messageLength: evidence.length,
  });
  if (result === undefined || !checkoutPathAgrees(result.checkout, admitted.repository)) {
    throw new GitOperationProtocolError(COMMIT);
  }
  return result;
}
