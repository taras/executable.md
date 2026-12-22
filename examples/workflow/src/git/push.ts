/**
 * What `<Git.Push>` owns: one branch published to one remote, exactly once.
 *
 * Switch, Add and Commit move state this run's own SQLite transaction encloses,
 * so each of them commits its mutation, its Workspace root and its journal
 * result together. The branch a Push publishes to belongs to a Git host, and no
 * transaction here reaches it. So this operation is built the other way round:
 * it reads everything it needs out of the Workspace, closes that transaction,
 * and then reconciles one external effect through the shared Git-host state
 * machine — observe, then adopt, perform once, or refuse.
 *
 * ## What happens before the remote exists in the story
 *
 * Admission first, and all of it locally. The enclosing `<Repository>` and the
 * contextual working directory select a retained checkout the way they do for
 * every other Git operation; the observed record is compared with the retained
 * row member for member, every row is held to the identity naming it, and the
 * exported family is proven to be the checkout the record describes. Only then
 * are the branch and the commit read — from the checkout, never from a
 * document.
 *
 * A checkout whose HEAD names no branch stops here. That is the one condition a
 * document can act on, and it is decided before a durable effect exists and
 * before anything is contacted: a detached HEAD names a commit rather than
 * somewhere to publish it, and this operation never invents a destination.
 *
 * ## The transaction and the remote do not overlap
 *
 * The Workspace transaction is opened for the export and closed before any
 * remote is observed, so a network round trip never holds the run's database.
 * It is also read-only: nothing is imported, no root is published, and no row
 * moves. A Push changes the Git host; it changes nothing here but the journal.
 *
 * Concurrent later Workspace movement therefore cannot alter what is published.
 * The provider acts on an object source frozen out of the export this operation
 * owns, not on whatever the Workspace holds when the transport gets around to
 * reading it.
 *
 * ## What the provider is given, and what it is not
 *
 * The transport needs the objects and the destination, and nothing else may
 * travel with them. The retained locator, the disposable control repository and
 * the object database live in this module's own closure: public Git-host
 * middleware sees the frozen JSON request #297 defines and no part of any of
 * them. The durable request carries the Repository's filtered identity without
 * its checkout path, the remote, the branch, the full destination ref and the
 * source commit — no host path, no locator, no credential and nothing Git said.
 */

import { scoped, type Operation, type Result } from "effection";
import { getExpansion } from "@executablemd/core";
import { GitOperationInfrastructureError, GitOperationProtocolError } from "@executablemd/git";
import { PUSH } from "@executablemd/git";
import {
  destinationRefFor,
  GIT_PUSH,
  gitPushInputsJson,
  gitPushNaturalKeyJson,
  parseGitPushInputs,
  parseGitPushRecord,
  pushExpectation,
  PUSH_REMOTE,
  type GitPushInputs,
  type GitPushOutcome,
  type GitPushRequest,
} from "@executablemd/git";
import { withGitHostProvider } from "@executablemd/git/api";
import type { GitHostProvider } from "@executablemd/git/api";
import { reconcileGitHostEffect } from "./git-host-effect.ts";
import { GIT_HOST_EFFECT } from "@executablemd/git";
import { parseGitHostReconciliationRecord } from "@executablemd/git";
import type { WorkflowRunDatabase } from "../../mod.ts";
import { readWorkflowWorkspace } from "../../deno.ts";
import { readWorkspaceMetadata } from "./repositories.ts";
import { commonDirectory, gitSession } from "../../../../packages/git/src/deno/composition/git.ts";
import type { RepositoryHost } from "../../../../packages/git/src/deno/composition/host.ts";
import { type GitCheckout } from "../../../../packages/git/src/deno/composition/operations.ts";
import {
  exportCheckoutFamily,
  prepareCheckout,
  selectGitCheckout,
  type ExportedCheckouts,
  type GitCheckoutSelection,
  type GitOperations,
  type GitOperationRequest,
} from "./operations.ts";
import { gitRefusal, type DenoRepositoryOperations } from "@executablemd/git/deno";

import { filteredRepositoryIdentity, sameRepositoryIdentity } from "@executablemd/git";
import type { RepositoryIdentity } from "@executablemd/git";
function unusable(reason: string): never {
  throw new GitOperationInfrastructureError(PUSH, reason);
}

