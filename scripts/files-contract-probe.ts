/**
 * The host `API.Files` contract, as an executable a release target can run.
 *
 * `packages/runtime/tests/host-files.test.ts` proves the same contract from
 * source. This exists because the shipped artifact is a compiled binary, and
 * the host adapter reaches `node:path`, `node:fs`, and `node:os` — the modules
 * whose behavior a compiled graph, and the platform it was compiled for, can
 * change. A source suite that passes says nothing about that.
 *
 * So this is deliberately small and self-verifying: it asserts the contract's
 * observable requirements and exits non-zero if any does not hold. It prints every requirement it checked, because a probe that passes silently is indistinguishable
 * from one that checked nothing.
 *
 * Usage:
 *   deno run --allow-all scripts/files-contract-probe.ts
 *   deno compile --allow-all --output <path> scripts/files-contract-probe.ts
 *   bun build --compile scripts/files-contract-probe.ts --outfile <path>
 */

import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exit, main, scoped, until } from "effection";
import type { Result } from "effection";
import { lstat, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { useTempDirectory } from "./lib/temp-directory.ts";
import process from "node:process";
import {
  Files,
  Permissions,
  parseFileWriteFailure,
  parseFileWriteSuccess,
  parseFilesFailure,
  parseFilesFatal,
  useHostFiles,
} from "@executablemd/runtime";

const checked: string[] = [];
const failures: string[] = [];

function check(claim: string, held: boolean): void {
  checked.push(claim);
  if (!held) {
    failures.push(claim);
  }
}

function reasonOf<T>(result: Result<T>): string | undefined {
  return result.ok ? undefined : parseFilesFailure(result.error)?.reason;
}

/**
 * A write reports its own shape. Reading one with the non-write parser is how a
 * probe silently checks nothing, so the two are separate here.
 */
function writeReasonOf(result: Result<unknown>): string | undefined {
  return result.ok ? undefined : parseFileWriteFailure(result.error)?.reason;
}

function valueOf<T>(result: Result<T>): T | undefined {
  return result.ok ? result.value : undefined;
}

/** A junction is what an unprivileged Windows process gets; elsewhere, a symlink. */
const DIRECTORY_LINK = process.platform === "win32" ? "junction" : "dir";

await main(function* () {
  // Canonical, because on macOS the system temporary directory is a symbolic
  // link a child process resolves: the probe compares paths a subprocess
  // reports against the ones it asked for.
  const root = yield* until(realpath(yield* useTempDirectory("xmd-files-probe-")));
  const workspace = join(root, "workspace");
  const outside = join(root, "outside");
  yield* ensureDir(workspace);
  yield* ensureDir(outside);

  // Absence is checked before a provider exists, so the terminal handler is the
  // one answering.
  let absent: unknown;
  try {
    yield* Files.operations.readTextFile({ cwd: workspace, path: "notes.md" });
  } catch (error) {
    absent = error;
  }
  check(
    "an absent provider throws provider-unavailable",
    parseFilesFatal(absent)?.kind === "provider-unavailable",
  );

  yield* useHostFiles();

  const binary = Uint8Array.of(0, 255, 128);
  const copy = { cwd: workspace, source: "source.bin", destination: "destination.bin" };
  yield* until(writeFile(join(workspace, copy.source), binary));
  check("native copy returns Unit", (yield* Files.operations.copyFile(copy)).ok);
  check(
    "native copy preserves bytes",
    (yield* until(readFile(join(workspace, copy.destination)))).equals(binary),
  );
  yield* until(writeFile(join(workspace, copy.destination), Uint8Array.of(42)));
  check(
    "native copy refuses occupancy",
    reasonOf(yield* Files.operations.copyFile(copy)) === "occupied",
  );
  check(
    "native copy preserves an occupied destination",
    (yield* until(readFile(join(workspace, copy.destination)))).equals(Uint8Array.of(42)),
  );

  check(
    "an empty path is refused lexically",
    reasonOf(yield* Files.operations.checkFilePath({ cwd: workspace, path: "" })) === "empty-path",
  );
  check(
    "an absolute path is refused lexically",
    reasonOf(
      yield* Files.operations.checkFilePath({ cwd: workspace, path: join(outside, "secret.txt") }),
    ) === "absolute-path",
  );
  check(
    "a lexical escape is refused",
    reasonOf(
      yield* Files.operations.checkFilePath({ cwd: workspace, path: "../outside/secret.txt" }),
    ) === "lexical-escape",
  );
  check(
    "an admissible path is admitted",
    (yield* Files.operations.checkFilePath({ cwd: workspace, path: "notes.md" })).ok,
  );

  const written = yield* Files.operations.writeTextFile({
    cwd: workspace,
    path: "nested/notes.md",
    content: "probe content",
  });
  check(
    "a write commits to the host",
    parseFileWriteSuccess(valueOf(written))?.publication === "host-committed",
  );
  check(
    "the write reads back",
    valueOf(yield* Files.operations.readTextFile({ cwd: workspace, path: "nested/notes.md" })) ===
      "probe content",
  );
  check(
    "the commit left no temporary behind",
    !(yield* exists(join(workspace, "nested/notes.md.tmp"))),
  );

  yield* until(symlink(outside, join(workspace, "escape"), DIRECTORY_LINK));
  check(
    "a directory link out of the working directory is refused",
    writeReasonOf(
      yield* Files.operations.writeTextFile({
        cwd: workspace,
        path: "escape/planted.txt",
        content: "planted",
      }),
    ) === "resolved-escape",
  );
  check("nothing was written through the link", !(yield* exists(join(outside, "planted.txt"))));

  const found = yield* Files.operations.globFiles({
    cwd: workspace,
    include: ["**/*.md"],
    exclude: [],
  });
  check(
    "the search returns POSIX-relative files",
    JSON.stringify(valueOf(found)) === '["nested/notes.md"]',
  );

  // Deletion. Every claim below is per-platform: what `lstat` reports for a
  // link, what a nonrecursive removal of a directory does, and how a path
  // arrives at the removal at all are the host's, and they differ between the
  // runtimes and operating systems this binary ships to.
  yield* writeTextFile(join(workspace, "doomed.md"), "obsolete");
  check(
    "a regular file is deleted",
    (yield* Files.operations.deleteFile({ cwd: workspace, path: "doomed.md" })).ok &&
      !(yield* exists(join(workspace, "doomed.md"))),
  );
  check(
    "deleting a path that names nothing succeeds",
    (yield* Files.operations.deleteFile({ cwd: workspace, path: "doomed.md" })).ok,
  );

  yield* writeTextFile(join(outside, "secret.txt"), "SECRET");
  yield* until(symlink(join(outside, "secret.txt"), join(workspace, "outward")));
  check(
    "a final symbolic link is deleted",
    (yield* Files.operations.deleteFile({ cwd: workspace, path: "outward" })).ok &&
      !(yield* exists(join(workspace, "outward"))),
  );
  check(
    "the link's target is neither followed nor changed",
    (yield* readTextFile(join(outside, "secret.txt"))) === "SECRET",
  );

  yield* ensureDir(join(workspace, "held"));
  check(
    "an empty directory is refused",
    reasonOf(yield* Files.operations.deleteFile({ cwd: workspace, path: "held" })) === "directory",
  );
  check(
    "the working directory itself is refused as a directory",
    reasonOf(yield* Files.operations.deleteFile({ cwd: workspace, path: "." })) === "directory",
  );
  check(
    "the refused directory remains",
    (yield* until(lstat(join(workspace, "held")))).isDirectory(),
  );

  check(
    "a deletion through a directory link out of the working directory is refused",
    reasonOf(yield* Files.operations.deleteFile({ cwd: workspace, path: "escape/secret.txt" })) ===
      "resolved-escape",
  );
  check("nothing beyond that link was removed", yield* exists(join(outside, "secret.txt")));

  // The directory act, which the compiled binary must carry like the rest. A
  // relative target creates every missing parent; an absolute one names that
  // exact location and is used as written, which is the one place this contract
  // admits an absolute path at all.
  check(
    "a missing relative directory and its parents are created",
    (yield* Files.operations.ensureDirectory({ cwd: workspace, path: "made/deep" })).ok &&
      (yield* until(lstat(join(workspace, "made", "deep")))).isDirectory(),
  );
  yield* writeTextFile(join(workspace, "made", "deep", "kept.txt"), "still here");
  check(
    "an existing directory is used without clearing it",
    (yield* Files.operations.ensureDirectory({ cwd: workspace, path: "made/deep" })).ok &&
      (yield* readTextFile(join(workspace, "made", "deep", "kept.txt"))) === "still here",
  );
  check(
    "an absolute directory refuses without opt-in",
    reasonOf(
      yield* Files.operations.ensureDirectory({ cwd: workspace, path: join(outside, "absolute") }),
    ) === "permission-denied",
  );
  yield* Permissions.around(
    { files: ([operation], next) => (operation === "absolute" ? true : next(operation)) },
    { at: "min" },
  );
  check(
    "an opted-in absolute directory is created where it names",
    (yield* Files.operations.ensureDirectory({ cwd: workspace, path: join(outside, "absolute") }))
      .ok && (yield* until(lstat(join(outside, "absolute")))).isDirectory(),
  );
  yield* writeTextFile(join(workspace, "occupied"), "a file");
  check(
    "a file where a directory was asked for is refused",
    reasonOf(yield* Files.operations.ensureDirectory({ cwd: workspace, path: "occupied" })) ===
      "not-directory",
  );
  check(
    "a non-directory on the way to the target is refused",
    reasonOf(
      yield* Files.operations.ensureDirectory({ cwd: workspace, path: "occupied/below" }),
    ) === "not-directory",
  );
  check(
    "the refused file is still a file",
    (yield* readTextFile(join(workspace, "occupied"))) === "a file",
  );

  let temporary = "";
  yield* scoped(function* () {
    temporary = valueOf(yield* Files.operations.temporaryDirectory()) ?? "";
    check("a temporary directory is acquired", temporary.length > 0 && (yield* exists(temporary)));
  });
  check("a temporary directory is removed with its scope", !(yield* exists(temporary)));

  // Diagnostics rather than a result, so they go to stderr: this probe's whole
  // output is the account of what it checked.
  for (const claim of checked) {
    console.error(`${failures.includes(claim) ? "FAIL" : "ok  "} ${claim}`);
  }
  if (failures.length > 0) {
    console.error(`files contract: ${failures.length} of ${checked.length} claims failed`);
    yield* exit(1);
  }
  console.error(
    `files contract: ${checked.length} claims hold on ${process.platform}/${process.arch}`,
  );
});
