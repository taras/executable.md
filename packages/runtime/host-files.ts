/**
 * The host `API.Files` provider — document filesystem access in the caller's
 * own filesystem.
 *
 * This is what `xmd run` installs. A document's relative path is resolved
 * against the contextual working directory and used as an ordinary host path,
 * so a document can hand a file to a tool the caller already has. Everything
 * below is built on the low-level `API.Fs`, which is deliberate: a host that
 * already wraps `API.Fs` to observe or sandbox the engine's own file access
 * keeps seeing a document's access on the same terms.
 *
 * ## What containment means here
 *
 * File access is confined to the contextual directory, judged against the filesystem
 * as this adapter observes it. An empty path, an absolute path, and a lexical
 * `..` escape are refused without touching the filesystem at all; a symlink
 * leading out is refused once resolution can see it. Directory selection accepts
 * an absolute target only with effective absolute and write permission, checked
 * before resolution. Relative directory operands still resolve from cwd.
 *
 * That is sound **while the host pathname namespace is stable**, and every
 * guarantee here is stated on that basis. It is not a sandbox. Another process
 * can replace a directory, symlink, junction, or reparse point between the
 * moment this adapter observes a path and the moment it uses one, and nothing
 * available on the shipped runtimes closes that window without a native
 * dependency. What is contained is the document's own children — the case a
 * document controls — because resolution is deferred until after they run.
 *
 * ## Writes
 *
 * A write goes through a sibling temporary file and a rename. The rename is the
 * commit point: everything before it can fail or be cancelled with the previous
 * file untouched, and once it begins the target holds the complete old file or
 * the complete new one, never a partial write. It is a commit rather than a
 * transaction — a rename that returned is not undone by a later cancellation.
 * The temporary also closes the one hole resolution cannot: a dangling symlink
 * has nothing to resolve, and `rename` replaces the link rather than following
 * it wherever it points.
 *
 * What the rename replaces is the file's content, not who may use it, so the
 * temporary takes the permission bits of the file it is about to replace.
 * Owner, group and other read, write and execute are carried; the set-user-ID,
 * set-group-ID and sticky bits are not, because they grant more than the
 * author of the new content was given. A new file keeps whatever the host
 * creates it with. Bits that cannot be read or set fail the write before the
 * commit point. Windows has no such bits, and a write there leaves them alone.
 *
 * ## Deletions
 *
 * A deletion is the mirror image of a write in the one place that matters: the
 * final path segment is deliberately *not* resolved. A write follows an
 * internal link to the file it names, because replacing the link would be the
 * surprising outcome; a deletion removes the link itself, because following it
 * would remove something the document never named — possibly outside the
 * working directory entirely. So resolution stops at the parent prefix, which
 * still catches a directory link leading out, and the authored last segment is
 * put back onto it unresolved.
 *
 * What is then removed is decided by an explicit `lstat` rather than by the
 * platform. A directory is refused whether or not it is empty, and every
 * runtime this ships to reports a nonrecursive removal of one differently.
 * Absence is success on both sides of that classification: a path that already
 * names nothing was already what the document asked for. The removal is the
 * single commit point, and nothing is acquired around it, so cancellation
 * before it changes nothing and there is no cleanup to fail.
 *
 * ## Permission
 *
 * Every operation that touches the filesystem asks `Permissions` first, and
 * asks it here rather than in `useHostFiles`'s forwarding middleware, so a
 * caller holding this handler directly is under the same restriction as a
 * document reaching it through the Api.
 *
 * Where the question goes is as load-bearing as the answer. It stands after
 * the pure lexical check — a path that was never admissible is not a thing to
 * ask permission for — and before the first I/O of any kind, which for most
 * operations means before resolution: `realpath` and `stat` are already reads
 * of the caller's filesystem, and a refusal that had resolved the path first
 * would have read what it was about to refuse. So a denied operation leaves no
 * trace at all: nothing resolved, nothing stat'ed, nothing traversed, nothing
 * created, and a target reported unchanged.
 *
 * The class asked for is the one the *request* belongs to, not the one the
 * filesystem turns out to need. Ensuring a directory that already exists and
 * deleting a path that names nothing are both `write`, because deciding
 * otherwise would mean probing the filesystem to find out which question to
 * ask — which is the read a refusal is supposed to prevent.
 *
 * ## What crosses the boundary
 *
 * Nothing from a caught platform error. An errno code *selects* a
 * `FilesReason`, and the reason is all the consumer receives — no message, no
 * code, no resolved path, no temporary path, and no symlink target. A platform
 * error names the path it failed on, and for a write that path can be a
 * temporary the document never chose.
 */

import { ensure, Err, lift, Ok, resource, scoped, until } from "effection";
import type { Operation, Result } from "effection";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import {
  chmod,
  constants,
  copyFile as nativeCopyFile,
  readFile,
  realpath,
  rmdir,
} from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import process from "node:process";
import { Stdio } from "@effectionx/process";
import { FsApi, rm } from "@effectionx/fs";
import { API } from "./apis.ts";
import { fileWriteFailure, fileWriteSuccess, filesFailure, FilesInvariantError } from "./files.ts";
import { installTextTransformProvider } from "./files.ts";
import { routeHostCopy } from "./files-host.ts";
import { Permissions } from "./permissions.ts";
import type {
  FileCopyInput,
  FilePathInput,
  FileReadInput,
  FilesHandler,
  FilesOperation,
  FilesPhase,
  FilesReason,
  FileWriteInput,
  FileWritePhase,
  FileWriteSuccess,
  GlobInput,
} from "./files.ts";

