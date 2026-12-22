/**
 * The Git Plugin: what writing `<Repository>` in a document means.
 *
 * Installing it declares vocabulary, and does nothing else. The Repository,
 * Worktree, Git, PullRequest, IssueTracker and Issue components become ordinary
 * defaults for the command. A repository-local component of one of those names
 * is chosen ahead of them. `<Dir>` is canonical core's, so it is available with
 * or without this plugin and no repository component shadows it.
 *
 * What installing does *not* do is reach a repository. No ambient checkout is
 * discovered, no managed directory is created, no `git` runs, no credential is
 * read and no request is made. Those belong to the first operation that
 * actually needs repository state, which is why `xmd syntax` and `<Plan>` can
 * describe this vocabulary without touching a machine's repositories at all.
 */

import type { Operation } from "effection";
import { Plugin } from "@executablemd/core/api";
import type { PluginInstallRequest, PluginInstallation } from "@executablemd/core/api";
import { useCompositionComponents } from "./composition/installation.ts";

/**
 * The commands that execute a document, or describe what one could write.
 *
 * `repl` is not one of them, although it does run a document a person typed.
 * What an entry wrote down about the checkout it was standing in is that
 * command's own record, and the admission that reads it back has to be inside
 * the same contribution as the vocabulary, because canonical core applies an
 * admission within each execution's own journal read. So a host that retains
 * entry work assembles the contribution itself and adds its admission beside
 * this package's — {@link gitCompositionInstallation} is what it assembles from
 * — and the REPL host selects this plugin and adds that admission to its
 * installation.
 */
const DOCUMENT_COMMANDS: ReadonlySet<string> = new Set(["run", "plan", "syntax"]);

/** Whether this command's profile is one this vocabulary belongs to. */
export function declaresFor(request: PluginInstallRequest): boolean {
  return DOCUMENT_COMMANDS.has(request.command);
}

/**
 * This package's own vocabulary contribution, without a command in it.
 *
 * Everything a host needs from Git to carry this vocabulary. It takes no command and no entry
 * identity: a host that retains entry work adds its own admission beside this,
 * and deciding *that* is the host's question rather than this package's.
 *
 * Declarations only. Every name here is a name and a description; the provider
 * that performs what they name is attached by the host, lazily, when an
 * operation first needs repository state.
 */
export function* gitCompositionInstallation(): Operation<PluginInstallation> {
  yield* useCompositionComponents();
  return {};
}

export const gitPlugin: Plugin = Plugin({
  name: "@executablemd/git",
  *install(request: PluginInstallRequest): Operation<PluginInstallation | undefined> {
    if (!declaresFor(request)) {
      return undefined;
    }
    // Every command that carries this vocabulary carries all of it: what a name
    // means is the same wherever it is typed, and an execution that retains one
    // of these operations attaches its policy to this same body from inside its
    // own scope.
    return yield* gitCompositionInstallation();
  },
});

export default gitPlugin;
