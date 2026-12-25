Long-form documentation for the components canonical core owns.

Each level-two heading below is the exact name of one component. The compact
list of symbols — `xmd syntax`, or a bare `<Syntax />` — names every component
with its forms, props and any description from its registration. Named help
adds the usage from this file.

Every component this package supplies has a section here. A build in which one
does not refuses rather than serving a reference with a silent hole in it: a
reader cannot tell "nobody has written this yet" from "this component has
nothing to say". The no-documentation sentence is for *custom* components, which
no package governs.

## Syntax

Inspects the components and control-flow constructs available where the element
is written.

```mdx
<Syntax />
```

The bare form lists the symbols available here: every name a document may write
at that site, with its forms, props and any registered description. It prints
the same text as `xmd syntax` for that profile.

```mdx
<Syntax names={["Elicit", "File"]} />
```

The named form renders the selected components' metadata followed by the
long-form documentation on this page. Use it when something needs to know how to
use a few specific components rather than what exists — a prompt that has to
explain `<Elicit>` does not need the other seventy entries. Entries render once
each, in symbol order, whatever order they were asked for in.

Structural names use the same lookup: `<Syntax names={["If", "All"]} />`
returns the engine's forms and structural constraints. Installed constructs and
regions include their owner's props, parent relationship and body context.
These references invoke no expansion handler and grant no execution authority.
A mixed structural/component request refuses whole if any name is unknown.

`as` captures the rendered text instead of emitting it, in either form:

```mdx
<Syntax names={["Elicit"]} as="reference" />
```

### What the symbols describe

The site, not the product. They reflect the host profile the execution is running
under, its working directory and includes, the component bundle or declared
components it is closed over, and any narrowing a trusted evaluation boundary
applied. Two sites in one document can therefore answer differently, and that is
the point: the answer is what *this* element may write.

Inside an evaluation that narrows what may execute, the bare form reports the
narrowed vocabulary, while the named form still explains components from the
enclosing authoring symbols and states for each whether it is available in the
current evaluation. Reference material and execution permission are different
questions, and conflating them would either hide documentation an author needs
or imply a permission they do not have.

### What it refuses

An empty `names` list, a duplicate name, a member that is not a string, and a
name no symbol entry matches are each refused before anything is read, so a
refusal produces no partial text and no retained result. A paired spelling
and any prop other than `names` and `as` are refused the same way.

### What it does not do

Seeing a component named here is not permission to run it. The symbols and
this documentation are text; what a name means is still resolution's decision,
and what may run is still the execution's.

## Evaluate

Runs program text this document did not author.

```mdx
<Evaluate text={program} allow={["read"]} />
```

An agent proposes a fragment of Executable Markdown; this is where that fragment
is admitted and performed. The self-closing form takes the program as `text` — a
value the document already holds. The paired form makes the content the
producer, and what it renders is the program:

```mdx
<Evaluate allow={["read"]}>
  <Plan>Read the changelog and report the version.</Plan>
</Evaluate>
```

The two are disjoint. An element that states `text` *and* renders content is
stating the program twice, and is refused rather than resolved by precedence.

It returns each admitted observation's own value, in the order the fragment
invoked them, with whatever the fragment rendered kept beside them under
`output`. That is a value rather than text: render it where you want text, with
`<Json>`.

### `allow` narrows; it never grants

Writing `<Evaluate>` grants nothing. What a fragment may name — which
components, in which spelling — was chosen by the host that assembled this run,
before any document existed. `allow` names an effect *class* and narrows to the
spellings that reach it: `read` observes, `write` mutates. Omitting it asks for
`read`. A class no chosen spelling reaches is refused before the program is
read.

An execution whose host chose nothing has no evaluation at all, and says so when
the element is written rather than at startup.

### What a fragment may contain

Much less than a document. The evaluator admits the components the host chose and
plain text, and refuses the whole fragment — before its first effect — for an
executable code block, an expression prop, an interpolated binding, an `as`
binding, any structural construct, a component the host did not choose, or a
spelling the host did not choose that component for.

A producer written as content is told exactly this: it renders under the
narrowed symbols, so `<Syntax />` inside it lists what a fragment may write
rather than what the surrounding document may write.

### Resuming

One occurrence is one durable admission. A continuation restores the decision
that was made rather than making it again, and refuses if the run now offers
different text, or chooses components the admission was not granted under.

## Elicit

Asks a person a structured question and returns their answer.

```xmd
<Elicit as="release">
  Which version ships, and to how many people?

  <Form.Input name="version" label="Version" required />
  <Form.Input name="rollout" label="Rollout" type="number" required />
</Elicit>
```

The content is the request shown to the person, and each field written directly in
it is one property of the answer, which binds through `as`. Here
`{release.version}` is text and `{release.rollout}` is a number. The host has to
be able to show fields; one that cannot refuses before anyone is asked.

