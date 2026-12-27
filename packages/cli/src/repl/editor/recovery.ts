import { createHash } from "node:crypto";
import { join, posix } from "node:path";
import { readTextFile } from "@effectionx/fs";
import { type Api, createApi } from "@effectionx/context-api";
import { API } from "@executablemd/runtime";
import { scoped } from "effection";
import type { Operation } from "effection";
import { z } from "zod";
import { ReplHost } from "../host.ts";

export const EDITOR_RECOVERY_FILE = "editor-unsaved.json";

const recoverySchema = z.strictObject({
  version: z.literal(1),
  path: z.string().min(1),
  text: z.string(),
  crlf: z.boolean(),
  baseSha256: z.string().regex(/^[a-f0-9]{64}$/),
  caret: z.strictObject({
    offset: z.int().nonnegative(),
    anchor: z.int().nonnegative().optional(),
    backward: z.literal(true).optional(),
  }),
});

export type EditorRecoverySnapshot = z.infer<typeof recoverySchema>;

export class EditorRecoveryError extends Error {
  override name = "EditorRecoveryError";
}

export function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function recoveryPath(workspace: string): string {
  return join(workspace, EDITOR_RECOVERY_FILE);
}

function isSafeRelativePosixPath(path: string): boolean {
  if (path.length === 0 || path.includes("\0") || path.includes("\\") || path.startsWith("/")) {
    return false;
  }
  const normalized = posix.normalize(path);
  return (
    normalized === path &&
    normalized !== "." &&
    normalized !== ".." &&
    !normalized.startsWith("../")
  );
}

/** Read and validate a persisted unsaved document snapshot from the private session workspace. */
export function* readRecovery(workspace: string): Operation<EditorRecoverySnapshot | undefined> {
  const path = recoveryPath(workspace);
  const info = yield* API.Fs.operations.lstat(path);
  if (!info.exists) {
    return undefined;
  }
  if (!info.isFile) {
    throw new EditorRecoveryError(
      "The saved unsaved-document recovery file is not a regular file.",
    );
  }
  const body = yield* readTextFile(path);
  let parsed: EditorRecoverySnapshot;
  try {
    parsed = recoverySchema.parse(JSON.parse(body));
  } catch {
    throw new EditorRecoveryError("The saved unsaved-document recovery file is unreadable.");
  }
  if (!isSafeRelativePosixPath(parsed.path)) {
    throw new EditorRecoveryError("The saved unsaved-document recovery path is invalid.");
  }
  return parsed;
}

interface EditorRecoveryReadApi {
  read(workspace: string): Operation<EditorRecoverySnapshot | undefined>;
}

/**
 * The editor's startup read of its recovery file, which the REPL program
 * answers again on Retry without setting the editor up a second time.
 */
export const EditorRecoveryRead: Api<EditorRecoveryReadApi> = createApi<EditorRecoveryReadApi>(
  "EditorRecoveryRead",
  {
    *read(workspace: string): Operation<EditorRecoverySnapshot | undefined> {
      return yield* readRecovery(workspace);
    },
  },
);

type WriteRecoveryResult = "written" | "unavailable" | "stale";

/**
 * Atomically persist an unsaved document snapshot into the private session workspace.
 *
 * Returns `"unavailable"` if the workspace directory does not exist (for example, an un-upgraded
 * legacy execution) or `"stale"` if `shouldPublish` reports the snapshot became stale before
 * publication.
 */
export function writeRecovery(
  workspace: string,
  snapshot: EditorRecoverySnapshot,
  shouldPublish?: () => boolean,
): Operation<WriteRecoveryResult> {
  return scoped(function* () {
    const dir = yield* API.Fs.operations.lstat(workspace);
    if (!dir.exists || !dir.isDirectory) {
      return "unavailable";
    }
    const target = recoveryPath(workspace);
    const temporary = `${target}.${yield* ReplHost.operations.identify()}.tmp`;
    return yield* ReplHost.operations.writePrivateFile({
      temporary,
      target,
      content: JSON.stringify(snapshot),
      ...(shouldPublish === undefined ? {} : { shouldPublish }),
    });
  });
}

/** Remove any kept unsaved document snapshot from the private session workspace. */
export function removeRecovery(workspace: string): Operation<void> {
  return ReplHost.operations.removePrivateFile(recoveryPath(workspace));
}
