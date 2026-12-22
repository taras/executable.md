/**
 * The envelope every transactional Git operation is performed inside.
 *
 * One expansion, one Workspace effect, one SQLite transaction — and inside that
 * transaction, one disposable materialization that native Git is allowed to see.
 * `<Git.Switch>` and the operations after it decide what Git does; everything
 * around that is here, because every one of them needs the same thing done in
 * the same order.
 *
 * ## Admission, before anything
 *
 * A document says which checkout it means by where it writes the element: the
 * enclosing `<Repository>` supplies the record, the contextual working directory
 * supplies the place. Neither is trusted. The record is compared member for
 * member against the row this run retained under that name, every retained row
 * is held to the identity that names it, and the working directory has to be a
 * place inside one of the checkouts those rows carry.
 *
 * A failure of any of that is not an outcome. Nobody asked for a checkout that
 * is not there, and a document cannot avoid a record that stopped matching, so
 * these fail the run rather than publishing a Git result that says an operation
 * happened. Git never runs, nothing is materialized, and no history is written.
 *
 * ## The checkout and the place inside it are different things
 *
 * A checkout is what the operation belongs to; the working directory is where
 * inside it the element was written. `<Dir path="packages/core">` inside a
 * Repository still operates on that Repository — it is where Git runs, not what
 * Git runs on. So the two travel separately: identity comes from the retained
 * row, and the place is the retained checkout's own path with the rest of the
 * directory joined onto it, proven to be a real directory inside the export
 * before any command is given it.
 *
 * ## The whole family, every time
 *
 * The Repository and every Worktree it retains are materialized together, even
 * when the operation runs in only one of them. Git decides what a repository's
 * worktrees are by reading its own record of them, and it consults that record
 * to refuse a branch another checkout holds. A family exported in part would
 * answer that question wrongly, and the tree imported back would be missing a
 * checkout the run still holds.
 *
 * ## Verified before, evidence after
 *
 * Between materialization and native Git, the retained identity is proven
 * against what was exported: the checkout path, origin, object format, creation commit,
 * and — for a linked worktree — that it really is a worktree of the Repository
 * it names. Then the checkout's branch, commit, HEAD tree and index tree are
 * read, the operation runs, and they are read again. What the run retains is
 * those two readings rather than a summary of what changed, because a history
 * that says only "switched" cannot be checked against anything.
 */

import { checkoutState } from "../../../../packages/git/src/deno/composition/operations.ts";
import type { GitCheckout } from "../../../../packages/git/src/deno/composition/operations.ts";
import { scoped, type Operation, until } from "effection";
import { lstat } from "@effectionx/fs";
import type { Stats } from "node:fs";
import { realpath } from "node:fs/promises";
import type { Json } from "@executablemd/durable-streams";
import type { GitCheckoutIdentity, GitCheckoutState } from "@executablemd/git";
import type { DenoRepositoryOperations, RegisteredCheckout } from "@executablemd/git/deno";
import {
  filteredRepositoryIdentity,
  sameRepositoryRecord,
  type RepositoryRecord,
  type WorktreeRecord,
} from "@executablemd/git";
import { beneath, canonicalWorkspacePath } from "./values.ts";
import { GitOperationAdmissionError } from "@executablemd/git";
import type { WorkflowWorkspaceReads } from "../../deno.ts";
import type { StoredRepository, WorkspaceMetadataReads } from "./repositories.ts";
import { gitSession, type GitSession } from "../../../../packages/git/src/deno/composition/git.ts";
import type { RepositoryHost } from "../../../../packages/git/src/deno/composition/host.ts";
import {
  agreedStored,
  agreedWorktree,
  repositorySubject,
  stale,
  worktreeSubject,
  type Attached,
} from "./identity.ts";
import {
  exportTree,
  importTree,
  localizeAdministration,
  canonicalizeAdministration,
} from "./materialize.ts";
import { attempted, type CompositionOutcome, type MutationContext } from "./effects.ts";
import { repositoryDisagreement } from "./repository.ts";
import { worktreeDisagreement } from "./worktree.ts";

/** Acquires the Git package's local operations, for the scope that asks. */
export type LocalGitOperations = () => Operation<Pick<DenoRepositoryOperations, "switch" | "add">>;

