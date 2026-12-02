---
props: {}
---

# Tier CT — xmd run target selection

`<XMD.Run>` captures the source CLI process.
`<Execution host="run">` exercises document behavior through the run host.
Fixture references resolve from the repository root.

<Test name="CT7: an explicit run executes one target and excludes both siblings">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/report.md#Beta" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="PREAMBLE_MARKER" />
    <AssertStringIncludes actual={output} expected="BETA_MARKER" />
    <AssertStringIncludes actual={output} expected="NESTED_MARKER" />
    <AssertEquals actual={output.includes("ALPHA_MARKER")} expected={false} />
    <AssertEquals actual={output.includes("GAMMA_MARKER")} expected={false} />
  </Execution>
</Test>

<Test name="CT9: a trailing wildcard resolving to one target executes that target">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/report.md#Al*" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="ALPHA_MARKER" />
    <AssertEquals actual={output.includes("BETA_MARKER")} expected={false} />
  </Execution>
</Test>

<Test name="CT9: an embedded wildcard resolving to one target executes that target">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/report.md#G*a" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="GAMMA_MARKER" />
  </Execution>
</Test>

<Test name="CT9: a recursive wildcard resolving to one target executes that target">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/report.md#**/Nested" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="NESTED_MARKER" />
    <AssertEquals actual={output.includes("ALPHA_MARKER")} expected={false} />
  </Execution>
</Test>

<Test name="CT10b: a document with no targets says so instead of listing none">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/doc.md#Any" as="child">

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={false} />
    <AssertStringIncludes actual={child.result.error.message} expected={'"Any" matches no document target.'} />
    <AssertStringIncludes actual={child.result.error.message} expected="The document has no targets." />
    <AssertEquals actual={child.result.error.message.includes("Available targets:")} expected={false} />
  </Execution>
</Test>

<Test name="CT10b: CLI formats and writes the empty target catalog to stderr">
  <Dir path="packages/cli/tests/document-suites/targets">
    <XMD.Run args={["doc.md#Any", "--raw"]} as="result" />

    <AssertEquals actual={result.exitCode} expected={1} />
    <AssertStringIncludes actual={result.stderr} expected={'"Any" matches no document target.\nThe document has no targets.'} />
    <AssertEquals actual={result.stderr.includes("Available targets:")} expected={false} />
  </Dir>
</Test>

<Test name="CT13a: a heading holding a slash runs through its reference">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/exotic.md#a%2Fb" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="SLASH_MARKER" />
  </Execution>
</Test>

<Test name="CT13a: a heading holding a star runs through its reference">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/exotic.md#star%2A" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="STAR_MARKER" />
  </Execution>
</Test>

<Test name="CT13a: a heading holding a hash runs through its reference">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/exotic.md#hash%23tag" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="HASH_MARKER" />
  </Execution>
</Test>

<Test name="CT13b: a heading holding a percent runs through its reference">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/exotic.md#pct%25value" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="PCT_MARKER" />
  </Execution>
</Test>

<Test name="CT13b: a heading holding whitespace runs through its reference">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/exotic.md#two%20words" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="SPACE_MARKER" />
  </Execution>
</Test>

<Test name="CT13b: a heading holding Unicode runs through its reference">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/exotic.md#%C3%9Cn%C3%AFc%C3%B8d%C3%A9" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="UNICODE_MARKER" />
  </Execution>
</Test>

<Test name="CT16: a target failure outranks an invalid props schema and runs nothing">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/broken-schema.md#Absent" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={false} />
    <AssertStringIncludes actual={child.result.error.message} expected={'"Absent" matches no document target.'} />
    <AssertStringIncludes actual={child.result.error.message} expected="Kept" />
    <AssertEquals actual={child.result.error.message.includes("invalid props schema")} expected={false} />
    <AssertEquals actual={output.includes("KEPT_EFFECT_MARKER")} expected={false} />
  </Execution>
</Test>

