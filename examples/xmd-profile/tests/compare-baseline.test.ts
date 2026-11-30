import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runtime } from "../baseline.ts";
import { layerValues, measures, renderBaseline } from "../lib/baseline.ts";
import type { CallCounts } from "../lib/calls.ts";

const CLI = fileURLToPath(new URL("../../../packages/cli/src/deno.ts", import.meta.url));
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
    ...captureFiles("stale", [{ label: "w-10", counts: SMALL }]),
    ...captureFiles("elsewhere", pair(BASE_LARGE, { runtime: "deno 0.0.0 on plan9 mips" })),
    ...captureFiles("relayered", pair(CANDIDATE_LARGE, { layer: "npm zod v4" })),
    ...captureFiles("renamed", [
      { label: "w-10", counts: SMALL, runtime: here },
      { label: "other-40", counts: CANDIDATE_LARGE, runtime: here },
    ]),
    ["render.md", RENDER],
    ["bind.test.md", bind(root)],
  ]);
}

const sides = (dir: string, large = "w-40") =>
  `[{calls: "${dir}/w-10.calls.json", units: 10}, {calls: "${dir}/${large}.calls.json", units: 40}]`;
const single = (dir: string) => `[{calls: "${dir}/w-10.calls.json"}]`;
const BASE = sides("base");
const CANDIDATE = sides("candidate");

const RENDER = `<Profile.CompareBaseline path="w.baseline.md" base={${BASE}} candidate={${CANDIDATE}} />
`;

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
      "receipt without runtime",
      `"The candidate receipt ${at("stale/w-10.json")} records no runtime. Capture it again with this plugin."`,
      `${saved} ${base} candidate={${single(at("stale"))}}`,
    ),
    refused(
      "different units",
      `"The candidate captures were taken at units [], and the baseline at ${at("w.baseline.md")} at [10,40]."`,
      `${saved} ${base} candidate={${single(at("candidate"))}}`,
    ),
    refused(
      "different runtime",
      `"The base capture w-10 ran on deno 0.0.0 on plan9 mips, and the baseline at ${at("w.baseline.md")} was recorded on ${runtime()}."`,
      `${saved} base={${sides(at("elsewhere"))}} ${candidate}`,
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

async function snapshot(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      files.set(path, await readFile(path, "utf8"));
    }
  }
  return files;
}

async function xmd(root: string, ...args: string[]) {
  const command = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-all",
      "--cached-only",
      "--frozen",
      "--node-modules-dir=none",
      CLI,
      ...args,
    ],
    cwd: root,
    env: { XMD_PROFILE_UPDATE: "1", NO_COLOR: "1" },
    stdout: "piped",
    stderr: "piped",
  });
  const { code, stdout, stderr } = await command.output();
  const decode = new TextDecoder();
  return { code, stdout: decode.decode(stdout), stderr: decode.decode(stderr) };
}

Deno.test("Profile.CompareBaseline renders and binds three columns and writes nothing, even with XMD_PROFILE_UPDATE=1", async () => {
  const root = await mkdtemp(join(tmpdir(), "xmd-compare-baseline-"));
  try {
    for (const [path, text] of fixtures(root)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    const before = await snapshot(root);

    const rendered = await xmd(root, "run", "--plugin", PLUGIN, "render.md");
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

    const bound = await xmd(root, "test", "--plugin", PLUGIN, "bind.test.md");
    assert.equal(bound.code, 0, `${bound.stdout}\n${bound.stderr}`);

    assert.deepEqual(await snapshot(root), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