/**
 * The exported checkout, as the Git package's operations take one.
 *
 * Its result names this directory. What a run retains instead is the checkout's
 * own identity, which outlives the export.
 */
export function registeredCheckout(
  checkout: GitCheckout,
  repository: RepositoryRecord,
): RegisteredCheckout {
  return {
    root: checkout.directory,
    identity: filteredRepositoryIdentity(repository),
    repositoryName: checkout.identity.repositoryName,
    worktreeName: checkout.identity.worktreeName,
    // A local operation publishes nothing, so it is given nowhere to publish to.
    origin: undefined,
  };
}

/** What a component supplies about where its operation belongs. */
export interface GitOperationRequest {
  /** The whole Repository record the component observed, to be compared. */
  readonly repository: RepositoryRecord;
  /** The logical working directory the component observed. */
  readonly workingDirectory: string;
}

/**
 * Which retained checkout one operation runs in, and what travels with it.
 *
 * Produced inside a Workspace transaction and consumed outside one, because the
 * two halves need different things: choosing a checkout reads retained rows,
 * and working in it reads a host tree. Both local Git effects and Push select
 * this way, so the selection is a value rather than a step inside either.
 */
export interface GitCheckoutSelection {
  readonly repository: StoredRepository;
  readonly worktrees: readonly WorktreeRecord[];
  /** The Worktree this operation runs in, or `undefined` for the primary checkout. */
  readonly worktree: WorktreeRecord | undefined;
  readonly identity: GitCheckoutIdentity;
  /** What the working directory adds to the checkout's own path, or `""`. */
  readonly within: string;
  readonly subject: string;
}

function refuseAdmission(operation: string, reason: string): never {
  throw new GitOperationAdmissionError(operation, reason);
}

/**
 * Which retained checkout the observed Repository and working directory select.
 *
 * Every row read here is held to the identity that names it before it is used
 * for anything, so a checkout path or a locator that no longer agrees is found
 * before a host path is joined and before Git exists in the story. The observed
 * record is then compared with the retained one member for member: a name can
 * only be looked up, and looking one up is what a replaced context would rely
 * on.
 */
export function selectGitCheckout(
  metadata: WorkspaceMetadataReads,
  operation: string,
  request: GitOperationRequest,
): GitCheckoutSelection {
  const observed = request.repository;
  const stored = metadata.readRepository(observed.name);
  if (stored === undefined) {
    refuseAdmission(operation, "this run retains no Repository under the name it was given");
  }
  const repositorySubjectName = repositorySubject(observed.name);
  agreedStored(stored, repositorySubjectName);
  if (!sameRepositoryRecord(stored.record, observed)) {
    refuseAdmission(
      operation,
      "the Repository it observed is not the one this run retained under that name",
    );
  }

  const worktrees = metadata
    .readWorktreesForRepository(observed.name)
    .map((worktree) => agreedWorktree(worktree, worktreeSubject(worktree.name)));

  const directory = canonicalWorkspacePath(request.workingDirectory);
  if (directory === undefined) {
    refuseAdmission(operation, "its working directory does not name one place in the Workspace");
  }

  // The longest match rather than the first: a checkout nested inside another
  // one is the checkout its own paths belong to. The path layout keeps worktrees out
  // of the Repository's tree, so this is a proof rather than a preference.
  const worktree = worktrees
    .filter((candidate) => beneath(candidate.checkoutPath, directory))
    .sort((left, right) => right.checkoutPath.length - left.checkoutPath.length)[0];
  const checkout =
    worktree === undefined
      ? beneath(stored.record.checkoutPath, directory)
        ? stored.record.checkoutPath
        : undefined
      : worktree.checkoutPath;
  if (checkout === undefined) {
    refuseAdmission(
      operation,
      "its working directory is not inside any checkout this run retains for that Repository",
    );
  }

  return {
    repository: stored,
    worktrees,
    worktree,
    identity: {
      repositoryName: stored.record.name,
      worktreeName: worktree === undefined ? null : worktree.name,
      checkoutPath: checkout,
    },
    within: directory.slice(checkout.length),
    subject: worktree === undefined ? repositorySubjectName : worktreeSubject(worktree.name),
  };
}

