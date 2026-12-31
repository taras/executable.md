import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { until } from "effection";
import { exists, readTextFile } from "@effectionx/fs";
import { writeFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { API, Permissions, useHostFiles } from "@executablemd/runtime";
import { INLINE_SOURCE_PATH } from "@executablemd/core";
import { parseReplLocalRecord, REPL_REPOSITORY_LOCAL } from "../src/repl/repositories/records.ts";
import {
  parseReplPlacementRecord,
  REPL_REPOSITORY_PLACEMENT,
} from "../src/repl/repositories/placement-records.ts";
import { nativeReplEntry } from "../src/deno-repositories.ts";
import { testManagedGitLockOptions } from "../../git/tests/support/managed-lock.ts";
import { useNodeReplAssetImport } from "../src/node-repl-asset-import.ts";
import { records, useHarness } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { useNormalizedOutput } from "@executablemd/core";
import { readGuideChapter } from "../src/repl/sidekick/guide.ts";
import { spawn } from "effection";
import { gitPlugin } from "@executablemd/git";
import { replRepositoryPlugin } from "../src/repl/repositories/plugin.ts";
import type { Counted } from "./support/repl-repository-fixture.ts";
import {
  captureReplEntry,
  execution,
  managedRoot,
  recordsOf,
  submit,
  useFixture,
  useOrigin,
  SUITE_HELPER,
} from "./support/repl-repository-fixture.ts";

const OWNER = "packages/cli/tests/repl-repositories-lock.test.ts";

describe("how a REPL entry gets its repository behavior", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("E7: shares the recording with a generated File inside a managed Repository", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "E7: shares the recording with a generated File inside a managed Repository",
      },
      "execution-1",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const fixture = yield* useFixture();
        const origin = yield* useOrigin(fixture);
        const counted: Counted = { initialized: 0 };
        const run = entry;

        // An admitted generated `<File>` inside a managed Repository body, and two
        // generated selections beside it. The fragment's write crosses the same one
        // Files route an authored one does; the selections reach the generated
        // ceiling before any provider is asked.
        const source = [
          `<Repository name="project" url=${JSON.stringify(origin)}>`,
          `<Evaluate text={${JSON.stringify('<File path="generated.md">from a fragment</File>\n')}} allow={["write"]} />`,
          `<Evaluate text={${JSON.stringify(`<Repository name="other" url=${JSON.stringify(origin)} />\n`)}} allow={["write"]} />`,
          `<Evaluate text={${JSON.stringify('<Worktree name="other" branch="other" />\n')}} allow={["write"]} />`,
          `<Evaluate text={${JSON.stringify('<Dir path="made">\n</Dir>\n')}} allow={["write"]} />`,
          "</Repository>",
        ].join("\n");

        const events = yield* submit(fixture, source, run, counted);

        // One placement: the authored Repository. The generated Repository and
        // Worktree were never admitted, so neither reached a selector.
        const selected = recordsOf(events, REPL_REPOSITORY_PLACEMENT);
        expect(selected.length).toBe(1);
        const placement = parseReplPlacementRecord(
          selected[0]?.type === "yield" && selected[0].result.status === "ok"
            ? selected[0].result.value
            : undefined,
        );
        const checkout = placement?.outcome.ok === true ? placement.outcome.value.checkoutRoot : "";
        expect(checkout).not.toBe("");

        // The fragment's write happened in the managed checkout and is recorded
        // there, exactly as an authored one would be.
        expect(yield* readTextFile(join(checkout, "generated.md"))).toBe("from a fragment");
        expect(recordsOf(events, REPL_REPOSITORY_LOCAL).length).toBe(1);
        // And the generated `<Dir>` made nothing, in the managed checkout or
        // anywhere else.
        expect(yield* exists(join(checkout, "made"))).toBe(false);
        expect(yield* exists(join(fixture.checkout, "made"))).toBe(false);
      },
    ));

  it("retains an authored byte copy in a managed Repository", function* () {
    const fixture = yield* useFixture();
    const origin = yield* useOrigin(fixture);
    const source = [
      `<Repository name="project" url=${JSON.stringify(origin)}>`,
      '<File path="original.md">original</File>',
      '<File.Copy from="original.md" to="copy.md" />',
      "</Repository>",
    ].join("\n");
    const events = yield* submit(fixture, source, execution(), { initialized: 0 });
    const copies = recordsOf(events, REPL_REPOSITORY_LOCAL).flatMap((event) => {
      const record = parseReplLocalRecord(
        event.type === "yield" && event.result.status === "ok" ? event.result.value : undefined,
      );
      return record?.operation === "file-copy" ? [record] : [];
    });
    expect(copies).toHaveLength(1);
    expect(copies).toHaveLength(1);
    expect(copies[0]?.outcome).toEqual({ ok: true, value: undefined });
    const directory = copies[0]?.request.cwd;
    if (directory === undefined) {
      throw new Error("No managed copy directory");
    }
    expect(yield* readTextFile(join(directory, "copy.md"))).toBe("original");
  });
});

