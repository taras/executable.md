---
props: {}
---

# Tier PC — xmd run document properties

Rows moved from `packages/cli/tests/props-cli.test.ts` under quest #543
(specs/root-document-props-spec.md). Each `<Test>` names the row it proves, and
each child runs through the production run host — the same assembly `xmd run`
builds after its command line is read. Child references are relative to the
repository root, where every corpus invokes this suite.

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