/**
 * The real directory inside the export the element was written in.
 *
 * Proven rather than assumed, at the one place the retained path and the host
 * root are joined. The checkout root already resolves to itself; what is added
 * here is the rest of the working directory, which may name anything a checkout
 * contains — including a tracked symbolic link, which the operating system would
 * resolve before Git ever reported where it was running.
 */
function* workingDirectoryOf(
  checkout: string,
  within: string,
  operation: string,
): Operation<string> {
  const directory = `${checkout}${within}`;
  if (within === "") {
    return directory;
  }
  const info = yield* entry(directory);
  if (info === undefined || !info.isDirectory()) {
    refuseAdmission(
      operation,
      "its working directory is not a directory in the checkout it selected",
    );
  }
  // `lstat` says the entry itself is not a link; this says no segment above it
  // is either. The operating system resolves a working directory before Git
  // sees it, so a link anywhere along the way would run every command somewhere
  // this run does not own.
  if ((yield* until(realpath(directory))) !== directory) {
    refuseAdmission(
      operation,
      "its working directory does not resolve to a place inside the checkout it selected",
    );
  }
  return directory;
}

/**
 * What the host holds at this path, or `undefined` when it holds nothing there.
 *
 * `lstat` rather than `stat`, so a symbolic link answers as itself. Absence is
 * keyed on the code rather than on a runtime's own error class, so this reads
 * the same wherever the adapter runs.
 */
function* entry(path: string): Operation<Stats | undefined> {
  try {
    return yield* lstat(path);
  } catch (error) {
    const code = error instanceof Error ? Reflect.get(error, "code") : undefined;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return undefined;
    }
    throw error;
  }
}

/**
 * That the exported checkout is still the one the retained record names.
 *
 * Creation identity, read back out of the bytes: where it came from, how it
 * names objects, the commit it was created at, and — for a linked worktree —
 * that it is a worktree of the Repository it belongs to. A disagreement is stale
 * retained state, which is fatal: nothing published, nothing repaired.
 */
function* disagreement(
  git: GitSession,
  attached: Attached,
  record: RepositoryRecord,
  worktree: WorktreeRecord | undefined,
): Operation<void> {
  const found =
    worktree === undefined
      ? yield* repositoryDisagreement(git, attached, record.objectFormat, record.creationCommit)
      : yield* worktreeDisagreement(git, attached, worktree);
  if (found !== undefined) {
    const subject =
      worktree === undefined ? repositorySubject(record.name) : worktreeSubject(worktree.name);
    throw stale(subject, found);
  }
}

/** Where one retained Repository/Worktree family landed on the host. */
export interface ExportedCheckouts {
  readonly repositoryDirectory: string;
  /** The selected checkout's own directory: the Repository's, or a Worktree's. */
  readonly directory: string;
  readonly worktreeDirectories: readonly string[];
}

/**
 * Write the whole retained family into a host tree Git can be pointed at.
 *
 * The whole family, even when the operation runs in one checkout of it. Git
 * decides what a repository's worktrees are by reading its own record of them,
 * and it consults that record to refuse a branch another checkout holds — so a
 * family exported in part would answer that question wrongly.
 *
 * This is the only step that reads the authoritative filesystem, which is why
 * it is a function of its own: it runs inside a Workspace transaction, and
 * everything after it runs against files, outside one. A Git subprocess never
 * holds the run's database open.
 */
export function* exportCheckoutFamily(
  filesystem: WorkflowWorkspaceReads,
  root: string,
  selection: GitCheckoutSelection,
): Operation<ExportedCheckouts> {
  const record = selection.repository.record;
  const repositoryDirectory = yield* exportTree(
    filesystem,
    root,
    record.checkoutPath,
    repositorySubject(record.name),
  );
  // The selected checkout's own directory is taken from the export that
  // produced it rather than looked up afterwards: the two are the same string
  // by construction, and a lookup that could miss would need a fallback that
  // silently ran Git somewhere else.
  let directory = repositoryDirectory;
  const worktreeDirectories: string[] = [];
  for (const worktree of selection.worktrees) {
    const exported = yield* exportTree(
      filesystem,
      root,
      worktree.checkoutPath,
      worktreeSubject(worktree.name),
    );
    worktreeDirectories.push(exported);
    if (worktree === selection.worktree) {
      directory = exported;
    }
  }
  return {
    repositoryDirectory,
    directory,
    worktreeDirectories: Object.freeze(worktreeDirectories),
  };
}