<Test name="CT16: a target the document offers lets the schema failure be reported">
  <Execution host="run" target="packages/cli/tests/document-suites/targets/broken-schema.md#Kept" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={false} />
    <AssertStringIncludes actual={child.result.error.message} expected="invalid props schema" />
    <AssertEquals actual={child.result.error.message.includes("matches no document target")} expected={false} />
    <AssertEquals actual={output.includes("KEPT_EFFECT_MARKER")} expected={false} />
  </Execution>
</Test>

<Test name="CT1: help lists full canonical references in source order">
  <File path="packages/cli/tests/document-suites/targets/report.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["doc.md", "--help"]} as="help" />
    <AssertEquals actual={help.exitCode} expected={0} />
    <AssertEquals
  actual={help.stdout.slice(help.stdout.indexOf("Targets in ")).trimEnd()}
  expected={[
    "Targets in doc.md",
    "",
    "  doc.md#Alpha",
    "      ALPHA_MARKER",
    "",
    "  doc.md#Beta",
    "      BETA_MARKER",
    "",
    "  doc.md#Beta/Nested",
    "      NESTED_MARKER",
    "",
    "  doc.md#Gamma",
    "      GAMMA_MARKER",
  ].join("\n")}
/>
  </TempDir>
</Test>

<Test name="CT2: two sections with one canonical path are two rows, described apart">
  <File path="packages/cli/tests/document-suites/targets/catalog.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["doc.md", "--help"]} as="help" />
    <AssertEquals actual={help.exitCode} expected={0} />
    <AssertEquals
  actual={help.stdout.slice(help.stdout.indexOf("Targets in ")).trimEnd()}
  expected={[
    "Targets in doc.md",
    "",
    "  doc.md#Same",
    "      The first section under this canonical path.",
    "",
    "  doc.md#Same",
    "      The second section under the very same path.",
    "",
    "  doc.md#Quiet",
  ].join("\n")}
/>
  </TempDir>
</Test>

<Test name="CT3: a document with no targets has no target section at all">
  <File path="packages/cli/tests/document-suites/targets/doc.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["doc.md", "--help"]} as="help" />
    <AssertEquals actual={help.exitCode} expected={0} />
    <AssertEquals actual={help.stdout.includes("Targets in")} expected={false} />
    <AssertStringIncludes actual={help.stdout} expected={"Usage: xmd run [OPTIONS] [path]"} />
  </TempDir>
</Test>

<Test name="CT5b: an unreadable reference and a missing file fail help too">
  <File path="packages/cli/tests/document-suites/targets/report.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["%zz.md", "--help"]} as="malformed" />
    <AssertEquals actual={malformed.exitCode} expected={1} />
    <AssertStringIncludes actual={malformed.stderr} expected={"Invalid document reference"} />
    <AssertEquals actual={malformed.stdout} expected={""} />

    <XMD.Run args={["absent.md", "--help"]} as="missing" />
    <AssertEquals actual={missing.exitCode} expected={1} />
    <AssertEquals actual={missing.stdout} expected={""} />
  </TempDir>
</Test>

<Test name="CT5e: a schema-invalid document fails help and describes nothing">
  <File path="packages/cli/tests/document-suites/targets/invalid-props.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["doc.md", "--help"]} as="help" />
    <AssertEquals actual={help.exitCode} expected={1} />
    <AssertStringIncludes actual={help.stderr} expected={"invalid props schema"} />
    <AssertEquals actual={help.stdout} expected={""} />
    <Glob include={["schema-effect.txt"]} as="effects" />
    <AssertEquals actual={effects.length} expected={0} />
  </TempDir>
</Test>

<Test name="CT6a: a literal % is escape syntax, so its raw spelling is not a path">
  <File path="packages/cli/tests/document-suites/targets/invalid-percent-escape.md" as="fixture0" />
  <TempDir>
    <File path="pct%zz.md">{fixture0}</File>

    <XMD.Run args={["pct%25zz.md", "--help"]} as="encoded" />
    <AssertEquals actual={encoded.exitCode} expected={0} />
    <AssertEquals
  actual={encoded.stdout.slice(encoded.stdout.indexOf("Targets in ")).trimEnd()}
  expected={[
    "Targets in pct%zz.md",
    "",
    "  pct%25zz.md#Alpha",
    "      RAW_PCT_MARKER",
  ].join("\n")}
