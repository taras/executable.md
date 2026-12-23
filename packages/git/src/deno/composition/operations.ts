/** The checkout a Git operation runs in, what it holds, and how the operation is named. */

import type { Operation } from "effection";
import { createHash } from "node:crypto";
import type { GitCheckoutIdentity, GitCheckoutState } from "../../composition/git-records.ts";
import { GitOperationInfrastructureError } from "../../composition/errors.ts";
import { currentBranch, headTree, indexTree, resolveCommit, type GitSession } from "./git.ts";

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