A field says what kind of value it holds. For a stricter rule, such as a pattern
or a range, check the answer after it arrives with `<Parse>`:

```xmd
<Parse schema={{ type: "object", properties: { rollout: { type: "number", maximum: 100 } } }} as="checked">
  <Json value={release} />
</Parse>
```

A `<Form.Secret>` cannot be checked that way, because `<Json>` shows `[redacted]`
in its place. Ask for it in a component whose `returns` declares the stricter
rule, and `<Return>` the answer from there. It is checked without being shown,
and before any command can receive it.

The question is asked once and retained. A run that resumes after the answer was
given restores it rather than asking again, which is what makes a document with
an elicitation in it safe to interrupt.

How the question reaches a person is the host's: a terminal prompts, and another
host may route it somewhere else entirely. The document states what it needs to
know, not how to ask.

## Form.Input

Adds a field to the form an `<Elicit>` asks with.

```xmd
<Form.Input name="rollout" label="Rollout" type="number" required />
```

Write it directly in the content of an `<Elicit>`. `name` is the property
the answer holds it under, and `label` is what the person reads.
`type` is `text`, a single line, `number`, or `boolean`, a checkbox; without it
the field is text. `help` is a sentence shown with the field.

A `required` field has to be filled in. One that is not required and was left
untouched is absent from the answer. A checkbox starts unchecked and always
answers `true` or `false`, so it takes no `required`.

Fields are read before the rest of the content runs, so a mistake in one stops
the question before the content has any effect. That is also why a field inside
an `<If>` or another component is refused: it has to be written where the
`<Elicit>` can read it.

## Form.Select1

Asks for one of several choices, in the form an `<Elicit>` asks with.

```xmd
<Form.Select1 name="channel" label="Channel" required>
  <Form.Item label="Early access" value="beta" />
  <Form.Item label="Everyone" value="stable" />
</Form.Select1>
```

It is a field, so it is written where a `<Form.Input>` is and takes the same
`name`, `label`, `help` and `required`. Its content is its choices and nothing
else. The answer is the chosen item's `value`, here `beta` or `stable`,
and is absent when nobody chose and the field is not required.

## Form.Item

Adds a choice to a `<Form.Select1>`, directly inside it.

```xmd
<Form.Item label="Early access" value="beta" />
```

`label` is what the person reads and `value` is the text the answer holds. No two
choices of one field may share either.

## Form.Secret

Asks for a password, in the form an `<Elicit>` asks with.

```xmd
<Elicit as="access">
  Which token publishes this?

  <Form.Secret name="token" label="Release token" required />
</Elicit>
```

It is a field, written where a `<Form.Input>` is, and takes the same
`name`, `label`, `help` and `required`. It holds one line, which is hidden while
it is typed. A command can take it as `{access.token}`, and `<Json>` shows
`[redacted]` in its place.

The password is never recorded. A run that resumes before the document finished
asks for it again, beside the answers it did record.

## File

Reads or writes a file, relative to the working directory.

```mdx
<File path="notes.md" />

<File path="notes.md">
The content to write.
</File>
```

The self-closing form reads the file and renders its content. The paired form
writes its content to the path. Both are ordinary durable effects: a write that
already happened is not repeated on a continuation, and a read restores what it
read rather than re-reading a file that has since changed.

A read of a path that does not exist fails. The write form creates the file and
the directories above it as needed.

A bounded read accepts inclusive one-based `lines="42"` or `lines="38:46"`.
Use `offset={1200} limit={640}` for a code-point window within a long line.
Pass a `Search` file reference as `request` to
capture the current text and the change indicator.

## File.Patch

Apply a unified diff to a file. Inspect the current source
with `<File path="notes.md" />`, then submit a paired `<File.Patch>`.

````mdx
<File.Patch path="notes.md">
  ```diff
  --- a/notes.md
  +++ b/notes.md
  @@ -1 +1 @@
  -Draft
  +Ready
  ```
</File.Patch>
````

Inside a directory, indent the whole patch one level deeper.

````mdx
<Dir path="reports">
  <File.Patch path="notes.md">
    ```diff
    --- a/notes.md
    +++ b/notes.md
    @@ -1 +1 @@
    -Draft
    +Ready
    ```
  </File.Patch>
</Dir>
````

Both fence markers start after exactly two spaces per enclosing block.
Indent each diff row by that same prefix, keeping its diff marker and any
spaces from the original line. Use a longer outer fence when a diff row
contains a fence of the same length. A missing, misindented, or premature
delimiter reports a source diagnostic before the document runs.

Success renders nothing. A refused patch throws and stops later work by
default. Wrap the invocation in `<PrintErrors>` to render the diagnostic and
continue in a text document. Read the source again before retrying a stale patch.

