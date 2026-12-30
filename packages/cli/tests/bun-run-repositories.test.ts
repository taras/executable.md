/** Ordinary Git work and the internal credential helper on Bun source. */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliRuntime, runCli, shellQuote } from "@executablemd/test-support/launch";
import { exists, readdir, writeTextFile } from "@effectionx/fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { git, useAmbient, useRemote } from "./support/run-composition-fixtures.ts";
import { verifyBunCredentialLauncher } from "./support/bun-credential-launcher.ts";
import { checkoutOf, repositorySlot } from "@executablemd/git/deno";

import { replManagedReplayJourney } from "./support/repl-managed-replay-journey.ts";

const itOnBun = cliRuntime() === "bun" ? it : it.skip;

describe("Bun source ordinary repository host", () => {
  itOnBun("runs real ambient and managed Git work with an isolated HOME", function* () {
    const fixture = yield* useAmbient();
    const remote = yield* useRemote();
    const locator = pathToFileURL(remote).href;
    git(["config", "user.name", "Fixture"], fixture.checkout, fixture.home);
    git(["config", "user.email", "fixture@example.invalid"], fixture.checkout, fixture.home);
    yield* writeTextFile(join(fixture.checkout, "tracked.md"), "tracked\n");
    git(["add", "tracked.md"], fixture.checkout, fixture.home);
    git(["commit", "-m", "tracked"], fixture.checkout, fixture.home);
    const document = join(fixture.checkout, "probe.md");
    yield* writeTextFile(
      document,
      [
        '<Git.Files as="files" /><Output><Json value={files} /></Output>',
        `<Repository name="managed" url=${JSON.stringify(locator)} as="selected" />`,
        "",
      ].join("\n"),
    );

    const result = yield* runCli(["run", document, "--raw"], {
      cwd: fixture.checkout,
      env: { HOME: fixture.home },
    }).join();

    expect(result.code).toBe(0);
    expect(result.stdout.includes("tracked.md")).toBe(true);
    const root = join(fixture.home, ".xmd", "repositories");
    const slot = repositorySlot(root, locator, "managed");
    const checkout = checkoutOf(slot);
    expect(yield* exists(checkout)).toBe(true);
    expect(git(["rev-parse", "HEAD"], checkout, fixture.home).length > 0).toBe(true);
    expect((yield* readdir(join(root, "locks", "repository"))).length > 0).toBe(true);
    expect(result.stderr).toBe("");
  });

  itOnBun("starts the credential helper outside the checkout", function* () {
    const fixture = yield* useAmbient();
    yield* verifyBunCredentialLauncher(
      {
        runtime: "bun-source",
        platform: process.platform === "win32" ? "windows" : "unix",
        execPath: process.execPath,
        modulePath: fileURLToPath(new URL("../src/credential-helper-entry.ts", import.meta.url)),
      },
      fixture.checkout,
      { PATH: process.env.PATH ?? "" },
    );
  });
});

const itOnBunWithPty = process.platform === "win32" ? it.skip : itOnBun;

describe("Bun source retained repository host", () => {
  itOnBunWithPty("continues a managed Git entry without replaying completed work", function* () {
    const entry = fileURLToPath(new URL("../src/bun.ts", import.meta.url));
    yield* replManagedReplayJourney((args) =>
      [process.execPath, "--no-install", "--no-env-file", entry, ...args].map(shellQuote).join(" "),
    );
  });
});