/>

    <XMD.Run args={["pct%25zz.md#Alpha", "--raw"]} as="ran" />
    <AssertEquals actual={ran.exitCode} expected={0} />
    <AssertStringIncludes actual={ran.stdout} expected={"RAW_PCT_MARKER"} />

    <XMD.Run args={["pct%zz.md", "--help"]} as="raw" />
    <AssertEquals actual={raw.exitCode} expected={1} />
    <AssertStringIncludes actual={raw.stderr} expected={"Invalid document reference"} />
    <AssertEquals actual={raw.stdout} expected={""} />

    <XMD.Run args={["pct%zz.md", "--raw"]} as="rawRun" />
    <AssertEquals actual={rawRun.exitCode} expected={1} />
    <AssertStringIncludes actual={rawRun.stderr} expected={"Invalid document reference"} />
  </TempDir>
</Test>

<Test name="CT6: a filename holding # or % is read and reprinted canonically">
  <File path="packages/cli/tests/document-suites/targets/literal-hash.md" as="fixture0" />
  <File path="packages/cli/tests/document-suites/targets/literal-percent.md" as="fixture1" />
  <TempDir>
    <File path="we#ird.md">{fixture0}</File>
    <File path="pct%25.md">{fixture1}</File>

    <XMD.Run args={["we%23ird.md", "--help"]} as="hash" />
    <AssertEquals actual={hash.exitCode} expected={0} />
    <AssertStringIncludes actual={hash.stdout.slice(hash.stdout.indexOf("Targets in ")).trimEnd()} expected={"  we%23ird.md#Sec"} />

    <XMD.Run args={["pct%2525.md", "--help"]} as="pct" />
    <AssertEquals actual={pct.exitCode} expected={0} />
    <AssertStringIncludes actual={pct.stdout.slice(pct.stdout.indexOf("Targets in ")).trimEnd()} expected={"  pct%2525.md#Sec"} />

    <XMD.Run args={["we%23ird.md#Sec", "--raw"]} as="ran" />
    <AssertEquals actual={ran.exitCode} expected={0} />
    <AssertStringIncludes actual={ran.stdout} expected={"HASH_FILE_MARKER"} />
  </TempDir>
</Test>

<Test name="CT10: no match fails before expansion and lists every available reference">
  <File path="packages/cli/tests/document-suites/targets/report.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["doc.md#Delta", "--raw"]} as="unmatched" />
    <AssertEquals actual={unmatched.exitCode} expected={1} />
    <AssertEquals actual={unmatched.stdout} expected={""} />
    <AssertStringIncludes actual={unmatched.stderr} expected={"\"Delta\" matches no document target."} />
    <AssertStringIncludes actual={unmatched.stderr} expected={"Available targets:"} />
    <AssertStringIncludes actual={unmatched.stderr} expected={"  doc.md#Alpha"} />
    <AssertStringIncludes actual={unmatched.stderr} expected={"  doc.md#Beta"} />
    <AssertStringIncludes actual={unmatched.stderr} expected={"  doc.md#Beta/Nested"} />
    <AssertStringIncludes actual={unmatched.stderr} expected={"  doc.md#Gamma"} />
    <AssertEquals actual={unmatched.stderr.includes("  Alpha\n")} expected={false} />
  </TempDir>
</Test>

<Test name="CT10a: an invalid selector reports the whole catalog too">
  <File path="packages/cli/tests/document-suites/targets/report.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["doc.md#%zz", "--raw"]} as="invalid" />
    <AssertEquals actual={invalid.exitCode} expected={1} />
    <AssertStringIncludes actual={invalid.stderr} expected={"\"%zz\" is not a valid document target selector."} />
    <AssertStringIncludes actual={invalid.stderr} expected={"  doc.md#Alpha"} />
  </TempDir>
</Test>

