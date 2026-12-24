# Executable.md ACP Test Agent

**Status:** Implemented\
**Related:** [Executable.md ACP Client](./acp-client-spec.md)

## Purpose

The ACP Test Agent is a deterministic stand-in for a real coding agent. In
place of Claude Code or Codex, the ACPX provider starts it so Executable.md's
agent integration can be black-box tested against scripted, repeatable
responses instead of a probabilistic model.

A test supplies a Markdown *behavior document* that describes how the agent
responds. Exercising it drives the complete boundary:

```text
test document
    -> Agent Context API
    -> ACPX
    -> xmd test-agent
    -> behavior document
```

## TestAgent

`<TestAgent>` installs the controlled ACPX provider for its body and owns the
controller that serves behavior documents to agent subprocesses:

```md
<TestAgent>
  <TestAgent.Scenario
    agent="test"
    session="review"
    src="./agents/review.md"
  />

  <Test name="reviews a change">
    <Agent name="test">
      <Session name="review">
        <Prompt>Review packages/core at revision abc123</Prompt>
      </Session>
    </Agent>
  </Test>
</TestAgent>
```

Installing the package registers `<TestAgent>` and `<TestAgent.Scenario>` as
ordinary **non-reserved defaults** (executable-mdx-spec.md §5.3): a repository
component of either name is chosen ahead of the registered one, exactly as it
would be ahead of any other package's default. The dotted name addresses a
subdirectory, so a repository `<TestAgent.Scenario>` lives at
`components/TestAgent/Scenario.md`. Their props are validated by schema, so a
prop neither component declares is rejected before it runs.

`<TestAgent>` is valid only in an active testing session created by `xmd test`
or `useTesting()`. Using it outside a testing session is a configuration error.
The controller starts lazily when the component expands and stops with the
invocation — which is also what bounds the provider and the scenario state it
installs for its body.

The default agent name is `test`. An `agent` prop changes that default:

```md
<TestAgent agent="reviewer">
  ...
</TestAgent>
```

A scenario without an `agent` prop inherits the resolved default. An explicit
scenario agent registers an additional agent. The default does not depend on how
many agents are registered.

Scenario declarations render no output and must expand before a test uses them.
A declaration maps an agent and logical session to a behavior document:

```text
(agent, logical session) -> behavior document
```

An omitted `session` maps only the unnamed default session. It is not a
wildcard. A named `<Session>` requires an exact named mapping. A missing or
duplicate mapping fails the owning test before its agent turn starts. An unused
mapping does not fail the test-agent scope.

The configured-child Plan host has one sealed translation because `<Plan>`
derives an opaque identity after the declaration was captured. A Plan site may
author a label such as `session="planner"`; the trusted host selects the exact
scenario declared under that label and installs it under that invocation's
opaque identity. Runtime and scenario state stay keyed by the opaque identity
and child working directory. This is not a TestAgent matcher: ordinary Agent
use still requires the exact session it opens, a missing authored Plan label is
refused, and siblings cannot reach one another's mapping or state.

The test runtime does not inject agent, session, cwd, or harness metadata into
the behavior document. The document sees its own frontmatter and bindings,
including values captured by prompt matchers.

### Model and effort choices

Declare fictional configuration choices on the scenario that supplies the
session. The ordinary Session selects from these choices before its prompt:

```md
<TestAgent agent="reviewer">
  <TestAgent.Scenario session="review" src="./agents/review.md"
    models={{selected:"fixture-small",options:[
      {id:"fixture-small",efforts:{selected:"low",options:["low","high"]}},
      {id:"fixture-review",efforts:{selected:"brief",options:["brief","deep"]}}
    ]}} />
  <Test name="selects a model and effort">
    <Agent name="reviewer">
      <Session name="review" model="fixture-review" effort="deep">
        <Prompt>Review the supplied change.</Prompt>
      </Session>
    </Agent>
  </Test>
</TestAgent>
```

