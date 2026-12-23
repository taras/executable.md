/**
 * The durable construction-route store on Bun.
 *
 * It takes the session files the host already owns sessions through, so a host
 * that cannot own a session has nothing to build routes from either.
 */

import { link, readFile, writeFile } from "node:fs/promises";
import type { AgentSessionHostIO } from "@executablemd/runtime";
import { createSessionRouteStoreFromIO } from "./session-route.ts";
import type { AgentSessionRouteStore } from "./session-route.ts";

export function createBunSessionRouteStore(
  root: string,
  io: AgentSessionHostIO,
): AgentSessionRouteStore {
  return createSessionRouteStoreFromIO(root, {
    mkdir: io.mkdir,
    open: io.open,
    remove: io.remove,
    writeTextFile: (path, data, options) => writeFile(path, data, options),
    readTextFile: (path) => readFile(path, "utf8"),
    link: (from, to) => link(from, to),
  });
}
