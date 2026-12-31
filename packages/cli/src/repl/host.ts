/**
 * What the REPL needs from the process it is running in.
 *
 * Shared REPL code never asks which runtime it is on. It asks this Api, and a
 * runtime-named entrypoint — `src/deno.ts`, `src/node.ts`, `src/bun.ts`,
 * `src/compiled.ts` — installs the answers. That is the same boundary the rest
 * of the CLI keeps, and it is what lets every REPL test run under all three
 * runtimes against an injected host rather than an operator's filesystem.
 *
 * Only what `@effectionx/fs` does not already provide is here. Reading a file,
 * asking whether one exists and making a directory are ordinary operations with
 * a portable home; creating a name exclusively and appending to an open history
 * are not, so they cross here instead of being chosen inside the kernel.
 *
 * Installed at `{ at: "min" }`, because a host is an implementation rather than
 * instrumentation: the nearest installed one answers, and an outer install must
 * not shadow a nested one.
 */

import { type Api, createApi } from "@effectionx/context-api";
import { createContext, Err, type Operation, type Result } from "effection";
import { formatReopenCommand } from "./reopen-command.ts";
import type { JournalAppend } from "./record-file.ts";

/** No host installed this operation, so the REPL cannot perform it. */
export class ReplHostError extends Error {
  constructor(operation: string) {
    super(
      `the REPL has no host for ${operation}. A runtime entrypoint installs one with ` +
        'ReplHost.around({ ... }, { at: "min" }) before the command runs.',
    );
    this.name = "ReplHostError";
  }
}

/**
 * One fact a host states about itself, or an explicit unknown.
 *
 * `value` is absent when this host cannot state the fact — never a placeholder,
 * a default or an empty string. A reply is told the difference because the two
 * mean different things to the next thing it writes: a fact it has is a fact it
 * may act on, and a fact nobody has is one it must stop at rather than fill in.
 */
export interface ReplHostFact {
  readonly label: string;
  readonly value: string | undefined;
}

export interface AssetImportRequest {
  readonly workspace: string;
  readonly source: string;
  readonly destination: string;
}

export interface PrivateFileWriteRequest {
  readonly temporary: string;
  readonly target: string;
  readonly content: string;
  readonly shouldPublish?: () => boolean;
}

/**
 * Told of each record write as the host starts it.
 *
 * Until then a halted append has written nothing. From then on the bytes arrive
 * whoever is waiting, so a writer that keeps its records in step with the file
 * has to see the write end.
 *
 * Middleware that writes a record itself, in place of the host, tells of its write
 * here too. Middleware that is only suspended looks the same without it, and is
 * cancelled.
 */
export const RecordWrite = createContext<(write: Promise<void>) => void>(
  "executablemd.cli.repl.record-write",
);

export interface ReplHostApi {
  /** Refuse a project directory this process cannot read and search. */
  checkProjectAccess(directory: string): Operation<void>;
  importAsset(request: AssetImportRequest): Operation<Result<string>>;
  /** Read a regular session asset by its assets-relative path, up to maxBytes. */
  readAsset(workspace: string, path: string, maxBytes: number): Operation<Uint8Array>;
  /**
   * What this process is standing on, stated rather than detected.
   *
   * The runtime, the build and the release it belongs to are answers only the
   * entrypoint has: shared code that sniffed a global would report whichever
   * runtime it happened to recognize, and a compiled binary recognizes the one
   * it was compiled by rather than the one it is. So the facts arrive here, as
   * text that is rendered and never parsed.
   */
  environment(): Operation<readonly ReplHostFact[]>;
  command(location: string): Operation<string | undefined>;
  /**
   * An opaque, URL-safe name for one new execution.
   *
   * The host mints it because how a runtime produces an unguessable identifier
   * is the runtime's business. The kernel only requires that two executions
   * never receive the same one, and the exclusive create below is what makes a
   * collision a refusal rather than a merge.
   */
  identify(): Operation<string>;
  /**
   * Create this file, and fail if anything already holds the name.
   *
   * Exclusive rather than "create if absent": the identifier is what a location
   * names, so a name already taken is somebody else's history and quietly
   * appending to it would join two executions into one.
   */
  createExclusive(path: string, mode?: number): Operation<void>;
  /**
   * Append one record, returning only once it has reached the file.
   *
   * The return is the acknowledgement the kernel counts on: a record that has
   * not reached the file has not happened, and nothing downstream may see it.
   */
  appendRecord(path: string, record: string): Operation<void>;
  /** Append to the exact journal version this execution has acknowledged. */
  appendEntryRecord(path: string, record: string, check: JournalAppend): Operation<void>;
  /**
   * Atomically write a private 0o600 session file through an exclusively opened
   * handle, joining every started native call before cleanup.
   */
  writePrivateFile(request: PrivateFileWriteRequest): Operation<"written" | "stale">;
  /** Remove a private session file, joining any started unlink before unwinding. */
  removePrivateFile(path: string): Operation<void>;
}

export const ReplHost: Api<ReplHostApi> = createApi<ReplHostApi>("ReplHost", {
  *checkProjectAccess(_directory: string): Operation<void> {
    throw new ReplHostError("checking project directory access");
  },
  *importAsset(_request: AssetImportRequest): Operation<Result<string>> {
    return Err(new Error("This REPL host has no asset importer."));
  },
  // deno-lint-ignore require-yield
  *readAsset(): Operation<Uint8Array> {
    throw new ReplHostError("reading a session asset");
  },
  // deno-lint-ignore require-yield
  *environment(): Operation<readonly ReplHostFact[]> {
    throw new ReplHostError("describing this host");
  },
  // deno-lint-ignore require-yield
  *command(location: string): Operation<string | undefined> {
    return formatReopenCommand({ command: ["xmd"] }, location);
  },
  // deno-lint-ignore require-yield
  *identify(): Operation<string> {
    throw new ReplHostError("naming an execution");
  },
  // deno-lint-ignore require-yield
  *createExclusive(_path: string): Operation<void> {
    throw new ReplHostError("creating an execution's history");
  },
  // deno-lint-ignore require-yield
  *appendRecord(_path: string, _record: string): Operation<void> {
    throw new ReplHostError("appending to an execution's history");
  },
  // deno-lint-ignore require-yield
  *appendEntryRecord(_path: string, _record: string, _check: JournalAppend): Operation<void> {
    throw new ReplHostError("appending to a validated entry history");
  },
  // deno-lint-ignore require-yield
  *writePrivateFile(_request: PrivateFileWriteRequest): Operation<"written" | "stale"> {
    throw new ReplHostError("writing a private session file");
  },
  // deno-lint-ignore require-yield
  *removePrivateFile(_path: string): Operation<void> {
    throw new ReplHostError("removing a private session file");
  },
});
