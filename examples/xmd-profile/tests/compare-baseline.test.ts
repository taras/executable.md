import { ensureDir, readTextFile, walk, writeTextFile } from "@effectionx/fs";
import { describe, it } from "@executablemd/test-support/bdd";
import { cliRuntime, runCli } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { each } from "effection";
import type { Operation } from "effection";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runtime } from "../baseline.ts";
import { layerValues, measures, parseBaseline, renderBaseline } from "../lib/baseline.ts";
import type { CallCounts } from "../lib/calls.ts";

const PLUGIN = fileURLToPath(new URL("../plugin.ts", import.meta.url));

function counts(effection: number, core: number, tiny: number): CallCounts {
  return {
    total: effection + core + tiny,
    functions: [
      { name: "trap", source: "npm:effection/trap.js", layer: "effection", calls: effection },
      { name: "expandEach", source: "xmd:core/src/expand.ts", layer: "xmd core", calls: core },
      { name: "parse", source: "npm:zod/index.js", layer: "npm zod", calls: tiny },
    ],
  };
}

const SMALL = counts(100, 50, 1);
const BASE_LARGE = counts(400, 200, 1);
const CANDIDATE_LARGE = counts(490, 200, 31);
const SAVED_LARGE = counts(370, 200, 1);
const ELSEWHERE = "deno 0.0.0 on plan9 mips";

interface Capture {
  readonly label: string;
  readonly counts: CallCounts;
  readonly runtime?: string;
  readonly layer?: string;
}

function* captureFiles(dir: string, captures: readonly Capture[]): Generator<[string, string]> {
  for (const capture of captures) {
    const shaped =
      capture.layer === undefined
        ? capture.counts
        : {
            ...capture.counts,
            functions: capture.counts.functions.map((row) =>
              row.name === "parse" ? { ...row, layer: capture.layer ?? row.layer } : row,
            ),
          };
    yield [`${dir}/${capture.label}.calls.json`, JSON.stringify(shaped)];
    const receipt = { label: capture.label, mode: "calls", runtime: capture.runtime };
    yield [`${dir}/${capture.label}.json`, JSON.stringify(receipt)];
  }
}

function fixtures(root: string): Map<string, string> {
  const here = runtime();
  const saved = layerValues([
    { counts: SMALL, units: 10 },
    { counts: SAVED_LARGE, units: 40 },
  ]);
  const baseline = renderBaseline({
    version: 1,
    title: "fixture workload",
    runtime: here,
    tolerance: 1,
    units: [10, 40],
    measures: measures(saved),
  });
  const pair = (large: CallCounts, extra: Partial<Capture> = {}) => [
    { label: "w-10", counts: SMALL, runtime: here, ...extra },
    { label: "w-40", counts: large, runtime: here, ...extra },
  ];
  return new Map<string, string>([
    ["w.baseline.md", baseline],
    ...captureFiles("base", pair(BASE_LARGE)),
    ...captureFiles("candidate", pair(CANDIDATE_LARGE)),
    // Receipts written before captures recorded the runtime.
    ...captureFiles("legacy", pair(BASE_LARGE, { runtime: undefined })),
    ...captureFiles("elsewhere", pair(BASE_LARGE, { runtime: ELSEWHERE })),
    ...captureFiles("upgraded", pair(CANDIDATE_LARGE, { runtime: ELSEWHERE })),
    ...captureFiles("relayered", pair(CANDIDATE_LARGE, { layer: "npm zod v4" })),
    ...captureFiles("renamed", [
      { label: "w-10", counts: SMALL, runtime: here },
      { label: "other-40", counts: CANDIDATE_LARGE, runtime: here },
    ]),
    ["render.md", RENDER],
    ["legacy.md", render(sides("legacy"), CANDIDATE)],
    ["upgraded.md", render(sides("elsewhere"), sides("upgraded"))],
    ["bind.test.md", bind(root)],
  ]);
}

const sides = (dir: string, large = "w-40") =>
  `[{calls: "${dir}/w-10.calls.json", units: 10}, {calls: "${dir}/${large}.calls.json", units: 40}]`;
const single = (dir: string) => `[{calls: "${dir}/w-10.calls.json"}]`;
const BASE = sides("base");
const CANDIDATE = sides("candidate");

const render = (base: string, candidate: string) =>
  `<Profile.CompareBaseline path="w.baseline.md" base={${base}} candidate={${candidate}} />
`;
const RENDER = render(BASE, CANDIDATE);

// AssertThrows sits inside TempDir, as in the journeys, so the refusals name
// their fixtures by absolute path.
const refused = (name: string, message: string, props: string) => `
<Test name="${name}">
  <TempDir>
    <AssertThrows message={${message}}>
      <Profile.CompareBaseline ${props} />
    </AssertThrows>
  </TempDir>
</Test>
`;