/**
 * A private step a host operation is about to take.
 *
 * Test-only. Production entrypoints install the adapter without one, so this is
 * neither global state nor a capability: an observer can watch, and the point of
 * watching is to replace part of the tree between an observation and the call
 * that follows it, which is how the stable-namespace limitation is made
 * observable rather than merely stated.
 */
export interface HostFilesEvent {
  readonly operation: "copy" | "read" | "write" | "delete" | "ensure-directory" | "glob";
  readonly phase: "target" | "access" | "parents" | "temporary" | "commit" | "cleanup" | "read-dir";
}

/** Synchronous, so nothing can run between the observation and the call it precedes. */
export type HostFilesObserver = (event: HostFilesEvent) => void;

export interface HostFilesOptions {
  readonly observe?: HostFilesObserver;
  /** Test boundary for the native copy and its settlement. */
  readonly nativeCopy?: typeof nativeCopyFile;
  readonly access?: HostFilesAccess;
  /** Exclude Git metadata from text reads, including through aliases. */
  readonly excludeGitMetadata?: boolean;
  /**
   * The directory temporary directories are minted under, defaulting to the
   * host's temporary root. The host's root is shared by every process on the
   * machine, so a caller that censuses the minted namespace — a lifetime test
   * proving nothing survives a cancellation — points this at a directory it
   * owns, where the only entries are the ones this provider created.
   */
  readonly temporaryRoot?: string;
}

/** Canonical roots captured by the host before document work. */
export interface HostFilesAccess {
  readonly project: string;
  readonly private: string;
  readonly assets: string;
  readonly components: string;
}

export function* captureHostFilesAccess(input: HostFilesAccess): Operation<HostFilesAccess> {
  const project = yield* resolveExisting(resolve(input.project));
  const privateRoot = yield* resolveExisting(resolve(input.private));
  const assets = yield* resolveExisting(resolve(input.assets));
  const components = yield* resolveExisting(resolve(input.components));
  if (
    assets !== join(privateRoot, relative(input.private, input.assets)) ||
    components !== join(privateRoot, relative(input.private, input.components))
  ) {
    throw new Error("Session assets or components resolve outside their session subtree.");
  }
  return Object.freeze({ project, private: privateRoot, assets, components });
}

function permits(access: HostFilesAccess, path: string, write: boolean): boolean {
  if (within(access.assets, path)) {
    return !write;
  }
  if (within(access.components, path)) {
    return true;
  }
  return within(access.project, path) && !within(access.private, path);
}

function isGitMetadata(path: string): boolean {
  return /(^|[\\/])\.git($|[\\/])/.test(path);
}

/** Check a live request after restoration, before coverage discovery. */
export function* hostFileAccessReason(
  access: HostFilesAccess | undefined,
  operation: "read" | "write" | "delete" | "ensure-directory" | "glob",
  input: FilePathInput,
): Operation<FilesReason | undefined> {
  if (access === undefined) {
    return undefined;
  }
  if (operation !== "ensure-directory") {
    const lexical = inadmissible(input);
    if (lexical !== undefined) {
      return lexical;
    }
  }
  const write = operation !== "read" && operation !== "glob";
  if (
    !(yield* Permissions.operations.files(write ? "write" : "read")) ||
    (operation === "ensure-directory" &&
      isAbsolute(input.path) &&
      !(yield* Permissions.operations.files("absolute")))
  ) {
    return "permission-denied";
  }
  const resolved =
    operation === "delete"
      ? yield* entryDestination(input)
      : operation === "ensure-directory"
        ? yield* directoryDestination(input)
        : yield* destination(input);
  if ("reason" in resolved) {
    return resolved.reason;
  }
  return permits(access, resolved.path, write) ? undefined : "resolved-escape";
}

/**
 * The errno codes this adapter recognizes, and the reason each selects.
 *
 * A `Map` rather than an object literal, because a lookup on one answers for
 * inherited keys — `codes["toString"]` would hand back a function — and the code
 * is chosen by whatever implements `API.Fs`.
 */
const REASON_BY_CODE: ReadonlyMap<string, FilesReason> = new Map<string, FilesReason>([
  ["ENOENT", "missing"],
  ["ENOTDIR", "not-directory"],
  ["EISDIR", "directory"],
  ["ENOTEMPTY", "directory-not-empty"],
  ["EACCES", "permission-denied"],
  ["EPERM", "permission-denied"],
  ["EROFS", "read-only"],
  ["ELOOP", "too-many-symlinks"],
  ["ENAMETOOLONG", "path-too-long"],
  ["ENOSPC", "no-space"],
  ["EDQUOT", "quota-exhausted"],
  ["EXDEV", "cross-device"],
  ["EBUSY", "busy"],
  ["EMFILE", "too-many-open-files"],
]);

/**
 * The `errno` string a failed call carries, when it carries one.
 *
 * Read rather than asserted: `catch` gives back `unknown`, and what arrives
 * there is only conventionally an `ErrnoException`.
 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const { code } = error;
  return typeof code === "string" ? code : undefined;
}

/** The reason a caught platform error selects, defaulting to the generic one. */
function reasonOf(error: unknown): FilesReason {
  const code = errorCode(error);
  if (code === undefined) {
    return "operation-failed";
  }
  return REASON_BY_CODE.get(code) ?? "operation-failed";
}