Omitted or null `models` makes configuration choices unavailable and preserves
the response shape of an unconfigured worker. A present catalog contains a
nonempty ordered `options` array of unique, nonempty exact `id` strings and a
`selected` member. Each model's optional or null `efforts` makes effort choices
unavailable for that model; a present effort catalog has unique nonempty string
options and a selected member. IDs are also their displayed labels. Malformed
catalogs, empty choices and invalid initial membership refuse before scenario
provisioning in both declaration forms.

Each scenario remembers its selected model and an effort selection for every
model offering efforts. Switching models exposes that model's choices and
remembered effort. Selecting the same model preserves its effort; a rejected
write changes nothing. These settings share the scenario's existing isolation
and teardown lifetime. A Session with no configuration props performs no
configuration read or write. Unknown or unavailable selections retain the
ordinary Session diagnostics and model-first restoration behavior.

### Configuring one nested run

Inside the declaration prefix of one canonical test's `<Execution host="run">`,
`<TestAgent>` has a second position:

```md
<Execution host="run" target="./document-under-test.md" as="run">
  <TestAgent agent="reviewer">
    <TestAgent.Scenario session="review" src="./agents/review.md" />
  </TestAgent>

  <!-- child observers and assertions follow -->
</Execution>
```

This declaration may appear once per execution. It accepts direct
`<TestAgent.Scenario>` children and requires at least one unless it declares
`inspection`. The `agent` default, scenario props, duplicate and missing mapping
rules, behavior-document language and source containment are exactly the ones
above. The scenario source resolves relative to the outer test document; the
child receives neither that host path nor a way to read outside the admitted
behavior-document root.

The declaration is recognized only when normal component resolution selected
this package's `TestAgent` definition. A repository `TestAgent` is an ordinary
component, ends the declaration scan and configures nothing. The declaration
does not reserve any name inside the child: repository `Agent`, `Session` or
`Prompt` components continue to shadow the first-party defaults.

The trusted `run` profile receives detached scenario data and constructs this
package's provider and controlled native launcher inside the isolated child. It
also declares `<Session>` and installs the other six Agent defaults there. No
controller, provider factory, middleware or outer TestAgent context crosses the
boundary. Without this declaration, the child inherits no TestAgent behavior
from the test that invoked it.

### Inspecting provider options

A child declaration can use `<TestAgent agent="codex" inspection={{models: null}} />`
to configure temporary Agent option discovery inside an explicit
`<AgentProvider name="acpx">` invocation. The closed inspection object accepts
optional `models`, with the same nullable catalog and validation as scenarios,
and optional `refuse`, whose values are `"open"` and `"close"`. An omitted or
null catalog exposes no choices. The wrapper form rejects `inspection`.

The fixture belongs to the declaration's agent, even when the explicit
provider sets a different default. Inspecting another agent fails before
availability probing. Each inspection starts with fresh catalog selections
and creates no named conversation or prompt. Named scenarios in the same
invocation retain their own catalog and behavior.

Open refusal rejects the temporary ACP session creation after availability
succeeds. Close refusal reports an error after real transport release. The
explicit provider joins release and retry before expansion can continue
outside it, so the options may already have been read when the child fails.

The trusted host registers the controlled `acpx` factory only in the
configured child. Each explicit invocation owns its provider partition and
worker registrations through teardown. The child's ordinary root provider
and Plan writer keep their own partitions.

## Behavior documents

A behavior document is a declarative sequence of prompt stages. Each stage
starts with `<WhenPrompt>`. Markdown rendered after a successful match and
before the next matcher is the text response for that prompt.

```md
<WhenPrompt
  as="review"
  template="Review {?subject} at revision {?revision}"
/>

The review of **{review.subject}** at `{review.revision}` passed.

<WhenPrompt template="Summarize {review.subject}" />

The review of **{review.subject}** passed.
```

The runtime expands the document until it reaches a `<WhenPrompt>`, then
suspends. An incoming ACP prompt is offered to that matcher:

- A match advances the document and makes captured values available.
- Rendering continues until the next `<WhenPrompt>` or EOF.
- Reaching the next matcher implicitly completes the current turn with
  `end_turn` and suspends the document there.
- EOF completes the final turn with `end_turn`.
- A prompt received after EOF fails with a `scenario exhausted` diagnostic.

Every incoming prompt must match the active stage. Prompts are never silently
ignored or dismissed. A mismatch fails the ACP turn and the owning `<Test>` so
ACPX cannot remain waiting. The diagnostic includes the expected template and
the actual prompt.

## WhenPrompt templates

`<WhenPrompt>` accepts a single-line `template` prop or rendered children for a
multiline template. Supplying both forms is a configuration error.

The tag's shape chooses the form, not whether children happen to be present:

- `<WhenPrompt template="…" />` is the prop form;
- `<WhenPrompt>…</WhenPrompt>` is the content form, and a paired tag with
  nothing between it is the content form with an empty template;
- `<WhenPrompt template="…"></WhenPrompt>` supplies both and is rejected.

Templates match the complete prompt. Literal text is a constraint. Two forms of
interpolation are available:

- `{?name}` captures prompt text.
- `{binding}` interpolates an existing value and requires the prompt to contain
  that value at the same position.

Captures are stored as strings in one flat object bound under `as`, by
reference — the binding becomes that object. An `as` naming a binding that
already exists is **replaced**, not merged into. A template with captures
invoked without `as` has nowhere to put them, so they are discarded:

```md
<WhenPrompt
  as="review"
  template="Review {?subject} at revision {?revision}"
/>
```

This produces `review.subject` and `review.revision`. A subsequent stage can
constrain the prompt with those values:

```md
<WhenPrompt template="Summarize {review.subject}" />
```

`as` is optional when the template has no captures. An unresolved ordinary
binding is a configuration error and never becomes an implicit capture.

The two spellings are not identical for `{binding}`, and the same asymmetry
applies to `<Answers>`, which shares this engine. Written as the `template`
prop, the string is a literal: `{binding}` reaches the engine intact and the
engine resolves it, so an unbound name is the configuration error described
above. Written as children, the text is interpolated during expansion, so an
in-scope binding is substituted before the engine sees it and only an
out-of-scope one survives to be reported here. The matching constraint is the
same either way; only which layer reports an absent binding differs. Repeated
uses of one capture name must match the same text. Adjacent capture holes
without literal text between them are rejected as ambiguous.

`model` and `effort` on `<WhenPrompt>` constrain the acknowledged configuration
at prompt entry, together with the complete text match:

```md
<WhenPrompt template="Review the supplied change."
  model="fixture-review" effort="deep" />
The requested configuration was consumed.
```

Omitting a constraint skips it; null asserts that the corresponding choices
are unavailable. Supplied strings are nonempty exact IDs. These props observe
provider state and never configure a Session. A configuration mismatch fails
the turn and owning test while leaving the matcher active and captures intact.

## Scenarios

A scenario declaration is a blueprint, not a singleton runtime. Each resolved
ACP session receives an isolated scenario — its own behavior document and
journal.

Within one test, `(agent, logical session, cwd)` identifies one resumable
scenario. Repeated prompts to that session advance the same document. Different
sessions and working directories have independent state.

Each `<Test>` receives a fresh provider partition — its own ACPX runtime,
session store, managed sessions, serial queues, availability cache, route slot,
session coordinator, construction-route store, executable observer, scenarios
and teardown — even when it uses the same scenario declaration and keys as
another test. A route one test published is not an account the next test has to
live with, and a build one test bound a session to is not a build the next test
shares. When `<TestAgent>` is used
without an enclosing `<Test>`, its own scope is the isolation boundary.

A `<TestAgent>` used as nested-run configuration narrows that rule further:
each exact `<Execution>` receives a fresh partition. Two sibling children under
one test never share a runtime, route, scenario, logical session or provider
history. Repeating a named session continues one conversation only within the
child whose declaration created it.