function bind(root: string): string {
  const at = (dir: string) => `${root}/${dir}`;
  const saved = `path="${root}/w.baseline.md"`;
  const base = `base={${sides(at("base"))}}`;
  const candidate = `candidate={${sides(at("candidate"))}}`;
  return [
    `<Test name="binds one row per measure with three values">
  <Profile.CompareBaseline path="w.baseline.md" base={${BASE}} candidate={${CANDIDATE}} as="compared" />
  <AssertEquals actual={compared.units} expected={[10, 40]} />
  <AssertEquals actual={compared.rows.length} expected={5} />
  <AssertEquals actual={compared.rows[0].name} expected="calls per unit: total" />
  <AssertEquals actual={compared.rows[0].saved} expected={14} />
  <AssertEquals actual={compared.rows[0].base} expected={15} />
  <AssertEquals actual={compared.rows[0].candidate} expected={19} />
  <AssertEquals actual={compared.rows[3].name} expected="calls per unit: other layers" />
  <AssertEquals actual={compared.rows[3].candidate} expected={1} />
  <AssertEquals actual={compared.runtime} expected={{baseline: "${runtime()}", base: "${runtime()}", candidate: "${runtime()}"}} />
  <AssertEquals actual={compared.status} expected={{fresh: "verified", saved: "verified"}} />
</Test>
<Test name="an older base receipt without a runtime leaves the comparison unverified">
  <Profile.CompareBaseline path="w.baseline.md" base={${sides("legacy")}} candidate={${CANDIDATE}} as="compared" />
  <AssertEquals actual={compared.runtime} expected={{baseline: "${runtime()}", base: null, candidate: "${runtime()}"}} />
  <AssertEquals actual={compared.status} expected={{fresh: "unverified", saved: "unverified"}} />
  <AssertEquals actual={compared.rows[0].saved} expected={14} />
  <AssertEquals actual={compared.rows[0].base} expected={15} />
  <AssertEquals actual={compared.rows[0].candidate} expected={19} />
</Test>
<Test name="an older base and a candidate on another runtime leave the saved baseline not comparable">
  <Profile.CompareBaseline path="w.baseline.md" base={${sides("legacy")}} candidate={${sides("upgraded")}} as="compared" />
  <AssertEquals actual={compared.runtime} expected={{baseline: "${runtime()}", base: null, candidate: "${ELSEWHERE}"}} />
  <AssertEquals actual={compared.status} expected={{fresh: "unverified", saved: "not comparable"}} />
</Test>
<Test name="fresh captures on a common runtime other than the baseline's still compare">
  <Profile.CompareBaseline path="w.baseline.md" base={${sides("elsewhere")}} candidate={${sides("upgraded")}} as="compared" />
  <AssertEquals actual={compared.runtime} expected={{baseline: "${runtime()}", base: "${ELSEWHERE}", candidate: "${ELSEWHERE}"}} />
  <AssertEquals actual={compared.status} expected={{fresh: "verified", saved: "not comparable"}} />
  <AssertEquals actual={compared.rows[0].saved} expected={14} />
  <AssertEquals actual={compared.rows[0].base} expected={15} />
  <AssertEquals actual={compared.rows[0].candidate} expected={19} />
</Test>
`,
    refused(
      "missing baseline",
      `"There is no baseline at ${at("absent.md")}."`,
      `path="${at("absent.md")}" ${base} ${candidate}`,
    ),
    refused(
      "missing capture",
      `"There is no candidate capture at ${at("gone/w-10.calls.json")}."`,
      `${saved} ${base} candidate={${sides(at("gone"))}}`,
    ),
    refused(
      "different units",
      `"The candidate captures were taken at units [], and the baseline at ${at("w.baseline.md")} at [10,40]."`,
      `${saved} ${base} candidate={${single(at("candidate"))}}`,
    ),
    refused(
      "base and candidate on different runtimes",
      `"The base capture w-10 ran on ${ELSEWHERE}, and the candidate capture w-10 ran on ${runtime()}."`,
      `${saved} base={${sides(at("elsewhere"))}} ${candidate}`,
    ),
    refused(
      "an older base beside candidates on different runtimes",
      `"The candidate capture w-10 ran on ${runtime()}, and the candidate capture w-40 ran on ${ELSEWHERE}."`,
      `${saved} base={${sides(at("legacy"))}} candidate={[{calls: "${at("candidate")}/w-10.calls.json", units: 10}, {calls: "${at("upgraded")}/w-40.calls.json", units: 40}]}`,
    ),
    refused(
      "different workload",
      `"The base capture w-40 and the candidate capture other-40 name different workloads."`,
      `${saved} ${base} candidate={${sides(at("renamed"), "other-40")}}`,
    ),
    refused(
      "different layers",
      '"The captures define layers differently: `parse npm:zod/index.js` is in layer `npm zod` in the base capture and `npm zod v4` in the candidate capture."',
      `${saved} ${base} candidate={${sides(at("relayered"))}}`,
    ),
  ].join("");
}

function* snapshot(root: string): Operation<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of yield* each(walk(root))) {
    if (entry.isFile) {
      files.set(entry.path, yield* readTextFile(entry.path));
    }
    yield* each.next();
  }
  return files;
}

