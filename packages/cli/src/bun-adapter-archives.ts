/** How a Bun host installs a carried ACP adapter archive and runs it, with no Node or npm. */

import type { AdapterArchives } from "@executablemd/acp/embedded-adapters";
import { fileURLToPath } from "node:url";

/**
 * `executable` is the Bun both commands start, by path.
 *
 * The installed tree has one layout whatever a person's own Bun settings choose,
 * and its files are copies: Bun can otherwise hard-link them to its shared cache,
 * where an edit to one would change what a later installation reads.
 *
 * An adapter starts in the project a conversation is about. Bun would load that
 * directory's `.env` and run the modules its `bunfig.toml` preloads, and Node
 * does neither. Bun refuses to start when it cannot read the configuration it is
 * given, so that is a packaged file and not a null device, which each system
 * names its own way.
 */
export function bunAdapterArchives(executable: string): AdapterArchives {
  const config = fileURLToPath(new URL("./adapter.bunfig.toml", import.meta.url));
  return {
    install: [
      executable,
      "install",
      "--linker=hoisted",
      "--backend=copyfile",
      "--ignore-scripts",
      "--silent",
    ],
    launch: [executable, "--no-install", "--no-env-file", `--config=${config}`],
  };
}
