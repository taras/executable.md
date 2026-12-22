/** The host directory one Git attempt exports its checkouts into. */

import { mkdtempSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rm } from "@effectionx/fs";
import { ensure, resource, until, type Operation } from "effection";

/** Acquires a directory that is removed when the calling scope ends. */
export type ScratchDirectory = () => Operation<string>;

export function useScratchDirectory(): Operation<string> {
  return resource(function* (provide) {
    // Synchronous, so nothing can suspend between creating the directory and
    // registering its removal.
    // oxlint-disable-next-line local/no-sync-filesystem
    const directory = mkdtempSync(join(tmpdir(), "xmd-workflow-git-"));
    yield* ensure(() => rm(directory, { recursive: true, force: true }));
    // Git writes the resolved path into a linked worktree's administration, and
    // the export is undone by subtracting this exact prefix from it.
    yield* provide(yield* until(realpath(directory)));
  });
}