/**
 * Why an authored path is inadmissible, decided from arithmetic alone.
 *
 * `resolve` normalizes `..` lexically, so this holds against the contextual
 * directory as given — canonicalizing it belongs to resolution and would only
 * move the same comparison onto a different pair of strings.
 */
function inadmissible(input: FilePathInput): FilesReason | undefined {
  if (input.path.length === 0) {
    return "empty-path";
  }
  if (isAbsolute(input.path)) {
    return "absolute-path";
  }
  if (!within(input.cwd, resolve(input.cwd, input.path))) {
    return "lexical-escape";
  }
  return undefined;
}

/**
 * Whether `path` names `base` or something inside it.
 *
 * The directory itself is contained — `.` is not an escape. That it is a
 * directory is a question about the target, which the target check answers.
 *
 * Only a complete `..` segment leaves. A name that merely starts with two dots
 * — `..notes.md` — is an ordinary file inside, and a prefix test would refuse it.
 */
function within(base: string, path: string): boolean {
  const rel = relative(base, path);
  if (isAbsolute(rel)) {
    return false;
  }
  if (rel.length === 0) {
    return true;
  }
  return rel !== ".." && !rel.startsWith(`..${sep}`);
}

/**
 * `path` with every symlink in its existing prefix resolved.
 *
 * `realpath` needs the whole path to exist, and a write commonly names one that
 * does not yet, so the walk gives up one trailing segment at a time until
 * something answers and then puts the segments back. The working directory
 * always exists, so the loop terminates there at the latest.
 */
function* resolveExisting(path: string): Operation<string> {
  const trailing: string[] = [];
  let current = path;

  while (true) {
    const resolved = yield* API.Fs.operations.realpath(current);
    if (resolved !== undefined) {
      return trailing.length === 0 ? resolved : join(resolved, ...trailing);
    }
    const parent = dirname(current);
    if (parent === current) {
      return join(current, ...trailing);
    }
    trailing.unshift(basename(current));
    current = parent;
  }
}

/** What resolution produced, or why it could not. */
type Destination = { readonly path: string } | { readonly reason: FilesReason };

/**
 * The path as the filesystem currently has it.
 *
 * Resolves the part of the path that is already on disk — the file itself when
 * it is there, the deepest existing ancestor when it is not — and re-checks the
 * result, which is what catches a symlink pointing out. What comes back is that
 * resolved path, so an internal symlink is followed to the file it names rather
 * than replaced.
 *
 * Both sides of the comparison are canonical, so a working directory reached
 * through a symlink — macOS's `/var` against `/private/var` — does not read as
 * an escape.
 */
function* destination(input: FilePathInput): Operation<Destination> {
  try {
    const base = (yield* API.Fs.operations.realpath(input.cwd)) ?? input.cwd;
    const path = yield* resolveExisting(resolve(input.cwd, input.path));
    if (!within(base, path)) {
      return { reason: "resolved-escape" };
    }
    return { path };
  } catch (error) {
    return { reason: reasonOf(error) };
  }
}

/**
 * The path whose final directory entry a removal or copy addresses.
 *
 * A final symbolic link is the entry the document named. Only the parent
 * prefix is resolved, and the authored
 * last segment is put back onto it unresolved. Resolving the parent is what
 * still catches a directory link leading out; leaving the last segment is what
 * keeps a link a link.
 *
 * The working directory names itself — `.`, or anything that normalizes onto it
 * — and that case cannot go through the parent at all: the parent of `cwd` is
 * outside `cwd`, so the same comparison would report the working directory as
 * an escape. It is classified directly instead, and target classification then
 * refuses it for what it is.
 */
function* entryDestination(input: FilePathInput): Operation<Destination> {
  try {
    const base = (yield* API.Fs.operations.realpath(input.cwd)) ?? input.cwd;
    const named = resolve(input.cwd, input.path);
    if (named === resolve(input.cwd)) {
      return { path: base };
    }
    const parent = yield* resolveExisting(dirname(named));
    const path = join(parent, basename(named));
    if (!within(base, path)) {
      return { reason: "resolved-escape" };
    }
    return { path };
  } catch (error) {
    return { reason: reasonOf(error) };
  }
}

/**
 * The directory a `<Dir>` names, which is the one target that may be absolute.
 *
 * Every other operation here refuses an absolute path outright, because a
 * document that writes one is naming a place outside the work it was given.
 * `<Dir>` is the established exception: an absolute `path` has always been used
 * as written, and this operation exists to serve that component. So an absolute
 * target is taken as it stands and is not measured against the working
 * directory — there is no base it was ever relative to.
 *
 * A relative target keeps the ordinary rules: resolved against `cwd`, with both
 * sides canonical, so a working directory reached through a symlink is not read
 * as an escape and a `..` that genuinely leaves still is.
 *
 * The final segment is resolved along with the rest. A directory that already
 * exists behind a symlink is the directory it points at, and entering it is
 * what the document asked for.
 */
function* directoryDestination(input: FilePathInput): Operation<Destination> {
  try {
    if (isAbsolute(input.path)) {
      return { path: yield* resolveExisting(input.path) };
    }
    if (!within(input.cwd, resolve(input.cwd, input.path))) {
      return { reason: "lexical-escape" };
    }
    const base = (yield* API.Fs.operations.realpath(input.cwd)) ?? input.cwd;
    const path = yield* resolveExisting(resolve(input.cwd, input.path));
    if (!within(base, path)) {
      return { reason: "resolved-escape" };
    }
    return { path };
  } catch (error) {
    return { reason: reasonOf(error) };
  }
}

