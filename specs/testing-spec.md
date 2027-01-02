# Executable.md Testing

## Motivation

Executable documents can contain probabilistic behavior. Tests ground that
behavior in observable results and give authors confidence in their documents.

## Testing Mode

Tests run only in testing mode. During regular execution, `<Test>` and its
entire body are skipped: it renders nothing, binds nothing, and runs no side
effect.

`<Testing>` enables testing mode for its expanded subtree:

```md
<Testing>
  <Example />
</Testing>
```

Installing the package registers `<Testing>`, `<AssertThrows>` and the value
assertions as ordinary **non-reserved defaults** (executable-mdx-spec.md §5.3):
a repository component of any of those names is chosen ahead of the registered
one, exactly as it would be ahead of any other package's default, and then
decides for itself what a testing boundary means.

`<Test>` is not among them. Canonical core registers and owns the default
`<Test>` construct, because core owns what an invocation of one means for the
run (see *Checked command failures inside a test* below). Installing this
package supplies that construct's testing behavior — activation, isolated
bindings and scope, the timeout, assertion and unexpected-failure
classification, TestResult staging and recording, reporting, and the testing
completion failure — through the `TestBehavior` operation core calls from
inside the invocation. `<Test>` is still an ordinary non-reserved default, so a
repository component of that name is chosen ahead of core's and decides for
itself what a test means.

A test result is journaled once the invocation that produced it has been
dismantled, so a teardown failure is part of the outcome recorded for it. That
is still while expansion runs and before the root close, in discovery order and
identified by source position. A run that ends between a test finishing and its
result being written journals nothing for that test, and re-runs it on resume.

A boundary reports how many tests ran and how many failed once its body has
finished. A body that *stopped* — expansion ended by throwing rather than by
collecting a diagnostic — never counted the tests it did not reach, so it
reports no outcome and journals none, and the failure travels on unchanged. An
error the body merely collected leaves it complete: that diagnostic is part of
what the boundary rendered, and the tests beside it still ran.

The CLI command is equivalent to wrapping the entrypoint in `<Testing>` for
activating testing mode and for journaling the results of the tests it runs. It
is not equivalent for boundary reporting: an explicit `<Testing>` reports and
journals a boundary outcome, and a root run reports none.

```sh
xmd test <entrypoint>
```

Test discovery follows normal component expansion. A test runs only when the
expanded component tree reaches it, including through imports, components, and
conditional rendering. Imported but unrendered tests do not run.

Ordinary content outside a `<Test>` expands normally. An error in that content
aborts the run as an infrastructure error.

`<Testing>` emits the naturally expanded report without adding a summary. It
fails after expansion when any test failed or when no tests were discovered.
`xmd test` exits with status `0` when every test passes and status `1`
otherwise.

Testing uses the standard journal and replay behavior. Each completed test
and each `<Testing>` boundary outcome is journaled as a testing-owned
durable operation (`test_result`, `testing_boundary`) while expansion runs,
before the root close event, identified deterministically by source
position. On a full replay of a completed journal the recorded results and
boundary outcomes are restored from the stream into the current collectors
— test bodies and their effects are not rerun — so the testing outcome and
recorded results are preserved. On live and partial runs nothing is
restored: re-expansion records each result exactly once, in discovery
order, with completed records replaying in place.

### Choose a reporter

The default `--reporter=pretty` prints the rendered report on stdout and
progress on stderr. Use `--reporter=failures` for a compact report in CI or a
Sidekick Round.

```sh
xmd test ./tests --reporter=failures
```

The failures reporter omits the rendered report, directory headings, test
starts, and successful outcomes. It writes failure and cancellation
diagnostics and journal paths to stderr. A completed invocation ends with one
summary on stderr.

```text
[xmd test] 11 passed | 1 failed (324ms) · 1 of 3 documents failed
```

The counts cover tests recorded by the root documents. Nested executions can
add diagnostics and journals. Exit status and journal retention follow the same
rules for either reporter. Output that commands write directly to the terminal
keeps its normal routing.

### Progress and failure journals

The pretty reporter writes live progress to stderr. A pipe or CI log shows
which test is running and which operation a timeout interrupted.

```text
[xmd test] start test "held" at suite.test.md:1:1
[xmd test] fail test "held" at suite.test.md:1:1 (timeout; interrupted sh exec at suite.test.md:3:1)
[xmd test] journal saved: /work/.xmd/test-artifacts/2026-…-6f1c…/root-1.jsonl (root 1 suite.test.md)
```

A test's start is reported when its behavior begins and its outcome once its
result is recorded, which follows the test's teardown — a component that
expanded successfully is not a passing test. An `<Execution>` invocation reports
its start only after resolution and validation accept it, then reports how that
invocation settles. These milestones do not claim that a child launched or
passed. An invocation stopped before activation reports no milestone. Ordinary
components and command blocks produce no start or terminal lines, including on
failure or cancellation; their observations still identify the operation a test
timeout interrupted. The CLI's terminal failure summary is unchanged.

When command cancellation unwinds a test before a result is recorded, progress
reports `cancelled test` with its name, location and interrupted operation when
one exists. This notice is not a pass/fail verdict and creates no test result.
It follows the delegated test work's unwind.

Work inside a nested `<Execution>` child is labelled with that child, for example
`child 1 ./child.md:`. Absolute source paths inside the command's captured working
directory are displayed relative to it; authored relative paths and absolute
paths outside that directory retain their spelling. Canonical result and
journal locations keep their original identities. The report names
tests, elements, command languages and modifier words, locations and states. It
never carries a captured value, a prop, command or prompt text, an assertion's
operands or anything a document rendered, and the rendered report on stdout is
unchanged by it.

Each root document and each nested `run` child keeps its journal in memory.
When that execution fails, times out or is cancelled, the command saves the
recorded events as JSONL after the execution's assertions and teardown have
finished, and reports the file's absolute path. A child's journal is saved when
the child fails, even when the test binds that failure with `as`. A passing
execution writes no file.

Files go to a fresh directory for each invocation, beneath `XMD_TEST_ARTIFACTS`
when it is set and `.xmd/test-artifacts` in the working directory otherwise.
The directory is created only when a journal is saved. An explicit `--journal`
names the root's journal file instead, and no automatic root copy is made. A
saved file selects no authored journal, grants nothing to `<CollectJournal>`,
and is not continuation input. A process killed without running its cleanup
saves nothing.

### Registration, mode, and activation

Three things are distinct, and only the last one makes a test run.

**Registration** is `installTestingComponents()`. It registers the components
above and supplies what core's `<Test>` does. It activates nothing: after it,
`testing` is still false, `<Test>` is still skipped, and the assertion
components are usable in ordinary content.

**Mode** is the public `TestApi.testing` operation. It answers whether testing
mode is on, and it is replaceable policy: middleware may narrow it to false,
observe it, refuse, and compose behavior around recording. An answer of `true`
says a test *should* run. It cannot say that anything exists to collect the
result, flush the last one, or decide the run's outcome.

**Complete activation** is what does own those. There are two, and no third:

- `useTesting()`, for one root document execution; and
- a `<Testing>` element, for its lexical subtree.

Each owns a result collector, the final flush of the last staged result, and
the completion policy that settles the run — and each is package-owned, private
to `@executablemd/testing`, and expires with the scope or boundary that
established it. Registration plus a `testing` override is not a substitute:
neither the boolean nor a contextual name is accepted as activation,
so a separately loaded copy composing policy around the public surface
composes policy and nothing else.

Canonical core enforces the requirement, at the invocation boundary. Installing
the testing package adds an activation guard, and core's own `<Test>` consults
it before it mints a test harness and before it dispatches the public
`TestBehavior` chain that supplies what a test does. The guard reads the public
mode: inactive leaves `<Test>` invisible exactly as before, and active requires
a complete activation before any harness or body work.

The behavior surface keeps its stable name, its argument, its result, its
loaded-copy composition and its ordinary delegating behavior, and a handler
composed around it may observe, wrap, delegate or refuse what a test does. What
it may not do is answer for the decision that preceded it. Answering without
delegating is a legitimate use of that surface, and it reaches a decision core
has already taken.

Any refusal raised while that decision is being taken is a configuration failure
of the composition, and never a test outcome — whether the activation could not
be proved, a handler on the seam refused with an error of its own, or the chain
was answered rather than delegated. Refusing by throwing is a supported thing
for a handler there to do, and what it throws is its own business, so what marks
a refusal is where it was raised rather than what type it is.

A test whose activation was refused never ran. Absorbing that as a contained
test failure would leave a composition with no session — which has no completion
policy to convert a contained failure into a document failure — reporting a run
that ran no test as a success. Canonical expansion therefore withholds a refused
decision from every component failure handler, including one a package or a
document installs, rather than relying on a handler to decline it.

So under any composition, a refused activation:

- records, journals and reports no test result;
- renders no assertion diagnostic;
- causes no side effect the body would have caused; and
- fails the document execution, so a caller holding an execution handle observes
  `Err`.

Inactive tests are unaffected. Testing mode off still means `<Test>` renders
nothing, binds nothing, and runs nothing, with no result of any kind.

## Directory Targets

`xmd test` accepts a directory as well as a document, and defaults to the
current directory. These are the same command:

```sh
xmd test
xmd test .
```

A directory target discovers the documents beneath it recursively. The default
pattern is `**/*.test.md`, so ordinary Markdown such as `README.md` or
`notes.md` does not run. `--pattern` chooses a different glob:

```sh
xmd test workflows --pattern "**/*.spec.md"
xmd test workflows --pattern "**/*.spec.md" --pattern "**/*.check.md"
```

Explicit patterns replace the default rather than adding to it, and repeating
the option forms an inclusive union. Patterns are relative to the target root.
A document that several patterns match runs once, and the documents run in the
code-point order of their normalized relative paths, whatever order the
patterns were written in. A pattern chosen deliberately to be broad, such as
`--pattern "**/*.md"`, selects and runs ordinary Markdown.

Under a directory target each document searches for components in three places,
in order: its own directory, the target root, then the configured component
directories. A repeated directory keeps its first position. A component
therefore resolves beside the test that invokes it however deep in the suite it
sits, and two directories may hold same-named components without either
reaching the other. No `--include` is needed, and the working directory
does not change.

A single-document target keeps the configured component directories exactly.

Each document runs in its own execution and scope: bindings, component
registrations, and testing sessions belong to one document and are torn down
before the next one starts. A document that declares no tests fails on its own
rather than inheriting an earlier document's results.

The pretty reporter precedes each document's report with a heading naming its
relative path. Both reporters identify a failed document by that path. A failing document does not stop the
run; the remaining documents still execute, and a closing line names how many
of them failed. The run exits `0` only when every discovered document passes,
and `1` when any document fails or when no document matches.

`--pattern` applies to a directory, so supplying it with a single document is
rejected. A `--pattern` with no value, or one followed by another option, is
rejected rather than read as a glob; `--pattern=<glob>` expresses a glob that
begins with `-`. Options after `--` are not inspected. `--journal` writes one
trace for one document, so a directory target rejects it before any document
runs.

### Package test plugins

Declare the plugins a package's Markdown tests use in its `xmd.json`:

```json
{
  "test": {
    "plugins": ["./tests/support/test-plugin.mjs"]
  }
}
```

`xmd test` starts at the test document's directory and searches upward for
the nearest `xmd.json`. It checks the directory containing the nearest
`package.json` and stops there. Without a package manifest the search ends
at the filesystem root. An explicit symlink to a test uses the resolved
document's directory. A nearer config replaces the whole selection, including
when it declares no plugins. The invocation directory and directory target
do not affect which config is selected.

The CLI reads and validates the selected config before loading any Plugin for
that document. Paths beginning with `./` or `../`, and bare installed package
specifiers, resolve from the config directory. Absolute local paths and
`file:` URLs use the same rules as `--plugin`. Explicit flags append in argv
order and resolve from the invocation directory. Duplicate Plugin names
refuse the document before installation. A malformed config or a configured
module load failure names the config path. Plugin modules are trusted code
that execute with the host's permissions.

Each test document owns a fresh Plugin installation scope, including a
directory run spanning several packages. Install-time resources,
registrations and middleware end before the next document starts. Module
imports follow the host's ordinary module cache. A selection or installation
failure is reported for that document, and directory execution continues.
This lookup belongs to `xmd test`. Other commands and `REPL.Test` use their
own Plugin selections.

### Tests requested from the REPL

