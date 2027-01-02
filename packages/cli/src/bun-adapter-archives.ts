/** How a Bun host installs a carried ACP adapter archive and runs it, with no Node or npm. */

import type { AdapterArchives } from "@executablemd/acp/embedded-adapters";
import { devNull } from "node:os";

/**
 * `executable` is the Bun both commands start, by path.
 *
 * The installed tree has one layout whatever a person's own Bun settings choose,
 * and its files are copies: Bun can otherwise hard-link them to its shared cache,
 * where an edit to one would change what a later installation reads.
 *
 * An adapter starts in the project a conversation is about. Bun would load that
 * directory's `.env` and run the modules its `bunfig.toml` preloads, and Node
 * does neither.
 */
export function bunAdapterArchives(executable: string): AdapterArchives {
  return {
    install: [
      executable,
      "install",
      "--linker=hoisted",
      "--backend=copyfile",
      "--ignore-scripts",
      "--silent",
    ],
    launch: [executable, "--no-install", "--no-env-file", `--config=${devNull}`],
  };
}