function* useFixtures(): Operation<string> {
  const root = yield* useTempDirectory("xmd-compare-baseline-");
  for (const [path, text] of fixtures(root)) {
    yield* ensureDir(dirname(join(root, path)));
    yield* writeTextFile(join(root, path), text);
  }
  return root;
}

function xmd(root: string, update: "0" | "1", command: "run" | "test", document: string) {
  return runCli([command, "--plugin", PLUGIN, document], {
    cwd: root,
    env: { XMD_PROFILE_UPDATE: update, NO_COLOR: "1" },
    inheritEnv: true,
    preparedDeno: true,
  }).join();
}

describe("profile baseline commands", () => {
  it("Profile.CompareBaseline renders and binds three columns and writes nothing, even with XMD_PROFILE_UPDATE=1", function* () {
    const root = yield* useFixtures();
    const before = yield* snapshot(root);
    assert.ok(before.size > 0);

    const rendered = yield* xmd(root, "1", "run", "render.md");
    assert.equal(rendered.code, 0, rendered.stderr);
    assert.match(
      rendered.stdout,
      /\| Measure \| Saved baseline \| Fresh base \| Fresh candidate \|/,
    );
    for (const row of [
      "| calls per unit: total | 14 | 15 | 19 |",
      "| calls per unit: effection | 9 | 10 | 13 |",
      "| calls per unit: xmd core | 5 | 5 | 5 |",
      "| calls per unit: other layers | 0 | 0 | 1 |",
      "| fixed calls: total | 11 | 1 | -39 |",
    ]) {
      assert.ok(rendered.stdout.includes(row), `${row} in:\n${rendered.stdout}`);
    }

    assert.ok(rendered.stdout.includes(`- Fresh base: ran on ${runtime()}`), rendered.stdout);
    assert.match(rendered.stdout, /Every receipt records the runtime the baseline was recorded on/);

    const legacy = yield* xmd(root, "1", "run", "legacy.md");
    assert.equal(legacy.code, 0, legacy.stderr);
    assert.match(
      legacy.stdout,
      /\| Measure \| Saved baseline \(unverified\) \| Fresh base \(runtime unverified\) \| Fresh candidate \|/,
    );
    assert.match(
      legacy.stdout,
      /- Fresh base: runtime not recorded in every receipt, so unverified/,
    );
    assert.match(legacy.stdout, /does not verify that the columns ran on the same runtime/);
    assert.ok(legacy.stdout.includes("| calls per unit: total | 14 | 15 | 19 |"), legacy.stdout);

    const upgraded = yield* xmd(root, "1", "run", "upgraded.md");
    assert.equal(upgraded.code, 0, upgraded.stderr);
    assert.match(
      upgraded.stdout,
      /\| Measure \| Saved baseline \(not comparable\) \| Fresh base \| Fresh candidate \|/,
    );
    assert.ok(
      upgraded.stdout.includes(
        `The saved baseline was recorded on ${runtime()} and the fresh captures ran on ${ELSEWHERE}, so the saved column is not comparable with them. The fresh base and candidate columns still compare with each other.`,
      ),
      upgraded.stdout,
    );
    assert.ok(
      upgraded.stdout.includes("| calls per unit: total | 14 | 15 | 19 |"),
      upgraded.stdout,
    );

    const bound = yield* xmd(root, "1", "test", "bind.test.md");
    assert.equal(bound.code, 0, `${bound.stdout}\n${bound.stderr}`);

    assert.deepEqual(yield* snapshot(root), before);
  });

  it("Profile.Baseline records the host's runtime and compares only with a baseline recorded there", function* () {
    const root = yield* useFixtures();
    const baseline = (path: string) => `<Profile.Baseline path="${path}" captures={${BASE}} />\n`;
    yield* writeTextFile(join(root, "here.md"), baseline("here.baseline.md"));
    yield* writeTextFile(join(root, "elsewhere.md"), baseline("elsewhere.baseline.md"));

    const updated = yield* xmd(root, "1", "run", "here.md");
    assert.equal(updated.code, 0, updated.stderr);
    const recorded = parseBaseline(yield* readTextFile(join(root, "here.baseline.md")));
    assert.equal(recorded.runtime, runtime());
    assert.ok(recorded.runtime.startsWith(`${cliRuntime()} `), recorded.runtime);

    const same = yield* xmd(root, "0", "run", "here.md");
    assert.equal(same.code, 0, same.stderr);
    assert.match(same.stdout, /same amount of work as recorded/);

    yield* writeTextFile(
      join(root, "elsewhere.baseline.md"),
      renderBaseline({ ...recorded, runtime: ELSEWHERE }),
    );
    const elsewhere = yield* xmd(root, "0", "run", "elsewhere.md");
    assert.equal(elsewhere.code, 0, elsewhere.stderr);
    assert.match(elsewhere.stdout, /was not compared/);
    assert.doesNotMatch(elsewhere.stdout, /same amount of work as recorded/);
  });
});