`REPL.Test` uses the same directory discovery convention and real per-document
useTesting sessions. Both REPL target forms retain the finalized configured-first
REPL profile; CLI directory promotion above remains specific to `xmd test`.
The [REPL testing contract](repl-spec.md#testing-session-components) owns its
structured report, admission, feedback, cancellation and retained-history rules.

## Atomic Tests

Atomic tests use `<Test>`:

```md
<Test name="Renders hello world">
  <Let as="result">
    Hello World
  </Let>
  <AssertEquals actual={result}>
    Hello World
  </AssertEquals>
</Test>
```

The `name` prop is optional metadata. An unnamed test is identified by its
source location; headings in the body remain ordinary output and are not
inferred as names.

The `timeout` prop is optional and declares this test's own timeout as a
duration (`500ms`, `30s`, `5min`), replacing the 20-second default. A malformed
duration is refused where it was written and fails only that test.

### Checked command failures inside a test

A foreground command that exits nonzero is a checked failure, and outside a test
it fails the run (executable-mdx-spec §3.6). Inside a `<Test>` it is
**contained**: it becomes that test's failed result, the run's own fatal record
stays clear, the tests after it still run, and the testing session's existing
completion policy is what fails the overall run. A contained outcome is decided
once — replay restores the failed result and the failing testing outcome from
the journal without running the command again.

Containment belongs to the `<Test>` construct, and canonical core owns it.
Core registers `<Test>` as one of its own defaults, and grants containment only
to that exact definition, only while it is expanding it. Nothing else confers
it: not a name, an origin, a context, a marker, an option, the request, or an
installation. `TestBehavior` supplies what a test *does* and decides nothing
about which element is one — it accepts no function, component name, marker or
container, and cannot make any other component contain a failure.

A repository component named `Test`, or another package that registers the name,
still wins ordinary default resolution and is chosen ahead of core's. Core's
definition was therefore not expanded, and the one that was receives no
containment: a checked failure inside it is the run's, exactly as it would be
anywhere else the document did not authorize one.

`useTesting()` with `execute()` needs nothing else. The host attaches no
installation, names no component, and receives no identity.

A test body behaves like any regular component body. Tests run sequentially in
expansion order. Each test runs in a child Effection scope and an isolated
binding environment. It inherits ambient context and bindings, but its context
changes, bindings, and ongoing effects do not escape. Its scope is fully torn
down before the next test starts.

Each test has a 20-second timeout by default; a `timeout=<duration>` prop on the
`<Test>` element declares that one test's own. A timed-out test is halted,
reported as failed, and fully torn down before execution continues.

An assertion failure, unexpected error, or teardown error fails only the current
test. Later tests still run. Unexpected errors remain distinct from assertion
failures. Output produced before an assertion failure or an unexpected error
remains in the report and is followed by the failure diagnostic. Two failures
report the diagnostic alone: a test that timed out was halted mid-body, and a
test whose teardown failed had already returned, so neither has body output to
keep. A teardown failure is reported as a diagnostic rather than as report text,
and carries the original error as its cause.

Nested `<Test>` elements are invalid. Skip, focus, and retry behavior is not
supported.

## Nested Executions

A test can run another document as a real root execution, without translating it
into TypeScript and without launching another `xmd` process:

```md
<Test name="bootstraps a package">
  <Execution host="run" target="./scripts/bootstrap.md" props={{ name: "x" }} as="run">
    <CollectOutput as="output" />

    <AssertEquals actual={run.kind} expected="settled" />
    <AssertEquals actual={run.result.ok} expected={true} />
    <AssertStringIncludes actual={output} expected="created x" />
  </Execution>
</Test>
```

This is not component composition. `<Execution>` creates a child document
execution with its own root import, target selection, journal, output stream,
scope and teardown. `host` names a **host profile** the trusted host supplies by
reusing the production assembly its command line already produces; a host that
offers no such profile refuses before the child's root is imported, and so does
an `<Execution>` written anywhere but inside a canonical `<Test>`.

`host="run"` takes exactly one of `target` or `source`. A `target` is an ordinary
document reference — a path, optionally followed by `#` and one target selector —
resolved by the same loader `xmd run` uses, so a kebab-named document in an
arbitrary directory is addressable without being a component. A `source` is
markdown supplied directly and follows the production `run -e` path: it reports
the `<eval>` identity and writes no file. `props` are the child root's props.

A child runs in the working directory the `<Execution>` was written in, not the
one the process was launched from. A `<Dir>` or `<TempDir>` around an
`<Execution>` therefore scopes the child as it scopes everything else in it: a
relative `target` resolves there, and a host profile that discovers an ambient
repository discovers it from there. The child's scope does not descend from the
document's, so this is the trusted host installing what the invocation was
standing in rather than the child inheriting it.

A `host="run"` child gets the production run assembly, which includes the
Plugins the invocation selected. It runs in an isolated scope and inherits no
middleware, no registration and no installation-scoped resource, so the host
installs the same Plugin **values** again inside that scope, with command `run`
— never the parent's live middleware and never a second reading of the command
line. What it reinstalls is the run profile: the bundled Git Plugin, which the test
root itself does not carry, plus whatever the invocation selected. A child of an
invocation that named no `--plugin` therefore receives Git's thirteen names and
nothing else, and one that selected a Plugin also receives whatever that Plugin
contributes for command `run`.

### Outcome and failure

With `as`, the binding receives one outcome, and it is readable from the
assertion body:

```ts
type ExecutionOutcome = { kind: "settled"; result: Result<Json> };
```

A settled `Ok` or `Err` is test data: the assertion body runs and can assert
about either. Without `as` there is nothing to assert about, so a settled `Err`
fails the owning test rather than passing vacuously. A host refusal before a
child exists raises directly and binds nothing.

### Declarations

`<DiagnosticJournal>`, `<CollectOutput>` and `<CollectJournal>` are declarations,
valid only as direct children of `<Execution>` and only before assertion content.
They are installed for the whole child lifetime, before the child's root is
imported; malformed or conflicting declarations fail before it too.

The harness reads its children in two passes. First it expands the declaration
prefix in a scan that stops where assertion content begins. After the child
execution is over, the ordinary pass runs: declarations answer with what they
observed, and the assertions run. An ordinary repository component that shadows
a declaration ends the scan where it is written.

`<CollectOutput as="…">` accumulates the child's rendered output for assertions.
It is passive: the child's output is displayed progressively either way, and
collection changes neither routing nor completion. When the child fails or is
cancelled, the binding holds the partial prefix. Ordinary `<Let>` stays
lexical — it captures the rendered content it wraps and never the child's stream.

`<DiagnosticJournal>` selects an isolated diagnostic journal for authored
collection from a `run` child, equivalent to the process-output retention
selected by `xmd run --journal`. Without it the child selects no authored
diagnostic journal and retains no process channels because output was
displayed. `<CollectJournal as="…">` binds a read-only snapshot of the authored
journal the host selected; it grants no retention and is malformed without that
selection. A trusted test host may separately save already-admitted execution
events as host-private failure artifacts after joined cleanup. Those files
confer no authored collection or continuation rights and do not change
`retainProcessOutput`.

A component declaration is recognized by the definition it resolves to, never
by its name. A repository `CollectOutput.md` is chosen ahead of this package's,
so it is an ordinary component: it renders where it is written and configures
nothing. A structural declaration is recognized only where core's grammar owns
it; `<Answers>` below is reserved syntax, so a repository file never supplies
that declaration.

### Deterministic Agent and elicitation configuration

A `run` child can receive deterministic Agent behavior and elicitation answers
without changing the document it executes:

```md
<Test name="revises one generated document">
  <Execution host="run" target="./prompt.md" as="run">
    <TestAgent>
      <TestAgent.Scenario
        session="review"
        src="./agents/review.md"
        models={{selected:"fixture-review",options:[
          {id:"fixture-review",efforts:{selected:"deep",options:["brief","deep"]}}
        ]}}
      />
    </TestAgent>

    <Answers>
      <Answer
        template="Review this program:{?source}"
        value={{ decision: "approve" }}
      />
    </Answers>

    <AssertEquals actual={run.result.ok} expected={true} />
  </Execution>
</Test>
```

In this exact position, `<TestAgent>` and `<Answers>` are declarations rather
than wrappers around assertion content. Each is a direct child of `<Execution>`
in its declaration prefix and may appear at most once. The TestAgent declaration
accepts direct `<TestAgent.Scenario>` children and requires one unless it
declares [inspection](test-agent-spec.md#inspecting-provider-options).
Scenario and inspection `models` share nullable catalog validation. The
inspection object, catalogs, models, effort catalogs and options arrays are
detached and frozen before host middleware receives the request. Only data crosses the
boundary; configuration state is created inside the child.
The Answers declaration contains one or more direct `<Answer>` matchers and no
other content. Their props, scenario documents, matcher templates, declaration
order and validation keep the contracts in `test-agent-spec.md` and executable
MDX §6.16.2. Both declarations belong only to `host="run"`; another host profile
refuses them before creating a child.

`<Answers delegate={true}>` is invalid as child configuration. An unmatched
elicitation fails through the Answers matcher provider and never falls through
to the `run` profile's terminal provider. A malformed declaration, an unreadable behavior
document, a duplicate scenario mapping or malformed answer data fails before
the child root is imported. A well-formed answer that does not satisfy the
child's eventual Elicit schema fails at that Elicit through ordinary final
response validation.

The configuration belongs to one exact `<Execution>`. Its TestAgent provider,
session state, scenario journals and answer matchers are created inside that
child's isolated scope and are torn down before its outcome is published. A
sibling execution receives fresh state even when it repeats the same
declarations under the same `<Test>`; a named session cannot continue across
the boundary. The behavior-document path resolves from the outer test document
under the TestAgent package's existing containment rule.

#### The Agent context a Plan is written with

A configured child can also give `<Plan>` its Agent context, which is the one
thing about it a document cannot arrange for itself.

Three surfaces, and they stay distinct. A **production run** supplies the
production ACPX context from the Agent stack the command settled. A **configured
`<TestAgent>` child** supplies the deterministic one from the controlled provider
its own declaration produced. A **direct `xmd test` root** and an **unconfigured
child** supply none: the root does not resolve `<Plan>` at all, because the run
profile's vocabulary belongs to a run, and an unconfigured child resolves the
same protected bytes every run resolves and is refused before a directory, a
provider, an Agent turn or a review exists.

Availability is the only thing that differs. What a Plan then runs under is the
Plan writer frame's fixed policy: the Plan system instruction, the deny-all
permission mode, the empty MCP-server and native-tool sets, the prompt-failure
policy and the document-capability refusals, installed in one place rather than
restated by each provider, so a second implementation cannot bring a weaker one.
The controlled provider is installed *inside* the Plan invocation rather than
inherited from what the child registered around itself.

A configured child is given a Plan writer root of its own, created outside
that frame and removed when the child settles — the Plan sessions underneath it
included, a named one among them, which production keeps and a test may not. The
Plan invocation still creates and proves its own empty session directory under
that root.

Only the canonical declaration this harness recognizes grants any of it. A
repository component named `TestAgent` ends the scan and configures nothing, so
a child that reached one is refused exactly as an unconfigured child is.

A scenario reaches the Plan's own turn by its exact authored label. The trusted
child host privately connects that label to the opaque conversation identity
`<Plan>` derives for the invocation. Scenario selection uses the label; provider
and scenario state remain keyed by the opaque identity and working directory.
This mapping belongs only to the sealed Plan-writer path, so ordinary Agent
use keeps exact-session matching and siblings share no state.

Only detached declaration data enters the host-profile request. A test cannot
send an Agent provider, Elicitation middleware, context, Api handler, execution
installation, controller or scope to the child. The trusted host consumes the
immutable data and installs the controlled providers before root import. Host
middleware may observe or refuse that request and cannot alter the declarations
or supply an outcome.

With TestAgent configuration, the child receives the controlled provider,
controlled native launcher and all seven ordinary Agent defaults, including
`<Session>`. Normal run-profile component resolution still decides whether those
defaults are selected: a repository `Prompt` or `Session` shadows the first-party
default exactly as it does under `xmd run`. With no TestAgent declaration, no
outer TestAgent provider crosses into the child. With no Answers declaration,
the run profile retains its terminal elicitation provider — asking when stdin
and stdout are interactive and refusing with the terminal-required error when
they are not, never opening a browser.

Scenario configuration, provider-private behavior journals and declared answers
are not child journal records. Prompts and elicitations the child actually
performs retain their ordinary production results and replay without contacting
either controlled provider.

### What may run a child

Canonical core mints one opaque harness per `<Test>` invocation and expires it
with that invocation; each `<Execution>` spends a single-use authorization from
it.

The harness is delivered rather than published: a trusted host attaches an
installer to the execution, canonical `<Test>` calls it inside the invocation
with that invocation's harness, and the installer registers the definitions that
can run a child with the harness in their closure — shadowing a refusing default
for exactly that test's body. There is nothing to read, so a repository component
named `Test` or `Execution`, a package registering those names,
`printErrors(fn)`, public middleware on any surface including the `<Test>`
behavior hook, a separately loaded package copy, and replaceable context all
acquire none of it. A document whose host attached no installer recognizes
`<Execution>` and refuses it, inside a canonical `<Test>` as everywhere else.

Host-profile middleware is policy. It receives a request rather than a child, so
it may observe, refuse and delegate the exact immutable request — and cannot
create a child, replace target, source, props, action or journal policy,
substitute a completion, or publish an outcome. A handler that returns without
delegating produces no child and is reported as the protocol violation it is.

The trusted provider is attached to the execution as a value before untrusted
installation, middleware or document code begins. The authorized definitions
close over that provider; public host middleware never receives it.

`<Execution>` receives an invocation-owned binding channel directly from the
engine. It reports only whether this exact invocation has `as`, and publishes
the exact child outcome once before assertions expand. The channel exposes no
binding name or environment and does not travel through the public `Component`
Api, Context, props, component metadata or stable names.

## Test API

`TestApi` controls testing mode. The `testing` operation returns `false` by
default and `true` beneath `<Testing>`:

```ts
import { testing } from "@executablemd/testing";

const active = yield* testing;
```

`TestApi` records completed tests in discovery order. Each result contains its
pass or fail status, optional name, source location, and structured error
details when it failed. Rendered test output is not duplicated in the result.

`useTesting` composes testing around the core execution entrypoint. It
installs the testing components and collectors, activates testing mode for
the execution, and returns a session whose `results` operation snapshots
completed tests in discovery order:

```ts
import { execute } from "@executablemd/core";
import { useTesting } from "@executablemd/testing";

const tests = yield* useTesting();
const execution = yield* execute(options);
const outcome = yield* execution;
const results = yield* tests.results;
```

Execution completion is an Effection `Result<string>`: `Ok(output)` on
success, `Err(error)` on document, infrastructure, or testing failure —
completion never throws once the execution handle exists. Under
`useTesting`, an otherwise successful execution completes as
`Err(TestFailureError)` after the output stream closes when any test failed
or no tests were discovered. A failure produced by the document itself
passes through unchanged, and the session's results remain available after
failure. One `useTesting` session applies per execution scope; its
middleware is removed with that scope. `xmd test` composes `useTesting`
around the same `execute` call the `run` command uses.

Registering the testing components without `useTesting` leaves testing mode
inactive: `<Test>` is skipped, assertion components stay usable, and an
explicit `<Testing>` boundary still activates its subtree and turns its
failures — or an empty boundary — into an `Err` outcome for the execution.

`TestApi` middleware is policy rather than activation. Overriding
`testing` to `true` over that registration activates nothing, and a `<Test>`
reached under it refuses before its body expands, as *Registration, mode, and
activation* describes.

Several documents share fixtures, never sessions. Fixture and provider state
that spans a suite is installed in an enclosing scope, and each document runs
in a child scope holding one `useTesting()` session and one execution. A
session's results are cumulative and its completion policy is the whole
session's, so one session around several documents would let a zero-test
document pass on the strength of an earlier one's tests.

## Assertions

Assertion components follow the conventional assertion function names and
parameter names. The initial components are:

- `<Assert>` and `<AssertFalse>`
- `<AssertEquals>` and `<AssertNotEquals>`
- `<AssertStrictEquals>` and `<AssertNotStrictEquals>`
- `<AssertExists>`
- `<AssertStringIncludes>`
- `<AssertMatch>` and `<AssertNotMatch>`
- `<AssertGreater>` and `<AssertGreaterOrEqual>`
- `<AssertLess>` and `<AssertLessOrEqual>`
- `<AssertThrows>`

Props map directly to the corresponding function parameters: `expr` for
truthiness assertions, `actual` and `expected` for comparisons, and optional
`msg` where supported. The operands are **captures**
(executable-mdx-spec.md §6.5): the assertion evaluates them itself, so what it
compares is the value the author wrote rather than a JSON projection of it —
which is what lets `<AssertStrictEquals>` compare by reference,
`<AssertExists>` tell `undefined` from absence, and `<AssertMatch>` take a real
`RegExp`. `msg` is an ordinary validated string prop.

`as` and `slot` belong to the engine, which consumes them before validation, so
an assertion accepts them like any other component: `as` binds the assertion's
diagnostic text.

Equality assertions and `<AssertStringIncludes>` accept either an `expected`
prop or rendered children as the expected string. The two forms are mutually
exclusive. Expected children expand in the current scope and environment, use
the same trailing-whitespace trimming as `<Let>`, and do not render
separately.

Numeric comparisons require an `expected` prop. Match assertions require a
`RegExp` through the `expected` prop. Unary assertions do not accept expected
children.

Comparisons are those of `node:assert/strict`, a runtime builtin rather than a
dependency, so a published package needs no registry configuration to install.
`<AssertEquals>` and `<AssertNotEquals>` are deep strict equality;
`<AssertStrictEquals>` and `<AssertNotStrictEquals>` are `Object.is`. Existence,
falsity, string inclusion and the ordering comparisons have no builtin
equivalent and are defined here: existence rejects only `null` and `undefined`,
string inclusion is `String.prototype.includes`, and the ordering comparisons
apply the relational operators — which coerce object operands, so a value whose
`toString` throws fails the comparison itself.

Deep equality is stricter than the `@std/assert` implementation used before
0.5.2 in two respects: `0` and `-0` are no longer equal, and an object with a
`null` prototype is no longer equal to an otherwise-identical plain object. Two
distinct `Error` values with the same name and message now compare equal, where
previously their stacks made them differ. Pathological operands — an invalid
`Date`, a `WeakMap` — are not specified and may differ between runtimes.

Ordinary REPL entries carry the existing assertion defaults without installing
testing behavior or a TestAgent. Their discovery and execution use the same
assertion forms and validation as ordinary xmd run; REPL.Test remains the
explicit Markdown-test boundary.

Assertion components work inside and outside tests. A failed assertion throws an
`AssertionError`. Outside a test, that error aborts document expansion. Inside a
test, `<Test>` contains and records it.

Assertions emit Markdown diagnostics in testing mode. During regular execution,
diagnostics are hidden unless `--verbose` is enabled. Failed assertions still
throw when diagnostics are hidden.

Diagnostics identify the assertion component and outcome. They include the
optional message and relevant actual and expected values. Failure diagnostics
include the underlying assertion detail when available. Their exact Markdown
layout is not prescribed, and formatting arbitrary values must not change the
assertion outcome or introduce a new failure.

`<AssertThrows>` is the one assertion that is not a value comparison. It wraps
children rather than taking `actual`/`expected`, and it
**requires** a `message` prop: a literal string is matched as a substring of the
raised error's message, or an expression evaluating to a `RegExp` is tested
against it. The assertion passes when expanding the body raises an error whose
message matches, and fails when the body raises nothing or raises a non-matching
error. It accepts an optional literal `as` binding that captures the complete
caught error segment — including its `cause` — into the environment for later
assertions. Unlike the other assertions it emits **no** pass diagnostic: the return channel
carries the caught segment for `as` to bind, and no other channel preserves a
durable rendered segment. A failure aborts the document when it occurs outside a
test (inside a `<Test>` it is contained and recorded), unchanged.

Additional assertion components use the same rules: they state their comparison
here, they raise an `AssertionError` on failure, and they use the shared
diagnostic behavior. A component must decide its outcome before anything formats
its operands, so that a value with a throwing or mutating `toJSON`, `toString`
or getter cannot change whether an assertion passes.

## Mocking

Testing has no separate mocking DSL. Tests install mocks through existing
context API middleware or helpers from `@executablemd/runtime/test`. Middleware
installed within a test applies to subsequent expansion in that test and is
removed with its scope.

## Named scenarios

A `<Scenario title="…">` declares one test under its behavior title. Write
one direct Given, one When and one or more Then steps, in order. Each step
takes a nonblank literal `description`. In ordinary rendering the title and
indented step descriptions appear in source order. The implementations run
only in testing mode.

The named test checks all steps for implementations before running any. A
self-closing step, whitespace, passive prose or an empty code fence supplies
no implementation. The test fails once with the missing step names and
descriptions, numbering sibling Then steps in source order. With complete
steps, their XMD components and executable blocks run in order inside the
same ordinary Test binding scope. Write each implementation in its step’s
default body. An assertion failure fails that test. Scenario uses the same
`Test` resolution as an authored test at that site.

See the [runnable example](../packages/testing/tests/fixtures/scenario.md)
and the [authoring conventions](../.agents/executable-style.md#writing-gherkin-scenarios).

## Unsupported Syntax

BDD syntax such as `describe`, `it`, `beforeEach`, and `beforeAll` is not
supported.

## Static checks in a separate Bun checkout

After [Bun setup](release-process-spec.md#preparing-a-separate-bun-checkout-and-building-offline),
run `bun --no-install --no-env-file scripts/lint-bun.ts`. It checks source and
prose lint, architecture, formatting, and dead code in that order. It checks
Bun readiness before launching a tool and returns the first failure's exit
status. The tools run through the invoking Bun using the checkout's locked
JavaScript entries. They install nothing and leave checked files unchanged.

Use `--dead-code` to run Knip alone or `--fmt-write` to explicitly rewrite
formatting under `packages` and `scripts`.

Run `bun --no-install --no-env-file scripts/check-bun.ts` for strict TypeScript
checking of the Bun CLI and the separate Bun setup, build, and check tools.
The projects start from those entry points and follow their imports using
Bun package conditions. The installed TypeScript compiler emits no files.
The existing checks cover the remaining source, site, and tests.
The native Bun setup proof runs lint and both type projects before building,
in the same offline environment.

The ACPX vendor suite inspects Bun's bundle metadata for the standalone entry
and requires the patched runtime, with no published ACPX import.

### Verify a commit from a clean Bun checkout

Commit, then run
`bun --no-install --no-env-file scripts/verify-clean-bun.ts` on macOS or Linux.
It proves that Bun setup is the only step that installs anything. It needs the
tools Bun setup needs, and nothing installed in the checkout it starts from. On
a [receiving host](release-process-spec.md#preparing-a-separate-bun-checkout-and-building-offline),
add `--from <dir>` with a packet made for the same commit.

The command clones `HEAD` into a scratch directory with its own home, temporary
and cache directories, and runs `scripts/setup-bun.ts` there once. It ignores
uncommitted changes and says so when there are some. It then proves the
following in that clone and exits nonzero at the first step that fails:

1. **The offline environment is real.** The operating system denies outbound
   network. A local server that Bun reaches normally must be unreachable from
   inside. Bun must be on `PATH`, with Node, Deno, pnpm, npm, npx and tsx
   absent.
2. **The checks work at the same time.** Lint, the type check, a fixed list of
   tests, `scripts/build-bun.ts` and `scripts/compile-bun.ts` start together.
   The two builds write separate executables. Every check finishes even when
   another fails, and each failure's complete output is printed as it settles.
3. **They changed nothing.** The tracked files, the three lockfiles, every root
   and member `node_modules` with its links, the generated modules and the
   directories setup used must equal what setup left. Git must report no
   untracked file. The checks get a home, configuration, cache, package cache
   and Rust toolchain directory of their own, empty to begin with, and must
   leave them empty. The exceptions are the temporary directory and Bun's cache
   of transpiled modules (`bun/@t@` in the cache directory), which Bun fills
   whenever it runs a large module. This comparison runs after a failed check
   too, and is reported with the failure.
4. **The executables stand alone.** Each prints its version, runs a document
   that imports a package, and prints component documentation from an empty
   directory with no runtime on `PATH`.
5. **Unprepared checkouts are refused.** In a copy of the prepared checkout,
   lint, the type check and both builds must each refuse a missing
   installation, readiness record or required dependency, and a stale lock,
   manifest or generated module. Each refusal names the problem. What was
   removed must still be absent, and what was stale must hold the same bytes.
   The directories in step 3 must still be empty, and no executable is written.

The tests are listed in `scripts/verify-clean-bun.ts`, each with what it is
there for. They run the generated terminal, Markdown and Claude modules, render
a page body through the HTML packages only Web depends on, start CLI children
and run one Markdown suite. The list is not the Bun corpus, which the
[`test-bun` job](#ci-topology) runs: some of those files start Node, npm or a
loopback server. The test runner has no readiness check of its own, so step 5
does not cover it.

The command runs on macOS and Linux and proves the host it runs on. Files Git
ignores outside `node_modules` and the generated modules, such as `dist/` and
`.xmd/test-artifacts/`, are not compared.

Setup installs through a package cache it removes, so its own directories may
end up empty. The installed store is what later steps read. Replaying the
install from a warm package cache is a separate check in
`scripts/test-bun-setup.ts`.

`deno task verify:clean` and its CI job continue to prove the Deno preparation,
the release compile and interference between runtimes.

## Repository Runtime Suites

The sections above specify the Executable Markdown testing language. This one
specifies something different: how *this repository's* own test corpus — its
TypeScript test files and its Markdown suites — is discovered, divided, and
run under each supported runtime. It changes nothing about `<Test>`,
`<Testing>`, assertions, or mocking.

### One corpus

`listTestFiles(root)` is the only discovery source. It returns sorted
repository-relative POSIX paths for every `*.test.ts` beneath `tests/` in each
root workspace member plus `scripts/tests/`, and the Markdown suites, and
nothing else. Walking those concrete directories rather than the repository
root is what keeps nested worktrees, the site, and the deliberately malformed
fixtures out without naming any of them.

The TypeScript paths and the dedicated bench directories
`examples/repl-bench/tests/` and `examples/xmd-profile/tests/` together cover
the files Deno's own test-file pattern finds in the repository. A test file
outside both would run under no runtime at all, so a regression test checks
that the sharded corpus and the bench directories form a partition.

A Markdown suite is a regular file at one of these registered paths:

- `packages/cli/tests/document-suites/evaluate/Evaluate.test.md`
- `packages/cli/tests/document-suites/file-copy/FileCopy.test.md`
- `packages/cli/tests/document-suites/inline/Inline.test.md`
- `packages/cli/tests/document-suites/plan/Plan.test.md`
- `packages/cli/tests/document-suites/props/Props.test.md`
- `packages/cli/tests/document-suites/syntax/Syntax.test.md`
- `packages/cli/tests/document-suites/targets/Targets.test.md`
- `packages/cli/tests/document-suites/verbose/Verbose.test.md`
- `packages/test-agent/src/NativeSessionLaunch.test.md`
- `packages/test-agent/src/SessionConfiguration.test.md`

The REPL Bench journeys are a separate corpus with its own discovery:
`listBenchJourneys(root)` returns every document `xmd test` finds under
`examples/repl-bench/journeys` with its default pattern. No runtime corpus
includes them. The [`repl-bench` job](#ci-topology) runs them.

Discovery skips symlinks and directories. The registered paths admit only the
listed documents, so helpers and intentionally failing fixtures stay outside
the corpus.

### Applicable corpus

`applicableTestFiles(runtime, root)` is discovery minus the entries
`scripts/runtime-test-exclusions.ts` records for that runtime, in the same
sorted order. Every supported runtime has its own explicit list, even when
that list is empty.

A runtime exclusion is recorded only through that manifest, and each entry
carries a reason and an issue. The manifest is validated structurally; it cannot
show that an excluded test has become portable, so removing a stale entry stays
a manual act. The [CI jobs](#ci-topology) that build and test executables own the
compiled suites outside the runtime shards.

### Versioned weights

`test-weights.json` records how long each applicable file takes under each
runtime, in milliseconds. It is version 1 and carries provenance — the commit,
the run URL, the attempt, the runner label, and all three runtime versions —
because a weight measured on another machine, image, or commit describes a
corpus that no longer exists.

The reader checks the version, provenance, runtime names, test paths, and
positive integer weights. A test path is either a repository-relative
TypeScript test path under `tests/` or a Markdown suite path matching
[the discovery rules](#one-corpus).

The optional `benchJourneys` section records the same for the
[REPL Bench journeys](#one-corpus), in milliseconds per document on each host
that runs them. Its keys are exactly `macos-latest` and `ubuntu-latest`. Each
host carries `files` and a complete `source` of its own, because a terminal
journey's duration on one host does not describe the other. The reader refuses
a missing or unknown host, a path that is not a journey document, a `runner`
other than the host's key, and a Deno version string that names another
platform. A file without the section is valid.

`deno task weights:measure` is the only command that writes it: it measures,
then assembles.

`weights:measure <runtime> <directory>` measures one runtime. It runs each
applicable file alone, in sorted order, through that runtime's exact one-file
command, and times the child with a monotonic clock. It keeps
`<directory>/test-weights-<runtime>.json` current: the record carries the
runtime, a status, the full provenance, the applicable corpus it derived, every
file that passed with its milliseconds in the order it ran, and the failure if
there was one. Its status is `partial` before the first file and after each one
that passes, `failed` with the file and exit status when a file fails — which
stops the measurement — and `complete` once every file passed. A run that is cut
off leaves `partial`, so an unfinished measurement is never mistaken for a
finished one. The record has one current shape, and a reader refuses a missing,
extra or malformed field.

`weights:measure journeys <host> <directory>` measures the journeys on the host
it runs on, one document at a time, through the command
[a journeys lane](#ci-topology) runs. Its record is
`<directory>/test-weights-journeys-<host>.json`, with `host` in place of
`runtime` and the same statuses and rules. It refuses provenance from another
host before it runs a journey.

`weights:measure assemble <directory>` writes `test-weights.json` from the
three runtime records and both journey records, and only when every one is
`complete`; agrees with the commit, run URL and attempt the environment names;
names the runner the environment names, or its own host for a journey record;
records the same three runtime versions as the others; derived the same corpus as
the checkout; and measured each of its files exactly once, and no other file.
Journey records compare the Deno release without the platform after it.
Otherwise it refuses with every problem named and writes nothing — a file
assembled from a runtime that failed halfway, or from two runs, would be
indistinguishable from one measured on a healthy corpus.

`weights:measure assemble-journeys <directory>` installs a run's journeys when
its runtime measurement did not finish. It reads only the two journey records
from `<directory>` and holds them to the same rules, against the commit, run URL
and attempt the environment names, each other's runtime versions and the
checkout's journeys. It then replaces the `benchJourneys` section of the existing
`test-weights.json`. Every runtime weight and the file's own `source` keep their
values, so the file names one run for the runtimes and another for the journeys.
It ignores runtime records, and refuses when `test-weights.json` is missing or
invalid.

These writes go through a staged copy of the invocation's own, so each is atomic
and a cancelled run removes only its own staging. Ordinary verification never
rewrites either.

### Fallback

A file with a recorded weight uses it. A file without one is charged the
*maximum* recorded weight among the applicable files that do have one:
conservative, non-zero, and named in the shard's log. Weights recorded for files
that have since left the corpus are ignored entirely, so a deleted outlier
cannot inflate that fallback forever.

When no applicable file has a recorded weight there is no conservative number to
pick — a zero would pack the corpus onto one shard and a constant would be a
timing assumption in disguise — so the partition refuses.

The journeys use the same rules with their own host's weights, except the last.
When no journey has a recorded weight for the host, every journey counts
equally, and the lane's log says so instead of predicting a duration. This lets
the lanes run before their first measurement is committed. It applies to the
journeys alone and writes nothing to `test-weights.json`.

### Partition

Each runtime's applicable corpus, and each host's journeys, are partitioned
independently, by
longest-processing-time-first assignment:

1. order the files by descending effective weight, breaking equal weights by
   ascending repository path;
2. create the requested number of indexed empty shards;
3. assign each file in turn to the shard with the lowest total weight, breaking
   equal totals by the lowest shard index;
4. sort each shard's assigned paths; and
5. retain shard indices rather than re-sorting the shards.

This minimizes the longest shard rather than equalizing file counts, because the
wall clock a run waits on is the slowest shard. A count below one or above the
applicable file count is refused, as is an index outside `1..count`.

The result is a pure function of the applicable paths, the weights, the count,
and the index: repeated calls return byte-identical lists, which is what lets a
matrix job be told only its index and still be certain it runs exactly the files
no sibling runs. The shards are pairwise disjoint and their union is exactly the
applicable corpus — every applicable file runs exactly once per runtime.

### Execution

`runtime-tests.ts <deno|node|bun> [<index>/<count> | <test file>...]` runs a
runtime's tests. Under Bun it also takes `--changed[=<ref>]` or
`--related=<path>`, described in [Affected tests](#affected-tests). With no selection it runs the applicable TypeScript files in one
native invocation, then each applicable Markdown suite through its one-file
command, and exits with the first failure of either portion.

Test files are named by repository-relative path, optionally prefixed with `./`.
TypeScript files and Markdown suites can be named together. Each runs once: the
TypeScript files in one native invocation, then each Markdown suite in the order
named, even when a suite is named first. If the TypeScript invocation or a suite
fails, the remaining suites still run, and the run exits with the first failure.
The runner lists the files before it starts. It checks every name first and
starts nothing if one is not a discovered test file or is excluded from that
runtime. For an excluded file it prints the recorded reason and issue.
Directories, partial names and other options are refused. Each
TypeScript path reaches the native runner with a leading `./`, because Bun
treats a bare path as a filter that also matches nested copies.

With `<index>/<count>` it resolves that shard and invokes its files serially, in
sorted order, each through that runtime's one-file command:

- Deno — `deno test --allow-all --frozen --reporter=dot <file>`
- Node — `tsx --tsconfig tsconfig.node.json --test --test-concurrency=1 <file>`
- Bun — `bun test --timeout=300000 <file>`

A Markdown suite runs as `xmd test <file>` through the same runtime's CLI
source entrypoint, resolved from the runner's checkout:

- Deno — `deno run --quiet --allow-all --node-modules-dir=manual --cached-only --frozen packages/cli/src/deno.ts`
- Node — `tsx --tsconfig tsconfig.node.json packages/cli/src/node.ts`
- Bun — `bun packages/cli/src/bun.ts`

The CLI runs from the repository root. A shard names each Markdown suite when
it starts and passes `test <file> --reporter=failures`. Weight measurement
passes the same arguments. Local unsharded runs use the default reporter.
Deno weight measurement also uses the same dot reporter as Deno shards.
The CLI inherits the environment (`PATH`, the Deno cache and install variables, `XDG_CACHE_HOME`,
`TMPDIR` and `XMD_TEST_ARTIFACTS`). Individually registered suites use the
CLI's default includes and file permissions. Deno launches of `Plan`,
`NativeSessionLaunch` and `SessionConfiguration` select the test-only worker
plugin. It carries the prepared Deno flags into TestAgent workers. The CLI
document suites load a test-only plugin for subprocess assertions.
`<XMD.Run>`, `<XMD.Syntax>` and `<XMD.Test>` launch the corresponding source CLI
subcommand under the suite runtime in the enclosing fixture's working
directory. They pass arguments without shell interpretation and capture the
exit status and both streams without forwarding child output to the outer
reporter. Each launch has the test launcher's 60-second deadline. A timeout
ends the scoped launch and reports the output captured before teardown.
Under Deno, Syntax and Verbose subprocesses use manual module resolution,
cached dependencies only, and a frozen lockfile.

A Markdown path the registration does not name has no launch: the one-file
command refuses it rather than starting it with a profile nobody chose for it.

`SessionConfiguration` has a 120-second whole-launch deadline under each
runtime. Other individually registered suites have a 300-second whole-launch
deadline under Bun and use their authored test deadlines under Deno and Node. A
suite that reaches its deadline is stopped and its cleanup joined, its path and
deadline are reported, and it fails with status 1. The files after it still run.
Each authored Test deadline and the default per-test timeout remains effective.

The same operation reads the prepared `node_modules/effection` link before and
after a Markdown suite. A link that changed or disappeared fails the file with
a message naming both targets; a file that already failed keeps its own status.

A malformed runtime, index, or count is refused before any test process starts.

A numeric failure does not prevent the files assigned after it: the shard
continues, retains the first failed file and its status, and exits with that
status once every assigned file has had its chance. A status without a numeric
code — a signalled child — is failure. The shard streams the output its
selected reporter emits. Deno's dot reporter keeps failure details and omits
test console logs.

Cancellation is distinct from failure. Halting a shard halts the process group
of the file it is running, releases that file's scratch state and starts no
later file.

`deno task test` is the local Deno suite. With no arguments it runs native
discovery, then each applicable Markdown suite through its one-file command.
This retains Deno's local coverage of active tests outside the CI corpus.
Native arguments reach `deno test` unchanged, so `--changed`, `--related` and
other options keep Deno's native discovery and selector behavior, and native
Markdown doctests outside the applicable corpus and other focused paths keep
their Deno meaning. Select an applicable Markdown suite by its
repository-relative path, optionally prefixed with `./`. That selection may
include native test paths and must contain only paths. A Markdown path the
registration does not name stays a native argument. Each portion runs only
when it is nonempty, and the first failure is the status. `pnpm test:node` and
`bun run test:bun` are the `runtime-tests.ts` run of their runtime. Alone they run
its whole corpus, and `bun run test:bun <test file>...` runs the named files.

### Affected tests

`bun run test:bun` selects test files from a change:

| Selector | Paths it starts from |
| --- | --- |
| `--changed` | uncommitted changes: staged, unstaged and untracked |
| `--changed=<ref>` | those, and what the branch changed since its merge base with `<ref>` |
| `--related=<path>` | one repository file |

Both sides of a rename or copy count as changed. A selector stands alone. The
runner starts nothing, and exits with 1, when the selector is combined with
another argument or has an empty value, when the ref names no commit or shares
no history with `HEAD`, or when the related path is not a repository file. Under
Deno and Node `runtime-tests.ts` refuses both options. `deno task test` keeps
Deno's own.

A changed or related test file selects itself. Any other path selects every test
that reaches it through one import graph. The graph covers TypeScript and
JavaScript imports, re-exports, type imports and literal dynamic imports. The
locked TypeScript compiler resolves them with the Bun conditions, across
workspace packages. It adds these relations, which an import does not show:

- A string literal that names a repository file or, relative to its module, a
  directory. This covers fixtures, child entrypoints and workflow files.
- The directory part of a relative template, such as `./documents/${name}`. This
  covers documents a module loads by name.
- For a Markdown component, the directory named after it, which holds its parts.
- The CLI, for a suite that starts it through the test launcher and for every
  Markdown suite.
- For a CLI document suite, the files in its directory and the shared `xmd.json`
  and `fixtures/`. For another registered suite, the files that share its name.

The selection widens where that graph could miss a test:

| Change | Selected |
| --- | --- |
| Root manifest, lock or resolver configuration; a member's `package.json` or `deno.json`; test discovery, exclusions or the runner | every test |
| A workspace import that does not resolve | every test |
| A deleted file, or one with no known test that Bun runs, in a member's `tests/` | tests that reach anything in that `tests/` |
| The same elsewhere in a member | tests that reach anything in that member |

A module that names a whole member, its `src/`, its `tests/`, or another source
directory it does not load from by name is a scan. A change there selects the
tests that reach the scan, but the scan does not make them known tests of the
file. Neither does a test Bun excludes. A changed or related test that Bun
excludes is reported and widens nothing.

A deleted test file widens nothing. A path outside every member that no test
reaches selects nothing. A computed import, or a path assembled at run time, is
invisible to the graph when other tests do reach the file; name those tests.

Before it starts, the runner prints each widening with its reason, each path no
test reaches, each affected test that Bun excludes, and the files it runs. They
run as named files do. An empty selection says so and exits with 0.

### CI topology

CI jobs that prepare a Deno worktree run the frozen no-op npm prefetch in their
preparation step before `deno task deps` or `deno task setup`. Its single
repeat recovers an interrupted initial download while leaving the later
preparation command and checks single-attempt. The `Install dependencies` step
retains its name. The prefetch prints retry and completion boundaries so Main
Health classifies only the final failed attempt in that step's log, including a
download failure in the later dependency task.

The `filesystem-contract` matrix also runs that prefetch in its `Install
dependencies` step before its focused `deno install --entrypoint --frozen
packages/runtime/tests/host-files.test.ts`. The focused install and the later
probe graph cache each run once.

After that matrix confirms its Bun, every release target also runs
`packages/cli/tests/bun-adapter-launch.test.ts`. It starts a script with [the
launcher a Bun host runs a carried archive
with](acp-client-spec.md#adapter-snapshots), from a project whose `.env` and
`bunfig.toml` Bun alone reads, and neither reaches the script. The Windows
`standalone-bun` row also runs the carried archive installation and continuation
suite with compiled provider doubles. POSIX rows use shell doubles that expose
project settings; the separate launcher suite checks those settings on Windows.

GitHub can schedule all 50 Linux runtime shards at workflow admission by
default. The static jobs `test-deno`, `test-node` and `test-bun` have no
dependencies. Their planned counterparts append `-planned` to each ID and
wait only for `runtime-plan`. Both families use the same check names, such
as `test-deno (1/22)`, and the same `fail-fast: false` matrices of 22 Deno,
14 Node and 14 Bun shards. Each hosted shard repeats its runtime's preparation,
passes its index and count only to `Test` and uploads failure journals on
failure or cancellation.

Only the first attempt can run the hosted planner. It requires repository
1175970750, actor 74687, `XMD_LOCAL_CI=true`, a nonempty `XMD_LOCAL_SHARDS`
and either a push to `refs/heads/main` or a PR targeting `main` from that
repository and authored by that owner. Otherwise the static jobs run and
the planner, planned jobs and verifier skip without taking runners.

For a candidate PR the planner reads its direct base. A stack branch, empty
base or failed lookup keeps all work hosted. A selection names one to four
distinct shards separated by commas, such as `bun-1,deno-22,node-13`.
Indices start at 1 and end at the runtime's shard count. Whitespace, leading
zeros, duplicates, `all` or any invalid key invalidate the whole list.
One plan supplies the sorted comma-separated `local_jobs` and the matching
numeric shard exclusions for each runtime. An empty selection gives three
empty exclusion lists. A failed planner fails the attempt.

After a successful plan the three planned jobs and `runtime-results` start
independently. With an empty selection the verifier reports `Hosted runtime
shards` and all 50 shards run on GitHub. Otherwise GitHub runs the complement
(at least 46 shards). The broker independently validates the selection and
partition against the reviewed workflow and uses a distinct disposable
runner for each selected shard. Bun shard 1 runs the source CLI worker-relaunch
smoke once, including when delegated. A failed smoke fails that shard.

`Verify private runtime shards for <sha> <local_jobs>` requires owner 74687
to attest success for every selected shard on the tested SHA under
`xmd-runtime/<run ID>/<attempt>`. Ten unanswered polls fail verification.
Pending acknowledges the request and allows waiting up to the five-hour
bound. Failure, error, cancellation or missing proof fails verification.
Private failures retain their journals in the private run.

The required `green` check always logs and checks all 18 dependency results
from `needs`. Exactly one complete runtime pattern passes.

| Static jobs | Planner | Planned jobs | Verifier |
| --- | --- | --- | --- |
| All succeed | Skips | All skip | Skips |
| All skip | Succeeds | All succeed | Succeeds |

`main-green` must succeed on PRs and may skip on pushes. `composability`
must succeed on pushes and `ci-main-red-fix` PRs and may skip on other PRs.
All eight remaining jobs must succeed. Missing results, unexpected skips,
mixed families, failures, timeouts and cancellations fail the check.

A full rerun takes the static route. A failed-job retry can retain successes
and planner outputs even when `needs` reports a skipped planner. Either
complete pattern can pass. Static jobs ignore the plan. Re-evaluated planned
matrices and the verifier select `private_ci: [false]` before reading any
old output, and the matrices exclude nothing. No retry requests private
work or waits for private status. When the verifier reruns, it checks all
pages of that attempt's jobs for exactly one live or successful row per
expected hosted shard name. It ignores skipped placeholders and unrelated
jobs. The matrix results still prove completion. If coverage is uncertain,
rerun all jobs or disable delegation and start a fresh event.

The required `lint` job typechecks the complete source and test graph that
`tsconfig.node.json` selects, before it runs lint, formatting and the dead-code
check. It is the only CI job that checks that graph, and no runtime shard
repeats it. TypeScript runs under the pinned Bun, from the checkout's installed
package:

```text
bun --no-install --no-env-file node_modules/typescript/bin/tsc \
  --project tsconfig.node.json --noEmit
```

`lint` is also the only CI job that checks the generated publish workflow. It
runs the generator through the source CLI under the pinned Bun, then fails if
`.github/workflows/publish-packages.yml` differs from the committed file:

```text
bun --no-install --no-env-file packages/cli/src/bun.ts \
  run scripts/gen-publish-workflow.md
```

Every CI job that sets up Bun pins 1.5.0, the first version that lets the
entrypoint answer an eval block's imports. `lint`, both families of Deno and
Bun jobs, `filesystem-contract` and `composability` confirm that version after
their last preparation command and before the first check, test or proof that
uses it. A different version fails the job.
`repl-bench` confirms it inside its preparation step, because its acceptance and
journey steps run whenever that step succeeded. `standalone-bun` confirms it
together with the row's machine, as the [release process
spec](release-process-spec.md#the-standalone-bun-build) states. The pin selects
what CI runs and does not limit the versions a feature supports.

The `smoke` job builds `dist/xmd` and runs seven suites outside the runtime
matrices. Four cover component form dispatch, Plan, plugins and test
diagnostics. Three cover REPL issues, push and repositories.

The required `standalone-bun` job is a `fail-fast: false` matrix of the release
targets, each on its own native runner. It runs `bun-standalone.test.ts`,
`bun-session-ownership.test.ts` and `bun-sidekick-sessions.test.ts` from
`scripts/tests/` outside the runtime matrices. Sidekick drives POSIX
terminals and signals and runs only on macOS and Linux. Two rows of
`bun-standalone.test.ts` read process groups and process state to establish
that an invocation settles the subprocesses it owns, so they run on every row
but Windows. They hold the executable by its own handle, so a run wedged in its
own shutdown is reported at the row's deadline rather than waited on. The POSIX
rows also drive the REPL journeys the `smoke` job runs against `dist/xmd`: both
issue journeys, push, pull request, files, both Repository placements and both
Git placements. Every row runs the failing Markdown test whose progress and
journals `test-diagnostics-compiled.test.ts` checks, and the cases
`plan-component-compiled.test.ts` and `plugin-compiled.test.ts` register for
`dist/xmd`; the one that runs `xmd plan` in a terminal is skipped on Windows. The
suite also runs the journeys the `smoke` job's `scripts/smoke-foreground.ts`,
`smoke-loaded-copy.ts`, `smoke-fetch.ts` and `smoke-run-composition.ts` run, from
`scripts/lib/compiled-smoke-journeys.ts`. Every row runs the separately
loaded core and `<Fetch>`. Progressive output, fail-fast and repository
composition run `bash` blocks with the system's commands, so they run on the
POSIX rows. The suite also runs the documents the `smoke` job's own steps run, as
[the table below](#direct-smoke-steps-on-standalone-bun) maps them, and a Claude
turn's retained usage, as [the table after
it](#claude-smoke-scripts-on-standalone-bun) maps it. One row of
`bun-standalone.test.ts` runs only on the Windows x64 row, because only that
host can get it wrong: it installs Codex the way npm does, as a `.cmd` shim and
the extensionless file beside it, in a directory on `PATH` holding a space and
parentheses; it names neither the launcher nor `ComSpec`, so the host's own
search selects the extensionless file, and it reaches a completed turn through
the command processor
([acp-client-spec.md](acp-client-spec.md#adapter-snapshots)). On the Windows x64 row,
`bun-session-ownership.test.ts` additionally runs its real embedded Claude and
Codex `xmd.exe run` group against Bun-compiled CLI doubles with Node and npm as
explicit host prerequisites, covering spaced paths, legacy string-only resume,
live contention and explicit recovery. The matrix also runs
`scripts/tests/advisory-lock.test.ts` under Bun. The Deno shards keep that
suite, while the Node and Bun shards exclude it. Within `bun-standalone.test.ts`, a dedicated `@executablemd/web` group exercises
`livePage` and `renderBody` directly under Bun, serving a caller-supplied page
and declared same-origin assets with exact security headers, custom submission
validation (`422` refusal and `204` acceptance), and clean teardown.
Before the suites, each row rebuilds the Claude module once and
[compares it with the one Deno prepared](release-process-spec.md#preparing-it-with-bun)
within five minutes. It then checks the Markdown module within five minutes.
Linux x64 and Apple silicon [rebuild and compare it](release-process-spec.md#preparing-the-markdown-module-with-bun).
The other three targets verify its bytes. The terminal runtime check follows
with a ten-minute limit. The four POSIX rows [rebuild and compare it](release-process-spec.md#preparing-the-terminal-runtime-with-bun),
and Windows verifies its bytes. Every row then verifies the delivered Ghostty
module with `scripts/verify-ghostty-bun.ts` within two minutes
([release process §14](release-process-spec.md#14-prepared-ghostty-terminal-module)).
Each row runs its remaining suites and the separate Bun setup proof even when a
check or an earlier suite fails, gated by
`!cancelled() && steps.host.outcome == 'success'` so no failure masks another.
After the four suites, the three receiving targets (`x86_64-apple-darwin`,
`aarch64-unknown-linux-gnu` and `x86_64-pc-windows-msvc`) download their
matching verified transfer packet (`bun-markdown` or `bun-markdown-tty`) into
runner temp, and every row runs `scripts/test-bun-setup.ts` within 35 minutes in
a fresh detached checkout of `GITHUB_SHA` without mutating the reference row's
supplied Linux modules. The Linux x64 row then [packs the npm packages and
verifies them installed](release-process-spec.md#npm-tarballs-for-a-bun-rehearsal)
within 20 minutes, in another fresh checkout of `GITHUB_SHA`. The tarballs do not
depend on the target, so no other row packs them.

The job needs the required `standalone-bun-inputs` job,
which runs on `ubuntu-24.04`, verifies Deno 2.9.6, prepares the generated modules
every row embeds, and packages both transfer packets through
`scripts/bun-transfer.sh`. After downloading the reference modules, each row
installs its packages through [the native dependency
phase](release-process-spec.md#the-native-dependency-phase). The [release process
spec](release-process-spec.md#the-standalone-bun-build) states what a row proves.

Concurrency inside a shard is not enabled.

The required `site` job installs the site's dependency graph from its server,
client and Vite configuration entry points. The site's checks and production
build run without preparing the Core runtime.

The required `repl-bench` job runs the ReplBench and XMD Profile tool tests
and executes the product acceptance documents in `specs/` through a real PTY.
It is a `fail-fast: false` matrix of host and lane. Pushes to `main` run every
lane on Ubuntu and macOS. Pull requests run every lane on Ubuntu and the
`journeys` lanes on macOS. Each lane is its own job, so lanes run in parallel
and share no checkout, terminal or saved state:

- `sidekick` runs `specs/sidekick.test.md` alone.
- `product` runs the tool tests and every other `**/*.test.md` document
  beneath `specs/`, so a new acceptance document joins it without a workflow
  change.
- `journeys-1` to `journeys-4` each run one part of the ReplBench example
  journeys, [partitioned](#partition) with the lane's own host weights, so each
  document runs in exactly one lane per host. `journeys-1` also runs the driver
  exit and teardown suites, which run nowhere else.

Both acceptance lanes run the `specs` directory target narrowed by
`--pattern`, so each document runs once per host. The `product` lane escapes
every glob character in each discovered path, so each pattern names exactly
its own document, and a failed discovery fails the lane instead of running a
partial list. The Sidekick document has
its own lane because it outlasts the rest of the acceptance corpus: measured
serially on one machine at `4bbe4164b`, its 44 cases took 379 seconds and the
other three documents' 31 cases took 214 seconds.

A journeys lane runs `scripts/bench-journeys.ts <host> <index>/4`. It logs its
documents, then launches them in one `xmd test`:

```text
deno run --allow-all --cached-only --frozen --node-modules-dir=none \
  packages/cli/src/deno.ts test examples/repl-bench/journeys \
  --pattern <document> ... --reporter=failures
```

The directory target keeps the journeys' component search path and plugin
configuration. Each pattern is one escaped relative path. An unknown host, an
index outside the count or a missing `test-weights.json` fails before any
journey starts.

Each lane uploads its generated SVG checkpoints, terminal transcripts, launch
and closure records, command output and available failure journals as
`repl-bench-<host>-<lane>-attempt-<attempt>`. CI triage reads a failed lane's
evidence from that artifact, and a run that predates lanes from its single
`repl-bench-<host>-attempt-<attempt>`. `green` requires the job on both events,
and its matrix result is a success only when every lane on every host
succeeded.

#### Direct smoke steps on standalone Bun

These `smoke` steps name `dist/xmd` or a probe script directly. Each has an
equivalent in `bun-standalone.test.ts`, from
`scripts/tests/support/compiled-document-journeys.ts` unless the table names
another source. The Deno steps still run.

| `smoke` step | Standalone Bun equivalent | Rows |
| --- | --- | --- |
| Smoke test the compiled binary | `guideJourney` | POSIX |
| Smoke test attached-service ping-pong | `attachedServicesJourney` | POSIX |
| Smoke test the built-ins with no search path | `builtInsJourney` | POSIX |
| Smoke test an inline document | `inlineDocumentJourney` | all |
| Smoke test the secret-detection opt-out | `secretDetectionJourney` | all |
| Smoke test a value root's JSON result | `valueRootJourney` | all |
| Smoke test document targets | `documentTargetsJourney` | all |
| Smoke test the compiled binary as a test agent | the worker relaunch case in `bun-standalone.test.ts` | all |
| Smoke test `xmd run` through ACPX | `agentJourney` | POSIX |
| Smoke test the packaged component documentation | `scripts/lib/documentation-probe.ts`, which `scripts/smoke-documentation.ts` also runs | all |

The four POSIX suites run `sh` or `bash` blocks. They start in the checkout with
the same arguments as the Deno steps, because their documents name checkout paths
and their components import the checkout's packages. The guide and the attached
services also start a peer. The Deno smoke steps use Node; the Bun cases pass
their Bun executable and put refusing `node` and `deno` shims first on `PATH`.
The other suites receive only the system's commands. Every suite must
report passed tests and no failures, so an empty run fails. After the attached
services settle, a new connection to each one's port must be refused.

The inline, value-root and target documents run from a copy of `smoke-test/` in
a temporary directory. The inline journey compares that directory's listing
before and after its runs. The secret journey also requires that a refused
credential reach neither output channel.

#### Claude smoke scripts on standalone Bun

`scripts/smoke-claude-adapter.ts` and `scripts/smoke-prompt-usage.ts` run a Claude
turn that the Deno binary answers through the adapter archive it carries. The Bun
executable [answers that turn with its own
worker](acp-client-spec.md#adapter-snapshots), so the same product behavior has a
different witness. These cases run on every `standalone-bun` row. The Deno steps
still run.

In this table, *Claude case* is "answers for Claude itself, with no Node to run the
carried archive" in `bun-standalone.test.ts`. *Usage case* is
`bridgedUsageJourney` in `scripts/tests/support/bridged-usage-journey.ts`.

| Deno assertion | Standalone Bun evidence |
| --- | --- |
| The run exits zero and prints the answer | Usage case |
| The selected Claude executable received the prompt | Usage case, which reads the prompt's text from the executable's own log |
| `~/.xmd/adapters` holds the recipe's payload digest | Claude case: the session names the worker and its dialect, and `~/.xmd/adapters` does not exist |
| Every installed adapter file matches the recipe, and the original SDK is absent | None: the executable installs no adapter files |
| A run without `--journal` leaves only its document | Usage case, which also finds no retained Prompt anywhere in the run's home |
| A run with `--journal` retains one Prompt | Usage case |
| The retained host is `compiled` and the adapter is `0.70.0` | Usage case: the complete provenance, whose adapter is `xmd-bridge`. The Codex case compares the same value |
| The usage names a provider message | Usage case: the message is in the saved conversation that the usage also names, and the provider session is the one the executable was started for |
| The response reading is exact | Usage case: every reading and the complete coverage |

The scripted executable reports a different number for every counter, and a
per-model tally that differs from the turn's own, so a reading taken from the
wrong counter or view fails.

The installed-file check belongs to hosts that run the archive. "AM
Claude" in `packages/acp/tests/adapter-materialization.test.ts` installs the
archive, compares the same files with the recipe, requires the SDK's absence and
completes an exchange. It does not run the Deno binary, whose carried files
`smoke-claude-adapter.ts` checks for as long as that binary ships.

#### The query document on Bun

`<Query>` and `<Yaml>` load their engine, the `yq.rs` package, through a dynamic
import. A distribution can lose the package or the import while everything else
in it works. `scripts/lib/query-probe.ts` holds one document, its input and the
exact lines it must print. The document reads a JSON file as text, decodes it
with `from_json`, queries a globbed list, renders JSON and YAML, and prints an
object, `false`, `null` and an empty list. The input carries a next-page marker,
which must not be printed or followed. Each run starts in a directory holding
only the document and its input, with no `yq` on `PATH`.

`scripts/tests/query-distribution.test.ts` runs the same document from Deno and
still runs. The table maps what it asserts to the Bun evidence.

| Deno harness | Assertion | Bun evidence |
| --- | --- | --- |
| QD1 | Source Bun prints the exact lines | "selects and renders with the query engine from the source entrypoint" in `bun-standalone.test.ts` |
| QD1 | Source Deno and source Node print them | None: those hosts are the subject |
| QD2 | A compiled binary prints them with no checkout and nothing on `PATH` | "selects and renders with the query engine it carries" in `bun-standalone.test.ts` |
| QD3 | The emitted core declares the pinned `yq.rs` and keeps its dynamic import | `scripts/verify-npm-bun.ts`, which reads the installed core and also requires that version to resolve from it |
| QD3 | The packed closure, installed elsewhere, prints them under Bun | `scripts/verify-npm-bun.ts` |
| QD3 | dnt restores ACPX's generated declarations byte for byte | None: dnt's rewriting is the subject |

The two suite cases run on every `standalone-bun` row. The verifier runs on
that job's Linux x64 row, which `green` requires, against the tarballs the row
packs from the revision under test. It also runs in the [release
rehearsal](release-process-spec.md#npm-tarballs-for-a-bun-rehearsal), which a tag
and a manual dispatch start. It starts the installed bin directly, because `bun run` adds the consumer's
`node_modules/.bin` to `PATH` and `yq.rs` installs a `yq` there.

### Remeasurement and calibration

Remeasure after any change to a corpus, the exclusions, or a runner command.
A hosted `workflow_dispatch` produces the measurement on the runner CI uses.
Each runtime is measured in its own job, serially within it, and uploads its
record as `test-weights-<runtime>-attempt-<attempt>` however the job ended.
Every measuring job, whichever runtime it measures, pins Bun 1.5.0 and refuses
any other before it measures. The Bun version it records is the one it checked.
The journeys are measured beside the runtimes, in one job on each host, with the
checkout path, preparation and environment of the `repl-bench` job. Each uploads
its record as `test-weights-journeys-<host>-attempt-<attempt>`, and on failure or
cancellation its captures and journals as
`measure-journeys-evidence-<host>-attempt-<attempt>`.
An `assemble` job, which runs only when all five succeeded, assembles that
attempt's records and uploads `test-weights.json` as the `test-weights`
artifact. Each runtime job has 165 minutes, its measuring step 150 of them; each
journeys job has 90, its step 75; and assembly has 10, so the run's execution
fits in 175 minutes; time queued for a runner is outside it. Committing that
artifact is a deliberate act, which is what keeps the provenance true of the run
that produced it. Milliseconds are never edited by hand.

A run whose journey jobs both completed but whose runtime jobs did not has no
artifact. Its two journey records can still be downloaded and installed with
[`weights:measure assemble-journeys`](#versioned-weights). The runtimes then
need a measurement of their own.

Each runtime measuring job sets `XMD_TEST_ARTIFACTS` to the absolute workspace
path `${{ github.workspace }}/.xmd/test-artifacts`. On failure or cancellation it
uploads the complete saved journal trees, including hidden files, as
`measure-test-journals-<runtime>-attempt-<attempt>`; missing files are ignored.
These artifacts follow [Progress and failure journals](#progress-and-failure-journals)
and remain separate from the measurement records selected for assembly.

Counts are measured rather than chosen. For each runtime the lower bound is
`floor(sum of applicable weights / 420000) + 1`, and the installed count is the
smallest for which five consecutive runs on one fixed head keep every shard
`Test` step, and that runtime's whole execution window, under 420 seconds. A
miss increments only that runtime and begins a fresh sequence of five. Narrowing
the corpus, dropping a runtime, or enabling in-shard concurrency is not a
response to a miss. A single file whose own weight reaches 420 seconds cannot be
solved by any count, and is reported rather than absorbed.