## File.Copy

Copy a file into an existing directory.

```mdx
<File.Copy from="reports/test.log" to="evidence/test.log" />
```

## File.Delete

Deletes a file, relative to the working directory.

```mdx
<File.Delete path="scratch/notes.md" />
```

Self-closing, and it renders nothing. Deleting a path that does not exist
succeeds: the component's promise is that the file is gone afterwards, not that
it was there first, which is what makes it safe to write in a cleanup step that
may run more than once.

Like `<File>`, it is an ordinary durable effect — a deletion that already
happened is not repeated on a continuation.

## Dir

Creates or uses a directory, and changes the working directory for its content.

```mdx
<Dir path="notes">
<File path="message.md">first</File>
</Dir>
```

The directory is made to exist before the content expands: created recursively
when it is missing, used as it stands when it is already a directory, and
refused when something that is not a directory is there or on the way to it.
Content never begins on the far side of a refusal, because a document that named
a directory asked for that directory.

`path` is relative to the enclosing working directory, so one `<Dir>` inside
another nests. The enclosing directory is restored when the element ends, on
success and on failure alike — and a directory it created stays, because a
failure inside it says nothing about whether the directory should exist.

Paired only. A self-closing `<Dir />` would install a working directory for no
content, so it is refused rather than rendering nothing.

## TempDir

Runs work in a temporary working directory.

```mdx
<TempDir>
<File path="scratch.txt">working notes</File>
</TempDir>
```

The paired form expands its content with the temporary directory as the working
directory, so a `<File>` or a command inside writes there rather than in the
directory the run started in. The self-closing form renders the path instead,
which is what you want when something outside the region needs to know where it
is:

```mdx
<TempDir as="workspace" />
```

Use it to keep intermediate work out of the user's tree, and to make a document
that writes files safe to run from anywhere.

## Fail

Stops authored work with an actionable failure.

```mdx
<Fail message="No acceptable candidate was approved." />
```

Raises the message where it is written. It is the authored counterpart of an
error a component raises on its own: the document has decided that what it found
is not something it can proceed from, and says so in its own words rather than
letting a later step fail obscurely.

The message is the whole point — write what a reader would need in order to act,
not that something went wrong.

## Sleep

Waits before continuing.

```mdx
<Sleep duration="250ms" />
```

The elements after it start once the duration has passed. A `<Spawn>` running
beside it in `<All>` keeps going, and cancelling the document ends the wait at
once.

Write the duration as a positive whole number, either bare — `40` is 40
milliseconds — or followed by `ms`, `s`, `m` or `min`, such as `500ms`, `30s` or
`5min`. Anything else fails the element, and so does a duration above
`2147483647ms` (about 24 days); write consecutive `<Sleep />` elements for a
longer wait.

A completed wait is recorded, so a resumed run passes it
without waiting again.

## Fetch

Reads over HTTP.

```mdx
<Fetch url="https://example.com/status" as="response" />
```

Only GET and HEAD are currently supported. Without `as`, a non-2xx status fails
the document. With `as`, the response binds instead — status included — which is
what makes a status something to branch on rather than an error:

```mdx
<Fetch url="https://example.com/status" as="response" />

<If condition={response.status === 404}>
Nothing published yet.
</If>
```

The request is journaled, so a continuation restores what the first run received
rather than asking the network again.

## Glob

Lists the files matching a pattern, relative to the working directory.

```mdx
<Glob include={["docs/**/*.md"]} as="documents" />
```

`include` is a list of patterns, so one element can gather several shapes of
path in one pass. `as` is required: the component's result is the list of
matched paths, and there is no useful text to render.

The list is sorted, so a document that iterates it produces the same output for
the same tree. Directories and symbolic links are never results — only files.

## Search

Find a literal phrase or symbol in project files.

```mdx
<Search query="error message" as="page" />
<File request={page.matches[0].ref} as="context" />
```

Each result identifies its source and location. Pass the returned `ref` to
its named reader using `request`. A fresh file open checks permission again
and reports whether the contents changed. REPL history search uses the Sidekick controls.

## CodeBlock

Shows arbitrary text as a fenced Markdown code block.

```mdx
<CodeBlock value={source} language="markdown" />
```

Self-closing: the text is the `value` prop rather than content. Use it when a
value is going into a document that will be read as Markdown and must not be
interpreted as Markdown — a fragment containing backticks, a diff, or anything
an agent might otherwise read as instructions.

It chooses a fence the value cannot break out of, so a value that itself
contains fences is still shown rather than escaping into the surrounding
document. `as` captures the exact fenced Markdown instead of emitting it.

## Slice

Shows a window of text that something else rendered.

