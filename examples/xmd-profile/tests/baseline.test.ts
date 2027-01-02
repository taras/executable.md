import { describe, it } from "@executablemd/test-support/bdd";
import assert from "node:assert/strict";
import {
  Baseline,
  check,
  layerDisagreement,
  layerValues,
  measures,
  namedLayers,
  paired,
  parseBaseline,
  renderBaseline,
  renderCheck,
  renderPaired,
  runtimes,
} from "../lib/baseline.ts";
import type { CallCounts } from "../lib/calls.ts";

function counts(effection: number, core: number, tiny: number): CallCounts {
  return {
    total: effection + core + tiny,
    functions: [
      {
        name: "trap",
        source: "npm:effection/esm/lib/trap.js",
        layer: "effection",
        calls: effection,
      },
      { name: "expandEach", source: "xmd:core/src/expand.ts", layer: "xmd core", calls: core },
      { name: "parse", source: "npm:zod/index.js", layer: "npm zod", calls: tiny },
    ],
  };
}

const SMALL = counts(600, 399, 1);
const LARGE = counts(2400, 1596, 2);

function recorded(): Baseline {
  return {
    version: 1,
    title: "loop of json",
    runtime: "deno 2.9.7",
    tolerance: 1,
    units: [],
    measures: measures(layerValues([{ counts: SMALL }])),
  };
}

