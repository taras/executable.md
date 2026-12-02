---
props: {}
---

# Tier PC — xmd run document properties

`<XMD.Run>` captures the source CLI process.
`<Execution host="run">` exercises document behavior through the run host.
Fixture references resolve from the repository root.

<Test name="PC9: a missing required property fails before any document effect">
  <Execution host="run" target="packages/cli/tests/document-suites/props/side-effect.md" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={false} />
    <AssertStringIncludes actual={child.result.error.message} expected="must have required property 'name'" />
    <AssertEquals actual={output.includes("SIDE_EFFECT_MARKER")} expected={false} />
  </Execution>
</Test>

<Test name="PC10: additionalProperties governs aggregate objects at every level">
  <Dir path="packages/cli/tests/document-suites/props">
    <XMD.Run args={["nested.md", "--raw", "--props", '{"user":{"name":"Ada","extra":true}}']} as="nested" />
    <AssertEquals actual={nested.exitCode} expected={1} />
    <AssertStringIncludes actual={nested.stderr} expected="must NOT have additional properties" />

    <XMD.Run args={["open.md", "--raw", "--props", '{"name":"Ada","extra":true}']} as="open" />
    <AssertEquals actual={open.exitCode} expected={0} />
    <AssertStringIncludes actual={open.stdout} expected="name=Ada" />
  </Dir>
</Test>

<Test name="PC17: a document without props is unaffected">
  <Execution host="run" target="packages/cli/tests/document-suites/props/plain.md" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="PLAIN_MARKER" />
  </Execution>
</Test>

<Test name="PC21: a projected root keeps the properties the whole document declares">
  <Execution host="run" target="packages/cli/tests/document-suites/props/sectioned.md#Greeting" props={{ name: "Ada" }} as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="Hello, Ada!" />
    <AssertEquals actual={output.includes("FAREWELL_MARKER")} expected={false} />
  </Execution>
</Test>

<Test name="PC23: a required property is still required in a projected root">
  <Execution host="run" target="packages/cli/tests/document-suites/props/sectioned.md#Greeting" as="child">
    <CollectOutput as="output" />

    <AssertEquals actual={child.kind} expected="settled" />
    <AssertEquals actual={child.result.ok} expected={false} />
    <AssertStringIncludes actual={child.result.error.message} expected="must have required property 'name'" />
    <AssertEquals actual={output.includes("Hello")} expected={false} />
  </Execution>
</Test>

<Test name="rejects an unconsumed option after resolving a document property">
  <File path="packages/cli/tests/document-suites/props/effectful.md" as="fixture0" />
  <TempDir>
    <File path="hello.md">{fixture0}</File>

    <XMD.Run args={["hello.md", "--props-name", "-", "--raw", "--bogus"]} as="refused" />
    <AssertEquals actual={refused.exitCode} expected={1} />
    <AssertEquals actual={refused.stdout} expected={""} />
    <AssertStringIncludes actual={refused.stderr} expected={"--bogus"} />
    <AssertEquals actual={refused.stderr.includes("--props-name")} expected={false} />
    <Glob include={["ran.txt"]} as="before" />
    <AssertEquals actual={before.length} expected={0} />

    <XMD.Run args={["hello.md", "--props-name", "-", "--raw"]} as="valid" />
    <AssertEquals actual={valid.exitCode} expected={0} />
    <AssertStringIncludes actual={valid.stdout} expected={"Hello, -!"} />
    <Glob include={["ran.txt"]} as="after" />
    <AssertEquals actual={after.length} expected={1} />
  </TempDir>
</Test>

<Test name="PC1: individual command-line options supply properties">
  <File path="packages/cli/tests/document-suites/props/hello.md" as="fixture0" />
  <TempDir>
    <File path="hello.md">{fixture0}</File>

    <XMD.Run args={["hello.md", "--raw", "--props-name", "Ada", "--props-loud", "--props-count", "3"]} as="named" />
    <AssertEquals actual={named.exitCode} expected={0} />
    <AssertStringIncludes actual={named.stdout} expected={"Hello, Ada!"} />
    <AssertStringIncludes actual={named.stdout} expected={"loud=true"} />
    <AssertStringIncludes actual={named.stdout} expected={"count=3"} />
  </TempDir>
</Test>

