import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { launchEnvironment, shellQuote } from "@executablemd/test-support/launch";
import { scoped, until } from "effection";
import type { Operation } from "effection";
import assert from "node:assert/strict";
import { chmod, realpath } from "node:fs/promises";
import { basename, join } from "node:path";
import process from "node:process";
import { z } from "zod";
import { useTempDirectory } from "../../../../scripts/lib/temp-directory.ts";
import { launch, type Launch } from "../../lib/protocol.ts";
import { bunCommand, root } from "../../lib/run.ts";

const closure = z.object({ pid: z.number(), joined: z.literal(true) });

interface BunRun {
  code: number | undefined;
  log: string;
  launches: Launch[];
  workers: string[];
  /** The fixture modules shell blocks ran on Bun, in order. */
  fixtures: string[];
  /** The controlled agent peers that ran on Bun, in order. */
  peers: string[];
}

function* executable(name: string): Operation<string> {
  const found = yield* exec("sh", { arguments: ["-c", `command -v ${name}`] }).expect();
  return found.stdout.trim();
}

function assertGone(pid: number, what: string) {
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, `${what} ${pid} survived`);
}

/**
 * Runs one document on the Bun source CLI and proves what it left behind.
 *
 * `bun` on this run's PATH records its process before becoming the real one, and
 * `deno` and `node` refuse, so a nested launch on another runtime cannot pass unseen.
 */
export function* runOnBun(document: string): Operation<BunRun> {
  const directory = yield* until(realpath(yield* useTempDirectory("xmd-bench-bun-")));
  const bin = join(directory, "bin");
  const home = join(directory, "home");
  const started = join(directory, "started.log");
  const refused = join(directory, "refused.log");
  yield* ensureDir(bin);
  yield* ensureDir(home);
  const result = yield* scoped(function* () {
    yield* Stdio.around({ *stdout() {}, *stderr() {} }, { at: "min" });
    const bun = yield* executable("bun");
    for (const [name, script] of [
      [
        "bun",
        `printf '%s %s\\n' "$$" "$*" >> ${shellQuote(started)}\nexec ${shellQuote(bun)} "$@"`,
      ],
      ...["deno", "node"].map((other) => [
        other,
        `printf '${other} %s\\n' "$*" >> ${shellQuote(refused)}\nexit 97`,
      ]),
    ]) {
      const shim = join(bin, name);
      yield* writeTextFile(shim, `#!/bin/sh\n${script}\n`);
      yield* until(chmod(shim, 0o755));
    }
    const [, ...args] = bunCommand(["test", document]);
    return yield* exec(shellQuote(bun), {
      arguments: args,
      cwd: root,
      env: launchEnvironment({
        HOME: home,
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        XMD_TEST_ARTIFACTS: join(directory, "artifacts"),
      }),
    }).join();
  });
  const log = `${result.stderr}\n${result.stdout}`;
  const refusals = (yield* exists(refused)) ? yield* readTextFile(refused) : "";
  assert.equal(refusals, "", `The Bun run launched another runtime: ${refusals}\n${log}`);

  const launches: Launch[] = [];
  const workers: string[] = [];
  const fixtures: string[] = [];
  const peers: string[] = [];
  for (const line of (yield* readTextFile(started)).trim().split("\n")) {
    const [, pid, command] = line.match(/^(\d+) (.*)$/) ?? [];
    assert.ok(pid && command, `Unreadable launch record: ${line}`);
    assertGone(Number(pid), "Bun process");
    const options = command.match(/\/driver\.ts (\{.*\})$/)?.[1];
    if (options !== undefined) {
      launches.push(launch.parse(JSON.parse(options)));
    } else if (/ test-agent --connect |\/provider-requests-worker-/.test(command)) {
      workers.push(command);
    } else {
      const module = command.match(
        /^--no-install --no-env-file (?:.*?\/)?([\w-]+\.(?:ts|cjs))(?: |$)/,
      )?.[1];
      if (module?.endsWith(".cjs")) {
        peers.push(module);
      } else if (module !== undefined && module !== "bun.ts") {
        fixtures.push(module);
      }
    }
  }
  for (const { command, denoDir, directory: evidence, home: privateHome } of launches) {
    const [program = "", ...rest] = command;
    assert.equal(basename(program), "bun");
    assert.deepEqual(rest.slice(0, 4), bunCommand(["repl"]).slice(1));
    assert.equal(denoDir, undefined);
    const closed = closure.parse(JSON.parse(yield* readTextFile(join(evidence, "closed.json"))));
    assertGone(closed.pid, "REPL");
    assert.notEqual(privateHome, home);
    assert.equal(yield* exists(privateHome), false, `${privateHome} outlived its test`);
  }
  return { code: result.code, log, launches, workers, fixtures, peers };
}