describe("call-count baselines", () => {
  it("one capture gives calls by layer, with small layers grouped", function* () {
    assert.deepEqual(measures(layerValues([{ counts: SMALL }])), [
      { name: "calls: total", value: 1000 },
      { name: "calls: effection", value: 600 },
      { name: "calls: xmd core", value: 399 },
      { name: "calls: other layers", value: 1 },
    ]);
  });

  it("two captures give calls per unit and the fixed cost", function* () {
    const values = layerValues([
      { counts: SMALL, units: 100 },
      { counts: LARGE, units: 400 },
    ]);
    assert.deepEqual(measures(values), [
      { name: "calls per unit: total", value: 9.993 },
      { name: "calls per unit: effection", value: 6 },
      { name: "calls per unit: xmd core", value: 3.99 },
      { name: "calls per unit: other layers", value: 0.003 },
      { name: "fixed calls: total", value: 0.667 },
    ]);
  });

  it("captures without usable units are refused", function* () {
    assert.throws(() => layerValues([]));
    assert.throws(() => layerValues([{ counts: SMALL }, { counts: LARGE }]));
    assert.throws(() =>
      layerValues([
        { counts: SMALL, units: 400 },
        { counts: LARGE, units: 100 },
      ]),
    );
  });

  it("a check reuses the layers the baseline named", function* () {
    const baseline = recorded();
    assert.deepEqual(namedLayers(baseline), ["effection", "xmd core"]);
    const grown = measures(layerValues([{ counts: counts(600, 399, 300) }]), namedLayers(baseline));
    assert.deepEqual(grown.at(-1), { name: "calls: other layers", value: 300 });
  });

  it("a measure beyond the tolerance shifts in either direction", function* () {
    const baseline = recorded();
    const same = check(baseline, measures(layerValues([{ counts: SMALL }])), "deno 2.9.7");
    assert.equal(same.shifted, false);
    assert.match(
      renderCheck("baselines/loop.md", same),
      /same amount of work as recorded, which does not show that it takes the same time/,
    );
    for (const effection of [620, 580]) {
      const moved = check(
        baseline,
        measures(layerValues([{ counts: counts(effection, 399, 1) }]), namedLayers(baseline)),
        "deno 2.9.7",
      );
      assert.equal(moved.shifted, true);
      const names = moved.rows.filter((row) => row.shifted).map((row) => row.name);
      assert.deepEqual(names, ["calls: total", "calls: effection"]);
    }
    const within = check(
      baseline,
      measures(layerValues([{ counts: counts(605, 399, 1) }]), namedLayers(baseline)),
      "deno 2.9.7",
    );
    assert.equal(within.shifted, false);
  });

  it("a different runtime is reported as not comparable", function* () {
    const result = check(recorded(), measures(layerValues([{ counts: SMALL }])), "deno 3.0.0");
    assert.equal(result.comparable, false);
    assert.equal(result.shifted, false);
    assert.match(renderCheck("baselines/loop.md", result), /was not compared/);
  });

  it("a baseline document round-trips through its data block", function* () {
    const baseline = recorded();
    const document = renderBaseline(baseline);
    assert.match(document, /\| calls: effection \| 600 \|/);
    assert.match(document, /^# Call-count baseline: loop of json/);
    assert.match(document, /a reason to look, not a verdict/);
    assert.deepEqual(parseBaseline(document), baseline);
    assert.throws(() => parseBaseline("# no data here"));
  });

  it("the rendered check lists only the shifted measures", function* () {
    const baseline = recorded();
    const moved = check(
      baseline,
      measures(layerValues([{ counts: counts(620, 399, 1) }]), namedLayers(baseline)),
      "deno 2.9.7",
    );
    const text = renderCheck("baselines/loop.md", moved);
    assert.match(text, /2 of 4 measures shifted/);
    assert.match(text, /A count is not a duration, so measure the time/);
    assert.match(text, /\| calls: effection \| 600 \| 620 \| \+3\.33% \|/);
    assert.doesNotMatch(text, /xmd core/);
  });

  it("a paired comparison lays the saved, base and candidate values side by side", function* () {
    const baseline = recorded();
    const rows = paired(
      baseline,
      layerValues([{ counts: SMALL }]),
      layerValues([{ counts: counts(620, 399, 40) }]),
    );
    assert.deepEqual(rows, [
      { name: "calls: total", saved: 1000, base: 1000, candidate: 1059 },
      { name: "calls: effection", saved: 600, base: 600, candidate: 620 },
      { name: "calls: xmd core", saved: 399, base: 399, candidate: 399 },
      { name: "calls: other layers", saved: 1, base: 1, candidate: 40 },
    ]);
    const text = renderPaired(
      "baselines/loop.md",
      baseline,
      runtimes("deno 2.9.7", [
        { side: "base", label: "loop", runtime: "deno 2.9.7" },
        { side: "candidate", label: "loop", runtime: "deno 2.9.7" },
      ]),
      rows,
    );
    assert.match(text, /\| Measure \| Saved baseline \| Fresh base \| Fresh candidate \|/);
    assert.match(text, /\| calls: other layers \| 1 \| 1 \| 40 \|/);
    assert.match(text, /reads only; it neither passes nor fails, and writes nothing/);
  });

  it("a layer the baseline named but a side never ran reads as zero", function* () {
    const rows = paired(
      recorded(),
      layerValues([{ counts: SMALL }]),
      layerValues([{ counts: counts(600, 0, 1) }]),
    );
    assert.deepEqual(
      rows.find((row) => row.name === "calls: xmd core"),
      { name: "calls: xmd core", saved: 399, base: 399, candidate: 0 },
    );
  });

  it("receipts that record the baseline's runtime on both sides verify every column", function* () {
    assert.deepEqual(
      runtimes("deno 2.9.7", [
        { side: "base", label: "a", runtime: "deno 2.9.7" },
        { side: "base", label: "b", runtime: "deno 2.9.7" },
        { side: "candidate", label: "a", runtime: "deno 2.9.7" },
      ]),
      {
        runtime: { baseline: "deno 2.9.7", base: "deno 2.9.7", candidate: "deno 2.9.7" },
        status: { fresh: "verified", saved: "verified" },
      },
    );
  });

  it("an older receipt without a runtime is unknown, not verified", function* () {
    assert.deepEqual(
      runtimes("deno 2.9.7", [
        { side: "base", label: "a", runtime: null },
        { side: "base", label: "b", runtime: "deno 2.9.7" },
        { side: "candidate", label: "a", runtime: "deno 2.9.7" },
      ]),
      {
        runtime: { baseline: "deno 2.9.7", base: null, candidate: "deno 2.9.7" },
        status: { fresh: "unverified", saved: "unverified" },
      },
    );
    assert.deepEqual(
      runtimes("deno 2.9.7", [
        { side: "base", label: "a", runtime: null },
        { side: "candidate", label: "a", runtime: null },
      ]).status,
      { fresh: "unverified", saved: "unverified" },
    );
  });

  it("fresh captures on a common runtime other than the baseline's leave only the saved column not comparable", function* () {
    const upgraded = runtimes("deno 2.9.7", [
      { side: "base", label: "a", runtime: "deno 2.10.0" },
      { side: "candidate", label: "a", runtime: "deno 2.10.0" },
    ]);
    assert.deepEqual(upgraded, {
      runtime: { baseline: "deno 2.9.7", base: "deno 2.10.0", candidate: "deno 2.10.0" },
      status: { fresh: "verified", saved: "not comparable" },
    });
    const text = renderPaired("baselines/loop.md", recorded(), upgraded, [
      { name: "calls: total", saved: 1000, base: 1000, candidate: 1059 },
    ]);
    assert.match(
      text,
      /\| Measure \| Saved baseline \(not comparable\) \| Fresh base \| Fresh candidate \|/,
    );
    assert.match(text, /\| calls: total \| 1,000 \| 1,000 \| 1,059 \|/);
    assert.match(text, /recorded on deno 2.9.7 and the fresh captures ran on deno 2.10.0/);
    assert.deepEqual(
      runtimes("deno 2.9.7", [
        { side: "base", label: "a", runtime: null },
        { side: "candidate", label: "a", runtime: "deno 2.10.0" },
      ]).status,
      { fresh: "unverified", saved: "not comparable" },
    );
  });

  it("partially recorded runtime on both sides explains a saved runtime mismatch", function* () {
    const mixed = runtimes("old", [
      { side: "base", label: "a", runtime: null },
      { side: "base", label: "b", runtime: "new" },
      { side: "candidate", label: "a", runtime: null },
      { side: "candidate", label: "b", runtime: null },
    ]);
    const text = renderPaired("loop.md", recorded(), mixed, []);
    assert.match(text, /different from the saved baseline/);
    assert.doesNotMatch(text, /ran on null/);
  });

  it("recorded runtimes that disagree across the fresh captures are refused", function* () {
    assert.throws(
      () =>
        runtimes("deno 2.9.7", [
          { side: "base", label: "a", runtime: "deno 2.9.7" },
          { side: "base", label: "b", runtime: null },
          { side: "candidate", label: "a", runtime: "deno 2.10.0" },
        ]),
      {
        message:
          "The base capture a ran on deno 2.9.7, and the candidate capture a ran on deno 2.10.0.",
      },
    );
  });

  it("a function placed in two layers is reported as a layer disagreement", function* () {
    const both = [
      { side: "base", counts: SMALL },
      { side: "candidate", counts: LARGE },
    ];
    assert.equal(layerDisagreement(both), null);
    const moved: CallCounts = {
      ...SMALL,
      functions: SMALL.functions.map((row) =>
        row.name === "parse" ? { ...row, layer: "npm zod v4" } : row,
      ),
    };
    assert.equal(
      layerDisagreement([
        { side: "base", counts: SMALL },
        { side: "candidate", counts: moved },
      ]),
      "`parse npm:zod/index.js` is in layer `npm zod` in the base capture and `npm zod v4` in the candidate capture",
    );
  });

  it("other layers remain visible but cannot fail a comparison", function* () {
    const baseline = recorded();
    const changed = baseline.measures.map((row) =>
      row.name.endsWith(": other layers") ? { ...row, value: 999 } : row,
    );
    const result = check(baseline, changed, "deno 2.9.7");
    assert.equal(result.shifted, false);
    assert.equal(result.rows.find((row) => row.name === "calls: other layers")?.measured, 999);
  });
});