One ACP provider is *installed*, and it is installed once: `<TestAgent>`
registers a partition-selecting factory and installs it in its own invocation,
before projecting its content. Installation and state are different things, and
only one of them carries the coordinator. Installing in the invocation is what makes
the provider reachable from the content at all, and it is what makes that one
factory closure the only holder of the document's launch coordinator. Selecting
per test is what keeps one test's sessions, queues and records out of the next.

For nested-run configuration, the trusted child host performs that one install
inside the child rather than expanding the outer declaration as a wrapper. The
provider remains child-owned and finishes teardown before the child outcome is
published.

The selector is a construction dependency of that factory, asked afresh for
every dispatch, and it answers with a partition handle and nothing else — work,
never permission. Prompt selection happens inside the stream's subscription, so
constructing a prompt stream still selects and starts nothing. A handle this
module did not create, or one whose owner has been torn down, reaches no state:
it refuses before any ACP work rather than falling back to another partition.

Two sibling tests naming the same agent, session and directory therefore do not
contend. They are not two owners of one session; they are two sessions, each
owned by a coordinator of its own.

The observer is the whole seam, replaced whole. It answers one stable canonical
version and one stable digest for the life of a partition, and a harness that
wants to watch a build drift changes what it answers rather than reaching for a
control the production path also has. There is no author-facing binding or path
prop: an authored document sees attachment and refusal, and nothing about which
file was observed.

`<TestAgent>` also installs a controlled native launcher for its body. The test
agent's native UI is fictional in the way its agent is — the worker asserts a
native identity and nothing here has a UI to resume it in — so a
`<Session.Launch>` under `<TestAgent>` is recorded and answered rather than
started, and never reaches the host's terminal. That is what lets an authored
launch run under `xmd test`, where the host installs no launcher at all. A
harness supplies what that launcher records and how each launch ends through the
`NativeLaunchObserver` context; left unset, launches succeed and are recorded
nowhere.

A scenario may remain suspended at a prompt matcher when its scope ends.
Structured teardown halts and awaits it; it does not require the document to
reach EOF and does not report unconsumed stages.

## Controller and worker

The controller owns:

- scenario registration and resolution;
- per-partition ACPX configuration and provider state;
- two agents: the default one, whose worker asserts its own session identity,
  and `test-agent-client-native`, a separate controlled adapter that allocates
  the identity itself so the client-allocated path can be authored in Markdown
  without a real coding agent. Two adapters rather than one reclassified — the
  worker contract still has to hold. The client-allocated adapter carries a
  build binding: a command to observe, a canonical version parser and the
  transient child environment that would bind the build, so a partition
  publishes bound routes and can attach to them. It pins no ACP adapter command,
  because this partition's registry answers with a scenario route and pinning
  one would name a process that does not exist;
- the scenarios and their journals;
- a virtual filesystem containing each behavior document and its permitted
  dependencies;
- failures reported to the owning test.

A harness acquires it with `useTestAgentController()` and registers scenarios
through it. What it hands back is a route and nothing else — the journal, the
turn failures, and the rest of a scenario's record stay inside the package:

```ts
interface TestAgentController {
  useScenario(options: {
    document: { path: string; source: string };
    rootDir: string;
    models?: ScenarioModels | null;
  }): Operation<ScenarioHandle>;
}

interface ScenarioHandle {
  route: string;
}
```

`rootDir` is the permitted root for the behavior document's dependencies:
Markdown reads resolve under it, and anything escaping it — lexically or
through a symlink — is answered as missing. Ending the scope that acquired a
scenario tears it down, as above.

The public worker command is:

```shell
xmd test-agent --connect <opaque-controller-route>
```

It appears in CLI help and operates only as a controller-launched worker. It
does not accept a standalone behavior-document argument.

ACPX is given that command as an argument array, for the availability probe and
for every session, so the worker starts with exactly those arguments whatever its
path contains. ACPX refuses a command string on Windows.

The opaque route identifies the controller and the resolved scenario.
This control-plane identity is established before ACPX starts the process
because ACP does not carry Executable.md's logical session name. Public agent
and session values remain unchanged; ACPX-facing route names are internal.