<Test name="PC3: aggregate JSON supplies properties from argv">
  <File path="packages/cli/tests/document-suites/props/hello.md" as="fixture0" />
  <TempDir>
    <File path="hello.md">{fixture0}</File>

    <XMD.Run args={["hello.md", "--raw", "--props", "{\"name\":\"Ada\",\"count\":7}"]} as="aggregate" />
    <AssertEquals actual={aggregate.exitCode} expected={0} />
    <AssertStringIncludes actual={aggregate.stdout} expected={"Hello, Ada!"} />
    <AssertStringIncludes actual={aggregate.stdout} expected={"count=7"} />
  </TempDir>
</Test>

<Test name="PC6: booleans accept bare and explicit forms, never a negated one">
  <File path="packages/cli/tests/document-suites/props/hello.md" as="fixture0" />
  <TempDir>
    <File path="hello.md">{fixture0}</File>

    <XMD.Run args={["hello.md", "--raw", "--props-name", "x", "--props-loud"]} as="bare" />
    <AssertEquals actual={bare.exitCode} expected={0} />
    <AssertStringIncludes actual={bare.stdout} expected={"loud=true"} />

    <XMD.Run args={["hello.md", "--raw", "--props-name", "x", "--props-loud=false"]} as="explicit" />
    <AssertEquals actual={explicit.exitCode} expected={0} />
    <AssertStringIncludes actual={explicit.stdout} expected={"loud=false"} />

    <XMD.Run args={["hello.md", "--raw", "--props-name", "x", "--no-props-loud"]} as="negated" />
    <AssertEquals actual={negated.exitCode} expected={1} />
    <AssertStringIncludes actual={negated.stderr} expected={"no negated form"} />
  </TempDir>
</Test>

<Test name="PC7: array properties accept repeated options">
  <File path="packages/cli/tests/document-suites/props/hello.md" as="fixture0" />
  <TempDir>
    <File path="hello.md">{fixture0}</File>

    <XMD.Run args={["hello.md", "--raw", "--props-name", "x", "--props-tags", "a", "--props-tags", "b"]} as="repeated" />
    <AssertEquals actual={repeated.exitCode} expected={0} />
    <AssertStringIncludes actual={repeated.stdout} expected={"tags=a, b"} />
  </TempDir>
</Test>

<Test name="PC8: text keeps its exact value while aggregate JSON keeps its exact type">
  <File path="packages/cli/tests/document-suites/props/hello.md" as="fixture0" />
  <TempDir>
    <File path="hello.md">{fixture0}</File>

    <XMD.Run args={["hello.md", "--raw", "--props-name", "007"]} as="padded" />
    <AssertEquals actual={padded.exitCode} expected={0} />
    <AssertStringIncludes actual={padded.stdout} expected={"Hello, 007!"} />

    <XMD.Run args={["hello.md", "--raw", "--props", "{\"name\":\"x\",\"count\":\"12\"}"]} as="typed" />
    <AssertEquals actual={typed.exitCode} expected={1} />
    <AssertStringIncludes actual={typed.stderr} expected={"--props"} />
  </TempDir>
</Test>

<Test name="PC11: an unknown individual option names the aggregate as the way in">
  <File path="packages/cli/tests/document-suites/props/open.md" as="fixture0" />
  <TempDir>
    <File path="open.md">{fixture0}</File>

    <XMD.Run args={["open.md", "--raw", "--props-extra", "1"]} as="unknown" />
    <AssertEquals actual={unknown.exitCode} expected={1} />
    <AssertStringIncludes actual={unknown.stderr} expected={"--props-extra"} />
    <AssertStringIncludes actual={unknown.stderr} expected={"--props"} />
  </TempDir>
</Test>

<Test name="PC12: explicit run help describes properties before or after the document">
  <File path="packages/cli/tests/document-suites/props/hello.md" as="fixture0" />
  <TempDir>
    <File path="hello.md">{fixture0}</File>

    <Each in={[["hello.md", "--help"], ["--help", "hello.md"]]} let="args">
      <XMD.Run args={args} as="help" />
      <AssertEquals actual={help.exitCode} expected={0} />
      <AssertStringIncludes actual={help.stdout} expected={"Properties declared by hello.md"} />
      <AssertStringIncludes actual={help.stdout} expected={"--props-name <string>"} />
      <AssertStringIncludes actual={help.stdout} expected={"Person to greet"} />
      <AssertStringIncludes actual={help.stdout} expected={"Environment: XMD_PROPS_NAME"} />
      <AssertStringIncludes actual={help.stdout} expected={"Required"} />
      <AssertStringIncludes actual={help.stdout} expected={"--props-loud[=<boolean>]"} />
      <AssertStringIncludes actual={help.stdout} expected={"Default: false"} />
      <AssertStringIncludes actual={help.stdout} expected={"--props <json>"} />
    </Each>
  </TempDir>