/**
 * The Workspace root this invocation's own retained Push was written against,
 * or `undefined` when it has none and this is a live attempt.
 *
 * A Push names its request from the checkout: the branch it is on and the
 * commit that branch holds. That reading is a question about a moment, and a
 * replay asks it after the run has moved on — a document that publishes a
 * branch, commits again and publishes it again would otherwise reconstruct its
 * first Push out of the second commit and ask the journal about a request that
 * position never made.
 *
 * So a completed Push is reconstructed from the root its own journal row was
 * appended against. That association was made when the event was written and is
 * the only thing here that says where this position was; the current pointer,
 * the branch name and the retained payload all describe somewhere else, or
 * describe it circularly.
 *
 * Reading history is all this does. The root it names still has to produce the
 * exact request whose fingerprint the shared engine is looking for, so a wrong
 * one refuses the replay rather than answering it, and no root selected here
 * can admit live Git-host work.
 */
function* retainedPushRoot(
  database: WorkflowRunDatabase,
  expansionId: string,
  repository: RepositoryIdentity,
): Operation<string | undefined> {
  const entries = yield* database.readJournalEntries();
  if (!entries.ok) {
    throw entries.error;
  }
  let selected: string | undefined;
  for (const entry of entries.value) {
    const event = entry.event;
    if (event.type !== "yield" || event.description.type !== GIT_HOST_EFFECT) {
      continue;
    }
    if (event.result.status !== "ok") {
      continue;
    }
    const record = parseGitHostReconciliationRecord(event.result.value);
    const inputs =
      record?.request.kind === GIT_PUSH && record.request.identity.expansionId === expansionId
        ? parseGitPushInputs(record.request.inputs)
        : undefined;
    // A record this position cannot read as a Push of the Repository it
    // admitted is not one to reconstruct from. It is not read around either:
    // the shared engine holds every retained record at this position to the
    // request being made, and refuses one that answers a different question.
    if (inputs === undefined || !sameRepositoryIdentity(inputs.repository, repository)) {
      continue;
    }
    if (selected !== undefined) {
      unusable("this run retains more than one published branch for the same invocation");
    }
    selected = entry.workspaceRootId;
  }
  return selected;
}

/**
 * The selection and the checkout family this invocation names its request from.
 *
 * One inspection, at the root this invocation is speaking from. A retained Push
 * names the moment it published, and reading the Workspace as it was then —
 * without the run returning to it — is the inspection boundary's own
 * responsibility: it materializes that root, hands it to this callback, and
 * rolls the materialization back however the callback ends.
 *
 * The rows the selection reads are the same either way. Retained Repository and
 * Worktree identity is creation identity, which a Workspace root does not hold
 * and a restoration does not move.
 */
function prepareRequestSource(
  database: WorkflowRunDatabase,
  retained: string | undefined,
  root: string,
  admitted: GitOperationRequest,
): Operation<Result<{ selection: GitCheckoutSelection; exported: ExportedCheckouts }>> {
  return readWorkflowWorkspace(
    database,
    retained === undefined ? {} : { rootId: retained },
    function* (workspace) {
      const selection = selectGitCheckout(readWorkspaceMetadata(workspace.storage), PUSH, admitted);
      return {
        selection,
        exported: yield* exportCheckoutFamily(workspace.filesystem, root, selection),
      };
    },
  );
}

/**
 * The provider, held to the administration this operation exported.
 *
 * The Git package reads objects from the directory it is given and never asks
 * whether the checkout uses it. A checkout whose administration points at
 * another repository would have its branch and commit read from there, so this
 * is asked before the first observation, and never on a completed replay.
 */
function contained(
  provider: GitHostProvider,
  checkout: GitCheckout,
  administration: string,
): GitHostProvider {
  return {
    *observe(request) {
      if ((yield* commonDirectory(checkout.git, checkout.directory)) !== administration) {
        unusable("the checkout it ran in does not share the retained repository's object database");
      }
      return yield* provider.observe(request);
    },
    perform: provider.perform,
  };
}

