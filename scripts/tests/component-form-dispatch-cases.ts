import { it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { ensureDir, exists, writeTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const SHADOWING = "packages/core/src/components";

interface FormDispatchHost {
  readonly directory: string;
  run(args: string[], withoutRuntime?: boolean): Operation<{ code: number; output: string }>;
}

export function compiledFormDispatchCases(useHost: () => Operation<FormDispatchHost>): void {
  it("L4: loads a typed component and relative helper outside the source checkout", function* () {
    const { directory, run } = yield* useHost();
    yield* writeTextFile(
      join(directory, "helper.ts"),
      'export const value: string = "compiled-typed-component";',
    );
    yield* writeTextFile(
      join(directory, "Typed.ts"),
      'import { value } from "./helper.ts";\nexport default function*() { const typed: string = value; return typed; }',
    );
    const result = yield* run(["-e", "<Typed />", "--include", directory, "--raw"], true);
    expect(result).toEqual({
      code: 0,
      output: expect.stringContaining("compiled-typed-component"),
    });
  });

  it("reads the same way with the embedded default and with a second copy", function* () {
    const { directory, run } = yield* useHost();
    yield* writeTextFile(join(directory, "probe.txt"), "the authored bytes");

    // The embedded default, and then the same element with core's own component
    // sources on the search path — which resolves `<File>` to a repository
    // component loaded from disk, a second copy of the implementation.
    const embedded = yield* run(["-e", '<File path="probe.txt" />', "--raw"]);
    const loaded = yield* run([
      "-e",
      '<File path="probe.txt" />',
      "--include",
      join(REPOSITORY, SHADOWING),
      "--raw",
    ]);

    expect(embedded.code).toEqual(0);
    expect(embedded.output).toContain("the authored bytes");
    // The whole claim: the second copy reaches the same read.
    expect(loaded.code).toEqual(embedded.code);
    expect(loaded.output).toContain("the authored bytes");
    expect(loaded.output).not.toContain("without the invocation the engine issued");
  });

  it("keeps each form's contract when the implementation is a second copy", function* () {
    const { directory, run } = yield* useHost();
    yield* ensureDir(directory);
    yield* writeTextFile(join(directory, "doomed.md"), "obsolete");
    yield* writeTextFile(join(directory, "kept.md"), "kept");
    const search = join(REPOSITORY, SHADOWING);

    // A paired `<File>` still writes through the loaded copy.
    const wrote = yield* run([
      "-e",
      '<File path="written.md">from the second copy</File>',
      "--include",
      search,
      "--raw",
    ]);
    expect(wrote.code).toEqual(0);
    expect(yield* exists(join(directory, "written.md"))).toBe(true);

    // Self-closing `<File.Delete>` still deletes through it.
    const deleted = yield* run([
      "-e",
      '<File.Delete path="doomed.md" />',
      "--include",
      search,
      "--raw",
    ]);
    expect(deleted.code).toEqual(0);
    expect(yield* exists(join(directory, "doomed.md"))).toBe(false);

    // And the form it does not run is still refused, rather than deleting.
    const paired = yield* run([
      "-e",
      '<File.Delete path="kept.md">paired</File.Delete>',
      "--include",
      search,
      "--raw",
    ]);
    expect(paired.output).toContain("<File.Delete> is self-closing");
    expect(yield* exists(join(directory, "kept.md"))).toBe(true);
  });
}
