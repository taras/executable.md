import { z } from "zod";

import { parseBunLockText } from "./bun-workspace-lock.ts";

const LockfileSchema = z.object({
  workspaces: z.record(
    z.string(),
    z.object({
      name: z.string().optional(),
      version: z.string().optional(),
    }),
  ),
});

/** What `bun.lock` records for one workspace member. */
export interface LockedWorkspace {
  name?: string;
  version?: string;
}

/** Every workspace member `text` records, keyed by its root-relative directory. */
export function parseBunLockfile(text: string): Record<string, LockedWorkspace> {
  return LockfileSchema.parse(parseBunLockText(text)).workspaces;
}