/** What this invocation publishes: the branch the checkout is on, at its commit. */
function* admitInputs(
  operations: Pick<DenoRepositoryOperations, "currentBranch" | "resolveCommit">,
  checkout: GitCheckout,
  admitted: GitPushRequest,
): Operation<GitPushInputs> {
  const branch = yield* operations.currentBranch(checkout.directory);
  if (branch === undefined) {
    throw gitRefusal(PUSH, "unnamed-branch");
  }
  const sourceCommit = yield* operations.resolveCommit(checkout.directory, "HEAD");
  if (sourceCommit === undefined) {
    unusable("the checkout it ran in did not report the commit its branch holds");
  }
  return Object.freeze({
    repository: filteredRepositoryIdentity(admitted.repository),
    remote: PUSH_REMOTE,
    branch,
    destinationRef: destinationRefFor(branch),
    sourceCommit,
  });
}

/**
 * The whole of what `<Git.Push>` asks for: one reconciled effect, exactly parsed.
 *
 * Ordered so that everything a later step trusts has already been proven: the
 * retained rows and the export inside one short transaction, the exported
 * checkout's identity outside it, the branch and commit from that checkout, and
 * only then a frozen request and a provider that can answer for it.
 */
export function* createGitPush(
  database: WorkflowRunDatabase,
  host: RepositoryHost,
  useOperations: GitOperations,
  request: GitPushRequest,
): Operation<GitPushOutcome> {
  // Admission takes a snapshot, and the snapshot is what the operation runs on.
  // A caller's request and the record inside it are its own objects, and this
  // operation has suspension points — a transaction, several Git commands, a
  // network round trip — across which whoever handed them over can still change
  // them. Reading them again later would let one Repository be authenticated
  // and another published for.
  const admitted: GitPushRequest = Object.freeze({
    repository: Object.freeze({ ...request.repository }),
    workingDirectory: request.workingDirectory,
  });

  return yield* scoped(function* () {
    const root = yield* host.useDirectory();
    const git = gitSession(host, root);
    const operations = yield* useOperations();

    // Which moment this invocation is naming its request from. Read before the
    // transaction, because it is a question about retained history rather than
    // about the Workspace, and a transaction here cannot nest inside itself.
    const expansion = yield* getExpansion();
    const retained = yield* retainedPushRoot(
      database,
      expansion.id,
      filteredRepositoryIdentity(admitted.repository),
    );

    // Held open for the export alone. Everything after this reads files, and a
    // remote round trip must never keep the run's database locked.
    const prepared = yield* prepareRequestSource(database, retained, root, admitted);
    if (!prepared.ok) {
      throw prepared.error;
    }
    const { selection, exported } = prepared.value;

    const checkout = yield* prepareCheckout(root, git, selection, exported, PUSH);
    const inputs = yield* admitInputs(operations, checkout, admitted);

    // The exact retained locator, authenticated against its own fingerprint
    // when the row was read, rather than `remote.origin.url` or a `pushurl` out
    // of a configuration file this run merely stores.
    const locator = selection.repository.locator;
    // One session for this whole reconciliation, opened when a live provider
    // first asks and shared by its observations and its mutation, so a push and
    // the observation that decided it go out under one identity. It is released
    // with this scope: a later attempt on an interrupted request opens its own,
    // and a completed replay opens none.
    const administration = `${checkout.repositoryDirectory}/.git`;
    const provider = yield* operations.pushProvider(administration, locator, inputs);

    const record = yield* withGitHostProvider(
      contained(provider, checkout, administration),
      reconcileGitHostEffect({
        kind: GIT_PUSH,
        inputs: gitPushInputsJson(inputs),
        naturalKey: gitPushNaturalKeyJson({
          repository: inputs.repository,
          remote: inputs.remote,
          destinationRef: inputs.destinationRef,
        }),
      }),
    );

    // Read for this invocation rather than merely read. The shared engine has
    // already held the record's request to the request being made; what is
    // decided here is that its three JSON members describe this exact push and
    // that the decision the engine recorded is one its pre-state supports.
    const outcome = parseGitPushRecord(record, pushExpectation(inputs));
    if (outcome === undefined) {
      throw new GitOperationProtocolError(PUSH);
    }
    return outcome;
  });
}
