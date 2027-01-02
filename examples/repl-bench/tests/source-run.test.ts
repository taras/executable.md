import { API } from "@executablemd/runtime";
import { describe, it } from "@executablemd/test-support/bdd";
import { scoped } from "effection";
import type { Operation } from "effection";
import assert from "node:assert/strict";
import { join } from "node:path";
import { peerRun, root, sourceRun } from "../lib/run.ts";

function hostedBy(command: string[], read: () => Operation<string>): Operation<string> {
  return scoped(function* () {
    yield* API.Env.around({
      *command() {
        return command;
      },
    });
    return yield* read();
  });
}

function runFrom(...command: string[]): Operation<string> {
  return hostedBy(command, sourceRun);
}

describe("ReplBench.SourceRun", () => {
  it("names the source runtime running this XMD", function* () {
    assert.equal(
      yield* runFrom("/opt/bun", join(root, "packages/cli/src/bun.ts")),
      "bun --no-install --no-env-file",
    );
    assert.equal(
      yield* runFrom("/opt/deno", "run", "--allow-all", join(root, "packages/cli/src/deno.ts")),
      `deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "${join(root, "deno.json")}"`,
    );
  });

  it("refuses a host that is neither source entry", function* () {
    for (const command of [["/opt/xmd"], ["node", join(root, "packages/cli/src/node.ts")]]) {
      let message = "";
      try {
        yield* runFrom(...command);
      } catch (error) {
        message = String(error);
      }
      assert.match(message, /needs XMD running from its Bun or Deno source entry/);
    }
  });
});

describe("ReplBench.PeerRun", () => {
  it("names Bun from the Bun source entry and Node from every other host", function* () {
    assert.equal(
      yield* hostedBy(["/opt/bun", join(root, "packages/cli/src/bun.ts")], peerRun),
      "bun --no-install --no-env-file",
    );
    for (const command of [
      ["/opt/deno", "run", "--allow-all", join(root, "packages/cli/src/deno.ts")],
      ["/opt/xmd"],
    ]) {
      assert.equal(yield* hostedBy(command, peerRun), "node");
    }
  });
});