/**
 * The exported checkout, once it is usable and once it is the retained one.
 *
 * Three things in one order, and the order is the point. The administration is
 * localized first, because until it is, a linked worktree's pointers still name
 * Workspace paths and native Git can answer nothing about it. The working
 * directory is then proven to be a real directory inside the export. And the
 * creation identity the record describes is read back out of the bytes — where
 * the checkout came from, how it names objects, that the commit it was created
 * at is present, and for a linked worktree that it is a worktree of the
 * Repository it belongs to.
 *
 * Everything here reads the host tree rather than the Workspace, so it belongs
 * outside the transaction that produced the export.
 */
export function* prepareCheckout(
  root: string,
  git: GitSession,
  selection: GitCheckoutSelection,
  exported: ExportedCheckouts,
  operation: string,
): Operation<GitCheckout> {
  const record = selection.repository.record;
  const { repositoryDirectory, directory, worktreeDirectories } = exported;

  yield* localizeAdministration(root, repositoryDirectory, worktreeDirectories, selection.subject);

  const checkout: GitCheckout = {
    git,
    directory,
    repositoryDirectory,
    workingDirectory: yield* workingDirectoryOf(directory, selection.within, operation),
    identity: selection.identity,
  };

  yield* disagreement(
    git,
    { directory, repositoryDirectory, repository: record },
    record,
    selection.worktree,
  );
  return checkout;
}

function runInCheckout(
  context: MutationContext,
  host: RepositoryHost,
  operation: string,
  selection: GitCheckoutSelection,
  perform: (checkout: GitCheckout) => Operation<Json>,
): Operation<Json> {
  const record = selection.repository.record;
  return scoped(function* () {
    const root = yield* host.useDirectory();
    const git = gitSession(host, root);

    const exported = yield* exportCheckoutFamily(context.filesystem, root, selection);
    const { repositoryDirectory, directory, worktreeDirectories } = exported;
    const checkout = yield* prepareCheckout(root, git, selection, exported, operation);

    const result = yield* perform(checkout);

    yield* canonicalizeAdministration(
      root,
      repositoryDirectory,
      worktreeDirectories,
      selection.subject,
    );
    yield* importTree(context.filesystem, root, record.checkoutPath);
    for (const worktree of selection.worktrees) {
      yield* importTree(context.filesystem, root, worktree.checkoutPath);
    }

    return result;
  });
}

/**
 * Perform one Git operation as this run's next durable effect.
 *
 * The three ways it can end are the envelope's, not the operation's. A refusal
 * becomes the effect's failed durable outcome against a Workspace root that did
 * not move; a Workspace that could not retain what Git produced fails the run;
 * and a stale-state condition or a cancellation travels on untouched.
 */
export function* performInCheckout(
  context: MutationContext,
  host: RepositoryHost,
  operation: string,
  request: GitOperationRequest,
  perform: (checkout: GitCheckout) => Operation<Json>,
): Operation<CompositionOutcome> {
  const selection = selectGitCheckout(context.metadata, operation, request);
  return yield* attempted(
    context,
    "git",
    operation,
    selection.subject,
    runInCheckout(context, host, operation, selection, perform),
  );
}

/** The same envelope, with the checkout read on either side of the work. */
export function performGitOperation<T>(
  context: MutationContext,
  host: RepositoryHost,
  operation: string,
  request: GitOperationRequest,
  perform: (checkout: GitCheckout, before: GitCheckoutState) => Operation<T>,
  describe: (
    checkout: GitCheckout,
    before: GitCheckoutState,
    after: GitCheckoutState,
    performed: T,
  ) => Json,
): Operation<CompositionOutcome> {
  return performInCheckout(context, host, operation, request, function* (checkout) {
    const before = yield* checkoutState(checkout.git, checkout.directory, operation);
    const performed = yield* perform(checkout, before);
    const after = yield* checkoutState(checkout.git, checkout.directory, operation);
    return describe(checkout, before, after, performed);
  });
}