</Test>

<Test name="PC14: help without a document, and a document without properties, show no section">
  <File path="packages/cli/tests/document-suites/props/plain.md" as="fixture0" />
  <TempDir>
    <File path="plain.md">{fixture0}</File>

    <XMD.Run args={["--help"]} as="generic" />
    <AssertEquals actual={generic.exitCode} expected={0} />
    <AssertEquals actual={generic.stdout.includes("Properties declared by")} expected={false} />

    <XMD.Run args={["plain.md", "--help"]} as="plain" />
    <AssertEquals actual={plain.exitCode} expected={0} />
    <AssertEquals actual={plain.stdout.includes("Properties declared by")} expected={false} />
  </TempDir>
</Test>

<Test name="PC15: document-derived options must follow the document">
  <File path="packages/cli/tests/document-suites/props/hello.md" as="fixture0" />
  <TempDir>
    <File path="hello.md">{fixture0}</File>

    <XMD.Run args={["--props-name", "Ada", "hello.md"]} as="early" />
    <AssertEquals actual={early.exitCode} expected={1} />
    <AssertStringIncludes actual={early.stderr} expected={"follow the document"} />
  </TempDir>
</Test>

<Test name="PC19: a referenced scalar gets bindings, decoding, and a rendered value form">
  <File path="packages/cli/tests/document-suites/props/ref.md" as="fixture0" />
  <TempDir>
    <File path="ref.md">{fixture0}</File>

    <XMD.Run args={["ref.md", "--help"]} as="help" />
    <AssertEquals actual={help.exitCode} expected={0} />
    <AssertStringIncludes actual={help.stdout} expected={"--props-count <number>"} />
    <AssertStringIncludes actual={help.stdout} expected={"--props-counts <number>..."} />
    <AssertStringIncludes actual={help.stdout} expected={"Environment: XMD_PROPS_COUNT"} />

    <XMD.Run args={["ref.md", "--raw", "--props-count", "12", "--props-counts", "1", "--props-counts", "2"]} as="result" />
    <AssertEquals actual={result.exitCode} expected={0} />
    <AssertStringIncludes actual={result.stdout} expected={"count=12"} />
    <AssertStringIncludes actual={result.stdout} expected={"counts=1, 2"} />
  </TempDir>
</Test>

<Test name="PC20: a structured-only document still documents the aggregate">
  <File path="packages/cli/tests/document-suites/props/nested.md" as="fixture0" />
  <TempDir>
    <File path="nested.md">{fixture0}</File>

    <XMD.Run args={["nested.md", "--help"]} as="help" />
    <AssertEquals actual={help.exitCode} expected={0} />
    <AssertStringIncludes actual={help.stdout} expected={"Properties declared by nested.md"} />
    <AssertStringIncludes actual={help.stdout} expected={"--props <json>"} />
    <AssertStringIncludes actual={help.stdout} expected={"Environment: XMD_PROPS"} />
    <AssertEquals actual={help.stdout.includes("--props-user")} expected={false} />
  </TempDir>
</Test>

<Test name="PC22: property help describes a targeted document by its reference">
  <File path="packages/cli/tests/document-suites/props/sectioned.md" as="fixture0" />
  <TempDir>
    <File path="sectioned.md">{fixture0}</File>

    <XMD.Run args={["sectioned.md#Greeting", "--help"]} as="help" />
    <AssertEquals actual={help.exitCode} expected={0} />
    <AssertStringIncludes actual={help.stdout} expected={"Properties declared by sectioned.md"} />
    <AssertStringIncludes actual={help.stdout} expected={"--props-name <string>"} />
    <AssertStringIncludes actual={help.stdout} expected={"Environment: XMD_PROPS_NAME"} />
  </TempDir>
</Test>
