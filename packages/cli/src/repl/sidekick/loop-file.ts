/**
 * The one file Sidekick's loop is read from, watched outside the document it runs.
 *
 * It holds what the file last said, the newest text of it that can run, and why
 * anything newer cannot. Which of those is running belongs to the owner, which
 * reports it here for the editor and the screen.
 */

import { randomUUID } from "node:crypto";
import { link, readlink, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";

import { API, parseFilesFailure, parseFileWriteFailure, useHostFiles } from "@executablemd/runtime";
import {
  createContext,
  createSignal,
  ensure,
  Err,
  Ok,
  scoped,
  sleep,
  spawn,
  until,
} from "effection";
import type { Operation, Result, Stream, Task } from "effection";

import { readPackagedDocument, SIDEKICK_LOOP_DOCUMENT } from "../../packaged-document.ts";
import { TODO_WATCH_SETTLE_MS, useFileWatch } from "../todo/watch.ts";
import { turns } from "../turns.ts";
import { checkLoop } from "./loop.ts";
import type { LoopProblem, SidekickLoopEnvironment } from "./loop.ts";

const WATCH_RETRY_MS = 1000;
/** How often the file is read anyway: a sandbox or a network drive may report nothing. */
const LOOK_MS = 2000;

/** Why the file's text is not the newest one that can run, and how it got there. */
export interface LoopFileProblem extends LoopProblem {
  readonly from: "save" | "outside" | "unreadable";
}

/** What the owner is running. */
export interface LoopInUse {
  readonly source: string;
  /** Why it stopped before it sent a message, while it waits to be started again. */
  readonly stopped?: LoopProblem;
}

export interface SidekickLoopFile {
  readonly packaged: string;
  /** The selected file, as the person can name it again, or none for the packaged loop. */
  readonly path: string | undefined;
  /** The same file from any directory. */
  readonly absolutePath: string | undefined;
  readonly problem: LoopFileProblem | undefined;
  /** The newest text that can run. */
  readonly latest: string;
  readonly inUse: LoopInUse;
  readonly changes: Stream<void, never>;
  report(inUse: LoopInUse): void;
  /** Look at the file now, whatever the watch has said. */
  refresh(): Operation<void>;
  read(): Operation<Result<string>>;
  /** Replace the selected file, which has to hold `expected` where that is given. */
  save(text: string, expected: string | undefined): Operation<Result<void>>;
  /** Write a file and select it. One that is already there is left alone unless `replace`. */
  saveAs(path: string, text: string, replace: boolean): Operation<Result<"saved" | "exists">>;
}

/** This session's loop, for the editor that opens it. */
export const SidekickLoop = createContext<SidekickLoopFile | undefined>(
  "executablemd.cli.repl.sidekick-loop",
  undefined,
);

export class LoopFileError extends Error {
  override name = "LoopFileError";
}

function at<T>(path: string, work: (cwd: string, name: string) => Operation<T>): Operation<T> {
  return scoped(function* () {
    // The person named this file, so it may be anywhere, and a link is followed
    // rather than replaced.
    const file = (yield* API.Fs.operations.realpath(path)) ?? path;
    yield* useHostFiles();
    return yield* work(dirname(file), basename(file));
  });
}

function* readAt(path: string): Operation<Result<string>> {
  try {
    const read = yield* at(path, (cwd, name) =>
      API.Files.operations.readTextFile({ cwd, path: name }),
    );
    return read.ok && /[\0\uFFFD]/.test(read.value)
      ? Err(new LoopFileError("The loop file is not UTF-8 text."))
      : read;
  } catch (error) {
    return Err(error instanceof Error ? error : new Error(String(error)));
  }
}

function* writeAt(
  path: string,
  content: string,
  expectedContent: string | undefined,
): Operation<Result<void>> {
  try {
    const written = yield* at(path, (cwd, name) =>
      API.Files.operations.writeTextFile({
        cwd,
        path: name,
        content,
        ...(expectedContent === undefined ? {} : { expectedContent }),
      }),
    );
    if (written.ok) {
      return Ok();
    }
    // An earlier write of this same text may have finished without saying so.
    const disk = yield* readAt(path);
    return disk.ok && disk.value === content ? Ok() : written;
  } catch (error) {
    return Err(error instanceof Error ? error : new Error(String(error)));
  }
}

function errorCode(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

/** Create this file with its whole text, or leave whatever already has the name. */
function createAt(path: string, content: string): Operation<Result<"saved" | "exists">> {
  return scoped(function* (): Operation<Result<"saved" | "exists">> {
    const temporary = `${path}.xmd-${randomUUID().slice(0, 8)}.tmp`;
    yield* ensure(() => API.Fs.operations.remove(temporary, { force: true }));
    const written = yield* writeAt(temporary, content, undefined);
    if (!written.ok) {
      return written;
    }
    try {
      try {
        yield* until(link(temporary, path));
      } catch (error) {
        if (errorCode(error) === "EEXIST") {
          return Ok("exists");
        }
        // Some file systems have no links. This also fails on a name that is taken.
        yield* until(writeFile(path, content, { flag: "wx" }));
      }
      return Ok("saved");
    } catch (error) {
      return errorCode(error) === "EEXIST"
        ? Ok("exists")
        : Err(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** This name, and every file it leads to where it is a link. */
function* namesOf(path: string): Operation<ReadonlySet<string>> {
  const names = new Set([path]);
  try {
    let name = path;
    while ((yield* API.Fs.operations.lstat(name)).isSymbolicLink) {
      name = resolve(dirname(name), yield* until(readlink(name)));
      if (names.has(name)) {
        break;
      }
      names.add(name);
    }
    names.add((yield* API.Fs.operations.realpath(path)) ?? path);
  } catch {
    // It changed while it was followed, and that change is news of its own.
  }
  return names;
}

const UNREADABLE: ReadonlyMap<string, string> = new Map([
  ["missing", "The loop file does not exist."],
  ["directory", "The loop path is a directory."],
  ["special-file", "The loop path is not a regular file."],
  ["permission-denied", "The loop file cannot be read."],
]);

function unreadable(error: Error): string {
  const reason = parseFilesFailure(error)?.reason;
  return (
    (reason && UNREADABLE.get(reason)) ??
    (error instanceof LoopFileError ? error.message : "The loop file cannot be read.")
  );
}

const UNWRITABLE: ReadonlyMap<string, string> = new Map([
  ["directory", "this path is a directory"],
  ["special-file", "this path is not a regular file"],
  ["permission-denied", "this file cannot be written"],
  ["read-only", "this file cannot be written"],
  ["no-space", "the disk is full"],
  ["quota-exhausted", "the disk is full"],
]);

/** Why a file could not be written, as the end of a sentence. */
export function unwritten(error: Error): string {
  if (error instanceof LoopFileError) {
    return error.message;
  }
  const reason = parseFileWriteFailure(error)?.reason;
  return (reason && UNWRITABLE.get(reason)) ?? "the file could not be written";
}

/**
 * Hold the loop this session uses, starting from `path` or the packaged document.
 *
 * Fails where a named file is missing or cannot run, because the person asked for
 * that program and no other.
 */
export function* useSidekickLoopFile(options: {
  readonly environment: SidekickLoopEnvironment;
  readonly path?: string;
  /** Where a relative path starts from. */
  readonly directory?: string;
}): Operation<Result<SidekickLoopFile>> {
  const { environment, directory = "." } = options;
  const packaged = yield* readPackagedDocument(SIDEKICK_LOOP_DOCUMENT);
  const changes = createSignal<void, never>();
  /** Said after every look at the file, which may be another one by then. */
  const looks = createSignal<void, never>();
  const ordered = turns();
  let file = options.path === undefined ? undefined : resolve(directory, options.path);
  let text = packaged;
  let latest = packaged;
  let problem: LoopFileProblem | undefined;

  function* check(source: string): Operation<LoopProblem | undefined> {
    try {
      return yield* checkLoop(source, environment);
    } catch (error) {
      return { reason: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Settle what the file now holds, and say so where that is news. */
  function* take(disk: Result<string>, from: LoopFileProblem["from"]): Operation<void> {
    const before = { text, latest, problem };
    if (!disk.ok) {
      problem = { reason: unreadable(disk.error), from: "unreadable" };
    } else if (disk.value !== text || problem !== undefined) {
      const same = disk.value === text;
      const found = disk.value === latest ? undefined : yield* check(disk.value);
      text = disk.value;
      if (found === undefined) {
        latest = text;
        problem = undefined;
      } else {
        const earlier = same && problem?.from !== "unreadable" ? problem?.from : undefined;
        problem = { ...found, from: earlier ?? from };
      }
    }
    if (
      before.text !== text ||
      before.latest !== latest ||
      before.problem?.reason !== problem?.reason ||
      before.problem?.line !== problem?.line ||
      before.problem?.from !== problem?.from
    ) {
      changes.send();
    }
  }

  if (file !== undefined) {
    const read = yield* readAt(file);
    if (!read.ok) {
      return Err(new LoopFileError(unreadable(read.error)));
    }
    const found = yield* check(read.value);
    if (found !== undefined) {
      const where = found.line === undefined ? "" : ` on line ${found.line}`;
      return Err(new LoopFileError(`The loop cannot run${where}: ${found.reason}`));
    }
    text = read.value;
    latest = text;
  }
  let inUse: LoopInUse = { source: latest };

  const service: SidekickLoopFile = {
    packaged,
    get path() {
      if (file === undefined) {
        return undefined;
      }
      const inside = relative(resolve(directory), file);
      return inside.startsWith("..") || isAbsolute(inside) ? file : inside;
    },
    get absolutePath() {
      return file;
    },
    get problem() {
      return problem;
    },
    get latest() {
      return latest;
    },
    get inUse() {
      return inUse;
    },
    changes,
    report(next) {
      if (
        next.source !== inUse.source ||
        next.stopped?.reason !== inUse.stopped?.reason ||
        next.stopped?.line !== inUse.stopped?.line
      ) {
        inUse = next;
        changes.send();
      }
    },
    refresh: () =>
      ordered(function* () {
        if (file !== undefined) {
          yield* take(yield* readAt(file), "outside");
          looks.send();
        }
      }),
    *read() {
      return file === undefined ? Ok(packaged) : yield* readAt(file);
    },
    save: (content, expected) =>
      ordered(function* () {
        if (file === undefined) {
          return Err(new LoopFileError("Sidekick's loop has no file yet."));
        }
        const written = yield* writeAt(file, content, expected);
        if (written.ok) {
          yield* take(Ok(content), "save");
        }
        return written;
      }),
    saveAs: (path, content, replace) =>
      ordered(function* (): Operation<Result<"saved" | "exists">> {
        const target = resolve(directory, path);
        try {
          const there = yield* API.Fs.operations.stat(target);
          if (there.exists && !there.isFile) {
            return Err(
              new LoopFileError(
                there.isDirectory ? "this path is a directory" : "this path is not a regular file",
              ),
            );
          }
          if (there.exists && !replace) {
            return Ok("exists");
          }
          yield* API.Fs.operations.ensureDir(dirname(target));
        } catch (error) {
          return Err(error instanceof Error ? error : new Error(String(error)));
        }
        if (replace) {
          const written = yield* writeAt(target, content, undefined);
          if (!written.ok) {
            return written;
          }
        } else {
          const created = yield* createAt(target, content);
          if (!created.ok || created.value === "exists") {
            return created;
          }
        }
        file = target;
        yield* take(Ok(content), "save");
        looks.send();
        changes.send();
        return Ok("saved");
      }),
  };

  function* watchAt(path: string): Operation<void> {
    while (true) {
      try {
        yield* scoped(function* () {
          const notifications = yield* useFileWatch(dirname(path), basename(path));
          // Whatever changed before the watch was there.
          yield* service.refresh();
          while (!(yield* notifications.next()).done) {
            yield* service.refresh();
            // A burst can contain writes after the event that prompted the first read.
            yield* sleep(TODO_WATCH_SETTLE_MS);
            yield* service.refresh();
          }
        });
      } catch {
        // The file is also read before each message, so a lost watch only makes an
        // idle replacement late.
      }
      yield* sleep(WATCH_RETRY_MS);
    }
  }

  const looked = yield* looks;
  yield* spawn(function* () {
    const watches = new Map<string, Task<void>>();
    while (true) {
      const names = file === undefined ? new Set<string>() : yield* namesOf(file);
      for (const [name, watch] of watches) {
        if (!names.has(name)) {
          watches.delete(name);
          yield* watch.halt();
        }
      }
      for (const name of names) {
        if (!watches.has(name)) {
          watches.set(name, yield* spawn(() => watchAt(name)));
        }
      }
      yield* looked.next();
    }
  });
  yield* spawn(function* () {
    while (true) {
      yield* sleep(LOOK_MS);
      yield* service.refresh();
    }
  });
  return Ok(service);
}
