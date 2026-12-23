/**
 * The standalone executable owning a session beside the Deno `xmd`, with no
 * terminal and no agent.
 *
 * `bun-sidekick-sessions.test.ts` moves a real chat between the builds, through
 * POSIX terminals. This suite asks what every release target has to answer: an
 * owner in either runtime excludes both builds, its death frees the lock and
 * leaves its record, and either build recovers what the other's owner abandoned.
 * Each build reaches the namespace through a home directory of the row's own.
 *
 * The peer needs `deno` on PATH and fails without it.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { programPath } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { scoped } from "effection";
import type { Operation } from "effection";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { agentSessionKeyDigest } from "@executablemd/runtime";

import { compileBun } from "../lib/compile-bun.ts";
import { SESSION } from "./advisory-lock-hosts.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const fixture = (name: string) => join(ROOT, "scripts/tests/fixtures", name);

type Command = readonly string[];
type Build = "deno" | "bun";

const DENO: Command = [
  "deno",
  "run",
  "--quiet",
  "--allow-all",
  // Another runtime installed this tree, so Deno reads it as it is.
  "--node-modules-dir=manual",
  "--frozen",
];

/** What runs a fixture under each runtime. */
const RUNTIMES: Record<Build, Command> = { deno: DENO, bun: [process.execPath] };

const KEY_DIGEST = agentSessionKeyDigest(SESSION);

interface Machine {
  readonly root: string;
  run(command: Command): Operation<ProcessResult>;
}

function* useMachine(): Operation<Machine> {
  const home = yield* useTempDirectory("xmd-bun-ownership-");
  const { denoDir } = JSON.parse(
    (yield* exec("deno", { arguments: ["info", "--json"], cwd: home }).expect()).stdout,
  );
  const inherited = Object.entries(process.env).flatMap(([name, value]) =>
    value === undefined ? [] : [[name, value] as const],
  );
  return {
    root: join(home, ".acpx", "xmd-native-sessions", "v1"),
    *run([program, ...args]) {
      return yield* exec(programPath(program!), {
        arguments: args,
        cwd: home,
        env: {
          ...Object.fromEntries(inherited),
          HOME: home,
          USERPROFILE: home,
          DENO_DIR: String(denoDir),
        },
      }).join();
    },
  };
}

/** Take the session, state its route and leave it, in a process of this runtime. */
function* settle(machine: Machine, runtime: Build): Operation<string> {
  const settled = yield* machine.run([
    ...RUNTIMES[runtime],
    fixture("advisory-session-settler.ts"),
    machine.root,
  ]);
  expect([settled.code, settled.stderr]).toEqual([0, ""]);
  return settled.stdout.trim();
}

/** Run `body` while a process of this runtime owns the session, then kill it. */
function whileHeld<T>(machine: Machine, runtime: Build, body: () => Operation<T>): Operation<T> {
  return scoped(function* () {
    const [program, ...args] = RUNTIMES[runtime];
    const owner = yield* exec(programPath(program!), {
      arguments: [...args, fixture("advisory-session-owner.ts"), machine.root],
    });
    const output = yield* owner.stdout;
    const first = yield* output.next();
    expect(first.done ? "ended" : new TextDecoder().decode(first.value).trim()).toBe("held");
    const answer = yield* body();
    process.kill(owner.pid, "SIGKILL");
    yield* owner.join();
    return answer;
  });
}

describe("session ownership between the Deno and standalone Bun builds", () => {
  let builds: Record<Build, Command>;

  beforeAll(function* () {
    const binary = join(
      yield* useTempDirectory("xmd-bun-owner-"),
      process.platform === "win32" ? "xmd.exe" : "xmd",
    );
    yield* compileBun({ output: binary });
    builds = { deno: [...DENO, join(ROOT, "packages/cli/src/deno.ts")], bun: [binary] };
  });

  for (const [first, second, constructed] of [
    ["deno", "bun", "client-native"],
    ["bun", "deno", "acp-first"],
  ] as const) {
    it(`a session a ${first} process constructed keeps its route when a ${second} process owns it`, function* () {
      const machine = yield* useMachine();
      expect(yield* settle(machine, first)).toBe(constructed);
      expect(yield* settle(machine, second)).toBe(constructed);
      expect(yield* settle(machine, first)).toBe(constructed);
    });

    it(`a ${first} owner excludes both builds, and the ${second} build recovers it once it is killed`, function* () {
      const machine = yield* useMachine();
      const recovery = (revision: string) => [
        ...["session", "recover", "--key-digest", KEY_DIGEST],
        ...["--expect", revision, "--force", "--json"],
      ];
      const revision = yield* whileHeld(machine, first, function* () {
        const seen: string[] = [];
        for (const build of [builds.deno, builds.bun]) {
          const inspected = yield* machine.run([
            ...build,
            ...["session", "ownership", "--key-digest", KEY_DIGEST, "--json"],
          ]);
          expect([inspected.code, inspected.stderr]).toEqual([0, ""]);
          seen.push(JSON.parse(inspected.stdout).recordRevision);
        }
        expect(seen[0]).toBe(seen[1]);
        for (const build of [builds.deno, builds.bun]) {
          const refused = yield* machine.run([...build, ...recovery(seen[0]!)]);
          expect(refused.code).toBe(1);
          expect(JSON.parse(refused.stderr).code).toBe("busy");
        }
        return seen[0]!;
      });

      // The lock died with its owner; what the owner left unfinished did not.
      expect(yield* settle(machine, first)).toBe("AgentSessionRecoveryRequired");
      expect(yield* settle(machine, second)).toBe("AgentSessionRecoveryRequired");
      const recovered = yield* machine.run([...builds[second], ...recovery(revision)]);
      expect([recovered.code, recovered.stderr]).toEqual([0, ""]);
      expect(JSON.parse(recovered.stdout)).toMatchObject({ release: "forced" });
      expect(yield* settle(machine, first)).toBe(constructed);
    });
  }
});
