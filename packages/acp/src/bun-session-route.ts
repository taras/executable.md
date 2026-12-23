/**
 * The durable construction-route store on Bun.
 *
 * It takes the flush of the host that owns this machine's sessions, so there is
 * no route store without an owner and one durability for all of their records.
 */

import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import type { BunAgentSessionHost } from "@executablemd/runtime";
import { createSessionRouteStoreFromIO } from "./session-route.ts";
import type { AgentSessionRouteStore } from "./session-route.ts";

export function createBunSessionRouteStore(
  root: string,
  host: Pick<BunAgentSessionHost, "flush">,
): AgentSessionRouteStore {
  return createSessionRouteStoreFromIO(root, {
    mkdir: (path, options) => mkdir(path, options),
    writeTextFile: (path, data, options) => writeFile(path, data, options),
    readTextFile: (path) => readFile(path, "utf8"),
    flush: (path) => host.flush(path),
    link: (from, to) => link(from, to),
    remove: (path) => rm(path),
  });
}
