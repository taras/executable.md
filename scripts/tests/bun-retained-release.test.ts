import { useTempFileCompiler } from "@executablemd/core";
import { describe, it } from "@executablemd/test-support/bdd";
import { shellQuote } from "@executablemd/test-support/launch";
import { useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { bunManagedGitLockOpener } from "@executablemd/runtime/bun-managed-git-lock";
import { exec } from "@effectionx/process";
import { until } from "effection";
import type { Operation } from "effection";
import { createHash } from "node:crypto";
import { chmod, copyFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { compiledUpgradeAssembly } from "../../packages/cli/src/compiled-upgrade.ts";
import type { UpgradeTransport } from "../../packages/cli/src/compiled-upgrade.ts";
import { releaseTargetFor } from "../../packages/cli/src/release-targets.ts";
import { runUpgrade, UPGRADE_COMMAND_IDENTITY } from "../../packages/cli/src/upgrade.ts";
import { replManagedReplayJourney } from "../../packages/cli/tests/support/repl-managed-replay-journey.ts";

function* versionOf(binary: string, directory: string): Operation<string> {
  const result = yield* exec(shellQuote(binary), {
    arguments: ["--version"],
    cwd: directory,
    env: { PATH: directory, HOME: directory },
  }).expect();
  return result.stdout.trim();
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function releaseTransport(
  version: string,
  artifact: string,
  bytes: Uint8Array,
  checksum: string,
): UpgradeTransport {
  const tag = "v" + version;
  const repo = "taras/executable.md";
  const release = "https://github.com/" + repo + "/releases";
  const download = release + "/download/" + tag;
  const archive = download + "/" + artifact;
  const checksums = download + "/checksums.txt";
  const text = new TextEncoder();
  const routes = new Map([
    [
      "https://api.github.com/repos/" + repo + "/releases/tags/" + tag,
      text.encode(
        JSON.stringify({
          tag_name: tag,
          draft: false,
          prerelease: false,
          html_url: release + "/tag/" + tag,
          assets: [
            { name: artifact, browser_download_url: archive },
            { name: "checksums.txt", browser_download_url: checksums },
          ],
        }),
      ),
    ],
    [checksums, text.encode(checksum + "  " + artifact + "\n")],
    [archive, bytes],
  ]);
  // deno-lint-ignore require-yield
  return function* ({ url }) {
    const content = routes.get(url);
    return {
      status: content === undefined ? 404 : 200,
      location: undefined,
      contentLength: content?.byteLength,
      body:
        content === undefined
          ? undefined
          : new ReadableStream({
              start(controller) {
                controller.enqueue(content);
                controller.close();
              },
            }),
      // deno-lint-ignore require-yield
      *cancel() {},
    };
  };
}

describe("Bun release compatibility", () => {
  it("continues managed work entered with the previous release", function* () {
    const previous = process.env.XMD_REHEARSAL_PREVIOUS;
    const candidate = process.env.XMD_REHEARSAL_CANDIDATE;
    if (!previous || !candidate) {
      throw new Error(
        "Set XMD_REHEARSAL_PREVIOUS and XMD_REHEARSAL_CANDIDATE to the rehearsal executables",
      );
    }
    yield* replManagedReplayJourney(
      (args) => [previous, ...args].map(shellQuote).join(" "),
      (args) => [candidate, ...args].map(shellQuote).join(" "),
    );
  });

  it("replaces a released xmd with the native Bun candidate", function* () {
    const previous = process.env.XMD_REHEARSAL_UPGRADE_FROM;
    const candidate = process.env.XMD_REHEARSAL_CANDIDATE;
    if (!previous || !candidate) {
      throw new Error(
        "Set XMD_REHEARSAL_UPGRADE_FROM and XMD_REHEARSAL_CANDIDATE to the rehearsal executables",
      );
    }
    const directory = yield* useTempDirectory("xmd-upgrade-rehearsal-");
    const installed = join(directory, "xmd");
    yield* until(copyFile(previous, installed));
    yield* until(chmod(installed, 0o755));
    const currentVersion = yield* versionOf(installed, directory);
    const candidateVersion = yield* versionOf(candidate, directory);
    const target = releaseTargetFor(process.platform, process.arch);
    if (target === undefined) {
      throw new Error(`No release target for ${process.platform}/${process.arch}`);
    }
    const bytes = yield* until(readFile(candidate));
    const checksum = digest(bytes);
    const assembly = compiledUpgradeAssembly(
      {
        executablePath: installed,
        currentVersion,
        platform: process.platform,
        architecture: process.arch,
      },
      {
        openLock: bunManagedGitLockOpener,
        transport: releaseTransport(candidateVersion, target.artifact, bytes, checksum),
      },
    );
    yield* useTempFileCompiler();
    let output = "";
    const result = yield* runUpgrade({
      assembly,
      command: {
        requestedTag: "v" + candidateVersion,
        status: false,
        allowDowngrade: false,
        allowPrerelease: false,
      },
      stream: yield* useJournalStream(UPGRADE_COMMAND_IDENTITY),
      // deno-lint-ignore require-yield
      *consume(chunk) {
        output += chunk;
      },
    });
    if (!result.ok) {
      throw new Error(output, { cause: result.error });
    }
    expect(digest(yield* until(readFile(installed)))).toBe(checksum);
    expect(yield* versionOf(installed, directory)).toBe(candidateVersion);
  });
});
