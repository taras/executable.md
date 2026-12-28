/**
 * A host that runs the carried adapters itself, beside every host that runs them with `node`.
 *
 * The host is the standalone Bun executable, which `scripts/tests/carried-adapter-parity.test.ts`
 * runs. What it saves, prepares and refuses is decided here, on every runtime.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { until } from "effection";
import type { Operation } from "effection";
import { join } from "node:path";
import { agentCommandIdentity, carriedSessionStore } from "../src/acpx-runtime.ts";
import {
  carriedProgram,
  createEmbeddedAdapters,
  embeddedAdapterDependencies,
  embeddedAdapterIdentities,
  overlaidAdapterRegistry,
} from "../src/adapter-snapshots.ts";
import { createAcpxSessionStore } from "../src/session-store.ts";
import { makeRecord } from "./helpers.ts";

function digestOf(provider: string): string {
  return embeddedAdapterIdentities().find((one) => one.provider === provider)!.sha256;
}

describe("a host that runs the carried adapters itself", () => {
  for (const [agent, other] of [
    ["codex", "claude"],
    ["claude", "codex"],
  ] as const) {
    it(`ACPX reads its own ${agent} launch from a released record, and no other record changes`, function* () {
      const root = yield* useTempDirectory("xmd-store-view-");
      const adapters = createEmbeddedAdapters(join(root, "adapters"), { relaunch: ["/opt/xmd"] });
      const entry = adapters.executablePath(agent);
      const live = ["/opt/xmd", "__xmd-carried-adapter", agent, digestOf(agent)];
      const store = createAcpxSessionStore(join(root, "store"));
      const view = carriedSessionStore(store, overlaidAdapterRegistry(adapters), agent);

      function* saved(id: string, command: string, argv?: readonly string[]) {
        yield* until(
          view.save({
            ...makeRecord(command, root),
            acpxRecordId: id,
            ...(argv === undefined ? {} : { agentArgv: [...argv] }),
          }),
        );
        const launch = function* (from: typeof store): Operation<unknown> {
          const record = yield* until(from.load(id));
          return { command: record?.agentCommand, argv: record?.agentArgv };
        };
        return { kept: yield* launch(store), seen: yield* launch(view) };
      }

      const released = { command: adapters.command(agent), argv: ["node", entry] };
      const launched = { command: agentCommandIdentity(live), argv: live };
      for (const { command, argv } of [released, launched]) {
        expect(yield* saved("carried", command, argv)).toEqual({ kept: released, seen: launched });
      }

      const older = entry.replace(/[0-9a-f]{64}/, "0".repeat(64));
      for (const [id, command, argv] of [
        ["string-only", adapters.command(agent), undefined],
        ["the-other-agent", adapters.command(other), ["node", adapters.executablePath(other)]],
        ["another-release", `node "${older}"`, ["node", older]],
        ["custom", "custom-codex --acp", ["custom-codex", "--acp"]],
      ] as const) {
        const unchanged = { command, argv };
        expect(yield* saved(id, command, argv)).toEqual({ kept: unchanged, seen: unchanged });
      }
    });
  }

  it("prepares no adapter, and every other host still prepares its own", function* () {
    const root = yield* useTempDirectory("xmd-prepare-");
    for (const [relaunch, expected] of [
      [undefined, ["codex", "claude"]],
      [["/opt/xmd"], []],
    ] as const) {
      const prepared: string[] = [];
      const { prepareAgent } = embeddedAdapterDependencies({
        ...createEmbeddedAdapters(root, relaunch === undefined ? {} : { relaunch }),
        // deno-lint-ignore require-yield
        *materialize(provider) {
          prepared.push(provider);
        },
      });
      for (const agent of ["codex", "claude", "gemini"]) {
        yield* prepareAgent!(agent);
      }
      expect(prepared).toEqual(expected);
    }
  });

  // deno-lint-ignore require-yield
  it("is only ever asked for a program this build carries, by its own digest", function* () {
    const mode = "__xmd-carried-adapter";
    const codex = digestOf("codex");
    const claude = digestOf("claude");
    expect(carriedProgram([mode, "codex", codex])).toBe("codex");
    expect(carriedProgram([mode, "claude", claude])).toBe("claude");
    expect(carriedProgram([mode, "claude", claude, "session-start"])).toBe("claude-session-start");
    for (const args of [
      [],
      ["codex"],
      [codex],
      ["codex", claude],
      ["codex", codex.toUpperCase()],
      ["codex", codex, "session-start"],
      ["claude", "0".repeat(64)],
      ["claude", claude, "--cli"],
      ["claude", claude, "session-start", "/tmp/other.js"],
      ["gemini", claude],
    ]) {
      expect(() => carriedProgram([mode, ...args])).toThrow("did not name an adapter");
    }
  });
});
