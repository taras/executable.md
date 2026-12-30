import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { usePosixSidekickTransport } from "../src/sidekick-acp/posix.ts";
import { SidekickTransport } from "../src/sidekick-acp/protocol.ts";
import { join } from "node:path";
import process from "node:process";

describe("Sidekick attachment write diagnostic", () => {
  it("keeps a successful write and identifies a closed socket without disclosing its message", function* () {
    yield* usePosixSidekickTransport(process.platform);
    const transport = yield* SidekickTransport.expect();
    const canonical = transport.canonicalDirectory;
    if (canonical === undefined) {
      throw new Error("The POSIX transport cannot canonicalize its directory.");
    }
    const home = yield* canonical(yield* useTemporary("xmd-sidekick-write-"));
    const path = join(home, "attachment.json");
    const listener = yield* transport.publish(path, {
      owner: "write-diagnostic",
      execution: "write-diagnostic",
      conversation: "write-diagnostic",
      cwd: home,
    });
    const { wire } = yield* transport.connect(path);
    const incoming = yield* listener.accept();
    const peer = yield* incoming;
    const frame = { kind: "probe" };
    yield* wire.send(frame);
    expect(yield* peer.receive()).toEqual(frame);

    wire.close();
    let failure: unknown;
    try {
      yield* wire.send(frame);
    } catch (error) {
      failure = error;
    }
    if (!(failure instanceof Error)) {
      throw new Error("The closed socket accepted a write.");
    }
    expect(failure.message).toBe("The attachment write failed.");
    expect(failure.cause).toBeInstanceOf(Error);
    if (!(failure.cause instanceof Error)) {
      throw new Error("The transport code is absent.");
    }
    expect(failure.cause.message).toBe("ERR_STREAM_DESTROYED");
  });
});