/**
 * Who may read, write and execute the file at `path`, or `undefined` where
 * there is no file or the platform has no such bits.
 */
function* permissionBits(path: string): Operation<number | undefined> {
  if (process.platform === "win32") {
    return undefined;
  }
  try {
    return (yield* FsApi.operations.stat(path)).mode & 0o777;
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/**
 * Give `temporary` the permission bits of the file it is about to replace.
 *
 * Only where they differ: a mounted filesystem that keeps no bits per file
 * reports the same ones for all of them, and may refuse to set any.
 */
function* carryPermissions(target: string, temporary: string): Operation<void> {
  const bits = yield* permissionBits(target);
  if (bits === undefined) {
    return;
  }
  const current = yield* permissionBits(temporary);
  if (current !== undefined && current !== bits) {
    yield* until(chmod(temporary, bits));
  }
}

function nonWriteFailure<T>(
  operation: FilesOperation,
  phase: FilesPhase,
  reason: FilesReason,
): Result<T> {
  return Err(filesFailure({ operation, phase, reason }));
}

function writeFailure(input: {
  phase: FileWritePhase;
  reason?: FilesReason;
  cleanup?: FilesReason;
}): Result<FileWriteSuccess> {
  return Err(fileWriteFailure(input));
}

function notify(observe: HostFilesObserver | undefined, event: HostFilesEvent): void {
  observe?.(event);
}

/** Code point order: what a document branches on must not depend on a locale. */
function byCodePoint(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

/**
 * Build a host provider.
 *
 * Exported so a test can drive one operation directly; entrypoints install it
 * with {@link useHostFiles}.
 */
export function hostFilesHandler(options: HostFilesOptions = {}): FilesHandler {
  options = Object.freeze({
    ...options,
    ...(options.access === undefined ? {} : { access: Object.freeze({ ...options.access }) }),
  });
  const observe = options.observe;

  function* checkFilePath(input: FilePathInput): Operation<Result<void>> {
    const reason = inadmissible(input);
    if (reason !== undefined) {
      return nonWriteFailure("check-file-path", "lexical", reason);
    }
    return Ok(undefined);
  }

  function* readTextFile(input: FileReadInput): Operation<Result<string>> {
    const { transform } = input;
    const lexical = inadmissible(input);
    if (lexical !== undefined) {
      return nonWriteFailure("read", "lexical", lexical);
    }

    if ((options.excludeGitMetadata || input.excludeGitMetadata) && isGitMetadata(input.path)) {
      return nonWriteFailure("read", "lexical", "permission-denied");
    }
    if (!(yield* Permissions.operations.files("read"))) {
      return nonWriteFailure("read", "resolution", "permission-denied");
    }

    const target = yield* destination(input);
    if ("reason" in target) {
      return nonWriteFailure("read", "resolution", target.reason);
    }

    if (options.access !== undefined && !permits(options.access, target.path, false)) {
      return nonWriteFailure("read", "resolution", "resolved-escape");
    }

    if (
      (options.excludeGitMetadata || input.excludeGitMetadata) &&
      (isGitMetadata(target.path) ||
        (options.access !== undefined && within(options.access.private, target.path)))
    ) {
      return nonWriteFailure("read", "resolution", "permission-denied");
    }

    notify(observe, { operation: "read", phase: "target" });
    try {
      const info = yield* API.Fs.operations.stat(target.path);
      if (!info.exists) {
        return nonWriteFailure("read", "target", "missing");
      }
      if (info.isDirectory) {
        return nonWriteFailure("read", "target", "directory");
      }
      if (!info.isFile) {
        return nonWriteFailure("read", "target", "special-file");
      }
    } catch (error) {
      return nonWriteFailure("read", "target", reasonOf(error));
    }

    notify(observe, { operation: "read", phase: "access" });
    let text: string;
    try {
      text = yield* API.Fs.operations.readTextFile(target.path);
    } catch (error) {
      return nonWriteFailure("read", "access", reasonOf(error));
    }
    return transform === undefined ? Ok(text) : yield* transform(text);
  }

  /**
   * Replace the target with exactly `content`.
   *
   * Admission is repeated here from the authored path and contextual directory
   * rather than carried over from `checkFilePath`. The check answers whether
   * children may expand; a child can change what a path means, and a
   * destination resolved before they ran would not be the one this write lands
   * on.
   *
   * Removal of the temporary is registered before it is written rather than
   * after. The write is where an interruption is most likely to land, and a
   * cleanup installed on the far side of it would not run for the one failure it
   * exists to handle. `remove` is forced, so registering it for a file that was
   * never created — or one the rename has already consumed — is a no-op.
   *
   * Both halves are collected rather than thrown. A destructor that threw would
   * replace the failure it is unwinding, and a write's own failure must not hide
   * the fact that a temporary was left behind.
   */
  function* writeTextFile(input: FileWriteInput): Operation<Result<FileWriteSuccess>> {
    const lexical = inadmissible(input);
    if (lexical !== undefined) {
      return writeFailure({ phase: "lexical", reason: lexical });
    }

    if (
      !(yield* Permissions.operations.files("write")) ||
      (input.expectedContent !== undefined && !(yield* Permissions.operations.files("read")))
    ) {
      return writeFailure({ phase: "resolution", reason: "permission-denied" });
    }

    const target = yield* destination(input);
    if ("reason" in target) {
      return writeFailure({ phase: "resolution", reason: target.reason });
    }

    if (options.access !== undefined && !permits(options.access, target.path, true)) {
      return writeFailure({ phase: "resolution", reason: "resolved-escape" });
    }

    notify(observe, { operation: "write", phase: "target" });
    try {
      const info = yield* API.Fs.operations.stat(target.path);
      if (info.exists && !info.isFile) {
        return writeFailure({
          phase: "target",
          reason: info.isDirectory ? "directory" : "special-file",
        });
      }
    } catch (error) {
      return writeFailure({ phase: "target", reason: reasonOf(error) });
    }

    if (input.expectedContent !== undefined) {
      try {
        const current = yield* API.Fs.operations.readTextFile(target.path);
        if (current !== input.expectedContent) {
          return writeFailure({ phase: "target", reason: "changed-content" });
        }
        // A decoded replacement character may stand for invalid UTF-8 bytes.
        if (current.includes("\uFFFD")) {
          const bytes = yield* until(readFile(target.path));
          if (!bytes.equals(new TextEncoder().encode(current))) {
            return writeFailure({ phase: "target", reason: "changed-content" });
          }
        }
      } catch (error) {
        return writeFailure({ phase: "target", reason: reasonOf(error) });
      }
    }

    notify(observe, { operation: "write", phase: "parents" });
    try {
      yield* API.Fs.operations.ensureDir(dirname(target.path));
    } catch (error) {
      return writeFailure({ phase: "parents", reason: reasonOf(error) });
    }

    let failed: FilesReason | undefined;
    let cleanup: FilesReason | undefined;
    // Which step the write reached, which is what decides what may be said
    // about the target: everything before the rename leaves the previous file
    // in place, and a rename that threw may have run or not.
    let step: FileWritePhase = "temporary";
    // Whether the write reached its own end. Cleanup runs on every exit, and
    // the two exits need different answers: one has a Result to compose with
    // and the other does not.
    let settled = false;

    yield* scoped(function* () {
      const temporary = `${target.path}.xmd-${randomUUID().slice(0, 8)}.tmp`;
      yield* ensure(function* () {
        notify(observe, { operation: "write", phase: "cleanup" });
        try {
          yield* API.Fs.operations.remove(temporary, { force: true });
        } catch (error) {
          if (settled) {
            cleanup = reasonOf(error);
            return;
          }
          // Cancellation is unwinding, so there is no outcome to report this
          // beside — and manufacturing one would turn a halt into a write
          // result. It leaves the scope as an infrastructure failure instead,
          // carrying neither the platform's error nor the generated temporary's
          // name, and the engine's fatal discovery finds it there.
          throw new FilesInvariantError("teardown");
        }
      });
      try {
        notify(observe, { operation: "write", phase: "temporary" });
        yield* API.Fs.operations.writeTextFile(temporary, input.content);
        yield* carryPermissions(target.path, temporary);
        step = "commit";
        notify(observe, { operation: "write", phase: "commit" });
        yield* API.Fs.operations.rename(temporary, target.path);
      } catch (error) {
        failed = reasonOf(error);
      }
      settled = true;
    });

    if (failed !== undefined) {
      return writeFailure({ phase: step, reason: failed, cleanup });
    }
    if (cleanup !== undefined) {
      return writeFailure({ phase: "cleanup", cleanup });
    }
    return Ok(fileWriteSuccess("host-committed"));
  }

  function* copyFile(input: FileCopyInput): Operation<Result<void>> {
    const source = { cwd: input.cwd, path: input.source };
    const target = { cwd: input.cwd, path: input.destination };
    const lexical = inadmissible(source) ?? inadmissible(target);
    if (lexical !== undefined) {
      return nonWriteFailure("copy", "lexical", lexical);
    }
    if (
      !(yield* Permissions.operations.files("read")) ||
      !(yield* Permissions.operations.files("write"))
    ) {
      return nonWriteFailure("copy", "resolution", "permission-denied");
    }

    const from = yield* destination(source);
    if ("reason" in from) {
      return nonWriteFailure("copy", "resolution", from.reason);
    }
    const to = yield* entryDestination(target);
    if ("reason" in to) {
      return nonWriteFailure("copy", "resolution", to.reason);
    }
    if (
      options.access !== undefined &&
      (!permits(options.access, from.path, false) || !permits(options.access, to.path, true))
    ) {
      return nonWriteFailure("copy", "resolution", "resolved-escape");
    }

    yield* routeHostCopy(from.path, to.path);
    notify(observe, { operation: "copy", phase: "target" });
    try {
      const info = yield* API.Fs.operations.stat(from.path);
      if (!info.exists) {
        return nonWriteFailure("copy", "target", "missing");
      }
      if (!info.isFile) {
        return nonWriteFailure("copy", "target", info.isDirectory ? "directory" : "special-file");
      }
      const parent = yield* API.Fs.operations.stat(dirname(to.path));
      if (!parent.exists || !parent.isDirectory) {
        return nonWriteFailure("copy", "target", parent.exists ? "not-directory" : "missing");
      }
      // Some runtimes follow a dangling final link even with COPYFILE_EXCL.
      if ((yield* API.Fs.operations.lstat(to.path)).exists) {
        return nonWriteFailure("copy", "target", "occupied");
      }
    } catch (error) {
      return nonWriteFailure("copy", "target", reasonOf(error));
    }

    notify(observe, { operation: "copy", phase: "access" });
    try {
      yield* scoped(function* () {
        let pending: Promise<void> | undefined;
        yield* ensure(function* () {
          if (pending !== undefined) {
            yield* until(pending);
          }
        });
        const operation = options.nativeCopy ?? nativeCopyFile;
        const copy = operation(from.path, to.path, constants.COPYFILE_EXCL);
        pending = copy.then(
          () => undefined,
          () => undefined,
        );
        yield* until(copy);
      });
      return Ok(undefined);
    } catch (error) {
      return nonWriteFailure(
        "copy",
        "access",
        errorCode(error) === "EEXIST" ? "occupied" : reasonOf(error),
      );
    }
  }

  /**
   * Remove one regular file or one final symbolic link.
   *
   * Classification comes first and it is `lstat`, so what is judged is the
   * entry the document named rather than whatever it leads to. A directory is
   * refused whether or not it is empty: `<File.Delete>` names one file, and the
   * platforms disagree about what removing an empty directory nonrecursively
   * even reports — one answers `EISDIR`, another `EFAULT`. Deciding it here is
   * what makes that disagreement invisible.
   *
   * Absence is success, in both places it can appear. A path that already names
   * nothing was already what the document asked for, and a path that stops
   * existing between the classification and the removal is the same answer
   * arrived at by a different route — the removal is this operation's single
   * commit point, and it has no earlier state to restore.
   */
  function* deleteFile(input: FilePathInput): Operation<Result<void>> {
    const lexical = inadmissible(input);
    if (lexical !== undefined) {
      return nonWriteFailure("delete", "lexical", lexical);
    }

    if (!(yield* Permissions.operations.files("write"))) {
      return nonWriteFailure("delete", "resolution", "permission-denied");
    }

    const target = yield* entryDestination(input);
    if ("reason" in target) {
      return nonWriteFailure("delete", "resolution", target.reason);
    }

    if (options.access !== undefined && !permits(options.access, target.path, true)) {
      return nonWriteFailure("delete", "resolution", "resolved-escape");
    }

    notify(observe, { operation: "delete", phase: "target" });
    let wasSymbolicLink = false;
    try {
      const info = yield* API.Fs.operations.lstat(target.path);
      if (!info.exists) {
        return Ok(undefined);
      }
      if (info.isDirectory) {
        return nonWriteFailure("delete", "target", "directory");
      }
      if (!info.isFile && !info.isSymbolicLink) {
        return nonWriteFailure("delete", "target", "special-file");
      }
      wasSymbolicLink = info.isSymbolicLink;
    } catch (error) {
      return nonWriteFailure("delete", "target", reasonOf(error));
    }

    notify(observe, { operation: "delete", phase: "access" });
    try {
      yield* API.Fs.operations.remove(target.path, { recursive: false });
    } catch (error) {
      const reason = reasonOf(error);
      if (reason === "missing") {
        return Ok(undefined);
      }
      // Windows removes a symbolic link to a directory with RemoveDirectory,
      // and not every runtime's `rm` falls back to it. The entry was classified
      // a link above, so removing it as a directory still removes only the
      // link. A fallback that fails leaves the original refusal in force.
      if (wasSymbolicLink) {
        try {
          yield* until(rmdir(target.path));
          return Ok(undefined);
        } catch {
          return nonWriteFailure("delete", "access", reason);
        }
      }
      return nonWriteFailure("delete", "access", reason);
    }
    return Ok(undefined);
  }

  /**
   * Make the named path a directory, creating what is missing.
   *
   * Three answers, and the order between them is the contract. An existing
   * directory is success without touching it: nothing is replaced, cleared or
   * written, because the document asked for the directory to exist and it does.
   * An existing entry that is not a directory is a refusal — a file where a
   * directory was asked for is a mistake to report, never a thing to remove.
   * Anything else is created, recursively, along with every missing parent.
   *
   * The target is classified before creation is attempted so the refusal for a
   * non-directory target is decided here rather than left to whatever the
   * platform's `mkdir -p` happens to say. An intermediate non-directory is the
   * platform's to report, and `ENOTDIR` already carries it into the shared
   * vocabulary — so both refusals arrive as `not-directory` and neither carries
   * a host path or a platform message.
   *
   * Absolute effective operands require absolute permission as well as write;
   * neither mount mapping nor cwd placement grants it. File/Delete/Glob keep
   * their relative grammar.
   *
   * Creation is direct and persists. There is no rollback and no teardown
   * removal: a later failure of the content that runs inside this directory
   * says nothing about whether the directory should exist.
   */
  function* ensureDirectory(input: FilePathInput): Operation<Result<void>> {
    if (input.path.length === 0) {
      return nonWriteFailure("ensure-directory", "lexical", "empty-path");
    }

    if (!(yield* Permissions.operations.files("write"))) {
      return nonWriteFailure("ensure-directory", "resolution", "permission-denied");
    }
    if (isAbsolute(input.path) && !(yield* Permissions.operations.files("absolute"))) {
      return nonWriteFailure("ensure-directory", "resolution", "permission-denied");
    }

    const target = yield* directoryDestination(input);
    if ("reason" in target) {
      return nonWriteFailure("ensure-directory", "resolution", target.reason);
    }

    if (options.access !== undefined && !permits(options.access, target.path, true)) {
      return nonWriteFailure("ensure-directory", "resolution", "resolved-escape");
    }

    notify(observe, { operation: "ensure-directory", phase: "target" });
    try {
      const info = yield* API.Fs.operations.stat(target.path);
      if (info.exists && !info.isDirectory) {
        return nonWriteFailure("ensure-directory", "target", "not-directory");
      }
      if (info.exists) {
        return Ok(undefined);
      }
    } catch (error) {
      return nonWriteFailure("ensure-directory", "target", reasonOf(error));
    }

    notify(observe, { operation: "ensure-directory", phase: "access" });
    try {
      yield* API.Fs.operations.ensureDir(target.path);
    } catch (error) {
      return nonWriteFailure("ensure-directory", "access", reasonOf(error));
    }
    return Ok(undefined);
  }

  function* git(
    cwd: string,
    args: string[],
  ): Operation<{ exitCode: number; stdout: string; stderr: string }> {
    return yield* scoped(function* () {
      const decoder = new TextDecoder();
      let stdout = "";
      let stderr = "";
      const errors = new TextDecoder();
      yield* Stdio.around({
        stdout: lift(([bytes]) => {
          stdout += decoder.decode(bytes, { stream: true });
        }),
        stderr: lift(([bytes]) => {
          if (stderr.length < 512) {
            stderr += errors.decode(bytes.subarray(0, 512 - stderr.length), { stream: true });
          }
        }),
      });
      const inherited = Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      );
      const result = yield* API.Process.operations.exec({
        command: ["git", "-c", "core.fsmonitor=false", ...args],
        cwd,
        env: { ...inherited, LC_ALL: "C" },
        retain: false,
      });
      return {
        exitCode: result.exitCode,
        stdout: stdout + decoder.decode(),
        stderr: stderr + errors.decode(),
      };
    });
  }

  function* gitCandidates(cwd: string): Operation<Result<string[]> | undefined> {
    let worktree;
    try {
      worktree = yield* git(cwd, ["rev-parse", "--is-inside-work-tree"]);
    } catch {
      return nonWriteFailure("glob", "traversal", "operation-failed");
    }
    const outsideRepository =
      /^fatal: not a git repository \(or any of the parent directories\): \.git\s*$/.test(
        worktree.stderr,
      ) ||
      /^fatal: not a git repository \(or any parent up to mount point [^\r\n]+\)\r?\nStopping at filesystem boundary \(GIT_DISCOVERY_ACROSS_FILESYSTEM not set\)\.\s*$/.test(
        worktree.stderr,
      );
    if (
      (worktree.exitCode === 0 && worktree.stdout.trim() === "false") ||
      (worktree.exitCode === 128 && outsideRepository)
    ) {
      return undefined;
    }
    if (worktree.exitCode !== 0 || worktree.stdout.trim() !== "true") {
      return nonWriteFailure("glob", "traversal", "operation-failed");
    }
    try {
      const listed = yield* git(cwd, [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ".",
      ]);
      if (listed.exitCode !== 0) {
        return nonWriteFailure("glob", "traversal", "operation-failed");
      }
      return Ok(
        [
          ...new Set(
            listed.stdout.split("\0").filter((path) => {
              const target = resolve(cwd, path);
              return (
                path.length > 0 &&
                !isAbsolute(path) &&
                within(cwd, target) &&
                !isGitMetadata(path) &&
                (options.access === undefined || !within(options.access.private, target))
              );
            }),
          ),
        ].sort(byCodePoint),
      );
    } catch {
      return nonWriteFailure("glob", "traversal", "operation-failed");
    }
  }

  /**
   * The regular files under `cwd` that `include` selects and `exclude` does not.
   *
   * Traversal is `API.Fs`'s: it reports directories and symbolic links too, and
   * never follows one, which is what keeps the walk inside `cwd` and free of
   * cycles. What this adds is the document-facing shape — regular files only,
   * deduplicated, and sorted, so a document that branches on a listing branches
   * the same way on every host.
   */
  function* globFiles(input: GlobInput): Operation<Result<string[]>> {
    // `target` rather than `resolution`: a glob resolves no authored path, and
    // the first filesystem it touches is this stat of the directory it would
    // walk.
    if (!(yield* Permissions.operations.files("read"))) {
      return nonWriteFailure("glob", "target", "permission-denied");
    }

    if (
      [...input.include, ...(input.exclude ?? [])].some(
        (pattern) =>
          pattern.length === 0 ||
          pattern.startsWith("/") ||
          /^[a-zA-Z]:/.test(pattern) ||
          pattern === ".." ||
          pattern.startsWith("../"),
      )
    ) {
      return nonWriteFailure("glob", "pattern", "invalid-pattern");
    }
    if (options.access !== undefined) {
      const reason = yield* hostFileAccessReason(options.access, "glob", {
        cwd: input.cwd,
        path: ".",
      });
      if (reason !== undefined) {
        return nonWriteFailure("glob", "resolution", reason);
      }
    }
    try {
      const info = yield* API.Fs.operations.stat(input.cwd);
      if (!info.exists) {
        return nonWriteFailure("glob", "target", "missing");
      }
      if (!info.isDirectory) {
        return nonWriteFailure("glob", "target", "not-directory");
      }
    } catch (error) {
      return nonWriteFailure("glob", "target", reasonOf(error));
    }

    if (input.projectSearch) {
      const git = yield* gitCandidates(input.cwd);
      if (git !== undefined) {
        return git;
      }
    }

    try {
      const matched = yield* traverse(input, observe, options.access);
      const files = matched.filter((entry) => entry.isFile).map((entry) => entry.path);
      return Ok([...new Set(files)].sort(byCodePoint));
    } catch (error) {
      // The Api compiles patterns as it starts, so an unusable one — an
      // unterminated character class — arrives as a `SyntaxError` from `RegExp`
      // rather than as an errno. It is the one failure here a document can fix
      // by editing what it wrote.
      if (error instanceof SyntaxError) {
        return nonWriteFailure("glob", "pattern", "invalid-pattern");
      }
      return nonWriteFailure("glob", "traversal", reasonOf(error));
    }
  }

  /**
   * A directory this call created, named by its canonical path.
   *
   * Synchronous `mkdtemp` creates a fresh directory without a cancellation gap
   * before cleanup registration; an uncancellable asynchronous creation could
   * finish after its owner halted. The path is canonicalized after cleanup is
   * registered so macOS's symlinked temporary root and a subprocess's `cwd`
   * agree. Cancellation during canonicalization still removes the directory.
   */
  function temporaryDirectory(): Operation<Result<string>> {
    return resource(function* (provide) {
      if (!(yield* Permissions.operations.files("write"))) {
        yield* provide(nonWriteFailure("temporary-directory", "acquire", "permission-denied"));
        return;
      }

      if (options.access !== undefined) {
        const root = options.temporaryRoot ?? options.access.project;
        const reason = yield* hostFileAccessReason(options.access, "write", {
          cwd: root,
          path: ".",
        });
        if (reason !== undefined) {
          yield* provide(nonWriteFailure("temporary-directory", "acquire", reason));
          return;
        }
      }
      let created: string;
      try {
        // Synchronous on purpose: nothing may suspend between naming the
        // directory and registering the cleanup that removes it, and an
        // asynchronous creation halted mid-flight would finish afterwards and
        // leave a directory nothing owns.
        // oxlint-disable-next-line local/no-sync-filesystem
        created = mkdtempSync(
          join(options.temporaryRoot ?? options.access?.project ?? tmpdir(), "xmd-tempdir-"),
        );
      } catch (error) {
        yield* provide(nonWriteFailure("temporary-directory", "acquire", reasonOf(error)));
        return;
      }
      yield* ensure(() => discard(created));

      let canonical: string;
      try {
        canonical = yield* until(realpath(created));
      } catch (error) {
        yield* provide(nonWriteFailure("temporary-directory", "acquire", reasonOf(error)));
        return;
      }
      if (options.access !== undefined && !permits(options.access, canonical, true)) {
        yield* provide(nonWriteFailure("temporary-directory", "acquire", "resolved-escape"));
        return;
      }
      yield* provide(Ok(canonical));
    });
  }

  return {
    checkFilePath,
    readTextFile,
    writeTextFile,
    copyFile,
    deleteFile,
    ensureDirectory,
    globFiles,
    temporaryDirectory,
  };
}

/**
 * Remove a temporary directory as its scope ends.
 *
 * A removal that fails during teardown is reported as an invariant rather than
 * passed along: the failure it would otherwise carry names the generated
 * directory, which the document never chose, and it can be unwinding a failure
 * of its own that must not be replaced by platform text.
 */
function* discard(directory: string): Operation<void> {
  try {
    yield* rm(directory, { recursive: true, force: true });
  } catch {
    throw new FilesInvariantError("teardown");
  }
}

/**
 * Run the traversal, announcing each directory read when an observer is watching.
 *
 * The announcement is installed as `API.Fs` middleware for the duration of this
 * one call rather than left in place, so an observer sees the reads this glob
 * performs and nothing else.
 */
function traverse(
  input: GlobInput,
  observe: HostFilesObserver | undefined,
  access?: HostFilesAccess,
): Operation<Array<{ path: string; isFile: boolean }>> {
  const search = { patterns: input.include, root: input.cwd, exclude: input.exclude };
  if (observe === undefined && access === undefined) {
    return API.Fs.operations.glob(search);
  }
  return scoped(function* () {
    yield* FsApi.around({
      *readdirDirents([directory], next) {
        const canonical =
          access === undefined
            ? undefined
            : yield* resolveExisting(
                typeof directory === "string" ? directory : fileURLToPath(directory),
              );
        if (access !== undefined && canonical !== undefined && !permits(access, canonical, false)) {
          return [];
        }
        observe?.({ operation: "glob", phase: "read-dir" });
        const entries = yield* next(directory);
        return access === undefined || canonical === undefined
          ? entries
          : entries.filter((entry) => permits(access, join(canonical, entry.name), false));
      },
    });
    return yield* API.Fs.operations.glob(search);
  });
}

/**
 * Install the host provider beneath ordinary middleware.
 *
 * `at: "min"` is what lets a host wrap document filesystem access without
 * replacing it — middleware installed later sees these operations and can
 * delegate to them.
 */
export function useHostFiles(options: HostFilesOptions = {}): Operation<void> {
  const handler = hostFilesHandler(options);
  return installTextTransformProvider({
    *checkFilePath([input]) {
      return yield* handler.checkFilePath(input);
    },
    *readTextFile([input]) {
      return yield* handler.readTextFile(input);
    },
    *writeTextFile([input]) {
      return yield* handler.writeTextFile(input);
    },
    *copyFile([input]) {
      return yield* handler.copyFile(input);
    },
    *deleteFile([input]) {
      return yield* handler.deleteFile(input);
    },
    *ensureDirectory([input]) {
      return yield* handler.ensureDirectory(input);
    },
    *globFiles([input]) {
      return yield* handler.globFiles(input);
    },
    *temporaryDirectory() {
      return yield* handler.temporaryDirectory();
    },
  });
}
