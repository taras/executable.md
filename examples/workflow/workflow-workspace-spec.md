# Workflow Workspace Specification

- **Status:** Contract of the workflow example
- **Audience:** Implementors of the example Plugin, its host and its providers

This specification defines the observable contract of a **workflow run**: a
retained environment in which a readable Markdown procedure runs as a repeatable
workflow. The Plugin at `examples/workflow` supplies it; XMD itself ships none of
it. It complements [`architecture.md`](../../architecture.md), which owns the
execution and Plugin boundaries the example is built on. [Workflow
runs](workflow-spec.md) owns retained identity and storage, the [XMD artifact
specification](xmd-artifact-spec.md) owns exports, and [the test
tiers](test-tiers.md) map each rule to its evidence. The [Executable MDX
specification](../../specs/executable-mdx-spec.md) owns authored syntax, bindings
and ordinary component behavior, and the [Git
specification](../../specs/git-spec.md) owns the shared Git vocabulary.

## 1. First workflow

The document describes the procedure. The command selects the execution
environment:

```md
---
props:
  repository:
    type: string
    default: https://github.com/acme/project.git
---

# Prepare a release

<Repository name="project" url={props.repository}>
  <Git.Switch branch="release/1.4" />

  <File path="release/version.txt">1.4.0</File>
  <Git.Add paths="release/version.txt" />

  <Git.Commit message="Prepare release 1.4" as="commit" />
  <Git.Push />

  <PullRequest title="Prepare release 1.4" as="pullRequest">
Prepared by the release workflow from commit {commit}.
  </PullRequest>

Pull request: {pullRequest}
</Repository>
```

A document starts that procedure as a run:

```md
<Workflow.Start definition="prepare-release.md" id="release-1.4" />
```

```sh
xmd --plugin=./examples/workflow start-release.md
```

The run gets an implicit Workspace, its rendered output becomes the element's,
and enough state is retained to continue after the process exits.

## 2. The Plugin

### 2.1 Selecting it