describe("1075 approved session asset beside a managed checkout", () => {
  it("denied direct Dir, approved copy and normalized relative guide use preserve their distinct policies", function* () {
    const fixture = yield* useFixture();
    const origin = yield* useOrigin(fixture);
    const source = join(fixture.root, "mock ü.html");
    yield* until(writeFile(source, "managed import bytes\n"));
    yield* useHostFiles();
    yield* useNormalizedOutput();
    yield* useNodeReplAssetImport();
    yield* Permissions.around({
      files: ([operation], next) => (operation === "absolute" ? false : next(operation)),
    });
    const held = yield* useHarness(undefined, {
      plugins: [replRepositoryPlugin(gitPlugin)],
      entryHost: nativeReplEntry(
        SUITE_HELPER,
        managedRoot(fixture),
        testManagedGitLockOptions().lockOpener,
      ),
    });
    const run = function* (source: string) {
      const admitted = yield* held.session.submit(source, undefined, undefined, true);
      if (!admitted.ok) {
        throw admitted.error;
      }
      const result = yield* admitted.value.join();
      const output = yield* admitted.value.output();
      if (!output.ok) {
        throw output.error;
      }
      return { result, output: output.value.output };
    };
    const direct = `<Dir path=${JSON.stringify(dirname(source))}><File path="mock ü.html" /></Dir>`;
    expect((yield* run(direct)).result.ok).toBe(false);
    const selection = yield* run(
      `<Repository name="import-project" url=${JSON.stringify(origin)} base="main" as="importCheckout" />`,
    );
    if (!selection.result.ok) {
      throw selection.result.error;
    }
    const data = yield* held.session.bindings();
    if (!data.ok || typeof data.value.importCheckout !== "string") {
      throw new Error("no selected checkout was returned");
    }
    const checkout = data.value.importCheckout;
    const workspace = yield* until(realpath(held.workspace));
    const address = relative(workspace, checkout);
    expect(isAbsolute(address)).toBe(false);
    expect(address.startsWith("..")).toBe(false);
    expect(checkout).not.toBe(join(fixture.root, "repositories"));
    const outsideAssets = join(address, "inputs", "mock ü.html").replaceAll("\\", "/");
    held.fake.script({
      reply: `<REPL.ImportAsset source={${JSON.stringify(source)}} destination={${JSON.stringify(outsideAssets)}} />`,
    });
    held.fake.script({ reply: "<Output>Refused.</Output>" });
    yield* held.owner.message("Import into the selected checkout");
    expect(held.owner.questions.asked).toBe(0);
    expect(yield* exists(join(checkout, "inputs", "mock ü.html"))).toBe(false);
    const destination = "assets/mock ü.html";
    held.fake.script({
      reply: `<REPL.ImportAsset source={${JSON.stringify(source)}} destination={${JSON.stringify(destination)}} />`,
    });
    held.fake.script({ reply: "<Output>Imported.</Output>" });
    const sending = yield* spawn(() =>
      held.owner.message("Copy this asset into the session assets folder"),
    );
    const changes = yield* held.owner.questions.changes;
    while (held.owner.questions.pending === undefined) {
      yield* changes.next();
    }
    expect(held.owner.questions.pending.message).toContain(join(workspace, destination));
    expect(held.owner.questions.pending.submit({ decision: "Import" }).kind).toBe("answered");
    const sent = yield* sending;
    if (!sent.ok) {
      throw sent.error;
    }
    expect(yield* readTextFile(join(workspace, destination))).toBe("managed import bytes\n");
    expect(yield* readTextFile(source)).toBe("managed import bytes\n");
    const saved = yield* records(held.execution);
    const imported = saved.find(
      (record) => record.kind === "control-outcome" && record.observed === destination,
    );
    expect(imported).toBeDefined();
    const guide = yield* readGuideChapter("Environment");
    if (!guide.ok) {
      throw guide.error;
    }
    const example = '<File path="mock ü.html" as="mock" />\n<Output>{mock}</Output>';
    expect(guide.value).toContain("<REPL.AssetDir>");
    const places: string[] = [];
    yield* API.Files.around({
      *readTextFile([input], next) {
        places.push(input.cwd);
        return yield* next(input);
      },
    });
    const journey = yield* run(
      `<REPL.AssetDir>${example}<File path="mock ü.html" as="restored" /></REPL.AssetDir>`,
    );
    if (!journey.result.ok) {
      throw journey.result.error;
    }
    expect(journey.output.trim()).toBe("managed import bytes");
    expect(places.map((path) => path.replaceAll("\\", "/"))).toEqual([
      join(held.workspace, "assets").replaceAll("\\", "/"),
      join(held.workspace, "assets").replaceAll("\\", "/"),
    ]);
    expect((yield* run(direct)).result.ok).toBe(false);
    expect(yield* Permissions.operations.files("absolute")).toBe(false);
    console.log(
      "1075_NORMALIZED_GUIDE=" +
        JSON.stringify({
          workspace,
          checkout,
          destination,
          output: journey.output,
          readDirectories: places,
        }),
    );
  });
});