The worker connects to the controller, receives the root document, permitted
dependencies, and current journal, rehydrates the document, and serves ACP over
stdin and stdout. It supports the successful ACP lifecycle used by ACPX:

- initialize;
- create a session;
- load or resume a session;
- set a configuration option and return the complete refreshed selectors;
- prompt;
- cancel.

Each scenario owns one conversation with two names, allocated once when the
scenario is registered and handed to every worker with its configuration: an ACP
session handle and a provider-native identity, which are never the same string.
`session/new` returns the handle as `sessionId` and reports the native identity
as `_meta.agentSessionId`. `session/load` accepts either name of that
conversation and reports the same native identity; the requested id is a loading
target and is never reported back as native metadata. A load naming anything
else — another scenario's handle or identity, an unrelated value, or an empty
one — is refused with ACP invalid-params before a session is established or
reported, so it consumes no stage and changes no configuration.

For `test-agent-client-native`, XMD chooses the native identity before any
worker exists. When the partition accepts that session's client-native
construction route, the scenario serving the same session adopts the route's
identity, and its workers report and accept it from then on. A scenario whose
worker already reported a conversation keeps it, and a route that would rename
it is refused.

Session creation and loading advertise ordinary ACP `configOptions` when a
catalog exists: `model` has category `model`, and the selected model's `effort`
has category `thought_level`. The worker waits for the controller's
acknowledgement of `session/set_config_option` before returning success and the
complete refreshed list. Its existing ordered response queue also carries these
acknowledgements. Reconnection reads the scenario's acknowledged settings rather
than resetting them. Cancellation restores behavior progress while preserving
successful configuration changes.

An agent availability check starts a disposable worker, completes ACP
initialization, and closes it. Starting a session may start a separate worker.
Successful validation therefore proves that the configured test agent is
available without promising a prewarmed process.

The lifecycle is:

```text
xmd test
  |
  | expand <TestAgent> and register scenarios
  | configure ACPX to launch xmd test-agent
  v
ACPX availability probe
  | start -> initialize -> close disposable worker
  v
test prompt
  | resolve agent + logical session + cwd
  | allocate isolated scenario and opaque route
  | ensure ACPX session
  v
xmd test-agent
  | connect to controller
  | receive behavior document + journal
  | replay to active <WhenPrompt>
  | initialize and create/load/resume ACP session
  v
ACPX sends prompt
  | match active stage
  | render response to next stage or EOF
  | persist transition
  v
ACPX returns text and end_turn
  |
  v
test scope teardown
  | cancel active turn
  | close ACPX provider and worker
  | halt and await behavior runtime
  | discard isolated state
```

## Replay and journals

Behavior journals are private to the test-agent controller and separate from the
document-under-test journal. Each isolated scenario has one journal
containing the matched prompt, captures, and completed stage transitions.
Constrained stages also retain their detached actual configuration snapshot and
distinguish omitted constraints from null in their durable identity. A missing
required snapshot refuses replay. Rehydration uses the retained observation even
if current selections have changed. Unconstrained stages retain their previous
identity, record shape and captures.

Restart recovery covers crashes between completed turns; a crash inside a
turn's final delivery window is outside the supported guarantee. When a
worker restarts or ACPX resumes its session, the controller supplies the
same behavior document, journal and session identities, so a load through the
handle creation returned reports the identity the conversation started with.
Replay restores captures and advances
execution to the active `<WhenPrompt>` without requiring mutable state in the
worker.

The behavior journal exists only for the lifetime of its isolation boundary and
is discarded during teardown. Verbose diagnostics may report stage transitions
and failures, but behavior records do not appear in the main xmd journal.

The main journal retains the ACP client's normal durability semantics. Replaying
a completed prompt restores its recorded text and outcome without starting ACPX
or a test-agent worker.

## Deterministic runtime

Behavior documents run with a deterministic test profile:

- frontmatter, components, imports, eval state, interpolation, and matcher
  captures are available;
- process and network access are denied by default;
- `cwd()` is supplied through the contextual cwd API and returns the virtual
  scenario-directory root; `env()` returns undefined;
- the filesystem is limited to controller-backed Markdown reads and stats
  beneath the scenario directory; other filesystem operations are denied;
- dependencies are Markdown components only. Normal component-candidate
  order is preserved: an earlier Name.md wins; if Name.ts exists when
  reached, the worker immediately raises the unsupported-TypeScript error;
  if Name.ts is missing, resolution continues to later candidates such as
  Name/index.md. `.ts` files are never read, materialized, or imported;
- eval blocks are inline-only: static and dynamic module imports are
  rejected before compilation, while inline eval state and Context API
  access remain available. Arbitrary eval code is trusted — this profile is
  a capability policy, not a security sandbox;
- whitespace-only output before the first `<WhenPrompt>` is allowed;
  rendering output whose trimmed text is non-empty before the first matcher
  is a configuration error;
- explicitly scoped Context middleware may provide additional controlled
  capabilities.

The worker never reads the shared workspace directly.

## Failure and teardown

Configuration, matcher, controller, worker, and ACP protocol failures fail the
owning `<Test>`. A turn failure is also returned through ACP so the client can
finish rather than hang.

Teardown cancels active turns, closes ACPX, stops workers, and halts behavior
runtimes. It attempts every cleanup step. Multiple cleanup failures are reported
with `AggregateError`.

## Acceptance tests

The essential acceptance coverage is:

1. Component and Context API tests verify default and named mappings, duplicate
   and missing mappings, test isolation, cwd isolation, whole-prompt matching,
   captures, constraints, mismatch diagnostics, scenario exhaustion, and clean
   suspension at teardown.
2. A worker lifecycle test verifies initialize, create, load or resume, prompt,
   cancellation, restart, and behavior-journal rehydration through the ACP
   transport.
3. The existing CI smoke runner executes one document through `xmd test`, the
   real ACPX runtime, `xmd test-agent`, and a behavior document. It covers
   availability, session creation, prompt matching, rendered text, and provider
   teardown.
4. The smoke runner replays the completed main journal and verifies the same
   result without contacting ACPX or the worker.
5. `packages/test-agent/src/NativeSessionLaunch.test.md` is the whole-file
   Markdown journey for native session launch, run as an ordinary root document.
   It covers both construction routes against the deterministic agent: a
   provider-returned launch that prepares its own session and spends no turn, an
   existing session refusing a different instruction layer, a launch under
   `test-agent-client-native` that names its own session and is continued by the
   next launch of the same body, and a prompt that establishes an ACP-first
   session, after which a launch that would name the same session again is
   refused. It also covers attachment: the same named `<Session>` opened after
   those launches joins the conversation the native process made, and a
   `<Prompt>` in it answers from that conversation. Each refusal asserts its
   failure class as well as its message, so a launch that stopped for some other
   reason fails the journey rather than passing it. Malformed route bytes,
   journal bytes, observer drift, runtime partition counts, wire assertions and
   ownership races stay in TypeScript: the Markdown states what an author sees,
   which is that the session continued or that it refused.
6. Nested-run coverage drives a real `host="run"` child through a direct
   TestAgent declaration, proves named-session continuity inside that child,
   proves sibling executions receive fresh partitions, and cancels an active
   child before asserting that its provider and worker finished teardown.

Unit tests use direct Context API and controller fixtures for edge cases that do
not benefit from crossing the ACPX process boundary. CI does not start an
external coding agent.

## Not included

This interface does not include:

- regular-expression matchers;
- repeating or non-advancing matchers such as `<UntilPrompt>`;
- ignored intermediate prompts;
- response fragments or raw ACP event scripting;
- injected lifecycle failures or custom stop reasons;
- public access to behavior journals;
- a standalone `xmd test-agent <scenario>` mode;
- agent, session, cwd, or harness metadata injected into behavior documents.