```mdx
<Slice offset={-4096} length={4096}>
  <File path="build.log" />
</Slice>
```

Reach for it when what belongs in the document is part of something too long to
read whole — the tail of a build log, the first screen of a diff, the head of a
file you are deciding about. The content renders completely first and the window
is taken from the text it produced, so the work behind it still happens: the log
is still read, a command inside still finishes, and a value another element
captured is still the whole value. This bounds what a reader is shown, not what
a producer does.

Positions count Unicode code points, so an emoji is one position and a window
never lands inside one. `offset` counts from the start, or from the end when it
is negative — `offset={-4096}` is the last four thousand and ninety-six points.
A position before the beginning starts at the beginning, and one at or past the
end selects nothing. `length` is how many points to take, and has no maximum.

A window that leaves something out says so, on a line of its own before the
text. For `<Slice offset={1} length={3}>A😀BCDEF</Slice>`:

```text
Text excerpt: code points [1, 4) of 7 (zero-based, end exclusive).
😀BC
```

That line is what tells a short excerpt from a short input, and an empty window
from work that produced nothing at all. A window covering the whole input
carries no line and returns the text exactly as it arrived — nothing is trimmed
or normalized on either path.

The note is ordinary text written outside the window it describes, so a `<Slice>`
around another one counts the inner note and may cut through it.

## Json

Renders a value as JSON text.

```mdx
<Json value={config} />
```

Writes the JSON where the element is written, or binds it with `as`. The
counterpart of `<Parse>`: this turns a value into text, that turns text into a
value.

## Yaml

Renders a value as YAML text.

```mdx
<Yaml value={config} />
```

Writes the YAML where the element is written, or binds it with `as`. `<Json>`'s
sibling: the same value, the other spelling, for a document going somewhere that
reads YAML.

## Query

Selects part of a value with a `yq` expression.

```mdx
<File path="package.json" as="packageText" />
<Query value={packageText} yq="from_json | .scripts" as="scripts" />
<Query value={scripts} yq=".test" />
```

The value is one a document already has — a file it read, a list of paths it
globbed, data an eval block computed — and the expression says which part of it
to keep. With `as` the selected value is bound as data, so `<Json>`, `<Yaml>`
and another `<Query>` can go on working with it. Without `as` the selected value
is written as JSON, whatever its type: an object as JSON, `false` as `false`,
`[]` as `[]`, and a string quoted and escaped the way JSON writes one.

Text stays text until the expression says otherwise. `from_json` and `from_yaml`
decode it, which is how a document that meant to search a file's contents says
so, and how one that meant to match the text itself still can.

One value is the answer. `null`, `false` and an empty array are answers;
selecting nothing and selecting several both refuse and say to collect results
with `[ … ]` instead. A refused selection binds nothing, so a name it would have
written keeps the value it already had.

It queries the value it was given and nothing else. No file is read again for
it, and a page of results is the page it was handed — if a producer reported
more elsewhere, ask that producer for them.

## Parse

Parses JSON text against a schema, and errors on invalid content.

```mdx
<Parse schema={settings} as="config">{raw}</Parse>
```

The content is the JSON text. `as` is required, because the parsed value is the
result. Invalid content — malformed JSON, or JSON the schema rejects — fails the
document, which is what you want when there is nothing sensible to do without
the value.

Use `<SafeParse>` instead when the document should decide what to do about
invalid input.

## SafeParse

Parses JSON text against a schema, and returns a result object instead of
failing.

```mdx
<SafeParse schema={settings} as="attempt">{raw}</SafeParse>
```

The bound result is either the validated value or the issues that rejected it,
so the document can branch on which it got. Reach for this when invalid input is
an expected case — reading something a person typed, or a response from a
service that may be having a bad day — rather than a reason to stop.

## Scenario

Describe a named test with a Given, a When and one or more Then steps.

```mdx
<Scenario title="Adding one increases the count">
  <Given description="Start at two."><Let as="count" value={2} /></Given>
  <When description="Add one."><Let as="total" value={count + 1} /></When>
  <Then description="The total is three."><AssertEquals actual={total} expected={3} /></Then>
</Scenario>
```

Ordinary rendering lists the descriptions. In testing mode all implementations
share one test scope. Leaving a step empty reports the missing implementation
under the scenario title.

## Test

Declares a test case.

```mdx
<Test name="parses a manifest">
…
</Test>
```

It runs under `xmd test`, or inside a `<Testing>` region. Elsewhere it is
skipped, so a document carrying its own tests stays runnable as an ordinary
document — the tests are inert until something asks for them.

A failing command or assertion inside the case fails that case rather than the
whole run, which is what lets one run report every failure rather than only the
first.

## Cwd

Read the working directory with `<Cwd />`. It renders the current path with no
added newline and requires no filesystem permission.