<Test name="CT11: several matches fail and list every matching reference">
  <File path="packages/cli/tests/document-suites/targets/duplicate.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["doc.md#Same", "--raw"]} as="ambiguous" />
    <AssertEquals actual={ambiguous.exitCode} expected={1} />
    <AssertEquals actual={ambiguous.stdout} expected={""} />
    <AssertStringIncludes actual={ambiguous.stderr} expected={"\"Same\" matches more than one document target."} />
    <AssertStringIncludes actual={ambiguous.stderr} expected={"Matched targets:"} />
    <AssertStringIncludes actual={ambiguous.stderr} expected={"Matched targets:\n  doc.md#Same\n  doc.md#Same"} />
    <AssertEquals actual={ambiguous.stderr.includes("Available targets:")} expected={false} />
  </TempDir>
</Test>

<Test name="CT13: exotic headings are listed as canonical references">
  <File path="packages/cli/tests/document-suites/targets/exotic.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["doc.md", "--help"]} as="help" />
    <AssertEquals actual={help.exitCode} expected={0} />
    <AssertEquals
  actual={help.stdout.slice(help.stdout.indexOf("Targets in ")).trimEnd()}
  expected={[
    "Targets in doc.md",
    "",
    "  doc.md#a%2Fb",
    "      SLASH_MARKER",
    "",
    "  doc.md#star%2A",
    "      STAR_MARKER",
    "",
    "  doc.md#hash%23tag",
    "      HASH_MARKER",
    "",
    "  doc.md#pct%25value",
    "      PCT_MARKER",
    "",
    "  doc.md#two%20words",
    "      SPACE_MARKER",
    "",
    "  doc.md#%C3%9Cn%C3%AFc%C3%B8d%C3%A9",
    "      UNICODE_MARKER",
  ].join("\n")}
/>
  </TempDir>
</Test>

<Test name="CT17: a valid exact or glob selector reports the whole catalog">
  <File path="packages/cli/tests/document-suites/targets/report.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <Each in={["doc.md#Beta", "doc.md#**/Nested"]} let="reference">
      <XMD.Run args={[reference, "--help"]} as="help" />
      <AssertEquals actual={help.exitCode} expected={0} />
      <AssertStringIncludes actual={help.stdout.slice(help.stdout.indexOf("Targets in ")).trimEnd()} expected={"  doc.md#Alpha"} />
      <AssertStringIncludes actual={help.stdout.slice(help.stdout.indexOf("Targets in ")).trimEnd()} expected={"  doc.md#Gamma"} />
      <AssertEquals actual={help.stdout.includes("ALPHA_MARKER\nBETA")} expected={false} />
    </Each>
  </TempDir>
</Test>

<Test name="CT18: an unmatched or ambiguous selector fails help and describes nothing">
  <File path="packages/cli/tests/document-suites/targets/report.md" as="fixture0" />
  <File path="packages/cli/tests/document-suites/targets/duplicate.md" as="fixture1" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>
    <File path="dup.md">{fixture1}</File>

    <XMD.Run args={["doc.md#Delta", "--help"]} as="unmatched" />
    <AssertEquals actual={unmatched.exitCode} expected={1} />
    <AssertEquals actual={unmatched.stdout} expected={""} />
    <AssertStringIncludes actual={unmatched.stderr} expected={"\"Delta\" matches no document target."} />

    <XMD.Run args={["dup.md#Same", "--help"]} as="ambiguous" />
    <AssertEquals actual={ambiguous.exitCode} expected={1} />
    <AssertEquals actual={ambiguous.stdout} expected={""} />
    <AssertStringIncludes actual={ambiguous.stderr} expected={"\"Same\" matches more than one document target."} />
    <AssertEquals actual={ambiguous.stderr.includes("Targets in")} expected={false} />
  </TempDir>
</Test>

<Test name="CT-text: a targeted text root keeps its stdout and printed-error contract">
  <File path="packages/cli/tests/document-suites/targets/report.md" as="fixture0" />
  <TempDir>
    <File path="doc.md">{fixture0}</File>

    <XMD.Run args={["doc.md#Alpha", "--raw"]} as="selected" />
    <AssertEquals actual={selected.exitCode} expected={0} />
    <AssertStringIncludes actual={selected.stdout} expected={"ALPHA_MARKER"} />
    <AssertEquals actual={selected.stderr} expected={""} />
  </TempDir>
</Test>
