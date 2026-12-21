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

import { scoped, type Operation, until } from "effection";
import { lstat } from "@effectionx/fs";
import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import { realpath } from "node:fs/promises";
import type { Json } from "@executablemd/durable-streams";
import type { GitCheckoutIdentity, GitCheckoutState } from "../../composition/git-records.ts";
import {
  sameRepositoryRecord,
  type RepositoryRecord,
  type WorktreeRecord,
} from "../../composition/records.ts";
import { beneath, canonicalWorkspacePath } from "../../composition/parse.ts";
import {
  GitOperationAdmissionError,
  GitOperationInfrastructureError,
} from "../../composition/errors.ts";
import type { WorkflowWorkspaceFilesystem } from "@executablemd/workflow/deno";
import type { WorkflowWorkspaceReads } from "@executablemd/workflow/deno";
import type { StoredRepository, WorkspaceMetadataReads } from "../repositories.ts";
import {
  currentBranch,
  gitSession,
  headTree,
  indexTree,
  resolveCommit,
  type GitSession,
} from "./git.ts";
import type { RepositoryHost } from "./host.ts";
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

/**
 * The digest one Git operation's durable identity is built from.
 *
 * Injective, because the values it covers include a whole retained record and a
 * document's own strings, and durable identity is what decides whether a
 * recorded result may be handed back for an invocation. Two different
 * observations that digested alike would let a replay return a transition
 * admitted for one of them to the other — without the live path, where the
 * observation is authenticated, ever running.
 *
 * So each value is length-prefixed rather than joined by a separator, and
 * absence is a marker no encoded value can produce. Any character may appear in
 * a branch, a base, a name or a path — including the ones a separator scheme
 * would reserve — and a length prefix says exactly how much of what follows
 * belongs to this value, so no arrangement of values can be read as another.
 *
 * The bytes that are hashed are the string's own code units, two at a time.
 * A JavaScript string is a sequence of UTF-16 code units and is not required to
 * be well-formed text: an unpaired surrogate is a value a document can hold and
 * a column can retain, and encoding one as UTF-8 replaces it with U+FFFD — so a
 * digest taken over UTF-8 would collapse it onto the string that already held
 * that character. Hashing the units themselves keeps the encoding injective
 * over every string, well-formed or not, and the length prefix counts the same
 * units the encoding writes.
 *
 * This is deliberately its own encoding rather than a change to
 * `fingerprintOf()`, whose digests are already part of retained Repository and
 * Worktree identity in this run's history.
 */
export function gitOperationFingerprint(values: readonly (string | null)[]): string {
  const canonical = values
    .map((value) => (value === null ? "-" : `${value.length}:${value}`))
    .join("");
  return createHash("sha256").update(codeUnits(canonical)).digest("hex").slice(0, 16);
}

/** One string's UTF-16 code units, big-endian, two bytes each. */
function codeUnits(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length * 2);
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    bytes[index * 2] = unit >> 8;
    bytes[index * 2 + 1] = unit & 0xff;
  }
  return bytes;
}

/** What a component supplies about where its operation belongs. */
export interface GitOperationRequest {
  /** The whole Repository record the component observed, to be compared. */
  readonly repository: RepositoryRecord;
  /** The logical working directory the component observed. */
  readonly workingDirectory: string;
}

/** The materialized checkout one operation runs in. */
export interface GitCheckout {
  readonly git: GitSession;
  /** The real host directory this checkout was exported to. */
  readonly directory: string;
  /** The real host directory the Repository it belongs to was exported to. */
  readonly repositoryDirectory: string;
  /**
   * The real host directory the element was written in.
   *
   * The checkout's own directory when the element was written at its root, and a
   * directory inside it otherwise. This is what an Add's pathspecs are read
   * relative to; `directory` is the repository every command acts on.
   */
  readonly workingDirectory: string;
  readonly identity: GitCheckoutIdentity;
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
 * What the checkout holds right now.
 *
 * A checkout this run retains, verified moments earlier, that cannot answer
 * where its branch, its commit or its trees are is not a condition a document
 * asked for. It is infrastructure, and publishing it as an outcome would record
 * a transition nobody can describe.
 */
export function* checkoutState(
  git: GitSession,
  directory: string,
  operation: string,
): Operation<GitCheckoutState> {
  const branch = yield* currentBranch(git, directory);
  const commit = yield* resolveCommit(git, directory, "HEAD");
  const head = yield* headTree(git, directory);
  const index = yield* indexTree(git, directory);
  if (branch === undefined || commit === undefined || head === undefined || index === undefined) {
    throw new GitOperationInfrastructureError(
      operation,
      "the checkout it ran in did not report the branch, commit and trees it holds",
    );
  }
  return Object.freeze({ branch, commit, headTree: head, indexTree: index });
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

function runInCheckout<T>(
  context: MutationContext,
  host: RepositoryHost,
  operation: string,
  selection: GitCheckoutSelection,
  perform: (checkout: GitCheckout, before: GitCheckoutState) => Operation<T>,
  describe: (
    checkout: GitCheckout,
    before: GitCheckoutState,
    after: GitCheckoutState,
    performed: T,
  ) => Json,
): Operation<Json> {
  const record = selection.repository.record;
  return scoped(function* () {
    const root = yield* host.useDirectory();
    const git = gitSession(host, root);

    const exported = yield* exportCheckoutFamily(context.filesystem, root, selection);
    const { repositoryDirectory, directory, worktreeDirectories } = exported;
    const checkout = yield* prepareCheckout(root, git, selection, exported, operation);

    const before = yield* checkoutState(git, directory, operation);
    const performed = yield* perform(checkout, before);
    const after = yield* checkoutState(git, directory, operation);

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

    return describe(checkout, before, after, performed);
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
export function* performGitOperation<T>(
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
  const selection = selectGitCheckout(context.metadata, operation, request);
  return yield* attempted(
    context,
    "git",
    operation,
    selection.subject,
    runInCheckout(context, host, operation, selection, perform, describe),
  );
}