`--plugin=./examples/workflow` names the directory. XMD loads the entry module
its `package.json` declares in `main` and installs the Plugin that module
exports, on the terms every explicitly selected Plugin is
([Plugins](../../specs/executable-mdx-spec.md#plugins)). The Plugin is active for
`run`, `plan` and `syntax`. It registers the `<Workflow.*>` components of §2.2
and nothing else: no run store is opened, and no directory created, until a
document invokes one.

It adds no command. `xmd workflow` does not exist, and no environment variable
enables anything. The run store needs Deno's SQLite and file locks, so
installation refuses under Node and Bun with a sentence naming the runtimes that
work.

### 2.2 The components

Every element is self-closing.

| Component | Required props | Optional props | Does |
| --- | --- | --- | --- |
| `<Workflow.Start />` | `definition` | `id`, `props`, `secretDetection`, `json` | Runs a document as a retained run (§3.1) |
| `<Workflow.Resume />` | `id` | `secretDetection`, `json` | Continues a run, or replays a completed one (§3.1) |
| `<Workflow.Fork />` | `from`, `at`, `definition` | `id`, `props`, `secretDetection`, `json` | Creates a run from another's history (§11) |
| `<Workflow.Answer />` | `id`, `suspension`, `value` | `secretDetection`, `json` | Delivers one answer (§3.5) |
| `<Workflow.Status />` | one of `id`, `artifact` | `json` | Reads one run (§4.1) |
| `<Workflow.History />` | one of `id`, `artifact` | `forkable`, `json` | Reads one history (§4.2) |
| `<Workflow.List />` | none | `status`, `json` | Lists runs (§4.1) |
| `<Workflow.Cancel />` | `id` | `json` | Ends a stopped run (§3.6) |
| `<Workflow.Delete />` | `id` | `json` | Removes a run (§12) |
| `<Workflow.Export />` | `id`, `output` | `json` | Writes an artifact ([artifacts](xmd-artifact-spec.md)) |

`secretDetection` and `json` are booleans; `secretDetection` defaults to true and
`json` to false. A prop a component does not declare is refused before anything
executes. A relative `definition`, `artifact` or `output` resolves from the
directory the calling document stands in.

An element without `json` answers with text: the rendered output of the run for
`Start`, `Resume` and `Fork`, and a fenced text table for the others. With `json`
it answers with a value for `as` to bind. For the first three that value is
`{ runId, status, suspensionId?, output }`.

### 2.3 What a run may reach

A run executes in isolation from the document that started it: none of that
document's bindings, providers or working directory cross into the run.

- Every run owns an implicit root Workspace, which supplies its filesystem,
  repository, process and working-directory capabilities.
- Completed durable effects restore from the journal. Partial replay reattaches
  the same Workspace and continues at the frontier.
- Unsupported operations fail instead of falling back to unrelated host
  filesystem or process behavior.
- Agents receive observations through authored Prompts and cannot access the
  Workspace directly. XMD performs its reads and mutations (§8).

A run brings its own Git components, whose checkouts live in the Workspace, in
place of the bundled Git Plugin's. Every other Plugin the command selected is
installed into the run as well, so an authored element means the same thing in
both. This Plugin's own components are not available inside a run. Durability
comes from the run, not from another spelling of `<File>` or `<Git.Commit>`.

## 3. Workflow lifecycle

The immutable workflow definition is established by the workflow-run contract: a
**source bundle**, the exact bytes the run retains, addressed by logical paths.
It is not an implicit Repository inside the Workspace. Repository components may therefore open two or
more unrelated repositories without changing definition or run identity.

`<Workflow.Start>` establishes a source bundle. Its `definition` is a document
reference — a path, optionally followed by `#` and one target selector — and the
file's current bytes are what the run is of, whether or not that file is tracked,
committed or inside a repository at all.

When the definition names one **document target**, that exact canonical target
is part of it and therefore part of definition identity. A run of one section
and a run of the whole document are different runs, as are runs of two different
sections, so a resume is a resume only when it names the same exact target. The
selector a caller wrote never occupies that field: identity is the resolved
answer, so resuming re-enters the section the run actually executed rather than
whatever the same glob would name against a later checkout.

### 3.1 Source is proved before the lifecycle moves

`Start` derives the logical entrypoint from the supplied file's NFC-normalized
final filename segment. Git provenance is acquired opportunistically as optional
metadata; failure to obtain it cannot fail a start.

Every source check happens under the executor lock and **before** stale
recovery, a new document-execution record, Workspace attachment, journal replay
or root import. A run's retained content is re-derived from its own store, so no
host supplies a source capability and nothing reaches a repository to begin,
fork or stage a run.

A failure there leaves the run exactly as it was: no execution record, no
Workspace attached, no status published. Nothing falls back to the original
file, the optional provenance, the current `HEAD` or working-tree bytes.

For a new run, one transaction retains the descriptor, the complete source
manifest, the exact blobs, the initial Workspace state, the first
document-execution record and `running` — all of them or none. **No run id is
reported before that commit.** A failure or cancellation before it leaves no
recognized run and permits a clean retry of the id; an interruption after it is
an ordinary resumable execution.

After admission the host executes the closure the transition returned. It
does not reread the candidate path: a candidate that remained a second route to
execution would be a second answer to what the run is a run of.

A root may also close itself over a **component bundle**, and that bundle is
part of the definition too. The root declares it in its own frontmatter:

```yaml
workflow:
  components:
    InstructionFiles: ./InstructionFiles.md
    Discovery: ./Discovery.md
    UserCheckpoint: ./UserCheckpoint.md
    Planning: ./Planning.md
    Implementation: ./Implementation.md
```

`workflow` is one closed member, `components`, holding a non-empty mapping from
a component name to a relative POSIX Markdown path beside the root. Each path is
normalized against the root's own directory, and that normalized path is both
the logical path the bundle retains and the file this host reads beside the
root; the source's own domain-separated content hash is the component's source
hash. A root that
declares no `workflow` member is a run with no bundle and writes no `components`
member at all; an explicitly empty mapping is refused rather than becoming a
second spelling of the same thing. A declaration may not claim structural
syntax, a component the engine supplies, or a name the host reserved.

Because the hash is identity, changing what a component says changes the
definition. A run of one bundle and a run of another are different runs, exactly
as two document targets are, and a run closed over a bundle is never the same run
as one closed over none.

The bundle is what the names in that run resolve to, and the only thing they
resolve to. The component search path stays empty, so a same-named file beside
the definition in a mutable checkout answers nothing, and an undeclared name
resolves to nothing at all. Components the engine supplies stay available
underneath the bundle; the bundle adds names rather than replacing them.

#### 3.1.1 Start and resume run in the foreground

Starting the same definition twice creates two runs:

```md
<Workflow.Start definition="prepare-release.md" />
<Workflow.Start definition="prepare-release.md" />
```

The element completes when the run does, and the run's rendered output is its
result. Run identity and lifecycle metadata go to standard error (§3.7).

`Resume` names the exact retained run and supplies neither the document nor its
root props again:

```md
<Workflow.Resume id="run_01J..." />
```

An answer names the run, the wait inside it, and one JSON value:

```md
<Workflow.Answer id="run_01J..." suspension="9f2c..." value={{ approved: true }} />
```

An inspection names no document and reads no definition: `Status`, `List` and
`History` reach neither Git nor the working tree. `Status` describes a
source-bundle run by its entrypoint and bundle hash, with its exact target when
it has one, and reports no base and no fabricated commit for it.

`Start` executes until completion, failure, suspension or interruption.
`Resume` continues an interrupted or ready suspended run under its retained
definition and normalized props. A document path locates a definition; it never
selects a previous run implicitly.

### 3.2 Root props are one object

`props` is a JSON object, validated against the definition's own schema before a
run exists:

```md
<Workflow.Start
  definition="sync-sdk.md"
  props={{ api: { repository: "https://github.com/fork/api.git", base: "feature/new-schema" } }}
/>
```

Repository locators are ordinary validated inputs. A value such as `"sdk"`
does not resolve through a hidden repository alias registry. Inputs request
state; the host separately authorizes access and supplies credentials.

### 3.3 Callers may select a run ID

Without `id`, the host generates an opaque public ID. Automation may provide
an authorized stable ID:

```md
<Workflow.Start id="github-acme-project-release-1.4.0" definition="prepare-release.md" />
```

Starting an unused ID creates its run. Compatible reuse addresses the same run.
The immutable definition and normalized props must agree; incompatible reuse
fails. A completed compatible run performs a full replay and emits its retained
output without attaching the Workspace or external providers.

Only one workflow executor advances a run. It acquires one scope-owned executor
lock before stale recovery, beginning a document execution, attaching the
Workspace, reading replay history or importing the root. Another caller follows
the active execution when the host supports following or receives an
already-running result. The local host reports the active workflow
executor; it never executes the run concurrently.

The executor lock is an exclusive host lock, not a time lease. It has no
duration, expiry, renewal, heartbeat, watcher, generation record or liveness
poll. The operating system releases the local lock when the workflow executor
exits.

After acquisition, a new start atomically creates the immutable run, retrieval
metadata, empty Workspace, first document-execution record and `running` state.
Beginning a resumable existing run atomically creates its next execution record
and publishes `running`. Replaying a completed or failed root creates its
execution record while preserving the terminal run status, because the replay
does not make that outcome mutable again. Settlement is a later transaction
that atomically finishes the record and publishes the resulting status.
Inspection cannot observe half of either transition.

The executor lock stays in the trusted host's lifecycle scope and is not a
document provider. The host validates its exact in-process `ExecutorLock`
object inside every lifecycle mutation. A completed replay may hold the lock
for its execution record, but the run remains `completed` and
cancellation remains refused. Canonical execution returns before preparation
or root expansion and attaches no
Workspace, Files, Service, Agent, process or external provider.

An unfinished execution left after its host dies is not stale because time
passed or a PID disappeared. A new workflow executor proves staleness by
acquiring the released executor lock. For a `running` run it atomically closes
the exact execution and publishes `interrupted` before beginning another when
retained history has no root Close. A Close restores its canonical terminal
state. A `Cancel` that acquires the executor lock instead publishes
`cancelled` without beginning another execution, also only when no root Close
already won.
For a replay whose terminal run status was preserved, recovery closes the
execution as `interrupted` while leaving the completed or failed run state
unchanged. An old workflow executor or invalidated executor lock cannot
publish a later status.

The host validates namespace permission. There is no separate public
idempotency-key concept; every run-oriented command uses the public run ID.

### 3.4 Status vocabulary

The initial statuses are:

| Status | Meaning | `Resume` |
| --- | --- | --- |
| `running` | one workflow executor is active | follows or reports the active executor |
| `suspended` | the workflow reached a deliberate durable wait | continues on the next explicit resume, from the answer delivered for that wait |
| `interrupted` | the workflow executor stopped outside an authored wait | allowed |
| `completed` | the root result completed | full replay only |
| `failed` | an uncaught failure escaped the root | refused |
| `cancelled` | a caller intentionally terminated the run | refused |

Expected transient recovery belongs in document middleware or an effect policy.
An uncaught root failure is terminal. Reusing its compatible ID replays the
retained failure rather than silently retrying it. A corrected document starts
a new run or an eligible history fork. A host-settlement failure may have no
root Close; compatible reuse reports that retained failed state and reason
without entering replay. Neither kind is advanced under the same ID.
A cancelled run reports its retained state without entering replay under either
command.

### 3.5 Suspension releases the executor lock

A document or middleware suspends through the provider-neutral workflow
operation:

```ts
interface WorkflowSuspensionRequest {
  request: Json;
  responseSchema: JsonObject;
}

suspendFor(request: WorkflowSuspensionRequest): Operation<Json>
```

The engine assigns one opaque suspension ID. The caller cannot select it. One
ordinary durable `suspension_request` event retains that ID, the request and the
response schema after the existing journal security filter. The event's result
means the request was published; it never means the wait was answered. The
run's stop reason references that event instead of copying its request.

The operation reaches the workflow executor across separately loaded package
copies through stable contextual routing. That route carries a suspension
notice, not an answer: a middleware handler may refuse or suppress its own
descendant's call, but returning a value cannot make an unanswered
`suspendFor()` continue. The executor accepts a notice only at the exact current
durable position of the matching retained request.

With no delivered input, `suspendFor()` remains pending while the workflow host
halts the document execution as structured control flow. It throws no document
failure and creates no root Close. After every child and live attachment has
torn down, one lifecycle transition finishes the document-execution record and
publishes `suspended`; only then does the host release the executor lock,
report the run ID and reason on standard error and return control to the caller.
No Agent,
process or Workspace attachment remains alive.

Pending input belongs to the suspending operation, and the shipped one is the
Elicitation provider. A workflow run resolves `Elicit` to a registration the
host installs beside the composition components, for a live or partial
attachment only; it asks the same question core's does and writes no durable
record of its own, because a durable wait cannot sit inside another durable
operation. The host's provider calls `suspendFor()` with the rendered message as
the request and the compiled schema as the response schema, so what is retained
is what the person was asked, and a delivered value is judged against the schema
the document itself compiled. An `<Answers>` region installs nearer and answers
first, so a document that already knows the answer never suspends. `Resume`
accepts neither replacement root props nor an untyped generic answer. The host may schedule
resumption when input arrives, or a caller may invoke `Resume`. If input remains
absent, replay restores the same request event, performs no earlier effect,
publishes no duplicate request, and returns incomplete again after teardown.
Providers remain lazy and are not contacted for replayed effects.

#### Typed answer delivery

Marked Elicit fields use foreground live input and Core’s receipt, rather than suspension storage. Workflow answer refuses a retained marked schema before storing any answer, with either scanner selection, and directs the operator to foreground resume with a live responder. Unmarked delivery and its transactional consumption remain unchanged.

Delivery is an operation separate from execution. Its public correlation
boundary is the retained suspension ID and response schema:

`<Workflow.Answer>` records one pending answer and nothing else. It acquires no executor
lock, starts and resumes no document execution, attaches no Workspace, fetches
no definition, inserts no document-execution record, appends no journal event,
changes no run status and publishes no `workflow status:` line. On success it
answers with one line:

```text
workflow answer: <run-id> (<suspension-id>)
```

A value is accepted only when the run is `suspended`, its stop reason names a
retained `suspension_request` event carrying the supplied suspension ID, and the
value satisfies the response schema that request retained. Secret detection
applies to the retained state and the answer event it would become, on the same
terms as durable journal persistence, and is on unless `secretDetection={false}`
disables it for that delivery. Duplicate, consumed, wrong-run, wrong-request,
late, invalid, cancelled-run and missing-run delivery is refused, and a refusal
leaves the run's storage unchanged. A refusal retains neither the rejected value
nor a secret match in its diagnostic.

`<Workflow.Resume>` takes no answer. On a later explicit resume, `suspendFor()` continues only from
retained pending answer state for the exact current unanswered request, and
publishes one ordinary durable `suspension_answer` Yield before returning the
value to the document. Consuming that pending state and appending that Yield are
one database transaction: a crash or an injected failure before it commits
leaves the answer pending and publishes nothing, and replay after it commits
restores the retained answer event without consuming or publishing again.

This suspension and executor-lock-release contract folds issue #322 into #367;
#322 is not a separate implementation prerequisite. Scheduling — automatic
resume, watchers, unattended iteration and remote host selection — is #300's.
Nothing above waits on it: a suspended run continues through
`<Workflow.Answer>` followed by an explicit `<Workflow.Resume>`.

### 3.6 Interruption and cancellation differ

Interrupting foreground execution, including with Ctrl-C, releases the current
executor lock and leaves the run `interrupted` and resumable.

```md
<Workflow.Cancel id="release-42" />
```

Explicit cancellation makes a run without a live workflow executor terminal.
It retains the journal and Workspace for inspection, training and an eligible
history fork. It does not undo completed local or external effects.

Cancellation follows the retained status:

- `running` with a live workflow executor refuses without mutation and tells
  the caller to interrupt the foreground process;
- stale `running` acquires the executor lock and becomes `cancelled` when no
  retained root Close already proves completion or failure;
- `suspended` and `interrupted` acquire the executor lock and become
  `cancelled` without starting an execution;
- `cancelled` succeeds idempotently; and
- `completed` and `failed` refuse because their terminal outcome already won.

The released advisory lock is the only stale-execution proof. The cancellation
transition validates the exact acquired executor lock, finishes an
unfinished stale execution when one exists, and publishes `cancelled`
atomically. No live scope is halted, watched or polled by another process, and
there is no request or
acknowledgement to outlive either process. A lifecycle storage refusal leaves
the retained state unchanged and reports no uncommitted terminal status.

Ctrl-C remains foreground interruption: the workflow executor attempts every
finalizer, publishes `interrupted` and releases the executor lock. A teardown
failure follows the ordinary foreground settlement rules; it is never converted
into explicit cancellation.

### 3.7 What an execution reports

`Start`, `Resume` and `Fork` have two outcomes a document continues from.
`completed` answers with the rendered output. `suspended` answers the same way,
and `json` adds `status` and `suspensionId`, which is what tells a document that
the run is waiting. Neither fails the command.

Every other outcome fails the element: the run's failure, a missing run, an
incompatible reuse, damaged storage or an unsupported host. Under `xmd run` that
failure is the document's, so the process exits 1. The run's partial output is
not rendered. The error carries the refusal's message and no cause, so a run
whose history diverged is never reported as the calling document diverging.

Each publishes stable lines on standard error: the run identity once the run
exists, and the status once it is retained.

```text
workflow run: <run-id>
workflow status: <status>
```

A **suspended** outcome reports a third line between them, because its
continuation needs a second identifier:

```text
workflow run: <run-id>
workflow suspension: <suspension-id>
workflow status: suspended
```

The suspension line is published on the same terms as the status line: after the
settlement transition commits, never before. A wait nothing retained is not one
a caller can answer, and a refused settlement publishes neither line. The
identifier is the one the retained `suspension_request` event carries, so what
the caller is told to answer and what the run is waiting on are the same
suspension. The status line stays the closing word on every outcome.

**A status line says what was retained**, so a lifecycle transition storage
refused publishes none. Finishing the document-execution record and publishing
the run state are one transaction; no element observes one without the other.

- **Ordinary settlement.** A refused settlement transition fails the element.
  The refusal is reported; a document failure that also occurred is reported too.
- **Signal-driven interruption.** SIGINT begins orderly teardown and the process
  exits **130**, and a refused interruption write does not change that. The
  refusal is still reported, and no status storage rejected is ever claimed.

In both cases the refusal is authoritative and stops what depends on it. Only
the status and a categorical host reason are retained; a storage diagnostic
reaches the caller and is never written into the run.

### 3.8 The lifecycle is host-neutral

The components form a provider-neutral control surface with no remote-host
selector. The contract nevertheless contains no public SQLite
access, local process path or other assumption that prevents a later host from
owning the same run lifecycle remotely. `Export` produces the immutable portable
evidence contract in [the XMD artifact specification](xmd-artifact-spec.md); it does not expose the live
run database.

The shared lifecycle interface names outcomes and retained data rather than a
transport. Its inspection result shapes are defined in §4.

```ts
interface ExecutorLock {
  readonly runId: string;
}

type ExecutorAcquisition =
  | { readonly kind: "acquired"; readonly lock: ExecutorLock }
  | { readonly kind: "already-running" };

interface WorkflowDeletion {
  readonly removed: readonly ("run-storage" | "provider-sessions")[];
}

interface WorkflowLifecycleApi {
  acquireExecutor(runId: string): Operation<Result<ExecutorAcquisition>>;
  inspect(runId: string): Operation<Result<WorkflowLifecycleSnapshot>>;
  list(): Operation<Result<readonly WorkflowLifecycleSnapshot[]>>;
  history(runId: string): Operation<Result<readonly WorkflowHistoryEntry[]>>;
  inspectArtifact(path: string): Operation<Result<WorkflowArtifactSnapshot>>;
  historyArtifact(path: string): Operation<Result<WorkflowArtifactHistory>>;
  cancel(runId: string): Operation<Result<WorkflowRunRecord>>;
  delete(runId: string): Operation<Result<WorkflowDeletion>>;
  export(request: WorkflowExportRequest): Operation<Result<WorkflowExportResult>>;
}
```

Export reads one committed retained snapshot and writes a separate sealed
container containing that snapshot, every retained Workspace root and byte it
references, and the complete workflow definition source closure. Host paths,
lock sidecars, rollback journals, open connections, retrieval metadata,
credentials and provider-owned session directories are excluded. The initial
container encoding is SQLite, but its tables and SQLite schema are private;
the public artifact contract is owned by [the XMD artifact specification](xmd-artifact-spec.md) under the
current-format policy.

Export acquires the executor lock before choosing the artifact frontier and
refuses while a live workflow executor owns it, so a later committed event cannot
race the chosen frontier. Required crash recovery uses a private copy under
inspection recovery coordination. Export performs no lifecycle transition and
changes neither the source run's retained state nor its authority over itself.

### 3.9 What is built

`Cancel` and `Delete` take the executor lock before they change anything, which
is what makes them safe to offer at all: a live workflow executor holds that
lock, and both refuse it rather than reaching past it (§3.6). Each answers with
one line — `workflow cancel: <run-id> (<status>)` and
`workflow delete: <run-id> (<removed>)`.

A refusal after the document finished is that refusal — never a host
interruption, and a completed or failed document is never relabelled
`interrupted` on the way out.

**A run that ended is not a run to continue.** `Resume` admits `interrupted`,
`suspended` and (as a full replay) `completed`; `failed` and `cancelled` are
refused — before stale recovery, before a document-execution record
is begun, before a Workspace is attached, and before anything is appended.
Source is proved first, under the executor lock and before every one of those
(§3.1), so a run whose source cannot be obtained is refused for that with its
lifecycle and journal untouched. Reusing a
compatible id through `Start` is a separate rule: it replays a failed run's
retained failure, and that does not make the run eligible for `Resume`.

- `definition` is exactly one Markdown document reference — a path, optionally
  followed by `#` and one target selector, with a literal `#` in a filename
  written `%23`. Without `id` the host generates an opaque cryptographically
  random identifier, so starting the same document twice makes two runs; the
  caller may supply any storage-valid non-empty identifier, and hashing is what
  keeps it from becoming a path.
- `Fork` takes the run it continues, the committed event it continues from and
  the definition it continues with, and every one of the three is required. Its
  `props` merge over the props the source retained (§11).
- The document filesystem (§10.1), Repository/Worktree/Dir composition (§6),
  and the constrained ACP-only Agent profile (§8) are capabilities a run has.
  Git operations, native Agent session launch, Worker Shell and native services
  are not: the workflow profile advertises no native launch or client-native
  attachment, installs no native foreground launcher, refuses an inherited
  `API.Service` provider rather than delegating to it, and refuses
  `temporaryDirectory` rather than answering with a host directory.
- Every execution of a run installs the nondelegating
  `useWorkflowServiceDenial()` provider inside its execution scope before
  importing the root document.
- A function-component root is not supported in this subset and fails before the
  run executes. A bundled component is Markdown for the same reason: a `.ts`
  module, an extensionless path, a directory, a glob, a URL, a package
  specifier, an absolute path and a path that walks the tree are each refused
  rather than repaired.
- A declared component that is not readable Markdown beside the root refuses
  the `Start` before storage is created and before any component code runs.
- The Deno entrypoint and the compiled binary own the local run store. Node and
  Bun refuse the Plugin before anything is created or executed.

Runs live beneath `~/.xmd/runs` unless `XMD_WORKFLOW_RUNS` names another
absolute directory. Where a run's database is on a host is arrangement, not
identity (§5.2).

Status, list and history for retained runs are built (§4), and so are cancel and
delete, and export. Artifact export and artifact status/history are built; the
artifact-backed fork is specified in [the XMD artifact specification](xmd-artifact-spec.md) and remains
unbuilt.
Repository, Worktree and Dir are built (§6); the Git operations of §7 are not.
The executor lock and the atomic lifecycle transitions built on it are #367's,
and they replace the opportunistic orphan closure that preceded them: liveness
is now an advisory lock the operating system releases when a host dies, rather
than something inferred from a status column. Durable suspension is built on the
same stack: a run that reaches `suspendFor()` retains one request, settles
`suspended` and releases its lock, and every later resume reaches that
same wait. Typed answer delivery is what ends such a wait; scheduling is not built, so a wait ends when somebody
resumes the run rather than on its own. Fork is built (§11): a run's history can
be continued under a changed definition from any committed checkpoint the
retained events allow.

The component bundle is built: a root declares one, `Start` reads it from beside
the root, the definition retains its bytes, and `Resume` and completed replay
execute the closure the lifecycle authenticated. The adversarial implementation
loop those five stage names describe is not — its scheduling and unattended
continuation belong to the durable-suspension stack. Generated-XMD admission is
built for both
effect classes (§8.4): a fragment observes under `read` and mutates the run's
own Workspace under `write`.

## 4. Inspection

Retained-run and artifact inspection share the facts a run says about itself:

```ts
interface WorkflowForkLineage {
  readonly sourceRunId: string;
  readonly checkpointEventId: string;
  readonly checkpointWorkspaceRootId: string;
}

interface WorkflowInspectionSnapshot {
  readonly record: WorkflowRunRecord;
  readonly executions: readonly DocumentExecutionRecord[];
  readonly journalFrontier?: {
    readonly eventId: string;
    readonly workspaceRootId: string;
  };
  readonly currentWorkspaceRootId: string;
  readonly lineage?: WorkflowForkLineage;
}

interface WorkflowLifecycleSnapshot extends WorkflowInspectionSnapshot {
  readonly retrieval?: DefinitionRetrieval;
}

interface XmdArtifactFrontier {
  readonly sourceRunId: string;
  readonly finalEventId?: string;
  readonly currentWorkspaceRootId: string;
}

interface WorkflowArtifactIdentity {
  readonly identity: string;
  readonly frontier: XmdArtifactFrontier;
}

interface WorkflowArtifactSnapshot extends WorkflowInspectionSnapshot {
  readonly artifact: WorkflowArtifactIdentity;
}

interface WorkflowArtifactHistory {
  readonly artifact: WorkflowArtifactIdentity;
  readonly entries: readonly WorkflowHistoryEntry[];
}
```

Only a retained-run snapshot adds `retrieval`; only an artifact snapshot adds
artifact identity and frontier. Neither shape extends the other, and no result
contains the artifact path, so copies of one artifact answer identically. The
artifact operations need no retained run to exist in this host's storage.

### 4.1 Status and list

```md
<Workflow.Status id="release-1.4" />
<Workflow.Status id="release-1.4" json as="status" />
<Workflow.List />
<Workflow.List status="interrupted" />
<Workflow.List status="completed" json as="completed" />
```

`Status` reports identity, status, immutable definition, normalized props,
timestamps, document executions, current journal frontier, current Workspace
version, and — for a forked run — the source run, checkpoint and Workspace root
it was admitted from. `List` reports visible runs newest-update first and
optionally filters by status. `Status` and `History` require exactly one source:
either one run `id` or one explicit `artifact` path. `List` accepts neither. A
filter names exactly one of the six statuses.

Both use immutable lifecycle snapshots. They do not obtain an executor
lock, replay, attach a Workspace, materialize a root, import a document,
contact an Agent, process or external provider, reconcile an effect, or append.
Human output is the default; `json` returns the same data structurally.

An artifact source first passes the complete read-only recognition and manifest
validation in [the XMD artifact specification](xmd-artifact-spec.md). It then projects the same lifecycle
snapshot and history shapes, with the artifact identity and artifact frontier
added. Artifact inspection never makes the file a discovered retained run and
never creates a SQLite sidecar.

The projection is the same whichever profile the artifact holds. An artifact
carrying Agent session portability evidence renders no classification, no
provider checkpoint token and no Agent session bundle byte in any status or
history form, including `forkable`, and an Agent turn is still
`agent-state-unavailable` there.

`List` discovers the run-storage root directly; no registry can disagree with
it. Each run contributes one database candidate. Exact advisory-lock sidecars —
the executor lock and the recovery coordination sidecar — use a distinct
provider-owned namespace and are not candidates. Every database
candidate receives strict read-only recognition. A
foreign, incompatible, damaged or unparseable candidate fails the request and
is reported distinctly. The element does not return the healthy subset as
though it were complete, and it changes no candidate.

A crash does not prevent read-only inspection of the last committed state.
When SQLite requires rollback recovery, inspection reads a privately recovered
copy and leaves the retained database and journal unchanged. It processes one
candidate at a time and returns success only after removing its scratch copy.
Failure to produce or remove that copy is an inspection-recovery refusal,
separate from damage revealed in the recovered run. Recovery obtains neither an
executor lock nor lifecycle ownership.

The Deno provider first attempts ordinary read-only recognition. Only the exact
`SQLITE_READONLY_ROLLBACK` condition selects recovery; any other read-only
failure is reported as itself. Recovery acquires the separate inspection
coordination lock of §13 and retries the retained database read-only. If a
write-capable owner already recovered it, that ordinary source snapshot is the
answer. If it remains hot, inspection copies the database and rollback journal
together while holding coordination, then releases the retained source and
lets SQLite recover only the private copy.

The copy keeps the candidate's exact database name and passes the same strict
schema, retained-content, live/current and location recognition as an ordinary
snapshot. Recovery discards only the uncommitted transaction. Scratch cleanup
joins before a successful snapshot becomes observable.

Inspection scratch is owner-private and belongs to the inspection scope.
Teardown makes bounded attempts at complete removal on success, failure and
cancellation; it never retries removal indefinitely or starts background
cleanup. Known scratch residue cannot accompany a successful inspection.

### 4.2 History

```md
<Workflow.History id="release-1.4" />
<Workflow.History id="release-1.4" forkable />
<Workflow.History id="release-1.4" json as="history" />
```

`json` exposes every retained protocol event in append order and its
stable public event ID. `Fork` accepts eligible IDs in `at` under §11. Human
history presents durable operations without repeating protocol event kinds:

```text
EVENT                                 OPERATION       SOURCE            RESULT     WORKSPACE
0f2c…                                 workspace_file  release.md:18:3   completed  9a1b…
1a7d…                                 agent_prompt    release.md:21:3   completed  9a1b…
2b8e…                                 exec            release.md:24:3   completed  4c5d…

Outcome: completed at 3c9f…, Workspace 4c5d…
```

The identifiers are the retained event and Workspace-root identities, shortened
here for the page. A row with no authored source shows that it has none rather
than a location the host derived.

Each entry contains the exact retained event ID and protocol event, the
Workspace root associated with that row, its forkability, an optional normalized
authored source, and — for a row a fork inherited — the source run and source
event it came from. Yield descriptions carry it under the stable namespaced
`"executablemd.source-position"` field before the event crosses the security
filter. Close events, root import and trusted-host preparation may have no
authored source; absence is explicit. History never parses an expansion ID or
reopens the definition to guess one. A namespaced field that is present but
does not parse makes the entry unreadable rather than source-less, and its value
is not repeated in the diagnostic.

The protocol event supplies the phase, operation and normalized evaluated
arguments where they exist, and its result or normalized error. JSON contains
the full already-filtered structured event. Human output may summarize long
values, presents each Yield as its durable operation, and renders the root
Close as the canonical outcome footer instead of another operation row. If
structured execution produces child Closes, their terminal results remain
visible with the corresponding coroutine. A suspended, interrupted or
cancelled run with no root Close says that no canonical document outcome was
recorded. History never reconstructs a filtered value from the Workspace or
provider, materializes the associated root, mixes rendered stdout into the
trace, removes a retained event from JSON, or synthesizes a journal event.

`json` always includes `forkability`, and `forkable` with `json` returns the same
value. `forkable` adds `FORKABLE` and `BLOCKERS` to human output and keeps
every row:

```json
{
  "forkability": {
    "forkable": false,
    "blockers": [{ "code": "agent-state-unavailable", "eventId": "<event-id>" }]
  }
}
```

Forkability is cumulative through the checkpoint, and `blockers` is empty
exactly when `forkable` is true. Each blocker names the earliest event that
introduced it, under one of four stable codes: `workspace-root-unavailable`,
`agent-state-unavailable`, `external-state-unavailable` and
`unsupported-effect`. An effect type is inheritable because it is recognized,
never because it failed to match something, so history a later build wrote
reports `unsupported-effect` rather than a checkpoint this build is guessing
about. Blocker output carries stable codes and retained event IDs and nothing
else: no filtered values, props, provider diagnostics or secrets. Candidate
definition and prop divergence are reported by `Fork`, not here.

History is read-only. Event IDs are host-public run-history identifiers, not
SQLite row numbers.

## 5. Workspace structure and identity

One WorkflowRun owns one root Workspace:

```text
WorkflowRun run_01J...
├── filtered journal and effect results
├── root Workspace
│   ├── run-level files and Agent configuration
│   ├── named Repositories
│   └── named Worktrees
└── provider-session mappings
```

The Workspace is neither a Repository nor a Worktree. One Workspace may hold
several repositories and run-level files. Logical component identities do not
depend on attachment-specific absolute paths:

```text
Repository identity = Workspace identity + Repository name
Worktree identity   = Repository identity + Worktree name
Agent session       = WorkflowRun + Agent/Session expansion identity
```

Bindings expose Workspace-relative path strings. Provider attachments map them
to live paths without changing logical identity.

The run's SQLite database is one physical backup and retention boundary for
logically separate journal, filesystem, Git metadata and Agent-session tables.
Co-location does not make arbitrary filesystem content journal data.

### 5.1 What the run record holds

The run's own record is the part of that database the lifecycle reads. It holds
the immutable definition and the normalized props; the current status and its
stop reason; one document-execution record per start and per resume; replaceable
retrieval metadata; and the filtered journal. It holds no base and no pinned
commit: a run starts from exact retained bytes rather than from a repository
state, so a member naming one would be a claim about a repository the run never
had.

The immutable definition is a source bundle: a hash algorithm, a bundle hash, a
logical entrypoint, and a canonically ordered manifest holding each source's
logical path, its domain-separated content hash and its byte length. Its
component bundle maps each declared name onto a logical path the same manifest
retains. The bytes behind every path are retained with the run, so nothing has
to be fetched at all; an optional credential-free provenance observation lives
in a replaceable metadata boundary, free of credentials, reauthorized by the
host before use, excluded from the comparison that decides whether a reused run
ID addresses the same run, and never read back to find the source.

The current definition descriptor carries neither a version discriminator nor
a kind discriminator; only its one current shape is admitted.

The bundle is a member of the descriptor rather than a version past it, so a
definition closed over no components identifies exactly that; an empty array is
not a second spelling of it and is refused. A repository locator is part of
neither.

Compatible reuse compares the run ID, the whole descriptor including its
component bundle, and the normalized props, canonically. The comparison covers
the bundle hash, the entrypoint, the complete canonical source manifest, the
component mapping and the exact presence and value of the target — the manifest
whole, even though the bundle hash commits to it, because a hash is not a reason
to admit a retained structure that disagrees with itself.

A changed component name, path or component set conflicts as `definition`, and
the refusal names that field rather than any value behind it. Status, stop reason, retrieval metadata, provenance,
timestamps, document executions and journal records are excluded, so a completed
run asked for again is found rather than refused.

A stop reason is a categorical host code or a reference to an already-filtered
journal event. Arbitrary failure text is not retained beside the journal that
filtered it, and `History` therefore exposes no value the journal's security
policy has not already seen.

A suspension request is one such filtered journal event. Its opaque suspension
ID, request and response schema live in the event description; no pending-input
table or executor identity is added to the run record. Single-executor
enforcement uses only the provider-owned advisory-lock sidecar. Complete schema
version 1 therefore remains one exact shape for #367, with one exception stated
below: a run acquires the Prompt-checkpoint table of §8.6 the first time it has
something to retain in it, so version 1 is that exact shape with or without that
one table and every other object stays required. A table that is present is held
to its exact declaration; a partial, altered or look-alike one is damage on the
same terms as any other object.

Subject to the Prompt-checkpoint-table exception above, schema version 1
contains the run records, filtered journal, pinned Cloudflare DOFS version-5
structure, immutable Workspace-root tables, current-root state and Repository
and Worktree creation records. Every journal event has a non-null Workspace-root
association. A fresh run has one content-addressed root manifest describing only
the root directory, empty root-to-manifest and root-to-blob reference sets, and
the corresponding root-only DOFS frontier.

`workflow_run` has no `base` column. Two source tables retain content keyed by
its SHA-256 with its byte length, and one manifest row per descriptor entry
mapping a logical path to that hash. Content is stored as BLOB bytes, never as
text or re-encoded JSON; paths with identical content reference one blob.

A new run is written at `user_version = 1`; initialization never upgrades an
existing database. Recognition reads the application ID before the schema
version and requires the exact inventory, including the optional-table rule
above. An XMD database at version zero is corruption; any other schema version
is unsupported. An altered or extra schema object is corruption.

Before exposing a run, recognition requires the retained manifest to equal the
descriptor's `sources`, every referenced source BLOB to exist, both stored
lengths to equal the BLOB's actual byte length, and no source BLOB to be
unreferenced. The content and bundle authentication of §9 applies to that complete
retained source.

Document-execution records are not attempts. An attempt is one execution of a
retried operation or region and belongs to the journal.

### 5.2 Storage is described, never replaced

A run is found by its public ID alone, without consulting a second registry.
The database's location on a host is arrangement rather than identity, so the
run ID is also retained inside the run and checked: storage holding a different
run than its location implies is reported as a distinct failure.

Absent, conflicting, foreign, version-incompatible, damaged and unparseable
storage are separate reported conditions. None of them is repaired in place: an
incompatible or damaged database is described and left exactly as found, and a
lookup that finds nothing creates nothing. A host never claims to continue a
run whose history it has just replaced.

Storage diagnostics repeat neither retained props nor journal payloads,
including their member names as well as their values.

## 6. Repository and Worktree

The [Git specification](../../specs/git-spec.md#2-repository-and-worktree) owns the
authored forms, props, bindings, locator admission and refusal vocabulary. This
section states what a checkout is under a workflow run: retained Workspace state.

Under a workflow run a checkout is retained Workspace state: creation identity
is a durable effect, the layout is Workspace-relative, and a completed effect
restores from the journal.

`<Repository>` and `<Worktree>` are ordinary registered defaults that the
workflow host installs for a live or partial execution, alongside the document
filesystem. A repository-local component with either of those names is chosen
ahead of them. A completed root replay installs neither them nor the provider
behind them.

`<Dir>` is not one of those registrations. It is a name canonical core owns
(`specs/executable-mdx-spec.md` §§5.3, 6.13.2), so it is present in every
execution, no repository-local component is chosen ahead of it, and a document
reaches it with a Files provider alone. What a workflow run supplies for it is
the *provider* beneath it — the logical paths and the effect transaction
§§6.3 and 10.1 describe — not the component.

Two things stay outside that rule, in opposite directions. A stale-state failure
(§9) is a durability failure and is fatal through every printing boundary,
authored or not. A failure of the content a caller projected belongs to the
region that text is written in, exactly as it would through any other
component.

### 6.1 Repository

Props and locator admission are [Git §2.1](../../specs/git-spec.md#21-repository).

When first reached, Repository authorizes the locator, resolves `base` or the
remote default branch, pins the resulting commit and creates or reconciles the
named primary checkout on that branch. Resolution happens once. Replay does not
query a moving branch again.

The checkout is ordinary named-branch Git state, not detached HEAD. Lexical
Repository installs it as contextual cwd while expanding children. A
self-closing Repository with `as` creates or restores it and binds its stable
Workspace-relative path.

The immutable Repository creation record contains its Workspace-local name,
locator fingerprint, requested base or its absence, pinned creation commit,
initial primary branch, object format and stable Workspace-relative checkout
path. The admitted locator is retained beside the record; the journal, a binding
and a diagnostic carry its fingerprint.

### 6.2 Additional Worktrees

Props and branch rules are [Git §2.2](../../specs/git-spec.md#22-worktree).

The immutable Worktree creation record contains its Repository's name, its own
name, requested branch, requested base or its absence, creation commit and
checkout path. These records describe creation alone. Current HEAD, refs, index,
checkout and linked-worktree administration live solely in the versioned
Workspace filesystem, with no competing unversioned current-commit column.

### 6.3 Directory context

`<Dir>` creates or adopts a directory and gives its content that lexical cwd.
The component is canonical core's (`specs/executable-mdx-spec.md` §6.13.2),
which states its general contract; what this section states is what a workflow
run's provider makes that contract mean — logical placement, the effect
transaction and replay.

```md
<Dir path={repository_api}>
  <File path="openapi.json" as="schema" />
</Dir>
```

Before installing the cwd or expanding any child, `<Dir>` asks the mandatory
provider-neutral `API.Files.ensureDirectory` operation to ensure its target. A
relative path resolves from the enclosing contextual cwd; an absolute path
names a logical Workspace entry, retaining its existing absolute meaning.
The host `--allow-absolute` policy does not apply to these logical roots. The
operation recursively creates a missing directory, succeeds without replacing,
clearing or otherwise changing an existing directory and its contents, and
refuses when the target or an intermediate entry is a file or another
non-directory. That refusal is fixed and sanitized, begins no content and
exposes no host path or platform error.

After a successful ensure, `<Dir>` installs the resulting directory as cwd and
expands its content. It restores the previous cwd on success, ordinary failure
and cancellation. Restoration performs no deletion: a directory created by the
ensure persists even when later content fails or is cancelled. `<Dir>` changes
only cwd. It neither selects nor replaces the Repository in scope, so a Git
operation inside a directory beneath a selected checkout still addresses that
same Repository.

Self-closing `<Dir />` is invalid, and which form it was written as comes from
the invocation the engine issued rather than from the contextual `hasContent()`
chain — a handler installed outside the invocation answers that chain first,
and could otherwise validate a self-closing `<Dir />` the document wrote no
children for, or refuse a paired one that has them (executable-mdx-spec §5.6).
A Prompt sent to an already-established Agent does not acquire a new cwd merely
because its invocation appears inside a later Dir.

Its paired form is also what the standard generated-XMD selection offers
(§8.4), built from this same implementation and schema, and offered for that use
by canonical core's own declaration: `https://executable.md/components/dir/ensure`,
as a write (`specs/executable-mdx-spec.md` §6.13.2). Selecting
`allow={["write"]}` intentionally authorizes its persistent recursive directory
creation. Being registered grants that identity nothing: a generated fragment
reaches the admitted entry and never the registration, and a repository
component named `Dir` satisfies neither.

Everything the lexical directory covers reads and writes through it, including
`<File.Delete>` (§10.1), which removes one file from the Workspace the same
contextual way `<File>` writes one.

## 7. Git operations

The [Git specification](../../specs/git-spec.md#3-git-operations) owns what each
operation is asked, what it does and what it refuses. This section states what a
workflow run adds: the effect each one is, what the run retains of it, and what a
replay holds it to.

Each transition is a durable Workspace effect, or — for Push — a reconciled
Git-host effect. A run's commits carry one fixed Git identity, `Executable.md
workflow`: a workflow's retained state must not depend on whose machine made it.

Git operations require a contextual Repository or Worktree checkout. They use
the transactional Workspace Git implementation, not an implicit host command.

A checkout's own configuration is a file the run retains, not an instruction to
it. Several ordinary Git settings name a *program* — a hook directory, a signing
helper, a file-system monitor — and a `.git/config` inside the Workspace is
something a document can write and a replay restores. Any of them running would
put work outside the effect's transaction: a `post-commit` hook in particular
runs after a commit has succeeded, so every check made about the object would
pass with the hook's work already done, and it is not one `--no-verify` skips. So
those settings are fixed by the provider for every command it runs, where they
outrank the repository's own configuration, and a commit is unsigned. What
decides a Git object is the operation's admitted input, the checkout's state and
the run's own identity and time — never what the checkout asks for.

### 7.1 Switch

The operation is [Git §3.1](../../specs/git-spec.md#31-switch). Which checkout it acts
on is decided by the Repository in scope and the contextual working directory.

Neither observation admits anything. The Repository is compared with the row
the run retained under that name, member for member, and the working directory
has to be a real directory inside one of the checkouts the run retains for it.
No enclosing `<Repository>` at all, a Repository that is not the retained one, a
directory inside no retained checkout, and retained state that no longer agrees
with the identity naming it are failures of the run rather than outcomes: no Git
runs, nothing is published, and `<PrintErrors>` cannot print them. The same is
true of a native Git failure the provider has no word for — the refusals are a
closed set, and an unrecognized one is infrastructure rather than the nearest
word.

Switch renders nothing, binds nothing and takes no content. What it retains is
evidence: the checkout it ran in, the requested and resolved branch, the
requested base and the commit a created branch actually started from, and the
branch, commit, HEAD tree and index tree the checkout held before and after.

A retained result is read back for the invocation that recorded it, and one whose
identity, branch, base or transition does not describe that invocation is damage
rather than history. A Worktree's name and its path are one identity, held to the
paths that produced them; and switching to the branch a checkout is already
on moves nothing, so a result whose commit, HEAD tree or index tree changed
across it describes a transition Switch does not make.

### 7.2 Add

The operation is [Git §3.2](../../specs/git-spec.md#32-add).

Add renders nothing, binds nothing and takes no content. What it retains is
evidence: the checkout it ran in, the pathspecs exactly as they were given, and
the branch, commit, HEAD tree and index tree the checkout held before and after.
Staging moves the index and nothing else, so a retained result whose branch,
commit or HEAD tree changed describes a transition Add does not make, while its
index tree may have moved or not — staging what is already staged changes
nothing. What Git matched is not enumerated: naming files it discovered would put
content beyond the document's own pathspecs into retained history.

Failure follows §7.1, with four refusals of its own. A pathspec that matched no
files, one that selects an ignored path — Add has no force control — one that
leaves the checkout, and one whose Git pathspec magic is invalid are each
something the document asked for and did not get, so each is a failed durable
result against a Workspace root that did not move, replayed exactly. Any other
native failure is infrastructure: the run fails and nothing is published.

Native Git is not all-or-none here. A command naming an ignored path stages
everything else it matched before refusing, so an Add is all-or-none because the
effect makes it so: nothing is imported, the materialization is discarded, and
the attempt is rolled back, leaving no partial staging in the Workspace. No
refusal names a path, quotes Git, or reports a file Git discovered.

### 7.3 Commit

The operation is [Git §3.3](../../specs/git-spec.md#33-commit).

Commit expands its content completely before describing an effect of its own, so
a nested operation is its own expansion, its own effect and its own transaction,
finished before a commit exists to include it. Which checkout it commits in is
decided the way §7.1 decides it, and neither observation admits anything.

A message must be well-formed text, on the same terms and for the same reason as
a pathspec in §7.2, and a message that is not already canonical is refused where
it reaches the composition Api directly rather than quietly rewritten: what the
run retains is a digest of the bytes it committed.

**Time.** The provider captures one instant while the effect runs, truncates it
to whole seconds and records it as both author and committer time. There is no
prop and no caller-supplied time, and a replay restores the retained second
rather than reading a clock.

**What it commits.** Exactly the index. There is no `paths`, no implicit staging,
no `allowEmpty`, no `amend`, no signing and no author or force control, so
unstaged and untracked work stays where it is. Git identity comes from the
Workspace provider. The Git object, the branch and index it moves and the journal
result commit in one effect transaction.

Commit renders nothing and retains no message text. What it retains is evidence:
the checkout it ran in, where the message came from and the digest and UTF-8 byte
length of its exact bytes, the parent, tree and commit object ids, the second it
recorded, and the branch, commit, HEAD tree and index tree the checkout held
before and after.

A retained result is read back for the invocation that recorded it. Beyond that
evidence it describes an object graph a commit of the index can have: exactly one
parent, which is the commit the checkout was on; a tree that is the one the index
described; and a checkout that ends on that commit with both HEAD and the index
describing that tree, on the branch it began on. A merge, an amend-like
transition, a message that came back different or a time that is not the captured
one is infrastructure — the run fails, the materialization is discarded and
nothing is published.

Failure follows §7.1, with one refusal of its own. An index that already holds
what HEAD holds is nothing to commit, which is something the document asked for
and did not get: it is decided from the checkout's own state, so no command runs
and no object is written, and it is a failed durable result against a Workspace
root that did not move, replayed exactly.

### 7.4 Push

The operation is [Git §3.4](../../specs/git-spec.md#34-push).

**Where the remote sits.** The branch this publishes to belongs to a Git host,
which no local transaction can enclose, so Push reconciles through §10.2 rather
than through the Workspace transaction. It observes the destination before it
mutates, and what it observed decides what it does.

**Advancing a branch is publishing it.** A workflow publishes one branch
repeatedly — a supervised iteration commits, pushes, commits again and pushes
again — and the destination it finds the second time is the commit it published
the first time. Advancing over it is what "push this branch" means, so there is
no prop, no second component and no author-visible reconciliation vocabulary for
it. The commit needs only to be *somewhere* in the ancestry of the one being
published; the intervening commits do not have to have been published.

What authorizes the push is therefore wider; what the push *is* has not changed.
The concurrency guard is still the exact `<commit>:<destination>` refspec, which
native Git applies only where it fast-forwards, so a destination that moved
between the observation and the push is refused by Git rather than overwritten.
Push never force-pushes, resets, merges, rebases or fetches, never changes the
checkout, and it never creates or changes `branch.<name>.remote` or
`branch.<name>.merge` — on success, on refusal, on cancellation, on crash and on
replay alike.

**The one refusal of its own.** A checkout whose HEAD names no branch has
nothing to publish. It is decided from the checkout's own state, before a
Git-host effect exists and before any remote is contacted, and it is a
`unnamed-branch` refusal a document can act on. Failure otherwise follows §7.1:
no Repository in scope, a Repository that is not the retained one and a
directory inside no retained checkout are failures of the run.

**What reaches the Git host, and how.** The network operation never runs through
the selected checkout's own `.git/config`. That file is inside the Workspace the
run retains, so a document can write one, and `remote.origin.pushurl`, a
`url.<base>.pushInsteadOf` rewrite, a `pre-push` hook, a credential helper and a
signing program are all things it could then name. The provider instead runs the
transport in a disposable repository of its own, configured by nothing but its
own creation, which reads the selected checkout's object database through a
read-only alternate — the authenticated private object-source attachment of
§10.2. The transport destination is the exact private retained locator, not a
mutable `remote.origin.url` or `pushurl`, and the push carries one explicit
refspec, no upstream option and no force option.

Pointing that alternate at the object database says where Git starts reading,
not where it stops. An object database names further ones in
`objects/info/alternates` and Git follows that chain transitively, and a symbolic
link anywhere under `objects/` redirects a read before Git reports anything about
it — both are files inside the Workspace, so both are things a document can
write. Everything Git may traverse is therefore proven to resolve inside the
object database this run authenticated, before the first remote observation and
after every local admission check.

That chain is read the way Git reads it, spelling included. An entry beginning
with `"` is a C-style quoted path Git unquotes before resolving anything, so the
same bytes name an external database to Git and a relative path with quote
characters in its name to anything comparing spellings — and a directory of that
literal name, planted inside the authenticated database, would answer for a
traversal that never goes there. Quoting Git itself rejects is ordinary text to
Git and to this proof alike. An entry whose exact path cannot be named is
refused rather than approximated. A graph that leaves it is rejected rather than
repaired: deleting an authored alternate would publish from a database the run
edited on the author's behalf, and ignoring one would publish from a database
that is not the one it verified. The refusal is a boundary failure — nothing is
observed, nothing is performed, nothing is published, and the run fail-stops —
and it repeats no path an author wrote. A linked worktree shares the
Repository's object database, so one proof covers both kinds of checkout.

**What it retains.** One filtered Git-host reconciliation record: the filtered
Repository identity — its name, locator fingerprint, requested base, creation
commit, primary branch and object format, and never its checkout path — the
remote `origin`, the branch, the full destination ref `refs/heads/<branch>`, the
refspec `<commit>:<destination>`, the local commit, the observed remote commit,
and the reconciliation decision. No host path, locator, credential, Git object
content or provider output appears in it. The natural key is that Repository
identity with the remote and the destination ref: the external resource is the
Repository's origin branch, while the complete request and its durable
fingerprint still discriminate a changed source commit.

The pre-state is what the destination held, in one of exactly three shapes:

```ts
{ remoteCommit: null }                              // proven absent
{ remoteCommit: GitObjectId }                       // that commit, and nothing claimed about it
{ remoteCommit: GitObjectId; relation: "ancestor" } // that commit, proven behind this one
```

The relation is the provider's attestation, not the traversal that produced it:
no Git object, path or command output is retained for it. The observations and
the result name the commit this attempt published and nothing else, so what
advanced and what it advanced from are read from two different members.

A retained record is read back for the invocation that recorded it. Beyond the
shape it describes a reconciliation this operation can reach: the remote is
`origin`, the destination is that branch's ref, the refspec is that commit
published to that destination, the observed commit is the one published, and the
decision agrees with the pre-state. `performed` follows proven absence or an
attested ancestor **other than the commit it published**; `adopted` follows a
destination that already held the commit, and never carries a relation. A commit
is its own ancestor, and that is the one place where the arithmetic and this
operation part company: observing the destination at exactly this commit is what
adoption is, so a performance over it and an adoption claiming to have advanced
are both reconciliations the state machine cannot reach. A relation beside a proven absence, a relation
this version does not know, and a member either shape does not declare are each
a record this version cannot account for, and none of them is read around.

**A resumed Push reads the moment it published from.** A branch published twice
retains two records, and each is reconstructed from the Workspace root its own
journal event was appended against, so a continuation asks each position the
question that position asked. §9 states the rule and what it may not disturb.

**PullRequest reads this iteration's record.** The evidence scan of §7.5 is
decided by this run's last publication of that branch, which has to name the
commit the checkout is on now. An earlier publication is history rather than
disagreement; a later one at another commit is the branch having moved on.

### 7.5 Pull request

Both forms are [Git §4](../../specs/git-spec.md#4-pull-requests). The read is durable
and inheritable (§7.7). The upsert is the reconciled effect below, admitted by
this run's own successful `Git.Push` result for the same Repository identity,
head branch, destination ref and head SHA.

Content expands first and completely. A body that never finished rendering stops
everything this component owns, before a Repository is observed, a checkout is
selected, retained history is read or a Git host exists in the story.

The scan reads the complete history in order, because a branch is published more
than once: an iteration commits, pushes, commits again and pushes again, so
several relevant records describe successive publications of one destination.
What authorizes is where that sequence ended — the **last** relevant record is
this run's own account of what the branch holds now. Naming this head commit it
authorizes, and the earlier publications behind it are history rather than
disagreement. Naming another commit it refuses, whether it came before an exact
record or after one: a run that has published past the head a pull request would
name is not evidence for that head. No relevant record at all is missing, and a
last one at another commit is conflicting rather than missing, because saying
"push it first" would be advice to do something the run already did.
Missing, conflicting and unreadable evidence are three fixed local refusals:
each names its category and, where there is one, its remedy, quotes no journal
content, and happens before the Git host is observed. So do a missing or
replaced Repository context, a working directory inside no retained checkout,
and a checkout whose HEAD names no branch. None of them is printable: a later
sibling must not run as though a pull request had been opened or updated.

**The `as` result is stable evidence of what the effect settled on**, not a live
pull-request snapshot. It is exactly the filtered Repository identity — name,
locator fingerprint, requested base, creation commit, primary branch and object
format — the provider's own stable pull-request identity, the number, the URL,
the state `open`, and the head and base SHAs of the snapshot the reconciliation
finished at. Reviews, comments, checks, labels, reviewers, merge state and later
title, body, draft or branch movement are separate reads or effects rather than
freshness smuggled into the result. Once the local record commits, later
movement cannot change what it retains, and a completed replay hands it back
without contacting a provider.

### 7.6 Multiple repositories are explicit composition

[Git §3.5](../../specs/git-spec.md#35-multiple-repositories-are-explicit-composition)
owns this rule.

### 7.7 Pull-request evidence

The three reads are [Git §4.3](../../specs/git-spec.md#43-pull-request-evidence). A
workflow Agent has no network, so an objection its prompt does not render is an
objection its review never saw. The run's `allowed` list in
`XMD_WORKFLOW_GITHUB_PULL_REQUESTS` is checked before a session is opened.

**An admitted read is acknowledged only after its own attempt has closed.** The
read runs in a child attempt whose outcome is held across that attempt's
teardown, so the authentication session the transport opened has actually closed
before the success or the ordinary refusal reaches the journal. Teardown that
fails raises instead and publishes neither: that failure is nobody's authored
outcome, so it activates the run's first failure and no later durable work and
no `Close` follow it. Cancellation publishes nothing, and a refused append is
the existing persistence failure carrying the adapter's error as its cause.

#### 7.7.1 Watching checks

A workflow run refuses `watch`: only the REPL entry host installs it
([Git §4.4](../../specs/git-spec.md#44-watching-checks)).

#### 7.7.2 Saving failed GitHub Actions job logs

The read is [Git §4.5](../../specs/git-spec.md#45-saving-failed-github-actions-job-logs). Under a
workflow run the directory is relative to the managed Workspace root.

Each selected check has its own effect, named by the authored occurrence,
subject, and destination directory. The effect owns verification, download,
and publication. The Workspace commits the receipt with the file. The effect
journal carries identity and outcome only. Completed outcomes restore during
partial replay without checking the live head or contacting GitHub.

No file is written until the full transfer is verified. A failed or
interrupted transfer leaves any previous file intact. A successful publication
can replace an earlier file at the same path with a complete version. If a
host stops after the atomic rename and before acknowledgement, a continuation
can retry the unacknowledged effect. A host commit error can leave either
complete version and yields an error receipt. A rejected Workspace write
rolls back the mutation.

#### GitHub repository search

The read is [Git §5.1](../../specs/git-spec.md#51-github-repository-search), under the
run's `XMD_WORKFLOW_GITHUB_PULL_REQUESTS` ceiling.

A workflow run retains the admitted repository, full
request and full result as one `github_search` read. Pagination mode is part
of the request identity. Replay validates every retained page against the
admitted request and restores the result without opening a GitHub session.
A failed later page publishes no successful partial result.

#### GitHub project items

The read is [Git §5.2](../../specs/git-spec.md#52-github-project-items). A workflow run
answers snapshots and refuses `watch`.

Workflow starts require the URL in `XMD_WORKFLOW_GITHUB_PROJECTS`,
a JSON object such as `{"allowed":["https://github.com/orgs/acme/projects/7"]}`.
The object accepts an optional `endpoint` for the GitHub API base. An unset
list admits no projects. Matching ignores case and an optional trailing slash.
Workflow replay checks the allowlist again.

Cancellation stops reads and polling without binding a result. A run
retains acknowledged snapshots. Replaying a retained result restores its binding
without a GitHub request. An unfinished observation can be attempted again
when execution continues.

#### GitHub project fields

The read is [Git §5.3](../../specs/git-spec.md#53-github-project-fields), under the same
project ceiling. A run retains acknowledged field snapshots. Replay applies the
ceiling and validates the retained array before restoring it without a GitHub
request.

### 7.8 Local repository reads

The reads are [Git §6](../../specs/git-spec.md#6-local-repository-reads). A logical
workflow filesystem is not a native checkout and has no provider for one, so the
reads refuse there as they do under Node and Bun.

## 8. Agents inspect; XMD mutates

### 8.1 No directory registration

A workflow Agent receives no Workspace, Repository, Worktree, checkout,
materialized root, host path or additional directory. There is no
directory-registration surface, and the workflow adapter sends no ACP
`additionalDirectories`. What an Agent learns about the run is the text an
authored `<Prompt>` renders, and nothing else.

### 8.2 Agent configuration is host-owned

`workflow start` materializes no `.codex`, `.claude` or other provider
configuration, and there is nothing in the Workspace for a provider to discover:
the directory the Agent runs in is empty. The workflow host supplies the fixed
profile below, beneath the document surface. A document cannot replace it, add
an MCP server, choose a host directory, or raise its permissions.

### 8.3 Workflow Agent permissions

Every live or partial workflow Agent attachment gets a working directory the
host owns: created empty before the session is established, never written to by
this host, never read back into the Workspace, and removed when the attachment
ends. The runtime is created with no MCP servers, each session asks for an empty
native tool set, and the permission mode is `deny-all` with non-interactive
denial.

A fixed session instruction layer states that boundary to the Agent in the same
terms, and states all of it: no native tool is authorized; retained work can be
asked for only when the prompt being answered asks for it and only in the exact
closed shape that prompt supplies (§8.4); and nothing the Agent returns carries
permission, because source it writes is data this run may admit under ceilings it
decided before the prompt was sent. Those instructions take part in the session
policy fingerprint (§8.5), so changing them refuses a session created under the
previous wording.

A native tool permission request is denied and fails the turn it belongs to,
with a fixed diagnostic that names nothing the request carried. It does not
reach the public permission chain, so an authored `<ApproveAll>` composes around
nothing: there is no native tool permission for it to widen.

That directory is attachment arrangement rather than retained state. It does not
identify a logical session, is never imported into the Workspace, and is
recreated empty on the next attachment. Provider caches and provider-owned
session state live in the run's own provider-session sidecar (§8.5), which the
document cannot reach.

This is what the host asks for and what it refuses. It is not a claim that every
ACP adapter exposes no tool when asked for none; that portable proof is tracked
by #496 and does not widen this ceiling.

`Session.Launch` is unsupported by this profile. The trusted workflow host states
both ordinary-run native capability sets empty and installs no native
foreground launcher, so a launch is refused before provider preparation,
session ownership transfer, or process creation. The host does not expose the
machine-wide coordinator or construction-route store to repair that refusal. Supporting an interactive workflow-native handoff would
require a separate retained-host and permission contract; it does not weaken the
current sandbox.

### 8.4 Generated XMD

Authored `File.Copy` and `File.Patch` are available in Core. The standard
generated selection omits both, so preflight refuses a fragment that uses
either before any operation performs an effect.

A Prompt may return an XMD fragment rather than an ad hoc file-operation schema.
The fragment is untrusted input: it carries data, never authorization. Only the
trusted workflow host offers the vocabulary, and it does so through the ordinary
`Component.generated` property — never through a context value a document could
replace, a registration, a document prop or a component name.

#### The host offers names and forms, and the caller selects a class

The host's whole contribution is a selection: a map from component name to the
authored forms that name is offered in. The generic workflow selection is core's
`<File>` in both spellings and its self-closing `<File.Delete />`. A host that
wants more offers the names it registered or its providers answer for; this
example adds paired `<Dir>`, and self-closing
`<Fetch>` only where it also bounds what a request may reach. A generic host
that chose neither has neither.

Canonical execution reads that selection once — after initialization and the
captured installation callbacks, before public `Execution.execute` policy —
validates all of it, resolves each selected name once through the ordinary
import chain, and retains the implementation together with its declaration's
metadata. What each selected spelling runs as, and which class it reaches,
is that declaration's ([language §5.3.2](../../specs/executable-mdx-spec.md#532-evaluate-the-protected-evaluation-component)).

An authored `allow` selects a non-empty, duplicate-free subset of the closed
classes `read` and `write`, and the selection normalizes to canonical order —
`read` before `write` — because two documents asking for the same classes are
asking for one grant. Omitting `allow` selects exactly `read`, so a document
that states no class asks for observation alone. An empty, repeated or unknown
selection, and a selected class no selected spelling reaches, each fail before
the candidate is parsed and before any `generated_xmd` record exists.

`allow` narrows; it never grants. It cannot admit a name or a spelling,
authorize a destination, attach a credential or widen a request. A run whose
selected spellings all read refuses `allow={["write"]}` outright.

#### Admission

The evaluator is given the exact candidate source, the retained implementations
each selected name resolved to with the forms it was selected for, and the
classes this fragment draws on. It is given no Workspace basis and no request
inventory: what the run stands on and what a request may reach are both live
state. Before the first effect, the evaluator:

- parses the complete source;
- walks every element and every element's content;
- resolves each admitted name **and authored form** to the exact pinned
  definition and identity the host supplied, never to a component search path, a
  registration, or the workflow component bundle;
- permits ordinary structural constructs, fragment-local `as`/`Let` bindings
  and declarative data-expression props, while refusing executable code blocks,
  arbitrary JavaScript, prose interpolation that reads a binding, unadmitted
  components and forms outside the selected classes.

Whether an admitted `<Fetch />` may reach the destination it names is **not**
asked here. A host that bounds its requests states that bound as a
`Permissions` restriction in the owner that performs the work, where it is asked
of the request as it would go out — after every `API.Fetch` transformation and
immediately before transport. So a dynamic destination the fragment's own data
expressions produce is an ordinary input, and a forbidden destination, method or
header reaches no transport at all.

The bound is the complete request: the destination, the method, and the headers
whole, with nothing missing and nothing extra. Header names are compared
case-insensitively, and a request that names one header twice is refused rather
than normalized — a transport joins differently cased occurrences into a single
sent header, so neither occurrence is what goes out and no reading of such a
request describes it. The same rule holds where the host states the bound: a
bound that names one header twice is refused where it is installed, and offers
no selection under it.

Data expressions compose JSON literals, finite numbers, local binding
identifiers, arrays, objects and object shorthand; they do not execute
JavaScript. The [generated-XMD language contract](../../specs/executable-mdx-spec.md#533-ordinary-generated-composition)
owns numeric spellings, prohibited expressions and structural composition.
A binding is available after its producer; child bindings do not leak to
following siblings. No caller binding enters the fragment and no fragment
binding escapes it.

A refusal ends the whole fragment. Its diagnostic names the construct class, and
so does what the run retains of it, so a rejected fragment publishes nothing —
including a credential a rejected element carried. A request the fragment
malformed is the component's own refusal, reported where the request is made:
that is after the admission, which is the line past which the exact source is
retained on purpose, so there is no pre-admission diagnostic for it to escape
through.

Admission is the line. Before it nothing of the candidate is retained; after it
the exact source is retained deliberately, so an ordinary expansion diagnostic
naming part of the fragment discloses nothing the journal does not already
hold.

One ordinary durable `generated_xmd` event records the decision. An admission
carries the exact source, the canonical class selection, one row per selected
spelling — its name, the authored form, the identity that form runs under, what
kind of thing answered for the name and which class admitted it — and the
identity and form of each element the fragment named; a refusal carries the
construct class and nothing else. It carries no Workspace basis and no request
inventory: both are live, and a grant compared against a copy of either would
refuse a run for its own progress. The whole event crosses the journal's secret filter like
any other, and it commits before the first generated effect. The effects
themselves are retained by their ordinary records — `fetch` for `<Fetch>`,
`workspace_file` for `<File>` (§10.1) — and the admission and every nested
generated effect are offered inline by the owning document expansion, in
authored order and ahead of the expansion's later effects, so one durable
sequence reads admission, each nested effect, the later parent effects, and
whatever wait follows. A partial continuation is offered that same sequence: it
restores the admission and everything already committed rather than performing
it again — no second live execution and no second root publication — and a
completed replay restores the run's result without asking the Agent, a server
or a provider anything.

An interruption before an observation's own record commits retains no partial
observation; a later continuation may perform that read once more under the same
retained admission.

#### A continuation is held to the selection it was admitted under

A continuation uses the exact source and selected policy retained by the
admission, not a newly supplied candidate. It checks them before invoking a
generated component or performing a request.

Every term must match exactly in canonical order: the selected classes, and the
admitted spellings with the identity each runs under and the class that admitted
it. Only the classes the selection reached participate, so changing a writing
spelling a read-only admission never drew on does not invalidate it.
[Generated admission and continuation](#admission)
owns the retained policy's shape.

The run's own progress is deliberately not a term. A committed mutation retains
another immutable root and advances the frontier, and a continuation compared
against a retained copy of that frontier would refuse a run for exactly the work
it was admitted to do. So is a destination policy: it is asked live, where the
request is performed.

`File` is admitted as two spellings, never as one. Its own declaration offers
the self-closing form as a **read** and the paired form — including the empty
paired one, which truncates — as a **write**: `<File>` reads when it has no
content and writes when it has some, so the two spellings carry two identities
and the constraint belongs to the component rather than being checked inside its
body. A paired `<File>` under a `read`-only selection, and a self-closing
`<File />` under a `write`-only one, are each refused in preflight, so the
fragment performs no read and no write at all. A repository component named
`File` is admitted as neither spelling.

A name resolves to one implementation, however many spellings it was selected
for: both carry the same captured definition, and which class each reaches is
its owner's answer. A spelling the owner offers no generated use of refuses at
capture rather than acquiring a grant from the selection that named it.

**The admitted form also holds at invocation.** Preflight selects the exact
name and spelling before the first effect; canonical dispatch then holds the
body to that selection before any provider is reached. An admitted reading
`<File />` cannot become a write, an admitted writing `<File>…</File>` cannot
become a read, and only self-closing `<File.Delete />` is admitted. The [generated-XMD boundary](../../specs/executable-mdx-spec.md#invocation-form-dispatch)
owns the engine-authenticated form check; replaceable `Component.hasContent()`
answers and caller-created invocation objects cannot decide it.

#### The authored loop, and where it is written

The document owns control flow. It writes canonical core's protected
`<Evaluate text={…} />` where a generated fragment should run; the workflow host supplies
the evaluation ceiling, not the component. Everything around it is ordinary
trusted Markdown:

```md
<Loop name="observations" max={4}>
<Prompt as="reply">…</Prompt>
<Parse as="turn" schema={…}>{reply}</Parse>
<If condition={turn.kind === "proposal"}>
<Break />
</If>
<Evaluate text={turn.source} as="observation" />
</Loop>
```

and the next iteration's `<Prompt>` renders what the last one observed:

```md
<Json value={observation} />
```

`<Prompt>` remains exactly one durable Agent turn; no hidden retry or
observation loop is added to it, and the Agent Api gains no second operation. The
document owns the attempt bound and the response schema. Reaching the bound is
not the loop's failure — the document states what exhaustion means, which the
representative flow does with a final `<Parse>` that requires a proposal. The
completed Prompt and observation records are the evidence for exhaustion.

Evaluate accepts disjoint inputs: a self-closing element supplies the
fragment in the string `text` prop; a paired element renders its content to
produce the fragment and refuses a simultaneous `text` prop. `allow` is an
optional array selecting the host's effect classes. The closed schema accepts only `text` and `allow`;
every profile refuses `source` and `program`. A write-enabled invocation states its class where a reader can see
it:

```md
<Evaluate text={proposal.changes} allow={["write"]} />
```

Evaluate returns the fragment's rendered text. To return structured
findings, the fragment captures a component result and renders the structure
explicitly:

```mdx
<File path="notes.md" as="note" />
<Json value={{ note }} />
```

Ordinary `as` suppresses a component's output and binds its result locally;
`Let` may bind a value or capture rendered content. Pure `<Json>` remains
available under read, write and mixed selections without granting an effect.
Prose interpolation of bindings remains forbidden inside the generated
fragment; the surrounding trusted loop keeps its ordinary expressions.

Evaluate written with `as` binds the rendered string and emits none; without
`as`, it emits that string. It declares no `returns`. No implicit observation
array, result envelope or mutation receipt exists. A write-only fragment may
render only whitespace unless it authors other output; the mutation's own
durable record remains its evidence.

The loop above renders the captured string through `Json` into the next
Prompt. No caller binding crosses into the fragment, and no local binding is
exported from it. `allow` narrows effects independently of ordinary capture.

**How it is supplied.** `<Evaluate>` is canonical core's own protected
component, and this host supplies none of it. Core claims the name ahead of
every host and author tier, so it means the same thing in every execution
(executable-mdx-spec §5.3.2). What the attachment supplies is the *ceiling*:
one `ExecutionInstallation.evaluation` profile, captured by value before
anything else is installed. An execution accepts one profile and refuses two,
and a run whose host states none has no evaluation at all — which `<Evaluate>`
says when it is written rather than at startup.

Each entry in that profile names a **component** rather than an operation.
Canonical capture answers with core's own ordinary definition for it, held to
the execution's lifetime, and this attachment hands the profile no operation at
all. An admitted `<File />` therefore performs the ordinary `<File>` through
contextual `API.Files` — which in a workflow run is the transaction-bound
provider `withWorkflowWorkspace` installed — so an admitted write is the same
durable effect an authored one is, published by the same effect transaction,
observed by the same middleware and decided by the same effective
`Permissions`. Its relative paths resolve against the run's own contextual
working directory, which is the Workspace root as narrowed by the run's own
`<Dir>`, `<Repository>` and `<Worktree>`, and never the directory the caller
invoked `xmd` from.

What keeps a fragment's permission bounded is therefore not which object
answered. It is the selection — which names, in which spelling, under which
identity a continuation is compared against — the live `Permissions` in force
where the element runs, and the run's own logical filesystem, which contains no
host path to name.

**Each occurrence owns its durable operation.** Canonical execution
authenticates the Evaluate invocation; a Context, contextual Api answer,
import wrapper or reused implementation cannot substitute another element's
identity or another run's storage. [Generated execution ownership](../../specs/executable-mdx-spec.md#invocation-form-dispatch)
owns the claimant and cross-attachment checks that keep two sites from replaying
one another's admission.

`<Evaluate>` is deliberately not a printing boundary: a refused or failed
observation stops the authored loop unless the document places a recovery
boundary around it, because returning a refusal as observation text would leave
the Agent reasoning from a read that never happened.

The host offers one selection, which canonical execution reads once before
public execution policy and resolves there. No prop, binding, registration,
generated name or later middleware result supplies or widens it. Protection
fixes the component, while contextual Files and Permissions still govern its
operations.

The [canonical protected tier](../../specs/executable-mdx-spec.md#532-evaluate-the-protected-evaluation-component)
owns import enforcement: middleware may observe, delegate or refuse the import,
but cannot replace Evaluate. Generated source resolves only through its closed
admission tables; naming `Evaluate` there is an unadmitted-component refusal.

#### Mutation-proposal admission

Mutation admission is the same boundary asked for the other class. The standard
Deno workflow run selects exactly three writing spellings: core's paired
`<File>`, the paired `<Dir>` the Git Plugin asks for — a host deciding that a
workflow run has one at all, while core supplies both the body and the identity
it runs under — and core's self-closing `<File.Delete>`. A host's own extensions
are names it answers for, and the selection offers no external-write and no
execution class at all.

The retained rows are the identity, in the canonical order the selection is
admitted in rather than in whatever order a host's object happened to enumerate.
A continuation compares them row by row
([§8.4, continuation](#a-continuation-is-held-to-the-selection-it-was-admitted-under)), so a run admitted
under a narrower selection is refused before any generated effect rather than
resumed under the wider one. A read-only admission never reached the writing
spellings and is unaffected by a change to them.

An admitted mutation runs as the ordinary component it is. A paired `<File>` and
a paired `<Dir>` and a self-closing `<File.Delete>` each cross `API.Files`, which
under a workflow run is the transaction-bound provider, so each mutation, its
published logical root and its filtered journal result commit in the run's one
effect transaction (§10.1). A generated directory creation is the same
`workspace_file` effect an authored `<Dir>` publishes, and a generated deletion
is the same effect an authored deletion publishes, carrying
`{ kind: "deleted" }`. Generated source receives no special mutation API, and
the evaluator adds none: it owns admission, and the component's own contract
owns atomicity, failure and cancellation.

Selecting `allow={["write"]}` therefore intentionally authorizes persistent,
recursive directory creation by the admitted `<Dir>`. A continuation whose
retained rows hold another identity, spelling or effect behind that name refuses
before any generated component executes; the write ceiling is not silently
broadened.

Because the whole fragment is decided inside the admission before its first
effect, a fragment mixing an admitted write with anything unadmitted — a later
sibling, a nested child, or the same name in the other form — performs no write
at all.

The writing spellings are permission, not prompting guidance. Generated source cannot
grant itself Push, PullRequest, an issue upsert, a repository, a process, an
eval or exec block, a native command, a credential or an arbitrary network write
merely by naming a component; the table excludes local Git even though those
effects are also Workspace-local. Trusted reusable Markdown components may be
admitted explicitly; generated XMD admits none of them.

**Approval is authored, and it is ordinary.** `<Evaluate>` neither prompts nor
approves. A workflow that requires approval reaches a branch, an elicitation, a
checkpoint or a suspension before the write-enabled element; if that branch is
not taken the element is never expanded, so no admission and no mutation exist.
A user authorization already given for a converged plan is sufficient
authorization for the changes that plan produces — this contract does not
require a second approval of the literal fragment, and a workflow wanting one
places its own gate immediately before the element.

Workflow-bundled Markdown component admission is unbuilt. Directory
registration is not among them: §8.1 is the contract, and a workflow Agent is
given no directory to register.

A final proposal is the retained response of its Prompt and nothing more. It is
returned as source data; the Prompt executes none of it, and a proposal that
describes a mutation describes one nobody has made until an authored element
admits it. Any later execution of those mutations crosses the mutation-proposal
admission above rather than an Agent channel, and there is no writable Agent
channel for it to cross instead.

### 8.5 Agent session continuity

Claude's retained adapter confirms its exact SDK Query's backend conversation
from the successful SessionStart lifecycle response before another prompt.
This provisional confirmation remains private until backend acceptance and the
asserting provider save; mapping commit still precedes first-turn disclosure.
Native allocation provenance remains separate. Completed replay performs none
of this live work.

The filtered workflow journal and the provider-owned Agent session are separate
retained assets. The journal preserves observable prompts, responses, tool
events and outcomes for replay and training. It does not claim to reconstruct
provider-internal summaries, hidden context or tool state.

**Identity is the engine's.** Within one run a logical Agent session is
identified by the engine-derived Agent/Session expansion identity. The
authored `<Session name>` is descriptive: two sibling
`<Session name="review">` elements are two sessions, even if a handler gives
them the same display name. [Agent session ownership](../../specs/executable-mdx-spec.md#invocation-form-dispatch)
owns authenticated placement and provider routing. The public `Agent.session()`
chain may change the name; it cannot choose the durable identity.

The provider and the resolved agent command are stored beside that identity as
compatibility attributes. Changing either refuses reattachment rather than
selecting or creating a second mapping. A working directory and any provider
provider session key are not identity at all.

**The account is the run's, and only the run's.** The workflow Agent profile
states both ordinary-run native capability sets empty — no native-launch
advertisement and no client-native ACP attachment advertisement — rather than
inheriting the provider package's by omission. It supplies no machine session
coordinator and no construction-route store, and consults none of their
namespace. `xmd run` owns a machine-wide account of who owns a session and how
it was constructed; a workflow session is named by the row below instead, and
an agent served here is served over ACP alone. Composing the two is a separate
design.

The workflow host separately selects its installed Claude or Codex launcher and
supplies its path only through the retained adapter child's transient
environment. This selection grants no native-session capability and performs
no executable-build admission.

Workflow sessions use the current selected executable and the provider's
positive confirmation of their retained native identity. They follow the same
quiet-continuation policy as ordinary and held sessions: a missing or
differing assertion refuses before settings or a prompt and creates no
substitute. The workflow profile supplies no diagnostic observer, machine
coordinator or construction-route store, and both native capability sets
remain empty. The run mapping and provider assertion retain their existing
authority. No diagnostic baseline or journal field is added. Partial replay
attaches lazily, and completed replay performs no selection, observation or
live work.

**The mapping lives in the run.** Its database row commits in the run's
transaction and is part of the initial schema. Provider session stores and empty
working directories beside the run are disposable attachment state, not retained
workflow identity.

**First-turn publication follows the mapping commit.** Placement is inert:
`<Session>` contacts no backend, creates no provider session and writes no row.
A strong-declared adapter supplies explicit first-turn acceptance and an
asserting provider save before the mapping commits. Standard ACP creation saves
its ordinary record and supplies the ACP loading target. Prefer
`acpx.agentSessionId` when native identity is asserted; otherwise retain
`acpx.acpSessionId`. Both commit one tagged assertion before first-turn output.
A pending strong record asserts nothing; the next attempt creates rather than
resumes. An ACP loading target grants no native handoff or backend-acceptance
proof. A later assertion of a different kind refuses rather than changing the
mapping's kind. [Agent session ownership](#85-agent-session-continuity)
owns the acceptance, assertion and publication ordering.

An ordinary mapping can commit before its first prompt. If the process stops in
that window and loading later returns `-32603` for the still-unused record, ACPX
may recreate it under a different ACP id. A later attachment refuses that
differing assertion; it does not rewrite the mapping or infer continuity.

Partial replay attaches lazily. Completed Prompts restore without contacting the
provider, and full replay never attaches one. Before a later live Prompt, the
host resolves the same identity under a new empty working directory:

- no mapping and no assertion means nothing was ever established, and a session
  may be created;
- no mapping and exactly one canonical assertion is the pre-commit window — an
  attempt interrupted between the provider asserting and this run recording it —
  and reconciles to that identity;
- a mapping whose identity, compatibility attributes and policy fingerprint
  agree, and whose assertion the provider still makes with the same kind and
  value, reattaches;
- a missing assertion, an assertion of a different kind or value, a changed
  provider, agent or policy, and more than one assertion are each one explicit
  refusal.

No refusal starts a replacement session, and none injects a transcript while
claiming conversation continuity.

Deleting a run removes its retained storage — the mapping with it, because the
mapping is in it — and its provider-session directory, under the executor lock,
and reports exactly the categories that went. A refused deletion removes neither.

**A sealed artifact may carry detached portability evidence about these
sessions.** Its format classifies every logical Agent session that contributed a
retained Prompt as portable — with ordered provider checkpoint tokens and an
opaque Agent session bundle — or as explicitly unavailable, under
[the XMD artifact specification](xmd-artifact-spec.md) §2.5. That evidence is detached: it is retained
bytes about a conversation, never a live provider session, never control over
the host that issued a token, and it changes nothing above. The mapping, the
canonical assertion, reattachment, replay and the disposable session directory
are exactly as described. Nothing in the run captures a bundle or acquires a
capture capability, and the built exporter emits an artifact carrying no such
evidence.

### 8.6 Prompt checkpoints

The mapping above says which conversation a run is having. A **checkpoint** says
where in that conversation one Prompt landed: the identity the provider gave the
turn it had just completed. The two together are what would let something later
continue from an exact point rather than from whatever that session last said.

**The provider names the turn, and nothing else does.** The identity arrives on
the ACP `PromptResponse._meta` of that exact response, under the adapter's own
namespace, and is carried through unchanged. It is opaque: it is compared, never
interpreted, and never reconstructed from anything else. Repeated transcript
text is repeated text, another Prompt's token is another turn, a provider's
current head is a later point in the conversation, and Prompt sequence or
journal order is position rather than identity. A Prompt this run cannot name is
left unnamed, and a gap stays a gap.

Only a successfully completed turn carries one. A cancelled turn, a failed turn,
a turn whose stop reason this host treats as a failure, and a turn the host
itself refused each describe no point to continue from, however the adapter
labelled them. Metadata that is missing, unreadable, or claimed by two adapters
at once supplies no checkpoint and changes nothing else about the completion.

**A checkpoint commits with the Prompt it describes.** The Prompt runs first and
outside any transaction; a transaction opens only to publish it. That
transaction appends the ordinary `agent_prompt` event, names the exact event
that append produced, retains the checkpoint against it and the run's own
retained session key, and commits. Both halves survive or neither does: an
association that outlived a Prompt that was never journaled would name a turn
the run has no record of, and a Prompt whose association was lost would become
one this run cannot continue from without saying so.

The retained session key is the run's own, supplied by the request that made
the session. It is never recovered from the spelling of the provider's own
key: those are two namespaces that happen to share a prefix.

**Order comes from the journal.** A checkpoint names an event, that event has a
journal sequence, and joining the two orders them. There is no second positional
field to disagree with the journal.

**The table is acquired, not inherited.** A database written before checkpoints
existed is still exactly the run it was, so its absence means zero
associations. Read-only status, history and replay treat an absent table as zero
associations and leave the file exactly as they found it. The table appears the
first time a run has something to put in it, created inside the same transaction
that appends that Prompt and its association; if that transaction rolls back,
the table goes with it. No migration scans a run's existing Prompts, and nothing
synthesizes an association for one.

**Codex and Claude are overridden, and nothing else is.** A checkpoint can only
come from the adapter, and no published Codex or Claude release reports one. So
a workflow run executes the snapshots this build carries for those two providers
— each packed from an exact patched upstream commit by that project's own build
— rather than the adapter `npx` would resolve. That is an override on top of the
ordinary agent registry, not a replacement for it. Every other agent resolves to
the same command, and retains the same compatibility identity, as it did before
any adapter was carried: a run may use one, it completes normally, and a session
it retained under an earlier version stays the session it was.

The override is qualified rather than best-effort. For Codex and Claude the
snapshot is verified against its recorded digest and materialized before the
first Prompt, and every failure refuses the agent: falling back to the published
adapter would complete every Prompt, retain nothing, and say nothing about why.
Nothing is materialized for an agent this host carries no snapshot for, and
nothing at all for a document that opens no `<Session>`. This is temporary and
carried with its own exit gate; the retention contract above does not change
when a provider returns to a published release.

**An agent that names no turn is not a failed Prompt.** A run whose agent
reports no checkpoint — because this build overrides nothing for it, or because
the metadata was missing or unreadable — completes exactly as it always did. The
`agent_prompt` event is journaled, the Prompt result is retained and replays
from it, and the run simply holds zero associations. Only the association is
absent; nothing about the completion is.

**Nothing presents a checkpoint.** It is a way back into somebody's conversation,
and neither the human nor the JSON form of `Status`, `List` or `History` carries
its kind or its value. The rendered Prompt output, the serialized `agent_prompt`
result and the journal record are unchanged: what a run retains here is beside
them, not in them.

Replay reaches none of this. A completed or partial replay answers from the
stored Prompt result alone — it contacts no provider, opens no publication
transaction and associates nothing — and a Prompt replayed from a run that
retained no checkpoint remains unassociated.

## 9. Replay and continuation

A reached marked question on partial continuation obtains fresh missing input from the foreground responder. Recorded public fields stay fixed and completed commands stay completed. Missing live input refuses immediately without a pending secret delivery. Completed roots attach no operational responder and ask nothing.

When a saved provider session fails to reattach before a Prompt is sent, the
workflow reports that failure and preserves the run's provider identity. It
offers no per-Prompt Retry control and performs no automatic resend or
replacement. `<Workflow.Resume>` continues only a run whose retained state
permits continuation; the Session failure message does not promise that a
failed workflow Prompt can be replayed. The one exception is ACP's bounded
first-Prompt preparation recovery (specs/acp-client-spec.md §Creation): before
any identity is asserted and before the prompt reaches a transport, a lost
provisional owner may be prepared fresh once, under the same run ownership,
queue, role instructions, tool controls and environment. It replaces no saved
conversation and resends nothing, and the logical Prompt publishes once, with
any recovery observation inside that same Prompt append.

Everything in this section is workflow-only. An ordinary `xmd run` has no
WorkflowRun, no retained history and nothing to replay: its repository
operations are performed once per execution, and a second run is a second
question rather than a continuation of the first.

Replay rehydrates the Effection tree. Ephemeral structure executes again;
durable observations and mutations restore.

**Permission is a question about work that is about to happen.** It is asked
inside the live performer, as its first step, so a completed effect restores
what it recorded without asking current policy and without entering the
performer that would ask. Only new work meets the policy in force now. A check
placed around the effect instead would re-decide an operation that has already
been published: a run continued under a narrower policy would contradict its own
journal, and one continued under a wider policy would ask for permission it no
longer needs. A denial of new work is an ordinary live outcome — the sanitized
`permission-denied` refusal, published like any other, changing no target and
capturing the root the run already had.

| Construct | Partial replay behavior |
| --- | --- |
| implicit Workspace | reattach the same run-owned Workspace |
| bundled component import | restore the retained `{ kind: "workflow", path, sourceHash, content }` selection and reconstruct the component from that exact source, resolving no name and reading no file |
| lexical Repository/Worktree | reinstall contextual cwd and live facade |
| Dir directory ensure | restore the recorded `workspace_file` success and retained root without creating again, then reinstall the contextual cwd |
| Agent provider/session | attach lazily before the first live Agent operation |
| Repository base/default resolution | restore pinned result |
| Repository/Worktree creation | restore the retained creation record, then reattach and verify the retained Git state without recloning |
| File read | restore historical content |
| File write/delete | restore completion without mutating again; a deletion whose effect was never published is performed once by the continuation, against the retained frontier |
| Glob | restore historical path set |
| generated XMD | restore the retained admission — every selected row exact, and nothing about the run's own frontier compared — then offer each nested generated effect inline in authored order: a completed read or mutation restores without another live execution or root publication, an uncommitted one is performed once by the continuation, and the sequence continues to later parent effects and any durable wait |
| Prompt/Sample | restore response |
| suspension request | restore its filtered request; with no input, settle the new execution `suspended` and release the executor lock again |
| suspension answer | restore the delivered value without reaching the live controller and without consuming retained delivery state again |
| Git.Add/Switch/Commit | restore transactional result |
| PullRequest read | restore the retained complete normalized record without provider or authentication access, then select and page that record |
| Git.Push/paired PullRequest | restore the retained reconciliation record — including a Push's attested `ancestor` pre-state, which is a fact this run established when it published and never proves again — or observe the Git host again under the same external identity and adopt only a proven compatible completion |
| Issue read | restore the retained `IssueDetails` without reaching `IssueApi` at all, and therefore without network access |
| Issue upsert | restore the retained `IssueReference` without reaching `IssueApi` at all, or call it again under the same idempotency key, which is what lets a provider recognize an issue an interrupted attempt already filed |

Reads restore historical values even when current frontier state differs.
Replay never uses a guard such as current file existence to infer whether an
earlier effect completed.

Reattaching a Repository or Worktree is ephemeral and happens on every partial
execution: it rebuilds the live checkout from the Workspace root the journal
selected and verifies that what is there is the checkout the record names.
Readable is not enough — a valid checkout of an unrelated repository is
perfectly readable — so the creation identity the record claims is read back out
of the checkout itself: the locator it was cloned from, the algorithm it names
objects with, and the presence of the commit it was created at. A Worktree
additionally proves that its checkout is a worktree of the retained Repository
it belongs to, rather than a repository of its own standing in its place.

What attachment deliberately does not require is that HEAD or the current branch
equal creation state. Those move, transactionally, when a Git effect moves them;
creation identity does not. Missing, damaged or conflicting retained state is a fatal
stale-input condition: children and later siblings do not begin, `<PrintErrors>`
cannot print it, and nothing is recloned or repaired.

Before replay, a run authenticates its retained component bundle under the
executor lock, before beginning a document-execution record, attaching a
Workspace or appending anything.

A run authenticates it from its own retained source BLOBs. Every retained length
and content hash is recomputed from the bytes the run holds, and so is the bundle
hash over the resulting manifest and mapping. Nothing is read from a repository,
from the file the run was started from, or from the files its components were
read beside — all three may have been edited, moved or deleted, and none of them
is what the run is a run of. Missing content and content that no longer
describes itself are distinct refusals, and neither falls back to any other
source.

The obtained bundle then holds the retained history to itself — a
recorded import naming a component the bundle does not declare, or holding a
different path, hash or source, appends nothing and invokes nothing.

A completed root result returns without expanding the document or attaching
Workspace, Agent or external providers. It still authenticates the retained
bundle and applies admission, so retained output is accepted only for this run's
history.

A partial replay that reaches a completed Git-host effect may still reconstruct
what that effect needed locally — a Push rebuilds its checkout from the Workspace
in order to name the request it is asking about — and then hands back the
retained record without selecting a provider, contacting the host or appending
anything. The object-source attachment such a reconstruction produces is never
durable and never reaches routing middleware.

**Which moment such a reconstruction reads.** A Push names its request from the
checkout — the branch it is on, and the commit that branch holds — and that is a
question about the moment it ran. A run publishes one branch repeatedly, so by
the time it is resumed the Workspace has moved on, and reconstructing an earlier
Push from the frontier would ask the journal about a request that position never
made. The root each completed Push is reconstructed from is therefore the one
its own journal event was appended against, which is the retained association
the run made when it wrote that event. Nothing else stands in for it: the
current pointer and the branch name describe where the run got to, and the
retained Push payload would be answering for itself.

Reading that root is a read of history, not a return to it. The historical root
is materialized, the checkout family is exported from it, and everything the
materialization wrote is discarded on every path out — success, failure and
cancellation alike. The current root, the retained roots, the retained metadata
and the journal are exactly what they were, no root is published, and the run's
frontier stays where the run left it. What leaves is the exported host tree the
reconstruction reads its branch and commit from.

A position with no retained successful Push is a live attempt and names its
request from the current root, as it always did. The root selected here decides
only what question is asked: the request it produces still has to be the one the
retained position asked, so a reconstruction that named the wrong moment refuses
the replay rather than answering it, and it can authorize no Git-host work. Nothing about an advance is
decided a second time: the ancestry a live attempt proved is retained as the
relation in its pre-state, so a restored Push builds no control repository,
observes no destination and asks no ancestry question — which it could not
answer anyway against a remote that has since moved or gone. A live continuation
of an *unrecorded* Push proves ancestry again, because it must observe the
destination again in any case.

A suspended root has no Close and is partial history. Resume reconstructs only
the ephemeral structure reached on the path back to the request. Earlier
durable effects, including the request publication, restore without contacting
their providers. If input is still absent, no request or answer event is added;
the new document execution tears down and retains `suspended` again.

## 10. Effect transactions

The default live coordinator supplies no generic durable-validation hook.
Validation owned by a caller or provider happens before it constructs the
durable effect.

### 10.1 Workspace-local effects

The workflow provider records ordinary file reads as workspace effects.
It refuses `readTextFile` requests carrying a transform before
reading or recording a workspace file effect. Project search checks that
capability before enumeration, even in an empty workspace.


One local expansion produces one effect and one SQLite transaction:

```text
BEGIN
  apply local mutation
  publish logical Workspace root
  append filtered journal result
COMMIT
```

A crash commits all three or none. Nothing runs after a killed host dies — no
cleanup, no commit, no rollback — so the operating system closes its connection
and releases its locks, and the next connection recovers the database to the
last committed state, exposing neither the mutation, the root, the pointer
change nor the result. Another connection never sees them while that
transaction is uncommitted either. Nested child effects finish before the
parent's effect transaction begins. Direct filesystem operations and
declarative Git operations use this boundary, and so does a mutation an
admitted generated fragment performs (§8.4) — it is the same component crossing
the same provider, with no second path of the evaluator's own.

**Document directory ensure** is one of them. `<Dir>` resolves its path in the
logical Workspace filesystem and publishes one `workspace_file` effect, named
by the expansion, the directory operation and the resolved logical target. A
relative path resolves from the enclosing logical cwd; an absolute path keeps
its established logical-root meaning. The provider recursively creates a
missing target and succeeds unchanged for an existing directory, preserving all
of its contents. A file or any other non-directory at the target or along the
route is a documented refusal before `<Dir>` installs the cwd or begins content.

The ensure runs in a mutation savepoint. On success, the mutation and the
resulting Workspace root commit with the sanitized successful outcome; only
then does `<Dir>` install that directory as cwd for its content. A documented
refusal rolls back the savepoint and publishes its sanitized refusal against the
unchanged root. An infrastructure failure or cancellation before commit rolls
the outer transaction back and publishes neither outcome nor root. No retained
record contains a host path, platform code, raw platform message or cause.

A completed replay restores the recorded success and retained resulting root
without attempting creation again. Once committed, creation is not owned by the
cwd scope: later content failure or cancellation restores the enclosing cwd but
does not remove the directory. `<Dir>` neither reads nor changes the Repository
selection in scope.

**Document patching** uses an ordinary Workspace text read and, after all hunks
match, one ordinary Workspace write. The write compares the retained read
text with the current file inside its effect transaction before replacement.
The provider preserves the UTF-8 byte order mark when its text read omits that
mark. An acknowledged write restores its recorded outcome.

**Document copy** uses one `workspace_file` effect whose name binds the
expansion, the copy operation, and the ordered pair of resolved logical paths.
The live performer checks source read and destination write permission before
filesystem lookup. It reads the regular source as bytes and uses the logical
filesystem's exclusive writer to require an existing parent and a vacant
final entry. The writer uses the same parent inode for classification and
insertion and creates an independent file.

A completed copy retains exactly `{ kind: "copied" }`. An ordinary refusal
retains `{ kind: "refused", phase, reason }`. Mutation, resulting root and
filtered result use the transaction described above. Replay restores a
published outcome before current permission or filesystem access. A copy
without a published outcome runs against the retained frontier.

**Document deletion** is one of them. `<File.Delete>` (executable-mdx-spec
§6.13.1) removes one file from the run's Workspace, resolving its path inside
the logical filesystem so no host path is ever produced. One regular file or one
final logical symlink goes — the link rather than what it names — a path that
already names nothing is a successful no-op, and every directory is refused
before anything is attempted, including an empty one the pinned filesystem would
otherwise remove. It renders nothing and returns nothing.

Each deletion is one `workspace_file` effect, named by the expansion, the
operation and the resolved logical target, and its retained outcome is exactly
`{ kind: "deleted" }` — including the no-op. A deletion an admitted generated
fragment performs is that same effect: the standard selection offers the
ordinary component (§8.4), so there is one account of the removal and the
evaluator adds nothing beside it. That is provider-facing protocol
data rather than a value a document can read. A refusal retains the same
`{ kind: "refused", phase, reason }` form every other file effect uses.

The removal, the root that results — which is the root it started from when
nothing changed — and the filtered result publish together. A documented refusal
rolls its mutation savepoint back and publishes the failed effect against the
unchanged root; an infrastructure failure or a cancellation between the removal
and the commit rolls the outer transaction back and publishes no completion at
all, leaving the file, the current root and the effect history the ones the run
had. The removal is the operation's only commit point, and nothing is acquired
for it to release.

This is deletion *inside* a run. Removing the run itself is
`<Workflow.Delete>` (§12), which no document inside a run can reach.

### 10.2 Git-host effects

The shared request, observation and decision rules are
[Git §7](../../specs/git-spec.md#7-git-host-reconciliation). What follows is the durable
envelope a workflow run puts around them.

Prompt, Push and pull request cannot place provider-owned state in SQLite. Each
derives one stable effect identity from run and expansion, performs or observes
the provider operation and commits one local result transaction.

The two Git-host mutations — Push and pull-request upsert — share one
reconciliation of that boundary. `reconcileGitHostEffect(request)` is the state
machine each runs through, so a new Git-host effect kind supplies a request and
a provider rather than a replay policy of its own. Prompt is not one of them: it
derives identity the same way and commits its result the same way, but it
reaches the Agent provider under §8's own contract and is unchanged by what
follows. Issue creation is not one of them either: it reuses these mechanics
inside its own boundary, for the reason §10.3 gives.

**The request.** Identity is the run ID and the expansion ID, derived by the
shared operation. Neither the document nor the provider supplies either member.
The effect supplies a non-empty `kind`, JSON `inputs` and a JSON `naturalKey` —
what the provider looks the effect up by when no local result exists.
Credentials are not inputs and stay inside the provider. The durable operation
is journaled under the type `git_host_effect` and named by a SHA-256 fingerprint
of the complete detached request, so a changed kind, input or natural key
diverges rather than consuming the result retained at the same journal position.
There is no schema change, migration or compatibility reader: the filtered Yield
is the local record.

A conflict, an ambiguity or an unavailability so accepted is the effect's
recorded failure. Everything else that can raise on the way — routing
middleware, the provider handler, the provider's own body, an unsupported effect
kind — is the boundary failing: it publishes nothing, activates the run's
fail-stop fence, and is reported as one fixed cause-free failure that repeats no
message, payload, cause or stack from whatever raised it. Which of the two a
raised failure is, is decided by the attempt's own record of what it authored,
by object identity, never by a name or a class received from replaceable code —
otherwise a routing handler could raise a conflict and retire the effect as
conflicted without a Git host ever being asked. Fail-stop rather than a bare
refusal, because a live operation that appended nothing would leave the next one
to append at its journal position. A malformed value actually submitted to the
terminal remains the distinct local protocol failure, which likewise publishes
nothing.

An attachment is authenticated against the retained identity it belongs to
before it exists — the observed Repository record is compared with the retained
row member for member, every retained row is held to the identity naming it, and
the exported checkout is proven to be the one that record claims. What it grants
access to is authenticated too, and separately: the local state behind an
attachment can name further state, so the graph a provider could traverse through
it is proven contained before the attachment is first used. That proof is the
live provider's first act and happens on no other path — a completed replay
reaches no provider, so it derives and parses its retained record without
performing it. A graph that leaves what the run authenticated is a boundary
failure like any other: it publishes no outcome, exposes no authored path, and
activates fail-stop.

**No transaction spans the Workspace and the host.** The Workspace transaction a
Git-host effect opens is read-only and is closed before the host is observed, so
a network round trip never holds the run's database. Nothing is claimed across
the two: the local record commits on its own, and reconciliation — not a
distributed transaction — is what makes an interrupted attempt reach the host
once.

**The journal.** Every description and result crosses the existing
pre-persistence secret filter. There is no side journal, table, raw provider
log, payload cache or alternate persistence route, and no schema change: the
filtered Yield is the local record.

### 10.3 Issue effects

The authored element, routing and GitHub adapter are
[Git §8](../../specs/git-spec.md#8-issues). What follows is the durable envelope a workflow
run puts around them, and the ceiling `XMD_WORKFLOW_GITHUB_ISSUES` states.

Deferral classification, typed approval, PullRequest provenance, rationale,
dependency impact and intended timing are workflow policy. A workflow expresses
them through ordinary document structure or `IssueApi` middleware before it
delegates the generic request. The primitive neither classifies a finding nor
publishes an approval suspension.

**The workflow ceiling.** The trusted host installs an adapter-private target ceiling
beside provider credentials. A provider that has matched a request admits its
canonical URL and discriminator against that ceiling *before* it opens a
connection. A tracker and any nearer middleware select and narrow within it and
can never widen it. A target outside the ceiling fails locally, sends nothing,
and produces no durable Issue outcome. This is what keeps a replaceable context
from being a grant.

**The envelope.** Both forms are durable, under one effect type, `issue_effect`,
whose record carries an operation discriminator so that the two are never
confused for one another. A read and an upsert at one position are different
questions, and a name that could be either would let a read consume an upsert's
retained result.

The envelope guarantees that the call happens at most once per position, that a
replay returns the retained result without reaching `IssueApi` at all — and
therefore without any network access — and that a changed request diverges
rather than consuming another request's result. The complete request
fingerprint, which is what the durable operation is named by, covers the
operation, the run, the expansion, the canonical URL, the discriminator and,
for an upsert, the title, the description, the normalized tags and the assignee.

**Only an upsert has an idempotency key.** A read changes nothing, so there is
nothing for it to perform twice and no mark for a provider to carry. An upsert
derives its key from the operation, the canonical target and the run's own
effect identity — the run and the expansion — which the engine derives from the
host-established run and its own expansion. Neither the document, the tracker,
middleware nor a provider supplies any member. Title is never identity.

**The journal.** The filtered `issue_effect` record retains the operation, the
normalized request a document made, and the normalized public result. It retains
no credential, provider payload, provider-specific endpoint, provider-owned
identity, origin marker or host-local path. The mark a provider writes lives on
the service, and the key it is derived from lives in the run; retaining the mark
as well would put a run's internal identity into the document that asked the
question.

### 10.4 Worker Shell

Worker Shell means Cloudflare's Workspace Shell capability implemented by
`just-bash`, Cloudflare's Workspace filesystem adapter and a Deno Worker
availability boundary. It is neither native Bash nor native process execution.

Worker Shell belongs to the first production capability set. One invocation
owns one effect identity, one immediate SQLite transaction and one
`shell_mutations` savepoint. DOFS operations use nested savepoints inside that
caller-owned transaction.

Successful zero-status execution releases `shell_mutations`, appends the
already-filtered successful result and commits. Nonzero exit, interpreter
error, timeout, cancellation or Worker termination rolls back
`shell_mutations`, appends one failed result in the same outer transaction and
commits. A host crash rolls back the still-open transaction and leaves neither
published filesystem mutations nor a result event.

Every filesystem request carries the effect ID and a per-invocation token. The
host refuses missing, foreign, cancelled, completed and stale or late requests.
Cancellation forcefully terminates a CPU-bound interpreter before publishing
the failed result; graceful shutdown that cannot regain control is
insufficient.

The capability exposes no host PATH, native execution or host filesystem.
Network is denied unless explicitly authorized. A committed result restores
without starting a Worker; an effect interrupted before commit executes again
against its pre-effect Workspace root.

## 11. History forks

Normal resume always uses the same immutable definition, normalized props,
journal and current Workspace frontier. Intentional definition changes create a
new run:

```md
<Workflow.Fork
  from="release-42"
  at="E17"
  id="release-42-corrected"
  definition="flows/release.md"
  props={{ release: { channel: "stable" } }}
/>
```

`from` and `at` select an inherited journal prefix and Workspace root.
`definition` supplies the new immutable definition. Forking from a sealed
artifact is specified in [the XMD artifact
specification](xmd-artifact-spec.md) and is not built.

The new run inherits the source's retained normalized props by default. Explicit
`props` add or override values, property by property,
and the merged result is validated against the candidate definition before
anything is created — a property the source retained and the candidate does not
declare is refused here rather than reported later as divergence. Those merged
props are what the preflight replays under, what the fork is admitted with, what
the run retains, and one of the terms a reused fork ID is compared on.

Fork generates a new run ID unless `id` is supplied, executes the new run in
the foreground and reports its outcome as §3.7 states.

### 11.1 What a fork retains

A fork is a new immutable WorkflowRun identity. It holds a new run ID, the
supplied definition entire — its complete component bundle, its manifest and its
retained bytes — the merged normalized props, its lineage, and a journal made of two records it writes for itself followed by
everything it inherited.

The two records are its own `workflow_run` and its own root import. The first is
what its journal is held to: a history carrying two run records describes two
runs, so the source's stays behind as lineage. The second holds the document's
own text, and replay restores the document from it — a fork that inherited the
source's root import would run the source's definition whatever document the
caller named.

Everything after them travels unchanged. An inherited event keeps its public
event ID, its filtered result, its authored source position and its Workspace
root reference, and carries the source run and source event it came from. Events
appended after the checkpoint are the fork's own and receive fork event IDs.
During compatibility replay and live execution `getWorkflowRun()` observes the
fork identity, never the source's.

The fork owns retention of what it inherited. The Workspace roots the prefix
names and the selected checkpoint root are copied into the fork's own storage,
so deleting the source after admission leaves the fork's history readable and
its roots loadable.

When the source is an XMD artifact, lineage additionally retains the XMD
artifact identity. The new run copies every retained record and byte it needs;
it never attaches the artifact as writable storage or depends on its path after
admission. An embedded candidate definition is copied into the new run's
retained definition state for the same reason.

The artifact remains byte-identical before, during and after the fork.

### 11.2 What compatibility means

Any definition or prop change that alters expansion before the checkpoint causes
divergence. A durable effect's identity is its type and its name, and an
authored effect's name carries where it was written — so a candidate is
compatible through the checkpoint only when the elements before it are written
at the same path and the same offsets. In practice that is the same document,
edited after the checkpoint.

Compatibility is decided before any storage the host would recognize as the new
run exists. The candidate replays the inherited prefix against a staged copy of
the fork — the whole run, assembled where nothing discovers it, so a document
resolves its paths through the Workspace the fork will actually have. The replay
ends at the checkpoint: a guard stops it on the last inherited event, before the
stored result is handed back, so the first effect after the checkpoint is never
entered, no host service is reached and nothing is appended. A candidate that
diverges, that finishes before consuming the prefix, or that goes live inside it
is refused, and the refusal names the inherited event where the disagreement
began.

### 11.3 Reading the source, and admitting the fork

Fork admission reads an immutable committed source snapshot ending at the
selected event. It does not acquire the source executor lock and never writes
the source run. Concurrent source appends after the selected checkpoint do not
alter the admitted prefix or root.

The fork's candidate is established exactly as a `Start`'s is: its own document
reference, its own bytes, its own logical entrypoint and its own bundle. The
fork is therefore a run of what that file said, and its retained source is
independent of the source run's — deleting the source run, the candidate's file
or the repository either sat in changes nothing about what the fork replays.
Staging assembles the same candidate under the same rules, so a compatibility
replay runs the bytes the fork will retain rather than anything still on disk.

Before recognizable new-run storage exists, the source, the checkpoint, the
selected root, the candidate definition, the component bundle, the normalized
props, forkability and compatibility replay are all validated. Missing, corrupt,
unsupported or divergent input fails with no new run and no live effects.

After preflight succeeds, only the new run's executor lock is acquired. One
atomic durable commit records the fork run, its lineage, the inherited prefix
with its provenance, the copied Workspace roots, the selected current root and
the first document execution. Failure before that commit leaves no fork. Failure
or death after it leaves a valid fork under ordinary lifecycle and recovery
rules. Live document execution begins only after that commit.

Reusing a caller-selected fork ID is compatible only when the source run, the
checkpoint, the definition including its component bundle, and the normalized
props all agree. A request differing in any one of them
is refused before anything is written, and the refusal names the term that
differs rather than collapsing them into one cause.

### 11.4 What a fork never rewinds

Each completed journal event references the current copy-on-write logical
Workspace root. Nonmutating events reuse the previous root. Only committed
events are selectable checkpoints, and the run's own canonical outcome is not
one: a prefix that contains it leaves nothing to continue.

Fork never rewinds external systems, and it never repeats one either. What
decides an external effect is what the history holds about it.

A recorded wait needs nothing outside the run. A completed `<Sleep>`
(executable-mdx-spec §6.24) is retained as a `sleep` event and holds no timer, so
a fork at or after it restores the record and does not wait again, whatever valid
duration the fork's props now supply. An invalid duration still fails before the
record is reached, so preflight refuses that fork as divergent at the wait. A
wait that never committed left no event to select, and a fork that reaches its
position waits live.

A completed Git-host reconciliation record carries the pre-state, the
observations, the decision and the result, and replays without installing or
contacting a provider. A fork inherits it: the remote was mutated once, by the
source, exactly as the record says, and consuming the record asks nobody
anything. The record keeps the identity it was written under — a fork does not
rewrite an inherited event as its own — so the effect at that position is named
by the identity the record holds, while every live attempt is named by the run
performing it. That is what keeps the fork definitive for what it does next
without making it the author of what it inherited.

That identity is established once, when the engine admits the run's retained
snapshot, and published beside the run itself — where every physical copy of the
workflow package reads it. A second copy loaded from disk reconciles through the
same operation name, and a fork whose Git-host history replayed for one copy and
diverged for another would accept different history depending on which module
object asked.

What makes an answer safe is not where it came from but what happens to a wrong
one, and what authorizes live execution is not that answer at all. A run that walked away
from retained history it never consumed performs no Git-host effect at all: it
asks the Git host nothing and appends nothing. The engine's own account of the
coroutine decides that, and it holds for every operation after the one that
diverged rather than only at that one — so removing, replacing or forging the
transported identities cannot buy a live effect. It can only make the effect
replay correctly or refuse. On replay the record consumed is
additionally held to the request being made, so an identity that is not that
record's own is a refusal too.

It belongs to the exact retained event it came from, at the position that event
occupies. One element may ask for more than one Git-host effect, so the records
are offered in order: a call may take only the next one not yet taken, and only
when that record asks exactly what the call asks. Anything else leaves the
inherited prefix behind for good.

Falling through to live is final in the same way. A request named by a retained
record that reaches live execution — a mismatch earlier in the history, and a
divergence policy that chose to run live, are enough — performs nothing. It asks
the Git host nothing, appends nothing, and fails, because the run that may
perform it is the one this journal belongs to. An inherited identity therefore
never reaches an observation, a performance or an appended event.

A Git-host event that settled into no such record is the other case. The run
stopped without establishing what happened at the remote, so continuing across
it would mean asking a provider the question the source could not answer, and
the checkpoint is not forkable.

Agent conversation state is present only when the provider can fork or
checkpoint that exact session at the selected event. No supported provider can,
so a checkpoint at or after an Agent turn is not forkable; XMD never substitutes
a new session or transcript.

## 12. Retention, deletion and training

Every run status is retained by default. The local host has no automatic
expiration. A deployment may impose an external storage- or age-based policy.
Lexical scope cleanup releases live attachments but does not delete run-owned
state.

```md
<Workflow.Delete id="release-42" />
```

This is run deletion, not document deletion: `<File.Delete>` (§10.1) removes one
file from a run's Workspace and is the only deletion a document can express.

Delete targets one authorized run ID, accepts no wildcard and prompts for no
additional confirmation. It first acquires the executor lock. A live workflow
executor is refused; every status without one may be deleted, including a stale
`running` record after acquiring the executor lock proves staleness. Delete
removes the local database and run-owned retained provider-session records, and
reports those categories. An empty advisory-lock sidecar may remain because it
is host arrangement rather than retained run state. An absent run is an error rather
than idempotent success. A host pruning operation may select explicit statuses
and ages. Documents cannot delete workflow runs.

Deleting a run closes its cached connection before recognizing it. Recognition
therefore never waits for a connection only deletion itself would close.

Deletion does not undo pushes, pull requests or other remote effects. Forks and
retained runs keep the Workspace roots they reference; garbage collection may
remove an unreferenced historical root only after those references disappear.
An exported XMD artifact owns its copied retention independently: deleting its
source run does not change or remove the file, and deleting the file is an
ordinary host filesystem operation rather than workflow lifecycle control.

The journal security policy filters arguments, results, errors and generated
XMD before insertion. Retention makes filtered history available for deliberate
training ingestion. It does not authorize ingestion of the database's arbitrary
filesystem content. Secrets remain ephemeral host-owned bindings and never
belong in retained Workspace configuration.

## 13. Local topology

The initial local host uses Deno-local SQLite with Cloudflare's DOFS layer for
the authoritative filesystem. It keeps journal and Workspace state together so
the provider can implement effect transactions. It requires no writable FUSE,
native subprocess bridge or bundled `workerd`.

One host-owned DOFS connection is authoritative for each workflow database, and
Workspace-local effect transactions execute serially on it. Worker JavaScript
is outside the initial local capability set; Worker Shell follows §10.4. A later
Cloudflare-hosted or workerd-backed provider may install the same Workspace and
lifecycle contracts; documents do not choose that topology.

A storage handle is a lease owned by the scope that opened it. Teardown
invalidates that handle without closing the physical connection or invalidating
another lease. The Deno provider owns one authoritative SQLite/DOFS connection
per canonical workflow-run database path and closes it at provider-scope teardown
after its child scopes finish. The public handle carries no raw connection
association: the provider keeps an exact-object lease registration privately and
refuses foreign, fabricated, closed or stale handles before they reach SQLite.

A Workspace root's canonical format-1 JSON includes `/` and every reachable
absolute POSIX path in UTF-8 byte order, with kind, mode and observable mtime,
file size and DOFS manifest identity for files, symbolic-link targets, and
deterministic file-hardlink groups. Its ID is the lowercase SHA-256 of
`xmd-workspace-root\0v1\0` followed by those exact canonical bytes. Mutable inode
numbers, revisions, tombstones and cache state do not participate in the identity.

The root tables are authoritative checkpoints; DOFS node, dirent and chunk tables
materialize the current root. File bytes remain solely in DOFS
content-addressed blobs. Normalized root-to-manifest and root-to-blob rows equal
the root's exact transitive content and prevent retained content from being
deleted.

Opening a run validates every root and referenced manifest and blob, then takes
a read-only snapshot of the live frontier and requires it to equal
`current_root`. Schema structure, retained content, that comparison and the run
row are read through one explicit SQLite snapshot. Recognition is not a
caller-owned Workspace transaction and enables no DOFS savepoints.

Every unsuccessful caller-owned transaction attempts top-level SQLite rollback
and then invalidates both caches on the provider-owned DOFS wrapper before
releasing its serialized connection turn. This includes body failure,
cancellation, teardown or final-validation failure, and commit failure, so the
surviving wrapper cannot answer from uncommitted positive or negative cache
entries after rollback.

The local lifecycle adapter owns a non-blocking exclusive advisory lock on one
deterministic sidecar per run. The open file belongs to the workflow executor's
scope and the operating system releases it when the process exits. The exact
in-process `ExecutorLock` is the private mutation capability. The lock file
is ephemeral host arrangement: it is neither SQLite schema nor run identity,
journal or history. No owner descriptor or cancellation-request file exists.

The same adapter owns a second, separate advisory lock: a waiting exclusive
lock on its own deterministic sidecar, which serializes the two callers that
act on a database and its rollback journal as a pair. Every write-capable
connection holds it for as long as it is open, because any read through it can
be the one that recovers a journal a later crash left; read-only inspection
holds it to copy a still-crashed pair, and therefore waits while this host has
such a connection open. Waiting is
cooperative rather than a blocking host call, so a cancellation and the owner
being waited for both keep making progress. It is not the executor lock, shares
no sidecar name with it, produces no capability and authorizes no transition.

Lifecycle settlement uses one compare-and-set SQLite transaction to finish the
document-execution record and publish the run status under the exact executor
lock. Inspection opens immutable snapshots and receives no executor lock or
writable database handle — including when it recovers a private copy of a
crashed run, which is read on read-only connections of its own and removed
before an answer is observable. History reads each existing
`workspace_root_id` with its event and does not invoke the Workspace
materializer.

The Deno provider's adapter-private proof operation already coordinates one
real DOFS mutation savepoint, immutable root publication and filtered durable
Yield in the caller-owned transaction. Replaceable Workspace context selects a
provider through a non-operational identity and never receives the
live executor, publisher, failure activator or journal provenance. The live
call retains those values in an execution-owned capability associated with a
same-named contextual invocation operation. This operation composes with a
provider installed by another loaded package copy without a module registry;
provider selection creates a one-use route and a separate credential, and the
terminal provider handler consumes that route before calling the credentialed
capability directly. Inspection, execution, publication, failure activation and
completion never traverse the contextual continuation, including at minimum
priority. The capability records completion only after the exact published
result returns from the provider. The durable operation resumes from that
record, never from a middleware-supplied response. Before opening the
transaction, the provider requires that capability's proof executor and journal
provenance to carry the selected WorkflowRun's exact provider-owned identity.
A trusted secret filter preserves that provenance explicitly at its wrapping
site; an ordinary guard does not. The transaction body calls the
execution-owned publisher directly
and cannot return until the exact Result has been appended and recorded. Its
supported filesystem calls use synchronous pinned DOFS primitives, leaving no
asynchronous continuation after mutation teardown. It distinguishes a documented filesystem
refusal from infrastructure failure and cancellation, and activates the durable
fail-stop fence for infrastructure failures. `<File>`, `<Glob>` and every other
`API.Files` operation route to it through the transaction-bound Files provider.
`Start`, `Resume` and `Fork` install that provider around each document
execution. History remains read-only and does not invoke the Workspace
materializer (§4).

That boundary holds across processes as well as within one. A host killed
between the mutation and the commit publishes nothing, and a process that
opens the database afterwards finds the last committed filesystem, current
root, retained roots and ordered event-to-root associations. Reopening replays
recorded effects instead of performing them, and the adapter-private
materializer reconstructs an older event's root from that root's retained DOFS
manifests and blobs.

Native Git runs against directories, and the authoritative Workspace is a
database, so the Deno provider exports a checkout into a disposable host
materialization, runs Git there and imports the result back inside the same
effect transaction. **Native Git operates only on that export**, and what enforces that is a
distinction between two kinds of retained entry.

*Content* is what a commit records. A symbolic link among a checkout's tracked
files is content whatever it points at: it is retained and restored verbatim,
nothing resolves it, and a target outside the Workspace makes it no less a
faithful copy of what Git produced.

*Git's control plane* is the small set of entries that decide which repository
native Git is operating on — a checkout's `.git`, the `.git/worktrees`
administration, each slot within it, and the `gitdir` pointers a linked worktree
is made of. The operating system resolves these before Git reports anything
about them, so indirection here is not data: a `.git` linked to a compatible
external repository answers every identity question in §9 correctly while every
command runs outside the export, and a relative or traversal-shaped pointer
reaches an administration directory outside it with no link at all. Reading
`.git/worktrees` to discover pointers is itself a write, because localization
writes back to what it found.

The control plane is therefore validated rather than trusted. A checkout root
and a `.git` must be real directories, a linked worktree's `.git` a real regular
file, each administration slot and pointer a real entry of its own kind, and
every retained pointer value must name one place beneath the Workspace root —
relative, empty, dot-segmented and traversal-shaped values are refused rather
than resolved. The pointers of an exported pair must name each other. All of it
is decided before any administration path is rewritten and before any Git
command runs, because both are what would otherwise trust it, and any violation
is fatal stale retained state: nothing is repaired, recloned or adopted. Bytes, modes and symbolic-link targets carry both ways. The
absolute paths Git writes into a linked worktree's administration are reduced to
Workspace paths before capture and reconstructed only inside a live
materialization, so nothing retained is specific to the machine that created it.
Deleting a materialization costs time and nothing else. Git runs with a built
environment rather than an inherited one — no user configuration, no terminal
prompt, and a fixed workflow identity — so a clone does not vary with whoever ran
the host. Authentication is the one thing borrowed from the invoking environment,
and §13.1 says exactly what is borrowed and when. The narrower retention invariant is about paths:
a provider-generated disposable materialization path is never retained, and
never accepted as a control path. Content is retained as Git produced it,
including absolute symbolic-link targets a commit happens to record.

SQLite is a host implementation detail. The CLI deliberately exposes no remote
host-selection option yet, while retaining a control surface that can be
delegated without changing the document language.

### 13.1 Ambient host authentication

[Git §9](../../specs/git-spec.md#9-ambient-host-authentication) owns how a session is
opened, what it may read and what it can never decide. Authentication is a live
host input and never retained workflow state: nothing of it enters the Workspace,
a durable identity, the journal, rendered output or a failure cause, and an
authentication mechanism the host fails to provide stops the run.

### 13.2 Git package boundaries

[Git §10](../../specs/git-spec.md#10-package-boundaries) owns the shared package's routes
and contextual identities. This example's own `src/git/` holds the retained
providers, the durable effects and their record parsers.

## 14. Contract inventory

| Contract | Status at this design revision |
| --- | --- |
| workflow-run and expansion identity | built by #289 / PR #341 |
| retained run record and filtered journal | built by #291 |
| caller-owned storage transaction | built by #291; Workspace mutations join it in #365 |
| provider-backed retained Workspace | document filesystem built by #366 and repository composition by #293; document deletion (§10.1) built by #567 for both providers; mandatory directory ensure is specified by #643 for both providers; process capabilities unbuilt (#218) |
| `<Workflow.Start>` / `<Workflow.Resume>` | built by #366, Deno entrypoints only; both acquire #367's executor lock |
| `<Repository>`, `<Worktree>` and `<Dir>` composition under a workflow run | Repository and Worktree built by #293, Deno provider only; `<Dir>`'s mandatory `API.Files.ensureDirectory` is specified by #643 as one transactional `workspace_file` mutation followed by lexical cwd installation |
| transactional Git components (`Git.Switch`, `Git.Add`, `Git.Commit`) | built by #294, Deno provider only |
| `<Issue>` read and upsert, and the `issue_effect` boundary (§10.3) | built by #296; GitHub middleware, Deno host |
| self-closing `<PullRequest />` (§7.5), `<PullRequest.Reviews>`, `<PullRequest.Comments>`, `<PullRequest.Checks>` (§7.7) | built by #576 and #1400; GitHub middleware, Deno host. Named by canonical URL and asked of `PullRequestApi`, which carries the upsert too; ordinary durable reads rather than reconciled effects, inheritable by a fork; complete or unavailable, never truncated. Workflow and ordinary runs check operator configuration before contacting GitHub |
| `<PullRequest.Checks logs>` (§7.7.2) | Deno Git Plugin. Saves bounded UTF-8 logs for failed Actions jobs and retains compact per-check receipts |
| lifecycle status/list/history | built by #367 |
| lifecycle cancel/delete and executor lock | built by #367 |
| durable suspension request and executor-lock release | built by #367 |
| `<Workflow.Answer>` and the `suspension_answer` effect | built by #300 |
| workflow scheduling (watchers, unattended iteration, remote hosts) | #300 |
| history fork | built (§11); Deno provider only |
| XMD artifact export, inspection and fork source | specified in [the XMD artifact specification](xmd-artifact-spec.md); `<Workflow.Export>` and artifact status and history are built, Deno provider only. The artifact-backed fork remains unbuilt |
| Agent session portability evidence in an artifact | specified in [the XMD artifact specification](xmd-artifact-spec.md) §2.5; the format and its complete verifier are built. Provider bundle capture, Agent-aware export, intrinsic Agent-aware inspection and artifact-backed fork are unbuilt |
| workflow Agent isolation | built by #302: no directory attachment, an empty host-owned working directory, no MCP servers, an empty requested tool set and deny-all with a failing permission path; the portable no-tool proof is tracked by #496 |
| workflow Agent session retention | built by #302; [§8.5](#85-agent-session-continuity) owns logical session identity, compatibility, first-turn publication and reattachment/refusal behavior |
| generated-XMD admission | built by #369 through `@executablemd/core/host`; the workflow policy wrapper is internal. [§8.4](#84-generated-xmd) owns the workflow tables and selected classes; [language specification](../../specs/executable-mdx-spec.md#532-evaluate-the-protected-evaluation-component) owns admission and continuation mechanics |
| `<Evaluate>` and the authored loop | built by #302 and #369, canonical since #713; [§8.4](#the-authored-loop-and-where-it-is-written) owns text/paired inputs, the closed `text`/`allow` schema, rendered-string output and authored iteration/approval. The host supplies a captured ceiling; core supplies the protected component |
| generated-XMD mutation-proposal admission | built by #369 and #567, amended by #643; [§8.4](#mutation-proposal-admission) owns the ordered write profile, the identity each admitted spelling runs under, ordinary effect transactions and authored approval. Evaluate returns rendered text, with no result envelope or mutation receipt |
| Deno-local DOFS persistence | POC proven by #349 / PR #350 |
| scoped Deno Worker Shell | containment proven by #351 / PR #353 and transactions by #357 / PR #362; production integration unbuilt |
| Worker JavaScript | deferred |
| bundled workerd local host | omitted; POC #347 / PR #348 retained as provider evidence |
