/**
 * What `<Git.Switch>` owns: one branch change, and the evidence it happened.
 *
 * Everything about *where* it happens belongs to the operation envelope. What is
 * here is the branch decision itself, which is one question asked in one order:
 * does the branch already exist, locally or on the repository's remote? An
 * existing branch is switched to and its base is not consulted, because a base
 * is what a branch is created from and this one was not created here. A missing
 * branch is created from the supplied base, or from where the checkout already
 * is when there is none — never from a remote asked again.
 *
 * The retained result keeps both halves of that: what the document asked for,
 * and the commit the branch actually started from. `null` in `resolvedBase` is
 * itself the evidence that the branch already existed.
 */
import { type Operation } from "effection";
import { SWITCH } from "../../composition/components/GitSwitch.ts";
import { branchExists, resolveBaseCommit, resolveCommit, switchBranch } from "./git.ts";
import { gitRefused } from "./refusals.ts";
import type { GitCheckout } from "./operations.ts";

export interface Switched {
  readonly resolvedBase: string | null;
}

export function* performSwitch(
  checkout: GitCheckout,
  branch: string,
  base: string | undefined,
): Operation<Switched> {
  // A branch whose name reads as an option would be one to Git, whatever the
  // separator after it says.
  if (branch.startsWith("-")) {
    gitRefused(SWITCH, "invalid-branch");
  }

  // Git runs at the selected checkout's root rather than where the element was
  // written: a directory inside a nested repository would otherwise be the
  // repository Git discovered.
  const { git, directory } = checkout;
  if (yield* branchExists(git, directory, branch)) {
    yield* switchBranch(git, {
      operation: SWITCH,
      checkout: directory,
      branch,
      start: undefined,
    });
    return { resolvedBase: null };
  }

  const start =
    base === undefined
      ? yield* resolveCommit(git, directory, "HEAD")
      : yield* resolveBaseCommit(git, directory, base);
  if (start === undefined) {
    gitRefused(SWITCH, "unresolved-base");
  }
  yield* switchBranch(git, {
    operation: SWITCH,
    checkout: directory,
    branch,
    start,
  });
  return { resolvedBase: start };
}
